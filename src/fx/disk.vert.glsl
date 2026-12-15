#version 300 es
precision highp float;
void main(){
  vec2 u=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(u*2.-1.,0.,1.);
}
