import { useEffect, useRef } from "react";

/**
 * Interactive ink-fluid background, ported from the blood-lang.org
 * bundle supplied by the user: WebGL2 fragment shader over a 48x48
 * advected velocity/dye field (JS engine; the bundle's WASM engine
 * file was not supplied). Colors adapted from wine-red on #0a0a0a
 * to faint white on #050505, replacing the old background smoke.
 */

const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uScale;
uniform float uTime, uEmerge, uStir;
uniform vec4 uPulses[10];
uniform vec2 uDrop;
uniform sampler2D uNoise, uField;
out vec4 o;

const vec3 BG = vec3(5. / 255.);
const vec3 INK = vec3(44., 44., 49.) / 255.;
const float UNIT = 900.;
const float PULSE = 2.5;

float fbm(vec2 p) {
  return texture(uNoise, p).r * .5
    + texture(uNoise, p * 2.07 + vec2(.31, .67)).g * .3
    + texture(uNoise, p * 4.13 + vec2(.83, .19)).b * .2;
}

void main() {
  vec2 view = uRes / uScale;
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uScale;
  float U = min(view.x, view.y);
  float t = uTime;

  vec4 f = texture(uField, p / view);
  vec2 D = f.zw * U / (1. + length(f.zw) / .11);
  float crest = clamp(length(f.xy) / .28, 0., 1.) * .34;
  vec2 s = p / UNIT;
  vec2 wob = (vec2(texture(uNoise, s * 2.4).r, texture(uNoise, s * 2.4 + .5).g) - .5) * 3.8;

  vec2 pulseDisp = vec2(0.);
  float rawSwell = 0.;
  float dropBloom = 0.;
  for (int i = 0; i < 10; i++) {
    float age = uPulses[i].z;
    if (age < 0. || age >= PULSE) continue;
    float k = age / PULSE;
    vec2 dp = p - uPulses[i].xy;
    float dist = length(dp);
    vec2 dir = dp / max(dist, 1.0);
    float reach = (.015 + .66 * (1. - pow(1. - k, 2.0))) * UNIT;
    float band = (.09 + .18 * k) * UNIT;
    float warpN = (fbm(s * .85 + vec2(float(i) * .19, t * .018)) - .5) * 92.;
    float off = (dist + warpN - reach) / band;
    float w = exp(-off * off) * pow(1. - k, 1.35) * smoothstep(0., .08, k) * uPulses[i].w;
    vec2 tang = vec2(-dir.y, dir.x);
    pulseDisp += (dir * 54.0 + tang * (warpN * 0.24)) * w;
    rawSwell += w;
    float bloomStr = max(0., uPulses[i].w - 0.95);
    if (bloomStr > 0.) {
      float rad = 36. + 175. * (1. - pow(1. - k, 2.4));
      float fringe = (fbm(s * 2.1 + vec2(float(i) * .37, -t * .025)) - .5) * 68.;
      float core = exp(-pow(max(0., dist + fringe) / rad, 2.0));
      dropBloom += core * smoothstep(0., .05, k) * pow(1. - k, 1.45) * bloomStr;
    }
  }
  float swell = 1. - exp(-rawSwell * 1.15);
  float bloom = 1. - exp(-dropBloom * 1.9);

  vec2 sq = (p - D - pulseDisp + wob) / UNIT;

  float a = clamp((texture(uNoise, s * .3 + vec2(.17, .53)).a * .75 + texture(uNoise, s * .7 + vec2(.6, .2)).r * .25 - .25) / .5, 0., 1.);
  float lc = smoothstep(a * .6, a * .6 + .4, uEmerge);
  vec2 flow = vec2(fbm(sq * .45 + vec2(t * .011, 0.)), fbm(sq * .45 + vec2(.5, .9) - vec2(0., t * .009))) - .5;

  vec2 sp = sq * vec2(.3, .16);
  float m = texture(uNoise, sp + flow * .16 + vec2(t * .0009, -t * .0013)).r * .66
    + texture(uNoise, sp * 2.07 + flow * .22 + vec2(.31, .67 - t * .0021)).g * .26
    + texture(uNoise, sp * 4.13 + flow * .2 + vec2(.83, .19)).b * .08;
  vec2 sd = (p - uDrop - vec2(150., 190.)) / vec2(520., 430.);
  m += .08 * exp(-dot(sd, sd));
  float pool = smoothstep(.45, .75, m);
  float body = .8 + .2 * fbm(sq * 1.1 + flow * .4 + vec2(0., t * .004));
  float silt = .035 + .085 * smoothstep(.35, .8, fbm(sq * .35 + flow * .6 + vec2(-t * .003, t * .002)));
  // Lowkey at rest: ambient plumes are only faint wisps here.
  // Stirring and clicking raise density below and build it up.
  float dens = (pool * body * .38 + silt * .5) * pow(lc, .7);

  vec2 rd = p - uDrop;
  float near = exp(-dot(rd, rd) / (.11 * UNIT * UNIT));
  float stir = clamp(length(D + pulseDisp * .5) / (.025 * U), 0., 1.);

  dens *= .3 + .5 * near + .5 * stir + crest * .6 + .3 * uStir * near + .9 * swell;
  dens = clamp(dens * .7 + crest * .05 + bloom * .58, 0., 1.);
  vec3 col = mix(BG, INK, dens);
  col += vec3(17., 17., 20.) / 255. * swell * smoothstep(.05, .48, dens);
  col += vec3(42., 42., 47.) / 255. * bloom * (.35 + .65 * smoothstep(.08, .62, dens));

  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  col += (ign - .5) / 255. * smoothstep(0., .04, dens);
  o = vec4(col, 1.);
}`;

// Field tuning from the bundle (T in the source).
const TUNE = {
  gain: 0.08,
  couple: 9,
  radius: 0.1,
  visc: 9,
  drag: 2.2,
  relax: 0.5,
  kick: 0.16,
  reach: 0.18,
  press: 0.5,
};
const GRID = 48;
const FIELD_LEN = GRID * GRID * 4;
const MAX_PULSES = 10;
const MAX_PRESSES = 4;
const PULSE_LIFE = 2.5;
const EMERGE_DELAY = 0.4;
const EMERGE_TIME = 8;
const MAX_PIXELS = 600000;

/** Value-noise RGBA texture data (bundle: le(128, 8)). */
function makeNoiseData(size = 128, cells = 8): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  let seed = 2654435769;
  const rnd = () => {
    seed = (seed + 1831565813) | 0;
    let e = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    e ^= e + Math.imul(e ^ (e >>> 7), 61 | e);
    return ((e ^ (e >>> 14)) >>> 0) / 4294967296;
  };
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let ch = 0; ch < 4; ch++) {
    const lat = Array.from({ length: cells * cells }, rnd);
    const at = (x: number, y: number) => lat[((y % cells) * cells + (x % cells)) % (cells * cells)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cx = (x / size) * cells;
        const cy = (y / size) * cells;
        const ix = Math.floor(cx);
        const iy = Math.floor(cy);
        const fx = fade(cx - ix);
        const fy = fade(cy - iy);
        const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * fx;
        const bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * fx;
        data[(y * size + x) * 4 + ch] = Math.round((top + (bot - top) * fy) * 255);
      }
    }
  }
  return data;
}

/**
 * JS fluid field engine, ported from the bundle's fallback (M()):
 * semi-Lagrangian advection on a 48x48 grid, viscosity blend,
 * drag/relax decay, pointer-segment forcing, radial presses.
 * Channels: xy velocity, zw carried displacement ("dye").
 */
function createField() {
  const state = new Float32Array(FIELD_LEN);
  const prev = new Float32Array(FIELD_LEN);
  const presses = new Float32Array(MAX_PRESSES * 4);
  const sampleOut = [0, 0, 0, 0];
  const scratch = [0, 0, 0, 0];
  const neighbour = [0, 0, 0, 0];

  const sample = (fx: number, fy: number, out: number[]) => {
    fx = Math.min(Math.max(fx, 0), GRID - 1);
    fy = Math.min(Math.max(fy, 0), GRID - 1);
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const ox = Math.min(ix + 1, GRID - 1);
    const oy = Math.min(iy + 1, GRID - 1);
    const tx = fx - ix;
    const ty = fy - iy;
    const i00 = (iy * GRID + ix) * 4;
    const i10 = (iy * GRID + ox) * 4;
    const i01 = (oy * GRID + ix) * 4;
    const i11 = (oy * GRID + ox) * 4;
    for (let c = 0; c < 4; c++) {
      const top = prev[i00 + c] + (prev[i10 + c] - prev[i00 + c]) * tx;
      const bot = prev[i01 + c] + (prev[i11 + c] - prev[i01 + c]) * tx;
      out[c] = top + (bot - top) * ty;
    }
  };

  const step = (
    dt: number,
    size: [number, number],
    segment: number[],
    force: number[],
    pressCount: number,
  ) => {
    prev.set(state);
    const [w, h] = size;
    const minDim = Math.min(w, h);
    const cellX = w / GRID;
    const cellY = h / GRID;
    const viscBlend = 1 - Math.exp(-dt * TUNE.visc);
    const dragK = Math.exp(-dt * TUNE.drag);
    const relaxK = Math.exp(-dt * TUNE.relax);
    const segVx = segment[2] - segment[0];
    const segVy = segment[3] - segment[1];
    const segLen2 = Math.max(segVx * segVx + segVy * segVy, 1e-4);
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const;

    for (let gy = 0; gy < GRID; gy++) {
      for (let gx = 0; gx < GRID; gx++) {
        const idx = (gy * GRID + gx) * 4;
        const px = (gx + 0.5) * cellX;
        const py = (gy + 0.5) * cellY;
        const backX = gx - (prev[idx] * minDim) / cellX * dt;
        const backY = gy - (prev[idx + 1] * minDim) / cellY * dt;
        sample(backX, backY, sampleOut);
        neighbour[0] = neighbour[1] = neighbour[2] = neighbour[3] = 0;
        for (const [dx, dy] of dirs) {
          sample(backX + dx, backY + dy, scratch);
          for (let c = 0; c < 4; c++) neighbour[c] += scratch[c] * 0.25;
        }
        let vx = (sampleOut[0] + (neighbour[0] - sampleOut[0]) * viscBlend) * dragK;
        let vy = (sampleOut[1] + (neighbour[1] - sampleOut[1]) * viscBlend) * dragK;
        const dz = sampleOut[2] + (neighbour[2] - sampleOut[2]) * viscBlend * 0.5;
        const dw = sampleOut[3] + (neighbour[3] - sampleOut[3]) * viscBlend * 0.5;
        if (force[3] > 0) {
          const ex = px - segment[0];
          const ey = py - segment[1];
          const t = Math.min(Math.max((ex * segVx + ey * segVy) / segLen2, 0), 1);
          const rx = (ex - segVx * t) / minDim;
          const ry = (ey - segVy * t) / minDim;
          const a = Math.exp(-(rx * rx + ry * ry) / (force[2] * force[2])) * force[3];
          vx += (force[0] - vx) * a;
          vy += (force[1] - vy) * a;
        }
        for (let p = 0; p < pressCount; p++) {
          const pi = p * 4;
          const rx = (px - presses[pi]) / minDim;
          const ry = (py - presses[pi + 1]) / minDim;
          const dist = Math.hypot(rx, ry);
          const o = dist / presses[pi + 2];
          const s = (o * Math.exp(-o * o) * 2.33 * presses[pi + 3]) / Math.max(dist, 1e-4);
          vx += rx * s;
          vy += ry * s;
        }
        state[idx] = vx;
        state[idx + 1] = vy;
        state[idx + 2] = (dz + vx * dt) * relaxK;
        state[idx + 3] = (dw + vy * dt) * relaxK;
      }
    }
  };

  return { state, presses, step };
}

/** Static faint fallback for browsers without WebGL2. */
function paintFallback(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  canvas.width = w;
  canvas.height = h;
  ctx.fillStyle = "#050505";
  ctx.fillRect(0, 0, w, h);
  const blobs: [number, number, number, number][] = [
    [0.3, 0.35, 520, 0.05],
    [0.65, 0.25, 430, 0.04],
    [0.5, 0.7, 620, 0.035],
    [0.82, 0.6, 380, 0.045],
    [0.15, 0.8, 460, 0.03],
  ];
  for (const [fx, fy, r, a] of blobs) {
    const g = ctx.createRadialGradient(fx * w, fy * h, 0, fx * w, fy * h, r);
    g.addColorStop(0, `rgba(230,230,235,${a})`);
    g.addColorStop(1, "rgba(230,230,235,0)");
    ctx.fillStyle = g;
    ctx.fillRect(fx * w - r, fy * h - r, r * 2, r * 2);
  }
}

export default function FluidBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    }) as WebGL2RenderingContext | null;

    const fallback = () => {
      paintFallback(canvas);
      const onResize = () => paintFallback(canvas);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    };
    if (!gl) return fallback();

    let program: WebGLProgram;
    try {
      program = gl.createProgram()!;
      const compile = (type: number, src: string) => {
        const sh = gl.createShader(type)!;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(sh) ?? "fluid shader");
        }
        gl.attachShader(program, sh);
        gl.deleteShader(sh);
      };
      compile(gl.VERTEX_SHADER, VERT);
      compile(gl.FRAGMENT_SHADER, FRAG);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) ?? "fluid link");
      }
    } catch {
      return fallback();
    }
    gl.useProgram(program);
    const loc = (name: string) => gl.getUniformLocation(program, name);
    const uRes = loc("uRes");
    const uScale = loc("uScale");
    const uTime = loc("uTime");
    const uEmerge = loc("uEmerge");
    const uStir = loc("uStir");
    const uDrop = loc("uDrop");
    const uPulses = loc("uPulses[0]");

    const makeTex = (unit: number) => {
      const tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    };
    const noiseTex = makeTex(0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA8, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      makeNoiseData(128, 8),
    );
    const fieldTex = makeTex(1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, GRID, GRID);

    const field = createField();
    const uploadField = () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fieldTex);
      gl.texSubImage2D(
        gl.TEXTURE_2D, 0, 0, 0, GRID, GRID, gl.RGBA, gl.FLOAT, field.state,
      );
    };
    uploadField();
    gl.uniform1i(loc("uNoise"), 0);
    gl.uniform1i(loc("uField"), 1);

    let cssW = 1;
    let cssH = 1;
    let scale = 1;
    let drop: [number, number] = [0, 0];
    const resize = () => {
      cssW = Math.max(1, canvas.clientWidth);
      cssH = Math.max(1, canvas.clientHeight);
      scale = Math.min(
        Math.min(window.devicePixelRatio || 1, 1.5) * 0.5,
        Math.sqrt(MAX_PIXELS / (cssW * cssH)),
      );
      const bw = Math.round(cssW * scale);
      const bh = Math.round(cssH * scale);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      // No hero drop element on this page: use the bundle fallback spot.
      drop = [cssW / 2, cssH * 0.32];
    };

    const pointer = { tx: 0, ty: 0, live: false, fresh: false, presence: 0 };
    const smoothed = { x: 0, y: 0, vx: 0, vy: 0 };
    const pulses = Array.from({ length: MAX_PULSES }, () => ({
      x: 0,
      y: 0,
      at: -99,
      strength: 0,
    }));
    const presses: { x: number; y: number; at: number; rate: number }[] = [];
    let simTime = 0;
    let stirAmount = 0;
    const pulseData = new Float32Array(MAX_PULSES * 4);

    const addPulse = (x: number, y: number, strength: number, pressMult: number) => {
      // Repeat clicks near a live pulse boost it in place instead
      // of restarting its wave, so spam-clicking blends smoothly.
      const nearby = pulses.find(
        (p) =>
          simTime - p.at < PULSE_LIFE &&
          Math.hypot(p.x - x, p.y - y) < 120,
      );
      if (nearby) {
        nearby.strength = Math.min(1.7, nearby.strength + 0.25);
      } else {
        // Reuse an expired slot, else the oldest pulse, so live
        // waves are not cut off when clicking many spots fast.
        let slot = pulses.findIndex((p) => simTime - p.at >= PULSE_LIFE);
        if (slot < 0) {
          slot = 0;
          for (let i = 1; i < pulses.length; i++) {
            if (pulses[i].at < pulses[slot].at) slot = i;
          }
        }
        pulses[slot] = { x, y, at: simTime, strength };
      }
      presses.push({
        x,
        y,
        at: simTime,
        rate: (TUNE.kick * pressMult * Math.PI) / (2 * TUNE.press),
      });
      if (presses.length > MAX_PRESSES) presses.shift();
    };

    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      if (!pointer.live) {
        pointer.live = true;
        pointer.fresh = true;
      }
    };
    const onDown = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      // Keep the smoothed pointer continuous when already moving:
      // snapping it to the click made the fluid jump.
      if (!pointer.live) pointer.fresh = true;
      pointer.live = true;
      // Strength above 0.95 engages the shader's bloom term.
      addPulse(e.clientX, e.clientY, 1.25, 1.55);
    };
    const onLeave = () => {
      pointer.live = false;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);

    const stepField = (dt: number) => {
      pointer.presence +=
        ((pointer.live ? 1 : 0) - pointer.presence) * (1 - Math.exp(-dt * 2.5));
      const minDim = Math.min(cssW, cssH);
      if (pointer.fresh) {
        smoothed.x = pointer.tx;
        smoothed.y = pointer.ty;
        smoothed.vx = 0;
        smoothed.vy = 0;
        pointer.fresh = false;
      }
      const k = 1 - Math.exp(-dt / 0.06);
      const safeDt = Math.max(dt, 1e-4);
      smoothed.vx += ((pointer.tx - smoothed.x) / safeDt / minDim - smoothed.vx) * k;
      smoothed.vy += ((pointer.ty - smoothed.y) / safeDt / minDim - smoothed.vy) * k;
      const speed = Math.hypot(smoothed.vx, smoothed.vy);
      const cap = Math.min(1, 3 / Math.max(speed, 1e-6));
      const segment = [smoothed.x, smoothed.y, pointer.tx, pointer.ty];
      smoothed.x = pointer.tx;
      smoothed.y = pointer.ty;
      const force = [
        smoothed.vx * cap * TUNE.gain,
        smoothed.vy * cap * TUNE.gain,
        TUNE.radius,
        pointer.presence * (1 - Math.exp(-dt * TUNE.couple)),
      ];
      while (presses.length > 0 && simTime - presses[0].at > TUNE.press) {
        presses.shift();
      }
      presses.forEach((p, i) => {
        field.presses.set(
          [
            p.x,
            p.y,
            TUNE.reach,
            p.rate * Math.sin((Math.PI * (simTime - p.at)) / TUNE.press) * dt,
          ],
          i * 4,
        );
      });
      field.step(dt, [cssW, cssH], segment, force, presses.length);
      uploadField();
      return force[3];
    };

    const draw = () => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uScale, scale);
      gl.uniform1f(uTime, simTime);
      const e = reduced
        ? 1
        : Math.min(Math.max((simTime - EMERGE_DELAY) / EMERGE_TIME, 0), 1);
      gl.uniform1f(uEmerge, 1 - Math.pow(1 - e, 2.4));
      gl.uniform1f(uStir, stirAmount);
      gl.uniform2f(uDrop, drop[0], drop[1]);
      for (let i = 0; i < MAX_PULSES; i++) {
        const p = pulses[i];
        const age = p.at < 0 ? -1 : simTime - p.at;
        const active = age >= 0 && age < PULSE_LIFE;
        pulseData[i * 4] = p.x;
        pulseData[i * 4 + 1] = p.y;
        pulseData[i * 4 + 2] = active ? age : -1;
        pulseData[i * 4 + 3] = active ? p.strength : 0;
      }
      gl.uniform4fv(uPulses, pulseData);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    resize();
    if (reduced) {
      simTime = 40;
      draw();
      const onResize = () => {
        resize();
        draw();
      };
      window.addEventListener("resize", onResize);
      return () => {
        window.removeEventListener("resize", onResize);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onDown);
        document.documentElement.removeEventListener("pointerleave", onLeave);
        gl.deleteTexture(noiseTex);
        gl.deleteTexture(fieldTex);
        gl.deleteProgram(program);
      };
    }

    let raf = 0;
    let lastT = performance.now();
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(Math.max((t - lastT) / 1000, 0), 0.1);
      lastT = t;
      if (dt > 0) {
        simTime += dt;
        stirAmount = stepField(Math.min(dt, 0.05));
      }
      draw();
    };
    raf = requestAnimationFrame(frame);
    const onResize = () => resize();
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      gl.deleteTexture(noiseTex);
      gl.deleteTexture(fieldTex);
      gl.deleteProgram(program);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full"
    />
  );
}
