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

/** A local branch's tip and the worktree that has it checked out; null when there is no such branch. */
export async function readBranch(
  repoRoot: string,
  branch: string,
): Promise<{ tip: string; worktree: string | null } | null> {
  const ref = `refs/heads/${branch}`;
  const { stdout } = await execCommand(
    "git",
    ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(worktreepath)", ref],
    { cwd: repoRoot },
  );
  for (const line of stdout.split(/\r?\n/)) {
    const [name, tip, worktree] = line.split("\t");
    if (name === ref && tip) return { tip, worktree: worktree || null };
  }
  return null;
}
