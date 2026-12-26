"""Export a locally trained synthetic MjLab G1 policy into a fail-closed browser-contract bundle.

This does not enable browser playback: native/WASM observation + dynamics parity
and independent learned rollout acceptance are required before live deployment.
"""
from __future__ import annotations
import argparse
from dataclasses import asdict
import hashlib
import json
import os
from pathlib import Path
import subprocess
import shutil

PIN="eddac66d5a1e07e592fed6fb707476c870949a6b"
TERMS=("command","motion_anchor_pos_b","motion_anchor_ori_b","base_lin_vel","base_ang_vel","joint_pos","joint_vel","actions","ball_pos","ball_vel","hand_to_ball","ball_flags")
DIMS=(58,3,6,3,3,29,29,29,3,3,3,2)
MODEL_FIELDS=("qpos0","body_parentid","body_pos","body_quat","body_mass","body_inertia","body_ipos","body_iquat","jnt_type","jnt_qposadr","jnt_dofadr","jnt_bodyid","jnt_axis","jnt_pos","jnt_range","jnt_limited","dof_armature","dof_damping","dof_frictionloss","geom_bodyid","geom_type","geom_pos","geom_quat","geom_size","geom_contype","geom_conaffinity","geom_friction","geom_solref","geom_solimp","actuator_trnid","actuator_trntype","actuator_gaintype","actuator_biastype","actuator_gainprm","actuator_biasprm","actuator_ctrlrange","actuator_ctrllimited","actuator_forcerange","actuator_forcelimited","sensor_type","sensor_objtype","sensor_objid","sensor_adr","sensor_dim")

def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def write(path,obj):
    path.write_text(json.dumps(obj,indent=2,allow_nan=False)+"\n")
def git(path):
    return subprocess.check_output(["git","-C",str(path),"rev-parse","HEAD"],text=True,timeout=30).strip()
