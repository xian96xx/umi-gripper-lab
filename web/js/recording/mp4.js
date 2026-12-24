/* Reads the frame table of an MP4 / MOV file: the time of every frame, without decoding anything.
 * This is what makes dropped frames visible and stepping exact to the frame. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).mp4 = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const read = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
  const four = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));

  /** Boxes directly inside v[from, to). */
  function* boxes(v, from, to) {
    for (let p = from; p + 8 <= to; ) {
      let size = v.getUint32(p), head = 8;
      if (size === 1) { size = Number(v.getBigUint64(p + 8)); head = 16; } else if (size === 0) size = to - p;
      if (size < head) return;
      yield { type: four(v, p + 4), at: p + head, end: Math.min(to, p + size) };
      p += size;
    }
  }
  const find = (v, box, type) => { for (const b of boxes(v, box.at, box.end)) if (b.type === type) return b; return null; };
  const path = (v, box, ...types) => types.reduce((b, t) => b && find(v, b, t), box);

  async function moov(blob) {
    for (let p = 0; p + 8 <= blob.size; ) {
      const h = await read(blob, p, Math.min(blob.size, p + 16));
      let size = h.getUint32(0);
      const type = four(h, 4);
      if (size === 1 && h.byteLength >= 16) size = Number(h.getBigUint64(8)); else if (size === 0) size = blob.size - p;
      if (type === "moov") return read(blob, p, p + size);
      if (size < 8 || !/^[\x20-\x7e]{4}$/.test(type)) return null;
      p += size;
    }
    return null;
  }
  const hex = (n) => n.toString(16).padStart(2, "0");

  function codec(v, entry) {
    // sample entry: 78 bytes of video fields, then configuration boxes
    for (const b of boxes(v, entry.at + 78, entry.end)) {
      const body = () => new Uint8Array(v.buffer.slice(v.byteOffset + b.at, v.byteOffset + b.end));
      if (b.type === "avcC") { const c = body(); return { codec: `${entry.type}.${hex(c[1])}${hex(c[2])}${hex(c[3])}`, description: c }; }
      if (b.type === "hvcC") {
        const c = body(), flags = new DataView(c.buffer).getUint32(2);
        let rev = 0;
        for (let i = 0; i < 32; i++) if (flags & (1 << i)) rev |= 1 << (31 - i);
        let limits = Array.from(c.slice(6, 12)).map((x) => x.toString(16).toUpperCase());
        while (limits.length && limits[limits.length - 1] === "0") limits.pop();
        return { codec: [entry.type, ["", "A", "B", "C"][c[1] >> 6] + (c[1] & 31), (rev >>> 0).toString(16).toUpperCase(), (c[1] & 32 ? "H" : "L") + c[12], ...limits].join("."), description: c };
      }
    }
    return { codec: entry.type, description: null };
  }

  /** null if the file is not an MP4 or has no frame table (fragmented files). */
  async function probe(blob) {
    const v = await moov(blob);
    if (!v) return null;
    const rootBox = { at: 8, end: v.byteLength }, mvhd = find(v, rootBox, "mvhd");
    const movieScale = mvhd ? v.getUint32(mvhd.at + (v.getUint8(mvhd.at) === 1 ? 20 : 12)) : 1000;
    for (const trak of boxes(v, rootBox.at, rootBox.end)) {
      if (trak.type !== "trak") continue;
      const hdlr = path(v, trak, "mdia", "hdlr");
      if (!hdlr || four(v, hdlr.at + 8) !== "vide") continue;
      const mdhd = path(v, trak, "mdia", "mdhd"), stbl = path(v, trak, "mdia", "minf", "stbl"), scale = v.getUint32(mdhd.at + (v.getUint8(mdhd.at) === 1 ? 20 : 12));
      const entry = boxes(v, find(v, stbl, "stsd").at + 8, find(v, stbl, "stsd").end).next().value;
      const width = v.getUint16(entry.at + 24), height = v.getUint16(entry.at + 26);
      const list = (type) => { const b = find(v, stbl, type); return b && { p: b.at + 8, n: v.getUint32(b.at + 4), box: b }; };
      const stts = list("stts"), ctts = list("ctts"), stss = list("stss"), stsz = find(v, stbl, "stsz"), stsc = list("stsc"), stco = list("stco"), co64 = list("co64");
      const n = stsz ? v.getUint32(stsz.at + 8) : 0;
      if (!n || !stts || !stsc || !(stco || co64)) return null;

      const time = new Float64Array(n), size = new Uint32Array(n), offset = new Float64Array(n), key = new Uint8Array(n).fill(stss ? 0 : 1);
      let k = 0, clock = 0;
      for (let i = 0; i < stts.n; i++) for (let c = v.getUint32(stts.p + 8 * i), d = v.getUint32(stts.p + 8 * i + 4); c > 0 && k < n; c--) { time[k++] = clock; clock += d; }
      if (ctts) { k = 0; for (let i = 0; i < ctts.n; i++) for (let c = v.getUint32(ctts.p + 8 * i), d = v.getInt32(ctts.p + 8 * i + 4); c > 0 && k < n; c--) time[k++] += d; }
      if (stss) for (let i = 0; i < stss.n; i++) key[v.getUint32(stss.p + 4 * i) - 1] = 1;
      const fixed = v.getUint32(stsz.at + 4);
      for (let i = 0; i < n; i++) size[i] = fixed || v.getUint32(stsz.at + 12 + 4 * i);
      const chunks = stco || co64, chunkAt = (i) => (stco ? v.getUint32(stco.p + 4 * i) : Number(v.getBigUint64(co64.p + 8 * i)));
      k = 0;
      for (let c = 0, e = 0; c < chunks.n && k < n; c++) {
        while (e + 1 < stsc.n && v.getUint32(stsc.p + 12 * (e + 1)) <= c + 1) e++;
        let at = chunkAt(c);
        for (let j = v.getUint32(stsc.p + 12 * e + 4); j > 0 && k < n; j--) { offset[k] = at; at += size[k++]; }
      }
      // edit list: where the track starts on the movie's clock
      let shift = 0;
      const elst = path(v, trak, "edts", "elst");
      if (elst) {
        const wide = v.getUint8(elst.at) === 1, step = wide ? 20 : 12;
        for (let i = 0, p = elst.at + 8; i < v.getUint32(elst.at + 4); i++, p += step) {
          const media = wide ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4), dur = wide ? Number(v.getBigUint64(p)) : v.getUint32(p);
          if (media < 0) shift += dur / movieScale; else { shift -= media / scale; break; }
        }
      }
      // A copy that stopped half way keeps the full table but not the pictures: only frames whose data is there count.
      let have = 0;
      while (have < n && offset[have] + size[have] <= blob.size) have++;
      const pts = Float64Array.from(time.subarray(0, have), (x) => x / scale + shift);
      return { width, height, ...codec(v, entry), pts, frames: Float64Array.from(pts).sort(), samples: { offset, size, key }, lost: n - have };
    }
    return null;
  }
  return { probe };
});
