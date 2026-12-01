import { describe, expect, it } from 'vitest';
import { formatDuration, formatBpm, groupByAlbum, levelBarHeights, levelStep, LEVEL_FLOOR, LEVEL_STEPS, musicSummary, songVibe, tabOf } from '../../../src/ui/panels/music/model';
import { alternativeAngles, validateTitle } from '../../../src/ui/panels/saveDialog/angles';
import { dancerCount, formatRelative } from '../../../src/ui/panels/libraryDialog/relative';
import { describeLinkLength } from '../../../src/ui/panels/shareDialog/link';
import { BACKDROP_GROUPS, fitView, presetsOfKind, sceneSummary } from '../../../src/ui/panels/scene/model';
import { BACKGROUNDS } from '../../../src/stage/backgrounds';
import { SCENE_DEFAULTS } from '../../../src/config';
import type { SongDef } from '../../../src/types';

const song = (over: Partial<SongDef> = {}): SongDef => ({ id: 'builtin:x', source: 'builtin', title: 'X', ...over });

describe('music model', () => {
  it('formats durations and tempos', () => {
    expect(formatDuration(168)).toBe('2:48');
    expect(formatDuration(59.6)).toBe('1:00');
    expect(formatDuration(undefined)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatBpm(117.6)).toBe('118');
    expect(formatBpm(undefined)).toBe('');
  });

  it('describes a song', () => {
    expect(songVibe(song({ vibe: 'Synthwave' }))).toBe('Synthwave');
    expect(songVibe(song({ vibe: 'Funk', artist: 'Me' }))).toBe('Funk · Me');
    // A recording names its album; the built-ins' grouping label is not an album.
    expect(songVibe(song({ source: 'library', artist: 'The Thunes', category: 'Practice' }))).toBe('The Thunes · Practice');
    expect(songVibe(song({ vibe: 'House', category: 'Built-in' }))).toBe('House');
    expect(songVibe(song({ source: 'library' }))).toBe('');
  });

  it('puts recordings and synth tracks in separate tabs', () => {
    expect(tabOf(song())).toBe('synth');
    expect(tabOf(song({ source: 'library' }))).toBe('band');
  });

  it('groups songs by album, newest album first, keeping track order', () => {
    const lib = (id: string, category?: string, year?: number) => song({ id, source: 'library', category, year });
    const groups = groupByAlbum([lib('a1', 'Older', 2025), lib('a2', 'Older', 2025), lib('loose'), lib('b1', 'Newer', 2026), lib('c1', 'Undated'), lib('b2', 'Newer')]);
    expect(groups.map((g) => [g.album, g.year, g.songs.map((s) => s.id)])).toEqual([
      ['Newer', 2026, ['b1', 'b2']],
      ['Older', 2025, ['a1', 'a2']],
      ['', undefined, ['loose']],
      ['Undated', undefined, ['c1']],
    ]);
    expect(groupByAlbum([])).toEqual([]);
  });

  it('summarises status for the pill', () => {
    const s = song({ id: 'a', bpm: 104 });
    expect(musicSummary({ song: s, songId: 'a', status: { state: 'playing', songId: 'a', bpm: 104 }, muted: false, entered: true })).toMatchObject({
      meta: 'Now playing · 104 bpm',
      live: true,
    });
    expect(musicSummary({ song: s, songId: 'a', status: { state: 'loading', songId: 'a' }, muted: false, entered: true }).meta).toBe('Loading…');
    expect(musicSummary({ song: s, songId: 'a', status: { state: 'error', songId: 'a', message: 'x' }, muted: false, entered: true }).meta).toBe('Could not play');
    expect(musicSummary({ song: s, songId: 'a', status: { state: 'playing', songId: 'a', bpm: 104 }, muted: true, entered: true })).toMatchObject({ live: false, meta: 'Muted · 104 bpm' });
    // A status for another song does not count.
    expect(musicSummary({ song: s, songId: 'a', status: { state: 'playing', songId: 'b', bpm: 90 }, muted: false, entered: true }).live).toBe(false);
    expect(musicSummary({ song: undefined, songId: null, status: { state: 'idle' }, muted: false, entered: true })).toMatchObject({ title: 'No music', live: false });
  });

  it('computes bar heights within range without allocating', () => {
    const out = new Float32Array(7);
    const same = levelBarHeights({ level: 0, bass: 0, mid: 0, treble: 0 }, 1, out);
    expect(same).toBe(out);
    for (const v of out) expect(v).toBeCloseTo(LEVEL_FLOOR, 5);
    levelBarHeights({ level: 1, bass: 1, mid: 1, treble: 1 }, 2, out);
    for (const v of out) {
      expect(v).toBeGreaterThan(0.8);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(levelStep(0)).toBe(0);
    expect(levelStep(1)).toBe(LEVEL_STEPS);
    expect(levelStep(2)).toBe(LEVEL_STEPS);
  });
});

describe('save dialog helpers', () => {
  it('validates titles', () => {
    expect(validateTitle('  My   crew ')).toEqual({ ok: true, title: 'My crew' });
    expect(validateTitle('   ').ok).toBe(false);
    expect(validateTitle('x'.repeat(61)).ok).toBe(false);
    expect(validateTitle('x'.repeat(60)).ok).toBe(true);
  });
  it('makes two different angles around the same target', () => {
    const pose = { position: [0, 1.9, 7.5] as [number, number, number], target: [0, 1, 0] as [number, number, number] };
    const [a, b] = alternativeAngles(pose);
    for (const p of [a, b]) {
      expect(p.target).toEqual(pose.target);
      expect(p.position.every(Number.isFinite)).toBe(true);
      expect(p.position[1]).toBeGreaterThan(0.29);
      expect(p.position).not.toEqual(pose.position);
    }
    expect(a.position).not.toEqual(b.position);
    // Side view really is off to the side.
    expect(Math.abs(a.position[0])).toBeGreaterThan(2);
  });
});

describe('library helpers', () => {
  const now = new Date(2026, 10, 17, 15, 0).getTime();
  it('formats relative dates', () => {
    expect(formatRelative(now - 10_000, now)).toBe('just now');
    expect(formatRelative(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe('3 hours ago');
    expect(formatRelative(new Date(2026, 10, 16, 20, 0).getTime(), now)).toBe('yesterday');
    expect(formatRelative(new Date(2026, 10, 13, 9, 0).getTime(), now)).toBe('4 days ago');
    expect(formatRelative(new Date(2026, 2, 12).getTime(), now)).toBe('12 Mar');
    expect(formatRelative(new Date(2025, 2, 12).getTime(), now)).toBe('12 Mar 2025');
  });
  it('counts dancers', () => {
    expect(dancerCount(0)).toBe('Empty stage');
    expect(dancerCount(1)).toBe('1 dancer');
    expect(dancerCount(3)).toBe('3 dancers');
  });
});

describe('share helpers', () => {
  it('words the link length', () => {
    expect(describeLinkLength(1234)).toEqual({ text: '1,234 characters', long: false });
    expect(describeLinkLength(5000).long).toBe(true);
  });
});

describe('scene helpers', () => {
  it('groups every preset exactly once', () => {
    const total = BACKDROP_GROUPS.reduce((n, g) => n + presetsOfKind(BACKGROUNDS, g.kind).length, 0);
    expect(total).toBe(BACKGROUNDS.length);
  });
  it('summarises the scene', () => {
    expect(sceneSummary(SCENE_DEFAULTS, 'Last Light')).toBe('Last Light');
    expect(sceneSummary({ ...SCENE_DEFAULTS, cameraLoop: true }, 'Forest')).toBe('Forest · orbit on');
  });
  it('moves a suggested view back on portrait screens only', () => {
    const view = { position: [0, 2, 10] as [number, number, number], target: [0, 1, 0] as [number, number, number] };
    expect(fitView(view, 16 / 9)).toBe(view);
    const tall = fitView(view, 0.5);
    expect(tall.target).toEqual(view.target);
    expect(tall.position[2]).toBeGreaterThan(view.position[2]);
  });
});
