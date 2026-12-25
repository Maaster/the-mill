# 2026-12-25 — Planechase Command-Zone Trigger Fixes, Token Art Fallback, & Tabletop UX Polish

## Log

- **Planechase Command-Zone Triggers, Upkeep Events, Phenomena SBAs, & Persistence (CR 901 / CR 311.5 / CR 704.6f):**
  - Tagged active and departing Planes/Phenomena with `sourceZone: 'plane'` in `server/card-rules/trigger-sources.mjs`, `server/card-rules/triggers.mjs`, and `server/rules-triggers/queue.mjs` so command-zone Plane abilities (`chaos-ensues`, phase triggers, spell/combat/death triggers, and `planeswalked-away` triggers) are no longer dropped by battlefield-only source filtering.
  - Emitted per-plane `upkeep-begins` events for active Planes in `server/combat-rules/step-begin-handlers.mjs` so all 30 `yourUpkeep` Planes (such as `The Wilds`) trigger for the current planar controller (active player).
  - Deferred `checkPhenomenonSba` (`server/engine/planechase.mjs`) while a newly encountered Phenomenon's trigger is pending queue or on the stack (CR 704.6f), and implemented multi-plane `spatialMerging` and interactive 5-plane `interplanarTunnel` modes in `server/engine/ops/planechase.mjs`.
  - Persisted `planarPlayerChoices`, `chaoticAetherActive`, and mid-turn `queuedExtraSteps` (`Temple of Atropos` / `Sphinx of the Second Sun` additional beginning phases) in `server/table/turn-state-persistence.mjs` and `server/engine/turn-step-scheduling.mjs`.
- **Predefined & Planar Token Art Resolution:**
  - Hydrated `tokens` on planar catalog cards in `server/card-catalog.mjs` (`findPlanarCards`) and added cached earliest-printing local-catalog token image lookup (`findDefaultTokenImage` + `table-context.mjs` hydration) so tokens like `Food`, `Treasure`, `Clue`, `Blood`, `Map`, `Powerstone`, and `Gold` always render with standard token artwork rather than `/card-back.webp`.
- **Table Announcements, Horizontal Card Rotation, Top-of-Library Preview, & Creature Ability Badges:**
  - Logged and broadcast (`table-notice` + History log) Scry and Surveil split outcomes, `Two Streams Facility` player choices and Chaos inversions, and turn-order reversals (`server/app/game-log.mjs`, `src/services/table-socket-sync.ts`).
  - Added `isLandscapeCardFace` 90° clockwise rotation in `CTRL` hover preview, Card Inspector, and `#planechase-dialog` for sideways-printed scans (`Plane`, `Phenomenon`, `Room`, non-Aftermath `Split`, and `Battle` front faces), plus `CTRL`-hover preview on `#planechase-banner` and visible top-of-library zones (`[data-library-zone]`).
  - Added per-player ongoing choice chips (`#planechase-choice-chips`) in `#planechase-banner` and a client-side **Ability badges: Added / All** toggle (`#toggle-all-ability-badges`) in the `Table` drawer.
- **Version & Verification:** Bumped `1.1.29` → `1.2.0`; updated effect migration snapshot; expanded `tests/planechase.test.ts` and `tests/card-preview.test.ts`; ran `npm run integrate`, `npm run cards:sweeps`, and `npm run validate`.

## Supported rules: Planechase Command-Zone Triggers & Phenomena (CR 901 / CR 704.6f)

- **Active & Departing Plane Triggers:** Face-up Planes and Phenomena in the command zone trigger on `chaos-ensues`, step/phase beginnings (including per-plane `upkeep-begins` and `second-main-phase-begins` extra beginning phases), `planeswalked-to`, `planeswalked-away`, and board events under the current planar controller (active player, CR 901.6).
- **CR 704.6f Phenomenon SBA & Spatial Merging / Interplanar Tunnel:** Face-up Phenomena wait for their triggered encounter ability to queue and leave the stack before SBA planeswalking, supporting simultaneous two-plane active state (`Spatial Merging`) and top-five plane selection (`Interplanar Tunnel`).

## Manual game tests: Planechase & Tabletop UX (v1.2.0)

- Start a Planechase game and hold `CTRL` while hovering `#planechase-banner` (or a `Room`, `Split`, or `Battle` card): verify the `CTRL` preview rotates horizontal card artwork 90° clockwise so it reads upright.
- With an effect that reveals or lets you look at the top card of your library (e.g. `Augur of Autumn` or `Windriddle Palaces`), hover your library zone while holding `CTRL` and verify the top card opens in the `CTRL` preview.
- On `Two Streams Facility`, verify every player's chosen mode (`⚓ +1 Land` or `🌊 +2/+0 Haste`) appears as chips in `#planechase-banner` and logs to History/`#table-notice`, and rolling `CHAOS` inverts all players' choices.
- Resolve a Scry or Surveil effect and verify both `#table-notice` and the History drawer report the exact split (e.g. `1 on top, 2 on bottom` / `1 to graveyard, 1 on top`).
- Open the `Table` drawer and click **Ability badges: Added** → **Ability badges: All**; verify creatures on the battlefield display badges for all of their keyword abilities.
