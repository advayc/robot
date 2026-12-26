"""Editable actual two-source-actor teammate contact diagram."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
 s=Scene('Two independent articulated teammates','Two physical G1 bodies and independent source locomotion actors share one actual passive volleyball. Contact-triggered source-actor recovery retains all inter-robot collision geometry.',height=625)
 s.text(42,20,990,'14 / ACTUAL TEAMMATE RECEIVE · TWO G1 ACTORS',23,ACCENT)
 s.box(42,76,304,120,'Teammate A','29 source actor actions\n14 separate finger motors',BLUE_BG,'#9eb6cf',BLUE)
 s.box(390,76,300,120,'Actual shared solver','107 qpos · 104 qvel · 86 motors\n5 ms, Earth gravity',GREEN_BG,'#a5cbbb',GREEN)
 s.box(734,76,304,120,'Teammate B','29 source actor actions\n14 separate finger motors',BLUE_BG,'#9eb6cf',BLUE)
 s.arrow([(346,136),(390,136)],BLUE);s.arrow([(690,136),(734,136)],BLUE)
 s.box(42,254,304,126,'First physical hand','A contact solver 32–34\nUnforced flight 35–91',GREEN_BG,'#a5cbbb',GREEN)
 s.box(390,254,300,126,'Second physical hand','B contact solver 92–94\nUnforced flight 95–221',GREEN_BG,'#a5cbbb',GREEN)
 s.box(734,254,304,126,'Independent recovery','Both support1200/1200\nNo inter-robot collision',CARD)
 s.arrow([(885,196),(885,224),(193,224),(193,254)],GREEN);s.arrow([(346,315),(390,315)],BLUE);s.arrow([(690,315),(734,315)],GREEN)
 s.box(135,435,364,112,'Wider teammate bank','Adaptive 8/16 · static3/16\nFixed B0/16 strict',ACCENT_BG,'#ddad9d',ACCENT)
 s.box(581,435,364,112,'Safer opposite facing','Nominal B vz1.610 / lateral.358\nIndependent stronger gate1/16',CARD)
 s.arrow([(885,380),(885,406),(317,406),(317,435)],ACCENT);s.arrow([(499,491),(581,491)],BLUE)
 s.text(42,578,996,'Actual native/WASM nominal contact parity. Experimental hand material; not regulation team gameplay.',18,MUTED)
 s.save('articulated-teammate')
if __name__=='__main__':main()
