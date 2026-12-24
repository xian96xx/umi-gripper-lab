"""Root-cause attribution from metrics and group statistics.

Device, operator, task, scene and processing-version values are used only as grouping
keys. No identifier is ever compared with a literal, so renaming everything must give
the same answer (``tests/test_attribution.py`` checks that).

Two kinds of evidence:

* A metric that points straight at a subsystem (frozen encoder, clock offset, touch-off
  error, lost frames, dark image). Grouping only decides *which* device / version / scene.
* A behavioural symptom (failed task, shaky motion, blocked lens, unexplained replay
  mismatch). It could come from the task, the scene, the device or the person, so a group
  is named only if its excess survives stratifying by each of the other factors.
  Anything left over is "insufficient evidence" and goes to a human.
"""
from __future__ import annotations

import json
import math
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from statistics import median

from scipy.stats import hypergeom

from ..paths import ROOT
from . import gates as G

RULES_PATH = ROOT / "configs" / "attribution.json"

CATEGORY_ZH = OrderedDict([
    ("data_processing", "数据处理异常"),
    ("encoder", "编码器异常"),
    ("firmware_sync", "固件及同步异常"),
    ("device_calibration", "设备标定异常"),
    ("scene_environment", "场景环境异常"),
    ("task_design", "任务设计异常"),
    ("operator", "采集员操作异常"),
    ("insufficient_evidence", "证据不足，待人工复核"),
])
FACTOR_KEY = {"device": "device_id", "operator": "operator_id", "task": "task_id", "scene": "scene_id", "processing": "processing_version"}
FACTOR_ZH = {"device": "设备", "operator": "采集员", "task": "任务", "scene": "场景", "processing": "处理版本"}
SYMPTOM_ZH = {"outcome": "任务失败", "vision": "镜头遮挡", "smoothness": "动作抖动", "replay": "回放不一致", "replay_dev": "回放落点偏差"}

# Upstream first: a fault earlier in the chain explains symptoms later in the chain.
DIRECT_RULES = (
    {"category": "data_processing", "gates": ("processing",), "factors": ("processing", "device")},
    {"category": "encoder", "gates": ("encoder",), "factors": ("device",)},
    {"category": "firmware_sync", "gates": ("sync",), "factors": ("device", "processing")},
    {"category": "device_calibration", "gates": ("calib", "tcp"), "factors": ("device",)},
    {"category": "scene_environment", "gates": ("light",), "factors": ("scene", "device")},
)
FACTOR_CATEGORY = {"task": "task_design", "scene": "scene_environment", "device": "device_calibration", "operator": "operator"}


@lru_cache(maxsize=1)
def load_rules() -> dict:
    return json.loads(Path(RULES_PATH).read_text(encoding="utf-8"))


def _groups(samples: list[dict], factor: str) -> "OrderedDict[str, list[dict]]":
    out: OrderedDict[str, list[dict]] = OrderedDict()
    for s in samples:
        out.setdefault(s[FACTOR_KEY[factor]], []).append(s)
    return out


def _distinct(samples: list[dict], factor: str) -> int:
    return len({s[FACTOR_KEY[factor]] for s in samples})


def stratified_p(pool: list[dict], failing: set[str], group: set[str], stratum_key: str | None) -> float:
    """Exact one-sided test: could chance put this many failures into the group?

    Within each stratum (for example within each task) failures are reshuffled over the
    samples. The null distribution of the group's total is the convolution of the
    per-stratum hypergeometric distributions. A group that is the only one in a stratum
    contributes nothing, so confounded evidence yields p = 1.
    """
    strata: OrderedDict[object, list[dict]] = OrderedDict()
    for s in pool:
        strata.setdefault(s[stratum_key] if stratum_key else None, []).append(s)
    dist, observed = [1.0], 0
    for rows in strata.values():
        n_all = len(rows)
        n_fail = sum(s["sample_id"] in failing for s in rows)
        n_grp = sum(s["sample_id"] in group for s in rows)
        observed += sum(s["sample_id"] in failing and s["sample_id"] in group for s in rows)
        pmf = [float(hypergeom.pmf(k, n_all, n_fail, n_grp)) for k in range(min(n_fail, n_grp) + 1)]
        new = [0.0] * (len(dist) + len(pmf) - 1)
        for i, a in enumerate(dist):
            for j, b in enumerate(pmf):
                new[i + j] += a * b
        dist = new
    return min(1.0, sum(dist[observed:]))


