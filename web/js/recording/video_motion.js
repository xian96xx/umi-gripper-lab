/* Decodes a video once, small and grey, and measures what the picture does: change per second, brightness, frozen stretches,
 * and which stretches cannot be decoded. Uses WebCodecs with the sample table read by mp4.js. Returns null when the browser has no decoder. */
(function () {
  "use strict";
  const W = 96, LEVELS = 8, SHARE = 0.003;
  /** Does b show something else than a? A picture that stands still changes a little whenever it is encoded again: less than 0.05 % of the pixels by more
   *  than 8 grey levels, unless the bit rate is very low. A hand that moves 1 cm changed at least 3 %. */
  function differs(a, b) { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > LEVELS) n++; return n > SHARE * a.length; }

  /** Takes the small grey pictures of a video one after the other. usual: the normal time from frame to frame. */
  class Meter {
    constructor(usual) { Object.assign(this, { usual, t: [], v: [], luma: [], runs: [], prev: null, prevT: 0, run: null, first: null }); }
    add(g, now) {
      const hist = new Uint32Array(256), { prev, prevT } = this;
      for (let i = 0; i < g.length; i++) hist[g[i] | 0]++;
      let k = 255, n = 0;
      while (k > 0 && (n += hist[k]) < g.length / 4) k--;
      this.luma.push(k);
      if (prev) {
        let s = 0;
        for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - prev[i]);
        const dt = now - prevT;
        this.t.push((now + prevT) / 2); this.v.push(dt > 0 && dt < 1.8 * this.usual ? s / g.length / dt : NaN);
        if (this.run && !differs(this.first, g)) this.run[1] = now;      // compared with the first picture, so that a slow movement adds up
        else if (!differs(prev, g)) { this.first = prev; this.runs.push((this.run = [prevT, now])); } else this.run = null;
      }
      this.prev = g; this.prevT = now;
    }
    /** The next picture does not follow the last one, because something in between could not be decoded. */
    cut() { this.prev = this.run = null; }
    /** Stretches in which the picture stands still. Shorter ones say nothing: at 60 frames per second a slow movement hardly shows. */
    still(least = 0.2) { return this.runs.filter(([a, b]) => b - a >= least); }
  }
  if (typeof module === "object" && module.exports) { module.exports = { Meter, differs }; return; }

  const EDL = (window.EDL = window.EDL || {});
  EDL.videoMotion = async function (blob, probe, { seconds = 120, progress } = {}) {
    if (!("VideoDecoder" in window) || !probe) return null;
    const { samples, pts, codec, width, height, description } = probe, H = Math.max(2, Math.round((W * height) / width));
    const config = { codec, codedWidth: width, codedHeight: height, optimizeForLatency: true, ...(description ? { description } : {}) };
    try { if (!(await VideoDecoder.isConfigSupported(config)).supported) return null; } catch (_) { return null; }
    // Halving the picture step by step averages all of it. In one big step some browsers leave most pixels out, whatever quality is asked for, and then the noise
    // of a compressed video looks like movement.
    const steps = [8, 4, 2, 1].map((k) => { const c = document.createElement("canvas"); c.width = W * k; c.height = H * k; return c.getContext("2d", { willReadFrequently: true }); });
    const usual = EDL.align.usual(probe.frames), meter = new Meter(usual), broken = [];
    let bad = null, first = 0;
    const make = () => new VideoDecoder({
      output(frame) {
        const now = frame.timestamp / 1e6;
        if (broken.length && broken[broken.length - 1][1] == null) broken[broken.length - 1][1] = now;
        steps.forEach((x, k) => x.drawImage(k ? steps[k - 1].canvas : frame, 0, 0, x.canvas.width, x.canvas.height)); frame.close();
        const d = steps[3].getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
        for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
        meter.add(g, now);
      },
      error(e) { bad = e; },
    });
    let decoder = make(), n = pts.length;
    decoder.configure(config);
    if (probe.frames[n - 1] > seconds) { n = 0; while (n < pts.length && pts[n] <= seconds) n++; }
    const CHUNK = 60, end = n, seen = () => (meter.luma.length ? meter.prevT : -1);
    /** After an error: note the damaged stretch and go on at the next key frame. */
    function again() {
      bad = null; meter.cut();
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
    if (meter.luma.length < 2) return null;
    return { t: Float64Array.from(meter.t), v: Float64Array.from(meter.v), luma: EDL.table.median(meter.luma), runs: meter.still(), broken: broken.map(([p, q]) => [p, q == null ? meter.prevT : q]), frames: meter.luma.length, seconds: n < pts.length ? seconds : null };
  };
})();
