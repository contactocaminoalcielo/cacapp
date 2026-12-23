#version 330
// Felino. Unidades en metros de escena. Superficies implícitas articuladas.
uniform vec2 size;
uniform vec3 cam;
uniform vec3 coat;
uniform bool landscape,curled;
uniform vec4 shape;
uniform float bib,faceMask;
vec3 morph(vec3 q){
 q.x/=shape.x;
 q.z=.21+min(0.,q.z-.21)+max(0.,q.z-.21)/shape.y;
 return q;
}
uniform mat3 axes,head;
uniform float lens,clockT,travel,run,nap,bob,ear,blink,focusDist,side;
uniform vec3 legs[16];
uniform sampler2D valley;
layout(location=0) out vec4 frag;
#ifdef GEOMETRY
layout(location=1) out vec2 surface;
uniform sampler2D geometryMap;
uniform bool reuseGeometry;
#endif
float sq(float x){return x*x;}
float ell(vec3 p,vec3 r){return (length(p/r)-1.)*min(r.x,min(r.y,r.z));}
float bone(vec3 p,vec3 a,vec3 b,float r,float s){
 vec3 q=b-a;float h=clamp(dot(p-a,q)/dot(q,q),0.,1.);
 return length(p-a-q*h)-mix(r,s,h);
}
float soft(float a,float b,float k){float v=max(k-abs(a-b),0.);return min(a,b)-v*v*.25/k;}
mat2 rot(float x){return mat2(cos(x),sin(x),-sin(x),cos(x));}
vec3 hp(){return vec3(0.,1.245+bob-.76*nap,.59+.33*nap);}
vec3 body(vec3 p){return p-vec3(0.,.79+bob-.45*nap,0.);}
vec2 take(vec2 a,float b,float k){return a.x<=b?a:vec2(b,k);}
vec2 animal(vec3 p){
 p.y+=(1.-shape.z)*.63*(1.-nap)*smoothstep(.0,.53,p.y);
 vec3 q=morph(head*(p-hp())),a=q;a.x=abs(a.x);
 vec3 b=body(p);
 float d=ell(b,vec3(.329,.346,.91));
 d=soft(d,ell(b-vec3(0.,.018,.365),vec3(.35,.407,.455)),.13);
 d=soft(d,bone(p,hp()-vec3(0,.06,.05),vec3(0,.802+bob-.45*nap,.374),.312,.34),.15);
 if(a.z>-.67&&a.y>-.77){
   d=soft(d,ell(q,vec3(.49,.416,.405)),.08);
   d=soft(d,ell(a-vec3(.212,-.12,.12),vec3(.282,.226,.243)),.067);
   d=soft(d,ell(a-vec3(.082,-.14,.34),vec3(.133,.115,.139)),.039);
   d=soft(d,ell(q-vec3(.0,-.204,.297),vec3(.14,.095,.14)),.034);
 }
 vec2 hit=vec2(d,1.);
 if(a.y>-.48&&a.z>-.48){
   // Dos pabellones auriculares triangulares, redondeados en la punta.
   vec3 e=a-vec3(.287,.219,.012);e.y/=shape.w;
   e.xy=rot(.381+.089*sin(clockT*3.8+sign(q.x))+.072*ear)*e.xy;
   e.yz=rot(-.1+.041*sin(clockT*3.))*e.yz;
   float top=clamp((e.y+.09)/.481,0.,1.);
   // La base no cambia. La punta retrocede y se redondea a partir del tercio superior.
   float curl=curled?smoothstep(.48,1.,top):0.;
   e.z+=.141*curl;
   float earwidth=.227-.206*top+.022*curl;
   float shell=length(vec2(e.x,e.z*1.52))-earwidth;
   float outer=-soft(.197-abs(e.y-.136),-shell*.655,.027)-.024;
   float inner=length(vec2(e.x,e.z*1.86-.093))-(earwidth*.84-.021);
   float hollow=max(abs(e.y-.121)-.154,inner*.512);
   hit=take(hit,max(outer,-hollow),2.);
   vec3 eye=a-vec3(.203,.022,.344);
   eye.xz=rot(.344)*eye.xz;
   eye.xy=rot(-.103)*eye.xy;
   if(blink>.225)hit=take(hit,ell(eye,vec3(.117,.103*blink,.073*blink+.014)),3.);
   vec3 nose=a-vec3(0.,-.09,.481);
   nose.x*=1.-8.8*nose.y;
   hit=take(hit,ell(nose,vec3(.057,.039,.032)),5.);
 }
 if(b.y<.29){
   for(int i=0;i<16;i+=4){
     vec3 r=legs[i],k=legs[i+1],j=legs[i+2],f=legs[i+3];
     float limb=bone(p,r,k,i<8?.131:.171,i<8?.103:.131);
     limb=soft(limb,bone(p,k,j,i<8?.099:.11,.078),.038);
     limb=soft(limb,bone(p,j,f,.077,.074),.048);
     limb=soft(limb,ell(p-f-vec3(0,0,.033),vec3(.106,.086,.126)),.027);
     hit.x=soft(hit.x,limb,.064);
   }
 }
 if(b.z<-.424){
   float w=.34*sin(clockT*2.22);
   vec3 mid=vec3(.14+w*.42,.28-.51*nap,-1.);
   vec3 high=vec3(.156+w,.706-.97*nap,-1.186);
   vec3 tip=vec3(.088+w+.121*sin(2.96*clockT),.936-1.15*nap,-1.065+.086*cos(clockT*2.35));
   vec3 curl=vec3(tip.x-.124,.989-1.16*nap,-.877);
   float t1=bone(b,vec3(0,.072,-.574),mid,.11,.136);
   float t2=bone(b,mid,high,.136,.136);
   float t3=bone(b,high,tip,.136,.102);
   float t4=bone(b,tip,curl,.102,.054);
   hit.x=soft(hit.x,soft(soft(t1,t2,.135),soft(t3,t4,.104),.12),.063);
 }
 return hit;
}
float hash(vec2 x){vec3 p=fract(vec3(x.xyx)*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
vec3 shade(vec3 p,vec3 rd,float typ){
 vec2 k=vec2(.0026,-.0026);
 vec3 n=normalize(k.xyy*animal(p+k.xyy).x+k.yyx*animal(p+k.yyx).x+k.yxy*animal(p+k.yxy).x+k.xxx*animal(p+k.xxx).x);
 p.y+=(1.-shape.z)*.63*(1.-nap)*smoothstep(.0,.53,p.y);
 vec3 q=morph(head*(p-hp())),a=q;a.x=abs(a.x);
 vec3 b=body(p);
 vec3 sun=normalize(vec3(-.8,.73,-.72));
 float rim=pow(max(.0,1.+dot(rd,n)),2.1);
 float lambert=dot(n,sun);
 float occ=clamp(.62+.38*animal(p+.113*n).x/.113,.37,1.);
 float key=clamp(.46+.53*dot(n,normalize(vec3(-.64,.69,.65))),.0,1.);
 float fiber=sin(a.x*210.+a.z*116.+7.*sin(14.*a.y+9.*a.z))*sin(a.z*193.-a.x*194.+7.*a.y);
 float tick=hash(floor(524.*p.xz+p.y*233.));
 float mixhair=fiber*.049+.086*(tick-.5);
 vec3 fur=vec3(.855,.479,.197);
 vec3 ivory=vec3(1.,.841,.626);
 vec3 stripe=vec3(.526,.231,.062);
 if(coat.r>0.){fur=coat;stripe=coat*.59;ivory=mix(coat,ivory,.72);}
 float mottle=smoothstep(.31,.87,cos(b.z*26.2+b.y*3.2+1.76*sin(5.*b.y)+mixhair*3.));
 if(b.z<-.85)mottle=smoothstep(.25,.84,sin((b.y-b.z)*21.));
 if(a.z>.0 && a.y>-.45){
    float marbling=cos(56.*a.x-8.*a.y+1.61*sin(a.y*13.+a.x*16.)+mixhair*2.6);
    mottle=smoothstep(.39,.82,marbling)*smoothstep(.064,.333,a.y);
    mottle+=smoothstep(.26,.378,a.x)*smoothstep(.2,.84,sin(a.y*67.-11.*a.x+mixhair*3.));
 }
 fur=mix(fur,stripe,(typ==2.?.165:.56)*mottle);
 float cream=(1.-smoothstep(.124,.26,a.x))*smoothstep(.34,.413,a.z)*(1.-smoothstep(-.115,-.059,a.y));
 cream=max(cream,smoothstep(.55,.81,b.z)*(1.-smoothstep(.15,.274,a.x))*(1.-smoothstep(-.28,-.17,a.y)));
 fur=mix(fur,ivory,cream);
 fur*=1.+mixhair;
 vec3 spec=vec3(0.);
 if(typ==1. && a.z>.301){
   vec2 eye=a.xy-vec2(.206,.019);
   float lid=length(vec2(max(0.,abs(eye.x)-.091),eye.y+.023-3.6*sq(eye.x)-.087*eye.x));
   if(blink<.45)fur=mix(vec3(.161,.074,.04),fur,smoothstep(.006,.012,lid));
   float mouth=length(vec2(max(.0,a.x-.125),a.y+.17+.021*sin(31.*a.x)));
   if(a.y<-.11&&a.y>-.17)mouth=min(mouth,a.x+.001);
   fur=mix(vec3(.25,.079,.045),fur,smoothstep(.004,.009,mouth));
   if(length(vec2(a.x-.116,a.y+.138))<.051 && tick>.937)fur*=.59;
 }
 if(typ==2.){
    vec3 t=a-vec3(.287,.219,.012);t.y/=shape.w;
    t.xy=rot(.381+.089*sin(clockT*3.8+sign(q.x))+.072*ear)*t.xy;
    if(curled)t.z+=.141*smoothstep(.48,1.,(t.y+.09)/.481);
    float inner=1.-smoothstep(.106,.132,abs(t.x)+.356*t.y);
    fur=mix(fur,vec3(.831,.394,.317),inner*smoothstep(-.055,.025,t.y)*smoothstep(-.04,.053,t.z+.032));
 }
 if(typ==1.){
   fur=mix(fur,vec3(.97,.92,.81),bib*smoothstep(.44,.70,b.z)*(1.-smoothstep(.12,.23,abs(b.x)))*(1.-smoothstep(-.11,.14,b.y)));
   fur=mix(fur,vec3(.091,.066,.059),faceMask*smoothstep(.26,.40,a.z)*(1.-smoothstep(.03,.16,a.y)));
 }
 if(typ==3.){
   vec3 eye=a-vec3(.203,.022,.344);eye.xz=rot(.344)*eye.xz;
   vec2 uv=eye.xy-vec2(-.011,.003);
   float r=length(uv);
   vec3 jade=mix(vec3(.13,.364,.25),vec3(.677,.826,.375),clamp(.46-uv.y*6.8,0.,1.));
   jade*=.92+.085*sin(92.*atan(uv.y,uv.x));
   fur=mix(vec3(.026,.028,.024),jade,smoothstep(.88,1.04,length(uv/vec2(.052,.08)))*(1.-smoothstep(.078,.104,r)));
   spec+=vec3(.245,.311,.35)*smoothstep(.019,.108,uv.y);
   spec+=vec3(1.59)*(1.-smoothstep(.012,.023,length(uv-vec2(-.03,.035))));
   spec+=vec3(.84)*(1.-smoothstep(.004,.01,length(uv-vec2(.013,.016))));
   spec*=smoothstep(.27,.74,blink);
   rim*=.11;
 }
 if(typ==5.){fur=vec3(.674,.265,.206);rim*=.21;}
 vec3 h=normalize(sun-rd);
 vec3 lit=fur*(vec3(.467,.402,.407)+key*vec3(.72,.656,.607)+max(0.,lambert)*vec3(.79,.566,.3));
 lit+=vec3(1.,.56,.217)*rim*(.187+1.295*max(.0,lambert+.36));
 lit+=vec3(1.,.682,.263)*pow(max(.0,dot(h,n)),12.)*.32;
 return (lit*occ+spec)*(.57+.43*smoothstep(.02,.48,p.y));
}
void scene(){
 vec2 uv=gl_FragCoord.xy/size;
 vec2 xy=(uv-.5)*vec2(size.x/size.y,1.);
 vec3 rd=normalize(axes*vec3(xy,lens));
 vec3 inv=1./rd;
 vec3 a=(vec3(-.98,-.03,-1.54)-cam)*inv,b=(vec3(.98,2.24,1.69)-cam)*inv;
 vec3 lo=min(a,b),hi=max(a,b);
 float z=max(.04,max(lo.x,max(lo.y,lo.z))),end=min(hi.x,min(hi.y,hi.z));
 float floorZ=rd.y<0.?-cam.y/rd.y:1000.;
 end=min(end,floorZ);
#ifdef GEOMETRY
 // Distancia original y número de material en RG32F, nunca el color del animal.
 surface=vec2(0.);
 if(reuseGeometry){
   vec2 point=texelFetch(geometryMap,ivec2(gl_FragCoord.xy),0).rg;
   if(point.x>0.){
     vec3 color=shade(cam+rd*point.x,rd,point.y);
     frag=vec4(color,clamp(abs(point.x-focusDist)*.021,0.,.34));gl_FragDepth=point.x/90.;return;
   }
 }else
#endif
 if(!landscape && z<end){
  for(int i=0;i<83;i++){
    vec2 x=animal(cam+rd*z);
    if(x.x<.0014+.00035*z){
#ifdef GEOMETRY
      surface=vec2(z,x.y);
#endif
      vec3 color=shade(cam+rd*z,rd,x.y);
      frag=vec4(color,clamp(abs(z-focusDist)*.021,0.,.34));gl_FragDepth=z/90.;return;
    }
    z+=max(.001,x.x*.88);
    if(z>end)break;
  }
 }
 vec2 v=vec2(.39+xy.x*.38+axes[2].x*.115,.384-rd.y*.88);
 vec3 sky=textureLod(valley,clamp(v,vec2(.005),vec2(.995)),2.15).rgb;
 float haze=smoothstep(-.18,.02,rd.y);
 vec3 bg=sky+vec3(.19,.115,.051)*haze;
 if(floorZ<65.){
   vec3 p=cam+rd*floorZ;
   float shadow=.35+.65*smoothstep(.05,.48,length(p.xz*vec2(.99,.49)));
   vec3 meadow=mix(vec3(.094,.155,.097),vec3(.62,.484,.17),smoothstep(1.,14.,floorZ));
   bg=mix(meadow*shadow,bg,smoothstep(7.,20.,floorZ));
 }
 gl_FragDepth=min(.999,floorZ/90.);
 frag=vec4(bg,clamp(abs(floorZ-focusDist)*.206,.0,1.));
}


// Bigotes curvos en el plano local del hocico. El cuerpo ocluye el lado lejano.
void main(){
 scene();
 if(landscape)return;
 vec2 xy=(gl_FragCoord.xy/size-.5)*vec2(size.x/size.y,1.);
 vec3 rd=head*normalize(axes*vec3(xy,lens));
 vec3 eye=head*(cam-hp());
 if(rd.z>-.18)return;
 float dist=(.448-eye.z)/rd.z;
 vec3 hit=eye+rd*dist;
 float x=abs(hit.x)-.118;
 if(dist<=0. || dist>gl_FragDepth*90.+.04 || x<0. || x>.58 || abs(hit.y+.142)>.22)return;
 float tip=1.-smoothstep(.21,.578,x);
 float width=.0022+dist/size.y*.62;
 float line=0.;
 for(int i=0;i<3;i++){
   float a=float(i)-1.;
   float dy=hit.y+.149-.019*a-x*(.236+.233*a)+.506*x*x;
   line=max(line,1.-smoothstep(.0004,width,abs(dy)));
 }
 frag.rgb=mix(frag.rgb,vec3(1.,.949,.826),tip*line*.73);
 if(tip*line>.1)frag.a=.025;
}
