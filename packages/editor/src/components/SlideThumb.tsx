import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SlideThumbnails } from '../preview/SlideThumbnails';
import { slideThumbSrcdoc, writeSlideThumb } from '../preview/thumbnail';

interface Props {
  thumbnails: SlideThumbnails;
  /** The slide's `<section>` in the deck model. */
  section: Element;
  /** Width in px; the height follows the slide size. */
  width: number;
}

/** Rows this far outside the visible list already get their frame. */
const LAZY_MARGIN = '300px 0px';

/**
 * A slide's thumbnail: a sandboxed frame (no scripts) with the deck's stylesheets; the slide
 * HTML is written into it directly, so edits don't reload the frame. Created when its row first
 * comes near the visible part of the slide list, and kept afterwards.
 */
export function SlideThumb({ thumbnails, section, width }: Props) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [visible, setVisible] = useState(false);
  const styles = useSyncExternalStore(
    (fn) => thumbnails.onStyles(fn),
    () => thumbnails.styles(),
  );
  const { canvas } = styles;
  const scale = width / canvas.width;
  const height = Math.round(canvas.height * scale);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { root: box.closest('.slide-list'), rootMargin: LAZY_MARGIN },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [visible]);

  // Write the slide into the frame: when it (re)loads, and when the slide's thumbnail changes.
  useEffect(() => {
    const frame = frameRef.current;
    if (!visible || !frame) return;
    const write = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      const content = thumbnails.get(section);
      writeSlideThumb(doc, content.html, content.background);
    };
    const onLoad = () => write();
    frame.addEventListener('load', onLoad);
    if (frame.contentDocument?.readyState === 'complete') write();
    const unsubscribe = thumbnails.onSlide(section, write);
    return () => {
      frame.removeEventListener('load', onLoad);
      unsubscribe();
    };
  }, [visible, thumbnails, section, styles]);

  return (
    <span
      ref={boxRef}
      className="slide-thumb"
      style={{ width, height }}
      aria-hidden="true"
      data-testid="slide-thumb"
    >
      {visible && (
        <iframe
          ref={frameRef}
          title=""
          tabIndex={-1}
          sandbox="allow-same-origin"
          style={{ width, height }}
          srcDoc={slideThumbSrcdoc(styles.html, canvas, scale)}
        />
      )}
    </span>
  );
}
