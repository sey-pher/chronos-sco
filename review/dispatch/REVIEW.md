# Receipt comparison

In the strict rule, Chronos ties the stronger published RushProof guarded-capacity mode at 133 complete orders and leaves 22 fewer units in the risk window. In the inclusive rule, Chronos covers 146 against 144 while keeping all 101 orders covered before the receipt. The alternative that preserves only the original 96 reservations reaches 147 and displaces one other previously covered order.

## Scope and input identity

This 389-order comparison is separate from the 400-order resilience study.

We rebuilt the RushProof case from the official CrunchCo archive `36657d58d86cd95166150c0905442b82e1a96b2d7fd08829808af354bf6921c2`. Open headers and their committed ship dates yield the 389-order cohort using the pinned public extractor. The normalized 119-lot/389-order snapshot matches the published native snapshot fingerprint `c8b3f84a8cdf0557f59820021637b744f62cf765127c6f146865b2700dacc734`. Orders have the same component quantities and ship dates in all comparisons. The input receipt adds the same one hypothetical lot to the same confirmed stock in every run:

- Case `50e1fd5c-cc22-4c90-be89-cb95d2ae6820`, warehouse `LOC-WARE-001`, as of 2026-12-11.
- PART001, 117 units, available 2026-12-11, expiry 2027-01-13. The native lead's shelf life is unverified. No physical receipt or reservation is created.
- Source revision `c4f89ca49b49c585682c33a281c79de34cfe1805`. Both public judge receipts, including their embedded simulation hashes, were regenerated identically. The external case reports its own originating revision `9634c7482c5ac00b9d0f0780a84ae0042c3c28a4`. The guarded strict comparator was rerun from the pinned source. [RushProof receipt builder](https://github.com/rafaorlando3/rushproof-is50/blob/c4f89ca49b49c585682c33a281c79de34cfe1805/scripts/build_judge_public_demo.py) · [Guarded scenario documentation](https://github.com/rafaorlando3/rushproof-is50/blob/c4f89ca49b49c585682c33a281c79de34cfe1805/docs/judge-walkthrough.md)
- Both rules use the same original 96 protected order IDs. RushProof rebuilds the pre-receipt lot lines for each boundary: 693 lines in strict and 692 in inclusive. Within a rule every plan retains exactly the same quantities from exactly those lots. Protected line digests in upstream ordering: strict `a917d7b28334649ab318c7b5e1c696ded895ae4ae5c2b0776d11a627bdc11fc1`, inclusive `93e03df58231d9e6ac07bf08e53e8a1d9de2aa2219c76e1ca014c72d2f31cfa5`. The planning snapshot changes only in the cutoff setting. The input receipt and target remain identical.

## Results

Strict requires expiry later than ship date plus 21 days; inclusive accepts equality. At-risk units are unused units in lots with expiry between December 11 and January 31, inclusive, according to the public comparator. This is a simulated waste proxy. “Prior lost” counts previously covered order IDs that leave the ready set under the same rule. “Target” refers to the guided order.

| Rule | Plan | Complete | At-risk units left | Prior lost | Target ready |
|---|---|---:|---:|---:|---|
| Strict | Same-input FEFO | 126 | 116121 | 0 | no |
| Strict | RushProof public | 131 | 116099 | 0 | yes |
| Strict | RushProof guarded | 133 | 116070 | 0 | yes |
| Strict | Chronos retain all | **133** | **116048** | **0** | yes |
| Inclusive | Same-input FEFO | 144 | 115919 | 4 | yes |
| Inclusive | RushProof public | 144 | 115924 | 0 | yes |
| Inclusive | Chronos retain all | **146** | **115867** | **0** | yes |
| Inclusive | Chronos protect 96 only | 147 | 115866 | 1 | yes |

Strict: two IDs enter and two leave compared with guarded RushProof. Through December 17 both cover 56 orders. Inclusive: five enter and three leave compared with public RushProof, also 56 through December 17 for each plan. The inclusive 147-order witness drops `88d49e60-f509-49e8-9c14-3888a1219807`. All 96 protected reservations remain intact even in that sensitivity check. In this rule RushProof's guarded mode requires all 101 existing covered IDs to be protected; its published two-rule protocol pins only 96 IDs. We omit a fabricated guarded-inclusive result. A second guided order, other incidents, and global competitive ranking are outside this comparison.

## Planning and replay

The offline solver first subtracts the protected lot lines. It fixes the target and all previously covered IDs for the recommended plan. Binary decisions select complete residual orders. Integer lot-to-service-day flows balance component demand, enforce lot capacity, availability and the selected expiry rule. A first MILP maximizes order count. At that count, a second MILP maximizes units used from the risk window. Both returned zero gap on all three Chronos solutions. The resulting day/item flows are distributed to real order IDs and independently checked for completeness and feasibility.

The production-facing route serves a **fixed benchmark replay**. Embedded Python verifies the official ZIP, one read-only query of the actual SCO stock, the receipt checksum, the pinned reference inputs, exact locked lines and all plan metrics before serving the receipt. A stock mismatch returns HTTP 409. Changing orders or solving a new situation requires generating a separate case. The dashboard also checks the exact transport SHA-256 before displaying results or offering a download. Hashes establish content identity relative to the delivered package; authenticity depends on the trusted package/commit. The standalone verifier validates feasibility and reported metrics. Re-running the solver checks the optimality bounds.

For setup and first use see the [main guide](../../README.md).
