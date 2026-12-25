import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  execCommand,
  type PluginHookContext,
  type PluginWorktreeCreateInput,
  type PluginWorktreeCreateResult,
} from "@getpaseo/plugin/server";
import { buildArgs, createsLocalBranch } from "./args.ts";
import { resolveBin } from "./bin.ts";
import { branchCheckedOutElsewhere, hasLocalBranch, readBranch } from "./git.ts";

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

      const makesBranch = createsLocalBranch(request);
      if (makesBranch && (await hasLocalBranch(request.repoRoot, request.branch, signal))) {
        return undefined;
      }
      if (
        request.kind === "checkout-branch" &&
        (await branchCheckedOutElsewhere(request.repoRoot, request.branch, signal))
      ) {
        return undefined;
      }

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
        const left = await describeLeftovers(request, resolvedPath, makesBranch).catch(
          (readError: unknown) =>
            `\ncow-worktrees could not check what the failed create left: ${String(readError)}`,
        );
        throw new Error(`${message}${left}`, { cause: error });
      }
    },
  };
}

/**
 * After a failed create, names what is left at the requested path and branch, and removes nothing:
 * git-coworktree removes the worktree it made on the failures it handles, and nothing shows which
 * create made a path or branch of the requested name, since another may make the same branch at the
 * same commit.
 */
async function describeLeftovers(
  request: PluginWorktreeCreateInput,
  resolvedPath: string,
  makesBranch: boolean,
): Promise<string> {
  const left: string[] = [];
  if (await pathExists(resolvedPath)) left.push(`path ${resolvedPath}`);
  const branch = makesBranch ? await readBranch(request.repoRoot, request.branch) : null;
  if (branch) {
    const where = branch.worktree ? `checked out at ${branch.worktree}` : "checked out nowhere";
    left.push(`branch ${request.branch} at ${branch.tip}, ${where}`);
  }
  if (left.length === 0) return "";
  return (
    `\ncow-worktrees removed nothing. Left in place: ${left.join("; ")}. They may be another` +
    " create's, or what git-coworktree left: a worktree still locked as initializing, a worktree" +
    " whose post-checkout hook failed, a directory no worktree registers, or the branch its -b" +
    " made. Check `git worktree list --porcelain` before removing anything, and check the branch" +
    " before retrying with the same branch name."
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
