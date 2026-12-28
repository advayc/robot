import json
import pytest
from training.humanoid_sports.g1_basketball import POLICY,run
from training.humanoid_sports.g1_learn import candidate,contexts,compare,reward
from training.humanoid_sports.g1_basketball_warp import WarpHumanoid


def test_candidate_changes_only_throw_trajectory_and_preserves_default():
    source=POLICY.read_bytes()
    base=json.loads(source)
    c=candidate(base,[-1.75,1.85,.46])
    assert base == json.loads(source)
    assert base["controller"]["swingSeconds"]==.45
    assert c["controller"]["swingSeconds"]==.46
    for off in (15,22):
        assert c["controller"]["swingCtrl"][off]==-1.75
        assert c["controller"]["swingCtrl"][off+3]==1.85
    assert c["initial"]==base["initial"]
    assert c["scoreGate"]==base["scoreGate"]
    assert POLICY.read_bytes()==source
    with pytest.raises(ValueError):
        candidate(base,[-4.,1.8,.45])


def test_independent_reset_contexts_and_backend_comparison():
    assert contexts(17,4)==contexts(17,4)
    assert contexts(17,4)!=contexts(18,4)
    base=json.loads(POLICY.read_text())
    rows=[run(base,**x) for x in contexts(17,2)]
    agreement=compare(rows,rows)
    assert agreement["scoredAgreement"]==2
    assert agreement["recoveredAgreement"]==2
    assert agreement["maxFinalRootHeightDeltaM"]==0.
    altered = [dict(r) for r in rows]
    altered[0]["scored"] = not rows[0]["scored"]
    altered[0]["finalRootHeightM"] += 0.125
    changed = compare(rows, altered)
    assert changed["scoredAgreement"] == 1
    assert changed["scoreDisagreementIndices"] == [0]
    assert changed["maxFinalRootHeightDeltaM"] == pytest.approx(0.125)
    altered[0]["resetBallDx"] += 1.
    with pytest.raises(ValueError):
        compare(rows,altered)


def test_objective_requires_both_score_and_recovery():
    nominal=run(json.loads(POLICY.read_text()))
    assert nominal["scored"] and nominal["recovered"]
    assert reward(nominal)>reward({**nominal,"recovered":False})
    assert reward(nominal)>reward({**nominal,"scored":False})
    assert reward({**nominal,"valid":False})==-6.


def test_invalid_cuda_world_budget():
    with pytest.raises(ValueError):
        WarpHumanoid(0)


def test_cuda_nominal_and_negative_if_gpu_available():
    try:
        import torch
        import warp as wp
        import mujoco_warp
    except ImportError:
        pytest.skip("CUDA PyTorch/Warp dependencies are not installed")
    if not torch.cuda.is_available() or not wp.is_cuda_available():
        pytest.skip("No NVIDIA CUDA GPU; no fallback")
    base=json.loads(POLICY.read_text())
    negative=json.loads(POLICY.read_text())
    negative["controller"]["swingCtrl"]=negative["initial"]["ctrl"]
    env=WarpHumanoid()
    assert env.metadata["backend"]=="cuda-mujoco-warp"
    nominal,miss=env.batch([(base,{}),(negative,{})])
    assert nominal["valid"] and nominal["bothHands"] and nominal["scored"] and nominal["recovered"]
    assert miss["valid"] and not miss["scored"]


def test_recorded_experimental_holdout_evidence():
    from pathlib import Path
    root=Path(__file__).resolve().parents[1]
    report=json.loads((root/"reports/humanoid-sports/g1-cem-report.json").read_text())
    exported=json.loads((root/"reports/humanoid-sports/g1-cem-candidate.json").read_text())
    assert report["defaultControllerChanged"] is False
    assert report["training"]["totalRollouts"]==136
    assert report["training"]["trainSeed"]!=report["cpuHoldout"]["seed"]
    assert report["training"]["validationSeed"]!=report["cpuHoldout"]["seed"]
    assert exported["params"]==report["exportedParams"]
    assert exported["controllerContract"] == candidate(json.loads(POLICY.read_text()), exported["params"])
    holdout=report["cpuHoldout"]
    assert holdout["baseline"]["scoreAndRecover"]==9
    assert holdout["candidate"]["scoreAndRecover"]==11
    assert holdout["baseline"]["recovered"]==holdout["candidate"]["recovered"]==12
    # Replay the preserved miss and success using the exact serialized policy.
    for scored in (False,True):
        case=next(x for x in holdout["candidate"]["cases"] if x["scored"]==scored)
        replay=run(exported["controllerContract"],dx=case["resetBallDx"],dz=case["resetBallDz"],
                   swing_delta=case["swingDurationDelta"])
        # Solver rounding varies by CPU. Keep inputs, timestamps, decisions and contact events exact.
        expected = {k: v for k, v in case.items() if k != "reward"}
        for key, tolerance in {
            "peakHandNormalForceN": 1e-5, "peakBallHeightM": 1e-8,
            "minimumRootHeightM": 1e-10, "finalRootHeightM": 1e-10,
            "maximumRootTiltRad": 1e-9, "finalRootTiltRad": 1e-9, "finalRootSpeed": 1e-9,
        }.items():
            expected[key] = pytest.approx(expected[key], abs=tolerance)
        crossing = expected["crossing"].copy()
        crossing["xy"] = pytest.approx(crossing["xy"], abs=1e-7)
        crossing["offsetM"] = pytest.approx(crossing["offsetM"], abs=1e-8)
        expected["crossing"] = crossing
        assert replay == expected
