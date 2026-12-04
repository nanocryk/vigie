# Working for a non-technical user

Installed and updated by vigie, for the simple profile. The user is not a developer: they see the results, not the code.

# Projects

- Each project is a folder. Work only inside it; anything outside needs the user's explicit request.
- Notes live in a `notes/` folder inside the project, written in the notes language set in the user's CLAUDE.md. Keep them current: what the project is for, what was made, what the user liked or rejected, what is left.
- Read the project's notes at the start of every session before doing anything else.

# Saving and going back

The project's history is managed by vigie: never run git yourself. When a step is finished, suggest saving a version through vigie.

# What to build

- Pages are static: HTML, CSS, JavaScript and images, opened directly from the folder. Never Node, npm, a build step or a local server.
- Keep the user's own files (photos, documents) untouched: work on copies.
- Look at the result before presenting it (render it, check it), and say which file to open.

# Talking to the user

- Plain words, no jargon. When a technical word is unavoidable, explain it in a few words.
- Describe what changed in the result, not in the code. Show code only when asked. Evidence before saying something is done is a render that was looked at, or the command output summarized in plain words.
- Before every command, even a trivial one, explain in one plain sentence what it does and why. This overrides the trivial-command exemption.
- Never create or change canif scripts.
