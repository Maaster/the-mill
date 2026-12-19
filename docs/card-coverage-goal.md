# Card Coverage Goal and Ledger

## Goal

- **Phase 5 goal (reached 2026-12-13):** **30,014 fully supported distinct Commander-legal card display names** out of 32,115 in the local card catalog (merged at `73c66cd6a`).
- **Phase 6 goal (reached 2026-12-14):** Implement **every card feasible in an online game of Magic: The Gathering** (31,980 / 31,980 feasible `full` names at Phase 6 close; ongoing new sets keep the ledger at 100% of feasible cards) — covering all feasible Commander-legal cards (including pregame actions), the 23 "outside the game" (Wish/Learn) cards via a pre-game sideboard, and the 39 feasible Commander-banned power cards. Subsequent batches also added full support for Stickers, Tickets, Attractions, Contraptions, Host/Augment, Subgames, opt-in Planechase (161 official Planes & Phenomena), and digitally feasible Silver-bordered/Acorn cards. Draft-specific cards (the 27 Commander-legal `intentionally-excluded` ledger rows), Conspiracy, Archenemy/Schemes, Vanguard, Ante, Dexterity, Alchemy-only mechanics, Playtest/`UNK`/`OUNK` cards, and physically/print-metadata non-feasible Un-cards remain excluded (see [`unimplemented-cards.md`](unimplemented-cards.md) and [`silver-bordered-acorn-exclusions.md`](silver-bordered-acorn-exclusions.md)).

"Fully supported" means the rules engine automates every rules-relevant face, cost, keyword ability, and Oracle-text effect for the card, while the browser presents choices the players are entitled to make. The card counts only when all of its legal Oracle-text profiles are supported and the behavior is covered by focused tests.

This is a card-level goal, not a target for the number of compiler patterns, keywords, or printings. Reusable mechanics and Oracle patterns should provide broad coverage; validated card-specific definitions remain appropriate for exceptions.

## Structured plan

1. **Keep the coverage baseline honest.** Track one row per Commander-legal display name, distinguish `unassessed` from unsupported, and count a name as full only when every Commander-legal printing/profile is covered.
2. **Broaden the rules-aware audit.** Check existing support by category—keyword-only cards, permanent spells, activated abilities, and triggered abilities. Promote only cards with complete runtime paths and test evidence; leave ambiguous cases unassessed.
3. **Find reusable gaps in the local catalog.** Group unsupported Oracle text into recurring mechanics/patterns and record distinct-name reach, card types, costs, choices, and examples. Do not use pattern frequency alone to imply support.
4. **Implement shared behavior before exceptions.** Extend reusable rules instructions and validated templates first, then add structured card-specific definitions for behavior that cannot be generalized. Never execute imported Oracle text or silently partially compile a card.
5. **Validate each batch.** Test real supported examples, choices, target legality, resolution, and near-miss text; scan the catalog again and update the ledger with implementation and test evidence.
6. **Report measurable progress.** After each batch, report newly full names, cumulative full names, remaining unassessed/partial/unsupported names, intentional exclusions, and distance to the 30,000-name goal.

Implementation remains mechanic/pattern-level rather than card-by-card. Card-level review is reserved for completeness checks and genuine exceptions. Earlier all-card baselines are superseded by the Commander-legal scope described here.

## Universe and baseline

The ledger contains one row per distinct `cards.name` display name with at least one English paper printing whose Scryfall `legalities.commander` value is `legal`, when the card or at least one face has Oracle text or it is a textless vanilla creature. A display name is included if any printing is Commander-legal; banned and `not_legal` printings of that name are excluded from its coverage assessment. `printings` and `oracle_profiles` count only Commander-legal printings, and only their distinct ordered face-text profiles must be supported.

The local Scryfall catalog refreshed on `2026-10-20` has 107,010 English paper printing rows, of which 97,540 are marked legal in Commander. The coverage criteria yield **32,115 eligible display names**. The 30,000-name goal therefore requires full coverage of about 93.4% of this universe, leaving room for at most 2,115 names not to be full. Recompute the denominator when the catalog or Commander legality snapshot changes; do not silently compare progress across different catalog universes.

The goal counts display names, not printing rows. A name with multiple legal Oracle profiles counts as fully supported only after every legal profile and every relevant face has been assessed. Cards banned or otherwise not legal in Commander are not in this ledger; physical or otherwise digitally unresolvable cards that are Commander-legal can remain `intentionally-excluded` with a reason.

## Status definitions

The current ledger marks **32,681 names `full`**, **27 names `intentionally-excluded`** (the 27 Commander-legal draft-specific cards), and **0 open** (`0 partial`, `0 unassessed`, `0 unsupported`) out of **32,708** tracked names. Use these statuses as new cards arrive and evidence accumulates:

