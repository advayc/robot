"""Build the offline, simulation-only Unitree Go2 embodiment lab from official Menagerie assets.

Uses the same pinned Menagerie revision and local mesh conversion as Spot/Panda.
The original torque-actuated joints are retained. The browser's simple PD pose
controller is a test stand, not an RL policy or manufacturer controller.
"""
import hashlib
import json
import shutil
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco as mj
import numpy as np
import trimesh

from menagerie import REV, compact, smooth, transform

BASE = Path(__file__).resolve().parents[1]
REPO = BASE / ".cache/sources/unitree-menagerie"
DEST = BASE / "public/embodiments"
FOLDER = "unitree_go2"


def source():
    if not REPO.exists():
        REPO.mkdir(parents=True)
        for args in (
            ["init", "-q"],
            ["remote", "add", "origin", "https://github.com/google-deepmind/mujoco_menagerie.git"],
            ["sparse-checkout", "set", FOLDER],
            ["fetch", "--depth=1", "--filter=blob:none", "origin", REV],
            ["checkout", "--detach", "FETCH_HEAD"],
        ):
            subprocess.run(["git", *args], cwd=REPO, check=True)
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=REPO, text=True).strip() != REV:
        raise RuntimeError("Unexpected Menagerie revision")


def visuals(model, path):
    """Export exact compiled visual meshes fused into local body coordinates."""
    palette = {
        "metal": "dce3e9",
        "gray": "aab5c2",
        "black": "24292f",
        "white": "f4f5f5",
    }
    groups = {}
    for g in np.flatnonzero(model.geom_group == 2):
        assert model.geom_type[g] == mj.mjtGeom.mjGEOM_MESH
        mi = model.geom_dataid[g]
        start = model.mesh_faceadr[mi]
        sl = slice(start, start + model.mesh_facenum[mi])
        faces = model.mesh_face[sl] + model.mesh_vertadr[mi]
        normals = model.mesh_facenormal[sl] + model.mesh_normaladr[mi]
        vs = transform(model, g, model.mesh_vert[faces.flatten()])
        ns = transform(model, g, model.mesh_normal[normals.flatten()], True)
        body = model.body(model.geom_bodyid[g]).name
        mat = model.material(model.geom_matid[g]).name
        groups.setdefault((body, mat), []).append(np.c_[vs, ns])
    scene = trimesh.Scene()
    for (body, mat), parts in groups.items():
        verts, inv = np.unique(smooth(np.concatenate(parts)).round(7), axis=0, return_inverse=True)
        mesh = trimesh.Trimesh(vertices=verts[:, :3], vertex_normals=verts[:, 3:], faces=inv.reshape(-1, 3), process=False)
        mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            name=mat, baseColorFactor=np.array([*bytes.fromhex(palette[mat]), 255], dtype=np.uint8),
            metallicFactor=0.18, roughnessFactor=0.42,
        ))
        scene.add_geometry(mesh, geom_name=body + "__" + mat, node_name=body + "__" + mat)
    path.write_bytes(trimesh.exchange.gltf.export_glb(scene, include_normals=True))
    return sorted({body for body, _ in groups})


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    source()
    DEST.mkdir(parents=True, exist_ok=True)
    src = REPO / FOLDER / "go2.xml"
    source_model = mj.MjModel.from_xml_path(str(src))
    glb = DEST / "go2.glb"
    rendered = visuals(source_model, glb)
    root = ET.parse(src).getroot()
    compact(root, source_model)
    root.find("option").attrib.update(timestep=".0025", integrator="implicitfast", iterations="25")
    # The upstream keyframe's controls contain position targets, although the
    # actuators are motors. The lab sets measured torque inputs on every tick.
    homekey = root.find(".//key[@name='home']")
    homekey.set("ctrl", " ".join(["0"] * source_model.nu))
    root.insert(0, ET.Comment("Adapted from pinned Unitree Go2 in MuJoCo Menagerie; see public/licenses/unitree-go2.txt."))
    ET.indent(root)
    xml = DEST / "go2.xml"
    ET.ElementTree(root).write(xml, encoding="unicode")
    model = mj.MjModel.from_xml_path(str(xml))
    jids = model.actuator_trnid[:, 0]
    aids = [mj.mj_id2name(model, mj.mjtObj.mjOBJ_ACTUATOR, int(i)) for i in range(model.nu)]
    names = [mj.mj_id2name(model, mj.mjtObj.mjOBJ_JOINT, int(j)) for j in jids]
    qpos_indices = model.jnt_qposadr[jids]
    dof_indices = model.jnt_dofadr[jids]
    assert model.nu == 12 and model.nq == 19 and model.nv == 18
    assert len(set(names)) == 12 and np.all(model.jnt_type[jids] == int(mj.mjtJoint.mjJNT_HINGE))
    assert np.all(model.actuator_trntype == int(mj.mjtTrn.mjTRN_JOINT))
    assert np.all(model.actuator_ctrllimited) and np.all(model.jnt_limited[jids])
    assert np.allclose(model.actuator_gear[:, 0], 1) and np.allclose(model.actuator_gear[:, 1:], 0)
    assert np.allclose(model.actuator_gainprm[:, 0], 1) and np.allclose(model.actuator_biasprm, 0)
    home = model.key_qpos[0, qpos_indices]
    crouch = np.array([0.0 if name.endswith("_hip_joint") else 1.12 if name.endswith("_thigh_joint") else -2.24 for name in names])
    assert np.all(crouch >= model.jnt_range[jids, 0]) and np.all(crouch <= model.jnt_range[jids, 1])
    kp = [55.0 if name.endswith("_hip_joint") else 65.0 if name.endswith("_thigh_joint") else 70.0 for name in names]
    kd = [2.5] * model.nu
    for name in rendered:
        assert mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY, name) > 0
    spec = {
        "schema": 1, "id": "go2", "name": "Unitree Go2", "sourceRevision": REV,
        "sourcePath": FOLDER, "license": "BSD-3-Clause", "xmlSha256": sha(xml), "glbSha256": sha(glb),
        "visualTriangles": int(sum(source_model.mesh_facenum[source_model.geom_dataid[g]] for g in np.flatnonzero(source_model.geom_group == 2))),
        "nq": model.nq, "nv": model.nv, "nu": model.nu, "timestep": model.opt.timestep,
        "jointNames": names, "actuatorNames": aids, "qposIndices": qpos_indices.tolist(), "dofIndices": dof_indices.tolist(),
        "jointMin": model.jnt_range[jids, 0].tolist(), "jointMax": model.jnt_range[jids, 1].tolist(),
        "torqueMin": model.actuator_ctrlrange[:, 0].tolist(), "torqueMax": model.actuator_ctrlrange[:, 1].tolist(),
        "home": home.tolist(), "crouch": crouch.tolist(), "kp": kp, "kd": kd, "renderedBodies": rendered,
        "footNames": ["FL", "FR", "RL", "RR"],
    }
    (DEST / "go2.json").write_text(json.dumps(spec, indent=2) + "\n")
    shutil.copyfile(src.parent / "LICENSE", BASE / "public/licenses/unitree-go2.txt")
    print(f"{len(rendered)} rendered bodies, {model.nu} independent torque actuators, XML {xml.stat().st_size}, GLB {glb.stat().st_size}")


if __name__ == "__main__":
    main()
