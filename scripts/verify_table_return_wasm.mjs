/** Independently solve one native-qualified measured cold table-return setup.
 * MuJoCo WASM + exact pinned ONNX actor, real contacts and actual drag.
 * No playback of the native trace or post-reset qpos/qvel edits. */
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
const [dir,actorPath,controlPath]=process.argv.slice(2)
const batchMode=controlPath==='--independent',sameActorMode=controlPath==='--same-actor-nominal',logControls=controlPath&&!batchMode&&!sameActorMode
if(!dir||!actorPath)throw Error('Usage: node scripts/verify_table_return_wasm.mjs <contract-dir> <exact-actor.onnx>')
const xml=await readFile(dir+'/g1-table-tennis.xml'),p=JSON.parse(await readFile(dir+'/g1-table-tennis.json','utf8')),native=JSON.parse(await readFile(dir+'/nominal-native-replay.json','utf8')),onnx=await readFile(actorPath)
const sha=b=>createHash('sha256').update(b).digest('hex');assert.equal(sha(xml),p.modelSha256);assert.equal(sha(onnx),p.actorSha256)
ort.env.wasm.numThreads=1
const [engine,actor]=await Promise.all([load(),ort.InferenceSession.create(new Uint8Array(onnx),{executionProviders:['wasm']})])
const m=engine.MjModel.from_xml_string(xml.toString()),d=new engine.MjData(m)
assert.equal(m.nq,64);assert.equal(m.nv,61);assert.equal(m.nu,43);assert.equal(m.neq,0);assert.equal(m.opt.timestep,.00025);assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
const id=(kind,name)=>{const i=engine.mj_name2id(m,kind,name);assert.ok(i>=0,name);return i}
const qadr=p.actorJointNames.map(n=>m.jnt_qposadr[id(3,n)]),vadr=p.actorJointNames.map(n=>m.jnt_dofadr[id(3,n)]),act=p.actorJointNames.map(n=>id(19,n))
let initial=p.initialMeasuredMovingGripState,params=p.motorParams;const fingers=Object.fromEntries(Object.keys(initial.fingerTargets).map(n=>[n,id(19,n)]))
const wrist=id(1,'right_wrist_yaw_link'),racket=id(1,'sports_racket'),ballBody=id(1,'sports_ball'),handle=id(5,'racket_handle'),floor=id(5,'floor'),ball=id(5,'table_tennis_ball'),table=id(5,'tabletop'),center=id(6,'racket_center')
const names=Array.from({length:m.ngeom},(_,i)=>engine.mj_id2name(m,5,i)||'');const hand=new Set(names.flatMap((n,i)=>n.startsWith('right_articulated_palm')||n.startsWith('right_hand_')?[i]:[]));const racketGeoms=new Set(names.flatMap((_,i)=>m.geom_bodyid[i]===racket?[i]:[]));const hits=new Set(['paddle_red','paddle_black'].map(n=>id(5,n)));const net=new Set(['table_net','table_net_post_0','table_net_post_1'].map(n=>id(5,n)));const equipment=new Set([table,...net,...Array.from({length:4},(_,i)=>id(5,'table_leg_'+i))]);
const rot=([w,x,y,z])=>[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]
const mul=(R,v)=>[R[0]*v[0]+R[1]*v[1]+R[2]*v[2],R[3]*v[0]+R[4]*v[1]+R[5]*v[2],R[6]*v[0]+R[7]*v[1]+R[8]*v[2]], local=(R,v)=>[R[0]*v[0]+R[3]*v[1]+R[6]*v[2],R[1]*v[0]+R[4]*v[1]+R[7]*v[2],R[2]*v[0]+R[5]*v[1]+R[8]*v[2]]
const sub=(x,y)=>x.map((v,i)=>v-y[i]),norm=x=>Math.hypot(...x),clamp=(x,l,h)=>Math.min(h,Math.max(l,x)),smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)},relative=(A,B)=>Array.from({length:9},(_,k)=>{const i=Math.floor(k/3),j=k%3;return A[i]*B[j]+A[3+i]*B[3+j]+A[6+i]*B[6+j]}),angle=(A,B)=>Math.acos(clamp((A.reduce((s,v,i)=>s+v*B[i],0)-1)/2,-1,1))
function pose(){const w=Array.from(d.xmat.slice(wrist*9,wrist*9+9)),r=Array.from(d.xmat.slice(racket*9,racket*9+9));const rp=Array.from(d.xpos.slice(racket*3,racket*3+3)),wp=Array.from(d.xpos.slice(wrist*3,wrist*3+3));return [local(w,rp.map((x,i)=>x+mul(r,[.0285,0,0])[i]-wp[i])),relative(w,r)]}
const controls=['right_wrist_yaw_joint','right_wrist_roll_joint','right_wrist_pitch_joint','right_elbow_joint','right_shoulder_pitch_joint','left_shoulder_pitch_joint','waist_pitch_joint','left_hip_pitch_joint','right_hip_pitch_joint','right_shoulder_roll_joint','right_shoulder_yaw_joint'].map(n=>{const a=id(19,n),j=id(3,n);return {a,lo:m.jnt_range[2*j],hi:m.jnt_range[2*j+1]}})
const controlTrace=[]
async function control(t,prior){const R=rot(Array.from(d.qpos.slice(3,7)));const obs=new Float32Array([...d.qvel.slice(3,6),...local(R,[0,0,-1]),0,0,0,0,0,...qadr.map((q,i)=>d.qpos[q]-Math.fround(p.defaultJointPos[i])),...vadr.map(q=>d.qvel[q]),...prior]);const raw=Float32Array.from((await actor.run({obs:new ort.Tensor('float32',obs,[1,98])})).actions.data);const before=logControls?{t,obs:Array.from(obs),rawActor:Array.from(raw),qpos:Array.from(d.qpos),qvel:Array.from(d.qvel)}:null
 for(let i=0;i<29;i++)d.ctrl[act[i]]=Math.fround(Math.fround(p.defaultJointPos[i])+Math.fround(Math.fround(p.actionScale[i])*raw[i]));for(const [name,i]of Object.entries(fingers))d.ctrl[i]=initial.fingerTargets[name]
 const [yaw,roll,pitch,elbow,shoulder,delay,duration,left=0,waist=0,hip=0,sroll=0,syaw=0]=params,wind=smooth(t/.25),swing=smooth((t-delay)/duration),recover=1-smooth((t-.95)/.75);const values=[yaw*wind,roll*swing,pitch*swing,elbow*swing,shoulder*swing,left*swing,waist*swing,hip*swing,hip*swing,sroll*swing,syaw*swing];for(let i=0;i<controls.length;i++){const c=controls[i];if(values[i]!==0)d.ctrl[c.a]=clamp(d.ctrl[c.a]+values[i]*recover,c.lo,c.hi)}if(before)controlTrace.push({...before,ctrl:Array.from(d.ctrl)});return raw}
