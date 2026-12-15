// The owner guard (src/owner/guard.ts): where real owner data may live, and how it is read. Every file is created at run time
// and removed in `finally`; "inside" files live in tests/.tmp-owner-* of this repository.
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { firstJsonErrorOffset, insideGitWorkingTree, lineColumn, mayHoldRealOwnerData, readOwnerJson } from "../src/owner/guard";

const ROOT = join(__dirname, "..");
const REAL = JSON.stringify({ fictitious: false, note: "invented" });
type Ctx = { skip: () => void };

const withDirs = (body: (insideDir: string, outsideDir: string, file: string) => void): void => {
  const insideDir = mkdtempSync(join(ROOT, "tests", ".tmp-owner-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "owner-out-"));
  try {
    const file = join(insideDir, "real.json");
    writeFileSync(file, REAL);
    body(insideDir, outsideDir, file);
  } finally {
    rmSync(insideDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
};
const linked = (ctx: Ctx, make: () => void): void => {
  try {
    make();
  } catch (e) {
    console.warn(`link test skipped: the platform refused to create the link (${(e as NodeJS.ErrnoException).code})`);
    ctx.skip();
  }
};
const refused = (path: string, reason = "inside-git-working-tree"): void => {
  const v = mayHoldRealOwnerData(path);
  expect(v.ok).toBe(false);
  if (!v.ok) expect(v.reason).toBe(reason);
  const r = readOwnerJson(path);
  expect(r.ok && r.verdict.ok).toBe(false);
};

describe("mayHoldRealOwnerData: routes into the repository", () => {
  it("absolute, relative, .. and double slashes", () =>
    withDirs((insideDir, _o, file) => {
      refused(file);
      refused(relative(process.cwd(), file));
      refused(join(insideDir, "..", relative(join(insideDir, ".."), file)));
      refused(file.replace(sep + "tests" + sep, sep + sep + "tests" + sep + sep));
    }));
  it("a symbolic link outside, and a chain of links", (ctx) =>
    withDirs((_i, outsideDir, file) => {
      const l1 = join(outsideDir, "l1");
      const l2 = join(outsideDir, "l2");
      linked(ctx, () => { symlinkSync(file, l1); symlinkSync("l1", l2); });
      refused(l1);
      refused(l2);
    }));
  it("a linked directory", (ctx) =>
    withDirs((insideDir, outsideDir) => {
      const l = join(outsideDir, "dirlink");
      linked(ctx, () => symlinkSync(insideDir, l, "dir"));
      refused(join(l, "real.json"));
    }));
  it("an alias of the repository root", (ctx) =>
    withDirs((insideDir, outsideDir) => {
      const alias = join(outsideDir, "alias");
      linked(ctx, () => symlinkSync(ROOT, alias, "dir"));
      refused(join(alias, relative(ROOT, insideDir), "real.json"));
    }));
  it("a link inside the repository that points outside", (ctx) =>
    withDirs((insideDir, outsideDir) => {
      const target = join(outsideDir, "owner.json");
      writeFileSync(target, REAL);
      const l = join(insideDir, "out.json");
      linked(ctx, () => symlinkSync(target, l));
      refused(l);
    }));
  it("/proc/self/root", (ctx) => {
    if (!existsSync("/proc/self/root")) return ctx.skip();
    withDirs((_i, _o, file) => refused("/proc/self/root" + file));
  });
  it("/proc/self/cwd", (ctx) => {
    if (!existsSync("/proc/self/cwd") || process.cwd() !== ROOT) return ctx.skip();
    withDirs((_i, _o, file) => refused("/proc/self/cwd/" + relative(ROOT, file)));
  });
  it("/proc/self/fd/N", (ctx) => {
    if (!existsSync("/proc/self/fd")) return ctx.skip();
    withDirs((_i, _o, file) => {
      const fd = openSync(file, "r");
      try {
        refused(`/proc/self/fd/${fd}`);
      } finally {
        closeSync(fd);
      }
    });
  });
  it("a hard link outside to a file inside: a second name", (ctx) =>
    withDirs((_i, outsideDir, file) => {
      const h = join(outsideDir, "hard.json");
      linked(ctx, () => linkSync(file, h));
      refused(h, "second-name");
    }));
});

describe("mayHoldRealOwnerData: other working trees and what is allowed", () => {
  const tmp = (body: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "owner-wt-"));
    try {
      body(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  for (const kind of ["directory", "file"])
    it(`a .git ${kind} in an ancestor refuses; the same file outside is allowed`, () =>
      tmp((dir) => {
        const checkout = join(dir, "clone");
        mkdirSync(join(checkout, "deep", "er"), { recursive: true });
        if (kind === "directory") mkdirSync(join(checkout, ".git"));
        else writeFileSync(join(checkout, ".git"), "gitdir: /nowhere\n");
        const inside = join(checkout, "deep", "er", "real.json");
        writeFileSync(inside, REAL);
        expect(insideGitWorkingTree(inside)).toBe(true);
        refused(inside);
        const outside = join(dir, "owner.json");
        writeFileSync(outside, REAL);
        expect(insideGitWorkingTree(outside)).toBe(false);
        expect(mayHoldRealOwnerData(outside)).toEqual({ ok: true });
        const r = readOwnerJson(outside);
        expect(r.ok && r.verdict.ok).toBe(true);
      }));
  it("a file marked fictitious is exempt, inside a working tree and with a second name", (ctx) =>
    withDirs((insideDir, outsideDir) => {
      const f = join(insideDir, "fict.json");
      writeFileSync(f, JSON.stringify({ fictitious: true }));
      const r = readOwnerJson(f);
      expect(r.ok && r.fictitious && r.verdict.ok && r.insideTree).toBe(true);
      expect(mayHoldRealOwnerData(f, { fictitious: true })).toEqual({ ok: true });
      const h = join(outsideDir, "h.json");
      linked(ctx, () => linkSync(f, h));
      const rh = readOwnerJson(h);
      expect(rh.ok && rh.verdict.ok).toBe(true);
    }));
  it("a fictitious value must be the boolean true", () =>
    withDirs((insideDir) => {
      const f = join(insideDir, "s.json");
      writeFileSync(f, JSON.stringify({ fictitious: "true" }));
      const r = readOwnerJson(f);
      expect(r.ok && r.fictitious).toBe(false);
      expect(r.ok && r.verdict.ok).toBe(false);
    }));
  it("nothing of the temporary directories remains", () => expect(readdirSync(join(ROOT, "tests")).filter((n) => n.startsWith(".tmp-owner-"))).toEqual([]));
});

describe("readOwnerJson: reading", () => {
  const tmp = (body: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "owner-rd-"));
    try {
      body(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  it("removes a leading byte-order mark", () =>
    tmp((dir) => {
      const f = join(dir, "bom.json");
      writeFileSync(f, "﻿" + JSON.stringify({ a: 1 }));
      const r = readOwnerJson(f);
      expect(r.ok && r.value).toEqual({ a: 1 });
    }));
  it("reports line and column of the first syntax error and nothing of the content", () =>
    tmp((dir) => {
      const f = join(dir, "bad.json");
      writeFileSync(f, '{\n  "QZXKEY": "QZXVAL",\n  QZXBAD }');
      const r = readOwnerJson(f);
      expect(r).toEqual({ ok: false, failure: "syntax", line: 3, column: 3 });
      expect(JSON.stringify(r)).not.toContain("QZX");
    }));
  it("reports the error code only for a file that cannot be read", () =>
    tmp((dir) => {
      expect(readOwnerJson(join(dir, "QZXmissing.json"))).toEqual({ ok: false, failure: "unreadable", errorCode: "ENOENT" });
      const r = readOwnerJson(dir);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain(dir);
    }));
});

describe("readOwnerJson: the checks after the read (the betweenChecks seam)", () => {
  const tmp = (body: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "owner-bc-"));
    try {
      body(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  it("a .git directory that appears in an ancestor after the read is refused as inside-git-working-tree", () =>
    tmp((dir) => {
      const checkout = join(dir, "later-clone");
      mkdirSync(join(checkout, "data"), { recursive: true });
      const f = join(checkout, "data", "real.json");
      writeFileSync(f, REAL);
      expect(readOwnerJson(f)).toMatchObject({ ok: true, verdict: { ok: true }, insideTree: false });
      let calls = 0;
      const r = readOwnerJson(f, { betweenChecks: () => { calls++; mkdirSync(join(checkout, ".git")); } });
      expect(calls).toBe(1);
      expect(r.ok && r.verdict).toMatchObject({ ok: false, reason: "inside-git-working-tree" });
    }));
  it("a file replaced by another with the same content after the read is refused as changed-while-reading", () =>
    tmp((dir) => {
      const f = join(dir, "owner.json");
      writeFileSync(f, REAL);
      expect(readOwnerJson(f)).toMatchObject({ ok: true, verdict: { ok: true } });
      let calls = 0;
      const r = readOwnerJson(f, {
        betweenChecks: () => {
          calls++;
          const other = join(dir, "beside.json");
          writeFileSync(other, REAL);
          renameSync(other, f);
        },
      });
      expect(calls).toBe(1);
      expect(r.ok && r.verdict).toMatchObject({ ok: false, reason: "changed-while-reading" });
    }));
});

describe("firstJsonErrorOffset", () => {
  it("a vertical tab is not JSON whitespace: it is the first error where whitespace is allowed", () => {
    for (const [t, at] of [["\u000b{}", 0], ["[\u000b1]", 1], ['{"a":1,\u000b"b":2}', 7], ['{"a"\u000b:1}', 4], ["[1,\u000b2]", 3], ["[1\u000b]", 2], ["{}\u000b", 2]] as const) {
      expect(() => JSON.parse(t)).toThrow();
      expect(firstJsonErrorOffset(t), JSON.stringify(t)).toBe(at);
    }
  });
  const good = ['{"a":[1,2.5e-3,-0,true,false,null,"x\\n\\u00e9"],"b":{}}', "[]", " 1 ", '"s"', "null", "[[],[{}]]"];
  const bad: [string, number][] = [
    ["", 0], ["{", 1], ["[1,]", 3], ['{"a":1,}', 7], ["[01]", 2], ["[1 2]", 3], ["tru", 0], ['"abc', 4], ['"a\\x"', 3], ['"\\u12G4"', 3],
    ["{'a':1}", 1], ["[1] x", 4], ['{"a" 1}', 5], ['{"a":}', 5], ["[-]", 1], ["[1.]", 2], ["\u0000", 0],
  ];
  it("accepts what JSON.parse accepts", () => {
    for (const t of good) {
      expect(() => JSON.parse(t)).not.toThrow();
      expect(firstJsonErrorOffset(t), t).toBeUndefined();
    }
  });
  it("finds the first error", () => {
    for (const [t, at] of bad) {
      expect(() => JSON.parse(t), t).toThrow();
      expect(firstJsonErrorOffset(t), t).toBe(at);
    }
  });
  it("counts lines and columns from 1", () => {
    expect(lineColumn("ab\ncd", 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumn("ab\ncd", 4)).toEqual({ line: 2, column: 2 });
    expect(lineColumn("ab\n", 3)).toEqual({ line: 2, column: 1 });
  });
});
