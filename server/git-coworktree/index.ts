import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  execCommand,
  type PluginHookContext,
  type PluginWorktreeCreateInput,
  type PluginWorktreeCreateResult,
} from "@getpaseo/plugin/server";
import { buildArgs, newBranchStart } from "./args.ts";
import { resolveBin } from "./bin.ts";
import { branchCheckedOutElsewhere, deleteBranchAt, hasLocalBranch, resolveCommit } from "./git.ts";

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

export interface GitCoworktree {
  readonly bin: string | null;
  create: (
    request: PluginWorktreeCreateInput,
    context: Pick<PluginHookContext, "signal">,
  ) => Promise<PluginWorktreeCreateResult | undefined>;
}

export function createGitCoworktree(env: NodeJS.ProcessEnv = process.env): GitCoworktree {
  const bin = resolveBin(env);

  return {
    bin,
    create: async (request, { signal }) => {
      if (!bin) {
        console.error(
          "git-coworktree not found: set GIT_COWORKTREE_BIN or install go.dw1.io/git-coworktree",
        );
        return undefined;
      }

      // git-coworktree copies the ignored files that the source's .worktreeinclude lists, which
      // Paseo skips for an untrusted worktree: decline, so that Paseo creates it on its own path.
      if (request.untrusted) return undefined;

      const args = buildArgs(request);
      if (!args) return undefined;

      const resolvedPath = resolve(request.path);

      const branchStart = newBranchStart(request);
      if (
        branchStart !== null &&
        (await hasLocalBranch(request.repoRoot, request.branch, signal))
      ) {
        return undefined;
      }
      if (
        request.kind === "checkout-branch" &&
        (await branchCheckedOutElsewhere(request.repoRoot, request.branch, signal))
      ) {
        return undefined;
      }
      // The commit that a branch made by this create points at, so that a failure deletes no other.
      const startCommit =
        branchStart === null
          ? null
          : await resolveCommit(request.sourceCheckout, branchStart, signal);

      const started = Date.now();
      const cmdLine = `${bin} ${args.join(" ")}`;
      try {
        await execCommand(bin, args, {
          cwd: request.sourceCheckout,
          signal,
          maxBuffer: MAX_OUTPUT_BYTES,
        });
        console.log(`git-coworktree create ok in ${Date.now() - started}ms: ${cmdLine}`);
        return { type: "created", path: resolvedPath };
      } catch (error) {
        const stderr = stderrOf(error)?.trim();
        const message = stderr || (error instanceof Error ? error.message : String(error));
        const left = await cleanUpFailedCreate(
          request,
          resolvedPath,
          branchStart !== null,
          startCommit,
        ).catch(
          (cleanupError: unknown) =>
            `\ncow-worktrees could not check what the failed create left: ${String(cleanupError)}`,
        );
        throw new Error(`${message}${left}`, { cause: error });
      }
    },
  };
}

/**
 * After a failed create, deletes the branch this create made and names what is left at the
 * requested path and branch. It removes no worktree: git-coworktree removes the one it made on the
 * failures it handles, and whatever else is there may be another create's. It deletes the branch
 * only while it points at `startCommit` and no worktree has it checked out, as a failed
 * `git worktree add -b` leaves its own branch.
 */
async function cleanUpFailedCreate(
  request: PluginWorktreeCreateInput,
  resolvedPath: string,
  makesBranch: boolean,
  startCommit: string | null,
): Promise<string> {
  const left: string[] = [];
  if (await pathExists(resolvedPath)) left.push(`path ${resolvedPath}`);
  if (makesBranch) {
    const deleted =
      startCommit !== null && (await deleteBranchAt(request.repoRoot, request.branch, startCommit));
    if (!deleted && (await hasLocalBranch(request.repoRoot, request.branch))) {
      left.push(`branch ${request.branch}`);
    }
  }
  if (left.length === 0) return "";
  return (
    `\ncow-worktrees left in place: ${left.join(", ")}. They may be another create's, or what` +
    " git-coworktree left: a worktree still locked as initializing, a worktree whose post-checkout" +
    " hook failed, a directory no worktree registers, or the branch its -b made. Check" +
    " `git worktree list --porcelain` before removing anything."
  );
}

/** The stderr that execCommand's rejection carries, without asserting the error's type. */
function stderrOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("stderr" in error)) return undefined;
  return typeof error.stderr === "string" ? error.stderr : undefined;
}

function pathExists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}
