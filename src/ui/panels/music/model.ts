/**
 * Pure helpers for the music drawer: the two tabs and their album groups,
 * text for the pill and the track rows, and the level-bar heights computed
 * from the audio engine's levels.
 */
import { DEFAULT_BPM } from '../../../config';
import type { AudioLevels, AudioStatus, SongDef } from '../../../types';

/** "2:48" for 168 s; '' when unknown. */
export function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Tempo label for a track row ('' when unknown). */
export function formatBpm(bpm: number | undefined): string {
  return bpm !== undefined && Number.isFinite(bpm) && bpm > 0 ? String(Math.round(bpm)) : '';
}

/** The drawer's tabs: the band's recordings (library files) and the synthesised built-ins. */
export type MusicTab = 'band' | 'synth';

/** The tab a song is listed under. */
export function tabOf(song: Pick<SongDef, 'source'>): MusicTab {
  return song.source === 'builtin' ? 'synth' : 'band';
}

export interface AlbumGroup {
  /** Album title ('' for songs that name none). */
  album: string;
  year: number | undefined;
  songs: SongDef[];
}

/**
 * Songs grouped by album (their `category`), newest album first. Albums
 * without a year, and songs without an album, follow in catalogue order.
 * Songs keep their catalogue order inside an album.
 */
export function groupByAlbum(songs: readonly SongDef[]): AlbumGroup[] {
  const groups = new Map<string, AlbumGroup>();
  for (const song of songs) {
    const album = song.category?.trim() ?? '';
    let group = groups.get(album);
    if (!group) groups.set(album, (group = { album, year: undefined, songs: [] }));
    group.songs.push(song);
    if (song.year !== undefined && (group.year === undefined || song.year > group.year)) group.year = song.year;
  }
  // Array.prototype.sort is stable, so equal years keep catalogue order.
  return [...groups.values()].sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity));
}

/** One line about a song for the drawer's header: its vibe, artist and album. */
export function songVibe(song: SongDef): string {
  const album = song.source === 'builtin' ? undefined : song.category;
  return [song.vibe, song.artist, album].filter((p): p is string => typeof p === 'string' && p.trim() !== '').join(' · ');
}

export interface MusicSummaryInput {
  song: SongDef | undefined;
  /** The chosen id (may be set while `song` is unknown, e.g. a file that has since been removed). */
  songId: string | null;
  status: AudioStatus;
  muted: boolean;
  /** The splash has been dismissed (audio may be running). */
  entered: boolean;
}

export interface MusicSummary {
  title: string;
  meta: string;
  /** The tempo to show and to animate with. */
  bpm: number;
  /** Music is audible right now. */
  live: boolean;
}

/** Title and status line for the collapsed pill. */
export function musicSummary(input: MusicSummaryInput): MusicSummary {
  const { song, songId, status, muted, entered } = input;
  if (songId === null) return { title: 'No music', meta: 'Pick a track', bpm: DEFAULT_BPM, live: false };
  const title = song?.title ?? 'Missing track';
  const forThis = status.state !== 'idle' && status.songId === songId;
  const bpm = forThis && status.state === 'playing' ? status.bpm : (song?.bpm ?? DEFAULT_BPM);
  const tempo = `${Math.round(bpm)} bpm`;
  if (forThis && status.state === 'error') return { title, meta: 'Could not play', bpm, live: false };
  if (forThis && status.state === 'loading') return { title, meta: 'Loading…', bpm, live: false };
  if (muted) return { title, meta: `Muted · ${tempo}`, bpm, live: false };
  if (forThis && status.state === 'playing') return { title, meta: `Now playing · ${tempo}`, bpm, live: true };
  return { title, meta: entered ? tempo : `Ready · ${tempo}`, bpm, live: false };
}

/** Quantisation steps for bar heights (only changed steps touch the DOM). */
export const LEVEL_STEPS = 24;
/** Bars never collapse completely, so they still read as bars. */
export const LEVEL_FLOOR = 0.12;

/**
 * Heights (0..1) for `out.length` level bars from the engine's levels.
 * Bars alternate between bass, mid, treble and overall loudness, with a small
 * per-bar wobble over `time` so equal bands do not move in lockstep.
 */
export function levelBarHeights(levels: AudioLevels, time: number, out: Float32Array): Float32Array {
  for (let i = 0; i < out.length; i++) {
    const band = i % 4;
    const raw = band === 0 ? levels.bass : band === 1 ? levels.mid : band === 2 ? levels.treble : levels.level;
    const wobble = 0.85 + 0.15 * Math.sin(time * (5 + i * 1.7) + i * 2.1);
    const v = Math.min(1, Math.max(0, raw * 1.35 * wobble));
    out[i] = LEVEL_FLOOR + (1 - LEVEL_FLOOR) * v;
  }
  return out;
}

/** Height → step index 0..LEVEL_STEPS. */
export function levelStep(height: number): number {
  return Math.min(LEVEL_STEPS, Math.max(0, Math.round(height * LEVEL_STEPS)));
}
