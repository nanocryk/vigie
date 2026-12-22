//! The seed of a continued discussion: its last exchanges, rendered from vigie's
//! stored events the way `/tail-session` renders a transcript.
//!
//! An exchange is a user message echoed by the CLI and every main-conversation
//! assistant block until the next one. Each keeps the user text cut at
//! `USER_LIMIT` characters, each text block cut at `TEXT_LIMIT`, and one line
//! per tool call with its argument and result cut at `TOOL_LIMIT`; thinking is
//! dropped. The last text block of the discussion, usually its handoff, is kept
//! whole. The seed a `restarted` event carries is stripped from the echo of the
//! first message that followed it, so a later seed never nests an earlier one.
//! The seed also names the last plan files the whole discussion wrote that still exist.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{DateTime, NaiveDate, TimeDelta, Utc};
use serde_json::Value;

use crate::claude::protocol::{ContentBlock, Inbound, MessageContent, Usage};
use crate::claude::tools;
use crate::session::gauges::MainRequest;
use crate::session::{HostEvent, grant};
use crate::store::{EventKind, StoredEvent};

pub const SEED_EXCHANGES: usize = 5;
/// Plan files a seed names, the latest written first.
const SEED_PLANS: usize = 3;
const USER_LIMIT: usize = 1200;
const TEXT_LIMIT: usize = 1500;
const TOOL_LIMIT: usize = 100;
/// Ends a seed sent without a typed message.
pub const CLOSING: &str =
    "The user has not typed a request yet: summarize where things stand and ask what to do next.";
