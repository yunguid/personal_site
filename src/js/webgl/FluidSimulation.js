import { Program, clearShaderCache } from './Program.js';
import {
  createFBO,
  createDoubleFBO,
  disposeFBO,
  disposeDoubleFBO,
  getRenderFormats,
  isFramebufferComplete,
} from './Framebuffer.js';
import { CONFIG } from './config.js';

// Import shaders as raw text
import vertexShader from '../../shaders/vertex.glsl?raw';
import advectionShader from '../../shaders/advection.frag?raw';
import curlShader from '../../shaders/curl.frag?raw';
import vorticityShader from '../../shaders/vorticity.frag?raw';
import divergenceShader from '../../shaders/divergence.frag?raw';
import jacobiShader from '../../shaders/jacobi.frag?raw';
import gradientSubtractShader from '../../shaders/gradient-subtract.frag?raw';
import splatShader from '../../shaders/splat.frag?raw';
import displayShader from '../../shaders/display.frag?raw';

// Dissipation and injection constants are tuned for 60Hz; scaling by dt keeps
// speed, brightness, and decay identical across any display refresh rate.
const REFERENCE_RATE = 60;
const REFERENCE_SIM_WIDTH = 340;
const MAX_DT = 1 / 30;
const SEED_DT = 1 / 45;
const STALL_MS = 250;
const MIN_FRAME_MS = 1000 / 60 - 3;

// Ignore minor height-only resizes (e.g. mobile iOS Safari address bar toggle)
// while still responding to real window resizes and orientation changes.
const MOBILE_RESIZE_HEIGHT_THRESHOLD = 120;

const PAUSE_STORAGE_KEY = 'yngFluidPaused';
const TOGGLE_EVENT_NAME = 'yng:fluid-toggle';
const STATE_EVENT_NAME = 'yng:fluid-state';

// Bidirectional adaptive quality ladder with bounded longest edges so Retina,
// ultrawide, and 4K displays never waste fill-rate, plus hysteresis recovery so
// transient spikes or iOS Low Power Mode never permanently lock low quality.
const QUALITY_LADDER = [
  {
    pressureIterations: CONFIG.PRESSURE_ITERATIONS,
    simDownsample: CONFIG.TEXTURE_DOWNSAMPLE,
    dyeDownsample: CONFIG.DYE_DOWNSAMPLE,
    simMaxEdge: CONFIG.SIM_MAX_EDGE,
    dyeMaxEdge: CONFIG.DYE_MAX_EDGE,
    minFrameMs: MIN_FRAME_MS,
  },
  {
    pressureIterations: 10,
    simDownsample: CONFIG.TEXTURE_DOWNSAMPLE,
    dyeDownsample: CONFIG.DYE_DOWNSAMPLE + 1,
    simMaxEdge: 208,
    dyeMaxEdge: 448,
    minFrameMs: MIN_FRAME_MS,
  },
  {
    pressureIterations: 8,
    simDownsample: CONFIG.TEXTURE_DOWNSAMPLE + 1,
    dyeDownsample: CONFIG.DYE_DOWNSAMPLE + 1,
    simMaxEdge: 168,
    dyeMaxEdge: 360,
    minFrameMs: MIN_FRAME_MS,
  },
  {
    pressureIterations: 6,
    simDownsample: CONFIG.TEXTURE_DOWNSAMPLE + 1,
    dyeDownsample: CONFIG.DYE_DOWNSAMPLE + 2,
    simMaxEdge: 128,
    dyeMaxEdge: 288,
    minFrameMs: 1000 / 30 - 2,
  },
];

const SLOW_FRAME_HEADROOM_MS = 14;
const FAST_FRAME_HEADROOM_MS = 5;
const SLOW_FRAMES_TO_STEP_DOWN = 75;
const FAST_FRAMES_TO_STEP_UP = 240;
const RECOVERY_REGRESS_WINDOW_MS = 10000;
const RECOVERY_STABLE_WINDOW_MS = 15000;
const MAX_RECOVERY_BACKOFF = 4;
const WARMUP_FRAMES = 90;

const POINTER_REENTRY_GAP_MS = 180;
const POINTER_MAX_STEP = 0.032;

let canvas = null;
let gl = null;
let formats = null;
let velocity = null;
let density = null;
let divergence = null;
let pressure = null;
let programs = {};
let blit = null;
let controller = null;

let simWidth = 0;
let simHeight = 0;
let dyeWidth = 0;
let dyeHeight = 0;
let lastWindowWidth = 0;
let lastWindowHeight = 0;

let gpuVendor = '';
let gpuRenderer = '';
let gpuMaxTextureSize = 0;
let emaFrameMs = 0;

let hasEmitterPrev = false;
let prevE1X = 0.5;
let prevE1Y = 0.5;
let prevE2X = 0.5;
let prevE2Y = 0.5;

let running = false;
let ready = false;
let contextLost = false;
// Tri-state override: null follows prefers-reduced-motion, true = paused, false = running.
let manualOverride = null;
let listenersAttached = false;
let toggleListenerAttached = false;
let resizePending = false;
let rafId = 0;
let compileRafId = 0;
let revealRafId = 0;
let initToken = 0;

