#version 330
uniform sampler2D frame;
uniform vec2 size;
uniform float clockT,flare;
out vec4 finalcolor;
void main(){
 vec2 uv=gl_FragCoord.xy/size;
 vec4 base=texture(frame,uv);
 vec3 color=base.rgb;
 float radius=base.a*size.y*.019;
 float wt=1.;
 if(radius>.25){
   for(int i=0;i<22;i++){
    float a=float(i)*2.39996;
    vec2 offset=vec2(cos(a),sin(a))*sqrt((float(i)+.5)/22.)*radius/size;
    vec4 p=texture(frame,uv+offset);
    float w=.025+smoothstep(base.a-.24,base.a,p.a);
    w*=1.+p.r*p.r*1.1;
    color+=p.rgb*w; wt+=w;
   }
 }
 color/=wt;
 vec2 q=(uv-.5)*vec2(size.x/size.y,1.);
 vec3 bloom=vec3(0);
 for(int i=0;i<10;i++){
    float a=float(i)*2.4;
    vec3 b=textureLod(frame,uv+vec2(cos(a),sin(a))*.003*float(i),3.).rgb;
    bloom+=max(b-.71,vec3(0.));
 }
 color+=bloom*.054;
 color+=vec3(1.,.568,.264)*exp(-1.63*length(q-vec2(-.75,.48)))*flare;
 color=color*(1.-.157*dot(q,q))+.021;
 color=pow(max(vec3(.0),color),vec3(.95,.96,.968));
 color=mix(color,1.-.16*exp(-max(color-.84,0.)*6.),smoothstep(.82,1.,color));
 float g=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))+clockT*.37));
 finalcolor=vec4(color+.021*(g-.5),1.);
}
