# T11–T14 bilingual scenarios (real commands, real exit codes)

generated_at_utc: 2026-12-13T14:33:43Z
head: 901d1264a52de7a501ea0a52471830bdcae4a8b9
branch: feat/stage0-governance-pilot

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

## T13 translation edit preserving Section IDs (temp copy of valid fixture)
EN wording edited; SEC ids unchanged: 2
```
$ node scripts/governance/check-bilingual.mjs --root /tmp/t13-fixture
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
