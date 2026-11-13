// PNG data is already compressed, so ZIP's STORE method avoids unnecessary CPU.
const encoder = new TextEncoder();

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function record(size: number, fill: (view: DataView) => void) {
  const bytes = new Uint8Array(size);
  fill(new DataView(bytes.buffer));
  return bytes;
}

export function createPngZip(files: Array<{ name: string; bytes: Uint8Array }>): Blob {
  if (!files.length || files.length > 12) throw new Error("Jumlah slide ZIP tidak valid.");
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    if (!/^menfess-slide-\d{2}\.png$/.test(file.name) || file.bytes.length > 10_000_000) {
      throw new Error("Nama atau ukuran PNG tidak valid.");
    }
    const name = encoder.encode(file.name);
    const checksum = crc32(file.bytes);
    const local = record(30, (view) => {
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0800, true);
      view.setUint32(14, checksum, true);
      view.setUint32(18, file.bytes.length, true);
      view.setUint32(22, file.bytes.length, true);
      view.setUint16(26, name.length, true);
    });
    const directory = record(46, (view) => {
      view.setUint32(0, 0x02014b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, 0x0800, true);
      view.setUint32(16, checksum, true);
      view.setUint32(20, file.bytes.length, true);
      view.setUint32(24, file.bytes.length, true);
      view.setUint16(28, name.length, true);
      view.setUint32(42, offset, true);
    });
    parts.push(local, Uint8Array.from(name), Uint8Array.from(file.bytes));
    central.push(directory, name);
    offset += local.length + name.length + file.bytes.length;
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  parts.push(...central.map((item) => Uint8Array.from(item)));
  parts.push(record(22, (view) => {
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, files.length, true);
    view.setUint16(10, files.length, true);
    view.setUint32(12, centralSize, true);
    view.setUint32(16, offset, true);
  }));
  return new Blob(parts, { type: "application/zip" });
}
