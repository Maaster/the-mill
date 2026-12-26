import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
} from '../server/rules-engine.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  declareAttacker,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { putFaceDownCardOntoBattlefield } from '../server/rules-permanents/zone-exit-and-lki.mjs'
import { getPendingRulesChoiceForSeat, getSeatPlayPermissionView } from '../server/view/visibility-rules.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { canBlockUnderRagingRiver, setRagingRiverCombat } from '../server/engine/domains/combat-and-damage-shields.mjs'
import { didSeatActDuringLastTurn } from '../server/engine/combat-restrictions.mjs'

const CARD_NAMES = [
  'Approach of the Second Sun',
  'Skirk Marauder',
  'Hunted Bonebrute',
  'Zoetic Cavern',
  'Lightning Bolt',
  'Lightning Storm',
  'Slippery Bogle',
  'Time Stop',
  'Grizzly Bears',
  'Fist of Suns',
  'Jodah, Archmage Eternal',
  'Progenitus',
  'Elder Deep-Fiend',
  "Sandman's Quicksand",
  'Ocelot Pride',
  "Secrets of the Golden City",
  "Yawgmoth's Will",
  'Hive Mind',
  'Pramikon, Sky Rampart',
  'Invasion of Zendikar // Awakened Skyclave',
  'Shadow of the Second Sun',
  'Arboria',
  'Faithless Looting',
  'Basking Rootwalla',
  'Fiery Temper',
  'Stifle',
  'The Stone Brain',
  'Dress Down',
  'Krosan Grip',
  'Ichor Slick',
  'Wheel of Fortune',
  'Forest',
  'Island',
  'Mountain',
]

let cards: Map<string, any>

function addSeat(game: any, id: number) {
  game.seats.push({
    ...structuredClone(game.seats[0]),
    id,
    name: `Seat ${id}`,
    resumeToken: `token-${id}`,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    commandZoneCards: [],
    lifeTotal: 20,
  })
}

function replaceState(game: any, next: any) {
  Object.keys(game.state).forEach((k) => delete game.state[k])
  Object.assign(game.state, next)
}

beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
})

