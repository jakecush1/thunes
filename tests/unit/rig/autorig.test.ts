/**
 * The auto-rigger: statues (meshes without a skeleton) become skinned
 * humanoids. Synthetic T-pose figures cover the rules; the two real statues in
 * public/assets/characters are checked when they are present.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCharacterAsset } from '../../../src/assets/models';
import { BUILTIN_DANCES, compileScheme } from '../../../src/dances';
import { AutoRigError, autoRig, isUnrigged } from '../../../src/rig/autorig';
import type { AutoRigResult } from '../../../src/rig/autorig';
import { REQUIRED_BONES } from '../../../src/rig/bones';
import { CANONICAL_BODY_BONES } from '../../../src/rig/canonical';
import type { CanonicalBodyBone } from '../../../src/rig/canonical';
import { retargetClip } from '../../../src/rig/retarget';
import type { CharacterDef } from '../../../src/types';
import { readStatue } from './glbStatue.mjs';

// ————————————————————————————————————————————————————————————————————————
// A synthetic statue: 1.75 units tall, facing +Z, left hand at +X.

interface FigureOptions {
  /** A small separate patch on the front of the head (a face photo). Default true. */
  face?: boolean;
  /** Arms hanging beside the body instead of a T-pose. */
  armsDown?: boolean;
  /** Arms lowered by this many degrees from the T-pose (an A-pose). */
  armsLowered?: number;
}

function figure(options: FigureOptions = {}): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, x: number, y: number, z: number): void => {
    geometry.translate(x, y, z);
    parts.push(geometry);
  };
  for (const side of [1, -1]) {
    add(new THREE.BoxGeometry(0.1, 0.07, 0.26, 2, 1, 4), side * 0.09, 0.035, 0.06);
    add(new THREE.CylinderGeometry(0.065, 0.055, 0.8, 12, 10), side * 0.09, 0.47, 0);
    if (options.armsDown) {
      add(new THREE.CylinderGeometry(0.045, 0.04, 0.62, 10, 10), side * 0.215, 1.11, 0);
    } else {
      // Built along +X from the shoulder, lowered about it, then mirrored for the right arm.
      const lower = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
        geometry.rotateZ(-THREE.MathUtils.degToRad(options.armsLowered ?? 0));
        if (side < 0) geometry.rotateY(Math.PI);
        return geometry;
      };
      add(lower(new THREE.CylinderGeometry(0.045, 0.04, 0.62, 10, 10).rotateZ(Math.PI / 2).translate(0.31, 0, 0)), side * 0.17, 1.4, 0);
      add(lower(new THREE.BoxGeometry(0.17, 0.03, 0.09, 4, 1, 2).translate(0.705, 0, 0)), side * 0.17, 1.4, 0);
    }
  }
  add(new THREE.BoxGeometry(0.34, 0.62, 0.2, 4, 8, 2), 0, 1.15, 0);
  add(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 10, 2), 0, 1.51, 0);
  add(new THREE.SphereGeometry(0.1, 12, 10), 0, 1.65, 0);
  const body = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ name: 'body' }));
  body.name = 'Body';
  const root = new THREE.Group();
  root.name = 'Statue';
  root.add(body);
  if (options.face !== false) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1).translate(0, 1.66, 0.105), new THREE.MeshStandardMaterial({ name: 'face' }));
    face.name = 'Face';
    root.add(face);
  }
  return root;
}

/** Weight per bone of one vertex. */
function weightsOf(mesh: THREE.SkinnedMesh, vertex: number): Partial<Record<CanonicalBodyBone, number>> {
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  const out: Partial<Record<CanonicalBodyBone, number>> = {};
  for (let k = 0; k < 4; k++) {
    const w = weight.getComponent(vertex, k);
    if (w <= 0) continue;
    const bone = CANONICAL_BODY_BONES[index.getComponent(vertex, k)]!;
    out[bone] = (out[bone] ?? 0) + w;
  }
  return out;
}

