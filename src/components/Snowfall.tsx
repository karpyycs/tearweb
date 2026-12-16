import { useEffect, useRef } from "react";
import FluidBackground from "./FluidBackground";

type Grain = {
  x: number;
  y: number;
  s: number;
  speedY: number;
  /** Depth factor: scales the shared wind and fall speed slightly. */
  depth: number;
  style: string;
};

type Flake = {
  x: number;
  y: number;
  size: number;
  speedY: number;
  /** Depth factor: scales the shared wind and fall speed slightly. */
  depth: number;
  alpha: number;
  sprite: number;
  soft: boolean;
  /** 0..1 motion-blur amount for sharp flakes. */
  blurAmt: number;
  /** Soft flakes only: random-looking wander while falling. */
  wanderAmp: number;
  wanderSpeed: number;
  phase: number;
  /** Paired-orbs: partner follows its anchor at this offset. */
  pairDx: number;
  pairDy: number;
  pairAnchor: Flake | null;
  pairPartner: Flake | null;
  /** Collision mass: grows when flakes merge. */
  mass: number;
  /** Current fall velocity (gravity integrates this). */
  vy: number;
  baseSize: number;
  baseSpeed: number;
  targetSize: number;
  /** Temporary gravity-well displacement; decays back to zero. */
  wellOX: number;
  wellOY: number;
};

const rand = (min: number, max: number) => min + Math.random() * (max - min);

/** Gaussian sample (Box-Muller), roughly -1..1 */
function gauss(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Irregular shard sprites for mid flakes (not perfect circles). */
function makeShardSprites(count = 10, size = 24): HTMLCanvasElement[] {
  const sprites: HTMLCanvasElement[] = [];
  for (let s = 0; s < count; s++) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d")!;
    try {
      g.filter = "blur(0.7px)";
    } catch {
      /* sharp is fine */
    }
    const blobs = Math.round(rand(4, 9));
    for (let i = 0; i < blobs; i++) {
      const x = size / 2 + gauss() * size * 0.22;
      const y = size / 2 + gauss() * size * 0.22;
      const r = rand(1, size * 0.16);
      const gray = Math.round(rand(190, 255));
      g.fillStyle = `rgba(${gray},${gray},${gray},${rand(0.25, 0.75)})`;
      g.beginPath();
      g.ellipse(x, y, r * rand(1.2, 2.2), r, rand(0, Math.PI), 0, Math.PI * 2);
      g.fill();
    }
    sprites.push(c);
  }
  return sprites;
}

