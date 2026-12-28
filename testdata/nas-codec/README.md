# NAS Codec R4 corpus archive

This directory preserves the original NAS replay inputs recovered on 2026-12-28.

## Files

- `samples.csv`: 408 data rows (391 candidate + 17 check rows); 299 unique plaintext samples.
- `contexts.csv`: 848 historical replay-context rows. These are Boolean/experimental hypotheses from an earlier replay experiment, **not observed or authoritative UE state**. Do not use them to claim protocol correctness or select a context by MATCH.
- `manifest.json`: original byte lengths and SHA-256 values, source revisions, and recovery metadata.
- `licenses/hzane-GPL-3.0.txt`: GPL-3.0 license text for the hzane-derived portion.

## Provenance and licensing

The corpus is assembled from pinned upstream revisions:

- OxiRush: `linouxis9/oxirush-nas`, commit `6736583957cdc9d2f3feb3bc2d59eb74e58d620d`, Apache-2.0.
- free5GC: `free5gc/nas`, commit `ff5ea67383b7b5841247aab712889890b4c67d55`, Apache-2.0.
- hzane: `hzane/nas-5gs`, commit `2b84467b3954a2abdee802984e4f788162b16ca2`, GPL-3.0. The 19 hzane-derived rows remain subject to GPL-3.0 terms; this archive does not relicense third-party material under 0BSD.

The original CSVs are preserved as recovered; do not regenerate, filter, or rewrite them. The source manifest and license texts should accompany redistribution.

## Replay notes

The recovered ZIP also contains six before/after replay sets (three descriptor snapshots, each with old and new results), including raw-408, unique-299, candidate-unique-283, contexts-848 JSONL outputs and summaries. Those bulky replay outputs are **not included in this commit**; they must be added as a follow-up archive artifact without changing the two CSV inputs.

The 440 historical hypothesis contexts are not ground truth. Only empty-context rows count toward the 408/299 sample populations.

## Integrity

Expected original SHA-256:

- `samples.csv`: `4463ecfe22174d92178b828a645d101f1d467449f9713db0fdba5c03c867b8cb` (125,674 bytes; 408 data rows)
- `contexts.csv`: `0a4aad9eb51b921a16304d626593db8eaf368366d5e4a807a2fd8d2cbddc6f95` (177,987 bytes; 848 data rows)

Verify after checkout:

```bash
sha256sum samples.csv contexts.csv
```
