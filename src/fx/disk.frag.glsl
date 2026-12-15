#version 300 es
precision highp float;
uniform sampler2D plate, field;
uniform vec2 res, origin;
uniform float scale, phase, flare, stream, pull, blast, grav, mixed;
out vec4 frag;
const float TAU=6.283185307;
float square(float x){return x*x;}
float gauss(float x){return exp2(-1.44*x*x);}
float sat(float x){return clamp(x,0.,1.);}
vec4 cells(vec2 p){return textureLod(field,p,0.);}
// Orbital coordinates are in units of the apparent shadow radius. Differential
// rotation, an inward drift and three bands of turbulent knots in the gas.
// The high frequency term never inherits the secular shear of the large eddies.
vec3 gas(float r,float az,float sense,float compress){
  float omega=sense*inversesqrt(max(.32,r*r*r));
  float a=az/TAU;
  float adv=phase*.107;
  float flow=a+adv*sign(sense)*.55+.12*sin(phase*.75)*omega;
  vec2 circle=vec2(cos(flow*TAU),sin(flow*TAU));
  float radius=r+.0027*phase;
  vec4 wave=cells(circle*.011+vec2(radius*.018,.013));
  vec4 knot=cells(vec2(circle.y*.036+adv*sign(sense)*.43+wave.y*.001, radius*.047+wave.z*.002));
  // Material turbulence follows the local orbital tangent. Wrap around
  // azimuth is seamless because the noise texture tiles at integer turns.
  float swirl=.0015*(wave.z-.5)+.00043*(knot.r-.5);
  float line=radius*compress+swirl;
  vec4 a1=cells(vec2(circle.x*.023+circle.y*.014,line*.72));
  vec4 a2=cells(vec2(.074*cos((a+adv*sign(sense)*.39)*TAU)+swirl,line*1.73-.03));
  vec4 a3=cells(vec2(.096*sin((a+adv*sign(sense)*.48)*TAU),line*2.8+.04));
  float spots=pow(sat(.5+.92*(wave.x-.5)+.57*(wave.g-.5)+.26*(knot.g-.5)),3.);
  float fibrils=.47*a1.x+.29*a2.y+.24*a3.z;
  float plasma=.92*(fibrils-.5)+.46*(wave.g-.5)+.14*(knot.z-.5)+.59*(spots-.19);
  return vec3(plasma,spots,fibrils);
}
void main(){
  vec2 pixel=gl_FragCoord.xy;
  vec2 ray=(pixel-origin)/scale;
  vec2 uv0=ray*vec2(230./1586.,-230./992.)+vec2(1094./1586.,500./992.);
  vec2 p=mat2(.979796,-.20,.20,.979796)*ray;
  float r=length(p);
  vec3 sky=vec3(.005,.006,.012);
  vec2 bd=min(uv0,1.-uv0);
  float edgeX=origin.x+scale*(492./230.)-res.x;
  float fadeX=1.-smoothstep(-.20,.18,edgeX/scale);
  float inside=smoothstep(0.,.05,bd.y)*smoothstep(0.,.03,uv0.x);
  inside*=smoothstep(0.,max(.001,.101*fadeX),1.-uv0.x);
  vec3 base=texture(plate,uv0).rgb*inside;
  float intensity=dot(base,vec3(.5,.38,.12));
  float def=flare*.33+pull*.19+.17*stream;
  vec3 outcol=base;
  float wake=gauss((r-blast)/(.14+.06*blast))*flare;
  float angle=atan(p.y,p.x+.000001);
  if(r>.22 && (intensity>.008||r<2.21||abs(p.y)<.67)){
    // The direct image intersects a disk inclined by 17.5°. Its far side
    // runs behind the shadow. The two outer arcs are the lensed images.
    float sini=.302;
    float z=-p.y/sini;
    float rho=length(vec2(p.x,z));
    float plane=smoothstep(1.22,1.54,rho)*(1.-smoothstep(2.02,3.65,rho));
    float cover=(1.-smoothstep(-.08,.16,p.y))*plane;
    float belt=exp2(-square(2.95*p.y))*smoothstep(.69,1.8,abs(p.x));
    float weight=max(cover,belt);
    float az=atan(z,p.x+.00001);
    float R=max(1.09,rho);
    vec3 gasDisk=gas(R,az,1.,.135);
    // Behind the shadow, the upper arc sweeps in the opposite direction.
    float edge=max(.001,r-.972);
    float lensR=1.24+edge*(1.14+.70*abs(p.y));
    vec3 arc=gas(lensR,angle,-1.,.115);
    vec3 f=mix(arc,gasDisk,weight);
    float g=clamp(f.x,-.72,.96);
    float heat=.43+def*.7;
    float strength=smoothstep(.024,.16,intensity);
    float dark=pow(1.-sat(intensity),.6);
    float emissive=1.+heat*g*(.67+.79*dark)+def*.43;
    outcol=base*max(.25,emissive);
    float temp=pow(max(0.,f.z+.22*g),4.)*(.6+.95*f.y);
    float filament=exp2(-square((rho-1.52)*3.6))*weight;
    float corona=exp2(-max(0.,r-1.)*4.)*smoothstep(.978,1.05,r);
    // The bright approaching side and the cooler receding side are already
    // encoded in the reference plate. Add moving scatter and hot filaments.
    vec3 hot=vec3(1.,.49,.19);
    outcol+=hot*(.24+.45*def)*temp*strength*(.34+filament+corona);
    outcol+=hot*(.10+.65*def)*f.y*(corona+filament)*strength;
    outcol+=vec3(.93,.61,.32)*max(g,0.)*strength*strength*.18;
    // A thin light front crosses the orbit on capture. It lights existing
    // material and fades into vacuum, leaving the interior dark.
    float fall=gauss((rho-blast-.4)/.21);
    outcol+=(vec3(1.,.72,.44)*(.58*wake+fall*flare*.22*weight))*smoothstep(.018,.36,intensity);
    float cusp=gauss((r-1.012)/.055)*(1.-cover);
    float pulse=pow(.5+.5*cos(3.*angle-3.6*phase+7.*edge),4.);
    outcol+=hot*cusp*(.12+pulse*(.21+.17*stream))*strength;
  }
  float lum=dot(outcol,vec3(.27,.62,.11));
  vec3 soft=mix(vec3(lum),outcol,.575);
  soft=min(soft,vec3(1.14))*vec3(.902,.898,.91)+vec3(.009,.013,.023)*(1.-sat(lum));
  soft+=vec3(.012,.021,.038)*exp2(-.86*r);
  // The control adjusts only the final grade. The source texture is intact.
  outcol=mix(soft,outcol,mixed);
  float vignette=smoothstep(.6,3.,r);
  outcol*=1.-.12*vignette*(1.-mixed);
  vec2 p0=(pixel-origin)/res.y;
  float glint=grav*(.25*gauss(p0.x/.124)*gauss(p0.y/.002)+.8*gauss(length(p0)/.021)+.16*gauss(length(p0)/.14));
  outcol+=glint*vec3(1.,.82,.64);
  frag=vec4(min(outcol+sky*.21,vec3(1.)),1.);
}
