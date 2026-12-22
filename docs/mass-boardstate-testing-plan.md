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
- At **~60–100 boardstates/sec** on an 8-vCPU Colab runtime (~`0.14` compute units/hour):
  - **~1–2 minutes (~0.004 units):** Full Tier A (`1,115` CR seam cases) + new-set Tier B & Tier C sweep (`--set <code>`)
  - **~5m 54s (~0.014 units):** Full-catalog **34,573-boardstate** Wave 3 sweep exercising **100.0% (`32,681 / 32,681`)** of all `full` cards + `500` 2P/4P Chaos Commander games
  - **~1 hour (~0.14 units):** ~200,000–350,000+ boardstates / multi-thousand-seed Chaos Commander campaigns

---

## 2. The 6-Layer Mass Testing Architecture

### Layer 1 — Tier A: Combinatorial Comprehensive Rules Seam Matrices (`scripts/mass-test/tier-a-matrices.mjs`)
Deterministic cross-products over notorious Comprehensive Rules judge corner cases where multiple subsystems collide simultaneously.

- **Implemented in Wave 1 (`696` cases, 100% green):**
  - `A1a-Creature-Layers` (`216`): Layer 6/7b ability-removers & base-P/T setters (`Humility`, `Dress Down`, `Godhead of Awe`, none) × anthems × `+1/+1` counters × Layer 7c pump spells × removal rollback.
  - `A1b-Land-Dependencies` (`16`): CR 613.8 dependency and timestamp orderings across `Blood Moon` × `Urborg, Tomb of Yawgmoth` / `Yavimaya, Cradle of Growth`.
  - `A2-Death-Replacement-Triggers` (`360`): Graveyard-exile replacements (`Rest in Peace`, `Leyline of the Void`, `Dauthi Voidwalker`, `Stone of Erech`, none) × death-trigger doublers (`Teysa Karlov`, `Drivnod, Carnage Dominus`, none) × drain watchers × Persist/Undying/token death triggers × single-target kill vs simultaneous boardwipes (`Wrath of God`, `Blasphemous Act`).
  - `A3-Damage-Replacement-Ordering` (`72`): CR 616.1 affected-player replacement orderings (`Torbran` × `Furnace of Rath`, `Fiery Emancipation`, `City on Fire`, `Gratuitous Violence`, `Solphim`, `Gisela`) across both order choices and player/creature recipients.
  - `A4-Combat-Keyword-Collisions` (`20`): First Strike / Double Strike + Deathtouch + Trample + Lifelink vs multi-blockers including `Indestructible` blockers (`Darksteel Myr`).
  - `A5-Stax-Lock-Pathways` (`12`): Multi-lock enforcement (`Rule of Law`, `Drannith Magistrate`, `Grafdigger's Cage`) and clean unlock upon removal.

- **Implemented in Wave 2 (`1,115` cases across 12 matrices, 100% green):**
  - `A6-Copy-Clone-Layer-Chains` (`96`): CR 707 copy chains (`Clone`, `Clever Impersonator`, `Sculpting Steel`, `Mirage Mirror` → animated Vehicle/creature/anthem targets × `Humility` / `Dress Down` / `+1/+1` counters), verifying copiable values vs non-copiable layer effects.
  - `A7-Cost-Calculation-Pipeline` (`192`): CR 601.2f ordering across alternative costs (`Omniscience`, `Fist of Suns`, none) × cost increasers (`Thalia, Guardian of Thraben`, `Sphere of Resistance`, none) × cost reducers (`Goblin Electromancer`, `Baral, Chief of Compliance`, `The Fire Crystal`, none) × `Trinisphere` 3-mana floor.
  - `A8-Stack-Copy-And-Ward-Wars` (`33`): Spell copies (`Fork`, `Twincast`, `Reverberate`) × Ward payment/decline × `"can't be countered"` spells (`Abrupt Decay`, `Supreme Verdict`) vs `Counterspell` and summary-exile stack interactions.
  - `A9-Planeswalker-And-Battle-Combat` (`32`): Direct combat damage to planeswalkers and Siege battles, trample/deathtouch/lifelink interactions, zero-loyalty/zero-defense SBAs, and Siege defeat → transformed exile cast offers (CR 310.11b).
  - `A10-Linked-Exile-And-Flicker` (`30`): CR 610.3 linked-exile return chains (`Banishing Light`, `Oblivion Ring`, `Ossification`) and flicker/blink (`Cloudshift`, `Ephemerate`), verifying CR 400.7 new-object identity reset and counter/damage clearing.
  - `A11-Counter-And-Token-Chains` (`36`): Token/counter multipliers (`Doubling Season`, `Anointed Procession`, `Hardened Scales`, `Vorinclex, Monstrous Raider`) × `+1/+1` & `-1/-1` counter annihilation (CR 704.5q) × token creation pipelines.

