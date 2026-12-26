"""Save exact native RGB and truth for independent TypeScript replay."""
import argparse,base64,gzip,hashlib,json
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[2];DATA=ROOT/'.cache/visual-grounder-v2';OUT=ROOT/'reports/visual-grounder-v2'
p=argparse.ArgumentParser();p.add_argument('split',choices=['val','heldout']);args=p.parse_args();s=args.split
rgb=np.load(DATA/f'{s}.npz')['rgb'];rows=json.loads((DATA/f'{s}.json').read_text());assert len(rows)=={'val':120,'heldout':192}[s]
for im,row in zip(rgb,rows):row['rgb']=base64.b64encode(im.tobytes()).decode()
a={'schema':1,'split':s,'renderSeed':{'val':85132,'heldout':85133}[s],'rows':rows,'rgbSha256':hashlib.sha256(rgb.tobytes()).hexdigest(),'pixelLayout':'128x128 RGB bottom-up'}
(OUT/f'{s}-fixtures.json.gz').write_bytes(gzip.compress(json.dumps(a,separators=(',',':')).encode(),compresslevel=9,mtime=0));print(s,len(rows),a['rgbSha256'])
