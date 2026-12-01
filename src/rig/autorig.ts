/**
 * Auto-rigging: gives a character model that has meshes but no skeleton a
 * humanoid skeleton and skin weights, so that every dance plays on it.
 *
 * The model must be a statue of a person standing upright (Y up) in a T-pose:
 * arms stretched out to the sides, legs side by side. Which way it faces and
 * how big it is do not matter.
 *
 * What happens:
 *   1. Every mesh is baked into one space and its surface is sampled, so that
 *      measurements do not depend on how many vertices the model has.
 *   2. The frame is found: the arm span gives the left-right axis, the toes
 *      (and any small patch stuck on the front of the head, such as a face
 *      photo) give the facing.
 *   3. Joints are placed from the body's own landmarks (arm line, chest width,
 *      neck, crotch, feet) with human proportions in between.
 *   4. Every vertex gets up to four bone weights that depend on its position
 *      only, so coincident vertices (UV seams, overlays) always move together.
 *
 * The result is in model space (Y up, facing +Z, the character's left at +X,
 * soles on y = 0, hips over the origin) with bones named canonically, so it
 * goes through the same pipeline as a file that came with a skeleton.
 *
 * Pure geometry: no WebGL, so it runs in Node.
 */
import * as THREE from 'three';
import { BONE_PARENT } from './bones';
import { CANONICAL_BODY_BONES } from './canonical';
import type { CanonicalBodyBone } from './canonical';

export interface AutoRigOptions {
  /** Height of the result in metres (default 1.75). */
  height?: number;
  /** Number of surface samples the measurements use (default 24000). */
  samples?: number;
}

export interface AutoRigResult {
  /** New hierarchy in model space: the skeleton followed by one SkinnedMesh per source mesh. */
  root: THREE.Group;
  /** Every canonical body bone and end marker. */
  bones: Record<CanonicalBodyBone, THREE.Bone>;
  /** The skeleton all meshes are bound to; bone order is CANONICAL_BODY_BONES. */
  skeleton: THREE.Skeleton;
  meshes: THREE.SkinnedMesh[];
  /** Rest joint positions in model space, metres. */
  joints: Record<CanonicalBodyBone, THREE.Vector3>;
  /** The source-space directions that became +X (the character's left), +Y (up) and +Z (forward). */
  frame: { left: THREE.Vector3; up: THREE.Vector3; forward: THREE.Vector3 };
}

/** Thrown with a reason fit to show to the user ("it …") when a model cannot be rigged automatically. */
export class AutoRigError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'AutoRigError';
  }
}

const DEFAULT_HEIGHT = 1.75;
const DEFAULT_SAMPLES = 24000;
const BONE_INDEX = Object.fromEntries(CANONICAL_BODY_BONES.map((name, index) => [name, index])) as Record<CanonicalBodyBone, number>;

// Human proportions used between measured landmarks (fractions of the stature unless noted).
/** Shoulder joint to elbow, as a fraction of shoulder joint to fingertips. */
const ELBOW_ALONG_ARM = 0.4;
/** Shoulder joint to wrist, as a fraction of shoulder joint to fingertips. */
const WRIST_ALONG_ARM = 0.75;
const SHOULDER_HALF_WIDTH = 0.109;
/** Steepest rise or fall of an arm (per unit of reach) that still counts as a T-pose. */
const MAX_ARM_SLOPE = 0.45;
/** How far above the centre of the arm the shoulder joint sits, in arm radii. */
const SHOULDER_LIFT = 0.3;
const CROTCH_HEIGHT = 0.465;
/** Height of the shoulder joints on an adult. */
const SHOULDER_HEIGHT = 0.806;
/** The hip sockets lie in this range on an adult (scaled by how high the shoulders really are). */
const SOCKET_HEIGHT = [0.5, 0.54] as const;
/** Hip socket above the crotch, and the Hips joint above the socket. */
const SOCKET_ABOVE_CROTCH = 0.055;
const HIPS_ABOVE_SOCKET = 0.03;
/** Ankle height as a fraction of the hip socket height. */
const ANKLE_OF_SOCKET = 0.1;
/** Underside of the chin above the shoulder line when no neck can be found. */
const CHIN_ABOVE_SHOULDER = 0.06;
/** Head joint (base of the skull) above the underside of the chin. */
const HEAD_ABOVE_CHIN = 0.012;
/** Spine, Spine1 and Spine2 between the Hips joint (0) and the Neck joint (1). */
const SPINE_FRACTIONS = [0.1875, 0.4167, 0.6667] as const;

/** True when the hierarchy has at least one mesh and neither a skinned mesh nor a bone: a statue. */
export function isUnrigged(root: THREE.Object3D): boolean {
  let meshes = 0;
  let rigged = false;
  root.traverse((node) => {
    const flagged = node as THREE.Object3D & { isSkinnedMesh?: boolean; isBone?: boolean; isMesh?: boolean };
    if (flagged.isSkinnedMesh || flagged.isBone) rigged = true;
    else if (flagged.isMesh) meshes++;
  });
  return meshes > 0 && !rigged;
}

// ————————————————————————————————————————————————————————————————————————
// Small helpers

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth step from 0 (v ≤ a) to 1 (v ≥ b). */
function ramp(a: number, b: number, v: number): number {
  if (!(b > a)) return v >= b ? 1 : 0;
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The value below which `fraction` of the values lie. */
function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[clamp(Math.round(fraction * (sorted.length - 1)), 0, sorted.length - 1)]!;
}

/**
 * Moves `start` to where the values cluster: the mean of the values within
 * `window`, repeated, never further than `maxShift` from the start. Modellers
 * put extra edge loops at elbows and knees, so vertex positions cluster there.
 */
