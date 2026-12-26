import { beforeAll, describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  discardCirclingVultures,
  paySearchLockExemption,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  doesOrbOfDreamsApply,
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { grantPerSeatShroudBypass } from '../server/engine/domains/combat-statics.mjs'
import { destroyPermanentProgram } from '../server/engine/common-programs.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap([
    'Island',
    'Mountain',
    'Forest',
    'Swamp',
    'Grizzly Bears',
    'Lightning Strike',
    'Trinisphere',
    'Battlefield Thaumaturge',
    'Murderous Cut',
    'Jubilant Skybonder',
    'Storm Crow',
    'Varolz, the Scar-Striped',
    'Circling Vultures',
    'Falkenrath Gorger',
    'Fiery Temper',
    'Flame Jab',
    "Lion's Eye Diamond",
    'Enhanced Surveillance',
    'Orb of Dreams',
    'Soul Warden',
    'Leonin Arbiter',
  ])
})

function makeTable() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({
    ...structuredClone(cards.get(name)),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    x: 0,
    y: 0,
    enteredTurnNumber: 0,
  })
  const seats: any[] = [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    occupied: true,
    isEliminated: false,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    mainDeck: [1, 2].map((idx) => copy('Island', `deck-${id}-${idx}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
  const state: any = {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 2,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
  }
  const put = (
    seatId: number,
    name: string,
    id: string,
    zone: 'battlefieldCards' | 'handCards' | 'graveyardCards' | 'exileCards' = 'battlefieldCards',
    extra: Record<string, unknown> = {},
  ) => {
    const card = Object.assign(copy(name, id, seatId), extra)
    seats[seatId - 1][zone].push(card)
    return card
  }
  return { seats, state, copy, put }
}

describe('Wave 2C-2: Casting, Stack, Card-Rules, Resolution & Triggers Bug Fixes', () => {
  it('passes extraSubstitutions (colorlessAsAnyColor) as arg 7 to getManaPayment in getConvokePayment', () => {
    const { seats, state, put } = makeTable()
    const exiledBears = put(1, 'Grizzly Bears', 'exiled-bears', 'exileCards', {
      landImpulsePermission: {
        kind: 'play',
        controllerSeatId: 1,
        colorlessAsAnyColor: true,
      },
    })
    seats[0].manaCounters.colorless = 2

    const res: any = castSpell(
      seats,
      state,
      1,
      exiledBears.id,
      getCardSpellDefinition(exiledBears),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'landImpulse' },
    )
    expect(res.ok, res.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(state.stack).toHaveLength(1)
  })

  it('applies Battlefield Thaumaturge reductions before Trinisphere {3} floor (CR 601.2f)', () => {
    const { seats, state, put } = makeTable()
    put(1, 'Battlefield Thaumaturge', 'thaumaturge', 'battlefieldCards')
    put(2, 'Trinisphere', 'trinisphere', 'battlefieldCards')
    const target = put(2, 'Grizzly Bears', 'opp-bears', 'battlefieldCards')
    const strike = put(1, 'Lightning Strike', 'lightning-strike', 'handCards')
    refreshBattlefieldRuleEffects(seats, state)

    // Lightning Strike ({1}{R}) targeting 1 creature is reduced by Thaumaturge to {R},
    // then Trinisphere raises total mana cost to {2}{R} (3 mana minimum).
    seats[0].manaCounters.red = 1
    const tooCheap: any = castSpell(
      seats,
      state,
      1,
      strike.id,
      getCardSpellDefinition(strike),
      { targetCardId: target.id },
      getBattlefieldTriggeredAbilities,
    )
    expect(tooCheap.ok).toBe(false)

    seats[0].manaCounters.colorless = 2
    const paidFloor: any = castSpell(
      seats,
      state,
      1,
      strike.id,
      getCardSpellDefinition(strike),
      { targetCardId: target.id },
      getBattlefieldTriggeredAbilities,
    )
    expect(paidFloor.ok, paidFloor.error).toBe(true)
    expect(seats[0].manaCounters.red).toBe(0)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('applies Jubilant Skybonder target tax before Delve so Delve can pay generic taxes (CR 601.2f/h)', () => {
    const { seats, state, put } = makeTable()
    put(2, 'Jubilant Skybonder', 'skybonder', 'battlefieldCards')
    const flyer = put(2, 'Storm Crow', 'opp-flyer', 'battlefieldCards')
    const cut = put(1, 'Murderous Cut', 'murderous-cut', 'handCards')
    const gyIds = [1, 2, 3, 4, 5, 6].map((i) => put(1, 'Island', `gy-${i}`, 'graveyardCards').id)
    refreshBattlefieldRuleEffects(seats, state)

    // Murderous Cut ({4}{B}) + Jubilant Skybonder (+{2}) = {6}{B}.
    // All 6 generic mana can be paid by exiling 6 cards via Delve, leaving only {B}.
    seats[0].manaCounters.black = 1
    const res: any = castSpell(
      seats,
      state,
      1,
      cut.id,
      getCardSpellDefinition(cut),
      { targetCardId: flyer.id },
      getBattlefieldTriggeredAbilities,
      { delveCardIds: gyIds },
    )
    expect(res.ok, res.error).toBe(true)
    expect(seats[0].manaCounters.black).toBe(0)
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('delegates legacy targetKind === "land" to isLegalTarget (includeNoncreature hexproof ignore & shroud bypass) and validates traits.pawprintBudget', () => {
    const { seats, state, put } = makeTable()
    const hexLand = put(2, 'Forest', 'hex-forest', 'battlefieldCards', { keywords: ['Hexproof'] })
    const shroudLand = put(2, 'Mountain', 'shroud-mtn', 'battlefieldCards', { keywords: ['Shroud'] })
    const landSpellA = put(1, 'Mountain', 'land-spell-a', 'handCards', {
      name: 'Synthetic Land Spell A',
      type_line: 'Sorcery',
      mana_cost: '{R}',
      cmc: 1,
    })
    const landSpellDef: any = {
      speed: 'sorcery',
      manaCost: { red: 1 },
      targetKind: 'land',
      instructions: [destroyPermanentProgram('targetCard')],
    }
    seats[0].manaCounters.red = 5

    // Without Shadowspear/Glaring Spotlight effect, opponent's Hexproof land is illegal.
    const blockedHex: any = castSpell(seats, state, 1, landSpellA.id, landSpellDef, { targetCardId: hexLand.id })
    expect(blockedHex.ok).toBe(false)

    // With includeNoncreature ignoreOpponentHexproofForTargeting continuous effect, Hexproof land is legal!
    state.continuousEffects.push({
      id: 'spotlight-hex-ignore',
      sourceCardId: 'spotlight',
      controllerSeatId: 1,
      layer: 6,
      duration: 'untilEndOfTurn',
      timestamp: 1,
      operation: { type: 'ignoreOpponentHexproofForTargeting', includeNoncreature: true },
    })
    const allowedHex: any = castSpell(seats, state, 1, landSpellA.id, landSpellDef, { targetCardId: hexLand.id })
    expect(allowedHex.ok, allowedHex.error).toBe(true)
    state.stack = []

    // Without shroud bypass, Shroud land is illegal; with per-seat shroud bypass, it is legal!
    const landSpellB = put(1, 'Mountain', 'land-spell-b', 'handCards', {
      name: 'Synthetic Land Spell B',
      type_line: 'Sorcery',
      mana_cost: '{R}',
      cmc: 1,
    })
    const blockedShroud: any = castSpell(seats, state, 1, landSpellB.id, landSpellDef, { targetCardId: shroudLand.id })
    expect(blockedShroud.ok).toBe(false)

    grantPerSeatShroudBypass(state, shroudLand.id, 0, 1)
    const allowedShroud: any = castSpell(seats, state, 1, landSpellB.id, landSpellDef, { targetCardId: shroudLand.id })
    expect(allowedShroud.ok, allowedShroud.error).toBe(true)
    state.stack = []

    // traits.pawprintBudget = 3 must reject mode selections totaling 4 pawprints in validatePawprintModes.
    const pawSpell = put(1, 'Mountain', 'paw-spell', 'handCards', {
      name: 'Synthetic Pawprint Spell',
      type_line: 'Sorcery',
      mana_cost: '{R}',
      cmc: 1,
    })
    const pawDef: any = {
      speed: 'sorcery',
      manaCost: { red: 1 },
      traits: { pawprintBudget: 3 },
      modes: [
        { label: '2P mode', pawprintCost: 2, instructions: [{ type: 'effectProgram', program: [] }] },
        { label: '3P mode', pawprintCost: 3, instructions: [{ type: 'effectProgram', program: [] }] },
      ],
      instructions: [],
    }
    const overBudget: any = castSpell(seats, state, 1, pawSpell.id, pawDef, {}, undefined, { modeIndexes: [0, 0] })
    expect(overBudget.ok).toBe(false)
    expect(overBudget.error).toMatch(/3/)
  })

  it('parses printedManaCost for Varolz granted Scavenge and forwards turnState to graveyardKeywordGrants', () => {
    const { seats, state, put } = makeTable()
    const varolz = put(1, 'Varolz, the Scar-Striped', 'varolz', 'battlefieldCards')
    const bears = put(1, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
    refreshBattlefieldRuleEffects(seats, state)

    const summary: any = getCardKeywordAbilitySummary(bears, seats, state)
    expect(summary?.scavenge).toBeDefined()
    expect(summary.scavenge.manaCost).toEqual({ generic: 1, green: 1 })
    expect(summary.scavenge.amount).toBe(2)

    // Verify turnState is forwarded to graveyardKeywordGrants: when Varolz loses all abilities in turnState, Scavenge is no longer granted.
    state.continuousEffects.push({
      id: 'varolz-lost-abilities',
      sourceCardId: 'humility-effect',
      controllerSeatId: 2,
      targetCardId: varolz.id,
      layer: 6,
      duration: 'untilEndOfTurn',
      timestamp: 10,
      operation: { type: 'removeAllAbilities' },
    })
    const suppressedSummary: any = getCardKeywordAbilitySummary(bears, seats, state)
    expect(suppressedSummary?.scavenge).toBeUndefined()
  })

  it('routes battlefield exileSource activation costs through exilePermanentForRules (owner exile CR 406.2 & token cease-to-exist CR 111.7)', () => {
    const { seats, state, put } = makeTable()
    // Stolen Enhanced Surveillance owned by seat 2 but controlled by seat 1.
    const stolenSurveillance = put(1, 'Enhanced Surveillance', 'stolen-surveillance', 'battlefieldCards', { ownerSeatId: 2 })
    const res: any = activateLandAbility(seats, state, 1, stolenSurveillance.id, 0)
    expect(res.ok, res.error).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].exileCards).toHaveLength(0)
    expect(seats[1].exileCards.map((c: any) => c.id)).toContain(stolenSurveillance.id)

    state.stack = []
    state.prioritySeatId = 1
    // Token copy of Enhanced Surveillance ceases to exist on exileSource cost (CR 111.7).
    const tokenSurveillance = put(1, 'Enhanced Surveillance', 'token-surveillance', 'battlefieldCards', { isToken: true })
    const tokenRes: any = activateLandAbility(seats, state, 1, tokenSurveillance.id, 0)
    expect(tokenRes.ok, tokenRes.error).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].exileCards).toHaveLength(0)
  })

  it('triggers Madness when discarding via discardHand activation cost, discardCirclingVultures, and Retrace', () => {
    // 1. Lion's Eye Diamond (discardHand: true mana ability) with Fiery Temper in hand resolves mana, exiles Fiery Temper, and queues a CR 702.35a Madness trigger.
    {
      const { seats, state, put } = makeTable()
      const led = put(1, "Lion's Eye Diamond", 'led', 'battlefieldCards')
      const temper = put(1, 'Fiery Temper', 'temper', 'handCards')
      const res: any = activateLandAbility(
        seats, state, 1, led.id, 0,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        'red',
      )
      expect(res.ok, res.error).toBe(true)
      expect(seats[0].manaCounters.red).toBe(3)
      expect(seats[0].exileCards.some((c: any) => c.id === temper.id)).toBe(true)
      expect(state.stack.some((s: any) => s.madnessTrigger === true && s.madnessCardId === temper.id)).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].pendingMadness?.card?.id).toBe(temper.id)
      expect(seats[0].graveyardCards.some((c: any) => c.id === temper.id)).toBe(false)
    }

    // 2. Circling Vultures special action when Falkenrath Gorger grants it Madness.
    {
      const { seats, state, put } = makeTable()
      put(1, 'Falkenrath Gorger', 'gorger', 'battlefieldCards')
      const vultures = put(1, 'Circling Vultures', 'vultures', 'handCards', {
        type_line: 'Creature — Bird Vampire',
      })
      refreshBattlefieldRuleEffects(seats, state)
      const res: any = discardCirclingVultures(seats, state, 1, vultures.id)
      expect(res.ok, res.error).toBe(true)
      expect(res.destination).toBe('exile')
      expect(seats[0].exileCards.some((c: any) => c.id === vultures.id)).toBe(true)
      expect(state.stack.some((s: any) => s.madnessTrigger === true && s.madnessCardId === vultures.id)).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].pendingMadness?.card?.id).toBe(vultures.id)
      expect(seats[0].graveyardCards).toHaveLength(0)
    }

    // 3. Retrace land discard (Flame Jab in graveyard discarding a Land card with Madness).
    {
      const { seats, state, put } = makeTable()
      const jab = put(1, 'Flame Jab', 'flame-jab', 'graveyardCards')
      const madnessLand = put(1, 'Mountain', 'madness-mtn', 'handCards', {
        keywords: ['Madness'],
        keywordCosts: { Madness: { red: 1 } },
      })
      seats[0].manaCounters.red = 1
      const res: any = castSpell(
        seats,
        state,
        1,
        jab.id,
        getCardSpellDefinition(jab),
        { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities,
        { sourceZone: 'retrace', discardCardId: madnessLand.id },
      )
      expect(res.ok, res.error).toBe(true)
      expect(seats[0].exileCards.some((c: any) => c.id === madnessLand.id)).toBe(true)
      expect(state.stack.at(-1)?.madnessTrigger).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].pendingMadness?.card?.id).toBe(madnessLand.id)
      expect(seats[0].graveyardCards.some((c: any) => c.id === madnessLand.id)).toBe(false)
    }
  })

  it('excludes Yedora, Cyberconversion, Cybership, and Ixidron face-down permanents from statics, battlefield triggers, and LTB look-back triggers', () => {
    for (const flag of [
      { isForestLandFaceDown: true },
      { isArtifactCreature55FaceDown: true },
      { isCybershipCybermanFaceDown: true },
      { faceDown: true },
    ]) {
      const { seats, state, put } = makeTable()
      put(1, 'Orb of Dreams', 'fd-orb', 'battlefieldCards', flag)
      expect(doesOrbOfDreamsApply(seats, 'entering-card')).toBe(false)

      const fdWarden = put(1, 'Soul Warden', 'fd-warden', 'battlefieldCards', flag)
      const entered = put(2, 'Grizzly Bears', 'new-bears', 'battlefieldCards')
      const enterEvents = [{
        type: 'permanent-entered',
        cardId: entered.id,
        seatId: 2,
        scryfallUri: entered.scryfall_uri ?? 'https://scryfall.com/card/test/1',
      }]
      const activeTriggers = getBattlefieldTriggeredAbilities(seats, enterEvents, state)
      expect(activeTriggers.some((t: any) => t.sourceCardId === fdWarden.id)).toBe(false)

      // LTB look-back trigger suppression when leaving face-down under any face-down flag.
      const ltbCount = queueTriggeredAbilities(
        seats,
        state,
        [{
          type: 'creature-died',
          cardId: fdWarden.id,
          seatId: 1,
          leftBattlefield: true,
          cardSnapshot: { ...fdWarden },
        }],
        [{
          sourceCardId: fdWarden.id,
          controllerSeatId: 1,
          label: 'Printed death trigger',
          event: { type: 'creature-died', cardId: 'sourceCard' },
          effect: [{ type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 1 }] }],
        }],
      )
      expect(ltbCount).toBe(0)
    }
  })

  it('preserves paySearchLockExemption export and behavior on server/rules-engine.mjs', () => {
    const { seats, state, put } = makeTable()
    const arbiter = put(2, 'Leonin Arbiter', 'arbiter', 'battlefieldCards')
    refreshBattlefieldRuleEffects(seats, state)
    seats[0].manaCounters.colorless = 2

    const res: any = paySearchLockExemption(seats, state, 1, arbiter.id)
    expect(res.ok, res.error).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })
})
