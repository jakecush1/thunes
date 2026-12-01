/** Pure helpers for the scene drawer: backdrop groups, camera fitting and the pill summary. */
import type { BackgroundKind, BackgroundPreset } from '../../../stage/backgrounds';
import type { CameraPose, SceneSettings } from '../../../types';

export const BACKDROP_GROUPS: readonly { kind: BackgroundKind; label: string }[] = [
  { kind: 'place', label: 'Places' },
  { kind: 'sky', label: 'Skies' },
];

/**
 * A backdrop's suggested camera pose, moved back on tall (portrait) screens so
 * the same width of scene still fits. `aspect` is width / height.
 */
export function fitView(view: CameraPose, aspect: number): CameraPose {
  const factor = Math.max(1, 0.8 / Math.max(0.2, aspect));
  if (factor === 1) return view;
  const [tx, ty, tz] = view.target;
  const [px, py, pz] = view.position;
  return { position: [tx + (px - tx) * factor, ty + (py - ty) * factor, tz + (pz - tz) * factor], target: view.target };
}

/** Presets of one kind, in catalogue order. */
export function presetsOfKind(presets: readonly BackgroundPreset[], kind: BackgroundKind): BackgroundPreset[] {
  return presets.filter((p) => p.kind === kind);
}

/** Pill second line: "Last Light · orbit on". */
export function sceneSummary(scene: SceneSettings, backdropName: string): string {
  return scene.cameraLoop ? `${backdropName} · orbit on` : backdropName;
}
