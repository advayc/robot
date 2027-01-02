"""Convert pinned Menagerie models for the browser and rebuild Spot and dual Franka."""

import copy
import hashlib
import shutil
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco as mj
import numpy as np
import trimesh
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

BASE = Path(__file__).resolve().parents[1]
REPO = BASE / ".cache/sources/menagerie"
UNITREE_REPO = BASE / ".cache/sources/unitree-menagerie"
UNITREE_DEST = BASE / "public/embodiments"
REV = "0b8773ab17a2472e819ac366cd9f73d4df352435"
DEST = BASE / "public/robots"
ROBS = {"boston_dynamics_spot": "spot", "franka_emika_panda": "panda"}


def checkout_models(repo, models):
    """Ensure each folder's named XML is available without dropping other cached models."""
    if not repo.exists():
        repo.mkdir(parents=True)
        for args in (
            ["init", "-q"],
            ["remote", "add", "origin", "https://github.com/google-deepmind/mujoco_menagerie.git"],
            ["sparse-checkout", "set", *models],
            ["fetch", "--depth=1", "--filter=blob:none", "origin", REV],
            ["checkout", "--detach", REV],
        ):
            subprocess.run(["git", *args], cwd=repo, check=True)
    if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip() != REV:
        raise RuntimeError("Unexpected Menagerie revision in local cache")
    missing = [folder for folder, name in models.items() if not (repo / folder / f"{name}.xml").is_file()]
    if missing:
        subprocess.run(["git", "sparse-checkout", "add", *missing], cwd=repo, check=True)


def source():
    checkout_models(REPO, ROBS)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def transform(model, geom, field, rotate_only=False):
    mat = Rotation.from_quat(np.roll(model.geom_quat[geom], -1)).as_matrix()
    return field @ mat.T + (0 if rotate_only else model.geom_pos[geom])


def smooth(features):
    """Corner normals weighted by incident angle, with a crease cutoff for CAD seams."""
    xyz = features[:, :3].reshape(-1, 3, 3)
    u, v = np.roll(xyz, 1, axis=1) - xyz, np.roll(xyz, -1, axis=1) - xyz
    denom = np.maximum(np.linalg.norm(u, axis=2) * np.linalg.norm(v, axis=2), 1.0e-20)
    angles = np.arccos(((u * v).sum(2) / denom).clip(-1.0, 1.0)).reshape(-1)
    normals = features[:, 3:]
    out = normals.copy()
    _, idx, counts = np.unique(features[:, :3].round(6), return_inverse=True, return_counts=True, axis=0)
    order = idx.argsort()
    start = counts.cumsum() - counts
    for count in np.unique(counts):
        if count == 1 or count > 128:
            continue
        rows = order[start[counts == count, None] + np.arange(count)]
        n = normals[rows]
        dot = n @ n.transpose(0, 2, 1)
        avg = ((dot > 0.78) * angles[rows][:, None, :]) @ n
        out[rows] = avg / np.maximum(np.linalg.norm(avg, axis=2, keepdims=True), 1.0e-9)
    return np.column_stack((features[:, :3], out))


def visuals(model, name):
    palette = {
        "white": "f0f2f4",
        "off_white": "dce1e4",
        "black": "23272c",
        "green": "79ff8c",
        "light_blue": "27b7ed",
        "BlackAbs": "202329",
        "wrap": "ffc20c",
    }
    materials = {mat: (color, 0.075, 0.40) for mat, color in palette.items()}
    export_visuals(model, DEST / f"{name}.glb", materials)


def visual_triangles(model):
    """Count every instance of a visual mesh, including meshes shared by several links."""
    mesh_ids = model.geom_dataid[model.geom_group == 2]
    return int(model.mesh_facenum[mesh_ids].sum())


def export_visuals(model, path, materials):
    """Fuse visual meshes by body and material in local link coordinates."""
    scene = trimesh.Scene()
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
        key = (model.body(model.geom_bodyid[g]).name, model.material(model.geom_matid[g]).name)
        groups.setdefault(key, []).append(np.c_[vs, ns])
    for (body, mat), parts in groups.items():
        verts, inv = np.unique(smooth(np.concatenate(parts)).round(7), axis=0, return_inverse=True)
        mesh = trimesh.Trimesh(
            vertices=verts[:, :3], vertex_normals=verts[:, 3:], faces=inv.reshape(-1, 3), process=False
        )
        color, metallic, roughness = materials[mat]
        tint = np.array([*bytes.fromhex(color), 255], dtype=np.uint8)
        mesh.visual = trimesh.visual.TextureVisuals(
            material=trimesh.visual.material.PBRMaterial(
                name=mat, baseColorFactor=tint, metallicFactor=metallic, roughnessFactor=roughness
            )
        )
        scene.add_geometry(mesh, geom_name=body + "__" + mat, node_name=body + "__" + mat)
    path.write_bytes(trimesh.exchange.gltf.export_glb(scene, include_normals=True))
    return sorted({body for body, _ in groups})


def numbers(a):
    return " ".join(f"{x:.7g}" for x in a)


def compact(root, model):
    """Retain the collision hulls in a single portable XML, including original offsets."""
    root.find("compiler").attrib.pop("meshdir", None)
    for b in root.iter("body"):
        for g in b.findall("geom"):
            if g.get("class") == "visual":
                b.remove(g)
    assets = root.find("asset")
    keep = set(g.get("mesh") for g in root.iter("geom") if g.get("mesh"))
    for a in list(assets):
        assets.remove(a)
        if a.tag != "mesh":
            continue
        key = a.get("name", Path(a.get("file")).stem)
        if key not in keep:
            continue
        i = model.mesh(key).id
        start = model.mesh_vertadr[i]
        xyz = model.mesh_vert[start : start + model.mesh_vertnum[i]]
        xyz = xyz[ConvexHull(xyz).vertices]
        mat = Rotation.from_quat(np.roll(model.mesh_quat[i], -1)).as_matrix()
        xyz = xyz @ mat.T + model.mesh_pos[i]
        ET.SubElement(assets, "mesh", name=key, vertex=numbers(xyz.ravel()))
    floor = ET.Element(
        "geom", type="plane", name="floor", size="0 0 .02", friction=".88 .003 .0002", solref=".006 1"
    )
    root.find("worldbody").insert(0, floor)


