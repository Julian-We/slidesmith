/**
 * Opt-in check: can the Agent SDK make tool-less text-transform calls with the user's subscription
 * token inside the container? Run via `npm run spike:ai` (scripts/spike-ai.sh).
 *
 * It never runs automatically, because each call counts against the subscription limits
 * (about 5 short calls).
 *
 * Checks:
 *  1. A plain call succeeds with CLAUDE_CODE_OAUTH_TOKEN (no API key), for each model id.
 *  2. No tool is used (all built-in tools disabled with `tools: []`).
 *  3. Structured output (`outputFormat: json_schema`) works without tools.
 *  4. Aborting a running call ends it promptly.
 *  5. The token is not written to any file under HOME or /tmp.
 */
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { query, type Options } from '@anthropic-ai/claude-agent-sdk';

// The Claude Code CLI needs a writable HOME (a tmpfs path in the container).
if (process.env.HOME) mkdirSync(process.env.HOME, { recursive: true });

const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
if (!token) {
  console.error('CLAUDE_CODE_OAUTH_TOKEN is not set. Create one with `claude setup-token`.');
  process.exit(2);
}
if (process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is set; unset it so the subscription token is used.');
  process.exit(2);
}

const MODELS = (
  process.env.SLIDESMITH_AI_MODELS ?? 'claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5'
)
  .split(',')
  .filter(Boolean);

function base(extra: Partial<Options> = {}): Options {
  return {
    tools: [], // disable every built-in tool (no shell, files or web)
    settingSources: [], // ignore any settings or CLAUDE.md files
    maxTurns: 1,
    persistSession: false, // keep no transcript on disk
    systemPrompt: 'You transform reveal.js slide HTML. Output only what is asked, no explanations.',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '/tmp/home',
      CLAUDE_CODE_OAUTH_TOKEN: token,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'slidesmith-spike/0.2.0',
    },
    ...extra,
  };
}

interface Outcome {
  ok: boolean;
  text: string;
  structured?: unknown;
  usedTool: boolean;
  model?: string;
  detail: string;
  ms: number;
}

async function run(prompt: string, options: Options): Promise<Outcome> {
  const start = Date.now();
  const out: Outcome = { ok: false, text: '', usedTool: false, detail: '', ms: 0 };
  try {
    for await (const m of query({ prompt, options })) {
      if (m.type === 'assistant') {
        out.model = m.message.model;
        if (m.error) out.detail += `assistant error: ${m.error}. `;
        for (const block of m.message.content) if (block.type === 'tool_use') out.usedTool = true;
      } else if (m.type === 'rate_limit_event') {
        out.detail += `rate limit: ${m.rate_limit_info.status}. `;
      } else if (m.type === 'result') {
        if (m.subtype === 'success' && !m.is_error) {
          out.ok = true;
          out.text = m.result;
          out.structured = m.structured_output;
        } else {
          out.detail += `result ${m.subtype}${'result' in m ? `: ${String(m.result).slice(0, 200)}` : ''}${'errors' in m ? ` ${m.errors.join('; ')}` : ''}. `;
        }
      }
    }
  } catch (err) {
    out.detail += `threw: ${err instanceof Error ? err.message.slice(0, 300) : String(err)}. `;
  }
  out.ms = Date.now() - start;
  return out;
}

const slideHtml = '<section><h2>Helo wrld</h2><p>Ths slide has typos.</p></section>';
const report: string[] = [];
let allOk = true;
const check = (name: string, ok: boolean, info: string) => {
  report.push(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${info}`);
  if (!ok) allOk = false;
};

// 1–2: a plain call per model.
for (const model of MODELS) {
  const r = await run(
    `Fix the spelling in this reveal.js slide. Reply with only the corrected <section> HTML.\n\n${slideHtml}`,
    base({ model }),
  );
  check(
    `plain call (${model})`,
    r.ok && /<section>[\s\S]*Hello world[\s\S]*<\/section>/i.test(r.text) && !r.usedTool,
    `${r.ms} ms, served by ${r.model ?? '?'}, tool used: ${r.usedTool}. ${r.detail}${r.ok ? `→ ${r.text.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`,
  );
}

// 3: structured output without tools (try maxTurns 1, then 2).
const schema = {
  type: 'object',
  properties: {
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: { target: { type: 'string' }, type: { type: 'string' } },
        required: ['target', 'type'],
        additionalProperties: false,
      },
    },
  },
  required: ['steps'],
  additionalProperties: false,
};
for (const maxTurns of [1, 2]) {
  const r = await run(
    'Groups in an SVG: "heart", "PGCs". Propose two animation steps: the heart fades in, then the PGCs move. Use types "fade-in" and "move".',
    base({ model: MODELS[0], maxTurns, outputFormat: { type: 'json_schema', schema } }),
  );
  const steps = (r.structured as { steps?: unknown[] } | undefined)?.steps;
  check(
    `structured output, maxTurns ${maxTurns}`,
    r.ok && Array.isArray(steps) && steps.length > 0,
    `${r.ms} ms, tool_use blocks: ${r.usedTool}. ${r.detail}structured: ${JSON.stringify(r.structured ?? null).slice(0, 160)}; text: ${r.text.slice(0, 80)}`,
  );
  if (r.ok && Array.isArray(steps)) break;
}

// 4: abort after 1.5 s.
{
  const controller = new AbortController();
  const t0 = Date.now();
  setTimeout(() => controller.abort(), 1500);
  const r = await run(
    'Write a 600-word essay about cell migration.',
    base({ model: MODELS[0], abortController: controller }),
  );
  const ms = Date.now() - t0;
  check('abort', !r.ok && ms < 8000, `ended after ${ms} ms. ${r.detail}`);
}

function filesContaining(dir: string, needle: string, found: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return found;
  }
  for (const name of entries) {
    const path = join(dir, name);
    try {
      const st = statSync(path);
      if (st.isDirectory()) filesContaining(path, needle, found);
      else if (st.isFile() && st.size < 50_000_000 && readFileSync(path, 'utf8').includes(needle))
        found.push(path);
    } catch {
      // unreadable entries are skipped
    }
  }
  return found;
}

// 5: no token on disk.
const leaks = [process.env.HOME ?? '/tmp/home', '/tmp']
  .flatMap((dir) => filesContaining(dir, token))
  .filter((v, i, a) => a.indexOf(v) === i);
check('token not on disk', leaks.length === 0, leaks.length ? leaks.join(', ') : 'none found');

console.log('--- checks ---');
console.log(report.join('\n'));
process.exit(allOk ? 0 : 1);