pub const INTERRUPT_PREFIX: &str = "[Request interrupted by user";
/// Tools whose file a fresh session reads again when it picks the work back up.
const FILE_TOOLS: [&str; 5] = ["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"];
/// Input keys tried in order for the argument shown on a tool line.
const ARG_KEYS: [&str; 11] = [
    "file_path",
    "path",
    "command",
    "pattern",
    "query",
    "url",
    "description",
    "skill",
    "prompt",
    "old_string",
    "subagent_type",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Seed {
    pub text: String,
    /// Exchanges the seed gives.
    pub exchanges: usize,
    /// Exchanges in the whole discussion.
    pub total_exchanges: usize,
}

#[derive(Debug, Clone, PartialEq)]
enum Block {
    Text(String),
    Tool {
        id: String,
        name: String,
        input: Value,
    },
}

#[derive(Debug, Clone, PartialEq)]
struct Exchange {
    user: String,
    /// When the user message was received.
    at: DateTime<Utc>,
    blocks: Vec<Block>,
    /// Prompt tokens of the exchange's first main request.
    start_prompt: Option<u64>,
    /// Usage of each main request, the last line of each response.
    calls: Vec<(String, Usage)>,
}

/// What the seeded exchanges tell about a restart, see `advice`.
#[derive(Debug, Clone, PartialEq)]
pub struct SeedWindow {
    /// Prompt tokens when the latest exchange that made a request started.
    pub latest_start_prompt: Option<u64>,
    /// Characters of the largest Read result of each file the seeded exchanges touched.
    pub reread_chars: usize,
    /// Usage of the main requests of the seeded exchanges.
    pub calls: Vec<Usage>,
}

/// The exchanges of a discussion, across every Claude session behind it.
#[derive(Debug, Default)]
pub struct History {
    exchanges: Vec<Exchange>,
    /// Tool result text per tool use id.
    results: HashMap<String, String>,
}

impl History {
    pub fn from_events(events: &[StoredEvent]) -> Self {
        let mut history = Self::default();
        let mut pending_seed: Option<String> = None;
        for event in events {
            match event.kind {
                EventKind::Host => {
                    if let Ok(HostEvent::Restarted {
                        seed: Some(seed), ..
                    }) = serde_json::from_str(&event.payload)
                    {
                        pending_seed = Some(seed);
                    }
                }
                EventKind::Line => match serde_json::from_str::<Inbound>(&event.payload) {
                    Ok(Inbound::User(user)) if user.parent_tool_use_id.is_none() => {
                        let is_meta = ["isMeta", "isSynthetic"]
                            .iter()
                            .any(|flag| user.extra.get(*flag) == Some(&Value::Bool(true)));
                        let Some(text) = history.user_line(user.message.content) else {
                            continue;
                        };
                        let text = typed_command(&text).unwrap_or(text);
                        if is_meta || text.starts_with(INTERRUPT_PREFIX) {
                            continue;
                        }
                        let text = match pending_seed.take() {
                            Some(seed) => match text.strip_prefix(&format!("{seed}\n\n")) {
                                Some(rest) => rest.to_string(),
                                None => text,
                            },
                            None => text,
                        };
                        history.exchanges.push(Exchange {
                            user: text,
                            at: event.time,
                            blocks: Vec::new(),
                            start_prompt: None,
                            calls: Vec::new(),
                        });
                    }
                    Ok(Inbound::Assistant(assistant)) if assistant.parent_tool_use_id.is_none() => {
                        let Some(exchange) = history.exchanges.last_mut() else {
                            continue;
                        };
                        if let Some(request) = MainRequest::from_assistant(&assistant)
                            && let Some(usage) = &assistant.message.usage
                        {
                            exchange.start_prompt.get_or_insert(request.prompt_tokens);
                            match exchange.calls.last_mut() {
                                Some((id, last)) if *id == request.message_id => {
                                    *last = usage.clone()
                                }
                                _ => exchange.calls.push((request.message_id, usage.clone())),
                            }
                        }
                        for block in assistant.message.content {
                            match block {
                                ContentBlock::Text { text, .. } => {
                                    exchange.blocks.push(Block::Text(text))
                                }
                                ContentBlock::ToolUse {
                                    id, name, input, ..
                                } => exchange.blocks.push(Block::Tool { id, name, input }),
                                _ => {}
                            }
                        }
                    }
                    _ => {}
                },
            }
        }
        history
    }

    /// Records the tool results of a user line; returns its text, if any.
    fn user_line(&mut self, content: MessageContent) -> Option<String> {
        match content {
            MessageContent::Text(text) => Some(text),
            MessageContent::Blocks(blocks) => {
                let mut texts = Vec::new();
                for block in blocks {
                    match block {
                        ContentBlock::Text { text, .. } => texts.push(text),
                        ContentBlock::ToolResult {
                            tool_use_id,
                            content,
                            ..
                        } => {
                            if let Some(result) = result_text(&content) {
                                self.results.insert(tool_use_id, result);
                            }
                        }
                        _ => {}
                    }
                }
                (!texts.is_empty()).then(|| texts.join("\n"))
            }
        }
    }

    pub fn total_exchanges(&self) -> usize {
        self.exchanges.len()
    }

    /// The exchanges a seed gives, from the latest one whose prompt started smaller
    /// than the one before: a restart, a compaction or a clear rebuilt the context there.
    pub fn seed_window(&self) -> SeedWindow {
        let total = self.exchanges.len();
        let rebuilt = self
            .exchanges
            .iter()
            .enumerate()
            .filter_map(|(index, exchange)| exchange.start_prompt.map(|prompt| (index, prompt)))
            .collect::<Vec<_>>()
            .windows(2)
            .rfind(|pair| pair[1].1 < pair[0].1)
            .map_or(0, |pair| pair[1].0);
        let window = &self.exchanges[total.saturating_sub(SEED_EXCHANGES).max(rebuilt)..];
        let mut read_chars: HashMap<&str, usize> = HashMap::new();
        for exchange in &self.exchanges {
            for block in &exchange.blocks {
                if let Block::Tool { id, name, input } = block
                    && name == "Read"
                    && let (Some(path), Some(result)) = (file_path(input), self.results.get(id))
                {
                    let size = read_chars.entry(path).or_default();
                    *size = (*size).max(result.len());
                }
            }
        }
        let touched: HashSet<&str> = window
            .iter()
            .flat_map(|exchange| &exchange.blocks)
            .filter_map(|block| match block {
                Block::Tool { name, input, .. } if FILE_TOOLS.contains(&name.as_str()) => {
                    file_path(input)
                }
                _ => None,
            })
            .collect();
        SeedWindow {
            latest_start_prompt: window
                .iter()
                .rev()
                .find_map(|exchange| exchange.start_prompt),
            reread_chars: touched.iter().filter_map(|path| read_chars.get(path)).sum(),
            calls: window
                .iter()
                .flat_map(|exchange| exchange.calls.iter().map(|(_, usage)| usage.clone()))
                .collect(),
        }
    }

    /// The plan files in `plans_dir` the discussion wrote or edited and that still
    /// exist, the latest first.
    fn plan_files<'a>(&'a self, plans_dir: &str) -> Vec<&'a str> {
        let mut files: Vec<&str> = Vec::new();
        for block in self
            .exchanges
            .iter()
            .rev()
            .flat_map(|exchange| exchange.blocks.iter().rev())
        {
            if let Block::Tool { name, input, .. } = block
                && tools::is_edit(name)
                && let Some(file) = file_path(input)
                && grant::directly_in(file, plans_dir)
                && !files.contains(&file)
                && Path::new(file).is_file()
            {
                files.push(file);
                if files.len() == SEED_PLANS {
                    break;
                }
            }
        }
        files
    }

    /// The seed of a discussion started on `started` in `cwd`, without `CLOSING`.
    /// `moved_to` is the folder the new session runs in when it left `cwd`.
    /// `cold_at` is the time of a restart that came on a cold cache.
    pub fn seed(
        &self,
        cwd: &Path,
        moved_to: Option<&Path>,
        started: NaiveDate,
        plans_dir: Option<&str>,
        cold_at: Option<DateTime<Utc>>,
    ) -> Seed {
        let total = self.exchanges.len();
        let shown = &self.exchanges[total.saturating_sub(SEED_EXCHANGES)..];
        let moved = moved_to.map_or(String::new(), |folder| {
            format!(", which runs in {}", folder.display())
        });
        let mut text = format!(
            "This is a new session. The previous vigie session in {} (started {}, {} exchanges) \
             was restarted into this one{moved}.",
            cwd.display(),
            started.format("%Y-%m-%d"),
            total,
        );
        if let Some(now) = cold_at
            && let Some(last) = self.exchanges.last()
        {
            text.push_str(&format!(
                " Its prompt cache had expired: the user's last message was {} ago, so it may \
                 not be the same day.",
                elapsed_phrase(now - last.at)
            ));
        }
        let plans = plans_dir.map_or(Vec::new(), |dir| self.plan_files(dir));
        if !plans.is_empty() {
            text.push_str(
                "\n\n# Plan files\nWritten by the previous session, latest first. For reference: \
                 open one only if the user asks or the recall points to it.",
            );
            for plan in plans {
                text.push_str(&format!("\n- {plan}{}", plan_progress(plan)));
            }
        }
        text.push_str(&format!(
            "\n\n# Recall\nThe previous session's last {} exchanges, oldest first. Text ending \
             in … was cut; the vigie history_read tool has it whole.",
            shown.len()
        ));
        let last_text = shown.last().and_then(|exchange| {
            exchange
                .blocks
                .iter()
                .rposition(|block| matches!(block, Block::Text(body) if !body.trim().is_empty()))
        });
        for (index, exchange) in shown.iter().enumerate() {
            text.push_str(&format!(
                "\n\n## Exchange {}\nUser: {}\n\nClaude:",
                index + 1,
                truncate(&exchange.user, USER_LIMIT)
            ));
            let mut emitted = false;
            let last_exchange = index + 1 == shown.len();
            for (position, block) in exchange.blocks.iter().enumerate() {
                match block {
                    Block::Text(body) => {
                        let body = body.trim();
                        if body.is_empty() {
                            continue;
                        }
                        text.push('\n');
                        if last_exchange && last_text == Some(position) {
                            text.push_str(body);
                        } else {
                            text.push_str(&truncate(body, TEXT_LIMIT));
                        }
                    }
                    Block::Tool { id, name, input } => {
                        text.push('\n');
                        text.push_str(&self.tool_line(id, name, input));
                    }
                }
                emitted = true;
            }
            if !emitted {
                text.push_str("\n(no text or tool output)");
            }
        }
        Seed {
            text,
            exchanges: shown.len(),
            total_exchanges: total,
        }
    }

    fn tool_line(&self, id: &str, name: &str, input: &Value) -> String {
        let arg = match input {
            Value::Object(fields) => ARG_KEYS
                .iter()
                .find_map(|key| fields.get(*key).map(|value| (*key, value)))
                .or_else(|| {
                    fields
                        .iter()
                        .next()
                        .map(|(key, value)| (key.as_str(), value))
                })
                .map(|(key, value)| format!("{key}={}", truncate(&value_text(value), TOOL_LIMIT)))
                .unwrap_or_default(),
            _ => String::new(),
        };
        let result = match self.results.get(id) {
            Some(result) if !result.is_empty() => format!(" → {}", truncate(result, TOOL_LIMIT)),
            _ => String::new(),
        };
        format!("  • {name}({arg}){result}")
    }
}