def _confidence(parts: dict[str, float], rules: dict) -> dict:
    w, lv = rules["confidence"]["weights"], rules["confidence"]["levels"]
    score = sum(w[k] * max(0.0, min(1.0, v)) for k, v in parts.items())
    level = "high" if score >= lv["high"] else "medium" if score >= lv["medium"] else "low"
    return {
        "score": round(score, 2), "level": level, "level_zh": {"high": "高", "medium": "中", "low": "低"}[level],
        "parts": {k: round(max(0.0, min(1.0, v)), 2) for k, v in parts.items()}, "origin": "Estimated",
    }


def _p_text(p: float) -> str:
    return "p<0.001" if p < 0.001 else f"p={p:.3f}"


def _range_text(gate: dict, values: list[float]) -> str:
    lo, hi = min(values), max(values)
    if G.value_text(gate, lo) == G.value_text(gate, hi):
        return G.value_text(gate, median(values))
    return f"{G.value_text(gate, lo)} ～ {G.value_text(gate, hi)}"


def _failed(s: dict, keys) -> bool:
    return any(s["checks"][k]["status"] == G.FAIL for k in keys)


def _evaluable(s: dict, keys) -> bool:
    return any(s["checks"][k]["status"] in (G.PASS, G.FAIL) for k in keys)


# ---------------------------------------------------------------------------
# Direct measurements
# ---------------------------------------------------------------------------
def _direct_findings(samples: list[dict], cfg: G.GateConfig, rules: dict) -> list[dict]:
    findings = []
    for rule in DIRECT_RULES:
        keys = rule["gates"]
        left = [s for s in samples if _failed(s, keys)]
        pool = [s for s in samples if _evaluable(s, keys)]
        while left:
            left_ids = {s["sample_id"] for s in left}
            best = None
            for order, factor in enumerate(rule["factors"]):
                for gid, rows in _groups(pool, factor).items():
                    hit = [s for s in rows if s["sample_id"] in left_ids]
                    if not hit:
                        continue
                    others = [s for s in pool if s[FACTOR_KEY[factor]] != gid]
                    rate = len(hit) / len(rows)
                    out_rate = sum(s["sample_id"] in left_ids for s in others) / len(others) if others else 0.0
                    # A factor with a single level cannot separate anything from anything.
                    informative = 1 if others else 0
                    key = (informative, round(rate - out_rate, 6), len(hit), -order)
                    if best is None or key > best[0]:
                        best = (key, factor, gid, hit, rows, others, rate, out_rate)
            _, factor, gid, hit, rows, others, rate, out_rate = best
            category = rule["category"]
            if category == "firmware_sync" and factor == "processing":
                category = "data_processing"
            if category == "scene_environment" and factor == "device":
                category = "insufficient_evidence"
            findings.append(_direct_finding(category, factor, gid, keys, hit, rows, others, rate, out_rate, cfg, rules))
            hit_ids = {s["sample_id"] for s in hit}
            left = [s for s in left if s["sample_id"] not in hit_ids]
            pool = [s for s in pool if s["sample_id"] not in hit_ids]
    return findings


