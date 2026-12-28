/* The records behind Task Studio and Dataset Builder, and how a checked recording becomes an episode. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../recording/annotation.js"), require("../recording/checks.js")) : factory(root.EDL.annotation, root.EDL.recChecks);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).assetModel = api;
})(typeof self !== "undefined" ? self : this, function (A, C) {
  "use strict";
  /** What a customer can ask for, and which streams of a recording it stands for. */
  const MODALITIES = [
    { id: "ego_video", zh: "Ego 视频", of: (s) => s.kind === "video" && s.role === "ego" }, { id: "exo_video", zh: "Exo 视频", of: (s) => s.kind === "video" && s.role === "exo" }, { id: "wrist_video", zh: "腕部视频", of: (s) => s.kind === "video" && s.role.endsWith("wrist") },
    { id: "ee_pose", zh: "末端位姿", of: (s) => s.kind === "ee_pose" }, { id: "gripper", zh: "夹爪状态", of: (s) => s.kind === "gripper" }, { id: "imu", zh: "IMU", of: (s) => s.kind === "imu" }, { id: "camera_pose", zh: "相机位姿", of: (s) => s.kind === "camera_pose" }, { id: "calibration", zh: "相机标定", of: () => false },
  ];
  const zh = (id) => (MODALITIES.find((m) => m.id === id) || { zh: id }).zh;

  /** One recording from the Data Viewer as an episode. A modality counts only when every stream of it can be used and no hand lacks it. What a person accepted is passed on with the name and the reason. */
  function fromRecording({ rec, result, ann, rules, meta }) {
    const ok = [], faulty = [], rv = A.review(ann, rec.duration, rules.annotation), busy = ann.segments.filter((s) => s.phase !== "other"), cal = rec.calibration && Object.keys(rec.calibration.cameras || {}).length > 0;
    for (const m of MODALITIES) { const list = rec.streams.filter(m.of); if (list.length) (list.some((s) => result.unusable.includes(s.id)) || result.partial.includes(m.id) ? faulty : ok).push(m.id); }
    if (cal) ok.push("calibration");
    const from = Math.min(...busy.map((s) => s.start_s)), to = Math.max(...busy.map((s) => s.end_s)), r = (x, n) => Number(x.toFixed(n));
    return {
      episode_id: rec.id, task_id: ann.task_id, scene_id: meta.scene_id || "", location_id: meta.location_id || "", operator_id: meta.operator_id || "", device_id: meta.device_id || "", recorded_on: meta.recorded_on || "",
      origin: meta.origin, source: "viewer", raw_s: r(rec.duration, 2), processed_s: busy.length ? r(to - from, 2) : 0, labelled_pct: r(rv.labelled_pct, 1),
      technical: result.technical, reasons: result.reasons, problems: result.problems, partial: result.partial, confirmed: result.confirmed.map((c) => ({ ...c, modality: (MODALITIES.find((m) => m.of(rec.streams.find((s) => s.id === c.stream))) || { id: "" }).id })), modalities: ok, faulty, outcome: ann.outcome, behavior: ann.behavior, failures: ann.events.filter((e) => e.class === "failure").length, recoveries: rv.recoveries.length,
      consent: !!meta.consent, commercial: !!meta.commercial, deidentified: !!meta.deidentified, exclusive_to: "", rules_version: rules.version,
      streams: rec.streams.map((s) => ({ id: s.id, kind: s.kind, role: s.role, label: s.label, essential: rules.essential_kinds.includes(s.kind), rate_hz: s.step ? r(1 / s.step, 2) : null, offset_ms: r(s.offset_ms, 1), status: result.streams[s.id].status, faults: result.streams[s.id].faults })),
    };
  }
  /** An episode as one order sees it: the problems that the order accepts do not count. A recording is judged again by the rule of its checks. In the sample the reason is the name of the problem.
   *  left: names of what the order does not accept. why(m): what is wrong with a modality. */
  function seenBy(order, e) {
    const accepted = order.tolerate || [];
    if (!e.streams || !e.streams.every((s) => s.faults)) { const fine = e.technical === "fail" && e.reasons.length > 0 && e.reasons.every((r) => accepted.includes(r)); return { technical: fine ? "pass" : e.technical, reasons: e.reasons, left: [], modalities: e.modalities, why: () => "" }; }
    const v = C.judge(e.streams, accepted), of = (m) => e.streams.filter(MODALITIES.find((x) => x.id === m).of), half = (m) => (e.partial || []).includes(m);
    return { ...v, modalities: e.modalities.concat(e.faulty.filter((m) => !half(m) && of(m).every((s) => v.usable.includes(s.id)))), why: (m) => [...new Set(of(m).flatMap((s) => s.faults.map((f) => f.zh))), ...(half(m) ? ["只录了一只手"] : [])].join("、") };
  }
  const TECHNICAL = ["pass", "review", "fail"], RIGHTS = ["consent", "commercial", "deidentified"], pick = (mask) => MODALITIES.filter((_, i) => mask & (1 << i)).map((m) => m.id);
  /** The compact rows of outputs/sample_ledger.json as episodes. Column order: src/umi_gripper_lab/sample_ledger.py. */
  function fromLedger(ledger, tasks) {
    if (!ledger) return [];
    const by = new Map(tasks.map((t) => [t.task_id, t])), p2 = (n) => String(n + 1).padStart(2, "0");
    return ledger.rows.map(([task, day, operator, location, device, raw_s, processed_s, labelled_pct, technical, reason, ok, faulty, outcome, behavior, failures, recoveries, rights], i) => {
      const task_id = ledger.tasks[task], t = by.get(task_id);
      return {
        episode_id: `EP-${String(i + 1).padStart(5, "0")}`, task_id, scene_id: t ? `${t.domain}/${t.scene}` : "", location_id: ledger.locations[location], operator_id: `采集员 ${p2(operator)}`, device_id: `UMI-${p2(device)}`, recorded_on: ledger.days[day],
        origin: ledger.origin, source: "ledger", raw_s, processed_s, labelled_pct, technical: TECHNICAL[technical], reasons: reason ? [ledger.reasons[reason]] : [], modalities: pick(ok), faulty: pick(faulty),
        outcome: A.OUTCOMES[outcome], behavior: A.BEHAVIORS[behavior], failures, recoveries, ...Object.fromEntries(RIGHTS.map((k, b) => [k, !!(rights & (1 << b))])), exclusive_to: "", rules_version: "", streams: null,
      };
    });
  }
  /** What a way of capturing can give a customer. Same table as OF_CAPTURE in sample_ledger.py. */
  const OF_CAPTURE = { ego: ["ego_video", "camera_pose"], exo: ["exo_video"], wrist: ["wrist_video"], umi: ["ee_pose", "gripper", "imu"] };
  const givenBy = (capture) => new Set(["calibration", ...capture.flatMap((c) => OF_CAPTURE[c.toLowerCase()] || [])]);
  return { MODALITIES, zh, seenBy, fromRecording, fromLedger, givenBy };
});
