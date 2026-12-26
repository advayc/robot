"""Editable diagram of actual scaled standing-volley curriculum and gates."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
    s=Scene('Scaled standing volley','Licensed G1 locomotion actor keeps the original balance model. A separate physically prepared arm target is tested against a fixed-arm control on the same passive incoming ball.',height=610)
    s.text(40,20,1000,'09 / STANDING VOLLEY FEASIBILITY',24,ACCENT)
    s.box(42,76,304,120,'Frozen learned G1','98 inputs → 29 actions\n5 ms solver, 50 Hz control',BLUE_BG,'#9eb6cf',BLUE)
    s.box(390,76,300,120,'Physical preparation','3 s stand + 3 s arm raise\nOriginal force limits intact',CARD)
    s.box(734,76,304,120,'Ball reset only','270 g · radius 105 mm\nTransparent 1.0 m net',GREEN_BG,'#a5cbbb',GREEN)
    s.arrow([(346,136),(390,136)],BLUE);s.arrow([(690,136),(734,136)],GREEN)
    s.box(42,254,304,126,'Matched stationary arm','Same incoming ball\nCalibration touches net',CARD)
    s.box(390,254,300,126,'Active arm profile','Timed shoulder/elbow change\nCalibration passes cleanly',ACCENT_BG,'#ddad9d',ACCENT)
    s.box(734,254,304,126,'Physical gate','Real hand → free flight\nClear net, in court, recover',GREEN_BG,'#a5cbbb',GREEN)
    s.arrow([(885,196),(885,220),(193,220),(193,254)],GREEN)
    s.arrow([(540,220),(540,254)],ACCENT);s.arrow([(690,317),(734,317)],ACCENT)
    s.box(135,440,364,96,'Initial held-out result','Active 3/12 · fixed 5/12\nNo robust improvement',ACCENT_BG,'#ddad9d',ACCENT)
    s.box(581,440,364,96,'Context selector · held out','Selected 9/24 · fixed 8/24\nNo robust improvement',BLUE_BG,'#9eb6cf',BLUE)
    s.arrow([(886,380),(886,410),(317,410),(317,440)],GREEN);s.arrow([(499,488),(581,488)],BLUE)
    s.text(42,564,996,'Scaled standing contact drill. No regulation net, jumping, learned spike or full rally claim.',18,MUTED)
    s.save('standing-volley')
if __name__=='__main__':main()
