/* Reads the cells of an .xlsx file without a library: ZIP directory, inflate by the browser, then the sheet XML. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else (root.EDL = root.EDL || {}).xlsx = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const LIMIT = 60e6;                                             // unpacked bytes of one part: stops a file made to fill the memory
  const utf8 = new TextDecoder("utf-8");

  async function inflate(bytes) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = [];
    let n = 0, at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((n += value.length) > LIMIT) { reader.cancel(); throw new Error("表格太大，请拆成几个文件"); }
      parts.push(value);
    }
    const out = new Uint8Array(n);
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  /** Part name → function that returns its text. */
  function unzip(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
    if (bytes.length > 8 && v.getUint32(0, true) === 0xe011cfd0) throw new Error("这是旧版 .xls 或加密的文件，请另存为普通的 .xlsx");
    let end = bytes.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < 0) throw new Error("不是有效的 xlsx 文件，或者没有下载完整");
    let p = v.getUint32(end + 16, true);
    for (let k = v.getUint16(end + 10, true); k > 0; k--) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error("xlsx 文件的目录已损坏");
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), name = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      files.set(utf8.decode(bytes.subarray(p + 46, p + 46 + name)), async () => {
        const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = bytes.subarray(from, from + size);
        if (method !== 0 && method !== 8) throw new Error("xlsx 用了不支持的压缩方式");
        return utf8.decode(method ? await inflate(raw) : raw);
      });
      p += 46 + name + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }

  const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : NAMED[name] || m));
  /** Goes through the tags of an XML text. Namespace prefixes are dropped, a self-closing tag gives open and close. */
  function walk(xml, open, close, chars) {
    const tag = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<[!?][^>]*>|([^<]+)/g;
    for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
      if (m[6] !== undefined) chars(plain(m[6]));
      else if (m[5] !== undefined) chars(m[5]);
      else if (m[2]) {
        if (m[1]) { close(m[2]); continue; }
        const at = {};
        for (const [, k, a, b] of m[3].matchAll(/(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) at[k] = plain(a !== undefined ? a : b);
        open(m[2], at);
        if (m[4]) close(m[2]);
      }
    }
  }

  const cellAt = (ref) => { const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(ref) || [, "A", "1"]; return [Number(row) - 1, [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1]; };

  function strings(xml) {
    const out = [];
    let text = null, inside = false, ruby = false;
    walk(xml, (t) => { if (t === "si") text = ""; if (t === "t") inside = true; if (t === "rPh") ruby = true; }, (t) => { if (t === "si") out.push(text); if (t === "t") inside = false; if (t === "rPh") ruby = false; }, (s) => { if (inside && !ruby) text += s; });
    return out;
  }

  /** Cells as text. A merged range carries its value in every cell, because task lists often merge the scene column. */
  function sheet(xml, shared) {
    const rows = [], merged = [];
    let r = -1, c = -1, type = "", value = "", reading = false;
    walk(xml, (t, a) => {
      if (t === "row") { r = a.r ? Number(a.r) - 1 : r + 1; c = -1; }
      else if (t === "c") { if (a.r) [r, c] = cellAt(a.r); else c += 1; type = a.t || "n"; value = ""; }
      else if (t === "v" || t === "t") reading = true;
      else if (t === "mergeCell" && a.ref) merged.push(a.ref.split(":").map(cellAt));
    }, (t) => {
      if (t === "v" || t === "t") reading = false;
      else if (t === "c" && value !== "") (rows[r] = rows[r] || [])[c] = type === "s" ? shared[Number(value)] || "" : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : value;
    }, (s) => { if (reading) value += s; });
    for (const [[r0, c0], [r1, c1] = [r0, c0]] of merged) {
      const v = (rows[r0] || [])[c0];
      if (v) for (let i = r0; i <= Math.min(r1, rows.length + 500); i++) for (let k = c0; k <= c1; k++) { rows[i] = rows[i] || []; if (rows[i][k] == null) rows[i][k] = v; }
    }
    const width = rows.reduce((n, x) => Math.max(n, x ? x.length : 0), 0);
    return Array.from(rows, (x) => Array.from({ length: width }, (_, i) => (x && x[i] != null ? String(x[i]).trim() : "")));
  }

  /** @returns {Promise<{name: string, rows: string[][]}[]>} the sheets in the order of the workbook. */
  async function read(buffer) {
    const files = unzip(new Uint8Array(buffer)), part = (n) => (files.has(n) ? files.get(n)() : Promise.resolve("")), book = await part("xl/workbook.xml");
    if (!book) throw new Error("文件里没有工作表，可能不是 Excel 表格");
    const target = {}, list = [];
    walk(await part("xl/_rels/workbook.xml.rels"), (t, a) => { if (t === "Relationship") target[a.Id] = a.Target.startsWith("/") ? a.Target.slice(1) : `xl/${a.Target}`; }, () => {}, () => {});
    walk(book, (t, a) => { if (t === "sheet") list.push({ name: a.name, path: target[a.id], hidden: a.state && a.state !== "visible" }); }, () => {}, () => {});
    const shared = strings(await part("xl/sharedStrings.xml")), out = [];
    for (const s of list) if (!s.hidden && files.has(s.path)) out.push({ name: s.name, rows: sheet(await part(s.path), shared) });
    return out;
  }
  return { read };
});
