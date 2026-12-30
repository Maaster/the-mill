# External Rules & Card Bug Cross-Check (`phase-rs/phase`)

This document tracks crowd-sourced Magic: The Gathering rules and card-interaction bug reports sampled from [`phase-rs/phase`](https://github.com/phase-rs/phase/issues) and tested against **The Mill**.

For the repeatable **Coordinator + Parallel Subagents playbook** supporting `phase-rs/phase` (`phase#<n>`), `Card-Forge/forge` (`forge#<n>`), and `magefree/mage` (`mage#<n>`), GitHub GraphQL rate-limit math, `data/cards.sqlite` unlabeled-issue filtering, and clean-room sharding scripts, see [`docs/external-issue-cross-check-workflow.md`](external-issue-cross-check-workflow.md).

## Operating Rules

1. **Clean-room boundary:** Only extract the public MTG rules scenario from an external issue (card names, game setup/actions, and claimed rules outcome). Never copy, port, or rely on external engine implementation or test code.
2. **Independent CR & catalog verification:** Never trust an external issue's claimed expected outcome or quoted card text blindly:
   - Cross-reference every rules claim against our local Comprehensive Rules ([`docs/reference/MagicCompRules.txt`](reference/MagicCompRules.txt)) via `node scripts/cr-lookup.mjs <rule-id>` / `--search`.
   - Cross-reference every card's actual Oracle text and legality against our local `data/cards.sqlite` catalog and [`docs/card-coverage-ledger.csv`](card-coverage-ledger.csv) (respecting [`docs/unimplemented-cards.md`](unimplemented-cards.md) and [`docs/silver-bordered-acorn-exclusions.md`](silver-bordered-acorn-exclusions.md)).
3. **Empirical positive + negative verification:** Test each applicable scenario end-to-end against The Mill's engine (`server/rules-engine.mjs`) with both positive and negative controls so test-harness mismatches are never misclassified as passes or bugs.

---

## Re-run & Deduplication Workflow

Every evaluated issue is recorded in the **Evaluated Issues Ledger** table below using the canonical key `phase#<number>` in column 1 and one of these statuses in column 2:

- `reproduced` — CR-valid bug confirmed in The Mill (not yet fixed)
- `reproduced-partial` — part of the reported scenario passes in The Mill, while another sub-case reproduces
- `fixed` — previously `reproduced` / `reproduced-partial`, now fixed and covered by a regression test
- `pass` — CR-verified behavior already works in The Mill
- `invalid-cr-claim` — external issue's claimed expected behavior contradicts the Comprehensive Rules
- `skipped-scope` — out of scope (AI/UI/internal-tooling ticket, or exclusively excluded/unimported cards with no tracked equivalent)

### Command to fetch the next unseen candidate batch

Run this command from the repository root to fetch issues from `phase-rs/phase` while automatically skipping non-rules labels and every `phase#<number>` already listed in this file:

```powershell
gh issue list --repo phase-rs/phase --state all --limit 150 --json number,title,state,labels |
  node -e '
    const fs = require("node:fs");
    const doc = fs.readFileSync("docs/phase-issue-cross-check.md", "utf8");
    const seen = new Set([...doc.matchAll(/\bphase#(\d+)\b/g)].map((m) => Number(m[1])));
    const skipLabels = new Set([
      "area:ai", "area:frontend", "area:deckbuilder", "area:sync", "area:docs",
      "mechanic:ai-policy", "invalid", "duplicate", "status:duplicate", "wontfix", "status:wont-fix"
    ]);
    const issues = JSON.parse(fs.readFileSync(0, "utf8"));
    const unseen = issues.filter((i) => {
      if (seen.has(i.number)) return false;
      const labels = (i.labels || []).map((l) => l.name);
      if (labels.some((l) => skipLabels.has(l))) return false;
      if (/^\[(Test|Docs|CI|UI|AI) Bug\]/i.test(i.title)) return false;
      if (/\bAI\b|shortcut never offered|authority-matrix census|byte-stability/i.test(i.title)) return false;
      return true;
    });
    console.log(`Seen in ledger: ${seen.size} | Unseen candidates in window: ${unseen.length}`);
    for (const i of unseen.slice(0, 25)) {
      console.log(`phase#${i.number} [${i.state}] ${i.title}`);
    }
  '