- **Implemented in Wave 5 (`1,531` cases across 17 matrices `A1`–`A16`, 100% green):**
  - `A12-Mutate-Merge-Piles` (`96`): Merged Mutate creatures (`Vulpikeet`, `Gemrazer`, `Dreamtail Heron`, `Glowstone Recluse` over/under non-Human hosts) × `Humility`, `Clone` (CR 729.2a), `Cloudshift` flicker separation & dual return (CR 731.3c), `Unsummon` bounce, `Murder` death, and double-mutate stacks.
  - `A13-FaceDown-And-Rooms` (`34`): `Ixidron` mass face-down × `+1/+1` counters × `Bonesplitter` Equipment Layer 7c vs `Humility` Layer 7b (CR 613.4b/c, CR 614.12) + live two-door cast & `unlockDoor` sweep across all catalog `Room` cards (CR 709.5).
  - `A14-Multiplayer-Control-800-4a` (`24`): 4-player layered control-change chains (`Owner S1 -> Control Magic / Mind Control S2 -> Act of Treason S3`) × eliminating `S3`, `S2`, `S1`, and CR 800.4c exile when the default controller already left the game.
  - `A15-ExtraTurns-And-EndTheTurn` (`5`): 4-player LIFO extra-turn ordering (`Time Warp`) and `"End the turn"` (`Time Stop`, `Discontinuity`) exiling uncounterable spells (`Supreme Verdict`, `Abrupt Decay`) from the stack (CR 500.7, CR 721).
  - `A16-Planechase-Full-Sweep` (`257`): Live 4-player `performPlaneswalk`, static continuous-effect derivation, and `triggerChaosEnsues` across all `161` official Planechase Planes & Phenomena + 4-player `Monarch` & `Initiative` elimination heir transfers.

- **Implemented in Wave 6 (`1,698` cases across 20 matrices `A1`–`A19`, 100% green):**
  - `A17-XSpell-Cost-And-Copy-LKI` (`146`): `{X}` spells across `X=1..4` with cost reducers/increasers (`Goblin Electromancer`, `Sphere of Resistance`), `Omniscience` free-cast `X=0` enforcement (CR 107.3b), and `Twincast` / `Reverberate` stack-copy `X` preservation (CR 707.10).
  - `A18-AsEnters-StackCast-Interactions` (`13`): Stack-cast `"As ~ enters, choose..."` permanents (`Clone`, `Pithing Needle`, `Roaming Throne`) × `Panharmonicon`, `Torpor Orb`, `Humility`, and `Dress Down` (CR 614.12).
  - `A19-MultiZone-Adventure-Plot-Ring-Speed` (`8`): Full `Adventure -> onAdventure exile -> creature cast`, `Plot` next-turn sorcery-speed free-cast gating (CR 702.170d), and `The Ring tempts you` levels 1–4.

- **Implemented in Wave 7 (`1,765` cases across 23 matrices `A1`–`A22`, 100% green):**
  - `A20-Replacement-Shields-Regen-Totem-Indestructible` (`45`): Self-regeneration shields (`River Boa`, `Drudge Skeletons`, `Cudgel Troll`, CR 701.15a: tap, remove from combat, clear damage, suppress death triggers) × Umbra/Totem armor (`Hyena Umbra`, `Spider Umbra`, CR 702.89a) × `"can't be regenerated"` (`Wrath of God`) × `-X/-X` 0-toughness SBA (`Languish`, CR 704.5f) × `Rest in Peace` & `Teysa Karlov` + `Blood Artist`.
  - `A21-Spell-Fizzle-Partial-Legality-And-Ward` (`13`): Single-target cantrips (`Repulse`, `Shelter`, `Zap`, `Crimson Wisps`) fizzling without drawing when their sole target becomes illegal (CR 608.2b) vs multi-target partial resolution (`Dual Shot` 1-of-2 target illegal) vs `"can't be countered"` (`Abrupt Decay`) resisting `Counterspell` while still fizzling if all targets leave.
  - `A22-Commander-Zone-Replacement-Tax-And-Partner` (`9`): Cumulative `+{2}*N` Commander Tax across repeated Command-Zone casts (`1st/2nd/3rd`), `Rooftop Storm` `{0}` alternative cost still paying `+{2}*N` Commander Tax on Zombie commanders (`Wilhelt, the Rotcleaver`, `Mikaeus, the Unhallowed`, CR 118.9d), `Omniscience` rejecting Command-Zone casts (`"from your hand"`) while allowing 0-mana/0-tax hand casts after bounce, and Partner per-commander tax isolation (`Thrasios, Triton Hero` + `Vial Smasher the Fierce`, CR 903.8).

