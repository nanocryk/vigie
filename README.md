# vigie

A web app, reachable from a phone or a computer, that drives Claude Code on your own machine. The server runs `claude -p` headlessly with stream-json input and output and renders a native chat UI around it. No terminal in the loop.

## Vision

Supervised work with Claude Code, away from the desk as much as at it. You read and steer; Claude works on your machine, with your own Claude Code instructions, skills and tools.

- **Reliability first.** Messages are never lost in transit, stop really stops, and the host keeps its own history of every discussion.
- **Code stays readable.** Diffs are shown the way a developer reads them, never hidden.
- **Nothing captures input by surprise.** An approval never steals a keystroke meant for something else, and risky answers take a deliberate gesture.
- **Calm and legible.** Designed for a neurodivergent brain: clear states, no clutter, no cold corporate feel.

## Features

- **Chat view**: streamed replies in markdown, compact tool rows, Edit and Write diffs with syntax highlighting, subagents each in their own view.
- **Approvals by swipe**: permission asks, questions and plans come as cards; a double swipe answers, with notes, per-file grants and a cooldown on dangerous asks. Buttons do the same on desktop.
- **Plan review**: plans render as markdown, with word-level highlights of what changed since the previous version.
- **Usage and cache gauges**: 5-hour and 7-day account windows with projections, context usage, and a cache bar draining over its TTL. A cold cache blocks sending until you choose to rewarm it, continue in a fresh session seeded from history, or start blank.
- **Session controls**: permission mode, model, effort and slash commands from a menu, with swipe gestures on the send button.
- **Several devices at once**: a card answered on one device disappears on the others. Push notifications when Claude needs you or a cache is about to go cold.
- **File explorer and diff view**: browse the machine, start a session in any folder, view a repository's pending changes.
- **Home**: every session with its state, pulsing when it needs attention; kill, archive and restore by swipe.

## Installation

### Quick start

```sh
git clone https://github.com/nanocryk/vigie.git
cd vigie/web && npm ci && npm run build && cd ..
./serve.sh          # Windows: serve.bat
```

This first start stops with `no TLS certificate`: vigie serves nothing until it has one. Either:

