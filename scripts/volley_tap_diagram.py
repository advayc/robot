"""Editable measured upward-tap sensitivity and next physical gate."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
 s=Scene('Exploratory upward tap','The source-derived articulated G1 physically prepares one hand. A separate, uncalibrated contact-compliance variant shortens actual palm contact and permits a small upward release; a second touch does not qualify.',height=605)
 s.text(42,20,990,'11 / UPWARD RELEASE · MATERIAL SENSITIVITY',23,ACCENT)
 s.box(42,76,304,120,'Learned balance','One arm physically prepared\nActual palm height 1.037 m',BLUE_BG,'#9eb6cf',BLUE)
 s.box(390,76,300,120,'Separate contact model','Explicit stiffness/damping\nNot calibrated hand material',CARD)
 s.box(734,76,304,120,'True physical tap','15 ms nominal contact\nUnforced flight −9.81 m/s²',GREEN_BG,'#a5cbbb',GREEN)
 s.arrow([(346,136),(390,136)],BLUE);s.arrow([(690,136),(734,136)],GREEN)
 s.box(42,254,304,126,'Held-out active','16/16 clean upward releases\nMedian vz = .986 m/s',GREEN_BG,'#a5cbbb',GREEN)
 s.box(390,254,300,126,'Matched fixed arm','15/16 clean releases\nMedian vz = .619 m/s',CARD)
 s.box(734,254,304,126,'What still fails','Lateral speed .776 m/s median\nSecond-contact gate 0/48',ACCENT_BG,'#ddad9d',ACCENT)
 s.arrow([(885,196),(885,224),(193,224),(193,254)],GREEN);s.arrow([(540,224),(540,254)],BLUE);s.arrow([(690,317),(734,317)],ACCENT)
 s.box(135,440,364,104,'Keep separate','Research-only compliance\nNot a certified ball-hand model',ACCENT_BG,'#ddad9d',ACCENT)
 s.box(581,440,364,104,'Next physical gate','Larger vertical impulse\nLower lateral deflection, second hit',CARD)
 s.arrow([(885,380),(885,410),(317,410),(317,440)],ACCENT);s.arrow([(499,492),(581,492)],BLUE)
 s.text(42,566,996,'A small repeatable upward tap at low height, not a regulation set, rally or hardware deployment.',18,MUTED)
 s.save('volley-upward-tap')
if __name__=='__main__':main()
