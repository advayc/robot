"""Verify exact conventional flex portable traces and the non-executing NeDO plan."""
from pathlib import Path
import hashlib,json,runpy,tempfile,unittest

ROOT=Path(__file__).resolve().parents[1];D=ROOT/'reports/flex-portable'
COMPARE=runpy.run_path(str(ROOT/'training/flex/compare_portable_trace.py'))['compare'];GUARD=runpy.run_path(str(ROOT/'training/flex/nedo/source_guard.py'))['audit']
def read(n):return json.loads((D/n).read_text())

class Evidence(unittest.TestCase):
    def test_exact_source_full_mesh_and_ball_parity(self):
        r=COMPARE(D/'native.json',D/'wasm.json');self.assertEqual(r,read('comparison.json'));self.assertFalse(r['releaseEligible']);self.assertFalse(r['nedoExecuted']);self.assertTrue(r['actualParityPass']);self.assertEqual(r['metrics']['vertexFrames'],61);self.assertEqual(r['metrics']['verticesPerFrame'],81);self.assertEqual(r['metrics']['rigidBallPoseTicks'],1501);self.assertEqual(r['metrics']['maxVertexCoordinateDifferenceM'],0.);self.assertEqual(r['metrics']['maxBallPositionDifferenceM'],0.);self.assertTrue(r['metrics']['exactContactChronology']);self.assertEqual(r['nativeSummary']['contactSteps'],1246);self.assertEqual(r['nativeSummary']['firstContactTick'],140);self.assertAlmostEqual(r['metrics']['nativePreContactGravityMps2'],-9.81,places=3)
        n=read('native.json');self.assertEqual(hashlib.sha256((ROOT/'public/flex/net.xml').read_bytes()).hexdigest(),n['sourceSha256']);self.assertAlmostEqual(n['geometry']['movingVertexMassKg'],.1814814814814815,places=10);self.assertEqual(n['geometry']['declaredFlexMassKg'],.3);self.assertEqual(len(n['geometry']['pins']),32);self.assertAlmostEqual(n['summary']['peakCenterSagM'],.1881478033351648,places=10)
    def test_modified_trace_detects_parity_failure(self):
        with tempfile.TemporaryDirectory() as path:
            p=Path(path)/'bad.json';r=read('wasm.json');r['frames'][1]['verticesM'][0]+=.01;p.write_text(json.dumps(r));self.assertFalse(COMPARE(D/'native.json',p)['actualParityPass']);r=read('wasm.json');r['contactTicks'].pop();p.write_text(json.dumps(r))
            with self.assertRaises(AssertionError):COMPARE(D/'native.json',p)
    def test_guard_and_unexecuted_source_plan(self):
        s=read('nedo-source-manifest.json');g=read('nedo-source-guard.json');self.assertFalse(s['releaseEligible']);self.assertFalse(s['checkpoint']['downloaded']);self.assertFalse(s['checkpoint']['weightUseAndRedistributionCleared']);self.assertFalse(s['proposedSmokeExecuted']);self.assertFalse(s['nedoCudaExecuted']);self.assertFalse(s['externalDatasetsAccessed']);self.assertEqual(s['sourceRevision'],g['sourceRevision']);self.assertEqual(s['sourceGitBlobs']['nedo/config.py'],g['gitBlobSha1']);self.assertTrue(g['guardRejectedCudaUnavailable']);self.assertFalse(g['nedoSolverExecuted']);self.assertEqual(g['observedCalls'],['torch.cuda.is_available'])
        plan=ROOT/s['proposedSmokePlan'];self.assertTrue(s['proposedSmokePlanParsed']);self.assertEqual(hashlib.sha256(plan.read_bytes()).hexdigest(),s['proposedSmokePlanSha256']);text=plan.read_text();self.assertIn('type: cloth_sphere',text);self.assertIn('resolution: 9',text);self.assertIn('layers: 1',text);self.assertIn('steps: 300',text);self.assertNotIn('sequence:',text)
        with tempfile.TemporaryDirectory() as path:
            p=Path(path)/'mutated.py';p.write_text('def resolve_device(): pass\n')
            with self.assertRaises(ValueError):GUARD(p)
if __name__=='__main__':unittest.main()
