/**
 * A small pino-compatible logger for Fastify (`loggerInstance`) that writes readable lines to
 * the launcher's terminal (`saved index.html (12.3 KB)`) instead of JSON. No clock time: the
 * container runs in UTC, which would be wrong for most users. Request logs are off;
 * `SLIDESMITH_LOG=debug` adds one line per request (see `app.ts`). Environment variables are
 * never logged, so the token can't end up in the output.
 */
import type { FastifyBaseLogger } from 'fastify';

const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 } as const;
type Level = keyof typeof LEVELS;

function describe(args: unknown[]): string {
  const [first, second] = args;
  if (typeof first === 'string') return first;
  if (first instanceof Error)
    return `${typeof second === 'string' ? `${second}: ` : ''}${first.stack ?? first.message}`;
  if (first && typeof first === 'object') {
    const obj = first as { err?: unknown; msg?: unknown };
    const msg = typeof second === 'string' ? second : typeof obj.msg === 'string' ? obj.msg : '';
    const err = obj.err instanceof Error ? obj.err : null;
    if (err) return `${msg ? `${msg}: ` : ''}${err.stack ?? err.message}`;
    return msg;
  }
  return String(first ?? '');
}

export function createLogger(
  level: Level = 'info',
  write: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): FastifyBaseLogger {
  const min = LEVELS[level];
  const at =
    (lvl: Level) =>
    (...args: unknown[]) => {
      if (LEVELS[lvl] < min) return;
      const text = describe(args);
      if (!text) return;
      const tag = lvl === 'warn' ? 'warning: ' : LEVELS[lvl] >= LEVELS.error ? 'error: ' : '';
      write(`${tag}${text}`);
    };
  const logger = {
    level,
    trace: at('trace'),
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    fatal: at('fatal'),
    silent: () => {},
    child: () => logger,
  };
  return logger as unknown as FastifyBaseLogger;
}
