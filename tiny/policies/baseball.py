from numpy import*
p=split(80-r_[*b"fPU#hOdSH(dMVQOZMWNQLTL@OMXYLJNL[JQMMOYJQ8QP`t^3T-Q?M]<0HMJPM`FOKORaEQ4JU/:3;yLO[]JCS:T>EGcLWJELVRVELN'_C}RrX[MQAEBNQUTRNNMTTUMNQRSYMS[/eF~W2PhEV"],5)
def f(t,a,x,y,z,v,w,h,b):
 u=(x-.15)/v;g=-12.5*log1p(-.08*u)
 s=lambda i,j:1/(1+2**(j-i*t))
 t+=.032-g;a+=([*map(s,[29,24,30,31,18],[-11.8,-3.6,-1.2,2,2.9])]-s(11.5,8))@p/([103]*12+[40]*17)
 a[[14,15,22]]+=.88*(.878+.064*(y+w*u)-z-h*u+981/8*(g-u))*(s(27,-6)-s(32,4));a[4:12:6]-=b/4*s(35,11)
