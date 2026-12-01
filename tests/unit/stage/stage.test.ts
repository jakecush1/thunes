import { describe, expect, it } from 'vitest';
import { SCENE_DEFAULTS } from '../../../src/config';
import { BACKGROUNDS, DEFAULT_BACKGROUND_ID, getBackground, resolveBackground } from '../../../src/stage/backgrounds';
import { hexToRgb } from '../../../src/stage/color';
import { FOG_DENSITY, fogVeil } from '../../../src/stage/lighting';
import { bufferSize, qualitySettings } from '../../../src/stage/quality';

describe('colour helpers', () => {
  it('parses hex colours', () => {
    expect(hexToRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb('fff')).toEqual([1, 1, 1]);
    expect(hexToRgb('nonsense')).toEqual([0, 0, 0]);
  });
});

describe('backdrop presets', () => {
  it('has four skies and four places with unique ids and names', () => {
    expect(BACKGROUNDS.length).toBe(8);
    expect(new Set(BACKGROUNDS.map((p) => p.id)).size).toBe(BACKGROUNDS.length);
    expect(new Set(BACKGROUNDS.map((p) => p.name)).size).toBe(BACKGROUNDS.length);
    const count = (kind: string) => BACKGROUNDS.filter((p) => p.kind === kind).length;
    expect(count('sky')).toBe(4);
    expect(count('place')).toBe(4);
  });
  it('gives every place its scenery, and no scenery to the skies', () => {
    const places = BACKGROUNDS.filter((p) => p.kind === 'place');
    expect(places.map((p) => p.place).sort()).toEqual(['city', 'desert', 'forest', 'ocean']);
    expect(BACKGROUNDS.filter((p) => p.kind !== 'place').every((p) => p.place === undefined)).toBe(true);
  });
  it('includes the default from config', () => {
    expect(SCENE_DEFAULTS.background).toBe(DEFAULT_BACKGROUND_ID);
    expect(BACKGROUNDS.some((p) => p.id === SCENE_DEFAULTS.background)).toBe(true);
  });
  it('gives every preset a sky, a swatch and well-formed colours', () => {
    const hex = /^#[0-9a-f]{6}$/;
    for (const p of BACKGROUNDS) {
      expect(p.swatch.length).toBeGreaterThan(3);
      expect(['stars', 'sunset', 'clouds', 'aurora']).toContain(p.sky);
      for (const c of [p.ground, p.fog, p.floor.line, p.floor.accent, p.floor.glow, p.light.key, p.light.fill, p.light.bounce, p.light.rim]) {
        expect(c).toMatch(hex);
      }
      expect(p.floor.shadow).toBeGreaterThan(0);
      expect(p.floor.shadow).toBeLessThanOrEqual(1);
    }
  });
  it('gives every sky its own pair of tile colours, distinct from each other', () => {
    for (const p of BACKGROUNDS.filter((b) => b.kind === 'sky')) expect(p.floor.line).not.toBe(p.floor.accent);
  });
  it('falls back to the default for unknown ids, including backdrops that were removed', () => {
    expect(getBackground('nope').id).toBe(DEFAULT_BACKGROUND_ID);
    for (const gone of ['club', 'mint', 'white', 'custom']) expect(resolveBackground({ background: gone }).id).toBe(DEFAULT_BACKGROUND_ID);
    expect(resolveBackground({ background: 'forest' }).id).toBe('forest');
  });
});

describe('quality', () => {
  it('maps levels to pixel ratio and shadows', () => {
    expect(qualitySettings('low', 3)).toEqual({ pixelRatio: 1, shadows: false, shadowMapSize: 0 });
    expect(qualitySettings('medium', 3)).toEqual({ pixelRatio: 1.5, shadows: true, shadowMapSize: 2048 });
    expect(qualitySettings('high', 3)).toEqual({ pixelRatio: 2, shadows: true, shadowMapSize: 4096 });
    expect(qualitySettings('high', 1).pixelRatio).toBe(1);
    expect(qualitySettings('medium', 1.25).pixelRatio).toBe(1.25);
    expect(qualitySettings('medium', 0.5).pixelRatio).toBe(1);
    expect(qualitySettings('medium', Number.NaN).pixelRatio).toBe(1);
  });
  it('keeps the drawing buffer positive and within the size limit', () => {
    expect(bufferSize(0, 0, 2)).toEqual({ width: 1, height: 1, pixelRatio: 2 });
    expect(bufferSize(800.7, 600.2, 1.5)).toEqual({ width: 800, height: 600, pixelRatio: 1.5 });
    const capped = bufferSize(4000, 1000, 2, 4096);
    expect(capped.pixelRatio).toBeCloseTo(1.024, 6);
    expect(capped.width * capped.pixelRatio).toBeLessThanOrEqual(4096);
  });
});

describe('fog', () => {
  it('is a faint depth cue: it barely touches a dancer at the stage centre', () => {
    const transmission = (density: number, distance: number) => Math.exp(-((density * distance) ** 2));
    expect(transmission(FOG_DENSITY, 8)).toBeGreaterThan(0.95);
  });
  it('veils the sky between 0 and 1', () => {
    expect(fogVeil(0)).toBe(0);
    expect(fogVeil(1)).toBeGreaterThan(0.99);
    expect(fogVeil(FOG_DENSITY)).toBeGreaterThan(0);
    expect(fogVeil(FOG_DENSITY)).toBeLessThan(0.2);
  });
});
