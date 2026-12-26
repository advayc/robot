"""Derived simulation-only sport court with exact official learned G1 physics."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
POLICY_DIR=ROOT/"public/policies/unitree-g1"
OUT=ROOT/"reports/volleyball/learned-base"
HULL=ROOT/"public/embodiments/g1-hand-contact-hulls.json"
ONNX_SHA="2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28"
MODEL_SHA="e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f"
HULL_SHA="e1a22f003638f79a783d10638f428ed6a7806d896ec3bd64e59fb7fe8479e01a"
DT=.005;DECIMATION=4;RADIUS=.105;MASS=.27
PARK=(4.,5.,RADIUS)
NET_X=1.05;RAIL_TOP=1.384;HALF_WIDTH=2.2

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def txt(values):return " ".join(format(float(v),".12g") for v in values)
def build(policy_dir=POLICY_DIR):
    source=policy_dir/"physics.xml";meta=json.loads((policy_dir/"manifest.json").read_text())
    if sha(source)!=MODEL_SHA or meta["modelSha256"]!=MODEL_SHA or sha(policy_dir/"velocity.onnx")!=ONNX_SHA or sha(HULL)!=HULL_SHA:
        raise ValueError("Exact official teacher model/actor/hull checksum mismatch")
    assert meta["physicsDt"]==.005 and meta["policyDt"]==.02 and meta["obsDim"]==98
    root=ET.parse(source).getroot();root.set("model","official_g1_volleyball_residual")
    opt=root.find("option");opt.set("gravity","0 0 -9.81")
    world=root.find("worldbody");asset=root.find("asset")
    if asset is None:asset=ET.SubElement(root,"asset")
    hulls=json.loads(HULL.read_text())
    for side,h in hulls["hands"].items():
        assert h["body"]==f"{side}_wrist_yaw_link" and h["maxSampledSupportDeficitM"]<.001
        ET.SubElement(asset,"mesh",name=h["meshName"],vertex=txt([n for row in h["vertices"] for n in row]))
        wrist=world.find(f".//body[@name='{h['body']}']")
        ET.SubElement(wrist,"geom",name=h["geomName"],type="mesh",mesh=h["meshName"],pos=txt(h["geomPos"]),
                      contype="2",conaffinity="4",density="0",rgba=".4 .5 .5 0",group="3")
    ball=ET.SubElement(world,"body",name="volleyball",pos=txt(PARK));ET.SubElement(ball,"freejoint",name="volleyball_free")
    ET.SubElement(ball,"geom",name="volleyball",type="sphere",size=".105",mass=".27",rgba=".95 .96 .98 1",
                  contype="4",conaffinity="3",friction=".7 .015 .001",solref=".008 .65",solimp=".95 .99 .002")
    # Ball-only court fixtures avoid changing original robot contact dynamics;
    # robot entering the net/court bounds is a task fault, not a collidable barrier.
    for name,pos,size in (("net_left",(NET_X,-HALF_WIDTH,.70),(.025,.025,.70)),
                         ("net_right",(NET_X,HALF_WIDTH,.70),(.025,.025,.70)),
                         ("net_top",(NET_X,0,RAIL_TOP-.014),(.014,HALF_WIDTH,.014)),
                         ("net_ball_surface",(NET_X,0,.936),(.008,HALF_WIDTH-.025,.42))):
        ET.SubElement(world,"geom",name=name,type="box",pos=txt(pos),size=txt(size),rgba=".3 .37 .4 1",contype="2",conaffinity="4",solref=".02 1")
    contacts=root.find("contact")
    if contacts is None:contacts=ET.SubElement(root,"contact")
    # At the unchanged 5ms teacher timestep, separate measured rebound fit.
    # This is NOT the 2ms court's force-matching pair; peak force is not calibrated.
    ET.SubElement(contacts,"pair",geom1="floor",geom2="volleyball",condim="3",solref="-35000 -22",
                  solimp=".95 .99 .001",friction=".7 .7 .015 .001 .001")
    key=root.find("keyframe/key")
    qpos=[float(v) for v in key.get("qpos").split()]
    assert len(qpos)==36
    key.set("qpos",txt(qpos+[*PARK,1,0,0,0]))
    if key.get("qvel"):key.set("qvel",key.get("qvel")+" 0 0 0 0 0 0")
    return "\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n"
