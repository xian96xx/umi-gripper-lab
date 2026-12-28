/* Judges a recording stream by stream. Rules, limits and their explanations are in configs/recording_checks.json.
 * "unknown" means the value could not be worked out. It is never counted as a pass.
 * "confirmed" means that a person looked at it and accepts it. The stream can be used, but it is not called a pass either.
 * A kind of data that was not recorded is listed, not failed: whether it is needed is decided by the order. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("./recording.js"), require("./table.js")) : factory(root.EDL.recording, root.EDL.table);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).recChecks = api;
})(typeof self !== "undefined" ? self : this, function (R, T) {
  "use strict";
  const RANK = { pass: 0, confirmed: 1, unknown: 2, review: 3, fail: 4 }, ZH = { pass: "通过", confirmed: "人工确认", unknown: "没有核对", review: "要复核", fail: "不通过" }, NO_VIDEO = "没有视频";
  const pct = (v, p) => { const s = Float64Array.from(v.filter((x) => x === x)).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
  const HINGE = { arm: 114, face: 2 };                              // same geometry as gap_mm_from_half_angle() in Python
  const gapMm = (deg) => { const a = (deg / 2) * (Math.PI / 180); return 2 * (HINGE.arm * Math.sin(a) + HINGE.face * Math.cos(a)); };
  /** Total jaw angle of this project's gripper for an opening in mm. */
  function jawDeg(mm) { let a = 0, b = 130; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (gapMm(m) < mm) a = m; else b = m; } return (a + b) / 2; }

  const passes = (op, v, limit) => (op === ">=" ? v >= limit : op === "<=" ? v <= limit : op === "abs<=" ? Math.abs(v) <= limit : op === "between" ? v >= limit[0] && v <= limit[1] : v === limit);
  const need = (c, limit) => (c.op === "between" ? `${limit[0]}–${limit[1]} ${c.unit}` : c.op === "==" ? limit : `${{ ">=": "≥", "<=": "≤", "abs<=": "±" }[c.op]} ${limit} ${c.unit}`).trim();

  /** An estimate counts only when its own error margin is within the limit it is judged by. */
  const sure = (found, limit) => !!found && !found.why && found.pm_ms <= limit;
  /** Did the gyroscope m turn by more than 3° within half a second between a and b? Nine out of ten movements of 1 cm do; a hand that is held still sways by less. */
  function turned(m, a, b) {
    let v = [0, 0, 0], from = a, last = null;
    for (let i = 0; i < m.t.length; i++) {
      const t = R.common(m, m.t[i]);
      if (t < a) continue;
      if (t > b) break;
      if (t - from > 0.5) { v = [0, 0, 0]; from = t; }
      if (last != null) ["gx", "gy", "gz"].forEach((k, j) => { v[j] += m.c[k][i] * (t - last) || 0; });
      if (Math.hypot(...v) > 0.05) return true;
      last = t;
    }
    return false;
  }
  const part = (s) => (s.look.seconds ? `只看了前 ${s.look.seconds} 秒` : "");
  /** value, or { v, at } when there is a moment worth jumping to, or { why } when it cannot be worked out. ask: beyond the limit a person has to look, it is not a failure yet. */
  const MEASURE = {
    rate: (s) => (s.no_table ? { why: "读不到每帧的时间" } : s.step ? 1 / s.step : { why: "数据太少" }),
    coverage(s, x) {
      if (s.no_table) return { why: "读不到每帧的时间" };
      const lost = x.holes.reduce((a, [p, q]) => a + Math.min(q, x.rec.duration) - Math.max(p, 0) - (p > 0 && q < x.rec.duration ? s.step : 0), 0);
      const bad = ((s.look && s.look.broken) || []).reduce((a, [p, q]) => a + q - p, 0);
      return { v: 100 * (1 - Math.max(0, lost) / x.rec.duration), at: x.holes.map((h) => h[0]), note: bad ? `其中 ${bad.toFixed(2)} 秒是文件损坏，画面解不出来` : "" };
    },
    gap(s, x) {
      if (s.no_table) return { why: "读不到每帧的时间" };
      const big = x.holes.reduce((a, h) => (h[1] - h[0] > a[1] - a[0] ? h : a), [0, 0]);
      return x.holes.length ? { v: 1000 * (big[1] - big[0]), at: [big[0]] } : 1000 * s.step;
    },
    jitter(s, x) { if (s.no_table) return { why: "读不到每帧的时间" }; const d = []; for (let i = 1; i < s.t.length; i++) { const g = s.t[i] - s.t[i - 1]; if (g <= x.rules.gap_factor * s.step) d.push(Math.abs(g - s.step) / s.step); } return 100 * pct(d, 0.95); },
    order: (s) => s.order_errors,
    invalid: (s) => (s.rows ? (100 * s.invalid) / s.rows : 0),
    sync(s, x, limit) {
      if (s === x.rec.reference) return null;
      if (s.same_clock) {
        // Files may say that they share a clock and be wrong: that is believed only as long as the motion does not contradict it.
        const f = s.found, off = sure(f, limit) && Math.abs(f.offset_ms) > limit;
        if (sure(f, limit)) return { v: f.offset_ms, note: `误差约 ±${f.pm_ms.toFixed(0)} ms，${off ? "和“与参考同一时钟”矛盾" : "和“与参考同一时钟”相符"}` };
        return f && f.why && f.corr != null && R.side(s) ? { why: `标为和参考同一时钟，但${f.why}` } : null;
      }
      if (!s.found) return { why: "还没有估算" };
      if (s.found.why) return { why: s.found.why };
      if (!sure(s.found, limit)) return { why: `估算不可靠（±${s.found.pm_ms.toFixed(0)} ms），要看画面确认` };
      return { v: s.found.offset_ms - s.offset_ms, note: `误差约 ±${s.found.pm_ms.toFixed(0)} ms` };
    },
    speed(s) {
      const { x, y, z } = s.c;
      let top = 0, when = 0;
      for (let i = 1; i < s.t.length; i++) { const d = s.t[i] - s.t[i - 1], v = d > 0 ? Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1], z[i] - z[i - 1]) / d : 0; if (v > top) { top = v; when = R.common(s, s.t[i]); } }
      return { v: top, at: [when] };
    },
    rotation: (s) => (s.no_rotation ? { why: "没有姿态列" } : s.t.reduce((m, _, i) => Math.max(m, Math.abs(Math.hypot(s.c.qx[i], s.c.qy[i], s.c.qz[i], s.c.qw[i]) - 1) || 0), 0)),
    travel(s) {
      const span = (v) => pct(v, 0.995) - pct(v, 0.005);
      // An opening in mm says little about the angle of a gripper of another make: 10 mm can be a whole grasp. A person looks at the curve.
      return s.c.deg ? span(s.c.deg) : { v: span(s.c.mm.map(jawDeg)), ask: true, note: `开口变化 ${span(s.c.mm).toFixed(1)} mm，按本项目夹爪换算成角度。别的夹爪不一定适用，请看曲线确认` };
    },
    gravity: (s) => T.median(s.c.ax.map((_, i) => Math.hypot(s.c.ax[i], s.c.ay[i], s.c.az[i])).filter((v) => v === v)),
    calibration(s, x) {
      const all = x.rec.calibration && x.rec.calibration.cameras, c = all && all[s.role];
      if (!c || !(c.fx > 0)) return { v: "没有内参", say: "没有内参" };
      return c.width === s.video.width && c.height === s.video.height ? { v: "一致", say: `${c.width}×${c.height}` } : { v: "不一致", say: `标定 ${c.width}×${c.height}，视频 ${s.video.width}×${s.video.height}` };
    },
    light: (s) => (s.look ? { v: s.look.luma, note: part(s) } : { why: "画面还没有分析" }),
    frozen(s, x, limit) {
      if (!s.look) return { why: "画面还没有分析" };
      // A picture may stand still because nothing moves. A wrist camera has to show something new when its own hand moves, a camera of the scene when any hand does.
      const mine = R.side(s), of = (kind) => x.rec.streams.filter((h) => h.kind === kind && (!mine || (R.side(h) || mine) === mine)), hands = of("ee_pose"), gyros = mine ? of("imu") : [], far = mine ? 0.01 : 0.03;
      const spot = (h, t) => R.pose(h, R.common(s, t)), moved = ([a, b]) => gyros.some((m) => turned(m, R.common(s, a), R.common(s, b))) || hands.some((h) => { const p = spot(h, a); return p && [1, 2, 3, 4, 5, 6, 7, 8].some((k) => { const q = spot(h, a + ((b - a) * k) / 8); return q && Math.hypot(...p.p.map((v, i) => v - q.p[i])) > far; }); });
      const longest = (list) => list.reduce((a, r) => (r[1] - r[0] > a[1] - a[0] ? r : a), [0, 0]), still = longest(s.look.runs), worst = longest(s.look.runs.filter(moved));
      if (!hands.length && !gyros.length && still[1] - still[0] > limit) return { why: `画面有 ${(still[1] - still[0]).toFixed(1)} 秒没有变化，没有${mine ? R.HAND_ZH[mine] + "的" : ""}末端位姿${mine ? "和 IMU" : ""}，看不出是手没动还是画面卡住`, at: [R.common(s, still[0])] };
      return { v: worst[1] - worst[0], at: worst[1] ? [R.common(s, worst[0])] : [], note: part(s) };
    },
  };

  /** Who accepts this row, if anybody. A clock has its own tick on the page. Everything else was accepted as it was shown: another value or another limit has to be looked at again. */
  function person(s, row) {
    if (row.key === "sync" && s.confirmed && !s.same_clock) return { by: s.confirmed, at: null, why: "看过画面，确认对齐" };
    const a = row.status === "review" && s.accepted && s.accepted[row.key];
    if (a && a.text === row.text && a.limit === row.limit) return a;
    if (a) row.lapsed = a;
    return null;
  }
  /** Notes that a person looked at a finding and accepts it; `at` is an ISO time. Only for what a person is asked to look at: a failure stays a failure, and what could not be worked out is still not known. */
  function accept(s, row, { by, why, at }) {
    const text = (v) => String(v || "").trim();
    if (!row || row.status !== "review") throw new Error("只有“要复核”的项目可以人工确认");
    if (!text(by)) throw new Error("请填写确认人");
    if (!text(why)) throw new Error("请写明理由");
    s.accepted = { ...s.accepted, [row.key]: { by: text(by), at, why: text(why), text: row.text, limit: row.limit } };
  }
  function withdraw(s, key) { if (key === "sync") s.confirmed = ""; const { [key]: _, ...rest } = s.accepted || {}; s.accepted = rest; }

  /** What keeps a stream from being used. An order can accept what has a name in the rules. Anything else, and whatever could not be worked out, is for a person. */
  function faults(s, rows, rules) {
    return rows.filter((r) => r.status !== "pass" && r.status !== "confirmed").map((r) => {
      const p = r.status !== "unknown" && rules.problems.find((q) => (!q.kind || q.kind === s.kind) && q.checks.includes(r.key));
      return { zh: p ? p.zh : `${r.label_zh}${ZH[r.status]}`, fail: r.status === "fail", accepted_as: p ? p.accepted_as : null };
    });
  }
  /** The verdict on a whole recording. accepted: names of the problems that one order accepts. For that order they do not count: the stream is usable, or treated as if it had not been recorded.
   *  The page judges with nothing accepted and an order with its own list, so both follow the same rule. left: names of what still makes it fail. */
  function judge(streams, accepted = []) {
    const ok = (f) => !!f.accepted_as && accepted.includes(f.zh), left = (s) => s.faults.filter((f) => !ok(f)), names = (l) => l.map((s) => s.label).join("、");
    const state = (s) => (s.faults.some((f) => ok(f) && f.accepted_as === "missing") ? "missing" : left(s).some((f) => f.fail) ? "fail" : left(s).length ? "open" : "good"), is = (st) => (s) => state(s) === st;
    const essential = streams.filter((s) => s.essential), videos = streams.filter((s) => s.kind === "video"), none = !videos.length && !accepted.includes(NO_VIDEO), blind = videos.length > 0 && videos.every(is("fail"));
    const failed = essential.filter(is("fail")), wait = essential.filter(is("open")).concat(videos.some(is("good")) ? [] : videos.filter(is("open")));
    const reasons = [failed.length && `${names(failed)}不通过`, none && NO_VIDEO, blind && "所有视频都不通过"].filter(Boolean), technical = reasons.length ? "fail" : wait.length ? "review" : "pass";
    if (technical === "review") reasons.push(`${names(wait)}还有没核对的项目`);
    return { technical, reasons, left: [...new Set(failed.concat(blind ? videos : []).flatMap((s) => left(s).filter((f) => f.fail).map((f) => f.zh)).concat(none ? NO_VIDEO : []))], usable: streams.filter(is("good")).map((s) => s.id) };
  }

  function stream(rec, s, rules) {
    const x = { rec, rules, holes: R.holes(rec, s, rules) }, rows = [];
    for (const c of rules.checks) {
      if (c.kinds && !c.kinds.includes(s.kind)) continue;
      const limit = typeof c.limit === "object" && !Array.isArray(c.limit) ? c.limit[s.kind] : c.limit, got = MEASURE[c.key](s, x, limit);
      if (got == null) continue;
      const m = typeof got === "object" ? got : { v: got };
      const unknown = m.why != null || m.v !== m.v, shown = typeof m.v === "number" ? Number(m.v.toFixed(c.digits)) : m.v;       // judged as it is shown: cameras run at 29.97 Hz, not 30
      const status = unknown ? "unknown" : passes(c.op, shown, limit) ? "pass" : m.ask ? "review" : c.severity;
      const row = { key: c.key, label_zh: c.label_zh, status, value: unknown ? null : m.v, text: unknown ? m.why || "算不出" : m.say || (typeof m.v === "number" ? `${(Math.abs(m.v) < 0.5 * 10 ** -c.digits ? 0 : m.v).toFixed(c.digits)}${c.unit ? ` ${c.unit}` : ""}` : m.v), limit: need(c, limit), note: m.note || "", at: m.at || [] };
      const who = status === "pass" ? null : person(s, row);
      if (who) Object.assign(row, { status: "confirmed", machine: status, person: who, note: [`${who.by} 人工确认：${who.why}`, row.note].filter(Boolean).join("。") });
      rows.push(row);
    }
    return { status: rows.reduce((a, r) => (RANK[r.status] > RANK[a] ? r.status : a), "pass"), rows, holes: x.holes, faults: faults(s, rows, rules) };
  }

  /** Everything at once. technical follows the quality centre: pass, review or fail. modalities lists what can really be used, confirmed what of it rests on a person, problems what was found, by name. */
  function run(rec, rules) {
    const streams = Object.fromEntries(rec.streams.map((s) => [s.id, stream(rec, s, rules)])), of = (kind) => rec.streams.filter((s) => s.kind === kind);
    const { technical, reasons, usable } = judge(rec.streams.map((s) => ({ id: s.id, kind: s.kind, label: s.label, essential: rules.essential_kinds.includes(s.kind), faults: streams[s.id].faults })));
    // Not recorded at all, or only for one of the hands that the other streams show.
    const hands = ["left", "right"].filter((h) => rec.streams.some((s) => R.side(s) === h)), lacks = (kind) => (of(kind).every(R.side) ? hands.filter((h) => !of(kind).some((s) => R.side(s) === h)) : []), KIND = { ee_pose: "末端位姿", gripper: "夹爪开合" };
    const partial = rules.essential_kinds.filter((kind) => of(kind).length && lacks(kind).length), missing = rules.essential_kinds.flatMap((kind) => (!of(kind).length ? [KIND[kind]] : lacks(kind).map((h) => R.HAND_ZH[h] + KIND[kind])));
    const problems = [...new Set(rec.streams.flatMap((s) => streams[s.id].faults.map((f) => f.zh)).concat(of("video").length ? [] : NO_VIDEO))];
    const confirmed = rec.streams.flatMap((s) => streams[s.id].rows.filter((r) => r.person).map((r) => ({ stream: s.id, stream_zh: s.label, check: r.key, check_zh: r.label_zh, value_zh: r.text, limit_zh: r.limit, machine_status: r.machine, by: r.person.by, at: r.person.at, reason_zh: r.person.why })));
    return { streams, technical, reasons, problems, modalities: usable, unusable: rec.streams.map((s) => s.id).filter((id) => !usable.includes(id)), confirmed, missing, partial, version: rules.version };
  }
  return { run, stream, judge, accept, withdraw, sure, gapMm, jawDeg, RANK, ZH };
});
