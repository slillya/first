// In-memory tolerant lookup. Keys are kept sorted by volume (and, for lookup at
// any scale, by the first scale-free number); a query takes the range from
// keyRanges(), binary-searches it, then checks every invariant pairwise with
// keysAgree(). A later package runs the same ranges as an SQL query.
import { inRange, keyRanges, keysAgree, scaleFreeAgree, type ShapeKey } from "./key";

export interface Candidate {
  id: string;
  key: ShapeKey;
}

interface Entry extends Candidate {
  seq: number;
}

export class ShapeIndex {
  private entries: Entry[] = [];
  private byVolume: Entry[] | null = null;
  private byForm: Entry[] | null = null;
  private maxAccuracy = 0;
  private maxNumeric = 0;

  get size(): number {
    return this.entries.length;
  }

  add(id: string, key: ShapeKey): void {
    this.entries.push({ id, key, seq: this.entries.length });
    if (key.accuracy > this.maxAccuracy) this.maxAccuracy = key.accuracy;
    if (key.numeric > this.maxNumeric) this.maxNumeric = key.numeric;
    this.byVolume = this.byForm = null;
  }

  private sorted(which: "volume" | "form"): Entry[] {
    if (which === "volume") return (this.byVolume ??= [...this.entries].sort((a, b) => a.key.volume - b.key.volume || a.seq - b.seq));
    return (this.byForm ??= [...this.entries].sort((a, b) => a.key.scaleFree[0] - b.key.scaleFree[0] || a.seq - b.seq));
  }

  /** Every stored key whose invariants agree with `key` within the stated accuracy of both. In insertion order. */
  candidates(key: ShapeKey): Candidate[] {
    const r = keyRanges(key, this.maxAccuracy, this.maxNumeric);
    const list = this.sorted("volume");
    const out: Entry[] = [];
    for (let i = lowerBound(list, r.volume[0], (e) => e.key.volume); i < list.length && list[i].key.volume <= r.volume[1]; i++) {
      const e = list[i];
      if (!inRange(e.key.area, r.area)) continue;
      if (keysAgree(key, e.key)) out.push(e);
    }
    return out.sort((a, b) => a.seq - b.seq).map(({ id, key }) => ({ id, key }));
  }

  /** Stored keys that are the same shape at some scale (scale-free invariants agree). */
  candidatesAtAnyScale(key: ShapeKey): Candidate[] {
    const r = keyRanges(key, this.maxAccuracy, this.maxNumeric);
    const list = this.sorted("form");
    const out: Entry[] = [];
    for (let i = lowerBound(list, r.scaleFree[0][0], (e) => e.key.scaleFree[0]); i < list.length && list[i].key.scaleFree[0] <= r.scaleFree[0][1]; i++) {
      const e = list[i];
      if (scaleFreeAgree(key, e.key)) out.push(e);
    }
    return out.sort((a, b) => a.seq - b.seq).map(({ id, key }) => ({ id, key }));
  }
}

function lowerBound<T>(a: T[], x: number, f: (t: T) => number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (f(a[mid]) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
