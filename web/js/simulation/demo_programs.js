/* Scripted hand motion for the preview. Scripts only move hands and jaws; whether an object is
 * picked up, dropped or placed is decided by KinematicWorld. */
(function (root, factory) {
  const K = typeof module === "object" && module.exports ? require("./kinematics.js") : root.EDL.kinematics;
  const api = factory(K);
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).demos = api;
})(typeof self !== "undefined" ? self : this, function (K) {
  "use strict";
  const VARIANTS = [
    { id: "standard", label: "标准示范", expect: "一次放好" },
    { id: "miss_retry", label: "夹空后重试", expect: "夹空，重新对准后完成" },
    { id: "drop_regrasp", label: "掉落后重抓", expect: "刚抬起就掉，重新抓起后完成" },
    { id: "weak_grip", label: "没夹紧", expect: "打滑，半路掉落" },
    { id: "hold_over", label: "停在目标上方不松手", expect: "不算完成" },
  ];
  const DWELL = 1.0, RETREAT_S = 0.5;
  const shift = (wps, dt) => wps.map((w) => ({ ...w, t: w.t + dt }));
  const strip = (wps) => wps.map(({ t, pos, open }) => ({ t, pos: pos.slice(), open }));

  /** Index of the waypoint where the jaws have closed, and where they have opened again. */
  function phases(wps) {
    const close = wps.findIndex((w, i) => i > 0 && w.open < wps[i - 1].open - 8);
    if (close < 0) return { close, open: -1 };
    const open = wps.findIndex((w, i) => i > close && w.open > wps[i - 1].open + 8);
    return { close, open };
  }

  /** After opening, go straight up before moving sideways, so the pads do not drag the object along. */
  function withRetreat(wps) {
    const { close, open } = phases(wps);
    if (close < 0 || open < 0) return wps;
    const w = wps[open], up = { t: w.t + RETREAT_S, pos: [w.pos[0], w.pos[1], w.pos[2] + 0.09], open: w.open };
    return wps.slice(0, open + 1).concat([up], shift(wps.slice(open + 1), RETREAT_S));
  }

  function build(demo, variant, rightWidthMm) {
    const L = withRetreat(strip(demo.left_wps)), R = withRetreat(strip(demo.right_wps)), { close, open } = phases(R);
    let right = R, extra = 0;
    const wide = R[0].open, tight = R[close].open, pick = R[close].pos, up = R[0].pos;
    if (variant === "miss_retry") {
      const off = [pick[0], pick[1] - 0.05, pick[2]], hi = [up[0], up[1] - 0.05, up[2]];
      extra = 2.9;
      right = [{ t: 0, pos: hi, open: wide }, { t: 0.8, pos: off, open: wide }, { t: 1.25, pos: off, open: tight }, { t: 1.55, pos: off, open: tight },
        { t: 1.9, pos: off, open: wide }, { t: 2.5, pos: hi, open: wide }].concat(shift(R, extra));
    } else if (variant === "drop_regrasp") {
      const lift = [pick[0], pick[1], pick[2] + 0.045], a = R.slice(0, close + 1), t = a[a.length - 1].t;
      extra = t + 1.9;
      right = a.concat([{ t: t + 0.5, pos: lift, open: tight }, { t: t + 0.72, pos: lift, open: wide }, { t: t + 1.2, pos: lift, open: wide }, { t: t + 1.7, pos: up, open: wide }], shift(R, extra));
    } else if (variant === "weak_grip") {
      const weak = K.openForGap(rightWidthMm - 0.8), over = R[open - 2];
      right = R.slice(0, open - 1).map((w, i) => (i >= close ? { ...w, open: weak } : w))     // the object is gone by then, so there is nothing to put down
        .concat([{ ...over, t: over.t + 0.5, open: wide }, { ...R[R.length - 1], t: over.t + 1.4 }]);
    } else if (variant === "hold_over") {
      right = R.slice(0, open).map((w) => ({ ...w }));
      const over = right[open - 2].pos;                 // back up to transport height, right above the target
      right[right.length - 1] = { t: R[open - 1].t, pos: over, open: tight };
    }
    const end = Math.max(L[L.length - 1].t, right[right.length - 1].t) + DWELL;
    return { duration: end, left: L, right };
  }

  function at(wps, t) {
    if (t <= wps[0].t) return { pos: wps[0].pos.slice(), open: wps[0].open };
    for (let i = 0; i < wps.length - 1; i++) {
      const a = wps[i], b = wps[i + 1];
      if (t <= b.t) {
        const u = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-3, b.t - a.t)));
        const s = u * u * u * (10 - 15 * u + 6 * u * u);  // minimum-jerk blend
        return { pos: a.pos.map((v, k) => v + (b.pos[k] - v) * s), open: a.open + (b.open - a.open) * s };
      }
    }
    const e = wps[wps.length - 1];
    return { pos: e.pos.slice(), open: e.open };
  }
  return { VARIANTS, build, at };
});
