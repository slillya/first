// Small procedural meshes (box, cylinder, tube, L-bracket) for tests and model trials. Pure: browser-safe.
// Each B-rep-like face gets its own face group, as the kernel's meshes do.
import type { ReviewMesh } from "../review/types";

type V3 = [number, number, number];

class Builder {
  pos: number[] = [];
  idx: number[] = [];
  groups: { start: number; count: number; faceId: number }[] = [];
  private face = 0;
  /** Add one face made of triangles over the given vertices. */
  addFace(verts: V3[], tris: [number, number, number][]): void {
    const base = this.pos.length / 3;
    for (const v of verts) this.pos.push(...v);
    const start = this.idx.length;
    for (const t of tris) this.idx.push(base + t[0], base + t[1], base + t[2]);
    this.groups.push({ start, count: this.idx.length - start, faceId: this.face++ });
  }
  quad(a: V3, b: V3, c: V3, d: V3) {
    this.addFace([a, b, c, d], [[0, 1, 2], [0, 2, 3]]);
  }
  mesh(): ReviewMesh {
    return { positions: Float32Array.from(this.pos), indices: Uint32Array.from(this.idx), faceGroups: this.groups };
  }
}

function boxInto(b: Builder, [x0, y0, z0]: V3, [x1, y1, z1]: V3) {
  b.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]); // bottom
  b.quad([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]); // top
  b.quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]); // -y
  b.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]); // +y
  b.quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]); // -x
  b.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]); // +x
}

export function boxMesh(sx: number, sy: number, sz: number): ReviewMesh {
  const b = new Builder();
  boxInto(b, [0, 0, 0], [sx, sy, sz]);
  return b.mesh();
}

/** L-bracket: a base plate (length x width x t) with an upright leg (t x width x height) on one end. */
export function lBracketMesh(length: number, width: number, height: number, t: number): ReviewMesh {
  const b = new Builder();
  boxInto(b, [0, 0, 0], [length, width, t]);
  boxInto(b, [0, 0, t], [t, width, height]);
  return b.mesh();
}

function ring(r: number, z: number, n: number): V3[] {
  return Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z] as V3);
}

export function cylinderMesh(radius: number, height: number, segments = 48): ReviewMesh {
  const b = new Builder();
  const lo = ring(radius, 0, segments);
  const hi = ring(radius, height, segments);
  const side: [number, number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    side.push([i, j, segments + j], [i, segments + j, segments + i]);
  }
  b.addFace([...lo, ...hi], side);
  b.addFace([[0, 0, 0], ...lo], lo.map((_, i) => [0, 1 + ((i + 1) % segments), 1 + i] as [number, number, number]));
  b.addFace([[0, 0, height], ...hi], hi.map((_, i) => [0, 1 + i, 1 + ((i + 1) % segments)] as [number, number, number]));
  return b.mesh();
}

export function tubeMesh(outer: number, inner: number, height: number, segments = 48): ReviewMesh {
  const b = new Builder();
  const wall = (r: number) => {
    const lo = ring(r, 0, segments);
    const hi = ring(r, height, segments);
    const tris: [number, number, number][] = [];
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      tris.push([i, j, segments + j], [i, segments + j, segments + i]);
    }
    b.addFace([...lo, ...hi], tris);
  };
  wall(outer);
  wall(inner);
  for (const z of [0, height]) {
    const o = ring(outer, z, segments);
    const i = ring(inner, z, segments);
    const tris: [number, number, number][] = [];
    for (let k = 0; k < segments; k++) {
      const j = (k + 1) % segments;
      tris.push([k, j, segments + j], [k, segments + j, segments + k]);
    }
    b.addFace([...o, ...i], tris);
  }
  return b.mesh();
}

/** Rotate a mesh about the x, y then z axes (radians) and translate it. Returns a new mesh. */
export function transformMesh(m: ReviewMesh, rx: number, ry: number, rz: number, t: V3 = [0, 0, 0]): ReviewMesh {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  const p = new Float32Array(m.positions.length);
  for (let i = 0; i < p.length; i += 3) {
    let [x, y, z] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
    [y, z] = [cx * y - sx * z, sx * y + cx * z];
    [x, z] = [cy * x + sy * z, -sy * x + cy * z];
    [x, y] = [cz * x - sz * y, sz * x + cz * y];
    p[i] = x + t[0];
    p[i + 1] = y + t[1];
    p[i + 2] = z + t[2];
  }
  return { ...m, positions: p };
}
