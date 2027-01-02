import { BufferAttribute, BufferGeometry, type Vector3 } from 'three';

/** Joins rings of points into one smooth surface. Each ring has the same number of points and closes on itself. */
export function loft(rings: Vector3[][], uv?: (at: Vector3) => [number, number]): BufferGeometry {
  const count = rings[0]!.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const faces: number[] = [];
  rings.forEach((ring, r) => ring.forEach((at, i) => {
    positions.push(at.x, at.y, at.z);
    uvs.push(...(uv ? uv(at) : [i / count, r / (rings.length - 1)]));
    if (r === rings.length - 1) return;
    const [a, b] = [r * count + i, r * count + (i + 1) % count];
    faces.push(a, b, b + count, a, b + count, a + count);
  }));
  const solid = new BufferGeometry();
  solid.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  solid.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  solid.setIndex(faces);
  solid.computeVertexNormals();
  return solid;
}
