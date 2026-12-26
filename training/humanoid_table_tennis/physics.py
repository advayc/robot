"""Regulation-sized physical table and free held paddle.

Source dimensions: ITTF Statutes 2026, Laws 2.1--2.4.
https://db.ittf.com/sites/default/files/public/2026-02/2026_Statutes_v1_consolidated_clean.pdf#page=39
The paddle is a representative rigid, 155 g circular blade, not a certified
commercial product. Ball and table are modeled with physical dimensions,
quadratic drag, and independently measured numerical bounce calibration.
"""
from __future__ import annotations
from xml.etree import ElementTree as E
import math
import numpy as np
import mujoco as mj
from training.humanoid_badminton.grip_probe import build as build_grip,Grip
TABLE_LENGTH=2.74;TABLE_WIDTH=1.525;TABLE_Z=.76;NET_HEIGHT=.1525;NET_Z=TABLE_Z+NET_HEIGHT;BALL_RADIUS=.02;BALL_MASS=.0027;PADDLE_MASS=.155
# Drag coefficient 0.47, air density 1.225 kg/m^3, 40mm spherical cross section.
BALL_DRAG=.5*1.225*.47*math.pi*BALL_RADIUS**2
TABLE_CENTER=2.20;NEAR=TABLE_CENTER-TABLE_LENGTH/2;FAR=TABLE_CENTER+TABLE_LENGTH/2

def paddle_model(source,report):
    root=E.fromstring(build_grip(source,report));root.set('model','articulated free table tennis paddle grip');world=root.find('worldbody');b=next(x for x in world if x.get('name')=='sports_racket')
    for x in list(b):
        if x.tag not in ('inertial','freejoint'):b.remove(x)
    inertial=b.find('inertial');inertial.set('pos','.105 0 0');inertial.set('mass',str(PADDLE_MASS));inertial.set('diaginertia','.00030 .00061 .00089')
    E.SubElement(b,'geom',name='racket_handle',type='capsule',fromto='-.025 0 0 .083 0 0',size='.015',friction='1.15 .012 .002',contype='1',conaffinity='1',rgba='.34 .20 .11 1',solref='.004 .45',solimp='.96 .99 .002')
    E.SubElement(b,'geom',name='paddle_neck',type='box',pos='.114 0 0',size='.024 .012 .004',contype='1',conaffinity='1',rgba='.55 .32 .17 1')
    # Flat, actual double-faced paddle: red/black surfaces with physical blade.
    for n,z,color in [('paddle_red',.0025,'.75 .06 .08 1'),('paddle_black',-.0025,'.035 .035 .045 1')]:
        E.SubElement(b,'geom',name=n,type='cylinder',pos=f'.188 0 {z}',size='.078 .0025',contype='1',conaffinity='1',rgba=color,friction='.8 .015 .001',solref='.004 .45',solimp='.96 .99 .002')
    E.SubElement(b,'site',name='racket_center',pos='.188 0 0',size='.003');E.SubElement(b,'site',name='racket_normal_tip',pos='.188 0 .05',size='.003')
    return E.tostring(root,encoding='unicode')

def add_table(world,center=TABLE_CENTER):
    E.SubElement(world,'geom',name='tabletop',type='box',pos=f'0 {center} {TABLE_Z-.0125}',size=f'{TABLE_WIDTH/2} {TABLE_LENGTH/2} .0125',contype='2',conaffinity='5',rgba='.1 .25 .39 1',friction='.2 .005 .001',solimp='.96 .99 .002')
    # Physical legs are outside active footwork; actual collisions remain.
    for i,(x,y) in enumerate(((-.65,center-1.13),(.65,center-1.13),(-.65,center+1.13),(.65,center+1.13))):
        E.SubElement(world,'geom',name=f'table_leg_{i}',type='box',pos=f'{x} {y} .365',size='.022 .022 .365',contype='2',conaffinity='5',rgba='.19 .23 .29 1')
    E.SubElement(world,'geom',name='table_net',type='box',pos=f'0 {center} {TABLE_Z+NET_HEIGHT/2}',size=f'{TABLE_WIDTH/2+.1525} .006 {NET_HEIGHT/2}',contype='2',conaffinity='5',rgba='.22 .25 .28 .75')
    for i,x in enumerate((-TABLE_WIDTH/2-.1525,TABLE_WIDTH/2+.1525)):
        E.SubElement(world,'geom',name=f'table_net_post_{i}',type='capsule',fromto=f'{x} {center} {TABLE_Z} {x} {center} {NET_Z}',size='.01',contype='2',conaffinity='5',rgba='.1 .1 .11 1')

def add_ball(world,pos=(0,3.3,1.3)):
    b=E.SubElement(world,'body',name='sports_ball',pos=' '.join(map(str,pos)));E.SubElement(b,'freejoint',name='sports_ball_free')
    E.SubElement(b,'geom',name='table_tennis_ball',type='sphere',size=str(BALL_RADIUS),mass=str(BALL_MASS),contype='4',conaffinity='3',rgba='1 .97 .93 1',friction='.18 .006 .001',solimp='.96 .99 .002')
    return b

def drag(m,d,body,sv):
    v=d.qvel[sv:sv+3];d.xfrc_applied[body,:3]=-BALL_DRAG*np.linalg.norm(v)*v
    # A small angular drag term on real rotational velocity; no lift/spin
    # coefficients until independently calibrated.
    d.xfrc_applied[body,3:]=-1e-8*d.qvel[sv+3:sv+6]

class PaddleGrip(Grip):
    def __init__(self,source,report,assets):super().__init__(source,report,assets,model_builder=paddle_model,tool_mass=PADDLE_MASS)
