// Independent exact-source external reference evaluation, no live robot or respawns.
// MIT controller/cue semantics by Amogh Shrivastava; source pinned by fetch_brunson.py.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import getMujoco from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web';

const [root, nativePath, reportPath] = process.argv.slice(2);
if (!root || !nativePath || !reportPath) throw Error('Usage: node brunson_wasm.mjs upstream-dir native-report output-report');
const expected='efc4ade24b126898e95a70db25fecd434b159bcffe7c1382b616399baf804605';
const modelBytes=fs.readFileSync(path.join(root,'policy.onnx'));
if(crypto.createHash('sha256').update(modelBytes).digest('hex')!==expected) throw Error('ONNX hash mismatch');
ort.env.wasm.numThreads=1;
const actor=await ort.InferenceSession.create(modelBytes,{executionProviders:['wasm']});
const act=async obs=>Array.from((await actor.run({obs:new ort.Tensor('float32',Float32Array.from(obs),[1,115])})).action.data);
const native=JSON.parse(fs.readFileSync(nativePath));
const mj=await getMujoco();
const vfs=new mj.MjVFS();
const assets=path.join(root,'assets');
function descend(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()) descend(file);
    else if(/\.(xml|stl|png)$/i.test(entry.name)) vfs.addBuffer(path.relative(assets,file),new Uint8Array(fs.readFileSync(file)));
  }
}
descend(assets);
const m=mj.MjModel.mj_loadXML('g1_dribble_scene.xml',vfs);
const d=new mj.MjData(m);
console.log('model',m.nq,m.nv,m.nu,m.opt.timestep,Array.from(m.opt.gravity));
if(m.nq!==43||m.nv!==41||m.nu!==29||Math.abs(m.opt.timestep-.002)>1e-9)throw Error('wrong physics ABI');
const id=(type,name)=>{const value=mj.mj_name2id(m,type,name); if(value<0)throw Error('missing '+name);return value;};
const hands=['left','right'].map(s=>id(5,s+'_hand_collision'));
const ball=id(5,'ball'), floor=id(5,'floor');
const pelvis=id(6,'imu_in_pelvis'), feet=['left','right'].map(s=>id(6,s+'_foot'));
const sensorIds=Object.fromEntries(['pelvis_quat','global_linvel_pelvis','gyro_pelvis','upvector_pelvis','upvector_torso'].map(s=>[s,id(20,s)]));
const sensor=s=>{const i=sensorIds[s],a=m.sensor_adr[i];return Array.from(d.sensordata.slice(a,a+m.sensor_dim[i]));};
const site=i=>Array.from(d.site_xpos.slice(3*i,3*i+3));
const feetNow=()=>feet.map(site);
const scale=Float32Array.from([.55,.35,.55,.35,.44,.44,.55,.35,.55,.35,.44,.44,.55,.44,.44,.8,.8,.8,.8,.8,.25,.25,.8,.8,.8,.8,.8,.25,.25]);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const norm=a=>Math.hypot(...a);
const yaw=q=>{const[w,x,y,z]=q; const t=Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z));return [Math.cos(t),Math.sin(t)];};
const rotateT=(a,c,s)=>[c*a[0]+s*a[1],-s*a[0]+c*a[1],a[2]];
function gate(pos,vel,f,h,left) {
 const center=f[0].slice(0,2).map((x,i)=>(x+f[1][i])/2),delta=sub(f[0].slice(0,2),f[1].slice(0,2));
 const half=.5*norm(delta)+1e-6, axis=delta.map(x=>x/(2*half));let normal=[-axis[1],axis[0]];
 normal=normal.map(x=>x*Math.sign(dot(normal,left.slice(0,2))+1e-9));const diff=sub(pos.slice(0,2),center);
 return [Math.abs(dot(diff,axis))<.8*half&&Math.abs(dot(diff,normal))<.15,(h===1?1:-1)*dot(vel.slice(0,2),normal)>.05];
}
class Tracker {
 constructor(h){this.next=h;this.expect=0;this.since=0;this.airborne=true;this.prev=0;this.apex=0;}
 cue(stance){return [this.next===1?1:-1,this.expect?1:-1,Math.min(this.since,1),stance===0?1:-1];}
 update(pos,vel,f,contact,left){
  const z=pos[2],vz=vel[2],on=z<.11926+.02,reversal=this.prev<-.3&&vz>.2&&z<.11926+.12;
  const bounce=this.airborne&&(on||reversal);this.airborne=!on;this.prev=vz;this.since=bounce?0:this.since+.02;
  if(bounce){const[g,v]=gate(pos,vel,f,this.next,left);if(this.expect&&g&&v&&this.apex>=.30)this.next=1-this.next;this.expect=0;this.apex=0;}else this.apex=Math.max(this.apex,z);
  for(let h=0;h<2;h++)if(contact[h]){this.next=h;this.expect=1;}
 }
}

