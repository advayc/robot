"""Editable staged learning research diagram."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, LINE
s=Scene("G1 badminton learning gates","Two physically distinct model paths. The 2ms return teacher is not the official 5ms locomotion actor. Each learned deployment needs independent native and browser tests.",height=610)
s.text(40,20,1000,"BADMINTON / STAGED LEARNING GATES",24,ACCENT)
s.box(40,76,292,115,"2ms sports model","Real racket, shuttle, drag\nPhysics intercept search",BLUE_BG,"#9eb6cf",BLUE)
s.box(394,76,292,115,"Teacher qualification","23/24 train, 12/12 narrow gate\nIndependent medium 1/4 pilot",GREEN_BG,"#a5cbbb",GREEN)
s.box(748,76,292,115,"Student gate","MLP 3/24; retrieval 7/24\nReject unqualified deployment",ACCENT_BG,"#ddad9d",ACCENT)
s.arrow([(332,134),(394,134)],BLUE);s.arrow([(686,134),(748,134)],GREEN)
s.box(40,253,292,116,"5ms official actor","Pinned 98→29 trained actor\nReal wrist racket",BLUE_BG,"#9eb6cf",BLUE)
s.box(394,253,292,116,"Physical footwork gate","8/8 independent move + settle\nNo fall, respawn or grip claim",GREEN_BG,"#a5cbbb",GREEN)
s.box(748,253,292,116,"Arm readiness gate","10/20% low posture passes\n30% failed · no swing",ACCENT_BG,"#ddad9d",ACCENT)
s.arrow([(332,311),(394,311)],BLUE);s.arrow([(686,311),(748,311)],GREEN)
s.box(40,433,1000,135,"Promotion rule",
      "Every evaluation is a new physical episode. Teacher search, learned proposals and learned policies are distinct.\n"
      "A score requires active racket contact, net clearance, legal landing and physical recovery.\n"
      "No browser-ready learned rally, no learned whole-body sports match, and no GPU-training claim yet.",
      "#f6f8f8",LINE)
s.arrow([(894,369),(894,433)],ACCENT)
s.save("g1-badminton-learning")