def plain(v):
    if hasattr(v,"detach"):v=v.detach().cpu().numpy()
    if hasattr(v,"tolist"):return v.tolist()
    return v

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root",type=Path,required=True)
    p.add_argument("--checkpoint",type=Path,required=True)
    p.add_argument("--checkpoint-sha256",required=True)
    p.add_argument("--motion",type=Path,required=True)
    p.add_argument("--motion-sha256",required=True)
    p.add_argument("--output",type=Path,required=True)
    a=p.parse_args()
    root=a.root.resolve();repo=root/"upstream";checkpoint=a.checkpoint.resolve();motion=a.motion.resolve()
    checkpoint.relative_to(root/"runs"/"g1_spike");motion.relative_to(repo/"motions")
    if sha(checkpoint)!=a.checkpoint_sha256 or sha(motion)!=a.motion_sha256:raise ValueError("Local generated artifact digest mismatch")
    if git(repo)!=PIN or not git(repo/"third_party/mjlab").startswith("447b0ed"):raise ValueError("Pin mismatch")
    motion_meta=json.loads(motion.with_suffix(".json").read_text())
    if motion_meta.get("source")!="synthetic":raise ValueError("Only authorized generated synthetic reference")
    out=a.output.resolve();out.mkdir(parents=True,exist_ok=False)
    os.environ.update(SPIKE_MOTION=str(motion),SPIKE_NET_HEIGHT="1.0",WANDB_MODE="disabled")
    import numpy as np
    import torch
    from torch import nn
    import mujoco
    import onnx
    import onnxruntime as ort
    import warp as wp
    import spike_task.tasks
    from mjlab.envs import ManagerBasedRlEnv
    from mjlab.rl import RslRlVecEnvWrapper
    from mjlab.tasks.registry import load_env_cfg,load_rl_cfg,load_runner_cls
    assert torch.cuda.is_available() and wp.get_device("cuda:0").is_cuda
    task="Spike-G1-Easy"
    cfg=load_env_cfg(task,play=True);cfg.scene.num_envs=1;cfg.seed=7219;cfg.episode_length_s=12.
    cfg.commands["motion"].motion_file=str(motion)
    cfg.commands["motion"].sampling_mode="start"
    assert cfg.commands["motion"].flight is None and cfg.sim.mujoco.timestep==.005 and cfg.decimation==4
    # Deterministic single-world contract fixtures only, not held-out training evaluation.
    for key in ("base_com","encoder_bias","foot_friction","push_robot"):cfg.events.pop(key,None)
    cfg.commands["motion"].joint_position_range=(0.,0.)
    env=ManagerBasedRlEnv(cfg,device="cuda:0")
    try:
        m=env.sim.mj_model;agent=load_rl_cfg(task)
        wrapped=RslRlVecEnvWrapper(env,clip_actions=agent.clip_actions)
        runner=load_runner_cls(task)(wrapped,asdict(agent),device="cuda:0")
        # Upstream load uses pickle: allowed here ONLY for this hash-verified checkpoint generated locally by our own training.
        runner.load(str(checkpoint),load_cfg={"actor":True},strict=True,map_location="cuda:0")
        policy=runner.get_inference_policy(device="cuda:0")
        cmd=env.command_manager.get_term("motion");action=env.action_manager.get_term("joint_pos");robot=env.scene["robot"]
        names=list(env.observation_manager.active_terms["actor"])
        dims=[int(np.prod(v)) for v in env.observation_manager.group_obs_term_dim["actor"]]
        assert tuple(names)==TERMS and tuple(dims)==DIMS and sum(dims)==171
        start=0;terms=[]
        for n,d in zip(names,dims):
            term=env.observation_manager.get_term_cfg("actor",n)
            assert term.history_length==0 and term.delay_min_lag==term.delay_max_lag==0
            terms.append(dict(name=n,start=start,length=d,scale=plain(term.scale) if term.scale is not None else 1.,clip=plain(term.clip),frame="torso" if n in ("motion_anchor_pos_b","motion_anchor_ori_b","ball_pos","ball_vel","hand_to_ball") else "declared source"))
            start+=d
        action_names=list(action.target_names);assert len(action_names)==29 and len(set(action_names))==29
        def row(v,n):
            q=np.asarray(plain(v));return np.broadcast_to(q.reshape(-1), (n,)).tolist()
        scale=row(action.scale,29);offset=row(action.offset,29)
        assert action.cfg.clip is None, "Unsupported per-joint action clipping"
        joint_names=list(robot.joint_names)
        joints=[m.joint("robot/"+n).id for n in joint_names]
        action_joints=[m.joint("robot/"+n).id for n in action_names]
        mapping=[]
        for jid,name,s,o in zip(action_joints,action_names,scale,offset):
            ids=np.flatnonzero((m.actuator_trnid[:,0]==jid)&(m.actuator_trntype==0))
            if len(ids)!=1:raise RuntimeError("Non-unique native joint servo; don't infer mapping")
            i=int(ids[0]);mapping.append(dict(name=name,jointId=int(jid),actuatorId=i,actuatorName=m.actuator(i).name,
                qposIndex=int(m.jnt_qposadr[jid]),dofIndex=int(m.jnt_dofadr[jid]),scale=s,offset=o,
                gain=plain(m.actuator_gainprm[i]),bias=plain(m.actuator_biasprm[i]),
                controlRange=plain(m.actuator_ctrlrange[i]),controlLimited=bool(m.actuator_ctrllimited[i]),
                forceRange=plain(m.actuator_forcerange[i]),forceLimited=bool(m.actuator_forcelimited[i])))
        # Actor only, includes its learned normalizer. No arbitrary graph, pickle or scripted playback in browser.
        actor=runner.alg.get_policy().as_onnx().to("cpu").eval()
        onnx_path=out/"actor.onnx"
        with torch.inference_mode():
            torch.onnx.export(actor,torch.zeros(1,171),str(onnx_path),opset_version=18,dynamo=False,
                              input_names=["obs"],output_names=["actions"],dynamic_axes={})
        graph=onnx.load(onnx_path,load_external_data=False)
        onnx.checker.check_model(graph)
        if onnx_path.stat().st_size>32*1024*1024 or any(x.data_location==onnx.TensorProto.EXTERNAL for x in graph.graph.initializer):
            raise ValueError("Oversize or externally referenced ONNX")
        if any(node.domain not in ("","ai.onnx") or any(attr.type in (onnx.AttributeProto.GRAPH,onnx.AttributeProto.GRAPHS) for attr in node.attribute) for node in graph.graph.node):
            raise ValueError("Unexpected custom/nested operator")
        sess=ort.InferenceSession(str(onnx_path),providers=["CPUExecutionProvider"])
        assert sess.get_inputs()[0].shape==[1,171] and sess.get_outputs()[0].shape==[1,29]
        # Actual scene XML and meshes; all local. Original or third-party assets are not automatically published.
        scene=out/"scene";env.scene.write(scene,zip=False)
        xml=scene/"scene.xml"
        native=mujoco.MjModel.from_xml_path(str(xml));cfg.sim.mujoco.apply(native)
        compiled=scene/"configured.xml";mujoco.mj_saveLastXML(str(compiled),native)
        native=mujoco.MjModel.from_xml_path(str(compiled))
        # Strictly verify the local model reconstructs all dynamics-relevant fields.
        for k in MODEL_FIELDS:
            actual=np.asarray(getattr(m,k));exported=np.asarray(getattr(native,k))
            if actual.shape!=exported.shape or not np.allclose(actual,exported,rtol=1e-5,atol=1e-7):
                raise RuntimeError(f"Scene round-trip mismatch: {k}")
        assert abs(native.opt.timestep-m.opt.timestep)<1e-9 and np.array_equal(native.opt.gravity,m.opt.gravity)
        model_info=dict(dimensions={k:int(getattr(m,k)) for k in ("nq","nv","nu","nbody","ngeom","nsensor")},
            fields={k:plain(getattr(m,k)) for k in MODEL_FIELDS},
            options=dict(timestep=float(m.opt.timestep),gravity=plain(m.opt.gravity),integrator=int(m.opt.integrator),
                         solver=int(m.opt.solver),iterations=int(m.opt.iterations),ls_iterations=int(m.opt.ls_iterations),
                         cone=int(m.opt.cone),enableflags=int(m.opt.enableflags),disableflags=int(m.opt.disableflags)))
        write(out/"model-fields.json",model_info)
        # Synthetic reference command parameters, not captured physical motion frames.
        ref=dict(fps=float(cmd.fps),anchorName=cmd.cfg.anchor_body_name,bodyNames=list(cmd.cfg.body_names),
            jointNames=joint_names,handBody=cmd.cfg.hand_body,handOffset=plain(cmd.hand_offset),
            referenceJointPosition=plain(cmd.motion.joint_pos),referenceJointVelocity=plain(cmd.motion.joint_vel),
            referenceAnchorPosition=plain(cmd.motion.body_pos_w[:,cmd.motion_anchor_body_index]),
            referenceAnchorQuaternion=plain(cmd.motion.body_quat_w[:,cmd.motion_anchor_body_index]),
            contactFrame=int(cmd.contact_frame),netX=float(cmd.net_x))
        write(out/"synthetic-reference.json",ref)
        # Capture only small independent parity fixtures; never replay their poses in live mode.
        fixtures=[];obs=wrapped.get_observations()
        with torch.inference_mode():
            for _ in range(12):
                raw=obs["actor"].detach().cpu().numpy().astype(np.float32)
                actual=policy(obs).detach().cpu().numpy().astype(np.float32)
                exported=sess.run(["actions"],{"obs":raw})[0]
                np.testing.assert_allclose(exported,actual,rtol=1e-4,atol=1e-5)
                data=env.sim.data
                fixtures.append(dict(frame=int(cmd.time_steps[0]),observations=raw[0].tolist(),actorActions=actual[0].tolist(),
                    previousActions=plain(env.action_manager.action[0]),ballActive=bool(cmd.ball_active[0]),ballHit=bool(cmd.hit[0]),
                    origin=plain(env.scene.env_origins[0]),state={k:plain(getattr(data,k)[0]) for k in ("qpos","qvel","ctrl","sensordata","xpos","xquat","mocap_pos","mocap_quat")}))
                obs,rew,done,_=wrapped.step(policy(obs))
                if bool(done[0]):break
        assert len(fixtures)>=1
        write(out/"parity-fixtures.json",fixtures)
        # Fail closed on missing assets/symlinks and bound export size.
        files=[]
        for file in sorted(out.rglob("*")):
            if file.is_symlink():raise ValueError("Unexpected symlink in scene bundle")
            if file.is_file():files.append(dict(path=file.relative_to(out).as_posix(),bytes=file.stat().st_size,sha256=sha(file)))
        if sum(f["bytes"] for f in files)>256*1024*1024:raise ValueError("Oversize scene bundle")
        shutil.copyfile(repo/"LICENSE",out/"UPSTREAM-LICENSE.txt")
        shutil.copyfile(repo/"third_party/mjlab/LICENSE",out/"MJLAB-LICENSE.txt")
        # No externally fetched/private motion dataset; copies of any scene mesh assets require license review before publication.
        manifest=dict(schemaVersion=1,kind="synthetic-g1-reference-policy-contract",upstreamRevision=PIN,
             mjlabRevision=git(repo/"third_party/mjlab"),checkpointSha256=a.checkpoint_sha256,
             syntheticMotionSha256=a.motion_sha256,actorSha256=sha(onnx_path),modelFieldsSha256=sha(out/"model-fields.json"),
             task=task,engine=f"MuJoCo {mujoco.__version__}",physicsDt=.005,decimation=4,actorHz=50,
             actorInput={"name":"obs","shape":[1,171]},actorOutput={"name":"actions","shape":[1,29]},
             observationTerms=terms,actionTargets=mapping,jointNames=joint_names,
             jointQposIndices=[int(m.jnt_qposadr[j]) for j in joints],jointDofIndices=[int(m.jnt_dofadr[j]) for j in joints],
             defaultJointPosition=plain(robot.data.default_joint_pos[0]),defaultJointVelocity=plain(robot.data.default_joint_vel[0]),
             encoderBias=plain(robot.data.encoder_bias[0]),clipActions=agent.clip_actions,sceneEntry="scene/configured.xml",
             anchorBodyId=int(m.body("robot/"+cmd.cfg.anchor_body_name).id),handBodyId=int(m.body("robot/"+cmd.cfg.hand_body).id),
             ballBodyId=int(m.body("ball/ball").id),ballQposIndex=int(m.jnt_qposadr[m.joint("ball/ball_joint").id]),ballDofIndex=int(m.jnt_dofadr[m.joint("ball/ball_joint").id]),imuSensors={n:{"adr":int(m.sensor("robot/"+n).adr[0]),"dim":int(m.sensor("robot/"+n).dim[0])} for n in ("imu_lin_vel","imu_ang_vel")},
             files=files,fixtureCount=len(fixtures),nativeOnnxActorParity=True,browserParity=False,rolloutAccepted=False,
             scope="Private developmental export only. Requires observation fixture parity, exact model/actuator validation, actual WASM rollout and held-out gates before being called live or solved.")
        write(out/"manifest.json",manifest)
        print(json.dumps({k:v for k,v in manifest.items() if k not in ("files","actionTargets","observationTerms")},indent=2))
    finally:env.close()
if __name__=="__main__":main()
