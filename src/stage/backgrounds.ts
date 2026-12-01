/**
 * Backdrop presets: the data the stage renders and the UI lists.
 *
 * Two kinds:
 *   sky   — a world-anchored procedural sky drawn on a big inverted sphere,
 *           over the stage's own dance floor;
 *   place — a sky plus 3D scenery around the stage (forest, city, desert, ocean).
 *           The scenery, including the ground, is built by stage/places/*.
 * Every preset also carries the colours the rest of the environment derives
 * from it: the dance-floor tiles, the fog and the tint of the light rig.
 *
 * All colours are '#rrggbb' display (sRGB) values. The sky and the floor
 * tiles are drawn exactly in these colours (they are graphic elements and
 * bypass tone mapping).
 */
import type { CameraPose, SceneSettings } from '../types';

export type BackgroundKind = 'sky' | 'place';
export type PlaceKind = 'forest' | 'city' | 'desert' | 'ocean';
export type SkyKind = 'stars' | 'sunset' | 'clouds' | 'aurora';

export interface FloorHints {
  /** Base colour of the dance-floor tiles. */
  line: string;
  /** Second colour of the tiles. */
  accent: string;
  /** Soft pool of light on the floor around the stage centre (so shadows read on dark skies). */
  glow: string;
  /** Peak opacity of the pool, 0..1. */
  glowStrength: number;
  /** Opacity of the dancers' shadows on the floor, 0..1. */
  shadow: number;
}

export interface LightHints {
  /** Key (shadow-casting) light colour and intensity. */
  key: string;
  keyIntensity: number;
  /** Hemisphere fill: colour from above, colour from below, intensity. */
  fill: string;
  bounce: string;
  fillIntensity: number;
  /** Coloured back light that outlines the dancers. */
  rim: string;
  rimIntensity: number;
  /** Strength of the image-based (reflection) lighting. */
  envIntensity: number;
}

export interface BackgroundPreset {
  id: string;
  name: string;
  kind: BackgroundKind;
  /** CSS `background` value for a preview chip. */
  swatch: string;
  /** Which procedural sky to draw. */
  sky: SkyKind;
  /** 'clouds' sky only: 0 = clear … 1 = overcast. */
  cloudCover?: number;
  /** Which scenery surrounds the stage (kind === 'place'). */
  place?: PlaceKind;
  /** Where the camera should stand when this backdrop is chosen (for a landscape screen). */
  view?: CameraPose;
  /** Colour of the ground below the horizon. */
  ground: string;
  /** Fog colour = the colour of the horizon. */
  fog: string;
  floor: FloorHints;
  light: LightHints;
}

/** The preset used for unknown ids (including backdrops that no longer exist in older saved scenes). */
export const DEFAULT_BACKGROUND_ID = 'lastlight';

const NEUTRAL_LIGHT: LightHints = {
  key: '#fff6ea',
  keyIntensity: 2.6,
  fill: '#dfe6ff',
  bounce: '#5a5560',
  fillIntensity: 0.75,
  rim: '#ffffff',
  rimIntensity: 3.3,
  envIntensity: 0.4,
};

interface PresetInit extends Omit<BackgroundPreset, 'light'> {
  light?: Partial<LightHints>;
}

function preset(init: PresetInit): BackgroundPreset {
  return { ...init, light: { ...NEUTRAL_LIGHT, ...init.light } };
}

