#version 330
// Campanita. Unidades en metros de escena. Superficies implícitas articuladas.
uniform vec2 size;
uniform vec3 cam;
uniform vec3 coat;
uniform bool landscape,french;
uniform bool beard,english;
uniform float snoutDrop;
uniform vec4 shape;
uniform float bib,faceMask;
vec3 morph(vec3 q){
 q.x/=shape.x;
 q.z=.21+min(0.,q.z-.21)+max(0.,q.z-.21)/shape.y;
 // La misma geometría determina la superficie, los materiales y la sombra.
 if(snoutDrop>0.){
    q.y+=snoutDrop*smoothstep(.34,.582,q.z)-.043*smoothstep(-.17,.08,q.y)*smoothstep(.06,.30,q.z);
 }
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
vec3 hp(){return vec3(0.,1.27+bob-.79*nap,.59+.33*nap);}
vec3 body(vec3 p){return p-vec3(0.,.79+bob-.45*nap,0.);}
vec2 take(vec2 a,float b,float k){return a.x<=b?a:vec2(b,k);}
vec3 compact(vec3 p){
 p.y+=(1.-shape.z)*.87*(1.-nap)*smoothstep(.0,.53,p.y);
 if(french)p.y+=.196*(1.-nap)*smoothstep(.0,.53,p.y);
 return p;
}
vec2 dog(vec3 p){
 p=compact(p);
 vec3 q=morph(head*(p-hp()));
 vec3 a=q;a.x=abs(a.x);
 vec3 b=body(p);
 float d=ell(b,french?vec3(.39,.383,.76):vec3(.326,.35,.849));
 d=soft(d,ell(b-vec3(0,.012,.39),vec3(.345,.393,.42)),.12);
 d=soft(d,bone(p,hp()-vec3(0,.06,.05),b*-0.+vec3(0,.83+bob-.46*nap,.37),.267,.295),.11);
 if(q.z>-.65&&q.y>-.81){
   if(french){
     d=soft(d,ell(q,vec3(.482,.416,.359)),.085);
     d=soft(d,ell(a-vec3(.205,-.096,.155),vec3(.254,.257,.176)),.086);
     d=soft(d,ell(a-vec3(.094,.171,.243),vec3(.233,.176,.102)),.055);
     d=soft(d,ell(q-vec3(0,-.264,.265),vec3(.25,.122,.155)),.045);
     d=soft(d,ell(a-vec3(.119,-.169,.349),vec3(.153,.146,.127)),.023);
     d=soft(d,ell(q-vec3(0,.011,.347),vec3(.164,.075,.076)),.023);
   }else{
   d=soft(d,ell(q,vec3(.441,.427,.409)),.072);
   d=soft(d,ell(a-vec3(.128,-.135,.218),vec3(.265,.225,.21)),.071);
   d=soft(d,ell(q-vec3(0,-.065,.361),vec3(.174,.167,.207)),.065);
   d=soft(d,ell(a-vec3(.092,-.16,.431),vec3(.14,.116,.145)),.047);
   d=soft(d,ell(q-vec3(0,-.287,.342),vec3(.179,.092,.161)),.037);
   if(beard){
      vec3 whisk=a-vec3(.156,-.305,.405);
      whisk.xy=rot(-.29)*whisk.xy;
      d=soft(d,ell(whisk,vec3(.146,.25,.119)),.032);
      d=soft(d,ell(a-vec3(.218,.134,.331),vec3(.137,.051,.064)),.027);
   }
   }
 }
 vec2 hit=vec2(d,1.);
 if(a.z>-.71&&a.y>-.89){
   if(french){
     vec3 e=a-vec3(.352,.429,-.04);
     e.xy=rot(.328+.075*ear+.036*sin(clockT*3.2+q.x*5.))*e.xy;
     e.yz=rot(-.13-.14*run)*e.yz;
     float shell=ell(e,vec3(.169,.327,.097));
     shell=max(shell,-ell(e-vec3(.0,.026,.072),vec3(.133,.261,.086)));
     if(shape.w<0.)shell=ell(a-vec3(.389,.182,.042),vec3(.132,.175,.146));
     if(english)shell=ell(a-vec3(.422,.17,.045),vec3(.15,.151,.168));
     hit=take(hit,shell,2.);
     vec3 eye=a-vec3(.236,.025,.298);
     eye.xz=rot(.31)*eye.xz;
     if(blink>.23)hit=take(hit,ell(eye,vec3(.091,.085*blink,.061)),3.);
     vec3 nose=a-vec3(0,-.065,.442);
     nose.x*=1.-2.15*nose.y;
     float snout=ell(nose,vec3(.139,.083,.067));
     snout=max(snout,-ell(nose-vec3(.077,.0,.05),vec3(.036,.023,.029)));
     hit=take(hit,snout,5.);
     if(run>.5)hit=take(hit,ell(q-vec3(0,-.34+.015*sin(clockT*14.),.411),vec3(.08,.092,.03)),7.);
   }else{
   vec3 e=a-vec3(.374,.19,-.018);
   e.xy=rot(-.27-ear-.078*sign(q.x)*sin(clockT*4.))*e.xy;
   e.yz=rot(-.13-.67*run-.25*ear)*e.yz;
   e.y/=abs(shape.w);
   e.y+=.32;
   e.x+=.041*sin(11.*e.y+.55);
   float flap=ell(e,vec3(.144,.386,.226));
   flap=soft(flap,ell(e-vec3(0,-.176,.044),vec3(.164,.233,.215)),.066);
   flap=soft(flap,ell(e-vec3(.018,-.18,-.105),vec3(.148,.173,.171)),.032);
   if(shape.w>0.){
     vec3 up=a-vec3(.284,.218,-.034);
     up.xy=rot(.35+.08*ear)*up.xy;
     up.y/=shape.w;
     float width=.189-.158*clamp(up.y/.46,0.,1.);
     flap=max(length(vec2(up.x,up.z*1.52))-width,abs(up.y-.17)-.29);
   }
   hit=take(hit,flap,2.);
   vec3 eye=a-vec3(.203,.032,.339);
   eye.xz=rot(.31)*eye.xz;
   if(blink>.23)hit=take(hit,ell(eye,vec3(.094,.092*blink+.003,.065*blink+.007)),3.);
   vec3 brow=a-vec3(.207,.187,.30);
   brow.xy=rot(.28)*brow.xy;
   hit=take(hit,ell(brow,vec3(.087,.025,.032)),4.);
   vec3 nose=a-vec3(0,-.086,.563);
   nose.x*=1.-2.95*nose.y;
   float snout=ell(nose,vec3(.118,.081,.068));
   snout=max(snout,-length(nose-vec3(.071,.002,.058))+.023);
   hit=take(hit,snout,5.);
   vec3 lip=a-vec3(0.,-.252,.421);
   lip.y-=1.32*lip.x*lip.x;
   hit=take(hit,ell(lip,vec3(.19,.006+(.048+.033*run)*(1.-nap),.118)),6.);
   if(nap<.92){
     vec3 tongue=q-vec3(0,-.308-.022*run+.009*sin(12.*clockT),.506);
     tongue.yz=rot(.44)*tongue.yz;
     hit=take(hit,ell(tongue,vec3(.099,.095+.037*run,.038)*(1.-nap)),7.);
   }
 }
 }
 if(b.y<.32){
   for(int i=0;i<16;i+=4){
     vec3 r=legs[i],k=legs[i+1],j=legs[i+2],f=legs[i+3];
     float limb=bone(p,r,k,i<8?.138:.178,i<8?.091:.125);
     limb=soft(limb,bone(p,k,j,i<8?.1:.11,.071),.036);
     limb=soft(limb,bone(p,j,f,.072,.069),.043);
     limb=soft(limb,ell(p-f-vec3(0,0,.041),vec3(.11,.086,.137)),.029);
     hit.x=soft(hit.x,limb,.059);
   }
 }
 if(french){
   hit.x=soft(hit.x,ell(b-vec3(.026*sin(clockT*7.),.104,-.73),vec3(.098,.105,.133)),.05);
 }else if(b.z<-.39){
   float w=sin(clockT*7.1)*(.36-.3*nap);
   vec3 tail=vec3(w*.43,.18+.23*(1.-nap),-1.04);
   vec3 tip=vec3(w,.67-.63*nap+.12*run*sin(clockT*10.),-1.38);
   float l=bone(b,vec3(0,.08,-.59),tail,.11,.118);
   hit.x=soft(hit.x,soft(l,bone(b,tail,tip,.125,.044),.091),.092);
 }
 if(nap<.5){
  vec3 c=p-vec3(0,.914+bob,.476);
  c.yz=rot(.26)*c.yz;
  float collar=max(abs(c.y)-.045,length(c.xz)-.363);
  hit=take(hit,collar,8.);
  vec3 tag=c-vec3(.024*sin(clockT*7.),-.075,.369);
  hit=take(hit,ell(tag,vec3(.071,.072,.02)),9.);
 }
 return hit;
}
float hash(vec2 x){vec3 p=fract(vec3(x.xyx)*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
vec3 shade(vec3 p,vec3 rd,float typ){
 vec2 k=vec2(.0026,-.0026);
 vec3 n=normalize(k.xyy*dog(p+k.xyy).x+k.yyx*dog(p+k.yyx).x+k.yxy*dog(p+k.yxy).x+k.xxx*dog(p+k.xxx).x);
 vec3 local=compact(p);
 vec3 a=morph(head*(local-hp()));a.x=abs(a.x);
 vec3 b=body(local);
 vec3 sun=normalize(vec3(-.8,.73,-.72));
 float rim=pow(max(.0,1.+dot(rd,n)),2.3);
 float lambert=dot(n,sun);
 float occ=clamp(.57+.43*dog(p+.11*n).x/.11,.37,1.);
 float key=clamp(.46+.53*dot(n,normalize(vec3(-.64,.69,.65))),.0,1.);
 vec3 fur=vec3(.76,.356,.123);
 float cream=smoothstep(.335,.52,a.z)*(1.-smoothstep(-.18,-.034,a.y));
 cream=max(cream,(1.-smoothstep(.16,.265,a.x))*smoothstep(.68,.78,b.z)*(1.-smoothstep(-.12,.14,b.y)));
 fur=mix(fur,vec3(1.,.814,.57),cream*.95);
 if(typ==2.)fur=vec3(.505,.192,.071);
 if(coat.r>0.)fur=mix(coat*(typ==2.?.69:1.),vec3(.96,.87,.76),cream*.55);
 if(french){
   fur=mix(coat,vec3(.99,.89,.738),smoothstep(.48,.99,b.z)*.47);
   if(typ==2.)fur=mix(coat,vec3(.36,.188,.15),smoothstep(-.055,.005,a.z)*.88);
   if(a.z>.19 && typ==1.){
     float mask=1.-smoothstep(.91,1.17,length(vec2(a.x/.314,(a.y+.207)/.318)));
     float orbit=1.-smoothstep(.074,.181,length(a.xy-vec2(.236,.022)));
     mask=max(mask,.91*orbit);
     float fold=abs(a.y-.087+2.44*a.x*a.x);
     mask*=.68+.32*smoothstep(.002,.026,fold);
     fur=mix(fur,vec3(.113,.088,.086),mask*smoothstep(.19,.278,a.z));
     float lip=min(abs(a.y+.196+1.35*a.x*a.x),a.x+max(0.,-.195-a.y)+max(0.,a.y+.077));
     fur=mix(vec3(.032,.021,.02),fur,max(smoothstep(.003,.013,lip),smoothstep(.19,.25,a.x)));
     if(blink<.4)fur*=.34+.66*smoothstep(.003,.016,abs(a.y-.013)+max(0.,abs(a.x-.235)-.087));
   }
 }else if(typ==1. && a.z>.203){
   vec2 eyes=a.xy-vec2(.202,.032);
   float lid=length(vec2(max(0.,abs(eyes.x)-.081),eyes.y+.018-3.2*sq(eyes.x)));
   if(blink<.4)fur=mix(vec3(.139,.049,.025),fur,smoothstep(.008,.013,lid));
   float lip=length(vec2(max(0.,a.x-.182),a.y+.25-1.48*sq(a.x)));
   fur=mix(vec3(.212,.072,.028),fur,smoothstep(.006,.011,lip));
 }
 float strands=sin(a.x*117.+a.z*74.+4.*sin(16.*a.y+7.*a.z))*sin(a.z*181.-a.x*74.+6.*a.y);
 if(beard && typ==1. && a.z>.24){
   float fringe=max(1.-smoothstep(-.24,-.11,a.y),smoothstep(.075,.13,a.y)*(1.-smoothstep(.15,.19,a.y)));
   fur=mix(fur,min(vec3(1.),coat*1.22+.09),fringe*(.73+.19*sin(160.*a.x+8.*a.y)));
 }
 if(english && typ==1. && a.z>.17){
   float stripe=1.-smoothstep(.046,.11,a.x);
   float muzzle=1.-smoothstep(-.21,-.065,a.y);
   float white=smoothstep(.46,.71,coat.r)*max(stripe,muzzle);
   fur=mix(fur,coat*1.08,.88*white);
 }
 fur*=.99+.064*strands+.066*(hash(floor(p.xz*520.+p.y*60.))-.5);
 vec3 spec=vec3(0);
 vec3 h=normalize(sun-rd);
 if(typ==1.){
   fur=mix(fur,vec3(.97,.92,.81),bib*smoothstep(.44,.70,b.z)*(1.-smoothstep(.12,.23,abs(b.x)))*(1.-smoothstep(-.11,.14,b.y)));
   fur=mix(fur,vec3(.091,.066,.059),faceMask*smoothstep(.26,.40,a.z)*(1.-smoothstep(.03,.16,a.y)));
 }
 if(typ==3.){
   vec3 eye=a-(french?vec3(.236,.025,.298):vec3(.203,.032,.339));eye.xz=rot(.31)*eye.xz;
   vec2 uv=eye.xy-vec2(-.012,.001);
   float r=length(uv);
   fur=mix(vec3(.061,.025,.01),vec3(.63,.287,.089),smoothstep(.044,.069,r)*(1.-smoothstep(.067,.083,r))*(.7-uv.y*6.));
   spec+=vec3(.34,.385,.408)*smoothstep(.01,.10,uv.y);
   spec+=vec3(1.65)*smoothstep(.020,.011,length(uv-vec2(-.026,.035)));
   spec+=vec3(.81)*smoothstep(.009,.004,length(uv-vec2(.015,.015)));
   spec*=smoothstep(.15,.74,blink);
   rim*=.12;
 }
 if(typ==4.)fur=vec3(.43,.175,.043);
 if(typ==5.){
    fur=vec3(.088,.054,.049);
    spec=vec3(.34)*pow(max(0.,dot(n,normalize(vec3(-.29,.79,.65)-rd))),14.);
    rim*=.25;
 }
 if(typ==6.)fur=vec3(.15,.031,.027);
 if(typ==7.)fur=vec3(.984,.392,.425)*(.78+.22*smoothstep(.001,.01,a.x));
 if(typ==8.)fur=vec3(.915,.063,.203);
 if(typ==9.){fur=vec3(1.,.711,.18);spec+=.8*pow(max(0.,dot(n,normalize(vec3(-.6,.25,.6)-rd))),9.);}
 vec3 lit=fur*(vec3(.49,.416,.415)+key*vec3(.75,.71,.635)+max(0.,lambert)*vec3(.85,.61,.315));
 lit+=vec3(1.,.58,.207)*rim*(.19+1.36*max(.0,lambert+.36));
 lit+=vec3(1.,.682,.263)*pow(max(.0,dot(h,n)),12.)*.37;
 return (lit*occ+spec)*(.55+.45*smoothstep(.02,.48,p.y));
}

void main(){
 vec2 uv=gl_FragCoord.xy/size;
 vec2 xy=(uv-.5)*vec2(size.x/size.y,1.);
 vec3 rd=normalize(axes*vec3(xy,lens));
 vec3 inv=1./rd;
 vec3 a=(vec3(-.98,-.03,-1.54)-cam)*inv,b=(vec3(.98,2.27,1.69)-cam)*inv;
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
    vec2 x=dog(cam+rd*z);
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
   bg=mix(meadow*(landscape?1.:shadow),bg,smoothstep(7.,20.,floorZ));
 }
 gl_FragDepth=min(.999,floorZ/90.);
 frag=vec4(bg,clamp(abs(floorZ-focusDist)*.206,.0,1.));
}