/// The first user message of a continued discussion: the seed, then the typed
/// text, or `CLOSING` when nothing was typed.
pub fn first_message(seed: &str, text: &str) -> String {
    let next = if text.trim().is_empty() {
        CLOSING
    } else {
        text
    };
    format!("{seed}\n\n{next}")
}

/// The CLI echoes a typed slash command as tags: `<command-name>/x</command-name>`
/// and, when given, `<command-args>`. Returns the command as typed.
pub fn typed_command(text: &str) -> Option<String> {
    if !text.starts_with("<command-") {
        return None;
    }
    let name = tag(text, "command-name")?;
    match tag(text, "command-args").map(str::trim) {
        Some(args) if !args.is_empty() => Some(format!("{name} {args}")),
        _ => Some(name.to_string()),
    }
}

fn tag<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let open = format!("<{name}>");
    let start = text.find(&open)? + open.len();
    let end = start + text[start..].find(&format!("</{name}>"))?;
    Some(&text[start..end])
}

/// "3 d 4 h", "2 h 46 min", "7 min": a duration to its two largest units.
fn elapsed_phrase(elapsed: TimeDelta) -> String {
    let minutes = elapsed.num_minutes().max(0);
    let (days, hours, minutes) = (minutes / 1440, minutes / 60 % 24, minutes % 60);
    match (days, hours) {
        (0, 0) => format!("{minutes} min"),
        (0, _) => format!("{hours} h {minutes} min"),
        _ => format!("{days} d {hours} h"),
    }
}

