#version 330
uniform vec3 cam;
uniform mat3 axes;
uniform float lens,travel,clockT,focusDist;
uniform vec2 size;
out vec4 shade;
out vec2 petal;
flat out int flower;
float hash(float i){uint x=uint(i)*747796405u+2891336453u;
 uint a=((x>>((x>>28u)+4u))^x)*277803737u;
 return float((a>>22u)^a)/4294967296.;}
void main(){
 int id=gl_VertexID/3;
 int pt=gl_VertexID%3;
 float i=float(id);
 float x=hash(i+11.)*18.-9.;
 float z=mod(hash(i+57.)*22.-travel+11.,22.)-11.;
 float seed=hash(i+5.);
 float rnd=hash(i+172.);
 float y=pt==2?1.:0.;
 float shade1=sin(.6*x+.9*(z+travel)+.6*sin(x+z+travel));
 float wind=sin(2.4*clockT+x*1.53+(z+travel)*.75);
 float height=(.14+.35*seed+.085*shade1)*(.29+.71*smoothstep(.3,1.85,abs(x)));
 vec3 pos=vec3(x,0.,z)+vec3(.19+.45*wind,1.,.11)*y*height;
 float w=(pt==0?-1.:pt==1?1.:0.);
 pos+=axes[0]*w*(.011+.015*rnd);
 vec3 col=mix(vec3(.036,.097,.06),vec3(.95,.69,.22),seed*.74+shade1*.21);
 col=mix(vec3(.085,.129,.072),col*(1.21+.48*seed),.16+.84*y);
 flower=id<1740?1:0;
 petal=vec2(0.);
 if(flower==1){
    pos=vec3(x,0.,z)+vec3(.19+.45*wind,1.,.11)*height;
    petal=vec2(w*2.,y*3.36-1.12);
    pos+=(axes[0]*petal.x+axes[1]*petal.y)*(.022+.029*rnd);
    col=rnd>.28?vec3(1.38,1.24,.82):vec3(1.18,.43,.144);
 }
 vec3 c=transpose(axes)*(pos-cam);
 if(dot(axes[2],vec3(x,0.,z)-cam)<.58 || dot(axes[2],vec3(x,0.,z)-cam)>15.){gl_Position=vec4(2,2,2,1);shade=vec4(0);return;}
 col*=.34+.66*smoothstep(.17,.74,length(pos.xz*vec2(1.,.46)));
 col=mix(col,vec3(.93,.663,.346),smoothstep(4.,17.,c.z));
 shade=vec4(col,clamp(.31*abs(c.z-focusDist)/min(c.z,1.),.0,1.));
 gl_Position=vec4(c.xy*vec2(size.y/size.x,1.)*lens*2.,c.z*(2.*length(c)/90.-1.),c.z);
}