def _direct_finding(category, factor, gid, keys, hit, rows, others, rate, out_rate, cfg, rules) -> dict:
    evidence, margins, bad_keys = [], [], []
    for k in keys:
        gate = cfg.gate(k)
        bad = [s["checks"][k]["raw"] for s in hit if s["checks"][k]["status"] == G.FAIL]
        ok = [s["checks"][k]["raw"] for s in hit if s["checks"][k]["status"] == G.PASS]
        if bad:
            bad_keys.append(k)
            margins += [G.margin_ratio(gate, v) for v in bad]
            evidence.append({"kind": "measurement", "gate": k, "text_zh": f"{gate['label_zh']}实测 {_range_text(gate, bad)}，门槛 {G.limit_text(gate)}"})
        elif ok:
            evidence.append({"kind": "exclusion", "gate": k, "text_zh": f"{gate['label_zh']} {_range_text(gate, ok)}，正常"})
    diagnosis = None
    if category == "device_calibration":
        diagnosis = {
            ("tcp",): "棋盘格正常而指尖对点超限：相机和定位模块之间没动，是整个相机舱相对夹爪移位了",
            ("calib",): "指尖对点正常而棋盘格超限：是相机相对定位模块松动了",
        }.get(tuple(bad_keys), "两项都超限：相机舱和相机固定都需要检查")
    evidence.sort(key=lambda e: e["kind"] != "measurement")
    if diagnosis:
        evidence.append({"kind": "inference", "text_zh": diagnosis})
    n_op, n_task, n_dev = _distinct(hit, "operator"), _distinct(hit, "task"), _distinct(hit, "device")
    cover = f"涉及 {n_op} 名采集员、{n_task} 个任务" + (f"、{n_dev} 台设备" if factor != "device" else "")
    evidence.append({"kind": "coverage", "text_zh": f"该{FACTOR_ZH[factor]}能算出该指标的 {len(rows)} 条里有 {len(hit)} 条超限，{cover}"})
    if others:
        n_bad = round(out_rate * len(others))
        evidence.append({"kind": "contrast", "text_zh": f"其他{FACTOR_ZH[factor]}的 {len(others)} 条里有 {n_bad} 条超限"})
    parts = {
        "strength": math.log2(max(1.0, median(margins))) / 2.0,
        "consistency": rate,
        "contrast": (1.0 - out_rate) if others else 0.0,
        "samples": len(rows) / (len(rows) + 2.0),
        "coverage": 1.0 if max(n_op, n_task) >= 2 else 0.5,
    }
    return {
        "category": category, "category_zh": CATEGORY_ZH[category], "target_kind": factor, "target_id": gid,
        "symptoms": bad_keys, "sample_ids": [s["sample_id"] for s in hit], "evidence": evidence,
        "p_value": None, "confidence": _confidence(parts, rules) if category != "insufficient_evidence" else _no_confidence(),
    }


def _no_confidence() -> dict:
    return {"score": None, "level": "insufficient", "level_zh": "不足", "parts": {}, "origin": "Estimated"}


# ---------------------------------------------------------------------------
# Behavioural symptoms
# ---------------------------------------------------------------------------
def behaviour_symptoms(s: dict, directly_explained: bool) -> list[str]:
    out = []
    if s["outcome"] in ("failure", "partial") and s.get("intent", "standard") == "standard":
        out.append("outcome")            # planned failure / exploration takes are not anomalies
    out += [k for k in ("vision", "smoothness") if s["checks"][k]["status"] == G.FAIL]
    if not directly_explained:
        out += [k for k in ("replay", "replay_dev") if s["checks"][k]["status"] == G.FAIL]
    return out


def _behaviour_findings(samples: list[dict], explained: set[str], rules: dict) -> tuple[list[dict], list[dict]]:
    symptoms = {s["sample_id"]: behaviour_symptoms(s, s["sample_id"] in explained) for s in samples}
    # An unexplained replay mismatch says nothing about how the person moved.
    personal = {i: [x for x in xs if not x.startswith("replay")] for i, xs in symptoms.items()}
    pool, findings, tried = list(samples), [], []
    while True:
        best, tried = None, []
        for order, factor in enumerate(("task", "scene", "device", "operator")):
            sym = personal if factor == "operator" else symptoms
            failing = {i for i, xs in sym.items() if xs}
            for gid, rows in _groups(pool, factor).items():
                hit = [s for s in rows if s["sample_id"] in failing]
                if not hit:
                    continue
                res = _test_group(factor, gid, rows, hit, pool, failing, rules)
                tried.append(res)
                if res["qualified"] and (best is None or (res["p"], order) < (best["p"], best["order"])):
                    best = {**res, "order": order, "sym": sym}
        if best is None:
            break
        findings.append(_group_finding(best, pool, rules))
        gone = {s["sample_id"] for s in best["rows"]}
        pool = [s for s in pool if s["sample_id"] not in gone]
    covered = {i for f in findings for i in f["sample_ids"]}
    left = [s for s in samples if symptoms[s["sample_id"]] and s["sample_id"] not in covered]
    leftovers = []
    for s in left:
        why = {}
        for r in tried:
            if s["sample_id"] in {h["sample_id"] for h in r["hit"]} and r["missing"]:
                why[r["factor"]] = r
        leftovers.append({"sample": s, "symptoms": symptoms[s["sample_id"]], "why": why})
    return findings, leftovers


