# Test coverage and scaling strategy

This project expects the card catalog and rules implementation to grow toward tens of thousands of implemented cards. Keep coverage complete while controlling the cost of repeated setup and full game simulations.

## Coverage layers

1. **Every card, fast checks:** Validate catalog fields, load the card's rules profile, compile its Oracle text and structured abilities, and make supported/unsupported behavior explicit. These checks should be data-driven and avoid rebuilding full game state for every card.
2. **Every mechanic, behavioral checks:** Exercise mechanics through focused engine scenarios, including costs, choices, targets, timing, state changes, and relevant edge cases. Use representative cards for shared engine semantics.
3. **Card-to-profile conformance:** For cards using a common rules shape, run a lightweight table-driven check over the complete group so a specific card's profile remains connected to the generic behavior it claims to use.
4. **Full suite:** Run all layers in CI and before releases. During development, run the relevant mechanic cohort and catalog checks for faster feedback.

Do not drop per-card coverage merely to reduce runtime. Prefer making per-card checks cheaper and avoiding redundant full gameplay simulations when the same engine mechanic is already covered by focused scenarios.

## Excluded mechanics

Draft-specific cards, Conspiracy, Archenemy/Schemes, Vanguard, Ante, Dexterity, Alchemy-only mechanics, Playtest/`UNK`/`OUNK` cards, and physically/print-metadata non-feasible Un-cards are out of scope (see [`docs/unimplemented-cards.md`](unimplemented-cards.md) and [`docs/silver-bordered-acorn-exclusions.md`](silver-bordered-acorn-exclusions.md)). Cards involving these mechanics may be marked unsupported / `intentionally-excluded` and those mechanics may be ignored while implementing other supported behavior on the card. Keep the unsupported status visible in coverage records; do not silently count the excluded behavior as implemented. Stickers, Tickets, Attractions, Contraptions, Host/Augment, Subgames, opt-in Planechase (161 official Planes & Phenomena), pregame actions, sideboard-backed "outside the game" (Wish/Learn) cards, and digitally feasible Silver-bordered/Acorn cards are supported. Add support for excluded mechanics only if the user explicitly requests it.

## Test performance practices

- Avoid opening and scanning `data/cards.sqlite` for every test case. Load card rows once per module or use a compact generated fixture containing only the fields and cards required by tests.
- Keep cached source data immutable. Return fresh copies when a test may mutate cards or nested fields, so caching does not couple test cases.
- Shared catalog-backed scenarios should use `tests/support/game-fixtures.ts`: its loaders require Commander-legal local profiles, include linked token and face data, cache normalized source records, and return fresh deep copies. Use its card, seat, and turn-state builders where their defaults fit; keep deliberately incomplete fixtures local to the test.
- Use Vitest's `node` environment by default. Opt individual files into `jsdom` when their behavior depends on browser APIs or jsdom globals; currently `tests/card-preview.test.ts`, `tests/deck-data.test.ts`, `tests/decision-renderers.test.ts`, and `tests/residual-artifact-counters-issue55.test.ts` require it.
- Measure before changing the worker count. Parallel workers may help CPU-bound tests, while concurrent reads of the large SQLite catalog may contend for I/O and memory. The suite runs with `maxWorkers: 4` (owner decision 2026-11-15: it leaves CPU free for other work on the machine).
- Avoid one full state-machine simulation per printing/card if those cards share a compiled rules profile. Verify each card's profile cheaply, then test the shared mechanic with engine scenarios and keep specific scenarios for meaningful exceptions.
- Test files share their worker's modules (`isolate: false`, the `shared` project in `vitest.config.ts`); a file that calls `vi.mock`, `vi.doMock`, `vi.unmock`, `vi.stubGlobal`, `vi.stubEnv` or `vi.resetModules`, or sets `@vitest-environment`, runs in the `isolated` project with a fresh module graph, found by the config without a list. A module-level value that outlives one call (a registry, a cache filled from test data, or an RNG override) reaches the next file in the worker: reset it in `tests/support/shared-worker-setup.ts`, or have the test restore it. To check for order dependence, run `npx vitest run --sequence.shuffle.files --sequence.seed=<n>` with a few seeds.
- Keep timing visible and periodically review slowest files as cohorts grow. Batch reporting alone does not reduce the cost of simulations inside a batch.

## Timing observations

On 2026-11-01, the baseline full suite ran 138 files / 3,046 tests in 251.10 seconds. `artifact-equipment-cohort.test.ts` alone took 204.4 seconds because its `loadCards()` reopened the 200 MB SQLite database 424 times. Caching the loaded card map while returning deep copies reduced that cohort to about 8 seconds; the full suite then took 151.75 seconds with all tests passing. Switching the default environment from jsdom to node and opting three jsdom-dependent files back in reduced the full suite to 100.29 seconds, with all 3,046 tests passing.

The suite still had 81 files that open `cards.sqlite`. Vitest also reported substantial environment and import overhead. The default environment was changed to `node`, with jsdom retained for the browser-dependent preview tests. Re-benchmark after this change and consider a generated compact card fixture as the next broad improvement.

The shared-fixture migration was measured with `artifact-equipment-cohort.test.ts` and `activated-land-token-and-utility-cohort.test.ts` together. The same two-file run measured 17.97 seconds wall time and 1,604 MB peak aggregate Node working set before migration, versus 17.84 seconds and 1,249 MB after migration; Vitest-reported runtime was 16.24 versus 15.80 seconds. These local measurements indicate roughly stable runtime and lower memory, but are approximate and should be rechecked as the catalog and cohorts grow.

On 2026-11-15 (209 files, 6,208 tests, 12 logical CPUs) the full suite took about 260 s with 2 workers, 163 s with 4, 141 s with 6 and 130 s with 10; all runs passed. Most of the remaining time is each file loading the large rules modules (about 300 s summed across workers). Running without per-file isolation (`--no-isolate`) took about 60 s but failed 9 tests in `tests/card-coverage-ledger.test.ts`, because another file leaves module state behind; fix that leak before considering it.

On 2026-11-30 (1,452 files, 12,073 tests, 4 workers) the isolated suite took 620 s: 1,442 s summed import time against 666 s of tests, since each file loaded the rules modules again (a typical file: 3.4 s import, 0.4 s tests; the 523 small files in `tests/converter/` run 23 s of tests together). The ledger leak no longer reproduced. Without isolation the suite took about 150 s; the only failures were `tests/flip-coin-effects.test.ts` (a `vi.mock`, now in the `isolated` project) and, depending on file order, `tests/converter/sz2-graveyard-land-plays.test.ts`, which reads the converter's creature types after another file set them (now reset per file; the test now sets them as the importer does, and its Danitha, New Benalia's Light line, rejected only for want of them, converts). The build (`tsc`, `vite build`) takes about 6 s. Vitest's `experimental.fsModuleCache` halved the import time of a warm isolated run on samples, but is not enabled: it is experimental, and without isolation the import time is small.

Card definition generation (`npm run cards:generate`) merges `server/card-scripts/base/`, deterministic `server/card-scripts/oracle-compiler/`, and consolidated `server/card-scripts/authored/` into `server/card-scripts/generated/data/` in ~14 s.
