import { zipSync, strToU8 } from 'fflate';

export const bodies = ['顾青在山道上遇见了江遥。', '江遥决定和顾青一起下山。'];
export function epubFixture(encrypted = false) {
  const entries: Record<string, Uint8Array> = {
    'mimetype': strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
    'OPS/book.opf': strToU8('<package><metadata><dc:title xmlns:dc="dc">山中来客</dc:title></metadata><manifest><item id="b" href="two.xhtml"/><item id="a" href="%E4%B8%80.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
    'OPS/two.xhtml': strToU8(`<html><h1>第二章 同行</h1><p>${bodies[1]}</p></html>`),
    'OPS/一.xhtml': strToU8(`<html><head><title>不应导入</title></head><body><h1>第一章 山中来客</h1><p>${bodies[0]}</p><script>不应执行或导入</script></body></html>`),
  };
  if (encrypted) entries['META-INF/encryption.xml'] = strToU8('<encryption><EncryptedData><CipherData><CipherReference URI="OPS/一.xhtml"/></CipherData></EncryptedData></encryption>');
  return zipSync(entries);
}
export function palmFixture(signature: string, records: Buffer[]) {
  const head = Buffer.alloc(78 + records.length * 8 + 2); head.write(signature, 60, 'ascii'); head.writeUInt16BE(records.length, 76);
  let position = head.length;
  records.forEach((record, i) => { head.writeUInt32BE(position, 78 + i * 8); position += record.length; });
  return Buffer.concat([head, ...records]);
}
export function mobiFixture(compressed = false, palm = false, drm = false) {
  const source = Buffer.from(palm ? `第一章 山中来客\n${bodies[0]}\n第二章 同行\n${bodies[1]}` : `<h1>第一章 山中来客</h1><p>${bodies[0]}</p><mbp:pagebreak/><h1>第二章 同行</h1><p>${bodies[1]}</p>`);
  // Literal runs are a valid PalmDOC stream, including UTF-8 bytes >= 128.
  const parts: Buffer[] = [];
  for (let i = 0; i < source.length; i += 8) { const run = source.subarray(i, i + 8); parts.push(Buffer.from([run.length]), run); }
  const header = Buffer.alloc(palm ? 16 : 248); header.writeUInt16BE(compressed ? 2 : 1, 0); header.writeUInt32BE(source.length, 4); header.writeUInt16BE(1, 8); header.writeUInt16BE(4096, 10); header.writeUInt16BE(drm ? 2 : 0, 12);
  if (!palm) { header.write('MOBI', 16, 'ascii'); header.writeUInt32BE(232, 20); header.writeUInt32BE(65001, 28); header.writeUInt32BE(6, 36); }
  return palmFixture(palm ? 'TEXtREAd' : 'BOOKMOBI', [header, compressed ? Buffer.concat(parts) : source]);
}
export function updbFixture() {
  const marker = Buffer.from([27, 0]);
  const header = Buffer.concat([Buffer.from('山中来客', 'utf16le'), marker, Buffer.from('2'), marker, Buffer.from('山中来客\r\n同行', 'utf16le')]);
  return palmFixture('BOOKMTIU', [header, ...bodies.map(text => Buffer.from(text, 'utf16le'))]);
}
