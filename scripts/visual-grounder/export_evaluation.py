"""Copy exact rendered RGB/independent truth to portable evaluation fixture.
Neither hidden truth nor segmentation is used by the TypeScript inference.
Run after freezing the model, never feed holdout decisions into training.
"""
import argparse,base64,gzip,hashlib,json
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[2];DATA=ROOT/'.cache/visual-grounder';OUT=ROOT/'reports/visual-grounder'
parser=argparse.ArgumentParser();parser.add_argument('split',choices=['val','heldout']);s=parser.parse_args().split
rgb=np.load(DATA/f'{s}.npz')['rgb'];m=json.loads((DATA/f'{s}.json').read_text());digest=hashlib.sha256(rgb.tobytes()).hexdigest()
assert digest=={'val':'dcefc97b9bf0c6581d3b837e1d86db41232ac8606a68a9f558412bda5843f376','heldout':'1a27dc83c5c366e50c7913ec79ae143a894dcbcf257ae789171678d44ce522dd'}[s]
for im,row in zip(rgb,m):row['rgb']=base64.b64encode(im.tobytes()).decode()
result={'split':s,'rows':m,'rgbSha256':digest,'modelSha256':'f6ef88cf7055b8aa0da3e7ab0e47215696e438294d302f7bfc4d93316be69466','pixelLayout':'128x128 RGB bottom-up'}
(OUT/f'{s}-fixtures.json.gz').write_bytes(gzip.compress(json.dumps(result,separators=(',',':')).encode(),compresslevel=9,mtime=0));print(s,len(rgb),digest)
