# A-line 0.1.7 real-host acceptance (prerequisite evidence)

This directory is evidence for the **A-line candidate in PR #14**, not a
validation of the B/C ThemeSync implementation in PR #16 and not a merge of the
A-line code. It is included here because Issue #15 requires the A visual
acceptance to run in parallel with the B/C work.

- Candidate: PR #14 head `640269be653f30de314298f8faec4c9405b8199c`, extension
  version `0.1.7`, VSIX SHA-256
  `c3131918892d6ef91ce67a9f211b55e9fffb5fc53c1b44210bf97840fbdf43d0`.
- Host: VS Code Desktop `1.150.0` (`c1c08d4b…`), macOS arm64, isolated profile.
- Method: real installed VSIX, real renderer screenshots, OCR + exact-pixel and
  WCAG contrast measurement. No screenshot was judged by a human or an
  image-capable model in the generating session (the model had no image input),
  so the overall visual status is **PARTIAL**, not PASS.
- Findings: F-01 (P2, Markdown Preview fenced-code contrast), F-02 (P3,
  blockquote), F-03 (P3, host title-bar label), F-04 (P2, focus indicator
  NOT_RUN), F-05 (P3, macOS harness executable path).
- `REPORT.md` is authoritative for the method, exact commands and per-area
  PASS/FAIL/NOT_RUN; `screenshots/manifest.json` maps each PNG to its claim.