let simTime = 0;
let lastTime = 0;
let lastRenderedAt = 0;
let qualityLevel = 0;
let slowFrames = 0;
let fastFrames = 0;
let warmupFrames = WARMUP_FRAMES;
let recoveryBackoff = 1;
let lastStepUpAt = 0;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const pointer = {
  hasPrev: false,
  moved: false,
  isTouch: false,
  x: 0.5,
  y: 0.5,
  prevX: 0.5,
  prevY: 0.5,
  dx: 0,
  dy: 0,
  lastMoveAt: 0,
};

function readStoredOverride() {
  try {
    const stored = window.sessionStorage.getItem(PAUSE_STORAGE_KEY);
    if (stored === '1' || stored === 'true') return true;
    if (stored === '0' || stored === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function writeStoredOverride(override) {
  try {
    if (override === true) {
      window.sessionStorage.setItem(PAUSE_STORAGE_KEY, '1');
    } else if (override === false) {
      window.sessionStorage.setItem(PAUSE_STORAGE_KEY, '0');
    } else {
      window.sessionStorage.removeItem(PAUSE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in private or sandboxed browsing modes.
  }
}

function queryGpuInfo(context) {
  let vendor = '';
  let renderer = '';
  let maxTextureSize = 0;
  try {
    const debugInfo = context.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      vendor = String(context.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) || '');
      renderer = String(context.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '');
    }
    if (!vendor) vendor = String(context.getParameter(context.VENDOR) || '');
    if (!renderer) renderer = String(context.getParameter(context.RENDERER) || '');
    maxTextureSize = Number(context.getParameter(context.MAX_TEXTURE_SIZE)) || 0;
  } catch {
    // Ignore restricted WebGL parameter reads.
  }
  return { vendor, renderer, maxTextureSize };
}

function getEffectivePaused() {
  return manualOverride !== null ? manualOverride : reducedMotion.matches;
}

function getStats() {
  return {
    active: Boolean(ready && running && !contextLost),
    paused: getEffectivePaused(),
    reducedMotion: reducedMotion.matches,
    qualityTier: qualityLevel,
    avgFps: emaFrameMs > 0 ? Math.round((1000 / emaFrameMs) * 10) / 10 : 0,
    simWidth,
    simHeight,
    dyeWidth,
    dyeHeight,
    renderer: gpuRenderer,
    vendor: gpuVendor,
    maxTextureSize: gpuMaxTextureSize,
    webgl2: true,
  };
}

function emitState(forcePaused = null) {
  const paused = typeof forcePaused === 'boolean' ? forcePaused : getEffectivePaused();
  document.documentElement.dataset.fluidPaused = paused ? 'true' : 'false';
  window.dispatchEvent(new CustomEvent(STATE_EVENT_NAME, {
    detail: {
      paused,
      reducedMotion: reducedMotion.matches,
    },
  }));
}

function resetPointer() {
  pointer.hasPrev = false;
  pointer.moved = false;
  pointer.dx = 0;
  pointer.dy = 0;
}

function createBlit(context) {
  const vao = context.createVertexArray();
  context.bindVertexArray(vao);

  const vertexBuffer = context.createBuffer();
  context.bindBuffer(context.ARRAY_BUFFER, vertexBuffer);
  context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), context.STATIC_DRAW);
  context.enableVertexAttribArray(0);
  context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);

  const elementBuffer = context.createBuffer();
  context.bindBuffer(context.ELEMENT_ARRAY_BUFFER, elementBuffer);
  context.bufferData(context.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), context.STATIC_DRAW);

  // Keep the sole fullscreen quad VAO bound for this dedicated context to avoid
  // ~40 redundant bindVertexArray calls per frame.
  let bound = true;

  return {
    draw(destination) {
      if (!bound) {
        context.bindVertexArray(vao);
        bound = true;
      }
      if (destination) {
        context.viewport(0, 0, destination.width, destination.height);
        context.bindFramebuffer(context.FRAMEBUFFER, destination.fbo);
      } else {
        context.viewport(0, 0, canvas.width, canvas.height);
        context.bindFramebuffer(context.FRAMEBUFFER, null);
      }
      context.drawElements(context.TRIANGLES, 6, context.UNSIGNED_SHORT, 0);
    },
    dispose() {
      context.bindVertexArray(null);
      bound = false;
      context.deleteBuffer(vertexBuffer);
      context.deleteBuffer(elementBuffer);
      context.deleteVertexArray(vao);
    },
  };
}

function disposeTargets() {
  if (!gl) return;
  disposeDoubleFBO(gl, velocity);
  disposeDoubleFBO(gl, density);
  disposeDoubleFBO(gl, pressure);
  disposeFBO(gl, divergence);
  velocity = null;
  density = null;
  pressure = null;
  divergence = null;
  simWidth = 0;
  simHeight = 0;
  dyeWidth = 0;
  dyeHeight = 0;
}