def spot(root):
    root.find("option").set("timestep", ".0025")
    root.find("option").set("iterations", "20")
    # Stiffer simulated servos make the planned foot path track through stance.
    motor = root.find(".//default[@class='spot']/position")
    motor.set("kp", "930")
    motor.set("kv", "34")
    motor.set("forcerange", "-165 165")
    for j in root.findall(".//body/joint"):
        j.set("armature", ".045")


def arms(root):
    root.set("model", "Twin Franka Panda")
    for tag in ("tendon", "keyframe", "equality"):
        root.remove(root.find(tag))
    opts = root.find("option")
    opts.attrib.update(timestep=".002", cone="elliptic", iterations="25", impratio="20")
    # Independent effort-limited fingers. Rubber contact pads with torsional friction.
    for finger in root.findall(".//body[@name='left_finger']") + root.findall(
        ".//body[@name='right_finger']"
    ):
        for geom in finger.findall("geom"):
            if geom.get("class", "").startswith("fingertip"):
                finger.remove(geom)
        ET.SubElement(
            finger,
            "geom",
            type="box",
            pos="0 .004 .0445",
            size=".009 .005 .010",
            name=finger.get("name") + "_pad",
            condim="4",
            friction="2.0 .008 .0001",
            solref=".004 1",
            solimp=".97 .995 .001",
            priority="1",
        )
    hand = root.find(".//body[@name='hand']")
    ET.SubElement(hand, "site", name="tcp", size=".004", pos="0 0 .103")
    # Keep the stock joint gains. Gravity compensation removes static grasp offset.
    for b in root.iter("body"):
        b.set("gravcomp", "1")
    world = root.find("worldbody")
    fixed = world.find("body")
    world.remove(fixed)
    actuators = root.find("actuator")
    actuators.remove(actuators[-1])
    for i in (1, 2):
        ET.SubElement(
            actuators,
            "position",
            name=f"grip{i}",
            joint=f"finger_joint{i}",
            kp="1000",
            kv="14",
            ctrlrange="0 .04",
            forcerange="-20 20",
        )
    contact = root.find("contact")
    root.remove(actuators)
    root.remove(contact)
    motors = ET.SubElement(root, "actuator")
    collisions = ET.SubElement(root, "contact")
    for prefix, side in [("left_", -1), ("right_", 1)]:
        link = copy.deepcopy(fixed)
        link.set("pos", numbers([-0.38, side * 0.335, 0]))
        link.set("euler", numbers([0, 0, -side * 0.62]))
        for parent, parts in [
            (world, [link]),
            (motors, copy.deepcopy(actuators)),
            (collisions, copy.deepcopy(contact)),
        ]:
            for part in parts:
                for child in part.iter():
                    for k in ("name", "joint", "body1", "body2"):
                        if k in child.attrib:
                            child.set(k, prefix + child.get(k))
                parent.append(part)
    for color, y, rgba in [
        ("red", 0.145, "1 0 0 1"),
        ("green", 0, "0 .8 .2 1"),
        ("blue", -0.145, "0 .2 .95 1"),
    ]:
        block = ET.SubElement(world, "body", name=color, pos=numbers([-0.105, y, 0.02255]))
        ET.SubElement(block, "freejoint")
        ET.SubElement(
            block,
            "geom",
            name=color + "_cube",
            type="box",
            size=".0225 .0225 .0225",
            mass=".062",
            solref=".005 1",
            solimp=".96 .992 .001",
            friction="1.2 .004 .0002",
            rgba=rgba,
        )
    # Arms start clear of the overhead work area.
    pose = [-0.12, -0.45, 0, -2.05, 0, 1.6, 1.2854, 0.04, 0.04]
    second = [0.12, -0.45, 0, -2.05, 0, 1.6, 0.2854, 0.04, 0.04]
    boxes = [v for y in [0.145, 0, -0.145] for v in [-0.105, y, 0.02255, 1, 0, 0, 0]]
    ET.SubElement(
        ET.SubElement(root, "keyframe"),
        "key",
        name="home",
        qpos=numbers(pose + second + boxes),
        ctrl=numbers(pose + second),
    )


if __name__ == "__main__":
    source()
    (BASE / "public/licenses").mkdir(parents=True, exist_ok=True)
    DEST.mkdir(parents=True, exist_ok=True)
    for folder, name in ROBS.items():
        file = REPO / folder / f"{name}.xml"
        model = mj.MjModel.from_xml_path(str(file))
        visuals(model, name)
        root = ET.parse(file).getroot()
        compact(root, model)
        (spot if name == "spot" else arms)(root)
        root.insert(
            0,
            ET.Comment(" Modified from MuJoCo Menagerie. See public/licenses and scripts/menagerie.py. "),
        )
        ET.indent(root)
        output = DEST / ("arms.xml" if name == "panda" else "spot.xml")
        ET.ElementTree(root).write(output, encoding="unicode")
        shutil.copyfile(file.parent / "LICENSE", BASE / "public/licenses" / f"{name}.txt")
        test = mj.MjModel.from_xml_path(str(output))
        print(output.name, test.nq, test.nu, test.nbody)
