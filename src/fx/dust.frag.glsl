#version 300 es
precision highp float;
in vec2 local;
in vec4 tint;
out vec4 color;
void main(){float d=dot(local,local);color=vec4(tint.rgb,tint.a*max(0.,1.-d)*exp2(-1.6*d));}
