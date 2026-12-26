"""Editable architecture showing actual changed hand dynamics and failure gate."""
from learning_diagrams import Scene,ACCENT,ACCENT_BG,BLUE,BLUE_BG,GREEN,GREEN_BG,CARD,MUTED

def main():
    s=Scene('Articulated G1 hand curriculum','Source-derived real finger joints add mass and contact geometry. The licensed locomotion actor keeps its original 98→29 observation/action ABI; separate finger actuators are physically simulated. The contact probe succeeds but upward sets remain unqualified.',height=625)
    s.text(42,20,990,'10 / ARTICULATED HANDS · PHYSICS QUALIFICATION',23,ACCENT)
    s.box(42,76,304,126,'Licensed base actor','98 features → 29 actions\nExact named actuator channels',BLUE_BG,'#9eb6cf',BLUE)
    s.box(390,76,300,126,'Separate finger servos','14 articulated finger joints\nSource ranges and force limits',CARD)
    s.box(734,76,304,126,'Derived physical model','34.394 kg · 43 actuators\nActual source-support hulls',GREEN_BG,'#a5cbbb',GREEN)
    s.arrow([(346,136),(390,136)],BLUE);s.arrow([(690,136),(734,136)],GREEN)
    s.box(42,258,304,126,'Native + WASM gate','6/6 eight-second commands\n≤1.14 μm endpoint difference',GREEN_BG,'#a5cbbb',GREEN)
    s.box(390,258,300,126,'Passive incoming ball','Actual palm/index contacts\nFinger motor motion ≈1.41 rad',BLUE_BG,'#9eb6cf',BLUE)
    s.box(734,258,304,126,'Matched test bank','12/12 active+fixed contact\nAll receive/set gates fail',ACCENT_BG,'#ddad9d',ACCENT)
    s.arrow([(885,202),(885,227),(193,227),(193,258)],GREEN);s.arrow([(346,321),(390,321)],BLUE);s.arrow([(690,321),(734,321)],ACCENT)
    s.box(135,444,364,104,'Do not promote','Stable low-hand contact ≠ set\nNo trained hand-aware actor',ACCENT_BG,'#ddad9d',ACCENT)
    s.box(581,444,364,104,'Research next','Higher stable arm envelope\nTwo true upward releases',CARD)
    s.arrow([(885,384),(885,415),(317,415),(317,444)],ACCENT);s.arrow([(499,496),(581,496)],BLUE)
    s.text(42,578,996,'Separate research model, not regulation volleyball or physical hardware deployment.',18,MUTED)
    s.save('articulated-volley')
if __name__=='__main__':main()
