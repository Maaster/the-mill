# 2026-12-17 — Ticket Counters & Sticker Cards (#384, #383; parent #382)

## Log

- **Ticket Counters (#384):**
  - Added effect-engine `addTickets` op (`server/engine/ops/stickers.mjs`) with counter-replacement support (`replacedPlayerCounterAmount`), `counter-added` (`counterType: 'ticket'`) events, proliferate support, and live client projection (`seat.ticketCounters` in `server/table-view.mjs` + styled `TK` badge in `src/ui/shell-drawers-template.ts` and `src/ui/hand-and-zones-renderer.ts`).
- **Stickers & Sticker Sheets (#383, CR 123):**
  - Built the canonical 48 Commander-legal Unfinity sticker sheet registry (`server/engine/stickers.mjs`: 480 discrete stickers — 3 name, 2 ability, 2 P&T, 3 art per sheet), CR 123.2a 3-sheet selection, discrete usage & `{TK}` cost tracking, CR 123.6 name-word positioning and vowel/letter counting, and CR 123.5 hidden-zone cleanup.
  - Added interactive `putSticker` op (`server/engine/ops/stickers.mjs`), `sticker-placed` trigger event & filters, sticker object filters (`stickered`, `hasStickerKind`), sticker quantities (`boundStickerUniqueVowels`, `stickerCount`, `totalStickerPower`, `totalStickerToughness`, `artStickeredOwnedCount`), and sticker conditions (`eventStickerKind`, `boundStickerPlaced`).
  - Wired CR 123.6–123.8 into the layer system (`server/engine/sticker-layers.mjs` + `server/rules-characteristics/derive.mjs`: Layer 3 name stickers, Layer 6 ability stickers including `Pin Collection` and `Clandestine Chameleon` sharing and `Eldrazi Guacamole Tightrope` graveyard casting, Layer 7b P&T stickers, Layer 7c Threshold/Hellbent boosts), CR 123.1 copy exclusion (`OBJECT_STATE`), CR 123.5 hidden-zone SBA/move cleanup, and CR 702.33h Sticker Kicker (`Wicker Picker`).
  - Added UI presentation for stickers: color-coded battlefield sticker pills (`.card-stickers-strip`), Card Inspector "Stickers on this card" section, and a live Sticker Sheets modal (`#sticker-sheets-dialog`) showing each player's 3 active sheets with `{TK}` costs and live placement status.
  - Authored all **46** Commander-legal sticker/ticket cards (`server/card-scripts/authored/cards/stickers-tickets.mjs`), flipped **94** ledger entries (`46` cards + `48` sticker sheets) from `intentionally-excluded` to `full` in `docs/card-coverage-ledger.csv`, and updated the 2 Attraction-hybrid cards (`Command Performance`, `Costume Shop`) to `#385` Attractions exclusion.
- **Version bump:** Bumped `package.json` and `src/version.ts` from `0.23.2` → `0.24.0`.
- **Verification:** `tests/tickets-and-stickers.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

## Supported rules: Tickets & Stickers (#384, #383)

- **Ticket counters (`{TK}`, CR 107.17):** Players can gain, spend, and proliferate ticket counters; tracked on each seat, persisted in table saves, and displayed in the player HUD.
- **Stickers & Sticker Sheets (CR 123):** All 48 Commander-legal Unfinity sticker sheets (name, ability, P&T, and art stickers), 3-sheet selection, discrete sticker usage, Layer 3/6/7b integration, public-zone persistence and hidden-zone cleanup, non-copiability, Sticker Kicker (CR 702.33h), and UI presentation (battlefield pills, Card Inspector, Sticker Sheets modal).

## Manual game tests: Tickets & Stickers (#384, #383)

- **Stickers & Tickets UI walkthrough (#383, #384):** Play a sticker/ticket card (e.g. `_____ Goblin`, `Aerialephant`, `Pin Collection`, or `Roxi, Publicist to the Stars`), verify the `TK` counter badge updates on the player HUD, place name/ability/P&T/art stickers via the interactive prompts, verify color-coded sticker pills appear on the battlefield card and in Card Inspector, and open the **Stickers** button on the HUD to verify the 3 active sticker sheets show `On <Card Name>` for placed stickers.
