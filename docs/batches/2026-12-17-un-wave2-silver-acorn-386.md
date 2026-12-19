# 2026-12-17 — Silver-bordered / Acorn Wave 2: Full Digitally Feasible Un-Set Coverage (#386; parent #382)

## Log

- **Digitally Feasible Silver-bordered & Acorn Cards (217 newly authored cards across 4 set modules):**
  - `server/card-scripts/authored/cards/un-ugl-und.mjs` (55 cards — `Unglued` & `Unsanctioned`)
  - `server/card-scripts/authored/cards/un-unh.mjs` (47 cards — `Unhinged`, including modal `Who // What // When // Where // Why`, `City of Ass`, `R&D's Secret Lair`, `Curse of the Fire Penguin`)
  - `server/card-scripts/authored/cards/un-ust-hho.mjs` (55 cards — `Unstable` & `Happy Holidays`)
  - `server/card-scripts/authored/cards/un-unf-ulst.mjs` (60 cards — `Unfinity` Acorn & `The List (Un-sets)`, including `Omniclown Colossus // Pie-roclasm` and `Nearby Planet`)
- **Non-Feasible Exclusion Inventory (`docs/silver-bordered-acorn-exclusions.md`):**
  - Documented all 180 genuinely non-feasible Silver-bordered / Acorn cards (dexterity, Gotcha! speech/gesture triggers, real-world apparel/person/phone/table-touching gags, art-inspection/print-layout metadata absent from `cards.sqlite`, unopened booster packs, and other-game interactions).
- **Combined `#386` Total:** 339 newly authored Un-set cards (122 Wave 1 + 217 Wave 2) + 59 already-compiled Un-set cards + 141 Commander-legal Un-set cards in ledger = **539 playable Un-set cards supported**.
- **Version & Verification:** Bumped `0.27.0` → `0.28.0`; `tests/un-silver-acorn-wave2.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and full `npm run validate`.

## Supported rules: Silver-bordered / Acorn Wave 2 (#386)

- **Digitally Feasible Un-sets (`UGL`, `UNH`, `UST`, `UND`, `UNF`, `ULST`, `HHO`):** Full effect-engine coverage across all digitally feasible Silver-bordered and Acorn cards (dice rolling, coin flipping, tokens, modal/split choices, custom lands, and Un-set static/triggered/activated abilities), with genuinely non-feasible physical/Gotcha/dexterity/art-inspection cards cataloged in `docs/silver-bordered-acorn-exclusions.md`.

## Manual game tests: Silver-bordered / Acorn Wave 2 (#386)

- Play digitally feasible Un-set cards (`Krark's Other Thumb`, `Squirrel-Powered Scheme`, `Sword of Dungeons & Dragons`, `AWOL`, `Rare-B-Gone`, `Now I Know My ABC's`) and verify die-roll replacements/modifiers, rarity/name filters, and permanent exile resolve cleanly through the effect engine.
