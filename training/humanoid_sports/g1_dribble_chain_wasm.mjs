// Actual MuJoCo WASM oracle for own fixed-feed regulation-ball learned dribble,
// same bounded Jacobian feedback and exact contact-triggered stage switch.
import fs from 'node:fs';
import crypto from 'node:crypto';
import getMujoco from '@mujoco/mujoco';
const [xmlPath,nativePath,outPath]=process.argv.slice(2);
if(!outPath)throw Error('Usage: node g1_dribble_chain_wasm.mjs xml native-oracle output');
const native=JSON.parse(fs.readFileSync(nativePath)),xml=fs.readFileSync(xmlPath);
if(crypto.createHash('sha256').update(xml).digest('hex')!==native.modelSha256)throw Error('Model mismatch');
const mj=await getMujoco(),vfs=new mj.MjVFS();vfs.addBuffer('dribble.xml',new Uint8Array(xml));
const m=mj.MjModel.mj_loadXML('dribble.xml',vfs),d=new mj.MjData(m),force=new mj.DoubleBuffer(6),jac=new mj.DoubleBuffer(3*m.nv),jacr=new mj.DoubleBuffer(3*m.nv);
if(m.nq!==43||m.nv!==41||m.nu!==29||m.neq!==0||Math.abs(m.opt.timestep-.002)>1e-10)throw Error('Physical ABI mismatch');
const id=(type,name)=>{const v=mj.mj_name2id(m,type,name);if(v<0)throw Error('Missing '+name);return v;};
const hand=id(5,'right_rubber_hand_contact'),ball=id(5,'sports_ball'),floor=id(5,'floor');
const pads=new Set(['left','right'].flatMap(s=>[0,1,2,3].map(i=>id(5,s+'_contact_'+i))));
const hi=native.highArmTargets,lo=native.lowArmTargets,arm=[22,23,24,25,26,27,28],baseHand=native.baseHand;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),sm=x=>{const t=clamp(x,0,1);return t*t*(3-2*t);},norm=a=>Math.hypot(...a);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
function run(row){
 const p=row.parameters,stage2=row.stage2;
 let [delay,down,up,bdelay,feedback,trim,tx,ty]=p;let predictive=false,lead=0,center=0,follow=0,cap=.24,sfrac=0,contactH=0,switched=false;
 mj.mj_resetData(m,d);d.qpos.set(native.reset.qpos);d.qvel.set(native.reset.qvel);d.ctrl.set(native.reset.ctrl);
 d.qpos.set([...row.initialBallPosition,1,0,0,0],36);d.qvel.set([...row.initialBallVelocity,0,0,0],35);mj.mj_forward(m,d);
 let prevHand=false,grounded=false,pending=null,chain=null,apex=d.qpos[38],phase=0,start=delay,stamp=-1,cycles=0,unique=0,free=0,dead=0,events=[],peakPalm=0,peakFloor=0,excess=0,maxTilt=0,minHeight=2,otherTicks=0,lastCtrl=hi.slice(),reason='duration',valid=true,finalPads=new Set();
 let firstFloorXY=null,firstFloorVXY=null,maxPost=0,everFloor=false,secondSeen=false,secondApex=0,secondVz=null;
 for(let i=0;i<Math.round(native.seconds/.002);i++){
  const t=i*.002;let target;
  if(phase===0){const f=sm((t-start)/down);target=hi.map((x,j)=>x+f*(lo[j]-x));target[5]+=trim*f;}
  else if(phase===1){const f=sm((t-stamp-follow)/up);target=lo.map((x,j)=>x+f*(hi[j]-x));target[5]+=trim*(1-f);}
  else target=hi.slice();
  if(i%5===0){
   mj.mj_jacGeom(m,d,jac,jacr,hand);
   const J=jac.GetView(),x=arm.map(a=>J[6+a]),y=arm.map(a=>J[m.nv+6+a]),pos=Array.from(d.qpos.slice(36,38)),hv=Array.from(d.geom_xpos.slice(hand*3,hand*3+2));
   const err=pos.map((a,j)=>clamp(a+[tx,ty][j]+lead*d.qvel[35+j]+center*(a-(baseHand[j]+native.feedOffset[j]))-hv[j],switched?-.20:-.15,switched?.20:.15));
   const A=x.reduce((s,v)=>s+v*v,0)+.015,B=x.reduce((s,v,j)=>s+v*y[j],0),D=y.reduce((s,v)=>s+v*v,0)+.015,det=A*D-B*B;
   const u=(D*err[0]-B*err[1])/det,v=(A*err[1]-B*err[0])/det;
   lastCtrl=target.map((a,j)=>clamp(a+clamp(feedback*(x[j]*u+y[j]*v),-cap,cap),m.actuator_ctrlrange[2*arm[j]],m.actuator_ctrlrange[2*arm[j]+1]));
  }
  for(let j=0;j<7;j++)d.ctrl[arm[j]]=lastCtrl[j];
  mj.mj_step(m,d);
  const pos=Array.from(d.qpos.slice(36,39)),vel=Array.from(d.qvel.slice(35,38));let handTouch=false,floorTouch=false,other=false;finalPads=new Set();
  if(!Array.from(d.qpos).every(Number.isFinite)||!Array.from(d.qvel).every(Number.isFinite)||!Array.from(d.actuator_force).every(Number.isFinite)){valid=false;reason='nonfinite';break;}
  for(let j=0;j<29;j++)excess=Math.max(excess,d.actuator_force[j]-m.actuator_forcerange[j*2+1],m.actuator_forcerange[j*2]-d.actuator_force[j]);
  const contacts=d.contact;
  for(let j=0;j<d.ncon;j++){
   const c=contacts.get(j);
   try{
    if(c.dist>0)continue;const a=c.geom1,b=c.geom2;
    if(a===floor||b===floor){const o=a===floor?b:a;if(pads.has(o))finalPads.add(o);}
    if(a!==ball&&b!==ball)continue;
    const o=a===ball?b:a;
    if(o===hand){handTouch=true;mj.mj_contactForce(m,d,j,force);peakPalm=Math.max(peakPalm,force.GetView()[0]);}
    else if(o===floor){floorTouch=true;mj.mj_contactForce(m,d,j,force);peakFloor=Math.max(peakFloor,force.GetView()[0]);}
    else other=true;
   }finally{c.delete();}
  }contacts.delete();
  if(other){otherTicks++;pending=null;chain=null;}
  apex=Math.max(apex,pos[2]);if(everFloor)maxPost=Math.max(maxPost,pos[2]);if(secondSeen)secondApex=Math.max(secondApex,pos[2]);
  if(floorTouch&&!grounded){
   events.push({event:'floor',t:d.time,position:pos,velocity:vel});if(firstFloorXY===null){firstFloorXY=pos.slice(0,2);firstFloorVXY=vel.slice(0,2);}
   everFloor=true;grounded=true;
   if(cycles>=1&&!secondSeen){secondSeen=true;secondVz=vel[2];}
   if(stage2&&!switched&&chain!==null){
    [delay,down,up,bdelay,feedback,trim,tx,ty,lead,center,follow,cap,sfrac,contactH]=stage2;predictive=true;switched=true;
   }
   if(chain!==null&&d.time-chain>.02&&!handTouch&&apex>=.30&&pending===null)pending=d.time;
   else{pending=null;chain=null;free++;}
   apex=pos[2];phase=0;start=t+bdelay;
  }
  if(!floorTouch&&pos[2]>.14){
   if(grounded&&predictive&&vel[2]>0){
    const peak=pos[2]+vel[2]**2/(2*9.81),targetZ=Math.min(contactH,Math.max(.30,peak-.005));
    const disc=vel[2]**2-2*9.81*(targetZ-pos[2]),hit=(vel[2]-Math.sqrt(Math.max(0,disc)))/9.81;
    start=t+Math.max(0,hit-sfrac*down+bdelay*.25);phase=0;
   }
   grounded=false;
  }
  if(handTouch&&!prevHand&&!floorTouch){
   events.push({event:'palm',t:d.time,position:pos,velocity:vel});
   if(chain===null&&pending===null){unique++;chain=d.time;apex=pos[2];free=0;}
   else if(pending!==null&&d.time-pending>.02&&apex>=.30){cycles++;unique++;events.push({event:'complete-hand-floor-hand',t:d.time,floorTime:pending,reboundApexM:apex});pending=null;chain=d.time;apex=pos[2];free=0;}
   if(!switched||phase!==1){phase=1;stamp=t;}
  }
  if(phase===1&&t-stamp>=up+follow)phase=2;
  prevHand=handTouch;
  const tilt=Math.acos(clamp(1-2*(d.qpos[4]**2+d.qpos[5]**2),-1,1));
  maxTilt=Math.max(maxTilt,tilt);minHeight=Math.min(minHeight,d.qpos[2]);
  dead=pos[2]<.15&&Math.abs(vel[2])<.4?dead+1:0;
  if(d.qpos[2]<.65||tilt>.45){reason='fall';break;}
  if(norm(sub(pos.slice(0,2),baseHand.slice(0,2)))>.55||pos[2]>1.4){reason='lost';break;}
  if(free>=2){reason='two-uncontrolled-bounces';break;}
  if(dead>=150){reason='dead-ball';break;}
 }
 const warnings=d.warning;for(let i=0;i<warnings.size();i++){const w=warnings.get(i);if(w.number)valid=false;w.delete();}
 return {seed:row.seed,stress:row.stress,valid,cycles,uniqueHandEvents:unique,ballRespawns:0,termination:reason,elapsedSeconds:d.time,otherBallContactTicks:otherTicks,peakPalmNormalForceN:peakPalm,peakFloorNormalForceN:peakFloor,maxActuatorLimitExcessNm:excess,minRootHeightM:minHeight,maxRootTiltRad:maxTilt,finalFootPads:finalPads.size,firstFloorXY,firstFloorVXY,maxPostFloorApexM:maxPost,maxAfterSecondFloorApexM:secondApex,secondFloorVz:secondVz,events};
}
const report={schemaVersion:1,kind:'two-stage-regulation-ball-dribble-WASM-oracle',modelSha256:native.modelSha256,backend:'MuJoCo 4.2 WASM',banks:{}};
for(const [label,bank] of Object.entries(native.banks)){
 report.banks[label]={};
 for(const [name,b] of Object.entries(bank)){
  const rows=b.episodes.map(run);
  const summ={episodes:rows.length,completedCycles:rows.reduce((s,r)=>s+r.cycles,0),atLeastOne:rows.filter(r=>r.cycles>=1).length,atLeastTwo:rows.filter(r=>r.cycles>=2).length,falls:rows.filter(r=>r.termination==='fall').length,valid:rows.filter(r=>r.valid).length,fullDuration:rows.filter(r=>r.termination==='duration').length};
  const agreement=rows.filter((r,i)=>r.cycles===b.episodes[i].cycles).length;report.banks[label][name]={summary:summ,cycleCountAgreement:agreement,episodes:rows};console.log(label,name,summ,'agreement',agreement);
 }
}
fs.writeFileSync(outPath,JSON.stringify(report)+'\n');jac.delete();jacr.delete();force.delete();d.delete();m.delete();vfs.delete();
