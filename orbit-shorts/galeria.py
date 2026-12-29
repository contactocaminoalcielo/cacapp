"""Un proceso aislado por corte. Ningún recurso de la familia se incluye en la imagen."""
from pathlib import Path
from math import pi, cos, sin
from functools import lru_cache
from PIL import Image,ImageDraw,ImageFont,ImageOps
import cv2 as cv, numpy as np
import sys,json,hashlib,os,subprocess
R=Path(__file__).resolve().parent
job=Path(sys.argv[1])
D=json.loads((job/'entrada.json').read_text('utf8'))
W,H,F=1080,1920,24
cv.setNumThreads(1)
paths=[job/f'{i}.img' for i in range(3)]
if [hashlib.sha256(f.read_bytes()).hexdigest() for f in paths]!=D['hashes']:raise ValueError('Cambio de fotos')
plan=None
if '--seleccion' in sys.argv and not D.get('rescateAnterior'):
 sys.path.insert(0,str(R.parent/'estudio_video'))
 from vision_local import inspect,SPECIES
 from montaje_youtube import seleccion_youtube,evaluar_foto,toma_retrato
 especie=SPECIES.get((D.get('species') or '').strip().lower())
 lecturas=[inspect(f,especie) for f in paths]
 if especie is not None:
  lecturas=[evaluar_foto(f,especie,r,'SHORT') for f,r in zip(paths,lecturas)]
 plan=seleccion_youtube('SHORT',lecturas,retrato_unico=especie is not None and D.get('retratoUnico') is True)
unico=bool(plan and len({p for cuadro in plan for p in cuadro})==1)
if D.get('retratoUnico') and not unico:raise ValueError('Revisar autorización y selección del retrato')

def retrato(path):
 with Image.open(path) as img:
  if img.width*img.height>48000000 or min(img.size)<80:raise ValueError('Dimensiones')
  if max(img.size)/min(img.size)>8:raise ValueError('Foto panorámica extrema')
  img.thumbnail((2160,2560))
  img=ImageOps.exif_transpose(img).convert('RGB')
  return cv.cvtColor(np.asarray(img),cv.COLOR_RGB2BGR)

def diptico(a,b):
 # Dos vistas completas y un filete dorado. Elegir la orientación que mejor aprovecha el marco.
 horizontal=sum(im.shape[1]/im.shape[0] for im in (a,b))<=2
 fondo=np.full((1440,1440,3),(34,43,49),'uint8')
 if horizontal:fondo[64:-64,718:722]=(140,190,214)
 else:fondo[718:722,64:-64]=(140,190,214)
 for i,im in enumerate((a,b)):
  h,w=im.shape[:2]
  ancho,alto=(662,1380) if horizontal else (1380,662)
  k=min(ancho/w,alto/h)
  alto,ancho=round(h*k),round(w*k)
  cx,cy=(360+720*i,720) if horizontal else (720,360+720*i)
  x,y=cx-ancho//2,cy-alto//2
  fondo[y:y+alto,x:x+ancho]=cv.resize(im,(ancho,alto),interpolation=cv.INTER_AREA if k<1 else cv.INTER_CUBIC)
 return fondo

if unico:
 photos=[retrato(paths[plan[0][0]-1])]*3
elif plan:
 photos=[retrato(paths[i-1]) for i, in plan[:2]]
 photos.append(diptico(*photos))
else:photos=[retrato(path) for path in paths]
brand=cv.imread(str(R/'logo.png'),-1)[:,:,3]
def smooth(x):
 x=max(0,min(1,x));return x*x*(3-2*x)
def fade(t,a,b,d=.43):return smooth((t-a)/d)*smooth((b-t)/d)
@lru_cache(120)
def mask(txt,font,size,track):
 f=ImageFont.truetype(str(R/('Nunito.ttf' if font.startswith('arial') else 'Playfair.ttf')),size)
 p=Image.new('L',(max(1500,round(f.getlength(txt)+size*3+track*len(txt))),size*3));d=ImageDraw.Draw(p)
 if not track:d.text((size,0),txt,font=f,fill=255)
 else:
  x=size
  for l in txt:d.text((x,0),l,font=f,fill=255);x+=f.getlength(l)+track
 if not p.getbbox():raise ValueError('Nombre sin letras')
 if font=='GARAIT':p=p.transform(p.size,Image.Transform.AFFINE,(1,.21,-size*.38,0,1,0),Image.Resampling.BICUBIC)
 return np.array(p.crop(p.getbbox()))
def paste(img,m,x,y,color=(255,248,227),alpha=1):
 if alpha<=0:return
 h,w=m.shape;x=round(x-w/2);y=round(y-h/2)
 a,b,c,d=max(0,-x),max(0,-y),min(w,img.shape[1]-x),min(h,img.shape[0]-y)
 if a>=c or b>=d:return
 q=img[y+b:y+d,x+a:x+c]
 k=m[b:d,a:c,None].astype('f')*(alpha/255)
 q[:]=q*(1-k)+np.array(color[::-1],'f')*k
