import path from 'node:path';
import { unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { Parser } from 'htmlparser2';
import { initMobiFile, initKf8File } from '@lingo-reader/mobi-parser';
import { parseNovel, type Chapter, type ImportedBook } from '../core/model';

const MAX_TEXT = 5_000_000, MAX_FILE = 60_000_000;
const normalize = (text: string) => text.replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/[\t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const list = <T>(value: T | T[] | undefined): T[] => value === undefined ? [] : Array.isArray(value) ? value : [value];

export function decodeText(bytes: Uint8Array, encoding?: string) {
  if (encoding) return new TextDecoder(encoding).decode(bytes).replace(/^\uFEFF/, '');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

// Parse as inert text: never render ebook HTML or resolve external resources.
export function htmlText(html: string): { title: string; text: string } {
  const paragraphs: string[] = [], heading: string[] = [];
  let hidden = 0, inHeading = false, gotHeading = false;
  const blocks = new Set(['p', 'div', 'br', 'hr', 'li', 'h1', 'h2', 'h3', 'h4', 'section', 'article', 'tr', 'blockquote']);
  const excluded = new Set(['script', 'style', 'svg', 'head', 'noscript', 'iframe', 'object']);
  const parser = new Parser({
    onopentag(name) {
      if (excluded.has(name)) hidden++;
      if (hidden) return;
      if (blocks.has(name)) paragraphs.push('\n');
      if (!gotHeading && /^h[1-3]$/.test(name)) inHeading = true;
    },
    ontext(text) { if (!hidden) { paragraphs.push(text); if (inHeading) heading.push(text); } },
    onclosetag(name) {
      if (excluded.has(name)) { hidden = Math.max(0, hidden - 1); return; }
      if (hidden) return;
      if (inHeading && /^h[1-3]$/.test(name)) { inHeading = false; gotHeading = true; }
      if (blocks.has(name) && name !== 'br' && name !== 'hr') paragraphs.push('\n');
    },
  }, { decodeEntities: true });
  parser.end(html);
  return { title: normalize(heading.join('')).slice(0, 180), text: normalize(paragraphs.join('')) };
}

function finalize(name: string, format: string, parts: { title: string; text: string }[], title?: string, warnings: string[] = []): ImportedBook {
  const chapters: Chapter[] = [];
  let total = 0;
  for (const part of parts) {
    const text = normalize(part.text); if (!text) continue;
    total += text.length; if (total > MAX_TEXT) throw new Error('正文超过 500 万字符，请按卷拆分后导入。');
    const parsed = parseNovel(text);
    if (parsed.length === 1) parsed[0].title = part.title.trim().slice(0, 180) || parsed[0].title;
    for (const chapter of parsed) chapters.push({ ...chapter, order: chapters.length + 1 });
  }
  if (!chapters.length) throw new Error('没有找到可提取的正文。文件可能是扫描图片、加密内容或不受支持的变体。');
  if (chapters.length > 10000) throw new Error('章节数量过多，请按卷导入。');
  return { name, format, title, chapters, text: chapters.map(c => c.text).join('\n\n'), warnings };
}

function xml(bytes: Uint8Array) {
  const text = decodeText(bytes);
  if (/<!ENTITY/i.test(text)) throw new Error('电子书包含不支持的 XML 实体定义。');
  return new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, processEntities: false }).parse(text);
}

function epub(name: string, bytes: Uint8Array): ImportedBook {
  let expanded = 0;
  const archive = unzipSync(bytes, { filter(entry) {
    const keep = /\.(?:xml|opf|xhtml|html|htm|ncx)$/i.test(entry.name) || entry.name === 'mimetype';
    if (!keep) return false;
    expanded += entry.originalSize;
    if (entry.originalSize > 25_000_000 || expanded > 100_000_000) throw new Error('电子书解压后的文本体积过大。');
    return true;
  } });
  const container = archive['META-INF/container.xml'];
  if (!container) throw new Error('EPUB 缺少 META-INF/container.xml，文件不完整。');
  const root = list<any>(xml(container)?.container?.rootfiles?.rootfile).find(r => r['@_full-path']);
  const opfPath = root?.['@_full-path'];
  if (!opfPath || !archive[opfPath]) throw new Error('EPUB 的内容清单不存在。');
  const book = xml(archive[opfPath])?.package;
  const manifest = new Map<string, any>(list<any>(book?.manifest?.item).map(item => [item['@_id'], item]));
  const spine = list<any>(book?.spine?.itemref).filter(item => item['@_linear'] !== 'no');
  if (!spine.length) throw new Error('EPUB 没有正文阅读顺序（spine）。');
  const resolve = (href: string) => {
    let decoded = href.split('#')[0]; try { decoded = decodeURIComponent(decoded); } catch {}
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(opfPath), decoded));
    if (/^(?:\.\.\/|\/|[a-z]+:)/i.test(resolved)) throw new Error('EPUB 包含无效的内部文件路径。');
    return resolved;
  };
  const encrypted = new Set<string>();
  if (archive['META-INF/encryption.xml']) {
    const tree = xml(archive['META-INF/encryption.xml']);
    for (const item of list<any>(tree?.encryption?.EncryptedData)) {
      const uri = item?.CipherData?.CipherReference?.['@_URI']; if (typeof uri === 'string') encrypted.add(decodeURIComponent(uri));
    }
  }
  const parts: { title: string; text: string }[] = [], warnings: string[] = [];
  for (const item of spine) {
    const entry = manifest.get(item['@_idref']);
    if (!entry?.['@_href']) throw new Error('EPUB 的正文顺序引用了不存在的章节。');
    const filename = resolve(entry['@_href']);
    if (encrypted.has(filename)) throw new Error('这本 EPUB 的正文有 DRM 加密，无法直接导入。请使用可读取的无加密版本。');
    if (!archive[filename]) throw new Error(`EPUB 缺少正文文件：${filename}`);
    const { title, text } = htmlText(decodeText(archive[filename]));
    if (text) parts.push({ title: title || `章节 ${parts.length + 1}`, text });
    else warnings.push(`已跳过无文字页面：${path.posix.basename(filename)}`);
  }
  const title = book?.metadata?.title;
  return finalize(name, 'EPUB', parts, typeof title === 'string' ? title : undefined, [...new Set(warnings)]);
}

