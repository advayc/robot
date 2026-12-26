"""Fetch only pinned, licensed Brunson simulation source, assets and safe numeric weights.

No pickle checkpoint, videos, hardware code, or external scripts are executed.
Each GitHub source/asset blob is verified against the pinned Git tree SHA;
official HF NPZ is SHA-256 verified and loaded only with allow_pickle=False.
"""
from __future__ import annotations
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import urllib.request
import urllib.parse

GITHUB_REPO="AmoghShrivastava/g1-brunson"
GITHUB_REV="ad6b8b5ee002eda437036b0c7985860c865e2786"
HF_REPO="AmoghShrivastava1/g1-brunson"
HF_REV="69b3c46d09d5c7b1222fd0ff444bd19214f4dd6a"
NPZ_SHA="804ce63ae116c93725b9b1eaa5140d8f31b8ea524cf6e76b9f9d7a301ea8e7d0"
NPZ_SIZE=927972
ONNX_SHA="efc4ade24b126898e95a70db25fecd434b159bcffe7c1382b616399baf804605"
ONNX_SIZE=926349
SOURCES={"LICENSE","NOTICES.md","README.md","arena-policy.json","policy.py","dribble_env.py",
         "train.py","requirements-train.txt","export_policy.py","evaluate_mjx.py"}


def get(url,timeout=60):
    request=urllib.request.Request(url,headers={"User-Agent":"G1-simulation-research/1.0"})
    with urllib.request.urlopen(request,timeout=timeout) as response:
        return response.read()


def fetch(output):
    output=Path(output).resolve()
    output.mkdir(parents=True,exist_ok=True)
    tree=json.loads(get(f"https://api.github.com/repos/{GITHUB_REPO}/git/trees/{GITHUB_REV}?recursive=1"))
    if tree.get("truncated") or tree.get("sha") is None:
        raise ValueError("Incomplete pinned Git tree")
    items=[x for x in tree["tree"] if x["type"]=="blob" and
           (x["path"] in SOURCES or x["path"].startswith("assets/"))]
    if sum(x["size"] for x in items)>35_000_000:
        raise ValueError("Unexpectedly large source/asset subset")

    def one(item):
        path=item["path"];dest=(output/path).resolve()
        if output not in dest.parents:
            raise ValueError("Unsafe upstream path")
        data=dest.read_bytes() if dest.exists() else get(f"https://raw.githubusercontent.com/{GITHUB_REPO}/{GITHUB_REV}/"+urllib.parse.quote(path))
        git_sha=hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()
        if git_sha!=item["sha"] or len(data)!=item["size"]:
            raise ValueError(f"Git blob checksum mismatch: {path}")
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_bytes(data)
        return {"path":path,"gitBlobSha1":git_sha,"sha256":hashlib.sha256(data).hexdigest(),"size":len(data)}

    with ThreadPoolExecutor(max_workers=4) as pool:
        files=list(pool.map(one,items))
    raw=(output/"policy_weights.npz").read_bytes() if (output/"policy_weights.npz").exists() else get(f"https://huggingface.co/{HF_REPO}/resolve/{HF_REV}/policy_weights.npz")
    if len(raw)!=NPZ_SIZE or hashlib.sha256(raw).hexdigest()!=NPZ_SHA:
        raise ValueError("Official HF NPZ checksum mismatch")
    (output/"policy_weights.npz").write_bytes(raw)
    onnx=(output/"policy.onnx").read_bytes() if (output/"policy.onnx").exists() else get(f"https://huggingface.co/{HF_REPO}/resolve/{HF_REV}/policy.onnx")
    if len(onnx)!=ONNX_SIZE or hashlib.sha256(onnx).hexdigest()!=ONNX_SHA:
        raise ValueError("Official ONNX checksum mismatch")
    (output/"policy.onnx").write_bytes(onnx)
    manifest={"sourceRepository":GITHUB_REPO,"sourceRevision":GITHUB_REV,"sourceLicense":"MIT",
              "robotAssetsLicense":"BSD-3-Clause Unitree Robotics; see upstream NOTICES.md",
              "weightRepository":HF_REPO,"weightRevision":HF_REV,"weightLicense":"MIT (official model card)",
              "weights":{"path":"policy_weights.npz","sha256":NPZ_SHA,"size":NPZ_SIZE},
              "onnx":{"path":"policy.onnx","sha256":ONNX_SHA,"size":ONNX_SIZE},
              "externalPickleDownloaded":False,"downloadedFiles":files}
    (output/"source-manifest.json").write_text(json.dumps(manifest,indent=2)+"\n")
    print(f"Verified {len(files)} pinned source/asset blobs and safe-format NPZ",flush=True)
    return manifest


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out",type=Path,required=True)
    fetch(p.parse_args().out)
