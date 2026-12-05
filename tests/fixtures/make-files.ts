/** Generated test files (no binary fixtures): an ImageJ-calibrated TIFF and a small PDF. */

/**
 * An uncompressed little-endian RGB TIFF, `w`×`h`, red/blue halves. With `pxPerUnit` it carries
 * ImageJ calibration (`unit=micron`, XResolution = pixels per µm).
 */
export function makeTiff(w: number, h: number, pxPerUnit?: number): Buffer {
  const desc = pxPerUnit ? 'ImageJ=1.54p\nunit=micron\n\0' : 'test\0';
  const entries: [number, number, number, number | Buffer][] = []; // tag, type, count, value
  const SHORT = 3;
  const LONG = 4;
  const RATIONAL = 5;
  const ASCII = 2;
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (x < w / 2) pixels[i] = 255;
      else pixels[i + 2] = 255;
    }
  const rational = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(Math.round(n * 1000), 0);
    b.writeUInt32LE(1000, 4);
    return b;
  };
  const shorts = (...v: number[]) => {
    const b = Buffer.alloc(v.length * 2);
    v.forEach((n, i) => b.writeUInt16LE(n, i * 2));
    return b;
  };
  entries.push([256, SHORT, 1, w], [257, SHORT, 1, h], [258, SHORT, 3, shorts(8, 8, 8)]);
  entries.push([259, SHORT, 1, 1], [262, SHORT, 1, 2]);
  entries.push([270, ASCII, desc.length, Buffer.from(desc, 'latin1')]);
  entries.push([273, LONG, 1, 0], [277, SHORT, 1, 3], [278, SHORT, 1, h]);
  entries.push([279, LONG, 1, pixels.length]);
  entries.push([282, RATIONAL, 1, rational(pxPerUnit ?? 72)]);
  entries.push([283, RATIONAL, 1, rational(pxPerUnit ?? 72)]);
  entries.push([296, SHORT, 1, pxPerUnit ? 1 : 2]);
  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = 8 + ifdSize;
  const blobs: Buffer[] = [];
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(entries.length, 0);
  const stripEntry = entries.findIndex((e) => e[0] === 273);
  entries.forEach(([tag, type, count, value], k) => {
    const o = 2 + k * 12;
    ifd.writeUInt16LE(tag, o);
    ifd.writeUInt16LE(type, o + 2);
    ifd.writeUInt32LE(count, o + 4);
    if (Buffer.isBuffer(value) && value.length > 4) {
      ifd.writeUInt32LE(extra, o + 8);
      blobs.push(value);
      extra += value.length + (value.length % 2);
      if (value.length % 2) blobs.push(Buffer.alloc(1));
    } else if (Buffer.isBuffer(value)) value.copy(ifd, o + 8);
    else if (type === SHORT) ifd.writeUInt16LE(value, o + 8);
    else ifd.writeUInt32LE(value, o + 8);
  });
  ifd.writeUInt32LE(extra, 2 + stripEntry * 12 + 8); // pixel data after the blobs
  const header = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  return Buffer.concat([header, ifd, ...blobs, pixels]);
}

/** A PDF with `pages` pages of 200×100 pt, each a filled rectangle. */
export function makePdf(pages = 1): Buffer {
  const objs: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  const content = '0.8 0.2 0.1 rg 20 20 160 60 re f';
  objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  for (let i = 0; i < pages; i++) {
    objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 3 0 R >>');
  }
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