/** Calls `visit` with every vertex of every mesh: rest position (model space) and weights. */
function eachVertex(result: AutoRigResult, visit: (p: THREE.Vector3, weights: Partial<Record<CanonicalBodyBone, number>>, mesh: THREE.SkinnedMesh) => void): void {
  const p = new THREE.Vector3();
  for (const mesh of result.meshes) {
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) visit(p.fromBufferAttribute(position, i), weightsOf(mesh, i), mesh);
  }
}

const sideWeight = (weights: Partial<Record<CanonicalBodyBone, number>>, prefix: 'Left' | 'Right'): number =>
  Object.entries(weights).reduce((sum, [bone, w]) => sum + (bone.startsWith(prefix) ? w : 0), 0);

function expectSameJoints(a: AutoRigResult, b: AutoRigResult, tolerance: number): void {
  for (const bone of CANONICAL_BODY_BONES) {
    expect(a.joints[bone].distanceTo(b.joints[bone]), bone).toBeLessThan(tolerance);
  }
}

const characterDef = (name: string, extra: Partial<CharacterDef> = {}): CharacterDef => ({ id: `library:${name.toLowerCase()}`, source: 'library', name, url: 'x', format: 'glb', ...extra });

// ————————————————————————————————————————————————————————————————————————

describe('isUnrigged', () => {
  it('is true for meshes without any skeleton', () => {
    expect(isUnrigged(figure())).toBe(true);
  });
  it('is false for an empty hierarchy, for bones and for skinned meshes', () => {
    expect(isUnrigged(new THREE.Group())).toBe(false);
    const withBone = figure();
    withBone.add(new THREE.Bone());
    expect(isUnrigged(withBone)).toBe(false);
    expect(isUnrigged(autoRig(figure()).root)).toBe(false);
  });
});

