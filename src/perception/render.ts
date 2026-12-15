// Software renderer: triangle mesh -> depth, normal, mask and face-id images from fixed viewpoints.
// Pure TypeScript, no GPU, no DOM: runs in Node, a Worker and the browser.
//
// The part is centred on its bounding-box centre and scaled into the unit sphere, then rendered with an
// orthographic camera, so renders do not depend on the part's size or position (only on its orientation).

import type { ReviewMesh } from "../review/types";
import type { PointSample, RenderedView } from "./types";

type V3 = [number, number, number];

export interface ViewSpec {
  name: string;
  /** Direction from the part towards the camera. */
  eye: V3;
}

const s3 = Math.sqrt(1 / 3);
/** Six axis views and four upper isometric views. */
export const STANDARD_VIEWS: ViewSpec[] = [
  { name: "+x", eye: [1, 0, 0] },
  { name: "-x", eye: [-1, 0, 0] },
  { name: "+y", eye: [0, 1, 0] },
  { name: "-y", eye: [0, -1, 0] },
  { name: "+z", eye: [0, 0, 1] },
  { name: "-z", eye: [0, 0, -1] },
  { name: "iso++", eye: [s3, s3, s3] },
  { name: "iso-+", eye: [-s3, s3, s3] },
  { name: "iso+-", eye: [s3, -s3, s3] },
  { name: "iso--", eye: [-s3, -s3, s3] },
];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Centre and scale so that every vertex lies within the unit sphere. Returns new positions. */
export function normaliseMesh(mesh: ReviewMesh): Float32Array {
  const p = mesh.positions;
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[i + k]);
      max[k] = Math.max(max[k], p[i + k]);
    }
  const c: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let r = 0;
  for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.hypot(p[i] - c[0], p[i + 1] - c[1], p[i + 2] - c[2]));
  r = r || 1;
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = (p[i + k] - c[k]) / r;
  return out;
}

/** faceId for each triangle, from faceGroups (start and count are in index entries). */
export function triangleFaceIds(mesh: ReviewMesh): Int32Array {
  const ids = new Int32Array(mesh.indices.length / 3).fill(-1);
  for (const g of mesh.faceGroups) for (let i = g.start / 3; i < (g.start + g.count) / 3; i++) ids[i] = g.faceId;
  return ids;
}

function cameraBasis(eye: V3): { right: V3; up: V3; fwd: V3 } {
  const fwd = norm([-eye[0], -eye[1], -eye[2]]); // camera looks along fwd
  const worldUp: V3 = Math.abs(fwd[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const right = norm(cross(fwd, worldUp));
  const up = norm(cross(right, fwd));
  return { right, up, fwd };
}

export function renderView(mesh: ReviewMesh, view: ViewSpec, size = 128, positions = normaliseMesh(mesh), triFace = triangleFaceIds(mesh)): RenderedView {
  const W = size;
  const H = size;
  const { right, up, fwd } = cameraBasis(view.eye);
  const n = positions.length / 3;
  // Project: x, y in [-1, 1] -> pixels (with half a pixel of margin), z = distance along fwd in [-1, 1].
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const scale = (W - 1) / 2;
  for (let i = 0; i < n; i++) {
    const v: V3 = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    px[i] = (dot(v, right) + 1) * scale;
    py[i] = (1 - dot(v, up)) * ((H - 1) / 2);
    pz[i] = dot(v, fwd);
  }
  const zbuf = new Float32Array(W * H).fill(Infinity);
  const depth = new Float32Array(W * H);
  const normal = new Float32Array(3 * W * H);
  const mask = new Uint8Array(W * H);
  const faceId = new Int32Array(W * H).fill(-1);
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    // World-space face normal, then view space; flip to face the camera (meshes may not be consistently wound).
    const pa: V3 = [positions[3 * a], positions[3 * a + 1], positions[3 * a + 2]];
    const pb: V3 = [positions[3 * b], positions[3 * b + 1], positions[3 * b + 2]];
    const pc: V3 = [positions[3 * c], positions[3 * c + 1], positions[3 * c + 2]];
    const fn = norm(cross([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]));
    let nv: V3 = [dot(fn, right), dot(fn, up), -dot(fn, fwd)];
    if (nv[2] < 0) nv = [-nv[0], -nv[1], -nv[2]];
    const x0 = px[a], y0 = py[a], x1 = px[b], y1 = py[b], x2 = px[c], y2 = py[c];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-12) continue;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    const fid = triFace[t / 3];
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        // Barycentric weights at the pixel centre; accept edges (>= -eps) so shared edges leave no gaps.
        const w0 = ((x1 - x) * (y2 - y) - (x2 - x) * (y1 - y)) / area;
        const w1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const z = w0 * pz[a] + w1 * pz[b] + w2 * pz[c];
        const k = y * W + x;
        if (z >= zbuf[k]) continue;
        zbuf[k] = z;
        mask[k] = 1;
        depth[k] = Math.min(1, Math.max(0, (1 - z) / 2));
        normal[3 * k] = nv[0];
        normal[3 * k + 1] = nv[1];
        normal[3 * k + 2] = nv[2];
        faceId[k] = fid;
      }
  }
  return { name: view.name, width: W, height: H, depth, normal, mask, faceId };
}

