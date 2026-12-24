/* Phases and events on a recording. Every change returns a new state, so undo is a list of earlier states. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).annotation = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const SCHEMA = "edl-annotation/1", r2 = (x) => Math.round(x * 100) / 100, MIN_S = 0.05;
  const OUTCOMES = ["success", "recovered_success", "partial", "failure"], BEHAVIORS = ["standard_demo", "recovery", "correction", "exploration", "failure_case"];

  function clean(a, info) {
    const { duration = Infinity, id = "", task_id = "" } = info || {}, src = a || {}, inside = (t) => r2(Math.min(duration, Math.max(0, Number(t) || 0)));
    const segments = (src.segments || []).map((s) => ({ start_s: inside(s.start_s), end_s: inside(s.end_s), phase: String(s.phase || "other"), hand: ["left", "right", "both"].includes(s.hand) ? s.hand : "both", note: String(s.note || "") })).filter((s) => s.end_s - s.start_s >= MIN_S);
    const events = (src.events || []).map((e) => ({ t_s: inside(e.t_s), class: ["failure", "recovery", "anomaly"].includes(e.class) ? e.class : "anomaly", type: String(e.type || "other"), hand: ["left", "right", "both"].includes(e.hand) ? e.hand : "both", note: String(e.note || "") }));
    return sort({ schema: SCHEMA, recording_id: src.recording_id || id, task_id: src.task_id || task_id, annotator: src.annotator || "", outcome: OUTCOMES.includes(src.outcome) ? src.outcome : "", behavior: BEHAVIORS.includes(src.behavior) ? src.behavior : "", segments, events });
  }
  const sort = (a) => ({ ...a, segments: a.segments.slice().sort((x, y) => x.start_s - y.start_s || (x.hand < y.hand ? -1 : 1)), events: a.events.slice().sort((x, y) => x.t_s - y.t_s) });
  const swap = (list, i, v) => list.map((x, k) => (k === i ? v : x));

  /** Phase of one hand at a moment. */
  const phaseAt = (a, hand, t) => a.segments.find((s) => (s.hand === hand || s.hand === "both") && t >= s.start_s && t < s.end_s) || null;
  /** Cuts whatever the same hand already has out of [from, to), then puts the new phase there. */
  function addSegment(a, seg) {
    const s = { note: "", hand: "both", ...seg, start_s: r2(seg.start_s), end_s: r2(seg.end_s) };
    if (!(s.end_s - s.start_s >= MIN_S)) throw new Error("这一段太短，至少要 0.05 秒");
    const out = [];
    for (const o of a.segments) {
      if (o.hand !== s.hand || o.end_s <= s.start_s || o.start_s >= s.end_s) { out.push(o); continue; }
      if (s.start_s - o.start_s >= MIN_S) out.push({ ...o, end_s: s.start_s });
      if (o.end_s - s.end_s >= MIN_S) out.push({ ...o, start_s: s.end_s });
    }
    return sort({ ...a, segments: out.concat([s]) });
  }
  function split(a, i, t) {
    const s = a.segments[i];
    if (!s || t - s.start_s < MIN_S || s.end_s - t < MIN_S) throw new Error("播放头要停在这一段中间才能切开");
    return sort({ ...a, segments: [...a.segments.slice(0, i), { ...s, end_s: r2(t) }, { ...s, start_s: r2(t), note: "" }, ...a.segments.slice(i + 1)] });
  }
  /** "From here on it is this phase": the rest of the current phase changes; without one, up to the next phase or the end. */
  function mark(a, hand, t, phase, duration) {
    const own = (s) => s.hand === hand, now = a.segments.find((s) => own(s) && t >= s.start_s - 0.011 && t < s.end_s - MIN_S), next = a.segments.filter((s) => own(s) && s.start_s > t).map((s) => s.start_s);
    const from = now && t - now.start_s < MIN_S ? now.start_s : t;
    return addSegment(a, { hand, phase, start_s: from, end_s: now ? now.end_s : Math.min(duration, ...next) });
  }
  /** Moves one end. A neighbour that touches it moves along, so no hole or overlap appears. */
  function moveEdge(a, i, edge, t) {
    const s = a.segments[i], left = edge === "start", old = left ? s.start_s : s.end_s;
    const j = a.segments.findIndex((o, k) => k !== i && o.hand === s.hand && Math.abs((left ? o.end_s : o.start_s) - old) < 0.011), o = a.segments[j];
    const lo = left ? (o ? o.start_s + MIN_S : Math.max(0, ...a.segments.filter((x, k) => k !== i && x.hand === s.hand && x.end_s <= old).map((x) => x.end_s))) : s.start_s + MIN_S;
    const hi = left ? s.end_s - MIN_S : o ? o.end_s - MIN_S : Math.min(Infinity, ...a.segments.filter((x, k) => k !== i && x.hand === s.hand && x.start_s >= old).map((x) => x.start_s));
    const v = r2(Math.min(hi, Math.max(lo, t)));
    let segments = swap(a.segments, i, left ? { ...s, start_s: v } : { ...s, end_s: v });
    if (o) segments = swap(segments, j, left ? { ...o, end_s: v } : { ...o, start_s: v });
    return { ...a, segments };
  }
  const editSegment = (a, i, change) => sort({ ...a, segments: swap(a.segments, i, { ...a.segments[i], ...change }) });
  const removeSegment = (a, i) => ({ ...a, segments: a.segments.filter((_, k) => k !== i) });
  const addEvent = (a, e) => sort({ ...a, events: a.events.concat([{ note: "", hand: "both", ...e, t_s: r2(e.t_s) }]) });
  const editEvent = (a, i, change) => sort({ ...a, events: swap(a.events, i, { ...a.events[i], ...change }) });
  const removeEvent = (a, i) => ({ ...a, events: a.events.filter((_, k) => k !== i) });

  /** Share of time in which at least one hand has a phase, overlaps, failures without recovery, and how long recoveries took. */
  function review(a, duration, rules) {
    const marks = a.segments.map((s) => [s.start_s, s.end_s]).sort((x, y) => x[0] - y[0]), overlaps = [], recoveries = [], open = [];
    let covered = 0, end = 0;
    for (const [p, q] of marks) { covered += Math.max(0, q - Math.max(p, end)); end = Math.max(end, q); }
    a.segments.forEach((s, i) => { const o = a.segments.find((x, k) => k > i && (x.hand === s.hand || x.hand === "both" || s.hand === "both") && x.start_s < s.end_s - 0.011 && s.start_s < x.end_s - 0.011); if (o) overlaps.push(o.start_s); });
    let failed = null;
    for (const e of a.events) {
      if (e.class === "failure") { if (failed) open.push(failed); failed = e; }
      if (e.class === "recovery" && failed) { recoveries.push({ from: failed, to: e, seconds: r2(e.t_s - failed.t_s) }); failed = null; }
    }
    if (failed) open.push(failed);
    const share = duration > 0 ? (100 * covered) / duration : 0, notes = [];
    if (share < rules.min_labelled_pct) notes.push(`动作阶段只标了 ${share.toFixed(0)}%，要求 ${rules.min_labelled_pct}%`);
    if (overlaps.length) notes.push(`有 ${overlaps.length} 处阶段重叠，第一处在 ${overlaps[0].toFixed(2)} 秒`);
    if (!a.outcome) notes.push("还没有选任务结果"); if (!a.behavior) notes.push("还没有选行为类型");
    if (a.outcome === "success" && a.events.some((e) => e.class === "failure")) notes.push("标了失败事件，任务结果却是“成功”。补救后才完成的应选“恢复后成功”");
    if (a.outcome === "recovered_success" && !recoveries.length) notes.push("任务结果是“恢复后成功”，但没有标出失败和恢复的时刻");
    if (["success", "recovered_success"].includes(a.outcome) && open.length) notes.push(`${open[0].t_s.toFixed(2)} 秒的失败没有对应的恢复`);
    return { labelled_pct: share, overlaps, recoveries, open, notes, complete: !notes.length };
  }
  /** Outcome and behaviour that follow from the events alone. */
  const suggest = (a) => { const f = a.events.some((e) => e.class === "failure"), r = a.events.some((e) => e.class === "recovery"), c = a.events.some((e) => e.type === "correct"); return f ? (r ? { outcome: "recovered_success", behavior: "recovery" } : { outcome: "failure", behavior: "failure_case" }) : { outcome: "success", behavior: c ? "correction" : "standard_demo" }; };
  return { clean, phaseAt, addSegment, mark, split, moveEdge, editSegment, removeSegment, addEvent, editEvent, removeEvent, review, suggest, SCHEMA, OUTCOMES, BEHAVIORS };
});
