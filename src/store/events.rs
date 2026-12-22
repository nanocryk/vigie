//! The `events` table: every event of every session, and pages of them.

use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{Store, format_time, messages, parse_time};
use crate::claude::protocol::Inbound;
use crate::session::gauges::{MainRequest, Windows};
use crate::session::{Event, EventBody, HostEvent, StopReason};
use crate::usage::db::{MessageTokens, UsageDb};
use crate::usage::inputs::{self, Reading};
use crate::usage::units::Timestamp;

/// The seq of the `?3`-th latest (0 for the latest) `user_sent` of `?1` below `?2`
/// that started a turn: one sent mid-turn would split its turn at a page edge.
const NTH_USER_SENT: &str = "SELECT seq FROM events
    WHERE session_id = ?1 AND kind = 'host' AND json_extract(payload, '$.event') = 'user_sent'
        AND json_extract(payload, '$.mid_turn') IS NULL AND seq < ?2
    ORDER BY seq DESC LIMIT 1 OFFSET ?3";

/// The latest host event of `?1` named `?2` below `?3`.
const LATEST_HOST_EVENT: &str = "SELECT seq, time, kind, payload FROM events
    WHERE session_id = ?1 AND kind = 'host' AND json_extract(payload, '$.event') = ?2
        AND seq < ?3
    ORDER BY seq DESC LIMIT 1";

/// The `ask_queued` events of `?1` still pending just before `?2`: neither resolved
/// nor dropped with their child by then.
const PENDING_ASKS: &str = "SELECT seq, time, kind, payload FROM events
    WHERE session_id = ?1 AND kind = 'host' AND json_extract(payload, '$.event') = 'ask_queued'
        AND seq < ?2
        AND seq > COALESCE((SELECT MAX(run.seq) FROM events AS run
            WHERE run.session_id = ?1 AND run.kind = 'host'
                AND json_extract(run.payload, '$.event') IN ('started', 'child_exited')
                AND run.seq < ?2), 0)
        AND NOT EXISTS (SELECT 1 FROM events AS resolved
            WHERE resolved.session_id = ?1 AND resolved.kind = 'host'
                AND json_extract(resolved.payload, '$.event') = 'ask_resolved'
                AND resolved.seq > events.seq AND resolved.seq < ?2
                AND json_extract(resolved.payload, '$.request_id')
                    = json_extract(events.payload, '$.request_id'))
    ORDER BY seq";

/// The latest line of `?1` below `?2` mentioning `?3`: for an ask's request id and
/// the seq of its `ask_queued`, the CLI's request.
const LATEST_LINE_MENTION: &str = "SELECT seq, time, kind, payload FROM events
    WHERE session_id = ?1 AND kind = 'line' AND seq < ?2 AND instr(payload, ?3) > 0
    ORDER BY seq DESC LIMIT 1";

/// The first event of `?1` mentioning `?2`: for an Agent call id, the line making the call.
const FIRST_MENTION: &str =
    "SELECT MIN(seq) FROM events WHERE session_id = ?1 AND instr(payload, ?2) > 0";

/// The task id of `?1`'s subagent run by Agent call `?2`, from its `task_started`.
const AGENT_TASK: &str = "SELECT json_extract(payload, '$.task_id') FROM events
    WHERE session_id = ?1 AND kind = 'line' AND instr(payload, ?2) > 0
        AND CASE WHEN json_valid(payload) THEN json_extract(payload, '$.subtype') = 'task_started'
            AND json_extract(payload, '$.tool_use_id') = ?2 END
    ORDER BY seq LIMIT 1";

