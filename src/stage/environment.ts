/**
 * The environment system: sky, dance floor, lights, reflections, fog and the
 * places' scenery, all derived from the backdrop in state.scene (and shadows
 * from state.ui.quality).
 *
 * A backdrop is put on screen as a whole. When the store asks for a place
 * whose scenery is not built yet, the previous backdrop stays up until it is,
 * and then sky, light and scenery change in the same frame.
 */
import * as THREE from 'three';
import { createBackdrop } from './backdrop';
import { resolveBackground } from './backgrounds';
import type { BackgroundPreset } from './backgrounds';
import { createFloor } from './floor';
import { createEnvironmentTarget, createLightRig, FOG_DENSITY, fogVeil } from './lighting';
import { createPlaces } from './places';
import { qualitySettings } from './quality';
import type { FrameContext, StageContext, StageSystem } from './system';

/** How much the fixed haze hides the sky. */
const VEIL = fogVeil(FOG_DENSITY);

/** Builds the sky, floor, light rig, environment map, fog and places, and keeps them in step with the store. */
export function createEnvironmentSystem(context: StageContext): StageSystem {
  const { scene, renderer, camera } = context;

  const backdrop = createBackdrop();
  const floor = createFloor();
  const lights = createLightRig();
  scene.add(backdrop.object, floor.object, lights.object);
  const places = createPlaces(context);

  const fog = new THREE.FogExp2(0x000000, FOG_DENSITY);
  scene.fog = fog;

  let environment: THREE.WebGLRenderTarget | null = createEnvironmentTarget(renderer);
  scene.environment = environment.texture;

  /** The backdrop the store asks for, and the one on screen. They differ while a place is still being built. */
  let wanted: BackgroundPreset | null = null;
  let shown: BackgroundPreset | null = null;
  /** Settles when `wanted` is on screen. */
  let settled: Promise<void> = Promise.resolve();
  let warmed = false;
  let disposed = false;

  function present(preset: BackgroundPreset): void {
    shown = preset;
    backdrop.setPreset(preset);
    floor.setLook(preset);
    lights.setLook(preset);
    scene.environmentIntensity = preset.light.envIntensity;
    // Fog is mixed in after tone mapping, in display space, so distant dancers meet the horizon colour.
    fog.color.set(preset.fog);
    renderer.setClearColor(fog.color, 1);
    places.show(preset.place ?? null);
  }

  function request(preset: BackgroundPreset): void {
    if (preset === wanted) return;
    wanted = preset;
    const kind = preset.place;
    if (!kind || places.isReady(kind)) {
      present(preset);
      settled = Promise.resolve();
      return;
    }
    // Nothing on screen yet (the very first frame): put the sky up now and let the scenery follow.
    if (!shown) present(preset);
    settled = places.load(kind).then(() => {
      // Built or not, show what was asked for (a place that failed to build keeps the plain floor).
      if (!disposed && wanted === preset) present(preset);
    });
  }

  /** Compile every sky shader ahead of time, so the first switch to a sky does not stall a frame. */
  function warmSkies(): void {
    const group = new THREE.Group();
    const geometry = new THREE.IcosahedronGeometry(1, 0);
    for (const material of backdrop.materials()) group.add(new THREE.Mesh(geometry, material));
    renderer
      .compileAsync(group, camera, scene)
      .catch((error: unknown) => console.warn('[stage] could not precompile the skies', error))
      .finally(() => geometry.dispose());
  }

  return {
    sync(state, previous) {
      if (!previous || state.scene.background !== previous.scene.background) request(resolveBackground(state.scene));
      if (!previous || state.ui.quality !== previous.ui.quality) {
        const quality = qualitySettings(state.ui.quality, 1);
        lights.setShadows(quality.shadows, quality.shadowMapSize);
      }
    },
    update(frame: FrameContext) {
      const time = frame.clock.time;
      backdrop.setParams(time, VEIL);
      floor.setBeat(frame.clock.beat, frame.levels);
      places.update(time);
      if (!warmed) {
        // First frame: start getting everything that can be chosen later ready in the background.
        warmed = true;
        warmSkies();
        places.preload();
      }
    },
    ready: () => settled,
    debug(info) {
      info.backdrop = { requested: wanted?.id ?? null, shown: shown?.id ?? null, placesReady: places.ready() };
    },
    contextRestored() {
      // Render-target contents do not survive a lost context: the reflections and what the places baked.
      environment?.dispose();
      environment = createEnvironmentTarget(renderer);
      scene.environment = environment.texture;
      places.reset();
      const preset = wanted;
      wanted = null;
      shown = null;
      if (preset) request(preset);
      places.preload();
    },
    dispose() {
      disposed = true;
      if (scene.fog === fog) scene.fog = null;
      if (environment && scene.environment === environment.texture) scene.environment = null;
      environment?.dispose();
      environment = null;
      places.dispose();
      backdrop.dispose();
      floor.dispose();
      lights.dispose();
    },
  };
}
