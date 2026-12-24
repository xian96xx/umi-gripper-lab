/* Delivery rule in the browser, needed because a person can change the technical verdict.
 * Same rule as judge_delivery() in src/umi_gripper_lab/quality/verdict.py;
 * tests/fixtures/delivery_cases.json covers every combination in both languages. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).verdict = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ZH = {
    technical: { pass: "合格", review: "待复核", fail: "不合格" },
    outcome: { success: "成功", recovered_success: "恢复后成功", partial: "部分成功", failure: "失败", unknown: "未知" },
    behavior: { standard_demo: "标准示范", recovery: "恢复行为", correction: "异常纠正", exploration: "探索行为", failure_case: "失败案例" },
    delivery: { eligible: "可交付", review: "待复核", rejected: "不符合" },
  };
  function judgeDelivery(technical, outcome, behavior, order) {
    const reasons = [];
    if (!order.outcomes.includes(outcome)) reasons.push(`任务结果为${ZH.outcome[outcome]}，该订单只收${order.outcomes.map((o) => ZH.outcome[o]).join("、")}`);
    if (!order.behaviors.includes(behavior)) reasons.push(`行为类型为${ZH.behavior[behavior]}，该订单只收${order.behaviors.map((b) => ZH.behavior[b]).join("、")}`);
    if (technical === "fail") reasons.unshift("数据技术质量不合格");
    if (reasons.length) return { status: "rejected", reasons };
    return order.technical.includes(technical) ? { status: "eligible", reasons } : { status: "review", reasons: ["数据技术质量待人工复核"] };
  }
  /** Technical verdict after the latest human review, if there is one. Machine result is never overwritten. */
  function effective(sample, review) {
    return { technical: review ? review.technical : sample.verdict.technical.status, outcome: sample.verdict.outcome.status, behavior: sample.verdict.behavior.status };
  }
  /** Seconds of recording at each step of the funnel. */
  function funnel(samples, reviews, order) {
    const f = { raw: 0, technical: 0, accepted: 0, review: 0, n: samples.length, n_technical: 0, n_accepted: 0, n_review: 0 };
    for (const s of samples) {
      const e = effective(s, reviews[s.sample_id]), d = judgeDelivery(e.technical, e.outcome, e.behavior, order).status;
      f.raw += s.duration_s;
      if (e.technical === "pass") { f.technical += s.duration_s; f.n_technical += 1; }
      if (d === "eligible") { f.accepted += s.duration_s; f.n_accepted += 1; }
      if (d === "review") { f.review += s.duration_s; f.n_review += 1; }
    }
    return f;
  }
  return { ZH, judgeDelivery, effective, funnel };
});
