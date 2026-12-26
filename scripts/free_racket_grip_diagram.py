"""Editable source/articulated physical grip state machine."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, LINE
s=Scene("Articulated free racket grip","Actual source fingers, free racket and actual solver contacts; initialize near palm, close, seat, let original locomotion actor move and settle. No constraint, weld or support force.",height=600)
s.text(40,20,1000,"G1 / ACTUAL FREE RACKET & MOVING GRIP",24,ACCENT)
s.box(40,76,292,116,"1. Cold physical reset","Prepared hand + robot\nFree racket near palm",BLUE_BG,"#9eb6cf",BLUE)
s.box(394,76,292,116,"2. Close real fingers","14 source force-limited motors\nPalm/thumb/index contact",GREEN_BG,"#a5cbbb",GREEN)
s.box(748,76,292,116,"3. Seat and hold","0.5s seat, measure pose\nNo external support",GREEN_BG,"#a5cbbb",GREEN)
s.arrow([(332,134),(394,134)],BLUE);s.arrow([(686,134),(748,134)],GREEN)
s.box(748,257,292,116,"4. Walk and settle","Fade arm preparation\nOriginal 98→29 actor",BLUE_BG,"#9eb6cf",BLUE)
s.arrow([(894,192),(894,257)],GREEN)
s.box(394,257,292,116,"5. Verify contact","6.5 s actual hold; foot swings\nActual travel + recovery",GREEN_BG,"#a5cbbb",GREEN)
s.arrow([(748,314),(686,314)],GREEN)
s.box(40,257,292,116,"6. Independent gate","10/12 narrow, 2/8 broad\nFixed 0/20 · WASM 40/40",ACCENT_BG,"#ddad9d",ACCENT)
s.arrow([(394,314),(332,314)],ACCENT)
s.box(40,425,1000,125,"What is not yet qualified",
      "Racket is a real free body, not welded. Initial placement is provided, not autonomous pickup.\n"
      "External pretrained actor; scripted fingers. Overlap gate rejects invalid starts. No shuttle strike or rally.",
      "#f6f8f8",LINE)
s.arrow([(184,373),(184,425)],ACCENT)
s.save("g1-free-racket-grip")