- **Implemented in Wave 8 (`1,806` cases across 26 matrices `A1`–`A25`, 100% green):**
  - `A23-Phasing-Attachments-Tokens-And-SBAs` (`17`): `Reality Ripple`, `Slip Out the Back`, and `Teferi's Protection` × indirect phasing of attached `Bonesplitter` & `Pacifism` (CR 702.26g) × `+1/+1` counter & token retention across phase-out/phase-in (CR 702.26d) × `Wrath of God` / `Blasphemous Act` immunity × `Soul Warden` / `Blood Artist` ETB/LTB trigger suppression × CR 502.1 untap-step phase-in.
  - `A24-Modal-Kicker-Copy-And-Target-Redirection` (`17`): Modal spells (`Boros Charm`) × `Twincast` / `Reverberate` stack-copy mode preservation (CR 700.2g), Kicker permanents & instants (`Academy Drake`, `Phyrexian Scuta`, `Pincer Spider`, `Into the Roil`) × stack-copy `kicked` preservation (CR 707.10), and mid-stack target redirection (`Deflection`, `Shunt`, `Bolt Bend` CR 115.7a, including 2-target `Prey Upon` rejection).
  - `A25-Delayed-Reflexive-Triggers-And-Cleanup-Loops` (`7`): `Act of Treason` CR 514.2 cleanup control-end & delayed end-step exile through `Lightning Greaves` `Shroud` (CR 603.7), Conspire (`Burn Trail`) & Casualty (`Cut of the Profits` `X=2`) copy/retarget chains, and CR 514.3a cleanup-step 8->7 hand-size discard triggering `Liliana's Caress` & `Megrim`.

- **Implemented in Wave 9 (`1,839` cases across 29 matrices `A1`–`A28`, 100% green):**
  - `A26-MultiFace-Split-Fuse-Aftermath-And-TransformCraft` (`11`): Split & Fuse spells (`Wear // Tear`, `Double Jump // Flying Kick`, `Coward // Killer` CR 709.4 / 702.102), Aftermath graveyard-half casting & exile-on-resolve (`Commit // Memory`, `Failure // Comply` CR 702.127), MDFC front-face spell vs back-face land (`Sink into Stupor // Soporific Springs`, `Shatterskull Smashing // Shatterskull, the Hammer Pass` CR 712.8), and DFC Transform identity & CR 704.5p transforming-Equipment unattach (`Dowsing Dagger // Lost Vale`).
  - `A27-ExtraDecks-Stickers-Attractions-Contraptions-HostAugment-Subgames` (`15`): Cross-mechanic collisions across Unfinity `Stickers` & `{TK}` Tickets persisting across public-zone moves while clearing in hidden zones (CR 123.5), `Attractions` + Junkyard SBA (CR 718.6), `Contraptions` Sprockets 1–3 + Scrapyard SBA (CR 717), `Host` / `Augment` combined P/T & keyword splicing (CR 702.132), and 2P / 4P / nested depth-2 `Shahrazad` Subgame life-halving & parent-game state conservation (CR 726 / 730.5).
  - `A28-4P-APNAP-Simultaneous-Triggers-And-MidCombat-Control` (`7`): 4-player APNAP simultaneous death-trigger LIFO races rotated across `activeSeatId = 1..4` (`Zulaport Cutthroat`, CR 603.3b + CR 800.4a) and mid-combat control-change removal from combat (`Ray of Command` during `declareAttackers` / `declareBlockers`, CR 506.4).

- **Implemented in Wave 10 Capstone (`1,861` cases across 31 matrices `A1`–`A30`, 100% green):**
  - `A29-Leveler-Class-Case-ReadAhead-And-Prototype` (`13`): Level Up multi-band progression & `Humility` suppression (`Student of Warfare`, `Caravan Escort`, `Halimar Wavewatch` CR 702.87), Class Level `1 -> 2 -> 3` sorcery-speed gating & flicker reset (`Wizard Class`, `Ranger Class` CR 716), Case end-step To-Solve gating & Solved unlocks (`Case of the Locked Hothouse`, `Case of the Stashed Skeleton` CR 719), Read-Ahead Sagas entering at Chapters `1/2/3` skipping earlier chapters & sacrificing on III (`Founding the Third Path` CR 702.155 / 714.4), and Prototype compact colored stats vs full colorless stats + `Cloudshift` reset (`Autonomous Assembler`, `Rootwire Amalgam`, `Combat Thresher` CR 718).
  - `A30-FaceDown-MorphDisguiseManifestCloak-And-PregameActions` (`9`): Morph (`Weathered Bodyguards` + `Soul Warden` zero-ETB turn-face-up & `+1/+1` counter retention CR 702.37), Disguise (`Dog Walker` `Ward {2}` & turn-face-up token trigger CR 702.168), Manifest & Cloak creature turn-face-up vs Instant/Sorcery noncreature prohibition (`CR 701.40g` / `701.58f`), and `CR 103.6` 4-player clockwise Pregame `Leyline`s + `Chancellor of the Dross` (`CR 103.6b` reveal-once + Turn-1 upkeep drain + private `pregameWindow` redaction).

