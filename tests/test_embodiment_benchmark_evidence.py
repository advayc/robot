"""Verify the exact same physical recovery bank and actual native/WASM evidence."""
from pathlib import Path
import hashlib,json,runpy,tempfile,unittest

ROOT=Path(__file__).resolve().parents[1]
D=ROOT/'reports/embodiment-benchmark'
COMPARE=runpy.run_path(str(ROOT/'scripts/benchmarks/compare_embodiment_recovery.py'))['compare']

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def read(name):return json.loads((D/name).read_text())

class Evidence(unittest.TestCase):
    def test_exact_input_assets_and_observed_both_runtimes(self):
        c=read('config.json');self.assertEqual(sha(D/'config.json'),'c256df2d3df1ee70f4e57b95ed68de40b46d02e0d15fbdba533f9552c322a38f');self.assertEqual(c['seed'],20270119);self.assertFalse(c['releaseEligible']);self.assertEqual(len(c['models']),4);self.assertEqual(len(c['scenarios']),13)
        for s in c['models']:
            for k in ('model','manifest','onnx'):
                if k in s:self.assertEqual(sha(ROOT/s[k]),s[k+'Sha256'])
        r=COMPARE(D/'config.json',D/'native.json',D/'wasm.json');self.assertEqual(r,read('comparison.json'));self.assertFalse(r['releaseEligible']);self.assertEqual([(x['id'],x['nativeQualified'],x['wasmQualified'],x['matchedDecisions'],x['parityPassed']) for x in r['models']],[('g1-official',13,13,13,13),('go2-pd',13,13,13,13),('spot-ppo',6,6,13,13),('quad-t4-ppo',13,13,13,13)])
        self.assertEqual(sum(x['parityPassed'] for x in r['models']),52)
        for n,w in zip(read('native.json')['models'],read('wasm.json')['models'],strict=True):
            for a,b in zip(n['cases'],w['cases'],strict=True):
                self.assertEqual(len(a['trace']),30);self.assertEqual(len(b['trace']),30);self.assertAlmostEqual(a['simulatedSeconds'],3.,places=7);self.assertAlmostEqual(b['simulatedSeconds'],3.,places=7);self.assertEqual(a['criteria'],b['criteria'])
        spot=next(x for x in r['models'] if x['id']=='spot-ppo');self.assertEqual(len(spot['nativeFailures']),7);self.assertEqual(spot['nativeFailures'],spot['wasmFailures']);self.assertTrue(all(x['failed']==['ground'] for x in spot['nativeFailures']))
    def test_spot_geometry_audit_repeats_all_original_decisions(self):
        a=read('spot-floor-audit.json');r=read('native.json');n=next(m for m in r['models'] if m['id']=='spot-ppo');self.assertEqual(a['configSha256'],sha(D/'config.json'));self.assertEqual(a['originalNativeSha256'],sha(D/'native.json'));self.assertFalse(a['releaseEligible'])
        self.assertEqual(set(a['geometries']),{'3','6','9','12'});self.assertTrue(all(g['name']=='' and g['type']==7 and g['body'].endswith('_lleg') for g in a['geometries'].values()));self.assertEqual(len(a['cases']),13)
        for x,y in zip(a['cases'],n['cases'],strict=True):
            self.assertTrue(x['sameOriginalDecision']);self.assertEqual(x['qualified'],y['qualified']);self.assertEqual(bool(x['nonFootGround']),y['anyNonFootGroundContact'])

    def test_rejects_one_backend_compared_with_itself(self):
        for name in ("native.json", "wasm.json"):
            with self.assertRaises(AssertionError):
                COMPARE(D/"config.json", D/name, D/name)

    def test_rejects_agreement_on_missing_or_contradictory_measurements(self):
        with tempfile.TemporaryDirectory() as tmp:
            for patch in (
                {"trace": []}, {"criteria": {}}, {"physicsTicks": 0}, {"finalRootSpeedMps": 100},
                {"finalRootSpeedMps": -1}, {"peakTiltRad": -1}, {"initialRootVelocity": []},
                {"initialRootVelocity": [float("nan")] * 6}, {"warning": True},
                {"finalSupportFraction": 0}, {"windowSupportFraction": 0}, {"finalYawRateRadps": 1},
            ):
                paths = []
                for name in ("native.json", "wasm.json"):
                    report = read(name)
                    report["models"][0]["cases"][0].update(patch)
                    path = Path(tmp) / name
                    path.write_text(json.dumps(report))
                    paths.append(path)
                with self.subTest(patch=patch), self.assertRaises(AssertionError):
                    COMPARE(D/"config.json", *paths)

    def test_mutated_success_or_mismatched_config_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'mutated.json';r=read('native.json');r['models'][0]['cases'][0]['qualified']=False;p.write_text(json.dumps(r))
            with self.assertRaises(AssertionError):COMPARE(D/'config.json',p,D/'wasm.json')
            r=read('native.json');r['configSha256']='0'*64;p.write_text(json.dumps(r))
            with self.assertRaises(AssertionError):COMPARE(D/'config.json',p,D/'wasm.json')
            r=read('native.json');r['models'][0]['cases'][0]['trace'].pop();p.write_text(json.dumps(r))
            with self.assertRaises(AssertionError):COMPARE(D/'config.json',p,D/'wasm.json')

if __name__=='__main__':unittest.main()
