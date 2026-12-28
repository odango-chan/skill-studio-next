# NAS Codec R4 corpus archive

This directory preserves the original NAS replay inputs and replay evidence recovered on 2026-12-28.

## Original inputs

- `samples.csv`: 408 data rows (391 candidate + 17 CHECK rows); 299 unique plaintext inputs, including 283 candidate-unique and 16 CHECK-unique inputs.
- `contexts.csv`: 848 historical replay-context rows. The 440 non-empty rows are Boolean/experimental hypotheses from an earlier replay experiment, **not observed or authoritative UE state**. Do not use them to claim protocol correctness or select a context by MATCH.
- `manifest.json` and `sources.json`: integrity, provenance, pinned upstream revisions, and license mapping.
- `licenses/`: upstream license texts. Third-party material is not relicensed under 0BSD.

The CSVs are preserved without filtering or regeneration. Expected original byte sizes and SHA-256 values are recorded in `manifest.json`.

## Replay evidence

Six summary files are committed under `replay/<descriptor>/<old|new>/summary.json`. Their count data were transcribed from the six original `summary.json` files in the recovered ZIP; these are faithful data reconstructions, not byte-for-byte copies. They represent three descriptor snapshots and their before/after runs:

| Descriptor snapshot | Old raw 408 MATCH | New raw 408 MATCH | Old/New decode | DIFF |
|---|---:|---:|---:|---:|
| 358028E283 | 345 | 345 | 41 | 3 |
| 858133E342 | 339 | 339 | 47 | 3 |
| 9CD48E67CC | 358 | 358 | 47 | 3 |

The 24 full JSONL result sets (six runs × four populations: raw-408, unique-299, candidate-unique-283, contexts-848; 8,196,868 bytes uncompressed) are committed under `replay/<descriptor>/<old|new>/`. Commit `d3048d22d10bc7a1074a26a4e9c120ed7769f37e` writes the original file bytes as raw Git blobs using `git hash-object --no-filters` and direct index updates, avoiding Windows line-ending conversion. The nested `.gitattributes` disables text conversion for replay JSONL. Four representative files were independently fetched from GitHub as Base64 and their decoded byte lengths and SHA-256 values matched the inventory. The upload script separately verified all 24 source files against the inventory and checked all 24 staged Git blob sizes before pushing.

## Interpretation limits

- Only empty-context rows count toward the 408/299 sample populations.
- The 440 historical candidate contexts are diagnostic hypotheses, not ground truth or known procedure state.
- DECODE/ENCODE errors and byte differences require per-sample attribution before being called defects.
- CHECK rows are negative/boundary inputs and are reported separately from candidate acceptance.
- The three byte-different but semantically-equal rows are not byte-identical matches.

## Reproduction

The historical runner instructions and pinned descriptor/schema references are documented in the original archive README. Reproduction requires the corresponding NAS Codec PR revisions and the specified `ca-schemas` descriptor.

For integrity verification:

```bash
sha256sum samples.csv contexts.csv
```