function meanShift(values: number[], start: number, window: number, maxShift: number): number {
  let centre = start;
  for (let pass = 0; pass < 4; pass++) {
    let sum = 0;
    let n = 0;
    for (const v of values) {
      if (Math.abs(v - centre) <= window) {
        sum += v;
        n++;
      }
    }
    if (n < 6) break;
    centre = clamp(sum / n, start - maxShift, start + maxShift);
  }
  return centre;
}

// ————————————————————————————————————————————————————————————————————————
// Geometry intake

interface Part {
  source: THREE.Mesh;
  /** A private copy with float positions and normals, baked into the space of the model's root. */
  geometry: THREE.BufferGeometry;
}

function toFloat(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const size = attribute.itemSize;
  const data = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i++) for (let c = 0; c < size; c++) data[i * size + c] = attribute.getComponent(i, c);
  return new THREE.BufferAttribute(data, size);
}

function flipWinding(geometry: THREE.BufferGeometry): void {
  if (!geometry.index) {
    const count = geometry.getAttribute('position').count;
    const index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
  }
  const index = geometry.index!;
  for (let i = 0; i + 2 < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  index.needsUpdate = true;
}

function collectParts(root: THREE.Object3D): Part[] {
  root.updateMatrixWorld(true);
  const parts: Part[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh & { isSkinnedMesh?: boolean };
    if (!mesh.isMesh || mesh.isSkinnedMesh) return;
    const position = mesh.geometry?.getAttribute('position');
    if (!position || position.count < 3) return;
    const geometry = mesh.geometry.clone();
    // Morph targets would not follow the baked transform; a statue has no use for them.
    geometry.morphAttributes = {};
    for (const name of ['position', 'normal', 'tangent'] as const) {
      const attribute = geometry.getAttribute(name);
      if (attribute) geometry.setAttribute(name, toFloat(attribute));
    }
    geometry.applyMatrix4(mesh.matrixWorld);
    if (mesh.matrixWorld.determinant() < 0) flipWinding(geometry);
    parts.push({ source: mesh, geometry });
  });
  return parts;
}

/** A point set: surface samples, or the vertices themselves. */
interface Cloud {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  count: number;
}

/** A piece of surface with one material: a mesh, or one material group of a mesh. Its samples are contiguous in the cloud. */
interface Patch {
  start: number;
  end: number;
  area: number;
}

function newCloud(capacity: number): Cloud {
  return { x: new Float32Array(capacity), y: new Float32Array(capacity), z: new Float32Array(capacity), count: 0 };
}

function transformCloud(cloud: Cloud, matrix: THREE.Matrix4): void {
  const e = matrix.elements;
  for (let i = 0; i < cloud.count; i++) {
    const x = cloud.x[i]!;
    const y = cloud.y[i]!;
    const z = cloud.z[i]!;
    cloud.x[i] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    cloud.y[i] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    cloud.z[i] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
  }
}

function vertexCloud(parts: readonly Part[]): Cloud {
  let total = 0;
  for (const part of parts) total += part.geometry.getAttribute('position').count;
  const cloud = newCloud(total);
  for (const part of parts) {
    const position = part.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      cloud.x[cloud.count] = position.getX(i);
      cloud.y[cloud.count] = position.getY(i);
      cloud.z[cloud.count] = position.getZ(i);
      cloud.count++;
    }
  }
  return cloud;
}

/** Points spread evenly over the surface (by area, reproducibly), grouped by patch. */
function sampleSurface(parts: readonly Part[], wanted: number): { cloud: Cloud; patches: Patch[] } {
  interface Range {
    part: Part;
    start: number;
    count: number;
  }
  const ranges: Range[] = [];
  for (const part of parts) {
    const corners = part.geometry.index ? part.geometry.index.count : part.geometry.getAttribute('position').count;
    const groups = part.geometry.groups;
    if (groups.length > 1) for (const group of groups) ranges.push({ part, start: group.start, count: Math.min(group.count, corners - group.start) });
    else ranges.push({ part, start: 0, count: corners });
  }

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const corner = (part: Part, i: number, out: THREE.Vector3): THREE.Vector3 => {
    const position = part.geometry.getAttribute('position');
    return out.fromBufferAttribute(position, part.geometry.index ? part.geometry.index.getX(i) : i);
  };
  const areaOf = (part: Part, i: number): number => {
    corner(part, i, a);
    corner(part, i + 1, b);
    corner(part, i + 2, c);
    return ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
  };

  let total = 0;
  let triangles = 0;
  const areas: number[] = [];
  for (const range of ranges) {
    let area = 0;
    for (let i = range.start; i + 2 < range.start + range.count; i += 3) {
      const one = areaOf(range.part, i);
      if (Number.isFinite(one)) area += one;
      triangles++;
    }
    areas.push(area);
    total += area;
  }
  if (!(total > 0)) throw new AutoRigError('its meshes have no surface');

  // Every triangle also contributes its centre, so small parts are never missed.
  const cloud = newCloud(wanted + triangles + ranges.length);
  const patches: Patch[] = [];
  const random = mulberry32(0x7b3a91);
  const perArea = wanted / total;
  let owed = 0;
  ranges.forEach((range, r) => {
    const start = cloud.count;
    const push = (u: number, v: number): void => {
      const w = 1 - u - v;
      cloud.x[cloud.count] = a.x * w + b.x * u + c.x * v;
      cloud.y[cloud.count] = a.y * w + b.y * u + c.y * v;
      cloud.z[cloud.count] = a.z * w + b.z * u + c.z * v;
      cloud.count++;
    };
    for (let i = range.start; i + 2 < range.start + range.count; i += 3) {
      const area = areaOf(range.part, i);
      if (!Number.isFinite(area)) continue;
      push(1 / 3, 1 / 3);
      owed += area * perArea;
      while (owed >= 1 && cloud.count < cloud.x.length) {
        owed -= 1;
        const root = Math.sqrt(random());
        const t = random();
        push(root * (1 - t), root * t);
      }
    }
    patches.push({ start, end: cloud.count, area: areas[r]! });
  });
  return { cloud, patches };
}

