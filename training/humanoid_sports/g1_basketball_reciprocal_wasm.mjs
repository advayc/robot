// Exact physical two-G1 transfer parity using native-derived reset vectors,
// authored servo contract and actual MuJoCo WASM contact forces.
import fs from 'node:fs';
import { blend, clamp, dt, fileHash, firstPass, loadTransferWorld, norm, smooth } from './g1_basketball_transfer_wasm.mjs';

const [xmlPath,policyPath,reciprocalPath,nativePath,outPath,thirdPath]=process.argv.slice(2);
if(!outPath)throw Error('Usage: node g1_basketball_reciprocal_wasm.mjs xml first-policy reciprocal-policy native-report output [third-policy]');
const world = await loadTransferWorld(xmlPath, policyPath, nativePath);
const { policy, native } = world;
const g = policy.captureGate;

// Continue the SAME physical d used by the first pass; no reset/state edits.
const reciprocal=JSON.parse(fs.readFileSync(reciprocalPath));
if(reciprocal.modelSha256!==policy.modelSha256||reciprocal.firstPassPolicySha256!==fileHash(policyPath))throw Error('reciprocal contract mismatch');
const third=thirdPath?JSON.parse(fs.readFileSync(thirdPath)):null;
if(third&&third.reciprocalPolicySha256!==fileHash(reciprocalPath))throw Error('third contract mismatch');
function reciprocalReturn(row,first,frames,thirdLeg=false){
 const {mj, m, d, contacts} = world;
 const holder=thirdLeg?0:1,receiver=1-holder,label=thirdLeg?'third':'return',attemptKey=label+'Attempted';
 const result={seed:row.seed,stress:row.stress,negative:row.negative,[thirdLeg?'reciprocal':'firstPass']:first,success:false,ballRespawns:0};
 if(!first.success)return {...result,[attemptKey]:false,valid:first.valid,reason:thirdLeg?'reciprocal-failed':'first-pass-failed'};
 const ready=policy.sourceCradle.initial.ctrl,forward=policy.controller.parameters,prepStart=d.time,prepSeconds=thirdLeg?third.preparationSeconds:reciprocal.preparationSeconds,initial=Array.from(d.qpos.slice(72,75));
 const a=ready.slice(),b=ready.slice();
 for(const off of [15,22]){const sign=off===15?1:-1;a[off]=forward[7];a[off+3]=forward[8];a[off+1]=sign*forward[9];a[off+4]=sign*forward[10];}
 const target=thirdLeg?[...b,...a]:[...a,...b],previous=Array.from(d.ctrl);
 const diag={peak:[[0,0],[0,0]],endForce:[[0,0],[0,0]],pads:[0,0],maxExcess:0,height:[2,2],tilt:[0,0],valid:true};
 function diagnostics(info){
  for(let k=0;k<2;k++){for(let h=0;h<2;h++)diag.peak[k][h]=Math.max(diag.peak[k][h],info.handForce[k][h]);
   const o=36*k;diag.height[k]=Math.min(diag.height[k],d.qpos[o+2]);diag.tilt[k]=Math.max(diag.tilt[k],Math.acos(clamp(1-2*(d.qpos[o+4]**2+d.qpos[o+5]**2),-1,1)));}
  diag.endForce=info.handForce;diag.pads=info.foot.map(x=>x.size);
  for(let j=0;j<58;j++)diag.maxExcess=Math.max(diag.maxExcess,d.actuator_force[j]-m.actuator_forcerange[2*j+1],m.actuator_forcerange[2*j]-d.actuator_force[j]);
  diag.valid&&=world.finiteState();
 }
 const record=()=>{if(frames)frames.push(world.frame());};
 let prepBoth=0,prepAny=0,prepOther=0,prepFloor=0,prepForbidden=0;
 const ticks=Math.round(prepSeconds/dt);
 for(let i=0;i<ticks;i++){
  d.ctrl.set(blend(previous,target,smooth((i+1)*dt/prepSeconds)));mj.mj_step(m,d);
  const o=contacts();diagnostics(o);prepBoth+=Number(o.named[holder].size===2);prepAny+=Number(o.named[holder].size>0);prepOther+=Number(o.anatomical[receiver]);prepFloor+=Number(o.floorTouch);prepForbidden+=Number(o.forbidden);record();
 }
 const prepOk=prepBoth/ticks>=.7&&prepAny/ticks>=.95&&prepOther===0&&prepFloor===0&&prepForbidden===0&&diag.valid;
 result.preparation={seconds:prepSeconds,startTimeS:prepStart,endTimeS:d.time,bothHolderHandsFraction:prepBoth/ticks,anyHolderHandFraction:prepAny/ticks,otherRobotContactTicks:prepOther,floorContactTicks:prepFloor,forbiddenContactTicks:prepForbidden,startBall:initial,endBall:Array.from(d.qpos.slice(72,75)),passed:prepOk};
 if(!prepOk)return {...result,[attemptKey]:false,valid:diag.valid,reason:'physical-preparation-failed'};
 const start=d.time,q=thirdLeg?third.parameters:reciprocal.reverseParameters;
 const [,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur]=q;
 const baseSender=target.slice(holder*29,holder*29+29),baseReceiver=target.slice(receiver*29,receiver*29+29),swing=baseSender.slice(),opened=baseSender.slice(),r0=baseReceiver.slice(),r1=baseReceiver.slice();
 for(const off of [15,22]){const sign=off===15?1:-1;swing[off]=sp;swing[off+3]=se;opened[off+1]=sign*openroll;opened[off]=-.40;opened[off+3]=1.;r0[off]=rp;r0[off+3]=re;r0[off+1]=sign*rr;r0[off+4]=sign*rw;r1[off]=cp;r1[off+3]=ce;r1[off+1]=sign*rr;r1[off+4]=sign*rw;}
 let firstRec=null,lastSend=null,stamp=null,releasePos=null,releaseVel=null,arrivalPos=null,arrivalVel=null;
 let dual=0,peakdual=0,senderHold=0,floorcount=0,othercount=0,everSend=new Set(),everRec=new Set(),freeacc=[],prevClear=false,prevVz=d.qvel[72],prevAnat=[false,false];const events=[];
 for(let i=0;i<Math.round((thirdLeg?third.seconds:reciprocal.returnSeconds)/dt);i++){
  const t=i*dt,s=smooth((t-.6)/sd),r=smooth((t-1.3)/1.),op=smooth((t-openstart)/opendur);
  const send=blend(blend(baseSender,swing,s),baseSender,r);
  d.ctrl.set(row.negative===('no-'+label+'-release')?baseSender:blend(send,opened,op),holder*29);
  const recv=stamp===null||row.negative===('fixed-'+label+'-receiver')?r0:blend(r0,r1,smooth((t-stamp)/cdur));d.ctrl.set(blend(baseReceiver,recv,smooth(t/.5)),receiver*29);
  mj.mj_step(m,d);const o=contacts();diagnostics(o);const pos=Array.from(d.qpos.slice(72,75)),vel=Array.from(d.qvel.slice(70,73)),anat=o.anatomical;
  floorcount+=Number(o.floorTouch);othercount+=Number(o.forbidden);
  if(t<.6)senderHold+=Number(o.named[holder].size===2);
  else{
   for(const h of o.named[holder])everSend.add(h);for(const h of o.named[receiver])everRec.add(h);
   if(anat[holder]){lastSend=d.time;releasePos=pos.slice();releaseVel=vel.slice();}
   if(anat[receiver]&&firstRec===null){firstRec=d.time;arrivalPos=pos.slice();arrivalVel=vel.slice();stamp=t;}
   const clear=!anat[0]&&!anat[1]&&!o.floorTouch&&!o.forbidden&&lastSend!==null&&firstRec===null;
   if(prevClear&&clear)freeacc.push((vel[2]-prevVz)/dt);prevClear=clear;
   dual=o.named[receiver].size===2&&!anat[holder]&&firstRec!==null?dual+1:0;peakdual=Math.max(peakdual,dual);
   if(anat[0]!==prevAnat[0]||anat[1]!==prevAnat[1])events.push({timeS:d.time,anatomicalContacts:anat,ballPosition:pos,ballVelocity:vel,namedHandCounts:o.named.map(x=>x.size)});
  }
  prevAnat=anat;prevVz=vel[2];record();
  if(!diag.valid||Math.min(d.qpos[2],d.qpos[38])<.65||pos[2]<.14||Math.abs(pos[1])>.5||(thirdLeg?pos[0]>1.4:pos[0]<-.4))break;
 }
 const valid = !world.hasWarnings() && diag.valid;
 const flight=firstRec===null||lastSend===null?null:firstRec-lastSend,travel=releasePos===null||arrivalPos===null?null:norm(arrivalPos.map((x,i)=>x-releasePos[i]));
 const travelX=releasePos===null||arrivalPos===null?null:(thirdLeg?arrivalPos[0]-releasePos[0]:releasePos[0]-arrivalPos[0]),acc=freeacc.length?freeacc.reduce((a,b)=>a+b,0)/freeacc.length:null;
 const speed=norm(Array.from(d.qvel.slice(70,73))),rootSpeed=[0,1].map(k=>norm(Array.from(d.qvel.slice(35*k,35*k+6))));
 const success=Boolean(valid&&senderHold/300>=g.initialDualFraction&&everSend.size===2&&everRec.size===2&&flight!==null&&flight>=g.minimumFreeFlightS&&travel!==null&&travel>=g.minimumAirborneTravelM&&travelX!==null&&travelX>=.015&&(thirdLeg?releaseVel[0]>.03:releaseVel[0]<-.03)&&acc!==null&&Math.abs(acc+9.81)<.05&&floorcount===0&&othercount===0&&dual*dt>=g.exclusiveDualHoldS&&speed<=g.maxBallSpeedMps&&diag.endForce[receiver].every(f=>f>.05)&&Math.min(...diag.height)>=g.minimumRootHeightM&&Math.max(...diag.tilt)<=g.maximumTiltRad&&Math.min(...diag.pads)>=g.minimumFootPads&&diag.maxExcess<=g.maxActuatorExcessNm&&Math.max(...rootSpeed)<.1);
 return {...result,[attemptKey]:true,valid,success,reason:success?'caught':label+'-gate-failed',[label]:{startTimeS:start,endTimeS:d.time,senderBothHoldFraction:senderHold/300,senderHands:everSend.size,receiverHands:everRec.size,lastSenderContactS:lastSend,firstReceiverContactS:firstRec,freeFlightS:flight,airborneTravelM:travel,[thirdLeg?'airborneForwardTravelM':'airborneBackwardTravelM']:travelX,releasePosition:releasePos,releaseVelocity:releaseVel,arrivalPosition:arrivalPos,arrivalVelocity:arrivalVel,meanFreeFlightAccelerationMps2:acc,exclusiveReceiverDualHoldS:dual*dt,peakDualHoldS:peakdual*dt,floorContactTicks:floorcount,forbiddenBallContactTicks:othercount,peakPalmForcesN:diag.peak,finalReceiverPalmForcesN:diag.endForce[receiver],maxActuatorLimitExcessNm:diag.maxExcess,minRootHeightsM:diag.height,maxRootTiltsRad:diag.tilt,finalRootSpeedsMps:rootSpeed,finalFootPads:diag.pads,finalBallPosition:Array.from(d.qpos.slice(72,75)),finalBallSpeedMps:speed,events}};
}
function replay(row,trace=false){
 const base=third?row.reciprocal:row;const first=firstPass(world, base.firstPass, {trace}),{frames,...brief}=first;
 const second=reciprocalReturn(base,brief,trace?frames:null);
 return {result:third?reciprocalReturn(row,second,trace?frames:null,true):second,frames};
}
const output={schemaVersion:1,kind:third?'continuous-three-transfer-two-G1-WASM':'continuous-two-G1-reciprocal-WASM',modelSha256:policy.modelSha256,backend:'MuJoCo 4.2 WASM'};
const nom=replay(native.nominal,true);output.nominal=nom.result;
fs.writeFileSync(outPath+'.trace.json',JSON.stringify({dt,backend:'MuJoCo 4.2 WASM',frames:nom.frames}));
console.log(third?'third nominal':'reciprocal nominal',nom.result.success,nom.result[third?'third':'return']?.freeFlightS,nom.result[third?'third':'return']?.exclusiveReceiverDualHoldS);
for(const category of ['holdout','negative']){
 output[category]={};
 for(const [label,bank] of Object.entries(native[category])){
  const rows=bank.episodes.map(row=>replay(row).result);
  const summ=third?{episodes:rows.length,reciprocalPasses:rows.filter(r=>r.reciprocal.success).length,thirdAttempts:rows.filter(r=>r.thirdAttempted).length,tripleExchanges:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,ballRespawns:0}:{episodes:rows.length,firstPasses:rows.filter(r=>r.firstPass.success).length,returnAttempts:rows.filter(r=>r.returnAttempted).length,completeExchanges:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,ballRespawns:0};
  output[category][label]={summary:summ,successAgreement:rows.filter((r,i)=>r.success===bank.episodes[i].success).length,episodes:rows};
  console.log('reciprocal',category,label,summ,'agreement',output[category][label].successAgreement);
 }
}
fs.writeFileSync(outPath,JSON.stringify(output)+'\n');
world.dispose();
