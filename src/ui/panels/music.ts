/**
 * Music drawer (bottom of the left column; a bottom sheet on phones).
 *
 * Collapsed: a pill with live level bars, the song title, its status and a
 * mute button. Expanded: volume, mute, beat sync and the songs in two tabs:
 * the band's own recordings grouped by album (the files in
 * public/assets/music), and the synthesised tracks that are generated in
 * code. "No music" sits under both.
 * Mock section: "Music drawer" (.drawer.music).
 */
import './music.css';
import { AUDIO_FIELDS, BAND } from '../../config';
import type { AudioStatus, SongDef } from '../../types';
import { createIconButton } from '../components/button';
import { createToggle } from '../components/choice';
import { createDrawer } from '../components/drawer';
import { createSlider } from '../components/slider';
import { createTabs } from '../components/tabs';
import type { PanelHandle, UiContext } from '../context';
import { createScope, externalLink, h, icon } from '../dom';
import { formatBpm, formatDuration, groupByAlbum, LEVEL_STEPS, levelBarHeights, levelStep, musicSummary, songVibe, tabOf } from './music/model';
import type { MusicTab } from './music/model';

/** Precomputed scaleY strings, so the animation loop never builds strings. */
const LEVEL_VALUES: readonly string[] = Array.from({ length: LEVEL_STEPS + 1 }, (_, i) => (i / LEVEL_STEPS).toFixed(3));

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

interface TrackRow {
  id: string | null;
  li: HTMLLIElement;
  button: HTMLButtonElement;
  state: HTMLElement;
}