interface Extent {
  n: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

function extentOf(cloud: Cloud, test?: (x: number, y: number, z: number) => boolean, start = 0, end = cloud.count): Extent {
  const e: Extent = { n: 0, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = start; i < end; i++) {
    const x = cloud.x[i]!;
    const y = cloud.y[i]!;
    const z = cloud.z[i]!;
    if (test && !test(x, y, z)) continue;
    e.n++;
    if (x < e.minX) e.minX = x;
    if (x > e.maxX) e.maxX = x;
    if (y < e.minY) e.minY = y;
    if (y > e.maxY) e.maxY = y;
    if (z < e.minZ) e.minZ = z;
    if (z > e.maxZ) e.maxZ = z;
  }
  return e;
}

function collect(cloud: Cloud, pick: (x: number, y: number, z: number) => number | null): number[] {
  const out: number[] = [];
  for (let i = 0; i < cloud.count; i++) {
    const value = pick(cloud.x[i]!, cloud.y[i]!, cloud.z[i]!);
    if (value !== null) out.push(value);
  }
  return out;
}

// ————————————————————————————————————————————————————————————————————————
// The frame: which way is left, which way is forward

/**
 * The character's axes in the space of the cloud. Up is +Y. The arm span is
 * the principal horizontal axis of the upper body; the facing comes from the
 * toes (feet reach further forward of the legs than backward) and from small
 * patches stuck on the head (a face photo sits on its front).
 */
function detectFrame(cloud: Cloud, patches: readonly Patch[]): AutoRigResult['frame'] {
  const all = extentOf(cloud);
  const height = all.maxY - all.minY;
  const widest = Math.max(all.maxX - all.minX, all.maxZ - all.minZ);
  if (!(height > 0) || !Number.isFinite(height)) throw new AutoRigError('it has no height');
  if (height < widest * 0.55) throw new AutoRigError('it is not standing upright (the model must be Y-up, in a T-pose)');
  const rel = (y: number): number => (y - all.minY) / height;

  // Principal horizontal axis of the upper body.
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (let i = 0; i < cloud.count; i++) {
    const h = rel(cloud.y[i]!);
    if (h < 0.55 || h > 0.92) continue;
    sx += cloud.x[i]!;
    sz += cloud.z[i]!;
    n++;
  }
  if (n < 16) throw new AutoRigError('it has no upper body to measure');
  const mx = sx / n;
  const mz = sz / n;
  let cxx = 0;
  let cxz = 0;
  let czz = 0;
  for (let i = 0; i < cloud.count; i++) {
    const h = rel(cloud.y[i]!);
    if (h < 0.55 || h > 0.92) continue;
    const dx = cloud.x[i]! - mx;
    const dz = cloud.z[i]! - mz;
    cxx += dx * dx;
    cxz += dx * dz;
    czz += dz * dz;
  }
  let angle = 0.5 * Math.atan2(2 * cxz, cxx - czz);
  // Models are nearly always axis-aligned: do not let an asymmetric sleeve yaw the result.
  const quarter = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(angle - quarter) < THREE.MathUtils.degToRad(12)) angle = quarter;
  const side = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  const up = new THREE.Vector3(0, 1, 0);
  const depth = new THREE.Vector3().crossVectors(side, up).normalize();
  const along = (x: number, z: number): number => x * depth.x + z * depth.z;

  // Toes: the soles reach further in front of the legs than behind them.
  const sole = collect(cloud, (x, y, z) => (rel(y) < 0.04 ? along(x, z) : null));
  const legs = collect(cloud, (x, y, z) => (rel(y) > 0.08 && rel(y) < 0.3 ? along(x, z) : null));
  let vote = 0;
  if (sole.length >= 8 && legs.length >= 8) {
    const front = percentile(sole, 0.98);
    const back = percentile(sole, 0.02);
    const centre = (percentile(legs, 0.02) + percentile(legs, 0.98)) / 2;
    const span = Math.max(front - back, 1e-9);
    vote += clamp((front - centre - (centre - back)) / (0.5 * span), -1, 1);
  }

  // Small patches on the head (a face photo, glasses): they sit on its front.
  const head = extentOf(cloud, (_x, y) => rel(y) > 0.87);
  if (head.n >= 8) {
    let total = 0;
    for (const patch of patches) total += patch.area;
    const corners = [
      [head.minX, head.minZ],
      [head.minX, head.maxZ],
      [head.maxX, head.minZ],
      [head.maxX, head.maxZ],
    ].map(([x, z]) => along(x!, z!));
    const headFront = Math.max(...corners);
    const headBack = Math.min(...corners);
    const headCentre = (headFront + headBack) / 2;
    let faces = 0;
    for (const patch of patches) {
      if (patch.area > total * 0.08 || patch.end - patch.start < 3) continue;
      const box = extentOf(cloud, undefined, patch.start, patch.end);
      if (rel(box.minY) < 0.8 || Math.max(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ) > 0.25 * height) continue;
      let sum = 0;
      for (let i = patch.start; i < patch.end; i++) sum += along(cloud.x[i]!, cloud.z[i]!);
      faces += clamp((sum / (patch.end - patch.start) - headCentre) / Math.max(0.25 * (headFront - headBack), 1e-9), -1, 1);
    }
    vote += 0.75 * clamp(faces, -1, 1);
  }

