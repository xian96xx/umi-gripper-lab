"""Write docs/METRICS.md and the result tables in README.md and docs/modules/capture-designer.md from
configs/ and outputs/, so the text cannot drift from the code.

Usage: python scripts/build_docs.py
"""
from __future__ import annotations

import json
import re

from umi_gripper_lab.gate_evidence import TASKS as EVIDENCE_TASKS
from umi_gripper_lab.gate_evidence import first_failure
from umi_gripper_lab.paths import ROOT
from umi_gripper_lab.pilot_batch import OUT_FILES
from umi_gripper_lab.quality import gates as G
from umi_gripper_lab.quality.verdict import BEHAVIOR_ZH
from umi_gripper_lab.simulation.batches import TASKS

OUT = ROOT / "docs" / "METRICS.md"
README = ROOT / "README.md"
DESIGNER = ROOT / "docs" / "modules" / "capture-designer.md"


def _load(*parts: str) -> dict:
    return json.loads(ROOT.joinpath(*parts).read_text(encoding="utf-8"))


def _range(gate: dict, r: dict) -> str:
    lo, hi = G.value_text(gate, r["min"]), G.value_text(gate, r["max"])
    return lo if lo == hi else f"{lo} ～ {hi}"


def _never_passes(rows: list[dict], x: str, **where) -> float | None:
    mine = [r for r in rows if all(r[k] == v for k, v in where.items())]
    worst = max((r[x] for r in mine if r["success"] > 0), default=None)
    return min((r[x] for r in mine if worst is None or r[x] > worst), default=None)


def _pct(v: float | None) -> str:
    return "没有接触" if v is None else f"{100 * v:.1f}%"


def capture_metrics_md() -> list[str]:
    """Definitions and limits of the Capture Designer."""
    cfg = _load("configs", "capture_designer.json")
    a, e, m = cfg["acceptance"], cfg["effective"], cfg["coverage_map"]
    out = [
        "## 采集方案指标", "",
        "这些指标用在方案设计页，由浏览器里的射线计算得出。门槛、单价和定义都在 `configs/capture_designer.json`。", "",
        f"默认每秒取 {cfg['sampling_hz']} 帧。默认验收要求是：全身不低于 {_pct(a['body_min'])}，双手不低于 {_pct(a['hands_min'])}，手物交互不低于 {_pct(a['interaction_min'])}，多机位覆盖不低于 {_pct(a['multi_view_min'])}，出画不超过 {a['out_of_frame_s_max']:g} 秒。这些是示例值，要换成客户的标准。", "",
        f"有效像素下限：手 {e['hand_px_min']}，物体 {e['object_px_min']}，人体 {e['body_px_min']}。", "",
    ]
    for d in cfg["metrics"]:
        out += [f"### {d['label_zh']}", "", f"- 来源标签：{d['origin']}", f"- 算法：{d['formula_zh']}", f"- 业务含义：{d['business_zh']}", ""]
    out += [
        "### 覆盖热力图", "", "- 来源标签：Synthetic",
        f"- 算法：地面按 {m['cell_m']:g} 米分格，每格放一个站立的替身。绿色表示至少两台相机各自看到替身的 {m['good_min']:.0%} 以上，黄色表示至少一台相机看到 {m['partial_min']:.0%} 以上，其余是红色。路径上的颜色换成任务里的真实动作，规则相同。两处都只算固定机位，因为头戴和手腕相机跟着人走。",
        "- 业务含义：找还缺机位的区域，也能看出任务路线改到哪里更容易拍全。", "",
    ]
    return out