export function palmRecords(bytes: Uint8Array) {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 86) throw new Error('电子书的 Palm 数据库头不完整。');
  const count = buffer.readUInt16BE(76), tableEnd = 78 + count * 8;
  if (!count || count > 30000 || tableEnd > buffer.length) throw new Error('电子书的记录表损坏。');
  const starts = Array.from({ length: count }, (_, i) => buffer.readUInt32BE(78 + i * 8));
  if (starts.some((v, i) => v < tableEnd || v > buffer.length || (i > 0 && v < starts[i - 1]))) throw new Error('电子书的记录偏移无效。');
  return { signature: buffer.toString('ascii', 60, 68), records: starts.map((start, i) => buffer.subarray(start, starts[i + 1] ?? buffer.length)) };
}

// PalmDOC's byte-oriented LZ77: literal runs, distance/length pairs, and space pairs.
export function decodePalmDoc(input: Uint8Array): Uint8Array {
  const output: number[] = [];
  for (let i = 0; i < input.length;) {
    const byte = input[i++];
    if (byte >= 1 && byte <= 8) {
      if (i + byte > input.length) throw new Error('PalmDOC 原文数据被截断。');
      for (let n = 0; n < byte; n++) output.push(input[i++]);
    } else if (byte < 128) output.push(byte);
    else if (byte >= 192) output.push(32, byte ^ 128);
    else {
      if (i >= input.length) throw new Error('PalmDOC 压缩记录不完整。');
      const code = ((byte & 63) << 8) | input[i++], distance = code >> 3, length = (code & 7) + 3;
      if (!distance || distance > output.length) throw new Error('PalmDOC 压缩回溯距离无效。');
      for (let n = 0; n < length; n++) output.push(output[output.length - distance]);
    }
    if (output.length > 1_000_000) throw new Error('单条电子书压缩记录过大。');
  }
  return Uint8Array.from(output);
}

function trimMobiRecord(record: Buffer, flags: number) {
  let end = record.length;
  for (let remaining = flags >>> 1; remaining; remaining >>>= 1) {
    if (!(remaining & 1)) continue;
    let size = 0, shift = 0, position = end;
    while (position > 0 && shift <= 28) {
      const byte = record[--position]; size += (byte & 127) * 2 ** shift;
      if (byte & 128) break; shift += 7;
    }
    if (size <= 0 || size > end) throw new Error('MOBI 附加记录尺寸无效。');
    end -= size;
  }
  if (flags & 1) { if (!end) throw new Error('MOBI 尾部数据损坏。'); end -= (record[end - 1] & 3) + 1; }
  if (end < 0) throw new Error('MOBI 正文记录损坏。');
  return record.subarray(0, end);
}

function splitBytes(input: Buffer, marker: Buffer): Buffer[] {
  const parts: Buffer[] = []; let start = 0, next: number;
  while ((next = input.indexOf(marker, start)) >= 0) { parts.push(input.subarray(start, next)); start = next + marker.length; }
  parts.push(input.subarray(start)); return parts.filter(b => b.length > 0);
}

function haodoo(name: string, signature: string, records: Buffer[]) {
  const unicode = signature === 'BOOKMTIU', encoding = unicode ? 'utf-16le' : 'big5';
  const fields = splitBytes(records[0], Buffer.from(unicode ? [27, 0] : [27]));
  if (fields.length < 3) throw new Error('UPDB / 好读 PDB 的目录头不完整。');
  const count = Number(fields[1].toString('ascii').replace(/\0/g, '').trim());
  if (!Number.isInteger(count) || count < 1 || count >= records.length) throw new Error('UPDB 目录数量与正文记录不一致。');
  const title = decodeText(fields[0], encoding).replace(/\0/g, '').trim();
  const titles = unicode ? decodeText(fields[2], encoding).split(/\r?\n/).map(normalize) : fields.slice(2).map(b => normalize(decodeText(b, encoding)));
  const parts = Array.from({ length: count }, (_, i) => ({ title: titles[i] || `第 ${i + 1} 章`, text: decodeText(records[i + 1], encoding) }));
  return finalize(name, unicode ? 'UPDB' : 'PDB（好读）', parts, title);
}