function disposePrograms() {
  for (const program of Object.values(programs)) {
    program?.dispose?.();
  }
  programs = {};
}

// Bilinear re-projection of a field onto a new grid: advection with dt = 0
// samples the source at vUv while uDissipation scales X/Y velocity components
// independently when the grid resolution or aspect ratio changes.
function copyField(src, dst, gainX = 1, gainY = 1) {
  const p = programs.advection;
  p.bind();
  gl.uniform1f(p.uniforms.dt, 0);
  gl.uniform2f(p.uniforms.uDissipation, gainX, gainY);
  gl.uniform2f(p.uniforms.uTexelSize, 1 / src.width, 1 / src.height);
  gl.uniform1i(p.uniforms.uVelocity, 0);
  gl.uniform1i(p.uniforms.uSource, 0);
  src.attach(0);
  blit.draw(dst);
}

function computeBoundedSize(width, height, downsample, maxEdge) {
  let gw = Math.max(2, width >> downsample);
  let gh = Math.max(2, height >> downsample);
  const longest = gw > gh ? gw : gh;
  if (longest > maxEdge) {
    const scale = maxEdge / longest;
    gw = Math.max(2, Math.round(gw * scale));
    gh = Math.max(2, Math.round(gh * scale));
  }
  return [gw, gh];
}