def plans_table_md() -> str:
    """Every built-in plan on every scene, for the module document."""
    out = ["| 场景 | 方案 | 相机 | 全身 | 双手 | 手物交互 | 目标物体 | 多机位 | 人体遮挡 | 人体出画 | 有效交互 | 假设成本 | 结论 |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    label = {"body": "全身", "hands": "双手", "contact": "手物交互", "multi_view": "多机位", "out": "出画"}
    for s in _load("outputs", "capture_plans.json")["scenes"]:
        best = s["cheapest"]
        rows = [(p["name"], p["cameras"], p) for p in s["plans"]] + [(f"最便宜的达标组合：{' + '.join(best['cameras'])}", len(best["cameras"]), best)]
        for name, n, p in rows:
            verdict = "达标" if p["ok"] else "不达标：" + "、".join(label[x] for x in p["failed"])
            out.append(f"| {s['name']} | {name} | {n} | {_pct(p['body'])} | {_pct(p['hands'])} | {_pct(p['interaction'])} | {_pct(p['object'])} | {_pct(p['multi_view'])} | {p['occluded_s']:.1f} 秒 | {p['out_of_frame_s']:.1f} 秒 | {p['touch_ok_s']:.1f} / {p['touch_s']:.1f} 秒 | ¥{p['cost_cny']:,} | {verdict} |")
    return "\n".join(out) + "\n"


def plans_md() -> str:
    """The short version for README.md."""
    out = ["| 场景和任务 | 五个内置方案里达标的 | 最便宜的达标组合 | 全身 | 双手 | 手物交互 | 多机位 | 假设成本 |", "|---|---|---|---|---|---|---|---|"]
    for s in _load("outputs", "capture_plans.json")["scenes"]:
        b, ok = s["cheapest"], [p["id"] for p in s["plans"] if p["ok"]]
        out.append(f"| {s['name']}：{s['task']}，{s['steps']} 步，{s['duration_s']:.1f} 秒 | {'、'.join(ok) or '没有'} | {' + '.join(b['cameras']) if b['ok'] else '没有'} | {_pct(b['body'])} | {_pct(b['hands'])} | {_pct(b['interaction'])} | {_pct(b['multi_view'])} | ¥{b['cost_cny']:,} |")
    return "\n".join(out) + "\n"


def fill(text: str, name: str, body: str) -> str:
    """Replace what stands between <!-- name:start --> and <!-- name:end -->."""
    block = re.compile(rf"(?<=<!-- {name}:start -->\n).*?(?=<!-- {name}:end -->)", re.S)
    if not block.search(text):
        raise SystemExit(f"The {name}:start / {name}:end markers are missing")
    return block.sub(lambda _: body, text)


def metrics_md() -> str:
    cfg, ev = G.load_gates(), _load("outputs", "gate_evidence.json")
    by_key = {g["key"]: g for g in ev["gates"]}
    out = [
        "# 指标说明", "",
        "这份文件由 `scripts/build_docs.py` 生成，内容来自 `configs/` 和 `outputs/gate_evidence.json`。要改文字，请改配置文件。", "",
        f"当前门槛版本：`{cfg.version}`。加号后面是门槛内容的哈希，任何门槛一改就会变；只改说明文字不会变。", "",
        "所有数字都来自仿真（Synthetic）。接入真机以后，门槛要用真实数据重新定。采集方案的指标在[最后一节](#采集方案指标)。", "",
        "## 时长和工单指标", "",
    ]
    for m in _load("configs", "product_metrics.json")["metrics"]:
        out += [f"### {m['label_zh']}", "", f"- 来源标签：{m['origin']}", f"- 算法：{m['formula_zh']}", f"- 业务含义：{m['business_zh']}", ""]
    out += [
        "## 数据技术质量指标", "",
        "每条录制逐项检查。标着“直接判不合格”的指标一项不达标，这条数据就不能用。标着“转人工复核”的指标超限，或者有指标算不出来，就交给人看。", "",
    ]
    for g in cfg.gates + cfg.raw["trial_gates"]:
        out += [
            f"### {g['label_zh']} `{g['metric']}`", "",
            f"- 要求：{G.limit_text(g)}，不达标时{'直接判不合格' if g['severity'] == 'block' else '转人工复核'}",
            f"- 算法：{g['formula_zh']}", f"- 业务含义：{g['business_zh']}", f"- 门槛依据：{g['basis_zh']}",
        ]
        if g["key"] in by_key:
            good = "；".join(f"{x['label_zh']} {_range(g, x)}（{x['n']} 次）" for x in by_key[g["key"]]["groups"] if x["expected"] == "pass")
            bad = "；".join(f"{x['label_zh']} {_range(g, x)}（{x['n']} 次）" for x in by_key[g["key"]]["groups"] if x["expected"] == "fail")
            out.append(f"- 仿真实测，应该达标的：{good}")
            if bad:
                out.append(f"- 仿真实测，应该不达标的：{bad}")
        out.append("")
    calib, tcp = cfg.gate("calib"), cfg.gate("tcp")
    out += [
        "## 为什么标定要做两项检查", "",
        "棋盘格只能发现相机和定位模块之间的松动。整个相机舱一起被撞歪时，两者的相对位置没变，棋盘格误差照样很小，只有指尖对点能发现。", "",
        "| 设备状态 | 棋盘格误差 | 指尖对点误差 |", "|---|---|---|",
    ]
    out += [f"| {d['label_zh']} | {_range(calib, d['calib_reproj_px'])} | {_range(tcp, d['tcp_touch_mm'])} |" for d in ev["device_checks"]]
    pod, n = ev["pod_offset"], ev["pod_offset"][0]["n"]
    old = _load("outputs", "replay_results.json")
    old_fail = min(mm for mm, ok in zip(old["sweep"]["trans_mm"], old["sweep"]["peg_trans_ok"]) if not ok)
    old_bias = next(r["target_error_mm"] for r in old["replays"]["peg_in_hole"] if r["cond_id"] == "calibrated")
    top = max(r["offset_mm"] for r in pod)
    cell = lambda v, unit: f"{v:g} {unit}" if v is not None else f"{top} {unit} 时仍全部成功"  # noqa: E731
    out += [
        "", "## 指尖偏多少，任务才会失败", "",
        f"两条录制、正反两个方向，按不同的相机舱偏差回放，每一档共 {n} 次。宽松的任务能把标定问题盖住很久，所以不能靠“任务成功了”来判断设备是好的。", "",
        "| 任务 | 单边间隙 | 平移时，开始有失败 | 倾斜时，开始有失败 |", "|---|---|---|---|",
    ]
    out += [f"| {TASKS[t]['name_zh']} | {TASKS[t]['clearance_mm']:g} mm | {cell(first_failure(pod, 'offset_mm', task_id=t, kind='shift'), 'mm')} | {cell(first_failure(pod, 'offset_mm', task_id=t, kind='tilt'), 'mm')} |" for t in EVIDENCE_TASKS]
    lag = ev["clock_lag"]
    levels = sorted({r["lag_ms"] for r in lag["rows"]})
    safe = max(x for x in levels if x < first_failure(lag["rows"], "lag_ms"))
    out += [
        "", "开始失败的偏差和间隙并不相等，有的大，有的小，所以不能拿间隙当容差，要实测。偏差按指尖处计算，测试档位是 " + "、".join(str(x) for x in sorted({r["offset_mm"] for r in pod})) + " mm。", "",
        f"标定实验（`outputs/replay_results.json`）是另外一条录制，只测了一个方向，插孔在偏 {old_fail:g} mm 时就失败。那条录制在标定准确时落点已经偏了 {old_bias:g} mm，所以余量更小。", "",
        "## 时钟差多少，任务才会失败", "",
        f"时差的估算误差最大 {lag['max_error_ms']} ms。慢速抓放对时差不敏感：每一档回放 {lag['rows'][0]['n']} 次，{safe:g} ms 以内四个任务全部成功。所以时差必须单独测，不能靠回放结果发现。", "",
        "| 任务 | 开始有失败 | 全部失败 |", "|---|---|---|",
    ]
    out += [f"| {TASKS[t]['name_zh']} | {first_failure(lag['rows'], 'lag_ms', task_id=t):g} ms | {_never_passes(lag['rows'], 'lag_ms', task_id=t):g} ms |" for t in EVIDENCE_TASKS]
    out += [
        "", "测试档位是 " + "、".join(f"{x:g}" for x in levels) + " ms。", "",
        "## 这些指标查不出什么", "",
        f"- 手抖 4 mm 时抖动指标只有 {ev['shake_4mm']['min']}–{ev['shake_4mm']['max']} m/s³，和快速搬运混在一起，不会被拦下。",
        "- 手的水平移动范围不到 60 mm 时算不出镜头遮挡，会转人工复核。",
        "- 仿真里没有反光、运动模糊、镜头脏污、软体物体和指垫磨损，真机上这些都会影响指标。", "",
        "## 重新计算", "", "```powershell", "python scripts\\run_all.py evidence docs", "```", "",
        "这条命令会重跑全部对照实验。只要有一个门槛分不开正常和异常的录制，它就会报错退出。", "",
        *capture_metrics_md(),
    ]
    return "\n".join(out)


def _duration(s: float) -> str:
    """Same wording as duration() in web/js/core/format.js."""
    if s < 59.95:
        return f"{s:.1f} 秒"
    whole = int(s + 0.5)
    return f"{whole // 60} 分 {whole % 60:02d} 秒"


def results_md() -> str:
    """What the two pilot batches add up to, before anybody has reviewed or repaired anything."""
    orders = _load("configs", "delivery_orders.json")["orders"]
    out = ["| 批次 | 原始时长 | 数据合格时长 | 工单 |", "|---|---|---|---|"]
    share: dict[str, list[str]] = {o["order_id"]: [] for o in orders}
    for f in OUT_FILES.values():
        b = _load("outputs", f)
        total = sum(s["duration_s"] for s in b["samples"])
        good = [s["duration_s"] for s in b["samples"] if s["verdict"]["technical"]["status"] == "pass"]
        causes = "；".join("原因不明，待人工复核" if a["type"] == "review" else "、".join(dict.fromkeys(x["category_zh"] for x in a["findings"])) for a in b["alerts"])
        out.append(f"| {b['batch_name_zh']}，{len(b['samples'])} 条 | {_duration(total)} | {len(good)} 条，{_duration(sum(good))}，占 {sum(good) / total:.1%} | {len(b['alerts'])} 张：{causes} |")
        for o in orders:
            ok = [s["duration_s"] for s in b["samples"] if s["verdict"]["delivery"][o["order_id"]]["status"] == "eligible"]
            share[o["order_id"]].append(f"{len(ok)} 条，{_duration(sum(ok))}" if ok else "0 条")
    out += ["", "同样两批数据，换一个订单，能交付的部分就不同：", "", "| 客户订单（虚构） | 只收什么 | 第一批可交付 | 第二批可交付 |", "|---|---|---|---|"]
    out += [f"| {o['name_zh']} | {'、'.join(BEHAVIOR_ZH[x] for x in o['behaviors'])} | {' | '.join(share[o['order_id']])} |" for o in orders]
    return "\n".join(out) + "\n"


def readme_md(text: str) -> str:
    return fill(fill(text, "results", results_md()), "plans", plans_md())


def designer_md(text: str) -> str:
    return fill(text, "plans", plans_table_md())


def main() -> int:
    OUT.write_text(metrics_md(), encoding="utf-8", newline="\n")
    README.write_text(readme_md(README.read_text(encoding="utf-8")), encoding="utf-8", newline="\n")
    DESIGNER.write_text(designer_md(DESIGNER.read_text(encoding="utf-8")), encoding="utf-8", newline="\n")
    print("Wrote docs/METRICS.md and the result tables in README.md and docs/modules/capture-designer.md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
