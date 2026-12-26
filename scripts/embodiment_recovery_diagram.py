"""Generate the actual cross-embodiment physical benchmark architecture."""
from learning_diagrams import Scene, ACCENT, ACCENT_BG, BLUE, BLUE_BG, GREEN, GREEN_BG, CARD, MUTED

def main():
    s=Scene('Matched stationary recovery benchmark','Four distinct exact simulation models share the same kinematic reset-velocity bank, source controllers, physical gate and simulation-time duration. Independently execute native CPU and WASM CPU. Count failures, compare per-case decisions and sampled root trajectories. Keep timing separately; do not rank different masses or capabilities.',height=670)
    s.text(42,20,990,'CROSS-EMBODIMENT / MATCHED RESET RECOVERY',23,ACCENT)
    s.box(42,76,304,118,'Frozen input bank','Seed 20270119 · 13 cases\nSame reset velocities',BLUE_BG,'#9eb6cf',BLUE)
    s.box(390,76,300,118,'Exact source contracts','G1 · Go2 · Spot · quad\nUnchanged controls and assets',CARD)
    s.box(734,76,304,118,'Real trial boundary','2s active stand prep\n3s physical recovery',GREEN_BG,'#a5cbbb',GREEN)
    s.arrow([(346,134),(390,134)],BLUE);s.arrow([(690,134),(734,134)],GREEN)
    s.box(42,250,304,132,'Native CPU','Actual MuJoCo 4.2\nG1 / Go2 / quad: 13 each',GREEN_BG,'#a5cbbb',GREEN)
    s.box(390,250,300,132,'WASM CPU','Actual independent replay\n52/52 parity gates match',BLUE_BG,'#9eb6cf',BLUE)
    s.box(734,250,304,132,'Common physical gate','Height/tilt/settling/contact\nSpot 6/13 strict both',ACCENT_BG,'#ddad9d',ACCENT)
    s.arrow([(885,194),(885,224),(193,224),(193,250)],GREEN);s.arrow([(346,316),(390,316)],BLUE);s.arrow([(690,316),(734,316)],ACCENT)
    s.box(42,435,470,118,'Evidence per case','Real sampled root trajectory\nIdentical decisions, seven Spot failures',CARD)
    s.box(568,435,470,118,'Timing separately','Recorded wall vs simulated time\nNo renderer, no GPU, no ranking',CARD)
    s.arrow([(885,382),(885,407),(277,407),(277,435)],ACCENT);s.arrow([(885,382),(885,407),(803,407),(803,435)],BLUE)
    s.text(42,594,996,'Same reset velocity is not the same impulse or body-scale challenge. No cross-body leaderboard or hardware claim.',18,MUTED)
    s.save('embodiment-recovery-benchmark')

if __name__=='__main__':main()