export const BACKGROUNDS: readonly BackgroundPreset[] = [
  // ── World-anchored procedural skies ──
  preset({
    id: 'deepfield',
    name: 'Deep Field',
    kind: 'sky',
    sky: 'stars',
    swatch:
      'radial-gradient(circle at 22% 30%, #ffffff 0 1.5px, transparent 2.5px), radial-gradient(circle at 68% 18%, #cfe0ff 0 1.5px, transparent 2.5px), radial-gradient(circle at 48% 62%, #ffffff 0 1px, transparent 2px), radial-gradient(circle at 84% 55%, #ffe9c9 0 1px, transparent 2px), linear-gradient(180deg, #03040c, #0e1638)',
    ground: '#070a1c',
    fog: '#0e1638',
    floor: { line: '#8fb5ff', accent: '#c59dff', glow: '#7f9cff', glowStrength: 0.13, shadow: 0.62 },
    light: { key: '#eaf0ff', fill: '#7f95e6', bounce: '#1c1e40', rim: '#7aa3ff', rimIntensity: 4.5, fillIntensity: 0.65 },
  }),
  preset({
    id: 'lastlight',
    name: 'Last Light',
    kind: 'sky',
    sky: 'sunset',
    swatch:
      'radial-gradient(circle at 50% 78%, #fff3c9 0 16%, transparent 17%), linear-gradient(180deg, #2a1a5e, #e0567c 60%, #ffab66)',
    ground: '#4a2440',
    fog: '#f29a62',
    floor: { line: '#ffe2bd', accent: '#ff7a59', glow: '#ffc890', glowStrength: 0.12, shadow: 0.5 },
    light: { key: '#ffd9b0', fill: '#b08ad6', bounce: '#6a3040', rim: '#ff9440', rimIntensity: 6.0, keyIntensity: 2.2 },
  }),
  preset({
    id: 'daydream',
    name: 'Daydream',
    kind: 'sky',
    sky: 'clouds',
    swatch:
      'radial-gradient(ellipse at 30% 40%, #ffffff 0 18%, transparent 30%), radial-gradient(ellipse at 72% 58%, #ffffff 0 14%, transparent 26%), linear-gradient(180deg, #3a86d8, #d6ecff)',
    ground: '#9cc4e8',
    fog: '#d6ecff',
    floor: { line: '#ffffff', accent: '#ffb648', glow: '#ffffff', glowStrength: 0.16, shadow: 0.34 },
    light: { key: '#fff3d4', keyIntensity: 3, fill: '#cfe6ff', bounce: '#9fc0dc', rim: '#ffffff', fillIntensity: 1 },
  }),
  preset({
    id: 'polar',
    name: 'Polar Glow',
    kind: 'sky',
    sky: 'aurora',
    swatch:
      'radial-gradient(ellipse at 40% 45%, rgba(61,255,160,0.75) 0 12%, transparent 45%), radial-gradient(ellipse at 70% 30%, rgba(138,92,255,0.6) 0 10%, transparent 40%), linear-gradient(180deg, #030814, #0b2a2e)',
    ground: '#06181c',
    fog: '#0b2a2e',
    floor: { line: '#74ffc4', accent: '#b58dff', glow: '#5fffc0', glowStrength: 0.1, shadow: 0.6 },
    light: { key: '#e8fff6', fill: '#5fd6b0', bounce: '#0f2a30', rim: '#58ffb0', rimIntensity: 4.5, fillIntensity: 0.65 },
  }),

  // ── Places: a sky plus 3D scenery (see stage/places/) ──
  preset({
    id: 'forest',
    name: 'Forest',
    kind: 'place',
    place: 'forest',
    sky: 'clouds',
    cloudCover: 0.62,
    swatch:
      'radial-gradient(circle at 24% 50%, #2f6b2a 0 17%, transparent 18%), radial-gradient(circle at 58% 44%, #3d7d33 0 21%, transparent 22%), radial-gradient(circle at 86% 52%, #2f6b2a 0 15%, transparent 16%), linear-gradient(180deg, #7fb6e6 0 56%, #5f9a3a 56%)',
    ground: '#55893a',
    fog: '#cfe3c4',
    floor: { line: '#ffffff', accent: '#ffd76a', glow: '#ffffff', glowStrength: 0, shadow: 0.42 },
    light: { key: '#fff2d2', keyIntensity: 2.9, fill: '#d4ecc4', bounce: '#4c6a2c', rim: '#f4ffd8', fillIntensity: 0.95 },
  }),
  preset({
    id: 'city',
    name: 'City',
    kind: 'place',
    place: 'city',
    sky: 'sunset',
    swatch:
      'linear-gradient(#4a4046, #4a4046) 12% 100% / 20% 72% no-repeat, linear-gradient(#5d5055, #5d5055) 46% 100% / 17% 50% no-repeat, linear-gradient(#3f363c, #3f363c) 84% 100% / 24% 62% no-repeat, linear-gradient(180deg, #3a2468, #e0567c 55%, #ffab66)',
    ground: '#8a6a66',
    fog: '#f29a62',
    floor: { line: '#ffe2bd', accent: '#ff7a59', glow: '#ffc890', glowStrength: 0, shadow: 0.5 },
    light: { key: '#ffd9b0', fill: '#b08ad6', bounce: '#6a3040', rim: '#ff9440', rimIntensity: 6.0, keyIntensity: 2.2 },
  }),
  preset({
    id: 'desert',
    name: 'Desert',
    kind: 'place',
    place: 'desert',
    sky: 'clouds',
    cloudCover: 0.3,
    // A slightly lower camera: more sky and buttes behind the dancers.
    view: { position: [1.2, 1.5, 8.2], target: [0, 1, 0] },
    swatch:
      'radial-gradient(ellipse at 28% 100%, #d9b879 0 46%, transparent 47%), radial-gradient(ellipse at 80% 100%, #c79f60 0 40%, transparent 41%), linear-gradient(180deg, #5fa3df, #f1dcb2 72%)',
    ground: '#d6b577',
    fog: '#ecd9b4',
    floor: { line: '#ffffff', accent: '#f28a2e', glow: '#ffffff', glowStrength: 0, shadow: 0.45 },
    // Cool sky fill and a weak rim, so the dancers sit in the same hard sunlight as the scenery.
    light: { key: '#fff0d0', keyIntensity: 3.1, fill: '#cfe0f5', bounce: '#c9a66a', rim: '#fff4dc', rimIntensity: 1.5, fillIntensity: 0.95 },
  }),
  preset({
    id: 'ocean',
    name: 'Ocean',
    kind: 'place',
    place: 'ocean',
    sky: 'clouds',
    cloudCover: 0.45,
    // Side-on from the port side, far enough back to hold the whole boat, mast included.
    view: { position: [0.4, 5.6, 23.5], target: [-0.5, 3, 0] },
    swatch:
      'linear-gradient(115deg, transparent 0 48%, #f3e9d2 49% 66%, transparent 67%) 50% 26% / 44% 46% no-repeat, linear-gradient(#b8452f, #b8452f) 50% 64% / 46% 9% no-repeat, linear-gradient(180deg, #7fb6e6 0 60%, #1f6f93 60%)',
    ground: '#2f6f93',
    fog: '#cfe6f3',
    floor: { line: '#ffffff', accent: '#f28a2e', glow: '#ffffff', glowStrength: 0, shadow: 0.45 },
    light: { key: '#fff4dc', keyIntensity: 3.0, fill: '#cfe6ff', bounce: '#7fb0cc', rim: '#ffffff', fillIntensity: 1 },
  }),
];

const BY_ID: ReadonlyMap<string, BackgroundPreset> = new Map(BACKGROUNDS.map((p) => [p.id, p]));

/** Preset by id; unknown ids give the default ('lastlight'). */
export function getBackground(id: string): BackgroundPreset {
  return BY_ID.get(id) ?? BY_ID.get(DEFAULT_BACKGROUND_ID)!;
}

/** The preset a scene shows. */
export function resolveBackground(scene: Pick<SceneSettings, 'background'>): BackgroundPreset {
  return getBackground(scene.background);
}
