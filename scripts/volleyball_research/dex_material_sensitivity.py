from pathlib import Path
import runpy,json,itertools
from xml.etree import ElementTree as ET
from pathlib import Path
s=runpy.run_path(str(Path(__file__).with_name('dex_flat_contact.py')));mj=s['mj'];np=s['np'];orig=s['m'];trial=s['trial'];root=trial.__globals__;xml=Path('reports/volleyball/receive-set/articulated-court.xml').read_text();hands=[orig.geom(i).name for i in range(orig.ngeom) if '_hand_' in orig.geom(i).name or 'articulated_palm' in orig.geom(i).name]
for stiff,damp in ((0.,0.),(20000.,25.),(35000.,22.),(35000.,45.),(35000.,80.)):
 src=ET.fromstring(xml);contacts=src.find('contact')
 if stiff:
  for hand in hands:ET.SubElement(contacts,'pair',geom1=hand,geom2='volleyball',condim='3',solref=f'-{stiff} -{damp}',solimp='.95 .99 .001',friction='.7 .7 .015 .001 .001')
 mod=mj.MjModel.from_xml_string(ET.tostring(src,encoding='unicode'));assert (mod.nq,mod.nv,mod.nu,mod.ngeom)==(orig.nq,orig.nv,orig.nu,orig.ngeom);root['m']=mod
 for dx,dy in ((0.,0.),(.03,0.),(.06,0.)):
  for sp,el,start,dur,wrist,curl in ((0.,0.,.08,.2,0.,0.),(-.3,-.4,.06,.12,0.,0.),(-.4,-.8,.08,.15,0.,.5),(-.5,-.5,.02,.18,-.4,0.)):
   row=trial(dx,dy,.3,-.3,sp,el,start,dur,wrist,curl);row.update(stiffness=stiff,damping=damp);print(json.dumps(row),flush=True)
