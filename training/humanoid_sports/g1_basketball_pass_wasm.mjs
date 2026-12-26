// Exact physical two-G1 transfer parity using native-derived reset vectors,
// authored servo contract and actual MuJoCo WASM contact forces.
import fs from 'node:fs';
import crypto from 'node:crypto';
import getMujoco from '@mujoco/mujoco';

const [xmlPath,policyPath,nativePath,outPath,carryPath,traceMode]=process.argv.slice(2);
if(!outPath)throw Error('Usage: node g1_basketball_pass_wasm.mjs xml policy native-report output [carry-policy] [no-trace]');
const policy=JSON.parse(fs.readFileSync(policyPath)),native=JSON.parse(fs.readFileSync(nativePath));
const xml=fs.readFileSync(xmlPath);
if(crypto.createHash('sha256').update(xml).digest('hex')!==policy.modelSha256||native.modelSha256!==policy.modelSha256)throw Error('model hash mismatch');
const mj=await getMujoco(),vfs=new mj.MjVFS();vfs.addBuffer('paired.xml',new Uint8Array(xml));
const m=mj.MjModel.mj_loadXML('paired.xml',vfs),d=new mj.MjData(m),force=new mj.DoubleBuffer(6);
if(m.nq!==79||m.nv!==76||m.nu!==58||m.neq!==0||Math.abs(m.opt.timestep-.002)>1e-12)throw Error('wrong two-G1 physics ABI');
const id=(type,name)=>{const i=mj.mj_name2id(m,type,name);if(i<0)throw Error('missing '+name);return i;};
const ball=id(5,'sports_ball'),floor=id(5,'floor');
const hands=['','receiver_'].map(p=>['left','right'].map(s=>id(5,p+s+'_rubber_hand_contact')));
const wristBodies=['','receiver_'].map(p=>new Set(['left','right'].map(s=>id(1,p+s+'_wrist_yaw_link'))));
const pads=['','receiver_'].map(p=>new Set(['left','right'].flatMap(s=>[0,1,2,3].map(i=>id(5,p+s+'_contact_'+i)))));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=x=>{const t=clamp(x,0,1);return t*t*(3-2*t);};
const blend=(a,b,f)=>a.map((x,i)=>x+(b[i]-x)*f);
const norm=a=>Math.hypot(...a);
const g=policy.captureGate;
const dt=.002;
function run(row,trace=false,continuation=false){
 const timing=row.senderTimingJitterS;
 let [spacing,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur]=policy.controller.parameters;
 sd+=timing[0];openstart+=timing[1];
 const ctrl=continuation?Array.from(d.ctrl.slice(0,29)):policy.sourceCradle.initial.ctrl,receiverCtrl=continuation?Array.from(d.ctrl.slice(29)):ctrl,negative=row.negative;
 const target=ctrl.slice(),opened=ctrl.slice();let r0=receiverCtrl.slice();const r1=receiverCtrl.slice();
 for(const off of [15,22]){const sign=off===15?1:-1;
  target[off]=sp;target[off+3]=se;
  opened[off+1]=sign*openroll;opened[off]=-.40;opened[off+3]=1.;
  r0[off]=rp;r0[off+3]=re;r0[off+1]=sign*rr;r0[off+4]=sign*rw;
  r1[off]=cp;r1[off+3]=ce;r1[off+1]=sign*rr;r1[off+4]=sign*rw;
 }
 if(negative==='fixed-ready-receiver')r0=receiverCtrl.slice();
 if(!continuation){mj.mj_resetData(m,d);d.qpos.set(row.reset.qpos);d.qvel.set(row.reset.qvel);d.ctrl.set(row.reset.ctrl);mj.mj_forward(m,d);}else if(d.time<=0)throw Error("Live carry prerequisite required");
 const phaseStart=d.time;
 let receiverStamp=null,firstReceiver=null,lastSender=null,sReleasePos=null,sReleaseVel=null,rInPos=null,rInVel=null;
 let holdSteps=0,senderHolds=0,dualHold=0,maxDual=0,peakHands=[[0,0],[0,0]],endForces=[0,0],minHeight=[2,2],maxTilt=[0,0],maxExcess=0;
 let floorTicks=0,forbiddenTicks=0,everS=new Set(),everR=new Set(),lastPads=[new Set(),new Set()],freeAcc=[],prevClear=false,prevVz=d.qvel[72],prevAnat=[false,false],valid=true;const events=[],frames=[];
 if(trace&&!continuation)frames.push({time:phaseStart,qpos:Array.from(d.qpos),ctrl:Array.from(d.ctrl)});
 for(let i=0;i<Math.round(policy.timeoutSeconds/dt);i++){
  const t=i*dt,s=smooth((t-.6)/sd),ret=smooth((t-1.3)/1.);
  const pre=blend(blend(ctrl,target,s),ctrl,ret),op=smooth((t-openstart)/opendur);
  const sender=negative==='no-release'?ctrl:blend(pre,opened,op);
  const recv=receiverStamp===null||negative==='fixed-ready-receiver'||negative==='fixed-prepared-receiver'?r0:blend(r0,r1,smooth((t-receiverStamp)/cdur));
  d.ctrl.set(sender,0);d.ctrl.set(blend(receiverCtrl,recv,smooth(t/.5)),29);mj.mj_step(m,d);
  if(!Array.from(d.qpos).every(Number.isFinite)||!Array.from(d.qvel).every(Number.isFinite)||!Array.from(d.actuator_force).every(Number.isFinite)){valid=false;break;}
  const pos=Array.from(d.qpos.slice(72,75)),vel=Array.from(d.qvel.slice(70,73)),contacts=[new Set(),new Set()],anat=[false,false],handForce=[[0,0],[0,0]];let floorTouch=false,forbidden=false;lastPads=[new Set(),new Set()];
  const vec=d.contact;
  for(let j=0;j<d.ncon;j++){const ct=vec.get(j);try{
   if(ct.dist>0)continue;
   const a=ct.geom1,b=ct.geom2;
   if(a===floor||b===floor){const other=a===floor?b:a;for(let k=0;k<2;k++)if(pads[k].has(other))lastPads[k].add(other);}
   if(a!==ball&&b!==ball)continue;
   const other=a===ball?b:a,body=m.geom_bodyid[other];
   if(other===floor)floorTouch=true;
   else if(wristBodies[0].has(body)||wristBodies[1].has(body)){
    const k=wristBodies[0].has(body)?0:1;anat[k]=true;
    const h=hands[k].indexOf(other);
    if(h>=0){contacts[k].add(h);mj.mj_contactForce(m,d,j,force);handForce[k][h]=Math.max(handForce[k][h],force.GetView()[0]);}
   }else forbidden=true;
  }finally{ct.delete();}}vec.delete();
  for(let k=0;k<2;k++)for(let h=0;h<2;h++)peakHands[k][h]=Math.max(peakHands[k][h],handForce[k][h]);
  endForces=handForce[1];floorTicks+=Number(floorTouch);forbiddenTicks+=Number(forbidden);
  if(t<.6){holdSteps++;senderHolds+=Number(contacts[0].size===2);}
  else{
   for(const h of contacts[0])everS.add(h);for(const h of contacts[1])everR.add(h);
   if(anat[0]){lastSender=d.time;sReleasePos=pos.slice();sReleaseVel=vel.slice();}
   if(anat[1]&&firstReceiver===null){firstReceiver=d.time;rInPos=pos.slice();rInVel=vel.slice();receiverStamp=t;}
   const clear=!anat[0]&&!anat[1]&&!floorTouch&&!forbidden&&lastSender!==null&&firstReceiver===null;
   if(prevClear&&clear)freeAcc.push((vel[2]-prevVz)/dt);
   prevClear=clear;dualHold=!anat[0]&&contacts[1].size===2&&firstReceiver!==null?dualHold+1:0;maxDual=Math.max(maxDual,dualHold);
   if(anat[0]!==prevAnat[0]||anat[1]!==prevAnat[1])events.push({time:d.time,senderAnatomicalContact:anat[0],receiverAnatomicalContact:anat[1],position:pos,velocity:vel,namedHandContactCounts:contacts.map(x=>x.size)});
  }
  prevAnat=anat;prevVz=vel[2];
  for(let k=0;k<2;k++){const o=36*k;minHeight[k]=Math.min(minHeight[k],d.qpos[o+2]);maxTilt[k]=Math.max(maxTilt[k],Math.acos(clamp(1-2*(d.qpos[o+4]**2+d.qpos[o+5]**2),-1,1)));}
  for(let a=0;a<58;a++)maxExcess=Math.max(maxExcess,d.actuator_force[a]-m.actuator_forcerange[2*a+1],m.actuator_forcerange[2*a]-d.actuator_force[a]);
  if(trace)frames.push({time:d.time,qpos:Array.from(d.qpos),ctrl:Array.from(d.ctrl)});
  if(Math.min(d.qpos[2],d.qpos[38])<.65||pos[2]<.14||Math.abs(pos[1])>.5||pos[0]>spacing+.4)break;
 }
 const warnings=d.warning;for(let i=0;i<warnings.size();i++){const w=warnings.get(i);if(w.number)valid=false;w.delete();}
 const gap=firstReceiver===null||lastSender===null?null:firstReceiver-lastSender;
 const travel=sReleasePos===null||rInPos===null?null:norm(rInPos.map((x,i)=>x-sReleasePos[i]));
 const horizontal=sReleasePos===null||rInPos===null?null:rInPos[0]-sReleasePos[0];
 const hold=dualHold*dt,speed=norm(Array.from(d.qvel.slice(70,73)));
 const rootSpeeds=[0,1].map(k=>norm(Array.from(d.qvel.slice(35*k,35*k+6)))),finalPads=lastPads.map(s=>s.size);
 const avg=freeAcc.length?freeAcc.reduce((a,b)=>a+b,0)/freeAcc.length:null;
 const success=Boolean(valid&&senderHolds/Math.max(holdSteps,1)>=g.initialDualFraction&&everS.size===2&&everR.size===2&&
   gap!==null&&gap>=g.minimumFreeFlightS&&travel!==null&&travel>=g.minimumAirborneTravelM&&horizontal!==null&&horizontal>=.015&&sReleaseVel[0]>.03&&floorTicks===0&&forbiddenTicks===0&&avg!==null&&Math.abs(avg+9.81)<.05&&hold>=g.exclusiveDualHoldS&&speed<=g.maxBallSpeedMps&&endForces.every(f=>f>.05)&&Math.min(...minHeight)>=g.minimumRootHeightM&&Math.max(...maxTilt)<=g.maximumTiltRad&&Math.min(...finalPads)>=g.minimumFootPads&&maxExcess<=g.maxActuatorExcessNm&&Math.max(...rootSpeeds)<.1);
 return {...(continuation?{continuedFromActualState:true,phaseStartS:phaseStart,phaseElapsedS:d.time-phaseStart}:{}),seed:row.seed,stress:row.stress,negative,valid,success,ballRespawns:0,senderDualHoldFraction:senderHolds/Math.max(holdSteps,1),senderHands:everS.size,receiverHands:everR.size,lastSenderContactS:lastSender,firstReceiverContactS:firstReceiver,freeFlightS:gap,releasePosition:sReleasePos,releaseVelocity:sReleaseVel,receiverArrivalPosition:rInPos,receiverArrivalVelocity:rInVel,airborneTravelM:travel,airborneForwardTravelM:horizontal,meanFreeFlightAccelerationMps2:avg,exclusiveReceiverDualHoldS:hold,peakExclusiveDualHoldS:maxDual*dt,finalReceiverPalmNormalForcesN:endForces,peakPalmNormalForcesN:peakHands,maxActuatorLimitExcessNm:maxExcess,floorContactTicks:floorTicks,forbiddenBallContactTicks:forbiddenTicks,minRootHeightsM:minHeight,maxRootTiltsRad:maxTilt,finalRootSpeedsMps:rootSpeeds,finalFootPads:finalPads,finalBallPosition:Array.from(d.qpos.slice(72,75)),finalBallSpeedMps:speed,elapsedSeconds:d.time,events,frames};
}
const carry=carryPath?JSON.parse(fs.readFileSync(carryPath)):null;
if(carry&&(native.carryPolicySha256!==crypto.createHash('sha256').update(fs.readFileSync(carryPath)).digest('hex')||native.passPolicySha256!==crypto.createHash('sha256').update(fs.readFileSync(policyPath)).digest('hex')||carry.physicsDt!==dt||carry.ballRadiusM!==.12||carry.ballMassKg!==.62))throw Error('exact carry policy mismatch');
function carryThenPass(row,trace=false){
 const feet=['left','right'].map(s=>id(1,s+'_ankle_roll_link')),wrists=['left','right'].map(s=>id(1,s+'_wrist_yaw_link'));
 const footPads=['left','right'].map(s=>new Set([0,1,2,3].map(i=>id(5,s+'_contact_'+i))));
 const pos=(x,k)=>Array.from(x.slice(k*3,k*3+3)),worldPos=b=>pos(d.xpos,b);
 const relative=()=>Array.from(d.qpos.slice(72,75)).map((x,i)=>x-(worldPos(wrists[0])[i]+worldPos(wrists[1])[i])/2);
 const contacts=()=>{
  const hs=[new Set(),new Set()],anat=[false,false],foot=[new Set(),new Set()],handForce=[[0,0],[0,0]];let floorTouch=false,forbidden=false;const vec=d.contact;
  for(let j=0;j<d.ncon;j++){const ct=vec.get(j);try{
   if(ct.dist>0)continue;const a=ct.geom1,b=ct.geom2;
   if(a===floor||b===floor){const o=a===floor?b:a;for(let k=0;k<2;k++)if(pads[k].has(o))foot[k].add(o);}
   if(a!==ball&&b!==ball)continue;const o=a===ball?b:a,body=m.geom_bodyid[o];
   if(o===floor)floorTouch=true;
   else if(wristBodies[0].has(body)||wristBodies[1].has(body)){const k=wristBodies[0].has(body)?0:1;anat[k]=true;const h=hands[k].indexOf(o);if(h>=0){hs[k].add(h);mj.mj_contactForce(m,d,j,force);handForce[k][h]=Math.max(handForce[k][h],force.GetView()[0]);}}
   else forbidden=true;
  }finally{ct.delete();}}vec.delete();return {hs,anat,foot,handForce,floorTouch,forbidden};
 };
 mj.mj_resetData(m,d);d.qpos.set(row.reset.qpos);d.qvel.set(row.reset.qvel);d.ctrl.set(row.reset.ctrl);mj.mj_forward(m,d);
 const ctrl2=Array.from(d.ctrl.slice(29)),initialCtrl=Array.from(d.ctrl.slice(0,29));
 const limits=carry.limits,frames=[],record=()=>{if(trace)frames.push({time:d.time,qpos:Array.from(d.qpos),ctrl:Array.from(d.ctrl)});};record();
 const base={seed:row.seed,stress:row.stress,negative:row.negative,valid:true,success:false,ballRespawns:0};
 let settle=null;
 if(native.settleSeconds){
  if(native.settleSeconds!==.6)throw Error('Unrecognized physical acquisition duration');
  let valid=true,qualified=0,floorcount=0,forbidden=0,receiverContact=0,peakTilt=0,minHeight=2,maxExcess=0,reason='completed',o=contacts();
  for(let i=0;i<300;i++){
   d.ctrl.set(initialCtrl,0);d.ctrl.set(ctrl2,29);mj.mj_step(m,d);o=contacts();
   floorcount+=Number(o.floorTouch);forbidden+=Number(o.forbidden);receiverContact+=Number(o.anat[1]);minHeight=Math.min(minHeight,d.qpos[2],d.qpos[38]);
   for(let k=0;k<2;k++){const j=36*k;peakTilt=Math.max(peakTilt,Math.acos(clamp(1-2*(d.qpos[j+4]**2+d.qpos[j+5]**2),-1,1)));}
   for(let k=0;k<58;k++)maxExcess=Math.max(maxExcess,d.actuator_force[k]-m.actuator_forcerange[2*k+1],m.actuator_forcerange[2*k]-d.actuator_force[k]);
   valid=valid&&Array.from(d.qpos).every(Number.isFinite)&&Array.from(d.qvel).every(Number.isFinite)&&Array.from(d.actuator_force).every(Number.isFinite);
   if(i>=200)qualified+=Number(o.hs[0].size===2&&o.handForce[0].every(v=>v>.05)&&o.foot.every(s=>s.size===8));record();
   if(!valid||floorcount||forbidden||receiverContact||minHeight<=limits.minPelvisM||peakTilt>=limits.maxTiltRad||maxExcess>1e-6||!o.foot[0].size||!o.foot[1].size){reason='physical-acquisition-envelope';break;}
  }
  const warning=d.warning;for(let i=0;i<warning.size();i++){const w=warning.get(i);if(w.number)valid=false;w.delete();}
  const ballSpeed=norm(Array.from(d.qvel.slice(70,73))),rootSpeeds=[0,1].map(k=>norm(Array.from(d.qvel.slice(35*k,35*k+6))));
  const ok=Boolean(valid&&reason==='completed'&&qualified/100>=.99&&o.hs[0].size===2&&o.foot.every(s=>s.size===8)&&o.handForce[0].every(v=>v>.05)&&ballSpeed<.02&&Math.max(...rootSpeeds)<.02);
  settle={success:ok,reason:ok?reason:reason+'-or-final-grip',actualSeconds:d.time,bilateralLoadedGroundedFractionLast200ms:qualified/100,finalPalmForcesN:o.handForce[0],finalPads:o.foot.map(s=>s.size),finalBallSpeedMps:ballSpeed,finalRootSpeedsMps:rootSpeeds,floorTicks:floorcount,forbiddenTicks:forbidden,receiverContactTicks:receiverContact,maxActuatorExcessNm:maxExcess,minRootHeightM:minHeight,maxRootTiltRad:peakTilt};
  if(!ok)return {...base,valid,settle,carry:{success:false,reason:'physical-acquisition-gate'},passAttempted:false,frames};
 }
 const rootStart=Array.from(d.qpos.slice(0,3)),ballStart=Array.from(d.qpos.slice(72,75)),feetStart=feet.map(worldPos),relStart=relative();
 let prev=initialCtrl,ticks=0,both=0,anyhold=0,gap=0,liftStreak=0,longest=0,maxdrift=0,maxlift=0,maxslip=0,floorcount=0,forbidden=0,receiverContact=0,peakForceFraction=0,maxExcess=0,height=[2,2],tilt=[0,0],valid=true,reason='completed',o=contacts();
 if(o.hs[0].size!==2||o.foot[0].size!==8||o.foot[1].size!==8||o.floorTouch||o.forbidden||o.anat[1])return {...base,...(settle?{settle}:{}),carry:{success:false,reason:'initial-physical-cradle-gate'},passAttempted:false,frames};
 for(const stage of carry.stages){
  const target=row.negative==='no-step'?initialCtrl:stage.target;
  for(let i=0;i<stage.ticks;i++){
   const t=(i+1)/stage.ticks,f=6*t**5-15*t**4+10*t**3;d.ctrl.set(blend(prev,target,f),0);d.ctrl.set(ctrl2,29);mj.mj_step(m,d);ticks++;o=contacts();
   for(let k=0;k<2;k++){const offset=36*k;height[k]=Math.min(height[k],d.qpos[offset+2]);tilt[k]=Math.max(tilt[k],Math.acos(clamp(1-2*(d.qpos[offset+4]**2+d.qpos[offset+5]**2),-1,1)));}
   for(let k=0;k<58;k++){maxExcess=Math.max(maxExcess,d.actuator_force[k]-m.actuator_forcerange[2*k+1],m.actuator_forcerange[2*k]-d.actuator_force[k]);peakForceFraction=Math.max(peakForceFraction,Math.abs(d.actuator_force[k])/Math.max(Math.abs(m.actuator_forcerange[2*k]),Math.abs(m.actuator_forcerange[2*k+1])));}
   valid=valid&&Array.from(d.qpos).every(Number.isFinite)&&Array.from(d.qvel).every(Number.isFinite)&&Array.from(d.actuator_force).every(Number.isFinite);
   both+=Number(o.hs[0].size===2);anyhold+=Number(o.hs[0].size>0);gap=o.hs[0].size===0?gap+1:0;
   floorcount+=Number(o.floorTouch);forbidden+=Number(o.forbidden);receiverContact+=Number(o.anat[1]);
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
 const warnings=d.warning;for(let i=0;i<warnings.size();i++){const w=warnings.get(i);if(w.number)valid=false;w.delete();}
 const ballAdvance=d.qpos[72]-ballStart[0],rootAdvance=d.qpos[0]-rootStart[0],footAdvance=worldPos(feet[1])[0]-feetStart[1][0],rootSpeed=norm(Array.from(d.qvel.slice(0,3)));
 const carryOK=Boolean(valid&&reason==='completed'&&ticks===6300&&o.foot.every(s=>s.size===8)&&o.hs[0].size===2&&ballAdvance>limits.minBallAdvanceM&&rootAdvance>limits.minRootAdvanceM&&footAdvance>limits.minFootAdvanceM&&maxlift>limits.minSwingClearanceM&&longest*dt>limits.minSupportedSwingS&&both/ticks>=limits.minBothHandFraction&&anyhold===ticks&&rootSpeed<limits.maxFinalRootSpeedMps);
 const result={...base,valid,...(settle?{settle}:{}),passAttempted:carryOK,carry:{success:carryOK,reason:carryOK?reason:reason+'-or-final-gate',ticks,ballAdvanceM:ballAdvance,rootAdvanceM:rootAdvance,swingFootAdvanceM:footAdvance,maxSwingClearanceM:maxlift,supportedSwingS:longest*dt,maxStanceSlipM:maxslip,maxBallRelativeDriftM:maxdrift,bothHandsFraction:both/Math.max(ticks,1),anyHandFraction:anyhold/Math.max(ticks,1),floorTicks:floorcount,forbiddenTicks:forbidden,receiverContactTicks:receiverContact,maxRootTiltRad:tilt,minRootHeightM:height,maxActuatorExcessNm:maxExcess,finalPads:o.foot.map(s=>s.size),finalRootSpeedMps:rootSpeed,elapsedSeconds:d.time}};
 if(!carryOK)return {...result,frames};
 // Same live MjData; transfer continuation cannot reset the world.
 const timing=row.senderTimingJitterS??row.transfer?.senderTimingJitterS;if(!timing)throw Error('Exact seeded transfer timing required');
 const transfer=run({...row, senderTimingJitterS:timing},trace,true),{frames:transferFrames,...brief}=transfer;
 return {...result,success:transfer.success,valid:transfer.valid,transfer:brief,frames:[...frames,...transferFrames]};
}
function summary(rows){return carry?{episodes:rows.length,carrySuccesses:rows.filter(r=>r.carry.success).length,passAttempts:rows.filter(r=>r.passAttempted).length,completeCarryPasses:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,ballRespawns:0}:{episodes:rows.length,successes:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,falls:rows.filter(r=>Math.min(...r.minRootHeightsM)<.65).length,ballRespawns:0};}
const result={schemaVersion:1,kind:carry?'continuous-two-G1-physical-carry-then-pass-WASM':'two-G1 physical transfer WASM validation',modelSha256:policy.modelSha256,backend:'MuJoCo 4.2 WASM'};
const replay=(row,trace=false)=>carry?carryThenPass(row,trace):run(row,trace);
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
fs.writeFileSync(outPath,JSON.stringify(result)+'\n');force.delete();d.delete();m.delete();vfs.delete();
