"""Generate an editable Excalidraw diagram of the actual flex baseline and future boundary."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, CARD, MUTED, LINE

def main():
    s=Scene("Elastic sheet baseline","Original pinned finite-element net and a free rigid ball produce MuJoCo contacts, actual vertex positions and measurements. NeDO is a separate future runtime, not connected to the current browser solver.",height=555)
    s.text(40,22,1000,"05 / DEFORMABLE CONTACT BASELINE",24,ACCENT)
    s.box(42,76,304,113,"1. Configure trial","Select stiffness and height\nBounded three-second run",BLUE_BG,"#9eb6cf",BLUE)
    s.box(390,76,300,113,"2. Model compile","81 flex vertices, 128 faces\n32 pinned + rigid ball",CARD)
    s.box(734,76,304,113,"3. Physics step","MuJoCo 4.2 WASM\nElasticity + contact + gravity",GREEN_BG,"#a5cbbb",GREEN)
    s.arrow([(346,132),(390,132)],BLUE);s.arrow([(690,132),(734,132)],GREEN)
    s.box(734,244,304,110,"4. Actual solver state","Read flex vertex positions\nand ball/flex contacts",GREEN_BG,"#a5cbbb",GREEN)
    s.arrow([(886,189),(886,244)],GREEN)
    s.box(390,244,300,110,"5. Render + measure","Indexed Three.js surface\nSag, contact, anchor drift",BLUE_BG,"#9eb6cf",BLUE)
    s.arrow([(734,299),(690,299)],BLUE)
    s.box(42,244,304,110,"6. Save trial JSON","Measured native / WASM\nCompare same settings",ACCENT_BG,"#ddad9d",ACCENT)
    s.arrow([(390,299),(346,299)],ACCENT)
    s.rect(42,410,996,114,CARD,LINE,dash=True)
    s.text(58,424,960,"FUTURE COMPARISON · NOT EXECUTED IN THIS LAB",21,MUTED)
    s.text(58,460,960,"NeDO / Newton requires a separate verified runtime, licensed weights and matched task gates.\nNo neural-solver or GPU-speed claim is attached to this conventional baseline.",19,MUTED)
    s.save("flex-baseline")

if __name__=="__main__":main()
