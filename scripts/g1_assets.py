"""Pinned official Unitree G1 model conversion, preserving positions, link geometry and limits."""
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
FOLDER = "unitree_g1"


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
    if not (REPO / FOLDER / "scene.xml").is_file():
        subprocess.run(["git", "sparse-checkout", "add", FOLDER], cwd=REPO, check=True)


def visuals(model, path):
    groups = {}
    triangles = 0
    for g in np.flatnonzero(model.geom_group == 2):
        assert model.geom_type[g] == mj.mjtGeom.mjGEOM_MESH
        mi = model.geom_dataid[g]
        start = model.mesh_faceadr[mi]
        sl = slice(start, start + model.mesh_facenum[mi])
        triangles += int(model.mesh_facenum[mi])
        faces = model.mesh_face[sl] + model.mesh_vertadr[mi]
        normals = model.mesh_facenormal[sl] + model.mesh_normaladr[mi]
        vs = transform(model, g, model.mesh_vert[faces.flatten()])
        ns = transform(model, g, model.mesh_normal[normals.flatten()], True)
        body = model.body(model.geom_bodyid[g]).name
        mat = model.material(model.geom_matid[g]).name
        groups.setdefault((body, mat), []).append(np.c_[vs, ns])
    scene = trimesh.Scene()
    palette = {"metal": ("b6babf", .55, .39), "black": ("26282a", .04, .60)}
    for (body, mat), parts in groups.items():
        verts, inv = np.unique(smooth(np.concatenate(parts)).round(7), axis=0, return_inverse=True)
        mesh = trimesh.Trimesh(vertices=verts[:, :3], vertex_normals=verts[:, 3:], faces=inv.reshape(-1, 3), process=False)
        color, metallic, roughness = palette[mat]
        mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            name=mat, baseColorFactor=np.array([*bytes.fromhex(color), 255], dtype=np.uint8),
            metallicFactor=metallic, roughnessFactor=roughness,
        ))
        scene.add_geometry(mesh, geom_name=body + "__" + mat, node_name=body + "__" + mat)
    path.write_bytes(trimesh.exchange.gltf.export_glb(scene, include_normals=True))
    return sorted({body for body, _ in groups}), triangles


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
