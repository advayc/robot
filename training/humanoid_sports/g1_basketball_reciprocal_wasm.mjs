// Exact physical two-G1 transfer parity using native-derived reset vectors,
// authored servo contract and actual MuJoCo WASM contact forces.
import fs from 'node:fs';
import crypto from 'node:crypto';
import getMujoco from '@mujoco/mujoco';

const [xmlPath,policyPath,reciprocalPath,nativePath,outPath,thirdPath]=process.argv.slice(2);
if(!outPath)throw Error('Usage: node g1_basketball_reciprocal_wasm.mjs xml first-policy reciprocal-policy native-report output [third-policy]');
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
function run(row,trace=false){
 const timing=row.senderTimingJitterS;
 let [spacing,sp,se,sd,openstart,openroll,opendur,rp,re,rr,rw,cp,ce,cdur]=policy.controller.parameters;
 sd+=timing[0];openstart+=timing[1];
 const ctrl=policy.sourceCradle.initial.ctrl,negative=row.negative;
 const target=ctrl.slice(),opened=ctrl.slice();let r0=ctrl.slice();const r1=ctrl.slice();
 for(const off of [15,22]){const sign=off===15?1:-1;
  target[off]=sp;target[off+3]=se;
  opened[off+1]=sign*openroll;opened[off]=-.40;opened[off+3]=1.;
  r0[off]=rp;r0[off+3]=re;r0[off+1]=sign*rr;r0[off+4]=sign*rw;
  r1[off]=cp;r1[off+3]=ce;r1[off+1]=sign*rr;r1[off+4]=sign*rw;
 }
 if(negative==='fixed-ready-receiver')r0=ctrl.slice();
 mj.mj_resetData(m,d);d.qpos.set(row.reset.qpos);d.qvel.set(row.reset.qvel);d.ctrl.set(row.reset.ctrl);mj.mj_forward(m,d);
 let receiverStamp=null,firstReceiver=null,lastSender=null,sReleasePos=null,sReleaseVel=null,rInPos=null,rInVel=null;
 let holdSteps=0,senderHolds=0,dualHold=0,maxDual=0,peakHands=[[0,0],[0,0]],endForces=[0,0],minHeight=[2,2],maxTilt=[0,0],maxExcess=0;
 let floorTicks=0,forbiddenTicks=0,everS=new Set(),everR=new Set(),lastPads=[new Set(),new Set()],freeAcc=[],prevClear=false,prevVz=d.qvel[72],prevAnat=[false,false],valid=true;const events=[],frames=[];
 if(trace)frames.push({time:0,qpos:Array.from(d.qpos),ctrl:Array.from(d.ctrl)});
 for(let i=0;i<Math.round(policy.timeoutSeconds/dt);i++){
  const t=i*dt,s=smooth((t-.6)/sd),ret=smooth((t-1.3)/1.);
  const pre=blend(blend(ctrl,target,s),ctrl,ret),op=smooth((t-openstart)/opendur);
  const sender=negative==='no-release'?ctrl:blend(pre,opened,op);
  const recv=receiverStamp===null||negative==='fixed-ready-receiver'||negative==='fixed-prepared-receiver'?r0:blend(r0,r1,smooth((t-receiverStamp)/cdur));
  d.ctrl.set(sender,0);d.ctrl.set(blend(ctrl,recv,smooth(t/.5)),29);mj.mj_step(m,d);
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
 return {seed:row.seed,stress:row.stress,negative,valid,success,ballRespawns:0,senderDualHoldFraction:senderHolds/Math.max(holdSteps,1),senderHands:everS.size,receiverHands:everR.size,lastSenderContactS:lastSender,firstReceiverContactS:firstReceiver,freeFlightS:gap,releasePosition:sReleasePos,releaseVelocity:sReleaseVel,receiverArrivalPosition:rInPos,receiverArrivalVelocity:rInVel,airborneTravelM:travel,airborneForwardTravelM:horizontal,meanFreeFlightAccelerationMps2:avg,exclusiveReceiverDualHoldS:hold,peakExclusiveDualHoldS:maxDual*dt,finalReceiverPalmNormalForcesN:endForces,peakPalmNormalForcesN:peakHands,maxActuatorLimitExcessNm:maxExcess,floorContactTicks:floorTicks,forbiddenBallContactTicks:forbiddenTicks,minRootHeightsM:minHeight,maxRootTiltsRad:maxTilt,finalRootSpeedsMps:rootSpeeds,finalFootPads:finalPads,finalBallPosition:Array.from(d.qpos.slice(72,75)),finalBallSpeedMps:speed,elapsedSeconds:d.time,events,frames};
}
function summary(rows){return {episodes:rows.length,successes:rows.filter(r=>r.success).length,valid:rows.filter(r=>r.valid).length,falls:rows.filter(r=>Math.min(...r.minRootHeightsM)<.65).length,ballRespawns:0};}
// Continue the SAME physical d used by the first pass; no reset/state edits.
const reciprocal=JSON.parse(fs.readFileSync(reciprocalPath));
if(reciprocal.modelSha256!==policy.modelSha256||reciprocal.firstPassPolicySha256!==crypto.createHash('sha256').update(fs.readFileSync(policyPath)).digest('hex'))throw Error('reciprocal contract mismatch');
const third=thirdPath?JSON.parse(fs.readFileSync(thirdPath)):null;
if(third&&third.reciprocalPolicySha256!==crypto.createHash('sha256').update(fs.readFileSync(reciprocalPath)).digest('hex'))throw Error('third contract mismatch');
function reciprocalReturn(row,first,frames,thirdLeg=false){
 const holder=thirdLeg?0:1,receiver=1-holder,label=thirdLeg?'third':'return',attemptKey=label+'Attempted';
 const result={seed:row.seed,stress:row.stress,negative:row.negative,[thirdLeg?'reciprocal':'firstPass']:first,success:false,ballRespawns:0};
 if(!first.success)return {...result,[attemptKey]:false,valid:first.valid,reason:thirdLeg?'reciprocal-failed':'first-pass-failed'};
 const ready=policy.sourceCradle.initial.ctrl,forward=policy.controller.parameters,prepStart=d.time,prepSeconds=thirdLeg?third.preparationSeconds:reciprocal.preparationSeconds,initial=Array.from(d.qpos.slice(72,75));
 const a=ready.slice(),b=ready.slice();
 for(const off of [15,22]){const sign=off===15?1:-1;a[off]=forward[7];a[off+3]=forward[8];a[off+1]=sign*forward[9];a[off+4]=sign*forward[10];}
 const target=thirdLeg?[...b,...a]:[...a,...b],previous=Array.from(d.ctrl);
 const diag={peak:[[0,0],[0,0]],endForce:[[0,0],[0,0]],pads:[0,0],maxExcess:0,height:[2,2],tilt:[0,0],valid:true};
 function contacts(){
  const named=[new Set(),new Set()],anatomical=[false,false],forceNow=[[0,0],[0,0]],foot=[new Set(),new Set()];let floorTouch=false,forbidden=false;
  const vec=d.contact;
  for(let j=0;j<d.ncon;j++){const ct=vec.get(j);try{
   if(ct.dist>0)continue;const a=ct.geom1,b=ct.geom2;
   if(a===floor||b===floor){const other=a===floor?b:a;for(let k=0;k<2;k++)if(pads[k].has(other))foot[k].add(other);}
   if(a!==ball&&b!==ball)continue;
   const other=a===ball?b:a,body=m.geom_bodyid[other];
   if(other===floor)floorTouch=true;
   else if(wristBodies[0].has(body)||wristBodies[1].has(body)){
    const k=wristBodies[0].has(body)?0:1;anatomical[k]=true;const h=hands[k].indexOf(other);
    if(h>=0){named[k].add(h);mj.mj_contactForce(m,d,j,force);forceNow[k][h]=Math.max(forceNow[k][h],force.GetView()[0]);}
   }else forbidden=true;
  }finally{ct.delete();}}vec.delete();
  return {named,anatomical,floorTouch,forbidden,forceNow,foot};
 }
 function diagnostics(info){
  for(let k=0;k<2;k++){for(let h=0;h<2;h++)diag.peak[k][h]=Math.max(diag.peak[k][h],info.forceNow[k][h]);
   const o=36*k;diag.height[k]=Math.min(diag.height[k],d.qpos[o+2]);diag.tilt[k]=Math.max(diag.tilt[k],Math.acos(clamp(1-2*(d.qpos[o+4]**2+d.qpos[o+5]**2),-1,1)));}
  diag.endForce=info.forceNow;diag.pads=info.foot.map(x=>x.size);
  for(let j=0;j<58;j++)diag.maxExcess=Math.max(diag.maxExcess,d.actuator_force[j]-m.actuator_forcerange[2*j+1],m.actuator_forcerange[2*j]-d.actuator_force[j]);
  diag.valid&&=Array.from(d.qpos).every(Number.isFinite)&&Array.from(d.qvel).every(Number.isFinite)&&Array.from(d.actuator_force).every(Number.isFinite);
 }
 const record=()=>{if(frames)frames.push({time:d.time,qpos:Array.from(d.qpos),ctrl:Array.from(d.ctrl)});};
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
 const warnings=d.warning;let valid=diag.valid;for(let i=0;i<warnings.size();i++){const w=warnings.get(i);if(w.number)valid=false;w.delete();}
 const flight=firstRec===null||lastSend===null?null:firstRec-lastSend,travel=releasePos===null||arrivalPos===null?null:norm(arrivalPos.map((x,i)=>x-releasePos[i]));
 const travelX=releasePos===null||arrivalPos===null?null:(thirdLeg?arrivalPos[0]-releasePos[0]:releasePos[0]-arrivalPos[0]),acc=freeacc.length?freeacc.reduce((a,b)=>a+b,0)/freeacc.length:null;
 const speed=norm(Array.from(d.qvel.slice(70,73))),rootSpeed=[0,1].map(k=>norm(Array.from(d.qvel.slice(35*k,35*k+6))));
 const success=Boolean(valid&&senderHold/300>=g.initialDualFraction&&everSend.size===2&&everRec.size===2&&flight!==null&&flight>=g.minimumFreeFlightS&&travel!==null&&travel>=g.minimumAirborneTravelM&&travelX!==null&&travelX>=.015&&(thirdLeg?releaseVel[0]>.03:releaseVel[0]<-.03)&&acc!==null&&Math.abs(acc+9.81)<.05&&floorcount===0&&othercount===0&&dual*dt>=g.exclusiveDualHoldS&&speed<=g.maxBallSpeedMps&&diag.endForce[receiver].every(f=>f>.05)&&Math.min(...diag.height)>=g.minimumRootHeightM&&Math.max(...diag.tilt)<=g.maximumTiltRad&&Math.min(...diag.pads)>=g.minimumFootPads&&diag.maxExcess<=g.maxActuatorExcessNm&&Math.max(...rootSpeed)<.1);
 return {...result,[attemptKey]:true,valid,success,reason:success?'caught':label+'-gate-failed',[label]:{startTimeS:start,endTimeS:d.time,senderBothHoldFraction:senderHold/300,senderHands:everSend.size,receiverHands:everRec.size,lastSenderContactS:lastSend,firstReceiverContactS:firstRec,freeFlightS:flight,airborneTravelM:travel,[thirdLeg?'airborneForwardTravelM':'airborneBackwardTravelM']:travelX,releasePosition:releasePos,releaseVelocity:releaseVel,arrivalPosition:arrivalPos,arrivalVelocity:arrivalVel,meanFreeFlightAccelerationMps2:acc,exclusiveReceiverDualHoldS:dual*dt,peakDualHoldS:peakdual*dt,floorContactTicks:floorcount,forbiddenBallContactTicks:othercount,peakPalmForcesN:diag.peak,finalReceiverPalmForcesN:diag.endForce[receiver],maxActuatorLimitExcessNm:diag.maxExcess,minRootHeightsM:diag.height,maxRootTiltsRad:diag.tilt,finalRootSpeedsMps:rootSpeed,finalFootPads:diag.pads,finalBallPosition:Array.from(d.qpos.slice(72,75)),finalBallSpeedMps:speed,events}};
}
function replay(row,trace=false){
 const base=third?row.reciprocal:row;const first=run(base.firstPass,trace),{frames,...brief}=first;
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
fs.writeFileSync(outPath,JSON.stringify(output)+'\n');force.delete();d.delete();m.delete();vfs.delete();