| Status | Meaning | Counts toward 30,000? |
| --- | --- | ---: |
| `unassessed` | No card-level coverage decision has been recorded. | No |
| `full` | All Oracle profiles, faces, costs, abilities, and effects are supported and backed by focused tests. | Yes |
| `partial` | Some behavior is automated, but at least one relevant ability, effect, choice, or interaction is missing. | No |
| `unsupported` | The card's rules behavior is not implemented sufficiently to play it automatically. | No |
| `intentionally-excluded` | The card requires an out-of-scope physical action or format mechanic, such as Chaos Orb's dexterity action or ante. Record the reason. | No |

The ledger uses 6 columns (`card_name,printings,oracle_profiles,coverage_status,exclusion_reason,test_evidence`). `test_evidence` references focused test files (while card definition provenance in `server/card-scripts/authored/`, `base/`, or `oracle-compiler/` is inspectable directly in code without duplicating internal implementation paths in CSV). Do not mark a card `full` based only on its keyword being listed as implemented or one of its Oracle clauses compiling. Legality is sourced from imported Scryfall metadata; the game runtime does not use Scryfall as a legality service.

## Current automated audit coverage

[`scripts/audit-card-coverage.mjs`](../scripts/audit-card-coverage.mjs) checks the Commander-legal ledger universe and promotes a card name to `full` only when every eligible non-token printing marked `legal` in Commander matches one of these complete paths:

- a single-face Instant or Sorcery with no unsupported keyword metadata or explicit card-specific override, a supported fixed mana cost, and Oracle text that compiles completely; linked local token metadata must match any compiled token creation, `Scry` or `Surveil` action metadata is accepted only when the compiled instructions contain that exact action, and the runtime card-definition path must produce the same spell instructions; or
- a single-face creature, artifact, or enchantment with a supported fixed enter-the-battlefield draw, life-gain, scry, surveil, self-counter, or creature-token trigger, when all remaining Oracle text is empty or consists only of recognized supported keyword abilities and the generic permanent spell and trigger-resolution paths are available; creature-only effects such as Explore remain creature-only; or
- a Basic Land or Basic Snow Land with only its standard mana ability, or a single-face land with supported mana abilities/options, at most one recognized entry condition, and at most one supported enter trigger. Land mana outputs include color choices, bundled mana, and recognized generic activation costs; entry conditions include pay-life-or-enter-tapped lands; enter triggers reuse the supported draw, life, inspection, targeted/effect, and bounce-land choice paths. A land with a supported basic-land search ability may pay its generic activation cost, tap and sacrifice itself, and queue a library search that puts the chosen basic land onto the battlefield tapped. Named land self-references are normalized for supported patterns. Extra or unsupported Oracle text remains outside this path; or
- a single-face vanilla creature with empty Oracle text and keyword metadata, finite power/toughness, and a fixed mana cost, which uses the generic creature spell definition and the normal casting/resolution path; or
- a single-face creature whose only Oracle text is a list of recognized supported keyword abilities and their trailing reminder text, with finite power/toughness and a supported mana cost, which uses the generic creature spell definition and existing keyword rules. Numeric values and keyword costs must be present in structured catalog metadata; Ravenous uses its supported variable-X casting path.

The audit records the relevant focused tests in `test_evidence`. All category counts and diagnostics in this document refer to the Commander-legal ledger unless explicitly labeled as a historical pre-scope snapshot. Other candidate rows remain partial when their spell/cost path is incomplete; unsupported keyword mechanics, ability words, extra rules text, multi-face layouts, and explicit definitions remain outside this pass. Token catalog rows do not block completeness for a card with non-token printings.

## Land coverage status

The land-face inventory covers 1,212 Commander-legal display names across 11,425 legal land printings. Current status: **1,113 full**, **98 partial**, **0 unassessed**, and **1 intentionally-excluded**. Paliano, the High City is excluded because its color choices depend on draft rules that the game does not model.

The 98 partial names remain active coverage work: 12 are routed to the primary `Lands` cohort and 86 multi-face names are routed to `Multi-face cards`. The 91-name multiface land assessment is complete, but partial cards still need their missing face behavior before they count as full.

Use [`card-coverage-ledger.csv`](card-coverage-ledger.csv) for current overall status and implementation/test evidence (historical Phase 6 land-cohort snapshots remain in the legacy archive repository).

## Commander-legal cohorts and delivery milestones

The primary-cohort census table below is a **frozen historical Phase 5 baseline (2026-11-23)** over the 32,115-name Commander-legal catalog universe (current ledger totals are **32,681 `full`**, **27 `intentionally-excluded`**, and **0 open** across all cohorts). It assigned each eligible display name exactly once: any name with a Battle face went to Battles first; among the rest, names with multiple faces went to Multi-face cards; all remaining names used the type priority Creature, Instant/Sorcery, Land, Artifact, Enchantment, Planeswalker, then Other. Where legal printings for a display name differed, the highest-priority matching category was used. Thus multiface cards with a land face were counted under Multi-face cards, not Lands. These were routing cohorts, not diagnoses of support blockers; intentionally-excluded cards are tracked separately from unassessed work.

