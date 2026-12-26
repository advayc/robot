"""Generate an editable Excalidraw source and matching training-lab SVG."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, CARD, MUTED


def main():
    s = Scene("Configure, train and inspect", "The browser prepares bounded experiment settings. The generated notebook explicitly runs on CPU or CUDA, records actual PPO rewards, selects a checkpoint, and exports ONNX. Independent native CPU holdouts produce qualification evidence, then hashes and contracts are checked before importing into the browser simulator.", height=650)
    s.text(40, 20, 990, "04 / CONFIGURE → TRAIN → INSPECT", 24, ACCENT)
    s.box(42, 70, 305, 116, "1. Browser config", "Robot, skills, seed,\nbudget + reward weights", BLUE_BG, "#9eb6cf", BLUE)
    s.box(390, 70, 300, 116, "2. Notebook", "Bounded exact CLI flags\nExplicit device selection", CARD)
    s.box(733, 70, 305, 116, "3. Colab / local", "Native CPU or Warp CUDA\nPyTorch PPO optimizer", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(347, 128), (390, 128)], BLUE)
    s.arrow([(690, 128), (733, 128)], GREEN)
    s.box(733, 243, 305, 125, "4. Actual training", "Reward and validation logs\nBest + latest checkpoints", GREEN_BG, "#a5cbbb", GREEN)
    s.arrow([(885, 186), (885, 243)], GREEN)
    s.box(390, 243, 300, 125, "5. Export + holdout", "ONNX bytes, manifest\nIndependent CPU trials", ACCENT_BG, "#ddad9d", ACCENT)
    s.arrow([(733, 305), (690, 305)], ACCENT)
    s.box(42, 243, 305, 125, "6. Inspect evidence", "Recorded points + skills\nSeparate test seed", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(390, 305), (347, 305)], BLUE)
    s.box(42, 430, 305, 125, "7. Verify file pair", "SHA-256 and compatible\nrobot contract", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(193, 368), (193, 430)], BLUE)
    s.box(390, 430, 300, 125, "8. Simulator", "WebGPU / WASM inference\nMuJoCo WASM physics", BLUE_BG, "#9eb6cf", BLUE)
    s.arrow([(347, 491), (390, 491)], BLUE)
    s.arrow([(540, 555), (540, 590), (19, 590), (19, 128), (42, 128)], color=MUTED, dashed=True)
    s.text(43, 602, 990, "New experiment? Change the config; never infer a gain from a single training point.", 18, MUTED)
    s.save("training-lab")


if __name__ == "__main__":
    main()
