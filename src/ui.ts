import type * as THREE from 'three';

/**
 * UI overlay updates.
 *
 * M1: Shows FPS, GPU info, particle count.
 * M5: Adds quality tier selector, performance HUD, settings panel.
 */
export function initUI(_renderer: THREE.WebGLRenderer): void {
  // Particle counter placeholder
  const particleEl = document.getElementById('particles');
  if (particleEl) {
    particleEl.textContent = 'Particles: 0 (M3)';
  }

  // Quality tier selector (M5)
  // For now, just a console message
  console.log('[UI] M1 overlay active — full UI in M5');
}
