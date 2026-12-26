"""Build a two-G1 regulation-ball court from our exact existing licensed model."""
from __future__ import annotations
import copy,hashlib
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
BASE=ROOT/"public/arena/g1-basketball-dribble.xml"
OUT=ROOT/"public/arena/g1-basketball-pass.xml"


def prefixed(element):
    result=copy.deepcopy(element)
    for item in result.iter():
        # All receiver-owned names/references change together; mesh assets and
        # original default actuator class remain shared, not duplicated/altered.
        for attr in ("name","joint","site","body","body1","body2","geom","geom1","geom2"):
            if item.get(attr):item.set(attr,"receiver_"+item.get(attr))
    return result


def build():
    root=ET.parse(BASE).getroot();root.set("model","G1 two-player regulation basketball transfer")
    world=root.find("worldbody");robot=world.find("body[@name='pelvis']")
    second=prefixed(robot);second.set("pos","1.4 0 .793");second.set("quat","0 0 0 1")
    world.insert(list(world).index(robot)+1,second)
    for name in ("actuator","sensor"):
        node=root.find(name)
        for item in list(node):node.append(prefixed(item))
    key=root.find("keyframe/key");q=key.get("qpos").split();ctrl=key.get("ctrl").split()
    if len(q)!=43 or len(ctrl)!=29:raise ValueError("Source G1 state contract changed")
    q2=q[:36].copy();q2[:3]=["1.4","0",q2[2]];q2[3:7]=["0","0","0","1"]
    key.set("qpos"," ".join(q[:36]+q2+q[36:]));key.set("ctrl"," ".join(ctrl+ctrl))
    if key.get("qvel"):key.set("qvel"," ".join(["0"]*76))
    OUT.write_text("\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n")
    print("Source",hashlib.sha256(BASE.read_bytes()).hexdigest(),"paired",hashlib.sha256(OUT.read_bytes()).hexdigest())

if __name__=="__main__":build()