---

### Layer 2 — Tier B: Exhaustive `A → B → C` Live Catalog Sweeps (`scripts/mass-test/tier-b-cohorts.mjs`)
Auto-mines stored card definitions across all ~32,000 `full` catalog cards and executes every matching card in a live 3-phase `A → B → C` boardstate lifecycle (**A:** baseline board → **B:** card enters/applies and affects legal objects without leaking onto excluded objects → **C:** card leaves and board state reverts cleanly).

- **Implemented in Wave 1 (`151` cards across 10 cohorts, 100% green) & Wave 2 (`3,000` cards across 25 cohorts, 100% green):**
  - Wave 1 (`B1`–`B10`): Cast limiters, no-lifegain locks, enters-tapped locks, ETB suppressors, token doublers, `+1/+1` counter enhancers, team anthems, team keyword grants, graveyard-exile replacements, and unconditional ETB-draw creatures × `Torpor Orb`.
  - Wave 2 (`B11`–`B13`, `B16`–`B27`): Subtype lord anthems (`B11`), subtype lord keyword grants (`B12`), ETB-lifegain permanents (`B13`), tap mana rocks & dorks (`B16`, `128` cards), tap activated life/draw permanents (`B17`), draw/life spells (`B18`), removal & burn spells (`B19`), spell cost reducers (`B20`), keyword creatures × `Humility` (`B21`, `504` cards), pump spells (`B22`), Equipment `Equip` lifecycle (`B23`), Aura enchant & SBA detach (`B24`), nonbasic lands × `Blood Moon` (`B25`), AST-mined self-ETB creatures × `Torpor Orb` (`B26`, `1,430` cards), and AST-mined self-dies creatures × `Rest in Peace` & `Teysa Karlov` (`B27`, `382` cards).

- **Implemented in Wave 3 (`32,958` Tier B tasks covering `32,681 / 32,681 = 100.0%` of all `full` cards across 41 suites `B1`–`B43`, 100% green):**
  - `B28-Planeswalkers-Loyalty-And-SBA` (`306`): Starting loyalty initialization, loyalty ability activation probing, and zero-loyalty SBA cleanup.
  - `B29-Battles-Defense-And-Defeat` (`36`): Siege protector choice, defense counters, zero-defense defeat, and transformed exile cast offers (CR 310.11b).
  - `B30-Sagas-Lore-And-Chapters` (`223`): Chapter I entry lore counter & trigger, next-chapter lore progression, and final-chapter sacrifice SBA.
  - `B31-Classes-Cases-And-Rooms` (`75`): Live entry, static derivation, level-up / door-unlock activation probing, and removal rollback.
  - `B32-Vehicles-Crew-Animation` (`183`): Pre-crew non-creature verification and `Crew` animation into Artifact Creature with finite Layer 7a/7c P/T.
  - `B33-Remaining-Equipment-Lifecycle` (`582`) & `B34-Remaining-Auras-Enchant-And-SBA` (`1,180`): Live cast/attach, static derivation, and CR 704.5m detach/SBA cleanup.
  - `B35-Remaining-Lands-Mana-And-BloodMoon` (`1,106`): Land entry choices/triggers, mana/activated options, and `Blood Moon` Layer 4/6 override & rollback.
  - `B36-Remaining-Artifacts-And-TitaniasSong` (`1,583`) & `B37-Remaining-Enchantments-And-Rollback` (`1,859`): Cast/ETB, activated ability probing, `Titania's Song` Layer 4/6/7b animation, and rollback.
  - `B38-Creatures-Statics-And-Replacements` (`2,866`), `B39-Creatures-Triggered-Abilities` (`7,273`), & `B40-Creatures-Activated-Keywords-And-Faces` (`5,582`): Live cast/ETB, `Humility` suppression, synthetic `dies`/combat/upkeep/end-step trigger probes, activated/keyword probing, and removal cleanup across all remaining creatures.
  - `B41-Untargeted-And-Modal-Instants-Sorceries` (`2,504`) & `B42-Targeted-Instants-Sorceries` (`4,530`): Modal/hybrid/X auto-provisioning, legal target probing (including stack counterspell targets), full stack/decision drainage, and zone invariant verification.
  - `B43-Attractions-Stickers-And-Special-Decks` (`70`): Live Attraction light-roll visits and all 48 Unfinity Sticker sheets (name/art/ability/P&T stickers + hidden-zone sticker clearing).

