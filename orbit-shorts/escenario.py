"""Generar una sola vez el escenario común. No se reciben datos de mascotas."""
from pathlib import Path
from math import pi, cos, sin
from functools import lru_cache
from PIL import Image,ImageDraw,ImageFont,ImageOps
import moderngl as gl, cv2 as cv, numpy as np
import sys,json,hashlib,os,subprocess
R=Path(__file__).resolve().parent
W,H,F=1080,1920,24
cv.setNumThreads(2)
photos=[np.zeros((4,3,3),'uint8') for _ in range(3)]
FULL="""#version 330
void main(){gl_Position=vec4((gl_VertexID==1)?3.:-1.,(gl_VertexID==2)?3.:-1.,0.,1.);}
"""
def put(program,**kw):
 for k,v in kw.items():program[k]=v
jardin=(R/'galeria.frag').read_text('utf8')
def smooth(x):
 x=max(0,min(1,x));return x*x*(3-2*x)
ctx=gl.create_standalone_context(backend='egl') if sys.platform=='linux' else gl.create_standalone_context()
size=(1080,1920)
prog=ctx.program(vertex_shader=FULL,fragment_shader=jardin)
prog['ratios']=tuple(p.shape[1]/p.shape[0] for p in photos)
vao=ctx.vertex_array(prog,[])
fb=ctx.simple_framebuffer(size,components=4)
fb.use()
rng=np.random.default_rng(712)
plant=np.zeros((1024,1024),'uint8')
def branch(x,y,d,r,n):
 x2=x+d*cos(r);y2=y+d*sin(r)
 cv.line(plant,(int(x),int(y)),(int(x2),int(y2)),233,max(2,n*3))
 if n>1:
  for i in (-1,1):branch(x2,y2,d*rng.uniform(.59,.91),r+i*rng.uniform(.18,.89),n-1)
 else:
  for _ in range(12):
   a=rng.uniform(-pi,pi);m=rng.uniform(0,83)
   cv.ellipse(plant,(int(x2+m*cos(a)),int(y2+m*sin(a))),(int(rng.uniform(10,36)),rng.integers(5,15)),a*57,0,360,int(rng.integers(155,255)),-1)
branch(-70,1000,220,-.75,5);branch(1110,610,240,-2.21,5)
plant=cv.GaussianBlur(plant,(61,61),10)
labels=np.zeros((3*320,1144),'uint8')
ts=[]
for i,a in enumerate([*photos,plant,labels]):
 if i<3:a=cv.cvtColor(a,cv.COLOR_BGR2RGB)
 tex=ctx.texture((a.shape[1],a.shape[0]),3 if a.ndim==3 else 1,a.tobytes())
 if i<3:tex.repeat_x=tex.repeat_y=False
 tex.build_mipmaps();tex.use(i);ts.append(tex)
prog['a']=0;prog['b']=1;prog['c']=2;prog['leaves']=3;prog['inscriptions']=4
for slot,(texName,asset) in enumerate([('villa','sendero'),('verde','helechos'),('rama','primerplano')],5):
 a=cv.imread(str(R/(asset+'.png')),-1)
 if a.shape[2]==4:
  a=cv.cvtColor(a,cv.COLOR_BGRA2RGBA)
  a[:,:,:3]=(a[:,:,:3].astype('f')*(a[:,:,3:]/255.)).round().astype('uint8')
 else:a=cv.cvtColor(a,cv.COLOR_BGR2RGB)
 tex=ctx.texture((a.shape[1],a.shape[0]),a.shape[2],a.tobytes())
 tex.repeat_x=tex.repeat_y=False
 tex.build_mipmaps();tex.use(slot);ts.append(tex);prog[texName]=slot
def pose(t):
 if t<3.6:
  span=9.6;u=(t+6)/span
  a=3.6/5.3;v=smooth(a);dv=6*a*(1-a)/5.3
  def ease(p,q,v0,v1):
   return p+(q-p)*u*u*(3-2*u)+span*u*(1-u)*((1-u)*v0-u*v1)
  z=ease(14.45,7.81-4.53*v,-1.105,-4.53*dv)
  x=ease(.0,-.43+.62*v,-.003,.62*dv)-.11*sin(pi*u)**2
  y=ease(1.48,1.38+.42*v,-.012,.42*dv)
  tx=.062*sin(2*pi*u)*sin(pi*u)
  ty=ease(1.54,1.75-.20*v,.02,-.2*dv)
 elif t<5.3:
  u=smooth(t/5.3);x=-.43+.62*u;y=1.38+.42*u;z=7.81-4.53*u;tx=0.;ty=1.75-.20*u
 elif t<9.5:
  u=smooth((t-5.3)/4.2);v=smooth((t-5.3)/2.18)
  x=.19+3.12*v-.15*u;y=1.8-.26*sin(u*pi);z=3.28-.32*sin(u*pi)+.06*u;tx=3*v;ty=1.55
 elif t<14:
  u=smooth((t-9.5)/4.5);v=smooth((t-9.5)/2.08)
  x=3.16+2.73*v;y=1.8+.24*u;z=3.34+.45*u;tx=3+3*v;ty=1.55+.12*u
 else:
  u=smooth((t-14)/4)
  x=5.89+.39*u;y=2.04-.84*u;z=3.79+4.10*u;tx=6.;ty=1.67+.33*u
 return x,y,z,tx,ty
def frame(t):

 x,y,z,tx,ty=pose(t)
 put(prog,eye=(x,y,z),aim=(tx,ty,0.),t=t,res=size)
 vao.render(vertices=3)
 im=np.frombuffer(fb.read(components=3,alignment=1),'uint8').reshape(size[1],size[0],3)[::-1,:,::-1].copy()
 im=cv.resize(im,(W,H),interpolation=cv.INTER_CUBIC)
 for i in range(60):
  px=round((i*747+31*sin(.81*t+i)-53*x)%(W+26)-13)
  py=round((i*579-27*t+38*sin(i+t*.9))%(H+26)-13)
  rr=i%4+1
  if 8<px<W-8 and 8<py<H-8:
   j=im[py-5:py+6,px-5:px+6]
   cv.add(j,(1+cos(i+2*t))*dust[i%4],dst=j,dtype=cv.CV_8U)
 return im
dust=[np.repeat(np.float32(34*np.outer(cv.getGaussianKernel(11,i),cv.getGaussianKernel(11,i))/cv.getGaussianKernel(11,i)[5,0]**2)[:,:,None],3,axis=2) for i in [1.1,1.3,1.8,2.3]]


cmd=['ffmpeg','-nostdin','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','1080x1920','-r','24','-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-threads','4','-crf','14','-pix_fmt','yuv420p',str(R/'sala.mp4')]
with subprocess.Popen(cmd,stdin=subprocess.PIPE) as pipe:
 for j in range(576):
  t=j/F-6
  im=cv.addWeighted(frame(t-.0052),.5,frame(t+.0052),.5,0.) if j<202 else frame(t)
  pipe.stdin.write(im.tobytes())
  if j%144==0:print(j,flush=True)
 pipe.stdin.close()
 assert pipe.wait()==0
print((R/'sala.mp4').stat().st_size)