function applySize() {
  const width = Math.max(1, Math.round(canvas.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.round(canvas.clientHeight || window.innerHeight));
  if (lastWindowWidth === 0) {
    lastWindowWidth = Math.max(1, Math.round(window.innerWidth));
    lastWindowHeight = Math.max(1, Math.round(window.innerHeight));
  }

  const quality = QUALITY_LADDER[qualityLevel];
  const [sw, sh] = computeBoundedSize(width, height, quality.simDownsample, quality.simMaxEdge);
  const [dw, dh] = computeBoundedSize(width, height, quality.dyeDownsample, quality.dyeMaxEdge);

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  if (velocity && sw === simWidth && sh === simHeight && dw === dyeWidth && dh === dyeHeight) {
    return;
  }

  const old = velocity ? { velocity, density, pressure, divergence, simWidth, simHeight } : null;
  const gainX = old ? sw / old.simWidth : 1;
  const gainY = old ? sh / old.simHeight : 1;

  simWidth = sw;
  simHeight = sh;
  dyeWidth = dw;
  dyeHeight = dh;

  velocity = createDoubleFBO(gl, sw, sh, formats.vector);
  density = createDoubleFBO(gl, dw, dh, formats.scalar);
  pressure = createDoubleFBO(gl, sw, sh, formats.scalar);
  divergence = createFBO(gl, sw, sh, formats.scalar);

  if (old) {
    copyField(old.velocity.read, velocity.write, gainX, gainY);
    velocity.swap();
    copyField(old.density.read, density.write, 1, 1);
    density.swap();
    copyField(old.pressure.read, pressure.write, 1, 1);
    pressure.swap();
    disposeDoubleFBO(gl, old.velocity);
    disposeDoubleFBO(gl, old.density);
    disposeDoubleFBO(gl, old.pressure);
    disposeFBO(gl, old.divergence);
  }
}

function splatPair(
  x1, y1, px1, py1, dx1, dy1, amount1, radius1,
  x2, y2, px2, py2, dx2, dy2, amount2, radius2
) {
  const p = programs.splat;
  const u = p.uniforms;
  const aspect = canvas.width / Math.max(1, canvas.height);

  p.bind();
  gl.uniform1i(u.uTarget, 0);
  gl.uniform1f(u.uAspectRatio, aspect);
  gl.uniform2f(u.uPoint, x1, y1);
  gl.uniform2f(u.uPrevPoint, px1, py1);
  gl.uniform1f(u.uRadius, radius1);
  gl.uniform2f(u.uPoint2, x2, y2);
  gl.uniform2f(u.uPrevPoint2, px2, py2);
  gl.uniform1f(u.uRadius2, radius2);

  gl.uniform1f(u.uMaxDensity, 0.0);
  gl.uniform3f(u.uColor, dx1, dy1, 0.0);
  gl.uniform3f(u.uColor2, dx2, dy2, 0.0);
  velocity.read.attach(0);
  blit.draw(velocity.write);
  velocity.swap();

  gl.uniform1f(u.uMaxDensity, CONFIG.MAX_DENSITY);
  gl.uniform3f(u.uColor, amount1, 0.0, 0.0);
  gl.uniform3f(u.uColor2, amount2, 0.0, 0.0);
  density.read.attach(0);
  blit.draw(density.write);
  density.swap();
}

function splatCapsule(x, y, prevX, prevY, dx, dy, amount, radius) {
  const p = programs.splat;
  const u = p.uniforms;
  const aspect = canvas.width / Math.max(1, canvas.height);

  p.bind();
  gl.uniform1i(u.uTarget, 0);
  gl.uniform1f(u.uAspectRatio, aspect);
  gl.uniform2f(u.uPoint, x, y);
  gl.uniform2f(u.uPrevPoint, prevX, prevY);
  gl.uniform1f(u.uRadius, radius);
  gl.uniform1f(u.uRadius2, 0.0);

  gl.uniform1f(u.uMaxDensity, 0.0);
  gl.uniform3f(u.uColor, dx, dy, 0.0);
  velocity.read.attach(0);
  blit.draw(velocity.write);
  velocity.swap();

  if (amount > 0) {
    gl.uniform1f(u.uMaxDensity, CONFIG.MAX_DENSITY);
    gl.uniform3f(u.uColor, amount, 0.0, 0.0);
    density.read.attach(0);
    blit.draw(density.write);
    density.swap();
  }
}

function applyPointerWake(dt) {
  if (!pointer.moved || getEffectivePaused()) return;

  const aspect = canvas.width / Math.max(1, canvas.height);
  const aspectX = aspect >= 1 ? aspect : 1;
  const aspectY = aspect >= 1 ? 1 : 1 / Math.max(aspect, 0.001);
  const rawDist = Math.hypot(pointer.dx * aspectX, pointer.dy * aspectY);

  if (rawDist > 0.0004) {
    // Soft tanh clamping keeps cursor wakes silky and bounded on rapid flicks.
    const dampRatio = (Math.tanh(rawDist / POINTER_MAX_STEP) * POINTER_MAX_STEP) / rawDist;
    const du = pointer.dx * dampRatio;
    const dv = pointer.dy * dampRatio;
    const touchGain = pointer.isTouch ? 0.58 : 1.0;
    const velGain = (CONFIG.POINTER_FORCE * touchGain) / Math.max(dt, 1 / 120);

    // Isotropic UV velocity scaling across portrait, desktop, and ultrawide.
    const vx = du * simWidth * velGain;
    const vy = dv * simHeight * velGain;
    const dye = Math.min(0.24, rawDist * 5.4 * CONFIG.POINTER_DYE * touchGain);

    splatCapsule(
      pointer.x,
      pointer.y,
      pointer.prevX,
      pointer.prevY,
      vx,
      vy,
      dye,
      CONFIG.POINTER_SPLAT_RADIUS
    );
  }

  pointer.prevX = pointer.x;
  pointer.prevY = pointer.y;
  pointer.dx = 0;
  pointer.dy = 0;
  pointer.moved = false;
}

function step(dt, includePointer = true, pressureIterationsOverride = 0, useVorticity = true) {
  simTime += dt;
  const rateScale = dt * REFERENCE_RATE;
  const texelX = 1 / simWidth;
  const texelY = 1 / simHeight;

  // Isotropic UV force scaling: dx scales with simWidth, dy scales with simHeight.
  const forceX = CONFIG.SPLAT_FORCE * (simWidth / REFERENCE_SIM_WIDTH);
  const forceY = CONFIG.SPLAT_FORCE * (simHeight / REFERENCE_SIM_WIDTH);

  // Batch both counter-flowing ambient currents into a single velocity pass +
  // single dye pass using continuous capsules centered around mid-canvas with
  // tangential offset so currents curl smoothly past each other from frame 0
  // (no head-on stagnation wall, no top ceiling seam, natural portrait balance).
  const phase = simTime * 0.54;
  const x1 = 0.54 + Math.sin(phase * 0.86 + 0.85) * 0.24;
  const y1 = 0.55 + Math.cos(phase * 0.68 + 0.45) * 0.13;
  const x2 = 0.46 + Math.cos(phase * 0.98 + 2.45) * 0.24;
  const y2 = 0.43 + Math.sin(phase * 0.76 - 0.75) * 0.13;

  const px1 = hasEmitterPrev ? prevE1X : x1;
  const py1 = hasEmitterPrev ? prevE1Y : y1;
  const px2 = hasEmitterPrev ? prevE2X : x2;
  const py2 = hasEmitterPrev ? prevE2Y : y2;
  prevE1X = x1;
  prevE1Y = y1;
  prevE2X = x2;
  prevE2Y = y2;
  hasEmitterPrev = true;

  // Softly ramp force over the first 0.25s of seed so initial plumes roll smoothly
  // without sharp impulse wavefronts.
  const startupRamp = simTime < 0.25 ? 0.45 + 0.55 * (simTime / 0.25) : 1.0;

  splatPair(
    x1,
    y1,
    px1,
    py1,
    Math.cos(phase * 1.35 + 2.95) * forceX * startupRamp * dt,
    Math.sin(phase * 1.25 + 3.25) * forceY * startupRamp * dt,
    0.155 * rateScale,
    CONFIG.SPLAT_RADIUS,
    x2,
    y2,
    px2,
    py2,
    Math.cos(phase * 1.45 - 0.15) * forceX * 0.88 * startupRamp * dt,
    Math.sin(phase * 1.35 + 0.15) * forceY * 0.88 * startupRamp * dt,
    0.135 * rateScale,
    CONFIG.SPLAT_RADIUS * 1.2
  );

  if (includePointer) {
    applyPointerWake(dt);
  }

  if (useVorticity) {
    // Vorticity confinement preserves delicate wisps against numerical diffusion.
    // Reuses the scalar divergence FBO as a scratch curl target before divergence.
    const curlP = programs.curl;
    curlP.bind();
    gl.uniform2f(curlP.uniforms.uTexelSize, texelX, texelY);
    gl.uniform1i(curlP.uniforms.uVelocity, 0);
    velocity.read.attach(0);
    blit.draw(divergence);

    const vortP = programs.vorticity;
    vortP.bind();
    gl.uniform2f(vortP.uniforms.uTexelSize, texelX, texelY);
    gl.uniform1i(vortP.uniforms.uVelocity, 0);
    gl.uniform1i(vortP.uniforms.uCurl, 1);
    gl.uniform1f(vortP.uniforms.uCurlStrength, CONFIG.CURL);
    gl.uniform1f(vortP.uniforms.dt, dt);
    velocity.read.attach(0);
    divergence.attach(1);
    blit.draw(velocity.write);
    velocity.swap();
  }

  // Divergence with reflective viewport boundaries
  const divP = programs.divergence;
  divP.bind();
  gl.uniform2f(divP.uniforms.uTexelSize, texelX, texelY);
  gl.uniform1i(divP.uniforms.uVelocity, 0);
  velocity.read.attach(0);
  blit.draw(divergence);

  // Pressure solve (Jacobi, warm-started from the previous frame)
  const jacP = programs.jacobi;
  jacP.bind();
  gl.uniform2f(jacP.uniforms.uTexelSize, texelX, texelY);
  gl.uniform1i(jacP.uniforms.uDivergence, 0);
  gl.uniform1i(jacP.uniforms.uPressure, 1);
  divergence.attach(0);
  const iterations = pressureIterationsOverride || QUALITY_LADDER[qualityLevel].pressureIterations;
  for (let i = 0; i < iterations; i++) {
    pressure.read.attach(1);
    blit.draw(pressure.write);
    pressure.swap();
  }

  // Gradient subtract projects velocity to a divergence-free field before advecting
  const gradP = programs.gradientSubtract;
  gradP.bind();
  gl.uniform2f(gradP.uniforms.uTexelSize, texelX, texelY);
  gl.uniform1i(gradP.uniforms.uPressure, 0);
  gl.uniform1i(gradP.uniforms.uVelocity, 1);
  pressure.read.attach(0);
  velocity.read.attach(1);
  blit.draw(velocity.write);
  velocity.swap();

  // Advect dye first along the strictly divergence-free velocity field, then self-advect velocity
  const advP = programs.advection;
  advP.bind();
  gl.uniform1f(advP.uniforms.dt, dt);
  gl.uniform2f(advP.uniforms.uTexelSize, texelX, texelY);
  const densityDecay = Math.pow(CONFIG.DENSITY_DISSIPATION, rateScale);
  gl.uniform2f(advP.uniforms.uDissipation, densityDecay, densityDecay);
  gl.uniform1i(advP.uniforms.uVelocity, 0);
  gl.uniform1i(advP.uniforms.uSource, 1);
  velocity.read.attach(0);
  density.read.attach(1);
  blit.draw(density.write);
  density.swap();

  const velocityDecay = Math.pow(CONFIG.VELOCITY_DISSIPATION, rateScale);
  gl.uniform2f(advP.uniforms.uDissipation, velocityDecay, velocityDecay);
  gl.uniform1i(advP.uniforms.uSource, 0);
  velocity.read.attach(0);
  blit.draw(velocity.write);
  velocity.swap();
}

function render() {
  if (!programs.display || !density || !blit) return;
  const dispP = programs.display;
  dispP.bind();
  gl.uniform1i(dispP.uniforms.uTexture, 0);
  gl.uniform2f(dispP.uniforms.uTexelSize, 1 / dyeWidth, 1 / dyeHeight);
  density.read.attach(0);
  blit.draw(null);
}

function seed(seconds = CONFIG.SEED_SECONDS) {
  if (!velocity || !density) return;
  const steps = Math.max(1, Math.round(seconds / SEED_DT));
  const fullIterations = QUALITY_LADDER[qualityLevel].pressureIterations;
  const earlyIterations = Math.min(8, fullIterations);
  const refineStart = Math.max(0, steps - 6);
  const curlStart = Math.floor(steps * 0.55);

  for (let i = 0; i < steps; i++) {
    step(SEED_DT, false, i < refineStart ? earlyIterations : fullIterations, i >= curlStart);
  }
}

function stepDown(now) {
  if (qualityLevel >= QUALITY_LADDER.length - 1) return;
  if (lastStepUpAt > 0 && now - lastStepUpAt < RECOVERY_REGRESS_WINDOW_MS) {
    recoveryBackoff = Math.min(MAX_RECOVERY_BACKOFF, recoveryBackoff * 2);
  }
  qualityLevel++;
  slowFrames = 0;
  fastFrames = 0;
  warmupFrames = WARMUP_FRAMES;
  applySize();
}

function stepUp(now) {
  if (qualityLevel <= 0) return;
  qualityLevel--;
  slowFrames = 0;
  fastFrames = 0;
  lastStepUpAt = now;
  warmupFrames = WARMUP_FRAMES;
  applySize();
}

function update(t) {
  rafId = 0;
  if (!running) return;

  const quality = QUALITY_LADDER[qualityLevel];
  const hasPrev = lastRenderedAt > 0;
  const sincePrev = hasPrev ? t - lastRenderedAt : quality.minFrameMs;
  if (hasPrev && sincePrev < quality.minFrameMs) {
    rafId = requestAnimationFrame(update);
    return;
  }

  if (resizePending) {
    resizePending = false;
    applySize();
  }

  // Clamped, stall-aware timestep: background tabs and long tasks resume cleanly
  // instead of creating a catch-up burst.
  let dt = (t - lastTime) / 1000;
  const stalled = !(dt > 0) || dt * 1000 > STALL_MS;
  if (stalled) dt = 1 / REFERENCE_RATE;
  else if (dt > MAX_DT) dt = MAX_DT;
  lastTime = t;
  lastRenderedAt = t;

  if (hasPrev && !stalled && sincePrev > 0 && sincePrev <= STALL_MS) {
    emaFrameMs = emaFrameMs === 0 ? sincePrev : emaFrameMs * 0.9 + sincePrev * 0.1;
  }

  step(dt, true, 0);
  render();

  if (warmupFrames > 0) {
    warmupFrames--;
  } else if (!stalled) {
    if (sincePrev > quality.minFrameMs + SLOW_FRAME_HEADROOM_MS) {
      fastFrames = 0;
      if (++slowFrames >= SLOW_FRAMES_TO_STEP_DOWN) {
        stepDown(t);
      }
    } else {
      if (slowFrames > 0) {
        slowFrames = Math.max(0, slowFrames - 2);
      }
      if (qualityLevel > 0 && slowFrames === 0 && sincePrev <= quality.minFrameMs + FAST_FRAME_HEADROOM_MS) {
        const needed = FAST_FRAMES_TO_STEP_UP * recoveryBackoff;
        if (++fastFrames >= needed) {
          stepUp(t);
        }
      } else if (qualityLevel === 0 && recoveryBackoff > 1 && lastStepUpAt > 0 && t - lastStepUpAt > RECOVERY_STABLE_WINDOW_MS) {
        recoveryBackoff = 1;
      }
    }
  }

  rafId = requestAnimationFrame(update);
}

function shouldRun() {
  return (
    ready
    && !contextLost
    && document.visibilityState !== 'hidden'
    && !getEffectivePaused()
  );
}

function syncRunning() {
  const next = shouldRun();
  if (next === running) return;
  running = next;

  if (!running) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    resetPointer();
    return;
  }

  lastTime = performance.now();
  lastRenderedAt = 0;
  slowFrames = 0;
  fastFrames = 0;
  warmupFrames = WARMUP_FRAMES;
  resizePending = true;
  rafId = requestAnimationFrame(update);
}