describe('autoRig on a T-pose statue', () => {
  const source = figure();
  const result = autoRig(source);

  it('finds the frame and puts the statue into model space', () => {
    expect(result.frame.forward.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
    expect(result.frame.left.distanceTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-6);
    const box = new THREE.Box3();
    for (const mesh of result.meshes) box.union(new THREE.Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute));
    expect(box.min.y).toBeCloseTo(0, 4);
    expect(box.max.y).toBeCloseTo(1.75, 4);
    expect(Math.abs(box.min.x + box.max.x)).toBeLessThan(0.01);
  });

  it('builds the whole canonical skeleton with sensible joints', () => {
    expect(result.skeleton.bones.map((bone) => bone.name)).toEqual([...CANONICAL_BODY_BONES]);
    const J = result.joints;
    expect(J.Hips.x).toBeCloseTo(0, 6);
    expect(J.Hips.z).toBeCloseTo(0, 6);
    // Arms run outwards along X at arm height, left at +X.
    expect(J.LeftArm.x).toBeGreaterThan(0.15);
    expect(J.LeftArm.x).toBeLessThan(0.21);
    expect(J.LeftForeArm.x).toBeGreaterThan(J.LeftArm.x + 0.2);
    expect(J.LeftHand.x).toBeGreaterThan(J.LeftForeArm.x + 0.2);
    expect(J.LeftHand.x).toBeLessThan(0.8);
    expect(J.RightHand.x).toBeCloseTo(-J.LeftHand.x, 2);
    for (const bone of ['LeftArm', 'LeftForeArm', 'LeftHand'] as const) expect(Math.abs(J[bone].y - 1.4)).toBeLessThan(0.02);
    // Legs run down below their own hip, feet point forward.
    expect(J.LeftUpLeg.x).toBeCloseTo(0.09, 1);
    expect(J.RightUpLeg.x).toBeCloseTo(-0.09, 1);
    expect(J.LeftUpLeg.y).toBeGreaterThan(J.LeftLeg.y + 0.25);
    expect(J.LeftLeg.y).toBeGreaterThan(J.LeftFoot.y + 0.25);
    expect(J.LeftFoot.y).toBeGreaterThan(0.04);
    expect(J.LeftFoot.y).toBeLessThan(0.14);
    expect(J.LeftToe_End.z).toBeGreaterThan(J.LeftToeBase.z);
    expect(J.LeftToeBase.z).toBeGreaterThan(J.LeftFoot.z + 0.05);
    // The spine climbs from the hips to the head.
    const chain = [J.Hips, J.Spine, J.Spine1, J.Spine2, J.Neck, J.Head, J.HeadTop_End].map((joint) => joint.y);
    for (let i = 1; i < chain.length; i++) expect(chain[i]).toBeGreaterThan(chain[i - 1]! + 0.01);
    expect(J.Hips.y).toBeGreaterThan(0.85);
    expect(J.Hips.y).toBeLessThan(1.0);
    // The head joint sits where the neck meets the head (the neck spans 1.46 to 1.56).
    expect(J.Head.y).toBeGreaterThan(1.5);
    expect(J.Head.y).toBeLessThan(1.63);
    expect(J.HeadTop_End.y).toBeCloseTo(1.75, 4);
    // The bones are where the joints are.
    result.root.updateMatrixWorld(true);
    for (const bone of CANONICAL_BODY_BONES) {
      expect(new THREE.Vector3().setFromMatrixPosition(result.bones[bone].matrixWorld).distanceTo(J[bone])).toBeLessThan(1e-6);
      expect(result.bones[bone].quaternion.angleTo(new THREE.Quaternion())).toBe(0);
    }
  });

  it('keeps meshes, materials, UVs and vertex order, and leaves the source alone', () => {
    const originals: THREE.Mesh[] = [];
    source.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) originals.push(node as THREE.Mesh);
    });
    expect(result.meshes).toHaveLength(originals.length);
    result.meshes.forEach((mesh, i) => {
      const original = originals[i]!;
      expect(mesh.isSkinnedMesh).toBe(true);
      expect(mesh.name).toBe(original.name);
      expect(mesh.material).toBe(original.material);
      expect(mesh.skeleton).toBe(result.skeleton);
      expect(mesh.geometry).not.toBe(original.geometry);
      expect(mesh.geometry.getAttribute('position').count).toBe(original.geometry.getAttribute('position').count);
      expect(Array.from(mesh.geometry.getAttribute('uv').array)).toEqual(Array.from(original.geometry.getAttribute('uv').array));
      expect(Array.from(mesh.geometry.index!.array)).toEqual(Array.from(original.geometry.index!.array));
      expect(original.geometry.getAttribute('skinIndex')).toBeUndefined();
    });
  });

  it('gives every vertex normalised weights on at most four bones', () => {
    let vertices = 0;
    for (const mesh of result.meshes) {
      const index = mesh.geometry.getAttribute('skinIndex');
      const weight = mesh.geometry.getAttribute('skinWeight');
      expect(index.itemSize).toBe(4);
      expect(weight.itemSize).toBe(4);
      for (let i = 0; i < weight.count; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const w = weight.getComponent(i, k);
          expect(w).toBeGreaterThanOrEqual(0);
          expect(index.getComponent(i, k)).toBeLessThan(CANONICAL_BODY_BONES.length);
          sum += w;
        }
        expect(sum).toBeCloseTo(1, 5);
        vertices++;
      }
    }
    expect(vertices).toBeGreaterThan(500);
  });

  it('weights each region to its own bones, never across the body', () => {
    const J = result.joints;
    const seen = { hand: 0, forearm: 0, upperArm: 0, foot: 0, shin: 0, thigh: 0, head: 0, belly: 0 };
    eachVertex(result, (p, w) => {
      const side = p.x > 0 ? 'Left' : 'Right';
      const other = p.x > 0 ? 'Right' : 'Left';
      const sign = Math.sign(p.x);
      // Nothing on one side of the body follows a limb of the other side (the centre plane aside).
      if (Math.abs(p.x) > 0.06) expect(sideWeight(w, other)).toBeLessThan(1e-6);
      if (Math.abs(p.x) > 0.82) {
        expect(w[`${side}Hand`]).toBeCloseTo(1, 5);
        seen.hand++;
      } else if (Math.abs(p.x - sign * (J.LeftForeArm.x + J.LeftHand.x) * 0.5) < 0.03 && p.y > 1.3) {
        expect(w[`${side}ForeArm`]).toBeGreaterThan(0.9);
        seen.forearm++;
      } else if (Math.abs(p.x - sign * (J.LeftArm.x + J.LeftForeArm.x) * 0.5) < 0.03 && p.y > 1.3) {
        expect(w[`${side}Arm`]).toBeGreaterThan(0.9);
        seen.upperArm++;
      } else if (p.y < 0.03) {
        expect((w[`${side}Foot`] ?? 0) + (w[`${side}ToeBase`] ?? 0)).toBeCloseTo(1, 5);
        // Toes in front, heel behind.
        if (p.z > J.LeftToeBase.z + 0.03) expect(w[`${side}ToeBase`]).toBeGreaterThan(0.9);
        if (p.z < J.LeftFoot.z) expect(w[`${side}Foot`]).toBeGreaterThan(0.9);
        seen.foot++;
      } else if (Math.abs(p.y - (J.LeftLeg.y + J.LeftFoot.y) * 0.5) < 0.04) {
        expect(w[`${side}Leg`]).toBeGreaterThan(0.9);
        seen.shin++;
      } else if (Math.abs(p.y - (J.LeftUpLeg.y + J.LeftLeg.y) * 0.5) < 0.04) {
        expect(w[`${side}UpLeg`]).toBeGreaterThan(0.9);
        seen.thigh++;
      } else if (p.y > 1.6) {
        expect(w.Head).toBeCloseTo(1, 5);
        seen.head++;
      } else if (Math.abs(p.y - 1.15) < 0.05) {
        expect((w.Hips ?? 0) + (w.Spine ?? 0) + (w.Spine1 ?? 0) + (w.Spine2 ?? 0)).toBeCloseTo(1, 5);
        seen.belly++;
      }
    });
    for (const [region, count] of Object.entries(seen)) expect(count, region).toBeGreaterThan(3);
  });

  it('weights vertices at the same place identically, so overlays stay on the body', () => {
    // The face patch lies on the head and is all Head.
    const face = result.meshes.find((mesh) => mesh.name === 'Face')!;
    for (let i = 0; i < face.geometry.getAttribute('position').count; i++) expect(weightsOf(face, i).Head).toBeCloseTo(1, 5);
  });

  it('honours the requested height', () => {
    const small = autoRig(figure(), { height: 1.2 });
    expect(small.joints.HeadTop_End.y).toBeCloseTo(1.2, 4);
    for (const bone of CANONICAL_BODY_BONES) expect(small.joints[bone].distanceTo(result.joints[bone].clone().multiplyScalar(1.2 / 1.75)), bone).toBeLessThan(0.01);
  });
});

