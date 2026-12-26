"""Reproduce the selected and independently rejected physical materials.
The exact selected bytes remain locked by raw-manifest.json. No score data used.
"""
from __future__ import annotations
import argparse,json
from pathlib import Path
from .calibrate_stringbed import trial

def main():
 p=argparse.ArgumentParser();p.add_argument('--output',required=True);a=p.parse_args();source='https://journal.walisongo.ac.id/index.php/JNSMR/article/view/1639'
 bank=[(.5,(0.,0.),0), (1.2,(0.,0.),0), (2,(0.,0.),0),(.12,(0.,0.),4),(.12,(0.,0.),6),(.12,(0.,0.),9)]
 fresh=[(.7,(.018,-.012),0),(1.8,(-.022,.018),0),(.12,(.012,-.025),2.8),(.12,(-.028,.018),4.8),(.12,(.026,.021),6.8),(.12,(-.018,-.027),8.8),(.12,(.025,-.016),10.2),(.12,(-.012,.023),11.2)]
 first=[(.58,(.015,0),0),(1.65,(-.022,.015),0),(.12,(.02,-.028),3),(.12,(-.032,.022),5),(.12,(.028,.028),7),(.12,(-.015,-.026),11)]
 def runs(dt,stiff,damp,cases):return [trial(dt,stiff,damp,h,off,initial_speed=v) for h,off,v in cases]
 def valid(r):return r['valid'] and r['COR'] is not None and .28<=r['COR']<=.65 and r['penetrationM']<.025
 selected=runs(.0005,-350000,-320,bank+fresh);rejected=runs(.0005,-200000,-240,first);old=runs(.002,.015,.26,[(.12,(.015,-.018),v)for v in [2,3,4,5,6,8,10,12]])
 report={'sourceReference':source,'selectedAllQualified':all(map(valid,selected)),'firstIndependentRejected':not all(map(valid,rejected)),'old2msBroaderRejected':not all(map(valid,old)),'selected':selected,'firstIndependent':rejected,'old2msBroader':old};assert report['selectedAllQualified'] and report['firstIndependentRejected'] and report['old2msBroaderRejected'];Path(a.output).write_text(json.dumps(report,indent=2)+'\n');print('selected 14/14, both prior material candidates rejected')
if __name__=='__main__':main()
