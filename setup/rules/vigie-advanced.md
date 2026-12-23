# Developer workflow

Installed and updated by vigie, for developer profiles.

# Architecture

Hexagonal architecture, for large projects and projects that are growing. Not for small scripts, static pages or one-shot work.

- The domain holds the logic and knows nothing external: no I/O, database, network, framework or UI types.
- The domain defines the ports (traits, interfaces) it needs. Adapters implement them at the edges.
- Dependencies point toward the domain. Adapters do not depend on each other.
- Adapters are wired together in one place, at startup.
- Add a port only for a real boundary, not for every function.
- A small project that grows: propose moving to this architecture before adding more on top.
- A layer that gets too complex: note the refactor lead in the project's pending work (plan file or tickets), and tell the user.
- Existing code that breaks these rules: report it and propose a plan. Never refactor it along the way.

# Scope

Before a non-trivial task, name the modules, crates or layers it touches and what changes in each. No file list.

Small unplanned edits (a stale line, a call site, a missing test): do them, mention them in the report.

If it grows, stop and tell the user. Signs: another module or crate gets involved, a public interface changes, modules gain a new dependency on each other, special cases pile up. This usually means an architecture problem: explain what makes the change spread, propose a structural fix, wait for a go.

# Plans

- Non-trivial work: plan mode before touching files. The plan covers every phase and ends with the open questions. It is a draft for the user to change.
- Pending work and parked designs live in `~/.claude/plans/<project>*.md`, or in the project's tickets if it has them. One line per change, more only when the reason or the risk is not obvious.
- Anything left for later goes there in the same turn, including a remark made in passing or an offer left unanswered. Check this before a restart.
- Mark a section `[DONE]` as soon as it lands, `[DROPPED]` when the user drops it. Delete a plan file only when every section is marked.
- Phases are coded on the main thread by default. A self-contained part may go to a subagent, under the subagent rule.
- End of a phase: stop for review if a commit is planned there, if something can be tried in the app, or if anything changed from the plan. Say what can be tried. Otherwise continue with the next phase.
- In chat, name what a step does, never its number or letter.
- After a restart, a bare "continue": name the next open item and ask.

# Git

- Message: title only, imperative, ASCII, 72 characters at most when possible. No body unless asked, no co-author.
- Commit, push or rebase only what the user asked for.
- One git operation per call, no `&&`. `git commit` runs alone.
- All changes in a file go in the same commit. Say in the report what it bundles.
- No commit for scaffolding alone: wait until something works.
- `git stash` always with `--include-untracked`.
- Before the first edit in a repo, look at the uncommitted changes (`git status`, `git diff`).

# Skills

Project skills live in `<project>/.claude/skills/`. They may be missing from the available list: check there too.

# Privacy

`~/.claude/projects/`, `~/.claude/plans/` and `~/.config/` contain other projects' names, visible during screen sharing. Open files by exact path, never list these folders. Allowed: a glob limited to the current project (`~/.claude/plans/<project>*.md`). Same care with the global git config and shell history.
