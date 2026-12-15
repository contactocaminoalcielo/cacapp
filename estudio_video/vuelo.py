"""Cámara virtual, campo con viento, vuelo articulado y partículas de contraluz."""
from pathlib import Path
from functools import lru_cache
from math import pi, sin, cos, exp
import numpy as np
import cv2 as cv

cv.setNumThreads(3)
ART = Path(__file__).with_name('cine')
W,H = 1536,648
SIZE = W,H
FPS = 24
rng = np.random.default_rng(827)
STEMS = rng.uniform(0,1,(6,950))
DUST = rng.uniform(0,1,(85,6))


def ease(t):
    t=min(1,max(0,t))
    return t*t*(3-2*t)


@lru_cache(1)
def plates():
    field=cv.imdecode(np.fromfile(ART/'camino.png',np.uint8),1)
    wings=cv.imdecode(np.fromfile(ART/'alas.png',np.uint8),-1)
    return field,cv.resize(wings,(520,512),interpolation=cv.INTER_AREA)


def glow(frame,x,y,size,power,aspect=1):
    H,W=frame.shape[:2]
    x,y,r=int(x),int(y),int(size)
    x1,x2=max(0,x-r),min(W,x+r+1)
    y1,y2=max(0,y-int(r*aspect)),min(H,y+int(r*aspect)+1)
    if x1>=x2 or y1>=y2:return
    roi=frame[y1:y2,x1:x2]
    halo=cv.resize(aura(),(2*r+1,2*int(r*aspect)+1))
    sun=halo[y1-y+int(r*aspect):y2-y+int(r*aspect),x1-x+r:x2-x+r]
    cv.addWeighted(roi,1,sun,power,0,dst=roi)


@lru_cache(1)
def aura():
    y,x=np.mgrid[-1:1:201j,-1:1:201j]
    return (np.exp(-6*(x*x+y*y))[:,:,None]*[98,182,255]).astype('uint8')


def pollen(img,t,power=1):
    for x,y,z,phase,f,rate in DUST:
        d=phase*6
        px=((x+.026*t*(1+z)+sin(t*.8+d)*.017)%1)*img.shape[1]
        py=((y-.019*t*(1+z)+cos(t+d)*.013)%1)*img.shape[0]
        a=(.65+.35*cos(rate*t*2+d))*power
        glow(img,px,py,3+int(z**4*17),a*.56)
        if z<.82 and a>.38:
            cv.circle(img,(int(px),int(py)),1,(204,242,255),-1,cv.LINE_AA)


def flight(img,t,x,y,r,heading,omega):
    """Las alas giran en ejes independientes junto al tórax, con proyección perspectiva."""
    H,W=img.shape[:2]
    _,texture=plates()
    span=round(r*1.6)
    panel=np.zeros((span*2,span*2,4),'uint8')
    pitch=.76+.3*sin(2.1*t)
    roll=.28*sin(3.7*t)
    flap=.33+.89*sin(omega*t+.42*sin(3*t))
    for side in ([1,-1] if roll>0 else [-1,1]):
        a=flap+side*roll
        def project(length,v):
            dx=side*(.004+length*cos(a))
            dz=length*sin(a)
            dy=v*cos(pitch)+dz*sin(pitch)
            scale=r/(1+.18*(dz*cos(pitch)-v*sin(pitch)))
            return [span+scale*(dx*cos(heading)-dy*sin(heading)),
                    span+scale*(dx*sin(heading)+dy*cos(heading))]
        dst=np.float32([project(0,-1),project(1,-1),project(1,1),project(0,1)])
        src=np.float32([[260,0],[260+259*side,0],[260+259*side,511],[260,511]])
        wing=cv.warpPerspective(texture,cv.getPerspectiveTransform(src,dst),(span*2,span*2))
        cv.copyTo(wing,wing[:,:,3],panel)
    cv.ellipse(panel,(span,span),(max(1,round(r*.035)),max(1,round(r*.34))),
               heading*180/pi,0,360,(36,66,75,255),-1,cv.LINE_AA)
    x0,y0=int(x)-span,int(y)-span
    l,u=max(0,x0),max(0,y0)
    h,b=min(W,x0+2*span),min(H,y0+2*span)
    if l>=h or u>=b:return
    piece=panel[u-y0:b-y0,l-x0:h-x0]
    alpha=piece[:,:,3:4].astype('f')/255
    region=img[u:b,l:h]
    region[:]=np.minimum(255,region*(1-alpha)+piece[:,:,:3]*alpha*(1+.14*sin(flap)))
    glow(img,x,y,1.65*r,.15)


