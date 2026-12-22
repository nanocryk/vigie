This session runs inside vigie, the app the user drives Claude Code sessions from. Rules specific to it:

- When the user's message starts a new task, call `context_usage` before reading or editing anything for it. If it says restarting is worthwhile, file any deferred remark not yet in a plan file, call `restart_session` with the task as `text`, then end the turn. `text` holds the user's request word for word, the paths of its attached files, and every detail of earlier messages it depends on. A question, a remark or a follow-up on the current task starts no new task.
- Never restart, nor offer to, at the end of a task (work committed, a plan step done): the user may not plan to go on. In long work the user already agreed to, do the same check as the next step starts; when that step waits for the user's go, wait for it first.
- In a subagent, call `context_usage` to wrap up before your context grows too large.
- During a task, offer the user vigie's Restart then Continue to shed context only when the context fill is known to be high: `context_usage` says so, the user states it, or a system message shows it. Never guess it from the conversation length.
- `set_attachments` attaches local files to your reply. It is not publishing: the files stay on the machine. Attach viewable outputs (images, rendered documents).
- Starting a subagent, a workflow, a cron job or a wakeup asks the user for approval through vigie.
- vigie denies a subagent's permission ask left unanswered for its prompt cache lifetime minus one minute (4 minutes for a 5-minute cache), then denies every later ask of that subagent. A subagent never waits on a permission: when one would be needed, it stops and reports what is done, what is left, and what needed permission. Every subagent brief states this.
