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

The main checkout usually holds another session's uncommitted work, and often the live catalog that a
crawl has open. Pull into it with the helper, dry run first:

```bash
node tools/worktree.js pull --dry-run     # what it would do; changes nothing
node tools/worktree.js pull               # do it
```

`pull` touches ONLY the files the pull changes, and checks everything before it changes anything:

- It only **fast-forwards**. If the checkout has commits of its own, it refuses (see below).
- **A file the pull creates that already exists here**, untracked or ignored, is removed when it is
  identical to what the pull brings, and the pull puts it back. If it differs, `pull` refuses. git
  itself refuses a pull over an untracked file even when the two are byte-identical (measured
  2026-12-12), and it would silently overwrite an ignored one.
- **A file you changed that the pull also changes** is merged three ways (base `HEAD`, your copy, the
  pulled one), so your change stays on top of the pulled version. A conflict, a binary file, a
  deletion or a database refuses.
- **A database the pull would change** (`*.sqlite`) refuses unless `--allow-db`, because replacing it
  under an open connection corrupts it.

The files it touches are backed up first (it prints where). A merged file is written back only if
it is exactly what git just checked out, so a concurrent edit is never overwritten.

**Never `git pull --autostash` in the main checkout.** Autostash stashes and resets EVERY modified
tracked file, then puts it back. That includes `data/video_pipeline/state.sqlite` while a crawl has it
open.

`node tools/worktree.js prepare-pull` (and `--apply`) remains as a report of what blocks a pull.

### When the main checkout has commits of its own

A session that committed in the main checkout without pushing leaves it "ahead and behind", and
`pull` refuses. Integrate on a branch, never in the main checkout itself. This was done on
2026-12-13 for five speech-to-text commits:

```bash
node tools/worktree.js create merge/<name> --base <main checkout's HEAD>
cd ../portfolio_analyzer_revere.worktrees/merge-<name>
git merge origin/main                    # resolve conflicts here, run the tests
git push -u origin merge/<name>
gh pr create ... && gh pr merge <n> --merge     # a MERGE commit, not squash or rebase
cd /c/Users/admin/Projects/portfolio_analyzer_revere
node tools/worktree.js pull              # now a fast-forward
```

The PR must be merged with a merge commit. Squash or rebase would rewrite the session's commits,
and the main checkout could no longer fast-forward.

The code is `tools/worktree.js`; `test/worktreeHelper.test.js` pins the measured facts and the `pull` rules.
