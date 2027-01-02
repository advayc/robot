// Exact physical two-G1 transfer parity using native-derived reset vectors,
// authored servo contract and actual MuJoCo WASM contact forces.
import fs from 'node:fs';
import { blend, clamp, dt, fileHash, firstPass, loadTransferWorld, norm } from './g1_basketball_transfer_wasm.mjs';

const [xmlPath,policyPath,nativePath,outPath,carryPath,traceMode]=process.argv.slice(2);
if(!outPath)throw Error('Usage: node g1_basketball_pass_wasm.mjs xml policy native-report output [carry-policy] [no-trace]');
const world = await loadTransferWorld(xmlPath, policyPath, nativePath);
const { policy, native } = world;

const carry=carryPath?JSON.parse(fs.readFileSync(carryPath)):null;
if(carry&&(native.carryPolicySha256!==fileHash(carryPath)||native.passPolicySha256!==fileHash(policyPath)||carry.physicsDt!==dt||carry.ballRadiusM!==.12||carry.ballMassKg!==.62))throw Error('exact carry policy mismatch');
function carryThenPass(row,trace=false){
 const {mj, m, d, id, contacts} = world;
 const feet=['left','right'].map(s=>id(1,s+'_ankle_roll_link')),wrists=['left','right'].map(s=>id(1,s+'_wrist_yaw_link'));
 const footPads=['left','right'].map(s=>new Set([0,1,2,3].map(i=>id(5,s+'_contact_'+i))));
 const pos=(x,k)=>Array.from(x.slice(k*3,k*3+3)),worldPos=b=>pos(d.xpos,b);
 const relative=()=>Array.from(d.qpos.slice(72,75)).map((x,i)=>x-(worldPos(wrists[0])[i]+worldPos(wrists[1])[i])/2);
 world.reset(row.reset);
 const ctrl2=Array.from(d.ctrl.slice(29)),initialCtrl=Array.from(d.ctrl.slice(0,29));
 const limits=carry.limits,frames=[],record=()=>{if(trace)frames.push(world.frame());};record();
 const base={seed:row.seed,stress:row.stress,negative:row.negative,valid:true,success:false,ballRespawns:0};
 let settle=null;
 if(native.settleSeconds){
  if(native.settleSeconds!==.6)throw Error('Unrecognized physical acquisition duration');
  let valid=true,qualified=0,floorcount=0,forbidden=0,receiverContact=0,peakTilt=0,minHeight=2,maxExcess=0,reason='completed',o=contacts();
  for(let i=0;i<300;i++){
   d.ctrl.set(initialCtrl,0);d.ctrl.set(ctrl2,29);mj.mj_step(m,d);o=contacts();
   floorcount+=Number(o.floorTouch);forbidden+=Number(o.forbidden);receiverContact+=Number(o.anatomical[1]);minHeight=Math.min(minHeight,d.qpos[2],d.qpos[38]);
   for(let k=0;k<2;k++){const j=36*k;peakTilt=Math.max(peakTilt,Math.acos(clamp(1-2*(d.qpos[j+4]**2+d.qpos[j+5]**2),-1,1)));}
   for(let k=0;k<58;k++)maxExcess=Math.max(maxExcess,d.actuator_force[k]-m.actuator_forcerange[2*k+1],m.actuator_forcerange[2*k]-d.actuator_force[k]);
   valid=valid&&world.finiteState();
   if(i>=200)qualified+=Number(o.named[0].size===2&&o.handForce[0].every(v=>v>.05)&&o.foot.every(s=>s.size===8));record();
   if(!valid||floorcount||forbidden||receiverContact||minHeight<=limits.minPelvisM||peakTilt>=limits.maxTiltRad||maxExcess>1e-6||!o.foot[0].size||!o.foot[1].size){reason='physical-acquisition-envelope';break;}
  }
  if (world.hasWarnings()) valid = false;
  const ballSpeed=norm(Array.from(d.qvel.slice(70,73))),rootSpeeds=[0,1].map(k=>norm(Array.from(d.qvel.slice(35*k,35*k+6))));
  const ok=Boolean(valid&&reason==='completed'&&qualified/100>=.99&&o.named[0].size===2&&o.foot.every(s=>s.size===8)&&o.handForce[0].every(v=>v>.05)&&ballSpeed<.02&&Math.max(...rootSpeeds)<.02);
  settle={success:ok,reason:ok?reason:reason+'-or-final-grip',actualSeconds:d.time,bilateralLoadedGroundedFractionLast200ms:qualified/100,finalPalmForcesN:o.handForce[0],finalPads:o.foot.map(s=>s.size),finalBallSpeedMps:ballSpeed,finalRootSpeedsMps:rootSpeeds,floorTicks:floorcount,forbiddenTicks:forbidden,receiverContactTicks:receiverContact,maxActuatorExcessNm:maxExcess,minRootHeightM:minHeight,maxRootTiltRad:peakTilt};
  if(!ok)return {...base,valid,settle,carry:{success:false,reason:'physical-acquisition-gate'},passAttempted:false,frames};
 }
 const rootStart=Array.from(d.qpos.slice(0,3)),ballStart=Array.from(d.qpos.slice(72,75)),feetStart=feet.map(worldPos),relStart=relative();
 let prev=initialCtrl,ticks=0,both=0,anyhold=0,gap=0,liftStreak=0,longest=0,maxdrift=0,maxlift=0,maxslip=0,floorcount=0,forbidden=0,receiverContact=0,peakForceFraction=0,maxExcess=0,height=[2,2],tilt=[0,0],valid=true,reason='completed',o=contacts();
 if(o.named[0].size!==2||o.foot[0].size!==8||o.foot[1].size!==8||o.floorTouch||o.forbidden||o.anatomical[1])return {...base,...(settle?{settle}:{}),carry:{success:false,reason:'initial-physical-cradle-gate'},passAttempted:false,frames};
 for(const stage of carry.stages){
  const target=row.negative==='no-step'?initialCtrl:stage.target;
  for(let i=0;i<stage.ticks;i++){
   const t=(i+1)/stage.ticks,f=6*t**5-15*t**4+10*t**3;d.ctrl.set(blend(prev,target,f),0);d.ctrl.set(ctrl2,29);mj.mj_step(m,d);ticks++;o=contacts();
   for(let k=0;k<2;k++){const offset=36*k;height[k]=Math.min(height[k],d.qpos[offset+2]);tilt[k]=Math.max(tilt[k],Math.acos(clamp(1-2*(d.qpos[offset+4]**2+d.qpos[offset+5]**2),-1,1)));}
   for(let k=0;k<58;k++){maxExcess=Math.max(maxExcess,d.actuator_force[k]-m.actuator_forcerange[2*k+1],m.actuator_forcerange[2*k]-d.actuator_force[k]);peakForceFraction=Math.max(peakForceFraction,Math.abs(d.actuator_force[k])/Math.max(Math.abs(m.actuator_forcerange[2*k]),Math.abs(m.actuator_forcerange[2*k+1])));}
   valid=valid&&world.finiteState();
   both+=Number(o.named[0].size===2);anyhold+=Number(o.named[0].size>0);gap=o.named[0].size===0?gap+1:0;
   floorcount+=Number(o.floorTouch);forbidden+=Number(o.forbidden);receiverContact+=Number(o.anatomical[1]);
   maxdrift=Math.max(maxdrift,norm(relative().map((v,j)=>v-relStart[j])));
   if(stage.stage.startsWith('swing')){
    const stance=[...o.foot[0]].some(g=>footPads[0].has(g)),swing=[...o.foot[0]].some(g=>footPads[1].has(g));
    const clear=Math.min(...[...footPads[1]].map(g=>d.geom_xpos[3*g+2]-m.geom_size[3*g]));maxlift=Math.max(maxlift,clear);
    maxslip=Math.max(maxslip,norm(worldPos(feet[0]).slice(0,2).map((v,j)=>v-feetStart[0][j])));
    liftStreak=stance&&!swing&&clear>.004?liftStreak+1:0;longest=Math.max(longest,liftStreak);
    if(!stance||maxslip>=limits.maxStanceSlipDuringSwingM)reason='stance-support-gate';
   }
   record();
   if(!valid||floorcount||forbidden||receiverContact||maxdrift>=limits.maxBallRelativeHandDriftM||gap>3||Math.min(d.qpos[2],d.qpos[38])<=limits.minPelvisM||Math.max(...tilt)>=limits.maxTiltRad||peakForceFraction>1.000001||!o.foot[0].size||!o.foot[1].size)reason='physical-possession-envelope';
   if(reason!=='completed')break;
  }
  if(reason!=='completed')break;prev=target;
 }
 if (world.hasWarnings()) valid = false;
 const ballAdvance=d.qpos[72]-ballStart[0],rootAdvance=d.qpos[0]-rootStart[0],footAdvance=worldPos(feet[1])[0]-feetStart[1][0],rootSpeed=norm(Array.from(d.qvel.slice(0,3)));
 const carryOK=Boolean(valid&&reason==='completed'&&ticks===6300&&o.foot.every(s=>s.size===8)&&o.named[0].size===2&&ballAdvance>limits.minBallAdvanceM&&rootAdvance>limits.minRootAdvanceM&&footAdvance>limits.minFootAdvanceM&&maxlift>limits.minSwingClearanceM&&longest*dt>limits.minSupportedSwingS&&both/ticks>=limits.minBothHandFraction&&anyhold===ticks&&rootSpeed<limits.maxFinalRootSpeedMps);
 const result={...base,valid,...(settle?{settle}:{}),passAttempted:carryOK,carry:{success:carryOK,reason:carryOK?reason:reason+'-or-final-gate',ticks,ballAdvanceM:ballAdvance,rootAdvanceM:rootAdvance,swingFootAdvanceM:footAdvance,maxSwingClearanceM:maxlift,supportedSwingS:longest*dt,maxStanceSlipM:maxslip,maxBallRelativeDriftM:maxdrift,bothHandsFraction:both/Math.max(ticks,1),anyHandFraction:anyhold/Math.max(ticks,1),floorTicks:floorcount,forbiddenTicks:forbidden,receiverContactTicks:receiverContact,maxRootTiltRad:tilt,minRootHeightM:height,maxActuatorExcessNm:maxExcess,finalPads:o.foot.map(s=>s.size),finalRootSpeedMps:rootSpeed,elapsedSeconds:d.time}};
 if(!carryOK)return {...result,frames};
 // Same live MjData; transfer continuation cannot reset the world.
 const timing=row.senderTimingJitterS??row.transfer?.senderTimingJitterS;if(!timing)throw Error('Exact seeded transfer timing required');
 const transfer=firstPass(world, {...row, senderTimingJitterS:timing}, {trace, continuation:true}),{frames:transferFrames,...brief}=transfer;
 return {...result,success:transfer.success,valid:transfer.valid,transfer:brief,frames:[...frames,...transferFrames]};
}
function summary(rows){return carry?{episodes:rows.length,carrySuccesses:rows.filter(r=>r.carry.success).length,passAttempts:rows.filter(r=>r.passAttempted).length,completeCarryPasses:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,ballRespawns:0}:{episodes:rows.length,successes:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,falls:rows.filter(r=>Math.min(...r.minRootHeightsM)<.65).length,ballRespawns:0};}
const result={schemaVersion:1,kind:carry?'continuous-two-G1-physical-carry-then-pass-WASM':'two-G1 physical transfer WASM validation',modelSha256:policy.modelSha256,backend:'MuJoCo 4.2 WASM'};
const replay=(row,trace=false)=>carry?carryThenPass(row,trace):firstPass(world, row, {trace});
if(traceMode&&traceMode!=='no-trace')throw Error('Unknown trace mode');
const nom=replay(carry?native.nominal:native.calibratedNominal,traceMode!=='no-trace');const{frames,...nominal}=nom;result[carry?'nominal':'calibratedNominal']=nominal;
if(traceMode!=='no-trace')fs.writeFileSync(outPath+'.trace.json',JSON.stringify({dt,backend:'MuJoCo 4.2 WASM',frames}));console.log('nominal',nominal.success,carry?nominal.transfer?.freeFlightS:nominal.freeFlightS,carry?nominal.transfer?.exclusiveReceiverDualHoldS:nominal.exclusiveReceiverDualHoldS);
for(const category of ['holdout','negative']){
 result[category]={};
 for(const [label,bank] of Object.entries(native[category])){
  const rows=bank.episodes.map(row=>{const{frames,...r}=replay(row);return r;});
  result[category][label]={summary:summary(rows),successAgreement:rows.filter((r,i)=>r.success===bank.episodes[i].success).length,episodes:rows};
  console.log(category,label,summary(rows),'agreement',result[category][label].successAgreement);
 }
}
fs.writeFileSync(outPath,JSON.stringify(result)+'\n');
world.dispose();
