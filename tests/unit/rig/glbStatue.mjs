/**
 * Reads the meshes of a .glb file in Node without decoding its images: nodes
 * with their transforms, one Mesh per primitive (positions, normals, UVs,
 * indices) and one plain material per glTF material. Enough to feed the
 * auto-rigger the way GLTFLoader would. Plain JavaScript because the project
 * has no Node type declarations; the types are in glbStatue.d.mts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const COMPONENTS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** The statue in a project file (path relative to the repository root), or null when the file does not exist. */
export function readStatue(relativePath) {
  const file = path.join(ROOT, relativePath);
  if (!fs.existsSync(file)) return null;
  const data = fs.readFileSync(file);
  if (data.readUInt32LE(0) !== 0x46546c67) throw new Error(`${relativePath} is not a GLB file`);
  const jsonLength = data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8'));
  const binStart = 20 + jsonLength + 8;
  const bin = data.subarray(binStart, binStart + data.readUInt32LE(20 + jsonLength));

  const accessor = (index) => {
    const a = json.accessors[index];
    const view = json.bufferViews[a.bufferView];
    const Type = COMPONENTS[a.componentType];
    const size = SIZES[a.type];
    const stride = view.byteStride ?? Type.BYTES_PER_ELEMENT * size;
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = new Type(a.count * size);
    const reader = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < size; c++) {
        const at = start + i * stride + c * Type.BYTES_PER_ELEMENT;
        out[i * size + c] =
          Type === Float32Array ? reader.getFloat32(at, true) : Type === Uint32Array ? reader.getUint32(at, true) : Type === Uint16Array ? reader.getUint16(at, true) : Type === Int16Array ? reader.getInt16(at, true) : Type === Int8Array ? reader.getInt8(at) : reader.getUint8(at);
      }
    }
    return new THREE.BufferAttribute(out, size);
  };

  const materials = (json.materials ?? []).map((m) => {
    const material = new THREE.MeshStandardMaterial();
    material.name = m.name ?? '';
    return material;
  });
  const build = (index) => {
    const def = json.nodes[index];
    const node = new THREE.Group();
    node.name = def.name ?? '';
    if (def.matrix) node.applyMatrix4(new THREE.Matrix4().fromArray(def.matrix));
    if (def.translation) node.position.fromArray(def.translation);
    if (def.rotation) node.quaternion.fromArray(def.rotation);
    if (def.scale) node.scale.fromArray(def.scale);
    if (def.mesh !== undefined) {
      json.meshes[def.mesh].primitives.forEach((primitive, i) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', accessor(primitive.attributes.POSITION));
        if (primitive.attributes.NORMAL !== undefined) geometry.setAttribute('normal', accessor(primitive.attributes.NORMAL));
        if (primitive.attributes.TEXCOORD_0 !== undefined) geometry.setAttribute('uv', accessor(primitive.attributes.TEXCOORD_0));
        if (primitive.indices !== undefined) geometry.setIndex(accessor(primitive.indices));
        const mesh = new THREE.Mesh(geometry, materials[primitive.material] ?? new THREE.MeshStandardMaterial());
        mesh.name = `${json.meshes[def.mesh].name ?? 'mesh'}_${i}`;
        node.add(mesh);
      });
    }
    for (const child of def.children ?? []) node.add(build(child));
    return node;
  };
  const root = new THREE.Group();
  root.name = 'Scene';
  for (const index of json.scenes[json.scene ?? 0].nodes) root.add(build(index));
  return root;
}
