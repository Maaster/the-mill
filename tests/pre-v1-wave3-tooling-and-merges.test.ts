import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { parseArgs as parseSelfPlayArgs } from '../scripts/ai-ui-selfplay.mjs'
import { parseArgs as parseMassTestArgs, parseIntOption } from '../scripts/mass-test/run.mjs'
import { ensureFrontendBuilt, PLAYWRIGHT_BIN, TSC_BIN, VITE_BIN } from '../scripts/run-e2e.mjs'
import {
  executeActionViaUi,
  MANDATORY_UI_KINDS,
  runUiSelfPlayGame,
  stateFingerprint,
  tapManaViaUi,
  type SeatBridgeState,
} from '../e2e/helpers/ai-ui-driver.ts'
import {
  attachNativeDialogHandler,
  completeCastDialogIfOpen,
  executeKeywordChoiceViaUi,
  handleAutoTapDialogIfOpen,
} from '../e2e/helpers/ai-ui-dialogs.ts'
import {
  activationRestrictionError,
  activationRestrictionFailure,
  recordRestrictedActivation,
} from '../server/engine/activation-cost-helpers.mjs'
import {
  counterRemoverSeatId,
  noteCounterRemover,
  notedOnSource,
} from '../server/engine/counter-helpers.mjs'
import {
  entersTappedByPlayerEffect,
  entersUntappedByStatic,
} from '../server/engine/land-entries.mjs'
import {
  applySpendRider,
  isSpendRider,
  manaActivation,
  SPELL_PROGRAM,
  SPELL_RIDER,
  spellProgramInstructions,
  spellProgramSpendEffectError,
  spendEffectKey,
} from '../server/engine/mana-ability-helpers.mjs'
import { flipCoinForPlayer } from '../server/engine/ops/dice.mjs'
import { OPERATION_REGISTRY } from '../server/engine/ops/index.mjs'
import {
  namesNoTarget,
  nextSpellTargetGroup,
  offerDeclaredTargets,
  offersSpellOrPermanent,
  singleTargetGroup,
} from '../server/engine/target-groups.mjs'
import {
  flipPermanent,
  isModalPermanentBack,
  modalBackCost,
  modalBackView,
  setModalBackFace,
  setTransformed,
  transformedFaceSpell,
} from '../server/faces/transform.mjs'
import {
  getStaticLibraryTopView,
  hasStaticTopOfLibraryPlayPermission,
  matchingTopOfLibraryPlayPermissions,
  useTopOfLibraryPlayPermission,
} from '../server/rules-casting/cast-permissions.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import {
  manaSpentAmount,
  manaSpentOnSource,
  manaSpentRecord,
  recordProvenanceManaSpent,
  rememberManaSpent,
  sanitizeManaSpent,
  wasCastAsAnEarlierObject,
} from '../server/rules-mana/mana-restrictions.mjs'
import { targetsAreCrime } from '../server/rules-targeting/target-inference.mjs'
import {
  spellTargetsAnyMatches,
  spellTargetsOnlyMatches,
  targetingStackKindMatches,
} from '../server/rules-triggers/match-spell.mjs'
import { mulligan, serumPowderMulligan } from '../server/table/library-actions.mjs'
import { roomTable, siegeTable, table } from './support/c3-table'
import { authoredByName, authoredByNames, ruleDefinitionWithStatics } from './support/compiled'
import { answerProliferate, chooseTargetGroup } from './support/table-helpers'

const ROOT = process.cwd()