def _test_group(factor, gid, rows, hit, pool, failing, rules) -> dict:
    cfg = rules["rules"][factor]
    group = {s["sample_id"] for s in rows}
    others = [s for s in pool if s["sample_id"] not in group]
    missing = []
    if len(rows) < cfg["min_n"]:
        missing.append(f"只有 {len(rows)} 条样本，至少要 {cfg['min_n']} 条才能下结论")
    if len(hit) < cfg["min_fail"]:
        missing.append(f"异常只有 {len(hit)} 条，至少要 {cfg['min_fail']} 条")
    for key, need in cfg.get("min_cover", {}).items():
        have = len({s[key] for s in hit})
        name = next(f for f, k in FACTOR_KEY.items() if k == key)
        if have < need:
            missing.append(f"异常只覆盖 {have} 个{FACTOR_ZH[name]}，至少要 {need} 个")
    controls = others
    if "min_control_n" in cfg:
        # Fair comparison for a person: colleagues on the same device or on the same task.
        devs, tasks = {s["device_id"] for s in rows}, {s["task_id"] for s in rows}
        controls = [s for s in others if s["device_id"] in devs or s["task_id"] in tasks]
        if len(controls) < cfg["min_control_n"]:
            missing.append(f"同设备或同任务的其他人只有 {len(controls)} 条，缺少对照")
    ps = {"总体": stratified_p(pool, failing, group, None)}
    for other in ("task", "scene", "device", "operator"):
        if other != factor and _distinct(pool, other) > 1:
            ps[FACTOR_ZH[other]] = stratified_p(pool, failing, group, FACTOR_KEY[other])
    p = max(ps.values())
    if p > rules["alpha"] and not missing:
        worst = max(ps, key=ps.get)
        missing.append(f"按{worst}分开比较后差异不显著（p={p:.2f}）" if worst != "总体" else f"差异不显著（p={p:.2f}）")
    return {"factor": factor, "gid": gid, "rows": rows, "hit": hit, "others": others, "controls": controls,
            "p": p, "ps": ps, "missing": missing, "qualified": not missing and p <= rules["alpha"], "failing": failing}


def _group_finding(b: dict, pool: list[dict], rules: dict) -> dict:
    factor, rows, hit, controls = b["factor"], b["rows"], b["hit"], b["controls"]
    failing = b["failing"]
    counts: OrderedDict[str, int] = OrderedDict()
    for s in hit:
        for x in b["sym"][s["sample_id"]]:
            counts[x] = counts.get(x, 0) + 1
    c_bad = sum(s["sample_id"] in failing for s in controls)
    c_rate = c_bad / len(controls) if controls else 0.0
    evidence = [
        {"kind": "measurement", "text_zh": f"{len(rows)} 条里 {len(hit)} 条异常：" + "、".join(f"{SYMPTOM_ZH[k]} {n} 条" for k, n in counts.items())},
        {"kind": "coverage", "text_zh": f"异常分布在 {_distinct(hit, 'operator')} 名采集员、{_distinct(hit, 'device')} 台设备、{_distinct(hit, 'task')} 个任务上"},
        {"kind": "contrast", "text_zh": (f"同设备或同任务的其他采集员" if factor == "operator" else f"其他{FACTOR_ZH[factor]}") + f" {len(controls)} 条里 {c_bad} 条异常"},
        {"kind": "statistics", "text_zh": "精确检验 " + "，".join(f"{'总体' if k == '总体' else '按' + k + '分层'} {_p_text(v)}" for k, v in b["ps"].items()) + f"，全部 ≤ {rules['alpha']}"},
    ]
    if factor == "operator":
        same_dev = [s for s in b["others"] if s["device_id"] in {x["device_id"] for x in rows}]
        if same_dev:
            bad = sum(s["sample_id"] in failing for s in same_dev)
            evidence.append({"kind": "exclusion", "text_zh": f"同一批设备在其他采集员手里 {len(same_dev)} 条里 {bad} 条异常，设备原因可以排除"})
    others_rate = c_rate
    parts = {
        "strength": -math.log10(max(b["p"], 1e-6)) / 3.0,
        "consistency": len(hit) / len(rows),
        "contrast": 1.0 - others_rate,
        "samples": len(rows) / (len(rows) + 2.0),
        "coverage": 1.0 if max(_distinct(hit, f) for f in ("operator", "device", "task") if f != factor) >= 2 else 0.5,
    }
    category = FACTOR_CATEGORY[factor]
    return {
        "category": category, "category_zh": CATEGORY_ZH[category], "target_kind": factor, "target_id": b["gid"],
        "symptoms": list(counts), "sample_ids": [s["sample_id"] for s in hit], "evidence": evidence,
        "p_value": round(b["p"], 4), "confidence": _confidence(parts, rules),
    }


