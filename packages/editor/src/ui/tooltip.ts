/**
 * One styled tooltip for every element with `data-tip` (name) and optional `data-tip-detail`
 * (longer text) and `data-shortcut`. Shown after a short delay on hover or keyboard focus, at once
 * while moving between buttons. The text is `aria-hidden`: the element's accessible name comes
 * from its label or `aria-label`.
 */
const DELAY_MS = 400;
/** Moving to the next button within this time shows its tooltip at once. */
const WARM_MS = 600;

export function installTooltips(doc: Document = document): () => void {
  const tip = doc.createElement('div');
  tip.className = 'ss-tooltip';
  tip.setAttribute('aria-hidden', 'true');
  tip.hidden = true;
  doc.body.append(tip);
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastHidden = 0;

  const place = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = doc.documentElement.clientWidth;
    const vh = doc.documentElement.clientHeight;
    let top = r.bottom + 6;
    if (top + t.height > vh - 4) top = r.top - t.height - 6;
    let left = r.left + r.width / 2 - t.width / 2;
    left = Math.max(4, Math.min(left, vw - t.width - 4));
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(Math.max(4, top))}px`;
  };

  const show = (el: HTMLElement) => {
    if (!el.isConnected) return;
    const name = el.dataset.tip;
    if (!name) return;
    tip.replaceChildren();
    const head = doc.createElement('span');
    head.className = 'ss-tooltip-name';
    head.textContent = name;
    tip.append(head);
    if (el.dataset.shortcut) {
      const kbd = doc.createElement('kbd');
      kbd.textContent = el.dataset.shortcut;
      head.append(kbd);
    }
    if (el.dataset.tipDetail) {
      const detail = doc.createElement('span');
      detail.className = 'ss-tooltip-detail';
      detail.textContent = el.dataset.tipDetail;
      tip.append(detail);
    }
    tip.hidden = false;
    place(el);
  };

  const hide = () => {
    clearTimeout(timer);
    if (!tip.hidden) lastHidden = Date.now();
    tip.hidden = true;
    target = null;
  };

  const schedule = (el: HTMLElement) => {
    clearTimeout(timer);
    target = el;
    if (Date.now() - lastHidden < WARM_MS || !tip.hidden) show(el);
    else timer = setTimeout(() => target === el && show(el), DELAY_MS);
  };

  const tipOf = (n: EventTarget | null) =>
    n instanceof Element ? (n.closest('[data-tip]') as HTMLElement | null) : null;

  const over = (e: PointerEvent) => {
    const el = tipOf(e.target);
    if (el === target) return;
    if (!el) return hide();
    schedule(el);
  };
  const out = (e: PointerEvent) => {
    if (target && !target.contains(e.relatedTarget as Node | null)) hide();
  };
  const focus = (e: FocusEvent) => {
    const el = tipOf(e.target);
    if (el && el.matches(':focus-visible')) schedule(el);
  };
  const press = () => hide();

  doc.addEventListener('pointerover', over);
  doc.addEventListener('pointerout', out);
  doc.addEventListener('focusin', focus);
  doc.addEventListener('focusout', press);
  doc.addEventListener('pointerdown', press, true);
  doc.addEventListener('keydown', press, true);
  doc.defaultView?.addEventListener('scroll', press, true);
  doc.defaultView?.addEventListener('blur', press);
  return () => {
    hide();
    tip.remove();
    doc.removeEventListener('pointerover', over);
    doc.removeEventListener('pointerout', out);
    doc.removeEventListener('focusin', focus);
    doc.removeEventListener('focusout', press);
    doc.removeEventListener('pointerdown', press, true);
    doc.removeEventListener('keydown', press, true);
    doc.defaultView?.removeEventListener('scroll', press, true);
    doc.defaultView?.removeEventListener('blur', press);
  };
}
