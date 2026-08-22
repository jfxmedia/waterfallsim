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

// ── Particle System (M3) ─────────────────────────────────────────────
const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
const particleCount = isMobile ? 15000 : 50000;
const particles = createParticleSystem(renderer, basin.radius, basin.depth, particleCount);
scene.add(particles.points);
scene.add(particles.foamMesh);

// ── Physics ──────────────────────────────────────────────────────────
initPhysics(scene);

// ── UI ───────────────────────────────────────────────────────────────
initUI(renderer);

// ── Detect GPU ───────────────────────────────────────────────────────
const gpuEl = document.getElementById('gpu')!;
const debug = renderer.debug as any;
const gpuInfo = debug?.rendererInfo;
if (gpuInfo) {
  gpuEl.textContent = `GPU: WebGL ${WebGL2RenderingContext ? '2' : '1'}`;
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
  water.update(delta, elapsed);
  fountain.update(delta, elapsed, water);
  particles.update(delta, elapsed, camera);

  // Controls
  controls.update();

  // Render
  renderer.render(scene, camera);
}

// Hide loading and start
loading.classList.add('hidden');
setTimeout(() => loading.remove(), 600);
animate();
