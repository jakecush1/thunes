/**
 * The app's asset registry: the built-in placeholders plus the files dropped
 * into public/assets (listed at build time by scripts/vite/thunes-assets.ts).
 */
import discovered from 'virtual:thunes-assets';
import { discoveredToDefs } from './discovered';
import type { DiscoveredAssets } from './discovered';
import { createFileLoaders } from './loaders';
import { createRegistry } from './registry';
import type { RegistryHandle } from './registry';

export interface AppRegistryOptions {
  /** Library listing (default: the files found in public/assets at build time). */
  discovered?: Partial<DiscoveredAssets>;
}

/** The registry plus what was learned while listing the library. */
export interface AppRegistry extends RegistryHandle {
  /** Library files that were skipped, with readable reasons. */
  readonly libraryProblems: readonly { file: string; reason: string }[];
}

/** Creates the registry with built-ins, library files and file loaders. */
export function createAppRegistry(options: AppRegistryOptions = {}): AppRegistry {
  const registry = createRegistry();

  const library = discoveredToDefs(options.discovered ?? discovered);
  for (const problem of library.problems) console.warn(`[assets] public/assets/${problem.file} was skipped: ${problem.reason}`);
  registry.register({ characters: library.characters, dances: library.dances, songs: library.songs });
  registry.setLoaders(createFileLoaders());

  return Object.assign(registry, { libraryProblems: library.problems });
}

export { createRegistry } from './registry';
export type { RegistryHandle, RegistryLoaders, RegistryOptions } from './registry';
export { discoveredToDefs } from './discovered';
export type { AssetMeta, DiscoveredAssets, DiscoveredFile, LibraryDefs } from './discovered';
