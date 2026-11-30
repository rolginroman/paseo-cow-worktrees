import { execCommand } from "@getpaseo/plugin/server";

export async function hasLocalBranch(
  repoRoot: string,
  branch: string,
  signal: AbortSignal,
): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  const { stdout } = await execCommand("git", ["for-each-ref", "--format=%(refname)", ref], {
    cwd: repoRoot,
    signal,
  });
  return stdout.trim().split(/\r?\n/).includes(ref);
}

export async function branchCheckedOutElsewhere(
  repoRoot: string,
  branch: string,
  signal: AbortSignal,
): Promise<boolean> {
  const want = `refs/heads/${branch}`;
  const { stdout } = await execCommand("git", ["worktree", "list", "--porcelain"], {
    cwd: repoRoot,
    signal,
  });
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("branch ") && line.slice(7).trim() === want) return true;
  }
  return false;
}

export async function cleanupCreated(
  repoRoot: string,
  worktreePath: string,
  branch: string | null,
): Promise<void> {
  await execCommand("git", ["worktree", "unlock", worktreePath], { cwd: repoRoot }).catch(() => {});
  await execCommand("git", ["worktree", "remove", "--force", worktreePath], {
    cwd: repoRoot,
  }).catch(() => {});
  if (branch) {
    await execCommand("git", ["branch", "-D", "--", branch], { cwd: repoRoot }).catch(() => {});
  }
}
