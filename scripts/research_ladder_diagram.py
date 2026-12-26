"""Generate editable research evidence ladder and matching accessible static SVG."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, CARD, MUTED


def main():
    s = Scene("Evidence before promotion", "An actual recorded experiment becomes a frozen source file with a SHA-256. Derive the measured value and its real denominator. Compare only matched controls and independent gates. Distinguish native, WASM, browser and real CUDA evidence; all failures remain research and no policy is automatically promoted.", height=635)
    s.text(42, 20, 990, "RESEARCH LADDER / MEASURE BEFORE PROMOTION", 23, ACCENT)
    s.box(42, 76, 304, 120, "Actual experiment", "Model, seed, device\nPhysical solver and outcomes", BLUE_BG, "#9eb6cf", BLUE)
    s.box(390, 76, 300, 120, "Freeze the record", "Pinned public revision\nExact report SHA-256", CARD)
    s.box(734, 76, 304, 120, "Read observed metrics", "Value and denominator\nNo simulated success chart", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(346, 136), (390, 136)], BLUE)
    s.arrow([(690, 136), (734, 136)], BLUE)
    s.box(42, 252, 304, 126, "Matched baseline", "Same model and inputs\nKeep the failures", ACCENT_BG, "#ddad9d", ACCENT)
    s.box(390, 252, 300, 126, "Independent holdout", "Physical task gates\nSeed and trial count", GREEN_BG, "#a5cbbb", GREEN)
    s.box(734, 252, 304, 126, "Distinct runtime proof", "Native / WASM / browser\nReal CUDA where recorded", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(885, 196), (885, 222), (193, 222), (193, 252)], GREEN)
    s.arrow([(346, 315), (390, 315)], ACCENT)
    s.arrow([(690, 315), (734, 315)], BLUE)
    s.box(42, 432, 470, 118, "Failed or mixed? Preserve it", "Exact files, gates and limitations\nResearch dossier; no automatic release", ACCENT_BG, "#ddad9d", ACCENT)
    s.box(568, 432, 470, 118, "Bounded verified result", "Only the declared scope is evidenced\nSeparate promotion decision required", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(885, 378), (885, 404), (277, 404), (277, 432)], ACCENT)
    s.arrow([(885, 378), (885, 404), (803, 404), (803, 432)], GREEN)
    s.text(42, 585, 996, "Evidence is not a leaderboard. A passing diagnostic does not qualify a game, arbitrary model or new policy.", 18, MUTED)
    s.save("research-ladder")


if __name__ == '__main__':
    main()
