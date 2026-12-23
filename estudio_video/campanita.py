"""Animación tridimensional de Campanita. Render local sin llamadas de red."""
from pelicula import RUNTIME,cv,np,plates,ease
from pathlib import Path
from math import sin,cos,pi,exp
import moderngl as gl
import os
import time
from geometria import geometry

ART=Path(__file__).with_name('cine')
FULL="""#version 330
void main(){gl_Position=vec4((gl_VertexID==1)?3.:-1.,(gl_VertexID==2)?3.:-1.,0.,1.);}
"""
def unit(a):return a/np.linalg.norm(a)
def rx(a):return np.array([[1,0,0],[0,cos(a),-sin(a)],[0,sin(a),cos(a)]])
def ry(a):return np.array([[cos(a),0,sin(a)],[0,1,0],[-sin(a),0,cos(a)]])
def rz(a):return np.array([[cos(a),-sin(a),0],[sin(a),cos(a),0],[0,0,1]])
def put(pg,**params):
    for key,v in params.items():
        if key not in pg:continue
        if isinstance(v,np.ndarray):pg[key].write(np.ascontiguousarray(v,dtype='f').tobytes())
        else:pg[key].value=v

def snout_drop(breed,shape,ratio):
    # Distancia de ojos a nariz en unidades de la malla. Evitar trasladar
    # medidas a especies o bases con otra anatomía.
    if breed=='Schnauzer' and shape:
        return round(min(.23,max(.07,.197+.35*(shape[1]-1.13))),3)
    if breed=='Criollo' and ratio is not None and .12<ratio<1.42:
        return round(min(.22,max(0.,.38*(ratio-.34))),3)
    return 0.

