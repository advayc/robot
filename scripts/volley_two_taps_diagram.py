"""Editable measured self-practice two-tap physics and recovery gate."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
 s=Scene('Two real upward taps','An articulated G1 physically taps the same ball twice in a low standing practice exercise. The separate uncalibrated palm material and actual post-release walking recovery are not regulation volleyball.',height=620)
 s.text(42,20,990,'12 / TWO REAL UPWARD CONTACTS · RESEARCH',23,ACCENT)
 s.box(42,76,304,120,'First physical palm tap','Hand solver ticks 32–34\nUpward vz 1.531 m/s',BLUE_BG,'#9eb6cf',BLUE)
 s.box(390,76,300,120,'Contact-free flight','54 solver samples\nMeasured −9.81 m/s²',GREEN_BG,'#a5cbbb',GREEN)
 s.box(734,76,304,120,'Second palm tap','Hand solver ticks 89–91\nUpward vz 1.231 m/s',BLUE_BG,'#9eb6cf',BLUE)
 s.arrow([(346,136),(390,136)],GREEN);s.arrow([(690,136),(734,136)],BLUE)
 s.box(42,254,304,122,'Real learned recovery','Fade arm correction\nWalk back, drift .060 m',GREEN_BG,'#a5cbbb',GREEN)
 s.box(390,254,300,122,'First-tap strict bank','15/16 active · 0/16 fixed\nAll recover under same gate',CARD)
 s.box(734,254,304,122,'Two-tap strict audit','5/16 active · 2/16 control\nNo body/net before floor',ACCENT_BG,'#ddad9d',ACCENT)
 s.arrow([(885,196),(885,225),(193,225),(193,254)],GREEN);s.arrow([(346,315),(390,315)],BLUE);s.arrow([(690,315),(734,315)],ACCENT)
 s.box(135,435,364,108,'Remaining physical fault','Second horizontal 1.576 m/s\nNot enough for controlled third tap',ACCENT_BG,'#ddad9d',ACCENT)
 s.box(581,435,364,108,'Keep scope explicit','Experimental ball/palm material\nSelf-practice, not match rules',CARD)
 s.arrow([(885,376),(885,405),(317,405),(317,435)],ACCENT);s.arrow([(499,490),(581,490)],BLUE)
 s.text(42,568,996,'Finite source-force-limited control, real contacts and Earth gravity; no learned sport or regulation game claim.',18,MUTED)
 s.save('volley-two-taps')
if __name__=='__main__':main()