function onPageHide() {
  if (running) {
    running = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    resetPointer();
  }
}

function onPageShow() {
  syncRunning();
}

function onReducedMotionChange() {
  if (manualOverride === null) {
    syncRunning();
    if (!running && ready && !contextLost) {
      render();
    }
  }
  emitState();
}

function onResize() {
  const nextW = Math.max(1, Math.round(window.innerWidth));
  const nextH = Math.max(1, Math.round(window.innerHeight));

  if (
    lastWindowWidth > 0
    && nextW === lastWindowWidth
    && Math.abs(nextH - lastWindowHeight) < MOBILE_RESIZE_HEIGHT_THRESHOLD
  ) {
    return;
  }

  lastWindowWidth = nextW;
  lastWindowHeight = nextH;
  resizePending = true;

  if (!running && ready && !contextLost) {
    resizePending = false;
    applySize();
    render();
  }
}

function onPointerDown(event) {
  if (!running || getEffectivePaused()) return;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const u = Math.min(1, Math.max(0, event.clientX / w));
  const v = 1 - Math.min(1, Math.max(0, event.clientY / h));
  pointer.x = u;
  pointer.y = v;
  pointer.prevX = u;
  pointer.prevY = v;
  pointer.dx = 0;
  pointer.dy = 0;
  pointer.hasPrev = true;
  pointer.isTouch = event.pointerType === 'touch';
  pointer.lastMoveAt = performance.now();
}

