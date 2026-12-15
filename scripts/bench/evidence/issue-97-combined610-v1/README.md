# Original baseline comparison

One matched pair per runtime compared production `a3e087c` with `610c931` on Node 20.20.2 and 24.19.0. For 100 documents, each no-op pass replaced 53,634,224 logical sender ledger bytes in 203 commits on the parent and 792,624 bytes in three commits on the candidate. Node 24 initial end RSS increased by 34,390,016 bytes (18.75%) while whole-run peak RSS fell.

Timings include equivalence checks and one stat per ledger replacement. Initial-transfer and empty-library speedups were unproven. These observations apply to the recorded revisions and fixture.

[Full report and tradeoffs](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-combined610-v1/README.md) · [Raw samples and provenance archive](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-combined610-v1/raw-and-provenance.tar.gz) · [Member hashes](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-combined610-v1/members.json)

Archive SHA-256: `32ccac844fdfc24e37337ec96ad1f57b6fb632532fc931578f45c47b0c635f10`.
