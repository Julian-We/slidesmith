import { describe, expect, it } from 'vitest';
import {
  findEditableBlocks,
  findNotes,
  fragmentSteps,
  getFragmentEffect,
  innerHtmlOf,
  isAutoAnimateFromPrevious,
  isListOneByOne,
  isMathBlock,
  isValidLineSteps,
  readCodeBlock,
  readMathBlock,
  setAutoAnimateFromPrevious,
  setFragmentEffect,
  setFragmentOrder,
  setListOneByOne,
  setNotesHtml,
  stepLabel,
  trimCode,
  writeCodeBlock,
  writeMathBlock,
  type Step,
} from '../src';
import { deck } from './helpers';

function slide(html: string): Element {
  return deck(`<section>${html}</section>`).querySelector('.slides > section')!;
}

const labels = (steps: Step[]) => steps.map((s) => s.items.map((i) => stepLabel(i)).join('+'));

describe('fragments', () => {
  it('sets, changes and removes effects, keeping other classes', () => {
    const s = slide('<p class="lead">A</p>');
    const p = s.querySelector('p')!;
    setFragmentEffect(p, 'fade-in');
    expect(p.outerHTML).toBe('<p class="lead fragment">A</p>');
    setFragmentEffect(p, 'grow');
    expect(p.outerHTML).toBe('<p class="lead fragment grow">A</p>');
    expect(getFragmentEffect(p)).toBe('grow');
    p.setAttribute('data-fragment-index', '2');
    setFragmentEffect(p, null);
    expect(p.outerHTML).toBe('<p class="lead">A</p>');
    const q = slide('<p>B</p>').querySelector('p')!;
    setFragmentEffect(q, 'fade-up');
    setFragmentEffect(q, null);
    expect(q.outerHTML).toBe('<p>B</p>');
    expect(getFragmentEffect(slide('<p class="fragment fade-in">x</p>').querySelector('p')!)).toBe(
      'fade-in',
    );
  });

  it('list items one by one', () => {
    const s = slide('<ul class="fragment"><li>a</li><li>b</li></ul>');
    const ul = s.querySelector('ul')!;
    expect(isListOneByOne(ul)).toBe(false);
    setListOneByOne(ul, 'fade-up');
    expect(ul.outerHTML).toBe(
      '<ul><li class="fragment fade-up">a</li><li class="fragment fade-up">b</li></ul>',
    );
    expect(isListOneByOne(ul)).toBe(true);
    setListOneByOne(ul, null);
    expect(ul.outerHTML).toBe('<ul><li>a</li><li>b</li></ul>');
  });

  it('orders steps like reveal.js: indexed first, then document order', () => {
    const s = slide(
      '<p class="fragment">A</p><p class="fragment" data-fragment-index="5">B</p><p class="fragment" data-fragment-index="1">C</p><p class="fragment" data-fragment-index="5">D</p><aside class="notes"><p class="fragment">N</p></aside>',
    );
    expect(labels(fragmentSteps(s))).toEqual(['C', 'B+D', 'A']);
  });

  it('counts code highlight steps', () => {
    const s = slide(
      '<p class="fragment">A</p><pre><code data-line-numbers="1|2-3|4">x</code></pre><p class="fragment">B</p>',
    );
    expect(labels(fragmentSteps(s))).toEqual(['A', 'Code lines 2-3', 'Code lines 4', 'B']);
  });

  it('reorders by writing indices; default order removes them again', () => {
    const s = slide('<p class="fragment">A</p><p class="fragment">B</p><p class="fragment">C</p>');
    const [a, b, c] = fragmentSteps(s);
    setFragmentOrder(s, [c!, { items: [...a!.items, ...b!.items] }]);
    expect(innerHtmlOf(s)).toBe(
      '<p class="fragment" data-fragment-index="1">A</p><p class="fragment" data-fragment-index="1">B</p><p class="fragment" data-fragment-index="0">C</p>',
    );
    expect(labels(fragmentSteps(s))).toEqual(['C', 'A+B']);
    setFragmentOrder(s, [a!, b!, c!]);
    expect(innerHtmlOf(s)).toBe(
      '<p class="fragment">A</p><p class="fragment">B</p><p class="fragment">C</p>',
    );
  });

  it('labels', () => {
    const s = slide(
      '<img class="fragment" src="a.png" alt="Cat"><h2 class="fragment" data-placeholder="Title"></h2><div class="fragment"><svg></svg></div>',
    );
    expect(labels(fragmentSteps(s))).toEqual(['Image: Cat', '(Title)', 'SVG']);
  });
});

describe('notes', () => {
  it('creates, updates and removes an aside', () => {
    const s = deck(`
        <section>
          <h2>T</h2>
        </section>`).querySelector('section')!;
    expect(findNotes(s)).toEqual({ kind: 'none' });
    setNotesHtml(s, '<p>Hello</p>');
    expect(s.outerHTML).toBe(`<section>
          <h2>T</h2>
          <aside class="notes"><p>Hello</p></aside>
        </section>`);
    setNotesHtml(s, 'Bye');
    expect(s.querySelector('aside')!.innerHTML).toBe('Bye');
    setNotesHtml(s, '<p><br></p>');
    expect(s.outerHTML).toBe(`<section>
          <h2>T</h2>
        </section>`);
  });

  it('keeps an aside with extra attributes; edits data-notes as text; refuses several asides', () => {
    const s = slide('<aside class="notes" id="n">x</aside>');
    setNotesHtml(s, '');
    expect(s.innerHTML).toBe('<aside class="notes" id="n"></aside>');
    const t = deck('<section data-notes="old"></section>').querySelector('section')!;
    expect(findNotes(t)).toEqual({ kind: 'attribute', text: 'old' });
    setNotesHtml(t, '<p>new <b>text</b></p>');
    expect(t.getAttribute('data-notes')).toBe('new text');
    const m = slide('<aside class="notes">a</aside><aside class="notes">b</aside>');
    expect(findNotes(m)).toEqual({ kind: 'multiple' });
    expect(setNotesHtml(m, 'x')).toBe(false);
  });

  it('ignores notes of nested slides', () => {
    const stack = deck(
      '<section><section><aside class="notes">v</aside></section></section>',
    ).querySelector('section')!;
    expect(findNotes(stack)).toEqual({ kind: 'none' });
  });
});

