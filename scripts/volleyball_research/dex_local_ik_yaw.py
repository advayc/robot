from pathlib import Path
import runpy,json,itertools
s=runpy.run_path(str(Path(__file__).with_name('dex_flat_pose.py')));np=s['np'];mj=s['mj'];m=s['m'];t=s['t'];SplitActor=s['SplitActor'];fingers=s['fingers'];drive=s['drive'];smooth=s['smooth'];bq=m.joint('volleyball_free').qposadr[0];bv=m.joint('volleyball_free').dofadr[0];ball=m.geom('volleyball').id;ready,d,c=s['prepare'](-1.5,.2,.4,5.,False,False,True,1.3,.2);q=d.qpos.copy();v=d.qvel.copy();u=d.ctrl.copy();pr=c.prior.copy();phase=c.phase;target=np.asarray(ready['target']);origin=np.asarray(ready['palms'][1]);print('PREP',json.dumps(ready),flush=True)

def trial(dx,dy,dz,vz,sp,el,start,dur,wrist=0.,curl=0.,retract=.7,wrdelta=0.,second_roll=0.,second_scale=0.,second_delay=.18,fade_duration=.6,second_motion_enabled=True,second_wp_bias=0.,second_wr_bias=0.,kx=0.,ky=0.,kt=0.,pos_gain=0.,rot_gain=0.,damping=.02,second_wy_bias=0.):
 d=mj.MjData(m);d.qpos[:]=q;d.qvel[:]=v;d.ctrl[:]=u;d.qpos[bq:bq+3]=origin+[dx,dy,dz];d.qpos[bq+3:bq+7]=[1,0,0,0];d.qvel[bv:]=[0,0,vz,0,0,0];mj.mj_forward(m,d);c=SplitActor(m,t,fingers);c.prior=pr.copy();c.phase=phase;initial=any(ball in ct.geom and ct.dist<=0 for ct in d.contact);episodes=[];last=0;maxvz=-9.;maxz=-9.;first={};stats=dict(minHeightM=2.,peakTiltRad=0.,peakForceFraction=0.);ok=True;support=0;first_release=None;second_release_t=None;release_flights=[];samples=[]
 for k in range(1200):
  time=k*.005
  if k%4==0:
   tr=smooth((time-start)/dur);aim=target.copy();aim[1,0]+=sp*tr;aim[1,3]+=el*tr;aim[1,5]+=wrist*tr;aim[1,4]+=wrdelta*tr
   if first_release is not None and second_scale and second_motion_enabled:
    after=time-first_release['step']*.005;return_tr=smooth(after/.12);aim[1]=aim[1]+(target[1]-aim[1])*return_tr;rp=np.asarray(first_release['pos']);rv=np.asarray(first_release['vel']);disc=rv[2]**2-2*9.81*(1.22-rp[2]);intercept=(rv[2]+np.sqrt(max(0.,disc)))/9.81;pred=rp[:2]+rv[:2]*intercept;adjust_x=float(np.clip(kx*(pred[0]-.468),-.22,.22));adjust_y=float(np.clip(ky*(pred[1]+.336),-.22,.22));delay=float(np.clip(second_delay+kt*(intercept-.265),.04,.24));aim[1,1]+=(second_roll+adjust_y)*smooth(after/.12);tr2=smooth((after-delay)/.12);aim[1,0]+=sp*second_scale*tr2+adjust_x*smooth(after/.12);aim[1,3]+=el*second_scale*tr2;aim[1,5]+=wrist*second_scale*tr2+second_wp_bias*smooth(after/.12);aim[1,4]+=wrdelta*second_scale*tr2+second_wr_bias*smooth(after/.12);aim[1,6]+=second_wy_bias*smooth(after/.12)
    if pos_gain or rot_gain:
     pg=m.geom('right_articulated_palm').id;wg=m.body('right_wrist_yaw_link').id;Jp=np.zeros((3,m.nv));Jr=np.zeros((3,m.nv));mj.mj_jacGeom(m,d,Jp,Jr,pg);ii=s['inds'][1];jj=c.v[ii];actual=d.geom_xpos[pg];n=d.xmat[wg].reshape(3,3)[:,1];goal=np.array([pred[0],pred[1],1.10]);ep=goal-actual;er=np.cross(n,np.array([0.,0.,-1.]));W=.22;J=np.concatenate([Jp[:,jj],W*Jr[:,jj]],axis=0);e=np.concatenate([pos_gain*ep,W*rot_gain*er]);delta=J.T@np.linalg.solve(J@J.T+damping*np.eye(6),e);aim[1]+=np.clip(delta,-.22,.22)*smooth((after-.02)/.1)
   # Fade correction back to the original learned actor, not frozen pose targets.
   cmd=np.zeros(3,np.float32)
   fade_begin=second_release_t if second_release_t is not None else (.72 if second_scale else retract)
   if time>fade_begin+fade_duration+.1:
    R=d.xmat[m.body('pelvis').id].reshape(3,3);err=q[:2]-d.qpos[:2];world=np.clip(1.2*err-.2*d.qvel[:2],-.35,.35);local=R.T@np.array([*world,0.]);yaw=np.arctan2(R[1,0],R[0,0]);cmd=np.array([local[0],local[1],np.clip(-.7*yaw,-.25,.25)],np.float32)
    if np.linalg.norm(err)<.04 and abs(yaw)<.08:cmd.fill(0.)
   c.controls(d,cmd);base=c.prior.copy();idx=s['inds'][1];res=np.zeros(29,np.float32);res[idx]=np.clip((aim[1]-t.default[idx])/t.scale[idx]-base[idx],-5.,5.)*(1-smooth((time-fade_begin)/fade_duration));applied=base+res;c.prior=applied.copy();d.ctrl[c.a]=t.default+t.scale*applied
   for name,x in fingers.items():
    if name.startswith('right') and ('index' in name or 'middle' in name):d.ctrl[m.actuator(name).id]=np.clip(curl*tr*(1-smooth((time-.45)/.5)),*m.joint(name).range)
  mj.mj_step(m,d);step=k+1;touch=[];feet=set()
  for ct in d.contact:
   a,b=map(int,ct.geom);n1=m.geom(a).name;n2=m.geom(b).name
   if 'floor' in (n1,n2) and ct.dist<=0:
    other=n2 if n1=='floor' else n1
    if other.startswith('left_foot'):feet.add('left')
    if other.startswith('right_foot'):feet.add('right')
   if ball in (a,b) and ct.dist<=0:
    name=n2 if a==ball else n1;first.setdefault(name,step);touch.append(name)
  support+=int(bool(feet))
  if touch:
   if len(samples)>=5:release_flights.append(dict(first=samples[0][0],last=samples[-1][0],accel=float(np.polyfit(np.asarray(samples)[:,0]*.005,np.asarray(samples)[:,1],1)[0]),vzStart=samples[0][1],maxZ=max(x[2] for x in samples)))
   samples=[]
  elif last and 'floor' not in first:samples.append([step,float(d.qvel[bv+2]),float(d.qpos[bq+2])])
  if any('_hand_' in x or 'articulated_palm' in x for x in touch):
   if step>last+4 or not episodes:episodes.append(dict(first=step,last=step,geoms=sorted(set(touch)),pos=d.qpos[bq:bq+3].tolist(),vel=d.qvel[bv:bv+3].tolist(),palmNormal=d.xmat[m.body("right_wrist_yaw_link").id].reshape(3,3)[:,1].tolist()))
   else:episodes[-1]['last']=step;episodes[-1]['geoms']=sorted(set(episodes[-1]['geoms']+touch));episodes[-1]['pos']=d.qpos[bq:bq+3].tolist();episodes[-1]['vel']=d.qvel[bv:bv+3].tolist();episodes[-1]['palmNormal']=d.xmat[m.body('right_wrist_yaw_link').id].reshape(3,3)[:,1].tolist()
   last=step
  elif last and 'floor' not in first:
   if first_release is None:first_release=dict(step=step,vel=d.qvel[bv:bv+3].tolist(),pos=d.qpos[bq:bq+3].tolist())
   elif len(episodes)>=2 and second_release_t is None:second_release_t=step*.005
   maxvz=max(maxvz,float(d.qvel[bv+2]));maxz=max(maxz,float(d.qpos[bq+2]))
  ok=s['s']['update_envelope'](m,d,stats)
  if not ok:break
 drift=float(np.linalg.norm(d.qpos[:2]-q[:2]));recovered=bool(ok and d.qpos[2]>.73 and np.linalg.norm(d.qvel[:3])<.15 and drift<.2)
 return dict(context=[dx,dy,dz,vz],motion=[sp,el,start,dur,wrist,curl,retract,wrdelta,second_roll,second_scale,second_delay,fade_duration,second_motion_enabled,second_wp_bias,second_wr_bias,kx,ky,kt,pos_gain,rot_gain,damping,second_wy_bias],initialOverlap=initial,contacts=first,episodes=episodes,firstRelease=first_release,flights=release_flights,maxVz=maxvz,apex=maxz,recovered=recovered,rootDriftM=drift,supportFraction=support/(k+1),valid=ok,**stats)
if __name__=='__main__':
 from xml.etree import ElementTree as ET
 from pathlib import Path
 orig=m;src=ET.fromstring(Path('reports/volleyball/receive-set/articulated-court.xml').read_text());contacts=src.find('contact')
 for i in range(orig.ngeom):
  hand=orig.geom(i).name
  if '_hand_' in hand or 'articulated_palm' in hand:ET.SubElement(contacts,'pair',geom1=hand,geom2='volleyball',condim='3',solref='-35000 -22',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
 m=mj.MjModel.from_xml_string(ET.tostring(src,encoding='unicode'))
 for pg,rg,wy in itertools.product((.6,1.2,1.8),(.5,1.),(.15,.3)):
  z=trial(.03,0.,.3,-.3,-.4,-.6,.06,.12,-.25,0.,.35,.2,-.8,1.,.12,.45,True,.2,.15,0.,0.,0.,pg,rg,.02,wy);print(json.dumps(z),flush=True)
