"""Benign foam dodgeball receiving curriculum: passive short vertical release.

Actual articulated original 2ms G1 high-gain pose-controller (NOT the official
5ms learned velocity actor). The free soft-ball proxy is released above a
voluntary prepared hand cradle from an explicit scenario setup, with zero
initial velocity and normal gravity. No aimed throw, attachment, weld, ball
teleport during the measured receive, external force or hardware control.
"""
import argparse,hashlib,json,xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np,mujoco as mj
from scipy.optimize import minimize
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'.cache/g1-dodgeball-defense'
OUT.mkdir(exist_ok=True,parents=True)
SPEC=json.loads((ROOT/'public/embodiments/g1.json').read_text())
R=.0889;M=.140
def model_from(source):
    r=ET.parse(source).getroot()
    assert r.find('option').get('timestep')=='.002'
    wb=r.find('worldbody')
    # Keep the exact verified G1 + original conservative hand hulls and floor.
    hoop=wb.find('body[@name="sports_hoop"]')
    if hoop is not None:wb.remove(hoop)
    body=wb.find('body[@name="sports_ball"]')
    body.set('pos',f'3 0 {R}')
    g=body.find('geom[@name="sports_ball"]')
    g.set('size',str(R));g.set('mass',str(M));g.set('rgba','.98 .64 .12 1')
    g.set('solref','.035 .65');g.set('solimp','.8 .95 .001')
    inertia=body.find('inertial')
    if inertia is not None:
        inertia.set('mass',str(M));inertia.set('diaginertia',' '.join([str(.4*M*R*R)]*3))
    contact=r.find('contact')
    if contact is not None:
        for item in list(contact):
            if item.tag=='pair' and 'sports_ball' in (item.get('geom1'),item.get('geom2')):
                item.set('solref','.035 .65');item.set('solimp','.8 .95 .001')
    key=r.find('keyframe/key')
    a=key.get('qpos').split()
    key.set('qpos',' '.join(a[:36]+['3','0',str(R),'1','0','0','0']))
    xml=ET.tostring(r,encoding='unicode')
    m=mj.MjModel.from_xml_string(xml)
    assert (m.nq,m.nv,m.nu,m.neq)==(43,41,29,0)
    assert m.opt.timestep==.002 and np.allclose(m.opt.gravity,[0,0,-9.81])
    return m,xml
