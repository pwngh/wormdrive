/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 * Licensed under the MIT license in LICENSE.
 */

import diskVertex from "./disk.vert.glsl?raw";
import diskFragment from "./disk.frag.glsl?raw";
import dustVertex from "./dust.vert.glsl?raw";
import dustFragment from "./dust.frag.glsl?raw";

type GL = WebGL2RenderingContext;

interface Frame {
  x: number;
  y: number;
  scale: number;
  time: number;
  phase: number;
  mixed: number;
  pull: number;
  stream: number;
  flare: number;
  blast: number;
  grav: number;
}

function program(gl: GL, vertex: string, fragment: string) {
  const handle = gl.createProgram();
  if (!handle) throw new Error("Cannot create WebGL program");
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Cannot create WebGL shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    gl.deleteProgram(handle);
    throw new Error("Cannot link orbit shaders");
  }

  // A null uniform is a no-op in WebGL. The disk and dust use different
  // subsets of the same camera, clock and interaction inputs.
  const location = (key: string) => gl.getUniformLocation(handle, key);
  const res = location("res");
  const origin = location("origin");
  const scale = location("scale");
  const time = location("time");
  const phase = location("phase");
  const mixed = location("mixed");
  const pull = location("pull");
  const stream = location("stream");
  const flare = location("flare");
  const blast = location("blast");
  const grav = location("grav");
  gl.useProgram(handle);
  gl.uniform1i(location("plate"), 0);
  gl.uniform1i(location("field"), 1);

  return (frame: Frame) => {
    gl.useProgram(handle);
    gl.uniform2f(res, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(origin, frame.x, gl.drawingBufferHeight - frame.y);
    gl.uniform1f(scale, frame.scale);
    gl.uniform1f(time, frame.time);
    gl.uniform1f(phase, frame.phase);
    gl.uniform1f(mixed, frame.mixed);
    gl.uniform1f(pull, frame.pull);
    gl.uniform1f(stream, frame.stream);
    gl.uniform1f(flare, frame.flare);
    gl.uniform1f(blast, frame.blast);
    gl.uniform1f(grav, frame.grav);
  };
}

// Tileable, deterministic noise per channel. Rebuilding a lost context must
// reproduce the same gas filaments at the current simulation time.
function noise(): Uint8Array<ArrayBuffer> {
  const pixels = new Uint8Array(512 * 512 * 4);
  let seed = 85573324;
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[i] = seed;
  }
  return pixels;
}

export function createOrbit(canvas: HTMLCanvasElement, plate: HTMLImageElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power",
  });
  if (!gl) return null;
  const disk = program(gl, diskVertex, diskFragment);
  const dust = program(gl, dustVertex, dustFragment);
  const texture = (unit: number) => {
    const handle = gl.createTexture();
    if (!handle) throw new Error("Cannot create WebGL texture");
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, handle);
  };
  texture(gl.TEXTURE0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plate);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);

  texture(gl.TEXTURE1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 512, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  if (gl.getError() !== gl.NO_ERROR) return null;

  return (frame: Frame) => {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    disk(frame);
    gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    dust(frame);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    // Two triangles per particle. 1,150 orbiting, 800 falling, 950 distant.
    gl.drawArrays(gl.TRIANGLES, 0, 6 * 2900);
  };
}
