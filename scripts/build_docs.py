"""Write docs/METRICS.md and the result tables in README.md from configs/ and outputs/, so the text
cannot drift from the code.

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
BLOCK = re.compile(r"(?<=<!-- results:start -->\n).*?(?=<!-- results:end -->)", re.S)


def _load(*parts: str) -> dict:
    return json.loads(ROOT.joinpath(*parts).read_text(encoding="utf-8"))


def _range(gate: dict, r: dict) -> str:
    lo, hi = G.value_text(gate, r["min"]), G.value_text(gate, r["max"])
    return lo if lo == hi else f"{lo} ～ {hi}"


def _never_passes(rows: list[dict], x: str, **where) -> float | None:
    mine = [r for r in rows if all(r[k] == v for k, v in where.items())]
    worst = max((r[x] for r in mine if r["success"] > 0), default=None)
    return min((r[x] for r in mine if worst is None or r[x] > worst), default=None)


def metrics_md() -> str:
    cfg, ev = G.load_gates(), _load("outputs", "gate_evidence.json")
    by_key = {g["key"]: g for g in ev["gates"]}
    out = [
        "# 指标说明", "",
        "这份文件由 `scripts/build_docs.py` 生成，内容来自 `configs/` 和 `outputs/gate_evidence.json`。要改文字，请改配置文件。", "",
        f"当前门槛版本：`{cfg.version}`。加号后面是门槛内容的哈希，任何门槛一改就会变；只改说明文字不会变。", "",
        "所有数字都来自仿真（Synthetic）。接入真机以后，门槛要用真实数据重新定。", "",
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
    if not BLOCK.search(text):
        raise SystemExit("README.md has lost its results:start / results:end markers")
    return BLOCK.sub(lambda _: results_md(), text)


def main() -> int:
    OUT.write_text(metrics_md(), encoding="utf-8", newline="\n")
    README.write_text(readme_md(README.read_text(encoding="utf-8")), encoding="utf-8", newline="\n")
    print("Wrote docs/METRICS.md and the result tables in README.md")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