let parity=0,count=0;
for(const row of native.results.externalActor.episodes)for(let i=0;i<row.observations.length;i++){
 const action=await act(row.observations[i]);parity=Math.max(parity,...action.map((x,j)=>Math.abs(x-row.actions[i][j])));count++;
}
console.log('same observations NPZ/ONNX max action delta',parity,'observations',count);
if(parity>1e-4) throw Error('actor numeric parity failed');
const force=new mj.DoubleBuffer(6);
async function rollout(row,policy) {
 mj.mj_resetData(m,d);d.qpos.set(row.reset.qpos);d.qvel.set(row.reset.qvel);d.ctrl.set(row.reset.ctrl);mj.mj_forward(m,d);
 const stance=row.stance,stanceQ=row.reset.qpos.slice(7,36),stanceCtrl=row.reset.ctrl, tracker=new Tracker(1-stance);
 let last=new Array(29).fill(0),hist=null,handOr=[false,false],previousTouch=new Set(),previousFloor=false,handler=null,pending=null;
 let apex=d.qpos[38],cycles=0,crossovers=0,floorBounces=0,contacts=0,dead=0,free=0,peakForce=0,peakFloor=0,excess=0,tilt=0,height=2;
 let reason='duration',valid=true,obs0Delta=0,action0Delta=0;const events=[],trajectory=[];
 for(let k=0;k<1000;k++){
  const[c,s]=yaw(sensor('pelvis_quat')),left=[-s,c,0],p=site(pelvis),pv=sensor('global_linvel_pelvis'),f=feetNow();
  const pos=Array.from(d.qpos.slice(36,39)),vel=Array.from(d.qvel.slice(35,38));
  const relative=Float32Array.from([...rotateT(sub(pos,p),c,s),...rotateT(sub(vel,pv),c,s)]);
  hist=hist?[...relative,...hist.slice(0,12)]:[...relative,...relative,...relative];
  if(k)tracker.update(pos,vel,f,handOr,left);
  const o=pelvis*9,mat=d.site_xmat;
  const obs=Float32Array.from([...sensor('gyro_pelvis'),-mat[o+6],-mat[o+7],-mat[o+8],...sub(Array.from(d.qpos.slice(7,36)),stanceQ),...d.qvel.slice(6,35),...last,...hist,...tracker.cue(stance)]);
  const action=policy?await act(obs):new Array(29).fill(0);
  if(k===0){obs0Delta=Math.max(...Array.from(obs,(x,j)=>Math.abs(x-row.observations[0][j])));action0Delta=Math.max(...action.map((x,j)=>Math.abs(x-row.actions[0][j])));}
  last=action;for(let j=0;j<29;j++)d.ctrl[j]=clamp(stanceCtrl[j]+Math.fround(action[j]*scale[j]),m.actuator_ctrlrange[j*2],m.actuator_ctrlrange[j*2+1]);
  handOr=[false,false];
  for(let substep=0;substep<10;substep++){
   mj.mj_step(m,d);const pose=Array.from(d.qpos.slice(36,39)),velocity=Array.from(d.qvel.slice(35,38));
   if(!Array.from(d.qpos).every(Number.isFinite)||!Array.from(d.qvel).every(Number.isFinite)||!Array.from(d.actuator_force).every(Number.isFinite)){valid=false;reason='nonfinite';break;}
   for(let a=0;a<29;a++)excess=Math.max(excess,d.actuator_force[a]-m.actuator_forcerange[2*a+1],m.actuator_forcerange[2*a]-d.actuator_force[a]);
   const touching=new Set();let floorTouch=false,other=false;const list=d.contact;
   for(let j=0;j<d.ncon;j++){const ct=list.get(j);try{
    if(ct.dist>0||!(ct.geom1===ball||ct.geom2===ball))continue;
    const g=ct.geom1===ball?ct.geom2:ct.geom1;
    if(hands.includes(g)){const h=hands.indexOf(g);touching.add(h);handOr[h]=true;mj.mj_contactForce(m,d,j,force);peakForce=Math.max(peakForce,force.GetView()[0]);}
    else if(g===floor){floorTouch=true;mj.mj_contactForce(m,d,j,force);peakFloor=Math.max(peakFloor,force.GetView()[0]);}else other=true;
   }finally{ct.delete();}}list.delete();
   apex=Math.max(apex,pose[2]);if(other){handler=null;pending=null;}
   if(floorTouch&&!previousFloor){floorBounces++;
    if(handler!==null&&!touching.size&&apex>=.30&&!pending){const[g,dir]=gate(pose,velocity,feetNow(),handler,left);pending={hand:handler,time:d.time,gate:g,direction:dir,apex,bounceXY:pose.slice(0,2)};events.push({event:'floor-after-hand',...pending});}
    else{pending=null;handler=null;free++;}apex=0;
   }
   const newTouch=[...touching].filter(h=>!previousTouch.has(h));
   if(newTouch.length&&!floorTouch){if(newTouch.length===1){const h=newTouch[0];contacts++;events.push({event:'hand-contact',hand:h,time:d.time});
    if(pending&&d.time-pending.time>.01&&apex>=.30){cycles++;const cross=h!==pending.hand&&pending.gate&&pending.direction;crossovers+=Number(cross);events.push({event:'completed-physical-cycle',pushingHand:pending.hand,receivingHand:h,floorTime:pending.time,time:d.time,crossover:cross,reboundApex:apex});}
    handler=h;pending=null;free=0;apex=pose[2];}else{handler=null;pending=null;}}
   previousTouch=touching;previousFloor=floorTouch;
   const pNow=site(pelvis),up=sensor('upvector_pelvis')[2],torso=sensor('upvector_torso')[2];
   height=Math.min(height,pNow[2]);tilt=Math.max(tilt,Math.acos(clamp(up,-1,1)));
   if(pNow[2]<.45||torso<.5||up<.5){reason='fall';break;}
   if(norm(sub(pose,pNow).slice(0,2))>1||pose[2]>1.3){reason='ball-lost';break;}
   dead=pose[2]<.11926+.03&&Math.abs(velocity[2])<.4?dead+1:0;
   if(dead>=250){reason='dead-ball';break;}if(free>=2){reason='two-uncontrolled-floor-bounces';break;}
  }
  trajectory.push(Array.from(d.qpos));
  if(reason!=='duration')break;
 }
 const warning=d.warning;for(let i=0;i<warning.size();i++){const w=warning.get(i);if(w.number)valid=false;w.delete();}
 return {seed:row.seed,mode:row.mode,valid,termination:reason,elapsedSeconds:d.time,fell:reason==='fall',physicalCycles:cycles,physicalCrossovers:crossovers,floorBounces,newSingleHandContacts:contacts,peakHandNormalForceN:peakForce,peakFloorNormalForceN:peakFloor,maxActuatorLimitExcessNm:excess,minPelvisHeightM:height,maxRootTiltRad:tilt,ballRespawns:0,obs0Delta,action0Delta,events,trajectory};
}
const report={schemaVersion:1,backend:'MuJoCo 4.2.0 WASM + ONNXRuntime Web WASM; exact pinned assets and external weights',onnxSha256:expected,sameObservationMaxActionDelta:parity,sameObservationCount:count,results:{}};
for(const [label,group] of Object.entries(native.results)){const rows=[];for(const row of group.episodes){const result=await rollout(row,label==='externalActor');const{trajectory,events,...brief}=result;console.log(label,brief);rows.push({...brief,events});if(label==='externalActor'&&row.seed===1001)fs.writeFileSync(reportPath+'.seed1001-trajectory.json',JSON.stringify({dt:.02,qpos:trajectory}));}report.results[label]={episodes:rows,totalCycles:rows.reduce((sum,r)=>sum+r.physicalCycles,0),totalCrossovers:rows.reduce((sum,r)=>sum+r.physicalCrossovers,0),fullDurationEpisodes:rows.filter(r=>r.termination==='duration').length};}
fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(Object.fromEntries(Object.entries(report.results).map(([k,{episodes,...v}])=>[k,v])));
force.delete();d.delete();m.delete();vfs.delete();await actor.release();
