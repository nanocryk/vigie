# Client protocol

Messages between the server and its clients: the WebSocket protocol at `/api/ws` and the REST bodies. Types in `src/http/wire.rs`, mirrored by `web/src/wire.ts`. `GET /api/usage` answers `usage::Snapshot`.

WebSocket frames are JSON text tagged by `type`.

## Client to server

Subscriptions are not acked:

- `subscribe {session, after_seq, exchanges?}`: opens the session, sends its stored events with a seq above `after_seq`, then its live events, each once and in order. Subscribing again to the same session restarts from the new `after_seq`. With `exchanges` and an `after_seq` of 0, the stored events sent are only the last `exchanges` exchanges: first `window`, then the prelude, then the events from the window's `first_seq`, then `synced`.
- An exchange starts at a `user_sent` host event; a window or a page starts at one, or at the discussion's first event when fewer exchanges precede it. Its prelude is the latest `started`, `permission_mode`, `catalog` and `restarted` host events stored before it, those that exist, plus each ask pending just before it (an `ask_queued` with no `ask_resolved`, `started` or `child_exited` since) with the CLI's `can_use_tool` request line it came from, all in seq order: the state folding the events from its start needs.
- `history {session, before_seq, exchanges}`: answered by `page` with the last `exchanges` exchanges stored below `before_seq` (at least one).
- `unsubscribe {session}`
- `presence {session, active}`: the discussion on screen (`null` on Home or elsewhere) and whether the user is there (page visible and recent input). Sent on every change.

Every other frame is a command on one session. It carries `session` and `client_id`, and is answered by one `ack` with that `client_id`:

- `send {session, text, attachments?, rewarm?, client_id}`: spawns the child again if it ended. The session emits a `user_sent {text, attachments?, client_id}` host event before writing the text. `attachments` are absolute file paths, usually from `POST /api/sessions/{id}/upload`. The child gets them as a block after the text (see Attachments); `user_sent` keeps the two apart.
- `hold {session, text, attachments?, mode, client_id}`: queues a held message on the discussion, `mode` `held` or `turn_end`. A `turn_end` one while no turn of the main agent runs is sent at once instead, as `send` without `rewarm`.
- `edit_held {session, held_id, text?, attachments?, mode?, client_id}`: an absent field keeps its value. `drop_held {session, held_id, client_id}` deletes one. `send_held {session, held_id, rewarm?, client_id}` removes it from the queue and sends it as `send` does; during a turn it reaches Claude after the running tool call. All three are refused with the ack error `held_gone` when the message is no longer queued.
- When the main agent's turn ends with a successful `result`, the `turn_end` messages are removed and sent as one message: texts in queue order joined by a blank line, attachments concatenated, one `user_sent`. A `result` that is an error (an interrupt included) or the child exiting switches them to `held`.
- `interrupt {session, client_id}`
- `relay {session, task_id, text, attachments?, rewarm?, client_id}`: a message to the subagent `task_id` of the running child, which `-p` cannot reach directly. The main agent gets a wrapped message asking it to forward `text`, with its attachments block, verbatim with SendMessage to `task_id`, then to reply exactly `[Relay acknowledged]`. Emits `relay_sent` before writing it; follows the cold rule of `send`. Refused when the child is not running or does not know the agent.
- `stop_task {session, task_id, client_id}`: stops one agent of the running child. `stop_agents {session, client_id}` stops every running one.
- `answer {session, request_id, answer, rewarm?, client_id}`: `answer` is `allow {updated_input?, note?, accept_edits?, folder?, always_for_file?, for_session?}`, `deny {message, for_session?}` or `questions {answers}`, tagged by `kind`. A non-blank allow `note` is then sent as a user message queued for the running turn, with its own `user_sent` event; on a plan approval whose plan was found, it is appended to the approved plan instead, under `## Approval note`, and no message is sent. `accept_edits: true` also sends the ask's `setMode acceptEdits` suggestion; `folder` also grants that folder for the session, in the kind of the ask's folder suggestion; `always_for_file: true` grants the ask's file until the child stops: later asks on it of the same kind are allowed by the server, and the allow carries a session rule for it unless the ask is a safety check. Each is refused when the ask did not offer it, and `folder` must be the offered folder or one of its parents.
- While the discussion's cache is cold (`gauges::is_cold`), or a model or effort change awaits its first main request (`settings_changed_at` set), a `send` or an `answer` without `rewarm: true` is refused with the ack error `cache_cold` and has no effect. `restart` and `interrupt` are always accepted.
- `set_permission_mode {session, mode, client_id}`: a live session asks the CLI; a stopped one only stores the mode (`default`, `acceptEdits` or `plan`) for its next launch and announces `sessions_changed`.
- `set_settings {session, model?, effort?, client_id}`: stores the model and the effort level (`low`, `medium`, `high`, `xhigh` or `max`) every launch passes as `--model` and `--effort`; an absent field keeps its value, `null` lets the CLI pick. Settings equal to the stored ones change nothing. A change sets `settings_changed_at`, clears `applied_model` and `applied_effort`, and announces `sessions_changed`; on a live child it also interrupts the running turn, if any, then applies the new model with `set_model` and a new effort level with `apply_flag_settings`, and asks `get_settings` again.
- `restart {session, mode, text?, attachments?, client_id}`: `text` below means the text with its attachments block. moves the discussion to a fresh Claude session in the same permission mode, model and effort, and announces `sessions_changed`. The live child, if any, is stopped first, its pending asks dropped. The session then records a `restarted {mode, exchanges, total_exchanges, seed?}` host event and forgets its `cache` and `context`. `mode` `continue` launches the new session with one message: `seed`, a blank line, then `text`, or `seed::CLOSING` (asks for a summary and what to do next) when `text` is blank; `seed` renders the last `exchanges` of the discussion's `total_exchanges`. `blank` launches it with `text` when not blank, else only at the next `send`; `clear` does the same and is recorded as the Clear command. The `user_sent` event carries `text` alone, and there is none for a blank `text`.
- `kill {session, reason?, client_id}`: stops the live child the graceful way (a running turn is first interrupted with its queued messages dropped, so the stop makes no model request; the child is killed if the turn has not ended 3 seconds later); the discussion stays listed and the next `send` resumes it. Acked without effect when not live. `reason` is `kill` (the default, from Home) or `revoke` (dropping the granted folders and files). A stop for a reason (these two, or `shutdown` when the server stops) emits `stopping {reason}` as it begins, and `child_exited` carries the reason too.
- `archive {session, client_id}`: refused with the ack error `session_live` while the child runs. `restore {session, client_id}` unarchives.
- A `send`, `answer` or `restart` on an archived discussion unarchives it first, then follows its usual rules, the cold check included.
- `rename {session, name, client_id}`: stores the display name, trimmed; `null` or blank clears it. Refused with the ack error `bad_name` over 80 characters. Allowed live, stopped or archived.
- `kill`, `archive`, `restore` and `rename` announce `sessions_changed`.

