import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveBin } from "../../server/git-coworktree/bin.ts";

test("resolveBin uses quoted GIT_COWORKTREE_BIN with surrounding whitespace", () => {
  const dir = mkdtempSync(join(tmpdir(), "cow-bin-"));
  const binPath = join(dir, "git-coworktree");
  writeFileSync(binPath, "#!/bin/sh\n");
  chmodSync(binPath, 0o755);
  assert.equal(resolveBin({ GIT_COWORKTREE_BIN: `  '${binPath}'  ` }), binPath);
});

test("resolveBin expands ~/bin/git-coworktree via HOME", () => {
  const home = mkdtempSync(join(tmpdir(), "cow-home-"));
  const binDir = join(home, "bin");
  mkdirSync(binDir, { recursive: true });
  const binPath = join(binDir, "git-coworktree");
  writeFileSync(binPath, "#!/bin/sh\n");
  chmodSync(binPath, 0o755);
  assert.equal(
    resolveBin({ HOME: home, GIT_COWORKTREE_BIN: "~/bin/git-coworktree", PATH: "" }),
    binPath,
  );
});

test("resolveBin skips non-executable GIT_COWORKTREE_BIN and uses PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "cow-path-"));
  const bad = join(dir, "bad");
  const goodDir = join(dir, "path");
  mkdirSync(goodDir);
  writeFileSync(bad, "#!/bin/sh\n");
  chmodSync(bad, 0o644);
  const good = join(goodDir, "git-coworktree");
  writeFileSync(good, "#!/bin/sh\n");
  chmodSync(good, 0o755);
  assert.equal(resolveBin({ GIT_COWORKTREE_BIN: bad, PATH: goodDir }), good);
});

test("resolveBin finds git-coworktree under GOPATH entry bin", () => {
  const dir = mkdtempSync(join(tmpdir(), "cow-go-"));
  const goBin = join(dir, "gopath", "bin");
  mkdirSync(goBin, { recursive: true });
  const binPath = join(goBin, "git-coworktree");
  writeFileSync(binPath, "#!/bin/sh\n");
  chmodSync(binPath, 0o755);
  assert.equal(resolveBin({ GOPATH: join(dir, "gopath"), PATH: "" }), binPath);
});

test("resolveBin ignores relative GOBIN", () => {
  const dir = mkdtempSync(join(tmpdir(), "cow-gobin-"));
  const home = mkdtempSync(join(tmpdir(), "cow-gobin-home-"));
  mkdirSync(join(home, "go", "bin"), { recursive: true });
  const pathDir = join(dir, "on-path");
  mkdirSync(pathDir);
  const onPath = join(pathDir, "git-coworktree");
  writeFileSync(onPath, "#!/bin/sh\n");
  chmodSync(onPath, 0o755);
  assert.equal(resolveBin({ GOBIN: "relative-bin", PATH: pathDir, HOME: home }), onPath);
});

test("resolveBin finds executable git-coworktree on PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "cow-path-only-"));
  const home = mkdtempSync(join(tmpdir(), "cow-home2-"));
  mkdirSync(join(home, "go", "bin"), { recursive: true });
  const binPath = join(dir, "git-coworktree");
  writeFileSync(binPath, "#!/bin/sh\n");
  chmodSync(binPath, 0o755);
  assert.equal(resolveBin({ PATH: dir, HOME: home }), binPath);
});

test("resolveBin returns null when nothing is on PATH or standard dirs", () => {
  const home = mkdtempSync(join(tmpdir(), "cow-empty-"));
  mkdirSync(join(home, "go", "bin"), { recursive: true });
  assert.equal(resolveBin({ PATH: "", HOME: home }), null);
});
