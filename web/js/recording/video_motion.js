/* Decodes a video once, small and grey, and measures what the picture does: change per second, brightness, frozen stretches,
 * and which stretches cannot be decoded. Uses WebCodecs with the sample table read by mp4.js. Returns null when the browser has no decoder. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), W = 96;

  EDL.videoMotion = async function (blob, probe, { seconds = 120, progress } = {}) {
    if (!("VideoDecoder" in window) || !probe) return null;
    const { samples, pts, codec, width, height, description } = probe, H = Math.max(2, Math.round((W * height) / width));
    const config = { codec, codedWidth: width, codedHeight: height, optimizeForLatency: true, ...(description ? { description } : {}) };
    try { if (!(await VideoDecoder.isConfigSupported(config)).supported) return null; } catch (_) { return null; }
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = W; canvas.height = H;
    const t = [], v = [], luma = [];
    let prev = null, prevT = 0, run = null, bad = null, first = 0;
    const broken = [];
    const runs = [];                                                // stretches in which the picture does not change at all
    const usual = EDL.align.usual(probe.frames);
    const make = () => new VideoDecoder({
      output(frame) {
        const now = frame.timestamp / 1e6;
        if (broken.length && broken[broken.length - 1][1] == null) broken[broken.length - 1][1] = now;
        ctx.drawImage(frame, 0, 0, W, H); frame.close();
        const d = ctx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H), hist = new Uint32Array(256);
        for (let i = 0; i < g.length; i++) { g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]; hist[g[i] | 0]++; }
        let k = 255, n = 0;
        while (k > 0 && (n += hist[k]) < g.length / 4) k--;
        luma.push(k);
        if (prev) {
          let s = 0;
          for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - prev[i]);
          s /= g.length;
          const dt = now - prevT;
          if (s < 0.01) { if (run) run[1] = now; else runs.push((run = [prevT, now])); } else run = null;
          t.push((now + prevT) / 2); v.push(dt > 0 && dt < 1.8 * usual ? s / dt : NaN);
        }
        prev = g; prevT = now;
      },
      error(e) { bad = e; },
    });
    let decoder = make(), n = pts.length;
    decoder.configure(config);
    if (probe.frames[n - 1] > seconds) { n = 0; while (n < pts.length && pts[n] <= seconds) n++; }
    const CHUNK = 60, end = n, seen = () => (luma.length ? prevT : -1);
    /** After an error: note the damaged stretch and go on at the next key frame. */
    function again() {
      bad = null; prev = null; run = null;
      let k = first;
      while (k < end && !(samples.key[k] && pts[k] > Math.max(seen(), pts[first]) + 1e-6)) k++;
      broken.push([Math.max(0, seen()), k < end ? null : pts.subarray(0, end).reduce((a, b) => Math.max(a, b), 0) + usual]);
      if (k >= end || broken.length > 20) return end;
      decoder = make(); decoder.configure(config); first = k;
      return k;
    }
    for (let i = 0; i < n; i += CHUNK) {
      if (bad) i = again();
      if (i >= n) break;
      const stop = Math.min(n, i + CHUNK);
      let a = Infinity, b = 0;
      for (let k = i; k < stop; k++) { a = Math.min(a, samples.offset[k]); b = Math.max(b, samples.offset[k] + samples.size[k]); }
      const whole = b - a < 8e6 ? await blob.slice(a, b).arrayBuffer() : null;
      for (let k = i; k < stop && !bad; k++) {
        const data = whole ? new Uint8Array(whole, samples.offset[k] - a, samples.size[k]) : await blob.slice(samples.offset[k], samples.offset[k] + samples.size[k]).arrayBuffer();
        decoder.decode(new EncodedVideoChunk({ type: samples.key[k] ? "key" : "delta", timestamp: Math.round(pts[k] * 1e6), data }));
      }
      while (decoder.decodeQueueSize > 90 && !bad) await new Promise((ok) => setTimeout(ok, 4));
      if (progress) progress(stop / n);
      if (stop === n || bad) {                                      // errors arrive late: wait for them before deciding that this is the end
        try { if (!bad) await decoder.flush(); } catch (e) { bad = bad || e; }
        if (bad) { const k = again(); if (k < end) i = k - CHUNK; }
      }
    }
    if (decoder.state !== "closed") decoder.close();
    if (luma.length < 2) return null;
    return { t: Float64Array.from(t), v: Float64Array.from(v), luma: EDL.table.median(luma), runs, broken: broken.map(([p, q]) => [p, q == null ? prevT : q]), frames: luma.length, seconds: n < pts.length ? seconds : null };
  };
})();