def grass(img,t,u,level):
    """Avance de cámara en metros. Las espigas cercanas atraviesan el foco."""
    a,b,c,d,e,f=STEMS
    camera_z=2.5*u
    z=b*8+.35-camera_z
    x=(a-.5)*9-.44*u
    height=.2+.36*c
    sway=(.045*np.sin(2.5*t+1.5*x+z)+.018*np.sin(t*5+d*4)+.014)*height*2
    focal=860
    scale=focal/np.maximum(.2,z)
    px=W*.5+x*scale
    ground=H*.49+scale*level+115
    y=ground-height*scale
    for low,high,blur in [(2.6,8.5,1),(.95,2.6,2),(.26,.95,6)]:
        ids=np.flatnonzero((z>low)&(z<=high)&(px>-280)&(px<W+280)&(y<H+30))
        if not ids.size:continue
        layer=np.zeros((H,W,4),'uint8')
        for i in ids:
            k=scale[i]
            xx,yy,ex=int(px[i]),int(y[i]),int(px[i]+sway[i]*k)
            w=int(k*.006)+1
            cv.line(layer,(xx,int(ground[i])),(ex,yy),(22,51,45,255),w,cv.LINE_AA)
            if d[i]<.38:
                v=.79*e[i]+.25
                color=(int(39*v),int(113*v),int(184*v),255)
                cv.line(layer,(ex,yy),(ex+int(.4*sway[i]*k),yy-int(.037*k)),color,w+1,cv.LINE_AA)
        # Composición premultiplicada en profundidad
        layer=cv.blur(layer,(blur*2+1,blur*2+1))
        alpha=cv.cvtColor(255-layer[:,:,3],cv.COLOR_GRAY2BGR)
        cv.multiply(img,alpha,dst=img,scale=1/255)
        cv.add(img,cv.cvtColor(layer,cv.COLOR_BGRA2BGR),dst=img)


def sky(t,u,close=False):
    field,_=plates()
    zoom=(1.55-.54*ease(u)) if not close else (1.04+.24*ease(u))
    s=max(W/field.shape[1],H/field.shape[0])*zoom
    dx=(field.shape[1]*s-W)*(.54-.22*u)
    dy=(field.shape[0]*s-H)*(.94-.64*ease(u))
    img=cv.warpAffine(field,np.float32([[s,0,-dx],[0,s,-dy]]),SIZE)
    if not close and u<.49:
        # Cambio de foco de las alas a las montañas.
        blur=1+round(8*(1-ease(u/.49)))
        img=cv.resize(cv.resize(img,(W//blur,H//blur),interpolation=cv.INTER_AREA),SIZE,interpolation=cv.INTER_LINEAR)
    sx=675*s-dx
    sy=367*s-dy
    glow(img,sx,sy,390,.23+.08*cos(t))
    glow(img,sx,sy,480,.25,.035)
    grass(img,t,u,.49+.84*ease(u) if not close else 1.2-.45*ease(u))
    if not close:
        x=W*(-.11+1.12*u+.117*sin(5*u))
        y=H*(.58-.34*u+.14*sin(7.3*u)+.035*cos(19*u)) + 7*sin(12*t)
        radius=22+152*(1-ease((u-.12)/.55))
        heading=1.1+.63*sin(6.8*u)
    else:
        x=W*(.93-.64*u+.057*sin(8*u))
        y=H*(.68-.27*u-.19*sin(7*u)) + 6*sin(10*t)
        radius=12+58*(1-ease(u))
        heading=-1.1+.53*cos(7*u)
    flight(img,t,x,y,radius,heading,15.4)
    pollen(img,t)
    return img
