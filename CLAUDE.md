@AGENTS.md

## Claude Code

<!-- Claude-only notes. Everything shared with Codex and Copilot belongs in AGENTS.md, which the line
above imports. Keep this file short: the import is loaded in full at the start of every session. -->

- The area rules in `.claude/rules/` load by themselves when you read or edit matching files; they
  carry the invariants of the OCR, transcript, catalog, media and X/Discord code.
- Two PreToolUse hooks guard Bash. `tools/guardDestructiveBash.js` refuses destructive git commands,
  recursive deletes outside the project or on the media root, and runs the catalog size check on
  `git commit`/`git push`. `.claude/hooks/limit-processes.ps1` refuses `npm test` and refuses commands
  while the project runs too many node/python processes (it matches the command text, so even an echo
  that mentions `npm test` is refused: put such text in a script file). A refusal is the guard
  working: change the command, never work around its intent.
- For the large OCR output trees use Glob with a pattern, or an Explore agent, never `ls`/Read of the
  whole directory.
- Your auto memory lives outside the repository; anything the repository should know goes in
  `docs/`, not in memory.
