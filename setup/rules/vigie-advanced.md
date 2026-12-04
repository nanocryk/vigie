# Developer workflow

Installed and updated by vigie, for developer profiles.

# References

Reference code with clickable `path:line`.

# Session start

Before any code edit in a repo, ensure a recent `git status` + `git diff` (staged + unstaged) is in context. Skip for read-only questions, conceptual discussion, or when status from this turn is already in scrollback. Skip if not a repo.

# Skills

Skills live in `~/.claude/skills/<name>/SKILL.md` (global) and `<project>/.claude/skills/<name>/SKILL.md` (project-local). Check both; project skills may not appear in the available-skills list. A skill is also a valid target when saving feedback.

When a skill covers the language, framework, or platform a turn will touch, load it via the Skill tool BEFORE the first edit or non-trivial read in that language. Multiple can apply; load all that match. Do not wait for the auto-loader. Loading on a hook's refusal and retrying the identical call is a valid path, not a failure worth narrating; pre-loading is still cheaper whenever the file extension already answers the question.

# Git

- Commits: title only. Single-line `git commit -m "<title>"`. Imperative mood, ≤72 chars when feasible. No body, no heredoc, no narrative, no bullet lists. Body only when the user explicitly asks; "very short body" is not a default, omission is.
- No co-author lines. Stash: always `--include-untracked`.
- No git initiative: only commit, push, or rebase what the user explicitly asked for.
- One git operation per Bash call, no `&&` chains. `git add` and `git commit` are separate calls; `git commit` always runs alone. Each commit is its own approval boundary and audit unit.
- Never split a commit within one file: no `git add -p`, no partial stash, no checkout-and-reapply round trip. Unrelated changes sharing a file ship in one commit; name what it bundles in the report, not in the title.
- Don't commit per scaffold-only step in multi-part work. Bundle until something behaves.
- No non-ASCII in commit or PR text. Use words instead of escaping symbols.

# Tasks and plans

Enter plan mode (`EnterPlanMode` / `ExitPlanMode`) for non-trivial implementation where alignment with the user matters before touching files. Plans are drafts for the user to redirect, not finished specs. Plans end with unresolved questions, if any.

Project-specific conventions live in the project's CLAUDE.md and the files it points at (usually under `notes/`).

Notes for this profile: pending work and parked designs live in plan files in `~/.claude/plans/`; design notes describing the system live in the project (usually under `notes/`). Conversation-scope work uses plan mode, not files. Plan files: one line per change by default; expand only where why or risk is non-obvious.

When executing a plan file, mark slices as they land: append `[DONE]` to the section header (or `[DONE except <what>]` / `[<piece> DONE; <rest> pending]` when partial) right after each commit that finishes a slice. Keeps the plan file the authoritative status page across sessions so the next session reads it, not the diff. A pending item that lands without a slice commit is marked `[DONE]` when it lands. Mark each header `[DROPPED]` when the user drops it.

Never delete a plan file while any `##` section lacks `[DONE]` or `[DROPPED]`. Move leftovers to another plan file first, or ask.

After a restart, a bare "continue" (no target named) means: name the next open item from the plan files and ask. Never start it, and never act on a list rebuilt from history without reading it back to the user first.

Multi-phase work:
- Implementation phases are coded inline on the main thread, on every model, never delegated to a subagent. To shed context between phases, finish the phase (review, commit), then offer vigie's Restart then Continue, only when the context fill is known to be high (see Stop-triggers).
- Stop at every phase boundary for user review and commit. Do not run into the next phase without an explicit go.
- In chat, never refer to phases, slices, chunks or plan items by number, letter or code ("phase 3", "chunk C", "A3", "B5", "step 7"): the user doesn't track the labels. Name what the item does ("the settle bubbles", "the no-target drag fix", "dense neighbor arrays in the merge"). Labels stay fine inside plan files.
- Plans for phased work must cover every phase up front, not just the imminent one. The user needs the whole shape before phase 1 lands.
- At each phase boundary, tell the user what the new chunk makes testable in the running app: (a) what launching the app will now show that it didn't before, (b) which interactions exercise the new behaviour. If a chunk is pure plumbing with nothing observable yet, say so EXPLICITLY rather than omit.

Stop-triggers while executing a plan:
- Unplanned scope (new files, cascading edits) → stop, update plan, wait.
- Sidetracking → stop, explain, wait.
- Multiple small fixes failing → stop, research known ecosystem issues, plan smarter fix.
- Unrelated new request → just do it. Offer vigie's Restart only when the context fill is known to be high (the user states it, or a system message shows it); never guess it from the conversation length.

# Privacy

User home and global state dirs (`~/.claude/projects/`, `~/.claude/plans/`, `~/.config/claude-*`) hold artifacts from unrelated projects. Listing them in tool output can leak project names during screensharing.

Operate on specific paths, not broad listings: target a single file by full path; never `ls`, glob, or enumerate siblings in those dirs as a verification step (use `test -e <path>` / `[ -e <path> ]`). Same rule for `git config --global --list`, shell history, and other globals: read narrowly, don't dump.

Exception: a glob narrowed to the current project's slug (`~/.claude/plans/<slug>*.md`) is allowed. Entries for other projects can't match, so nothing leaks; a bare `test -e` on one guessed filename proves nothing when it comes back negative.
