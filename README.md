# rubiks-cube-solver-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/yasha-law/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/yasha-law/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A from-scratch Kociemba two-phase Rubik's Cube solver in a single file
(`main.ts`, Node 22, standard library only), built for make.fun's
"Build the best Rubik's Cube solver, 29 November 2026" bounty ($175 in USDC).

## How it works

Each instance is one scrambled 3x3x3 cube (`cube.txt`, a 54-letter facelet
string). The program answers all 10 instances of a set in one run, writing
`/output/<id>/solution.txt` for each, as short as it can in the half-turn
metric.

- **Coordinates, computed at run time.** Corner twist (2187), edge flip
  (2048), the E-slice combination plus its order (11880), the full corner
  permutation (40320), the U/D edge order (40320) and the E-slice order
  (24). Every move table is built from the six face turns at start-up; no
  lookup tables are shipped.
- **Pruning tables, built by BFS at run time.** Phase 1 uses (twist, slice)
  and (flip, slice); phase 2 uses (corner perm, slice order) and (U/D edge
  perm, slice order).
- **Search.** Iterative-deepening phase 1 into the subgroup, then phase 2
  inside it, both driven by the pruning tables. Four deterministic searches
  per cube — canonical move order, the inverse cube, and two shuffled
  orders — each inside a fixed node budget (10,000,000 nodes), keep the
  shortest solution. Budgets are counted in nodes, never in seconds, so two
  runs write the same bytes.
- **Verification.** Every solution is replayed on the scrambled cube and
  checked solved before it is written.

## Practice-set result (kit's own scorer)

Score **675,628** of 1,000,000 on the published practice set (all 10
instances answered; the house two-phase baseline scores about 583,000
there). Solutions of 16, 20, 18, 21, 19, 19, 20, 19, 20, 20 moves against
pars of 14, 15, 14, 14, 16, 14, 14, 15, 16, 15. One run takes about 21
seconds on one CPU, far inside the 60-second wall, and is deterministic.

## Run it locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

(`practice/` is the competition kit's published practice set.)
