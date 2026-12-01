/**
 * Scene drawer (top of the left column; a bottom sheet on phones): the
 * backdrop (a place or a sky) and the auto-orbiting camera loop.
 * Mock section: "Scene drawer" (.drawer.scene).
 */
import './scene.css';
import { DEFAULT_CAMERA, SCENE_DEFAULTS, SCENE_FIELDS } from '../../config';
import { BACKGROUNDS, getBackground } from '../../stage/backgrounds';
import type { SceneSettings } from '../../types';
import { createButton } from '../components/button';
import { createToggle } from '../components/choice';
import { createDrawer } from '../components/drawer';
import { createSlider } from '../components/slider';
import { createSwatches } from '../components/swatches';
import type { SliderHandle } from '../components/slider';
import type { PanelHandle, UiContext } from '../context';
import { createScope, h, uniqueId } from '../dom';
import { BACKDROP_GROUPS, fitView, presetsOfKind, sceneSummary } from './scene/model';

type NumericSceneKey = keyof typeof SCENE_FIELDS;

/** A place still being built is announced as loading only after this long (milliseconds), so quick swaps do not flicker. */
const LOADING_NOTE_DELAY = 200;

export function mountScene(ctx: UiContext, host: HTMLElement): PanelHandle {
  const { store, stage } = ctx.services;
  const scope = createScope();
  const destroyers: { destroy(): void }[] = [];
  const keep = <T extends { destroy(): void }>(c: T): T => {
    destroyers.push(c);
    return c;
  };
  const scene = () => store.getState().scene;

  // ── Drawer ──
  const pillSwatch = h('span', { class: 'pill__swatch', attrs: { 'aria-hidden': 'true' } });
  const reset = keep(
    createButton({
      label: 'Reset',
      icon: 'reset',
      size: 'sm',
      variant: 'ghost',
      className: 'scene__reset',
      onClick: () => {
        store.updateScene({ ...SCENE_DEFAULTS });
        ctx.toast('Scene settings reset', { kind: 'ok', id: 'scene-reset', action: { label: 'Undo', run: () => store.undo() } });
      },
    }),
  );
  reset.el.setAttribute('aria-label', 'Reset scene settings');
  const drawer = createDrawer({
    id: 'scene',
    className: 'scene',
    group: 'left',
    label: 'Scene settings',
    title: 'Scene',
    direction: 'down',
    pillLead: pillSwatch,
    headActions: [reset.el],
    surfaces: ctx.surfaces,
  });
  host.append(drawer.el);

  const section = (title: string, extra?: Node | null, note?: HTMLElement) =>
    h('section', { class: 'section' }, h('div', { class: 'section__head' }, h('h3', { class: 'section__title', text: title }), note ?? null, extra ?? null));

  const slider = (key: NumericSceneKey, label: string): SliderHandle =>
    keep(
      createSlider({
        label,
        field: SCENE_FIELDS[key],
        value: scene()[key],
        onChange: (v, transient) => store.updateScene({ [key]: v } as Partial<SceneSettings>, { transient }),
        onCommit: () => store.commit(),
      }),
    );

  // ── Backdrop ──
  const backdropNote = h('span', { class: 'section__note', attrs: { role: 'status' } });
  const backdrop = section('Backdrop', null, backdropNote);
  const backdropGroups = BACKDROP_GROUPS.map((group) => {
    const id = uniqueId('backdrop');
    const presets = presetsOfKind(BACKGROUNDS, group.kind);
    const swatches = keep(
      createSwatches({
        labelledBy: id,
        columns: 4,
        options: presets.map((p) => ({ value: p.id, name: p.name, swatch: p.swatch })),
        value: scene().background,
        className: 'scene__backdrops',
        onChange: (value) => {
          const leaving = getBackground(scene().background);
          const chosen = getBackground(value);
          store.updateScene({ background: value });
          // Some places are best seen from a particular spot (the boat: side-on, whole boat in frame).
          // Leaving such a place returns the camera to the usual view of the stage.
          const view = chosen.view ?? (leaving.view ? DEFAULT_CAMERA : null);
          if (!view) return;
          const pose = fitView(view, window.innerWidth / Math.max(1, window.innerHeight));
          // The camera moves together with the backdrop: a place that is still being built appears a moment later.
          void stage.backdropReady().then(() => {
            if (scene().background === value) store.setCamera(pose);
          });
        },
      }),
    );
    backdrop.append(h('h4', { class: 'subhead scene__group', attrs: { id }, text: group.label }), swatches.el);
    return { swatches, ids: new Set(presets.map((p) => p.id)) };
  });

  // ── Camera loop ──
  const cameraLoop = keep(
    createToggle({ label: 'Auto-orbit', checked: scene().cameraLoop, className: 'scene__orbit', onChange: (on) => store.updateScene({ cameraLoop: on }) }),
  );
  const lap = slider('cameraLoopPeriod', 'Lap time');
  const height = slider('cameraLoopHeight', 'Height');
  const aim = slider('cameraLoopTargetHeight', 'Aim height');
  const distance = slider('cameraLoopDistance', 'Distance');
  const camera = section('Camera loop', cameraLoop.el);
  camera.append(lap.el, height.el, aim.el, distance.el);

  drawer.body.append(backdrop, camera);

  // ── State → controls ──
  const sliders: [NumericSceneKey, SliderHandle][] = [
    ['cameraLoopPeriod', lap],
    ['cameraLoopHeight', height],
    ['cameraLoopTargetHeight', aim],
    ['cameraLoopDistance', distance],
  ];
  let loadingTimer = 0;
  scope.add(() => window.clearTimeout(loadingTimer));
  scope.add(
    ctx.watch(
      (s) => s.scene,
      (s, previous) => {
        const preset = getBackground(s.background);
        pillSwatch.style.setProperty('--sw', preset.swatch);
        drawer.setMeta(sceneSummary(s, preset.name));
        for (const group of backdropGroups) group.swatches.set(group.ids.has(preset.id) ? preset.id : null);
        if (!previous || previous.background !== s.background) {
          // Say so when the scenery of a place takes a moment to arrive.
          backdropNote.textContent = preset.name;
          window.clearTimeout(loadingTimer);
          let ready = false;
          const settle = () => {
            ready = true;
            if (scene().background === s.background) backdropNote.textContent = preset.name;
          };
          void stage.backdropReady().then(settle, settle);
          loadingTimer = window.setTimeout(() => {
            if (!ready && scene().background === s.background) backdropNote.textContent = `Loading ${preset.name}…`;
          }, LOADING_NOTE_DELAY);
        }
        for (const [key, handle] of sliders) handle.set(s[key]);
        cameraLoop.set(s.cameraLoop);
        for (const handle of [lap, height, aim, distance]) handle.el.classList.toggle('is-off', !s.cameraLoop);
      },
    ),
  );

  return {
    destroy() {
      scope.dispose();
      for (const c of destroyers) c.destroy();
      drawer.destroy();
      drawer.el.remove();
    },
  };
}
