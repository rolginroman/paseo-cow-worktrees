import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginWorktreeCreateInput } from "@getpaseo/plugin/server";
import { buildArgs } from "../../server/git-coworktree/args.ts";

const base = {
  repoRoot: "/repo",
  sourceCheckout: "/repo/main",
  branch: "feature/x",
  slug: "x",
  path: "/repo/wt/x",
  untrusted: false,
} as const;

test("branch-off uses startPoint when set", () => {
  const request = {
    ...base,
    kind: "branch-off",
    baseRef: "main",
    startPoint: "origin/main",
  } satisfies PluginWorktreeCreateInput;
  assert.deepEqual(buildArgs(request), [
    "add",
    "-b",
    "feature/x",
    "--no-track",
    "/repo/wt/x",
    "origin/main",
  ]);
});

test("checkout-branch adds existing branch", () => {
  const request = {
    ...base,
    kind: "checkout-branch",
  } satisfies PluginWorktreeCreateInput;
  assert.deepEqual(buildArgs(request), ["add", "/repo/wt/x", "feature/x"]);
});

test("checkout-github-pr uses headSha", () => {
  const request = {
    ...base,
    kind: "checkout-github-pr",
    baseRef: "main",
    githubPrNumber: 1,
    headRef: "head",
    headSha: "abc123",
  } satisfies PluginWorktreeCreateInput;
  assert.deepEqual(buildArgs(request), [
    "add",
    "-b",
    "feature/x",
    "--no-track",
    "/repo/wt/x",
    "abc123",
  ]);
});

test("checkout-github-pr without headSha declines", () => {
  const request = {
    ...base,
    kind: "checkout-github-pr",
    baseRef: "main",
    githubPrNumber: 1,
    headRef: "head",
  } satisfies PluginWorktreeCreateInput;
  assert.equal(buildArgs(request), null);
});
