# slidesmith

A local, browser-based editor for [reveal.js](https://revealjs.com) presentations. It runs in Docker
and edits the deck in whichever folder you point it at. Decks stay plain reveal.js HTML that opens
without slidesmith.

> Status: Phase 0 (skeleton). The editor shows the deck folder status and a sample preview.
> See `CLAUDE.md` for the spec and roadmap.

## Requirements

- macOS or Linux, with Docker running (Docker Desktop on macOS)
- `curl`, `bash`
- For development: Node 24+

## Install and run

```sh
git clone <this repo> slidesmith && cd slidesmith
./install.sh                 # symlinks the launcher into ~/.local/bin
slidesmith ~/talks/my-deck   # first run builds the Docker image (a few minutes)
```

The launcher binds the editor to `127.0.0.1` on a free port, opens your browser, and stops the
container on Ctrl+C. Options: `--yes` (create the folder without asking), `--no-open`, `--rebuild` (force a rebuild; the image is rebuilt automatically when the slidesmith sources change, e.g. after `git pull`).

### AI features (optional)

slidesmith uses your Claude subscription through the Claude Agent SDK (no API key):

```sh
claude setup-token
(umask 077; printf '%s' '<token>' > ~/.config/slidesmith/token)
```

The token is passed to the container as an environment variable. It is never written to the deck
folder, logs or exports.

## Development

```sh
npm install
npx playwright install chromium firefox webkit
npm run dev          # server on :3000 + Vite on :5173, deck folder ./dev-deck
npm test             # unit + HTML round-trip tests
npm run test:e2e     # browser checks (Chromium, Firefox, WebKit)
npm run lint         # ESLint + Prettier + TypeScript
npm run docker:build && npm run test:launcher
```