export function renderViews(mesh: ReviewMesh, opts: { size?: number; views?: ViewSpec[] } = {}): RenderedView[] {
  const positions = normaliseMesh(mesh);
  const tri = triangleFaceIds(mesh);
  return (opts.views ?? STANDARD_VIEWS).map((v) => renderView(mesh, v, opts.size ?? 128, positions, tri));
}

/**
 * RGB image (3 bytes per pixel, row-major) for image encoders.
 *  normal: normal-map colours (x, y, z mapped from [-1, 1] to [0, 255]), white background;
 *  depth:  grey levels, near is bright, black background;
 *  shaded: grey Lambert shading from a light over the camera's left shoulder, white background.
 */
export function viewToRgb(v: RenderedView, mode: "normal" | "depth" | "shaded" = "shaded"): Uint8ClampedArray {
  const out = new Uint8ClampedArray(3 * v.width * v.height);
  const L = norm([-0.4, 0.5, 0.77]);
  for (let k = 0; k < v.width * v.height; k++) {
    const o = 3 * k;
    if (!v.mask[k]) {
      const bg = mode === "depth" ? 0 : 255;
      out[o] = out[o + 1] = out[o + 2] = bg;
      continue;
    }
    const nx = v.normal[o], ny = v.normal[o + 1], nz = v.normal[o + 2];
    if (mode === "normal") {
      out[o] = Math.round((nx + 1) * 127.5);
      out[o + 1] = Math.round((ny + 1) * 127.5);
      out[o + 2] = Math.round((nz + 1) * 127.5);
    } else {
      const g = mode === "depth" ? 255 * v.depth[k] : 40 + 200 * Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      out[o] = out[o + 1] = out[o + 2] = Math.round(g);
    }
  }
  return out;
}

/** mulberry32 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Area-weighted random points on the surface (normalised into the unit sphere), with face normals and face ids. */
export function samplePoints(mesh: ReviewMesh, count = 2048, seed = 1): PointSample {
  const p = normaliseMesh(mesh);
  const idx = mesh.indices;
  const tri = triangleFaceIds(mesh);
  const nt = idx.length / 3;
  const cum = new Float64Array(nt);
  let total = 0;
  for (let t = 0; t < nt; t++) {
    const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
    const cr = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]);
    total += Math.hypot(cr[0], cr[1], cr[2]) / 2;
    cum[t] = total;
  }
  const rand = rng(seed);
  const points = new Float32Array(3 * count);
  const normals = new Float32Array(3 * count);
  const faceIds = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const r = rand() * total;
    let lo = 0, hi = nt - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const t = lo;
    const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
    let u = rand(), v = rand();
    if (u + v > 1) (u = 1 - u), (v = 1 - v);
    for (let k = 0; k < 3; k++) points[3 * i + k] = p[a + k] + u * (p[b + k] - p[a + k]) + v * (p[c + k] - p[a + k]);
    const n = norm(cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]));
    normals.set(n, 3 * i);
    faceIds[i] = tri[t];
  }
  return { points, normals, faceIds };
}