  const forward = depth.multiplyScalar(vote < 0 ? -1 : 1);
  const left = new THREE.Vector3().crossVectors(up, forward).normalize();
  return { left, up, forward };
}

// ————————————————————————————————————————————————————————————————————————
// Joints

/** One arm, measured. `sign` is +1 for the character's left (+X). */
interface ArmFit {
  sign: 1 | -1;
  /** Radius of the arm tube. */
  radius: number;
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  tip: THREE.Vector3;
}

interface LegFit {
  sign: 1 | -1;
  /** Z of the ball of the foot: toes are in front of it. */
  ballZ: number;
}

/** Everything the weights need. All lengths in metres, model space. */
interface BodyFit {
  height: number;
  joints: Record<CanonicalBodyBone, THREE.Vector3>;
  arms: [ArmFit, ArmFit];
  legs: [LegFit, LegFit];
  shoulderX: number;
  shoulderY: number;
  /** Underside of the chin: everything above it is head. */
  chinY: number;
  crotchY: number;
  socketY: number;
  kneeY: number;
  ankleY: number;
}

/**
 * Measures the body. The cloud (surface samples) and the vertices are in model
 * orientation with the soles on y = 0, centred on x = 0, `height` tall.
 */
function fitBody(cloud: Cloud, vertices: Cloud, height: number): BodyFit {
  const H = height;
  const all = extentOf(vertices);
  const tips = [all.maxX, -all.minX] as const;
  const notTPose = new AutoRigError('its arms are not stretched out to the sides (it needs to stand in a T-pose)');
  if (Math.min(...tips) < 0.3 * H) throw notTPose;

  // — Arm lines: centre and thickness of the arm tube, sampled between the torso and the hand —
  interface ArmLine {
    sign: 1 | -1;
    tip: number;
    radius: number;
    /** Centre of the tube at distance u from the centre plane. */
    y(u: number): number;
    z(u: number): number;
  }
  const armLine = (sign: 1 | -1, tip: number): ArmLine => {
    const bin = 0.02 * H;
    const us: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];
    const thickness: number[] = [];
    for (let u = 0.35 * tip; u < 0.9 * tip; u += bin) {
      const e = extentOf(cloud, (x) => sign * x >= u && sign * x < u + bin);
      if (e.n < 6) continue;
      us.push(u + bin / 2);
      ys.push((e.minY + e.maxY) / 2);
      zs.push((e.minZ + e.maxZ) / 2);
      thickness.push(e.maxY - e.minY);
    }
    if (us.length < 3) throw new AutoRigError('its arms could not be found (it needs to stand in a T-pose)');
    const t = median(thickness);
    if (t > 0.2 * H) throw notTPose;
    const fit = (values: number[]): ((u: number) => number) => {
      const mu = us.reduce((s, v) => s + v, 0) / us.length;
      const mv = values.reduce((s, v) => s + v, 0) / values.length;
      let num = 0;
      let den = 0;
      us.forEach((u, i) => {
        num += (u - mu) * (values[i]! - mv);
        den += (u - mu) * (u - mu);
      });
      const slope = den > 0 ? num / den : 0;
      return (u) => mv + slope * (u - mu);
    };
    const y = fit(ys);
    // Arms more than about 25 degrees off the horizontal (an A-pose) are not handled.
    if (Math.abs(y(0.9 * tip) - y(0.35 * tip)) > MAX_ARM_SLOPE * 0.55 * tip) throw notTPose;
    return { sign, tip, radius: Math.max(t / 2, 0.01 * H), y, z: fit(zs) };
  };
  const lines = [armLine(1, tips[0]), armLine(-1, tips[1])] as const;
  const armRadius = (lines[0].radius + lines[1].radius) / 2;
  const armY = (lines[0].y(SHOULDER_HALF_WIDTH * H) + lines[1].y(SHOULDER_HALF_WIDTH * H)) / 2;
  if (armY < 0.55 * H || armY > 0.95 * H) throw new AutoRigError('its arms are not at shoulder height (it needs to stand in a T-pose)');

  // — Shoulders: just outside the chest, measured below the armpits —
  const chestTop = armY - 1.8 * armRadius;
  const chestBottom = armY - 3.5 * armRadius;
  const chest = [1, -1].map((sign) => percentile(collect(cloud, (x, y) => (y > chestBottom && y < chestTop && sign * x > 0 ? sign * x : null)), 0.98));
  const chestHalf = (chest[0]! + chest[1]!) / 2;
  const shoulderX = Number.isFinite(chestHalf) ? clamp(chestHalf + 0.2 * armRadius, 0.07 * H, 0.16 * H) : SHOULDER_HALF_WIDTH * H;
  const shoulderY = (lines[0].y(shoulderX) + lines[1].y(shoulderX)) / 2;

  // — Chin: where the front of the head juts out above the neck; failing that, just above the narrowest slice —
  let chinY = NaN;
  {
    const step = 0.004 * H;
    const half = 0.005 * H;
    interface Slice {
      y: number;
      width: number;
      front: number;
    }
    const slices: Slice[] = [];
    for (let y = shoulderY + armRadius; y < 0.95 * H; y += step) {
      const wide = extentOf(cloud, (x, yy) => Math.abs(yy - y) <= half && Math.abs(x) < 0.85 * shoulderX);
      const column = extentOf(cloud, (x, yy) => Math.abs(yy - y) <= half && Math.abs(x) < 0.5 * shoulderX);
      if (wide.n >= 4 && column.n >= 2) slices.push({ y, width: wide.maxX - wide.minX, front: column.maxZ });
    }
    // The neck is the most recessed stretch of the front, below where a chin can be.
    let recess = -1;
    slices.forEach((slice, i) => {
      if (slice.y <= shoulderY + 0.105 * H && (recess < 0 || slice.front < slices[recess]!.front)) recess = i;
    });
    if (recess >= 0) {
      let face = -Infinity;
      for (let i = recess + 1; i < slices.length; i++) face = Math.max(face, slices[i]!.front);
      if (face > slices[recess]!.front + 0.02 * H) {
        const jut = slices[recess]!.front + 0.012 * H;
        for (let i = recess + 1; i < slices.length; i++) {
          if (slices[i]!.front > jut) {
            chinY = slices[i]!.y - step / 2;
            break;
          }
        }
      }
    }
    if (!Number.isFinite(chinY)) {
      let throat = -1;
      slices.forEach((slice, i) => {
        if (slice.y <= 0.93 * H && (throat < 0 || slice.width < slices[throat]!.width)) throat = i;
      });
      let widestAbove = 0;
      for (let i = throat + 1; i < slices.length; i++) widestAbove = Math.max(widestAbove, slices[i]!.width);
      // No narrowing worth the name either (a hood, a helmet resting on the shoulders): human proportions are used.
      if (throat >= 0 && slices[throat]!.width < 0.8 * widestAbove) chinY = slices[throat]!.y + 0.006 * H;
    }
  }
  chinY = Number.isFinite(chinY) ? clamp(chinY, shoulderY + 0.03 * H, shoulderY + 0.105 * H) : shoulderY + CHIN_ABOVE_SHOULDER * H;
  // The head turns about the base of the skull, a little above the chin.
  const headY = chinY + HEAD_ABOVE_CHIN * H;
  const neckY = shoulderY + 0.25 * (headY - shoulderY);

  // — Crotch: the lowest point of the surface on the centre plane —
  let crotchY = CROTCH_HEIGHT * H;
  {
    const centre = collect(cloud, (x, y) => (Math.abs(x) < 0.006 * H && y > 0.2 * H && y < 0.62 * H ? y : null));
    if (centre.length >= 6) {
      const lowest = percentile(centre, 0.02);
      if (lowest > 0.36 * H && lowest < 0.55 * H) crotchY = lowest;
    }
  }
  // Baggy trousers hang below the body's own crotch, so the hip sockets also follow the shoulder line.
  const build = shoulderY / (SHOULDER_HEIGHT * H);
  const socketY = clamp(crotchY + SOCKET_ABOVE_CROTCH * H, SOCKET_HEIGHT[0] * build * H, SOCKET_HEIGHT[1] * build * H);
  const hipsY = socketY + HIPS_ABOVE_SOCKET * H;
  const ankleY = ANKLE_OF_SOCKET * socketY;
  const legVertices = collect(vertices, (x, y) => (Math.abs(x) > 0.01 * H && y < crotchY && y > ankleY ? y : null));
  const kneeY = meanShift(legVertices, ankleY + 0.5 * (socketY - ankleY), 0.045 * H, 0.03 * H);

  // — Centre line —
  const depthAt = (y: number, reach: number, fallback: number): number => {
    const e = extentOf(cloud, (x, yy) => Math.abs(yy - y) <= 0.015 * H && Math.abs(x) < reach);
    return e.n >= 4 ? (e.minZ + e.maxZ) / 2 : fallback;
  };
  const joints = {} as Record<CanonicalBodyBone, THREE.Vector3>;
  const hipsZ = depthAt(hipsY, shoulderX, 0);
  joints.Hips = new THREE.Vector3(0, hipsY, hipsZ);
  (['Spine', 'Spine1', 'Spine2'] as const).forEach((name, i) => {
    const y = hipsY + SPINE_FRACTIONS[i]! * (neckY - hipsY);
    joints[name] = new THREE.Vector3(0, y, depthAt(y, 0.7 * shoulderX, hipsZ));
  });
  const neckZ = depthAt(neckY, 0.5 * shoulderX, joints.Spine2.z);
  joints.Neck = new THREE.Vector3(0, neckY, neckZ);
  const headZ = depthAt(headY, 0.5 * shoulderX, neckZ);
  joints.Head = new THREE.Vector3(0, headY, headZ);
  const skull = extentOf(cloud, (_x, y) => y > headY + 0.3 * (H - headY));
  joints.HeadTop_End = new THREE.Vector3(0, H, skull.n >= 4 ? (skull.minZ + skull.maxZ) / 2 : headZ);

  // — Arms —
  const arms = lines.map((line): ArmFit => {
    const { sign, tip } = line;
    const length = tip - shoulderX;
    const armVertices = collect(vertices, (x, y) => (sign * x > shoulderX && Math.abs(y - line.y(sign * x)) < 2.5 * line.radius ? sign * x : null));
    const elbowU = meanShift(armVertices, shoulderX + ELBOW_ALONG_ARM * length, 0.07 * length, 0.05 * length);
    const wristU = shoulderX + WRIST_ALONG_ARM * length;
    const centreAt = (u: number): THREE.Vector3 => {
      const e = extentOf(cloud, (x, y) => Math.abs(sign * x - u) <= 0.015 * H && Math.abs(y - line.y(u)) < 3 * line.radius);
      if (e.n < 6) return new THREE.Vector3(sign * u, line.y(u), line.z(u));
      return new THREE.Vector3(sign * u, (e.minY + e.maxY) / 2, (e.minZ + e.maxZ) / 2);
    };
    const end = extentOf(cloud, (x) => sign * x > tip - 0.012 * H);
    return {
      sign,
      radius: line.radius,
      // The joint sits high in the shoulder, so an arm hanging down tucks into the chest instead of padding the shoulder.
      shoulder: new THREE.Vector3(sign * shoulderX, line.y(shoulderX) + SHOULDER_LIFT * line.radius, line.z(shoulderX)),
      elbow: centreAt(elbowU),
      wrist: centreAt(wristU),
      tip: new THREE.Vector3(sign * tip, (end.minY + end.maxY) / 2, (end.minZ + end.maxZ) / 2),
    };
  }) as [ArmFit, ArmFit];
  for (const arm of arms) {
    const side = arm.sign > 0 ? 'Left' : 'Right';
    joints[`${side}Shoulder`] = new THREE.Vector3(arm.sign * 0.28 * shoulderX, arm.shoulder.y, (arm.shoulder.z + neckZ) / 2);
    joints[`${side}Arm`] = arm.shoulder;
    joints[`${side}ForeArm`] = arm.elbow;
    joints[`${side}Hand`] = arm.wrist;
  }

  // — Legs —
  const legs = ([1, -1] as const).map((sign): LegFit => {
    const side = sign > 0 ? 'Left' : 'Right';
    const centreAt = (y: number, half: number): { x: number; z: number; n: number } => {
      const e = extentOf(cloud, (x, yy) => sign * x > 0.004 * H && Math.abs(yy - y) <= half);
      return { x: (e.minX + e.maxX) / 2, z: (e.minZ + e.maxZ) / 2, n: e.n };
    };
    const thigh = centreAt(crotchY - 0.035 * H, 0.015 * H);
    const pelvis = centreAt(socketY, 0.015 * H);
    const knee = centreAt(kneeY, 0.012 * H);
    const shin = centreAt(ankleY + 0.025 * H, 0.015 * H);
    const legX = thigh.n >= 4 ? thigh.x : sign * 0.05 * H;
    joints[`${side}UpLeg`] = new THREE.Vector3(legX, socketY, pelvis.n >= 4 ? pelvis.z : hipsZ);
    joints[`${side}Leg`] = new THREE.Vector3(knee.n >= 4 ? knee.x : legX, kneeY, knee.n >= 4 ? knee.z : hipsZ);
    const ankle = new THREE.Vector3(shin.n >= 4 ? shin.x : legX, ankleY, shin.n >= 4 ? shin.z : hipsZ);
    joints[`${side}Foot`] = ankle;
    const sole = collect(cloud, (x, y, z) => (sign * x > 0 && y < 0.8 * ankleY ? z : null));
    const heel = sole.length >= 4 ? Math.min(percentile(sole, 0.01), ankle.z - 0.01 * H) : ankle.z - 0.035 * H;
    const toe = sole.length >= 4 ? Math.max(percentile(sole, 0.99), ankle.z + 0.03 * H) : ankle.z + 0.1 * H;
    const ballZ = heel + 0.7 * (toe - heel);
    const footX = collect(cloud, (x, y) => (sign * x > 0 && y < 0.8 * ankleY ? x : null));
    const toeX = footX.length >= 4 ? (percentile(footX, 0.02) + percentile(footX, 0.98)) / 2 : ankle.x;
    joints[`${side}ToeBase`] = new THREE.Vector3(toeX, 0.4 * ankleY, Math.max(ballZ, ankle.z + 0.02 * H));
    joints[`${side}Toe_End`] = new THREE.Vector3(toeX, 0.4 * ankleY, Math.max(toe, ankle.z + 0.04 * H));
    return { sign, ballZ: joints[`${side}ToeBase`].z };
  }) as [LegFit, LegFit];

  return { height: H, joints, arms, legs, shoulderX, shoulderY, chinY, crotchY, socketY, kneeY, ankleY };
}

