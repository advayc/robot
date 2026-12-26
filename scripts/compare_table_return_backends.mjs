/** Predeclared paired independent cross-backend evidence gate. Both reports
 * come from live physics and inference, not physical state playback. */
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
const [dir]=process.argv.slice(2);if(!dir)throw Error('Usage: node scripts/compare_table_return_backends.mjs <contract-dir>')
const native=JSON.parse(await readFile(dir+'/independent-native-same-actor.json','utf8')),wasm=JSON.parse(await readFile(dir+'/independent-wasm.json','utf8')),bank=JSON.parse(await readFile(dir+'/independent-cases.json','utf8'))
assert.equal(native.modelSha256,bank.modelSha256);assert.equal(wasm.modelSha256,bank.modelSha256);assert.equal(native.caseSeed,bank.seed);assert.equal(wasm.caseSeed,bank.seed);assert.equal(native.results.length,12);assert.equal(wasm.results.length,12)
const compare=[];let classified=0,energy=0,grip=0,recovery=0,clearanceCompared=0,clearanceMissing=0,maxClearanceDelta=0,maxLandingDelta=0,clearancePass=0
for(let i=0;i<bank.cases.length;i++){
 const n=native.results[i],w=wasm.results[i],c=bank.cases[i];assert.equal(n.index,c.index);assert.equal(w.index,c.index);assert.equal(n.movingGripQualified,c.movingGripQualified);assert.equal(w.movingGripQualified,c.movingGripQualified)
 if(!c.movingGripQualified){compare.push({index:i,movingGripQualified:false});continue}
 for(const mode of ['active','passive']){const a=n[mode],b=w[mode];const legalMatch=a.legalReturn===b.legalReturn;classified+=Number(legalMatch);energy+=Number(a.actualTableEnergyValid&&b.actualTableEnergyValid);grip+=Number(a.retainedGrip&&b.retainedGrip);recovery+=Number(a.recovered&&b.recovered);let clearanceDelta=null,landingDelta=null,cpass=true
  if((a.outgoingClearanceM===null)!==(b.outgoingClearanceM===null)){clearanceMissing++;cpass=false}else if(a.outgoingClearanceM!==null){clearanceDelta=Math.abs(a.outgoingClearanceM-b.outgoingClearanceM);clearanceCompared++;maxClearanceDelta=Math.max(maxClearanceDelta,clearanceDelta);cpass=clearanceDelta<.02;if(cpass)clearancePass++}
  if(a.outBounce.length&&b.outBounce.length){landingDelta=Math.hypot(...a.outBounce[0].position.map((v,j)=>v-b.outBounce[0].position[j]));maxLandingDelta=Math.max(maxLandingDelta,landingDelta)}
  compare.push({index:i,mode,legalMatch,nativeLegal:a.legalReturn,wasmLegal:b.legalReturn,nativeEnergyValid:a.actualTableEnergyValid,wasmEnergyValid:b.actualTableEnergyValid,nativeGrip:a.retainedGrip,wasmGrip:b.retainedGrip,nativeRecovered:a.recovered,wasmRecovered:b.recovered,clearanceDeltaM:clearanceDelta,clearancePass:cpass,landingDeltaM:landingDelta})
 }}
const summary={modelSha256:bank.modelSha256,seed:bank.seed,contexts:bank.cases.length,physicsCasesCompared:compare.filter(x=>x.mode).length,legalClassificationMatches:classified,allEnergyValid:energy,allGripRetained:grip,allRecovered:recovery,nativeActiveLegal:compare.filter(x=>x.mode==='active'&&x.nativeLegal).length,wasmActiveLegal:compare.filter(x=>x.mode==='active'&&x.wasmLegal).length,nativePassiveLegal:compare.filter(x=>x.mode==='passive'&&x.nativeLegal).length,wasmPassiveLegal:compare.filter(x=>x.mode==='passive'&&x.wasmLegal).length,clearanceToleranceM:.02,clearanceCompared,clearancePass,clearanceMissing,maxClearanceDeltaM:maxClearanceDelta,maxLandingDeltaM:maxLandingDelta,rows:compare}
summary.qualified=summary.physicsCasesCompared===24&&classified===24&&energy===24&&grip===24&&recovery===24&&clearanceMissing===0&&clearancePass===clearanceCompared&&summary.nativePassiveLegal===0&&summary.wasmPassiveLegal===0
await writeFile(dir+'/independent-parity-summary.json',JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify({...summary,rows:undefined}));if(!summary.qualified)process.exitCode=1
