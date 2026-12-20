/**
 * Offline ZIP writer (PKZIP APPNOTE): CRC-32, optional DEFLATE via
 * CompressionStream('deflate-raw') with a STORE fallback, UTF-8 names and
 * classic ZIP limits enforced. No dependencies.
 */

export interface ZipFile {
  path: string;
  data: Uint8Array | string;
}

export interface ZipOptions {
  /** Deflate compressible text entries when the browser supports it (default true). */
  compress?: boolean;
  date?: Date;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const COMPRESSIBLE = /\.(svg|html?|json|txt|css|md)$/i;

function dosDateTime(date: Date): { time: number; date: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const year = Math.min(2107, Math.max(1980, date.getFullYear())) - 1980;
  const dateBits = (year << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: dateBits };
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const reader = stream.readable.getReader();
    const collect = (async (): Promise<Uint8Array> => {
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.length;
        }
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    })();
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(data.length);
    copy.set(data);
    await writer.write(copy);
    await writer.close();
    return await collect;
  } catch {
    return null;
  }
}

export async function makeZip(files: ZipFile[], opts: ZipOptions = {}): Promise<Blob> {
  if (files.length > 65535) throw new Error('Too many files for classic ZIP.');
  const encoder = new TextEncoder();
  const compress = opts.compress !== false;
  const { time, date } = dosDateTime(opts.date ?? new Date());
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    if (!name.length || name.length > 65535) throw new Error('Invalid ZIP entry name.');
    if (offset + data.length > 0xffffffff) throw new Error('ZIP length limit exceeded.');

    const crc = crc32(data);
    let method = 0;
    let payload = data;
    if (compress && data.length > 64 && COMPRESSIBLE.test(file.path)) {
      const deflated = await deflateRaw(data);
      if (deflated && deflated.length < data.length) {
        method = 8;
        payload = deflated;
      }
    }

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const ev = new DataView(entry.buffer);
    ev.setUint32(0, 0x02014b50, true);
    ev.setUint16(4, 20, true);
    ev.setUint16(6, 20, true);
    ev.setUint16(8, 0x0800, true);
    ev.setUint16(10, method, true);
    ev.setUint16(12, time, true);
    ev.setUint16(14, date, true);
    ev.setUint32(16, crc, true);
    ev.setUint32(20, payload.length, true);
    ev.setUint32(24, data.length, true);
    ev.setUint16(28, name.length, true);
    ev.setUint32(42, offset, true);
    entry.set(name, 46);

    parts.push(local, payload);
    central.push(entry);
    offset += local.length + payload.length;
  }

  const centralSize = central.reduce((n, e) => n + e.length, 0);
  if (offset + centralSize > 0xffffffff) throw new Error('ZIP exceeds classic ZIP limits.');

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const blobParts = [...parts, ...central, end].map((u) => u.slice().buffer as ArrayBuffer);
  return new Blob(blobParts, { type: 'application/zip' });
}