/** Scale a sprite's alpha channel so its peak hits the target exactly. */
function normalizeAlpha(c: HTMLCanvasElement, target: number): HTMLCanvasElement {
  const g = c.getContext("2d")!;
  const img = g.getImageData(0, 0, c.width, c.height);
  let max = 1;
  for (let i = 3; i < img.data.length; i += 4) {
    if (img.data[i] > max) max = img.data[i];
  }
  const k = (target * 255) / max;
  for (let i = 3; i < img.data.length; i += 4) {
    img.data[i] = Math.min(255, Math.round(img.data[i] * k));
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * High-quality blur: Gaussian-blur on a padded full-resolution canvas
 * (padding stops the filter clipping at sprite edges), then downscale
 * with high-quality smoothing. Blurring small sprites directly bands
 * and leaves visible rims; this does not.
 */
function hqBlur(
  src: HTMLCanvasElement,
  blurPx: number,
  outSize: number,
  targetAlpha = 0,
): HTMLCanvasElement {
  const pad = Math.ceil(blurPx * 3);
  const big = document.createElement("canvas");
  big.width = src.width + pad * 2;
  big.height = src.height + pad * 2;
  const bg = big.getContext("2d")!;
  try {
    bg.filter = `blur(${blurPx}px)`;
  } catch {
    /* fall back to the unblurred, already-soft gradients */
  }
  bg.drawImage(src, pad, pad);

  const out = document.createElement("canvas");
  out.width = outSize;
  out.height = outSize;
  const og = out.getContext("2d")!;
  og.imageSmoothingEnabled = true;
  og.imageSmoothingQuality = "high";
  og.drawImage(big, pad, pad, src.width, src.height, 0, 0, outSize, outSize);
  return targetAlpha > 0 ? normalizeAlpha(out, targetAlpha) : out;
}

/**
 * Blurred near-flake sprites: irregular clusters of soft blobs, heavily
 * blurred. No perfect circles and no radial mask, so overlapping flakes
 * leave no circular outline behind. Blob placement is constrained so
 * alpha is already zero before the sprite edge.
 */
function makeBlurredFlakeSprites(count = 8, size = 256): HTMLCanvasElement[] {
  const sprites: HTMLCanvasElement[] = [];
  for (let s = 0; s < count; s++) {
    const raw = document.createElement("canvas");
    raw.width = size;
    raw.height = size;
    const rg = raw.getContext("2d")!;
    // Shape from noise dots, never gradients: radial gradients band
    // into visible rings on black no matter the falloff curve.
    const dots = Math.round(rand(500, 700));
    for (let i = 0; i < dots; i++) {
      const ox = gauss() * size * 0.12;
      const oy = gauss() * size * 0.12;
      if (Math.abs(ox) > size * 0.34 || Math.abs(oy) > size * 0.34) continue;
      const s = rand(2, 5);
      rg.fillStyle = `rgba(255,255,255,${rand(0.1, 0.3).toFixed(3)})`;
      rg.fillRect(size / 2 + ox, size / 2 + oy, s, s);
    }
    sprites.push(hqBlur(raw, Math.round(size * 0.11), 96, 0.95));
  }
  return sprites;
}

const NOISE =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='300'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

export default function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const density = Math.min(
      2,
      Math.max(0.4, (window.innerWidth * window.innerHeight) / (1280 * 800)),
    );
    // The snowfield is three screens tall, so scrolling moves
    // through it instead of scrolling past a fixed background.
    const WORLD_VH = 3;
    // One seamless 24s loop: every oscillation is a multiple of this.
    const LOOP_W = (Math.PI * 2) / 24000;
    let lastT = performance.now();
    const shards = makeShardSprites();
    const blurredSprites = makeBlurredFlakeSprites();

    let grains: Grain[] = [];
    let flakes: Flake[] = [];
    let midFlakes: Flake[] = [];
    let softSingles: Flake[] = [];
    let frameNo = 0;
    let raf = 0;
    let w = 0;
    let h = 0;
    let smoothScroll = 0;
    let mouseX = -9999;
    let mouseY = -9999;
    // Click gravity wells in world coords (blackhole beats).
    // Direction is scratch-like: each repeat click flips suck/expand
    // and the smoothed dir swings between, never restarting.
    let wells: {
      x: number;
      y: number;
      born: number;
      endsAt: number;
      boost: number;
      dir: number;
      targetDir: number;
      clicked: boolean;
      env: number;
    }[] = [];
    let introTimer: ReturnType<typeof setTimeout> | undefined;

    const makeGrain = (): Grain => {
      const bright = Math.random() < 0.12;
      // Quantized gray/alpha: identical styles sort into runs, so
      // the draw loop sets fillStyle once per run, not per speck.
      const gray = Math.min(
        255,
        Math.round((bright ? rand(205, 255) : rand(115, 210)) / 8) * 8,
      );
      const rawAlpha = bright
        ? rand(0.5, 0.95)
        : 0.08 + Math.pow(Math.random(), 2) * 0.42;
      const alpha = Math.round(rawAlpha * 24) / 24;
      // Cohesive speeds: one shared fall rate, scaled slightly by depth.
      const depth = rand(0.65, 1.15);
      const speedY = 0.34 * depth * rand(0.9, 1.12);
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        s: Math.random() < 0.82 ? 1 : 2,
        speedY,
        depth,
        style: `rgba(${gray},${gray},${gray},${alpha.toFixed(3)})`,
      };
    };

    const makeFlake = (soft: boolean): Flake => {
      const depth = soft ? rand(1.05, 1.3) : rand(0.85, 1.2);
      const size0 = soft ? rand(16, 52) : rand(3, 9);
      const speed0 = (soft ? 1.35 : 0.95) * depth * rand(0.92, 1.08);
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        size: size0,
        speedY: speed0,
        depth,
        alpha: soft ? rand(0.1, 0.22) : rand(0.3, 0.85),
        sprite: Math.floor(Math.random() * (soft ? blurredSprites.length : shards.length)),
        soft,
        blurAmt: rand(0.4, 0.8),
        wanderAmp: soft ? rand(25, 70) : 0,
        // Integer multiples of the loop frequency: wander loops seamlessly.
        wanderSpeed: soft ? LOOP_W * (1 + Math.floor(Math.random() * 3)) : 0,
        phase: Math.random() * Math.PI * 2,
        pairDx: 0,
        pairDy: 0,
        pairAnchor: null,
        pairPartner: null,
        mass: 1,
        vy: speed0 * rand(0.7, 1),
        baseSize: size0,
        baseSpeed: speed0,
        targetSize: size0,
        wellOX: 0,
        wellOY: 0,
      };
    };

    // Resize only the backing store and scale existing positions with
    // the window. Particles are never rebuilt, so resizing cannot
    // teleport or reshuffle the snow.
    const resizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const ow = w;
      const oh = h;
      w = window.innerWidth;
      h = window.innerHeight * WORLD_VH;
      canvas.width = Math.floor(w * dpr);
      // Backing store is only viewport-sized; the tall world is
      // drawn through a translated viewport slice (see frame()).
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (ow > 0 && oh > 0 && (ow !== w || oh !== h)) {
        const sx = w / ow;
        const sy = h / oh;
        for (const g of grains) { g.x *= sx; g.y *= sy; }
        for (const f of flakes) { f.x *= sx; f.y *= sy; }
      }
    };

    const build = () => {
      resizeCanvas();
      smoothScroll = window.scrollY;

      // Snow amount cut by exactly 15% from the previous counts,
      // scaled by WORLD_VH so density per screen stays the same.
      grains = Array.from(
        { length: Math.round(6200 * 0.85 * density * WORLD_VH) },
        makeGrain,
      );
      // Sorted by style so drawing sets fillStyle once per run.
      grains.sort((a, b) => (a.style < b.style ? -1 : a.style > b.style ? 1 : 0));
      // A few big paired orbs (stacked or side by side) among the singles:
      // about 3 pairs per screen height, toned down vs singles.
      const softTotal = Math.round(65 * 0.85 * density * WORLD_VH);
      const pairGroups = 3 * WORLD_VH;
      const softFlakes: Flake[] = Array.from(
        { length: Math.max(0, softTotal - pairGroups * 2) },
        () => makeFlake(true),
      );
      for (let p = 0; p < pairGroups; p++) {
        const anchor = makeFlake(true);
        anchor.size = rand(26, 52);
        anchor.baseSize = anchor.size;
        anchor.targetSize = anchor.size;
        anchor.alpha = rand(0.06, 0.12);
        const partner = makeFlake(true);
        partner.size = anchor.size * rand(0.85, 1.05);
        partner.baseSize = partner.size;
        partner.targetSize = partner.size;
        partner.alpha = rand(0.06, 0.12);
        partner.speedY = anchor.speedY;
        partner.baseSpeed = anchor.baseSpeed;
        partner.vy = anchor.vy;
        partner.depth = anchor.depth;
        partner.wanderAmp = anchor.wanderAmp;
        partner.wanderSpeed = anchor.wanderSpeed;
        partner.phase = anchor.phase;
        const gap = anchor.size * 1.15;
        const vertical = Math.random() < 0.5;
        partner.pairDx = vertical ? 0 : gap;
        partner.pairDy = vertical ? gap : 0;
        partner.pairAnchor = anchor;
        anchor.pairPartner = partner;
        partner.x = anchor.x + partner.pairDx;
        partner.y = anchor.y + partner.pairDy;
        softFlakes.push(anchor, partner);
      }
      flakes = [
        ...Array.from(
          { length: Math.round(430 * 0.85 * density * WORLD_VH) },
          () => makeFlake(false),
        ),
        ...softFlakes,
      ];
      // Collision layers split once here, not every frame.
      midFlakes = flakes.filter((f) => !f.soft);
      softSingles = flakes.filter(
        (f) => f.soft && !f.pairAnchor && !f.pairPartner,
      );
    };

    // Same-layer collisions: only flakes that pass directly over
    // each other (deep overlap) merge, so the combine is barely
    // noticeable. The survivor keeps its own trajectory, gains
    // mass, grows slowly, and falls faster under gravity. The
    // absorbed flake respawns at the top, keeping snow constant.
    const collide = (layer: Flake[], minY: number, maxY: number) => {
      const cell = 56;
      // Numeric cell keys: string keys cost far more than the merges.
      const keyOf = (cx: number, cy: number) => (cx + 1024) * 8192 + (cy + 1024);
      const grid = new Map<number, Flake[]>();
      for (const f of layer) {
        if (f.y < minY || f.y > maxY) continue;
        const key = keyOf(Math.floor(f.x / cell), Math.floor(f.y / cell));
        const arr = grid.get(key);
        if (arr) arr.push(f);
        else grid.set(key, [f]);
      }
      const dead = new Set<Flake>();
      for (const f of layer) {
        if (dead.has(f) || f.y < minY || f.y > maxY) continue;
        const cx = Math.floor(f.x / cell);
        const cy = Math.floor(f.y / cell);
        outer: for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (let gx = cx - 1; gx <= cx + 1; gx++) {
            const arr = grid.get(keyOf(gx, gy));
            if (!arr) continue;
            for (const o of arr) {
              if (o === f || dead.has(o)) continue;
              const dx = o.x - f.x;
              const dy = o.y - f.y;
              // Deep overlap only: centers well inside each other,
              // i.e. one flake passing directly over the other. The
              // absorbed flake is hidden under the survivor at that
              // moment, so removing it is barely noticeable, and the
              // survivor simply continues on its own trajectory.
              const rr = (f.size + o.size) * 0.22;
              if (dx * dx + dy * dy < rr * rr) {
                f.mass += o.mass;
                f.targetSize = Math.min(
                  f.soft ? 64 : 15,
                  Math.sqrt(f.targetSize * f.targetSize + o.targetSize * o.targetSize),
                );
                f.alpha = Math.max(f.alpha, o.alpha);
                dead.add(o);
                o.mass = 1;
                o.size = o.baseSize;
                o.targetSize = o.baseSize;
                o.vy = o.baseSpeed * 0.3;
                o.x = Math.random() * w;
                o.y = -Math.random() * h * 0.25;
                break outer;
              }
            }
          }
        }
      }
    };

    const frame = (t: number) => {
      // Delta-time integration: same speed at 60Hz and 144Hz.
      const step = reduced ? 0 : Math.min(3, Math.max(0, (t - lastT) / 16.667));
      lastT = t;
      // Fixed viewport canvas: only the visible slice is cleared and
      // drawn each frame, so scrolling never repaints a huge layer.
      // The drawing offset eases toward the real scroll position
      // (momentum glide) instead of snapping with the wheel. The
      // trail is short and the frame work is cheap, so it still
      // tracks the wheel closely at full frame rate.
      const viewH = window.innerHeight;
      const maxScroll = Math.max(0, viewH * (WORLD_VH - 1));
      smoothScroll += (window.scrollY - smoothScroll) * (1 - Math.pow(0.86, step));
      if (Math.abs(window.scrollY - smoothScroll) < 0.05) {
        smoothScroll = window.scrollY;
      }
      smoothScroll = Math.min(maxScroll, Math.max(0, smoothScroll));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Transparent: the fluid background canvas shows through.
      ctx.clearRect(0, 0, w, viewH);
      ctx.translate(0, -smoothScroll);

      // One shared wind for the whole screen: always rightward, gusting
      // over time, scaled slightly by each flake's depth.
      const windX = reduced
        ? 0
        : Math.max(
            0.06,
            0.38 + Math.sin(t * LOOP_W) * 0.22 + Math.sin(t * LOOP_W * 2 + 1.3) * 0.1,
          );

      // Cull drawing to the viewport slice of the tall world.
      const viewTop = smoothScroll - 96;
      const viewBottom = smoothScroll + viewH + 96;

      ctx.globalAlpha = 1;

      // Fine grain: thousands of 1-2px specks falling very slowly.
      // Grains are sorted by style at build, so fillStyle is set
      // once per run of identical styles instead of per speck.
      let lastFill = "";
      for (const g of grains) {
        if (!reduced) {
          g.y += g.speedY * step;
          g.x += windX * g.depth * step;
          if (g.y > h + 2) g.y = -2;
          if (g.x > w + 3) g.x = -3;
        }
        if (g.y < viewTop || g.y > viewBottom) continue;
        const x = g.x;
        if (g.style !== lastFill) {
          lastFill = g.style;
          ctx.fillStyle = lastFill;
        }
        ctx.fillRect(x, g.y, g.s, g.s);
      }

      if (!reduced) {
        // Collisions only matter where the eye is, and at 20Hz an
        // overlap (several frames wide) is still caught reliably.
        // Both keep the main thread free for full-rate scrolling.
        frameNo++;
        if (frameNo % 3 === 0) {
          collide(midFlakes, viewTop, viewBottom);
          collide(softSingles, viewTop, viewBottom);
        }
      }

      for (const well of wells) {
        if (!well.clicked && t - well.born > 560) well.targetDir = -1;
        well.dir += (well.targetDir - well.dir) * Math.min(1, 0.14 * step);
        // Envelope chases its target smoothly, so extending or
        // retiring a well never jumps its strength (no snapping).
        const rampIn = Math.min(1, Math.max(0, (t - well.born) / 250));
        const rampOut = Math.min(1, Math.max(0, (well.endsAt - t) / 500));
        const targetEnv = Math.min(rampIn, rampOut);
        well.env += (targetEnv - well.env) * Math.min(1, 0.18 * step);
      }
      wells = wells.filter((w) => w.endsAt > t || w.env > 0.02);

      // Mid shards and near soft flakes
      for (const f of flakes) {
        if (!reduced) {
          if (f.pairAnchor) {
            // Partner holds formation with its anchor (stacked or side by side).
            f.x = f.pairAnchor.x + f.pairDx;
            f.y = f.pairAnchor.y + f.pairDy;
          } else {
            // Gravity: accelerate toward a mass-dependent terminal
            // velocity, so merged heavier flakes fall noticeably faster
            // than every unmerged flake (mass 2 is already ~1.5x).
            // Heavier flakes also lag the wind (more inertia).
            const vTerm =
              f.baseSpeed * Math.min(3.2, 1 + 1.1 * (Math.sqrt(f.mass) - 1));
            f.vy += (vTerm - f.vy) * 0.05 * step;
            f.y += f.vy * step;
            f.x += (windX * f.depth * step) / (0.7 + 0.3 * Math.sqrt(f.mass));
            // Gentle cursor parting: front (soft) flakes deflect a
            // little, mid flakes less. Quadratic falloff keeps the
            // edge smooth, so there is no hard hole or jitter.
            {
              const radius = f.soft ? 150 : 105;
              const dx = f.x - mouseX;
              const dy = f.y - (mouseY + smoothScroll);
              if (dx > -radius && dx < radius && dy > -radius && dy < radius) {
                const d2 = dx * dx + dy * dy;
                if (d2 < radius * radius && d2 > 0.01) {
                  const d = Math.sqrt(d2);
                  const t = 1 - d / radius;
                  const push = t * t * (f.soft ? 1.5 : 0.9) * step;
                  f.x += (dx / d) * push;
                  f.y += (dy / d) * push;
                }
              }
            }
            // Click gravity wells: suck inward with a swirl, then
            // expand back out. Pushes go into a temporary offset
            // that decays back to zero, so snow is never cleared
            // away permanently; it always returns to its own path.
            const wellRelax = Math.exp(-0.03 * step);
            f.wellOX *= wellRelax;
            f.wellOY *= wellRelax;
            let wellPushX = 0;
            let wellPushY = 0;
            for (const well of wells) {
              const env = well.env;
              if (env <= 0.001) continue;
              const radialDir = well.dir;
              const R = 380;
              const dx = well.x - f.x;
              const dy = well.y - f.y;
              if (dx > -R && dx < R && dy > -R && dy < R) {
                const d = Math.sqrt(dx * dx + dy * dy);
                if (d > 0.01 && d < R) {
                  // Deadzone at the exact center: strength fades to
                  // zero there, so flakes near the middle never flip
                  // direction frame-to-frame (teleport jitter).
                  const centerFade = Math.min(1, d / 55);
                  const fall = 1 - d / R;
                  const str = fall * fall * centerFade * env * 0.8 * step * well.boost;
                  const ux = dx / d;
                  const uy = dy / d;
                  wellPushX += (ux * radialDir - uy * 0.25) * str;
                  wellPushY += (uy * radialDir + ux * 0.25) * str;
                }
              }
            }
            // Cap total well motion per frame so stacked clicks in
            // one spot ease instead of launching flakes.
            const wellMag = Math.hypot(wellPushX, wellPushY);
            const wellMax = 0.9 * step;
            if (wellMag > wellMax && wellMag > 0) {
              wellPushX *= wellMax / wellMag;
              wellPushY *= wellMax / wellMag;
            }
            f.wellOX += wellPushX;
            f.wellOY += wellPushY;
            f.size += (f.targetSize - f.size) * 0.035 * step;
            if (f.y > h + 32) {
              f.y = -32;
              f.vy = f.baseSpeed * 0.3;
              f.mass = 1;
              f.size = f.baseSize;
              f.targetSize = f.baseSize;
            }
            if (f.x > w + 32) f.x = -32;
          }
        }
        if (f.y < viewTop || f.y > viewBottom) continue;
        const x = f.x + f.wellOX;
        // Fade in/out at the world top and bottom edges so wraps loop smoothly.
        const fadeY = Math.min(1, Math.max(0, f.y / 36), Math.max(0, (h - f.y) / 36));
        const baseA = f.alpha * fadeY;
        if (f.soft) {
          // Blurred flakes wander randomly as they fall instead of
          // tracking a straight line. Two sine harmonics keep the path
          // irregular; the shared wind still carries them right.
          const wx =
            x +
            Math.sin(t * f.wanderSpeed + f.phase) * f.wanderAmp +
            Math.sin(t * f.wanderSpeed * 2.7 + f.phase * 1.7) * f.wanderAmp * 0.35;
          const fadeX = Math.min(1, Math.max(0, wx / 48), Math.max(0, (w - wx) / 48));
          ctx.globalAlpha = baseA * fadeX;
          ctx.drawImage(blurredSprites[f.sprite], wx - f.size / 2, f.y + f.wellOY - f.size / 2, f.size, f.size);
        } else {
          // Motion smear: fading ghosts trailing behind the sharp flake,
          // count varies per flake (blurAmt). The trail keeps the
          // flake's original direction (base fall speed and wind),
          // even when a merged flake falls much faster: it stretches
          // a little with mass but never turns straight down.
          if (!reduced) {
            const ghosts = Math.round(f.blurAmt * 4);
            const trailScale = Math.min(2, Math.sqrt(f.mass));
            for (let k = ghosts; k >= 1; k--) {
              ctx.globalAlpha = baseA * Math.pow(0.5, k);
              ctx.drawImage(
                shards[f.sprite],
                x - windX * f.depth * 2.4 * trailScale * k - f.size / 2,
                f.y + f.wellOY - f.baseSpeed * 2.4 * trailScale * k - f.size / 2,
                f.size,
                f.size,
              );
            }
          }
          ctx.globalAlpha = baseA;
          ctx.drawImage(shards[f.sprite], x - f.size / 2, f.y + f.wellOY - f.size / 2, f.size, f.size);
        }
      }
      ctx.globalAlpha = 1;
      if (!reduced) raf = requestAnimationFrame(frame);
    };

    build();
    raf = requestAnimationFrame(frame);

    // Intro beat: one click in the top-left right on load, so the
    // fluid pulse and snow gravity well both fire together.
    if (!reduced) {
      introTimer = setTimeout(() => {
        window.dispatchEvent(
          new PointerEvent("pointerdown", { clientX: 90, clientY: 90 }),
        );
      }, 0);
    }

    // Debounced, position-preserving resize: never rebuild particles.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeCanvas, 120);
    };
    window.addEventListener("resize", onResize);
    const onPointerMove = (e: PointerEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
    };
    const onPointerLeave = () => {
      mouseX = -9999;
      mouseY = -9999;
    };
    const onPointerDown = (e: PointerEvent) => {
      const now = performance.now();
      const wy = e.clientY + window.scrollY;
      // Repeat clicks near a live well extend and boost it in place.
      // The phase clock never goes backward, so spam-clicking one
      // spot blends continuously instead of replaying the cycle.
      const existing = wells.find(
        (w) => Math.hypot(w.x - e.clientX, w.y - wy) < 120,
      );
      if (existing) {
        existing.endsAt = now + 1600;
        existing.boost = Math.min(1.15, existing.boost + 0.08);
        existing.x += (e.clientX - existing.x) * 0.3;
        existing.y += (wy - existing.y) * 0.3;
        // Scratch stroke: flip suck/expand, smoothed dir swings over.
        existing.targetDir *= -1;
        existing.clicked = true;
      } else {
        wells.push({
          x: e.clientX,
          y: wy,
          born: now,
          endsAt: now + 1600,
          boost: 1,
          dir: 1,
          targetDir: 1,
          clicked: false,
          env: 0,
        });
        if (wells.length > 6) {
          // Retire the soonest-ending well by fading it out soon
          // instead of dropping it instantly (that snapped flakes).
          let victim = wells[0];
          for (const w of wells) if (w.endsAt < victim.endsAt) victim = w;
          victim.endsAt = Math.min(victim.endsAt, now + 300);
        }
      }
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(introTimer);
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <>
      <FluidBackground />
      <canvas
        ref={ref}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-[0.05]"
        style={{ backgroundImage: NOISE }}
      />
      {/* Tall spacer so the page actually scrolls. The canvas stays
          fixed behind it. Inline height: the class was not generated. */}
      <div aria-hidden="true" style={{ height: "300vh" }} />
    </>
  );
}