function onPointerMove(event) {
  if (!running || getEffectivePaused()) return;
  if (event.pointerType !== 'mouse' && event.pointerType !== 'pen' && event.pointerType !== 'touch') {
    return;
  }

  const now = performance.now();
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const u = Math.min(1, Math.max(0, event.clientX / w));
  const v = 1 - Math.min(1, Math.max(0, event.clientY / h));

  if (!pointer.hasPrev || now - pointer.lastMoveAt > POINTER_REENTRY_GAP_MS) {
    pointer.x = u;
    pointer.y = v;
    pointer.prevX = u;
    pointer.prevY = v;
    pointer.dx = 0;
    pointer.dy = 0;
    pointer.hasPrev = true;
    pointer.isTouch = event.pointerType === 'touch';
    pointer.lastMoveAt = now;
    return;
  }

  const du = u - pointer.x;
  const dv = v - pointer.y;
  const dist = Math.hypot(du, dv);

  if (dist > 0.35) {
    pointer.x = u;
    pointer.y = v;
    pointer.prevX = u;
    pointer.prevY = v;
    pointer.dx = 0;
    pointer.dy = 0;
    pointer.lastMoveAt = now;
    return;
  }

  if (dist >= 0.0004) {
    if (!pointer.moved) {
      pointer.prevX = pointer.x;
      pointer.prevY = pointer.y;
    }
    pointer.x = u;
    pointer.y = v;
    pointer.dx += du;
    pointer.dy += dv;
    pointer.moved = true;
    pointer.isTouch = event.pointerType === 'touch';
    pointer.lastMoveAt = now;
  }
}

