# External Rules & Card Bug Cross-Check (`Card-Forge/forge`)

This document tracks crowd-sourced Magic: The Gathering rules and card-interaction bug reports sampled from [`Card-Forge/forge`](https://github.com/Card-Forge/forge/issues) and tested against **The Mill**.

For the repeatable **Coordinator + Parallel Subagents playbook** supporting `phase-rs/phase` (`phase#<n>`), `Card-Forge/forge` (`forge#<n>`), and `magefree/mage` (`mage#<n>`), GitHub GraphQL rate-limit math, `data/cards.sqlite` unlabeled-issue filtering, and clean-room sharding scripts, see [`docs/external-issue-cross-check-workflow.md`](external-issue-cross-check-workflow.md).

## Operating Rules

1. **Clean-room boundary:** Only extract the public MTG rules scenario from an external issue (card names, game setup/actions, and claimed rules outcome). Never copy, port, or rely on external engine implementation or test code.
2. **Independent CR & catalog verification:** Never trust an external issue's claimed expected outcome or quoted card text blindly:
   - Cross-reference every rules claim against our local Comprehensive Rules ([`docs/reference/MagicCompRules.txt`](reference/MagicCompRules.txt)) via `node scripts/cr-lookup.mjs <rule-id>` / `--search`.
   - Cross-reference every card's actual Oracle text and legality against our local `data/cards.sqlite` catalog and [`docs/card-coverage-ledger.csv`](card-coverage-ledger.csv) (respecting [`docs/unimplemented-cards.md`](unimplemented-cards.md) and [`docs/silver-bordered-acorn-exclusions.md`](silver-bordered-acorn-exclusions.md)).
3. **Empirical positive + negative verification:** Test each applicable scenario end-to-end against The Mill's engine (`server/rules-engine.mjs`) with both positive and negative controls so test-harness mismatches are never misclassified as passes or bugs.

---

## Reproduced Bugs in The Mill (Open Findings)

<!-- FINDINGS_END -->

---

## Evaluated Issues Ledger

Keep the `forge#<number>` token in the first column intact so automated re-runs skip already-triaged issues.

| External ID | Status | Cards Tested in The Mill | Local CR / Catalog Verification | Result & Notes |
| --- | --- | --- | --- | --- |
