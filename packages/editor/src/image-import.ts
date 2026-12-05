/**
 * Image formats browsers can't show everywhere: TIFF (only Safari) is converted to PNG in the
 * editor; PDF is converted to SVG by the server (pdftocairo). The originals stay in `assets/`.
 */
import { decode } from 'tiff';
import { imagejScale } from '@slidesmith/deck-core';

export const isTiffFile = (f: File) => /^image\/tiff?$/.test(f.type) || /\.tiff?$/i.test(f.name);
export const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isTiffSrc = (src: string) => /\.tiff?(?:[?#]|$)/i.test(src);

/** Files accepted by the image pickers, drop and paste. */
export const IMAGE_ACCEPT =
  'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml,image/tiff,.tif,.tiff,application/pdf,.pdf';

/** An image file we can insert (browsers give TIFF/PDF files their MIME type, or none). */
export function isImportableImage(f: File): boolean {
  return f.type.startsWith('image/') || isTiffFile(f) || isPdfFile(f);
}

export interface ConvertedTiff {
  png: Blob;
  width: number;
  height: number;
  /** Real width of the image from ImageJ calibration (metric units only). */
  scale: { unit: string; width: number } | null;
}

/** First page of a TIFF → PNG. 16-bit/float data is stretched from its minimum to its maximum. */
export async function tiffToPng(bytes: ArrayBuffer): Promise<ConvertedTiff> {
  const ifd = decode(bytes, { pages: [0] })[0];
  if (!ifd) throw new Error('The TIFF file has no image');
  const { width, height } = ifd;
  const spp = ifd.samplesPerPixel || 1;
  const data = ifd.data;
  const palette = ifd.palette;
  const photometric = ifd.type;
  const hasAlpha = ifd.alpha || spp === 2 || spp === 4;
  const colourSamples = palette ? 1 : hasAlpha ? spp - 1 : spp;
  // Value → 0…255: 8-bit as is, everything else stretched over the colour samples' range.
  let min = 0;
  let max = 255;
  if (!(data instanceof Uint8Array) && !palette) {
    min = Infinity;
    max = -Infinity;
    for (let i = 0; i < data.length; i += spp) {
      for (let c = 0; c < colourSamples; c++) {
        const v = data[i + c]!;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!(max > min)) max = min + 1;
  }
  const k = 255 / (max - min);
  const to8 = (v: number) => Math.max(0, Math.min(255, Math.round((v - min) * k)));
  const alphaMax = data instanceof Uint8Array ? 255 : data instanceof Uint16Array ? 65535 : 1;
  const paletteMax = palette ? Math.max(...palette.flat()) : 255;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0, i = 0; p < width * height; p++, i += spp) {
    let r: number, g: number, b: number;
    if (palette) {
      const e = palette[data[i]!] ?? [0, 0, 0];
      const f = paletteMax > 255 ? 255 / 65535 : 1;
      [r, g, b] = [e[0] * f, e[1] * f, e[2] * f];
    } else if (colourSamples >= 3) {
      [r, g, b] = [to8(data[i]!), to8(data[i + 1]!), to8(data[i + 2]!)];
    } else {
      const v = to8(data[i]!);
      r = g = b = photometric === 0 ? 255 - v : v; // 0 = WhiteIsZero
    }
    rgba[p * 4] = r;
    rgba[p * 4 + 1] = g;
    rgba[p * 4 + 2] = b;
    rgba[p * 4 + 3] = hasAlpha && !palette ? (data[i + spp - 1]! / alphaMax) * 255 : 255;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(rgba, width, height), 0, 0);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
  return {
    png,
    width,
    height,
    scale: imagejScale(ifd.imageDescription, ifd.xResolution, width),
  };
}

/** `name.tif` → `name.png`. */
export function pngName(name: string): string {
  return `${name.replace(/\.tiff?$/i, '') || 'image'}.png`;
}