describe('autoRig facing and source transforms', () => {
  const reference = autoRig(figure());
  const footOnly = autoRig(figure({ face: false }));

  it('finds the facing from the feet alone', () => {
    expect(footOnly.frame.forward.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
    expectSameJoints(footOnly, reference, 0.01);
  });

  it.each([90, 180, 270])('gives the same rig when the statue is turned by %i degrees', (degrees) => {
    for (const face of [true, false]) {
      const turned = figure({ face });
      turned.rotation.y = THREE.MathUtils.degToRad(degrees);
      const result = autoRig(turned);
      const expected = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), turned.rotation.y);
      expect(result.frame.forward.distanceTo(expected)).toBeLessThan(1e-6);
      expect(result.frame.left.distanceTo(new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), turned.rotation.y))).toBeLessThan(1e-6);
      expectSameJoints(result, face ? reference : footOnly, 0.01);
    }
  });

  it('bakes node transforms: a Z-up mesh under a rotated, scaled, moved node', () => {
    const statue = figure();
    // Author the geometry Z-up and in centimetres, and let the node undo it (as Blender exports do).
    statue.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.rotateX(Math.PI / 2).scale(100, 100, 100);
    });
    const holder = new THREE.Group();
    holder.rotation.x = -Math.PI / 2;
    holder.scale.setScalar(0.01);
    holder.position.set(3, -2, 5);
    holder.add(statue);
    const scene = new THREE.Group();
    scene.add(holder);
    const result = autoRig(scene);
    expect(result.frame.forward.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
    expectSameJoints(result, reference, 0.01);
  });

  it('keeps triangles facing outwards under a mirrored node', () => {
    const statue = figure();
    statue.scale.x = -1;
    const result = autoRig(statue);
    const body = result.meshes.find((mesh) => mesh.name === 'Body')!;
    const position = body.geometry.getAttribute('position');
    const index = body.geometry.index!;
    const centre = new THREE.Box3().setFromBufferAttribute(position as THREE.BufferAttribute).getCenter(new THREE.Vector3());
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    // Signed volume about the centre: positive when the winding faces outwards.
    let volume = 0;
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(position, index.getX(i)).sub(centre);
      b.fromBufferAttribute(position, index.getX(i + 1)).sub(centre);
      c.fromBufferAttribute(position, index.getX(i + 2)).sub(centre);
      volume += a.dot(b.cross(c));
    }
    expect(volume).toBeGreaterThan(0);
  });
});

