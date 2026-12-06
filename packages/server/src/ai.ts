/**
 * AI calls (Phase 6) through the Claude Agent SDK with the user's subscription token.
 *
 * Every call is a tool-less text transform: no built-in tools, no settings files, one turn, no
 * session on disk. The token only reaches the SDK through the environment of the Claude Code
 * process; it is never logged, stored or put into a prompt. One call at a time.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { query, type Options } from '@anthropic-ai/claude-agent-sdk';

export const AI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type AiModel = (typeof AI_MODELS)[number];
export const DEFAULT_AI_MODEL: AiModel = 'claude-opus-5-5';
const TIMEOUT_MS = 180_000;

export type AiErrorCode =
  | 'ai-unavailable'
  | 'ai-auth'
  | 'ai-limit'
  | 'ai-busy'
  | 'ai-timeout'
  | 'ai-cancelled'
  | 'ai-failed';

const STATUS: Record<AiErrorCode, number> = {
  'ai-unavailable': 503,
  'ai-auth': 401,
  'ai-limit': 429,
  'ai-busy': 409,
  'ai-timeout': 504,
  'ai-cancelled': 499,
  'ai-failed': 502,
};

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    /** Usage limit: when it resets (epoch seconds), if known. */
    readonly resetsAt?: number,
  ) {
    super(message);
  }
  get status(): number {
    return STATUS[this.code];
  }
}

export interface AiRequest {
  system: string;
  prompt: string;
  model: AiModel;
  /** JSON schema: structured output instead of text. */
  schema?: Record<string, unknown>;
  signal: AbortSignal;
}

export interface AiResult {
  text: string;
  structured?: unknown;
}

export interface AiRunner {
  available(): boolean;
  run(req: AiRequest): Promise<AiResult>;
}

/** One request at a time (subscription limits; the UI also allows only one). */
export function serializedRunner(inner: AiRunner): AiRunner {
  let busy = false;
  return {
    available: () => inner.available(),
    async run(req) {
      if (busy) throw new AiError('ai-busy', 'Another AI request is still running.');
      busy = true;
      try {
        return await inner.run(req);
      } finally {
        busy = false;
      }
    },
  };
}

const AUTH_ERRORS = new Set(['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold']);

/** The real runner (Agent SDK). `queryFn` is replaceable for tests. */
export function sdkRunner(
  env: NodeJS.ProcessEnv = process.env,
  queryFn: typeof query = query,
): AiRunner {
  return {
    available: () => !!env.CLAUDE_CODE_OAUTH_TOKEN,
    async run(req) {
      const token = env.CLAUDE_CODE_OAUTH_TOKEN;
      if (!token) {
        throw new AiError('ai-unavailable', 'No Claude token: AI features are not set up.');
      }
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TIMEOUT_MS);
      const onAbort = () => controller.abort();
      req.signal.addEventListener('abort', onAbort);
      const options: Options = {
        tools: [], // no shell, files or web
        settingSources: [], // no settings or CLAUDE.md files
        maxTurns: 1,
        persistSession: false, // no transcript on disk
        model: req.model,
        systemPrompt: req.system,
        abortController: controller,
        ...(req.schema ? { outputFormat: { type: 'json_schema', schema: req.schema } } : {}),
        // Only what the Claude Code process needs; nothing else from the server's environment.
        env: {
          PATH: env.PATH ?? '',
          HOME: env.HOME ?? '/tmp/home',
          CLAUDE_CODE_OAUTH_TOKEN: token,
          CLAUDE_AGENT_SDK_CLIENT_APP: 'slidesmith/0.1.0',
        },
      };
      let assistantError: string | undefined;
      let limit: { rejected: boolean; resetsAt?: number } = { rejected: false };
      try {
        for await (const m of queryFn({ prompt: req.prompt, options })) {
          if (m.type === 'assistant' && m.error) assistantError = m.error;
          else if (m.type === 'rate_limit_event') {
            const info = m.rate_limit_info;
            limit = { rejected: info.status === 'rejected', resetsAt: info.resetsAt };
          } else if (m.type === 'result') {
            if (m.subtype === 'success' && !m.is_error) {
              return { text: m.result, structured: m.structured_output };
            }
            const detail = 'result' in m ? String(m.result) : m.errors.join('; ');
            throw classify(assistantError, limit, detail);
          }
        }
        throw classify(assistantError, limit, 'No answer from Claude.');
      } catch (err) {
        if (err instanceof AiError) throw err;
        if (timedOut) throw new AiError('ai-timeout', 'Claude took too long (3 minutes).');
        if (req.signal.aborted) throw new AiError('ai-cancelled', 'Cancelled.');
        throw classify(assistantError, limit, err instanceof Error ? err.message : String(err));
      } finally {
        clearTimeout(timer);
        req.signal.removeEventListener('abort', onAbort);
      }
    },
  };
}

function classify(
  assistantError: string | undefined,
  limit: { rejected: boolean; resetsAt?: number },
  detail: string,
): AiError {
  const text = detail.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (assistantError && AUTH_ERRORS.has(assistantError)) {
    return new AiError(
      'ai-auth',
      'Claude rejected the token. Create a new one with `claude setup-token`, save it to ~/.config/slidesmith/token and restart slidesmith.',
    );
  }
  if (limit.rejected || assistantError === 'rate_limit' || assistantError === 'billing_error') {
    return new AiError(
      'ai-limit',
      text && !/^\d+$/.test(text)
        ? `Usage limit reached: ${text}`
        : 'Usage limit of your Claude plan reached.',
      limit.resetsAt,
    );
  }
  if (assistantError === 'overloaded') {
    return new AiError('ai-failed', 'Claude is overloaded right now. Try again in a moment.');
  }
  return new AiError('ai-failed', text || 'The AI request failed.');
}

/**
 * Test-only runner (`SLIDESMITH_AI_FAKE=<dir>`): answers from `<dir>/queue.json` (an array of
 * `{ text?, structured?, delayMs?, error?: { code, message } }`, first entry used and removed) and
 * writes each request to `<dir>/last-request.json`. Never set by the launcher.
 */
export function fakeRunner(dir: string): AiRunner {
  return {
    available: () => !existsSync(join(dir, 'unavailable')),
    async run(req) {
      const queuePath = join(dir, 'queue.json');
      writeFileSync(
        join(dir, 'last-request.json'),
        JSON.stringify({
          system: req.system,
          prompt: req.prompt,
          model: req.model,
          schema: !!req.schema,
        }),
      );
      const queue = existsSync(queuePath)
        ? (JSON.parse(readFileSync(queuePath, 'utf8')) as Array<Record<string, unknown>>)
        : [];
      const next = queue.shift() ?? { text: '' };
      writeFileSync(queuePath, JSON.stringify(queue));
      const delay = Number(next.delayMs ?? 0);
      if (delay) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, delay);
          req.signal.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new AiError('ai-cancelled', 'Cancelled.'));
          });
        });
      }
      const error = next.error as { code: AiErrorCode; message: string } | undefined;
      if (error) throw new AiError(error.code, error.message);
      return { text: String(next.text ?? ''), structured: next.structured };
    },
  };
}
