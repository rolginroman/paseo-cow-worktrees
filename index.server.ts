import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createGitCoworktree } from "./server/git-coworktree/index.ts";

export default function contribute(server: PluginServerContext) {
  const coworktree = createGitCoworktree();
  if (coworktree.bin) {
    console.log(`cow-worktrees: using git-coworktree at ${coworktree.bin}`);
  } else {
    console.log("cow-worktrees: git-coworktree not found; create will decline to Git");
  }

  return server.registerWorktreeManager({
    create: coworktree.create,
  });
}