const dt=.00025,tableY=2.20,netZ=.9125,radius=.02,tableZ=.76,width=1.525,near=.83,far=3.57,dragC=.5*1.225*.47*Math.PI*radius**2
async function runOne(init,feed,par){
 initial=init;params=par;engine.mj_resetData(m,d);d.qpos.set(initial.qpos);d.qvel.set(initial.qvel);d.ctrl.set(initial.ctrl);d.qpos.set(feed.position,57);d.qpos.set([1,0,0,0],60);d.qvel.set([...feed.velocity,0,0,0],55);engine.mj_forward(m,d)
 let prior=Float32Array.from(initial.prior),prev=Array.from(d.qpos.slice(57,60)),last=Array.from(d.site_xpos.slice(center*3,center*3+3));const [rel0,R0]=pose();let incoming=null,outgoing=null,inBounce=[],outBounce=[],hit=false,active=false,hitTime=null,hitPos=null,hitSpeed=null,hitEpisodes=0,priorPaddle=false,priorTable=false,netHit=false,illegal=false,equipmentTouch=false,lostFloor=false,nonhand=false,longest=0,cont=0,drift=0,gripAngle=0,tilt=0,force=0,valid=true,landed=false,tableRebounds=[],bouncePre=null
 const trace=[];
 for(let tick=0;tick<12000;tick++){
  const t=tick*dt;if(tick%80===0)prior=await control(t,prior)
  const v=Array.from(d.qvel.slice(55,58)),preVz=v[2],speedV=norm(v);for(let i=0;i<3;i++){d.xfrc_applied[6*ballBody+i]=-dragC*speedV*v[i];d.xfrc_applied[6*ballBody+3+i]=-1e-8*d.qvel[58+i]}engine.mj_step(m,d)
  const pos=Array.from(d.qpos.slice(57,60)),r=Array.from(d.site_xpos.slice(center*3,center*3+3)),rv=sub(r,last).map(x=>x/dt),speed=norm(rv);last=r;const groups=new Set();let paddleContact=false,tableContact=false;const contacts=d.contact
  try{for(let i=0;i<d.ncon;i++){const ct=contacts.get(i),a=ct.geom1,b=ct.geom2,dist=ct.dist;let vertical=0;if((a===ball||b===ball)&&(a===table||b===table))vertical=Math.abs(ct.frame[2]);ct.delete();if(dist>0)continue;const has=x=>a===x||b===x,any=s=>s.has(a)||s.has(b)
   if(has(ball)){if(any(net))netHit=true;else if(has(table)){if(vertical>.8&&pos[2]>=tableZ-.005&&Math.abs(pos[0])<=width/2+.02&&near-.02<=pos[1]&&pos[1]<=far+.02){tableContact=true;if(!priorTable){bouncePre=-preVz;(hit?outBounce:inBounce).push({t:d.time,position:pos.slice()})}}else illegal=true}else if(any(hits))paddleContact=true;else if(has(floor))landed=true;else illegal=true}else if(any(equipment))equipmentTouch=true
   if(any(racketGeoms)){if(has(floor))lostFloor=true;if(has(handle)&&any(hand)){const n=names[hand.has(a)?a:b];groups.add(n.includes('palm')?'palm':n.includes('thumb')?'thumb':n.includes('index')?'index':'middle')}else if(!any(hand)&&!has(ball))nonhand=true}
  }}finally{contacts.delete()}
  if(paddleContact&&!priorPaddle){hitEpisodes++;if(!hit){hit=true;active=speed>.25&&.1<t&&t<1;hitTime=d.time;hitPos=pos.slice();hitSpeed=speed}}
  if(priorTable&&!tableContact&&bouncePre!==null){let post=d.qvel[57];tableRebounds.push({incidentVz:bouncePre,reboundVz:post,COR:bouncePre>0?post/bouncePre:null});bouncePre=null}
  priorPaddle=paddleContact;priorTable=tableContact
  if(!hit&&incoming===null&&prev[1]>tableY&&pos[1]<=tableY){const f=(tableY-prev[1])/(pos[1]-prev[1]);incoming=prev[2]+f*(pos[2]-prev[2])-netZ-radius}
  if(hit&&!outBounce.length&&!landed&&outgoing===null&&prev[1]<tableY&&pos[1]>=tableY){const f=(tableY-prev[1])/(pos[1]-prev[1]);outgoing=prev[2]+f*(pos[2]-prev[2])-netZ-radius}prev=pos
  const [rel,R]=pose(),dr=norm(sub(rel,rel0)),ag=angle(R0,R);drift=Math.max(drift,dr);gripAngle=Math.max(gripAngle,ag);if(groups.size>=2&&(groups.has('thumb')||groups.has('palm'))&&!lostFloor&&!nonhand&&dr<.04&&ag<.4){cont++;longest=Math.max(cont,longest)}else cont=0
  tilt=Math.max(tilt,2*Math.asin(Math.min(1,Math.hypot(d.qpos[4],d.qpos[5]))));for(let i=0;i<m.nu;i++)force=Math.max(force,Math.abs(d.actuator_force[i])/Math.max(Math.abs(m.actuator_forcerange[2*i]),Math.abs(m.actuator_forcerange[2*i+1])));if(tick%100===0)trace.push({t:d.time,ball:pos,paddle:r});if(d.qpos[2]<.45||!Array.from(d.qpos).every(Number.isFinite)){valid=false;break}
 }
 const warnings=d.warning;for(let i=0;i<warnings.size();i++)if(warnings.get(i).number>0)valid=false
 const recovered=valid&&d.qpos[2]>.72&&norm(Array.from(d.qvel.slice(0,3)))<.2&&tilt<.25&&force<=1.000001,retained=!lostFloor&&!nonhand&&longest*dt>=1.5&&cont*dt>=.5&&drift<.045&&gripAngle<.4,own=inBounce.length===1&&near-.02<=inBounce[0].position[1]&&inBounce[0].position[1]<tableY&&inBounce[0].t<hitTime,opp=!!outBounce.length&&tableY<outBounce[0].position[1]&&outBounce[0].position[1]<=far+.02&&Math.abs(outBounce[0].position[0])<=width/2+.02,energy=tableRebounds.length>0&&tableRebounds.every(x=>x.COR!==null&&x.COR>=0&&x.COR<=1.000001),legal=!!(energy&&active&&own&&opp&&hitEpisodes===1&&incoming>0&&outgoing>0&&!netHit&&!illegal&&!equipmentTouch&&retained&&recovered)
 const report={backend:'Actual MuJoCo WASM + ONNX Runtime WASM',modelSha256:p.modelSha256,actorSha256:p.actorSha256,legalReturn:legal,activePaddleContact:active,retainedGrip:retained,recovered,incomingClearanceM:incoming,outgoingClearanceM:outgoing,hitTime,hitPosition:hitPos,hitSpeed,hitEpisodes,inBounce,outBounce,tableRebounds,actualTableEnergyValid:energy,netHit,illegalBallContact:illegal,equipmentTouch,gripSeconds:longest*dt,maxGripDrift:drift,maxGripAngle:gripAngle,peakRootTilt:tilt,forceFraction:force,trace}
 return report
}
try{
 if(batchMode){const bank=JSON.parse(await readFile(dir+'/independent-cases.json','utf8'));assert.equal(bank.modelSha256,p.modelSha256);const results=[];for(const c of bank.cases){const row={index:c.index,movingGripQualified:c.movingGripQualified};if(c.movingGripQualified){for(const mode of ['active','passive'])row[mode]=await runOne(c.initialMeasuredMovingGripState,c.coldFeed,c[mode+'Params']);console.log(c.index,row.active.legalReturn,row.passive.legalReturn)}results.push(row);await writeFile(dir+'/independent-wasm.json',JSON.stringify({backend:'Actual MuJoCo WASM with live pinned ONNX actor',modelSha256:p.modelSha256,caseSeed:bank.seed,results},null,2)+'\n')}}
 else{const report=await runOne(p.initialMeasuredMovingGripState,p.coldFeed,p.motorParams);const reference=sameActorMode?JSON.parse(await readFile(dir+'/native-same-actor.json','utf8')).result:native.result;report.nativeLegalReturn=reference.legalReturn;report.referenceActorBackend=sameActorMode?'Live ONNX Runtime WASM inference in native MuJoCo':'Manual source actor NumPy inference in native MuJoCo';await writeFile(dir+(sameActorMode?'/nominal-wasm-same-actor.json':'/nominal-wasm-replay.json'),JSON.stringify(report,null,2)+'\n');if(logControls)await writeFile(controlPath,JSON.stringify({controls:controlTrace},null,2)+'\n');console.log(JSON.stringify({...report,trace:undefined}));assert.equal(report.legalReturn,reference.legalReturn,'actual legal score parity');assert.ok(Math.abs(report.outgoingClearanceM-reference.outgoingClearanceM)<.02,'actual clearance parity')}
}finally{await actor.release();d.delete();m.delete()}
