import type * as THREE from 'three';

/** The meshes of a .glb file in the repository (path relative to its root) as a node hierarchy, or null when the file does not exist. Textures are skipped. */
export function readStatue(relativePath: string): THREE.Group | null;
