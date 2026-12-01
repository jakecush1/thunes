/**
 * The dance floor: a large plane at y = 0 drawn in two transparent layers.
 *   1. tiles  — dance-floor tiles that light up on the beat, in the two floor
 *      colours of the chosen sky, plus a soft pool of light around the stage
 *      centre. They fade to fully transparent with distance, so the floor
 *      melts into the sky behind it.
 *   2. shadow — a ShadowMaterial layer that only darkens where dancers cast
 *      shadows.
 * Places draw their own ground; the places system hides this floor while one
 * of them is shown.
 */
import * as THREE from 'three';
import { STAGE_RADIUS } from '../config';
import type { AudioLevels } from '../types';
import type { BackgroundPreset } from './backgrounds';
import { hexToRgb } from './color';
import { FOG_DENSITY } from './lighting';

/** Half edge length of the tile plane, metres (the tiles have faded out long before). */
const FLOOR_EXTENT = 320;
/** Half edge length of the shadow-receiving plane, metres. */
const SHADOW_EXTENT = STAGE_RADIUS * 5;
/** How fast the tiles thin out with distance from the camera (per metre). */
const FADE_RATE = 0.008 + FOG_DENSITY * 1.6;

const FLOOR_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FLOOR_FRAGMENT = /* glsl */ `
uniform vec3 uLine;
uniform vec3 uAccent;
uniform vec3 uGlow;
uniform float uGlowStrength;
uniform float uBeatIndex;
uniform float uBeatFrac;
uniform float uLevel;
uniform float uBass;
varying vec3 vWorld;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float tileLit(vec2 id, float beat) {
  return smoothstep(0.5, 0.62, hash12(id + beat * vec2(13.0, 7.0)));
}

void main() {
  // Half a tile of offset puts the stage centre in the middle of a tile.
  vec2 p = vWorld.xz + 0.5;
  float dist = distance(vWorld, cameraPosition);
  // Plain exponential falloff: on screen it approaches the horizon with zero
  // slope, so the floor ends without a visible edge.
  float fade = exp(-dist * ${FADE_RATE.toFixed(5)});
  fade *= 1.0 - smoothstep(${(FLOOR_EXTENT * 0.55).toFixed(1)}, ${(FLOOR_EXTENT * 0.95).toFixed(1)}, length(vWorld.xz));

  vec2 id = floor(p);
  vec2 f = fract(p);
  vec2 w = fwidth(p);
  float footprint = max(w.x, w.y);
  // Tiles smaller than a couple of pixels dissolve into their average: no moire.
  float blur = clamp(footprint * 2.0 - 0.4, 0.0, 1.0);
  vec2 e = min(f, 1.0 - f);
  vec2 inner = smoothstep(vec2(0.03) - w, vec2(0.03) + w, e);
  float inside = mix(inner.x * inner.y, 0.88, blur);
  // The lit set changes on the beat with a short crossfade, then relaxes.
  float lit = mix(tileLit(id, uBeatIndex - 1.0), tileLit(id, uBeatIndex), smoothstep(0.0, 0.16, uBeatFrac));
  float pulse = exp(-3.5 * uBeatFrac);
  float ripple = 0.5 + 0.5 * sin(length(id + 0.5) * 0.9 - (uBeatIndex + uBeatFrac) * 3.14159265);
  float glowUp = 0.4 + 0.22 * pulse * (0.45 + 0.55 * uBass) + 0.14 * uLevel;
  float intensity = 0.13 + 0.07 * ripple + lit * glowUp;
  float pick = step(0.5, hash12(id * 1.7 + 3.0));
  vec3 color = mix(uLine, uAccent, mix(pick, 0.5, blur));
  intensity = mix(intensity, 0.2 + 0.45 * glowUp, blur);
  float alpha = clamp(intensity, 0.0, 0.92) * inside * fade;

  float glow = uGlowStrength * exp(-dot(vWorld.xz, vWorld.xz) / 90.0) * fade;
  float outAlpha = alpha + glow * (1.0 - alpha);
  vec3 rgb = (color * alpha + uGlow * glow * (1.0 - alpha)) / max(outAlpha, 1e-4);
  // A little noise on the alpha hides banding in the wide, faint pool of light.
  float n = hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 31.7) - 1.0;
  outAlpha = clamp(outAlpha + n * 0.004 * step(0.002, outAlpha), 0.0, 1.0);
  gl_FragColor = vec4(rgb, outAlpha);
}
`;

