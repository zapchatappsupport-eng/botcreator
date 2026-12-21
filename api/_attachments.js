// Bounded text/ZIP project-file inspection for BotFactory AI.
const zlib = require('zlib');
const TEXT_EXT = /\.(tpy|py|js|mjs|cjs|ts|tsx|jsx|html|css|json|md|txt|yaml|yml|xml|sql|csv|toml|ini|sh|bat|env\.example)$/i;
const MAX_UPLOAD = 3 * 1024 * 1024;
const MAX_EXTRACTED = 2 * 1024 * 1024;
const MAX_FILES = 60;
function safeName(name) {
  const n = String(name || '').replace(/\\/g, '/');
  if (!n || n.startsWith('/') || n.split('/').some(p => p === '..')) return '';
  return n.slice(0, 180);
}
function zipText(buf) {
  let eocd = -1;
  for (let i = Math.max(0, buf.length - 65557); i <= buf.length - 22; i++) {
    if (buf.readUInt32LE(i) === 0x06054b50) eocd = i;
  }
  if (eocd < 0) throw new Error('ZIP directory not found.');
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  if (count > MAX_FILES || pos >= buf.length) throw new Error('ZIP contains too many files or is invalid.');
  const out = []; let total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Invalid ZIP directory entry.');
    const method = buf.readUInt16LE(pos + 10), csize = buf.readUInt32LE(pos + 20), usize = buf.readUInt32LE(pos + 24);
    const nl = buf.readUInt16LE(pos + 28), el = buf.readUInt16LE(pos + 30), cl = buf.readUInt16LE(pos + 32), off = buf.readUInt32LE(pos + 42);
    const name = safeName(buf.subarray(pos + 46, pos + 46 + nl).toString('utf8'));
    pos += 46 + nl + el + cl;
    if (!name || name.endsWith('/') || !TEXT_EXT.test(name)) continue;
    total += usize;
    if (total > MAX_EXTRACTED || usize > MAX_EXTRACTED || off + 30 > buf.length) throw new Error('ZIP expands beyond the 2 MB text-inspection limit.');
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error('Invalid ZIP file entry.');
    const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28), start = off + 30 + lnl + lel;
    if (start + csize > buf.length) throw new Error('Truncated ZIP entry.');
    const compressed = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_EXTRACTED });
    else continue;
    if (data.length > MAX_EXTRACTED) throw new Error('ZIP entry too large.');
    out.push({ name, text: data.toString('utf8').slice(0, 20000) });
  }
  return out;
}
function inspect(attachments) {
  if (!Array.isArray(attachments)) return '';
  const chunks = []; let bytes = 0, count = 0;
  for (const a of attachments.slice(0, 5)) {
    const name = safeName(a && a.name);
    const raw = String(a && a.data || '');
    if (!name || !raw || raw.length > MAX_UPLOAD * 1.4) continue;
    const buf = Buffer.from(raw, 'base64');
    bytes += buf.length;
    if (bytes > MAX_UPLOAD) throw new Error('Total upload limit is 3 MB.');
    let entries = [];
    if (/\.zip$/i.test(name)) entries = zipText(buf);
    else if (TEXT_EXT.test(name)) entries = [{ name, text: buf.toString('utf8').slice(0, 20000) }];
    for (const e of entries) {
      if (++count > MAX_FILES) break;
      chunks.push('--- FILE: ' + e.name + ' ---\\n' + e.text);
    }
  }
  return chunks.join('\\n\\n').slice(0, 50000);
}
module.exports = { inspect };
