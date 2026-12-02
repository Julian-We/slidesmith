import { mkdirSync } from 'node:fs';
import { buildApp } from './app';
import { loadConfig } from './config';

// The Claude Code CLI (used by the Agent SDK) needs a writable HOME. In the container HOME points
// into a tmpfs that may not exist yet when running under an arbitrary --user UID.
if (process.env.HOME) mkdirSync(process.env.HOME, { recursive: true });

const config = loadConfig();
const app = await buildApp(config, { logger: true });

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
app.log.info(`deck folder: ${config.hostDeckPath}`);
