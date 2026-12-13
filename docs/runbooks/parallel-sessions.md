# Runbook: working in parallel with another session

Several agent sessions (Claude Code, Codex) work on this repository at the same time, and one of them
usually works in the main checkout. Editing files there changes them under that session's feet, and
its uncommitted work then shows up in your diffs. Work on a branch in a checkout of your own instead.
`tools/worktree.js` makes one and removes it again safely.

## Start

```bash
node tools/worktree.js create fix/my-change      # a new branch from origin/main
cd ../portfolio_analyzer_revere.worktrees/fix-my-change
```

What you get:

- **A checkout on a new branch**, at `<parent of the main checkout>/portfolio_analyzer_revere.worktrees/<branch>`
  (a `/` in the branch name becomes `-`). `--base <ref>` starts from somewhere else, and an existing
  branch is checked out as it is.
- **The dependencies.** One link, `portfolio_analyzer_revere.worktrees/node_modules`, points at the main
  checkout's `node_modules`. Node finds it by walking up from any worktree, so the tests that need
  `sharp` run. Without it, 4 of the AsymTrading tests failed with "Cannot find module 'sharp'".
- **`derived.sqlite`** is built from `data/derived/` the first time a tool needs it. The post-checkout
  hook's note about it is expected.

`node tools/worktree.js list` shows every checkout.

## Rules inside a worktree

- **Commit code, docs and tests there**, with explicit paths, then push the branch and open a pull
  request (`gh pr create`, `gh pr merge --squash`).
- **The catalog there is the committed copy, not the live one.** Do not commit
  `data/video_pipeline/state.sqlite` or `data/derived/` from a worktree while the main checkout writes
  them. Each tracked database has one writer (`AGENTS.md`), and a second copy of a SQLite file cannot
  be merged.
- **`.env` is not copied.** Run the tools that need keys or sessions (Deepgram, the X API, MiniMax,
  Discord) in the main checkout.
- **Data that exists only in the main checkout** (an untracked archive or transcripts) can be copied in
  and committed from the worktree. The main checkout then needs `prepare-pull` before its next pull
  (below).

## Finish

```bash
cd /c/Users/admin/Projects/portfolio_analyzer_revere     # never remove the checkout you are in
node tools/worktree.js remove fix/my-change --delete-branch
```

`--delete-branch` deletes the branch only if it is merged (`git branch -d`). `--force` passes through to
`git worktree remove` for a worktree that still has changes.

- **Run `remove` in a separate command after your session has left the worktree.** Windows will not
  delete a folder that any process has as its current directory, and an agent session's shell may
  still be sitting there. In that case git empties the folder and drops the worktree, but the folder
  itself stays. The helper then still deletes the branch, and prints the `rmdir` that removes the
  empty folder once nothing uses it (measured 2026-12-12).
- **Delete the branch on GitHub after `remove --delete-branch`, not before.** A squash-merged branch
  is never an ancestor of `main`, so `git branch -d` accepts it only while its upstream still exists.
  Once the upstream is gone, only `git branch -D` removes it: first check that its content is on
  `main`.

**Never run `git worktree remove` on a worktree that has a link inside it.** git follows a junction
and deletes what it points at. Measured on 2026-12-12 with git for Windows: the target's files were
gone. That is why the helper keeps its one link in the shared parent folder, outside every worktree.
It also unlinks any link it finds at the top of a worktree before git sees it.

## Pulling into the main checkout

**git refuses a pull that would create a file that already exists there untracked, even when the two
are byte-identical** (measured 2026-12-12). That happens whenever data that sat untracked in the main
checkout was committed from a worktree.

```bash
node tools/worktree.js prepare-pull            # report what blocks the pull
node tools/worktree.js prepare-pull --apply    # remove the identical copies; the pull puts them back
git pull --autostash                           # if it listed tracked files you changed
```

`prepare-pull` compares each untracked file with the one the pull brings, as git would store it
(`git hash-object`). It removes a file only when the two are identical, and never removes one that
differs: a person decides those. It exits 1 while anything still blocks the pull.

The code is `tools/worktree.js`; `test/worktreeHelper.test.js` pins both measured facts.
