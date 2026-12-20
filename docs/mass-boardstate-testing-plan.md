# Cloud Mass Boardstate & Interaction Testing Plan (Issue #3)

This document defines the long-term architecture, coverage ceiling, and wave-by-wave roadmap for **cloud-executed mass boardstate and multi-card interaction testing** ([GitHub Issue #3](https://github.com/Maaster/the-mill/issues/3)), complementing the local Vitest suite described in [`docs/testing-strategy.md`](testing-strategy.md).

## 1. Architectural Premise: Why Exhaustive Coverage Is Tractable Without Brute-Force Pairs

Brute-forcing every card-name combination across ~32,000 `full` cards is combinatorially impossible ($\binom{32000}{2} \approx 5.12 \times 10^8$ pairs; 4-player Commander boards exceed $10^{16}$ combinations).

Because `the-mill` compiles every card definition (`server/card-scripts/base/`, `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/`) down to a **shared effect-engine IR** (`server/engine/`: ~120 primitive operations, 10 CR 613 layers, ~25 replacement/prevention event kinds, ~40 trigger event kinds, and 12 typed decision schemas), runtime defects only arise in two places:

1. **Engine & Cross-System Seams** — interactions between layers, replacement ordering, simultaneous LKI look-back, cost calculation pipelines, combat keywords, pending decisions, and state-based actions. Fixing an engine seam once fixes it across every card that compiles to those primitives.
2. **Individual Card-Definition Defects** — missing abilities, overly broad filters (e.g. `"each"` vs `"other"`), wrong cost specifications, or malformed token/trigger wiring on a specific card's stored definition. These **can** be tested exhaustively in $O(N)$ across all ~32,000 `full` cards by exercising each card against live behavioral probes for its own AST ability kinds.

### Cloud Execution Budget & Isolation from Local Machines

- All mass boardstate suites live under [`scripts/mass-test/`](../scripts/mass-test/) (outside `tests/`) so local `npm test` / `npm run validate` remains fast (~3.5 minutes) and never strains local development hardware.
- Heavy runs execute **100% in memory on Google Colab Cloud VMs** via [`The Mill Automatic Testing.ipynb`](../The%20Mill%20Automatic%20Testing.ipynb) (`CPU + High-RAM`: 8 vCPUs, ~51 GB RAM, 7 worker threads + 1 coordinator vCPU, cloud-guarded against accidental local kernel execution).
- At **~7–60 boardstates/sec** on an 8-vCPU Colab runtime (~`0.14` compute units/hour):
  - **~3 minutes (~0.006 units):** ~1,100+ complex boardstates and multi-turn 4-player chaos games
  - **~10–15 minutes (~0.03 units):** ~5,000–15,000+ boardstates / catalog cohort sweeps
  - **~1 hour (~0.14 units):** ~25,000–100,000+ boardstates / fuzzed games

---

## 2. The 4-Layer Mass Testing Architecture

### Layer 1 — Tier A: Combinatorial Comprehensive Rules Seam Matrices (`scripts/mass-test/tier-a-matrices.mjs`)
Deterministic cross-products over notorious Comprehensive Rules judge corner cases where multiple subsystems collide simultaneously.

- **Implemented in Wave 1 (`696` cases, 100% green):**
  - `A1a-Creature-Layers` (`216`): Layer 6/7b ability-removers & base-P/T setters (`Humility`, `Dress Down`, `Godhead of Awe`, none) × anthems × `+1/+1` counters × Layer 7c pump spells × removal rollback.
  - `A1b-Land-Dependencies` (`16`): CR 613.8 dependency and timestamp orderings across `Blood Moon` × `Urborg, Tomb of Yawgmoth` / `Yavimaya, Cradle of Growth`.
  - `A2-Death-Replacement-Triggers` (`360`): Graveyard-exile replacements (`Rest in Peace`, `Leyline of the Void`, `Dauthi Voidwalker`, `Stone of Erech`, none) × death-trigger doublers (`Teysa Karlov`, `Drivnod, Carnage Dominus`, none) × drain watchers × Persist/Undying/token death triggers × single-target kill vs simultaneous boardwipes (`Wrath of God`, `Blasphemous Act`).
  - `A3-Damage-Replacement-Ordering` (`72`): CR 616.1 affected-player replacement orderings (`Torbran` × `Furnace of Rath`, `Fiery Emancipation`, `City on Fire`, `Gratuitous Violence`, `Solphim`, `Gisela`) across both order choices and player/creature recipients.
  - `A4-Combat-Keyword-Collisions` (`20`): First Strike / Double Strike + Deathtouch + Trample + Lifelink vs multi-blockers including `Indestructible` blockers (`Darksteel Myr`).
  - `A5-Stax-Lock-Pathways` (`12`): Multi-lock enforcement (`Rule of Law`, `Drannith Magistrate`, `Grafdigger's Cage`) and clean unlock upon removal.

- **Planned Wave 2+ Seam Matrices (~2,500–4,000 cases):**
  - `A6-Copy-Clone-Layer-Chains`: CR 707 copy chains (`Clone` → animated Vehicle/manland/Mutate stack → `Sculpting Steel` → `Humility` / `Dress Down`), verifying copiable values vs non-copiable layer effects.
  - `A7-Cost-Calculation-Pipeline`: CR 601.2f ordering across alternative costs (`Fist of Suns`, `Omniscience`) × additional costs × cost increasers (`Thalia, Guardian of Thraben`) × cost reducers (`Goblin Electromancer`, `The Fire Crystal`) × `Trinisphere` 3-mana floor.
  - `A8-Stack-Copy-Redirect-Ward-Wars`: Spell copies (`Fork`, `Veyran`) × target redirection (`Deflecting Swat`, `Bolt Bend`) × Ward payment/decline × `"can't be countered"` vs `Counterspell` and summary-exile counters.
  - `A9-Planeswalker-And-Battle-Combat`: Trample over planeswalkers, deathtouch/lifelink damage to battles, zero-loyalty/zero-defense SBAs, and Siege defeat → transformed cast offers (CR 310.11b).
  - `A10-Linked-Exile-Flicker-And-Commander-Zones`: CR 610.3 linked-exile return chains (`Banishing Light`, `Fiend Hunter`, `Astral Drift`, `Ephemerate`), CR 400.7 new-object memory reset, and Commander zone-change replacements + tax tracking.
  - `A11-Counter-And-Token-Replacement-Chains`: Doubling Season / Vorinclex / Hardened Scales / Winding Constrictor × Proliferate × `-1/-1` counter annihilation (CR 704.5q) × finality/shield counters.

---

### Layer 2 — Tier B: Exhaustive `A → B → C` Live Catalog Sweeps (`scripts/mass-test/tier-b-cohorts.mjs`)
Auto-mines stored card definitions across all ~32,000 `full` catalog cards and executes every matching card in a live 3-phase `A → B → C` boardstate lifecycle (**A:** baseline board → **B:** card enters/applies and affects legal objects without leaking onto excluded objects → **C:** card leaves and board state reverts cleanly).

- **Implemented in Wave 1 (`151` cards across 10 cohorts, 100% green):**
  - `B1` Cast limiters, `B2` No-lifegain locks, `B3` Enters-tapped locks, `B4` ETB suppressors, `B5` Token doublers, `B6` `+1/+1` counter enhancers, `B7` Team anthems, `B8` Team keyword grants, `B9` Graveyard-exile replacements, and `B10` Unconditional ETB-draw creatures × `Torpor Orb`.

- **Planned Wave 2–3 Expansion → 100% Live Execution of All ~32,000 `full` Cards (~20,000–35,000 cases):**
  - **All static continuous-effect cards (~3,500 cards):** Lord/subtype anthems (`"Other <subtype> creatures you control..."`), conditional statics, cost reducers/taxers, untap locks, mana doublers, and protection/ward grants tested for exact positive target match, negative self/opponent exclusion, and removal cleanup.
  - **All triggered-ability cards (~12,000 cards):** ETB, dies, LTB, attack, combat-damage, spell-cast, upkeep/end-step, lifegain, and landfall triggers fired by synthetic harness events and cross-checked against `Torpor Orb` / `Rest in Peace` suppression and `Panharmonicon` / `Teysa Karlov` doubling.
  - **All activated-ability & planeswalker-loyalty cards (~8,000 cards):** Cost payment, activation restrictions (`oncePerTurn`, sorcery speed, `Pithing Needle` / `Linvala` suppression), stack resolution, and post-resolution board invariants.
  - **All instants, sorceries & replacement-effect cards (~8,500 cards):** Legal target auto-provisioning, resolution against live board targets, Ward/counterspell interaction, and zone cleanup.

---

### Layer 3 — Tier C: Coverage-Guided "Turn-5 Chaos Commander" Fuzzer (`scripts/mass-test/tier-c-fuzzer.mjs`)
In-process deterministic fuzzer that ranks catalog cards by AST complexity, drops seeded 2-player and 4-player mid-game boardstates directly into memory, drives multi-turn gameplay across all 12 engine decision types and 8 pending interaction channels, and verifies strict invariants (`assertBoardInvariants`: finite life/mana/counters/P&T, unique card IDs across all zones, valid chooser seats) after every action.

- **Implemented in Wave 1 (`250` seeds × `30` actions, 100% green in `2m 44s` combined with Tiers A & B).**
- **Planned Wave 2–3 Enhancements:**
  - **Expanded fuzzer action repertoire:** Permanent activated abilities, planeswalker loyalty activations, Equipment `Equip` / Aura attachments, graveyard casts (`Flashback`, `Unearth`, `Escape`, `Disturb`), and multi-target spell probing.
  - **Coverage-weighted card sampling & rotating `SEED_OFFSET`:** Track visited card names across runs (`test-results/mass-test/coverage-ledger.json`) and weight future seed generation toward unvisited cards until every complex card in the catalog has participated in multi-turn 4-player chaos games.

---

### Layer 4 — Permanent Local Vitest Ratchet (`tests/complex-boardstates.test.ts`)
- Every Colab failure emits a self-contained reproduction spec (`test-results/mass-test/repros.test.ts`) and Markdown report.
- Each uncovered engine bug or card-script defect is fixed at the root (`server/engine/` or `server/card-scripts/authored/cards/`) and distilled into a fast, permanent regression test in [`tests/complex-boardstates.test.ts`](../tests/complex-boardstates.test.ts) using [`tests/support/boardstate-builder.ts`](../tests/support/boardstate-builder.ts).
- Local `npm run validate` stays fast while monotonically ratcheting rules accuracy upward.

---

## 3. Execution Roadmap

| Wave | Scope | Target Cases | Est. Colab Wall Time (8 vCPUs) | Status |
| :--- | :--- | ---: | ---: | :--- |
| **Wave 1** | Declarative boardstate builder, 6 Tier A matrices, 10 Tier B cohorts, Tier C 2P/4P Chaos Fuzzer (12 decision types), 7.5× nested-static derivation cache speedup, 7 Vitest regressions | ~1,100 | ~2m 45s | **Complete (`v0.32.5`)** |
| **Wave 2** | Add Tier A matrices `A6`–`A11` (Copy/Clone, Cost Pipeline, Stack Wars, PW/Battle Combat, Flicker/Commander, Counter/Token chains), expand Tier B miners to ~3,000–5,000 cards, add activated/loyalty/graveyard actions to Tier C, sweep `SEED_OFFSET` 251–2,000 | ~6,000–8,000 | ~8–12m | Next |
| **Wave 3** | 100% live-execution Tier B + coverage-guided Tier C sweep across all ~32,000 `full` catalog cards with coverage tracking | ~30,000–40,000 | ~20–35m | Planned |
| **Wave 4** | Standing new-set & engine-change gate (integrated with [`docs/new-set-workflow.md`](new-set-workflow.md)): run full Tier A + new-set Tier B/C sweep on Colab for every new set release | Ongoing | ~3–5m / set | Ongoing |
