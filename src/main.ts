import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createScene } from './scene';
import { createBasin } from './basin';
import { createPedestal } from './pedestal';
import { createWaterSurface } from './water';
import { createFountainJet } from './fountain';
import { createParticleSystem } from './particles';
import { initPhysics } from './physics';
import { initUI } from './ui';

// ── Globals ──────────────────────────────────────────────────────────
const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const loading = document.getElementById('loading') as HTMLElement;

// ── Renderer ─────────────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// ── Scene ────────────────────────────────────────────────────────────
const scene = createScene();
const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(6, 4, 8);
camera.lookAt(0, 1, 0);

// ── Controls ─────────────────────────────────────────────────────────
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.2, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 3;
controls.maxDistance = 25;
controls.maxPolarAngle = Math.PI / 2.05;
controls.update();

// ── Scene Contents ───────────────────────────────────────────────────
const basin = createBasin();
scene.add(basin.group);

const pedestal = createPedestal();
scene.add(pedestal.group);

const water = createWaterSurface(basin.radius, basin.depth);
scene.add(water.group);

const fountain = createFountainJet(pedestal.topY, pedestal.radius);
scene.add(fountain.group);

// ── Particle System (M3) — with graceful fallback ─────────────────
let particles: import('./particles').ParticleSystem | null = null;
try {
  const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const particleCount = isMobile ? 15000 : 50000;
  particles = createParticleSystem(renderer, basin.radius, basin.depth, particleCount);
  scene.add(particles.points);
  scene.add(particles.foamMesh);
} catch (e) {
  console.warn('Particle system failed to initialize, continuing without:', e);
}

// ── Physics ──────────────────────────────────────────────────────────
initPhysics(scene);

// ── UI ───────────────────────────────────────────────────────────────
initUI(renderer);

// ── Detect GPU ───────────────────────────────────────────────────────
const gpuEl = document.getElementById('gpu')!;
try {
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = ext ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string) : 'WebGL';
    const short = gpuName.replace(/ANGLE \(|, .*?\)|\(.+?\)/g, '').trim();
    gpuEl.textContent = `GPU: ${short.slice(0, 40)}`;
  } else {
    gpuEl.textContent = 'GPU: No WebGL';
  }
} catch {
  gpuEl.textContent = 'GPU: Unknown';
}

// ── Resize ───────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

// ── Animation Loop ───────────────────────────────────────────────────
const clock = new THREE.Clock();
let frameCount = 0;
let fpsTime = 0;
const fpsEl = document.getElementById('fps')!;
const particleEl = document.getElementById('particles')!;

function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  // FPS counter
  frameCount++;
  fpsTime += delta;
  if (fpsTime >= 0.5) {
    const fps = Math.round(frameCount / fpsTime);
    fpsEl.textContent = `FPS: ${fps}`;
    frameCount = 0;
    fpsTime = 0;
  }

  // Update systems
  (scene as any).skyUpdate?.(elapsed);
  water.update(delta, elapsed, camera);
  fountain.update(delta, elapsed, water, camera);
  if (particles) {
    particles.update(delta, elapsed, camera);
  }

  // Controls
  controls.update();

  // Render
  renderer.render(scene, camera);
}

// Hide loading and start
loading.classList.add('hidden');
setTimeout(() => loading.remove(), 600);
animate();