/// The events of `?1` from `?2` on that an agent's discussion folds: the ones
/// mentioning its Agent call `?3` or naming its task `?4`, and every `child_exited`
/// and `ask_resolved`, which name neither. A line may not be JSON.
const AGENT_EVENTS: &str = "SELECT seq, time, kind, payload FROM events
    WHERE session_id = ?1 AND seq >= ?2
        AND (instr(payload, ?3) > 0
            OR CASE WHEN ?4 IS NOT NULL AND json_valid(payload)
                THEN json_extract(payload, '$.task_id') = ?4
                    OR json_extract(payload, '$.agent_id') = ?4 END
            OR (kind = 'host'
                AND json_extract(payload, '$.event') IN ('child_exited', 'ask_resolved')))
    ORDER BY seq";

/// A `seq` bound above every stored one; SQLite integers are signed.
const NO_SEQ_LIMIT: u64 = i64::MAX as u64;

/// Host events whose latest one before a page sets fold state the page needs.
const PRELUDE_EVENTS: [&str; 4] = ["started", "permission_mode", "catalog", "restarted"];

/// Where a page of history starts, and what comes before it.
#[derive(Debug, Clone, PartialEq)]
pub struct PageStart {
    /// A `user_sent` event, or 1 when fewer exchanges precede the bound.
    pub first_seq: u64,
    /// No event precedes `first_seq`.
    pub start_reached: bool,
    /// The latest event of each `PRELUDE_EVENTS` kind before `first_seq`, and the asks
    /// pending there with their request lines, in seq order.
    pub prelude: Vec<StoredEvent>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    /// `payload` is a CLI stdout line exactly as received.
    Line,
    /// `payload` is a serialized `HostEvent`.
    Host,
}

impl EventKind {
    const ALL: [Self; 2] = [Self::Line, Self::Host];

