/** The scene the app opens on: a small crew already dancing in the forest to one of the band's songs. */
import { AUDIO_DEFAULTS, FALLBACK_CHARACTER_ID } from '../config';
import type { SceneDocument } from '../types';
import { defaultDancer, emptyDocument } from './serialize';

/** The song the starter scene plays: "Trog" from Practice, which has the clearest beat of the album. */
export const STARTER_SONG_ID = 'library:practice-06-trog';

/** The backdrop the starter scene opens on: the forest clearing (a place id from stage/backgrounds.ts). */
export const STARTER_BACKGROUND_ID = 'forest';

/**
 * The starter crew, front row first. Jack and Luc are files in
 * public/assets/characters; `standIn` is the built-in character used when a
 * file is not there.
 */
const CREW = [
  { id: 'd1', character: 'library:jack', standIn: FALLBACK_CHARACTER_ID, dance: 'builtin:groove', x: -0.7, z: 0.2, rotation: 0 },
  { id: 'd2', character: 'library:luc', standIn: 'builtin:toy', dance: 'builtin:hands-up', x: 0.7, z: 0.2, rotation: 0 },
  { id: 'd3', character: 'builtin:robot', standIn: 'builtin:robot', dance: 'builtin:robot', x: -2.1, z: -0.6, rotation: 14 },
  { id: 'd4', character: 'builtin:lanky', standIn: 'builtin:lanky', dance: 'builtin:disco-point', x: 2.1, z: -0.6, rotation: -14 },
] as const;

export interface StarterOptions {
  /** Pass true on tall screens: the camera starts further back so the whole crew fits the narrow view. */
  portrait?: boolean;
  /** Whether a character or song id is in the catalogue. Anything that is not is replaced by a built-in. Default: everything is. */
  has?: (kind: 'character' | 'song', id: string) => boolean;
}

export function starterDocument(options: StarterOptions = {}): SceneDocument {
  const has = options.has ?? (() => true);
  const document = emptyDocument();
  if (options.portrait) document.camera = { position: [0, 2.6, 14], target: [0, 1, 0] };
  document.scene.background = STARTER_BACKGROUND_ID;
  document.audio.songId = has('song', STARTER_SONG_ID) ? STARTER_SONG_ID : AUDIO_DEFAULTS.songId;
  document.dancers = CREW.map((member) => ({
    ...defaultDancer(member.id, has('character', member.character) ? member.character : member.standIn, member.dance),
    x: member.x,
    z: member.z,
    rotation: member.rotation,
  }));
  return document;
}
