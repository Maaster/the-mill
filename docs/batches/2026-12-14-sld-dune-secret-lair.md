# 2026-12-14 — SLD-Dune: Dune Secret Lair (9 cards, #342 Fast Single-Batch Track)

## Log

- **Fast Single-Batch Track (`#342`):** Authored, integrated, and verified all **9** new cards from the Dune Secret Lair (`sld`, 2026-11-30) in `server/card-scripts/authored/cards/sld-dune.mjs` with real-catalog behavior tests in `tests/sld-dune-secret-lair.test.ts`, bringing total tracked `full` coverage to **32,013** (`0` open cards remaining in `sld`):
  - `Paul Atreides, Ducal Heir`, `Muad'Dib, Prophet Foretold`, `Padishah Emperor Shaddam IV`, `Mohiam, Imperial Truthsayer`, `Princess Irulan Corrino`, `Chani, Blade of Sietch Tabr`, `Baron Vladimir Harkonnen`, `Reverend Mother Jessica`, and `Shai-Hulud`.
- **General engine fixes surfaced during authoring:**
  - **Multi-instance Prowess (CR 702.108b):** Updated `server/card-rules.mjs` so a permanent with multiple printed instances of `Prowess` (e.g., `Reverend Mother Jessica`'s `Prowess, prowess`) queues one trigger per instance via `getCardKeywordAbilityCount(card, 'Prowess')`. Updated `server/card-scripts/generated/merge.mjs` so single-faced cards not in `base/` automatically populate `textFacts.keywordCounts` via `faceKeywordCounts(...)`.
  - **Counted-player reflexive triggers:** Updated `server/engine/delayed.mjs` so delayed/reflexive triggers whose `targets` declare a counted player target (`maxTargets > 1 && seatId`) and whose program references `targetSeatIds` automatically bind `targetSeatIds: 'targetSeats'` (needed for `Mohiam, Imperial Truthsayer`'s two-player plot reflexive trigger).
- **Verification:** `npm run cards:triage -- --set sld` reports `0` remaining open cards; `npm run cards:sweeps` passes **26/26 sweeps = 0 hits**; full `npm run validate` green.

## Supported rules: SLD Dune Secret Lair (9 cards)

- **CR 702.108b multiple Prowess instances:** Permanents with multiple printed instances of `Prowess` trigger separately for each instance when you cast a noncreature spell (`Reverend Mother Jessica`).
- **Counted-player reflexive triggers (`server/engine/delayed.mjs`):** Reflexive triggers targeting up to N players expose `targetSeatIds` to their resolution program (`Mohiam, Imperial Truthsayer`).
- **Dune Secret Lair (`sld`, 9 cards):** Full rules coverage for `Paul Atreides, Ducal Heir`, `Muad'Dib, Prophet Foretold`, `Padishah Emperor Shaddam IV`, `Mohiam, Imperial Truthsayer`, `Princess Irulan Corrino`, `Chani, Blade of Sietch Tabr`, `Baron Vladimir Harkonnen`, `Reverend Mother Jessica`, and `Shai-Hulud`.
