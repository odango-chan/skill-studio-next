---
name: demo-skill
description: Complete example skill fixture used to validate structural governance checks deterministically.
maturity: complete
pair: SKILL.md
---

# Demo Skill

<!-- section-id: SEC-001 -->

## 1. Purpose

This skill is a complete example fixture used to validate the structural contract between `SKILL.md` and `SKILL.en.md`: required headings, stable Section IDs, bilingual pairing and relative-link resolution. It intentionally represents no real production workflow. It only provides a small, auditable set of rules so the governance tests can run deterministically without network access or third-party dependencies. The fixture body is deliberately long enough to satisfy the character floor of the complete maturity level, and every section states executable checks and boundaries so a reader cannot mistake structural evidence for semantic approval or acceptance.

<!-- section-id: SEC-002 -->

## 2. When to Use

- Use it when validating the skill structure check against the complete maturity level.
- Use it when verifying that the zh/en skill files share the same heading set and Section ID sequence.
- Use it when verifying that relative links resolve to files in the same directory or a nested directory.
- Use it when reproducing governance results offline with no network and no third-party dependencies.

<!-- section-id: SEC-003 -->

## 3. When Not to Use

- Do not use it for real production tasks or for producing deliverables of any kind.
- Do not use it as a replacement for human semantic review, independent review or acceptance evidence.
- Do not read every section when the only goal is to smoke-test syntax.
- When a task needs real business context, read the authoritative documents instead of this fixture.

<!-- section-id: SEC-004 -->

## 4. Inputs

- The fixture repository root, normally passed through the `--root` option.
- The `SKILL.md` and `SKILL.en.md` files and their frontmatter fields.
- Optional reference material in the same directory, such as `references/checklist.md`.
- The checker options, for example `--json` and `--quiet`.

<!-- section-id: SEC-005 -->

## 5. Preconditions

- Node.js 18 or newer is available and no npm dependency needs to be installed.
- The fixture directory is complete: neither skill file nor the reference file is missing.
- Both files are UTF-8 encoded and carry valid frontmatter wrapped in `---` fences.
- The checker process has read-only access to the fixture and must never write to it.

<!-- section-id: SEC-006 -->

## 6. Procedure

1. Read the `SKILL.md` frontmatter and confirm that `name` matches the directory name and `maturity` equals `complete`.
2. Read the `SKILL.en.md` frontmatter and confirm that `pair` names a real file in the same directory.
3. Extract every heading line from both files and check the twelve required tokens: Purpose, When to Use, When Not to Use, Inputs, Preconditions, Procedure, Output Contract, Authorization, Failure, Stop, References and Verification.
4. Extract the Section ID markers from both files and confirm there are at least ten, that none is duplicated, and that they start at SEC-001 and increase strictly.
5. Compare the zh and en Section ID sequences and confirm that count and order are identical.
6. Measure the body length after frontmatter in both files and confirm the complete maturity character floor is met.
7. Scan relative links line by line and confirm each relative target resolves to a real file.
8. Record the command, exit code and output summary as structural evidence; never treat it as semantic approval.

<!-- section-id: SEC-007 -->

## 7. Output Contract

- The report must include the `check`, `root`, `ok`, `violations`, `warnings` and `notes` fields.
- With `--json`, standard output must contain exactly one JSON object and no other text.
- Human mode must print one line per finding and a final summary line.
- A structural pass means only a structural pass; a semantic conclusion requires independent human review.

<!-- section-id: SEC-008 -->

## 8. Authorization

- Read-only checks need no extra authorization, but no fixture or repository file may be modified.
- Never run `git add`, `git commit`, `git push` or any remote write operation.
- Never access the network and never upload fixture content to an external service.
- Stop and request explicit authorization for anything beyond the scope above.

<!-- section-id: SEC-009 -->

## 9. Failure

- When a file is missing, report the matching structural code and keep checking the other readable files.
- When the encoding is invalid, report an encoding error instead of silently substituting characters.
- When a link target is missing, record the source file, line number and target path for review.
- Never swallow an exception silently; it must surface in the exit code or the error output.

<!-- section-id: SEC-010 -->

## 10. Stop

- Stop immediately and report when a real credential, private Notion URL or sensitive path is found.
- Stop the dependent steps when a file cannot be read or the frontmatter cannot be parsed.
- Stop immediately when the check would write to the repository, because that breaks the read-only rule.
- Stop when the authorization scope is unclear; never widen the scope on your own.

<!-- section-id: SEC-011 -->

## 11. References

- [Chinese pair](SKILL.md): the authoritative Chinese source for consistency checks.
- [Local checklist](references/checklist.md): fixture reference material used only to prove relative-link resolution.

<!-- section-id: SEC-012 -->

## 12. Verification

- Run `node scripts/governance/check-skill-structure.mjs --root <fixture>` and expect exit code 0.
- Confirm that `violations` is an empty array and `ok` is `true` in the JSON output.
- Run the check twice and compare standard output to prove determinism: no timestamps and no random values.
- Record the real command and exit code; never write PASS for a check that was not run.
