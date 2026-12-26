"""Reexecute the frozen Spot cases only to identify actual rejected floor-contact geometry.
No gate/calibration changes; original native/WASM results remain authoritative.
"""
from __future__ import annotations
import argparse,hashlib,json
from pathlib import Path
from embodiment_recovery import ROOT,CONFIG,prepare_controller,evaluate


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--reference',type=Path,default=ROOT/'reports/embodiment-benchmark/native.json');parser.add_argument('--out',type=Path,required=True);a=parser.parse_args();bank=json.loads(CONFIG.read_text());reference=json.loads(a.reference.read_text());sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();assert reference['configSha256']==sha(CONFIG)
    spec=next(s for s in bank['models'] if s['id']=='spot-ppo');expected=next(s for s in reference['models'] if s['id']=='spot-ppo');cases={x['id']:x for x in expected['cases']};m,_,_,floor,groups=prepare_controller(spec);allowed={i for g in groups for i in g};identities={};current='';seen={};start=spec['passiveWarmupTicks']*m.opt.timestep+bank['activePreparationSeconds']
    fn=evaluate.__globals__['ground']
    def inspect(m,d,floor,groups):
        value=fn(m,d,floor,groups)
        if d.time>start+1e-9 and value[1]:
            for c in d.contact:
                if c.dist>0:continue
                g=c.geom1 if c.geom2==floor else c.geom2 if c.geom1==floor else -1
                if g<0 or g in allowed:continue
                name=m.geom(g).name;body=m.body(m.geom_bodyid[g]).name;key=str(int(g));identities[key]=dict(geomId=int(g),name=name,body=body,type=int(m.geom_type[g]));seen.setdefault(key,dict(firstTrialSeconds=float(d.time-start),minimumContactDistanceM=float(c.dist)));seen[key]['minimumContactDistanceM']=min(seen[key]['minimumContactDistanceM'],float(c.dist))
        return value
    rows=[];evaluate.__globals__['ground']=inspect
    try:
        for x in bank['scenarios']:
            current=x['id'];seen={};one=dict(bank,scenarios=[x]);r=evaluate(spec,one,prepare_controller(spec))['cases'][0];base=cases[current];assert r['qualified']==base['qualified'] and r['criteria']==base['criteria'];assert bool(seen)==base['anyNonFootGroundContact'];rows.append(dict(id=current,sameOriginalDecision=True,qualified=r['qualified'],nonFootGround=seen));print(current,seen,flush=True)
    finally:evaluate.__globals__['ground']=fn
    report=dict(schemaVersion=1,kind='spot-non-foot-ground-geometry-audit',scope='Native repeated physical diagnostic, same gate and same frozen config. No reclassification or release.',configSha256=sha(CONFIG),originalNativeSha256=sha(a.reference),modelSha256=spec['modelSha256'],releaseEligible=False,geometries=identities,cases=rows);a.out.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
if __name__=='__main__':main()