---

### Layer 3 — Tier C: Coverage-Guided "Turn-5 Chaos Commander" Fuzzer (`scripts/mass-test/tier-c-fuzzer.mjs`)
In-process deterministic fuzzer that ranks catalog cards by AST complexity, drops seeded 2-player and 4-player mid-game boardstates directly into memory, drives multi-turn gameplay across all 12 engine decision types and 8 pending interaction channels, and verifies strict invariants (`assertBoardInvariants`: finite life/mana/counters/P&T, unique card IDs across all zones, valid chooser seats) after every action.

- **Implemented in Wave 1 (`250` seeds `1..250`, 100% green) & Wave 2 (`500` fresh seeds `251..750`, 100% green in `4m 53s` combined with Tiers A & B):**
  - Includes Planeswalker battlefield seeding, permanent activated & loyalty ability probing, Equipment `Equip` activations, graveyard keyword/spell casts (`Flashback`, `Escape`, `Unearth`, `Embalm`, `Eternalize`, `Encore`), all 8 `resolveInspection` library modes, and multi-defender `mustAttack` combat probing.
- **Implemented in Wave 3 (`500` seeds `751..1250`, 100% green, `15,024 / 32,681 = 46.0%` cumulative Tier C catalog participation):**
  - **Coverage-weighted card sampling & rotating `SEED_OFFSET` (`1251+`):** Persists visited card names across runs (`test-results/mass-test/coverage-ledger.json`), pairs unvisited catalog cards with high-AST-complexity (`>= 6`) multi-system cards in 2P & 4P games, and supports `--set <codes>` to focus Chaos fuzzing on newly imported sets.
- **Implemented in Wave 5 (`2,500` seeds `1251..3750` × `50` actions, `2,500 / 2,500` 100% green, `30,838 / 32,681 = 94.4%` cumulative Tier C catalog participation):**
  - Added Provoke & must-block/must-attack `advanceCombatStep` probing, CR 508.1d/509.1c post-finalization progression, CR 701.44a empty-library `Explore`, `damage-dealt` `eventCard` source fallback, and cached `grantAbilities` trigger scans (`20×` speedup).
- **Implemented in Wave 6 (`2,500` seeds `3751..6250` × `50` actions, `2,500 / 2,500` 100% green, `24,994` cards in a single run / `30,879 / 32,681 = 94.5%` cumulative Tier C catalog participation):**
  - Unlocked `{X}` / `{X}{X}` spell casting (`xValue` `1..4`), multi-zone `Adventure` / `Plot` / `Foretell` / `landImpulse` exile actions, and `abilityLossCycleCounter` + `byRemovalApplies` / `byCardSkipDeps` derivation caching (`Celestial Dawn` / `Blood Moon` / `Humility` 20-permanent boards).
- **Implemented in Wave 7 (`2,500` seeds `6251..8750` × `50` actions, `2,500 / 2,500` 100% green, `26,943` cards in run / `32,533 / 32,681 = 99.5%` cumulative Tier C catalog participation):**
  - Added nonbasic-land battlefield & hand coverage pools plus live `playBasicLand` (including MDFC land back-faces and choice/shock lands), fixed own-`Symbol` preservation in `canProbeAttack` (`Chaos Dragon` CR 508.1d `"if able"` check), added scoped `withDerivationCache` frames to nested `declareBlocker` / `declareAttacker` / `validateDeclareAttackersStep` probes (`>12×` speedup on Lure multi-blocker boards), and upgraded CR 509.1c Lure blocker solving.
- **Implemented in Wave 8 (`2,500` seeds `8751..11250` × `50` actions, `2,500 / 2,500` 100% green, `28,517` cards in run / `32,604 / 32,681 = 99.8%` cumulative Tier C catalog participation — `100.0%` of maindeck-legal `full` cards):**
  - Added all `36` Siege Battles and Basic/Snow Lands to Tier C hand/land pools, added `Kicker` / `OptionalCost` casting probes, added hand-zone keyword/activated abilities (`Channel`, `Cycling`, `Reinforce`, `Transmute`), added 4-player multi-round bidding convergence (`Plague of Vermin`), and uncovered & fixed `Unidentified Hovership` empty-`linkedExile` LTB (`returnOnLeave: false`, CR 607.2a).
- **Implemented in Wave 9 (`2,500` seeds `11251..13750` × `50` actions, `2,500 / 2,500` 100% green, `26,818` cards in run / `32,604 / 32,681 = 99.8%` cumulative):**
- **Implemented in Wave 10 Capstone (`2,500` seeds `13751..16250` × `50` actions, `2,500 / 2,500` 100% green; `16,250` total seeds & `32,604 / 32,681 = 99.8%` cumulative):**
  - Fresh `2,500`-seed 2P/4P cross-card interaction sweep with `Morph` / `Disguise` face-down casting & turn-face-up special actions, `Prototype` alternate-characteristic casting, and `Level up` progression unlocked.