const SHADOW_FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  // Shadows dissolve in fog instead of turning into fog-coloured patches.
  gl_FragColor.a *= 1.0 - fogFactor;
#endif
`;

export interface Floor {
  readonly object: THREE.Object3D;
  /** Tile colours, pool of light and shadow strength, all from the backdrop preset. */
  setLook(preset: BackgroundPreset): void;
  /** Per-frame animation input for the tiles. `beat` is the continuous beat counter. */
  setBeat(beat: number, levels: AudioLevels): void;
  dispose(): void;
}

export function createFloor(): Floor {
  const object = new THREE.Group();
  object.name = 'floor';

  const uniforms = {
    uLine: { value: new THREE.Vector3(1, 1, 1) },
    uAccent: { value: new THREE.Vector3(1, 1, 1) },
    uGlow: { value: new THREE.Vector3(1, 1, 1) },
    uGlowStrength: { value: 0 },
    uBeatIndex: { value: 0 },
    uBeatFrac: { value: 0 },
    uLevel: { value: 0 },
    uBass: { value: 0 },
  };

  const tileGeometry = new THREE.PlaneGeometry(FLOOR_EXTENT * 2, FLOOR_EXTENT * 2);
  tileGeometry.rotateX(-Math.PI / 2);
  const tileMaterial = new THREE.ShaderMaterial({
    name: 'floor-tiles',
    uniforms,
    vertexShader: FLOOR_VERTEX,
    fragmentShader: FLOOR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const tiles = new THREE.Mesh(tileGeometry, tileMaterial);
  tiles.name = 'floor-tiles';
  tiles.renderOrder = -20;
  tiles.matrixAutoUpdate = false;
  object.add(tiles);

  const shadowGeometry = new THREE.PlaneGeometry(SHADOW_EXTENT * 2, SHADOW_EXTENT * 2);
  shadowGeometry.rotateX(-Math.PI / 2);
  const shadowMaterial = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.4, depthWrite: false });
  shadowMaterial.name = 'floor-shadow';
  shadowMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', SHADOW_FOG_FRAGMENT);
  };
  const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
  shadow.name = 'floor-shadow';
  shadow.receiveShadow = true;
  shadow.renderOrder = -19;
  shadow.matrixAutoUpdate = false;
  object.add(shadow);

  function setVector(target: THREE.Vector3, hex: string): void {
    const [r, g, b] = hexToRgb(hex);
    target.set(r, g, b);
  }

  return {
    object,
    setLook(preset) {
      setVector(uniforms.uLine.value, preset.floor.line);
      setVector(uniforms.uAccent.value, preset.floor.accent);
      setVector(uniforms.uGlow.value, preset.floor.glow);
      uniforms.uGlowStrength.value = preset.floor.glowStrength;
      shadowMaterial.opacity = preset.floor.shadow;
    },
    setBeat(beat, levels) {
      const index = Math.floor(beat);
      // Keep the hash input small; 1024 is even, so the ripple stays continuous across the wrap.
      uniforms.uBeatIndex.value = ((index % 1024) + 1024) % 1024;
      uniforms.uBeatFrac.value = beat - index;
      uniforms.uLevel.value = levels.level;
      uniforms.uBass.value = levels.bass;
    },
    dispose() {
      tileGeometry.dispose();
      tileMaterial.dispose();
      shadowGeometry.dispose();
      shadowMaterial.dispose();
      object.removeFromParent();
    },
  };
}
