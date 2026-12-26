"""Source-only outcome integrity gates; no sports retraining or NeDO execution."""
from pathlib import Path
import hashlib, json, unittest
ROOT=Path(__file__).resolve().parents[1]

def read(path):return json.loads((ROOT/path).read_text())
def sha(path):return hashlib.sha256((ROOT/path).read_bytes()).hexdigest()

class FinalQualificationEvidence(unittest.TestCase):
    def test_loaded_alternating_steps_not_qualified(self):
        base='docs/evidence/g1-loaded-multi-carry/'
        first=read(base+'native-alternating-pilot.json');second=read(base+'native-loaded-recenter-pilot.json')
        self.assertEqual(len(first['trials']),4);self.assertEqual(len(second['trials']),2)
        self.assertTrue(all(not t['success'] and t['ballRespawns']==0 and t['second']['bothHandsFraction']==1 for t in first['trials']+second['trials']))
        for t in second['trials']:
            d=t['second'];self.assertGreater(d['supportedSwingS'],.32);self.assertGreater(d['maxSwingClearanceM'],.016);self.assertGreater(d['leftFootAdvanceM'],.05);self.assertGreater(d['receiverContactTicks'],0);self.assertEqual(d['finalPads'],[4,8]);self.assertGreater(d['finalRootSpeedMps'],.28);self.assertFalse(d['success'])
        self.assertEqual(first['carryPolicySha256'],sha('public/arena/g1-basketball-carry.json'))
    def test_regulation_and_longer_pass_are_negative(self):
        hoop=read('docs/evidence/g1-regulation-hoop/feasibility.json');cases=hoop['cases'];self.assertEqual(len(cases),5)
        self.assertEqual(hoop['hoopCenterM'][2],3.05);self.assertEqual(hoop['gravityMps2'],[0.,0.,-9.81]);self.assertEqual(hoop['sourceModelSha256'],sha('public/arena/g1-basketball-dribble.xml'))
        self.assertTrue(all(c['acquired'] and not c['scored'] and not c['qualified'] and c['actuatorForceExcessN']==0 for c in cases));self.assertLess(max(c['peakBallHeightM'] for c in cases),1.82);self.assertEqual(sum(c['recovered'] for c in cases),2)
        longpass=read('docs/evidence/g1-long-pass/feasibility.json');cases=longpass['nominalCases'];self.assertEqual(len(cases),7);self.assertEqual(longpass['additionalMinActualWorldForwardTravelM'],.15)
        self.assertTrue(all(not c['qualifiesLongerPass'] and c['ballRespawns']==0 and c['maxActuatorLimitExcessNm']==0 for c in cases))
        self.assertTrue(cases[0]['success']);self.assertAlmostEqual(cases[0]['airborneForwardTravelM'],.04007162305333001);self.assertTrue(all(c['firstReceiverContactS'] is None for c in cases[1:]))
    def test_badminton_stops_at_gates_and_raw_hash_inventory(self):
        base='reports/sports/badminton-learning/side-on-residual-pilot/'
        s=read(base+'evidence-summary.json');f=read(base+'final-summary.json');m=read(base+'raw-manifest.json')
        self.assertFalse(f['qualifiedGoalConditionedResidual']);self.assertTrue(f['retainExactFixedBaseline']);self.assertEqual(s['actualRawEpisodesIncludingNominal'],139);self.assertEqual(s['actualTrainingQualifiedImpacts'],88);self.assertEqual(s['independentModerateLegal'],0);self.assertEqual(s['independentBroaderLegal'],0);self.assertEqual(s['independentPassiveActualPassivityQualified'],6);self.assertEqual(s['independentPassiveRetainedAndRecovered'],10);self.assertEqual(s['independentPassiveLegal'],0);self.assertTrue(s['selectedExactlyFixed']);self.assertFalse(s['promotedWeights']);self.assertFalse(s['paidCuda'])
        for n,entry in m.items():
            p=ROOT/(base+n)
            if n.endswith('.gz'):self.assertFalse(p.exists(),'raw result archives retained separately, not bundled')
            else:self.assertEqual(p.stat().st_size,entry['originalBytes']);self.assertEqual(sha(base+n),entry['originalSha256'])
        b='reports/sports/badminton-learning/late-face-feedback/';d=read(b+'final-summary.json');self.assertFalse(d['qualified']);self.assertNotIn('independent',d)
        self.assertEqual([d['development'][k]['legal'] for k in ['baseline','face','phase','combined']],[1,0,0,0]);self.assertTrue(all(z['strictActiveImpact']==4 and z['retainedRecovered']==4 and z['actualImpactPassivity']==4 for z in d['development'].values()))
        for n,entry in read(b+'raw-manifest.json').items():
            p=ROOT/(b+n)
            if n.endswith('.gz'):self.assertFalse(p.exists())
            else:self.assertEqual(p.stat().st_size,entry['uncompressedBytes']);self.assertEqual(sha(b+n),entry['uncompressedSha256'])
    def test_nedo_t4_no_execution(self):
        m=read('reports/flex-portable/nedo-source-manifest.json');f=m['runtimeFollowup'];self.assertEqual(f['decision'],'no-go-unmodified-official-inference-on-T4');self.assertEqual(f['priorProjectColabVerifiedOtherWorkloadsOnly']['computeCapability'],'7.5');self.assertEqual(f['tritonDocumentedMinCudaComputeCapability'],'8.0');self.assertTrue(f['fusedInferenceTritonMandatoryForMatchingNetwork']);self.assertFalse(f['graphDisableAvoidsFusedInference']);self.assertFalse(f['checkpointFetched']);self.assertFalse(f['runtimePreflightExecuted']);self.assertFalse(m['nedoCudaExecuted']);self.assertFalse(m['releaseEligible'])

if __name__=='__main__':unittest.main()
