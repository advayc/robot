"""Verify measured hand-material exploration without promoting a volley policy."""
import hashlib
import json
from pathlib import Path

DIR = Path(__file__).resolve().parents[1] / "reports/volleyball/arm-balance"

def checked(name, sha):
    blob = (DIR / name).read_bytes()
    assert hashlib.sha256(blob).hexdigest() == sha
    return blob

def rows(name, sha):
    return [json.loads(line) for line in checked(name, sha).splitlines() if line.startswith(b"{")]

def test_actual_upward_tap_holds_negative_results():
    summary = json.loads(checked("summary.json", "a801e59675e620dee5620888aaa02cfec9d4453f42cb85a4c93c5a829d27cf4b"))
    runs = rows("dex_material_holdout.jsonl", "b0edc71b1ad543828689a27e3ada45200a1bc8ceeda1468a8f870184b4189eca")
    heldout = [r for r in runs if r["index"] > 0]
    assert len(heldout) == summary["count"] == 16
    assert sum(r["activeGate"] for r in heldout) == 16
    assert sum(r["fixedGate"] for r in heldout) == 15
    assert all(r[m]["recovered"] and r[m]["valid"] for r in heldout for m in ("active", "fixed"))
    assert summary["medianApexGainM"]["active"] > summary["medianApexGainM"]["fixed"]
    second = rows("dex_second_release.jsonl", "15ec47baf9f392e7f2564088605bf90acdd0c8c9b7f4ccf1a401ba5d829133cd")
    assert len(second) == 48 == summary["secondBeforeFloorTrials"]
    assert all(len(r["episodes"]) < 2 or r["episodes"][1]["first"] >= r["contacts"].get("floor", float("inf")) for r in second)
    assert summary["secondBeforeFloorSuccesses"] == 0
    for name, sha in (
        ("dex_vertical.jsonl", "11b46b01a0596cd1e32c6827d98e0344370b2f8516778be5ad73caa70167f851"),
        ("dex_vertical_fade.jsonl", "d7719fe90442eb085dca2892755cc2f52c155eb57add4624e83b236ba86e0eb3"),
    ):
        trials = rows(name, sha)
        assert len(trials) == 30 and all(not row["recovered"] for row in trials)

def test_stricter_first_tap_and_audited_second_tap():
    directory = DIR.parent / "two-upward-taps"
    def raw(name, digest):
        data = (directory / name).read_bytes()
        assert hashlib.sha256(data).hexdigest() == digest
        return data
    summary = json.loads(raw("summary.json", "f8a17649132eea87e1aed570e24ebbd885a9ee1d8f8c39473940f77c3adaaf97"))
    first = [json.loads(line) for line in raw("dex_vertical_holdout.jsonl", "3a52ea4f5d9622cef643231be289adece4531b4b40b85bce956f91644dcd97da").splitlines() if line.startswith(b"{")]
    first = [r for r in first if r["index"] > 0]
    assert len(first) == 16
    assert sum(r["activeGate"] for r in first) == summary["strongUpwardTap"]["active"] == 15
    assert sum(r["fixedGate"] for r in first) == summary["strongUpwardTap"]["fixed"] == 0
    assert all(r[m]["recovered"] for r in first for m in ("active","fixed"))
    audited = json.loads(raw("dex_two_holdout_audited.json", "b06f68a79d7494258f4c4cd1acebdbd7225d5d75a05e6f5ed208d8209100cccc"))
    original = [json.loads(line) for line in raw("dex_two_holdout.jsonl", "801c7ced4c9ec82d725a9835cfab52891f6c57c85e1523fb25c70323d8d5ff91").splitlines() if line.startswith(b"{")]
    assert len(audited) == len(original) == 17
    for old,new in zip(original,audited):
        assert old["index"] == new["index"]
        assert old["activeGate"] == new["activeGate"] and old["fixedGate"] == new["fixedGate"]
        assert not new["strictActiveGate"] or new["activeGate"]
        assert not new["strictFixedGate"] or new["fixedGate"]
    heldout = audited[1:]
    assert sum(r["activeGate"] for r in heldout) == 9 and sum(r["fixedGate"] for r in heldout) == 2
    assert [r["index"] for r in heldout if r["strictActiveGate"]] == summary["twoTaps"]["strictActiveIds"]
    assert [r["index"] for r in heldout if r["strictFixedGate"]] == summary["twoTaps"]["strictFixedIds"]
    assert sum(r["strictActiveGate"] for r in heldout) == 5 and sum(r["strictFixedGate"] for r in heldout) == 2
