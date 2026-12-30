NAS Phase 2-E.1 | Python 3.10+, Git, Go 1.26.2+ and module dependencies
Extract all files. Use a local nas-codec clone with both PR commits fetched.
python replay.py --check
python replay.py PATH_TO_NAS_CODEC PATH_TO_nas_schema.descriptor.pb
If missing, fetch PR heads with git fetch origin refs/pull/11/head refs/pull/12/head
Use ca-schemas 707d8132b5e28478589402410ceaae26f230e263, packages/ca/protocol/nas/v1/evidence/nas_schema.descriptor.pb.
The runner exports each revision into temporary storage. Output comparison.csv in current directory.
Only empty rows count toward 408/299. The other 440 rows are historical hypotheses, not known network state. Never select a context by MATCH to claim correctness.
samples.csv and licenses from NAS_Corpus_v0.4.zip. contexts.csv from NAS_Phase2B_Replay_v0.10.zip. Its status columns reflect that older experiment only. Do not apply old experimental patches.
