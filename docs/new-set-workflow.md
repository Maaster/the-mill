# New Set, Promo & Spoiler Import Workflow (#342)

How to cleanly import, triage, and fully implement newly released Magic: The Gathering cards — scaling smoothly from a **single promo or Secret Lair drop (1–20 cards)** up to a **full set + Commander decks (200–400+ cards)**, including **pre-release spoilers** and **Comprehensive Rules (CR) changes**.

## Quick command reference

| Command | Purpose |
| --- | --- |
| `npm run catalog:update` | Refresh `data/cards.sqlite` + plain-Git `data/cards.sqlite.gz` from Scryfall `default_cards` and print a structured diff report (new cards by set, pre-release spoilers, graduated spoilers, removed/banned cards, existing-`full` Oracle drift, new keywords). |
| `npm run catalog:update -- --pack-only` | Re-compress `data/cards.sqlite.gz` from `data/cards.sqlite` (e.g. after a schema/keyword migration in `server/card-catalog.mjs`). |
| `npm run images:sync -- --set <code>` | Download missing/updated `.webp` card images for a set (or omit `--set` for the full catalog; `--status` reports cached vs. missing counts). |
| `npm run cr:update` | Update `docs/reference/MagicCompRules.txt` + `docs/reference/cr-metadata.json` and automatically print a structured CR diff report (separating pure renumbering from substantive edits and glossary changes). |
| `npm run cr:diff -- --git HEAD` | Re-print the structured CR diff between `HEAD` and the current working tree (`--out <file.md>` or `--json` supported). |
| `node scripts/seed-card-coverage-ledger.mjs --commander-reconcile` | Sync `docs/card-coverage-ledger.csv` with the catalog (Commander-legal cards, the 38 playable Commander-banned cards including `Shahrazad`, and future-released pre-release spoilers). |
| `node scripts/audit-card-coverage.mjs --write` | Auto-promote cards already fully covered by vanilla/basic-land/simple-land/keyword-only/compiled-Oracle paths. |
| `npm run cards:triage` | Classify remaining `unassessed` cards (auto-exclusions, auto-full, unfamiliar keywords, uncovered tokens, recommended track, thematic groups). Supports `--set <code>`, `--spoilers-only`, `--apply-exclusions`, and `--emit-packages <dir>`. |
| `npm run integrate` | Regenerate `authored/cards/index.mjs`, `server/card-scripts/generated/data/`, and batch doc regions (~20s). |
| `npm run cards:sweeps` | Run all 26 static definition sweeps across every `full` card. |
| `npm run mass-test -- --set <code>` | Cloud/Colab mass boardstate gate (`The Mill Automatic Testing.ipynb` with `SET_FILTER = "<code>"`): runs all 1,861 Tier A CR seam matrix cases across `A1`–`A30` + live `A -> B -> C` Tier B & 2P/4P Chaos Tier C sweeps for the set (~1–2 min on 8-vCPU Colab; see `docs/mass-boardstate-testing-plan.md`). |

---

## Stage 0 — Refresh Data, Review CR Changes, & Lock Clean Baseline

Run Stage 0 for **every** import, regardless of whether 1 card or 400 cards arrived.

### 1. Branch
Create or switch to `engine/card-expansion` (or a dedicated topic branch off `main`). Never merge into `main` until the user gives the go-ahead.

### 2. Refresh the Scryfall catalog & inspect the diff
```pwsh
npm run catalog:update
```
Review every section of the diff report:
- **Newly Tracked Names by Set:** separates officially released (`commander: "legal"`) cards from **pre-release spoilers** (`released_at > imported_at`, non-token/non-emblem/non-Art-Series/non-supplemental).
- **Graduated Spoilers:** previously tracked spoilers that officially flipped to `commander: "legal"`.
- **Action Required — Oracle-Profile Drift on Existing `full` Cards:** `server/card-scripts/base/`, `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/cards/` match normalized Oracle text. Any existing `full` card whose wording changed in Scryfall must be checked and updated (update `oracleText` in its authored file, or add an authored script if a `base/` or `oracle-compiler/` key drifted) before continuing.
- **Removed / No-Longer-Tracked Names:** check if a previously legal card was newly banned in Commander; if it is a regular feasible power card, add it to `INCLUDED_COMMANDER_BANNED_CARDS` in `scripts/seed-card-coverage-ledger.mjs`.
- **New Catalog Keywords:** note any new numeric keywords (`Foo N`) or keyword costs (`Bar {cost}`) that belong in `NUMERIC_KEYWORDS` / `extractKeywordCosts` in `server/card-catalog.mjs`.

### 3. Refresh the Comprehensive Rules & review the CR diff
```pwsh
npm run cr:update
```
If `MagicCompRules.txt` changed, **`cr:update` prints a structured CR Diff Report** with an **Engine-Impact Review Checklist** (pure rule renumbering is separated out so substantive edits stand out).

