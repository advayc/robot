from numpy import*;N,c,R=18,clip,repeat
W=resize([*b"nygFfs(2q<b-yNt(uOjW.:_ja#~<:IrSg_g2g0cjp)h>^>b+l]b$gWkJr9bIl(f(jhoSl7l)g$gQiklTf5h%hpeooai$aXgwiCgqkbj2gYhGkvi:jXlNjShah0jQgOj&iAj+i+iRiYf_hniJk7gfiUjfnRoRo4i7ijnhjXoWoUiMi7i0iMjXiMiMiM"],(3,31,2))@[89,1]-9422
T,D=W[2]/100,[131,53,105]*2;J=W[2,T>2];T*=T<2
def f(t,a,X,x,y,z,q,v):
 s=lambda t:.5-cos(c(t,0,pi))/2;b=a[12:];g=b[3:];d=maximum(X-2.1,0);u=[1,X-48*x+13*y+22*z-21.76035809+d*(2.329-X)*(660*z-390*x-809.47)]@W[:2]/2150
 u+=d*(r_[*b'N9DMO~SUQOEpTS@HOA;McVROWhE8N$P']-79)/490
 k=s((t-.47)*pi/.192);d,l=s(8*t-.15)-k,k-s(11*t-7.63);a[:15]+=[-.205*d+.13*l,0,0,.423*d-.22*l,-.218*d+.01*l,0]*2+[*l*u[:3]];g+=R(s((1e3*t-J)*pi/D),[3,1,3]*2)*(u[3:17]-g);g+=(s((t-.4)*23)-s((t-.534)*36))*u[17:];g+=R(s((t-r_[.571,.601])*15),7)*(T[:14]-g);b+=s((t-1.025)*6)*(T[14:]-b);a[4:11:6]+=c(.65*(q[0]+.006)+.18*v[0]+.28*q[5],-.16,.16)*c((t-.713)*9,0,1)
 if t<.014:g[2::7]+=[-.033,.024]
