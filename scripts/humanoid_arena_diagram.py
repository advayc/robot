"""Render the editable humanoid sports physics/control diagram."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, LINE, MUTED

s=Scene("Humanoid basketball practice",
        "Reset a measured G1 and ball state, apply bounded joint position targets, advance the real free-base robot and ball through MuJoCo, then measure the two-hand contact, rim crossing and stance. The render reads physical body transforms.", height=570)
s.text(40,21,1000,"04 / HUMANOID ARENA · PHYSICAL SHOT",24,ACCENT)
s.box(40,76,292,116,"1. Initial state","G1 joints + base state\nFree basketball at hands",BLUE_BG,"#9eb6cf",BLUE)
s.box(394,76,292,116,"2. Servo command","Bounded joint targets\nOriginal force-limited servos",BLUE_BG,"#9eb6cf",BLUE)
s.box(748,76,292,116,"3. MuJoCo step","Free-base articulation\nReal palm/ball contact",GREEN_BG,"#a5cbbb",GREEN)
s.arrow([(332,134),(394,134)],BLUE)
s.arrow([(686,134),(748,134)],GREEN)
s.box(748,257,292,115,"4. Measure shot","Ball motion after release\nDescend through clear rim",GREEN_BG,"#a5cbbb",GREEN)
s.arrow([(894,192),(894,257)],GREEN)
s.box(394,257,292,115,"5. Record result","Basket vs miss\nMeasure stance separately",ACCENT_BG,"#ddad9d",ACCENT)
s.arrow([(748,314),(686,314)],ACCENT)
s.box(40,257,292,115,"6. Render physical state","Official G1 link meshes\nMeasured ball + hoop poses",BLUE_BG,"#9eb6cf",BLUE)
s.arrow([(394,314),(332,314)],BLUE)
s.box(40,414,1000,118,"Practice scope",
      "The gym is a visual scene; the robot, ball, floor, hoop and contacts are physical.\n"
      "A single-player shot is not a trained full match. Multi-agent gameplay requires additional verified physics/control.",
      "#f6f8f8",LINE)
s.arrow([(184,372),(184,414)],BLUE)
s.save("humanoid-arena-shot")
