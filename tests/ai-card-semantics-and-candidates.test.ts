import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  analyzeAbilitySemantics,
  analyzeCardSemantics,
} from '../server/ai/card-semantics.mjs'
import { getCandidateActions } from '../server/ai/candidate-actions.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  clientCastOptions,
  clientCastTargets,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { getSupportedLandRulesMetadata } from '../server/view/land-ability-view.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

let catalog: Map<string, any>

beforeAll(async () => {
  catalog = await loadCommanderCardMap([
    'Wrath of God',
    'Cyclonic Rift',
    'Swords to Plowshares',
    'Counterspell',
    'Cultivate',
    'Sol Ring',
    'Divination',
    'Demonic Tutor',
    'Giant Growth',
    'Viscera Seer',
    'Burst Lightning',
    'Bonecrusher Giant // Stomp',
    'Torch the Tower',
    'Three Steps Ahead',
    'Mind Stone',
    'Arcane Signet',
    'Grizzly Bears',
  ])
})

function makeSeat(id: number, overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id,
    occupied: true,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    commanderCard: null,
    partnerCommanderCard: null,
    commanderCount: 0,
    partnerCount: 0,
    openingHandLockedIn: true,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, any> = {}) {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 3,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    landPlaysThisTurn: 1,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

function cloneCatalogCard(name: string, id: string, ownerSeatId = 1, extra: Record<string, any> = {}) {
  const base = catalog.get(name)
  if (!base) throw new Error(`Missing catalog card: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    rotation: 0,
    damageMarked: 0,
    enteredTurnNumber: 1,
    enteredBattlefieldTurnNumber: 1,
    ...extra,
  }
}

function attachHandView(card: any, seats: any[], turnState: any, seat: any) {
  const rulesSpell = getZoneSpellSummary(card, seats, turnState, seat, 'hand')
  const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
  return {
    ...card,
    ...(rulesSpell ? { rulesSpell } : {}),
    ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
  }
}

function attachBattlefieldView(card: any, seats: any[], turnState: any) {
  const landMeta = getSupportedLandRulesMetadata(card, turnState, 'battlefield', seats)
  const rulesKeywordAbilities = getCardKeywordAbilitySummary(card, seats, turnState)
  return {
    ...card,
    ...landMeta,
    ...(rulesKeywordAbilities ? { rulesKeywordAbilities } : {}),
  }
}

describe('AI Phase 2 Wave 1: Compiled Card-Script Semantics (card-semantics.mjs)', () => {
  it('classifies real compiled catalog cards across all primary strategic roles', () => {
    const wrath = analyzeCardSemantics(catalog.get('Wrath of God'))
    expect(wrath.hasCompiledScript).toBe(true)
    expect(wrath.isBoardWipe).toBe(true)
    expect(wrath.isSpotRemoval).toBe(false)
    expect(wrath.affectsOwnBoard).toBe(true)
    expect(wrath.polarity).toBe('hostile')
    expect(wrath.primaryRole).toBe('boardWipe')

    const rift = analyzeCardSemantics(catalog.get('Cyclonic Rift'))
    expect(rift.isSpotRemoval).toBe(true)
    expect(rift.isBoardWipe).toBe(true)
    expect(rift.affectsOpponentsOnly).toBe(true)

    const swords = analyzeCardSemantics(catalog.get('Swords to Plowshares'))
    expect(swords.isSpotRemoval).toBe(true)
    expect(swords.isBoardWipe).toBe(false)
    expect(swords.polarity).toBe('hostile')
    expect(swords.primaryRole).toBe('spotRemoval')

    const counter = analyzeCardSemantics(catalog.get('Counterspell'))
    expect(counter.isCounterspell).toBe(true)
    expect(counter.polarity).toBe('hostile')
    expect(counter.primaryRole).toBe('counterspell')

    const cultivate = analyzeCardSemantics(catalog.get('Cultivate'))
    expect(cultivate.isRamp).toBe(true)
    expect(cultivate.isTutor).toBe(false)
    expect(cultivate.polarity).toBe('beneficial')
    expect(cultivate.primaryRole).toBe('ramp')

    const solRing = analyzeCardSemantics(catalog.get('Sol Ring'))
    expect(solRing.isRamp).toBe(true)
    expect(solRing.polarity).toBe('beneficial')

    const divination = analyzeCardSemantics(catalog.get('Divination'))
    expect(divination.isCardDraw).toBe(true)
    expect(divination.polarity).toBe('beneficial')
    expect(divination.primaryRole).toBe('cardDraw')

    const tutor = analyzeCardSemantics(catalog.get('Demonic Tutor'))
    expect(tutor.isTutor).toBe(true)
    expect(tutor.isRamp).toBe(false)
    expect(tutor.polarity).toBe('beneficial')
    expect(tutor.primaryRole).toBe('tutor')

    const growth = analyzeCardSemantics(catalog.get('Giant Growth'))
    expect(growth.isCombatTrick).toBe(true)
    expect(growth.polarity).toBe('beneficial')
    expect(growth.primaryRole).toBe('combatTrick')

    const seer = analyzeCardSemantics(catalog.get('Viscera Seer'))
    expect(seer.isSacOutlet).toBe(true)
    expect(seer.roles).toContain('sacOutlet')
  })

  it('resolves name-only card lookups and falls back gracefully for synthetic mock cards', () => {
    const nameOnlyWrath = analyzeCardSemantics({ name: 'Wrath of God', type_line: 'Sorcery' })
    expect(nameOnlyWrath.hasCompiledScript).toBe(true)
    expect(nameOnlyWrath.isBoardWipe).toBe(true)

    const syntheticRemoval = analyzeCardSemantics({
      name: 'Synthetic Obliteration',
      type_line: 'Instant',
      oracle_text: 'Exile target creature.',
      rulesSpell: { speed: 'instant', targetKind: 'creature' },
    })
    expect(syntheticRemoval.hasCompiledScript).toBe(false)
    expect(syntheticRemoval.isSpotRemoval).toBe(true)
    expect(syntheticRemoval.polarity).toBe('hostile')

    const syntheticPump = analyzeCardSemantics({
      name: 'Synthetic Might',
      type_line: 'Instant',
      oracle_text: 'Target creature gets +4/+4 until end of turn.',
      rulesSpell: { speed: 'instant', targetKind: 'creature' },
    })
    expect(syntheticPump.isCombatTrick).toBe(true)
    expect(syntheticPump.polarity).toBe('beneficial')

    const abSem = analyzeAbilitySemantics(
      { name: 'Synthetic Relic', type_line: 'Artifact' },
      { sacrificeSource: true, label: 'Draw two cards.' },
    )
    expect(abSem.isCardDraw).toBe(true)
    expect(abSem.sacrificesSource).toBe(true)
  })
})

describe('AI Phase 2 Wave 1: Candidate Expansion (Targets, Modes, Alternate/Optional/X Costs, Abilities)', () => {
  it('keeps 1-candidate-per-spell by default and fans out bounded multi-target variants when expandCandidates is true', () => {
    const turnState = makeTurnState()
    const seat1 = makeSeat(1, {
      manaCounters: { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      battlefieldCards: [
        { id: 'own-c1', name: 'Own Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    const seat2 = makeSeat(2, {
      battlefieldCards: [
        { id: 'opp-dragon', name: 'Shivan Dragon', type_line: 'Creature — Dragon', power: '5', toughness: '5', keywords: ['Flying'], rotation: 0 },
        { id: 'opp-giant', name: 'Hill Giant', type_line: 'Creature — Giant', power: '3', toughness: '3', rotation: 0 },
        { id: 'opp-goblin', name: 'Goblin', type_line: 'Creature — Goblin', power: '1', toughness: '1', rotation: 0 },
      ],
    })
    const seats = [seat1, seat2]
    const swords = attachHandView(cloneCatalogCard('Swords to Plowshares', 'stp-1', 1), seats, turnState, seat1)
    seat1.handCards = [swords]

    const legacyCandidates = getCandidateActions(seats, turnState, 1, { seed: 1 })
    const legacyCasts = legacyCandidates.filter((a) => a.kind === 'cast-spell')
    expect(legacyCasts).toHaveLength(1)
    expect(legacyCasts[0].actionKey).toBe('cast:hand:stp-1')
    expect(legacyCasts[0].payload.targetCardId).toBe('opp-dragon')

    const expandedCandidates = getCandidateActions(seats, turnState, 1, { seed: 1, expandCandidates: true, maxVariantsPerSpell: 3 })
    const expandedCasts = expandedCandidates.filter((a) => a.kind === 'cast-spell')
    expect(expandedCasts.length).toBe(3)
    const targetIds = expandedCasts.map((a) => a.payload.targetCardId)
    expect(targetIds).toEqual(['opp-dragon', 'opp-giant', 'opp-goblin'])
    expect(new Set(expandedCasts.map((a) => a.actionKey)).size).toBe(3)
  })

  it('enumerates modal Spree combinations, {X} breakpoints, MDFC back-face spells, and face-down casts', () => {
    const turnState = makeTurnState({
      stack: [
        { id: 'stk-opp-1', kind: 'spell', controllerSeatId: 2, label: 'Opponent Spell' },
      ],
    })
    const seat1 = makeSeat(1, {
      manaCounters: { white: 0, blue: 4, black: 0, red: 6, green: 0, colorless: 0 },
      handCards: [],
      battlefieldCards: [
        cloneCatalogCard('Grizzly Bears', 'own-bear', 1),
      ],
    })
    const seat2 = makeSeat(2)
    const seats = [seat1, seat2]

    const spreeCard = attachHandView(cloneCatalogCard('Three Steps Ahead', 'spree-1', 1), seats, turnState, seat1)
    const xSpell = {
      id: 'x-fireball',
      name: 'Synthetic Blaze',
      type_line: 'Sorcery',
      mana_cost: '{X}{R}',
      oracle_text: 'Synthetic Blaze deals X damage to any target.',
      rulesSpell: { speed: 'sorcery', variableManaCost: true, targetKind: 'player' },
    }
    const mdfcSpell = {
      id: 'mdfc-spell-1',
      name: 'Front Hero // Back Monument',
      type_line: 'Creature — Human // Artifact',
      mana_cost: '{2}{R}',
      card_faces: [
        { name: 'Front Hero', type_line: 'Creature — Human', mana_cost: '{2}{R}' },
        { name: 'Back Monument', type_line: 'Artifact', mana_cost: '{1}{U}' },
      ],
      rulesSpell: {
        speed: 'sorcery',
        modalBackFace: { name: 'Back Monument', manaCostText: '{1}{U}', speed: 'sorcery' },
      },
    }
    const morphCreature = {
      id: 'morph-1',
      name: 'Synthetic Stalker',
      type_line: 'Creature — Beast',
      mana_cost: '{4}{R}{R}',
      keywords: ['Morph'],
      rulesSpell: { speed: 'sorcery', morphCost: { generic: 3, red: 1 } },
    }

    // Stack must be empty for sorcery-speed casts; test Spree on stack first, then sorcery casts on empty stack
    seat1.handCards = [spreeCard]
    const stackCandidates = getCandidateActions(seats, turnState, 1, { expandCandidates: true })
    const spreeCasts = stackCandidates.filter((a) => a.cardId === 'spree-1')
    expect(spreeCasts.length).toBeGreaterThanOrEqual(2)
    expect(spreeCasts.some((a) => a.payload.modeIndexes?.includes(0))).toBe(true)
    expect(spreeCasts.some((a) => a.payload.modeIndexes?.includes(2))).toBe(true)

    const mainEmptyTurn = makeTurnState({ stack: [] })
    seat1.handCards = [xSpell, mdfcSpell, morphCreature]
    const mainCandidates = getCandidateActions(seats, mainEmptyTurn, 1, { expandCandidates: true })

    const xVariants = mainCandidates.filter((a) => a.cardId === 'x-fireball')
    const xValues = xVariants.map((a) => a.payload.xValue)
    expect(xValues.length).toBeGreaterThanOrEqual(2)
    expect(Math.max(...xValues)).toBe(9)
    expect(Math.min(...xValues)).toBe(4)

    expect(mainCandidates.some((a) => a.cardId === 'mdfc-spell-1' && a.payload.modalBackFace === true)).toBe(true)
    expect(mainCandidates.some((a) => a.cardId === 'morph-1' && a.payload.morph === true)).toBe(true)
  })

  it('verifies server execution compatibility for Kicker, Adventure, Bargain, Clue/Mind Stone sacrifice, Viscera Seer, and Crew', () => {
    const turnState = makeTurnState({ turnNumber: 4 })
    const treasureToken = {
      id: 'tok-treasure',
      name: 'Treasure',
      type_line: 'Token Artifact — Treasure',
      isToken: true,
      ownerSeatId: 1,
      rotation: 0,
      enteredTurnNumber: 2,
    }
    const clueToken = attachBattlefieldView({
      id: 'tok-clue',
      name: 'Clue',
      type_line: 'Token Artifact — Clue',
      oracle_text: '{2}, Sacrifice this token: Draw a card.',
      isToken: true,
      ownerSeatId: 1,
      rotation: 0,
      enteredTurnNumber: 2,
    }, [], turnState)
    const vehicle = {
      id: 'veh-1',
      name: 'Test Skiff',
      type_line: 'Artifact — Vehicle',
      oracle_text: 'Crew 2',
      power: '3',
      toughness: '3',
      keywords: ['Crew'],
      keywordValues: { Crew: 2 },
      ownerSeatId: 1,
      rotation: 0,
      enteredTurnNumber: 2,
      rulesKeywordAbilities: {
        crew: { keyword: 'Crew', sourceZone: 'battlefield', amount: 2, manaCost: {} },
      },
    }

    const seat1 = makeSeat(1, {
      commanderCard: { id: 'cmd-1', name: 'Grixis Boss', mana_cost: '{U}{B}{R}', color_identity: ['U', 'B', 'R'] },
      manaCounters: { white: 0, blue: 2, black: 2, red: 6, green: 0, colorless: 4 },
      mainDeck: [cloneCatalogCard('Grizzly Bears', 'lib-1', 1)],
    })
    const seat2 = makeSeat(2, {
      battlefieldCards: [
        cloneCatalogCard('Grizzly Bears', 'opp-bear-1', 2),
      ],
    })
    const seats = [seat1, seat2]

    const seer = attachBattlefieldView(cloneCatalogCard('Viscera Seer', 'seer-1', 1), seats, turnState)
    const mindStone = attachBattlefieldView(cloneCatalogCard('Mind Stone', 'mstone-1', 1), seats, turnState)
    const signet = attachBattlefieldView(cloneCatalogCard('Arcane Signet', 'signet-1', 1), seats, turnState)
    const crewBear = attachBattlefieldView(cloneCatalogCard('Grizzly Bears', 'crew-bear-1', 1), seats, turnState)
    const sacFodderToken = {
      id: 'tok-goblin',
      name: 'Goblin',
      type_line: 'Token Creature — Goblin',
      power: '1',
      toughness: '1',
      isToken: true,
      ownerSeatId: 1,
      rotation: 0,
      enteredTurnNumber: 2,
    }

    seat1.battlefieldCards = [seer, mindStone, signet, crewBear, sacFodderToken, treasureToken, clueToken, vehicle]

    const burst = attachHandView(cloneCatalogCard('Burst Lightning', 'burst-1', 1), seats, turnState, seat1)
    const giant = attachHandView(cloneCatalogCard('Bonecrusher Giant // Stomp', 'giant-1', 1), seats, turnState, seat1)
    const torch = attachHandView(cloneCatalogCard('Torch the Tower', 'torch-1', 1), seats, turnState, seat1)
    seat1.handCards = [burst, giant, torch]

    const candidates = getCandidateActions(seats, turnState, 1, { expandCandidates: true })

    // 1. Kicked Burst Lightning -> real castSpell
    const kickedBurst = candidates.find((a) => a.cardId === 'burst-1' && a.payload.kicker === true)
    expect(kickedBurst).toBeDefined()
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const def = getCardSpellDefinition(burst)
      const res = castSpell(
        simSeats,
        simTurn,
        1,
        kickedBurst!.payload.cardId,
        def,
        clientCastTargets(kickedBurst!.payload),
        getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(kickedBurst!.payload), sourceZone: kickedBurst!.payload.sourceZone ?? 'hand' },
      )
      expect(res.ok, res.error).toBe(true)
    }

    // 2. Adventure Stomp (`Bonecrusher Giant // Stomp`, `adventureFaceIndex: 1`) -> real castSpell
    const advStomp = candidates.find((a) => a.cardId === 'giant-1' && a.payload.adventureFaceIndex === 1)
    expect(advStomp).toBeDefined()
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const advDef = getCardAdventureSpellDefinition(giant, 1)
      const res = castSpell(
        simSeats,
        simTurn,
        1,
        advStomp!.payload.cardId,
        advDef,
        clientCastTargets(advStomp!.payload),
        getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(advStomp!.payload), sourceZone: 'hand', adventureFaceIndex: 1 },
      )
      expect(res.ok, res.error).toBe(true)
    }

    // 3. Bargain Torch the Tower (`bargainSacrificeCardId`) -> real castSpell
    const bargainedTorch = candidates.find((a) => a.cardId === 'torch-1' && typeof a.payload.bargainSacrificeCardId === 'string')
    expect(bargainedTorch).toBeDefined()
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const def = getCardSpellDefinition(torch)
      const res = castSpell(
        simSeats,
        simTurn,
        1,
        bargainedTorch!.payload.cardId,
        def,
        clientCastTargets(bargainedTorch!.payload),
        getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(bargainedTorch!.payload), sourceZone: 'hand' },
      )
      expect(res.ok, res.error).toBe(true)
    }

    // 4. Viscera Seer (`additionalPermanentCostCardIds`) & Mind Stone (`sacrificeSource`) & Arcane Signet (`manaChoice`) -> real activateLandAbility
    const seerAct = candidates.find((a) => a.cardId === 'seer-1' && a.event === 'activate-land-ability')
    expect(seerAct).toBeDefined()
    expect(seerAct!.payload.additionalPermanentCostCardIds).toEqual(['tok-goblin'])
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const p = seerAct!.payload
      const res = activateLandAbility(
        simSeats, simTurn, 1, p.cardId, p.abilityIndex, p.targetCardId, p.xValue, p.targetSeatId,
        p.discardCardId, p.graveyardCardId, p.sacrificeCreatureCardId, p.sacrificeLandCardId,
        p.graveyardCostCardIds, p.additionalPermanentCostCardIds, p.secondTargetCardId, p.targetStackObjectId,
        p.manaColor, p.manaColors, p.hybridManaPayments, p.targetCardIds, p.selectedTargetSeatIds,
        p.damageTargetSeatId, p.discardCardIds, p.chosenCardName, p.chosenDamageSourceCardId,
        p.secondTargetCounterRemovals, p.modeChoiceId, p.targetDivisions, p.costPayments,
        p.sourceCounterRemovals, p.targetGroups, p.askTargetGroups,
      )
      expect(res.ok, res.error).toBe(true)
    }

    const mindStoneDraw = candidates.find((a) => a.cardId === 'mstone-1' && a.event === 'activate-land-ability' && a.semantics?.isCardDraw)
    expect(mindStoneDraw).toBeDefined()
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const p = mindStoneDraw!.payload
      const res = activateLandAbility(
        simSeats, simTurn, 1, p.cardId, p.abilityIndex, p.targetCardId, p.xValue, p.targetSeatId,
        p.discardCardId, p.graveyardCardId, p.sacrificeCreatureCardId, p.sacrificeLandCardId,
        p.graveyardCostCardIds, p.additionalPermanentCostCardIds, p.secondTargetCardId, p.targetStackObjectId,
        p.manaColor, p.manaColors, p.hybridManaPayments, p.targetCardIds, p.selectedTargetSeatIds,
        p.damageTargetSeatId, p.discardCardIds, p.chosenCardName, p.chosenDamageSourceCardId,
        p.secondTargetCounterRemovals, p.modeChoiceId, p.targetDivisions, p.costPayments,
        p.sourceCounterRemovals, p.targetGroups, p.askTargetGroups,
      )
      expect(res.ok, res.error).toBe(true)
    }

    const signetAct = candidates.find((a) => a.cardId === 'signet-1' && a.event === 'activate-land-ability')
    expect(signetAct).toBeDefined()
    expect(['blue', 'black', 'red']).toContain(signetAct!.payload.manaColor)

    // 5. Clue token sacrifice & Vehicle Crew -> real activateKeywordAbility
    const clueAct = candidates.find((a) => a.cardId === 'tok-clue' && a.event === 'activate-keyword-ability')
    expect(clueAct).toBeDefined()
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const p = clueAct!.payload
      const res = activateKeywordAbility(
        simSeats, simTurn, 1, p.cardId, p.abilityName, p.targetCardId, getBattlefieldTriggeredAbilities,
        p.crewCardIds, p.exhaustAbilityIndex, p.costCardIds, p.discardCardId, p.specializeColor,
        p.keywordCostIndex, p.equipCounterType, p.exhaustXValue, p.targetSeatId, p.targetSeatIds,
        p.targetGroups, p.askTargetGroups === true,
      )
      expect(res.ok, res.error).toBe(true)
    }

    const crewAct = candidates.find((a) => a.cardId === 'veh-1' && a.payload.abilityName === 'crew')
    expect(crewAct).toBeDefined()
    expect(crewAct!.payload.crewCardIds).toEqual(['crew-bear-1'])
    {
      const simSeats = structuredClone(seats)
      const simTurn = structuredClone(turnState)
      const p = crewAct!.payload
      const res = activateKeywordAbility(
        simSeats, simTurn, 1, p.cardId, p.abilityName, p.targetCardId, getBattlefieldTriggeredAbilities,
        p.crewCardIds, p.exhaustAbilityIndex, p.costCardIds, p.discardCardId, p.specializeColor,
        p.keywordCostIndex, p.equipCounterType, p.exhaustXValue, p.targetSeatId, p.targetSeatIds,
        p.targetGroups, p.askTargetGroups === true,
      )
      expect(res.ok, res.error).toBe(true)
    }
  })

  it('ranks unequipped high-value creatures for Equip fan-out and turns face-down permanents face up', () => {
    const turnState = makeTurnState({ turnNumber: 4 })
    const seat1 = makeSeat(1, {
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 },
      battlefieldCards: [
        {
          id: 'eq-sword',
          name: 'Test Greatsword',
          type_line: 'Artifact — Equipment',
          rotation: 0,
          rulesKeywordAbilities: {
            equip: { keyword: 'Equip', sourceZone: 'battlefield', sorcerySpeed: true, manaCost: { generic: 2 } },
          },
        },
        {
          id: 'other-eq',
          name: 'Dagger',
          type_line: 'Artifact — Equipment',
          attachedToCardId: 'c-already-equipped',
          rotation: 0,
        },
        {
          id: 'c-already-equipped',
          name: 'Equipped Knight',
          type_line: 'Creature — Human Knight',
          power: '3',
          toughness: '3',
          rotation: 0,
        },
        {
          id: 'c-unequipped-best',
          name: 'Serra Angel',
          type_line: 'Creature — Angel',
          power: '4',
          toughness: '4',
          keywords: ['Flying', 'Vigilance'],
          rotation: 0,
        },
        {
          id: 'c-small',
          name: 'Squire',
          type_line: 'Creature — Human',
          power: '1',
          toughness: '2',
          rotation: 0,
        },
        {
          id: 'fd-disguise',
          name: 'Hidden Agent',
          type_line: 'Creature — Detective',
          isFlipped: true,
          isDisguisedFaceDown: true,
          keywords: ['Disguise'],
          rotation: 0,
          rulesKeywordAbilities: {
            disguise: { keyword: 'Disguise', sourceZone: 'battlefield', manaCost: { generic: 2 } },
          },
        },
      ],
    })
    const seats = [seat1, makeSeat(2)]

    const defaultActions = getCandidateActions(seats, turnState, 1, { expandCandidates: false })
    const defaultEquip = defaultActions.filter((a) => a.cardId === 'eq-sword')
    expect(defaultEquip).toHaveLength(1)
    expect(defaultEquip[0].payload.targetCardId).toBe('c-unequipped-best')

    const expandedActions = getCandidateActions(seats, turnState, 1, { expandCandidates: true })
    const expandedEquip = expandedActions.filter((a) => a.cardId === 'eq-sword')
    expect(expandedEquip).toHaveLength(3)
    expect(expandedEquip[0].payload.targetCardId).toBe('c-unequipped-best')
    expect(new Set(expandedEquip.map((a) => a.actionKey)).size).toBe(3)

    const flipUp = expandedActions.find((a) => a.cardId === 'fd-disguise' && a.payload.abilityName === 'disguise')
    expect(flipUp).toBeDefined()
  })
})
