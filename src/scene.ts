import * as THREE from 'three';
import { createSkydome } from './skydome';

export function createScene(): THREE.Scene {
  const scene = new THREE.Scene();

  // ── Skydome (replaces flat background) ───────────────────────────
  const sky = createSkydome();
  scene.add(sky.mesh);

  // Scene background (fallback if skydome doesn't cover)
  scene.background = new THREE.Color(0x0a0e17);
  scene.fog = new THREE.FogExp2(0x0a1525, 0.008);

  // ── Lighting ──────────────────────────────────────────────────────
  // Ambient — soft blue fill (reduced since skydome provides ambient)
  const ambient = new THREE.AmbientLight(0x1a2a4a, 0.3);
  scene.add(ambient);

  // Key light — warm white from above-right (matches sun in skydome)
  const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.5);
  keyLight.position.set(5, 8, 3);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 30;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;
  keyLight.shadow.bias = -0.001;
  scene.add(keyLight);

  // Rim light — cool blue from behind-left
  const rimLight = new THREE.DirectionalLight(0x4488ff, 0.6);
  rimLight.position.set(-4, 3, -5);
  scene.add(rimLight);

  // Point light at fountain — warm glow
  const fountainLight = new THREE.PointLight(0xffd080, 2.5, 8, 2);
  fountainLight.position.set(0, 3.5, 0);
  fountainLight.castShadow = true;
  scene.add(fountainLight);

  // Accent — cyan underlight (high-tech feel)
  const accentLight = new THREE.PointLight(0x00ccff, 1.2, 6, 2);
  accentLight.position.set(0, 0.3, 0);
  scene.add(accentLight);

  // Attach sky update to scene for convenience
  (scene as any).skyUpdate = sky.update;

  return scene;
}
