from numpy import*
p=r_[*b'?Y;inZP%C`pPcX^kpI?P:QSV_RWV^QWSMY[^_UV]PUXSWPWXYSUL[Xy[Sq']-85
def f(t,a,v,y):
 t=7.5*t-26/v;v-=5.4
 u,b,d=sin(clip([t+2.6,t,.8*t-3],-1.6,1.6))
 r,y=(u-d)/200,(10*y+4.8)*(1-.8*b*b)
 a[:16]+=r*b*p[42:]/2
 a[22:]+=[1,b,y,y*y,v,v*v]@resize(p,(6,7))*r