function onPointerUp(event) {
  if (event.pointerType === 'touch') {
    resetPointer();
  }
}

function onToggleEvent(event) {
  if (!controller) return;
  const requested = event?.detail?.paused;
  if (typeof requested === 'boolean') {
    if (requested) controller.pause();
    else controller.resume();
  } else {
    controller.toggle();
  }
}

function onContextLost(event) {
  event.preventDefault();
  contextLost = true;
  ready = false;
  syncRunning();
}

function onContextRestored() {
  if (!gl) return;
  clearShaderCache(gl);
  disposePrograms();
  blit = null;
  velocity = null;
  density = null;
  pressure = null;
  divergence = null;
  simWidth = 0;
  simHeight = 0;
  dyeWidth = 0;
  dyeHeight = 0;
  simTime = 0;
  hasEmitterPrev = false;

  formats = getRenderFormats(gl);
  if (!formats) {
    fatalFallback('float render targets unavailable');
    return;
  }
  contextLost = false;
  blit = createBlit(gl);
  initializePrograms(true, initToken);
}

function attachToggleListener() {
  if (toggleListenerAttached) return;
  toggleListenerAttached = true;
  window.addEventListener(TOGGLE_EVENT_NAME, onToggleEvent);
}

function detachToggleListener() {
  if (!toggleListenerAttached) return;
  toggleListenerAttached = false;
  window.removeEventListener(TOGGLE_EVENT_NAME, onToggleEvent);
}

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', syncRunning);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  reducedMotion.addEventListener?.('change', onReducedMotionChange);
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('pointercancel', resetPointer, { passive: true });
  document.documentElement.addEventListener('pointerleave', resetPointer, { passive: true });
  window.addEventListener('blur', resetPointer, { passive: true });
}

function detachListeners() {
  if (!listenersAttached) return;
  listenersAttached = false;
  window.removeEventListener('resize', onResize);
  document.removeEventListener('visibilitychange', syncRunning);
  window.removeEventListener('pagehide', onPageHide);
  window.removeEventListener('pageshow', onPageShow);
  reducedMotion.removeEventListener?.('change', onReducedMotionChange);
  canvas?.removeEventListener('webglcontextlost', onContextLost);
  canvas?.removeEventListener('webglcontextrestored', onContextRestored);

  window.removeEventListener('pointerdown', onPointerDown);
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', resetPointer);
  document.documentElement.removeEventListener('pointerleave', resetPointer);
  window.removeEventListener('blur', resetPointer);
}

function cancelScheduledFrames() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (compileRafId) {
    cancelAnimationFrame(compileRafId);
    compileRafId = 0;
  }
  if (revealRafId) {
    cancelAnimationFrame(revealRafId);
    revealRafId = 0;
  }
}

function fatalFallback(reason) {
  console.warn('Fluid background disabled:', reason);
  initToken++;
  ready = false;
  running = false;
  cancelScheduledFrames();
  detachListeners();
  detachToggleListener();
  disposeTargets();
  disposePrograms();
  blit?.dispose?.();
  blit = null;
  if (gl) {
    clearShaderCache(gl);
    gl = null;
  }
  if (canvas) {
    canvas.classList.remove('is-ready');
    canvas.hidden = true;
  }
  controller = null;
  window.__yngFluid = null;
  document.documentElement.classList.add('no-fluid');
  emitState(true);
}

function destroy() {
  initToken++;
  ready = false;
  running = false;
  contextLost = false;
  cancelScheduledFrames();
  detachListeners();
  detachToggleListener();
  resetPointer();
  disposeTargets();
  disposePrograms();
  blit?.dispose?.();
  blit = null;
  if (gl) {
    clearShaderCache(gl);
    gl = null;
  }
  if (canvas) {
    canvas.classList.remove('is-ready');
    canvas = null;
  }
  formats = null;
  controller = null;
  manualOverride = null;
  lastWindowWidth = 0;
  lastWindowHeight = 0;
  gpuVendor = '';
  gpuRenderer = '';
  gpuMaxTextureSize = 0;
  emaFrameMs = 0;
  hasEmitterPrev = false;
  simTime = 0;
  qualityLevel = 0;
  slowFrames = 0;
  fastFrames = 0;
  recoveryBackoff = 1;
  lastStepUpAt = 0;
  if (window.__yngFluid) {
    window.__yngFluid = null;
  }
}

