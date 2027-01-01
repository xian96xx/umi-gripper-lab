/* Several videos on one clock. The page's clock leads; each video plays on its own and is nudged back when it drifts.
 * An overlay on every video shows where the recorded hands should be, projected through that camera's pose and calibration. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), HAND = { left: "--hand-l", right: "--hand-r", hand: "--hand-l" };

  EDL.VideoWall = class {
    constructor(box, { onSelect }) {
      this.box = box; this.items = []; this.onSelect = onSelect; this.big = null; this.overlay = true;
      box.addEventListener("click", (e) => { const f = e.target.closest("figure[data-id]"); if (f) onSelect(f.dataset.id); });
      box.addEventListener("dblclick", (e) => { const f = e.target.closest("figure[data-id]"); if (f) this.enlarge(this.big === f.dataset.id ? null : f.dataset.id); });
    }
    enlarge(id) { this.big = id; this.box.classList.toggle("one", !!id); for (const it of this.items) it.fig.hidden = !!id && it.s.id !== id; }
    clear() { for (const it of this.items) { it.v.pause(); it.v.removeAttribute("src"); it.v.load(); if (it.url) URL.revokeObjectURL(it.url); } this.items = []; this.box.innerHTML = ""; this.big = null; this.box.classList.remove("one"); }
    load(rec) {
      this.clear(); this.rec = rec;
      const vids = rec.streams.filter((s) => s.kind === "video");
      this.box.classList.toggle("none", !vids.length);
      for (const s of vids) {
        const fig = document.createElement("figure"), file = s.video.blob;
        fig.dataset.id = s.id; fig.title = "单击选中，双击放大或还原";
        fig.innerHTML = `<figcaption><b></b><span class="nm"></span><span class="dim mono"></span></figcaption><div class="pic"><div class="fit"><video muted playsinline preload="auto"></video><canvas></canvas><em hidden></em></div></div>`;
        const v = fig.querySelector("video");
        fig.querySelector(".nm").textContent = s.label;
        fig.querySelector(".fit").style.setProperty("--ar", (s.video.width || 4) / (s.video.height || 3));
        v.muted = true;
        this.box.appendChild(fig);
        const it = { s, fig, v, url: null, c: fig.querySelector("canvas"), no: fig.querySelector("em"), info: fig.querySelector("figcaption .mono"), want: -1 };
        this.items.push(it);
        const put = (blob) => { if (this.items.includes(it)) v.src = it.url = URL.createObjectURL(blob); };
        if (file.whole) file.whole().then(put, () => { it.lost = true; }); else put(file);      // a file that is still arriving has no picture yet
      }
    }
    names() { for (const it of this.items) it.fig.querySelector(".nm").textContent = it.s.label; }
    paint(status, selected) { for (const it of this.items) { it.fig.setAttribute("aria-current", String(it.s.id === selected)); it.fig.querySelector("b").className = `st ${status[it.s.id] || ""}`; } }
    /** Called every frame. */
    tick(T, playing, speed) {
      const R = EDL.recording;
      for (const it of this.items) {
        // A video may stop a moment before the other streams do. Its last picture stays up for as long as the rules allow a gap to be.
        const { s, v } = it, x = R.own(s, T), n = s.t.length - 1, past = x - s.t[n], out = x < -0.001 || past > 0.1;
        const f = s.no_table ? { index: Math.round(x * 30), time: x } : past > 0 && !out ? { index: n, time: s.t[n] } : R.frame(s, T);
        const torn = ((s.look && s.look.broken) || []).some(([a, b]) => x >= a && x < b);
        it.no.hidden = !!f && !out && !torn && !v.error; it.no.textContent = torn || v.error ? "画面损坏" : out ? "这一刻没有画面" : "缺帧";
        it.info.textContent = f ? `第 ${f.index + 1} 帧` : "—";
        if (!it.url) { it.no.hidden = false; it.no.className = it.lost ? "" : "soon"; it.no.textContent = it.lost ? "没有下载成功" : "正在下载画面…"; this.draw(it, T); continue; }
        it.no.className = "";
        if (v.error && !torn && it.retry !== T) { it.retry = T; it.want = -1; v.src = it.url; }   // a damaged stretch stops the player; start it again behind it
        if (playing && !out) {
          const drift = v.currentTime - x;
          if (v.paused && !v.ended && v.readyState >= 2) v.play().catch(() => {});
          if (Math.abs(drift) > 0.12 && !v.seeking) v.currentTime = x + 0.02; else { const r = speed * (Math.abs(drift) > 0.012 ? 1 - Math.max(-0.12, Math.min(0.12, drift * 1.6)) : 1); if (Math.abs(v.playbackRate - r) > 0.004) v.playbackRate = r; }
          it.want = -1;
        } else {
          if (!v.paused) v.pause();
          const at = Math.max(0, f ? f.time + 0.4 * (s.step || 0.033) : Math.min(x, s.t[s.t.length - 1]));
          if (Math.abs(at - it.want) > 1e-4 && !v.seeking && v.readyState >= 1) { it.want = at; v.currentTime = at; }
        }
        this.draw(it, T);
      }
    }
    draw(it, T) {
      const { c, s } = it, R = EDL.recording, r = Math.min(2, window.devicePixelRatio || 1), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r), ctx = c.getContext("2d");
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else ctx.clearRect(0, 0, w, h);
      const cal = this.rec.calibration && this.rec.calibration.cameras && this.rec.calibration.cameras[s.role];
      if (!this.overlay || !cal || !w) return;
      const now = R.cameraPose(this.rec, s.role, T), k = w / cal.width;
      if (!now) return;
      for (const h of this.rec.streams) {
        if (h.kind !== "ee_pose") continue;
        if (s.role === `${h.role}_wrist`) continue;                 // its own fingertip never moves in this picture
        ctx.strokeStyle = ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(HAND[h.role] || "--accent");
        ctx.lineWidth = 2 * r; ctx.beginPath();
        let pen = false;
        for (let d = -0.8; d <= 0.001; d += 0.04) { const p = R.pose(h, T + d), u = p && R.pixel(now, cal, p.p); if (!u) { pen = false; continue; } if (pen) ctx.lineTo(u[0] * k, u[1] * k); else ctx.moveTo(u[0] * k, u[1] * k); pen = true; }
        ctx.stroke();
        const p = R.pose(h, T), u = p && R.pixel(now, cal, p.p);
        if (u) { ctx.beginPath(); ctx.arc(u[0] * k, u[1] * k, 4 * r, 0, 7); ctx.fill(); ctx.lineWidth = r; ctx.strokeStyle = "#fff"; ctx.stroke(); }
      }
    }
  };
})();
