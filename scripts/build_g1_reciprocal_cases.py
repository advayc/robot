"""Build compact public replay-independent reset bank from actual validated native cases."""
import argparse,hashlib,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser(description=__doc__);p.add_argument("--report",type=Path,required=True);a=p.parse_args()
raw=json.loads(a.report.read_text());arena=ROOT/"public/arena"
model=arena/"g1-basketball-pass.xml";first=arena/"g1-basketball-pass.json";reciprocal=arena/"g1-basketball-reciprocal.json"
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
if sha(model)!=raw["modelSha256"] or sha(first)!=raw["firstPassPolicySha256"]:raise ValueError("Report does not match policy/model")
def scenario(row,label,key):
    f=row["firstPass"]
    return {"id":key,"label":label,"seed":row["seed"],"stress":row["stress"],"reset":f["reset"],
            "senderTimingJitterS":f["senderTimingJitterS"],"expectedFirst":f["success"],"expectedExchange":row["success"]}
cases=[scenario(raw["nominal"],"Nominal · verified","nominal")]
for label,bank in raw["holdout"].items():
    for row in bank["episodes"]:
        cases.append(scenario(row,("Calibrated" if label=="calibrated" else "Wider stress")+" · seed "+str(row["seed"]),f"{label}-{row['seed']}"))
out={"schemaVersion":1,"modelSha256":sha(model),"firstPassPolicySha256":sha(first),"reciprocalPolicySha256":sha(reciprocal),"scenarios":cases}
(arena/"g1-basketball-reciprocal-cases.json").write_text(json.dumps(out,separators=(",",":"))+"\n")