// ————————————————————————————————————————————————————————————————————————
// Skin weights

/**
 * Where a point is along an arm (shoulder → elbow → wrist → fingertips): the
 * distance along that path of the nearest point on it (negative on the body
 * side of the shoulder) and the distance to it.
 */
function alongArm(arm: ArmFit, x: number, y: number, z: number, out: { s: number; distance: number }): void {
  const path = [arm.shoulder, arm.elbow, arm.wrist, arm.tip];
  let best = Infinity;
  let bestS = 0;
  let travelled = 0;
  for (let i = 0; i < 3; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dy, dz) || 1e-9;
    let t = ((x - a.x) * dx + (y - a.y) * dy + (z - a.z) * dz) / (length * length);
    // The path continues straight past both ends.
    if (i > 0) t = Math.max(0, t);
    if (i < 2) t = Math.min(1, t);
    const distance = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t), z - (a.z + dz * t));
    if (distance < best) {
      best = distance;
      bestS = travelled + t * length;
    }
    travelled += length;
  }
  out.s = bestS;
  out.distance = best;
}

/**
 * The bone weights of a point in the rest pose: `weights` has one entry per
 * canonical body bone and is overwritten. They add up to 1.
 *
 * Every limb is a chain blended across its joints; the limbs fade into the
 * trunk around the shoulder and the hip. The blends depend on position only.
 */
