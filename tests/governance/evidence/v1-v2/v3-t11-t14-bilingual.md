# T11–T14 bilingual scenarios (real commands, real exit codes)

generated_at_utc: 2026-12-13T14:33:43Z
head: 901d1264a52de7a501ea0a52471830bdcae4a8b9
branch: feat/stage0-governance-pilot

# amendment（2026-12-13，P3-01 复核整改）：T13 段原声明已撤回，改为真实重跑摘要。
# 详细命令/哈希/diff/退出码见 `v3-t13-edit-retention-run.txt`；其余 T11/T12/T14 未改。

## T11 normal pairing (repo-wide)
```
$ node scripts/governance/check-bilingual.mjs --json | python3 -c "..."
exit=0
ok= True violations= 0 notes= ['STRUCTURE_CHECK_ONLY: translation semantics require separate human review'] semantic_check= not_performed
```

## T12a English pair omits a section (fixture)
```
$ node scripts/governance/check-bilingual.mjs --root tests/governance/fixtures/bilingual/missing-en-section
FAIL BIL-003 docs/example.en.md: ordered section-id list differs from zh file (first difference at position 2: zh "SEC-002" vs en "<none>")
NOTE STRUCTURE_CHECK_ONLY: translation semantics require separate human review
RESULT: FAIL (1 violations, 0 warnings)
exit=1
```

## T12b duplicate Section ID (skills fixture)
```
$ node scripts/governance/check-skill-structure.mjs --root tests/governance/fixtures/skills/dup-id
FAIL SKL-011 .agents/skills/skeleton-demo/SKILL.md: duplicate section marker "SEC-002"
FAIL SKL-011 .agents/skills/skeleton-demo/SKILL.md: section markers must be sequential from SEC-001; found "SEC-002" at position 3, expected "SEC-003"
FAIL SKL-011 .agents/skills/skeleton-demo/SKILL.en.md: duplicate section marker "SEC-002"
FAIL SKL-011 .agents/skills/skeleton-demo/SKILL.en.md: section markers must be sequential from SEC-001; found "SEC-002" at position 3, expected "SEC-003"
RESULT: FAIL (4 violations, 0 warnings)
exit=1
```

## T13 translation edit preserving Section IDs（原声明已撤回，2026-12-13 真实重跑）

> **撤回声明（P3-01）**：本段原先记录的 “EN wording edited; SEC ids unchanged: 2” + `--root /tmp/t13-fixture` PASS 不成立。
> 复核发现 `/tmp/t13-fixture` 与仓库 fixture 逐字节相同（`diff -r /tmp/t13-fixture tests/governance/fixtures/bilingual/valid` 无输出），
> 仓库中也没有被编辑副本的 diff/sha，因此不能证明“编辑过措辞”。原声明不得作为 T13 证据。
>
> 以真实重跑取代：在 `git archive 3af5d77…` 得到的干净 HEAD 快照中，真实修改
> `docs/governance/check-catalog.en.md` 的英文措辞，8 个 Section ID（SEC-001…SEC-008）保持不变，
> 重跑 check-bilingual 结构检查 exit 0、0 violations。完整命令、改前/改后 sha256、
> 最小 diff 与输出见 `v3-t13-edit-retention-run.txt`。
>
> 范围限定：该重跑只覆盖结构层（semantic_check=not_performed），翻译语义仍需单独人工复核。

```
# 摘要（完整记录见 v3-t13-edit-retention-run.txt）
$ git archive 3af5d7711569f2922354d796632e2ab4f06dcea4 | tar -x -C "$SNAPSHOT"
$ node "$SNAPSHOT/scripts/governance/check-bilingual.mjs" --root "$SNAPSHOT"   # 编辑英文措辞后
NOTE STRUCTURE_CHECK_ONLY: translation semantics require separate human review
RESULT: PASS (0 violations, 0 warnings)
exit=0
```

## T14 root AGENTS Chinese-only exception
```
$ git ls-files | grep -E "AGENTS"  # no AGENTS.en.md is required or present
AGENTS.md
docs/AGENTS.md
tests/governance/fixtures/agent-entry/claude-md/AGENTS.md
tests/governance/fixtures/agent-entry/dangling-link/AGENTS.md
tests/governance/fixtures/agent-entry/private-link/AGENTS.md
tests/governance/fixtures/agent-entry/too-long/AGENTS.md
tests/governance/fixtures/agent-entry/valid/AGENTS.md
AGENTS.en.md exists? no
bilingual exit=0 (AGENTS.md exempt from coverage)
```