async function mobi(name: string, bytes: Uint8Array, scratch: string, signature: string, records: Buffer[]) {
  const header = records[0];
  if (header.length < 16) throw new Error('PalmDOC / MOBI 正文头损坏。');
  const compression = header.readUInt16BE(0), count = header.readUInt16BE(8);
  if (header.readUInt16BE(12) !== 0) throw new Error('这本电子书的正文有 DRM 加密，无法直接导入。');
  if (count < 1 || count >= records.length) throw new Error('电子书正文记录数量无效。');
  if (header.readUInt32BE(4) > 30_000_000) throw new Error('电子书声明的正文体积过大。');
  const isMobi = signature === 'BOOKMOBI';
  if (isMobi && (header.length < 116 || header.toString('ascii', 16, 20) !== 'MOBI')) throw new Error('文件缺少有效的 MOBI 头。');
  const version = isMobi ? header.readUInt32BE(36) : 0;
  if (version >= 8 || compression === 17480) {
    const parser = version >= 8 ? await initKf8File(bytes, scratch) : await initMobiFile(bytes, scratch);
    try {
      const parts: { title: string; text: string }[] = [];
      for (const entry of parser.getSpine()) {
        const raw = 'text' in entry ? entry.text : (await parser.loadChapter(entry.id))?.html;
        if (typeof raw !== 'string') throw new Error('无法读取 MOBI / KF8 章节。');
        const result = htmlText(raw); parts.push({ title: result.title || `章节 ${parts.length + 1}`, text: result.text });
      }
      return finalize(name, version >= 8 ? 'MOBI / KF8' : 'MOBI', parts, parser.getMetadata().title);
    } finally { parser.destroy(); }
  }
  if (compression !== 1 && compression !== 2) throw new Error(`暂不支持这种 PalmDOC 压缩方式（${compression}）。`);
  const flags = isMobi && header.length >= 244 && header.readUInt32BE(20) >= 228 ? header.readUInt32BE(240) : 0;
  const pieces: Uint8Array[] = [];
  let expanded = 0;
  for (const r of records.slice(1, count + 1)) {
    const stripped = trimMobiRecord(r, flags), text = compression === 2 ? decodePalmDoc(stripped) : stripped;
    expanded += text.length; if (expanded > 30_000_000) throw new Error('电子书解压后的正文过大。');
    pieces.push(text);
  }
  const textBytes = Buffer.concat(pieces), declaredSize = header.readUInt32BE(4);
  if (declaredSize > textBytes.length) throw new Error('电子书正文被截断，不能完整导入。');
  const encoding = isMobi ? ({ 65001: 'utf-8', 1252: 'windows-1252', 950: 'big5', 936: 'gb18030' } as Record<number, string>)[header.readUInt32BE(28)] : undefined;
  if (isMobi && !encoding) throw new Error('MOBI 使用了当前不支持的正文编码。');
  const text = decodeText(textBytes.subarray(0, declaredSize || textBytes.length), encoding);
  if (isMobi) {
    const parts = text.split(/<mbp:pagebreak\b[^>]*\/?\s*>/i).map(part => htmlText(part)).map((p, i) => ({ title: p.title || `章节 ${i + 1}`, text: p.text }));
    return finalize(name, name.toLowerCase().endsWith('.prc') ? 'PRC / MOBI' : 'MOBI', parts);
  }
  return finalize(name, 'PRC / PalmDOC', [{ title: '', text }]);
}

export async function parseEbook(name: string, bytes: Uint8Array, scratch: string): Promise<ImportedBook> {
  if (bytes.length > MAX_FILE) throw new Error('单个文件超过 60 MB，请分卷导入。');
  const extension = path.extname(name).toLowerCase();
  if (['.txt', '.md', '.markdown'].includes(extension)) return finalize(name, extension === '.txt' ? 'TXT' : 'Markdown', [{ title: '', text: decodeText(bytes) }]);
  if (extension === '.epub') return epub(name, bytes);
  if (['.mobi', '.prc', '.updb', '.pdb', '.azw3'].includes(extension)) {
    const { signature, records } = palmRecords(bytes);
    if (signature === 'BOOKMTIU' || signature === 'BOOKMTIT') return haodoo(name, signature, records);
    if (signature === 'BOOKMOBI' || signature === 'TEXtREAd') return mobi(name, bytes, scratch, signature, records);
    throw new Error(`文件不是支持的电子书变体（标识 ${signature.replace(/[^\w]/g, '?')}）。PRC 也可能是 Palm 应用而非电子书。`);
  }
  throw new Error('请选择 TXT、Markdown、EPUB、MOBI、PRC、UPDB 或 PDB 电子书。');
}