function weighPoint(fit: BodyFit, x: number, y: number, z: number, weights: Float32Array): void {
  weights.fill(0);
  const H = fit.height;
  const J = fit.joints;
  let body = 1;

  // — Arms —
  const where = { s: 0, distance: 0 };
  for (const arm of fit.arms) {
    const side = arm.sign > 0 ? 'Left' : 'Right';
    alongArm(arm, x, y, z, where);
    const r = arm.radius;
    // Next to the shoulder only what is close to the arm belongs to it (the chest is right below);
    // further out the reach widens, so a loose sleeve stays in one piece.
    const out = ramp(1.0 * r, 3.0 * r, where.s);
    const share = ramp(-1.2 * r, 1.6 * r, where.s) * (1 - ramp((2.2 + 2.8 * out) * r, (3.4 + 3.6 * out) * r, where.distance));
    if (share <= 0) continue;
    const upper = arm.shoulder.distanceTo(arm.elbow);
    const lower = arm.elbow.distanceTo(arm.wrist);
    const pastElbow = ramp(upper - 1.1 * r, upper + 1.1 * r, where.s);
    const pastWrist = ramp(upper + lower - 0.7 * r, upper + lower + 0.7 * r, where.s);
    weights[BONE_INDEX[`${side}Arm`]] += share * (1 - pastElbow);
    weights[BONE_INDEX[`${side}ForeArm`]] += share * pastElbow * (1 - pastWrist);
    weights[BONE_INDEX[`${side}Hand`]] += share * pastElbow * pastWrist;
    body -= share;
  }
  body = Math.max(0, body);
  if (body <= 0) return;

  // — Legs —
  const inLegs = 1 - ramp(fit.crotchY - 0.01 * H, fit.socketY + 0.035 * H, y);
  if (inLegs > 0) {
    // Below the crotch a leg owns everything on its side; around it the two sides blend.
    const seam = 0.004 * H + 0.02 * H * ramp(fit.crotchY - 0.04 * H, fit.crotchY + 0.01 * H, y);
    const leftShare = ramp(-seam, seam, x);
    const aboveKnee = ramp(fit.kneeY - 0.03 * H, fit.kneeY + 0.03 * H, y);
    const aboveAnkle = ramp(fit.ankleY - 0.018 * H, fit.ankleY + 0.018 * H, y);
    for (const leg of fit.legs) {
      const side = leg.sign > 0 ? 'Left' : 'Right';
      const share = body * inLegs * (leg.sign > 0 ? leftShare : 1 - leftShare);
      if (share <= 0) continue;
      const toes = ramp(leg.ballZ - 0.012 * H, leg.ballZ + 0.012 * H, z);
      weights[BONE_INDEX[`${side}UpLeg`]] += share * aboveKnee;
      weights[BONE_INDEX[`${side}Leg`]] += share * (1 - aboveKnee) * aboveAnkle;
      weights[BONE_INDEX[`${side}Foot`]] += share * (1 - aboveKnee) * (1 - aboveAnkle) * (1 - toes);
      weights[BONE_INDEX[`${side}ToeBase`]] += share * (1 - aboveKnee) * (1 - aboveAnkle) * toes;
    }
  }
  const trunk = body * (1 - inLegs);
  if (trunk <= 0) return;

  // — Trunk, neck and head: a chain blended across each joint over half the neighbouring bones —
  const chain = [J.Hips.y, J.Spine.y, J.Spine1.y, J.Spine2.y] as const;
  const past: number[] = [1];
  for (let i = 1; i < chain.length; i++) {
    const below = chain[i]! - chain[i - 1]!;
    const above = (i + 1 < chain.length ? chain[i + 1]! : J.Neck.y) - chain[i]!;
    const blend = 0.5 * Math.min(below, above);
    past.push(ramp(chain[i]! - blend, chain[i]! + blend, y));
  }
  // The neck is a column that starts above its base: shoulders and collar stay with the chest.
  const column = 1 - ramp(0.45 * fit.shoulderX, 0.8 * fit.shoulderX, Math.hypot(x - J.Neck.x, z - J.Neck.z));
  // The head is rigid down to the chin (a face must not bend); the neck takes up the turn just below it.
  const pastHead = ramp(fit.chinY - 0.018 * H, fit.chinY - 0.002 * H, y);
  const pastNeck = Math.max(ramp(J.Neck.y, J.Neck.y + 0.7 * (fit.chinY - J.Neck.y), y) * column, pastHead);
  let hips = trunk * (1 - past[1]!);
  let spine = trunk * past[1]! * (1 - past[2]!);
  let spine1 = trunk * past[2]! * (1 - past[3]!);
  let spine2 = trunk * past[3]! * (1 - pastNeck);
  const neck = trunk * past[3]! * pastNeck * (1 - pastHead);
  const head = trunk * past[3]! * pastNeck * pastHead;

  // Collar bones take part of the upper chest next to each shoulder.
  for (const arm of fit.arms) {
    const side = arm.sign > 0 ? 'Left' : 'Right';
    const r = arm.radius;
    const collar = 0.7 * ramp(0.35 * fit.shoulderX, 0.9 * fit.shoulderX, arm.sign * x) * ramp(fit.shoulderY - 2.6 * r, fit.shoulderY - 0.8 * r, y);
    if (collar <= 0) continue;
    weights[BONE_INDEX[`${side}Shoulder`]] += collar * (spine1 + spine2);
    spine1 *= 1 - collar;
    spine2 *= 1 - collar;
  }
  // Keep the very top of the pelvis from folding: nothing below the Hips joint follows the spine.
  if (y < J.Hips.y) {
    hips += spine;
    spine = 0;
  }
  weights[BONE_INDEX.Hips] += hips;
  weights[BONE_INDEX.Spine] += spine;
  weights[BONE_INDEX.Spine1] += spine1;
  weights[BONE_INDEX.Spine2] += spine2;
  weights[BONE_INDEX.Neck] += neck;
  weights[BONE_INDEX.Head] += head;
}

