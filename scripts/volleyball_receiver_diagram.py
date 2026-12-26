"""Editable research-only actual release-state receiver curriculum diagram."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
 s=Scene('Isolated receive curriculum','Measure the actual release from A in a full pair; reset a physical B-only curriculum with the exact captured B state, ball spin and source actor history. Assess independent contexts; do not confuse isolated skill with two-player performance.',height=625)
 s.text(42,20,990,'15 / ACTUAL RELEASE · ISOLATED RECEIVER',23,ACCENT)
 s.box(42,76,304,120,'Real source pair','Two independent G1s\n50 actual healthy A releases',BLUE_BG,'#9eb6cf',BLUE)
 s.box(390,76,300,120,'Capture at A release','B pose, velocity, controls\nBall pose, velocity and spin',GREEN_BG,'#a5cbbb',GREEN)
 s.box(734,76,304,120,'Reset once','Remove A only\nNo writes during play',BLUE_BG,'#9eb6cf',BLUE)
 s.arrow([(346,136),(390,136)],BLUE);s.arrow([(690,136),(734,136)],BLUE)
 s.box(42,254,304,126,'Source B actor','98→29 learned locomotion\n14 physical finger controls',GREEN_BG,'#a5cbbb',GREEN)
 s.box(390,254,300,126,'Observe and adjust','Actual ballistic intercept\nBounded arm control',GREEN_BG,'#a5cbbb',GREEN)
 s.box(734,254,304,126,'Independent evaluation','24 actual source contexts\nContact, flight, recovery',CARD)
 s.arrow([(885,196),(885,224),(193,224),(193,254)],GREEN);s.arrow([(346,315),(390,315)],BLUE);s.arrow([(690,315),(734,315)],GREEN)
 s.box(135,435,364,112,'Strong clean upward set','Active 6/24 · static 6/24\nFixed B 0/24',ACCENT_BG,'#ddad9d',ACCENT)
 s.box(581,435,364,112,'Physical recovery','Active22 · static18 · fixed16\nNot robust; full pair still required',CARD)
 s.arrow([(885,380),(885,406),(317,406),(317,435)],ACCENT);s.arrow([(499,491),(581,491)],BLUE)
 s.text(42,578,996,'Experimental material; isolated diagnostic only. No learned sports policy, regulation match or physical hardware.',18,MUTED)
 s.save('volleyball-receiver-curriculum')
if __name__=='__main__':main()