export function mountMusic(ctx: UiContext, host: HTMLElement): PanelHandle {
  const { store, registry, audio } = ctx.services;
  const scope = createScope();

  // ── Pill ──
  const pillLevels = h('span', { class: 'levels music__levels', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'), h('i'));
  const toggleMute = () => store.updateAudio({ muted: !store.getState().audio.muted });
  const pillMute = createIconButton({ icon: 'volume', label: 'Mute', tip: false, variant: 'ghost', pressed: false, className: 'music__mute', onClick: toggleMute });

  const disc = h('span', { class: 'disc music__disc', attrs: { 'aria-hidden': 'true' } });
  const drawer = createDrawer({
    id: 'music',
    className: 'music',
    group: 'left',
    label: 'Music',
    title: 'Music',
    direction: 'up',
    pillLead: pillLevels,
    pillExtras: [pillMute.el],
    headLead: disc,
    surfaces: ctx.surfaces,
  });
  host.append(drawer.el);

  // ── Volume row ──
  const volumeMute = createIconButton({ icon: 'volume', label: 'Mute', tip: false, variant: 'ghost', size: 'sm', pressed: false, onClick: toggleMute });
  const volume = createSlider({
    label: 'Volume',
    field: AUDIO_FIELDS.volume,
    value: store.getState().audio.volume,
    className: 'music__volume',
    format: (v) => `${Math.round(v * 100)}%`,
    onChange: (v) => {
      const muted = store.getState().audio.muted;
      store.updateAudio(muted && v > 0 ? { volume: v, muted: false } : { volume: v });
    },
  });
  volume.el.querySelector('.slider-row__label')?.classList.add('sr-only');
  volume.el.prepend(volumeMute.el);

  // ── Beat sync ──
  const beatSync = createToggle({
    label: 'Sync dancers to the beat',
    layout: 'row',
    checked: store.getState().audio.beatSync,
    className: 'music__sync',
    onChange: (checked) => store.updateAudio({ beatSync: checked }),
  });

  // ── Tracks: one tab for the band's songs, one for the synth tracks ──
  const tabs = createTabs<MusicTab>({
    label: 'Music',
    value: 'band',
    className: 'music__tabs',
    tabs: [
      { id: 'band', label: BAND.name },
      { id: 'synth', label: 'Synth' },
    ],
  });
  const noneList = h('ul', { class: 'track-list music__none', attrs: { 'aria-label': 'No music' } });
  const status = h('p', { class: 'music__status', attrs: { role: 'status', 'aria-live': 'polite' } });
  status.hidden = true;
  const bandcamp = h(
    'p',
    { class: 'music__credit' },
    `Recorded by ${BAND.name}. Hear the albums in full on `,
    externalLink(BAND.bandcamp, `${BAND.name} on Bandcamp`, 'Bandcamp', icon('external', 'sm')),
  );

  drawer.body.append(
    h('div', { class: 'music__controls' }, volume.el, beatSync.el),
    h('section', { class: 'section music__tracks' }, tabs.el, tabs.panels.band, tabs.panels.synth, noneList, status),
  );

  let rows: TrackRow[] = [];
  let rowScope = createScope();
  const trackLevels = h('span', { class: 'levels music__levels music__levels--track', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'));

  const chooseSong = (id: string | null) => {
    store.updateAudio({ songId: id });
  };

  /** One row. `vibe` is the row's second line ('' for none). */
  const buildRow = (song: SongDef | null, vibe: string): TrackRow => {
    const id = song?.id ?? null;
    const state = h('span', { class: 'track__state', attrs: { 'aria-hidden': 'true' } });
    const title = song?.title ?? 'No music';
    const bpm = song ? formatBpm(song.bpm) : '';
    const time = song ? formatDuration(song.duration) : '';
    const button = h(
      'button',
      { class: ['track', !song && 'track--none'], attrs: { type: 'button', 'data-song': id ?? 'none' } },
      state,
      h('span', { class: 'track__text' }, h('span', { class: 'track__title', text: title }), vibe ? h('span', { class: 'track__vibe', text: vibe }) : null),
      h('span', { class: 'track__bpm', text: bpm, attrs: { 'aria-label': bpm ? `${bpm} bpm` : undefined } }),
      h('span', { class: 'track__time', text: time }),
    );
    if (!bpm) button.querySelector('.track__bpm')?.classList.add('is-empty');
    rowScope.on(button, 'click', () => chooseSong(id));
    const li = h('li', { class: 'music__item' }, button);
    return { id, li, button, state };
  };

  const trackList = (label: string, items: TrackRow[]) => h('ul', { class: 'track-list', attrs: { 'aria-label': label } }, ...items.map((r) => r.li));

  /** Show the tab the current song is listed under. */
  const showTabOfCurrent = () => {
    const { songId } = store.getState().audio;
    const song = songId ? registry.getSong(songId) : undefined;
    if (song && !tabs.el.hidden) tabs.select(tabOf(song));
  };

  const renderList = () => {
    rowScope.dispose();
    rowScope = createScope();
    rows = [];
    const add = (row: TrackRow): TrackRow => {
      rows.push(row);
      return row;
    };
    const songs = registry.listSongs();
    const band = songs.filter((s) => tabOf(s) === 'band');
    const synth = songs.filter((s) => tabOf(s) === 'synth');

    const bandNodes: Node[] = [];
    for (const group of groupByAlbum(band)) {
      const label = group.album || 'More songs';
      bandNodes.push(
        h('h4', { class: 'subhead music__album' }, h('span', { text: label }), group.year !== undefined ? h('span', { class: 'music__year', text: String(group.year) }) : null),
        trackList(label, group.songs.map((s) => add(buildRow(s, s.vibe ?? '')))),
      );
    }
    tabs.panels.band.replaceChildren(...bandNodes, bandcamp);
    tabs.panels.synth.replaceChildren(trackList('Synth tracks', synth.map((s) => add(buildRow(s, s.vibe ?? '')))));
    noneList.replaceChildren(add(buildRow(null, 'Silence · the beat keeps going')).li);

    tabs.setCount('band', band.length);
    tabs.setCount('synth', synth.length);
    // With nothing from the band in the library there is only one list: no tabs needed.
    tabs.el.hidden = band.length === 0;
    if (band.length === 0) tabs.select('synth');
    renderState();
  };

  // ── State → DOM ──
  let live = false;
  const renderState = () => {
    const state = store.getState();
    const { songId, muted, beatSync: sync } = state.audio;
    const song = songId ? registry.getSong(songId) : undefined;
    const st: AudioStatus = audio.status;
    const summary = musicSummary({ song, songId, status: st, muted, entered: state.ui.entered });
    drawer.setTitle(summary.title);
    drawer.setMeta(summary.meta);
    drawer.setSub(songId === null ? 'Silence' : [song ? songVibe(song) : '', `${Math.round(summary.bpm)} bpm`].filter(Boolean).join(' · '));
    drawer.el.style.setProperty('--beat', `${(60 / summary.bpm).toFixed(3)}s`);
    disc.classList.toggle('is-paused', !summary.live);
    for (const b of [pillMute, volumeMute]) {
      b.setPressed(muted);
      b.setIcon(muted ? 'mute' : 'volume');
      b.setLabel(muted ? 'Unmute' : 'Mute');
    }
    volume.set(state.audio.volume);
    beatSync.set(sync);
    beatSync.setHint(sync ? `Every move locks to ${Math.round(summary.bpm)} bpm` : 'Dancers keep their own tempo');

    const forCurrent = st.state !== 'idle' && st.songId === songId;
    for (const row of rows) {
      const current = row.id === songId;
      row.button.setAttribute('aria-current', String(current));
      const loading = current && forCurrent && st.state === 'loading';
      const failed = current && forCurrent && st.state === 'error';
      row.button.classList.toggle('is-loading', loading);
      row.button.classList.toggle('is-error', failed);
      row.button.setAttribute('aria-busy', String(loading));
      if (current && row.id !== null && !loading && !failed) {
        if (trackLevels.parentElement !== row.state) row.state.replaceChildren(trackLevels);
      } else {
        const glyph = failed ? 'warn' : row.id === null ? 'mute' : 'play';
        const existing = row.state.firstElementChild;
        if (!existing || existing.getAttribute('data-glyph') !== glyph) {
          const svg = icon(glyph);
          svg.setAttribute('data-glyph', glyph);
          row.state.replaceChildren(svg);
        }
      }
    }
    if (songId !== null && forCurrent && st.state === 'error') {
      status.textContent = `“${summary.title}” could not play: ${st.message}`;
      status.hidden = false;
      status.classList.add('is-error');
    } else if (songId !== null && forCurrent && st.state === 'loading') {
      status.textContent = `Loading “${summary.title}”…`;
      status.hidden = false;
      status.classList.remove('is-error');
    } else {
      status.textContent = '';
      status.hidden = true;
      status.classList.remove('is-error');
    }
    // Animate only while the bars can be seen: past the splash, controls shown, not in view-only mode.
    live = summary.live && state.ui.entered && !state.ui.uiHidden && !state.ui.viewOnly;
    updateLoop();
  };

  // ── Level bars ──
  const bars: HTMLElement[] = [...Array.from(pillLevels.children), ...Array.from(trackLevels.children)] as HTMLElement[];
  const heights = new Float32Array(bars.length);
  const steps = new Int16Array(bars.length).fill(-1);
  const reduced = typeof matchMedia === 'function' ? matchMedia(REDUCED_MOTION) : null;
  let frame = 0;
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    levelBarHeights(audio.levels(), now / 1000, heights);
    for (let i = 0; i < bars.length; i++) {
      const step = levelStep(heights[i]!);
      if (step === steps[i]) continue;
      steps[i] = step;
      bars[i]!.style.setProperty('--lv', LEVEL_VALUES[step]!);
    }
  };
  function updateLoop(): void {
    const run = live && !reduced?.matches && document.visibilityState === 'visible';
    for (const el of [pillLevels, trackLevels]) {
      el.classList.toggle('is-live', run);
      el.classList.toggle('is-paused', !live);
    }
    if (run && frame === 0) {
      frame = requestAnimationFrame(tick);
    } else if (!run && frame !== 0) {
      cancelAnimationFrame(frame);
      frame = 0;
      steps.fill(-1);
    }
  }
  scope.add(() => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  });
  scope.on(document, 'visibilitychange', updateLoop);
  if (reduced) {
    const onChange = () => updateLoop();
    reduced.addEventListener('change', onChange);
    scope.add(() => reduced.removeEventListener('change', onChange));
  }

  // ── Subscriptions ──
  scope.add(registry.subscribe(renderList));
  scope.add(audio.subscribe(renderState));
  scope.add(
    ctx.watch(
      (s) => s.audio,
      (next, previous) => {
        // A song chosen from outside the drawer (a loaded or shared scene) brings its tab forward.
        if (next.songId !== previous?.songId) showTabOfCurrent();
        renderState();
      },
      { immediate: false },
    ),
  );
  scope.add(
    ctx.watch(
      (s) => s.ui.entered && !s.ui.uiHidden && !s.ui.viewOnly,
      () => renderState(),
      { immediate: false },
    ),
  );
  renderList();
  showTabOfCurrent();

  return {
    destroy() {
      scope.dispose();
      rowScope.dispose();
      for (const c of [pillMute, volumeMute, volume, beatSync, tabs]) c.destroy();
      drawer.destroy();
      drawer.el.remove();
    },
  };
}
