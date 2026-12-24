/* The records behind Task Studio and Dataset Builder, and how a checked recording becomes an episode. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports, api = node ? factory(require("../recording/annotation.js")) : factory(root.EDL.annotation);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).assetModel = api;
})(typeof self !== "undefined" ? self : this, function (A) {
  "use strict";
  /** What a customer can ask for, and which streams of a recording it stands for. */
  const MODALITIES = [
    { id: "ego_video", zh: "Ego 视频", of: (s) => s.kind === "video" && s.role === "ego" }, { id: "exo_video", zh: "Exo 视频", of: (s) => s.kind === "video" && s.role === "exo" }, { id: "wrist_video", zh: "腕部视频", of: (s) => s.kind === "video" && s.role.endsWith("wrist") },
    { id: "ee_pose", zh: "末端位姿", of: (s) => s.kind === "ee_pose" }, { id: "gripper", zh: "夹爪状态", of: (s) => s.kind === "gripper" }, { id: "imu", zh: "IMU", of: (s) => s.kind === "imu" }, { id: "camera_pose", zh: "相机位姿", of: (s) => s.kind === "camera_pose" }, { id: "calibration", zh: "相机标定", of: () => false },
  ];
  const zh = (id) => (MODALITIES.find((m) => m.id === id) || { zh: id }).zh;

  /** One recording from the Data Viewer as an episode. A modality counts only when every stream of it can be used. */
  function fromRecording({ rec, result, ann, rules, meta }) {
    const ok = [], faulty = [], rv = A.review(ann, rec.duration, rules.annotation), busy = ann.segments.filter((s) => s.phase !== "other"), cal = rec.calibration && Object.keys(rec.calibration.cameras || {}).length > 0;
    for (const m of MODALITIES) { const list = rec.streams.filter(m.of); if (list.length) (list.some((s) => result.unusable.includes(s.id)) ? faulty : ok).push(m.id); }
    if (cal) ok.push("calibration");
    const from = Math.min(...busy.map((s) => s.start_s)), to = Math.max(...busy.map((s) => s.end_s)), r = (x, n) => Number(x.toFixed(n));
    return {
      episode_id: rec.id, task_id: ann.task_id, scene_id: meta.scene_id || "", location_id: meta.location_id || "", operator_id: meta.operator_id || "", device_id: meta.device_id || "", recorded_on: meta.recorded_on || "",
      origin: meta.origin, source: "viewer", raw_s: r(rec.duration, 2), processed_s: busy.length ? r(to - from, 2) : 0, labelled_pct: r(rv.labelled_pct, 1),
      technical: result.technical, reasons: result.reasons, modalities: ok, faulty, outcome: ann.outcome, behavior: ann.behavior, failures: ann.events.filter((e) => e.class === "failure").length, recoveries: rv.recoveries.length,
      consent: !!meta.consent, commercial: !!meta.commercial, deidentified: !!meta.deidentified, exclusive_to: "", rules_version: rules.version,
      streams: rec.streams.map((s) => ({ id: s.id, kind: s.kind, role: s.role, rate_hz: s.step ? r(1 / s.step, 2) : null, offset_ms: r(s.offset_ms, 1), status: result.streams[s.id].status })),
    };
  }
  return { MODALITIES, zh, fromRecording };
});
