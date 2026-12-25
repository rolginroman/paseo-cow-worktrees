import { join } from "node:path";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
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

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execCommand("git", args, { cwd });
  return stdout.trim();
}

function script(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}`);
  chmodSync(path, 0o755);
  return path;
}

/** Another create's worktree at `wtPath` on `branch`, with a file git does not track and a lock. */
function anotherCreate(wtPath: string, branch: string): string {
  return `git worktree add -q -b ${branch} "${wtPath}" main
echo "their work" > "${wtPath}/notes.txt"
git worktree lock --reason "another create" "${wtPath}"
`;
}

/** Asserts that another create's worktree at `wtPath` is as `anotherCreate` made it. */
async function assertAnotherCreateIntact(root: string, wtPath: string, branch: string) {
  const list = await git(root, "worktree", "list", "--porcelain");
  const entry = list
    .split(/\n\n/)
    .find((block) => block.startsWith(`worktree ${realpathSync(wtPath)}\n`));
  assert.ok(entry, `no worktree at ${wtPath} in:\n${list}`);
  assert.match(entry, new RegExp(`^branch refs/heads/${branch}$`, "m"));
  assert.match(entry, /^locked another create$/m);
  assert.equal(readFileSync(join(wtPath, "notes.txt"), "utf8"), "their work\n");
  assert.equal(await git(root, "rev-parse", branch), await git(root, "rev-parse", "main"));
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

test("untrusted branch-off declines before git-coworktree runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-untrust-"));
  const record = mkdtempSync(join(tmpdir(), "cow-rec2-"));
  await initRepo(root);
  const fake = fakeScript(record);
  const wt = join(root, "wt2");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: fake });
  const req = { ...baseRequest(root, root, wt), untrusted: true };
  const result = await mod.create(req, { signal: new AbortController().signal });
  assert.equal(result, undefined);
  assert.equal(existsSync(join(record, "argv")), false);
  assert.equal(existsSync(wt), false);
});

test("a create kind this plugin does not know declines before git-coworktree runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-kind-"));
  const record = mkdtempSync(join(tmpdir(), "cow-rec4-"));
  await initRepo(root);
  const fake = fakeScript(record);
  const wt = join(root, "wt4");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: fake });
  // A kind that a later Paseo may send.
  const req = {
    ...baseRequest(root, root, wt),
    kind: "checkout-something-new",
  } as unknown as PluginWorktreeCreateInput;
  const result = await mod.create(req, { signal: new AbortController().signal });
  assert.equal(result, undefined);
  assert.equal(existsSync(join(record, "argv")), false);
  assert.equal(existsSync(wt), false);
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

test("a failed create leaves another create's worktree, files, branch and lock as they were", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-other-"));
  await initRepo(root);
  const wt = join(root, "wt-other");
  const main = await git(root, "rev-parse", "main");
  // Another create takes the requested path and branch after the plugin's checks, then
  // git-coworktree fails.
  const failScript = script(
    root,
    "fail.sh",
    `${anotherCreate(wt, "feature/new")}echo err-msg >&2\nexit 3\n`,
  );
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: failScript });
  await assert.rejects(
    () => mod.create(baseRequest(root, root, wt), { signal: new AbortController().signal }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /err-msg/);
      assert.match(
        err.message,
        new RegExp(
          `Left in place: path .*wt-other; branch feature/new at ${main}, checked out at .*wt-other\\.`,
        ),
      );
      return true;
    },
  );
  await assertAnotherCreateIntact(root, wt, "feature/new");
});

test("a failed create keeps a branch of the requested name that points elsewhere", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-moved-"));
  await initRepo(root);
  const elsewhere = await git(root, "commit-tree", "-p", "main", "-m", "elsewhere", "main^{tree}");
  const wt = join(root, "wt-moved");
  // Something else makes the requested branch at another commit, then git-coworktree fails.
  const failScript = script(root, "fail.sh", `git branch feature/new ${elsewhere}\nexit 3\n`);
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: failScript });
  await assert.rejects(
    () => mod.create(baseRequest(root, root, wt), { signal: new AbortController().signal }),
    new RegExp(`Left in place: branch feature/new at ${elsewhere}, checked out nowhere\\.`),
  );
  assert.equal(await git(root, "rev-parse", "feature/new"), elsewhere);
});

test("a failed create keeps a branch another caller made with the requested name at the same commit", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-same-"));
  await initRepo(root);
  const main = await git(root, "rev-parse", "main");
  const wt = join(root, "wt-same");
  // Another caller makes the requested branch at the commit this create starts it at, checks it
  // out nowhere, then git-coworktree fails: nothing tells that branch from one this create made.
  const failScript = script(root, "fail.sh", "git branch feature/new main\nexit 3\n");
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: failScript });
  await assert.rejects(
    () => mod.create(baseRequest(root, root, wt), { signal: new AbortController().signal }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        new RegExp(`Left in place: branch feature/new at ${main}, checked out nowhere\\.`),
      );
      assert.match(err.message, /check the branch before retrying with the same branch name/);
      return true;
    },
  );
  assert.equal(await git(root, "rev-parse", "feature/new"), main);
});

test("a failed create keeps and reports the branch git made, and the worktree it found", async () => {
  const root = mkdtempSync(join(tmpdir(), "cow-own-"));
  await initRepo(root);
  const main = await git(root, "rev-parse", "main");
  const wt = join(root, "wt-own");
  await execCommand("sh", ["-c", anotherCreate(wt, "other")], { cwd: root });
  // Plain git stands in for git-coworktree, whose add hands this failure to git: git makes the
  // new branch, then refuses the path that another create's worktree holds.
  const gitScript = script(root, "git-worktree.sh", 'exec git worktree "$@"\n');
  const mod = createGitCoworktree({ ...process.env, GIT_COWORKTREE_BIN: gitScript });
  await assert.rejects(
    () => mod.create(baseRequest(root, root, wt), { signal: new AbortController().signal }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /already exists/);
      assert.match(
        err.message,
        new RegExp(
          `Left in place: path .*wt-own; branch feature/new at ${main}, checked out nowhere\\.`,
        ),
      );
      return true;
    },
  );
  assert.equal(await git(root, "rev-parse", "feature/new"), main);
  await assertAnotherCreateIntact(root, wt, "other");
});
