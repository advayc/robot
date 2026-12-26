"""Generate editable Excalidraw and SVG of the verified G1 pose-only workbench."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, CARD, MUTED, LINE


def main():
    s = Scene('G1 pose workbench', 'Licensed official model and visual mesh bind to the browser controller. An explicit bounded stand or squat pose supplies joint targets to the original position servos; MuJoCo advances the real constraints and ground contacts. Link transforms, actuator feedback and contact/height metrics are read from the simulated state. This is pose validation, not a learned gait.', height=550)
    s.text(40, 20, 995, '06 / G1 · ARTICULATED POSE WORKBENCH', 24, ACCENT)
    s.box(42, 76, 304, 115, '1. Verify model', '29 original position servos\n30 rendered bodies; asset SHA', BLUE_BG, '#9eb6cf', BLUE)
    s.box(390, 76, 300, 115, '2. Reset and settle', 'Official stand keyframe\n3 s physical settling', CARD)
    s.box(734, 76, 304, 115, '3. Choose tested pose', 'Stand or shallow squat\nBounded 1.5 s transition', GREEN_BG, '#a5cbbb', GREEN)
    s.arrow([(346,134),(390,134)], BLUE)
    s.arrow([(690,134),(734,134)], GREEN)
    s.box(734, 246, 304, 116, '4. Joint position servos', '29 bounded targets\nOriginal gains and force limits', GREEN_BG, '#a5cbbb', GREEN)
    s.arrow([(886,191),(886,246)], GREEN)
    s.box(390, 246, 300, 116, '5. MuJoCo dynamics', '2 ms physics step\nGravity, contacts and forces', CARD)
    s.arrow([(734,304),(690,304)], GREEN)
    s.box(42, 246, 304, 116, '6. Render and measure', 'Mesh link transforms\nPelvis height, tilt, sole pads', BLUE_BG, '#9eb6cf', BLUE)
    s.arrow([(390,304),(346,304)], BLUE)
    s.rect(42, 410, 996, 108, ACCENT_BG, '#ddad9d', dash=True)
    s.text(58, 424, 950, 'VERIFIED POSE TEST · NOT LEARNED LOCOMOTION', 21, ACCENT)
    s.text(58, 459, 950, 'Stand 0.792 m → squat 0.760 m → stand 0.792 m; 8/8 sole contact pads after each pose.\nWalking, balance recovery, manipulation and real hardware operation are not validated.', 18, MUTED)
    s.save('g1-pose')

if __name__ == '__main__':
    main()
