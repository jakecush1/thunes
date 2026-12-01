/**
 * Places: the 3D scenery that surrounds the stage for the 'place' backdrops
 * (forest, city, desert, ocean). Each place lives in its own module.
 *
 * All four are downloaded, built and warmed up (shaders compiled, textures
 * uploaded) in the background right after the stage starts, so choosing one
 * shows it at once. Until a place is ready the environment system keeps the
 * previous backdrop on screen, then swaps sky, light and scenery together:
 * a half-loaded place is never shown.
 *
 * Scenery stays outside the stage (dancers can stand anywhere within
 * STAGE_RADIUS on the flat ground at y = 0) and out of the corridor between
 * the default camera and the stage.
 */
import type { PlaceKind } from '../backgrounds';
import type { StageContext } from '../system';
import type { Place } from './shared';

interface PlaceModule {
  build(context: StageContext): Place | Promise<Place>;
}

const LOADERS: Record<PlaceKind, () => Promise<PlaceModule>> = {
  forest: () => import('./forest'),
  city: () => import('./city'),
  desert: () => import('./desert'),
  ocean: () => import('./ocean'),
};

/** Every place, in the order they are preloaded. */
export const PLACE_KINDS = Object.keys(LOADERS) as PlaceKind[];

/** Pause between two background builds, so frames and input get a turn (milliseconds). */
const PRELOAD_GAP = 60;

export interface Places {
  /** The place has been built and warmed up: `show` displays it without a hitch. */
  isReady(kind: PlaceKind): boolean;
  /** Build and warm up a place (once). Resolves true when it is ready, false when it could not be built. */
  load(kind: PlaceKind): Promise<boolean>;
  /** Build every place in the background, one after the other. Safe to call repeatedly. */
  preload(): void;
  /** Show the scenery of a ready place, or none. A place that is not ready shows nothing. */
  show(kind: PlaceKind | null): void;
  /** Per-frame animation of the place on show. */
  update(time: number): void;
  /** Kinds that are ready, for debugging. */
  ready(): PlaceKind[];
  /**
   * The WebGL context was lost and has come back: what the places baked on the
   * GPU is gone, so drop them all. Nothing is shown until they are loaded again.
   */
  reset(): void;
  dispose(): void;
}

export function createPlaces(context: StageContext): Places {
  const built = new Map<PlaceKind, Place>();
  const loading = new Map<PlaceKind, Promise<boolean>>();
  let shown: Place | null = null;
  let preloading = false;
  let disposed = false;
  /** Goes up on every reset: a place whose build started before the reset is thrown away. */
  let generation = 0;

  /** The stage's own dance floor is hidden while a place that draws its ground is shown. */
  function setFloorVisible(visible: boolean): void {
    const floor = context.scene.getObjectByName('floor');
    if (floor) floor.visible = visible;
  }

  /**
   * Prepare a freshly built place for its first frame: compile its shaders
   * (in parallel where the browser can), then draw it once so its textures and
   * buffers are on the GPU. That frame is redrawn without the place in the
   * same task, so it never reaches the screen.
   */
  async function warm(place: Place): Promise<void> {
    const { renderer, scene, camera } = context;
    try {
      await renderer.compileAsync(place.object, camera, scene);
      if (disposed || place === shown || renderer.getContext().isContextLost()) return;
      scene.add(place.object);
      try {
        renderer.render(scene, camera);
      } finally {
        place.object.removeFromParent();
      }
      renderer.render(scene, camera);
    } catch (error) {
      // Warming is an optimisation: the place still works, its first frame is just slower.
      console.warn('[places] could not warm up a place', error);
    }
  }

  function load(kind: PlaceKind): Promise<boolean> {
    let pending = loading.get(kind);
    if (!pending) {
      const started = generation;
      const stale = (): boolean => disposed || started !== generation;
      pending = LOADERS[kind]()
        .then((module) => module.build(context))
        .then(async (place) => {
          if (!stale()) await warm(place);
          if (stale()) {
            place.dispose();
            return false;
          }
          built.set(kind, place);
          return true;
        })
        .catch((error: unknown) => {
          console.error(`[places] could not build the ${kind}`, error);
          // Forget the failure, so choosing the place again retries.
          if (loading.get(kind) === pending) loading.delete(kind);
          return false;
        });
      loading.set(kind, pending);
    }
    return pending;
  }

  async function preloadAll(): Promise<void> {
    const started = generation;
    for (const kind of PLACE_KINDS) {
      if (disposed || started !== generation) return;
      await load(kind);
      await new Promise((resolve) => setTimeout(resolve, PRELOAD_GAP));
    }
  }

  function clear(): void {
    shown?.object.removeFromParent();
    shown = null;
    for (const place of built.values()) place.dispose();
    built.clear();
    loading.clear();
    setFloorVisible(true);
  }

  return {
    isReady: (kind) => built.has(kind),
    load,
    preload() {
      if (preloading || disposed) return;
      preloading = true;
      void preloadAll();
    },
    show(kind) {
      const next = kind ? (built.get(kind) ?? null) : null;
      if (next === shown) return;
      shown?.object.removeFromParent();
      shown = next;
      if (next) context.scene.add(next.object);
      setFloorVisible(!next?.ownsGround);
    },
    update(time) {
      shown?.update?.(time);
    },
    ready: () => [...built.keys()],
    reset() {
      generation++;
      preloading = false;
      clear();
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