describe('openProblems batch 2 rules & privacy fixes', () => {
  it('Approach of the Second Sun wins when cast a second time from hand on a later turn', () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 8; i++) {
      game.seats[0].mainDeck.push({ id: `d${i}`, name: 'Island', type_line: 'Basic Land — Island' })
    }
    expect(game.cast('Approach of the Second Sun').ok).toBe(true)
    game.drain()
    expect(game.state.gameOver).not.toBe(true)
    expect(game.seats[0].lifeTotal).toBe(27)

    // Advance across turn boundaries (Turn 1 -> Turn 2 -> Turn 3)
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    expect(game.cast('Approach of the Second Sun').ok).toBe(true)
    game.drain()
    expect(game.state.gameOver).toBe(true)
    expect(game.state.winnerSeatId).toBe(1)
  })

  it('face-down Morph/Disguise casts do not leak card name in spellCastNamesBySeatThisTurn and are nameless on battlefield', () => {
    const game = familyTable(cards) as any
    const skirk = game.put(1, 'Skirk Marauder', 'skirk-1', 'handCards')
    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      skirk.id,
      getCardSpellDefinition(skirk),
      {},
      getBattlefieldTriggeredAbilities,
      { morph: true },
    )
    expect(castRes.ok, castRes.error).toBe(true)
    expect(game.state.spellCastNamesBySeatThisTurn?.[1] ?? []).not.toContain('Skirk Marauder')
    game.drain()
    const perm = game.find('skirk-1')
    expect(perm).toBeTruthy()
    const chars = deriveCardCharacteristics(perm, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(chars.name).toBe('')
  })

  it('face-down Disguise permanent triggers Ward {2} when targeted by opponent without leaking its name', () => {
    const game = familyTable(cards) as any
    const brute = game.put(1, 'Hunted Bonebrute', 'brute-1', 'handCards')
    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      brute.id,
      getCardSpellDefinition(brute),
      {},
      getBattlefieldTriggeredAbilities,
      { disguise: true },
    )
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const perm = game.find('brute-1')
    expect(perm?.isDisguisedFaceDown).toBe(true)

    // Opponent casts Lightning Bolt targeting the face-down Disguise creature
    game.state.prioritySeatId = 2
    const boltRes = game.cast('Lightning Bolt', { targetCardId: 'brute-1' }, {}, 2)
    expect(boltRes.ok, boltRes.error).toBe(true)
    const wardTrigger = game.state.stack.find((s: any) => s.kind === 'triggeredAbility' && /ward/i.test(s.label ?? ''))
    expect(wardTrigger).toBeTruthy()
    expect(wardTrigger.label).not.toContain('Hunted Bonebrute')
  })

  it('manifested card with Morph (Zoetic Cavern) can be turned face up via its Morph cost (CR 701.34b)', () => {
    const game = familyTable(cards) as any
    const cavern = { ...structuredClone(cards.get('Zoetic Cavern')), id: 'cavern-1', ownerSeatId: 1 }
    putFaceDownCardOntoBattlefield(game.seats[0], cavern, 'manifest', game.state)
    expect(cavern.isManifestedFaceDown).toBe(true)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
    const res = activateKeywordAbility(game.seats, game.state, 1, 'cavern-1', 'morph', undefined, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(cavern.isFlipped).toBe(false)
    expect(cavern.isManifestedFaceDown).toBeUndefined()
  })

  it('Lightning Storm retargeting respects Hexproof (Slippery Bogle excluded)', () => {
    const game = familyTable(cards) as any
    game.put(2, 'Slippery Bogle', 'bogle-1')
    game.put(2, 'Grizzly Bears', 'bear-1')
    game.put(1, 'Mountain', 'mtn-discard', 'handCards')
    const castRes = game.cast('Lightning Storm', { targetSeatId: 2 })
    expect(castRes.ok, castRes.error).toBe(true)
    const stormStack = game.state.stack.find((s: any) => s.cardSnapshot?.name === 'Lightning Storm')
    expect(stormStack).toBeTruthy()
    const actRes = game.activate(stormStack.id, { costPayments: [{ cardIds: ['mtn-discard'] }] })
    expect(actRes.ok, actRes.error).toBe(true)
    game.resolve()
    const options = game.state.pendingKeywordChoice?.decision?.options ?? []
    const values = options.map((o: any) => o.value)
    expect(values).toContain('card:bear-1')
    expect(values).not.toContain('card:bogle-1')
  })

  it('End Turn effects (Time Stop) remove attacking creatures from combat (CR 721.1b)', () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')
    bear.enteredTurnNumber = 0
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    replaceState(game, advanceTurnWithCombat(game.seats, game.state))
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, 'bear-1', 2) as any).ok).toBe(true)
    expect(game.state.attackers.length).toBe(1)

    game.state.attackersFinalized = true
    expect(game.cast('Time Stop').ok).toBe(true)
    game.resolve()
    expect(game.state.attackers).toEqual([])
    expect(game.state.blockers).toEqual([])
  })

  it('Fist of Suns allows casting a Commander from the Command Zone for {W}{U}{B}{R}{G}', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Fist of Suns', 'fist')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const prog = { ...structuredClone(cards.get('Progenitus')), id: 'cmd-prog', ownerSeatId: 1 }
    game.seats[0].commanderCard = prog
    game.seats[0].commanderInCommandZone = true
    game.seats[0].commanderTaxCount = 0
    game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
    const res = castSpell(
      game.seats,
      game.state,
      1,
      prog.id,
      getCardSpellDefinition(prog),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'commander', fistOfSunsAlternativeCost: true },
    )
    expect(res.ok, res.error).toBe(true)
  })

  it('Emerge allows sacrificing a face-down creature for 0 generic reduction (CR 702.119 + 708.2)', () => {
    const game = familyTable(cards) as any
    const fd = { ...structuredClone(cards.get('Grizzly Bears')), id: 'fd-sac', ownerSeatId: 1 }
    putFaceDownCardOntoBattlefield(game.seats[0], fd, 'morph', game.state)
    const edf = game.put(1, 'Elder Deep-Fiend', 'edf', 'handCards')
    // Emerge {5}{U}{U}, sacrificing face-down creature (MV 0) -> costs {5}{U}{U}
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 5 }
    const res = castSpell(
      game.seats,
      game.state,
      1,
      edf.id,
      getCardSpellDefinition(edf),
      {},
      getBattlefieldTriggeredAbilities,
      { emergeSacrificeCardId: 'fd-sac' },
    )
    expect(res.ok, res.error).toBe(true)
    expect(game.find('fd-sac')).toBeFalsy()
  })

  it("Sandman's Quicksand only spares controller's creatures when its Mayhem cost was actually paid", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Grizzly Bears', 'my-bear')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    const sand = game.put(1, "Sandman's Quicksand", 'sand-1', 'graveyardCards')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 4 }
    // Cast Yawgmoth's Will so we can cast from graveyard without paying Mayhem
    expect(game.cast("Yawgmoth's Will").ok).toBe(true)
    game.drain()
    const castRes = castSpell(
      game.seats,
      game.state,
      1,
      sand.id,
      getCardSpellDefinition(sand),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'graveyardPermission' },
    )
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    expect(game.find('my-bear')).toBeFalsy()
    expect(game.find('opp-bear')).toBeFalsy()
  })

  it('Monarch deck-out on end-step draw passes the crown to the next player in turn order (CR 724.4)', () => {
    const game = familyTable(cards) as any
    addSeat(game, 3)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.monarchSeatId = 2
    game.state.step = 'postcombatMain'
    game.seats[1].mainDeck = [] // Seat 2 decks out on Monarch end-step draw!
    const res = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[1].isEliminated).toBe(true)
    // Next in turn order after Seat 2 is Seat 3 (NOT Seat 1!)
    expect(res.turnState.monarchSeatId).toBe(3)
  })

  it('Ocelot Pride checks hasCityBlessing (not typo hasCitysBlessing) and creates token copies', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Ocelot Pride', 'ocelot')
    game.seats[0].hasCityBlessing = true
    game.state.lifeGainedBySeatThisTurn = { 1: 1 }
    const tok = game.put(1, 'Grizzly Bears', 'cat-tok')
    tok.isToken = true
    tok.enteredTurnNumber = game.state.turnNumber
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain()
    const tokens = game.seats[0].battlefieldCards.filter((c: any) => c.isToken === true)
    expect(tokens.length).toBeGreaterThanOrEqual(2)
  })

  it('instant/sorcery Ascend ignores phased-out permanents (CR 702.26b)', () => {
    const game = familyTable(cards) as any
    for (let i = 0; i < 10; i++) {
      const f = game.put(1, 'Forest', `f${i}`)
      if (i === 9) f.isPhasedOut = true
      game.seats[0].mainDeck.push({ id: `lib${i}`, name: 'Island', type_line: 'Basic Land — Island' })
    }
    expect(game.cast('Secrets of the Golden City').ok).toBe(true)
    game.drain()
    expect(game.seats[0].hasCityBlessing).not.toBe(true)
  })

  it('withDecisionCardPreviews attaches card images to chooseName suggestions and name-valued chooseOption choices', () => {
    const game = familyTable(cards) as any
    const bear = game.put(2, 'Grizzly Bears', 'b1')
    bear.imageUrl = 'https://cards.scryfall.io/normal/front/b/e/bear.jpg'
    const pendingName = {
      chooserSeatId: 1,
      decision: {
        type: 'chooseName',
        chooserSeatId: 1,
        prompt: 'Choose a card name',
        nameKind: 'cardName',
        excludeLandNames: false,
        suggestions: ['Grizzly Bears'],
      },
    }
    const enrichedName = getPendingRulesChoiceForSeat(game.seats[0], pendingName, () => true, game.seats, game.state)
    expect(enrichedName.decision.suggestionCards).toEqual([
      { name: 'Grizzly Bears', imageUrl: 'https://cards.scryfall.io/normal/front/b/e/bear.jpg' },
    ])

    const pendingOpt = {
      chooserSeatId: 1,
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Alhammarret',
        cardPreviewByName: true,
        options: [{ value: 'Grizzly Bears', label: 'Grizzly Bears' }],
      },
    }
    const enrichedOpt = getPendingRulesChoiceForSeat(game.seats[0], pendingOpt, () => true, game.seats, game.state)
    expect(enrichedOpt.decision.options[0].imageUrl).toBe('https://cards.scryfall.io/normal/front/b/e/bear.jpg')

    // Non-card chooseOption prompts must NOT match hidden deck/hand cards by name
    const hiddenForest = { ...structuredClone(cards.get('Forest')), id: 'hidden-forest', ownerSeatId: 2, imageUrl: 'https://cards.scryfall.io/normal/front/f/o/forest.jpg' }
    game.seats[1].handCards.push(hiddenForest)
    const nonCardOpt = {
      chooserSeatId: 1,
      decision: {
        type: 'chooseOption',
        chooserSeatId: 1,
        prompt: 'Choose a basic land type.',
        options: [{ value: 'Forest', label: 'Forest' }, { value: 'Island', label: 'Island' }],
      },
    }
    const enrichedNonCard = getPendingRulesChoiceForSeat(game.seats[0], nonCardOpt, () => true, game.seats, game.state)
    expect(enrichedNonCard.decision.options[0].imageUrl).toBeUndefined()
  })

  it('Raging River stacks multiple triggers in the same combat instead of overwriting', () => {
    const game = familyTable(cards) as any
    const atk = game.put(1, 'Grizzly Bears', 'atk-1')
    const blk = game.put(2, 'Grizzly Bears', 'blk-1')
    const blkChars = deriveCardCharacteristics(blk, [], game.seats, game.state)
    // River 1: blk in left, atk in left -> allowed
    setRagingRiverCombat(game.state, new Map([[2, { left: new Set(['blk-1']), right: new Set() }]]), new Map([['atk-1', 'left']]))
    expect(canBlockUnderRagingRiver(game.state, blk, blkChars, atk, 2)).toBe(true)
    // River 2: blk in right, atk in left -> now blocked by River 2 even though River 1 allowed it!
    setRagingRiverCombat(game.state, new Map([[2, { left: new Set(), right: new Set(['blk-1']) }]]), new Map([['atk-1', 'left']]))
    expect(canBlockUnderRagingRiver(game.state, blk, blkChars, atk, 2)).toBe(false)
  })

  it('Pramikon blocks attacking Battles protected by the allowed opponent', () => {
    const game = familyTable(cards) as any
    addSeat(game, 3)
    const pram = game.put(1, 'Pramikon, Sky Rampart', 'pram')
    pram.chosenOption = 'Left'
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const battle = game.put(2, 'Invasion of Zendikar // Awakened Skyclave', 'battle-1')
    battle.protectorSeatId = 2
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'declareAttackers'
    bear.enteredTurnNumber = 0
    // Attacking Seat 2 directly is allowed (nearest Left)
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2) as any).ok).toBe(true)
    game.state.attackers = []
    // Attacking a Battle protected by Seat 2 is blocked by Pramikon!
    expect((declareAttacker(game.seats, game.state, 1, 'bear', 2, null, null, 'battle-1') as any).ok).toBe(false)
  })

  it('Shadow of the Second Sun extra untap step does not clear combatOccurredThisTurn', () => {
    const game = familyTable(cards) as any
    const shadow = game.put(1, 'Shadow of the Second Sun', 'shadow')
    shadow.attachedToSeatId = 1
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'endOfCombat'
    game.state.combatPhaseNumber = 1
    game.state.combatOccurredThisTurn = true
    const toMain2 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(toMain2.ok, toMain2.error).toBe(true)
    replaceState(game, toMain2.turnState)
    game.drain()
    const res = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    expect(res.turnState.step).toBe('untap')
    expect(res.turnState.combatOccurredThisTurn).toBe(true)
  })

  it('Arboria last-turn action state persists across JSON serialization', () => {
    const game = familyTable(cards) as any
    replaceState(game, advanceTurnWithCombat(game.seats, game.state)) // Seat 2's turn
    game.state.spellCastSeatIdsThisTurn = [2]
    replaceState(game, advanceTurnWithCombat(game.seats, game.state)) // Seat 1's turn
    const clonedSeats = JSON.parse(JSON.stringify(game.seats))
    expect(didSeatActDuringLastTurn(clonedSeats, 2)).toBe(true)
    expect(didSeatActDuringLastTurn(clonedSeats, 1)).toBe(false)
  })

  it('Hive Mind prompts copy controllers to choose new targets during trigger resolution (CR 707.10c)', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hive Mind', 'hive')
    expect(game.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(true)
    // Top of stack is Hive Mind's triggered ability; resolving it must immediately pause for Seat 2's copy target choice!
    game.resolve()
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.state.pendingKeywordChoice.chooserSeatId).toBe(2)
    // Seat 2 retargets their copy to Seat 1
    const opts = game.state.pendingKeywordChoice.decision?.options ?? []
    const seat1Opt = opts.find((o: any) => /player 1|seat 1/i.test(o.label ?? '')) ?? opts[0]
    game.answer(2, { value: seat1Opt.value })
    // Drain the stack: Seat 2's copy hits Seat 1 (17), Seat 1's original hits Seat 2 (17)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('Madness (CR 702.35a): discarding to Faithless Looting exiles to public exileCards and puts Madness triggers on the stack', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(
      { ...structuredClone(cards.get('Island')), id: 'draw-1', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Mountain')), id: 'draw-2', ownerSeatId: 1 },
    )
    const rootwalla = game.put(1, 'Basking Rootwalla', 'rw-1', 'handCards')
    const temper = game.put(1, 'Fiery Temper', 'ft-1', 'handCards')
    expect(game.cast('Faithless Looting').ok).toBe(true)
    game.resolve()
    // Faithless Looting drew 2 and prompts to discard 2 -> discard both Madness cards
    game.answer(1, { value: 'rw-1' })
    game.answer(1, { value: 'ft-1' })
    // CR 702.35a: both cards are in public exileCards AND both Madness triggers are on the stack!
    expect(game.seats[0].exileCards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['rw-1', 'ft-1']))
    expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'rw-1' || c.id === 'ft-1')).toBe(false)
    const madnessTriggers = game.state.stack.filter((s: any) => s.madnessTrigger === true)
    expect(madnessTriggers.length).toBe(2)

    // Resolve top Madness trigger (Fiery Temper) -> opens pendingMadness -> cast for {R}
    game.resolve()
    expect(game.seats[0].pendingMadness?.card?.id).toBe('ft-1')
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const castFt = castSpell(
      game.seats,
      game.state,
      1,
      temper.id,
      getCardSpellDefinition(temper),
      { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'madness' },
    )
    expect(castFt.ok, castFt.error).toBe(true)
    game.resolve() // resolves Fiery Temper -> 3 damage to Seat 2
    expect(game.seats[1].lifeTotal).toBe(17)

    // Resolve second Madness trigger (Basking Rootwalla) -> cast for {0}
    game.resolve()
    expect(game.seats[0].pendingMadness?.card?.id).toBe('rw-1')
    const castRw = castSpell(
      game.seats,
      game.state,
      1,
      rootwalla.id,
      getCardSpellDefinition(rootwalla),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'madness' },
    )
    expect(castRw.ok, castRw.error).toBe(true)
    game.resolve()
    expect(game.find('rw-1')).toBeTruthy()
  })

  it('Madness (CR 702.35a): Stifle can counter the Madness trigger on the stack, leaving the card in exile', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck.push(
      { ...structuredClone(cards.get('Island')), id: 'draw-1', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Mountain')), id: 'draw-2', ownerSeatId: 1 },
    )
    game.put(1, 'Basking Rootwalla', 'rw-stifle', 'handCards')
    expect(game.cast('Faithless Looting').ok).toBe(true)
    game.resolve()
    game.answer(1, { value: 'rw-stifle' })
    game.answer(1, { value: 'draw-1' })
    const trigger = game.state.stack.find((s: any) => s.madnessTrigger === true)
    expect(trigger).toBeTruthy()
    // Opponent counters the Madness trigger with Stifle!
    game.state.prioritySeatId = 2
    const stifleRes = game.cast('Stifle', { stackObjectId: trigger.id }, {}, 2)
    expect(stifleRes.ok, stifleRes.error).toBe(true)
    game.drain()
    expect(game.seats[0].pendingMadness).toBeFalsy()
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'rw-stifle')).toBe(true)
    expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'rw-stifle')).toBe(false)
  })

  it('The Stone Brain activates without upfront card name and prompts via chooseName on resolution (CR 608.2d)', () => {
    const game = familyTable(cards) as any
    const brain = game.put(1, 'The Stone Brain', 'brain-1')
    game.put(2, 'Lightning Bolt', 'opp-bolt-hand', 'handCards')
    game.put(2, 'Lightning Bolt', 'opp-bolt-gy', 'graveyardCards')
    game.seats[1].mainDeck.push(
      { ...structuredClone(cards.get('Island')), id: 'opp-draw-1', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Lightning Bolt')), id: 'opp-bolt-lib', ownerSeatId: 2 },
    )
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    // Activate with undefined chosenCardName (exact client payload after removing activation-time prompt)
    const act = activateLandAbility(game.seats, game.state, 1, brain.id, 0, undefined, undefined, 2)
    expect(act.ok, act.error).toBe(true)
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'brain-1')).toBe(true)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('chooseName')
    game.answer(1, { type: 'chooseName', value: 'Lightning Bolt' })
    expect(game.seats[1].exileCards.filter((c: any) => c.name === 'Lightning Bolt')).toHaveLength(3)
    expect(game.seats[1].handCards).toHaveLength(1)
  })

  it('Lightning Storm retargeting masks face-down opponent creature names', () => {
    const game = familyTable(cards) as any
    const oppMorph = { ...structuredClone(cards.get('Skirk Marauder')), id: 'opp-fd', ownerSeatId: 2 }
    putFaceDownCardOntoBattlefield(game.seats[1], oppMorph, 'morph', game.state)
    game.put(1, 'Mountain', 'mtn-discard', 'handCards')
    expect(game.cast('Lightning Storm', { targetSeatId: 2 }).ok).toBe(true)
    const stormStack = game.state.stack.find((s: any) => s.cardSnapshot?.name === 'Lightning Storm')
    expect(game.activate(stormStack.id, { costPayments: [{ cardIds: ['mtn-discard'] }] }).ok).toBe(true)
    game.resolve()
    const options = game.state.pendingKeywordChoice?.decision?.options ?? []
    const fdOpt = options.find((o: any) => o.value === 'card:opp-fd')
    expect(fdOpt).toBeTruthy()
    expect(fdOpt.label).toBe('Face-down creature')
    expect(fdOpt.label).not.toContain('Skirk Marauder')
  })

  it('Fist of Suns / Jodah rejects combining with Flashback (CR 118.9a) and respects Dress Down ability removal in static view', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jodah, Archmage Eternal', 'jodah')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canFistOfSunsAlternativeCost).toBe(true)

    const looting = game.put(1, 'Faithless Looting', 'gy-loot', 'graveyardCards')
    game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
    const fbRes = castSpell(
      game.seats,
      game.state,
      1,
      looting.id,
      getCardSpellDefinition(looting),
      {},
      getBattlefieldTriggeredAbilities,
      { sourceZone: 'graveyard', fistOfSunsAlternativeCost: true },
    )
    expect(fbRes.ok).toBe(false)

    // Dress Down removes Jodah's abilities, disabling canFistOfSunsAlternativeCost in static view
    expect(game.cast('Dress Down').ok).toBe(true)
    game.drain()
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canFistOfSunsAlternativeCost).toBeUndefined()
  })

  it('Manifested creature with printed Disguise offers both turnFaceUp and disguise, including under Split Second', () => {
    const game = familyTable(cards) as any
    const brute = { ...structuredClone(cards.get('Hunted Bonebrute')), id: 'man-brute', ownerSeatId: 1 }
    putFaceDownCardOntoBattlefield(game.seats[0], brute, 'manifest', game.state)
    const summary = getCardKeywordAbilitySummary(brute, game.seats, game.state)
    expect(summary?.turnFaceUp?.manaCost).toMatchObject({ generic: 2, black: 1 })
    expect(summary?.disguise?.manaCost).toMatchObject({ generic: 1, black: 1 })

    // Put a Split Second spell on the stack; special action turnFaceUp is still legal (CR 702.61b)
    game.put(1, 'Fist of Suns', 'target-art')
    expect(game.cast('Krosan Grip', { targetCardId: 'target-art' }).ok).toBe(true)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
    const turnRes = activateKeywordAbility(game.seats, game.state, 1, 'man-brute', 'turnFaceUp', undefined, getBattlefieldTriggeredAbilities)
    expect(turnRes.ok, turnRes.error).toBe(true)
    expect(brute.isFlipped).toBe(false)
  })

  it('Madness CR 702.35a triggers on Cycling (Ichor Slick) and orders Wheel of Fortune multi-player discards in APNAP order', () => {
    const game = familyTable(cards) as any
    const slick = game.put(1, 'Ichor Slick', 'slick-1', 'handCards')
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Island')), id: 'cyc-draw', ownerSeatId: 1 })
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const cyc = cycleCard(game.seats, game.state, 1, slick.id, getBattlefieldTriggeredAbilities)
    expect(cyc.ok, cyc.error).toBe(true)
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'slick-1')).toBe(true)
    expect(game.state.stack.some((s: any) => s.madnessTrigger === true && s.madnessCardId === 'slick-1')).toBe(true)

    // Multi-player Wheel of Fortune: draws 7 before queueing Madness triggers in APNAP order (Seat 1 bottom, Seat 2 top)
    const game2 = familyTable(cards) as any
    for (let i = 0; i < 8; i++) {
      game2.seats[0].mainDeck.push({ ...structuredClone(cards.get('Mountain')), id: `p1-d${i}`, ownerSeatId: 1 })
      game2.seats[1].mainDeck.push({ ...structuredClone(cards.get('Forest')), id: `p2-d${i}`, ownerSeatId: 2 })
    }
    game2.put(1, 'Fiery Temper', 'p1-ft', 'handCards')
    game2.put(2, 'Basking Rootwalla', 'p2-rw', 'handCards')
    expect(game2.cast('Wheel of Fortune').ok).toBe(true)
    game2.resolve()
    // Both players already drew 7 cards while both Madness triggers sit on the stack!
    expect(game2.seats[0].handCards).toHaveLength(7)
    expect(game2.seats[1].handCards).toHaveLength(7)
    const mTriggers = game2.state.stack.filter((s: any) => s.madnessTrigger === true)
    expect(mTriggers.map((t: any) => t.controllerSeatId)).toEqual([1, 2])
  })
})
