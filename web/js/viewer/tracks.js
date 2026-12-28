/* The recording's timeline: one bar per stream with its holes, phases per hand, events, and two curves, all on one zoomable axis.
 * Click or drag to seek, drag a phase edge to move it, wheel to zoom, Shift + wheel to pan. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), L = 92, R = 14, RULER = 17, ROW = 13, LANE = 19, HAND_ZH = { left: "左手阶段", right: "右手阶段", both: "整体阶段" };
  const HUE = { approach: 212, grasp: 28, lift: 45, move: 190, place: 262, release: 330, retreat: 212, hold: 150, other: 0 };

  EDL.Tracks = class {
    constructor(canvas, tip, on) {
      Object.assign(this, { c: canvas, g: canvas.getContext("2d"), tip, on, d: null, from: 0, to: 1, still: document.createElement("canvas"), dirty: true });
      let drag = null;
      const at = (e) => { const b = canvas.getBoundingClientRect(), x = e.clientX - b.left; return { x, y: e.clientY - b.top, t: this.time(x) }; };
      canvas.addEventListener("pointerdown", (e) => {
        if (!this.d) return;
        const p = at(e), edge = this.edge(p), hit = this.hit(p);
        canvas.setPointerCapture(e.pointerId);
        if (edge) { drag = { edge }; on.editStart(); return; }
        if (hit && hit.stream) on.stream(hit.stream.id);
        if (hit && hit.segment != null) on.segment(hit.segment); if (hit && hit.event != null) { on.event(hit.event); on.seek(this.d.ann.events[hit.event].t_s); drag = { seek: true }; return; }
        on.seek(hit && hit.hole ? Math.max(0, hit.hole[0]) : p.t); drag = { seek: true };
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!this.d) return;
        const p = at(e);
        if (drag && drag.edge) on.edge(drag.edge.i, drag.edge.side, p.t); else if (drag) on.seek(p.t);
        canvas.style.cursor = (drag && drag.edge) || this.edge(p) ? "ew-resize" : "crosshair";
        this.hint(p);
      });
      const stop = () => { if (drag && drag.edge) on.editEnd(); drag = null; };
      canvas.addEventListener("pointerup", stop); canvas.addEventListener("pointercancel", stop);
      canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
      canvas.addEventListener("wheel", (e) => {
        if (!this.d) return;
        e.preventDefault();
        const p = at(e), span = this.to - this.from;
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { const k = ((e.deltaX || e.deltaY) / 600) * span; this.window(this.from + k, this.to + k); }
        else { const next = Math.min(this.d.duration, Math.max(0.5, span * Math.exp(e.deltaY * 0.0015))), f = (p.t - this.from) / span; this.window(p.t - f * next, p.t + (1 - f) * next); }
      }, { passive: false });
    }
    window(a, b) { const D = this.d.duration, w = Math.min(D, b - a); this.from = Math.min(D - w, Math.max(0, a)); this.to = this.from + w; this.dirty = true; }
    get zoomed() { return this.d && this.to - this.from < this.d.duration - 1e-6; }
    time(x) { const w = this.c.clientWidth - L - R; return Math.min(this.d.duration, Math.max(0, this.from + ((x - L) / w) * (this.to - this.from))); }
    x(t) { return L + ((t - this.from) / (this.to - this.from)) * (this.c.clientWidth - L - R); }
    /** d: { duration, streams: [{ id, label, status, from, to, holes }], ann, phases: {id: zh}, eventZh, curves: [{ title, unit, series: [{ color, t, v, offset }] }], sel } */
    set(d) { const fresh = !this.d || this.d.key !== d.key; this.d = d; if (fresh) { this.from = 0; this.to = d.duration; } this.dirty = true; this.layout(); }
    layout() {
      const d = this.d, lanes = [], hands = ["left", "right", "both"].filter((h) => d.ann.segments.some((s) => s.hand === h));
      const fixed = RULER + 3 + Math.max(1, hands.length) * LANE + 18, H = this.c.clientHeight, high = (n) => (H ? Math.max(10, Math.min(ROW, Math.floor((H - fixed - 60) / Math.max(1, n)))) : ROW);
      const rows = high(d.streams.length) < 12 ? this.joined() : d.streams, row = high(rows.length);                // a low window: fewer and thinner rows, so the curves stay
      let y = RULER;
      for (const s of rows) { lanes.push({ stream: s, y, h: row }); y += row; }
      y += 3;
      for (const h of hands.length ? hands : ["both"]) { lanes.push({ hand: h, y, h: LANE }); y += LANE; }
      lanes.push({ events: true, y, h: 15 }); y += 18;
      this.lanes = lanes; this.curveTop = y; this.needed = fixed + d.streams.length * ROW + 96;
    }
    /** Streams of one group share a row when none of them has a problem and none is selected. */
    joined() {
      const out = [], plain = (s) => s.status === "pass" && !s.holes.length && s.id !== this.d.sel;
      for (const s of this.d.streams) {
        const last = out[out.length - 1];
        if (last && last.group === s.group && plain(s) && plain(last)) { const n = (last.n || 1) + 1; out[out.length - 1] = { ...last, n, label: `${s.group} ${n} 路`, from: Math.max(last.from, s.from), to: Math.min(last.to, s.to) }; } else out.push(s);
      }
      return out;
    }
    lane(y) { return this.lanes.find((l) => y >= l.y && y < l.y + l.h); }
    edge(p) {
      const l = this.lane(p.y);
      if (!l || !l.hand || p.x < L) return null;
      let best = null, d = 5;
      this.d.ann.segments.forEach((s, i) => { if (s.hand !== l.hand) return; for (const side of ["start", "end"]) { const t = s[`${side}_s`], k = Math.abs(this.x(t) - p.x); if (k < d && !(side === "start" && t < 0.011) && !(side === "end" && t > this.d.duration - 0.011)) { d = k; best = { i, side }; } } });
      return best;
    }
    hit(p) {
      const l = this.lane(p.y);
      if (!l) return null;
      if (l.stream) return { stream: l.stream, hole: p.x < L ? null : l.stream.holes.find(([a, b]) => p.t >= a - 0.02 && p.t <= b + 0.02) };
      if (p.x < L) return null;
      if (l.hand) { const i = this.d.ann.segments.findIndex((s) => s.hand === l.hand && p.t >= s.start_s && p.t < s.end_s); return i < 0 ? null : { segment: i }; }
      let best = null, d = 8;
      this.d.ann.events.forEach((e, i) => { const k = Math.abs(this.x(e.t_s) - p.x); if (k < d) { d = k; best = { event: i }; } });
      return best;
    }
    hint(p) {
      const { esc } = EDL.fmt, d = this.d, h = this.hit(p);
      let s = `<b class="mono">${p.t.toFixed(2)} s</b>`;
      if (h && h.stream) s = `<b>${esc(h.stream.label)}</b>${h.hole ? `<br>缺失 ${h.hole[0].toFixed(2)}–${h.hole[1].toFixed(2)} 秒，共 ${(1000 * (h.hole[1] - h.hole[0])).toFixed(0)} 毫秒` : ""}`;
      else if (h && h.segment != null) { const q = d.ann.segments[h.segment]; s = `<b>${esc(d.phases[q.phase] || q.phase)}</b> ${q.start_s.toFixed(2)}–${q.end_s.toFixed(2)} 秒，${(q.end_s - q.start_s).toFixed(2)} 秒${q.note ? `<br>${esc(q.note)}` : ""}`; }
      else if (h && h.event != null) { const e = d.ann.events[h.event]; s = `<b>${esc(d.eventZh(e))}</b> ${e.t_s.toFixed(2)} 秒${e.note ? `<br>${esc(e.note)}` : ""}`; }
      else if (p.y > this.curveTop) for (const c of d.curves) for (const q of c.series) { const i = EDL.align.before(q.t, p.t + q.offset); if (i >= 0) s += `<br>${esc(q.name)}${esc(c.title)} ${q.v[i] === q.v[i] ? q.v[i].toFixed(c.digits) : "—"} ${c.unit}`; }
      this.tip.innerHTML = s; this.tip.hidden = false;
      this.tip.style.left = `${Math.min(this.c.clientWidth - this.tip.offsetWidth - 6, Math.max(4, p.x + 12))}px`;
      this.tip.style.top = `${Math.max(2, this.c.offsetTop + p.y - this.tip.offsetHeight - 8)}px`;
    }
    paint(W, H, k) {
      const s = this.still, d = this.d, css = getComputedStyle(document.documentElement), v = (n) => css.getPropertyValue(n).trim(), ui = v("--font-ui"), mono = v("--font-mono"), dark = document.documentElement.dataset.theme === "dark";
      s.width = this.c.width; s.height = this.c.height;
      const g = s.getContext("2d"), X = (t) => this.x(t), w = W - L - R, plot = (f) => { g.save(); g.beginPath(); g.rect(L, 0, w, H); g.clip(); f(); g.restore(); };
      g.scale(k, k); g.fillStyle = v("--panel"); g.fillRect(0, 0, W, H); g.textBaseline = "middle"; g.lineWidth = 1;
      const span = this.to - this.from, step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600].find((q) => (q / span) * w >= 62) || 1200, dig = step < 0.1 ? 2 : step < 1 ? 1 : 0;
      g.font = `10px ${mono}`; g.textAlign = "center";
      for (let t = Math.ceil(this.from / step - 1e-6) * step; t <= this.to + 1e-6; t += step) { const x = Math.round(X(t)) + 0.5; g.strokeStyle = v("--line-2"); g.beginPath(); g.moveTo(x, RULER - 3); g.lineTo(x, H); g.stroke(); g.fillStyle = v("--text-2"); g.fillText(`${t.toFixed(dig)}s`, Math.min(W - R - 8, Math.max(L + 6, x)), 7); }
      const tone = { pass: v("--ok"), confirmed: v("--accent"), unknown: v("--text-2"), review: v("--warn"), fail: v("--bad") };
      for (const l of this.lanes) {
        g.textAlign = "left"; g.font = `10.5px ${ui}`;
        if (l.stream) {
          const q = l.stream, on = d.sel === q.id, mid = l.y + l.h / 2;
          if (on) { g.fillStyle = v("--accent-soft"); g.fillRect(0, l.y, W, l.h); }
          g.fillStyle = tone[q.status]; g.fillRect(4, Math.round(mid - 2.5), 5, 5);
          if (l.h < 12) g.font = `9.5px ${ui}`;
          g.fillStyle = on ? v("--accent") : v("--text-2"); g.fillText(q.label, 13, mid, L - 16);
          plot(() => {
            g.fillStyle = v("--vis"); g.globalAlpha = 0.75; g.fillRect(X(Math.max(0, q.from)), l.y + 3, X(Math.min(d.duration, q.to)) - X(Math.max(0, q.from)), l.h - 6); g.globalAlpha = 1;
            for (const [a, b] of q.holes) { const x = X(a), n = Math.max(2, X(b) - x); g.fillStyle = v("--panel"); g.fillRect(x, l.y + 1, n, l.h - 2); g.fillStyle = v("--bad"); g.fillRect(x, mid - 1.5, n, 3); }
          });
        } else if (l.hand) {
          g.fillStyle = v("--text-2"); g.fillText(HAND_ZH[l.hand], 13, l.y + LANE / 2, L - 16);
          plot(() => d.ann.segments.forEach((q, i) => {
            if (q.hand !== l.hand) return;
            const x = X(q.start_s), n = X(q.end_s) - x, hue = HUE[q.phase], grey = q.phase === "other" || hue == null, faint = q.phase === "retreat" || q.phase === "approach";
            g.fillStyle = grey ? v("--line") : dark ? `hsl(${hue} ${faint ? 26 : 42}% ${faint ? 28 : 34}%)` : `hsl(${hue} ${faint ? 48 : 68}% ${faint ? 87 : 80}%)`;
            g.fillRect(x, l.y + 1, Math.max(1, n - 1), LANE - 3);
            if (d.segment === i) { g.strokeStyle = v("--accent"); g.lineWidth = 2; g.strokeRect(x + 1, l.y + 2, n - 3, LANE - 5); g.lineWidth = 1; }
            const name = d.phases[q.phase] || q.phase;
            g.fillStyle = v("--text"); if (g.measureText(name).width < n - 7) g.fillText(name, x + 4, l.y + LANE / 2 - 0.5);
          }));
        } else {
          g.fillStyle = v("--text-2"); g.fillText("事件", 13, l.y + 7, L - 16);
          plot(() => d.ann.events.forEach((e, i) => {
            const x = X(e.t_s), y = l.y + 7, c = { failure: v("--bad"), recovery: v("--ok"), anomaly: v("--warn") }[e.class];
            g.fillStyle = c; g.beginPath();
            if (e.class === "failure") { g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y - 5); g.lineTo(x, y + 5); } else if (e.class === "recovery") { g.moveTo(x - 5, y + 5); g.lineTo(x + 5, y + 5); g.lineTo(x, y - 5); } else g.rect(x - 4, y - 4, 8, 8);
            g.fill();
            if (d.event === i) { g.strokeStyle = v("--accent"); g.lineWidth = 2; g.strokeRect(x - 7, l.y, 14, 14); g.lineWidth = 1; }
            g.fillStyle = v("--text"); g.fillText(d.eventZh(e), x + 8, y);
          }));
        }
      }
      const n = d.curves.length, top = this.curveTop, h = (H - top - 4) / Math.max(1, n);
      if (h > 22) d.curves.forEach((c, i) => {
        const y0 = top + i * h + 4, y1 = top + (i + 1) * h - 3, Y = (q) => y1 - ((q - c.min) / (c.max - c.min || 1)) * (y1 - y0);
        g.fillStyle = v("--text-2"); g.textAlign = "left"; g.font = `10.5px ${ui}`; g.fillText(c.title, 13, y0 + 6, L - 40); g.font = `9.5px ${mono}`; g.fillText(c.unit, 13, y0 + 18);
        if (!c.empty) { g.textAlign = "right"; g.fillText(c.max.toFixed(c.digits > 1 ? 1 : 0), L - 4, y0 + 4); g.fillText(c.min.toFixed(c.digits > 1 ? 1 : 0), L - 4, y1 - 4); }
        g.fillStyle = v("--panel-2"); g.globalAlpha = 0.6; g.fillRect(L, y0, w, y1 - y0); g.globalAlpha = 1;
        if (c.empty) { g.fillStyle = v("--text-2"); g.textAlign = "left"; g.font = `10.5px ${ui}`; g.fillText("没有这类数据", L + 8, (y0 + y1) / 2); return; }
        plot(() => { for (const q of c.series) {
          g.strokeStyle = v(q.color); g.lineWidth = 1.4; g.beginPath();
          const a = Math.max(0, EDL.align.before(q.t, this.from + q.offset)), b = Math.min(q.t.length - 1, EDL.align.before(q.t, this.to + q.offset) + 1), stride = Math.max(1, Math.floor((b - a) / (2 * w)));
          let pen = false, last = null;
          for (let j = a; j <= b; j += stride) { const t = q.t[j] - q.offset, z = q.v[j]; if (z !== z || (last != null && t - last > q.hole * stride)) { pen = false; } if (z === z) { if (pen) g.lineTo(X(t), Y(z)); else g.moveTo(X(t), Y(z)); pen = true; } last = t; }
          g.stroke(); g.lineWidth = 1;
        } });
      });
      this.dirty = false;
    }
    draw(T) {
      const { c, g, d } = this;
      if (!d || !c.clientWidth || !c.clientHeight) return;
      const k = Math.min(2, window.devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * k) || c.height !== Math.round(H * k)) { c.width = Math.round(W * k); c.height = Math.round(H * k); this.layout(); this.dirty = true; }
      const theme = document.documentElement.dataset.theme;
      if (this.dirty || this.theme !== theme) { this.theme = theme; this.paint(W, H, k); }
      g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.still, 0, 0); g.setTransform(k, 0, 0, k, 0, 0);
      if (T >= this.from - 1e-6 && T <= this.to + 1e-6) { const x = this.x(T); g.strokeStyle = g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--text"); g.lineWidth = 1.4; g.beginPath(); g.moveTo(x, 11); g.lineTo(x, H); g.stroke(); g.beginPath(); g.moveTo(x - 5, 5); g.lineTo(x + 5, 5); g.lineTo(x, 13); g.fill(); }
    }
  };
})();
