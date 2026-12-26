"""Build basketball practice world from the official force-limited G1 model."""
import math
import json
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
G1=ROOT/"public/embodiments/g1.xml"
OUT=ROOT/"public/arena/g1-basketball.xml"

def build():
    tree=ET.parse(G1)
    root=tree.getroot()
    root.set("model","Unitree G1 basketball practice")
    root.find("option").set("timestep",".002")
    world=root.find("worldbody")
    hulls=json.loads((G1.parent/"g1-hand-contact-hulls.json").read_text())
    for hand in hulls["hands"].values():
        vertices=" ".join(f"{v:.10g}" for point in hand["vertices"] for v in point)
        ET.SubElement(root.find("asset"),"mesh",name=hand["meshName"],vertex=vertices)
        body=world.find(".//body[@name='"+hand["body"]+"']")
        ET.SubElement(body,"geom",name=hand["geomName"],type="mesh",mesh=hand["meshName"],
                      pos=" ".join(str(v) for v in hand["geomPos"]),contype="2",conaffinity="4",
                      friction="1.0 .02 .002",condim="3",mass="0")
    floor=world.find("geom")
    floor.set("size","5 3 .05")
    floor.set("rgba",".8 .72 .6 1")
    ball=ET.SubElement(world,"body",name="sports_ball",pos=".29 0 .90")
    ET.SubElement(ball,"freejoint",name="sports_ball_free")
    ET.SubElement(ball,"geom",name="sports_ball",type="sphere",size=".10",mass=".30",
                  rgba=".96 .38 .08 1",contype="4",conaffinity="3",friction=".7 .015 .001",solref=".008 .65",solimp=".95 .99 .002")
    hoop=ET.SubElement(world,"body",name="sports_hoop",pos=".82 0 1.05")
    n=24;r=.225
    for i in range(n):
        a=2*math.pi*i/n;b=2*math.pi*(i+1)/n
        fromto=" ".join(f"{v:.8f}" for v in (r*math.cos(a),r*math.sin(a),0,
                                            r*math.cos(b),r*math.sin(b),0))
        ET.SubElement(hoop,"geom",name=f"rim_{i}",type="capsule",size=".012",fromto=fromto,
                      rgba=".94 .32 .08 1")
    ET.SubElement(hoop,"geom",name="backboard",type="box",pos=".36 0 .22",size=".018 .4 .28",
                  rgba=".9 .93 .96 .8")
    ET.SubElement(hoop,"geom",name="hoop_post",type="capsule",fromto=".43 0 -1.05 .43 0 .22",
                  size=".035",rgba=".3 .32 .38 1")
    key=root.find("keyframe/key")
    key.set("qpos",key.get("qpos")+" .29 0 .90 1 0 0 0")
    OUT.write_text("\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n")
if __name__=="__main__":
    build()
