"""Generate the editable sports state diagram and matching SVG preview."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, LINE, MUTED

s = Scene("Robot Arena shot and score state machine",
          "Manual or learned power drives a physical MuJoCo paddle. The first downward hoop-plane crossing or floor landing terminates scoring. The simulation coasts after recording a make or a miss.", height=570)
s.text(40, 21, 1000, "03 /  ROBOT ARENA · BASKETBALL", 24, ACCENT)
s.box(40, 76, 292, 116, "1. Choose action", "Manual power / coach\nLearned one-action policy", BLUE_BG, "#9eb6cf", BLUE)
s.box(394, 76, 292, 116, "2. Reset court", "Free basketball + paddle\nHoop distance sets context")
s.box(748, 76, 292, 116, "3. Apply motor force", "Bounded actuation\nLatch off at arm extension", GREEN_BG, "#a5cbbb", GREEN)
s.arrow([(332,134),(394,134)], BLUE)
s.arrow([(686,134),(748,134)], GREEN)
s.box(748, 257, 292, 115, "4. MuJoCo step", "Gravity, collisions\nPaddle contact observed", GREEN_BG, "#a5cbbb", GREEN)
s.arrow([(894,192),(894,257)], GREEN)
s.box(394, 257, 292, 115, "5. Score gate", "First descending crossing\nFull ball fits in clear rim?", ACCENT_BG, "#ddad9d", ACCENT)
s.arrow([(748,314),(686,314)], ACCENT)
s.box(40, 257, 292, 115, "6. Record result", "Make = +2 points\nElse miss; one result only", BLUE_BG, "#9eb6cf", BLUE)
s.arrow([(394,314),(332,314)], BLUE)
s.arrow([(540,257),(540,218),(710,218),(710,237),(894,237)], MUTED, dashed=True)
s.text(568, 196, 145, "Continue", 16, MUTED)
s.arrow([(184,372),(184,414)], BLUE)
s.box(40, 414, 1000, 118, "7. Visual follow-through and next shot",
      "After scoring stops, watch the actual ball coast for 0.8 s. Reset the shot to practice again.\n"
      "Implemented: shooting, reset, practice scoring. Pending: passing, dribbling, other sports, multi-agent matches.",
      "#f6f8f8", LINE)
s.save("arena-shot")