def text(im,s,y,size,font='GARA',color=(255,248,227),alpha=1,x=540,track=0,scale=1):
 if alpha<=0:return
 m=mask(s,font,size,track)
 if scale!=1:m=cv.resize(m,None,fx=scale,fy=scale)
 paste(im,m,x,y,color,alpha)
def logo(im,y,w,color=(255,248,227),alpha=1):paste(im,cv.resize(brand,(w,round(w*brand.shape[0]/brand.shape[1])),interpolation=cv.INTER_AREA),540,y,color,alpha)
labels=np.zeros((960,1144),'uint8')
from frases_galeria import select_copy
name=' '.join(D['name'].split())
titulos,final_text=select_copy(D['id'],name,D.get('qualities'),job.parent/'rotacion.sqlite')
(job/'textos.json').write_text(json.dumps(dict(copy=[titulos,final_text],plan=plan),ensure_ascii=False),'utf8')
for i,(cap,phrase) in enumerate(titulos):
 for line,font,y,px,gap in [(cap,'arialbd',81,34,6),(phrase,'GARAIT',202,101,0)]:
  a=mask(line,font,px,gap)
  if a.shape[1]>1116:a=cv.resize(a,(1116,round(1116*a.shape[0]/a.shape[1])),interpolation=cv.INTER_AREA)
  h,w=a.shape;y+=i*320-h//2
  labels[y:y+h,572-w//2:572-w//2+w]=a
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
def fit(im,s,y,px,font,alpha):
 text(im,s,y,px,font,alpha=alpha,scale=min(1.,926./max(1,mask(s,font,px,0).shape[1])))

# La escena precalculada conserva la luz de la pared y el paseo de la cámara.
# Cada pieza se proyecta sobre su plano mediante las mismas coordenadas del shader.
def picture(img,i):
 ratio=img.shape[1]/img.shape[0]
 h=min(.836,.827/ratio)
 w=h*ratio
 sx=max(.754,w+.245);sy=h+.235
 ww,hh=round(720*sx),round(720*sy)
 tile=np.full((2*hh+300,2*ww,3),180,'uint8')
 yy,xx=np.ogrid[:tile.shape[0],:tile.shape[1]]
 dx=(xx-ww)/720
 dy=(yy-hh)/720
 d=np.maximum(abs(dx)-w,abs(dy)-h)
 shade=np.maximum(abs(dx-.045)-w,abs(dy-.048)-h)
 tile[:]=(180*(.62+.38*np.clip((shade-.11)*10,0,1))*(.82+.18*np.clip((d-.12)*10,0,1)))[:,:,None]
 tile[d<.148]=[23,26,32]
 rim=(d<.141)&(d>=.093)
 f=d[rim]
 sheen=.55+.235*np.cos(f*150)+.165*np.sin(f*503)+.1*np.sin(dx.repeat(tile.shape[0],axis=0)[rim]*11)
 rgb=np.clip(sheen[:,None]*[149,197,223]+np.maximum(0,np.sin(f*481)-.83)[:,None]*490,0,255)
 tile[rim]=rgb
 tile[d<.093]=[195,184,181]
 tile[d<.009]=[37,41,50]
 iw,ih=round(w*720),round(h*720)
 src=cv.resize(img,(2*iw,2*ih),interpolation=cv.INTER_AREA if img.shape[1]>iw*2 else cv.INTER_CUBIC)
 coeff=np.array([1.135,1.023,.984],dtype='f')
 tile[hh-ih:hh+ih,ww-iw:ww+iw]=np.clip(src*coeff+4,0,255)
 cap=cv.resize(labels[i*320:(i+1)*320],(1022,286),interpolation=cv.INTER_AREA)
 y=hh+ih+150
 tile[y:y+286,ww-511:ww+511]=(180-.67*cap)[:,:,None]
 return [tile,cv.resize(tile,None,fx=.5,fy=.5,interpolation=cv.INTER_AREA),cv.resize(tile,None,fx=.25,fy=.25,interpolation=cv.INTER_AREA)],ww/720,hh/720,w,h
art=[picture(img,i) for i,img in enumerate(photos)]
cap=cv.VideoCapture(str(R/'sala.mp4'),cv.CAP_FFMPEG,[cv.CAP_PROP_N_THREADS,2])
class Recorrido:
 def __init__(self):
  self.i=-1
  self.previa=self.actual=self.cierre=None
  self.obra=0
 def fondo(self,tiempo):
  # Avanzar sin reiniciar el decodificador. Interpolar solo la sala sin fotos.
  pos=round((tiempo+6)*F,7)
  while self.i<min(575,int(pos)+1):
   self.previa=self.actual
   ok,self.actual=cap.read()
   if not ok:raise RuntimeError('Escenario incompleto')
   self.i+=1
  mezcla=self.i-pos
  return cv.addWeighted(self.previa,mezcla,self.actual,1-mezcla,0)
 def unir(self,im,indice,t):
  if indice!=self.obra:self.obra=indice
  inicio=(-6,5.3,9.5)[indice]
  if indice and t-inicio<.28 and self.cierre is not None:
   a=smooth((t-inicio)/.28)
   return cv.addWeighted(self.cierre,1-a,im,a,0)
  self.cierre=im
  return im
recorrido=Recorrido()
def frame(t):
 if unico:
  indice,instante=toma_retrato(t)
  im=recorrido.fondo(instante)
 else:
  instante=t
  ok,im=cap.read()
  if not ok:raise RuntimeError('Escenario incompleto')
 x,y,z,tx,ty=pose(instante)
 eye=np.array([x,y,z])
 f=np.array([tx,ty,0.])-eye;f/=np.linalg.norm(f)
 right=np.cross(f,[0,1,0]);right/=np.linalg.norm(right)
 up=np.cross(right,f)
 mat=np.array([right,-up,f]).T
 def screen(pts):
  view=(np.array(pts)-eye)@mat
  return view[:,:2]*(H*.935/view[:,2:])+[W/2,H/2]
 for i,(pyramid,w,h,pw,ph) in enumerate(art):
  if unico and i!=indice:continue
  if z>4.4 and abs(tx-3*i)>1.5:continue
  a,b=3*i-w,3*i+w
  top,bot=1.96+h,1.96-h-300/720
  for ref in (1,-1):
   quad=screen([[a,top*ref,.108],[b,top*ref,.108],[b,bot*ref,.108],[a,bot*ref,.108]])
   x0,y0=np.maximum(0,np.floor(quad.min(axis=0)).astype(int))
   x1,y1=np.minimum([W,H],np.ceil(quad.max(axis=0)).astype(int))
   if ref<0 and z>4.4:
    y1=min(y1,int(screen([[x,0,4.34]])[0,1]))
   if x1<=x0 or y1<=y0:continue
   tex=pyramid[2 if z>11 else 1 if z>5.5 else 0]
   th,tw=tex.shape[:2]
   m=cv.getPerspectiveTransform(np.float32([[0,0],[tw,0],[tw,th],[0,th]]),np.float32(quad-[x0,y0]))
   layer=cv.warpPerspective(tex,m,(int(x1-x0),int(y1-y0)),borderValue=(180,180,180))
   if ref<0:layer=cv.convertScaleAbs(layer,alpha=.29,beta=127.8)
   area=im[y0:y1,x0:x1]
   if ref>0:
    # Mantener el detalle del pelaje en el sol y en la sombra.
    edge=.032
    panel=screen([[3*i+xx*(pw+edge),1.96+yy*(ph+edge),.108] for xx,yy in [(-1,1),(1,1),(1,-1),(-1,-1)]])
    mask=np.zeros(area.shape[:2],'uint8')
    cv.fillConvexPoly(mask,np.rint(panel-[x0,y0]).astype('int32'),255)
    soft=cv.convertScaleAbs(area,alpha=.33)
    cv.add(soft,(103,115,123),dst=soft)
    cv.copyTo(soft,mask,area)
   cv.multiply(area,layer,dst=area,scale=1./180)
 if t<3.15 or t>14.4:
  a=fade(t,-.86,3.15,1.03) if t<4 else fade(t,14.54,18,.7)
  im=cv.convertScaleAbs(im,alpha=1-(.465 if t<4 else .65)*a)
  if t<4:
   text(im,'La pequeña galería',704,83,'GARAIT',alpha=a)
   fit(im,'de '+name,907,184,'GARA',alpha=a)
   text(im,'U N   R E T R A T O' if unico else 'D O S   R E T R A T O S' if plan else 'T R E S   R E T R A T O S',1120,31,'arial',alpha=a)
  else:
   fit(im,final_text[0],789,99,'GARAIT',alpha=a)
   fit(im,final_text[1],939,135,'GARAIT',alpha=a)
   logo(im,1258,252,alpha=a)
 return recorrido.unir(im,indice,t) if unico else im

if '--muestra' in sys.argv:
 shots=[]
 for i in [48,144,268,343,446,540]:
  if not unico:cap.set(cv.CAP_PROP_POS_FRAMES,i)
  shots.append(cv.resize(frame(i/F-6),(225,400),interpolation=cv.INTER_AREA))
 cv.imwrite(str(job/'muestra2.jpg'),np.hstack(shots))
 sys.exit()
cmd=['ffmpeg','-nostdin','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','1080x1920','-r','24','-i','pipe:0','-i',str(R/'galeria.flac'),'-c:v','libx264','-preset','veryfast','-threads','1' if '--serie' in sys.argv else '2','-crf','16','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',str(job/'corte.mp4')]
with subprocess.Popen(cmd,stdin=subprocess.PIPE) as pipe:
 for j in range(576):
  if j%24==0:
   if (job/'cancelar').exists():raise ValueError('Retirado')
   (job/'avance').write_text(str(1+int(j/6)))
  t=j/F-6
  im=frame(t)
  if j<10:im=cv.convertScaleAbs(im,alpha=smooth(j/10))
  if j>562:im=cv.convertScaleAbs(im,alpha=smooth((575-j)/13))
  pipe.stdin.write(im.tobytes())
 pipe.stdin.close()
 if pipe.wait()!=0:raise RuntimeError('Codificador')