**Mandatory CR Audit:** Before implementing new cards, inspect every changed rule in the Engine-Impact Review Checklist against `server/` and `src/`:
- **Format & deck rules (e.g. CR 903 Commander):** e.g. when *Edge of Eternities* made Legendary Vehicles and Legendary Spacecraft with a printed power/toughness box legal as commanders (CR 903.3), check deck/commander validation and UI.
- **Core engine rules (CR 100–123, 205, 300–310, 400, 500–514, 601–616, 704, 707–719):** state-based actions, layers, casting, targets, triggers, replacement/prevention effects, combat, copy/transform/MDFC/Room rules.
- **New/updated keyword actions & abilities (CR 701–702) & Glossary:** note exact rule numbers for Stage A mechanic implementation.

If a CR update changes existing engine behavior:
1. Implement the rules adjustment + focused regression test(s) first.
2. Run the migration differential (`tests/effect-migration-snapshot.test.ts` / `npm run validate:fast`) and record any deliberate rules change in `INTENTIONAL_DIFFERENCES` (`tests/support/effect-migration-scenarios.mjs`) and the batch record.

### 4. Reconcile the ledger & auto-classify trivial cards
```pwsh
node scripts/seed-card-coverage-ledger.mjs --commander-reconcile
```
Fix any Oracle-profile drift on existing `full` cards reported in step 2, then run:
```pwsh
node scripts/audit-card-coverage.mjs --write
npm run cards:triage -- --apply-exclusions
npm run integrate
npm run validate:fast
```
*(Any active `base/` or `oracle-compiler/` card whose Oracle text drifts is surfaced by `catalog:update` and fixed via an authored script in `server/card-scripts/authored/cards/`.)*
Commit this clean baseline checkpoint (catalog + `.gz`, CR + metadata, reconciled ledger, errata fixes, auto-audited cards, exclusions).

> If `npm run cards:triage` reports **0 cards needing implementation** (e.g. a reprint-only Secret Lair or cards fully handled by `audit-card-coverage.mjs`), skip directly to **Stage 3 (Verification)**.

---

## Stage 1 — Choose Track by Remaining Card Count

`npm run cards:triage` prints the recommended track automatically:

| Remaining open cards | Typical release | Track |
| --- | --- | --- |
| **0** | Reprint Secret Lair, basic lands, auto-audited cards | Done — run Stage 3 verification |
| **1–20** | Single promo, Secret Lair drop (`SLD`), Buy-a-Box, bonus sheet | **Fast Single-Batch Track** |
| **21+** | Standard / Universes Beyond set + Commander decks (`TRK`+`TRC`, etc.) | **Staged Multi-Batch Track** |

### Fast Single-Batch Track (1–20 cards)
Keep it lightweight — no package directory or multi-round split needed (1–2 commits total):
1. Check `cards:triage` output for any unfamiliar keyword, `server/card-catalog.mjs` metadata gap, or uncovered token in `server/card-scripts/authored/tokens.mjs`. Verify exact rules via `npm run cr:lookup`.
2. Author each card in `server/card-scripts/authored/cards/<card-slug>.mjs` (using `face`, `spellAbility`, or `faces` in the validated card-script schema).
3. Add real-catalog behavior tests (`tests/<release>-<slug>.test.ts`) covering positive paths, rule-says-no paths, all printed costs, and `server/rules-casting/client-cast.mjs` for any new casting option/zone.
4. Mark each tested card `full` in `docs/card-coverage-ledger.csv` (6 columns: `card_name,printings,oracle_profiles,coverage_status,exclusion_reason,test_evidence` — edit in place setting `coverage_status` to `full`, leaving `exclusion_reason` empty, and recording focused test file(s) in `test_evidence`).
5. Add a batch record in `docs/batches/YYYY-MM-DD-<code>-<slug>.md`, run `npm run integrate`, `npm run cards:sweeps`, and Stage 3 verification.

### Staged Multi-Batch Track (21–400+ cards)

#### Stage A — Set Mechanics, Catalog Metadata, & Tokens (Sequential, 1–3 commits)
1. Look up every new keyword ability, keyword action, event, and subtype in the updated local `MagicCompRules.txt` (`npm run cr:lookup`). Ability words (e.g. *Landfall*, *Strange new worlds*, *Seek out*) carry no rules meaning of their own and need no engine code.
2. Add any new numeric keywords or keyword costs to `NUMERIC_KEYWORDS` / `extractKeywordCosts` in `server/card-catalog.mjs`, trigger catalog migration, and re-pack `data/cards.sqlite.gz` (`npm run catalog:update -- --pack-only`).
3. Add any new tokens that have rules text to `server/card-scripts/authored/tokens.mjs`.
4. Implement shared engine primitives, ops, trigger events, and filters under `server/engine/`, plus any required client casting/choice UI in `server/rules-casting/client-cast.mjs` and `src/`.
5. Verify Stage A with focused mechanic tests, client-cast tests, and the migration differential (`tests/effect-migration-snapshot.test.ts` / `npm run validate:fast`).

