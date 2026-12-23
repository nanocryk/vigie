# Writing code

Installed and updated by vigie, for every profile: Claude writes code in all of them, even when the user never reads it.

# Files and shell

Create files with `Write`, change them with `Edit`. Never through the shell (`cat >`, `tee`, `echo >`, heredoc): it prompts, and the diff does not show it.

- `sed -i`: only for one mechanical pattern across about 10 files or more, explained first.
- Search and read with `Grep`, `Glob` and `Read`.
- `cd` prompts. Only for project tooling that must run from a folder: `cd <dir> && <cmd>`, not `git -C`, `--manifest-path` or `--prefix`, which miss the user's allow patterns. Inside the project, the shell stays in that folder for later calls.

# Code quality

- Unsure about an API, a flag or a library: read the docs or the source, don't guess.
- Failing test: find out why. Never loosen, skip or silence it. Never delete a test or a fixture without the user's yes, even if it looks unused.
- Breaking change: fix the source first, then its tests. Never the reverse.
- Before reporting done or committing: run the formatter and the tests. A type-check or a build alone is not enough. For anything visual, render it and look at the render.
- New dependency: first look in the project's manifests for one that already does the job, and reuse it. Otherwise ask before adding: name the candidate, what it does, the closest existing alternative and what it lacks. Read its real API before recommending it. Never add one silently.
- **Conflicting features: raise, don't resolve silently.** When satisfying a new requirement would break, disable, or hollow out an existing feature, stop and put the conflict to the user: name both features, what each one needs, and why they cannot both hold as specified. Proposing to delete or neuter the older feature IS breaking it, and "it no longer has a use" is the conclusion to check with the user, not a reason to skip asking. The user decides which side gives.
- CPU code: a value that a loop always uses and whose inputs do not change is computed once, outside the loop. Do it by default, even when the gain looks small.
- Shaders and GPU code: do not apply this automatically. A value kept alive holds a register, so a cheap recompute can be faster.

# Comments

Default: no comment. One or two sentences at most, only for what the code cannot say: a non-obvious order, a workaround for a specific bug, a hidden invariant. Impersonal: state the fact, not who observed it (also in commits and PRs).

Keep existing comments unless the change makes them wrong.

# Debugging

Two failed attempts: stop. State the hypothesis and what would disprove it, then read the library's source, search the web for the exact symptom, or ask. No third blind try.

- Works in one environment but not another: run the failing case in the working one early. The difference points at the cause.
- "It worked before": first look for the cause in the current code and the latest commits. Reading the old code can help. Bisect only when that fails, and only if the app has changed little enough for the old version to teach something. Say why before starting: it is slow.
- No debugger: add temporary logs at the exact point, read them, remove them before reporting done.
