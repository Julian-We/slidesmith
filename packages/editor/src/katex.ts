/**
 * KaTeX in the editor window (math dialog preview), loaded on demand from the vendored copy the
 * server already serves under /vendor/katex/ — never from a CDN.
 */
export interface Katex {
  renderToString(latex: string, options?: Record<string, unknown>): string;
}

let loading: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  const w = window as Window & { katex?: Katex };
  if (w.katex) return Promise.resolve(w.katex);
  loading ??= new Promise<Katex>((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/vendor/katex/dist/katex.min.css';
    document.head.append(css);
    const script = document.createElement('script');
    script.src = '/vendor/katex/dist/katex.min.js';
    script.onload = () => (w.katex ? resolve(w.katex) : reject(new Error('KaTeX did not load')));
    script.onerror = () => {
      loading = null;
      reject(new Error('KaTeX could not be loaded'));
    };
    document.head.append(script);
  });
  return loading;
}