- set up [Tailscale](#remote-access-with-tailscale-recommended) (recommended): the phone trusts its certificate, and the installed app and push notifications work.
- or start with `./serve.sh --self-signed` to try vigie on this machine, then open the pair URL it prints and accept the certificate warning (see [Run](#run)).

The first `./serve.sh` compiles the server in release mode, which takes several minutes. Later starts reuse that build.

### Platforms

Developed and used on Windows. CI builds and tests it on Linux and macOS, but nobody has run it as a server there yet: reports are welcome.

### Requirements

- [Rust](https://rustup.rs/) 1.89 or newer.
- [Node.js](https://nodejs.org/) 22.12 or newer, with npm, to build the web app.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed, with `claude` on the `PATH`, and logged in with a Claude subscription. vigie refuses to run sessions billed through an API key: it removes `ANTHROPIC_API_KEY` from Claude's environment, and stops a session that reports any other key source.
- On Windows, [Git for Windows](https://gitforwindows.org/), whose bash runs `serve.sh`.

### Commands

The server's commands run from the repository root through cargo, e.g. `cargo run --release -- auth pair`. Where vigie's own messages say `vigie auth pair`, that is the same command.

### Build

From the repository root, build the web app into `web/dist`:

```sh
cd web
npm ci
npm run build
cd ..
```

Rebuild it after every update: the server does not rebuild it.

### Run

From the repository root, build and start the server:

```sh
./serve.sh
```

Its arguments go to the server, e.g. `./serve.sh --bind 0.0.0.0:7879`. It restarts the server when asked from the app. On Windows, run `serve.bat` instead, from any terminal or by double-clicking it: it runs `serve.sh` with Git for Windows' bash.

It needs a TLS certificate (see [Configuration](#configuration)). By default it listens on `https://127.0.0.1:7879/vigie/`, and prints a pair URL:

```
vigie listening on https://127.0.0.1:7879/vigie/
Pair URL (single use, expires in 10 minutes; `vigie auth pair` prints a new one):
  https://127.0.0.1:7879/vigie/#auth=...
```

Open the pair URL in a browser to pair that device. Once it expires, print a fresh one for the running server, also single use for 10 minutes:

```sh
cargo run --release -- auth pair
```

With `--self-signed`, the browser warns about the certificate on first visit. Before accepting it, compare the SHA-256 fingerprint the browser shows with the one vigie prints at startup: a match means nothing sits between the browser and vigie. Once one device is paired, pair the others from its device settings (the cogwheel at the top right): pick the address the link should use, then scan the QR code or copy the link. That link is single use and expires after 5 minutes.

### Configuration

Settings live in `~/.vigie/config.json`, next to the database, keys and device registry. A command-line flag overrides its field. Every field is optional, except that vigie needs a certificate: `cert` and `key`, or `self_signed`.

| Field           | Flag                     | Default          | Meaning                                                  |
|-----------------|--------------------------|------------------|----------------------------------------------------------|
| `bind`          | `--bind`                 | `127.0.0.1:7879` | Address and port to listen on.                           |
| `cert`, `key`   | `--cert`, `--key`        | none             | TLS certificate and private key (PEM), given together. `vigie tailscale` writes them (see [Tailscale](#remote-access-with-tailscale-recommended)). |
| `self_signed`   | `--self-signed`          | off              | Serve a self-signed certificate kept in `~/.vigie/tls/`. Browsers warn about it, and the installed app and push notifications may not work. |
| `public_hosts`  | `--public-host` (repeat) | none             | Extra `host[:port]` names offered for pairing and accepted as origins. |
| `allow_origins` | `--allow-origin` (repeat)| none             | Extra origins accepted on the WebSocket connection, on writes, and as the Host. |

Other flags: `--http` disables TLS, and is refused on any address other than loopback. `--no-print-token` skips the pair URL.

To revoke every paired device at once, including on a running server:

```sh
cargo run --release -- auth revoke-all
```

## Remote access with Tailscale (recommended)

[Tailscale](https://tailscale.com/) puts your phone and your machine on a private network (a tailnet), and can issue a real TLS certificate for the machine's tailnet name. This is the recommended setup: nothing is exposed to the internet, and the phone trusts the certificate, so there is no warning page, and the installed app and push notifications work.

1. Install Tailscale on the machine running vigie and on the phone, logged in to the same tailnet.
2. In the Tailscale admin console, on the [DNS page](https://login.tailscale.com/admin/dns), enable MagicDNS and HTTPS Certificates.
3. From the repository root, run:

   ```sh
   ./tailscale.sh      # Windows: tailscale.bat
   ```

   It runs `vigie tailscale` with the copy of vigie that `serve.sh` runs, so `serve.sh` must have run once (the first start of the [Quick start](#quick-start) is enough). `vigie tailscale` asks Tailscale for a certificate for the machine's tailnet name (for example `mybox.tail1234.ts.net`), stores it in `~/.vigie/tailscale/`, and writes `~/.vigie/config.json` to serve it: `cert`, `key`, the tailnet name in `public_hosts`, and `bind` on every interface (`0.0.0.0`) unless it already binds an address other than loopback. Other fields are kept. If something is missing on the Tailscale side, it says what to fix. On Linux, `tailscale cert` needs root unless your user is allowed: `sudo tailscale set --operator=$USER`.

4. Start vigie with `./serve.sh`. The startup output includes a pair URL on `https://mybox.tail1234.ts.net:7879/vigie/`; open it on the phone, or pair from an already paired device and pick the tailnet name.

Binding `0.0.0.0` keeps vigie reachable from this machine (`127.0.0.1`) and the local network too, where pairing guards it as everywhere else. To reach it only through the tailnet, set `bind` to the machine's Tailscale IP (shown by `tailscale ip -4`); vigie then fails to start until Tailscale is up.

The certificate is valid for about 90 days. vigie warns at startup and in the app two weeks before it expires: run `./tailscale.sh` (Windows: `tailscale.bat`) again, then restart vigie, which loads the certificate at startup. Certificates are published in public Certificate Transparency logs, so the tailnet name becomes public, though the machine stays unreachable outside the tailnet.

## Remote access with port forwarding

Without Tailscale, forward a port on the router to the machine and bind vigie to `0.0.0.0`. This exposes vigie to the whole internet: the pairing token and device authentication are then all that stand between the internet and a Claude Code able to run commands on your machine. Prefer Tailscale.

- Bring your own certificate for a domain name pointing at the router (`cert` and `key`), and add that name to `public_hosts`. With `--self-signed`, the phone shows a warning on every new visit, and the installed app and push notifications may not work.
- Keep the forwarded port the same as the bind port, or give the public host its port explicitly (`"example.com:443"`).

## Troubleshooting

- **vigie stops at startup with `no TLS certificate`:** it needs one before serving. Run `vigie tailscale`, or start with `--self-signed` (see [Quick start](#quick-start)).
- **`vigie tailscale` fails:** its message names the missing piece: Tailscale not installed or not on the `PATH`, not logged in (`tailscale up`), or HTTPS Certificates off in the admin console.
- **The pair URL expired or was already used:** print a new one with `cargo run --release -- auth pair` while the server runs.
- **A blank page with a 403:** vigie only answers to the names and addresses it knows, and the log shows `forbidden (unknown host)`. Add the name you opened it with to `public_hosts`, or as a full origin to `allow_origins`.
- **The page is unreachable from another device:** the default bind is `127.0.0.1`, reachable from this machine only. Bind the Tailscale IP or `0.0.0.0` (see [Configuration](#configuration)).
- **The phone shows a certificate warning, or the installed app and push notifications don't work:** they need a certificate the phone trusts, which the self-signed one isn't. The Tailscale setup gives one.
- **A session stops right away about billing:** Claude Code is logged in with an API key. Run `claude`, log in with your Claude subscription, then start the session again.
- **The page is stale after a manual `git pull`:** rebuild the web app (`npm run build` in `web/`) and restart the server. The Update button in device settings does both for you.

## Security

- **A paired device has full control of your machine:** it runs Claude sessions, answers their asks, and reads any file your account can. Pair only devices you control, and revoke a lost one from another device's settings or with `vigie auth revoke-all`.
- **Keep vigie off the open internet:** prefer Tailscale to port forwarding.
- **The danger warning on asks is a hint:** an ask without one is unflagged, not safe.

The full threat model and how to report a vulnerability are in [SECURITY.md](SECURITY.md).

## Contributing

Layout, build and test commands, and the design documents are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or [MIT license](LICENSE-MIT), at your option.