describe('autoRig refusals', () => {
  it('refuses a statue whose arms hang down', () => {
    expect(() => autoRig(figure({ armsDown: true }))).toThrow(AutoRigError);
    expect(() => autoRig(figure({ armsDown: true }))).toThrow(/T-pose/);
  });
  it('refuses an A-pose but takes arms that droop a little', () => {
    expect(() => autoRig(figure({ armsLowered: 40 }))).toThrow(/T-pose/);
    const drooping = autoRig(figure({ armsLowered: 8 }));
    expect(drooping.joints.LeftHand.y).toBeLessThan(drooping.joints.LeftArm.y - 0.04);
    expect(drooping.joints.LeftHand.x).toBeGreaterThan(0.6);
  });
  it('refuses a statue that is lying down', () => {
    const lying = figure();
    lying.rotation.x = Math.PI / 2;
    expect(() => autoRig(lying)).toThrow(/upright/);
  });
  it('refuses a hierarchy without meshes', () => {
    expect(() => autoRig(new THREE.Group())).toThrow(/no mesh/);
  });
});

describe('statues as characters (models.ts)', () => {
  it('turns a statue into a character that stands on the floor at the requested height', () => {
    for (const height of [undefined, 1.2]) {
      const turned = figure();
      turned.rotation.y = Math.PI / 2;
      const asset = buildCharacterAsset(characterDef('Statue', height ? { height } : {}), { root: turned, animations: [], format: 'glb' });
      const target = height ?? 1.75;
      expect(asset.height).toBeCloseTo(target, 3);
      for (const bone of REQUIRED_BONES) expect(asset.rig.bones[bone], bone).toBeDefined();

      const instance = asset.instantiate();
      instance.root.updateMatrixWorld(true);
      expect(instance.meshes.length).toBe(2);
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      for (const mesh of instance.meshes) {
        const skinned = mesh as THREE.SkinnedMesh;
        expect(skinned.isSkinnedMesh).toBe(true);
        expect(skinned.skeleton.bones).toHaveLength(CANONICAL_BODY_BONES.length);
        const position = mesh.geometry.getAttribute('position');
        for (let i = 0; i < position.count; i++) box.expandByPoint(mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld));
      }
      expect(box.min.y).toBeCloseTo(0, 3);
      expect(box.max.y).toBeCloseTo(target, 3);
      // Facing +Z with the left hand at +X, whatever way the file faced.
      const world = (bone: CanonicalBodyBone): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(instance.bones[bone]!.matrixWorld);
      expect(world('LeftHand').x).toBeGreaterThan(0.3 * target);
      expect(world('RightHand').x).toBeLessThan(-0.3 * target);
      expect(world('LeftToe_End').z).toBeGreaterThan(world('LeftFoot').z);
      expect(world('Hips').x).toBeCloseTo(0, 4);
      expect(world('Hips').z).toBeCloseTo(0, 4);
      instance.dispose();
      asset.dispose();
    }
  });

  it('plays a dance on a statue: the skin follows the bones', () => {
    const asset = buildCharacterAsset(characterDef('Statue'), { root: figure(), animations: [], format: 'glb' });
    const dance = compileScheme(BUILTIN_DANCES.find((def) => def.id === 'builtin:hands-up')!.scheme!, { name: 'hands-up' });
    const clip = retargetClip(dance.clip, dance.rig, asset.rig);
    const instance = asset.instantiate();
    const body = instance.meshes.find((mesh) => mesh.name === 'Body') as THREE.SkinnedMesh;
    const position = body.geometry.getAttribute('position');
    // A fingertip vertex of the left hand.
    let tip = 0;
    for (let i = 0; i < position.count; i++) if (position.getX(i) > position.getX(tip)) tip = i;
    const mixer = new THREE.AnimationMixer(instance.root);
    mixer.clipAction(clip).play();
    const v = new THREE.Vector3();
    const hand = new THREE.Vector3();
    const offsets: number[] = [];
    let highest = -Infinity;
    for (let i = 0; i < 12; i++) {
      mixer.setTime((clip.duration * i) / 12);
      instance.root.updateMatrixWorld(true);
      body.getVertexPosition(tip, v).applyMatrix4(body.matrixWorld);
      hand.setFromMatrixPosition(instance.bones.LeftHand!.matrixWorld);
      offsets.push(v.distanceTo(hand));
      highest = Math.max(highest, v.y);
    }
    // Rigid with the hand bone, and the hands really go up.
    for (const offset of offsets) expect(offset).toBeCloseTo(offsets[0]!, 4);
    expect(highest).toBeGreaterThan(1.6);
    instance.dispose();
    asset.dispose();
  });

  it('still refuses a file whose skeleton is not a humanoid', () => {
    const broken = figure();
    const bone = new THREE.Bone();
    bone.name = 'Tail';
    broken.add(bone);
    expect(() => buildCharacterAsset(characterDef('Broken'), { root: broken, animations: [], format: 'glb' })).toThrow(/no humanoid skeleton was found/);
  });

  it('explains why a statue could not be rigged', () => {
    expect(() => buildCharacterAsset(characterDef('Soldier'), { root: figure({ armsDown: true }), animations: [], format: 'glb' })).toThrow(
      /"Soldier" cannot be used: it has no skeleton, and one could not be fitted automatically because its arms are not stretched out/,
    );
  });
});

