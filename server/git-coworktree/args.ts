import { resolve } from "node:path";
import type { PluginWorktreeCreateInput } from "@getpaseo/plugin/server";

export function buildArgs(request: PluginWorktreeCreateInput): string[] | null {
  const worktreePath = resolve(request.path);
  switch (request.kind) {
    case "branch-off":
      return [
        "add",
        "-b",
        request.branch,
        "--no-track",
        worktreePath,
        request.startPoint ?? request.baseRef,
      ];
    case "checkout-branch":
      return ["add", worktreePath, request.branch];
    case "checkout-change-request":
    case "checkout-github-pr":
      if (!request.headSha) return null;
      return ["add", "-b", request.branch, "--no-track", worktreePath, request.headSha];
    default:
      // A kind newer than this plugin: decline, so Paseo creates the worktree itself.
      request satisfies never;
      return null;
  }
}

export function createsLocalBranch(request: PluginWorktreeCreateInput): boolean {
  switch (request.kind) {
    case "branch-off":
    case "checkout-change-request":
    case "checkout-github-pr":
      return true;
    case "checkout-branch":
      return false;
    default:
      request satisfies never;
      return false;
  }
}
