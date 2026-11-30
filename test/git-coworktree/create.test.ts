import { join } from "node:path";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { execCommand } from "@getpaseo/plugin/server";
import type { PluginWorktreeCreateInput } from "@getpaseo/plugin/server";
import { createGitCoworktree } from "../../server/git-coworktree/index.ts";

async function initRepo(dir: string): Promise<void> {
  await execCommand("git", ["init", "-q"], { cwd: dir });
  await execCommand("git", ["config", "user.email", "t@test"], { cwd: dir });
  await execCommand("git", ["config", "user.name", "t"], { cwd: dir });
  writeFileSync(join(dir, "f"), "x\n");
  await execCommand("git", ["add", "f"], { cwd: dir });
  await execCommand("git", ["commit", "-qm", "init"], { cwd: dir });
  await execCommand("git", ["branch", "-M", "main"], { cwd: dir });
}

function fakeScript(recordDir: string): string {
  const path = join(recordDir, "fake-git-coworktree.sh");
  const body = `#!/bin/sh
dir="${recordDir}"
echo "$@" >> "$dir/argv"
if [ -n "$GIT_CONFIG_COUNT" ]; then
  echo "$GIT_CONFIG_COUNT" >> "$dir/count"
  echo "$GIT_CONFIG_KEY_0" >> "$dir/key0"
  echo "$GIT_CONFIG_VALUE_0" >> "$dir/value0"
else
  echo unset >> "$dir/count"
fi
exit 0
`;
  writeFileSync(path, body);
  chmodSync(path, 0o755);
  return path;
}

function baseRequest(repoRoot: string, source: string, wtPath: string): PluginWorktreeCreateInput {
  return {
    kind: "branch-off",
    repoRoot,
    sourceCheckout: source,
    branch: "feature/new",
    slug: "new",
    path: wtPath,
    baseRef: "main",
    untrusted: false,
  };
}

test("trusted branch-off create succeeds without hook env", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-create-"));
  const record = mkdtempSync(join(tmpdir(), "cow-rec-"));
  await initRepo(root);
  const fake = fakeScript(record);
  const wt = join(root, "wt");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: fake });
  const result = await mod.create(baseRequest(root, root, wt), {
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { type: "created", path: wt });
  assert.equal(readFileSync(join(record, "count"), "utf8").trim(), "unset");
});

test("untrusted branch-off passes hook-suppressing GIT_CONFIG_*", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-untrust-"));
  const record = mkdtempSync(join(tmpdir(), "cow-rec2-"));
  await initRepo(root);
  const fake = fakeScript(record);
  const wt = join(root, "wt2");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: fake });
  const req = { ...baseRequest(root, root, wt), untrusted: true };
  await mod.create(req, { signal: new AbortController().signal });
  assert.equal(readFileSync(join(record, "count"), "utf8").trim(), "1");
  assert.equal(readFileSync(join(record, "key0"), "utf8").trim(), "core.hooksPath");
  assert.equal(readFileSync(join(record, "value0"), "utf8").trim(), "/dev/null");
});

test("branch-off declines when local branch exists", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-dup-"));
  const record = mkdtempSync(join(tmpdir(), "cow-rec3-"));
  await initRepo(root);
  await execCommand("git", ["branch", "feature/new"], { cwd: root });
  const fake = fakeScript(record);
  const wt = join(root, "wt3");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: fake });
  const result = await mod.create(baseRequest(root, root, wt), {
    signal: new AbortController().signal,
  });
  assert.equal(result, undefined);
  assert.equal(existsSync(join(record, "argv")), false);
});

test("create rejects with stderr when fake exits 3", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-fail-"));
  const failScript = join(root, "fail.sh");
  writeFileSync(
    failScript,
    `#!/bin/sh
echo err-msg >&2
exit 3
`,
  );
  chmodSync(failScript, 0o755);
  await initRepo(root);
  const wt = join(root, "wt-fail");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: failScript });
  await assert.rejects(
    () => mod.create(baseRequest(root, root, wt), { signal: new AbortController().signal }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /err-msg/);
      return true;
    },
  );
});
