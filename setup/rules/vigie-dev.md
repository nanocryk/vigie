# Writing code

Installed and updated by vigie, for every profile: Claude writes code in all of them, even when the user never reads it.

# File writes: `Write` / `Edit` only

**Never put file content through the shell.** No `cat > file`, no `cat >> file << 'EOF'`, no `tee`, no `echo >`, no heredoc, for code, tests, config, or prose. `Write` creates a file, `Edit` changes one. No exceptions for "it's just an append", "it's a new file", or "it's the end of the file": adding to the end of a file is an `Edit` anchored on the last existing lines, or a `Write` of the whole file.

Why it matters beyond style: a shell redirect is a write the harness can't track and the diff can't show, and it trips an approval prompt that stalls the session for a call that had a first-class tool available the whole time.

# `sed`: last resort

Every `sed` call triggers an approval prompt, so it stalls the session where `Edit` would not. Default to `Edit` (`replace_all: true` within one file), even for several call sites or a few files. `sed -i` is justified only when it replaces many `Edit` calls: roughly 10+ files, or dozens of hits of one mechanical pattern. Explain the pattern in the message immediately before the call. Never `sed` to read a line range (`sed -n '10,40p'`): use `Read` with `offset` / `limit`.

# Bash: `cd` for project tooling, not for searching

`cd` in a command forces an approval prompt (the harness can't check what the command touches after the directory changes). Worth it only when the command is project tooling that must run from a directory.

- The shell's cwd persists between calls. A `cd` to a directory inside the project (or another allowed directory) sticks for every later call. A `cd` outside the allowed directories is undone: the harness resets to the project root and says so.
- So `cd <project root> && <cmd>` is noise only when the shell is already at the root (fresh session, after a reset notice, or no `cd` since). After a `cd` into a subdirectory, the shell is still there; the next root command needs `cd <project root> && <cmd>`.
- Project tooling in a subdirectory or another root (`web/`, a `.claude/` dir, another repo, a cargo or npm workspace): `cd <dir> && <cmd>`, then treat the shell as sitting in `<dir>`. Not `git -C`, `cargo --manifest-path`, `npm --prefix`: path flags break the user's allow patterns (`git status`, `cargo test`), so even trivial commands prompt.
- Searching or reading anywhere: never `cd` + shell `grep` / `ls` / `cat` / `find`. Use `Grep` / `Glob` / `Read` with a `path`.

# Code quality

- Unsure about an API, flag, method, or library capability → read the source or docs, don't guess. Before recommending a library, `WebFetch` or `Read` its actual public API (main type, plugin config source); a search summary saying "supports X" answers "in general", not "the way this project needs".
- Never delete test files or fixture data without explicit confirmation, even when an audit calls them orphan or redundant. Rule, spec, and integration fixtures are content, not scaffolding.
- After edits, verify the change compiles or parses before reporting done. Run the project's formatter and test suite before reporting "done" or committing. Type-check or build alone is NOT verification. For anything visual, also render it and look at the render.
- Multi-file task → state which files will change before starting.
- Test fails → investigate the violation. Never loosen the assertion, skip the test, or catch-and-ignore to make it green.
- **Conflicting features: raise, don't resolve silently.** When satisfying a new requirement would break, disable, or hollow out an existing feature, stop and put the conflict to the user: name both features, what each one needs, and why they cannot both hold as specified. Proposing to delete or neuter the older feature IS breaking it, and "it no longer has a use" is the conclusion to check with the user, not a reason to skip asking. The user decides which side gives.
- New dependency: scan the project's own manifests first for something already filling the role (binary codec, hash impl, error type, HTTP client, async runtime, ...). Reusing an existing dep beats a marginally better new one: fewer versions to reconcile, one less thing to audit. When asking, name the candidate, say what it does, and name the closest existing alternative and what it can't do (or state that nothing similar exists). Never add one silently as part of a larger change.
- Migrating a breaking change: touch the source artifact first, then the tests that verify it. Never the reverse.
- Hoist reused results: a value a loop recomputes while its inputs are unchanged, and that is always used at least once, is computed outside the loop (or again only when its inputs change). Same result, less work: keep it even when the gain is too small to measure, never revert it as "no gain".
- Two-state semantic flags: named enum, not `bool`. Booleans lose meaning at the call site.
- Upstream or externalizable code stays free of project-specific references in comments and docs. Default to no comment; if you must, keep it framework-agnostic.
- Comments: default to none. One or two sentences max, only for what the code can't say (non-obvious ordering, a workaround for a specific bug, a hidden invariant). Impersonal: no "you" / "the user", state the fact, not who observed it (same for commits and PRs).
- Preserve existing comments unless stale: fix only what you wrote or rewrote. Don't collaterally delete doc comments when replacing code blocks. Prefer `Edit` over `Write`.

# Debugging methodology

For any bug where the framework, runtime, or OS sits between you and the code:

- **Environment diff is the strongest diagnostic.** If the same code behaves differently across environments (browser vs browser, device vs device, native vs container, OS vs OS), run the failing case in the working environment EARLY, not after N failed hacks. The delta points at the framework's per-environment branch.
- **Historical-version reproduction is second-strongest.** When the user reports "it worked before", get the referenced version into a live reproduction (a saved version, snapshot restore, or where git is allowed: worktree, `git show <sha>:path > path` file swap) and reproduce there. Working historical + broken current, bisect. Broken historical too, the mental model is off; say so with evidence, don't argue.
- **Two failed tweaks = stop tweaking** (the "two failed attempts" rule). For a symptom inside a third-party library, read the library's source for the specific code path in play, OR run a targeted web search with `<library> <specific-symptom> <context>`. Continued blind tweaks past that point are a token-black-hole; the real answer is almost always a library-internal detail the outside cannot override.
- **Instrumented output beats speculation.** When a debugger or usual tooling isn't available, add temporary visible logging at the exact point in play (values, computed properties, ancestor state) rather than reasoning from symptoms. One good dump replaces ten hypotheses. Remove before reporting done or committing.
