// Development: run the server (tsx watch, port 3000) and the Vite dev server (port 5173, proxies
// /api, /deck, /vendor and /sample to the server). The deck folder defaults to ./dev-deck.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const deckDir = resolve(process.env.SLIDESMITH_DECK_DIR ?? 'dev-deck');
mkdirSync(deckDir, { recursive: true });
const env = { ...process.env, SLIDESMITH_DECK_DIR: deckDir };

const children = [
  spawn('npm', ['run', 'dev', '-w', '@slidesmith/server'], { stdio: 'inherit', env }),
  spawn('npm', ['run', 'dev', '-w', '@slidesmith/editor'], { stdio: 'inherit', env }),
];
const stop = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) =>
  c.on('exit', (code) => {
    if (code) stop();
  }),
);
