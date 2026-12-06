import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { query } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { AiError, sdkRunner, serializedRunner, type AiRunner } from '../src/ai';
import { notesPrompt, slidePrompt, slideSystemPrompt } from '../src/ai-prompts';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

const TOKEN = 'sk-ant-oat01-test-token-value';
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Msg = Record<string, unknown>;
/** A fake `query()`: records its arguments and yields the given messages. */
function fakeQuery(messages: Msg[] | ((signal: AbortSignal) => AsyncGenerator<Msg>)) {
  const calls: { prompt: string; options: Record<string, unknown> }[] = [];
  const fn = ((args: { prompt: string; options: Record<string, unknown> }) => {
    calls.push(args);
    const ctrl = args.options.abortController as AbortController;
    if (typeof messages === 'function') return messages(ctrl.signal);
    return (async function* () {
      for (const m of messages) yield m;
    })();
  }) as unknown as typeof query;
  return { fn, calls };
}

const success = (result: string, structured?: unknown): Msg => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result,
  structured_output: structured,
});

async function app(runner: AiRunner) {
  const deck = mkdtempSync(join(tmpdir(), 'slidesmith-ai-'));
  dirs.push(deck);
  return buildApp(loadConfig({ SLIDESMITH_DECK_DIR: deck, SLIDESMITH_VENDOR_DIR: deck }), {
    ai: runner,
  });
}

const slideBody = {
  mode: 'edit',
  instruction: 'Fix typos',
  slide: '<section><h2>Helo</h2></section>',
  outline: '→ 1. Helo',
  theme: 'white',
  canvas: { width: 1920, height: 1080 },
};

describe('AI runner (Agent SDK options)', () => {
  it('calls the SDK tool-less, without settings or sessions, token only in its environment', async () => {
    const q = fakeQuery([success('<section><h2>Hello</h2></section>')]);
    const runner = sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN, PATH: '/bin', SECRET: 'x' }, q.fn);
    const out = await runner.run({
      system: 'sys',
      prompt: 'p',
      model: 'claude-sonnet-5-5',
      signal: new AbortController().signal,
    });
    expect(out.text).toBe('<section><h2>Hello</h2></section>');
    const o = q.calls[0]!.options;
    expect(o).toMatchObject({
      tools: [],
      settingSources: [],
      maxTurns: 1,
      persistSession: false,
      model: 'claude-sonnet-5-5',
    });
    expect(o.env).toEqual({
      PATH: '/bin',
      HOME: '/tmp/home',
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
      CLAUDE_AGENT_SDK_CLIENT_APP: 'slidesmith/0.1.0',
    });
    expect(q.calls[0]!.prompt).not.toContain(TOKEN);
    expect(String(o.systemPrompt)).not.toContain(TOKEN);
  });

  it('is unavailable without a token', async () => {
    const runner = sdkRunner({}, fakeQuery([]).fn);
    expect(runner.available()).toBe(false);
    await expect(
      runner.run({
        system: '',
        prompt: '',
        model: 'claude-opus-5-5',
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'ai-unavailable' });
  });

  it('maps auth and usage-limit errors', async () => {
    const env = { CLAUDE_CODE_OAUTH_TOKEN: TOKEN };
    const req = {
      system: '',
      prompt: '',
      model: 'claude-opus-5-5' as const,
      signal: new AbortController().signal,
    };
    const auth = sdkRunner(
      env,
      fakeQuery([
        { type: 'assistant', error: 'authentication_failed', message: { content: [] } },
        { type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key' },
      ]).fn,
    );
    await expect(auth.run(req)).rejects.toMatchObject({ code: 'ai-auth', status: 401 });
    const limit = sdkRunner(
      env,
      fakeQuery([
        { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1765000000 } },
        {
          type: 'result',
          subtype: 'success',
          is_error: true,
          result: 'Claude usage limit reached',
        },
      ]).fn,
    );
    await expect(limit.run(req)).rejects.toMatchObject({
      code: 'ai-limit',
      status: 429,
      resetsAt: 1765000000,
      message: expect.stringContaining('usage limit'),
    });
  });

  it('aborts the SDK call when the request is cancelled', async () => {
    const q = fakeQuery(async function* (signal) {
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
      yield success('never');
    });
    const runner = sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, q.fn);
    const ctrl = new AbortController();
    const p = runner.run({ system: '', prompt: '', model: 'claude-opus-5-5', signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 20);
    await expect(p).rejects.toMatchObject({ code: 'ai-cancelled' });
  });

  it('allows one request at a time', async () => {
    let release!: () => void;
    const slow: AiRunner = {
      available: () => true,
      run: () => new Promise((resolve) => (release = () => resolve({ text: 'ok' }))),
    };
    const runner = serializedRunner(slow);
    const req = {
      system: '',
      prompt: '',
      model: 'claude-opus-5-5' as const,
      signal: new AbortController().signal,
    };
    const first = runner.run(req);
    await expect(runner.run(req)).rejects.toBeInstanceOf(AiError);
    release();
    await expect(first).resolves.toEqual({ text: 'ok' });
  });
});

