/* One recording on one time axis. Each stream keeps its own time stamps; offset_ms moves it onto the clock of the reference stream:
 *   recording time = stream time - start of the reference - offset
 * Times stored as calendar time (seconds since 1970) are recognised and moved to the same start. A video always counts from its own
 * first frame, because the player does. When it shares the clock of the reference, zero_s says where the recording starts in it. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./align.js")) : factory(root.EDL.align);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).recording = api;
})(typeof self !== "undefined" ? self : this, function (A) {
  "use strict";
  const ORDER = ["video", "ee_pose", "gripper", "imu", "camera_pose"], ROLES = ["ego", "exo", "left_wrist", "right_wrist", "left", "right", "hand", "other"];
  const rank = (s) => 10 * ORDER.indexOf(s.kind) + (ROLES.indexOf(s.role) + 1 || 9);
  /** Which hand a stream belongs to: "left", "right", or undefined for a camera of the scene and for a hand without a name. */
  const side = (s) => (/^(left|right)(_|$)/.exec(s.role) || [])[1], HAND_ZH = { left: "左手", right: "右手" };

  /** Finish what importer.read() returned. */
  function create(raw) {
    const rec = { ...raw, notes: (raw.notes || []).slice(), streams: raw.streams.slice().sort((a, b) => rank(a) - rank(b)) };
    const pick = (kind) => rec.streams.find((s) => s.kind === kind && s.role === "right") || rec.streams.find((s) => s.kind === kind);
    const ref = pick("ee_pose") || pick("gripper") || pick("imu") || rec.streams.find((s) => s.kind === "video" && s.role === "ego") || rec.streams[0];
    rec.reference = ref || null;
    if (!ref) return rec;
    const start = ref.kind === "video" ? 0 : ref.t[0], late = ref.t[ref.t.length - 1] - start, calendar = (s) => s.kind !== "video" && s.t.length && s.t[0] > 1e6, dated = calendar(ref);
    for (const s of rec.streams) if (s.kind !== "video" && start && (calendar(s) || !dated)) s.t = s.t.map((x) => x - start);
    const named = (s) => (s.clock === ref.clock) && !(s.kind === "video" && dated);      // calendar time in the pose does not tell when a video started
    for (const s of rec.streams) {
      s.step = A.usual(s.t);
      s.offset_ms = 0;
      const n = s.t.length, alike = ["gripper", "camera_pose", "ee_pose"].includes(s.kind) && n > 1 && Math.abs(s.t[0]) < 0.1 && Math.abs(s.t[n - 1] - late) < 0.1;
      s.same_clock = s === ref || s.file === ref.file || (s.clock != null && ref.clock != null ? named(s) : alike);
      s.zero_s = s.kind === "video" && s !== ref && s.same_clock ? start : 0;
      s.assumed_clock = s.same_clock && s !== ref && s.file !== ref.file && !(s.clock != null && ref.clock != null);
      s.found = null;                                              // result of align.estimate
      s.accepted = {};                                             // findings a person accepted, see accept() in checks.js. Replaced, never changed in place
    }
    rec.duration = Math.max(0, ref.t[ref.t.length - 1]);
    if (!(rec.duration > 0)) rec.duration = Math.max(0, ...rec.streams.map((s) => (s.t.length ? s.t[s.t.length - 1] : 0)));
    const others = rec.streams.filter((s) => s !== ref && s.same_clock && s.t.length), all = Math.max(rec.duration, ...others.map((s) => common(s, s.t[s.t.length - 1]))) - Math.min(0, ...others.map((s) => common(s, s.t[0]))), more = all - rec.duration;
    if (more > 0.5) rec.notes.push(`${ref.label}只有 ${rec.duration.toFixed(1)} 秒，同一时钟的其他数据有 ${all.toFixed(1)} 秒。时间轴以${ref.label}为准，多出的 ${more.toFixed(1)} 秒不参与检查，也不算时长`);
    return rec;
  }
  const own = (s, T) => T + (s.zero_s || 0) + s.offset_ms / 1000;     // recording time -> time stamp in the stream
  const common = (s, t) => t - (s.zero_s || 0) - s.offset_ms / 1000;

  /** Holes in recording time: [from, to]. Missing ends are included when they are longer than edge_s. */
  function holes(rec, s, rules) {
    const out = [], n = s.t.length, limit = Math.max(rules.gap_factor * s.step, 1e-6);
    if (!n) return [[0, rec.duration]];
    if (s.no_table) return [];
    if (common(s, s.t[0]) > rules.edge_s) out.push([0, common(s, s.t[0])]);
    for (let i = 1; i < n; i++) if (s.t[i] - s.t[i - 1] > limit) out.push([common(s, s.t[i - 1]), common(s, s.t[i])]);
    const end = common(s, s.t[n - 1]) + s.step;
    if (rec.duration - end > rules.edge_s) out.push([end, rec.duration]);
    for (const [a, b] of (s.look && s.look.broken) || []) out.push([common(s, a), common(s, b)]);   // recorded, but the picture cannot be decoded
    return out.sort((a, b) => a[0] - b[0]);
  }
  /** Sample at recording time T: index i and fraction f towards i + 1. null outside the data or inside a hole. */
  function at(s, T, factor) {
    const x = own(s, T), i = A.before(s.t, x), n = s.t.length;
    if (i < 0) return n && s.t[0] - x <= s.step ? { i: 0, f: 0 } : null;
    if (i === n - 1) return x - s.t[i] <= Math.max(s.step * 1.5, 0.05) ? { i, f: 0 } : null;
    const d = s.t[i + 1] - s.t[i];
    return d > (factor || 2.5) * s.step ? (x - s.t[i] <= s.step ? { i, f: 0 } : null) : { i, f: d > 0 ? (x - s.t[i]) / d : 0 };
  }
  const value = (s, key, p) => { const v = s.c[key]; return p.f ? v[p.i] + (v[p.i + 1] - v[p.i]) * p.f : v[p.i]; };
  /** Position and orientation at T. */
  function pose(s, T) {
    const p = at(s, T);
    if (!p) return null;
    const c = s.c, j = p.f ? p.i + 1 : p.i, sign = c.qx[p.i] * c.qx[j] + c.qy[p.i] * c.qy[j] + c.qz[p.i] * c.qz[j] + c.qw[p.i] * c.qw[j] < 0 ? -1 : 1;
    const q = ["qx", "qy", "qz", "qw"].map((k) => c[k][p.i] * (1 - p.f) + sign * c[k][j] * p.f), n = Math.hypot(...q) || 1;
    return { p: ["x", "y", "z"].map((k) => value(s, k, p)), q: q.map((v) => v / n) };
  }
  const rotate = (q, v) => { const [x, y, z, w] = q, [a, b, c] = v, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a); return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx]; };
  const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  /** 4x4 row matrix -> { p, q } */
  function fromMatrix(M) {
    const [[a, b, c, x], [d, e, f, y], [g, h, i, z]] = M, tr = a + e + i;
    let q;
    if (tr > 0) { const s = 2 * Math.sqrt(1 + tr); q = [(h - f) / s, (c - g) / s, (d - b) / s, s / 4]; }
    else if (a > e && a > i) { const s = 2 * Math.sqrt(1 + a - e - i); q = [s / 4, (b + d) / s, (c + g) / s, (h - f) / s]; }
    else if (e > i) { const s = 2 * Math.sqrt(1 + e - a - i); q = [(b + d) / s, s / 4, (f + h) / s, (c - g) / s]; }
    else { const s = 2 * Math.sqrt(1 + i - a - e); q = [(c + g) / s, (f + h) / s, s / 4, (d - b) / s]; }
    return { p: [x, y, z], q };
  }
  const compose = (a, b) => { const r = rotate(a.q, b.p); return { p: r.map((v, k) => v + a.p[k]), q: times(a.q, b.q) }; };
  /** Where a camera is at T, in the OpenCV convention (x right, y down, z forward): tracked, or from the calibration. */
  function cameraPose(rec, role, T) {
    const s = rec.streams.find((x) => x.kind === "camera_pose" && x.role === role), own = s && pose(s, T);
    if (own) return own;
    const c = rec.calibration && rec.calibration.cameras && rec.calibration.cameras[role];
    if (!c) return null;
    if (c.T_world_camera) return fromMatrix(c.T_world_camera);
    const hand = c.T_ee_camera && rec.streams.find((x) => x.kind === "ee_pose" && x.role === role.split("_")[0]), h = hand && pose(hand, T);
    return h ? compose(h, fromMatrix(c.T_ee_camera)) : null;
  }
  /** World point -> pixel of this camera, or null when it is behind the lens. Lens distortion is applied as OpenCV defines it: k1 k2 p1 p2 k3,
   *  or k1 k2 k3 k4 over the angle when distortion_model says fisheye. */
  function pixel(cam, cal, P) {
    const [x, y, z] = rotate([-cam.q[0], -cam.q[1], -cam.q[2], cam.q[3]], P.map((v, k) => v - cam.p[k]));
    if (z < 0.01) return null;
    if (/fisheye|equidistant/i.test(cal.distortion_model || "")) {
      const r = Math.hypot(x, y), t = Math.atan2(r, z), t2 = t * t, [k1 = 0, k2 = 0, k3 = 0, k4 = 0] = cal.distortion || [], k = r > 1e-9 ? (t * (1 + t2 * (k1 + t2 * (k2 + t2 * (k3 + t2 * k4))))) / r : 1 / z;
      return [cal.fx * x * k + cal.cx, cal.fy * y * k + cal.cy, z];
    }
    const a = x / z, b = y / z, r2 = a * a + b * b, [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = cal.distortion || [], k = 1 + r2 * (k1 + r2 * (k2 + r2 * k3));
    return [cal.fx * (a * k + 2 * p1 * a * b + p2 * (r2 + 2 * a * a)) + cal.cx, cal.fy * (b * k + p1 * (r2 + 2 * b * b) + 2 * p2 * a * b) + cal.cy, z];
  }
  /** Frame shown by a video at T, or null when no frame was recorded for that moment. */
  function frame(s, T) { const p = at(s, T); return p ? { index: p.i, time: s.t[p.i] } : null; }

  /** What each stream can be compared with, and the result. motion: { t, v } of a video from video_motion.js. */
  function sync(rec, s, motion, rules) {
    if (s === rec.reference || (s.same_clock && s.kind !== "imu" && s.kind !== "video")) return null;
    const by = (kind, role) => rec.streams.find((x) => x.kind === kind && x.role === role && x.c && !x.no_rotation), hands = rec.streams.filter((x) => x.kind === "ee_pose" && x.same_clock);
    const cfg = rules.sync, opt = { search_s: cfg.search_s, min_corr: cfg.min_corr[s.kind], slow_s: cfg.slow_s[s.kind], least_pm_ms: cfg.least_pm_ms[s.kind] };
    const early = (sig) => { const n = A.before(sig.t, cfg.analyse_s) + 1; return n < sig.t.length ? { t: sig.t.subarray(0, n), v: sig.v.subarray(0, n) } : sig; };
    if (!hands.length) return { why: "没有末端位姿，缺少对时的参考" };
    const mine = side(s), cam = s.kind === "video" ? by("camera_pose", s.role) : null;
    // What the other hand did says nothing about this one.
    if (mine && !hands.some((h) => !side(h) || side(h) === mine) && !(cam && cam.same_clock)) return { why: `没有${HAND_ZH[mine]}的末端位姿，缺少对时的参考` };
    if (s.kind === "imu") {
      const p = by("ee_pose", s.role) || (hands.length === 1 ? hands[0] : null);
      return p ? A.estimate([early(A.turning(p))], A.gyro(s), opt) : { why: "没有同一只手的末端位姿" };
    }
    if (s.kind !== "video") return { why: "没有可以对比的动作信号" };
    // The head follows the hands 60 to 140 ms later (seen on a real recording), and its camera films mostly that. Without the pose of the head this delay passes for a clock offset.
    const lens = rec.calibration && rec.calibration.cameras && rec.calibration.cameras[s.role];
    if (s.role === "ego" && !(cam && cam.same_clock) && !(lens && lens.T_world_camera)) return { why: "头戴相机跟着头动，头又比手慢一拍。没有同一时钟的头部位姿就算不准，请看画面手动对时" };
    if (!motion) return { why: motion === undefined ? "画面还没有分析" : "浏览器解不了这个视频，请手动对时" };        // undefined: not looked at yet, null: looked and could not
    const causes = hands.flatMap((h) => [A.speed(h), A.turning(h)]).concat(rec.streams.filter((x) => x.kind === "gripper" && x.same_clock).map(A.gripping));
    if (cam && cam.same_clock) causes.push(A.speed(cam), A.turning(cam));
    return A.estimate(causes.map(early), s.zero_s ? { t: motion.t.map((x) => x - s.zero_s), v: motion.v } : motion, { ...opt, compress: true });
  }
  /** What a person decided about the streams. Offsets and accepted findings hold only against the reference they were made with; which camera a video is from always holds. */
  const clocks = (rec) => ({ reference: rec.reference && rec.reference.id, streams: Object.fromEntries(rec.streams.map((s) => [s.id, [s.offset_ms, s.confirmed || "", s.same_clock, s.role, s.accepted]])) });
  /** Puts them back, except for the files in renewed. Returns false when the offsets belong to another reference and were left out. */
  function setClocks(rec, saved, place, renewed = new Set()) {
    const same = !!saved && saved.reference === (rec.reference && rec.reference.id);
    for (const s of rec.streams) {
      const x = saved && saved.streams[s.id]; if (!x || renewed.has(s.file)) continue;
      if (same) [s.offset_ms, s.confirmed, s.same_clock, , s.accepted = {}] = x;
      if (x[3] && x[3] !== s.role) place(s, x[3]);
    }
    return same;
  }
  return { create, clocks, setClocks, holes, at, value, pose, frame, own, common, sync, side, HAND_ZH, cameraPose, pixel, rotate, fromMatrix, compose, ORDER };
});
