/**
 * Opt-in check: can the Agent SDK make a tool-less text-transform call with the user's
 * subscription token inside the container? Run via `npm run spike:ai` (scripts/spike-ai.sh).
 *
 * It never runs automatically, because each call counts against the subscription limits.
 *
 * Checks:
 *  1. One call succeeds with CLAUDE_CODE_OAUTH_TOKEN (no API key).
 *  2. No tool is used (all built-in tools disabled with `tools: []`).
 *  3. The token is not written to any file under HOME or /tmp.
 */
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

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

const slideHtml = '<section><h2>Helo wrld</h2><p>Ths slide has typos.</p></section>';
let usedTool = false;
let resultText = '';
let failed = false;

for await (const message of query({
  prompt: `Fix the spelling in this reveal.js slide. Reply with only the corrected <section> HTML.\n\n${slideHtml}`,
  options: {
    tools: [], // disable every built-in tool (no shell, files or web)
    settingSources: [], // ignore any settings or CLAUDE.md files
    maxTurns: 1,
    persistSession: false, // keep no transcript on disk
    systemPrompt: 'You transform reveal.js slide HTML. Output only HTML, no explanations.',
    ...(process.env.SLIDESMITH_AI_MODEL ? { model: process.env.SLIDESMITH_AI_MODEL } : {}),
    env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'slidesmith-spike/0.1.0' },
  },
})) {
  if (message.type === 'assistant') {
    for (const block of message.message.content) {
      if (block.type === 'tool_use') usedTool = true;
    }
  } else if (message.type === 'result') {
    if (message.subtype === 'success') {
      resultText = message.result;
    } else {
      failed = true;
      console.error(`Result: ${message.subtype}`);
    }
  }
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

const leaks = [process.env.HOME ?? '/tmp/home', '/tmp']
  .flatMap((dir) => filesContaining(dir, token))
  .filter((v, i, a) => a.indexOf(v) === i);

console.log('--- model output ---');
console.log(resultText);
console.log('--- checks ---');
console.log(`call succeeded:       ${!failed && resultText.length > 0 ? 'yes' : 'NO'}`);
console.log(`tool used:            ${usedTool ? 'YES (unexpected)' : 'no'}`);
console.log(`token found on disk:  ${leaks.length ? `YES: ${leaks.join(', ')}` : 'no'}`);
process.exit(!failed && resultText && !usedTool && leaks.length === 0 ? 0 : 1);