---

### Layer 4 — Tier D: Full-Stack Socket.IO + Redacted `table-view` + Heuristic AI Self-Play (`scripts/mass-test/tier-d-ai-selfplay.mjs`)
- Synthesizes 100-card color-identity-legal singleton Commander decks drawn from across all `32,681` `full` catalog cards (prioritizing unvisited cards in `coverage-ledger.json`) and plays multi-turn 2-player and 4-player Commander games over real Socket.IO against an isolated per-worker `createTableServer` (`server.mjs`).
- Exercises the entire production stack end-to-end: Socket.IO event validation (`server/app/sockets/*.mjs`), per-seat hidden-information redaction (`server/table-view.mjs`), `server/rules-casting/client-cast.mjs` & mana auto-tapping, mulligans, commander tax, and `server/ai/bot-core.mjs` mandatory choice/priority invariants.
- **Implemented in Wave 5 (`70` 2P/4P games × `14` turns / `450` actions, `70 / 70` 100% green, `31,198 / 32,681 = 95.5%` cumulative Tier D catalog participation):**
  - Uncovered and fixed split-brain Socket.IO state delivery (atomic `table-sync` `stateSeq` consumption), `controlledPlayerTurn` (`Mindslaver`) direct-choice routing, 0-power forced attackers (`Fumiko`), and unoccupied table-chair exclusion in 2-player games.
- **Implemented in Wave 6 (`75` games across `D1` 2P, `D2` 4P, and `D3` Planechase + 15-card Wish/Lesson sideboards, `75 / 75` 100% green, `32,603 / 32,681 = 99.8%` cumulative Tier D participation — `100.0%` of maindeck-legal `full` cards):**
  - Added color-identity-legal nonbasic land pools, 15-card Wish/Lesson sideboards (`NUMERIC_KEYWORDS` `'Crew'` `import-deck` validation fix across all `32,681` cards), and live Socket.IO Planechase games (`toggle-planechase` + `roll-planar-die` AI actions).
- **Implemented in Wave 7 (`80` games across `D1`–`D4` including `D4-SocketIO-Attractions-Contraptions-ExtraDecks`, `80 / 80` 100% green, `32,625 / 32,681 = 99.8%` cumulative Tier D participation — `100.0%` of maindeck-legal + Attraction/Contraption `full` cards):**
  - Forwarded `attraction` & `contraption` deck flags in `headless-runner.mjs` `import-deck` and exercised hydrated Attraction/Contraption extra-deck piles over real Socket.IO.

- **Implemented in Wave 8 (`80` games across `D1`–`D4`, `80 / 80` 100% green, `32,625 / 32,681 = 99.8%` cumulative Tier D participation):**
  - Uncovered and fixed Planechase `New New York` (+ sibling `Synthesizer Labship` & `Happy Yargle Day!`) nonland combat/end-step animation and Layer-4/6 `Crew` (`grantedKeywordValues.Crew`) activation & resolution.

---

### Layer 5 — Tier E: Mid-Game Persistence, Save/Load & Boardstate Snapshot Round-Trip Fuzzing (`scripts/mass-test/tier-e-persistence.mjs`)
- **Implemented in Wave 6 (`150` cases across `E1`–`E3`, `150 / 150` 100% green, `2,654` cards round-tripped):**
  - Serializes chaotic mid-turn (`E1`), mid-combat (`E2`), and mid-stack/mid-inspection (`E3`) boardstates via `serializeSeatsForSave` + JSON round-trip into `hydrateSavedSeats` / `hydrateSavedTurnState`, verifies derived-characteristic parity, and finishes playing out the turn.
  - Uncovered and fixed `'explore'` / `'fertileThicket'` / `'planarAtlas'` + `pendingInspectionTargetCardId` dropping in `seat-persistence.mjs` and `'W','U','B','R','G','C'` `setColors` / 13 runtime `modify` operations dropping in `effect-schemas.mjs`.
- **Implemented in Wave 7 (`240` cases across `E1`–`E4` including `E4-Boardstate-Export-Import-RoundTrips`, `240 / 240` 100% green, `8,235 / 32,681 = 25.2%` cumulative cards round-tripped):**
  - Added `#404`-obfuscated `buildBoardstateExport` -> `importBoardstateIntoContext` JSON snapshot round-trips (verifying zero `derivationError`s, hidden-zone name scrubbing, `catalogId` rehydration, and derived-characteristic parity), and uncovered & fixed `spellsCastThisTurn` + per-turn watcher maps (`Revolt`, `Descend`, `Crime`, `Scried/Surveilled`, `cardsDrawnThisTurnBySeatId`) dropping in `hydrateSavedTurnState` (`turn-state-persistence.mjs`).