```

*(To walk deeper into older closed/open history beyond `--limit`, query `gh api "repos/phase-rs/phase/issues?state=all&per_page=100&page=<N>"` and pipe into the same filter.)*

---

## Reproduced Bugs in The Mill (Open Findings)

### 1. `phase#13119` — Non-token permanent turned into a Treasure is not recorded as Treasure mana when sacrificed (`reproduced`)

- **Cards tested:** *Vraska, Betrayal's Sting* (`-2` on non-token *Grizzly Bears*) + *Hired Hexblade*. (Same pattern applies to *Minimus Containment* and *Kitesail Larcenist*.)
- **Local CR cross-check (Valid):**
  - **CR 106.3:** *"If mana is produced by an ability, the source of that mana is the source of that ability."*
  - **CR 608.2h & CR 400.7d:** When checking characteristics of the mana source after it has left the battlefield as a sacrifice cost, last known information on the battlefield applies — the permanent was an `Artifact — Treasure` when sacrificed, even though the card in the graveyard only has its printed `Creature — Bear` types.
- **Observed in The Mill:** Vraska's `-2` turns *Grizzly Bears* into an `Artifact — Treasure`, and sacrificing it produces `{B}`, but casting *Hired Hexblade* with that `{B}` does **not** trigger *Hired Hexblade*'s ETB (`"if mana from a Treasure was spent to cast it"`). Paying with a `Treasure` token works.
- **Code pointer:** Both [`server/rules-mana/land-mana-activation.mjs`](../server/rules-mana/land-mana-activation.mjs) (`isTreasureSource` around line 336) and [`server/rules-mana/rules-mana-production.mjs`](../server/rules-mana/rules-mana-production.mjs) (`isTreasureSource` around line 82) test `Treasure` against the raw printed `card.type_line` / `sourceCardSnapshot.type_line` instead of `derivedTypeLine` (whereas `isCaveSource` and `isDesertSource` right below line 336 already check `derivedTypeLine`).

---

### 2. `phase#13118` — Mana paid by another player via `Assist` is omitted from total `manaSpent` on the spell (`reproduced-partial`)

- **Cards tested:** *Huddle Up* (`{2}{U}`, `Assist`) with *Mastermind Plum* and *Smoldering Egg // Ashmouth Dragon* (Seat 2 pays `{2}` using two Treasures via `Assist`; Seat 1 pays `{U}`).
- **Local CR cross-check (Valid):**
  - **CR 702.132a & CR 601.2h:** Assist modifies who may pay generic mana in the spell's total cost (`"Before you begin to pay the total cost of the spell, the player you chose may pay for any amount of the generic mana in the spell's total cost"`). All `{2}{U}` (3 mana, including the assisting player's Treasure mana) was spent to cast the spell.
- **Observed in The Mill:**
  - **Passes for *Mastermind Plum*:** [`server/rules-casting/spell-push-and-payment.mjs`](../server/rules-casting/spell-push-and-payment.mjs) (lines 408–424) appends `assistContributions` into `spentLandMana` before computing `treasureManaSpent`, so *Mastermind Plum* triggers and draws 1 / loses 1 life.
  - **Fails for *Smoldering Egg*:** *Smoldering Egg* receives **1** ember counter instead of **3**.
- **Code pointer:** [`server/rules-casting/spell-stack-object.mjs`](../server/rules-casting/spell-stack-object.mjs) (line 209) computes `castManaSpent: manaSpentRecord(payment)` (and `sunburstColors` on line 211, plus cast-trigger total mana spent) solely from the caster's `payment`, excluding `assistContributions`.

---

### 3. `phase#13049` & `phase#13053` — `"Whenever one or more tokens you control enter"` coalesces separate sequential token-creation instructions in one resolution (`reproduced`)

- **Cards tested:**
  - `phase#13049`: *Marneus Calgar* and *Kambal, Profiteering Mayor* with *Hard Evidence* (`"Create a 0/3 blue Crab creature token.\nInvestigate."`), controlled against *Raise the Alarm* (`"Create two 1/1 white Soldier creature tokens"`).
  - `phase#13053`: *Marneus Calgar* with *Eyes in the Skies* (`"Create a 1/1 white Bird creature token with flying, then populate."`) and *Field-Tested Frying Pan* (`"When this Equipment enters, create a Food token, then create a 1/1 white Halfling creature token and attach this Equipment to it."`).
