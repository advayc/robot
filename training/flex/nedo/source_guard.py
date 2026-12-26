"""Audit the exact official NeDO CUDA-selection guard without importing or running NeDO.

Supply the pinned upstream nedo/config.py (source only). The Git blob and SHA-256
checks prevent testing a reimplemented/future guard. Compile only the checked
function AST against a stub representing CUDA unavailable; this is a source
preflight test, not CPU inference, physics or model execution.
"""
from __future__ import annotations
import argparse, ast, hashlib, importlib.util, json, platform, shutil
from types import SimpleNamespace
from pathlib import Path

REV='c9134bfb432291fb196ecbac6e19c8f402718c62'
BLOB='af5e0a262ac18d2d14ffdc96deb55c63ba799b11'
SHA='151e95aa496d74bb4eaea7c6c35a2af1edc4cc0bd1256863571c9be01096bbb6'

def audit(path:Path):
    raw=path.read_bytes();blob=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest();sha=hashlib.sha256(raw).hexdigest()
    if blob!=BLOB or sha!=SHA:raise ValueError('Exact pinned official source fingerprint mismatch.')
    tree=ast.parse(raw);fns=[x for x in tree.body if isinstance(x,ast.FunctionDef) and x.name=='resolve_device'];assert len(fns)==1
    node=fns[0]
    assert not node.decorator_list and not node.args.args and len(node.body)==2
    guard=ast.Module(body=[node],type_ignores=[])
    calls=[]
    def no_cuda():calls.append('torch.cuda.is_available');return False
    def unexpected(*_a):raise AssertionError('CUDA device path must not execute in CPU guard probe.')
    stub=SimpleNamespace(cuda=SimpleNamespace(is_available=no_cuda,current_device=unexpected),device=unexpected)
    scope={'__builtins__':{'RuntimeError':RuntimeError},'torch':stub}
    exec(compile(guard,'pinned_nedo_guard','exec'),scope)
    failed=False;message=''
    try:scope['resolve_device']()
    except RuntimeError as exc:failed=True;message=str(exc)
    assert failed and calls==['torch.cuda.is_available'] and 'CUDA GPU' in message
    return dict(schemaVersion=1,kind='nedo-pinned-cuda-source-guard-audit',sourceRevision=REV,sourcePath='nedo/config.py',gitBlobSha1=blob,sourceSha256=sha,sourceBytes=len(raw),functionLines=[node.lineno,node.end_lineno],probe='AST-extracted exact function with CUDA-unavailable stub, no upstream imports, no checkpoint',guardRejectedCudaUnavailable=failed,observedError=message,observedCalls=calls,localFacts=dict(python=platform.python_version(),torchModulePresent=importlib.util.find_spec('torch') is not None,nvidiaSmiPresent=shutil.which('nvidia-smi') is not None,nvidiaDevicePathPresent=Path('/dev/nvidia0').exists()),releaseEligible=False,nedoSolverExecuted=False,checkpointDownloaded=False)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args();r=audit(a.source);a.out.write_text(json.dumps(r,indent=2,allow_nan=False)+'\n');print(r['observedError'])
if __name__=='__main__':main()
