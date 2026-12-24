"""The fictional ledger: reproducible, labelled Synthetic, and written in the order the page reads it."""
from __future__ import annotations

import json
import re

from umi_gripper_lab import sample_ledger as sl

STORED = json.loads(sl.OUT.read_text(encoding="utf-8"))
MODEL = (sl.ROOT / "web/js/dataset/model.js").read_text(encoding="utf-8")


def test_running_it_again_gives_the_stored_ledger():
    again = json.loads(json.dumps(sl.generate()))
    assert {k: v for k, v in again.items() if k != "rows"} == {k: v for k, v in STORED.items() if k != "rows"}
    assert len(again["rows"]) == len(STORED["rows"])
    for a, b in zip(again["rows"], STORED["rows"]):
        for x, y in zip(a, b, strict=True):
            assert x == y if isinstance(y, int) and isinstance(x, int) else abs(x - y) <= 0.11, (a, b)      # rounding may differ between processors


def test_it_is_labelled_as_fictional():
    assert STORED["origin"] == "Synthetic" and "不是采集记录" in STORED["note_zh"]
    rules = json.loads(sl.RULES.read_text(encoding="utf-8"))
    for order in rules["orders"]:
        assert "虚构" in order["customer"], order["order_id"]
    assert "虚构" in rules["project"]["name"]


def test_every_row_is_possible():
    col = {name: i for i, name in enumerate(STORED["columns"])}
    assert STORED["columns"] == sl.COLUMNS
    everything = (1 << len(sl.MODALITIES)) - 1
    for r in STORED["rows"]:
        assert len(r) == len(sl.COLUMNS)
        assert 0 <= r[col["processed_s"]] <= r[col["raw_s"]]
        assert 0 <= r[col["labelled_pct"]] <= 100
        assert r[col["ok"]] & r[col["faulty"]] == 0 and (r[col["ok"]] | r[col["faulty"]]) <= everything                # a modality is usable or not, never both
        assert (r[col["technical"]] == sl.TECHNICAL.index("fail")) == bool(r[col["reason"]])                          # only a failed check has a reason
        assert r[col["recoveries"]] <= r[col["failures"]]
        assert 0 <= r[col["task"]] < len(STORED["tasks"]) and 0 <= r[col["location"]] < len(STORED["locations"])


def test_the_page_reads_the_columns_in_the_same_order():
    block = MODEL[MODEL.index("const MODALITIES"):MODEL.index("const zh")]
    assert re.findall(r'id: "(\w+)"', block) == sl.MODALITIES
    table = MODEL[MODEL.index("const OF_CAPTURE"):]
    table = table[:table.index("};")]
    on_page = {k: re.findall(r'"(\w+)"', v) for k, v in re.findall(r"(\w+): \[([^\]]*)\]", table)}
    assert on_page == {k.lower(): v for k, v in sl.OF_CAPTURE.items()}
    for name in ("TECHNICAL", "OUTCOMES", "BEHAVIORS"):
        found = re.search(rf"\b{name} = \[([^\]]*)\]", MODEL)
        if found:
            assert re.findall(r'"(\w+)"', found.group(1)) == getattr(sl, name), name