- **Local CR cross-check (Valid):**
  - **CR 608.2c:** Instructions of a resolving spell or ability are followed in the order written.
  - **CR 701.16a & CR 701.36a:** `Investigate` and `populate` are separate sequential token-creation actions (in fact, *Eyes in the Skies* relies on the Bird already being on the battlefield so `populate` can choose and copy it, which The Mill allows).
  - **CR 603.2c:** Because the tokens enter in two sequential events rather than simultaneously (contrast *Raise the Alarm*'s single simultaneous verb), `"Whenever one or more tokens you control enter"` triggers **twice** (2 draws from *Marneus Calgar*, 2 drains from *Kambal*).
- **Observed in The Mill:** *Raise the Alarm* triggers once (correct), *Eyes in the Skies* creates 2 Birds (populate sees the first Bird), and *Field-Tested Frying Pan* creates both Food and Halfling, **but** *Marneus Calgar* draws only **1** card (and *Kambal* drains only **1** life) for *Hard Evidence*, *Eyes in the Skies*, and *Field-Tested Frying Pan*.
- **Code pointer:** All `permanent-entered` events emitted during a single resolution are passed together to `getBattlefieldTriggeredAbilities` without tagging distinct creation-verb batches, so `"oncePerBatch": true` collapses sequential token-creation ops from the same resolution into a single trigger.

---

### 4. `phase#13001` — `"Becomes a <creature subtype> with base P/T"` turns a noncreature permanent back into a creature (`reproduced`)

- **Cards tested:** *Figure of Destiny* enchanted by *One with the Stars* (`"Enchanted permanent is an enchantment and loses all other card types"` — Commander-legal equivalent with identical Oracle text to Playtest card *Enchantmentize*, which is excluded under [`docs/unimplemented-cards.md`](unimplemented-cards.md)).
- **Local CR cross-check (Valid):**
  - **CR 700.7:** `"This creature"` on *Figure of Destiny* refers to that permanent even while it is not a creature.
  - **CR 205.3d & CR 205.3m:** `"An object can't gain a subtype that doesn't correspond to one of that object's types."` Because `{R/W}: This creature becomes a Kithkin Spirit with base power and toughness 2/2` names only creature subtypes (`Kithkin`, `Spirit`) and does **not** state that it becomes a `creature`, an enchantment lacking the `Creature` (and `Kindred`) card type cannot gain `Kithkin` or `Spirit` and does not gain the `Creature` card type.
  - **CR 208.3a:** The 2/2 base P/T continuous effect is created normally and remains dormant unless the permanent becomes a creature.
- **Observed in The Mill:** Activating *Figure of Destiny*'s `{R/W}` ability while enchanted by *One with the Stars* changes its derived type line from `"Enchantment"` to `"Creature — Kithkin Spirit"` (both re-adding `Creature` and stripping `Enchantment` via a newer Layer 4 timestamp).
- **Code pointer:** *Figure of Destiny*'s stored definition emits `"addCardTypes": ["Creature"], "replaceCardTypes": true` on all three level-up `modify` operations (which would also strip `Artifact` from an artifactized *Figure of Destiny*).

<!-- FINDINGS_END -->

---

## Evaluated Issues Ledger

Keep the `phase#<number>` token in the first column intact so automated re-runs skip already-triaged issues.

| External ID | Status | Cards Tested in The Mill | Local CR / Catalog Verification | Result & Notes |
| --- | --- | --- | --- | --- |
| `phase#13121` | `pass` | *Shield Broker* | CR 102.3 (`"you don't control"` vs `"an opponent controls"`) | *Shield Broker* checks `found.seat.id !== controllerSeatId` (`requireOpponentControlled`), which allows targeting any other player's noncommander creature. (Note: in opt-in `teamId` scenarios, `requireOpponentControlled` does not distinguish teammates from opponents globally.) |
| `phase#13119` | `reproduced` | *Vraska, Betrayal's Sting*, *Grizzly Bears*, *Hired Hexblade* | CR 106.3, CR 608.2h, CR 400.7d — LKI Treasure subtype counts | **Bug reproduced:** `isTreasureSource` checks printed `type_line` instead of `derivedTypeLine`. See Finding #1. |
| `phase#13118` | `reproduced-partial` | *Huddle Up*, *Mastermind Plum*, *Smoldering Egg* | CR 702.132a, CR 601.2h — Assist payment is mana spent on the spell | **Partial bug reproduced:** *Mastermind Plum* (`treasureManaSpent`) passes, but *Smoldering Egg* gets 1 ember counter instead of 3 (`castManaSpent` omits `assistContributions`). See Finding #2. |
| `phase#13117` | `pass` | *Upwelling*, *Hired Hexblade*, Treasure token | CR 106.3, CR 106.4 — retained mana keeps its source provenance | **Passes:** Treasure `{B}` kept from `precombatMain` into `postcombatMain` under *Upwelling* triggers *Hired Hexblade* (draw 1, lose 1 life). |
| `phase#13090` | `pass` | *Mockingbird*, *Insatiable Frugivore* | CR 107.3k — activated ability `X` is independent of spell cast `X` | **Passes:** *Mockingbird* cast with `X=3` copying *Insatiable Frugivore* and activating with 1 sacrificed Food gives `+1/+0`, not `+3/+0`. |
| `phase#13089` | `pass` | *Primal Surge* | CR 608.2c, CR 608.2d — optional put (`chooseObjects` 0–1) + repeat | **Passes:** Prompts on each exiled permanent card, puts chosen cards onto battlefield, repeats, and stops on a nonpermanent or decline. |
| `phase#13088` | `pass` | *Balor*, *Blessed Alliance*, *Rootcast Apprenticeship* | CR 115.1, CR 601.2c, CR 700.2 — `"target opponent"` excludes caster | **Passes:** Verified across all 3 cards (3-player table, target validation + UI candidate offers): controller (`Seat 1`) is never offered or accepted for `"target opponent"`, and *Balor* enforces distinct opponents across modes. |
| `phase#13087` | `pass` | *Tinybones, Pocket Nuisance*, *Burning Inquiry* | CR 603.2c — `"whenever a player discards one or more cards"` fires per player | **Passes:** In a 3-player game, resolving *Burning Inquiry* triggers *Tinybones* 3 times (3 damage to each opponent). |
| `phase#13086` | `pass` | *Neheb, Dreadhorde Champion* | CR 608.2c — `"that many"` / `"that much"` binds to `discarded` count | **Passes:** Dealing 5 combat damage and discarding 1 card draws 1 card and adds `{R}` (not 5). |
| `phase#13083` | `pass` | *The Guardian of Forever* | CR 400.7j, CR 603.7c — cost-sacrificed card tracked to public zone | **Passes:** Sacrificed nontoken creature returns to the battlefield under its owner's control at the next end step. *(Catalog note: sibling card `Chitinous Crawler` is not present in the current local `data/cards.sqlite` snapshot.)* |
| `phase#13082` | `pass` | *Lethal Scheme* | CR 115.10a, CR 702.51c, CR 701.50c — untargeted convokers connive | **Passes:** Castable both with 0 convokers (plain `{2}{B}{B}`) and with multiple convoking creatures (each convoker connives). |
| `phase#13078` | `pass` | *Allure of the Unknown* | CR 608.2d — chosen opponent makes exile choice and free-cast choice | **Passes:** Both the nonland selection (`chooserSeatId = 2`) and the `castOffer` (`chooserSeatId = 2`) prompt the opponent, not the caster. |
| `phase#13077` | `pass` | *Allure of the Unknown* | **Catalog caveat:** issue misquoted Oracle text as `"bottom of your library"`; actual Oracle text is `"put the rest into your hand"` | **Passes:** Opponent exiles 1 nonland card, the remaining 5 revealed cards move to caster's hand, and opponent can cast the exiled card without paying its mana cost. |
| `phase#13076` | `pass` | *Fireball*, *Dwarven Catapult* | CR 601.2d — `"divided evenly, rounded down"` offers no manual split | **Passes:** *Fireball* (`X=7`, 2 targets) deals 3 each with no distribution prompt (ignoring uneven `damageDivision`); *Dwarven Catapult* (`X=5`, 2 creatures) deals 2 to each creature and 0 to target opponent. |
| `phase#13070` | `pass` | *Volcanic Villain*, *Nick Fury, Agent of S.H.I.E.L.D.* | CR 702.193a–b — Power-up same-turn reduction removes colored mana too | **Passes:** Same-turn *Volcanic Villain* (`{2}{R}`, Power-up `{5}{R}`) activates for `{3}`; *Nick Fury* (`{W}`, Power-up `{W}{U}{B}{R}{G}`) activates for `{U}{B}{R}{G}`. |
| `phase#13069` | `pass` | *Jerren, Corrupted Bishop* | CR 603.2 — triggers on both self ETB and another nontoken Human dying | **Passes:** Triggers on *Jerren*'s ETB and on *Squire* dying, and does not trigger when a Human token dies. *(Scope note: sibling card `Truss, Chief Engineer` is an excluded `UNF` Acorn card.)* |
| `phase#13053` | `reproduced` | *Marneus Calgar*, *Eyes in the Skies*, *Field-Tested Frying Pan* | CR 608.2c, CR 603.2c, CR 701.36a — `, then` creates two token-entry events | **Bug reproduced:** *Marneus Calgar* triggers once instead of twice for both *Eyes in the Skies* and *Field-Tested Frying Pan*. See Finding #3. |
| `phase#13049` | `reproduced` | *Marneus Calgar*, *Kambal, Profiteering Mayor*, *Hard Evidence*, *Raise the Alarm* | CR 608.2c, CR 603.2c, CR 701.16a — two sentences create two token-entry events | **Bug reproduced:** *Marneus Calgar* draws 1 instead of 2 (and *Kambal* drains 1 instead of 2) on *Hard Evidence*. See Finding #3. |
| `phase#13047` | `pass` | *Twilight Diviner*, *Rise of the Dark Realms* | CR 608.2d — `"a copy of one of them"` offers controller choice on resolution | **Passes:** Returning *Grizzly Bears* and *Hill Giant* together prompts the controller and copies the chosen creature regardless of graveyard order. |
| `phase#13029` | `pass` | *Weight of Conscience* | CR 118.3, CR 602.2b — tapped pair must share a creature type | **Passes:** Rejects `Bear` + `Giant`; accepts `Bear` + `Bear`, tapping both and exiling enchanted creature. |
| `phase#13028` | `pass` | *Role Reversal*, *Shifting Loyalties* | CR 601.2c, CR 701.12a–b — targets must share a permanent/card type | **Passes:** Both spells reject `Creature` + `Artifact` and accept `Creature` + `Artifact Creature`, exchanging control. |
| `phase#13025` | `pass` | *Hum of the Radix*, *Ashnod's Altar*, *Myr Retriever* | CR 601.2f — cost increase counts artifacts spell's controller controls | **Passes:** With 1 artifact controlled (*Ashnod's Altar*), *Myr Retriever* (`{2}`) rejects `{2}` and costs `{3}`. |
| `phase#13022` | `pass` | *Callous Giant*, *Lightning Bolt*, *Flame Slash* | CR 615.1 — prevents `<= 3` damage to *Callous Giant* only | **Passes:** Prevents 3 damage to *Callous Giant*, deals 3 damage normally to players/other permanents, and deals 4 damage (*Flame Slash*) in full to *Callous Giant*. |
| `phase#13002` | `pass` | *Flesh Reaver* | CR 603.2 — `"to a creature or opponent"` excludes self-damage | **Passes:** Unblocked 4/4 *Flesh Reaver* deals 4 to opponent and 4 to its controller once (both at 16 life; no self-loop). |
| `phase#13001` | `reproduced` | *Figure of Destiny*, *One with the Stars* | CR 205.3d, CR 208.3a, CR 700.7 — subtype-only `"becomes"` does not add `Creature` | **Bug reproduced:** Noncreature *Figure of Destiny* becomes `"Creature — Kithkin Spirit"` due to `"addCardTypes": ["Creature"], "replaceCardTypes": true`. *(Tested with Commander-legal `One with the Stars` in place of excluded Playtest `Enchantmentize`.)* See Finding #4. |
| `phase#13000` | `pass` | *Figure of Destiny*, *Reality Ripple* | CR 702.26e, CR 611.2c — phased-out permanent excluded from resolving effect | **Passes:** Phasing out *Figure of Destiny* in response to its `{R/W}` activation leaves it a `1/1 Creature — Kithkin` when it phases back in. |