describe('AI routes', () => {
  it('reports status and runs a slide edit with the built prompts', async () => {
    const q = fakeQuery([success('<section><h2>Hello</h2></section>')]);
    const a = await app(sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, q.fn));
    expect((await a.inject({ url: '/api/ai/status' })).json()).toMatchObject({
      available: true,
      defaultModel: 'claude-opus-5-5',
    });
    const res = await a.inject({
      method: 'POST',
      url: '/api/ai/slide',
      payload: { ...slideBody, model: 'evil' },
    });
    expect(res.json()).toEqual({ text: '<section><h2>Hello</h2></section>' });
    expect(q.calls[0]!.options.model).toBe('claude-opus-5-5');
    expect(q.calls[0]!.prompt).toContain('<section><h2>Helo</h2></section>');
    expect(q.calls[0]!.prompt).toContain('Fix typos');
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/api/ai/slide',
          payload: { ...slideBody, instruction: ' ' },
        })
      ).statusCode,
    ).toBe(400);
  });

  it('returns AI errors with their status and message', async () => {
    const failing: AiRunner = {
      available: () => true,
      run: () =>
        Promise.reject(new AiError('ai-limit', 'Usage limit reached: resets 5pm', 1765000000)),
    };
    const a = await app(failing);
    const res = await a.inject({ method: 'POST', url: '/api/ai/slide', payload: slideBody });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({
      error: 'ai-limit',
      message: 'Usage limit reached: resets 5pm',
      resetsAt: 1765000000,
    });
  });

  it('notes and animation routes (structured output, text fallback)', async () => {
    const q = fakeQuery([success('<p>Say hello.</p>')]);
    const a = await app(sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, q.fn));
    const notes = await a.inject({
      method: 'POST',
      url: '/api/ai/notes',
      payload: { action: 'draft', slideText: 'Hello', notes: '' },
    });
    expect(notes.json()).toEqual({ text: '<p>Say hello.</p>' });
    expect(
      (await a.inject({ method: 'POST', url: '/api/ai/notes', payload: { action: 'custom' } }))
        .statusCode,
    ).toBe(400);

    const anim = { steps: [{ target: 'PGCs', trigger: 'click', type: 'appear' }], paths: [] };
    const q2 = fakeQuery([success(JSON.stringify(anim), anim)]);
    const b = await app(sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, q2.fn));
    const body = {
      instruction: 'show PGCs',
      summary: { viewBox: '0 0 10 10', groups: [], paths: [], steps: [] },
    };
    expect(
      (await b.inject({ method: 'POST', url: '/api/ai/animation', payload: body })).json(),
    ).toEqual({ result: anim });
    expect(q2.calls[0]!.options.outputFormat).toMatchObject({ type: 'json_schema' });

    const q3 = fakeQuery([success('```json\n' + JSON.stringify(anim) + '\n```')]);
    const c = await app(sdkRunner({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, q3.fn));
    expect(
      (await c.inject({ method: 'POST', url: '/api/ai/animation', payload: body })).json(),
    ).toEqual({ result: anim });
  });
});

describe('prompts', () => {
  it('state the canvas, stub rules and the refine history', () => {
    expect(slideSystemPrompt({ width: 1280, height: 720 })).toContain('1280×720 px');
    expect(slideSystemPrompt({ width: 1920, height: 1080 })).toContain('<ss-keep');
    const p = slidePrompt({
      ...slideBody,
      mode: 'edit',
      focus: 'h2 "Helo"',
      refine: {
        suggestion: '<section><h2>Hello</h2></section>',
        instructions: ['Fix typos', 'Shorter'],
      },
    });
    expect(p).toContain('The user selected: h2 "Helo"');
    expect(p).toContain('Your previous suggestion:\n<section><h2>Hello</h2></section>');
    expect(p).toContain('2. Shorter');
    const n = slidePrompt({ ...slideBody, mode: 'new', instruction: 'Summary slide' });
    expect(n).toContain('Write a NEW slide');
    expect(
      notesPrompt({ action: 'shorten', slideText: 'A', notes: '<p>B</p>', outline: '' }),
    ).toContain('Shorten');
  });
});
