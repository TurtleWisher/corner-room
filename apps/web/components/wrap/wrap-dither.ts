/*
 * The Wrap's carnival light (owner, 2026-11-28, D-WRAP-01; each listener's own, 2026-12-19,
 * D-WRAP-03): one WebGL canvas behind the story. It draws the card's light pattern (tent rays, a
 * spiral, stage beams, winding trails, lanterns, record rings, fireworks or waves; `WrapScene` in
 * lib/wrap-style-view.ts, whose `sceneLight` is the same maths for pictures and video), bent by the
 * listener's own 24 hours, then dithers it into four brand tones of one world, cell by cell (an
 * 8 x 8 ordered Bayer dither, or interleaved-gradient grain). Every cell is exactly one tone of one
 * card: a change of card flips cells from one scene to the next by their own threshold, so worlds
 * never blend (brand D1). The light leans toward the pointer. One pixel is drawn per cell and the
 * browser enlarges them, so even a full screen is a small picture. Plain WebGL, no three.js.
 *
 * Moves only while the page is visible and motion is allowed; "STILL" and reduced motion draw one
 * frame. Without WebGL the CSS backdrop under it (wrap.css) stays.
 */

import { PATTERNS, type WrapScene } from "@/lib/wrap-style-view";
import { hexToRgb } from "@/lib/wrap-view";

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAGMENT = `
precision highp float;
#define TAU 6.28318530718
uniform vec2 uRes;
uniform float uAspect;
uniform float uTime;
uniform float uStyle;
uniform vec2 uPointer;
uniform float uMix;
uniform sampler2D uHoursA; uniform sampler2D uHoursB;
uniform float uPatA; uniform float uPatB;
uniform vec2 uOriginA; uniform vec2 uOriginB;
uniform vec4 uShapeA; uniform vec4 uShapeB;
uniform vec3 uA0; uniform vec3 uA1; uniform vec3 uA2; uniform vec3 uA3;
uniform vec3 uB0; uniform vec3 uB1; uniform vec3 uB2; uniform vec3 uB3;

float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }
float grain(vec2 c) { return fract(52.9829189 * fract(dot(c, vec2(0.06711056, 0.00583715)))); }
float hash(float x) { return fract(sin(x * 12.9898) * 43758.5453); }

float rays(vec2 uv, float t) {
  vec2 d = uv - uPointer;
  float pool = exp(-dot(d, d) * 2.6);
  vec2 c = uv - vec2(0.5, 1.05);
  float ray = 0.5 + 0.5 * cos(atan(c.y, c.x) * 14.0 + t * 0.25);
  float fall = max(0.0, 1.0 - length(c) * 0.85);
  float swirl = 0.5 + 0.5 * sin(uv.x * 5.0 + sin(uv.y * 4.0 + t * 0.4) * 1.6 + t * 0.3);
  return clamp(pool * 0.78 + ray * fall * 0.28 + swirl * 0.14 - 0.08, 0.0, 1.0);
}

float hourTexel(sampler2D h, float i) { return texture2D(h, vec2((mod(i, 24.0) + 0.5) / 24.0, 0.5)).r; }
float hourAt(sampler2D h, float at) {
  float x = fract(at) * 24.0;
  float lo = floor(x);
  return mix(hourTexel(h, lo), hourTexel(h, lo + 1.0), smoothstep(0.0, 1.0, x - lo));
}

// shape: arms, twist, direction, phase. The same fields as sceneLight in lib/wrap-style-view.ts.
float scene(float pat, sampler2D h, vec2 origin, vec4 shape, vec2 uv, float t) {
  if (pat < 0.5) return rays(uv, t);
  vec2 p = vec2((uv.x - origin.x) * uAspect, uv.y - origin.y);
  float r = length(p);
  float a = atan(p.y, p.x);
  float hh = hourAt(h, a / TAU + 0.25);
  float reach = 0.45 + 0.55 * hh;
  float env = 1.0 - smoothstep(reach * 0.5, reach * 1.7, r);
  vec2 pd = vec2((uv.x - uPointer.x) * uAspect, uv.y - uPointer.y);
  float pool = exp(-dot(pd, pd) * 3.2);
  float arms = shape.x, twist = shape.y, dir = shape.z, phase = shape.w;
  float f = 0.0;
  if (pat < 1.5) {
    float s = 0.5 + 0.5 * cos(a * arms + dir * (r * twist * 6.0 - t * 0.7));
    f = s * s * (0.35 + 0.65 * env);
  } else if (pat < 2.5) {
    for (int i = 0; i < 5; i++) {
      float k = float(i);
      float ang = sin(t * 0.35 + phase + k * 1.9) * 0.55;
      vec2 d = vec2(sin(ang), -cos(ang));
      vec2 q = vec2((uv.x - (0.08 + 0.21 * k)) * uAspect, uv.y - 1.08);
      float along = dot(q, d);
      float across = (q.x * d.y - q.y * d.x) / (0.018 + 0.11 * max(0.0, along));
      f += step(0.0, along) * exp(-across * across) * max(0.0, 1.0 - 0.55 * along) * (0.5 + 0.5 * hourAt(h, k / 5.0));
    }
  } else if (pat < 3.5) {
    vec2 q = p * 2.2;
    float w = sin(q.x * 1.7 + sin(q.y * 1.9 + t * 0.22 + phase) * 1.4) + sin(q.y * 2.1 + sin(q.x * 1.6 - t * 0.18) * 1.6);
    float l = abs(fract(w * twist * 0.55) - 0.5) * 2.0;
    f = l * l * l * (0.6 + 0.55 * hh) + 0.12 * (w * 0.25 + 0.5);
  } else if (pat < 4.5) {
    float n = arms + 3.0;
    float gy = p.y * n;
    float row = floor(gy);
    float gx = p.x * n + 0.5 * mod(row, 2.0) + t * 0.12 * dir;
    float id = floor(gx);
    vec2 c = vec2(gx - id, gy - row) - 0.5;
    float hs = hash(id * 1.31 + row * 7.77 + phase);
    float tw = 0.5 + 0.5 * sin(t * (0.5 + hs) + hs * TAU);
    f = exp(-dot(c, c) * 14.0) * (0.3 + 0.7 * tw) * (0.55 + 0.45 * hh) * 1.15;
  } else if (pat < 5.5) {
    float s = 0.5 + 0.5 * cos(r * (16.0 + twist * 4.0) - t * 0.9 * dir + hh * 5.0);
    f = s * s * (0.3 + 0.7 * env);
  } else if (pat < 6.5) {
    for (int i = 0; i < 6; i++) {
      float k = float(i);
      float at = t * 0.11 + k / 6.0 + phase * 0.1;
      float life = fract(at);
      float n = floor(at);
      vec2 q = vec2((uv.x - (0.12 + 0.76 * hash(n * 1.7 + k * 3.1 + 0.3))) * uAspect, uv.y - (0.1 + 0.55 * hash(n * 2.3 + k * 5.7 + 0.9)));
      float len = length(q);
      float ang = atan(q.y, q.x);
      float d = len - (0.04 + life * 0.42 * (0.6 + 0.6 * hourAt(h, ang / TAU + 0.25)));
      float spoke = 0.5 + 0.5 * cos(ang * arms * 2.0);
      f += exp(-(d * d) / (0.0014 + 0.007 * life)) * (0.25 + 0.75 * spoke * spoke) * sqrt(1.0 - life) * 1.35;
      f += exp(-len * 9.0) * (1.0 - life) * (1.0 - life) * (1.0 - life);
      if (d < 0.0) f += spoke * spoke * spoke * exp(d * 9.0) * (1.0 - life) * 0.55;
    }
  } else {
    for (int i = 0; i < 6; i++) {
      float k = float(i);
      float y = 0.22 + 0.15 * k + sin(uv.x * uAspect * (2.0 + k * 0.7) + t * (0.35 + 0.09 * k) * dir + phase + k) * (0.02 + 0.05 * hourAt(h, uv.x * 0.9 + k * 0.04));
      float d = uv.y - y;
      if (d > 0.0) f = 0.1 + 0.02 * k + exp(-d * 13.0) * 0.75;
    }
  }
  return clamp(f * 0.82 + pool * 0.32 - 0.03, 0.0, 1.0);
}

vec3 tone(float v, float th, vec3 c0, vec3 c1, vec3 c2, vec3 c3) {
  float s = clamp(v, 0.0, 0.9999) * 3.0;
  float b = floor(s);
  float i = min(3.0, b + step(th, s - b));
  if (i < 0.5) return c0;
  if (i < 1.5) return c1;
  if (i < 2.5) return c2;
  return c3;
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 uv = vec2((cell.x + 0.5) / uRes.x, 1.0 - (cell.y + 0.5) / uRes.y);
  float th = uStyle < 0.5 ? bayer8(cell) : grain(cell);
  // The change of card sweeps up from the bottom, each cell flipping on its own threshold.
  float sweep = clamp(uMix * 1.6 - (1.0 - uv.y) * 0.6, 0.0, 1.0);
  vec3 col = sweep > th
    ? tone(scene(uPatA, uHoursA, uOriginA, uShapeA, uv, uTime), th, uA0, uA1, uA2, uA3)
    : tone(scene(uPatB, uHoursB, uOriginB, uShapeB, uv, uTime), th, uB0, uB1, uB2, uB3);
  gl_FragColor = vec4(col, 1.0);
}`;

