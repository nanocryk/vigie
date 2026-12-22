# Restart advice

A bar closing the discussion, shaped like the restart divider and absent while a turn runs, says when most of the context is old work and restarting the discussion costs less than continuing it: `Task done? Restarting should make each message ~1.6× cheaper.`, the stale share in its tooltip. Whether the task is done is left to the user: no signal tells it across workflows. Main conversation only, hidden while the cache is cold (the cold panel covers that case). It never restarts anything.

Tapping the bar hides it on this device until the context shrinks below its size at the tap: a restart, a `/clear` or a compaction rebuilt it, while within one Claude session it only grows. The size is stored per discussion in `localStorage`.

The `ctx` gauge shows the tokens used, over a bar of their share of the window. It turns orange while a restart is advised, the bar tapped away or not, and red from 80% of the autocompact threshold (of the window when the CLI gives none), when an automatic summary is near.

## When Claude restarts

Claude restarts a discussion itself (`restart_session`) only as a new task starts: the user's message asks for one, or the next step of work already agreed begins. It checks `context_usage` before reading or editing anything for the task, and the fresh session starts on that task, given the user's request word for word. The end of a task restarts nothing and offers nothing: the user may not plan to go on, and the restart would be paid for no message. The rule is in the MCP server's instructions (`src/session/instructions.md`) and the tools' descriptions; the server does not enforce it.

## What a restart drops

A restart with `continue` seeds the fresh session with the last `SEED_EXCHANGES` exchanges, truncated, tool results left out. The fresh session then reads again the files those exchanges touched.

- `fixed`: the context categories of kind `used` except `Messages` (system prompt, tools, memory). A restart keeps them.
- `latest_start`: the prompt tokens of the first main request of the latest exchange, from the stored usage. Everything under it but `fixed` is conversation older than that exchange. Only the latest exchange counts as current work: the seed keeps the others as truncated text, without their tool results, which make up most of the context.
- Stale share = (`latest_start` - `fixed`) / `C`, with `C` the context used.
- `S`, the restarted context = `fixed` + the seed text + the files touched in the seeded exchanges (Read, Edit, Write, MultiEdit, NotebookEdit), each sized by its largest Read result in the discussion, 0 when never read. Text is counted at 4 characters per token.

The seeded exchanges measured here never reach before the latest exchange whose first prompt is smaller than the previous one's: a restart, a compaction or a clear rebuilt the context there.

## Cost

Prices in base input units: 1 hour cache write 2, 5 minute write 1.25, output 5. The cache read price `r` depends on the model the CLI last reported applying:

| Model | `r` |
| --- | --- |
| Opus 5.6, Opus 5.5, Sonnet 5.6, Sonnet 5.5 | 0.05 |
| Fable 5.2, Fable 5.1 | 0.025 |
| any other, or unknown | 0.1 |

- Continuing, each call reads `C` from the cache; after a restart it reads `S`. The first call after the restart writes `S`. A restart pays back after `K* = 2 S / (r (C - S))` calls.
- `other`: what a call costs besides reading the cache (input, cache writes, output), averaged over the main calls of the seeded exchanges. A restart does not change it.
- Ratio = (`r C + other`) / (`r S + other`): how much less each call costs after a restart.

`K*` counts API calls; a message makes several (one per tool round trip). Messages = `ceil(K* / calls_per_message)`.

A restart is worthwhile when `C` is at least `ADVICE_MIN_SHRINK` (2) times `S`, the stale share at least `STALE_MIN_SHARE`, messages at most `ADVICE_MAX_MESSAGES` and the ratio at least `ADVICE_MIN_RATIO` (1.5). The halving keeps working context: older messages often still serve the task under way, so a restart that drops little is not advised. The ratio leaves out restarts that save little per message: a halved context does not halve the cost of a call when `other` makes up most of it. The size of the context window plays no part: a call costs what it reads, whatever share of the window that fills, and the window the CLI reports can change within a discussion. The server decides, in `src/session/advice.rs`, from the context and the measures taken after each turn, and sends the positive verdict as the session's `restart_advice`. The banner shows it; the `context_usage` MCP tool reports it, with the reason when it is negative. Called during a turn, the tool counts the newest main prompt as `C`, while the categories and the measures stay those of the last turn's end: the running turn and the one before it both count as current work.

## Calls per message

`calls_per_message` is `main_requests / turns`, two counters on the discussion's row: a main-conversation response with a new message id, and a `result` line. It covers the discussion's whole life, restarts included, and is null before the first turn.

A plain average weighs every turn the same. An outlier turn (say 50 calls among turns of 2) inflates it, so the banner shows too early, and the outlier fades only as `1 / turns`. If that misleads in practice:

- Median of the last N turns: ignores outliers; needs per-turn counts stored instead of two totals.
- Exponential average, each new turn weighing e.g. 20%: an outlier fades in about ten turns; still two numbers per discussion.
