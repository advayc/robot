"""Build original badminton environment around licensed official G1 articulated geometry.

Geometry is MuJoCo physical collision geometry, not decorative replacement.
The racket is rigidly mounted in the G1 wrist/hand frame; finger grasping is not
simulated by the source G1 29-DOF embodiment. No root constraints or mocap tools.
"""
from __future__ import annotations
import math
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
G1 = ROOT / "public/embodiments/g1.xml"
OUT = ROOT / "public/arena/g1-badminton.xml"


def build():
    tree = ET.parse(G1)
    root = tree.getroot()
    root.set("model", "Unitree G1 badminton wrist racket return")
    root.find("option").set("timestep", ".002")
    root.find("option").set("gravity", "0 0 -9.81")
    world = root.find("worldbody")
    asset = root.find("asset")
    floor = world.find("geom")
    floor.set("size", "6.8 3.1 .05")
    floor.set("rgba", ".16 .48 .38 1")
    robot = next(b for b in world.findall("body") if b.get("name") == "pelvis")
    robot.set("pos", "-2.15 0 .793")
    # Actual right wrist yaw link carries a light rigid racket at hand center,
    # with an explicit inertial child. Ball contacts the actual stringbed/rim.
    wrist = next(b for b in root.iter("body") if b.get("name") == "right_wrist_yaw_link")
    racket = ET.SubElement(wrist, "body", name="sports_racket", pos=".111 -.003 0")
    ET.SubElement(racket, "inertial", pos=".235 0 0", mass=".088",
                  diaginertia=".00034 .0026 .0027")
    common = {"contype": "2", "conaffinity": "4", "friction": ".4 .01 .001",
              "solref": ".004 .45", "solimp": ".96 .99 .002"}
    ET.SubElement(racket,"geom",name="racket_handle",type="capsule",
                  fromto="-.058 0 0 .115 0 0",size=".015",rgba=".17 .22 .26 1",**common)
    ET.SubElement(racket,"geom",name="racket_shaft",type="capsule",
                  fromto=".105 0 0 .335 0 0",size=".006",rgba=".16 .25 .31 1",**common)
    # Physical flat oval stringbed, rather than an ellipsoid with curved
    # contact normals. The dense string lattice is approximated as a thin
    # convex prism; its planar face gives consistent impact orientation.
    cx,rx,ry = .443,.128,.103
    n=40;vertices=[];faces=[]
    for z in (-.003,.003):
        vertices.extend((rx*math.cos(2*math.pi*i/n),ry*math.sin(2*math.pi*i/n),z) for i in range(n))
    for i in range(n):
        j=(i+1)%n;faces.extend([(i,j,i+n),(j,j+n,i+n)])
    for i in range(1,n-1):faces.extend([(0,i+1,i),(n,n+i,n+i+1)])
    ET.SubElement(asset,"mesh",name="racket_flat_stringbed",
                  vertex=" ".join(f"{x:.8f}" for v in vertices for x in v),
                  face=" ".join(str(x) for p in faces for x in p))
    face_common={**common,"solref":".004 .38"}
    ET.SubElement(racket,"geom",name="racket_face",type="mesh",mesh="racket_flat_stringbed",pos=f"{cx} 0 0",
                  rgba=".91 .96 1 .35",**face_common)
    for i in range(24):
        a=2*math.pi*i/24;b=2*math.pi*(i+1)/24
        p=(cx+rx*math.cos(a),ry*math.sin(a),0,cx+rx*math.cos(b),ry*math.sin(b),0)
        ET.SubElement(racket,"geom",name=f"racket_rim_{i}",type="capsule",
                      fromto=" ".join(f"{x:.8f}" for x in p),size=".006",
                      rgba=".13 .35 .61 1",**common)
    ET.SubElement(racket,"site",name="racket_center",pos=f"{cx} 0 0",size=".004")
    ET.SubElement(racket,"site",name="racket_normal_tip",pos=f"{cx} 0 .05",size=".004")
    # Center net 1.524m, side posts 1.55m. Doubles-sized court dimensions in metres.
    net=ET.SubElement(world,"body",name="sports_net")
    ET.SubElement(net,"geom",name="net",type="box",pos="0 0 1.142",size=".01 3.05 .382",
                  rgba=".88 .91 .94 .45",contype="2",conaffinity="4",solref=".008 .75")
    for side,y in (("left",-3.05),("right",3.05)):
        ET.SubElement(net,"geom",name=f"net_post_{side}",type="capsule",fromto=f"0 {y} 0 0 {y} 1.55",
                      size=".024",rgba=".19 .25 .35 1",contype="2",conaffinity="4")
    # Shuttle free body has a cork nose and physical convex truncated-cone
    # feather envelope. Nominal BWF mass 5.0g, tip diameter 62 mm. No pretend
    # visual-only skirt: contacts on cork and feather envelope are measured.
    n=20;vertices=[];faces=[]
    for z,r in ((.012,.013),(.070,.031)):
        vertices.extend((r*math.cos(2*math.pi*i/n),r*math.sin(2*math.pi*i/n),z) for i in range(n))
    for i in range(n):
        j=(i+1)%n;faces.extend([(i,j,i+n),(j,j+n,i+n)])
    for i in range(1,n-1):faces.extend([(0,i+1,i),(n,n+i,n+i+1)])
    ET.SubElement(asset,"mesh",name="shuttle_feather_envelope",
                  vertex=" ".join(f"{x:.8f}" for v in vertices for x in v),
                  face=" ".join(str(x) for p in faces for x in p))
    shuttle=ET.SubElement(world,"body",name="sports_shuttle",pos="1.8 0 2.3")
    ET.SubElement(shuttle,"freejoint",name="sports_shuttle_free")
    ET.SubElement(shuttle,"inertial",pos="0 0 0",mass=".005",
                  diaginertia=".0000028 .0000028 .0000007")
    ET.SubElement(shuttle,"geom",name="shuttle_cork",type="sphere",size=".013",pos="0 0 -.008",
                  rgba=".98 .95 .86 1",contype="4",conaffinity="3",friction=".35 .01 .001",
                  solref=".003 .45",solimp=".96 .99 .002")
    ET.SubElement(shuttle,"geom",name="shuttle_skirt",type="mesh",mesh="shuttle_feather_envelope",pos="0 0 -.008",
                  rgba=".96 .98 .93 .88",contype="4",conaffinity="3",friction=".4 .01 .001",
                  solref=".004 .7",solimp=".94 .99 .002")
    # Keyframe includes initial free shuttle after original G1 state.
    for key in root.findall("keyframe/key"):
        q=key.get("qpos").split();q[0]="-2.15"
        key.set("qpos"," ".join(q)+" 1.8 0 2.3 1 0 0 0")
    OUT.write_text("\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n")


if __name__=="__main__":
    build()
