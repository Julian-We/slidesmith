/**
 * Slide backgrounds for static thumbnails. reveal.js draws `data-background-*` outside the
 * `<section>` (in `.backgrounds`), so a thumbnail that only copies the section has to paint them
 * itself. Mirrors reveal's rules: the colour/gradient on the background, the image (with size,
 * position, repeat and opacity) on a content layer above it. Video and iframe backgrounds are
 * not drawn (only their colour).
 */

export interface SlideBackground {
  /** Background layer. */
  color: string | null;
  gradient: string | null;
  /** Content layer (CSS values, ready for `element.style`). */
  image: string | null;
  size: string;
  position: string;
  repeat: string;
  opacity: string | null;
}

/** reveal.js's test for whether `data-background` is an image rather than a colour. */
const IMAGE_SHORTHAND =
  /^(?:https?:|file:|\/\/)|\.(?:svg|png|jpe?g|gif|bmp|webp|avif)(?:[?#\s]|$)/i;

function cssUrl(url: string): string {
  return `url("${encodeURI(url.trim()).replace(/["\\]/g, '\\$&')}")`;
}

export function slideBackground(section: Element): SlideBackground | null {
  const attr = (name: string) => section.getAttribute(`data-background-${name}`)?.trim() || null;
  let color = attr('color');
  let imageUrl = attr('image');
  const shorthand = section.getAttribute('data-background')?.trim();
  if (shorthand) {
    if (IMAGE_SHORTHAND.test(shorthand)) imageUrl ??= shorthand;
    else color ??= shorthand;
  }
  const gradient = attr('gradient');
  if (!color && !gradient && !imageUrl) return null;
  return {
    color,
    gradient,
    image: imageUrl ? imageUrl.split(',').map(cssUrl).join(', ') : null,
    size: attr('size') ?? 'cover',
    position: attr('position') ?? 'center',
    repeat: attr('repeat') ?? 'no-repeat',
    opacity: attr('opacity'),
  };
}