/** Adds skinIndex / skinWeight (the four strongest bones, normalised) to a geometry in model space. */
function skinGeometry(geometry: THREE.BufferGeometry, fit: BodyFit): void {
  const position = geometry.getAttribute('position');
  const indices = new Uint16Array(position.count * 4);
  const values = new Float32Array(position.count * 4);
  const weights = new Float32Array(CANONICAL_BODY_BONES.length);
  for (let i = 0; i < position.count; i++) {
    weighPoint(fit, position.getX(i), position.getY(i), position.getZ(i), weights);
    let total = 0;
    for (let slot = 0; slot < 4; slot++) {
      let best = -1;
      let bestWeight = 0;
      for (let b = 0; b < weights.length; b++) {
        if (weights[b]! > bestWeight) {
          bestWeight = weights[b]!;
          best = b;
        }
      }
      if (best < 0 || bestWeight < 1e-4) break;
      indices[i * 4 + slot] = best;
      values[i * 4 + slot] = bestWeight;
      total += bestWeight;
      weights[best] = 0;
    }
    if (total > 0) {
      for (let slot = 0; slot < 4; slot++) values[i * 4 + slot]! /= total;
    } else {
      // Cannot happen for finite positions; keep the vertex with the hips rather than at the origin.
      indices[i * 4] = BONE_INDEX.Hips;
      values[i * 4] = 1;
    }
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(values, 4));
}