def _leftover_finding(leftovers: list[dict], rules: dict) -> dict:
    evidence, suggestions = [], []
    need = rules["rules"]["operator"]
    for it in leftovers:
        s = it["sample"]
        what = "、".join(SYMPTOM_ZH[x] for x in it["symptoms"])
        why = [f"看{FACTOR_ZH[f]}：{it['why'][f]['missing'][0]}" for f in ("operator", "task") if f in it["why"]]
        text = "；".join(why) or "其他检查都正常，找不到可以归到的一方"
        evidence.append({"kind": "missing", "sample_id": s["sample_id"], "text_zh": f"{s['sample_id']} {what}。{text}"})
        r = it["why"].get("operator")
        if r is not None:
            extra = max(need["min_n"] - len(r["rows"]), 0)
            lack = max(need["min_control_n"] - len(r["controls"]), 0)
            step = []
            if extra:
                step.append(f"让 {s['operator_id']} 在 {s['device_id']} 上再采 {extra} 条")
            if lack:
                step.append(f"另请一名采集员在 {s['device_id']} 上采同一任务 {lack} 条做对照")
            if not step:
                step.append(f"回看 {s['sample_id']}，由人判断是偶发失手还是设备、任务的问题")
            text = "，".join(step)
            if text not in suggestions:
                suggestions.append(text)
    return {
        "category": "insufficient_evidence", "category_zh": CATEGORY_ZH["insufficient_evidence"],
        "target_kind": "batch", "target_id": "UNRESOLVED",
        "symptoms": sorted({x for it in leftovers for x in it["symptoms"]}),
        "sample_ids": [it["sample"]["sample_id"] for it in leftovers], "evidence": evidence,
        "suggestions": suggestions, "p_value": None, "confidence": _no_confidence(),
    }


def attribute(samples: list[dict], cfg: G.GateConfig | None = None, rules: dict | None = None) -> dict:
    """samples need: sample_id, device_id, operator_id, task_id, scene_id, processing_version,
    checks (from ``gates.evaluate``), outcome, and optionally intent."""
    cfg, rules = cfg or G.default_gates(), rules or load_rules()
    findings = _direct_findings(samples, cfg, rules)
    explained = {i for f in findings for i in f["sample_ids"]}
    group_findings, leftovers = _behaviour_findings(samples, explained, rules)
    findings += group_findings
    if leftovers:
        findings.append(_leftover_finding(leftovers, rules))
    rank = {c: i for i, c in enumerate(CATEGORY_ZH)}
    by_sample: dict[str, list[str]] = {}
    for f in sorted(findings, key=lambda f: rank[f["category"]]):
        for i in f["sample_ids"]:
            cats = by_sample.setdefault(i, [])
            if f["category"] not in cats:
                cats.append(f["category"])
    return {"rules_version": rules["version"], "findings": findings, "by_sample": by_sample}