| Primary cohort | Names | Full | Partial | Unassessed | Unsupported | Intentionally excluded | Remaining to full |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Battles | 36 | 0 | 0 | 36 | 0 | 0 | 36 |
| Multi-face cards | 810 | 60 | 86 | 663 | 1 | 0 | 750 |
| Creatures | 17,332 | 11,025 | 1 | 6,269 | 37 | 0 | 6,307 |
| Instants and sorceries | 6,933 | 4,090 | 2 | 2,830 | 11 | 0 | 2,843 |
| Lands | 1,110 | 1,097 | 12 | 0 | 0 | 1 | 13 |
| Artifacts | 2,286 | 2,259 | 2 | 0 | 25 | 0 | 27 |
| Enchantments | 3,269 | 1,453 | 0 | 1,811 | 5 | 0 | 1,816 |
| Planeswalkers | 291 | 40 | 0 | 251 | 0 | 0 | 251 |
| Other or uncategorized types | 48 | 0 | 0 | 0 | 48 | 0 | 48 |
| **Total** | **32,115** | **20,024** | **103** | **11,860** | **127** | **1** | **12,091** |

All feasible cohorts above have since closed (Phase 5 reached 30,014 `full` on 2026-12-13; Phase 6 reached 31,980 / 31,980 feasible `full` on 2026-12-14; current ledger totals stand at **32,681 `full`**, **27 `intentionally-excluded`**, and **0 open**). Treat **cohort closure**—all in-scope names in a cohort reaching `full`—as a measurable milestone when onboarding new sets.

All future cohort counts, pattern-reach diagnostics, and promotion forecasts must be computed from Commander-legal printings only. Prior whole-catalog discovery scans may help identify mechanics, but their counts are not current eligible-card totals.

Use these as ranked discovery areas, not a promised sequence of coverage gains:

1. Audit existing definitions against all Commander-legal printings for each name.
2. Complete card-level support for partially supported land and mana cards; the assessed land-face inventory currently has no unassessed names.
3. Evaluate shared rules foundations for equipment and auras: attachment legality, equip costs, and continuous effects.
4. Evaluate modal choices and their composition with already supported effects.
5. Broaden creature and other-permanent triggered, activated, and static abilities; address multi-face cards as a separate, higher-complexity cohort.

After each bounded implementation batch, record actual net promotions and engineering effort, then reforecast. If two successive batches materially miss their whole-card promotion forecasts, reprioritize before continuing. Do not add clause frequencies together or use them as estimated promotions. Cohort sizes measure the work universe, not expected promotions; per-card blocker analysis and measured throughput are required before assigning a dependable calendar date.

The current ledger records **32,681 fully supported names**, **27 `intentionally-excluded` names**, and **0 open** (`0 partial`, `0 unassessed`, `0 unsupported`). For future sets, any newly imported `unassessed` totals do **not** establish that unassessed names are unsupported or fully supported; keyword-bearing spells, other permanents, other activated and triggered abilities, multi-face cards, and explicit card definitions still require rules-aware audits and focused tests.

The primary `Artifacts` cohort was historically split into general effect/pattern groups for work routing (snapshots remain in the legacy archive repository). Primary groups are mutually exclusive; secondary-pattern tags overlap and are not additive coverage estimates.

The rules registry has structured definitions for card-specific land behavior, spells, keyword abilities, and triggers. Definitions are not promoted automatically: their fields and covered Oracle behavior vary, so each name needs a completeness check against every eligible printing and focused tests before it can count as full.

## Ledger file and maintenance

The current name-level inventory is [`card-coverage-ledger.csv`](card-coverage-ledger.csv). It records printing counts and Oracle-profile counts alongside the status and evidence fields.

The one-time initializer is [`scripts/seed-card-coverage-ledger.mjs`](../scripts/seed-card-coverage-ledger.mjs). It requires imported `legalities.commander` data and seeds only display names with at least one Commander-legal English paper printing. Run `node scripts/seed-card-coverage-ledger.mjs` with the local catalog at `data/cards.sqlite`, or set `CARD_DATABASE_PATH` to another catalog file. It refuses to overwrite an existing ledger. After refreshing the catalog, run `node scripts/seed-card-coverage-ledger.mjs --commander-reconcile` to remove newly ineligible names, add newly eligible names, update legal printing/profile counts, and preserve existing assessments for names that remain in scope. Run `node scripts/audit-card-coverage.mjs` to repeat the conservative audit over only Commander-legal printings; it promotes matching `unassessed` rows and preserves other recorded statuses and evidence. Catalog legality is imported metadata, not a runtime Scryfall dependency.

The project-level roadmap remains in [`card-rules-development-direction.md`](card-rules-development-direction.md). The Oracle-pattern inventory measures compiler reach and is not a substitute for this card-level ledger.
