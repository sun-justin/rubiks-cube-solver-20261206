# rubiks-cube-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sun-justin/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/sun-justin/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty `rubiks-cube-solver-01-run-20261206`: one program answers 10 scrambled cubes with short move strings in the half-turn metric.

## Method

Kociemba's two-phase algorithm, written from scratch in a single self-contained `main.ts` (plain JavaScript, no dependencies, no network):

- **Phase 1** reaches the subgroup G1 = ⟨U, D, R2, L2, F2, B2⟩ (all corners and edges oriented, UD-slice edges in the slice), guided by pruning tables for (twist, slice), (flip, slice) and (twist, flip), built by breadth-first search at start-up.
- **Phase 2** solves inside G1 with only U, D, R2, L2, F2, B2 moves, guided by pruning tables for corner permutation and (edge permutation, slice permutation).
- **Search**: iterative deepening over the phase-1 depth (the bound grows from the phase-1 heuristic, so it stays tight); every G1 state first reached at that bound is completed by a tight phase-2 probe (bound = heuristic + 4, at most the best-total limit), then the completion is shortened one move at a time. Moves are tried most-promising-first (smallest child heuristic). The best total found is kept.
- **Deterministic**: all search budgets are node counts, never wall-clock time, so two runs write identical bytes.

Practice set score: **672,148** (10/10 answered, average 19.6 moves; house baseline is 585,405).

## Run

```sh
node main.ts
```

It reads `MAKEFUN_INPUT_DIR` (default `/input`), one `cube.txt` (54-letter Kociemba facelet string) per instance under `<id>/`, and writes `MAKEFUN_OUTPUT_DIR` (default `/output`)/`<id>/solution.txt` (moves separated by spaces, plus a newline). One run answers the whole set of 10 cubes in about 13 seconds.