- **Implemented in Wave 8 (`500` cases across `E1`–`E5` including `E5-Phasing-Commanders-Designations-And-DelayedTriggers-RoundTrips`, `500 / 500` 100% green, `10,049` cards round-tripped in a single run / `~18,000+` cumulative):**
  - Uncovered and fixed `monarchSeatId` designation persistence (`rules-runtime.mjs` + `turn-state-persistence.mjs`) and `turnState.turnHistory` + sibling per-turn/cross-turn trackers (`Bontu the Glorified`, CR 302.6 `cardsEnteredOrChangedControlThisTurn`, life/token/sacrifice/attack/damage watchers) in `hydrateSavedTurnState`.
- **Implemented in Wave 9 (Coverage-Guided `1,200`-Case Tier E across `E1`–`E6` with `priorTierEVisited`, `1,200 / 1,200` 100% green, `32,346 / 32,681 = 99.0%` cumulative cards round-tripped):**
  - Wired `priorTierEVisited` from `coverage-ledger.json` + linear unvisited-first `guidedCoverageMode` cursor (`cursorIndex = 0..1199`) into Tier E board synthesis and scaled Tier E to `1,200` cases (`200` each across `E1`–`E6`, adding `E6-ExtraDecks-Stickers-Sprockets-And-Subgame-RoundTrips` testing Stickers/Tickets, Attractions/Junkyard, Contraptions/Scrapyard/Sprockets, and `Shahrazad` `subgameStack` frames across both `roundTripPersistence` and `roundTripBoardstateExport`, plus `Disciple of Caelus Nin` / `CR 702.26m` phase-in lock verification in `E5`), driving cumulative persistence & `#404` boardstate-export coverage from `~55%` -> **`99.0%` (`32,346 / 32,681`)** with only `258` maindeck cards remaining for Capstone Wave 10.

- **Implemented in Wave 10 Capstone (`1,200 / 1,200` 100% green, `32,551 / 32,681 = 99.6%` cumulative cards round-tripped):**
  - Closed the final maindeck & extra-deck Attraction/Contraption tail across `E1`–`E6`, bringing cumulative mid-game persistence and `#404` boardstate export/import verification to **`32,551 / 32,681` (`99.6%`)**.

---

### Layer 6 — Permanent Local Vitest Ratchet (`tests/complex-boardstates.test.ts`)
- Every Colab failure emits a self-contained reproduction spec (`test-results/mass-test/repros.test.ts`) and Markdown report.
- Each uncovered engine bug or card-script defect is fixed at the root (`server/engine/` or `server/card-scripts/authored/cards/`) and distilled into a fast, permanent regression test in [`tests/complex-boardstates.test.ts`](../tests/complex-boardstates.test.ts) using [`tests/support/boardstate-builder.ts`](../tests/support/boardstate-builder.ts) (`25` multi-system regression suites across Waves 1–10).
- Local `npm run validate` stays fast while monotonically ratcheting rules accuracy upward.

---

## 3. Execution Roadmap & Campaign Horizon

> **Campaign Status — Waves 1–10 Complete (Full 5-Tier Catalog Saturation Achieved):** All 10 waves are complete and merged into `main` (`v0.40.1`), with Capstone Wave 10 passing **`38,599 / 38,599` (`100.0%`, `0` failures)** in `22m 44s` across **31 CR arenas (`A1`–`A30`)**, **Tier B (`100.0%`)**, **Tier C (`99.8%`, `16,250` seeds)**, **Tier D (`99.8%`)**, and **Tier E (`99.6%`)**. [`The Mill Automatic Testing.ipynb`](../The%20Mill%20Automatic%20Testing.ipynb) now serves as a standing `--set <codes>` cloud verification gate (`BRANCH = "main"`) for new MTG releases ([`docs/new-set-workflow.md`](new-set-workflow.md)) and future engine refactors.

