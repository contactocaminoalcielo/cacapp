#version 330
uniform sampler2D a,b,c,leaves,inscriptions;
uniform vec3 eye,aim,ratios;
vec2 dims(float i){
 float k=ratios[int(i)];
 float h=min(.836,.827/k);
 return vec2(k*h,h);
}
uniform float t;
uniform vec2 res;
out vec4 col;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float box(vec2 p,vec2 d){p=abs(p)-d;return max(p.x,p.y);}
float line(float d,float w){return 1.-smoothstep(w,w+.003,abs(d));}
float sunlight(vec2 p){
 vec2 q=vec2(p.x-.63*p.y,p.y+.23*p.x)+vec2(.51+.06*t,-.1);
 float u=fract(q.x/2.21),v=fract(q.y/2.69);
 float lit=smoothstep(.04,.13,u)*smoothstep(.06,.12,1.-u)*smoothstep(.018,.063,v)*smoothstep(.016,.061,1.-v);
 float leaves1=texture(leaves,p*.209+vec2(.011*sin(2.3*t+p.y*2.),.012*cos(t+p.x*4.))).r;
 return lit*(1.-.91*leaves1);
}
vec3 wall(vec2 p,float z){
 float i=clamp(round(p.x/3.),0.,2.);
 vec2 pos=p-vec2(i*3.,1.96);
 vec2 sz=dims(i); float h=sz.y;
 float g=hash(floor(p*850.));
 vec3 albedo=vec3(.94,.842,.692)*(.968+.052*g);
 float d=box(pos,vec2(1.303,1.744));
 albedo*=1.-.18*line(d,.01)+.136*line(d-.019,.008)-.11*line(d+.066,.005);
 albedo*=1.-.44*exp(-p.y*4.);
 if(p.y<.186)albedo*=.61+.12*cos(p.y*124.)+.1*cos(p.y*260.);
 vec2 f=pos+vec2(.083,.087);
 float oc=box(f,sz+.124);


 vec3 light=mix(vec3(.675,.693,.735),vec3(1.18,1.114,.992),sunlight(p));
 float top=abs(mod(p.x+1.5,3.)-1.5);
 light*=1.-.18*smoothstep(.82,1.54,top);
 // Signed mat, pigment stamped beneath the framed work
 vec2 txt=vec2(.5+pos.x/1.42,.5-(pos.y+h+.406)/.397);
 if(t< -100. && min(txt.x,txt.y)>0.&&max(txt.x,txt.y)<1.)
   albedo*=1.-.95*texture(inscriptions,vec2(txt.x,(txt.y+i)/3.)).r;
 return albedo*light;
}
vec3 gallery(vec3 e,vec3 r){
 vec2 p=(e-r*e.z/r.z).xy;
 vec3 color=wall(p,0.);
 if(t> -100.)return color;
 float i=clamp(round(p.x/3.),0.,2.);
 vec2 q=(e+r*(.108-e.z)/r.z).xy-vec2(3.*i,1.96);
 vec2 sz=dims(i);
 float d=box(q,sz);
 float k=sunlight(q+vec2(i*3.,1.96)+.082);
 float rim=box(p-vec2(i*3.,1.96),sz);
 if(min(rim,d)<.145)color=vec3(.20,.116,.069);
 if(d<.145){
  color=vec3(.92,.866,.77);
  if(d>.093){
    float hi=.55+.26*cos(d*146.)+.14*sin(d*507.);
    if(d<.102||d>.137)hi*=.46;
    color=vec3(1.,.763,.43)*hi;
    color+=.4*vec3(1.,.95,.8)*smoothstep(.84,.99,sin(d*467.+.5*sin(q.y*5.)));
  } else if(d<0.){
    vec2 uv=q/sz*.5+.5;
    uv.y=1.-uv.y;
    vec3 pic=i<.5?texture(a,uv).rgb:(i<1.5?texture(b,uv).rgb:texture(c,uv).rgb);
    color=pic*vec3(1.043,1.003,.967)+vec3(.015,.006,.0);
    float refl=smoothstep(.024,.36,abs(q.x+.53*q.y+.34+1.7*r.x));
    color+=vec3(.1,.095,.075)*(1.-refl);
    color*=1.-.28*exp(192.*d);
  } else if(d<.007)color*=.61;
  color*=mix(vec3(.871,.87,.872),vec3(1.084,1.032,.947),k);
 }
 return color;
}
uniform sampler2D villa,verde,rama;
vec3 patio(vec3 r,vec3 room){
 vec3 wallPos=eye+r*((4.34-eye.z)/r.z);
 vec2 a=wallPos.xy;
 float arch=length(vec2(a.x,max(0.,a.y-2.12)))-.988;
 vec3 bg=room;
 if(a.y<0.){
  vec3 floorPos=eye-r*eye.y/r.y;
  float k=10.18/max(.04,14.52-floorPos.z);
  vec2 coord=vec2(469.+140.*floorPos.x*k,1067.+222.*(k-1.));
  float occ=smoothstep(.62,1.29,abs(floorPos.x));
  vec3 pave=texture(villa,coord/vec2(941.,1672.)).rgb;
  float tree=texture(leaves,floorPos.xz*.281+vec2(.018*sin(1.6*t),0.)).r;
  pave*=1.-occ*.47-.18*tree;
  for(int j=0;j<12;j++){
   float n=float(j),side=mod(n,2.)*2.-1.;
   float z=4.69+.631*n+.14*sin(8.*n);
   vec2 d=vec2((floorPos.x-side*(1.25+.13*cos(7.12*n)))*2.65,(floorPos.z-z-.046)*4.2);
   pave*=1.-.69*exp(-dot(d,d));
  }
  bg=pave*(.84+.16*smoothstep(4.34,4.55,floorPos.z));
 }else if(arch>-.005){
  vec2 pos=vec2(469.2+142.*a.x,1067.-156.65*min(a.y,2.12)-141.*max(0.,a.y-2.12));
  vec3 plaster=texture(villa,pos/vec2(941.,1672.)).rgb;
  bg=mix(room,plaster,smoothstep(-.004,.004,arch));
 }else {
  bg*=1.-.28*smoothstep(8.,14.,eye.z);
 }
 for(int j=0;j<12;j++){
  float n=float(j),side=mod(n,2.)*2.-1.;
  float z=4.69+.631*n+.14*sin(8.*n);
  float delta=eye.z-z;
  if(delta<.78)break;
  vec2 h=(eye-r*delta/r.z).xy;
  float s=.78+.22*sin(n*4.6+.34);
  float x0=.69+.13*cos(7.12*n);
  vec2 st=vec2((side*h.x-x0)/(2.17*s),1.-(h.y+.015)/(s-.06));
  if(st.x<0.||st.x>=1.||st.y<0.||st.y>=1.||h.y<0.)continue;
  if(sin(n*4.)<0.)st.x=1.-st.x;
  float blur=max(.0,4.34-.66*delta);
  vec4 bed=textureLod(verde,st,blur);
  vec3 light=vec3(1.,.926,.815)*(.78+.16*sin(6.9*n+1.7)+.06*smoothstep(.3,.83,h.y));
  bg=mix(bg,bg*(1.-bed.a)+bed.rgb*light*(.57+.43*smoothstep(.0,.22,h.y)),smoothstep(.0,.053,h.y));
 }
 for(int j=0;j<6;j++){
  float n=float(j),sg=mod(n,2.)*2.-1.;
  float z=7.28+n*.872;
  if(eye.z-z<.62)break;
  vec2 h=(eye-r*(eye.z-z)/r.z).xy;
  vec2 q=vec2(sg*h.x,h.y);
  float a0=.39+.31*sin(n*3.2+1.);
  mat2 rot=mat2(cos(a0),sin(a0),-sin(a0),cos(a0));
  vec2 st=vec2(1.,.5)+rot*(q-vec2(.25+.4*cos(n*4.),3.07+.42*cos(n*2.34)))/vec2(-1.57,.78);
  if(min(st.x,st.y)<0.||max(st.x,st.y)>1.)continue;
  vec4 leaf=textureLod(rama,st,max(1.3,5.4-.58*(eye.z-z)));
  bg=bg*(1.-leaf.a)+(leaf.rgb*vec3(.7,.458,.259)+vec3(.115,.081,.04)*leaf.a);
 }
 return bg;
}
void main(){
 vec2 uv=(gl_FragCoord.xy-.5*res)/res.y;
 vec3 f=normalize(aim-eye),right=normalize(cross(f,vec3(0.,1.,0.))),up=cross(right,f);
 vec3 r=normalize(uv.x*right+uv.y*up+f*.935);
 vec3 p=eye-r*eye.z/r.z;
 vec3 rgb=gallery(eye,r);
 if(p.y<0.){
   p=eye-r*eye.y/r.y;
   vec2 stone=abs(fract(p.xz*vec2(.76,.83))-.5);
   float grout=smoothstep(.492,.5,max(stone.x,stone.y));
   vec3 floorC=vec3(.6,.453,.324)*(.88-.21*grout+.08*hash(floor(p.xz*60.))+.02*cos(55.*p.x+9.*sin(p.z*3.)));
   floorC*=.68+.55*sunlight(vec2(p.x+.45*p.z,p.z));
   rgb=mix(floorC,gallery(eye*vec3(1.,-1.,1.),r*vec3(1.,-1.,1.)),.31);
 }
 if(p.y>4.0)rgb=vec3(.43,.294,.195);
 // Foreground arcade at the gallery entrance
 if(eye.z>4.4){
   for(int j=0;j<2;j++){
    vec3 h=eye+r*((4.13+.21*float(j)-eye.z)/r.z);
    vec2 s=vec2(mod(h.x+1.5,3.)-1.5,max(0.,h.y-2.12));
    float d=length(s)-.988;
    if(d>0.)rgb=vec3(.43,.293,.198)*(.52+.54*float(j)+.13*line(d-.1,.029)+.045*sin(d*92.)+.53*sunlight(h.xy));
   }
 }
 if(t<4. && eye.z>4.36)rgb=patio(r,rgb);
 float vig=1.-.62*dot(uv,uv);
 rgb*=vig;
 rgb+=vec3(1.,.78,.48)*(.20-.135*smoothstep(5.5,10.5,eye.z)*(1.-smoothstep(4.,6.,t)))*pow(max(0.,.53-uv.x+uv.y*.64),3.);
 rgb+=(hash(gl_FragCoord.xy+floor(t*24.))-.5)*.022;
 col=vec4(rgb,1.);
}