*(Note: Card definitions are 100% native, merged from `server/card-scripts/base/`, deterministic `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/cards/`. Reprints already inherit their stored definitions and basic lands pass `audit-card-coverage.mjs` automatically, while every brand-new card not covered by `oracle-compiler/` — including a new vanilla or keyword-only permanent — gets its stored definition from `server/card-scripts/authored/cards/` (consolidated into alphabetical shard modules `a-01.mjs`–`z-01.mjs`, `other.mjs`, or a per-set module).)*

#### Stage B — Thematic Card Authoring Packages (Sequential or Parallel)
1. Emit non-overlapping work packages grouped by mechanic/type:
   ```pwsh
   npm run cards:triage -- --set trk,trc --emit-packages docs/agent-packages/<set-slug> --max-per-package 30
   ```
2. Author each package following `docs/agent-packages/RULES.md`:
   - One file per card (or cohesive family) in `server/card-scripts/authored/cards/`.
   - Exact catalog `oracleText` (remember: `getAuthoredCardDefinition` silently skips mismatched `oracleText`, so confirm your test fails without your authored file!).
   - Real-catalog behavior tests (`loadCommanderCardMap` / `loadCatalogCardMap` in `tests/support/game-fixtures.ts` support both released cards and pre-release spoilers).
   - Mark `full` in `docs/card-coverage-ledger.csv` only after tests pass; run `npm run integrate`.
3. When merging parallel branches, resolve conflicts in generated files (`server/card-scripts/generated/data/`, `docs/supported-rules.md`, etc.) by taking either side and running `npm run integrate`.

---

## Pre-Release Spoiler Rules

Pre-release spoilers (`legalities.commander === 'not_legal'` with `released_at > catalog imported_at`, excluding tokens, emblems, Art Series, and supplemental types) are automatically tracked alongside Commander-legal cards and the 38 playable Commander-banned cards:
- **Known rules:** Implement and test normally just like released cards.
- **Unconfirmed / unruled far-future mechanics:** If an early spoiler (e.g. months before release) uses a brand-new mechanic whose official rules / CR entry are not yet published, **never guess or approximate**. Leave the row `unassessed` (or `unsupported` with note `"Awaiting official rules / CR for <mechanic>"`) until official rules arrive.
- **Graduation & wording updates:** When the set officially releases and you re-run `npm run catalog:update`, spoilers seamlessly graduate to `commander: "legal"`, and any spoiler whose final Oracle wording changed between preview and release is automatically surfaced under **Oracle-Profile Drift on Existing `full` Cards** for immediate fixup.

---

## Stage 3 — Verification Gates (Required for Every Size)

Before pushing / asking to merge into `main`:
1. **Target set complete:** `npm run cards:triage -- --set <codes>` reports `0` remaining open cards (other than explicitly noted unruled far-future spoilers).
2. **Static sweeps clean (`0` hits):**
   ```pwsh
   npm run cards:sweeps
   ```
   Add a new sweep rule if a new set mechanic introduces a recurring authoring pitfall.
3. **Catalog, generated definitions, tokens, & client-cast integrity green:**
   - `tests/stored-card-definitions.test.ts`
   - `tests/full-catalog-integrity.test.ts`
   - `tests/full-catalog-client-cast.test.ts` (`KNOWN_CLIENT_CAST_GAPS` stays empty)
   - `tests/p6-1a-ledger-universe.test.ts`
4. **Migration differential clean** (`tests/effect-migration-snapshot.test.ts` / `npm run validate:fast`) if any `server/` engine files changed.
5. **Review & manual walkthrough entries:** Spot-check newly authored cards clause-by-clause against Oracle text (~10–15% sample for large sets; all cards for small releases), and add any new client-visible mechanics to `docs/manual-game-tests.md` via the batch record.
6. **Cloud mass-boardstate gate (for full sets or core engine/CR updates):** Run [`The Mill Automatic Testing.ipynb`](../The%20Mill%20Automatic%20Testing.ipynb) on Google Colab with `SET_FILTER = "<codes>"` (or empty `SET_FILTER` for a full-catalog 34,500+ boardstate sweep after major CR/engine changes; see [`docs/mass-boardstate-testing-plan.md`](mass-boardstate-testing-plan.md)) and distill any uncovered failure into `tests/complex-boardstates.test.ts`.
7. **Full validation passes:**
   ```pwsh
   npm run validate
   ```