    /// The `kind` column, as serde names the variant.
    fn as_str(self) -> &'static str {
        match self {
            Self::Line => "line",
            Self::Host => "host",
        }
    }

    fn parse(text: &str) -> Result<Self> {
        Self::ALL
            .into_iter()
            .find(|kind| kind.as_str() == text)
            .with_context(|| format!("unknown event kind {text}"))
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct StoredEvent {
    pub seq: u64,
    pub time: DateTime<Utc>,
    pub kind: EventKind,
    pub payload: String,
}

/// What a line tells about the gauges of the main conversation.
enum GaugeUpdate {
    Request(MainRequest),
    Windows(Windows),
}

impl GaugeUpdate {
    fn from_line(line: &Inbound) -> Option<Self> {
        match line {
            Inbound::Assistant(assistant) => {
                MainRequest::from_assistant(assistant).map(Self::Request)
            }
            Inbound::Result(result) => Some(Self::Windows(Windows::from_result(result))),
            _ => None,
        }
    }

    fn apply(self, connection: &Connection, session: &str, time: &str) -> Result<()> {
        match self {
            // SQLite evaluates every assignment against the row as it was, so the
            // time and the source only move on the first line of a response.
            Self::Request(request) => {
                connection.execute(
                    "UPDATE sessions SET
                         cache_request_at = CASE WHEN cache_message_id IS ?2
                             THEN cache_request_at ELSE ?3 END,
                         context_source = CASE WHEN cache_message_id IS ?2
                             THEN context_source ELSE 'estimate' END,
                         settings_changed_at = CASE WHEN cache_message_id IS ?2
                             THEN settings_changed_at ELSE NULL END,
                         main_requests = main_requests + CASE WHEN cache_message_id IS ?2
                             THEN 0 ELSE 1 END,
                         cache_message_id = ?2,
                         cache_ttl_secs = COALESCE(?4, cache_ttl_secs),
                         context_model = COALESCE(?5, context_model),
                         context_tokens = ?6
                     WHERE id = ?1",
                    params![
                        session,
                        request.message_id,
                        time,
                        request.ttl_secs,
                        request.model,
                        request.prompt_tokens
                    ],
                )?;
            }
            Self::Windows(windows) => {
                connection.execute(
                    "UPDATE sessions SET turns = turns + 1 WHERE id = ?1",
                    [session],
                )?;
                let model: Option<String> = connection
                    .query_row(
                        "SELECT context_model FROM sessions WHERE id = ?1",
                        [session],
                        |row| row.get(0),
                    )
                    .optional()?
                    .flatten();
                if let Some(window) = windows.for_model(model.as_deref()) {
                    connection.execute(
                        "UPDATE sessions SET context_window = ?2 WHERE id = ?1",
                        params![session, window],
                    )?;
                }
            }
        }
        Ok(())
    }
}

impl Store {
    pub fn record_event(&self, session: Uuid, event: &Event) {
        let seq = event.seq;
        let time = format_time(event.time);
        let mut permission_mode = None;
        let mut readings = Vec::new();
        let mut message = None;
        let mut gauge = None;
        let mut history_message = None;
        let mut conversation = false;
        let (kind, payload) = match &event.body {
            EventBody::Line(line) => {
                if let Some(parsed) = &line.parsed {
                    history_message = messages::message_of(parsed);
                    conversation = matches!(parsed, Inbound::User(_) | Inbound::Assistant(_));
                    match parsed {
                        Inbound::RateLimitEvent(limits) => {
                            readings = inputs::from_rate_limit_event(&limits.rate_limit_info);
                        }
                        Inbound::Assistant(assistant) => {
                            message = inputs::from_assistant(assistant)
                        }
                        _ => {}
                    }
                    gauge = GaugeUpdate::from_line(parsed);
                }
                (EventKind::Line, line.raw.clone())
            }
            EventBody::Host(host) => {
                conversation = matches!(host, HostEvent::UserSent { .. });
                if let HostEvent::PermissionMode { mode } = host {
                    permission_mode = Some(String::from(mode.clone()));
                }
                match serde_json::to_string(host) {
                    Ok(json) => (EventKind::Host, json),
                    Err(err) => {
                        tracing::warn!("serialize host event {seq}: {err}");
                        return;
                    }
                }
            }
        };
        let at = Timestamp::from_datetime(event.time);
        self.write("event", move |connection| {
            let id = session.to_string();
            connection.execute(
                "INSERT INTO events (session_id, seq, time, kind, payload)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, seq, time, kind.as_str(), payload],
            )?;
            // Only conversation lines count as activity, so a resume or a child exit
            // leaves the discussion's age alone.
            connection.execute(
                "UPDATE sessions SET last_seq = ?2,
                     updated_at = CASE WHEN ?5 THEN ?3 ELSE updated_at END,
                     permission_mode = COALESCE(?4, permission_mode)
                 WHERE id = ?1",
                params![id, seq, time, permission_mode, conversation],
            )?;
            if let Some((role, voice, text)) = history_message {
                messages::record(connection, &id, seq, &time, role, voice, text)?;
            }
            if let Some(gauge) = gauge {
                gauge.apply(connection, &id, &time)?;
            }
            record_usage_inputs(connection, session, at, &readings, message.as_ref())
        });
    }

    /// Why the discussion's latest child was stopped; `None` when it exited
    /// without being asked to, or never ran.
    pub async fn latest_stop_reason(&self, session: Uuid) -> Result<Option<StopReason>> {
        self.call(move |connection| {
            let Some(raw) = connection
                .query_row(
                    LATEST_HOST_EVENT,
                    params![session.to_string(), "child_exited", NO_SEQ_LIMIT],
                    RawEvent::read,
                )
                .optional()?
            else {
                return Ok(None);
            };
            match serde_json::from_str(&raw.parse()?.payload)? {
                HostEvent::ChildExited { reason, .. } => Ok(reason),
                _ => Ok(None),
            }
        })
        .await
    }

    /// Up to `limit` events with a seq above `after`, in seq order.
    pub async fn events_after(
        &self,
        session: Uuid,
        after: u64,
        limit: u32,
    ) -> Result<Vec<StoredEvent>> {
        self.call(move |connection| {
            let mut statement = connection.prepare(
                "SELECT seq, time, kind, payload FROM events
                 WHERE session_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3",
            )?;
            let rows =
                statement.query_map(params![session.to_string(), after, limit], RawEvent::read)?;
            rows.map(|row| row?.parse()).collect()
        })
        .await
    }

    /// Every event with a seq from `first` to below `before`, in seq order.
    pub async fn events_between(
        &self,
        session: Uuid,
        first: u64,
        before: u64,
    ) -> Result<Vec<StoredEvent>> {
        self.call(move |connection| {
            let mut statement = connection.prepare(
                "SELECT seq, time, kind, payload FROM events
                 WHERE session_id = ?1 AND seq >= ?2 AND seq < ?3 ORDER BY seq",
            )?;
            let rows = statement.query_map(
                params![
                    session.to_string(),
                    first.min(NO_SEQ_LIMIT),
                    before.min(NO_SEQ_LIMIT)
                ],
                RawEvent::read,
            )?;
            rows.map(|row| row?.parse()).collect()
        })
        .await
    }

    /// Start of the page holding the last `exchanges` exchanges below `before`
    /// (`None`: the latest ones). An exchange starts at a `user_sent` event.
    pub async fn page_start(
        &self,
        session: Uuid,
        before: Option<u64>,
        exchanges: u32,
    ) -> Result<PageStart> {
        let before = before.unwrap_or(NO_SEQ_LIMIT).min(NO_SEQ_LIMIT);
        self.call(move |connection| {
            let session = session.to_string();
            let first_seq: u64 = connection
                .query_row(
                    NTH_USER_SENT,
                    params![session, before, exchanges.max(1) - 1],
                    |row| row.get(0),
                )
                .optional()?
                .unwrap_or(1);
            let mut latest = connection.prepare(LATEST_HOST_EVENT)?;
            let mut prelude = Vec::new();
            for name in PRELUDE_EVENTS {
                if let Some(raw) = latest
                    .query_row(params![session, name, first_seq], RawEvent::read)
                    .optional()?
                {
                    prelude.push(raw.parse()?);
                }
            }
            prelude.extend(pending_asks(connection, &session, first_seq)?);
            prelude.sort_by_key(|event| event.seq);
            Ok(PageStart {
                first_seq,
                start_reached: first_seq <= 1,
                prelude,
            })
        })
        .await
    }

    /// The events folding the discussion of the subagent run by Agent call
    /// `agent`, from the call on, after the prelude before it; empty when no
    /// event mentions the call.
    pub async fn agent_events(&self, session: Uuid, agent: String) -> Result<Vec<StoredEvent>> {
        self.call(move |connection| {
            let session = session.to_string();
            let first: Option<u64> =
                connection.query_row(FIRST_MENTION, params![session, agent], |row| row.get(0))?;
            let Some(first) = first else {
                return Ok(Vec::new());
            };
            let task: Option<String> = connection
                .query_row(AGENT_TASK, params![session, agent], |row| row.get(0))
                .optional()?
                .flatten();
            let mut latest = connection.prepare(LATEST_HOST_EVENT)?;
            let mut events = Vec::new();
            for name in PRELUDE_EVENTS {
                if let Some(raw) = latest
                    .query_row(params![session, name, first], RawEvent::read)
                    .optional()?
                {
                    events.push(raw.parse()?);
                }
            }
            events.sort_by_key(|event| event.seq);
            let mut statement = connection.prepare(AGENT_EVENTS)?;
            let rows = statement.query_map(params![session, first, agent, task], RawEvent::read)?;
            for row in rows {
                events.push(row?.parse()?);
            }
            Ok(events)
        })
        .await
    }
}

#[cfg(test)]
impl Store {
    /// Stores the CLI stdout lines of recording `name` as events of `session`,
    /// numbered from `after_seq + 1`, each at `start` plus its recorded offset.
    /// Returns the last seq.
    pub fn record_recording(
        &self,
        session: Uuid,
        name: &str,
        after_seq: u64,
        start: DateTime<Utc>,
    ) -> u64 {
        use crate::claude::replay::{Direction, Recording};
        use crate::session::Line;

        let recording = Recording::named(name).expect("recording");
        let mut seq = after_seq;
        for step in recording
            .steps
            .iter()
            .filter(|step| step.dir == Direction::Out)
        {
            seq += 1;
            let raw = step.msg.to_string();
            let body = EventBody::Line(Box::new(Line {
                parsed: serde_json::from_str(&raw).ok(),
                raw,
            }));
            let time = start + chrono::Duration::milliseconds(step.t as i64);
            self.record_event(session, &Event { seq, time, body });
        }
        seq
    }
}

/// The asks of `session` pending just before `before`, each with its request line.
fn pending_asks(connection: &Connection, session: &str, before: u64) -> Result<Vec<StoredEvent>> {
    let mut queued = connection.prepare(PENDING_ASKS)?;
    let mut request = connection.prepare(LATEST_LINE_MENTION)?;
    let mut events = Vec::new();
    for raw in queued.query_map(params![session, before], RawEvent::read)? {
        let ask = raw?.parse()?;
        let payload: serde_json::Value = serde_json::from_str(&ask.payload)?;
        if let Some(request_id) = payload["request_id"].as_str()
            && let Some(raw) = request
                .query_row(params![session, ask.seq, request_id], RawEvent::read)
                .optional()?
        {
            events.push(raw.parse()?);
        }
        events.push(ask);
    }
    Ok(events)
}

fn record_usage_inputs(
    connection: &Connection,
    session: Uuid,
    at: Timestamp,
    readings: &[Reading],
    message: Option<&MessageTokens>,
) -> Result<()> {
    let db = UsageDb::new(connection);
    for reading in readings {
        db.record(reading.kind, reading.state, Some(session), at)?;
    }
    if let Some(message) = message {
        db.record_message(session, at, message)?;
    }
    Ok(())
}

/// An `events` row, read by column name.
struct RawEvent {
    seq: u64,
    time: String,
    kind: String,
    payload: String,
}

impl RawEvent {
    fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            seq: row.get("seq")?,
            time: row.get("time")?,
            kind: row.get("kind")?,
            payload: row.get("payload")?,
        })
    }

    fn parse(self) -> Result<StoredEvent> {
        Ok(StoredEvent {
            seq: self.seq,
            time: parse_time(&self.time)?,
            kind: EventKind::parse(&self.kind)?,
            payload: self.payload,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{Fixture, event, fixture, line};
    use super::*;
    use crate::claude::child::Launch;
    use crate::session::gauges::{self, Cache};
    use crate::session::{Line, RestartMode};

    #[test]
    fn stored_kinds_are_the_serde_names() {
        for kind in EventKind::ALL {
            assert_eq!(serde_json::to_value(kind).unwrap(), kind.as_str());
            assert_eq!(EventKind::parse(kind.as_str()).unwrap(), kind);
        }
    }

    #[tokio::test]
    async fn gauges_follow_the_main_conversation_and_survive_a_reopen() {
        let Fixture {
            dir: _dir,
            path,
            store,
            id,
        } = fixture();
        let start = parse_time("2026-09-27T10:00:00Z").unwrap();
        let row = store.session(id).await.unwrap().unwrap();
        assert_eq!(row.calls_per_message, None);
        store.record_recording(id, "cd", 0, start);
        let row = store.session(id).await.unwrap().unwrap();
        // Two responses of two lines each, two results.
        assert_eq!(row.calls_per_message, Some(1.0));
        // The last response streams two lines, at 7557 and 7579 ms.
        assert_eq!(
            row.cache,
            Some(Cache {
                last_request_at: start + chrono::Duration::milliseconds(7557),
                ttl_secs: gauges::ONE_HOUR_TTL_SECS,
            })
        );
        let context = row.context.expect("a context estimate");
        // input 2, cache read 28990, cache creation 2056.
        assert_eq!(context.used_tokens, 31_048);
        assert_eq!(context.max_tokens, 1_000_000);

        // A response that writes nothing keeps the TTL; its time still counts.
        let empty_write = r#"{"type":"assistant","parent_tool_use_id":null,"session_id":"s","uuid":"u",
            "message":{"id":"msg_x","model":"claude-opus-5-5","content":[],
            "usage":{"input_tokens":5,"cache_read_input_tokens":40000,"cache_creation_input_tokens":0,
            "cache_creation":{"ephemeral_1h_input_tokens":0,"ephemeral_5m_input_tokens":0}}}}"#;
        let later = start + chrono::Duration::minutes(3);
        store.record_event(
            id,
            &Event {
                seq: 1000,
                time: later,
                body: EventBody::Line(Box::new(Line {
                    raw: empty_write.into(),
                    parsed: serde_json::from_str(empty_write).ok(),
                })),
            },
        );
        store.flush().await.unwrap();
        drop(store);

        let reopened = Store::open(&path).unwrap();
        let row = reopened.session(id).await.unwrap().unwrap();
        assert_eq!(
            row.cache,
            Some(Cache {
                last_request_at: later,
                ttl_secs: gauges::ONE_HOUR_TTL_SECS,
            })
        );
        assert_eq!(row.context.map(|context| context.used_tokens), Some(40_005));
        assert_eq!(row.calls_per_message, Some(1.5));
    }

    fn host(seq: u64, host: HostEvent) -> Event {
        event(seq, EventBody::Host(host))
    }

    fn user_sent(seq: u64, text: &str) -> Event {
        host(
            seq,
            HostEvent::UserSent {
                text: text.into(),
                attachments: Vec::new(),
                client_id: None,
                mid_turn: false,
            },
        )
    }

    fn mode(seq: u64, mode: &str) -> Event {
        host(seq, HostEvent::PermissionMode { mode: mode.into() })
    }

    #[tokio::test]
    async fn only_conversation_moves_the_last_activity() {
        let Fixture { dir, store, id, .. } = fixture();
        let created = store.session(id).await.unwrap().unwrap().updated_at;
        let later = |minutes| created + chrono::Duration::minutes(minutes);
        let at = |minutes, event: Event| Event {
            time: later(minutes),
            ..event
        };
        let updated_at = || async { store.session(id).await.unwrap().unwrap().updated_at };

        store.session_started(id, dir.path(), later(1), None);
        store.record_event(
            id,
            &at(
                2,
                host(
                    1,
                    HostEvent::Started {
                        launch: Launch::Resume(Uuid::new_v4()),
                        cwd: dir.path().into(),
                    },
                ),
            ),
        );
        store.record_event(id, &at(3, mode(2, "plan")));
        store.record_event(id, &at(4, event(3, line("{}"))));
        store.flush().await.unwrap();
        assert_eq!(updated_at().await, created);

        store.record_event(id, &at(5, user_sent(4, "hi")));
        store.flush().await.unwrap();
        assert_eq!(updated_at().await, later(5));

        let reply = r#"{"type":"assistant","parent_tool_use_id":null,"session_id":"s","uuid":"u",
            "message":{"id":"msg_x","model":"claude-opus-5-5","content":[{"type":"text","text":"hey"}]}}"#;
        let reply = Event {
            seq: 5,
            time: later(6),
            body: EventBody::Line(Box::new(Line {
                raw: reply.into(),
                parsed: serde_json::from_str(reply).ok(),
            })),
        };
        assert!(matches!(&reply.body, EventBody::Line(line) if line.parsed.is_some()));
        store.record_event(id, &reply);
        store.flush().await.unwrap();
        assert_eq!(updated_at().await, later(6));
    }

    #[tokio::test]
    async fn a_page_starts_at_a_user_message_after_the_latest_state_events() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.db");
        let store = Store::open(&path).unwrap();
        let id = Uuid::new_v4();
        let cwd = dir.path().join("project");
        store.session_started(id, &cwd, Utc::now(), None);
        let started = |seq| {
            host(
                seq,
                HostEvent::Started {
                    launch: Launch::New(id),
                    cwd: cwd.clone(),
                },
            )
        };
        let events = [
            started(1),
            host(
                2,
                HostEvent::Catalog {
                    models: Vec::new(),
                    commands: Vec::new(),
                },
            ),
            mode(3, "default"),
            user_sent(4, "a"),
            event(5, line("not json")),
            mode(6, "plan"),
            user_sent(7, "b"),
            event(8, line(r#"{"type":"result"}"#)),
            host(
                9,
                HostEvent::Restarted {
                    mode: RestartMode::Blank,
                    exchanges: 0,
                    total_exchanges: 2,
                    seed: None,
                    moved_to: None,
                },
            ),
            started(10),
            user_sent(11, "c"),
            event(12, line(r#"{"type":"result"}"#)),
        ];
        for event in &events {
            store.record_event(id, event);
        }
        let seqs =
            |events: &[StoredEvent]| events.iter().map(|event| event.seq).collect::<Vec<_>>();

        let last = store.page_start(id, None, 1).await.unwrap();
        assert_eq!((last.first_seq, last.start_reached), (11, false));
        assert_eq!(seqs(&last.prelude), [2, 6, 9, 10]);

        let two = store.page_start(id, None, 2).await.unwrap();
        assert_eq!((two.first_seq, two.start_reached), (7, false));
        assert_eq!(seqs(&two.prelude), [1, 2, 6]);

        let before = store.page_start(id, Some(7), 5).await.unwrap();
        assert_eq!((before.first_seq, before.start_reached), (1, true));
        assert!(before.prelude.is_empty());
        let page = store.events_between(id, 1, 7).await.unwrap();
        assert_eq!(seqs(&page), [1, 2, 3, 4, 5, 6]);

        let exact = store.page_start(id, Some(7), 1).await.unwrap();
        assert_eq!((exact.first_seq, exact.start_reached), (4, false));
        assert_eq!(seqs(&exact.prelude), [1, 2, 3]);
        assert_eq!(
            store.page_start(Uuid::new_v4(), None, 20).await.unwrap(),
            PageStart {
                first_seq: 1,
                start_reached: true,
                prelude: Vec::new()
            }
        );

        // A message sent mid-turn starts no exchange: the page still starts at 11.
        store.record_event(
            id,
            &host(
                13,
                HostEvent::UserSent {
                    text: "also".into(),
                    attachments: Vec::new(),
                    client_id: None,
                    mid_turn: true,
                },
            ),
        );
        let queued = store.page_start(id, None, 1).await.unwrap();
        assert_eq!(queued.first_seq, 11);

        store.flush().await.unwrap();
        let connection = Connection::open(&path).unwrap();
        let plan: Vec<String> = connection
            .prepare(&format!("EXPLAIN QUERY PLAN {PENDING_ASKS}"))
            .unwrap()
            .query_map(params![id.to_string(), 7], |row| row.get(3))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let reads: Vec<_> = plan
            .iter()
            .filter(|step| step.contains("SEARCH") || step.contains("SCAN"))
            .collect();
        assert_eq!(reads.len(), 3, "{plan:?}");
        assert!(
            reads.iter().all(|step| step.contains("INDEX events_host")),
            "{plan:?}"
        );
        for sql in [NTH_USER_SENT, LATEST_HOST_EVENT] {
            let plan: Vec<String> = connection
                .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
                .unwrap()
                .query_map(params![id.to_string(), "user_sent", 7], |row| row.get(3))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            assert!(
                plan.iter().any(|step| step.contains("INDEX events_host")),
                "{sql}: {plan:?}"
            );
        }
    }

    #[tokio::test]
    async fn a_prelude_holds_the_asks_pending_where_its_page_starts() {
        let Fixture { store, id, dir, .. } = fixture();
        let request = |seq, request_id: &str| {
            let raw = serde_json::json!({"type": "control_request", "request_id": request_id});
            event(seq, line(&raw.to_string()))
        };
        let from_json = |seq, value| host(seq, serde_json::from_value(value).unwrap());
        let queued = |seq, request_id: &str| {
            from_json(
                seq,
                serde_json::json!({"event": "ask_queued", "request_id": request_id,
                    "tool_name": "Bash", "tool_use_id": "t"}),
            )
        };
        let resolved = |seq, request_id: &str| {
            from_json(
                seq,
                serde_json::json!({"event": "ask_resolved", "request_id": request_id,
                    "resolution": {"kind": "timed_out", "message": "no"}}),
            )
        };
        let events = [
            host(
                1,
                HostEvent::Started {
                    launch: Launch::New(id),
                    cwd: dir.path().into(),
                },
            ),
            user_sent(2, "a"),
            request(3, "first"),
            queued(4, "first"),
            request(5, "second"),
            queued(6, "second"),
            resolved(7, "first"),
            user_sent(8, "b"),
            resolved(9, "second"),
            user_sent(10, "c"),
            request(11, "third"),
            queued(12, "third"),
            host(
                13,
                HostEvent::ChildExited {
                    code: Some(0),
                    stderr_tail: Vec::new(),
                    reason: None,
                },
            ),
            user_sent(14, "d"),
        ];
        for event in &events {
            store.record_event(id, event);
        }
        let prelude = async |before, exchanges| {
            let start = store.page_start(id, before, exchanges).await.unwrap();
            let seqs: Vec<_> = start.prelude.iter().map(|event| event.seq).collect();
            (start.first_seq, seqs)
        };
        // Resolved within the page, so still pending where it starts.
        assert_eq!(prelude(None, 3).await, (8, vec![1, 5, 6]));
        assert_eq!(prelude(None, 2).await, (10, vec![1]));
        // The child's exit dropped the third.
        assert_eq!(prelude(None, 1).await, (14, vec![1]));
    }

    #[tokio::test]
    async fn an_agent_history_holds_the_events_of_its_discussion_from_the_call_on() {
        let Fixture { dir, store, id, .. } = fixture();
        let lines = [
            r#"{"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"text","text":"a"}]}}"#,
            r#"{"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"tool_use","id":"toolu_agent","name":"Agent","input":{}}]}}"#,
            r#"{"type":"system","subtype":"task_started","task_id":"task_1","tool_use_id":"toolu_agent","task_type":"local_agent"}"#,
            r#"{"type":"assistant","parent_tool_use_id":"toolu_agent","message":{"content":[]}}"#,
            r#"{"type":"assistant","parent_tool_use_id":null,"message":{"content":[]}}"#,
            r#"{"type":"system","subtype":"task_notification","task_id":"task_1","status":"completed"}"#,
        ];
        store.record_event(
            id,
            &host(
                1,
                HostEvent::Started {
                    launch: Launch::New(id),
                    cwd: dir.path().into(),
                },
            ),
        );
        for (index, raw) in lines.into_iter().enumerate() {
            store.record_event(id, &event(index as u64 + 2, line(raw)));
        }
        store.record_event(id, &event(8, line("not json")));
        store.record_event(
            id,
            &host(
                9,
                HostEvent::AutoDenied {
                    request_id: "r1".into(),
                    tool_name: "Bash".into(),
                    tool_use_id: "toolu_bash".into(),
                    agent_id: "task_1".into(),
                    message: "no".into(),
                },
            ),
        );
        store.record_event(
            id,
            &host(
                10,
                HostEvent::ChildExited {
                    code: Some(0),
                    stderr_tail: Vec::new(),
                    reason: None,
                },
            ),
        );
        let seqs =
            |events: Vec<StoredEvent>| events.iter().map(|event| event.seq).collect::<Vec<_>>();

        let agent = store.agent_events(id, "toolu_agent".into()).await.unwrap();
        assert_eq!(seqs(agent), [1, 3, 4, 5, 7, 9, 10]);
        let unknown = store.agent_events(id, "toolu_other".into()).await.unwrap();
        assert!(unknown.is_empty());
    }
}
