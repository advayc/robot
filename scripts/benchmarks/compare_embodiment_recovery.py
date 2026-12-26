"""Reconcile independent native and WASM physical runs against frozen benchmark parity."""
from __future__ import annotations
import argparse, hashlib, json, math
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def distance(a,b):return math.sqrt(sum((x-y)**2 for x,y in zip(a,b,strict=True)))

def compare(config_path,native_path,wasm_path):
    config=json.loads(config_path.read_text());native=json.loads(native_path.read_text());wasm=json.loads(wasm_path.read_text());assert config['releaseEligible'] is False and native['releaseEligible'] is False and wasm['releaseEligible'] is False
    cfg_sha=sha(config_path);assert native['configSha256']==wasm['configSha256']==cfg_sha;assert native['runtime']['engine']==wasm['runtime']['engine']=='4.2.0' and not native['runtime']['renderer'] and not wasm['runtime']['renderer']
    expected=[x['id'] for x in config['scenarios']];specs={x['id']:x for x in config['models']};threshold=config['parity'];models=[]
    assert [x['id'] for x in native['models']]==[x['id'] for x in wasm['models']]==list(specs)
    for n,w in zip(native['models'],wasm['models'],strict=True):
        s=specs[n['id']];assert n['modelSha256']==w['modelSha256']==s['modelSha256'] and n['manifestSha256']==w['manifestSha256']==s['manifestSha256'] and n['onnxSha256']==w['onnxSha256']==s.get('onnxSha256')
        assert n['physicsDt']==w['physicsDt'] and n['controlDt']==w['controlDt'] and n['footGroups']==w['footGroups'];assert [x['id'] for x in n['cases']]==[x['id'] for x in w['cases']]==expected
        cases=[]
        for a,b in zip(n['cases'],w['cases'],strict=True):
            assert a['qualified']==all(a['criteria'].values()) and b['qualified']==all(b['criteria'].values());assert a['physicsTicks']==b['physicsTicks'] and a['controlUpdates']==b['controlUpdates'];assert len(a['trace'])==len(b['trace'])
            diff=[];support=[]
            for x,y in zip(a['trace'],b['trace'],strict=True):
                assert abs(x['t']-y['t'])<1e-8;diff.append(distance(x['rootM'],y['rootM']));support.append(abs(x['supportFraction']-y['supportFraction']))
            row=dict(id=a['id'],nativeQualified=a['qualified'],wasmQualified=b['qualified'],sameDecision=a['qualified']==b['qualified'],criteriaDifferences=[k for k in a['criteria'] if a['criteria'][k]!=b['criteria'][k]],maxRootTrajectoryDifferenceM=max(diff,default=0.),maxSampledSupportFractionDifference=max(support,default=0.),peakTiltDifferenceRad=abs(a['peakTiltRad']-b['peakTiltRad']),finalHeightRatioDifference=abs(a['finalHeightRatio']-b['finalHeightRatio']),finalSpeedDifferenceMps=abs(a['finalRootSpeedMps']-b['finalRootSpeedMps']),initialRootVelocityDifference=distance(a['initialRootVelocity'],b['initialRootVelocity']))
            row['parityPass']=bool(row['sameDecision'] and row['maxRootTrajectoryDifferenceM']<=threshold['maxRootTrajectoryDifferenceM'] and row['peakTiltDifferenceRad']<=threshold['maxPeakTiltDifferenceRad'] and row['finalHeightRatioDifference']<=threshold['maxFinalHeightRatioDifference'] and row['finalSpeedDifferenceMps']<=threshold['maxFinalSpeedDifferenceMps']);cases.append(row)
        assert n['trials']==w['trials']==len(cases);assert n['qualified']==sum(x['nativeQualified'] for x in cases);assert w['qualified']==sum(x['wasmQualified'] for x in cases)
        models.append(dict(id=n['id'],nativeQualified=n['qualified'],wasmQualified=w['qualified'],trials=len(cases),matchedDecisions=sum(x['sameDecision'] for x in cases),parityPassed=sum(x['parityPass'] for x in cases),maxRootTrajectoryDifferenceM=max(x['maxRootTrajectoryDifferenceM'] for x in cases),maxPeakTiltDifferenceRad=max(x['peakTiltDifferenceRad'] for x in cases),maxFinalHeightRatioDifference=max(x['finalHeightRatioDifference'] for x in cases),maxFinalSpeedDifferenceMps=max(x['finalSpeedDifferenceMps'] for x in cases),nativeFailures=[dict(id=x['id'],failed=[k for k,v in x['criteria'].items() if not v]) for x in n['cases'] if not x['qualified']],wasmFailures=[dict(id=x['id'],failed=[k for k,v in x['criteria'].items() if not v]) for x in w['cases'] if not x['qualified']],timing=dict(native=n['timing'],wasm=w['timing']),cases=cases))
    return dict(schemaVersion=1,kind='embodiment-recovery-native-wasm-comparison',configSha256=cfg_sha,nativeReportSha256=sha(native_path),wasmReportSha256=sha(wasm_path),sourceCommit=config['sourceCommit'],sourceTree=config['sourceTree'],seed=config['seed'],scope=config['scope'],releaseEligible=False,parityThresholds=threshold,deviceNote='Recorded wall times include controller/inference, solver and diagnostics on shared CPU under concurrent work; no renderer, no GPU, not a throughput ranking. Native ONNX reference and WASM ONNX runtime are different inference implementations.',models=models)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--config',type=Path,default=ROOT/'reports/embodiment-benchmark/config.json');p.add_argument('--native',type=Path,required=True);p.add_argument('--wasm',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args();r=compare(a.config,a.native,a.wasm);a.out.write_text(json.dumps(r,indent=2,allow_nan=False)+'\n');print([(x['id'],x['nativeQualified'],x['wasmQualified'],x['matchedDecisions'],x['parityPassed'],x['maxRootTrajectoryDifferenceM']) for x in r['models']])
if __name__=='__main__':main()
