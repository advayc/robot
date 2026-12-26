"""Generate a synthetic stand-only model pair for browser integration tests.

This is NOT a policy trained or benchmarked by PPO. It is a deterministic
neutral-target ONNX fixture used solely to exercise loader/dispatch/physics.
Nothing from this script should be placed under public/model or reported as an RL result.
"""
import argparse
import hashlib
import json
from pathlib import Path

import mujoco as mj
import numpy as np
import onnx
from onnx import TensorProto, helper

parser = argparse.ArgumentParser()
parser.add_argument("destination", type=Path)
parser.add_argument("--qualified-fixture", action="store_true")
args = parser.parse_args()
dest = args.destination
dest.mkdir(parents=True, exist_ok=True)
src = Path("public/robots/biped.xml")
m = mj.MjModel.from_xml_path(str(src))
d = mj.MjData(m)
mj.mj_resetData(m, d)
for _ in range(90):
    mj.mj_step(m, d)
joint_ids = m.actuator_trnid[:, 0]
dim = 15 + 2 * m.nu
obs = helper.make_tensor_value_info("observation", TensorProto.FLOAT, [1, dim])
out = helper.make_tensor_value_info("controls", TensorProto.FLOAT, [1, m.nu])
# MatMul obs*0, then add neutral. Inputs really exist; all actions remain at rest.
graph = helper.make_graph(
    [
        helper.make_node("MatMul", ["observation", "zeros"], ["linear"]),
        helper.make_node("Add", ["linear", "neutral"], ["controls"]),
    ],
    "TEST_FIXTURE_NOT_TRAINED",
    [obs],
    [out],
    [
        onnx.numpy_helper.from_array(np.zeros((dim, m.nu), dtype=np.float32), name="zeros"),
        onnx.numpy_helper.from_array(d.ctrl.astype(np.float32), name="neutral"),
    ],
)
model = helper.make_model(graph, opset_imports=[helper.make_operatorsetid("", 13)])
model.ir_version = 8
onnx.checker.check_model(model)
policy = dest / "fixture.onnx"
onnx.save(model, policy)
manifest = {
    "schemaVersion": 1,
    "kind": "robot-locomotion-policy",
    "robot": "biped",
    "modelSha256": hashlib.sha256(src.read_bytes()).hexdigest(),
    "onnxSha256": hashlib.sha256(policy.read_bytes()).hexdigest(),
    "modelFile": policy.name,
    "nq": m.nq,
    "nv": m.nv,
    "nu": m.nu,
    "jointNames": [mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT, int(j)) for j in joint_ids],
    "qposIndices": m.jnt_qposadr[joint_ids].tolist(),
    "dofIndices": m.jnt_dofadr[joint_ids].tolist(),
    "neutralHeight": float(d.qpos[2]),
    "neutralControls": d.ctrl.tolist(),
    "actionScales": [0.5] * m.nu,
    "controlMin": m.actuator_ctrlrange[:, 0].tolist(),
    "controlMax": m.actuator_ctrlrange[:, 1].tolist(),
    "controlIntervalSteps": 8,
    "timestep": m.opt.timestep,
    "period": 0.67,
    "speedScale": 0.1,
    "observationSize": dim,
    "inputName": "observation",
    "outputName": "controls",
    "commandLimits": [0.1, 0.0, 0.0],
    "recommendedCommand": [0, 0, 0],
    "supportedSkills": ["stand"] if args.qualified_fixture else [],
    "validation": {
        "qualified": args.qualified_fixture,
        "episodes": 1 if args.qualified_fixture else 0,
        "summary": "Synthetic stand-only fixture for testing UI gates; not trained, not a locomotion benchmark.",
    },
}
(dest / "fixture.json").write_text(json.dumps(manifest, indent=2) + "\n")
