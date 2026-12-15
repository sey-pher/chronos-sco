# Chronos Resilience Engine

On the reference snapshot, one fixed order list preserves the same 330 out of 400 open orders across eight modeled worlds. Frozen v3's protected priority preserves 322. Both keep the same 25 protected orders. The extra coverage is 8 orders (2.0 percentage points), or 18 baskets across the stable orders (649 versus 631). The nominal volume cost is zero and the nominal ready IDs are identical.

## Matched comparison

Each column compares the same order cohort and inventory under the same listed conditions. Every policy uses FEFO for eligible lots. The FEFO comparator also schedules orders by requested date. The v3 comparator calls the frozen protected-priority code on the full demand horizon and uses its resulting order sequence in the common simulator. The nominal policy maximizes urgent IDs, then order count in the unshocked projected world. The robust policy uses the same objective for the combined design stress. The two optimized lists stay fixed across all eleven worlds.

| Policy | Nominal ready | Lowest count in 8 | Same IDs in all 8 | Same IDs in 3 reserved | Same IDs in all 11 | Urgent IDs in all 11 |
|---|---:|---:|---:|---:|---:|---:|
| Frozen v3 protected priority | 379 | 326 | 322 | 239 | 234 | 25 |
| Requested date + FEFO | 379 | 323 | 323 | 239 | 239 | 25 |
| Nominal optimization | 379 | 323 | 323 | 239 | 239 | 25 |
| Robust optimization | 379 | 330 | 330 | 245 | 245 | 25 |

Nine IDs enter the stable set relative to v3; one leaves it. Order `3f8e7f17-ebef-4fe1-aeea-9b0b48194d03` enters. Order `61e97b0c-d9ec-4b84-ae44-2a9c7c30595d` leaves. All protected IDs, all priority lists and every ready order ID for each world are in the evidence. The dashboard exports the complete fixed priority and the two membership flags.

| Set | Inbound delay, days | Usable life lost, days | Critical lot held | v3 | Due date + FEFO | Nominal | Robust |
|---|---:|---:|:---:|---:|---:|---:|---:|
| Design 1 | 0 | 0 | No | 379 | 379 | 379 | 379 |
| Design 2 | 0 | 0 | Yes | 379 | 379 | 379 | 379 |
| Design 3 | 0 | 7 | No | 353 | 353 | 353 | 353 |
| Design 4 | 0 | 7 | Yes | 353 | 353 | 353 | 353 |
| Design 5 | 7 | 0 | No | 359 | 354 | 354 | 360 |
| Design 6 | 7 | 0 | Yes | 354 | 349 | 349 | 356 |
| Design 7 | 7 | 7 | No | 328 | 328 | 328 | 334 |
| Design 8 | 7 | 7 | Yes | 326 | 323 | 323 | 330 |
| Reserved 1 | 3 | 4 | Yes | 358 | 363 | 363 | 359 |
| Reserved 2 | 10 | 2 | No | 326 | 321 | 321 | 328 |
| Reserved 3 | 12 | 10 | Yes | 245 | 239 | 239 | 245 |

The reserved cases are deterministic sensitivity checks. The solver and policy selector never see their outcomes. Reserved 1 costs four orders relative to nominal; Reserved 3 ties v3 in count. These results describe this data and these disruptions. They provide no frequency estimates or service guarantees for actual orders.

## What the operator commits to

A single queue is chosen before the disruption is revealed. The robust core is placed first in requested-date, placement-date and ID order. The rest of the demand follows in that same order. The operator can export all 400 priorities before changing the scenario. Lot assignments may adapt to the receipts and eligible lots in each world; order priorities stay fixed. Each successful order receives its entire bill of materials. Failure releases every tentative draw for that order. Fingerprint of the robust priority list (UTF-8 order IDs, one per line including the final newline): `645702a0b69951c412ebaa7b47ca15e9ee402a27d1bb0ccd5558c90fa4325584`.

The offline mixed-integer program uses binary variables for whole orders and capacity-constrained flows from eligible supply groups to service dates. It maximizes 401 times the number of protected IDs plus the count of fulfilled orders. With just 400 orders, one protected ID outweighs any change in the secondary objective. In the most restrictive design world HiGHS returned 10,355 as both the feasible objective and integer upper bound (25 urgent, 330 total). Every order common to the eight worlds must also be feasible in that world. The fixed chronological core actually satisfies all eight, attaining the bound. In the nominal world, 10,404 similarly yields 379. Upper bounds apply only to the defined model. On changed stock the runtime discards this witness and compares fixed heuristic policies afresh; optimality is then unchecked.

## Data boundary

- Official archive revision `90f15b90705043aab2cd79092db925acc3604a62`, SHA-256 `36657d58d86cd95166150c0905442b82e1a96b2d7fd08829808af354bf6921c2`. As of 11 December 2026, all 400 open order headers placed by that date are included through 31 January 2027. Requested dates range from 8 December to 25 January. Active sales lines are expanded with the official BOM. Forecast demand, closed, shipped and partially shipped orders are outside the cohort. The v3 protected set consists of the specific on-hand deadline-ready IDs due by 12 December.
- The warehouse has 120 confirmed lots with known expiry. A full-horizon v3 replay using confirmed stock alone reaches 121 orders. The original weekly v3 figure of 65/83 concerns a different window. Each policy comparison above shares the extended full-horizon supply assumptions.
- There are 110 shipped, undelivered purchase shipments to the warehouse at the snapshot (184 lines). Nominal receipt is the later of ETA and 12 December. Each inbound line has **assumed** expiry 60 days after that nominal receipt because the manifest lacks its received lot expiry. Delay moves receipt without prolonging the usable life. Lost-life days shorten the modeled expiry on every lot. Only lots available by service day and strictly beyond its 21-day buffer qualify. Overdue demand uses the snapshot as the earliest service day.
- The humidity hold withholds the 10 units of PART001 lot `179458b8-4e8d-4c9a-9d5d-e45fe68c8012`. This is a hypothetical quality hold. No sensor event, actual receipt, reservation or inventory update is generated. In combined design stress, 255 of the 330 ready orders draw at least one projected receipt line in the selected FEFO ledger. Actual dispatch requires confirmed receipt, expiry and release.
- One inventory SELECT feeds the native endpoint under the existing reader. The order data and inbound manifest come from the pinned archive. Offline replay feeds the same Python entry point from the corresponding CSV columns. The evidence labels the source on screen.

For setup and first use see the [main guide](../README.md).
