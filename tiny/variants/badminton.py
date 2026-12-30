from numpy import*;m=r_[*b"FM5OCQXM5O2Q7O>.UOh]dyOW:AdyOs:{Oc{EO@L4EOTjR4EONjQOZOOOO;OOw;O;OOw;OOOOOOOO!K[RXTIfR6l:I=iZ_NbB[/C_^LA_yKn;Oh#CSRNc/._GA^KGK"]-79
def f(t,a,v,y,z,q,u):
 y+=.3;h=z-2.09+(8.2-180/v)/v;e=maximum(v-10.6,0)*h**3;w=t-.093-.055*h-.023*y-.0667*h*h-(3.62+13.33/v)/v-e;d,b,x,c,g,p,j=.5-.5*cos(clip([4.8*w-1.25,9*w+4.8,13.8*w+2.75,10*w-.22,9*w+2.2,24*w+2.8,11*w-.42],0,pi));k=b-1.64*x+.64*c;b-=d;j-=d;p-=d;r=b-j;a[:19]+=[b,g-d,j,3*k]@resize(m,(4,19))*([.002]*12+[.005]*3+[.022]*4);a[4:11:6]+=.65*q[0]+1.4+.18*u[0]+.28*q[5];a[22:]+=r_[b,p,j,3*h*r,y*r,3*h*h*r,h*(b-p)]@split(m[76:],7)/36
 if e:a[22]+=4*e*(b-p)