describe('code blocks', () => {
  it('reads with data-trim, writes text escaped, language and line numbers', () => {
    const s = slide(`<pre><code class="hljs language-js" data-trim>
      if (a < b) {
        go();
      }
    </code></pre>`);
    const pre = s.querySelector('pre')!;
    expect(readCodeBlock(pre)).toEqual({
      code: 'if (a < b) {\n  go();\n}',
      language: 'js',
      lineNumbers: null,
      hasMarkup: false,
    });
    expect(writeCodeBlock(pre, { code: 'x <y>', language: 'python', lineNumbers: '1|1' })).toBe(
      true,
    );
    expect(pre.outerHTML).toBe(
      '<pre><code class="hljs language-python" data-trim="" data-line-numbers="1|1">x &lt;y&gt;</code></pre>',
    );
    expect(writeCodeBlock(pre, { lineNumbers: null, language: null })).toBe(true);
    expect(pre.querySelector('code')!.outerHTML).toBe(
      '<code class="hljs" data-trim="">x &lt;y&gt;</code>',
    );
  });

  it('never rewrites code that contains markup', () => {
    const pre = slide('<pre><code>a <mark>b</mark></code></pre>').querySelector('pre')!;
    expect(readCodeBlock(pre)!.hasMarkup).toBe(true);
    expect(writeCodeBlock(pre, { code: 'a b' })).toBe(false);
    expect(pre.innerHTML).toBe('<code>a <mark>b</mark></code>');
  });

  it('trimCode and line-step validation', () => {
    expect(trimCode('\n\n   a\n     b\n\n')).toBe('a\n  b');
    expect(isValidLineSteps('1|2-3,5|')).toBe(true);
    expect(isValidLineSteps('')).toBe(true);
    expect(isValidLineSteps('1|a')).toBe(false);
  });
});

describe('math blocks', () => {
  it('detects, reads and writes display math', () => {
    const s = slide('<div>\\[ E = mc^2 \\]</div><div>$$a&lt;b$$</div><div>$x$</div><p>\\[x\\]</p>');
    const [d1, d2, d3] = Array.from(s.querySelectorAll('div'));
    expect([d1, d2, d3].map((d) => isMathBlock(d!))).toEqual([true, true, false]);
    expect(readMathBlock(d2!)).toBe('a<b');
    writeMathBlock(d2!, '\\frac{1}{2}');
    expect(d2!.outerHTML).toBe('<div>$$ \\frac{1}{2} $$</div>');
    expect(findEditableBlocks(s).map((e) => e.localName)).toEqual(['div', 'p']);
  });
});

describe('auto-animate', () => {
  const doc = () =>
    deck(
      '<section><h2>A</h2></section><section><h2>Title</h2><img src="x.png"></section><section><h2>Title</h2><img src="x.png"><p>new</p></section><section><h2>D</h2></section>',
    );
  const slides = (d: Document) => Array.from(d.querySelectorAll('.slides > section'));

  it('turns on: both slides get the attribute, matching elements get a shared data-id', () => {
    const d = doc();
    const [, b, c] = slides(d);
    expect(setAutoAnimateFromPrevious(c!, true)).toBe(true);
    expect(isAutoAnimateFromPrevious(c!)).toBe(true);
    expect(b!.outerHTML).toBe(
      '<section data-auto-animate=""><h2 data-id="ss-aa-1">Title</h2><img src="x.png" data-id="ss-aa-2"></section>',
    );
    expect(c!.outerHTML).toBe(
      '<section data-auto-animate=""><h2 data-id="ss-aa-1">Title</h2><img src="x.png" data-id="ss-aa-2"><p>new</p></section>',
    );
    expect(isAutoAnimateFromPrevious(b!)).toBe(false);
    setAutoAnimateFromPrevious(c!, false);
    expect(b!.hasAttribute('data-auto-animate')).toBe(false);
    expect(c!.hasAttribute('data-auto-animate')).toBe(false);
  });

  it('keeps other pairs intact (restart attributes)', () => {
    const d = doc();
    const [a, b, c, e] = slides(d);
    setAutoAnimateFromPrevious(b!, true); // A → B
    setAutoAnimateFromPrevious(e!, true); // C → D(e)
    // C gets the attribute; it must not animate from B.
    expect(c!.hasAttribute('data-auto-animate-restart')).toBe(true);
    expect(isAutoAnimateFromPrevious(c!)).toBe(false);
    // B → C on: C loses the restart.
    setAutoAnimateFromPrevious(c!, true);
    expect([b, c, e].map((s) => isAutoAnimateFromPrevious(s!))).toEqual([true, true, true]);
    // B → C off while C → D stays: C keeps the attribute with restart.
    setAutoAnimateFromPrevious(c!, false);
    expect([b, c, e].map((s) => isAutoAnimateFromPrevious(s!))).toEqual([true, false, true]);
    expect(a!.hasAttribute('data-auto-animate')).toBe(true);
    // The first slide has no previous slide.
    expect(setAutoAnimateFromPrevious(a!, true)).toBe(false);
  });
});