export type DitherOptions = { cell: number; style: "BAYER" | "GRAIN"; speed: number };

export type WrapDitherScene = {
  setScene(scene: WrapScene): void;
  setOptions(o: DitherOptions): void;
  pointer(x: number, y: number): void;
  destroy(): void;
};

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
  return sh;
}

const rgb = (hex: string): [number, number, number] => hexToRgb(hex).map((n) => n / 255) as [number, number, number];
const SWEEP_MS = 900;

/** Starts the light on `canvas`, or null where WebGL can't draw it. */
export function createWrapDither(canvas: HTMLCanvasElement, scene: WrapScene, initial: DitherOptions): WrapDitherScene | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  let program: WebGLProgram | null;
  try {
    program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  } catch {
    return null;
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = (n: string) => gl!.getUniformLocation(program!, n);
  const aPos = gl.getAttribLocation(program, "aPos");
  const u = {
    res: loc("uRes"),
    aspect: loc("uAspect"),
    time: loc("uTime"),
    style: loc("uStyle"),
    pointer: loc("uPointer"),
    mix: loc("uMix"),
    a: [loc("uA0"), loc("uA1"), loc("uA2"), loc("uA3")],
    b: [loc("uB0"), loc("uB1"), loc("uB2"), loc("uB3")],
    hours: [loc("uHoursA"), loc("uHoursB")],
    pat: [loc("uPatA"), loc("uPatB")],
    origin: [loc("uOriginA"), loc("uOriginB")],
    shape: [loc("uShapeA"), loc("uShapeB")],
  };

  // The 24 hours of each scene as a 24 x 1 picture, read by the shader as a ring.
  const textures = [gl.createTexture(), gl.createTexture()];
  const loadHours = (slot: 0 | 1, sc: WrapScene) => {
    if (!gl) return;
    gl.activeTexture(slot === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, textures[slot]);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const bytes = new Uint8Array(24);
    for (let i = 0; i < 24; i++) bytes[i] = Math.round(Math.max(0, Math.min(1, sc.hours[i] ?? 0)) * 255);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 24, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };

  let options = initial;
  let current: WrapScene = scene;
  let previous: WrapScene = scene;
  loadHours(0, scene);
  loadHours(1, scene);
  let sweepFrom = -Infinity;
  let pointerAt: [number, number] = [0.82, 0.18];
  let pointerTo: [number, number] = [0.82, 0.18];
  let raf = 0;
  let lost = false;
  let time = 0;
  let last = performance.now();

  const resize = () => {
    // One pixel per cell: the page enlarges them (image-rendering: pixelated in wrap.css).
    const w = Math.max(1, Math.round(canvas.clientWidth / Math.max(1, options.cell)));
    const h = Math.max(1, Math.round(canvas.clientHeight / Math.max(1, options.cell)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const draw = (now: number) => {
    if (!gl || !program || lost) return;
    const sweep = Math.min(1, (now - sweepFrom) / SWEEP_MS);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform1f(u.time, time);
    gl.uniform1f(u.aspect, canvas.width / canvas.height);
    gl.uniform1f(u.style, options.style === "GRAIN" ? 1 : 0);
    gl.uniform2f(u.pointer, pointerAt[0], pointerAt[1]);
    gl.uniform1f(u.mix, sweep);
    [current, previous].forEach((sc, k) => {
      const g = gl!;
      g.uniform1i(u.hours[k], k);
      g.uniform1f(u.pat[k], PATTERNS.indexOf(sc.pattern));
      g.uniform2f(u.origin[k], sc.origin[0], sc.origin[1]);
      g.uniform4f(u.shape[k], sc.arms, sc.twist, sc.dir, sc.phase);
      sc.tones.forEach((hex, i) => g.uniform3f((k === 0 ? u.a : u.b)[i], ...rgb(hex)));
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const sweeping = (now: number) => now - sweepFrom < SWEEP_MS;
  const near = () => Math.abs(pointerAt[0] - pointerTo[0]) + Math.abs(pointerAt[1] - pointerTo[1]) < 0.002;

  const frame = (now: number) => {
    raf = 0;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt * options.speed;
    // The light follows the pointer softly.
    const k = 1 - Math.exp(-dt * 3);
    pointerAt = [pointerAt[0] + (pointerTo[0] - pointerAt[0]) * k, pointerAt[1] + (pointerTo[1] - pointerAt[1]) * k];
    draw(now);
    if (!document.hidden && (options.speed > 0 || sweeping(now) || !near())) raf = requestAnimationFrame(frame);
  };
  const kick = () => {
    if (!raf && !lost) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  };

  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    canvas.dataset.lost = "1";
  };
  const onVisible = () => kick();
  const ro = new ResizeObserver(() => {
    resize();
    kick();
  });
  ro.observe(canvas);
  canvas.addEventListener("webglcontextlost", onLost);
  document.addEventListener("visibilitychange", onVisible);
  resize();
  kick();

  return {
    setScene(next) {
      if (next === current) return;
      previous = current;
      current = next;
      loadHours(1, previous);
      loadHours(0, current);
      // Reduced motion (speed 0) still changes cards, at once.
      sweepFrom = options.speed > 0 ? performance.now() : -Infinity;
      kick();
    },
    setOptions(o) {
      options = o;
      resize();
      kick();
    },
    pointer(x, y) {
      // Still means still: the light only answers the pointer while the backdrop may move.
      if (options.speed <= 0) return;
      pointerTo = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
      kick();
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      document.removeEventListener("visibilitychange", onVisible);
      if (gl && !lost) {
        gl.deleteBuffer(buffer);
        textures.forEach((x) => gl!.deleteTexture(x));
        gl.deleteProgram(program);
      }
    },
  };
}