/// " (2 of 5 sections done)" when the plan marks some `##` sections `[DONE`, else empty.
fn plan_progress(plan: &str) -> String {
    let Ok(content) = std::fs::read_to_string(plan) else {
        return String::new();
    };
    let sections: Vec<&str> = content
        .lines()
        .filter(|line| line.starts_with("## "))
        .collect();
    let done = sections
        .iter()
        .filter(|line| line.contains("[DONE"))
        .count();
    if done == 0 {
        return String::new();
    }
    format!(" ({done} of {} sections done)", sections.len())
}

fn file_path(input: &Value) -> Option<&str> {
    input
        .get("file_path")
        .or_else(|| input.get("notebook_path"))
        .and_then(Value::as_str)
}

fn value_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// A tool result is a string or a list of blocks, of which the first text one counts.
fn result_text(content: &Value) -> Option<String> {
    match content {
        Value::String(text) => Some(text.clone()),
        Value::Array(blocks) => blocks
            .iter()
            .find(|block| block["type"] == "text")
            .and_then(|block| block["text"].as_str())
            .map(str::to_string),
        _ => None,
    }
}

/// Whitespace runs collapse to one space; past `limit` characters the text is
/// cut to `limit - 1` and an ellipsis.
fn truncate(text: &str, limit: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= limit {
        return flat;
    }
    let mut cut: String = flat.chars().take(limit - 1).collect();
    cut.push('…');
    cut
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;
    use crate::session::RestartMode;
    use crate::store::Store;

    fn date() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 9, 27).unwrap()
    }

    /// Stores the `out` lines of the named recordings, one after the other, and
    /// reads them back.
    async fn stored_recordings(names: &[&str]) -> Vec<StoredEvent> {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("history.db")).unwrap();
        let id = Uuid::new_v4();
        store.session_started(id, dir.path(), Utc::now(), None);
        let mut seq = 0;
        for name in names {
            seq = store.record_recording(id, name, seq, Utc::now());
        }
        store.events_after(id, 0, u32::MAX).await.unwrap()
    }

    #[tokio::test]
    async fn seed_of_the_cd_recording() {
        let events = stored_recordings(&["cd"]).await;
        let seed =
            History::from_events(&events).seed(Path::new("/work/p"), None, date(), None, None);
        assert_eq!(seed.exchanges, 1);
        assert_eq!(seed.total_exchanges, 1);
        assert_eq!(
            seed.text,
            "This is a new session. The previous vigie session in /work/p \
             (started 2026-09-27, 1 exchanges) was restarted into this one.\n\n\
             # Recall\n\
             The previous session's last 1 exchanges, oldest first. Text ending in … was cut; \
             the vigie history_read tool has it whole.\n\n\
             ## Exchange 1\n\
             User: Use the Bash tool to run exactly: pwd. Reply with its output.\n\n\
             Claude:\n  • Bash(command=pwd) → /tmp/vigie2-spike/cwd\n\
             ```\n/tmp/vigie2-spike/cwd\n```\n\n\
             `/cd` didn't run, so the shell is still in `cwd`, not `spike-cd-target`.\n\n\
             Separately, the claude.ai Google Drive connector needs authorization in your \
             claude.ai connector settings. It won't work until you do that."
        );
    }

    #[tokio::test]
    async fn exchanges_span_every_recording_and_the_seed_keeps_the_last_five() {
        let names = [
            "basic",
            "cd",
            "interrupt",
            "permissions",
            "plan",
            "background",
        ];
        let events = stored_recordings(&names).await;
        let history = History::from_events(&events);
        let total = history.total_exchanges();
        assert!(total > SEED_EXCHANGES, "only {total} exchanges");
        let seed = history.seed(Path::new("/p"), None, date(), None, None);
        assert_eq!(seed.exchanges, SEED_EXCHANGES);
        assert_eq!(seed.total_exchanges, total);
        assert_eq!(seed.text.matches("\n## Exchange ").count(), SEED_EXCHANGES);
        assert!(!seed.text.contains("Reply with exactly: ok"));
        assert!(!seed.text.contains(INTERRUPT_PREFIX));
    }

    fn host(seq: u64, event: HostEvent) -> StoredEvent {
        StoredEvent {
            seq,
            time: Utc::now(),
            kind: EventKind::Host,
            payload: serde_json::to_string(&event).unwrap(),
        }
    }

    fn line(seq: u64, value: Value) -> StoredEvent {
        StoredEvent {
            seq,
            time: Utc::now(),
            kind: EventKind::Line,
            payload: value.to_string(),
        }
    }

    fn user(seq: u64, content: Value) -> StoredEvent {
        line(
            seq,
            serde_json::json!({"type": "user", "message": {"role": "user", "content": content},
                "parent_tool_use_id": null, "session_id": "s", "isReplay": true}),
        )
    }

    fn assistant(seq: u64, content: Value) -> StoredEvent {
        line(
            seq,
            serde_json::json!({"type": "assistant", "message": {"id": "m", "content": content},
                "parent_tool_use_id": null, "session_id": "s", "uuid": "u"}),
        )
    }

    /// A main request `id` whose prompt is `prompt` input tokens.
    fn request(seq: u64, id: &str, prompt: u64, output: u64, content: Value) -> StoredEvent {
        line(
            seq,
            serde_json::json!({"type": "assistant", "parent_tool_use_id": null, "session_id": "s",
                "uuid": "u", "message": {"id": id, "model": "claude-opus-5-5", "content": content,
                    "usage": {"input_tokens": prompt, "output_tokens": output}}}),
        )
    }

    fn tool(id: &str, name: &str, path: &str) -> Value {
        serde_json::json!({"type": "tool_use", "id": id, "name": name, "input": {"file_path": path}})
    }

    fn result(id: &str, chars: usize) -> Value {
        serde_json::json!([{"type": "tool_result", "tool_use_id": id, "content": "r".repeat(chars)}])
    }

    #[test]
    fn the_seed_window_measures_the_last_five_exchanges() {
        let mut events = vec![
            user(1, Value::String("one".into())),
            request(
                2,
                "m1",
                10_000,
                0,
                serde_json::json!([tool("t1", "Read", "a.rs"), tool("t2", "Read", "b.rs")]),
            ),
            user(3, result("t1", 400)),
            user(4, result("t2", 100)),
        ];
        for exchange in 2..=6u64 {
            let seq = exchange * 10;
            events.push(user(seq, Value::String(format!("message {exchange}"))));
            events.push(request(
                seq + 1,
                &format!("m{exchange}"),
                exchange * 10_000,
                10,
                serde_json::json!([]),
            ));
            if exchange == 3 {
                // The second line of a response carries its final usage.
                events.push(request(seq + 2, "m3", 30_000, 50, serde_json::json!([])));
            }
        }
        events.push(user(70, Value::String("seven".into())));
        events.push(request(
            71,
            "m7",
            70_000,
            10,
            serde_json::json!([tool("t3", "Edit", "a.rs"), tool("t4", "Write", "c.rs")]),
        ));

        let window = History::from_events(&events).seed_window();
        assert_eq!(window.latest_start_prompt, Some(70_000));
        assert_eq!(window.reread_chars, 400);
        let outputs: Vec<u64> = window
            .calls
            .iter()
            .map(|usage| usage.output_tokens)
            .collect();
        assert_eq!(outputs, [50, 10, 10, 10, 10]);

        // A message without a request yet leaves the start to the one before.
        events.push(user(75, Value::String("eight".into())));
        let window = History::from_events(&events).seed_window();
        assert_eq!(window.latest_start_prompt, Some(70_000));

        // A smaller prompt means the context was rebuilt: nothing before it is kept.
        events.push(user(80, Value::String("after a compaction".into())));
        events.push(request(81, "m8", 5_000, 10, serde_json::json!([])));
        let window = History::from_events(&events).seed_window();
        assert_eq!(window.latest_start_prompt, Some(5_000));
        assert_eq!(window.reread_chars, 0);
        assert_eq!(window.calls.len(), 1);

        let empty = History::from_events(&[]).seed_window();
        assert_eq!((empty.latest_start_prompt, empty.calls.len()), (None, 0));
    }

    #[test]
    fn truncation_and_tool_lines() {
        let long_user = format!("{}  tail", "u".repeat(1300));
        let long_text = "t ".repeat(1000);
        let long_command = "x".repeat(150);
        let events = [
            user(1, Value::String(long_user)),
            assistant(
                2,
                serde_json::json!([
                    {"type": "thinking", "thinking": "hidden"},
                    {"type": "text", "text": long_text},
                    {"type": "tool_use", "id": "t1", "name": "Bash",
                        "input": {"description": "d", "command": long_command}},
                    {"type": "tool_use", "id": "t2", "name": "Custom", "input": {"b": [1], "a": 2}},
                    {"type": "tool_use", "id": "t3", "name": "Empty", "input": {}},
                    {"type": "text", "text": format!("last\n\n{}", "w".repeat(2000))},
                    {"type": "text", "text": "  "},
                ]),
            ),
            user(
                3,
                serde_json::json!([
                    {"type": "tool_result", "tool_use_id": "t1", "content": "line one\n\nline two"},
                    {"type": "tool_result", "tool_use_id": "t2",
                        "content": [{"type": "image"}, {"type": "text", "text": "done"}]},
                ]),
            ),
            user(4, Value::String("[Request interrupted by user]".into())),
            line(
                5,
                serde_json::json!({"type": "user", "isMeta": true, "session_id": "s",
                    "message": {"role": "user", "content": "meta"}}),
            ),
            line(
                6,
                serde_json::json!({"type": "user", "isSynthetic": true, "session_id": "s",
                    "message": {"role": "user", "content": "synthetic"}}),
            ),
        ];
        let seed = History::from_events(&events).seed(Path::new("/p"), None, date(), None, None);
        assert_eq!(seed.total_exchanges, 1);
        let lines: Vec<&str> = seed.text.lines().collect();
        let user_line = lines
            .iter()
            .find(|line| line.starts_with("User: "))
            .unwrap();
        assert_eq!(user_line.chars().count(), "User: ".len() + USER_LIMIT);
        assert!(user_line.ends_with("u…"));
        let text_line = lines.iter().find(|line| line.starts_with("t t")).unwrap();
        assert_eq!(text_line.chars().count(), TEXT_LIMIT);
        assert!(text_line.ends_with('…'));
        // The last text block of the discussion is kept whole, line breaks included.
        assert!(
            seed.text
                .contains(&format!("\nlast\n\n{}", "w".repeat(2000)))
        );
        assert!(!seed.text.contains("hidden"));
        assert!(lines.contains(
            &format!("  • Bash(command={}…) → line one line two", "x".repeat(99)).as_str()
        ));
        assert!(lines.contains(&"  • Custom(a=2) → done"));
        assert!(lines.contains(&"  • Empty()"));
        assert!(!seed.text.contains("meta"));
        assert!(!seed.text.contains("synthetic"));
    }

    #[test]
    fn an_earlier_seed_is_stripped_from_its_message() {
        let earlier = "This is a new session. The previous vigie session in /p.".to_string();
        let events = [
            user(1, Value::String("first".into())),
            assistant(2, serde_json::json!([{"type": "text", "text": "one"}])),
            host(
                3,
                HostEvent::Restarted {
                    mode: RestartMode::Continue,
                    exchanges: 1,
                    total_exchanges: 1,
                    seed: Some(earlier.clone()),
                    moved_to: None,
                },
            ),
            user(4, Value::String(first_message(&earlier, "second"))),
            assistant(5, serde_json::json!([])),
            host(
                6,
                HostEvent::Restarted {
                    mode: RestartMode::Continue,
                    exchanges: 2,
                    total_exchanges: 2,
                    seed: Some(earlier.clone()),
                    moved_to: None,
                },
            ),
            user(7, Value::String(first_message(&earlier, ""))),
        ];
        let seed = History::from_events(&events).seed(Path::new("/p"), None, date(), None, None);
        assert_eq!(seed.total_exchanges, 3);
        assert!(
            seed.text
                .contains("## Exchange 2\nUser: second\n\nClaude:\n(no text or tool output)")
        );
        assert!(seed.text.ends_with(&format!(
            "## Exchange 3\nUser: {CLOSING}\n\nClaude:\n(no text or tool output)"
        )));
        assert_eq!(seed.text.matches("This is a new session.").count(), 1);
    }

    #[test]
    fn a_slash_command_echo_reads_as_typed() {
        let events = [
            user(
                1,
                Value::String(
                    "<command-message>canif-suggest</command-message>\n\
                     <command-name>/canif-suggest</command-name>"
                        .into(),
                ),
            ),
            user(
                2,
                Value::String(
                    "<command-message>review</command-message>\n\
                     <command-name>/review</command-name>\n\
                     <command-args>high</command-args>"
                        .into(),
                ),
            ),
        ];
        let seed = History::from_events(&events).seed(Path::new("/p"), None, date(), None, None);
        assert!(seed.text.contains("User: /canif-suggest\n"));
        assert!(seed.text.contains("User: /review high\n"));
        assert!(!seed.text.contains("<command-"));
        assert_eq!(typed_command("plain <command-name>/x</command-name>"), None);
    }

    #[test]
    fn a_cold_seed_says_time_has_passed() {
        let events = [user(1, Value::String("hi".into()))];
        let restart_at = events[0].time + TimeDelta::minutes(166);
        let history = History::from_events(&events);
        let seed = history.seed(Path::new("/p"), None, date(), None, Some(restart_at));
        assert!(seed.text.contains(
            "was restarted into this one. Its prompt cache had expired: the user's last message \
             was 2 h 46 min ago, so it may not be the same day.\n\n"
        ));
        let seed = history.seed(Path::new("/p"), None, date(), None, None);
        assert!(!seed.text.contains("expired"));
        assert_eq!(elapsed_phrase(TimeDelta::minutes(7)), "7 min");
        assert_eq!(
            elapsed_phrase(TimeDelta::minutes(3 * 1440 + 250)),
            "3 d 4 h"
        );
    }

    #[test]
    fn an_empty_history_seeds_no_exchange() {
        let seed = History::from_events(&[]).seed(Path::new("/p"), None, date(), None, None);
        assert_eq!((seed.exchanges, seed.total_exchanges), (0, 0));
        assert!(seed.text.ends_with(
            "(started 2026-09-27, 0 exchanges) was restarted into this one.\n\n# Recall\n\
             The previous session's last 0 exchanges, oldest first. Text ending in … was cut; \
             the vigie history_read tool has it whole."
        ));
        assert_eq!(first_message("S", "  "), format!("S\n\n{CLOSING}"));
        assert_eq!(first_message("S", "go on"), "S\n\ngo on");
    }

    #[test]
    fn the_seed_names_the_last_three_plan_files_still_there() {
        let dir = tempfile::tempdir().unwrap();
        let plans = dir.path().to_str().unwrap();
        let path = |file: &str| dir.path().join(file).to_str().unwrap().to_string();
        std::fs::write(
            path("a.md"),
            "# A\n## One [DONE]\n## Two\n## Three [DONE except x]\n",
        )
        .unwrap();
        std::fs::write(path("b.md"), "# B\n## One\n").unwrap();
        std::fs::write(path("c.md"), "").unwrap();
        // d.md was written, then deleted.
        let write = |id: &str, name: &str, file: &str| tool(id, name, &path(file));
        let events = [
            user(1, Value::String("one".into())),
            assistant(
                2,
                serde_json::json!([write("t1", "Write", "a.md"), write("t2", "Write", "b.md")]),
            ),
            user(3, Value::String("two".into())),
            assistant(
                4,
                serde_json::json!([
                    write("t3", "Read", "z.md"),
                    write("t4", "Edit", "c.md"),
                    write("t5", "Edit", "a.md"),
                    write("t6", "Write", r"deep\d.md"),
                    tool("t7", "Write", r"C:\work\e.md"),
                    write("t8", "Edit", "d.md"),
                ]),
            ),
        ];
        let history = History::from_events(&events);
        let seed = history.seed(Path::new("/p"), None, date(), Some(plans), None);
        assert!(seed.text.contains(&format!(
            "was restarted into this one.\n\n# Plan files\nWritten by the previous session, \
             latest first. For reference: open one only if the user asks or the recall points \
             to it.\n- {} (2 of 3 sections done)\n- {}\n- {}\n\n# Recall\n",
            path("a.md"),
            path("c.md"),
            path("b.md"),
        )));
        let seed = history.seed(Path::new("/p"), None, date(), None, None);
        assert!(!seed.text.contains("# Plan files"));
    }

    #[test]
    fn a_moved_seed_names_both_folders() {
        let seed = History::from_events(&[]).seed(
            Path::new("/p"),
            Some(Path::new("/q")),
            date(),
            None,
            None,
        );
        assert!(seed.text.starts_with(
            "This is a new session. The previous vigie session in /p \
             (started 2026-09-27, 0 exchanges) was restarted into this one, which runs in /q.\n"
        ));
    }
}
