# 2026-12-17 — Planechase (Opt-in Toggle), Missed #386 Un-Set Cards, & Feasible Celebration/Promo Cards (#401)

## Log

- **Planechase Engine, UI, 11 Commander-Legal Cards, & 161 Official Planes & Phenomena (CR 901 / CR 311 / CR 312 / CR 701.31):**
  - Added `server/engine/planechase.mjs` and `server/engine/ops/planechase.mjs` (`rollPlanarDie`, `planeswalk`, `chaosEnsues`) implementing shared (CR 901.15) and per-player (CR 901.3) planar decks, starting Plane reveal skipping Phenomena (CR 901.5), sorcery-speed escalating-cost planar die special action (CR 901.9), inherent planeswalking triggered ability (CR 901.8), chaos ensues triggers (CR 311.7), Phenomenon SBA planeswalk (CR 312.7), `rollsExtraPlanarDice` (`Ichor Elixir`), and `planeswalkLookTopTwo` (`Susan Foreman`).
  - Added opt-in **Planechase: Off / On** and **Planar Deck: Shared / Per-Player** setup toggles in the `Table` drawer (`#tools-drawer`), an active-plane HUD banner (`#planechase-banner`) with the **Roll Planar Die** button and cost indicator, and a full **Active Plane** inspector dialog (`#planechase-dialog`).
  - Authored all 11 Commander-legal Planechase cards (`server/card-scripts/authored/cards/planechase-legal.mjs`) and promoted them to `full` in `docs/card-coverage-ledger.csv`.
  - Authored all 161 official Planechase Plane & Phenomenon cards (excluding `OUNK`/`PSSC` gag planes).
- **Missed Digitally Feasible `#386` Un-Set Cards (21 cards) & Exclusion Inventory Housekeeping (22 cards):**
  - Authored all 21 missed digitally feasible Un-set cards (`server/card-scripts/authored/cards/un-missed-401.mjs`), including `Buzzing Whack-a-Doodle`, `Gleemax`, `Infinity Elemental`, `Jack-in-the-Mox`, `Krark's Other Thumb`, `Mana Screw`, `Mirror Mirror`, `Mox Lotus`, `Sword of Dungeons & Dragons`, `The Grand Calcutron`, and `Water Gun Balloon Game`.
  - Added all 22 physically/metadata non-feasible bare-shell Un-set cards to `docs/silver-bordered-acorn-exclusions.md` (total 202 documented exclusions).
- **Celebration, Special Promo & Misc Silver-Bordered / Acorn Cards (15 cards):**
  - Authored all 15 digitally feasible promo cards (`server/card-scripts/authored/cards/promo-silver-401.mjs`), including `1996 World Champion`, `All-You-Can-Eat Buffet`, `Discord, Lord of Disharmony`, `Garruk the Slayer`, `Princess Twilight Sparkle`, `Rainbow Dash`, `Robot Chicken`, `Second City` (with Deep Dish Pizza token trigger), `Shichifukujin Dragon`, and `Spaghetti Junction`.
- **Version & Verification:** Bumped `0.28.0` → `0.29.0`; added `tests/planechase.test.ts` and `tests/un-and-promo-401.test.ts`; updated `docs/unimplemented-cards.md`, `docs/card-coverage-ledger.csv`, and `docs/silver-bordered-acorn-exclusions.md`; `npm run integrate`, `npm run cards:sweeps`, and `npm run validate`.

## Supported rules: Planechase, Missed Un-Set, & Feasible Promo Cards (#401)

- **CR 901 Planechase (Opt-in Variant):** Optional per-game Planechase toggle (off by default) with shared or per-player planar deck, starting Plane reveal, active Plane/Phenomenon command-zone static/triggered/chaos abilities, sorcery-speed escalating-cost planar die roller, inherent planeswalking ability, Phenomenon SBA, all 11 Commander-legal Planechase cards, and all 161 official Planes & Phenomena.
- **Un-Set & Promo Coverage:** Full digitally feasible coverage extended with 21 missed `#386` Un-set cards and 15 Celebration/Special Promo Silver-bordered/Acorn cards.

## Manual game tests: Planechase (#401)

- Before starting a game, open the `Table` drawer, toggle **Planechase: On** (and optionally switch **Planar Deck: Shared / Per-Player**), then click **Start game**.
- Verify the `#planechase-banner` appears at the top of the table with the starting Plane name, remaining planar deck count, **View Plane** button (opens full Plane card artwork and Oracle text), and **Roll Planar Die (Free)** button.
- During your main phase with an empty stack, click **Roll Planar Die (Free)** and verify the roll logs to History, updates the Last Roll badge, escalates the next roll button to `{1}`, and triggers Chaos or queues Planeswalk when rolled.
