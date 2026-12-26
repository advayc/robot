"""Create deterministic no-external-fetch source bundle for one bounded task."""
from __future__ import annotations
import argparse,hashlib,json,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def main():
    p=argparse.ArgumentParser();p.add_argument('--official-assets',default=str(ROOT/'public/policies/unitree-g1'))
    p.add_argument('--g1-license',default=str(ROOT/'public/licenses/unitree-g1.txt'));p.add_argument('--output',required=True)
    a=p.parse_args();src=Path(a.official_assets);g1=Path(a.g1_license)
    if sha(src/'velocity.onnx')!='2a66ca6336eadb3c0b34b557763f3e06d01ff8fcf6260dd4cedbd69d6093fc28' or sha(src/'physics.xml')!='e59468e01970adc080fec220da9e00191425aee23325c02ee5f010e8b512944f':
        raise ValueError('Exact pinned licensed external actor/model required')
    files={}
    # Only exact task inputs, no unrelated user project or private files.
    for path in (ROOT/'training/humanoid_badminton').glob('*.py'):files[str(path.relative_to(ROOT))]=path.read_bytes()
    for name in ('physics.xml','velocity.onnx','manifest.json','UNITREE-LICENSE','REFERENCE-LICENSE'):
        files[f'public/policies/unitree-g1/{name}']=(src/name).read_bytes()
    files['public/licenses/unitree-g1.txt']=g1.read_bytes()
    for name in ('public/arena/g1-badminton.xml','scripts/run_badminton_cuda.py','docs/g1-badminton-learning.md','notebooks/Humanoid_badminton_curriculum.ipynb'):
        files[name]=(ROOT/name).read_bytes()
    for name in ('official-tool-footwork.json','distilled-ready-f020.json','ready-functional-f020.json','ready-teacher-f020.json','checkpoints/qualified-distilled-ready-f020.npz'):
        path='reports/sports/badminton-learning/'+name;files[path]=(ROOT/path).read_bytes()
    baseline=json.loads(files['reports/sports/badminton-learning/ready-functional-f020.json'])
    checkpoint=files['reports/sports/badminton-learning/checkpoints/qualified-distilled-ready-f020.npz']
    if hashlib.sha256(checkpoint).hexdigest()!=baseline['checkpointSha256'] or baseline['functionalQualified']!=12:
        raise ValueError('Prior fully qualified actual functional checkpoint required')
    manifest={'schemaVersion':1,'task':'Anchored .20 to .30 native physical readiness PPO, same-source actor; actual CUDA optimizer, CPU MuJoCo physics, paired independent holdout',
              'requiredRuntime':'Python; MuJoCo 4.2.0; NumPy; ONNX; CUDA-enabled PyTorch. No source fetch or install performed by runner.',
              'files':[{'path':name,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)} for name,data in sorted(files.items())]}
    files['SOURCE_MANIFEST.json']=(json.dumps(manifest,indent=2)+'\n').encode()
    out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for name,data in sorted(files.items()):
            item=zipfile.ZipInfo(name,date_time=(2020,1,1,0,0,0));item.compress_type=zipfile.ZIP_DEFLATED
            item.external_attr=0o644<<16
            z.writestr(item,data)
    print(out,out.stat().st_size,sha(out))
if __name__=='__main__':main()
