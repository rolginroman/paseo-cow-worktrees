import { execCommand } from "@getpaseo/plugin/server";

export async function hasLocalBranch(
  repoRoot: string,
  branch: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  const { stdout } = await execCommand("git", ["for-each-ref", "--format=%(refname)", ref], {
    cwd: repoRoot,
    ...(signal && { signal }),
  });
  return stdout.trim().split(/\r?\n/).includes(ref);
}

export async function branchCheckedOutElsewhere(
  repoRoot: string,
  branch: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const want = `refs/heads/${branch}`;
  const { stdout } = await execCommand("git", ["worktree", "list", "--porcelain"], {
    cwd: repoRoot,
    ...(signal && { signal }),
  });
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("branch ") && line.slice(7).trim() === want) return true;
  }
  return false;
}

/** The commit `rev` names in `cwd`, or null when git cannot name one. */
export async function resolveCommit(
  cwd: string,
  rev: string,
  signal: AbortSignal,
): Promise<string | null> {
  try {
    const { stdout } = await execCommand(
      "git",
      ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`],
      { cwd, signal },
    );
    return stdout.trim() || null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

/**
 * Deletes `branch` while it points at `commit` and no worktree has it checked out, and reports
 * whether it did. `update-ref -d` with the old value refuses a branch that has moved since.
 */
export async function deleteBranchAt(
  repoRoot: string,
  branch: string,
  commit: string,
): Promise<boolean> {
  if (await branchCheckedOutElsewhere(repoRoot, branch)) return false;
  try {
    await execCommand("git", ["update-ref", "-d", `refs/heads/${branch}`, commit], {
      cwd: repoRoot,
    });
    return true;
  } catch {
    return false;
  }
}