// ————————————————————————————————————————————————————————————————————————
// The statues that ship with the app (skipped when the files are not there).

describe.each(['jack', 'luc'])('public/assets/characters/%s.glb', (name) => {
  const statue = readStatue(`public/assets/characters/${name}.glb`);

  it.skipIf(!statue)('faces +X in the file and is turned to face +Z', () => {
    const result = autoRig(statue!.clone(true));
    expect(result.frame.forward.distanceTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-6);
    expect(result.frame.left.distanceTo(new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-6);
    const J = result.joints;
    expect(J.HeadTop_End.y).toBeCloseTo(1.75, 3);
    // A person's proportions.
    expect(J.Hips.y / 1.75).toBeGreaterThan(0.5);
    expect(J.Hips.y / 1.75).toBeLessThan(0.58);
    expect(J.LeftArm.y / 1.75).toBeGreaterThan(0.77);
    expect(J.LeftArm.y / 1.75).toBeLessThan(0.85);
    expect(J.LeftLeg.y / 1.75).toBeGreaterThan(0.24);
    expect(J.LeftLeg.y / 1.75).toBeLessThan(0.33);
    expect(J.Head.y / 1.75).toBeGreaterThan(0.84);
    expect(J.Head.y / 1.75).toBeLessThan(0.9);
    expect(J.LeftArm.x).toBeGreaterThan(0.16);
    expect(J.LeftArm.x).toBeLessThan(0.25);
    expect(J.LeftHand.x).toBeGreaterThan(0.62);
    expect(J.LeftHand.x).toBeLessThan(0.85);
    // Symmetric, with the toes in front.
    for (const bone of ['Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot'] as const) {
      expect(Math.abs(J[`Left${bone}`].x + J[`Right${bone}`].x), bone).toBeLessThan(0.02);
      expect(Math.abs(J[`Left${bone}`].y - J[`Right${bone}`].y), bone).toBeLessThan(0.03);
    }
    expect(J.LeftToe_End.z).toBeGreaterThan(J.LeftFoot.z + 0.1);
    expect(J.RightToe_End.z).toBeGreaterThan(J.RightFoot.z + 0.1);
  });

  it.skipIf(!statue)('keeps the face photo on the head and the limbs on their own side', () => {
    const result = autoRig(statue!.clone(true));
    expect(result.meshes.length).toBeGreaterThanOrEqual(2);
    // Everything but the body is a small patch on the face.
    const [body, ...patches] = [...result.meshes].sort((a, b) => b.geometry.getAttribute('position').count - a.geometry.getAttribute('position').count);
    for (const patch of patches) {
      const position = patch.geometry.getAttribute('position');
      const box = new THREE.Box3().setFromBufferAttribute(position as THREE.BufferAttribute);
      expect(box.min.y).toBeGreaterThan(1.5);
      // In front of the head joint.
      expect(box.getCenter(new THREE.Vector3()).z).toBeGreaterThan(result.joints.Head.z);
      for (let i = 0; i < position.count; i++) expect(weightsOf(patch, i).Head).toBeCloseTo(1, 4);
    }
    eachVertex(result, (p, w, mesh) => {
      if (mesh !== body) return;
      const total = Object.values(w).reduce((sum, value) => sum + value, 0);
      expect(total).toBeCloseTo(1, 5);
      if (Math.abs(p.x) > 0.3) {
        // Out on an arm: only that arm.
        const side = p.x > 0 ? 'Left' : 'Right';
        expect((w[`${side}Arm`] ?? 0) + (w[`${side}ForeArm`] ?? 0) + (w[`${side}Hand`] ?? 0)).toBeCloseTo(1, 5);
      }
      if (Math.abs(p.x) > result.joints.LeftHand.x + 0.06) expect(w[p.x > 0 ? 'LeftHand' : 'RightHand']).toBeGreaterThan(0.95);
      if (p.y < 0.5 && Math.abs(p.x) > 0.03) expect(sideWeight(w, p.x > 0 ? 'Right' : 'Left')).toBeLessThan(1e-6);
      if (p.y > 1.56) expect(w.Head).toBeCloseTo(1, 5);
    });
  });

  it.skipIf(!statue)('becomes a character every built-in dance plays on', () => {
    const asset = buildCharacterAsset(characterDef(name), { root: statue!.clone(true), animations: [], format: 'glb' });
    expect(asset.height).toBeCloseTo(1.75, 3);
    const instance = asset.instantiate();
    const mixer = new THREE.AnimationMixer(instance.root);
    const v = new THREE.Vector3();
    for (const def of BUILTIN_DANCES) {
      const dance = compileScheme(def.scheme!, { name: def.id });
      const clip = retargetClip(dance.clip, dance.rig, asset.rig);
      expect(clip.tracks.length, def.id).toBeGreaterThan(REQUIRED_BONES.length);
      const action = mixer.clipAction(clip);
      action.play();
      mixer.setTime(clip.duration * 0.37);
      instance.root.updateMatrixWorld(true);
      // Nothing explodes: every vertex stays within arm's reach of the dancer.
      for (const mesh of instance.meshes) {
        const position = mesh.geometry.getAttribute('position');
        for (let i = 0; i < position.count; i += 7) {
          mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
          expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
          expect(Math.hypot(v.x, v.z), def.id).toBeLessThan(1.6);
          expect(v.y, def.id).toBeGreaterThan(-0.3);
          expect(v.y, def.id).toBeLessThan(2.9);
        }
      }
      action.stop();
      mixer.uncacheClip(clip);
    }
    instance.dispose();
    asset.dispose();
  });
});
