# Card Rules Development Direction

## Goal

Grow card-rules coverage without hand-writing a separate code implementation for every unique card. Scryfall may be used as an import source, but runtime behavior must rely on local data and must not require Scryfall to be available.

## Five-point direction

1. **Complete — import card data into the local catalog.** Keep card characteristics, faces, keywords, and Oracle text available locally. The catalog import provides this baseline. Continue avoiding live Scryfall dependencies for normal site operation; Scryfall URLs should not be required as rules identities. The project catalog is stored in plain Git at `data/cards.sqlite.gz` (automatically unpacked to `data/cards.sqlite` by `npm install` / `npm run catalog:unpack` — no Git LFS required) so collaborators and cloud coding agents can use the same local snapshot; other mutable runtime data remains untracked.
2. **Complete — implement mechanics once and reuse them.** Put shared keyword and rules behavior in the rules engine rather than duplicating it per card. Completion is mechanic-level support with at least one representative card and focused test per keyword; it does not require implementing every card-specific Oracle effect that uses the mechanic. The formal keyword coverage mapping is the verification record for this criterion.
3. **Complete — compile common Oracle patterns into declarative rules.** Build reusable, validated instruction templates for recurring effects. Treat Oracle text as input to a constrained parser/compiler; never execute imported card text as code.
4. **Use explicit overrides for exceptional cards.** Add card-specific structured definitions only when reusable mechanics and templates cannot represent the behavior. Key overrides by a local stable card identity (and face where relevant), not by Scryfall URL or display name.
5. **Track coverage and unsupported cases.** Add tests for parser patterns and card examples, and make unsupported or ambiguous rules visible instead of silently treating them as implemented.

## Point 3 workflow

1. **Inventory before implementation.** Normalize and group recurring effect clauses from the local Oracle-text catalog. Record pattern frequency, distinct-card reach, representative cards, and whether existing rules instructions can express the behavior. Use these measurements, not intuition, to select the first patterns.
2. **Prioritize by reach and risk.** Start with frequent, unambiguous patterns that map cleanly to existing validated instructions. Defer complex choices, unusual timing, replacement effects, and other ambiguous interactions until simpler templates are established.
3. **Define a constrained grammar.** Recognize only explicitly supported forms and emit typed, structured instructions validated by existing rules helpers. Parse effect clauses rather than attempting to interpret all Oracle text as general natural language. Never execute imported text or put card-specific behavior in shared parsing logic.
4. **Test recognition and boundaries.** For each pattern, test multiple real card examples, supported value and wording variants, and near-misses that must remain unsupported. Run the compiler against the local corpus to measure recognized cards and keep unsupported or ambiguous cases visible.
5. **Expand in small batches.** Add patterns incrementally, preserve card-level coverage data, and use explicit local-identity overrides when shared templates cannot represent an exceptional card.

## Sequencing

The effect engine described in [`effect-engine-design.md`](effect-engine-design.md) is built (Phases 0–4, merged on 2026-11-17). Card rules run as reusable primitives, filters, quantities and generic decisions, so most new cards are data rather than engine code. All card definitions are 100% native, built from `server/card-scripts/base/`, deterministic `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/`. Earlier stabilization refactor and Phases 0–4 records are kept in the legacy archive repository.

Points 1 and 2 are complete. The formal keyword coverage mapping in [`keyword-ability-coverage.md`](keyword-ability-coverage.md) records a representative card and focused test for all listed keyword abilities. It verifies mechanic-level coverage; it is not a requirement to implement every card using each keyword.

Points 3–5 completed Phase 5 (30,014 `full` names) and Phase 6, complete feasible card coverage (31,980 / 31,980 feasible `full` names, 26/26 static sweeps = 0, `KNOWN_CLIENT_CAST_GAPS = 0`). Historical Phase 5/6 records and the Oracle pattern inventory are kept in the legacy archive repository; the deterministic Oracle compiler stays constrained and complete-or-unsupported. The card-level goal, ledger and counting rules are defined in [`card-coverage-goal.md`](card-coverage-goal.md). Do not interpret mechanic-level completion as full support for every card.