// ————————————————————————————————————————————————————————————————————————
// Assembly

function buildSkeleton(joints: Record<CanonicalBodyBone, THREE.Vector3>): { root: THREE.Object3D; bones: Record<CanonicalBodyBone, THREE.Bone> } {
  const root = new THREE.Object3D();
  root.name = 'AutoRig';
  const bones = {} as Record<CanonicalBodyBone, THREE.Bone>;
  for (const name of CANONICAL_BODY_BONES) {
    const bone = new THREE.Bone();
    bone.name = name;
    const parent = BONE_PARENT[name] as CanonicalBodyBone | null;
    if (parent === null) {
      bone.position.copy(joints[name]);
      root.add(bone);
    } else {
      bone.position.copy(joints[name]).sub(joints[parent]);
      bones[parent].add(bone);
    }
    bones[name] = bone;
  }
  root.updateMatrixWorld(true);
  return { root, bones };
}

/**
 * Rigs a statue. `source` is a hierarchy with meshes and no skeleton (see
 * `isUnrigged`), standing upright in a T-pose; it is only read. The result is
 * a new hierarchy that shares the source's materials and owns new geometry.
 *
 * Throws an AutoRigError (whose message completes the sentence "<name> could
 * not be rigged automatically: …") when the model is not a T-posed figure.
 */
export function autoRig(source: THREE.Object3D, options: AutoRigOptions = {}): AutoRigResult {
  const height = options.height !== undefined && options.height > 0 && Number.isFinite(options.height) ? options.height : DEFAULT_HEIGHT;
  const parts = collectParts(source);
  if (parts.length === 0) throw new AutoRigError('it contains no mesh');
  try {
    const { cloud, patches } = sampleSurface(parts, options.samples !== undefined && options.samples > 0 ? options.samples : DEFAULT_SAMPLES);
    const vertices = vertexCloud(parts);
    const frame = detectFrame(cloud, patches);

    // Source space → model space, built up as the body is measured.
    const toModel = new THREE.Matrix4().makeBasis(frame.left, frame.up, frame.forward).transpose();
    const advance = (step: THREE.Matrix4): void => {
      transformCloud(cloud, step);
      transformCloud(vertices, step);
      toModel.premultiply(step);
    };
    transformCloud(cloud, toModel);
    transformCloud(vertices, toModel);

    // The vertices give the exact extent (samples stop short of the outermost points).
    const upright = extentOf(vertices);
    const scale = height / (upright.maxY - upright.minY);
    advance(new THREE.Matrix4().makeTranslation(0, -upright.minY, 0));
    advance(new THREE.Matrix4().makeScale(scale, scale, scale));

    // The centre plane: where the legs, the head and the arm span agree.
    const lower = extentOf(cloud, (_x, y) => y > 0.05 * height && y < 0.45 * height);
    const head = extentOf(cloud, (_x, y) => y > 0.9 * height);
    const span = extentOf(cloud);
    const centres = [lower, head, span].filter((e) => e.n >= 4).map((e) => (e.minX + e.maxX) / 2);
    advance(new THREE.Matrix4().makeTranslation(-median(centres), 0, 0));

    const fit = fitBody(cloud, vertices, height);
    // Hips over the origin.
    const hipsZ = fit.joints.Hips.z;
    for (const joint of new Set(Object.values(fit.joints))) joint.z -= hipsZ;
    for (const arm of fit.arms) arm.tip.z -= hipsZ;
    for (const leg of fit.legs) leg.ballZ -= hipsZ;
    toModel.premultiply(new THREE.Matrix4().makeTranslation(0, 0, -hipsZ));

    const { root: skeletonRoot, bones } = buildSkeleton(fit.joints);
    const skeleton = new THREE.Skeleton(CANONICAL_BODY_BONES.map((name) => bones[name]));
    const root = new THREE.Group();
    root.name = source.name || 'AutoRigged';
    // The skeleton comes first, so a bone is the first node with its name.
    root.add(skeletonRoot);
    const boneNames: ReadonlySet<string> = new Set(CANONICAL_BODY_BONES);
    const meshes: THREE.SkinnedMesh[] = [];
    for (const part of parts) {
      part.geometry.applyMatrix4(toModel);
      skinGeometry(part.geometry, fit);
      part.geometry.computeBoundingBox();
      part.geometry.computeBoundingSphere();
      const mesh = new THREE.SkinnedMesh(part.geometry, part.source.material);
      mesh.name = boneNames.has(part.source.name) || part.source.name === skeletonRoot.name ? `${part.source.name}_mesh` : part.source.name;
      mesh.renderOrder = part.source.renderOrder;
      mesh.visible = part.source.visible;
      mesh.userData = part.source.userData;
      root.add(mesh);
      mesh.bind(skeleton, new THREE.Matrix4());
      meshes.push(mesh);
    }
    root.updateMatrixWorld(true);
    return { root, bones, skeleton, meshes, joints: fit.joints, frame };
  } catch (error) {
    for (const part of parts) part.geometry.dispose();
    throw error;
  }
}
