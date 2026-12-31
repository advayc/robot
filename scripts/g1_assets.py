"""Pinned official Unitree G1 model conversion, preserving positions, link geometry and limits."""

import json
import shutil
import xml.etree.ElementTree as ET

import mujoco as mj
import numpy as np

from menagerie import BASE, REV, checkout_models, compact, export_visuals, sha, visual_triangles
from menagerie import UNITREE_DEST as DEST
from menagerie import UNITREE_REPO as REPO

FOLDER = "unitree_g1"


def source():
    checkout_models(REPO, {FOLDER: "scene"})


def visuals(model, path):
    materials = {"metal": ("b6babf", 0.55, 0.39), "black": ("26282a", 0.04, 0.60)}
    return export_visuals(model, path, materials), visual_triangles(model)


def main():
    source()
    DEST.mkdir(parents=True, exist_ok=True)
    source_model = mj.MjModel.from_xml_path(str(REPO / FOLDER / "scene.xml"))
    glb = DEST / "g1.glb"
    rendered, triangles = visuals(source_model, glb)
    root = ET.parse(REPO / FOLDER / "g1.xml").getroot()
    # The official foot pads are unnamed; attach stable labels without moving them.
    groups = {}
    for side in ("left", "right"):
        ankle = root.find(f".//body[@name='{side}_ankle_roll_link']")
        groups[side] = []
        for n, geom in enumerate(ankle.findall("geom[@class='foot']")):
            name = f"{side}_contact_{n}"
            geom.set("name", name)
            groups[side].append(name)
        assert len(groups[side]) == 4
    compact(root, source_model)
    for geom in root.iter("geom"):
        geom.attrib.pop("material", None)
    # Keep the upstream scene's ground collision (without its visual material).
    floor = root.find("worldbody/geom[@name='floor']")
    floor.attrib.clear()
    floor.attrib.update(name="floor", type="plane", size="0 0 0.05")
    root.insert(0, ET.Comment("Adapted from pinned Unitree G1 in MuJoCo Menagerie. See public/licenses/unitree-g1.txt."))
    ET.indent(root)
    xml = DEST / "g1.xml"
    ET.ElementTree(root).write(xml, encoding="unicode")
    model = mj.MjModel.from_xml_path(str(xml))
    jids = model.actuator_trnid[:, 0]
    home = model.key_ctrl[0].copy()
    squat = home.copy()
    jnames = [model.joint(int(i)).name for i in jids]
    for side in ("left", "right"):
        squat[jnames.index(f"{side}_hip_pitch_joint")] -= .30
        squat[jnames.index(f"{side}_knee_joint")] += .60
        squat[jnames.index(f"{side}_ankle_pitch_joint")] -= .30
    assert (model.nq, model.nv, model.nu, triangles, len(rendered)) == (36, 35, 29, 393270, 30)
    for attr in ("actuator_ctrlrange", "actuator_forcerange", "actuator_gainprm", "actuator_biasprm", "actuator_gear"):
        np.testing.assert_allclose(getattr(model, attr), getattr(source_model, attr), rtol=1e-5, atol=1e-5)
    manifest = {
        "schema": 1,
        "id": "g1",
        "name": "Unitree G1",
        "sourceRevision": REV,
        "sourcePath": FOLDER,
        "license": "BSD-3-Clause",
        "xmlSha256": sha(xml),
        "glbSha256": sha(glb),
        "nq": model.nq,
        "nv": model.nv,
        "nu": model.nu,
        "timestep": model.opt.timestep,
        "jointNames": jnames,
        "actuatorNames": [model.actuator(i).name for i in range(model.nu)],
        "qposIndices": model.jnt_qposadr[jids].tolist(),
        "dofIndices": model.jnt_dofadr[jids].tolist(),
        "jointMin": model.jnt_range[jids, 0].tolist(),
        "jointMax": model.jnt_range[jids, 1].tolist(),
        "controlMin": model.actuator_ctrlrange[:, 0].tolist(),
        "controlMax": model.actuator_ctrlrange[:, 1].tolist(),
        "forceMin": model.actuator_forcerange[:, 0].tolist(),
        "forceMax": model.actuator_forcerange[:, 1].tolist(),
        "kp": model.actuator_gainprm[:, 0].tolist(),
        "kd": (-model.actuator_biasprm[:, 2]).tolist(),
        "home": home.tolist(),
        "squat": squat.tolist(),
        "renderedBodies": rendered,
        "visualTriangles": triangles,
        "footGroups": groups,
    }
    (DEST / "g1.json").write_text(json.dumps(manifest, indent=2) + "\n")
    shutil.copyfile(REPO / FOLDER / "LICENSE", BASE / "public/licenses/unitree-g1.txt")
    print("G1 portable assets", xml.stat().st_size, glb.stat().st_size)


if __name__ == "__main__":
    main()
