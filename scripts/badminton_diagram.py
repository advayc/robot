"""Generate editable badminton skill Excalidraw and matching SVG."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, GREEN, GREEN_BG, BLUE, BLUE_BG, MUTED, CARD


def main():
    s = Scene("Badminton: learning a simulated return",
              "A planar incoming serve conditions a two-action polynomial controller. A physical "
              "racket stroke contacts a free shuttle under simplified quadratic aerodynamic drag. "
              "A legal return requires active contact, net clearance and an in-bounds landing. "
              "Cross-entropy reward updates coefficients; independent holdout selects evidence.")
    s.text(40, 22, 1000, "03 /  BADMINTON RETURN SKILL", 24, ACCENT)
    s.box(42, 79, 282, 112, "1. Serve context", "Incoming speed 6–9 m/s\nHeight 2.5–2.9 m", CARD)
    s.box(394, 79, 286, 112, "2. Learned policy", "Six coefficients\nHeight + stroke delay", BLUE_BG, "#9eb6cf", BLUE)
    s.box(748, 79, 290, 112, "3. Actuated racket", "Set height; start stroke\nMotor moves racket face", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(324, 136), (394, 136)])
    s.arrow([(680, 136), (748, 136)])
    s.box(748, 261, 290, 128, "4. MuJoCo", "Free shuttle contact\nGravity + quadratic drag\nSolid net and floor", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(893, 191), (893, 261)], GREEN)
    s.box(394, 261, 286, 128, "5. Measure return", "Active racket contact\nClear net; legal landing\nNo teleporting", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(748, 325), (680, 325)], GREEN)
    s.box(42, 261, 282, 128, "6. Reward", "Bonus for legal return\nShape landing error\nPenalize missed contact", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(394, 325), (324, 325)], ACCENT)
    s.arrow([(183, 389), (183, 435), (537, 435), (537, 460)], ACCENT)
    s.box(394, 460, 286, 120, "7. CEM training", "Sample coefficients\nKeep higher rewards\nUpdate distribution", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(394, 520), (20, 520), (20, 64), (537, 64), (537, 79)], ACCENT, dashed=True)
    s.box(748, 460, 290, 120, "8. Held-out test", "Unseen random serves\nCompare fixed + random\nSave every trial", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(680, 520), (748, 520)], BLUE)
    s.text(42, 600, 1000, "Task scope: planar stationary racket robot / simplified shuttle drag / no humanoid gameplay", 18, MUTED)
    s.save("badminton-return")


if __name__ == "__main__":
    main()
