# Copy-on-write worktrees (Paseo plugin)

Paseo plugin `cow-worktrees` registers a **worktree manager** so new agent workspaces are created with [git-coworktree](https://github.com/dwisiswant0/git-coworktree) instead of a plain `git worktree add`. On APFS (and other reflink-capable filesystems) tracked files are cloned with `clonefile`, which avoids duplicating data until something writes. Ignored paths listed in `.worktreeinclude` are copied normally.

Only **create** is handled here. **Remove** and **restore** stay on Paseo's built-in Git path.

## Prerequisites

- Paseo **0.17+** (worktree managers)
- `git-coworktree` on the daemon host, for example:

  ```bash
  go install go.dw1.io/git-coworktree@latest
  ```

- Git **2.36+** for the fast path (older Git or non-reflink filesystems fall back to a normal checkout inside `git-coworktree`)
- macOS APFS or Linux with reflink support for true copy-on-write; other setups still work but copy like a regular worktree

Optional: set `GIT_COWORKTREE_BIN` to an absolute path if the binary is not on `PATH`.

## Development

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

## Layout

Source lives in `server/git-coworktree/` (binary resolution, argument building, git probes, create flow); tests in `test/`.

## Install

From the plugin directory:

```bash
paseo plugin install /absolute/path/to/paseo-cow-worktrees
```

Once listed in the registry, install it with `paseo plugin add rolginroman/paseo-cow-worktrees`.

After editing the plugin source run `paseo plugin reload cow-worktrees`; `paseo plugin logs cow-worktrees` shows the resolved binary path and one line per create.

## Behavior

| Request kind                                     | Command shape                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------- |
| `branch-off`                                     | `add -b <branch> --no-track <path> <startPoint or baseRef>`                      |
| `checkout-branch`                                | `add <path> <branch>`                                                            |
| `checkout-change-request` / `checkout-github-pr` | `add -b <branch> --no-track <path> <headSha>` (declines if `headSha` is missing) |

The manager runs from `sourceCheckout` (the workspace that spawned the worktree).

**Declines** (Paseo falls back to Git) when:

- `git-coworktree` cannot be resolved
- A branch-creating kind would use a local branch name that already exists
- `checkout-branch` targets a branch already checked out in another worktree
- `headSha` is missing for change-request / GitHub PR kinds
- The request is **untrusted** (fork PRs): `git-coworktree` would copy the ignored files `.worktreeinclude` lists, which Paseo skips for untrusted worktrees
- The request has a kind this version does not know, such as one a later Paseo adds

**On failure** the plugin removes no worktree, since whatever is at the requested path may be another create's. It deletes the requested branch only while that branch still points at the commit the create started it at and no worktree has it checked out (`git update-ref -d` with that commit as the old value), which is how a failed `git worktree add -b` leaves its own branch. It then rethrows the error, naming the path and branch it left in place. Besides another create's work, these can hold what `git-coworktree` itself leaves: a worktree still locked as `initializing` (a failure to locate the new worktree that was not a signal, or a hard kill), a worktree whose `post-checkout` hook failed (kept, as Git keeps it), a directory that no worktree registers (when removing its admin folder succeeded and removing the directory did not), or the branch its `-b` made, which it does not roll back. Check `git worktree list --porcelain` before removing either.

## Limits

- No JSON output from `git-coworktree`; the plugin returns the resolved path it asked for.
- If the tool is missing, declines, or the filesystem cannot reflink, Paseo uses ordinary Git worktrees.
- Remove/restore are not overridden.

## Performance

Branch-off creates through git-coworktree took about 230 to 440 ms versus about 120 ms for a plain git worktree add on a repo with about 400 tracked files; one checkout-branch create took about 0.9 s. The tool locks, seeds, resets and unlocks, so small repos pay a fixed cost. The win is shared storage for every unchanged tracked file (verified: 30 of 30 identical files shared extents, 2 of 2 changed files were fresh copies) and faster cloning of large ignored trees such as node_modules when they are listed in .worktreeinclude.

## Verify copy-on-write (macOS APFS)

Compare the same tracked file in the source checkout and the new worktree. Equal device offsets mean shared extents (a clone); different offsets mean a fresh copy. A file compared with itself prints SAME; a `cp` copy prints DIFF. `du` and `st_blocks` cannot tell clones from copies. Pipe pairs of paths on stdin:

```python
import fcntl, os, struct, sys

F_LOG2PHYS = 49  # macOS: struct log2phys { off_t l2p_contigbytes; off_t l2p_devoffset; }

def dev_offset(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        buf = fcntl.fcntl(fd, F_LOG2PHYS, bytes(1024))  # immutable, oversized buffer
        return struct.unpack_from("<QQ", buf)[1]
    finally:
        os.close(fd)

for a, b in (line.split() for line in sys.stdin):
    oa, ob = dev_offset(a), dev_offset(b)
    print("SAME" if oa == ob else "DIFF", oa, ob, a, b)
```

## Alternatives

**Paseo's built-in path**

- Plain `git worktree add` plus the worktree-include plugin, which copies `.worktreeinclude` entries with copy-on-write but checks out tracked files normally.
- No listed registry plugin registers a worktree manager or clones tracked files.

**Other tools**

- [worktrunk](https://github.com/max-sixty/worktrunk) (v0.83.0): full worktree manager (create, remove, restore, `--format=json`) that does not clone tracked files; its `copy-ignored` step shares ignored caches with copy-on-write.
- [git-cow](https://github.com/gabrielkoerich/git-cow) (v0.6.1): clones tracked files through a template worktree that follows `origin/HEAD`, uses its own share list for ignored folders, never copies loose ignored files like `.env`, does not run `post-checkout`, and passes any `git worktree add` flag other than `-b`/`-f` through to plain git.
- [josharian/git-cow-worktree](https://github.com/josharian/git-cow-worktree) (Go, no tagged release): replaces `git worktree add` with reflink for tracked files only.
- [cowtree](https://github.com/markjaquith/cowtree) (v0.4.0): clones tracked files on macOS APFS only with `--json`.
- [ramiz](https://github.com/agensfield/ramiz) (v1.0.4): clones tracked files and can inherit uncommitted changes.
- Open [git `worktree add --reflink` proposal](https://github.com/git/git/pull/2317): unmerged in upstream git.

**Why git-coworktree**

- It reads the same `.worktreeinclude` file Paseo uses, runs from the source checkout rather than a template worktree, and runs `post-checkout` like plain git so hooks behave the same and the plugin can disable them for untrusted work.

## Links

- Paseo plugin docs: https://paseo.sh/docs/plugins
- Worktree manager reference: https://paseo.sh/docs/plugins/reference#worktree-managers
- Publishing a plugin: https://paseo.sh/docs/plugins/publishing
- Paseo plugin registry: https://paseo.sh/plugins
- git-coworktree: https://github.com/dwisiswant0/git-coworktree
