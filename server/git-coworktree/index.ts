import { resolve } from "node:path";
import {
  execCommand,
  type PluginHookContext,
  type PluginWorktreeCreateInput,
  type PluginWorktreeCreateResult,
} from "@getpaseo/plugin/server";
import { buildArgs, createsLocalBranch } from "./args.ts";
import { resolveBin } from "./bin.ts";
import { branchCheckedOutElsewhere, cleanupCreated, hasLocalBranch } from "./git.ts";

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

const HOOK_SUPPRESS_ENV: Record<string, string> = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "core.hooksPath",
  GIT_CONFIG_VALUE_0: "/dev/null",
};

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
          ...(request.untrusted
            ? { env: { ...env, ...HOOK_SUPPRESS_ENV } as Record<string, string> }
            : {}),
        });
        console.log(`git-coworktree create ok in ${Date.now() - started}ms: ${cmdLine}`);
        return { type: "created", path: resolvedPath };
      } catch (error) {
        const branchToDelete = makesBranch ? request.branch : null;
        await cleanupCreated(request.repoRoot, resolvedPath, branchToDelete);
        const stderr = (error as { stderr?: string }).stderr?.trim();
        throw new Error(stderr || (error instanceof Error ? error.message : String(error)), {
          cause: error,
        });
      }
    },
  };
}
