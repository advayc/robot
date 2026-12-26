/** True MuJoCo WASM + exact ONNX external actor replay of all native grip cases.
 * Initial state is the measured cold physical hand preparation; no state
 * edits after reset, no prerecorded body trajectories or geometric scoring. */
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import load from '@mujoco/mujoco'
import * as ort from 'onnxruntime-web'
const [dir,actorPath]=process.argv.slice(2)
if(!dir||!actorPath)throw new Error('Usage: node scripts/verify_free_racket_grip_wasm.mjs <report-dir> <exact-actor.onnx>')
const check=(bytes,hash)=>assert.equal(createHash('sha256').update(bytes).digest('hex'),hash)
const xml=await readFile(dir+'/free-racket-grip.xml'),p=JSON.parse(await readFile(dir+'/free-racket-grip.json','utf8')),native=JSON.parse(await readFile(dir+'/free-racket-grip-native.json','utf8')),onnx=await readFile(actorPath)
check(xml,p.modelSha256);check(onnx,p.actorSha256)
ort.env.wasm.numThreads=1
const [engine,actor]=await Promise.all([load(),ort.InferenceSession.create(new Uint8Array(onnx),{executionProviders:['wasm']})])
const m=engine.MjModel.from_xml_string(xml.toString()),d=new engine.MjData(m),forceBuffer=new engine.DoubleBuffer(6)
assert.equal(m.nq,57);assert.equal(m.nv,55);assert.equal(m.nu,43);assert.equal(m.neq,0);assert.equal(m.opt.timestep,.005)
const id=(kind,name)=>{const i=engine.mj_name2id(m,kind,name);assert.ok(i>=0,name);return i}
const qadr=p.actorJointNames.map(n=>m.jnt_qposadr[id(3,n)]),vadr=p.actorJointNames.map(n=>m.jnt_dofadr[id(3,n)]),act=p.actorJointNames.map(n=>id(19,n))
const fingers=Object.fromEntries(p.fingerNames.map(n=>[n,id(19,n)])),fq=Object.fromEntries(p.rightFingerNames.map(n=>[n,m.jnt_qposadr[id(3,n)]]))
assert.equal(new Set(act).size,29);assert.equal(Object.keys(fingers).length,14);assert.ok(!Object.values(fingers).some(i=>act.includes(i)))
assert.ok(Array.from(m.actuator_forcelimited).every(Boolean))
const arm=['left','right'].map(s=>['shoulder_pitch','shoulder_roll','shoulder_yaw','elbow','wrist_roll','wrist_pitch','wrist_yaw'].map(n=>p.actorJointNames.indexOf(s+'_'+n+'_joint')))
assert.ok(arm.flat().every(i=>i>=0))
const wrist=id(1,'right_wrist_yaw_link'),racket=id(1,'sports_racket'),handle=id(5,'racket_handle'),floor=id(5,'floor')
const names=Array.from({length:m.ngeom},(_,i)=>engine.mj_id2name(m,5,i)||'')
const hand=new Set(names.flatMap((n,i)=>n.startsWith('right_articulated_palm')||n.startsWith('right_hand_')?[i]:[]))
const racketGeoms=new Set(names.flatMap((_,i)=>m.geom_bodyid[i]===racket?[i]:[]))
const footGeoms=['left','right'].map(s=>new Set(Array.from({length:7},(_,i)=>id(5,s+'_foot'+(i+1)+'_collision'))))
const rot=([w,x,y,z])=>[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]
const mul=(R,v)=>[R[0]*v[0]+R[1]*v[1]+R[2]*v[2],R[3]*v[0]+R[4]*v[1]+R[5]*v[2],R[6]*v[0]+R[7]*v[1]+R[8]*v[2]]
const local=(R,v)=>[R[0]*v[0]+R[3]*v[1]+R[6]*v[2],R[1]*v[0]+R[4]*v[1]+R[7]*v[2],R[2]*v[0]+R[5]*v[1]+R[8]*v[2]]
const diff=(x,y)=>x.map((v,i)=>v-y[i]),norm=x=>Math.hypot(...x),clamp=(x,l,h)=>Math.min(h,Math.max(l,x))
const smooth=x=>{x=clamp(x,0,1);return x*x*(3-2*x)}
const relative=(A,B)=>Array.from({length:9},(_,k)=>{const i=Math.floor(k/3),j=k%3;return A[i]*B[j]+A[3+i]*B[3+j]+A[6+i]*B[6+j]})
const rotationAngle=(A,B)=>Math.acos(clamp((A.reduce((sum,v,i)=>sum+v*B[i],0)-1)/2,-1,1))
function pose(){
 const w=Array.from(d.xmat.slice(wrist*9,wrist*9+9)),r=Array.from(d.xmat.slice(racket*9,racket*9+9))
 const rp=Array.from(d.xpos.slice(racket*3,racket*3+3)),wp=Array.from(d.xpos.slice(wrist*3,wrist*3+3))
 const pos=rp.map((x,i)=>x+mul(r,[.0285,0,0])[i]-wp[i])
 return [local(w,pos),relative(w,r)]
}
function contacts(){
 const groups=new Set(),feet=[false,false],deep=[],seen=[];let floorContact=false,nonhand=false,force=0
 const c=d.contact
 try{for(let i=0;i<d.ncon;i++){
  const ct=c.get(i),a=ct.geom1,b=ct.geom2,dist=ct.dist
  ct.delete()
  if(dist>0)continue
  if(a===floor||b===floor){for(let j=0;j<2;j++)if(footGeoms[j].has(a)||footGeoms[j].has(b))feet[j]=true}
  if(!racketGeoms.has(a)&&!racketGeoms.has(b))continue
  if(dist<-.0015)deep.push([names[a],names[b],dist])
  if(a===floor||b===floor)floorContact=true
  if((a===handle||b===handle)&&(hand.has(a)||hand.has(b))){
   const n=names[hand.has(a)?a:b];seen.push(n);groups.add(n.includes('palm')?'palm':n.includes('thumb')?'thumb':n.includes('index')?'index':'middle')
   engine.mj_contactForce(m,d,i,forceBuffer);force=Math.max(force,norm(Array.from(forceBuffer.GetView().slice(0,3))))
  }else if(!hand.has(a)&&!hand.has(b))nonhand=true
 }}finally{c.delete()}
 return {groups:[...groups].sort(),feet,deep,seen,floorContact,nonhand,force}
}
async function control(c,mode,t,phase,prior){
 const R=rot(Array.from(d.qpos.slice(3,7))),cmd=t>=2.5&&t<5.5?c.command:[0,0,0]
 phase=(phase+.02/.6)%1
 const gp=norm(cmd)<.1?[0,0]:[Math.sin(2*Math.PI*phase),Math.cos(2*Math.PI*phase)]
 const obs=new Float32Array([...d.qvel.slice(3,6),...local(R,[0,0,-1]),...cmd,...gp,...qadr.map((j,k)=>d.qpos[j]-Math.fround(p.defaultJointPos[k])),...vadr.map(j=>d.qvel[j]),...prior])
 const raw=Float32Array.from((await actor.run({obs:new ort.Tensor('float32',obs,[1,98])})).actions.data)
 const gain=1-smooth((t-.8)/1.3)
 for(let s=0;s<2;s++)for(let j=0;j<7;j++){
  const i=arm[s][j],target=p.armTarget[s][j]
  const corr=Math.fround(clamp((target-Math.fround(p.defaultJointPos[i]))/Math.fround(p.actionScale[i])-raw[i],-2,2)*gain)
  raw[i]=Math.fround(raw[i]+corr)
 }
 for(let i=0;i<29;i++)d.ctrl[act[i]]=Math.fround(Math.fround(p.defaultJointPos[i])+Math.fround(Math.fround(p.actionScale[i])*raw[i]))
 const f=smooth(t/.1)
 for(const [name,i] of Object.entries(fingers))d.ctrl[i]=(1-f)*c.fingerInitial[name]+f*c.fingerTargets[mode][name]
 return {phase,prior:raw}
}
function warn(){const w=d.warning;let bad=false;for(let i=0;i<w.size();i++){const x=w.get(i);if(x.number>0)bad=true}return bad}
async function run(c,mode){
 engine.mj_resetData(m,d);d.qpos.set(c.initial.qpos);d.qvel.set(c.initial.qvel);d.ctrl.set(c.initial.ctrl);engine.mj_forward(m,d)
 const init=contacts()
 if(init.deep.length)return {qualifiedMovingGrip:false,projectionM:0,result:{qualified:false,initialDeepOverlap:init.deep,failure:'deep initial overlap'}}
 let phase=c.initial.phase,prior=Float32Array.from(c.initial.prior)
 const [rel0,R0]=pose(),qs=Object.fromEntries(Object.entries(fq).map(([n,i])=>[n,d.qpos[i]])),root0=Array.from(d.qpos.slice(0,3))
 let floorContact=false,nonhandContact=false,steady=null,steadyR=null,steadyDrift=0,steadyAngle=0,longest=0,continuous=0,peak=0,motor=0,fingerMotion=0,minRoot=d.qpos[2],orientation=0,tilt=0,valid=true,drift=0,angle=0,oldFeet=[false,false],swings=[0,0],support=0,moveStart=null,moveEnd=null,seen={},finalGroups=[]
 for(let tick=0;tick<1400;tick++){
  const t=tick*.005
  if(tick%4===0){const r=await control(c,mode,t,phase,prior);phase=r.phase;prior=r.prior}
  engine.mj_step(m,d)
  if(t>=2.5&&moveStart===null)moveStart=Array.from(d.qpos.slice(0,3))
  if(t>=5.5&&moveEnd===null)moveEnd=Array.from(d.qpos.slice(0,3))
  const contact=contacts();floorContact||=contact.floorContact;nonhandContact||=contact.nonhand
  peak=Math.max(peak,contact.force);finalGroups=contact.groups;for(const n of contact.seen)seen[n]=(seen[n]||0)+1
  if(t>=2.5&&t<5.5){support+=Number(contact.feet.some(Boolean));for(let j=0;j<2;j++)if(oldFeet[j]&&!contact.feet[j]&&contact.feet[1-j])swings[j]++}
  oldFeet=contact.feet
  const [rel,R]=pose(),driftNow=norm(diff(rel,rel0)),angleNow=rotationAngle(R0,R);drift=Math.max(drift,driftNow);angle=Math.max(angle,angleNow)
  if(t>=.5){
   if(steady===null){steady=rel.slice();steadyR=R.slice()}
   const sd=norm(diff(rel,steady)),sa=rotationAngle(steadyR,R);steadyDrift=Math.max(steadyDrift,sd);steadyAngle=Math.max(steadyAngle,sa)
   if(contact.groups.length>=2&&(contact.groups.includes('thumb')||contact.groups.includes('palm'))&&!floorContact&&!nonhandContact&&sd<=.035&&sa<=.35&&driftNow<=.12){continuous++;longest=Math.max(longest,continuous)}else continuous=0
  }
  for(const [n,i] of Object.entries(fq))fingerMotion=Math.max(fingerMotion,Math.abs(d.qpos[i]-qs[n]))
  minRoot=Math.min(minRoot,d.qpos[2]);orientation=Math.max(orientation,2*Math.acos(Math.min(1,Math.abs(d.qpos[3]))));tilt=Math.max(tilt,2*Math.asin(Math.min(1,Math.hypot(d.qpos[4],d.qpos[5]))))
  for(let i=0;i<m.nu;i++)motor=Math.max(motor,Math.abs(d.actuator_force[i])/Math.max(Math.abs(m.actuator_forcerange[2*i]),Math.abs(m.actuator_forcerange[2*i+1])))
  if(d.qpos[2]<.45||!Array.from(d.qpos).every(Number.isFinite)){valid=false;break}
  if(floorContact||driftNow>.2)break
 }
 valid=valid&&!warn()
 const recovered=valid&&d.qpos[2]>.72&&norm(Array.from(d.qvel.slice(0,3)))<.2&&motor<=1.000001&&orientation<.25
 const physicalHold=valid&&recovered&&!floorContact&&!nonhandContact&&longest*.005>=4.5&&continuous*.005>=.5&&steadyDrift<=.035&&steadyAngle<=.35
 const qualified=physicalHold&&fingerMotion>.05
 const movement=moveStart&&moveEnd?diff(moveEnd,moveStart):null,cmd=c.command,speed=Math.hypot(cmd[0],cmd[1]),projection=movement?(movement[0]*cmd[0]+movement[1]*cmd[1])/speed:0
 return {qualifiedMovingGrip:qualified&&projection>=3*speed*.4&&Math.min(...swings)>=2&&support>=450,projectionM:projection,
  result:{qualified,physicalHold,valid,recovered,longestSeatedHoldSeconds:longest*.005,finalSeatedHoldSeconds:continuous*.005,steadyRelativeDriftM:steadyDrift,steadyRelativeAngleRad:steadyAngle,maxRelativeDriftM:drift,maxRelativeAngleRad:angle,floorContact,nonhandContact,peakActuatorForceFraction:motor,maxContactForceN:peak,actualFingerMotionRad:fingerMotion,minRootHeightM:minRoot,maxRootOrientationRad:orientation,actualMaxRollPitchTiltRad:tilt,rootDisplacementM:diff(Array.from(d.qpos.slice(0,3)),root0),movementDisplacementM:movement,movementSupportedSwings:swings,movementSupportTicks:support,physicalTimeSeconds:d.time,contactTicks:seen,finalContactGroups:finalGroups}}
}
const rows=[];let movingMatches=0,holdMatches=0,recoveryMatches=0,overlapMatches=0,maxPositionDelta=0,maxHoldDelta=0
try{
 for(const [i,c] of p.cases.entries()){
  const n=native.results[i],row={id:c.id,split:c.split}
  for(const mode of ['active','fixed']){
   const r=await run(c,mode),ref=n[mode];row[mode]=r
   movingMatches+=Number(Boolean(r.qualifiedMovingGrip)===Boolean(ref.qualifiedMovingGrip))
   holdMatches+=Number(Boolean(r.result.physicalHold)===Boolean(ref.result.physicalHold))
   recoveryMatches+=Number(Boolean(r.result.recovered)===Boolean(ref.result.recovered))
   overlapMatches+=Number(Boolean(r.result.initialDeepOverlap?.length)===Boolean(ref.result.initial.deepOverlap.length))
   if(r.result.rootDisplacementM&&ref.result.rootDisplacementM)maxPositionDelta=Math.max(maxPositionDelta,norm(diff(r.result.rootDisplacementM,ref.result.rootDisplacementM)))
   if(r.result.longestSeatedHoldSeconds!==undefined&&ref.result.longestSeatedHoldSeconds!==undefined)maxHoldDelta=Math.max(maxHoldDelta,Math.abs(r.result.longestSeatedHoldSeconds-ref.result.longestSeatedHoldSeconds))
  }
  rows.push(row);console.log(c.id,row.active.qualifiedMovingGrip,row.fixed.result.physicalHold,row.active.result.longestSeatedHoldSeconds)
 }
 const summary={}
 for(const split of ['narrow','broad']){const rs=rows.filter(r=>r.split===split);summary[split]={trials:rs.length,activeQualifiedMovingGrip:rs.filter(x=>x.active.qualifiedMovingGrip).length,fixedPhysicalHold:rs.filter(x=>x.fixed.result.physicalHold).length}}
 const report={modelSha256:p.modelSha256,actorSha256:p.actorSha256,backend:'Actual MuJoCo WASM + ONNX Runtime WASM; no prerecorded motion',nativeSummary:native.summary,wasmSummary:summary,decisionsCompared:rows.length*2,movingMatches,holdMatches,recoveryMatches,overlapMatches,maxRootPositionDifferenceM:maxPositionDelta,maxHoldDifferenceSeconds:maxHoldDelta,results:rows}
 await writeFile(dir+'/free-racket-grip-wasm.json',JSON.stringify(report,null,2)+'\n')
 console.log('FINAL',JSON.stringify({...report,results:undefined}))
 assert.equal(movingMatches,rows.length*2,'moving grip parity');assert.equal(holdMatches,rows.length*2,'physical hold parity');assert.equal(recoveryMatches,rows.length*2,'recovery parity');assert.equal(overlapMatches,rows.length*2,'initial overlap parity');assert.ok(maxPositionDelta<.01,'root position tolerance');assert.ok(maxHoldDelta<=.005,'hold duration tolerance')
}catch(error){console.error('REPLAY FAILURE:',error?.message||String(error));throw error}finally{await actor.release();forceBuffer.delete();d.delete();m.delete()}
