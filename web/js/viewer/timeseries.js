/* Stacked time-series panels on one canvas, with a shared time axis, playhead, hover readout and limits.
 * Click or drag on the plot to seek. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {});
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const PAD = { l: 44, r: 12, head: 22, gap: 10, foot: 18 };

  function nice(max) {
    if (!(max > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(max)), m = max / p;
    return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => m <= s + 1e-9) * p;
  }

  EDL.Timeseries = class {
    /** panels: [{ title, unit, digits, max?, limit?, series: [{ name, color: "--css-var", data, dash? }] }] */
    constructor(canvas, onSeek) {
      this.c = canvas; this.ctx = canvas.getContext("2d"); this.hover = null; this.data = null;
      let down = false;
      const time = (e) => { const b = canvas.getBoundingClientRect(), d = this.data; return Math.min(d.x1, Math.max(d.x0, d.x0 + ((e.clientX - b.left - PAD.l) / (b.width - PAD.l - PAD.r)) * (d.x1 - d.x0))); };
      canvas.addEventListener("pointerdown", (e) => { if (!this.data || !onSeek) return; down = true; canvas.setPointerCapture(e.pointerId); onSeek(time(e)); });
      canvas.addEventListener("pointermove", (e) => { if (!this.data) return; this.hover = time(e); if (down) onSeek(this.hover); });
      canvas.addEventListener("pointerup", () => { down = false; });
      canvas.addEventListener("pointerleave", () => { this.hover = null; });
    }
    /** x0, x1: time range; hz: sample rate; first sample is at x0. */
    set(d) {
      this.data = d;
      for (const p of d.panels) {
        let m = p.limit || 0;
        for (const s of p.series) for (const v of s.data) if (v > m) m = v;
        p.top = p.max || nice(Math.max(m * 1.08, (p.limit || 0) * 1.3));
      }
    }
    draw(cursor) {
      const { c, ctx, data: d } = this;
      if (!d || !c.clientWidth) return;
      const r = Math.min(window.devicePixelRatio || 1, 2), W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
      ctx.setTransform(r, 0, 0, r, 0, 0);
      const ink = css("--text"), dim = css("--text-2"), grid = css("--line-2"), bad = css("--bad");
      ctx.clearRect(0, 0, W, H);
      const n = d.panels.length, ph = (H - PAD.foot - PAD.gap * (n - 1)) / n, w = W - PAD.l - PAD.r;
      const X = (t) => PAD.l + ((t - d.x0) / (d.x1 - d.x0)) * w, at = this.hover == null ? cursor : this.hover;
      ctx.font = `11px ${css("--font-ui")}`; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
      d.panels.forEach((p, i) => {
        const y0 = i * (ph + PAD.gap) + PAD.head, y1 = i * (ph + PAD.gap) + ph, Y = (v) => y1 - (Math.min(p.top, Math.max(0, v)) / p.top) * (y1 - y0);
        ctx.fillStyle = ink; ctx.textAlign = "left";
        ctx.fillText(`${p.title}（${p.unit}）`, 2, y0 - 13);
        let x = W - PAD.r;
        ctx.textAlign = "right";
        for (const s of p.series.slice().reverse()) {      // legend carries the value at the cursor
          const v = s.data[Math.min(s.data.length - 1, Math.max(0, Math.round((at - d.x0) * d.hz)))];
          const text = `${s.name} ${v == null || Number.isNaN(v) ? "—" : v.toFixed(p.digits)}`;
          ctx.fillStyle = dim; ctx.fillText(text, x, y0 - 13);
          x -= ctx.measureText(text).width + 6;
          ctx.strokeStyle = css(s.color); ctx.lineWidth = 2; ctx.setLineDash(s.dash || []);
          ctx.beginPath(); ctx.moveTo(x - 14, y0 - 13); ctx.lineTo(x, y0 - 13); ctx.stroke(); ctx.setLineDash([]);
          x -= 28;
        }
        ctx.lineWidth = 1; ctx.strokeStyle = grid; ctx.fillStyle = dim;
        for (const f of [0, 0.5, 1]) {
          const y = Math.round(Y(p.top * f)) + 0.5;
          ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(W - PAD.r, y); ctx.stroke();
          ctx.fillText(String(+(p.top * f).toFixed(2)), PAD.l - 6, y);
        }
        if (p.limit) {
          const y = Y(p.limit);
          ctx.strokeStyle = bad; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(W - PAD.r, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.textAlign = "left"; ctx.fillStyle = dim; ctx.fillText(`门槛 ${p.limit}`, PAD.l + 4, y - 8); ctx.textAlign = "right";
        }
        for (const s of p.series) {
          ctx.strokeStyle = css(s.color); ctx.lineWidth = s.dash ? 1.4 : 1.8; ctx.setLineDash(s.dash || []); ctx.beginPath();
          let pen = false;
          for (let k = 0; k < s.data.length; k++) {
            const v = s.data[k];
            if (Number.isNaN(v)) { pen = false; continue; }
            const px = X(d.x0 + k / d.hz), py = Y(v);
            if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
          }
          ctx.stroke(); ctx.setLineDash([]);
        }
      });
      ctx.textAlign = "center"; ctx.fillStyle = dim;
      const span = d.x1 - d.x0, step = span > 6 ? 2 : 1;
      for (let t = Math.ceil(d.x0 / step) * step; t <= d.x1 + 1e-6; t += step) ctx.fillText(`${t}s`, Math.min(W - 12, Math.max(PAD.l, X(t))), H - 7);
      const line = (t, color, dash) => { ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(X(t), PAD.head - 4); ctx.lineTo(X(t), H - PAD.foot); ctx.stroke(); ctx.setLineDash([]); };
      if (cursor != null) line(cursor, ink, []);
      if (this.hover != null) line(this.hover, dim, [3, 3]);
    }
  };
})();
