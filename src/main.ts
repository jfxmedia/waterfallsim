import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createScene } from './scene';
import { createBasin } from './basin';
import { createPedestal } from './pedestal';
import { createWaterSurface } from './water';
import { createFountainJet } from './fountain';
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

const water = createWaterSurface(renderer, basin.radius, basin.depth);
scene.add(water.group);

const fountain = createFountainJet(pedestal.topY, pedestal.radius);
scene.add(fountain.group);

// ── Physics ──────────────────────────────────────────────────────────
initPhysics(scene);

// ── UI ───────────────────────────────────────────────────────────────
initUI(renderer);

// ── Detect GPU ───────────────────────────────────────────────────────
const gpuEl = document.getElementById('gpu')!;
try {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = ext
    ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
    : 'WebGL2';
  gpuEl.textContent = `GPU: ${gpuName.substring(0, 30)}`;
} catch {
  gpuEl.textContent = 'GPU: WebGL2';
}

// ── Touch/Click ripple interaction ──────────────────────────────────
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function onPointerDown(event: PointerEvent) {
  // Convert to NDC
  pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(event.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  // Intersect with the water surface plane (y = waterY)
  const waterY = 0.25;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -waterY);
  const intersection = new THREE.Vector3();
  raycaster.ray.intersectPlane(plane, intersection);

  if (intersection) {
    // Check if within basin radius
    const dist = Math.sqrt(intersection.x * intersection.x + intersection.z * intersection.z);
    if (dist < basin.radius - 0.2) {
      water.injectRipple(
        intersection.x,
        intersection.z,
        0.15, // strength
        0.3   // radius
      );
    }
  }
}

canvas.addEventListener('pointerdown', onPointerDown);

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

// Fountain source injection — continuous jet at pedestal top
// The GPGPU water will create ripples where the jet hits the surface
const fountainX = 0;
const fountainZ = 0;
const fountainStrength = 0.08;
const fountainRadius = 0.4;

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

  // Inject fountain source into GPGPU each frame
  // (continuous emission creates sustained ripples)
  water.gpgpu.injectSource(fountainX, fountainZ, fountainStrength, fountainRadius);

  // Update systems
  water.update(delta, elapsed, water.gpgpu);
  fountain.update(delta, elapsed, water);

  // Update camera position in water shader
  const waterUniforms = (water.group.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
  if (waterUniforms.uniforms?.uCamPos) {
    waterUniforms.uniforms.uCamPos.value.copy(camera.position);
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
