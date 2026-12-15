# Repeated acknowledgement measurements

Three matched pairs per runtime compared production `a3e087c` with `b24927a` on Node 20.20.2 and 24.19.0. For 100 documents, each no-op pass replaced 53,632,600 logical sender ledger bytes in 203 commits on the parent and 792,609 bytes in three commits on the candidate. The separate 129-document samples verified the two-page path.

Timings include equivalence checks and one stat per ledger replacement. Initial-transfer and empty-library speedups were unproven. These observations apply to the recorded revisions and fixture.

[Full report and tradeoffs](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-untraced-v2/README.md) · [Raw samples and provenance archive](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-untraced-v2/raw-and-provenance.tar.gz) · [Member hashes](https://github.com/deveshsangwan/html-inbox/blob/4e860912ca001f7ad499b56fc7c1506779ccd227/scripts/bench/evidence/issue-97-untraced-v2/members.json)

Archive SHA-256: `25fd47c59c891baf542258bc38051b61af9e61124412f242d245a6124776ebbb`.
