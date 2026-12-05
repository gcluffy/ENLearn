import zlib from 'node:zlib';
const enc = new TextEncoder();
const concat = arrs => { const n = arrs.reduce((s, a) => s + a.length, 0); const out = new Uint8Array(n); let p = 0; for (const a of arrs) { out.set(a, p); p += a.length; } return out; };
const u32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v); return b; };
const u64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v)); return b; };
const u16 = v => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v); return b; };
const xml = '<Dictionary GeneratedByEngineVersion="2.0" RequiredEngineVersion="2.0" Format="Html" KeyCaseSensitive="No" StripKey="Yes" Encrypted="0" Encoding="UTF-8" StyleSheet=""/>';
const header = new Uint8Array(xml.length * 2);
for (let i = 0; i < xml.length; i++) { header[i * 2] = xml.charCodeAt(i) & 0xff; header[i * 2 + 1] = xml.charCodeAt(i) >> 8; }
const recs = ['<b>mdxtest</b> n. 测试词条', '<i>mdxsecond</i> 第二个词条'];
const recData = enc.encode(recs.join(''));
const off2 = enc.encode(recs[0]).length;
const keyParts = [];
for (const [k, o] of [['mdxtest', 0], ['mdxsecond', off2]]) keyParts.push(enc.encode(k), new Uint8Array([0]), u64(o));
const keyData = concat(keyParts);
const wrap = comp => concat([u32(2), u32(0), comp]);
const kw = wrap(zlib.deflateSync(keyData));
const rw = wrap(zlib.deflateSync(recData));
const firstKey = concat([enc.encode('mdxtest'), new Uint8Array([0])]);
const lastKey = concat([enc.encode('mdxsecond'), new Uint8Array([0])]);
const bytes = concat([
  u32(header.length), header, u32(0),
  u64(1), u64(2),
  u16(firstKey.length), firstKey, u16(lastKey.length), lastKey, u64(kw.length), u64(keyData.length),
  u64(1), u64(2),
  u64(rw.length), u64(recData.length),
  kw, rw
]);
console.log('total bytes:', bytes.length, 'header:', header.length, 'kw:', kw.length, 'rw:', rw.length);
// walk parser
const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
let pos = 0;
const rd32 = () => { const v = dv.getUint32(pos); pos += 4; return v; };
const rd64 = () => { const hi = dv.getUint32(pos), lo = dv.getUint32(pos + 4); pos += 8; return hi * 4294967296 + lo; };
const rd16 = () => { const v = dv.getUint16(pos); pos += 2; return v; };
const headerLen = rd32(); console.log('headerLen', headerLen, 'pos', pos);
pos += headerLen + 4; console.log('after header pos', pos);
console.log('numKeyBlocks', rd64(), 'entries', rd64(), 'pos', pos);
const fs16 = rd16(); pos += fs16; const ls16 = rd16(); pos += ls16;
console.log('firstSize', fs16, 'lastSize', ls16, 'pos', pos);
const kc = rd64(), kd = rd64(); console.log('keyComp', kc, 'keyDecomp', kd, 'pos', pos);
pos += kc; console.log('after keyblock pos', pos);
console.log('numRecBlocks', rd64(), 'entries', rd64(), 'pos', pos);
const rc = rd64(), rd = rd64(); console.log('recComp', rc, 'recDecomp', rd, 'pos', pos);
pos += rc; console.log('final pos', pos, '== total?', pos === bytes.length);
