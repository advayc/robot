from pathlib import Path
import hashlib
import json

ROOT=Path(__file__).resolve().parents[1]
D=ROOT/'docs/evidence/regulation-dribble/t4'

def load(name, digest):
    data=(D/name).read_bytes()
    assert hashlib.sha256(data).hexdigest() == digest
    return json.loads(data)

def test_exact_colab_two_stage_probe_and_unchanged_candidate():
    probe=load('probe.json','c8536e33d3a802467c7078ff3c746c928834e6df308968628a9d26ea9f8c476c')
    candidate=load('candidate.json','6fa65bc7d4b70c2ac21050d9a0ec4812dfc675c5aba46023504af8bba08a06c1')
    manifest=load('source-manifest.json','1e385c43126642bb3fba0a3bcccabd331763aef4dbf9c605ab693e8f8e61b066')
    for path,digest in manifest['files'].items():
        assert hashlib.sha256((ROOT/path).read_bytes()).hexdigest() == digest
    assert probe['metadata']['device']=='Tesla T4'
    assert 'CUDA MuJoCo Warp' == candidate['metadata']['backend']
    assert probe['train']==[] and len(candidate['train'])==5
    assert sum(len(x['episodes']) for x in candidate['train'])==20
    assert probe['candidateStage2']==candidate['candidateStage2']
    assert probe['frozenFirstStage']==candidate['frozenFirstStage']
    for report in (probe,candidate):
        agreement=0
        for bank in report['evaluation'].values():
            for case in bank.values():
                agreement += case['cycleCountAgreement']
                native=case['native']['episodes']; cuda=case['cuda']['episodes']
                assert len(native)==len(cuda)==4
                assert [p['seed'] for p in native]==[p['seed'] for p in cuda]
                assert not set(report['trainSeeds']).intersection(p['seed'] for p in native)
                assert [p['cycles'] for p in native]==[p['cycles'] for p in cuda]
                for engine in (case['native'],case['cuda']):
                    assert engine['summary']['completedCycles']==3
                    assert engine['summary']['atLeastTwo']==engine['summary']['fullDuration']==engine['summary']['falls']==0
                    assert all(e['valid'] and e['ballRespawns']==0 and e['maxActuatorLimitExcessNm']<=1e-8 for e in engine['episodes'])
        assert agreement==16
