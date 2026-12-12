import { mkdirSync } from 'node:fs';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createLogger } from './logger';
import { writePortFile } from './port-file';

// The Claude Code CLI (used by the Agent SDK) needs a writable HOME. In the container HOME points
// into a tmpfs that may not exist yet when running under an arbitrary --user UID; the launcher's
// native mode points it at a temporary folder, so the user's own ~/.claude is never touched.
if (process.env.HOME) mkdirSync(process.env.HOME, { recursive: true });

const config = loadConfig();
const log = createLogger(config.logLevel);
const app = await buildApp(config, { logger: log });

// Ctrl+C reaches the server and the native launcher, which then also sends SIGTERM: close once.
let closing = false;
const shutdown = async (signal: string) => {
  if (closing) return;
  closing = true;
  log.debug(`${signal} received, shutting down`);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

// Inside the container this address isn't the one the browser uses (the launcher prints that).
const address = await app.listen({
  host: config.host,
  port: config.port,
  listenTextResolver: () => '',
});
log.debug(`Server listening at ${address}`);
// Native mode: the launcher starts the server on port 0 and reads the port it got from this file.
if (process.env.SLIDESMITH_PORT_FILE) {
  await writePortFile(process.env.SLIDESMITH_PORT_FILE, app.server.address());
}
log.info(`slidesmith ${config.version} is editing ${config.hostDeckPath}`);
