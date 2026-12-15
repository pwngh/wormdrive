#version 300 es
precision highp float;
uniform vec2 res,origin;
uniform float time,phase,flare,pull,scale,stream,mixed;
out vec2 local;
out vec4 tint;
float hash(float n){return fract(sin(n)*43758.5453);}
const float tau=6.283185307;
void main(){
  float n=float(gl_VertexID/6+1);
  int i=gl_VertexID%6;
  float a=hash(n+.56),b=hash(n+97.2),c=hash(n+11.4),d=hash(n+600.04);
  local=vec2(i==0||i==3||i==5?-1.:1.,i==0||i==1||i==3?-1.:1.);
  float speed=.7+b*.58;
  float r=1.35+pow(c,1.6)*3.5;
  float angle=tau*a-phase*speed*inversesqrt(r*r*r);
  float h=(b-.5)*(.09+.53*d*d)*r;
  float size=(.3+1.1*d*d)*max(.67,min(1.65,res.y/880.));
  float alpha=.15+.62*pow(d,3.);
  float stretch=1.6;
  float inc=.302;
  float brightness=.65+.35*sin(phase*.92+c*80.);
  if(n>1150.){
    // Infall is an accelerating spiral. Each particle has a separate
    // launch phase, orbit tilt, transit time and depth.
    float s=fract(phase*(.135+.09*b)+a);
    r=.69+4.55*(1.-s*s);
    angle=tau*c-s*(.69+1.95*s+.88*s*s)-phase*.27;
    inc=.34+.59*hash(n+9.);
    h=(b-.5)*r*.28;
    alpha=(.013+.34*pull+.52*stream+.76*flare)*smoothstep(0.,.24,s)*(1.-smoothstep(.84,1.,s));
    stretch+=s*(6.5*pull+8.*stream+17.*flare);
    size*=.86;
  }
  vec3 pos=vec3(r*cos(angle),h,r*sin(angle));
  float ci=sqrt(1.-inc*inc);
  vec2 ortho=vec2(pos.x,pos.y*ci-pos.z*inc);
  float depth=pos.z*ci+pos.y*inc;
  float off=length(ortho);
  if(depth<0.) alpha*=smoothstep(1.005,1.105,off);
  if(n>1150.)alpha*=smoothstep(.78,1.05,off);
  vec2 direct=normalize(vec2(sin(angle),cos(angle)*inc)+.0001);
  mat2 bank=mat2(.979796,.2,-.2,.979796);
  vec2 center=origin+scale*(bank*ortho);
  vec2 ds=bank*mat2(direct,vec2(-direct.y,direct.x))*(local*size*vec2(stretch,1.));
  if(n<=1150.)alpha*=.58+.29*flare+.27*stream;
  alpha*=smoothstep(.05,.19,scale/res.y)*smoothstep(0.,.17,center.x/res.x);
  tint=vec4(mix(vec3(1.,.76,.51),vec3(1.,.49,.147),mixed),alpha*brightness);
  if(n>1950.){
    center=vec2(a,b)*res+(c-.5)*(origin-res*.5)*.075;
    ds=local*(.32+1.20*pow(d,4.));
    tint=vec4(.78,.85,1.,(.07+.38*pow(c,4.))*(.84+.16*sin(time*.75+a*100.)));
  }
  gl_Position=vec4((center+ds)*2./res-1.,0.,1.);
}