class Prado:
    def __init__(self,w=1280,h=540,felino=False,coat=None,landscape=False,french=False,shape=None,bib=0.,mask=0.,breed=None,ratio=None):
        self.felino=felino
        self.size=w,h
        headless=os.environ.get('CAMINO_EGL')=='1'
        ctx=self.ctx=gl.create_standalone_context(**({'backend':'egl'} if headless else {}))
        def program(v,f):
            p=ctx.program(vertex_shader=v,fragment_shader=f)
            return p,ctx.vertex_array(p,[])
        def src(n):return (ART/n).read_text(encoding='utf8')
        self.memo = headless and not landscape and os.getenv('CINE_GEOMETRIA') == '1'
        self.covered = False
        surface = src('felino.frag' if felino else 'campa.frag')
        drop=0. if felino or french else snout_drop(breed,shape,ratio)
        if self.memo:
            self.model = (self.size, felino, french, tuple(shape or ()),breed,drop)
            surface = surface.replace('#version 330', '#version 330\n#define GEOMETRY')
            if not felino:
                surface = surface.replace('uniform bool landscape,french;',
                    'uniform bool landscape; const bool french=' + ('true' if french else 'false') + ';')
        self.dog=program(FULL,surface)
        put(self.dog[0],coat=tuple(coat or (0.,0.,0.)),landscape=landscape,french=french,
            curled=felino and breed=='American Curl',beard=breed=='Schnauzer',english=breed=='Bulldog inglés',snoutDrop=drop,
            shape=tuple(float(x) for x in (shape or (1,1,1,1 if felino or french else -1))),bib=bib,faceMask=mask)
        self.grass=program(src('prado.vert'),"""#version 330
in vec4 shade;in vec2 petal;flat in int flower;out vec4 frag;
void main(){
 frag=shade;
 if(flower==1){
   float d=length(petal);
   if(d>.743+.216*cos(7.*atan(petal.y,petal.x)))discard;
   if(d<.298)frag.rgb=vec3(.96,.51,.07);
 }
}""")
        self.post=program(FULL,src('luz.frag'))
        im=cv.cvtColor(plates()[0],cv.COLOR_BGR2RGB)
        self.sky=ctx.texture((im.shape[1],im.shape[0]),3,im.tobytes())
        self.sky.build_mipmaps()
        self.raw=ctx.texture(self.size,4,dtype='f2')
        self.raw.repeat_x=self.raw.repeat_y=False
        depth=ctx.depth_renderbuffer(self.size)
        self.scene=ctx.framebuffer([self.raw],depth)
        if self.memo:
            self.distances=ctx.texture(self.size,2,dtype='f4')
            self.distances.filter=(gl.NEAREST,gl.NEAREST)
            self.capture=ctx.framebuffer([self.raw,self.distances],depth)
            self.dog[0]['geometryMap']=1
        self.film=ctx.simple_framebuffer(self.size,components=4)
    def frame(self,t,angle=.24,distance=3.25,height=1.12,aim=1.,offset=0.,run=0.,nap=0.,travel=0.,look=.0,tilt=0.,flare=.42,focus=0.):
        phase=t*10.55
        bob=.019*sin(3.8*t)+run*(.094+.115*cos(phase*2.-.2))-.02*nap
        flaps=run*(.375+.308*cos(phase*2.-.85))+.041*sin(3.2*t)
        blink=(1.-nap)*(1.-max(exp(-((t-pos)/.078)**2) for pos in [1.64,4.11,8.72,10.15,12.3,16.55,19.,35.,39.,60.,64.,67.]))
        if self.felino:
            phase=t*5.55
            bob=.014*sin(3.16*t)+run*(.024+.033*cos(phase*2.-.38))-.014*nap
            blink=(1.-nap)*(1.-max(exp(-((t-pos)/.18)**2) for pos in [1.9,4.59,9.4,11.75,16.3,30.4,33.06,38.64,44.4,49.,54.3,58.,63.3,66.4]))
        brow=rx(.065*sin(2.1*t)+.053*run*sin(2*phase)-.095+nap*.24)@ry(look+.062*sin(1.62*t))@rz(tilt+.055*sin(2.8*t)+.18*nap)
        legs=[]
        for pair in [1,-1]:
            for side in [-1,1]:
                a=phase+side*.54+(0. if pair==1 else pi+.48)
                x=side*(.187+.041*nap)
                z=pair*.481
                root=(x,.775+bob-.445*nap,z)
                reach=.564*sin(a)*run
                height1=.087+run*(.068+.111*cos(a)+.052*cos(a)**2)
                foot=(x,height1,z+reach+.093*pair+(.64 if pair==1 else .2)*nap)
                joint=(x,.472+.65*bob-.28*nap,z+reach*.29-pair*.127+.2*nap)
                ankle=(x,.224+run*(.096+.124*cos(a))-.097*nap,z+reach*.78-.052+(.38 if pair==1 else -.014)*nap)
                if self.felino:
                    a=phase+side*pi*.5+(0. if pair==1 else pi*.73)
                    reach=.321*sin(a)*run
                    lift=max(cos(a),0.)**1.6*run
                    foot=(x,.088+.165*lift,z+reach+.037*pair+(.65 if pair==1 else .18)*nap)
                    joint=(x,.454+.52*bob-.27*nap+.079*lift,z+reach*.44-pair*.125+.146*nap)
                    ankle=(x,.21+.159*lift-.071*nap,z+reach*.88-.045+(.47 if pair==1 else -.022)*nap)
                legs.extend([root,joint,ankle,foot])
        cam=np.array([distance*sin(angle),height,distance*cos(angle)])
        front=unit(np.array([0,aim,.315])-cam)
        right=unit(np.cross(front,[0,1,0]))
        up=np.cross(right,front)
        axes=ry(offset)@np.array([right,up,front]).T
        args=dict(cam=tuple(cam),axes=axes.T,size=self.size,head=brow,clockT=t,lens=1.44,bob=bob,run=run,nap=nap,blink=blink,
            legs=np.array(legs),ear=flaps,travel=travel,focusDist=np.linalg.norm(cam-[0,aim,.53])+focus,flare=flare)
        # La máscara de texto empieza como mínimo en x=.391. Reservar 44 px
        # adicionales para el filtro de luz, el mip de nivel 3 y el escalado.
        masked = self.covered and self.size == (768,432)
        rect = (256,0,512,432) if masked else None
        target = self.scene
        miss = False
        if self.memo:
            # Todos los parámetros que afectan al primer impacto. El color, la
            # iluminación, los bigotes y la vegetación siempre se calculan de nuevo.
            key = (self.model, masked, t, angle, distance, height, aim, offset, run, nap, look, tilt)
            raw = geometry.get(key, self.size[0]*self.size[1]*8)
            miss = raw is None
            if miss:
                target = self.capture
                self.sky.use(1)
            else:
                self.distances.write(raw)
                self.distances.use(1)
            args['reuseGeometry'] = not miss
        target.use()
        target.scissor=None
        target.clear(depth=1.)
        target.scissor=rect
        self.ctx.enable(gl.DEPTH_TEST)
        self.sky.use(0)
        put(self.dog[0],**args)
        self.dog[1].render(vertices=3)
        if miss:
            geometry.put(key,self.distances.read())
            self.scene.use()
            self.scene.scissor=rect
        put(self.grass[0],**args)
        self.grass[1].render(vertices=3*118000)
        self.film.use()
        self.film.scissor=(288,0,480,432) if masked else None
        self.ctx.disable(gl.DEPTH_TEST)
        self.raw.use(0)
        self.raw.build_mipmaps(max_level=4)
        put(self.post[0],**args)
        self.post[1].render(vertices=3)
        return np.frombuffer(self.film.read(components=3,alignment=1),np.uint8).reshape(self.size[1],self.size[0],3)[::-1,:,::-1].copy()

if __name__=='__main__':
    import sys
    f=Prado(960,406)
    start=time.perf_counter()
    for i,params in enumerate([dict(),dict(distance=2.13,aim=1.32,tilt=.2,angle=-.35,height=1.25),
        dict(run=1.,angle=1.21,distance=3.95,height=.71),dict(nap=1.,height=.42,distance=2.84,aim=.42),
        dict(angle=2.86,height=.49,distance=5.,run=1.)]):
        img=f.frame(2.+i*.216,**params)
        cv.imwrite(str(Path(sys.argv[1])/('plano'+str(i)+'.jpg')),img)
        print(i,round(time.perf_counter()-start,2),flush=True)