describe('Wave 3A: Mass-Test CLI Arg Parsing & E2E/Script Tooling Refactors', () => {
  it('fixes NaN ?? 2500 bug in scripts/mass-test/run.mjs parseArgs and aligns fallback literals with opts defaults', () => {
    expect(parseIntOption('42', 2500)).toBe(42)
    expect(parseIntOption('0', 2500)).toBe(0)
    expect(parseIntOption('not-a-number', 2500)).toBe(2500)
    expect(parseIntOption(undefined, 13751)).toBe(13751)
    expect(parseIntOption('', 80)).toBe(80)

    const defaults = parseMassTestArgs([])
    expect(defaults.fuzzSeeds).toBe(2500)
    expect(defaults.seedOffset).toBe(13751)
    expect(defaults.aiGames).toBe(80)
    expect(defaults.persistenceCases).toBe(1200)

    // Missing or non-numeric arguments must never produce NaN and must fall back to aligned defaults
    const bad = parseMassTestArgs([
      '--fuzz-seeds', 'bogus',
      '--seed-offset', 'bogus',
      '--ai-games', 'bogus',
      '--persistence-cases', 'bogus',
    ])
    expect(Number.isNaN(bad.fuzzSeeds)).toBe(false)
    expect(bad.fuzzSeeds).toBe(2500)
    expect(bad.seedOffset).toBe(13751)
    expect(bad.aiGames).toBe(80)
    expect(bad.persistenceCases).toBe(1200)

    // Trailing flag without value
    const missingTrailing = parseMassTestArgs(['--fuzz-seeds'])
    expect(missingTrailing.fuzzSeeds).toBe(2500)

    // Explicit 0 values are preserved rather than replaced by truthy fallbacks
    const explicitZero = parseMassTestArgs([
      '--fuzz-seeds', '0',
      '--ai-games', '0',
      '--persistence-cases', '0',
    ])
    expect(explicitZero.fuzzSeeds).toBe(0)
    expect(explicitZero.aiGames).toBe(0)
    expect(explicitZero.persistenceCases).toBe(0)

    // Valid custom overrides
    const custom = parseMassTestArgs([
      '--fuzz-seeds', '400',
      '--seed-offset', '20000',
      '--ai-games', '16',
      '--persistence-cases', '250',
      '--tiers', 'a, c',
      '--sets', 'FDN, dsk',
      '--reset-ledger',
    ])
    expect(custom).toMatchObject({
      fuzzSeeds: 400,
      seedOffset: 20000,
      aiGames: 16,
      persistenceCases: 250,
      tiers: ['A', 'C'],
      setCodes: ['fdn', 'dsk'],
      resetLedger: true,
    })
  })

  it('decomposes e2e/helpers/ai-ui-driver.ts (< 550L), deduplicates CLI pre-build helpers, and uses BUILTIN_FALLBACK_DECK_SPECS', () => {
    const driverLines = readFileSync(join(ROOT, 'e2e/helpers/ai-ui-driver.ts'), 'utf8').split(/\r?\n/).length
    expect(driverLines).toBeLessThan(550)
    expect(typeof runUiSelfPlayGame).toBe('function')
    expect(typeof executeActionViaUi).toBe('function')
    expect(typeof tapManaViaUi).toBe('function')
    expect(MANDATORY_UI_KINDS.has('pass-priority')).toBe(true)
    expect(typeof attachNativeDialogHandler).toBe('function')
    expect(typeof handleAutoTapDialogIfOpen).toBe('function')
    expect(typeof completeCastDialogIfOpen).toBe('function')
    expect(typeof executeKeywordChoiceViaUi).toBe('function')

    // Deduplicated pre-build binaries live in scripts/run-e2e.mjs, not duplicated in scripts/ai-ui-selfplay.mjs
    expect(TSC_BIN).toContain('tsc')
    expect(VITE_BIN).toContain('vite')
    expect(PLAYWRIGHT_BIN).toContain('cli.js')
    expect(ensureFrontendBuilt({ skipBuild: true })).toBe(0)
    const selfPlaySrc = readFileSync(join(ROOT, 'scripts/ai-ui-selfplay.mjs'), 'utf8')
    expect(selfPlaySrc).toContain('./run-e2e.mjs')
    expect(selfPlaySrc).not.toContain('VITE_BIN')
    expect(parseSelfPlayArgs(['--games', '3', '--players', '4', '--skip-build'])).toMatchObject({
      games: 3,
      players: 4,
      skipBuild: true,
    })

    // e2e/ai-ui-selfplay.spec.ts imports BUILTIN_FALLBACK_DECK_SPECS from server/ai/deck-loader.mjs
    const specSrc = readFileSync(join(ROOT, 'e2e/ai-ui-selfplay.spec.ts'), 'utf8')
    expect(specSrc).toContain('BUILTIN_FALLBACK_DECK_SPECS')
    expect(specSrc).not.toContain('BASELINE_GREEN')
  })

  it('hashes all seats in stateFingerprint including Seat 2-4 pendingRulesChoice.procedureId, rotation, counters, and attachments', () => {
    const baseTurnState = {
      turnNumber: 3,
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'precombatMain',
      stack: [],
      attackers: [],
      blockers: [],
    }
    const makeBridgeView = (viewerSeatId: number, seat2Choice: any = null, permOverrides: any = {}): SeatBridgeState => ({
      seatId: viewerSeatId,
      turnState: baseTurnState,
      lastNotice: '',
      lastNoticeState: '',
      seats: [
        {
          id: 1,
          occupied: true,
          lifeTotal: 40,
          handCount: 5,
          deckCount: 80,
          manaCounters: { green: 0 },
          battlefieldCards: [
            {
              id: 'elf-1',
              rotation: 0,
              attachedToCardId: null,
              counters: {},
              plusOneCounters: 0,
              ...permOverrides,
            },
          ],
          graveyardCards: [],
          exileCards: [],
        },
        {
          id: 2,
          occupied: true,
          lifeTotal: 40,
          handCount: 6,
          deckCount: 79,
          manaCounters: { red: 0 },
          // Redacted in Seat 1's view, visible in Seat 2's own view!
          pendingRulesChoice: viewerSeatId === 2 ? seat2Choice : null,
          battlefieldCards: [],
          graveyardCards: [],
          exileCards: [],
        },
      ],
    })

    const mapA = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null)],
      [2, makeBridgeView(2, { kind: 'effect-decision', procedureId: 'proc-1', decision: { type: 'chooseObjects', prompt: 'Pick A' } })],
    ])
    const mapB = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null)],
      [2, makeBridgeView(2, { kind: 'effect-decision', procedureId: 'proc-2', decision: { type: 'chooseObjects', prompt: 'Pick B' } })],
    ])
    // Seat 1's bridge view is identical, yet Seat 2's procedureId changed -> fingerprint MUST update!
    expect(stateFingerprint(mapA)).not.toBe(stateFingerprint(mapB))

    // Permanent rotation, counters, and attachedToCardId all update the fingerprint immediately
    const mapTapped = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null, { rotation: 90 })],
      [2, makeBridgeView(2, null, { rotation: 90 })],
    ])
    const mapUntapped = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null, { rotation: 0 })],
      [2, makeBridgeView(2, null, { rotation: 0 })],
    ])
    const mapCounter = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null, { counters: { charge: 1 } })],
      [2, makeBridgeView(2, null, { counters: { charge: 1 } })],
    ])
    const mapAttached = new Map<number, SeatBridgeState | null>([
      [1, makeBridgeView(1, null, { attachedToCardId: 'host-9' })],
      [2, makeBridgeView(2, null, { attachedToCardId: 'host-9' })],
    ])

    expect(stateFingerprint(mapUntapped)).not.toBe(stateFingerprint(mapTapped))
    expect(stateFingerprint(mapUntapped)).not.toBe(stateFingerprint(mapCounter))
    expect(stateFingerprint(mapUntapped)).not.toBe(stateFingerprint(mapAttached))
  })
})