def probe(source):
    m,xml=model_from(source);d=mj.MjData(m);k=mj.MjData(m)
    ball=m.geom('sports_ball').id;floor=m.geom('floor').id
    hg=[m.geom(f'{side}_rubber_hand_contact').id for side in ('left','right')]
    q=m.joint('sports_ball_free').qposadr[0];v=m.joint('sports_ball_free').dofadr[0]
    assert m.geom_size[ball,0]==R and m.body_mass[m.geom_bodyid[ball]]==M
    assert np.all(m.actuator_forcelimited)
    act={m.actuator(i).name:i for i in range(m.nu)}
    home=np.array(SPEC['home'])
    assert [m.actuator(i).name for i in range(m.nu)]==SPEC['actuatorNames']
    assert np.allclose(m.actuator_gainprm[:,0],SPEC['kp'])
    feet=[[m.geom(name).id for name in SPEC['footGroups'][side]] for side in ('left','right')]
    def tilt():return float(2*np.arcsin(min(1,np.hypot(d.qpos[4],d.qpos[5]))))
    def contacts():
        hands=set();pads=set();floor_ball=False;other=set()
        for c in d.contact[:d.ncon]:
            a,b=c.geom1,c.geom2
            if ball in (a,b):
                otherid=b if a==ball else a
                if otherid in hg:hands.add(otherid)
                elif otherid==floor:floor_ball=True
                else:other.add(m.geom(otherid).name)
            if floor in (a,b):
                g=b if a==floor else a
                if g in feet[0]+feet[1]:pads.add(g)
        return len(hands),len(pads),floor_ball,other
    def pose(params):
        p,e,roll,wr,hip=params[:5]
        wp,wy=params[5:] if len(params)==7 else (0.,0.)
        target=home.copy()
        for side,sign in [('left',1),('right',-1)]:
            for n,value in [('shoulder_pitch',p),('elbow',e),('shoulder_roll',sign*roll),('shoulder_yaw',0),('wrist_roll',sign*wr),('wrist_pitch',wp),('wrist_yaw',sign*wy),('hip_pitch',-hip),('knee',2*hip),('ankle_pitch',-hip)]:
                target[act[side+'_'+n+'_joint']]=value
        return target
    def ready(params):
        target=pose(params)
        mj.mj_resetDataKeyframe(m,d,0)
        d.qpos[q:q+3]=[3,0,R];d.ctrl[:]=home
        for _ in range(1500):mj.mj_step(m,d)
        old=d.ctrl.copy()
        for i in range(1,1501):
            t=min(1,i/1000);blend=t**3*(10+t*(-15+6*t));d.ctrl[:]=old+(target-old)*blend;mj.mj_step(m,d)
        return (d.qpos[2]>.72 and tilt()<.15 and contacts()[1]==8),target
    def placement():
        # Kinematic geometry query in separate data. No dynamics modified.
        k.qpos[:]=d.qpos;k.qvel[:]=d.qvel;k.ctrl[:]=d.ctrl
        mj.mj_forward(m,k)
        mid=k.geom_xpos[hg].mean(0)
        def distance(xz):
            k.qpos[q:q+3]=[xz[0],0,xz[1]];mj.mj_forward(m,k)
            distances=[];normal_z=[];normal_x=[]
            for g in hg:
                segment=np.zeros(6);dist=mj.mj_geomDistance(m,k,g,ball,.8,segment)
                normal=k.qpos[q:q+3]-segment[:3];normal/=max(1e-9,np.linalg.norm(normal))
                distances.append(dist);normal_z.append(normal[2]);normal_x.append(normal[0])
            return np.array(distances),np.array(normal_z),np.array(normal_x)
        def objective(xz):
            dis,nz,nx=distance(xz)
            return float(np.sum((dis+.00025)**2)*100+np.sum(np.maximum(0,.35-nz)**2)*.05+np.mean(nx)**2*.02)
        opt=minimize(objective,[mid[0]+.025,mid[2]+.09],bounds=[(mid[0]-.15,mid[0]+.18),(mid[2]-.02,mid[2]+.19)],method='Nelder-Mead',options={'maxiter':100,'xatol':1e-6})
        dis,nz,nx=distance(opt.x)
        return opt.x,dis,nz,nx
    def trial(params,drop,close,close_time,offset=(0.,0.)):
        good,target=ready(params)
        if not good:return {'params':params,'drop':drop,'passed':False,'reason':'ready stance invalid'}
        xz,dis,nz,nx=placement()
        # Explicit new scenario start: free ball initially above the cradle.
        # Require positive clearance/no contact before first physical tick.
        d.qpos[q:q+3]=[xz[0]+offset[0],offset[1],xz[1]+drop]
        d.qpos[q+3:q+7]=[1,0,0,0];d.qvel[v:v+6]=0
        mj.mj_forward(m,d)
        start=d.qpos[q:q+3].copy()
        if contacts()[0] or contacts()[2]:return {'params':params,'drop':drop,'passed':False,'reason':'release starts with contact'}
        first=None;first_dual=None;dual=0;longest=0;last=0;floor_ticks=0;minz=2;peak=0.;force=0.;other=set();trace=[]
        t0=d.time
        for i in range(1000):
            # Hold only original ready-pose position servos; ball and root are free.
            # Close the palms only after actual bilateral physical contact;
            # original servo targets and force caps, no virtual hold forces.
            desired=target.copy()
            if first_dual is not None:
                t=min(1.,((i-first_dual)*.002)/close_time)
                b=t**3*(10+t*(-15+6*t))
                desired[act['left_shoulder_roll_joint']]-=close*b
                desired[act['right_shoulder_roll_joint']]+=close*b
            assert np.all(desired>=m.actuator_ctrlrange[:,0]-1e-9) and np.all(desired<=m.actuator_ctrlrange[:,1]+1e-9)
            d.ctrl[:]=desired;mj.mj_step(m,d)
            hands,pads,ground,names=contacts();floor_ticks+=ground;other.update(names)
            if hands and first is None:first=float(d.time-t0)
            if hands==2:
                if first_dual is None:first_dual=i
                dual+=1;last+=1;longest=max(longest,last)
            else:last=0
            peak=max(peak,tilt());minz=min(minz,float(d.qpos[2]))
            force=max(force,float(np.max(np.abs(d.actuator_force)/np.max(np.abs(m.actuator_forcerange),axis=1))))
            if i%10==0:trace.append({'t':float(d.time-t0),'ball':d.qpos[q:q+3].tolist(),'hands':hands,'pads':pads})
            if ground or d.qpos[2]<.65 or peak>.25:break
        hands,pads,ground,names=contacts()
        result={'params':params,'dropHeightM':drop,'offset':offset,'initialBall':start.tolist(),'kinematicContactDistance':dis.tolist(),'contactNormalZ':nz.tolist(),'contactNormalX':nx.tolist(),
            'firstHandContactS':first,'firstDualContactS':None if first_dual is None else (first_dual+1)*.002,'closeShoulderRollRad':close,'closeRampS':close_time,'bothContactTicks':dual,'longestBothContactS':longest*.002,'finalHands':hands,'finalPads':pads,'floorTicks':floor_ticks,'ballOtherContactGeoms':sorted(other),
            'ballEnd':d.qpos[q:q+3].tolist(),'ballFinalSpeedMps':float(np.linalg.norm(d.qvel[v:v+3])),'peakTiltRad':peak,'minPelvisM':minz,'maxForceRatio':force,'finalRootSpeedMps':float(np.linalg.norm(d.qvel[:2]))}
        result['passed']=bool(first is not None and first>0 and longest*.002>=1 and hands==2 and pads==8 and floor_ticks==0 and not other and d.qpos[q+2]>.5 and result['ballFinalSpeedMps']<.08 and minz>.72 and peak<.18 and force<=1.000001 and result['finalRootSpeedMps']<.02)
        return result,trace
    params=(-.85,1.5,0,.6,.15,-.30,-.18)
    rows=[];winner=None
    for close,close_time in [(.025,.12),(.05,.12),(.075,.12),(.10,.12),(.125,.12),(.05,.20),(.075,.20),(.10,.20)]:
        out=trial(params,.025,close,close_time)
        if isinstance(out,tuple):result,trace=out
        else:result=out;trace=[]
        rows.append(result);print(json.dumps(result),flush=True)
        if result.get('passed'):
            winner=(params,.025,close,close_time,result,trace);break
    result={'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'derivedModelSha256':hashlib.sha256(xml.encode()).hexdigest(),'ballMassKg':M,'ballRadiusM':R,'search':rows,'passed':bool(winner),'heldOut':[]}
    if winner:
        params,drop,close,close_time,nominal,trace=winner
        result['nominal']=nominal
        (OUT/'foam-passive-catch-active-nominal-trace.json').write_text(json.dumps(trace))
        for dx,dy,dz in [(0,0,.003),(0,0,-.003),(.001,0,0),(-.001,0,0),(0,.001,0),(0,-.001,0)]:
            row,_=trial(params,drop+dz,close,close_time,(dx,dy))
            result['heldOut'].append(row);print('HELDOUT',json.dumps(row),flush=True)
        (OUT/'foam-passive-catch-active.xml').write_text(xml)
    (OUT/'foam-passive-catch-active-report.json').write_text(json.dumps(result,indent=2))
    print('PASSIVE CATCH',result['passed'],'held-out',sum(x['passed'] for x in result['heldOut']),'/',len(result['heldOut']),flush=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('source',type=Path,help='Previously verified shared standard basketball XML with real G1 hand hulls')
    args=parser.parse_args();probe(args.source)
