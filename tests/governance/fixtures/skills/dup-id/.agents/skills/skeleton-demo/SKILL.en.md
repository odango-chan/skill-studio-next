---
name: skeleton-demo
description: Skeleton fixture skill used to validate governance structure checks.
maturity: skeleton
pair: SKILL.md
---

# Skeleton Demo

<!-- section-id: SEC-001 -->

## 1. Purpose

This skeleton is not production-ready; it only validates the structural rules of the governance checks and provides no acceptance evidence.

<!-- section-id: SEC-002 -->

<!-- section-id: SEC-002 -->

## 2. When to Use

- Only for structure-check fixtures and regression tests.

<!-- section-id: SEC-003 -->

## 3. When Not to Use

- Never for real production tasks or external deliverables.

<!-- section-id: SEC-004 -->

## 4. Inputs

- The fixture root, both skill files and optional reference material.

<!-- section-id: SEC-005 -->

## 5. Preconditions

- Node.js 18 or newer is available and both files are complete UTF-8 documents.

<!-- section-id: SEC-006 -->

## 6. Procedure

1. Read the frontmatter and check name, maturity and pair.
2. Check required headings, Section ID sequence, body length and relative links.

<!-- section-id: SEC-007 -->

## 7. Output Contract

- The structural result is structure-only; human semantic review is required.

<!-- section-id: SEC-008 -->

## 8. Authorization

- Read-only checks; never modify files and never perform remote writes.

<!-- section-id: SEC-009 -->

## 9. Failure

- Record the failing code, file and line number; never ignore it silently.

<!-- section-id: SEC-010 -->

## 10. Stop

- Stop immediately when a real credential or an unclear authorization appears.

<!-- section-id: SEC-011 -->

## 11. References

- [Chinese pair](SKILL.md): the authoritative Chinese source.

<!-- section-id: SEC-012 -->

## 12. Verification

- Run the checker and record the real exit code; mark NOT_RUN when not executed.
