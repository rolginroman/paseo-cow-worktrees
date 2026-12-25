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

/**
 * Where a kind that creates a local branch starts it; null for a kind that checks one out, and
 * for a change request without a head SHA, which buildArgs declines.
 */
export function newBranchStart(request: PluginWorktreeCreateInput): string | null {
  switch (request.kind) {
    case "branch-off":
      return request.startPoint ?? request.baseRef;
    case "checkout-change-request":
    case "checkout-github-pr":
      return request.headSha ?? null;
    case "checkout-branch":
      return null;
    default:
      request satisfies never;
      return null;
  }
}
