/* Bottom panel: task phases, occlusion and out-of-frame lanes, and the visibility shares over time on one axis. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), L = 66, R = 12, LANES = [["body", "人体"], ["hands", "双手"], ["object", "物体"]];
  const TARGET = { body: "全身", hand_l: "左手", hand_r: "右手", object: "目标物体", contact: "手物交互" };

  EDL.DesignerTimeline = class {
    /** onSeek(t), onStep(index) */
    constructor(canvas, tip, { onSeek, onStep }) {
      Object.assign(this, { c: canvas, ctx: canvas.getContext("2d"), tip, d: null, target: "body", still: document.createElement("canvas"), dirty: true });
      let down = false;
      const at = (e) => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top, t: this.time(e.clientX - b.left) }; };
      canvas.addEventListener("pointerdown", (e) => {
        if (!this.d) return; const p = at(e), i = p.y > 18 && p.y < 44 ? this.phase(p.t) : -1;
        if (i >= 0 && p.x >= L) onStep(i); const ev = this.eventAt(p); onSeek(ev && p.y > 44 ? ev.t0 : p.t); down = true; canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener("pointermove", (e) => { if (!this.d) return; const p = at(e); if (down) onSeek(p.t); this.hint(p); });
      const stop = () => { down = false; }; canvas.addEventListener("pointerup", stop); canvas.addEventListener("pointercancel", stop); canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
    }
    time(x) { const w = this.c.clientWidth - L - R; return Math.min(this.d.duration, Math.max(0, ((x - L) / w) * this.d.duration)); }
    phase(t) { const P = this.d.phases; for (let i = P.length - 1; i >= 0; i--) if (t >= P[i].t0) return i; return -1; }
    /** d: { duration, phases, joint, F, limit, selected } */
    set(d) { this.d = d; this.dirty = true; }
    show(target) { this.target = target; this.dirty = true; }
    lane(y) { const i = Math.floor((y - 48) / 14); return i >= 0 && i < 3 ? LANES[i][0] : null; }
    eventAt(p) { const k = this.lane(p.y), j = this.d.joint; if (!k || !j) return null; return j.events.find((e) => (k === "hands" ? e.target.startsWith("hand") : e.target === k) && p.t >= e.t0 - 0.2 && p.t <= e.t1 + 0.2) || null; }
    hint(p) {
      const d = this.d, tip = this.tip, { esc } = EDL.fmt, pc = (v) => `${(100 * v).toFixed(0)}%`; if (p.x < L) { tip.hidden = true; return; }
      const i = this.phase(p.t), e = this.eventAt(p); let s = `<b class="mono">${p.t.toFixed(1)} s</b> ${i >= 0 ? `${i + 1}. ${esc(d.phases[i].label)}` : ""}`;
      if (e) s += `<br>${{ body: "人体", hand_l: "左手", hand_r: "右手", object: "物体" }[e.target]}${e.kind === "out" ? "出画" : "被遮挡"} ${e.t0.toFixed(1)}–${e.t1.toFixed(1)} s，最多 ${pc(e.peak)}${e.by ? `，主要被 ${esc(e.by)} 挡住` : ""}`;
      else if (d.joint) { const f = Math.min(d.F.n - 1, Math.round(p.t * d.F.hz)), q = d.joint.series[this.target]; s += q.vis[f] === q.vis[f] ? `<br>${TARGET[this.target]}：可见 ${pc(q.vis[f])}　遮挡 ${pc(q.occ[f])}　出画 ${pc(q.out[f])}${q.small[f] > 0.005 ? `　像素不足 ${pc(q.small[f])}` : ""}` : `<br>${TARGET[this.target]}：这一刻不适用`; }
      tip.innerHTML = s; tip.hidden = false; const w = this.c.clientWidth; tip.style.left = `${Math.min(w - tip.offsetWidth - 6, Math.max(4, p.x + 12))}px`; tip.style.top = `${this.c.offsetTop + Math.min(p.y + 14, this.c.clientHeight - tip.offsetHeight - 2)}px`;
    }
    paint(W, H, k) {
      const s = this.still, d = this.d; s.width = this.c.width; s.height = this.c.height;
      const g = s.getContext("2d"), css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim(), X = (t) => L + ((W - L - R) * t) / d.duration, ui = v("--font-ui"), mono = v("--font-mono");
      g.scale(k, k); g.fillStyle = v("--panel"); g.fillRect(0, 0, W, H); g.textBaseline = "middle";
      // Ruler.
      const step = d.duration > 60 ? 10 : d.duration > 25 ? 5 : d.duration > 10 ? 2 : 1; g.font = `10px ${mono}`; g.fillStyle = v("--text-2"); g.strokeStyle = v("--line-2"); g.lineWidth = 1; g.textAlign = "center";
      for (let t = 0; t <= d.duration + 1e-6; t += step) { const x = Math.round(X(t)) + 0.5; g.beginPath(); g.moveTo(x, 14); g.lineTo(x, H); g.stroke(); if (W - R - x > 14 || t === 0) g.fillText(`${t}s`, Math.max(L + 6, x), 8); }
      // Phases: the way there in light, the action in full colour.
      g.textAlign = "left"; d.phases.forEach((p, i) => {
        const x0 = X(p.t0), xa = X(p.a0), x1 = X(p.t1), sel = i === d.selected; if (x1 - x0 < 0.5) return;
        g.fillStyle = v("--accent-soft"); g.fillRect(x0, 19, x1 - x0 - 1, 24); if (p.type !== "walk") { g.fillStyle = v("--accent"); g.globalAlpha = 0.30; g.fillRect(xa, 19, Math.max(1, x1 - xa - 1), 24); g.globalAlpha = 1; }
        if (sel) { g.strokeStyle = v("--accent"); g.lineWidth = 2; g.strokeRect(x0 + 1, 20, x1 - x0 - 3, 22); g.lineWidth = 1; }
        g.save(); g.beginPath(); g.rect(x0, 19, x1 - x0 - 3, 24); g.clip(); g.fillStyle = v("--text"); g.font = `11px ${ui}`; const full = `${i + 1} ${p.label}`; g.fillText(g.measureText(full).width < x1 - x0 - 8 ? full : String(i + 1), x0 + 4, 31.5); g.restore();
      });
      // Event lanes.
      const J = d.joint, col = { occlusion: v("--occ"), out: v("--out") }; g.font = `11px ${ui}`;
      LANES.forEach(([key, label], i) => {
        const y = 48 + 14 * i; g.fillStyle = v("--text-2"); g.fillText(label, 8, y + 6.5); g.fillStyle = v("--panel-2"); g.fillRect(L, y + 1, W - L - R, 11);
        if (J) for (const e of J.events) if (key === "hands" ? e.target.startsWith("hand") : e.target === key) { const half = key === "hands" ? 5.5 : 11, o = e.target === "hand_r" ? 5.5 : 0; g.fillStyle = col[e.kind]; g.fillRect(X(e.t0), y + 1 + o, Math.max(2, X(e.t1) - X(e.t0)), half - (half < 6 ? 0.5 : 0)); }
      });
      g.fillStyle = v("--text-2"); g.fillText("阶段", 8, 31.5);
      // Shares of the chosen target, stacked to 100 %.
      const y0 = 96, h = H - y0 - 5; if (h > 12) {
        g.fillText(TARGET[this.target], 8, y0 + 8); g.font = `10px ${mono}`; g.textAlign = "right"; g.fillText("100%", L - 5, y0 + 5 + (h > 40 ? 0 : 99)); g.fillText("0", L - 5, y0 + h - 4); g.textAlign = "left";
        g.fillStyle = v("--panel-2"); g.fillRect(L, y0, W - L - R, h);
        if (J) {
          const q = J.series[this.target], n = d.F.n, w = (W - L - R) / Math.max(1, d.duration * d.F.hz), order = [["vis", "--vis"], ["small", "--small"], ["occ", "--occ"], ["out", "--out"]];
          for (let f = 0; f < n; f++) { if (q.vis[f] !== q.vis[f]) continue; let y = y0 + h; const x = L + (f - 0.5) * w; for (const [key, c] of order) { const a = q[key][f] * h; if (a > 0.05) { g.fillStyle = v2(c); g.fillRect(Math.max(L, x), y - a, w + 0.6, a); } y -= a; } }
          function v2(c) { return (v2.m = v2.m || {})[c] || (v2.m[c] = v(c)); }
          if (d.limit && this.target === "body") { const y = Math.round(y0 + h * (1 - d.limit)) + 0.5; g.strokeStyle = v("--text"); g.setLineDash([4, 3]); g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.setLineDash([]); }
        }
      }
      this.dirty = false; this.theme = document.documentElement.dataset.theme;
    }
    draw(t) {
      const c = this.c; if (!this.d || !c.clientWidth) return;
      const k = Math.min(2, window.devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight, w = Math.round(W * k), h = Math.round(H * k);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.dirty = true; }
      if (this.dirty || this.theme !== document.documentElement.dataset.theme) this.paint(W, H, k);
      const g = this.ctx, x = L + ((W - L - R) * t) / this.d.duration; g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.still, 0, 0); g.setTransform(k, 0, 0, k, 0, 0);
      g.fillStyle = getComputedStyle(c).color; g.fillRect(x - 0.75, 13, 1.5, H - 13); g.beginPath(); g.moveTo(x - 5, 12); g.lineTo(x + 5, 12); g.lineTo(x, 19); g.fill();
    }
  };
  EDL.DesignerTimeline.TARGET = TARGET;
})();
