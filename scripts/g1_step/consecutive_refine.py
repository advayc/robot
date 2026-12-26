from multi_step_probe import *
out=[];best=None
# Earlier bounded search showed backward collapse on the center/recovery.
# Shift root kinematic target closer to the already-forward stance foot,
# carrying its center-of-mass projection forward during plant and recovery.
for support_x,forward_bias,shift in product([.9,1.35],[.015,.030],[.074,.079,.084]):
 args={'z':.77,'shift':shift,'swing_time':.32,'support_x':support_x,'forward_bias':forward_bias,'plant':.35,'shifthold':.05}
 t,pr,ss=trial(args);a=t['second'];sc=score(t)
 row={'params':args,'second':a,'totalRootDisplacementM':t.get('totalRootDisplacementM'),'score':sc};out.append(row)
 print('refine',json.dumps(row,default=jsonable),flush=True)
 if best is None or sc>best[0]:best=(sc,args)
(OUT/'g1-consecutive-refine.json').write_text(json.dumps(out,default=jsonable,indent=2))
if best:
 sc,args=best;t,pr,segments=trial(args,True)
 (OUT/'g1-two-step-refined-best.json').write_text(json.dumps(t,default=jsonable,indent=2))
 (OUT/'g1-two-step-refined-proof.json').write_text(json.dumps(pr,default=jsonable,indent=2))
 if segments:np.savez_compressed(OUT/'g1-two-step-refined-controls.npz',**{label:controls for label,controls in segments})
 print('BEST',json.dumps(t,default=jsonable),flush=True)