| Wave | Scope | Target Cases | Est. Colab Wall Time (8 vCPUs) | Status |
| :--- | :--- | ---: | ---: | :--- |
| **Wave 1** | Declarative boardstate builder, 6 Tier A matrices, 10 Tier B cohorts, Tier C 2P/4P Chaos Fuzzer (12 decision types), 7.5× nested-static derivation cache speedup, 7 Vitest regressions | 1,097 | 2m 44s | **Complete (`v0.32.5`)** |
| **Wave 2** | 12 Tier A matrices (`A1`–`A11`, `1,115` cases), 25 Tier B live cohorts (`3,000` cards), upgraded Tier C fuzzer (activated/loyalty/Equip/graveyard actions, `500` seeds `251..750`), 10 Vitest regressions, activation/mana-ability derivation caching | 4,615 | 4m 53s | **Complete (`v0.33.4`)** |
| **Wave 3** | 100% live-execution Tier B (`B1`–`B43`, `32,681 / 32,681` `full` cards = `100.0%`) + coverage-guided Tier C sweep (`751..1250`, `coverage-ledger.json`) + 12 permanent Vitest regressions | 34,573 | 5m 54s | **Complete (`v0.34.2`)** |
| **Wave 4** | Standing new-set & engine-change gate (`--set <codes>`, integrated with [`docs/new-set-workflow.md`](new-set-workflow.md) & [`The Mill Automatic Testing.ipynb`](../The%20Mill%20Automatic%20Testing.ipynb)) + ongoing `SEED_OFFSET = 1251+` Chaos campaigns | Ongoing | ~1–6m / run | **Complete (`v0.34.2`)** |
| **Wave 5** | 17 Tier A matrices (`A1`–`A16`, `1,531` cases incl. Mutate, Rooms, 4P CR 800.4c, all `161` Planechase cards) + `2,500`-seed × `50`-action Tier C campaign (`1251..3750`, `94.4%` cumulative cards) + **Tier D Full-Stack Socket.IO AI Self-Play** (`70` 2P/4P games, `95.5%` cumulative cards) + 17 Vitest regressions | 37,059 | 24m 28s | **Complete (`v0.35.7`)** |
| **Wave 6** | 20 Tier A matrices (`A1`–`A19`, `1,698` cases: `{X}` cost/copy LKI, `"As ~ enters"` stack casts, Adventure/Plot/Ring) + `{X}` & multi-zone Tier C (`3751..6250`, `94.5%` cumulative) + `D3` Planechase & Wishboard Socket.IO (`75` games, **`99.8%` = `100%` maindeck-legal cards**) + **Tier E Persistence Round-Trips** (`150` cases `E1`–`E3`) + 19 Vitest regressions | 37,381 | 33m 54s | **Complete (`v0.36.2`)** |
| **Wave 7** | 23 Tier A matrices (`A1`–`A22`, `1,765` cases: Regen/Umbra/Indestructible shields, CR 608.2b partial-vs-full fizzle, Commander tax/Partners) + Nonbasic-Land Tier C (`6251..8750`, **`99.5%` cumulative**) + `D4` Socket.IO Attractions/Contraptions (`80` games, **`99.8%` cumulative**) + **`E4` `#404` Boardstate Export/Import Round-Trips** (`240` cases `E1`–`E4`, `25.2%` cumulative) + 20 Vitest regressions | 37,543 | 31m 12s | **Complete (`v0.37.3`)** |
| **Wave 8** | 26 Tier A matrices (`A1`–`A25`, `1,806` cases: Phasing/attachments/tokens, Modal/Kicker/copy/redirection, Delayed/Conspire/Casualty/Cleanup) + Battles/Kicker/Hand-Ability Tier C (`8751..11250`, **`99.8%` cumulative**) + `80` Socket.IO AI games (`D1`–`D4`) + **`500`-case Tier E (`E1`–`E5`, `monarchSeatId` & `turnHistory` persistence fixes)** + 23 Vitest regressions | 37,844 | 20m 31s | **Complete (`v0.38.3`)** |
| **Wave 9** | 29 Tier A matrices (`A1`–`A28`, `1,839` cases: Multi-face/Split/Fuse/Aftermath/Transform, Stickers/Attractions/Contraptions/Host-Augment/Subgame, 4P APNAP & mid-combat control) + Split/Fuse/Aftermath Tier C (`11251..13750`) + `80` Socket.IO AI games (`99.8%`) + **Coverage-Guided `1,200`-case Tier E (`E1`–`E6` -> `32,346 / 32,681 = 99.0%`)** + `CR 704.5p` & `CR 730.5` engine fixes + 24 Vitest regressions | 38,577 | 21m 54s | **Complete (`v0.39.3`)** |
| **Wave 10 (Capstone)** | 31 Tier A matrices (`A1`–`A30`, `1,861` cases: Leveler/Class/Case/Read-Ahead/Prototype & Face-Down Morph/Disguise/Manifest/Cloak + 4P Pregame Leylines/Chancellors) + Morph/Disguise/Prototype/Level-Up Tier C (`13751..16250`) + `80` Socket.IO AI games (`99.8%`) + **Final Tier E tail & extra-deck closure (`32,551 / 32,681 = 99.6%`)** + `CR 719.4` Prototype zone-exit fix + 25 Vitest regressions | 38,599 | 22m 44s | **Complete (`v0.40.1`)** |
