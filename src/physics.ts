import * as THREE from 'three';

/**
 * Physics initialization.
 *
 * M1: Stub — sets up the scene reference and a simple bounds check.
 * M4: Will initialize Rapier WASM world with colliders for basin floor,
 *     pedestal, and walls. Add buoyancy, current coupling, and object
 *     interaction (throw, float, push).
 */
export function initPhysics(scene: THREE.Scene): void {
  console.log('[Physics] M1 stub — Rapier integration in M4');

  // For now, just verify the scene has the expected elements
  const names: string[] = [];
  scene.traverse((obj) => {
    if (obj.name) names.push(obj.name);
  });
  console.log(`[Physics] Scene has ${names.length} named objects`);
}
