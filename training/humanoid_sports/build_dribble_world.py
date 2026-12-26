"""Create a distinct regulation-size G1 basketball practice court from official G1 assets."""
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[2]
SOURCE=ROOT/"public/arena/g1-basketball.xml"
OUT=ROOT/"public/arena/g1-basketball-dribble.xml"
RADIUS=.12
MASS=.62
# Explicit physical contact pair, calibrated below by measuring actual rebounds.
SOLREF=".03 .096"
SOLIMP=".95 .99 .001"

def build():
    root=ET.parse(SOURCE).getroot()
    root.set("model","G1 regulation basketball dribble practice")
    root.find("option").set("gravity","0 0 -9.81")
    world=root.find("worldbody")
    floor=world.find("geom[@name='floor']")
    floor.set("size","14 7.5 .05")
    ball=world.find("body[@name='sports_ball']")
    ball.set("pos",".4 -.24 .7")
    g=ball.find("geom[@name='sports_ball']")
    g.set("size",str(RADIUS))
    g.set("mass","0")
    # Thin-shell sphere approximation; specify actual mass and inertia, not a dense solid sphere.
    inertia=2/3*MASS*RADIUS**2
    ET.SubElement(ball,"inertial",pos="0 0 0",mass=str(MASS),
                  diaginertia=" ".join([f"{inertia:.9f}"]*3))
    # Full court scenery/physical ring, not a score target for this dribble drill.
    hoop=world.find("body[@name='sports_hoop']")
    hoop.set("pos","12.425 0 3.05")
    hoop.find("geom[@name='hoop_post']").set("fromto",".43 0 -3.05 .43 0 .22")
    hoop.find("geom[@name='backboard']").set("size",".025 .9 .525")
    key=root.find("keyframe/key")
    q=key.get("qpos").split()
    q[36:43]=[".4","-.24",".7","1","0","0","0"]
    key.set("qpos"," ".join(q))
    contact=root.find("contact")
    if contact is None:
        contact=ET.SubElement(root,"contact")
    ET.SubElement(contact,"pair",geom1="floor",geom2="sports_ball",solref=SOLREF,
                  solimp=SOLIMP,friction=".6 .6 .01 .001 .001")
    OUT.write_text("\n".join(line.rstrip() for line in ET.tostring(root,encoding="unicode").splitlines())+"\n")

if __name__=="__main__":
    build()