## Attachments

`POST /api/sessions/{id}/upload?name=` stores the raw body (up to 100 MB) as `~/.vigie/uploads/{id}/{random}-{name}`, `name` reduced to a safe base name, and answers `{path}`. Unknown sessions get 404. Read asks on files in that folder are allowed by the server.

A message with attachments reaches Claude as its text, a blank line, then `Attachments:` and one `- {path}` line per file (the block alone when the text is blank). `user_sent` and `relay_sent` record `text` and `attachments` apart, so clients show the files apart from the text; the CLI's echo holds the composed text.

Claude attaches files to its own reply with the `set_attachments {paths}` tool of vigie's MCP server (`mcp__vigie__set_attachments`, allowed without asking, loaded up front rather than behind tool search via `_meta["anthropic/alwaysLoad"]`). Its description asks Claude to attach, unprompted, files meant to be viewed (generated images, rendered documents, exports) and not source or config files it edited, unless the user asks for the file. Each call replaces the turn's list; `[]` clears it. Relative paths resolve from the session folder; every path must be an existing file, else the call fails, naming the bad paths, and the list stays as it was. Calls from subagents count for the main turn. When the main agent's turn ends (its `result` line) with a non-empty list, `claude_attached {attachments, hashes?}` follows, absolute paths; clients show them on the turn's last Claude text. `hashes` maps each path to the SHA-256 (hex) of its content at the turn's end; a file that could not be read has no entry. A child that stops mid-turn drops the list.

Clients preview an attached image with `GET /api/fs/raw?path=&v={hash}`: the server serves it cacheable for good when the file's hash is still `v`, else serves the current bytes `no-store`, so each version gets its own URL, an older chip keeps its own image while the browser holds it, and shows the current one after. Without `v` the bytes are served `no-store`. `GET /api/fs/hash?path=` answers `{hash}` with the file's current hash, which clients compare to mark an attachment modified since (or 404 when it is gone).

## Server to client

