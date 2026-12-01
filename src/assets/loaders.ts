/**
 * Loaders for file-based definitions (the library files in public/assets), in
 * the shape the registry expects. The model code (three.js loaders) is
 * imported on first use, so it stays out of the initial bundle.
 */
import { compileScheme } from '../dances/compile';
import { validateScheme } from '../dances/scheme';
import type { CharacterAsset, CharacterDef, DanceAsset, DanceDef, ModelFormat, SongDef } from '../types';
import { extensionOf } from './formats';
import type { DanceSource } from './models';
import type { RegistryLoaders } from './registry';

/** The registry loaders, all present. */
export interface FileLoaders extends RegistryLoaders {
  character(def: CharacterDef): Promise<CharacterAsset>;
  dance(def: DanceDef): Promise<DanceAsset>;
  song(def: SongDef): Promise<ArrayBuffer>;
}

function modelFormatOf(def: { format?: string; url?: string; name: string }): ModelFormat {
  const format = def.format ?? extensionOf((def.url ?? '').split(/[?#]/)[0] ?? '');
  if (format === 'glb' || format === 'gltf' || format === 'fbx' || format === 'bvh') return format;
  throw new Error(`"${def.name}" cannot be loaded: unsupported file type "${format}".`);
}

/** Creates the loaders for definitions that have a `url`. */
export function createFileLoaders(): FileLoaders {
  const danceSources = new Map<string, Promise<DanceSource>>();

  return {
    async character(def) {
      if (!def.url) throw new Error(`"${def.name}" has no file.`);
      const format = modelFormatOf(def);
      const models = await import('./models');
      return models.buildCharacterAsset(def, await models.loadModel({ url: def.url, name: def.name }, format));
    },

    async dance(def) {
      const url = def.url;
      if (!url) throw new Error(`"${def.name}" has no file.`);
      if (def.format === 'json') {
        let scheme;
        try {
          scheme = validateScheme((await (await fetch(url)).json()) as unknown);
        } catch (error) {
          throw new Error(`"${def.name}" is not a usable dance scheme: ${error instanceof Error ? error.message : String(error)}`);
        }
        const { clip, rig } = compileScheme(scheme, { name: def.id });
        return { def, clip, rig, duration: clip.duration, bpm: def.bpm ?? scheme.bpm, beats: def.beats ?? scheme.beats };
      }
      const format = modelFormatOf(def);
      const models = await import('./models');
      let pending = danceSources.get(url);
      if (!pending) {
        pending = models.loadModel({ url, name: def.name }, format).then((model) => models.buildDanceSource(model, def.name));
        danceSources.set(url, pending);
        pending.catch(() => {
          if (danceSources.get(url) === pending) danceSources.delete(url);
        });
      }
      return models.buildDanceAsset(def, await pending);
    },

    async song(def) {
      if (!def.url) throw new Error(`"${def.title}" has no audio source.`);
      const response = await fetch(def.url);
      if (!response.ok) throw new Error(`Could not download "${def.title}" (HTTP ${response.status}).`);
      return response.arrayBuffer();
    },
  };
}