function createController() {
  return {
    pause() {
      manualOverride = true;
      writeStoredOverride(true);
      resetPointer();
      syncRunning();
      emitState();
    },
    resume() {
      manualOverride = false;
      writeStoredOverride(false);
      syncRunning();
      emitState();
    },
    toggle() {
      if (getEffectivePaused()) {
        this.resume();
      } else {
        this.pause();
      }
    },
    isPaused() {
      return getEffectivePaused();
    },
    getStats,
    destroy,
  };
}

function finishInitialization(token) {
  if (token !== initToken || !gl || !canvas) return;

  applySize();
  const velocityComplete = isFramebufferComplete(gl, velocity.read);
  const densityComplete = isFramebufferComplete(gl, density.read);
  if (!velocityComplete || !densityComplete) {
    fatalFallback('framebuffer incomplete');
    return;
  }

  ready = true;
  attachListeners();

  // Pre-seed every visitor (normal, paused, and reduced motion) before the first
  // presented frame so the hero never flashes a blank void.
  seed(CONFIG.SEED_SECONDS);
  render();

  revealRafId = requestAnimationFrame(() => {
    revealRafId = 0;
    if (token === initToken && canvas && ready) {
      canvas.classList.add('is-ready');
    }
  });

  emitState();
  syncRunning();
}

const programDefinitions = [
  ['advection', advectionShader],
  ['curl', curlShader],
  ['vorticity', vorticityShader],
  ['divergence', divergenceShader],
  ['jacobi', jacobiShader],
  ['gradientSubtract', gradientSubtractShader],
  ['splat', splatShader],
  ['display', displayShader],
];

function initializePrograms(sync, token) {
  let index = 0;
  const buildNext = () => {
    compileRafId = 0;
    if (token !== initToken || !gl) return;

    if (index >= programDefinitions.length) {
      finishInitialization(token);
      return;
    }

    try {
      const [name, fragmentShader] = programDefinitions[index];
      programs[name] = new Program(gl, vertexShader, fragmentShader);
    } catch (error) {
      console.error('Fluid initialization failed:', error);
      fatalFallback('shader compilation failed');
      return;
    }

    index++;
    if (sync) {
      buildNext();
    } else {
      compileRafId = requestAnimationFrame(buildNext);
    }
  };
  buildNext();
}

export function initFluidSimulation(syncCompile = false) {
  if (gl && controller) return controller;

  canvas = document.getElementById('glcanvas');
  if (!canvas) return null;

  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = false;
  document.documentElement.classList.remove('no-fluid');

  // Guard against requestAnimationFrame passing a numeric timestamp as arg 0.
  const compileSync = syncCompile === true;

  gl = canvas.getContext('webgl2', {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    powerPreference: 'low-power',
  });
  if (!gl) {
    fatalFallback('WebGL2 unavailable');
    return null;
  }

  formats = getRenderFormats(gl);
  if (!formats) {
    fatalFallback('float render targets unavailable');
    return null;
  }

  const gpuInfo = queryGpuInfo(gl);
  gpuVendor = gpuInfo.vendor;
  gpuRenderer = gpuInfo.renderer;
  gpuMaxTextureSize = gpuInfo.maxTextureSize;
  emaFrameMs = 0;
  hasEmitterPrev = false;

  manualOverride = readStoredOverride();
  controller = createController();
  window.__yngFluid = controller;
  attachToggleListener();
  emitState();

  const token = ++initToken;
  simTime = 0;
  blit = createBlit(gl);
  initializePrograms(compileSync, token);

  return controller;
}

if (import.meta.env.DEV) {
  window.__fluid = {
    init: () => initFluidSimulation(true),
    stats: () => ({
      ...getStats(),
      ready,
      running,
      manualOverride,
      contextLost,
      qualityLevel,
      recoveryBackoff,
      canvasWidth: canvas?.width,
      canvasHeight: canvas?.height,
      slowFrames,
      fastFrames,
      simTime: +simTime.toFixed(3),
    }),
    seed,
    render,
    setQuality: (level) => {
      qualityLevel = Math.min(Math.max(level, 0), QUALITY_LADDER.length - 1);
      applySize();
      if (!running && ready) render();
    },
    timeSteps: (frames = 120) => {
      if (!ready) return null;
      const start = performance.now();
      for (let i = 0; i < frames; i++) {
        step(1 / REFERENCE_RATE, false, 0);
        render();
      }
      gl.finish();
      const totalMs = performance.now() - start;
      return { frames, totalMs: +totalMs.toFixed(2), perFrameMs: +(totalMs / frames).toFixed(3) };
    },
  };
}