- `event {session, seq, time, kind, payload}`: `kind` `line` carries a CLI stdout line as JSON (a string when the line is not JSON) with its image data dropped: the `data` of a base64 image `source` and the `base64` of a `tool_use_result.file`, both kept in the store. `host` a host event tagged by `event`.
  - `ask_queued` carries `danger {dangerous, reasons}`, `accept_edits` (true on an edit ask offering Accept edits, absent otherwise) and `folder {kind, folder, broad}` when the CLI suggests a folder to grant: `kind` `read` or `directory`, `folder` as `C:\a\b` or `/a/b`, `broad` the folder and parents too broad to grant (drive roots, the home folder, ...). It also carries `file {kind, path}` on a Read or edit-tool ask: `kind` `read` or `edit`, `path` the absolute file path, as `C:\a\b.md` or `/a/b.md`.
  - An `ExitPlanMode` ask carries `plan {path, text, previous}`: `text` the plan, read from the input's `plan` or else from the plan file the main agent last wrote or edited in that process; `path` that file (absent when the input had no `planFilePath`); `previous` the text the last `ExitPlanMode` ask on the same `path` showed, from any session, absent for a first review and after an approval (a plan written after an approved one is new work). `plan` is absent when no plan was found. The `plans (path, text)` table keeps the last text shown per path until approved.
  - An ask on a file granted with `always_for_file`, or a Read ask on a file in the session's uploads folder, is answered by the server and recorded as `auto_allowed {request_id, tool_name, tool_use_id, file}` instead of `ask_queued`. Both carry `agent_id`, the task id of the subagent asking, absent for the main agent. A file ask from the same step as the `always_for_file` allow (a tool use of the same assistant message) is answered with no event at all.
  - An ask the fanout hook sent (Agent, Workflow, CronCreate, ScheduleWakeup) carries `fanout {key: {tool, agent_type?, parent?}, model?}`: `tool` files `Task` as `Agent`, `agent_type` is set for Agent only, `parent` is the calling subagent's task id. An allow or deny with `for_session: true` makes the hook answer the later calls with the same key itself, until the child stops: no `ask_queued` for them.
  - A subagent's `ask_queued` carries `deny_at`, the RFC 3339 time the server denies it if still unanswered: arrival plus the agent's cache TTL minus 1 minute. It is then resolved with `resolution {kind: "timed_out", message}`, and every later ask of that agent is answered by the server and recorded as `auto_denied {request_id, tool_name, tool_use_id, agent_id, message}` instead of `ask_queued`.
  - An `ask_resolved` with `resolution {kind: "answered", answer}` carries `by {device, label, ip, connection}` in `resolution`: the paired device that sent the answer, its label, its IP address, and the id of its WebSocket connection (one per open tab, also logged at `ws connected`). The asks a grant in that answer also allows carry the same `by`.
  - `relay_sent {text, attachments?, client_id?, task_id, agent_tool_use_id, name, wrapped, mid_turn?}` precedes the write of a relay: `wrapped` is the message the main agent gets, `agent_tool_use_id` the Agent call that started the agent.
  - `relay_checked {relay_seq, task_id, agent_tool_use_id, outcome}` follows the turn that took it (`relay_seq` is the seq of its `relay_sent`): `outcome` is `faithful {send_message}` when that turn called SendMessage to `task_id` with `text` unchanged (`send_message` is that call's tool use id) and replied `[Relay acknowledged]`, else `failed {reason}` with `reason` `altered` (SendMessage to the agent with other text), `other_recipient`, `not_forwarded`, `no_acknowledgement` or `ended` (the child stopped first).
  - `catalog {models, commands}` follows each accepted `initialize`: `models [{value, resolved_model?, display_name, description?, effort_levels}]` (`resolved_model` the model id `value` stands for, `effort_levels` empty for a model without effort) and `commands [{name, description, argument_hint}]`, the CLI's slash commands and skills.
- `synced {session, seq}`: the stored events of a subscribed session were all sent, up to `seq`; follows the history sent on `subscribe`, and each later catch-up from the store.
- `window {session, first_seq, start_reached}`: a windowed `subscribe` sends the events from `first_seq`, after the prelude; `start_reached` when no event precedes `first_seq`.
- `page {session, first_seq, start_reached, events}`: answers `history`; `events` holds the prelude then the events from `first_seq` to below `before_seq`, in seq order, shaped as `event` without its `type`.
- `ack {client_id, ok, error?}`: one per command.
- `sessions_changed`: `GET /api/sessions` has a new list. Sent when a session:
  - is created, ended, killed, archived, restored or renamed, or restarted on a fresh Claude session;
  - changes activity or its count of pending asks;
  - has the permission mode of its stopped state, its model or its effort changed;
  - has its main conversation make a request or finish a turn (new `cache` and `context`);
  - gets a new context usage or new applied settings from the CLI;
  - has one of its agents start, progress, make a request or end;
  - has its held messages change.
- `usage_changed`: a usage reading was taken or a turn finished; `GET /api/usage` has the new snapshot.
- `catalog_changed`: the shared catalog or default settings changed; `GET /api/catalog` has the new ones.
- `error {message, session?}`: a malformed frame, or a `subscribe` or a `history` that failed.

## REST

`GET /api/catalog` is what all discussions share, persisted: `models` and `commands` (shaped as in `catalog`) from the latest `initialize` of any Claude start, `terminal_commands` (names of the commands that only work in the terminal) from the latest `system/init`, and `defaults {model, effort}`, what `get_settings` reports applying for a child launched without a model or effort whose discussion still has none. Each is null until first reported. With `models` or `defaults` unknown at launch, the server starts one Claude in its state folder to read them (`initialize` and `get_settings`, no user message), then stops it; a failure waits for the next launch.

`POST /api/sessions {cwd}` starts a session in `cwd`, an existing absolute folder (else 400 `bad_cwd`), in permission mode `default`. `POST /api/sessions/scratch` (no body) creates a new folder in `~/.vigie/scratch` and starts a session there in `acceptEdits`. Both answer 201 with the session, shaped as in `GET /api/sessions`.

Each session of `GET /api/sessions` carries:

- `name`: the display name, null when unnamed.
- `archived_at`: null while not archived.
- `scratch`: its folder sits directly in the scratch root.
- `model` and `effort`: null when the CLI picks.
- `settings_changed_at`: null unless a model or effort change awaits its first main request.
- `applied_model` and `applied_effort`: what the CLI reports applying through `get_settings`, asked when the child starts, after each turn and after a change, e.g. `claude-opus-5-5[1m]` and `medium`; kept once the child stops, null while unknown.
- `held [{id, text, attachments, mode, created_at}]`: its held messages in queue order, `attachments` absolute paths.
- `live`, `busy`, `asks`: the permission, question and plan approval asks its running child awaits an answer to, 0 when not live.
- `cache {last_request_at, ttl_secs}` and `context {used_tokens, max_tokens, percentage, source, autocompact_threshold, categories}`; either is null while unknown. `source` is `cli` when the total comes from the CLI's `get_context_usage` (asked when the child starts and after each turn), `estimate` when a later main request replaced it with its prompt tokens. `max_tokens` is the CLI's when known, else the model's context window. `autocompact_threshold` (nullable) and `categories [{name, tokens, kind}]` (empty while unknown) come from the latest CLI reply.
- `calls_per_message`: main-conversation requests per finished turn over the discussion's life, null before its first turn.
- `restart_advice {stale_share, messages, ratio}`: set when restarting the discussion is worthwhile, null otherwise (see `notes/restart-advice.md`). `stale_share` is the share of the context that is conversation older than the latest exchange, 0 to 1; `messages` the messages after which restarting first costs less; `ratio` how much less each call costs after a restart.
- `agents`: the subagents the running child started, oldest first, empty when not live: `{task_id, tool_use_id, name, subagent_type, parent_tool_use_id, state, activity, cache, prompt_tokens, started_at}`. `tool_use_id` is the Agent call, which the agent's lines carry as `parent_tool_use_id`; `name` its description; `parent_tool_use_id` the Agent call of the agent that started it, null for the main agent; `state` `running`, `completed`, `stopped` or `failed`; `activity` its latest progress, then its final summary (nullable); `cache` as the session's, from its own last request (nullable); `prompt_tokens` that request's prompt, the context a relay to a cold agent caches again (0 before any).

`GET /api/sessions/{id}/tasks/{task_id}/output` answers `{text, truncated}`: the last 32 KB of what a command run as a task has written so far, from its first whole line when cut (`truncated`). It answers 404 when the session is unknown or the task has no output file. Clients poll it about every second while the running command's row, or its bar under the discussion for a background command, is unfolded.

`POST /api/fs/kinds {paths}` tells which of up to 256 absolute paths exist, for clients linking paths named in a discussion: it answers `{entries}`, one per path in order, `{kind, path}` (`kind` `file` or `dir`, `path` resolved as the explorer shows it) or null when the path is missing, relative or unreadable. More paths answer 400 `too_many_paths`.

`POST /api/fs/reveal {path}` opens the server machine's file manager on an absolute path: a folder opened, a file selected in its folder. It answers 204, or 404 when the path is missing.

REST errors answer `{"error": code}` with their status.
