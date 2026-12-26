"""Original G1 articulated paired stance practice in one MuJoCo court."""
from __future__ import annotations
import copy
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
PUBLIC=ROOT/"public/embodiments"
SOURCE=PUBLIC/"g1.xml"
HULLS=PUBLIC/"g1-hand-contact-hulls.json"
SPEC=json.loads((PUBLIC/"g1.json").read_text())
BALL_POSITION=(-.18,.13,1.34)
# Each player faces the fixed middle of the same virtual court, not a person.
STARTS=((-0.70,0,.79,1,0,0,0),(.70,0,.79,0,0,0,1))

def text(values):return " ".join(format(v,'.12g') for v in values)
def build():
    if hashlib.sha256(SOURCE.read_bytes()).hexdigest()!=SPEC["xmlSha256"]:
        raise ValueError("G1 source fingerprint mismatch")
    hulls=json.loads(HULLS.read_text())
    if hulls["sourceRevision"]!=SPEC["sourceRevision"]:raise ValueError("G1 hand provenance mismatch")
    root=ET.parse(SOURCE).getroot();root.set("model","humanoid_defense_court")
    world=root.find("worldbody");base=world.find("body");asset=root.find("asset")
    actuators=root.find("actuator");original=list(actuators)
    sensors=root.find("sensor")
    if sensors is not None:root.remove(sensors)
    key=root.find("keyframe/key");world.remove(base)
    for act in original:actuators.remove(act)
    # Both models share the original official collision mesh assets.
    for side,h in hulls["hands"].items():
        assert h["body"]==f"{side}_wrist_yaw_link" and h["maxSampledSupportDeficitM"]<.001
        ET.SubElement(asset,"mesh",name=h["meshName"],vertex=text([n for row in h["vertices"] for n in row]))
        wrist=base.find(f".//body[@name='{h['body']}']")
        # Conservative hull interacts with the soft practice ball only:
        # no redefinition of original robot self-collisions or inertias.
        ET.SubElement(wrist,"geom",name=h["geomName"],type="mesh",mesh=h["meshName"],pos=text(h["geomPos"]),
                      contype="2",conaffinity="4",density="0",rgba=".4 .5 .5 0",group="3")
    for index,prefix in enumerate(("a_","b_")):
        body=copy.deepcopy(base);body.set("pos",text(STARTS[index][:3]));body.set("quat",text(STARTS[index][3:]))
        for node in body.iter():
            if "name" in node.attrib:node.set("name",prefix+node.get("name"))
        world.append(body)
        for act in original:
            clone=copy.deepcopy(act)
            clone.set("name",prefix+act.get("name"));clone.set("joint",prefix+act.get("joint"));actuators.append(clone)
    # Fixed simple court posts/top rail only; visual net graphics do not assert mesh collisions.
    for name,pos,size in (("net_left","0 -1.1 .52",".025 .025 .52"),("net_right","0 1.1 .52",".025 .025 .52"),("net_top","0 0 .99",".014 1.1 .014")):
        ET.SubElement(world,"geom",name=name,type="box",pos=pos,size=size,rgba=".3 .37 .4 1")
    # Fixed virtual release point, no ball tracking/aiming and no post-release writes.
    ball=ET.SubElement(world,"body",name="practice_ball",pos=text(BALL_POSITION))
    ET.SubElement(ball,"freejoint",name="practice_ball_free")
    ET.SubElement(ball,"geom",name="practice_ball",type="sphere",size=".075",mass=".045",rgba=".96 .59 .18 1",
                  contype="4",conaffinity="3",friction=".65 .01 .001",solref=".025 1")
    eq=ET.SubElement(root,"equality");ET.SubElement(eq,"weld",name="hold_practice_ball",body1="practice_ball",active="true",solref=".004 1")
    key.set("qpos",text([v for start in STARTS for v in [*start,*SPEC["home"]]]+[*BALL_POSITION,1,0,0,0]))
    key.set("ctrl",text(SPEC["home"]*2))
    return "\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n"

if __name__=="__main__":
    print(build())
