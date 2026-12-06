/**
 * A small zip writer for the folder export (no dependencies). Entries are stored or deflated
 * through an injected raw-deflate function (`CompressionStream('deflate-raw')` in browsers and
 * Node 24); already compressed formats are stored. UTF-8 names (flag bit 11), DOS timestamps,
 * no zip64 (exports are far below 4 GB and 65 535 entries).
 */

export interface ZipEntry {
  /** Path inside the archive, `/`-separated, no leading slash. */
  path: string;
  data: Uint8Array;
}

export type DeflateRaw = (data: Uint8Array) => Promise<Uint8Array>;

/** Formats that are compressed already; deflating them only costs time. */
const STORED = /\.(png|jpe?g|gif|webp|avif|woff2?|mp4|m4v|webm|mov|mp3|m4a|ogg|ogv|zip|gz|pdf)$/i;

let crcTable: Uint32Array | null = null;

export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Raw deflate with the platform's CompressionStream, or null where it doesn't exist. */
export const platformDeflateRaw: DeflateRaw | null =
  typeof CompressionStream === 'undefined'
    ? null
    : async (data) => {
        const stream = new Blob([data as BlobPart])
          .stream()
          .pipeThrough(new CompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      };

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/**
 * Build a zip archive. Returns its parts (for a `Blob`); `concatBytes` joins them if needed.
 */
export async function createZip(
  entries: readonly ZipEntry[],
  deflate: DeflateRaw | null = platformDeflateRaw,
  now = new Date(),
): Promise<Uint8Array[]> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(now);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    let method = 0;
    let body = entry.data;
    if (deflate && entry.data.length > 64 && !STORED.test(entry.path)) {
      const packed = await deflate(entry.data);
      if (packed.length < entry.data.length) {
        method = 8;
        body = packed;
      }
    }
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true); // version needed
    l.setUint16(6, 0x0800, true); // UTF-8 names
    l.setUint16(8, method, true);
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, entry.data.length, true);
    l.setUint16(26, name.length, true);
    l.setUint16(28, 0, true);
    local.set(name, 30);

    const head = new Uint8Array(46 + name.length);
    const c = new DataView(head.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, (3 << 8) | 20, true); // made by: Unix, 2.0
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, entry.data.length, true);
    c.setUint16(28, name.length, true);
    // extra, comment, disk number, internal attributes: 0
    c.setUint32(38, (0o100644 << 16) >>> 0, true); // external: regular file, rw-r--r--
    c.setUint32(42, offset, true);
    head.set(name, 46);

    parts.push(local, body);
    central.push(head);
    offset += local.length + body.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true);
  return [...parts, ...central, end];
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
