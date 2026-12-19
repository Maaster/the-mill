# 2026-12-17 — Silver-bordered / Acorn Wave 1: Contraptions, Host/Augment, and Acorn Stickers/Attractions (#386; parent #382)

## Log

- **Contraptions (`server/engine/contraptions.mjs`, `server/engine/ops/contraptions.mjs`):**
  - Added 15-card Contraption deck seeding (`ensureSeatContraptionDeck`), interactive Sprocket 1/2/3 assembly (`assembleContraption`), manual cranking (`crankContraption`), CRANK! counter movement (`moveCrankCounter`), automatic beginning-of-upkeep CRANK! counter advancement in `server/combat-rules/phase-transitions.mjs`, Scrapyard SBA replacement in `server/rules-state/sba.mjs`, and `selfCranked` / `youAssembleContraption` trigger shorthands.
  - Added battlefield Sprocket badges (`CRANK! Sprocket N`) and `scrapyardCards` / `crankSprocket` projection + game-log entries.
- **Host & Augment (`server/engine/ops/augment.mjs`):**
  - Added `augmentHost` op applying permanent P/T bonuses, granted keywords, and `augmentedByNames` tracking with battlefield Augment badges.
- **Authored Cards (122 cards):**
  - `server/card-scripts/authored/cards/un-contraptions.mjs` (71 cards: all 45 Contraptions + 26 Contraption-assembling cards).
  - `server/card-scripts/authored/cards/un-host-augment.mjs` (39 cards: 19 Hosts, 14 Augments, 6 Augment-referencing cards).
  - `server/card-scripts/authored/cards/un-acorn-stickers-attractions.mjs` (12 digitally feasible Acorn Sticker & Attraction cards).
- **Version & Verification:** Bumped `0.26.1` → `0.27.0`; `tests/un-contraptions-host-augment.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

## Supported rules: Silver-bordered / Acorn Wave 1 (#386)

- **Contraptions (`Unstable`):** 15-card Contraption deck seeding, assembling onto Sprockets 1–3, automatic beginning-of-upkeep CRANK! counter advancement (1 → 2 → 3 → 1) and crank triggers (`selfCranked`), `youAssembleContraption` triggers, and Scrapyard SBA replacement.
- **Host & Augment (`Unstable`):** Hand-activated Augment combining onto a Host creature with permanent P/T modification, granted keywords, and UI Augment badge.
- **Acorn Stickers & Attractions (`Unfinity`):** Digitally feasible Acorn Sticker and Attraction cards wired onto the native Sticker and Attraction subsystems.

## Manual game tests: Silver-bordered / Acorn Wave 1 (#386)

- Assemble a Contraption (e.g. `Wrench-Rigger`), pick Sprocket 2, pass to your next upkeep, and verify the CRANK! counter advances to Sprocket 2, triggers the Contraption's crank ability, and displays the Sprocket badge on the battlefield.
- Cast a Host creature (e.g. `Adorable Kitten`), activate an Augment card (e.g. `Bat-`) from hand targeting it, and verify the Host gains +1/+1, flying, and the `Augmented: Bat-` badge.