describe('Wave 3A: Cross-Track Tiny-File Merges & Support Consolidations', () => {
  it('deletes all 12 retired tiny server files and 5 retired tests/support micro-helpers', () => {
    const retiredPaths = [
      'server/rules-library/mulligan.mjs',
      'server/rules-state/random-events.mjs',
      'server/faces/face-transitions.mjs',
      'server/faces/modal-faces.mjs',
      'server/rules-casting/library-top-permissions.mjs',
      'server/rules-mana/mana-spent.mjs',
      'server/engine/combat-and-notes.mjs',
      'server/engine/enter-tapped.mjs',
      'server/engine/stack-target-filters.mjs',
      'server/engine/target-group-choice.mjs',
      'server/engine/activation-restrictions.mjs',
      'server/engine/mana-spend-programs.mjs',
      'tests/support/tf3-table.ts',
      'tests/support/proliferate.ts',
      'tests/support/target-group-sync.ts',
      'tests/support/rule-view.ts',
      'tests/support/authored-lookup.ts',
    ]
    for (const rel of retiredPaths) {
      expect(existsSync(join(ROOT, rel)), `${rel} should be deleted`).toBe(false)
    }

    // server/engine/land-entries.mjs must stay node:*-free
    const landEntriesSrc = readFileSync(join(ROOT, 'server/engine/land-entries.mjs'), 'utf8')
    expect(landEntriesSrc).not.toMatch(/from\s+['"]node:/)
  })

  it('preserves behavior across all merged server modules and consolidated test helpers', () => {
    // 1. mulligan & serumPowderMulligan in server/table/library-actions.mjs
    const seat: any = {
      id: 1,
      mainDeck: Array.from({ length: 6 }, (_, i) => ({ id: `d-${i}`, name: 'Island' })),
      handCards: [{ id: 'h-1', name: 'Forest' }],
      battlefieldCards: [],
    }
    expect(mulligan(seat, { mulliganWindowOpen: true }, () => 0.5)).toEqual({ ok: true })
    expect(seat.handCards).toHaveLength(7)
    expect(serumPowderMulligan(seat, () => ({ ok: true, drawnCount: 7 }), { mulliganWindowOpen: false }).ok).toBe(false)

    // 2. flipCoinForPlayer (dice.mjs) & targetsAreCrime (target-inference.mjs)
    const seats: any[] = [
      { id: 1, battlefieldCards: [{ id: 'c1', name: 'Bear' }], graveyardCards: [] },
      { id: 2, battlefieldCards: [{ id: 'c2', name: 'Goblin' }], graveyardCards: [{ id: 'g2', name: 'Bolt' }] },
    ]
    const ts: any = { ...createRulesRuntimeState(), turnNumber: 1, step: 'precombatMain', stack: [] }
    const flip = flipCoinForPlayer(seats, 1, ts)
    expect(typeof flip.won).toBe('boolean')
    expect(flip.flips).toHaveLength(1)
    expect(targetsAreCrime(seats, ts, 1, { seatIds: [2] })).toBe(true)
    expect(targetsAreCrime(seats, ts, 1, { cardIds: ['c1'] })).toBe(false)
    expect(targetsAreCrime(seats, ts, 1, { cardIds: ['g2'] })).toBe(true)

    // 3. flipPermanent, transformedFaceSpell, modal faces in server/faces/transform.mjs
    const mdfc: any = {
      id: 'mdfc-1',
      name: 'Front // Back',
      mana_cost: '{1}{W}',
      cmc: 2,
      type_line: 'Creature — Human',
      card_faces: [
        { name: 'Front', type_line: 'Creature — Human', mana_cost: '{1}{W}' },
        { name: 'Back', type_line: 'Artifact', mana_cost: '{2}{U}' },
      ],
    }
    expect(isModalPermanentBack(mdfc)).toBe(true)
    expect(modalBackCost(mdfc)).toEqual({ generic: 2, blue: 1 })
    const backCopy = modalBackView(mdfc)
    expect(backCopy.isTransformed).toBe(true)
    expect(backCopy.cmc).toBe(3)
    setModalBackFace(mdfc)
    setTransformed(mdfc, false)
    expect(mdfc.cmc).toBe(2)
    expect(flipPermanent(mdfc)).toBe(false)
    expect(transformedFaceSpell(mdfc, { castOptions: {} })).toEqual({ castOptions: {} })

    // 4. library-top-permissions in server/rules-casting/cast-permissions.mjs
    expect(matchingTopOfLibraryPlayPermissions(seats, ts, 1, null)).toEqual([])
    expect(hasStaticTopOfLibraryPlayPermission(seats, ts, 1, null)).toBe(false)
    useTopOfLibraryPlayPermission(ts, { oncePerTurn: true, sourceCardId: 'src-1', sourceExits: 0 })
    expect(ts.topOfLibraryPlayUses).toHaveLength(1)
    expect(getStaticLibraryTopView(seats, ts, { id: 1, mainDeck: [] })).toEqual({
      revealed: false,
      lookedAt: false,
      playable: false,
    })

    // 5. mana-spent in server/rules-mana/mana-restrictions.mjs
    const rec = manaSpentRecord({ white: 2, blue: 1, treasure: 1 })
    expect(rec).toEqual({ white: 2, blue: 1, treasure: 1 })
    expect(sanitizeManaSpent({ ...rec, desert: 1, bad: 9 })).toEqual({ white: 2, blue: 1, treasure: 1, desert: 1 })
    expect(manaSpentAmount(rec, 'total')).toBe(3)
    expect(manaSpentAmount(rec, 'colors')).toBe(2)
    const perm: any = { id: 'p1', battlefieldExits: 0 }
    const stackSpell: any = { kind: 'spell', castManaSpent: rec }
    rememberManaSpent(perm, stackSpell)
    expect(manaSpentOnSource({ kind: 'triggeredAbility' }, perm)).toEqual({ ...rec, exits: 0 })
    expect(wasCastAsAnEarlierObject({ ...perm, battlefieldExits: 1 })).toBe(true)
    const hist: any = {}
    recordProvenanceManaSpent(stackSpell, hist, [{ fromCave: true }, { fromDesert: true }])
    expect(hist.manaSpent).toEqual({ cave: 1, desert: 1 })

    // 6. combat-and-notes ops in OPERATION_REGISTRY & helpers in counter-helpers.mjs
    expect(OPERATION_REGISTRY.has('becomeBlocked')).toBe(true)
    expect(OPERATION_REGISTRY.has('addEntryCounters')).toBe(true)
    expect(OPERATION_REGISTRY.has('noteOnSource')).toBe(true)
    const ev = { type: 'counter-removed' }
    noteCounterRemover(ev, 2)
    expect(counterRemoverSeatId(ev)).toBe(2)
    expect(notedOnSource({ battlefieldExits: 0, notedValues: { exits: 0, values: ['Elf'] } })).toEqual(['Elf'])

    // 7. entersTappedByPlayerEffect & entersUntappedByStatic in server/engine/land-entries.mjs
    expect(entersTappedByPlayerEffect(seats, ts, seats[0].battlefieldCards[0], 1)).toBe(false)
    expect(entersUntappedByStatic(seats, ts, seats[0].battlefieldCards[0], new Set(), 1)).toBe(false)

    // 8. stack-target-filters in server/rules-triggers/match-spell.mjs
    expect(
      spellTargetsOnlyMatches(
        seats,
        ts,
        { sourceCardId: 'c1', controllerSeatId: 1, event: { spellTargetsOnly: 'source' } },
        { spellTargetCardIds: ['c1'] },
      ),
    ).toBe(true)
    expect(
      spellTargetsAnyMatches(
        seats,
        ts,
        { sourceCardId: 'c1', controllerSeatId: 1, event: { spellTargetsAny: 'source' } },
        { spellTargetCardIds: ['c1', 'c2'] },
      ),
    ).toBe(true)
    expect(targetingStackKindMatches(ts, { event: { targetingStackKind: 'activatedAbility' } }, {})).toBe(false)

    // 9. target-group-choice in server/engine/target-groups.mjs
    expect(namesNoTarget({})).toBe(true)
    expect(offersSpellOrPermanent([[{ cardId: 'targetCard' }]])).toBe(false)
    expect(typeof singleTargetGroup).toBe('function')
    expect(typeof nextSpellTargetGroup).toBe('function')
    expect(typeof offerDeclaredTargets).toBe('function')

    // 10. activation-restrictions in server/engine/activation-cost-helpers.mjs
    expect(activationRestrictionError({ perTurn: 1 })).toBeNull()
    const restrictedCard: any = { id: 'rc-1' }
    expect(activationRestrictionFailure(seats, ts, 1, restrictedCard, 0, { perTurn: 1 })).toBeNull()
    recordRestrictedActivation(restrictedCard, 0, ts, { perTurn: 1 })
    expect(activationRestrictionFailure(seats, ts, 1, restrictedCard, 0, { perTurn: 1 })).toMatch(/only 1 times/i)

    // 11. mana-spend-programs in server/engine/mana-ability-helpers.mjs
    expect(SPELL_PROGRAM).toBe('spellProgram')
    expect(SPELL_RIDER).toBe('spellRider')
    expect(spellProgramSpendEffectError({ type: SPELL_RIDER, where: {}, label: 'Haste', haste: 'untilEndOfTurn' })).toBeNull()
    expect(isSpendRider({ type: 'hasteSpellCreature' })).toBe(true)
    const riderSpell: any = {}
    applySpendRider(seats, ts, { effect: { type: 'hasteSpellCreature' } }, {}, riderSpell, { isCreatureSpell: true })
    expect(riderSpell.landManaGrantedHaste).toBe(true)
    expect(spellProgramInstructions(seats, ts, { type: 'other' }, {}, 1, 'c1')).toBeNull()
    const actToken = {}
    expect(manaActivation({ landManaProvenance: [] }, actToken)).toBe(1)
    expect(spendEffectKey({ sourceSeatId: 1, sourceCardId: 'c1', activation: 1, effect: { type: 'x' } })).toBe('1:c1:1:x')

    // 12. Consolidated test support helpers
    expect(typeof table).toBe('function')
    expect(typeof roomTable).toBe('function')
    expect(typeof siegeTable).toBe('function')
    expect(typeof answerProliferate).toBe('function')
    expect(typeof chooseTargetGroup).toBe('function')
    expect(typeof ruleDefinitionWithStatics).toBe('function')
    expect(typeof authoredByName).toBe('function')
    expect(typeof authoredByNames).toBe('function')
  })
})
