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
def probe(source,mode="refinement"):
    wrist_allowed=mode.startswith("wrist-")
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
    wrist_body_ids={m.body(s+'_wrist_yaw_link').id for s in ('left','right')}
    allowed_wrist_geoms={g for g in range(m.ngeom) if m.geom_bodyid[g] in wrist_body_ids and g not in hg and m.geom_contype[g]!=0}
    wrist_labels={f'{m.geom(g).name or "unnamed"}[{g}]@{m.body(m.geom_bodyid[g]).name}' for g in allowed_wrist_geoms}
    assert len(wrist_labels)==2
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
                else:other.add(f'{m.geom(otherid).name or "unnamed"}[{otherid}]@{m.body(m.geom_bodyid[otherid]).name}')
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
    def trial(params,drop,offset=(0.,0.),feedback=None,alignment=None):
        good,target=ready(params)
        if not good:return {'params':params,'drop':drop,'passed':False,'reason':'ready stance invalid'}
        xz,dis,nz,nx=placement()
        # Explicit new scenario start: free ball initially above the cradle.
        # Require positive clearance/no contact before first physical tick.
        d.qpos[q:q+3]=[xz[0]+offset[0],offset[1],xz[1]+drop]
        d.qpos[q+3:q+7]=[1,0,0,0];d.qvel[v:v+6]=0
        mj.mj_forward(m,d)
        start=d.qpos[q:q+3].copy()
        if contacts()[0] or contacts()[2] or contacts()[3]:return {'params':params,'drop':drop,'passed':False,'reason':'release starts with contact'}
        correction=np.zeros(29)
        if alignment is not None:
            scale,ramp=alignment
            # Privileged simulated incoming ball position, not labelled offset.
            # Convert measured horizontal offset from the physical cradle to
            # tiny actual joint targets using current hand translational Jacobian.
            # No ball or free-base writes. No real deployment claim.
            delta=np.array([start[0]-xz[0],start[1],0.])*scale
            assert np.linalg.norm(delta)<.012
            for side,g in zip(('left','right'),hg):
                jp=np.zeros((3,m.nv));jr=np.zeros((3,m.nv))
                mj.mj_jacGeom(m,d,jp,jr,g)
                aids=[act[side+'_'+n+'_joint'] for n in ('shoulder_pitch','shoulder_roll','elbow','wrist_pitch')]
                dofs=[m.jnt_dofadr[m.actuator_trnid[aid,0]] for aid in aids]
                dp=np.linalg.lstsq(jp[:,dofs],delta,rcond=.04)[0]
                correction[aids]=np.clip(dp,-.035,.035)
        first=None;first_dual=None;dual=0;longest=0;last=0;floor_ticks=0;minz=2;peak=0.;force=0.;other=set();trace=[]
        t0=d.time
        for i in range(1500 if wrist_allowed else 1000):
            # Hold only original ready-pose position servos; ball and root are free.
            desired=target.copy()
            if alignment is not None:
                w=min(1.,(i+1)*.002/ramp);w=w*w*(3-2*w)
                desired+=correction*w
                assert np.all(desired>=m.actuator_ctrlrange[:,0]-1e-10) and np.all(desired<=m.actuator_ctrlrange[:,1]+1e-10)
            if feedback is not None and first_dual is not None:
                gain,closing=feedback
                # Privileged simulation-only ball and cradle state, actual
                # physical contact triggers the finite arm correction.
                w=min(1.,(i-first_dual)*.002/.16);w=w*w*(3-2*w)
                err=float(d.qpos[q]-(xz[0]-.012))
                bend=np.clip(gain*err,-.08,.08)*w
                for side,sign in [('left',1),('right',-1)]:
                    desired[act[side+'_wrist_pitch_joint']]+=bend
                    desired[act[side+'_shoulder_roll_joint']]-=sign*closing*w
                assert np.all(desired>=m.actuator_ctrlrange[:,0]-1e-10) and np.all(desired<=m.actuator_ctrlrange[:,1]+1e-10)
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
            'firstHandContactS':first,'bothContactTicks':dual,'longestBothContactS':longest*.002,'finalHands':hands,'finalPads':pads,'floorTicks':floor_ticks,'ballOtherContactGeoms':sorted(other),
            'ballEnd':d.qpos[q:q+3].tolist(),'ballFinalSpeedMps':float(np.linalg.norm(d.qvel[v:v+3])),'peakTiltRad':peak,'minPelvisM':minz,'maxForceRatio':force,'finalRootSpeedMps':float(np.linalg.norm(d.qvel[:2]))}
        result['wristContactMode']=wrist_allowed
        result['feedback']=feedback
        result['alignment']=alignment
        result['actuatorCorrectionRads']=correction.tolist()
        result['nonHandContactGeoms']=sorted(other-wrist_labels) if wrist_allowed else sorted(other)
        result['passed']=bool(first is not None and first>0 and longest*.002>=1 and hands==2 and pads==8 and floor_ticks==0 and not result['nonHandContactGeoms'] and d.qpos[q+2]>.5 and result['ballFinalSpeedMps']<.08 and minz>.72 and peak<.18 and force<=1.000001 and result['finalRootSpeedMps']<.02)
        return result,trace
    candidates=[(-.85,1.5,0,.6,.15,wp,wy) for wp,wy in [
       (-.35,0.),(.35,0.),(-.55,0.),(.55,0.),
       (-.30,.18),(.30,.18),(-.30,-.18),(.30,-.18),
       (-.48,.25),(.48,.25),(-.48,-.25),(.48,-.25)] ]
    drops=(.025,)
    if mode=='initial':
        candidates=[(-.85,1.5,0,.6,.15),(-.85,1.5,-.025,.6,.15),(-.85,1.5,-.05,.6,.15),(-.85,1.5,.025,.6,.15),(-.8,1.5,0,.65,.15),(-1.,1.3,0,.5,.15)]
        drops=(.025,.04)
    if mode=='wrist-aligned-heldout':
        params=(-.85,1.5,-.025,.6,.15);drop=.025;candidate=(1.3,.04)
        rng=np.random.default_rng(518221)
        nominal,_=trial(params,drop,alignment=candidate)
        held=[]
        for j in range(16):
            dx,dy,dz=rng.uniform(-1,1,3)*[.004,.004,.01]
            row,_=trial(params,drop+dz,(dx,dy),alignment=candidate)
            held.append(row);print('ALIGN HELDOUT',j,row['passed'],flush=True)
        report={'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'derivedModelSha256':hashlib.sha256(xml.encode()).hexdigest(),
            'scope':'Passive short vertical release; actual measured horizontal ball offset, tiny finite joint-safe hand Jacobian corrections. Privileged sim state only. No attached ball.',
            'ballMassKg':M,'ballRadiusM':R,'controller':candidate,'seed':518221,'offsetBoundsM':[.004,.004,.01],'nominal':nominal,'heldOut':held,'passed':bool(nominal['passed'] and all(x['passed'] for x in held))}
        (OUT/'foam-wrist-alignment-heldout.json').write_text(json.dumps(report,indent=2))
        print('ALIGN RESULT',nominal['passed'],sum(r['passed'] for r in held),'/',len(held),flush=True)
        return
    if mode=='wrist-aligned-dev':
        params=(-.85,1.5,-.025,.6,.15);drop=.025
        dev=[(-.004,0,.002),(.004,0,-.004),(.003,.004,.004),(-.002,-.004,-.004),(.002,.003,.007),(.0025,-.002,.001)]
        candidates=[(.7,.04),(1.,.04),(1.3,.04),(1.,.02),(1.,.06)]
        results=[]
        for candidate in candidates:
            rr=[]
            for dx,dy,dz in dev:
                row,_=trial(params,drop+dz,(dx,dy),alignment=candidate);rr.append(row)
            results.append({'controller':candidate,'rows':rr,'passed':sum(r['passed'] for r in rr)})
            print('ALIGN DEV',candidate,sum(r['passed'] for r in rr),flush=True)
        (OUT/'foam-wrist-alignment-development.json').write_text(json.dumps({'developmentCases':dev,'results':results},indent=2))
        return
    if mode=='wrist-feedback-dev':
        params=(-.85,1.5,-.025,.6,.15);drop=.025
        # Development cases intentionally separate from previously sealed
        # randomized holdout. No previous heldout outcomes used for selecting.
        dev=[(-.004,.0,.002),(.004,.0,-.004),(.003,.004,.004),(-.002,-.004,-.004)]
        arms=[(0.,.012),(-6.,.012),(6.,.012),(-6.,.024),(6.,.024)]
        results=[]
        for candidate in arms:
            rr=[]
            for dx,dy,dz in dev:
                row,_=trial(params,drop+dz,(dx,dy),candidate);rr.append(row)
            results.append({'controller':candidate,'rows':rr,'passed':sum(r['passed'] for r in rr)})
            print('DEV',candidate,sum(r['passed'] for r in rr),flush=True)
        (OUT/'foam-passive-wrist-feedback-development.json').write_text(json.dumps({'developmentCases':dev,'results':results},indent=2))
        return
    if wrist_allowed:
        # Geometry 29/37 audited as original named wrist-yaw collision bodies.
        # Predeclare nominal discovered in the rejected palm-only replay; only
        # exact physical wrist-yaw contact can be permitted in this new gate.
        # All original palm-only failure reports remain unchanged.
        params=(-.85,1.5,-.025,.6,.15);drop=.025
        nominal,trace=trial(params,drop)
        rng=np.random.default_rng(720621)
        held=[]
        for j in range(12):
            dx,dy,dz=rng.uniform(-1,1,3)*[.003,.003,.01]
            row,_=trial(params,drop+dz,(dx,dy))
            held.append(row);print('HELDOUT',j,json.dumps(row),flush=True)
        report={'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),
                'derivedModelSha256':hashlib.sha256(xml.encode()).hexdigest(),
                'ballMassKg':M,'ballRadiusM':R,'scope':'Passive short vertical release; actual bilateral rubber-hand contacts and original wrist-yaw collision body support only. No floor, other body, attachment, or real hardware.',
                'allowedOriginalWristCollisionGeoms':sorted(wrist_labels),'heldoutSeed':720621,'heldoutOffsetsM':[.003,.003,.01],
                'nominal':nominal,'heldOut':held,'passed':bool(nominal['passed'] and all(r['passed'] for r in held))}
        (OUT/'foam-passive-wrist-holdout-report.json').write_text(json.dumps(report,indent=2))
        (OUT/'foam-passive-wrist-holdout-trace.json').write_text(json.dumps(trace))
        print('WRIST HOLDOUT',nominal['passed'],sum(r['passed'] for r in held),'/',len(held),'PASS',report['passed'],flush=True)
        if report['passed']:(OUT/'foam-passive-wrist-holdout.xml').write_text(xml)
        return
    rows=[];winner=None
    for params in candidates:
        for drop in drops:
            out=trial(params,drop)
            if isinstance(out,tuple):result,trace=out
            else:result=out;trace=[]
            rows.append(result);print(json.dumps(result),flush=True)
            if result.get('passed'):
                winner=(params,drop,result,trace);break
        if winner:break
    result={'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'derivedModelSha256':hashlib.sha256(xml.encode()).hexdigest(),'ballMassKg':M,'ballRadiusM':R,'search':rows,'passed':bool(winner),'heldOut':[]}
    if winner:
        params,drop,nominal,trace=winner
        result['nominal']=nominal
        (OUT/'foam-passive-catch-nominal-trace.json').write_text(json.dumps(trace))
        for dx,dy,dz in [(0,0,.003),(0,0,-.003),(.001,0,0),(-.001,0,0),(0,.001,0),(0,-.001,0)]:
            row,_=trial(params,drop+dz,(dx,dy))
            result['heldOut'].append(row);print('HELDOUT',json.dumps(row),flush=True)
        (OUT/'foam-passive-catch.xml').write_text(xml)
    (OUT/('foam-passive-catch-'+mode+'-reproduced-report.json')).write_text(json.dumps(result,indent=2))
    print('PASSIVE CATCH',result['passed'],'held-out',sum(x['passed'] for x in result['heldOut']),'/',len(result['heldOut']),flush=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('source',type=Path,help='Previously verified shared standard basketball XML with real G1 hand hulls')
    parser.add_argument('--mode',choices=['initial','refinement','wrist-holdout','wrist-feedback-dev','wrist-aligned-dev','wrist-aligned-heldout'],default='refinement')
    args=parser.parse_args();probe(args.source,args.mode)
