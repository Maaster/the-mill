# Manual checks in a running game

This file tracks **only what still needs manual verification** in a live browser.

> **Completed & historical checks:** Automated/owner-verified UI checks and historical Phase 5/6 itemized checks are kept in the legacy archive repository.

Agents: add an entry (via your batch record in `docs/batches/`) only when a change introduces or alters a **new UI surface, prompt, menu, or visual behavior** that isn't already covered in Playwright. Once a check is automated in Playwright or verified by the owner, remove it from the remaining list below.

## Remaining manual checks

1. **Human feel & layout ergonomics (#35)** *(revisit alongside #343, #344, #345)*.
   - Expected: long choice/target dialogs remain readable and scrollable, card dragging/placement and hover previews feel smooth, error notices are clear and non-destructive, and stack/zone transitions are easy to follow.
2. **Visual polish for dynamic characteristics, copies, meld & face-down states (#33)** *(DOM/state assertions for `Bastion Protector`, `Animate Dead`, and `Urza, Planeswalker` meld are automated in `e2e/archetypes-visuals-and-tools.spec.ts`; subjective visual polish remains manual).*
   - Expected: battlefield cards visibly and cleanly reflect commander-only buffs, face-down states (`Yedora`, `Magar`, `Tezzeret, Cruel Machinist`), dynamic copies/text swaps (`Shifting Woodland`, `Exchange of Words`, `Deadpool`), melded permanents, and Aura attachments without visual overlap glitches.
3. **At-a-glance readability for multi-step state & life-total effects (#34)** *(DOM/HUD assertions for `Yurlok of Scorch Thrash`, `Hall of Gemstone` World Rule, and `Enduring Angel` 0-life transform are automated in `e2e/archetypes-visuals-and-tools.spec.ts`; subjective readability remains manual).*
   - Expected: delay counters (`Ertai's Meddling`), phased-out zones & life lock (`Perch Protection`), World Rule cleanup, step-transition mana loss, and 0-life survival/transform states read clearly at a glance on the live table.
4. **Multi-table Homescreen, Pause/Resume & Completed Review (#5–#9)** *(core flows automated in `e2e/homescreen-multi-table.spec.ts`; visual polish & multi-tab ergonomics remain manual).*
   - Open `/` to view the Homescreen lobby, create two tables via **+ New Game**, seat yourself in both across browser tabs, verify zero cross-talk and per-table seat resumption on reload, pause/resume a game with an AI opponent attached, and archive/finish a game to inspect its Completed Game Review banner, full History log, and revealed hands in read-only mode.
5. **Playgroup `SITE_PASSWORD` login gate & Multiplayer Reset Table Vote (#2)** *(protocol & lockout automated in `tests/pre-v1-security-hardening.test.ts`; live-browser UX remains manual).*
   - With `SITE_PASSWORD` configured, visit the site in an incognito window to verify the `/login` screen, sign in and confirm the **Log out** button appears in the `Table` drawer; seat two human browser tabs at the same table, click **Reset Table** on one tab, and verify the **Reset Table?** confirmation modal appears on the second tab (declining cancels the reset; approving resets the table).

## Optional Playwright follow-ups *(engine-tested in Vitest; UI edge cases not yet in E2E)*

- **Mana-spend restrictions (#8):** `Security Rhox` (Treasure vs. land mana), `Titans' Nest` (exile graveyard card for `{C}`).
- **Non-battlefield zone UI activations (#15):** suspended-exile (`Greater Gargadon`), stack (`Lightning Storm`), hand special action (`Circling Vultures`), emblem (`Karn, Living Legacy`).
- **Pending-payment special action UI (#16):** `Leonin Arbiter` (`{2}` search exemption), `Quenchable Fire` (`{U}`), `Guardian Angel` (`{1}`).

<!-- batches:start (generated from docs/batches/ by `npm run docs:batches`; edit those files, not this region) -->

## Attractions (#385)

6. **Attractions UI walkthrough (#385):** Open one or more Attractions (e.g. `Coming Attraction`, `Step Right Up`, `Myra the Magnificent`, or `The Most Dangerous Gamer`), verify the glowing 1–6 light-bulb strip appears on each battlefield Attraction, advance to your precombat main phase to trigger the automatic d6 visit roll, verify visited Attractions highlight in gold and trigger their `Visit —` abilities, destroy an Attraction to confirm it moves to the Junkyard, and open the **Attractions** HUD modal to inspect open Attractions, last roll, deck count, and Junkyard.

## Planechase (#401)

7. Before starting a game, open the `Table` drawer, toggle **Planechase: On** (and optionally switch **Planar Deck: Shared / Per-Player**), then click **Start game**.
8. Verify the `#planechase-banner` appears at the top of the table with the starting Plane name, remaining planar deck count, **View Plane** button (opens full Plane card artwork and Oracle text), and **Roll Planar Die (Free)** button.
9. During your main phase with an empty stack, click **Roll Planar Die (Free)** and verify the roll logs to History, updates the Last Roll badge, escalates the next roll button to `{1}`, and triggers Chaos or queues Planeswalk when rolled.

## Subgames (#387)

10. **Subgame UI walkthrough (#387):** Cast `Shahrazad` (or `The Countdown Is at One` / `Tug of War`), verify the top **SUBGAME (Depth 1)** banner appears with the card name and starting life, play or drop a player to 0 life to end the subgame, and verify the parent battlefield/hands restore cleanly with the subgame outcome applied (e.g. non-winner loses half life rounded up) and the subgame banner disappears.

## Tickets & Stickers (#384, #383)

11. **Stickers & Tickets UI walkthrough (#383, #384):** Play a sticker/ticket card (e.g. `_____ Goblin`, `Aerialephant`, `Pin Collection`, or `Roxi, Publicist to the Stars`), verify the `TK` counter badge updates on the player HUD, place name/ability/P&T/art stickers via the interactive prompts, verify color-coded sticker pills appear on the battlefield card and in Card Inspector, and open the **Stickers** button on the HUD to verify the 3 active sticker sheets show `On <Card Name>` for placed stickers.

## Silver-bordered / Acorn Wave 1 (#386)

12. Assemble a Contraption (e.g. `Wrench-Rigger`), pick Sprocket 2, pass to your next upkeep, and verify the CRANK! counter advances to Sprocket 2, triggers the Contraption's crank ability, and displays the Sprocket badge on the battlefield.
13. Cast a Host creature (e.g. `Adorable Kitten`), activate an Augment card (e.g. `Bat-`) from hand targeting it, and verify the Host gains +1/+1, flying, and the `Augmented: Bat-` badge.

## Silver-bordered / Acorn Wave 2 (#386)

14. Play digitally feasible Un-set cards (`Krark's Other Thumb`, `Squirrel-Powered Scheme`, `Sword of Dungeons & Dragons`, `AWOL`, `Rare-B-Gone`, `Now I Know My ABC's`) and verify die-roll replacements/modifiers, rarity/name filters, and permanent exile resolve cleanly through the effect engine.

## Planechase & Tabletop UX (v1.2.0)

15. Start a Planechase game and hold `CTRL` while hovering `#planechase-banner` (or a `Room`, `Split`, or `Battle` card): verify the `CTRL` preview rotates horizontal card artwork 90° clockwise so it reads upright.
16. With an effect that reveals or lets you look at the top card of your library (e.g. `Augur of Autumn` or `Windriddle Palaces`), hover your library zone while holding `CTRL` and verify the top card opens in the `CTRL` preview.
17. On `Two Streams Facility`, verify every player's chosen mode (`⚓ +1 Land` or `🌊 +2/+0 Haste`) appears as chips in `#planechase-banner` and logs to History/`#table-notice`, and rolling `CHAOS` inverts all players' choices.
18. Resolve a Scry or Surveil effect and verify both `#table-notice` and the History drawer report the exact split (e.g. `1 on top, 2 on bottom` / `1 to graveyard, 1 on top`).
19. Open the `Table` drawer and click **Ability badges: Added** → **Ability badges: All**; verify creatures on the battlefield display badges for all of their keyword abilities.

## Name-a-Card Picker, Monarch/City's Blessing Badges, & Face-Down / Madness UX (v1.2.5)

20. Activate `The Stone Brain` (or resolve `Pithing Needle` / `Sorcerous Spyglass` / `Alhammarret, High Arbiter`): verify `The Stone Brain` activates without an upfront text box and opens the **Name a Card** picker on resolution; type 2+ characters to confirm live legal card-art results appear from `/api/cards/search?query=`, and verify `Sorcerous Spyglass` / `Alhammarret` show revealed opponent-hand cards as a clickable card-art gallery.
21. Become the Monarch (e.g. `Palace Jailer`) and gain the City's Blessing (e.g. `Secrets of the Golden City` with 10+ permanents): verify `👑 Monarch` and `🏛 City's Blessing` chips render clearly in the seat header for all players without a duplicate `Blessing` badge in the life counter.
22. Cast a Disguise or Morph creature face down, then cast a Split Second spell (e.g. `Krosan Grip`): right-click your face-down creature while holding priority and verify **Turn face up** remains enabled during Split Second, and during `declareAttackers` verify untapped non-sick face-down creatures show the gold `can-attack-outline`.
23. Discard a Madness card (e.g. `Fiery Temper` or `Basking Rootwalla`) to `Faithless Looting` or `Lightning Storm`: verify the card moves visibly to Exile while a `Madness — ...` triggered ability appears on the stack for responses before the cast-for-Madness prompt opens.
24. Control `Fist of Suns` in a Commander game and open the cast dialog for your Commander from the Command Zone (or cast `Elder Deep-Fiend` with a face-down creature on board): verify the **Pay `{W}{U}{B}{R}{G}` with Fist of Suns** checkbox appears for your Commander, and the **Emerge** dropdown lists your face-down creature.

## Multi-Tier AI Difficulty Selector & HUD Badges (v1.3.0)

25. Click **+ AI** on an open seat in the table switcher to open **Add AI opponent**: verify the **Difficulty** dropdown defaults to **Medium — Tactical** and offers **Easy — Casual** and **Hard — Lookahead**, add AI opponents at different tiers, confirm compact `Easy` / `Med` / `Hard` badges appear on the table switcher and `AI · <Tier>` appears on the Homescreen lobby card, and play a few turns against a **Hard** AI opponent to confirm UI responsiveness remains smooth while the worker thread computes lookahead moves.

## Unified Decision/Targeting Gallery, Hide Prompt Button, Context Menu `{Cost}: Effect` Labels, & Tabletop UX (v1.4.2)

26. Cast `Explosive Derailment` (choosing one or both Spree modes), activate `Ghirapur Aether Grid`, `Goldfury Strider`, and `Improvised Arsenal`'s Equip, or trigger `Iron Man Armor` / `The Brothers' War` chapter III: verify every target and permanent-cost prompt opens in the unified dialog with visual card-art gallery tiles (only legal targets/permanents shown) and click **Hide** → inspect/Ctrl-zoom the battlefield → click **Show Prompt** to resume.
27. Right-click `Sensei's Divining Top`, `Iron Man Armor`, `Ghirapur Aether Grid`, and `Goldfury Strider` on the battlefield: verify every activated ability is listed directly in the context menu as `{Cost}: Concise effect` (e.g. `{1}: Reorder top 3 of library`, `{T}: Draw a card, put on top of library`, `{2}: Become a */* Construct Hero creature with flying` — never `"Animate this land"`), and verify tapping `Sensei's Divining Top` disables `{T}: ...` while keeping `{1}: ...` enabled.
28. Activate `Crew` on `Hedge Shredder` (or any Vehicle) with 1 or more untapped creatures: verify `(P/T)` is shown on each creature tile, under-power selections show running total power required instead of `"Choose exactly 1."`, and multi-creature or over-crew selections succeed.
29. Create multiple identical tokens (e.g. `Treasure` or `Powerstone`) and tap several of them: verify untapped tokens stack as `Token ×N` and tapped tokens stack together into a separate tapped `Token ×M` pile.
30. Deal 21+ combat damage across one or more turns with a commander to an opponent (human or AI): verify the seat's Commander Damage counter increments automatically and the opponent is eliminated at 21+.
31. Hold priority during a step and press `Space`: verify priority passes once (without enabling Auto-pass), and verify `Space` never passes priority while the **Judge** drawer is open or while a prompt dialog is hidden; verify enemy 8–9 card hands at the top never cover the turn/step pill, the **Moved cards** popup appears cleanly below/above the turn-order tiles, and right-clicking/dragging text on empty playmat areas is suppressed while text selection still works in inputs, **History** (`Game log`), and **Judge**.

## Unified Targeting, Decision, and Search Dialogs (v1.5.0)

32. Cast a spell that can target permanents or players (e.g. `Lightning Bolt` or `Burst Lightning` with Kicker) while an opponent controls a protected/hexproof permanent and a Commander: verify Kicker opens in the **DECISION** step first, clicking **Continue to targets** switches to the **TARGETING** window showing only legal targets (visual card tiles with artwork, name, and controller alongside visual player tiles showing Commander art or seat emblem and life total), hold `Ctrl` over any card or Commander player tile to inspect full card details, and click **Hide** → **Show Prompt** to inspect the battlefield mid-cast.
33. Trigger or resolve long-text effect decisions (`Black Market Connections` upkeep modes, Council's dilemma voting, `Archangel Avacyn` / Ward payment, or `Explore` / Land-entry reveal/sacrifice choices): verify all mode and effect descriptions render completely written out without ellipsis or truncation inside the **DECISION** window, and any named cards or players show visual tiles with `Ctrl`-hover details.
34. Activate a tutor, fetch land, landcycling ability, or top-X single-pick dig (`Demonic Tutor`, `Misty Rainforest`, `Planar Atlas`, or `Impulse`): verify the **SEARCH** window shows only legal matching targets with clean artwork + card name tiles (plus a live text filter when more than 6 legal cards match), full `Ctrl`-hover details, and **Hide** / **Show Prompt**.

<!-- batches:end -->
