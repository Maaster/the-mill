import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV4: "Counter target spell unless its controller pays {2}. If they do,
// ..." (Don't Make a Sound, Divert Disaster), remembering the countered spell
// or ability's card (Transcendent Dragon, Ouphe Vandals), remembering the land
// counters were put on (Wall of Resurgence), and "sacrifice(s) a land"
// (Foul Spirit, Thresher Beast).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Don't Make a Sound", 'Divert Disaster', 'Transcendent Dragon', 'Ouphe Vandals',
    'Wall of Resurgence', 'Foul Spirit', 'Grizzly Bears', 'Divination', "Wayfarer's Bauble", 'Forest', 'Island'])
})

// Seat 1 is you, seat 2 the opponent; each has a Forest and three cards in library.
function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [copy('Forest', `forest-${id}`, id)], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const castBy = (seatId: number, name: string, id: string, targets: Record<string, unknown> = {}) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    return state.stack.at(-1).id
  }
  // Answers each decision: pays (or not) an unless cost, and otherwise the first option.
  const resolveTop = (pays = false) => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    for (let guard = 0; guard < 10 && state.pendingKeywordChoice; guard += 1) {
      const choice = state.pendingKeywordChoice
      const decision = choice.decision
      if (decision.type === 'castOffer') {
        // Cast the offered card with the cast action.
        const offered = decision.options[0]
        const card = seats.flatMap((seat) => seat.exileCards).find((entry: any) => entry.id === offered.id)
        const cast: any = castSpell(seats, state, choice.chooserSeatId, card.id, getCardSpellDefinition(card), {}, [],
          { sourceZone: 'effect' })
        expect(cast.ok, cast.error).toBe(true)
        continue
      }
      const response = decision.type === 'payCost' ? { value: pays ? 'pay' : 'decline' }
        : decision.type === 'chooseObjects' ? { cardIds: (decision.options ?? []).slice(0, decision.min ?? 0).map((option: any) => option.id ?? option.value) }
          : { value: String(decision.options?.[0]?.value ?? '') }
      const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, response)
      expect(answered.ok, answered.error).toBe(true)
    }
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  const enter = (name: string, id: string, extra: Record<string, unknown> = {}) => {
    const source = copy(name, id, 1)
    seats[0].battlefieldCards.push(source)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1, ...extra }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return source
  }
  return { seats, state, copy, castBy, resolveTop, ids, enter }
}

describe('if they do / if that spell is countered this way (RV4)', () => {
  it('surveils only when the controller pays (Don\'t Make a Sound)', () => {
    const paid = table()
    const target = paid.castBy(2, 'Grizzly Bears', 'bears')
    paid.castBy(1, "Don't Make a Sound", 'sound', { stackObjectId: target })
    paid.resolveTop(true)
    // The bears stay on the stack; you look at the top two cards (surveil 2).
    expect(paid.state.stack.map((item: any) => item.id)).toContain(target)
    expect(paid.state.pendingInspectionSeatId).toBe(1)
    const declined = table()
    const spell = declined.castBy(2, 'Grizzly Bears', 'bears')
    declined.castBy(1, "Don't Make a Sound", 'sound', { stackObjectId: spell })
    declined.resolveTop(false)
    expect(declined.state.stack).toHaveLength(0)
    expect(declined.ids(declined.seats[1], 'graveyardCards')).toEqual(['bears'])
    expect(declined.state.pendingInspectionSeatId).toBeUndefined()
  })

  it('creates a Lander token only when the controller pays (Divert Disaster)', () => {
    for (const pays of [true, false]) {
      const game = table()
      const target = game.castBy(2, 'Grizzly Bears', 'bears')
      game.castBy(1, 'Divert Disaster', 'divert', { stackObjectId: target })
      game.resolveTop(pays)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Lander')).toHaveLength(pays ? 1 : 0)
    }
  })

  it('exiles the countered spell and lets you cast it free (Transcendent Dragon)', () => {
    const game = table()
    const target = game.castBy(2, 'Divination', 'divination')
    game.state.prioritySeatId = 1
    game.enter('Transcendent Dragon', 'dragon', { wasCast: true })
    expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value)).toEqual([target])
    const chosen: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: target })
    expect(chosen.ok, chosen.error).toBe(true)
    game.resolveTop()
    // Countered into exile, then cast by you without paying its mana cost.
    expect(game.ids(game.seats[1], 'exileCards')).toEqual([])
    expect(game.state.stack.map((item: any) => [item.cardSnapshot?.id, item.controllerSeatId])).toEqual([['divination', 1]])
    const blue = game.seats[0].manaCounters.blue
    game.resolveTop()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1-3', 'deck-1-2'])
    expect(game.seats[0].manaCounters.blue).toBe(blue)
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['divination'])
  })

  it('destroys the artifact whose ability it counters (Ouphe Vandals)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy("Wayfarer's Bauble", 'bauble', 2))
    game.seats[0].battlefieldCards.push(game.copy('Ouphe Vandals', 'ouphe', 1))
    // A stand-in activated ability of the opponent's artifact.
    game.state.stack.push({ id: 'bauble-ability', kind: 'activatedAbility', sourceCardId: 'bauble', controllerSeatId: 2,
      cardSnapshot: structuredClone(game.seats[1].battlefieldCards[1]), label: "Wayfarer's Bauble", instructions: [] })
    game.state.prioritySeatId = 1
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'ouphe', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'bauble-ability')
    expect(activation.ok, activation.error).toBe(true)
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['ouphe'])
    game.resolveTop()
    expect(game.state.stack.map((item: any) => item.id)).toEqual([])
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['bauble'])
  })
})

describe('the land counters were put on, and sacrificing a land (RV4)', () => {
  it('animates the land only if you put the counters on it (Wall of Resurgence)', () => {
    for (const accept of [true, false]) {
      const game = table()
      game.state.activeSeatId = 1
      game.enter('Wall of Resurgence', 'wall')
      const target: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'forest-1' })
      expect(target.ok, target.error).toBe(true)
      const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      const may: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: accept ? 'yes' : 'no' })
      expect(may.ok, may.error).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest-1')
      const characteristics = deriveCardCharacteristics(forest, game.state.continuousEffects, game.seats, game.state)
      if (accept) {
        expect(characteristics).toMatchObject({ power: 3, toughness: 3 })
        expect(characteristics.typeLine).toMatch(/\bLand\b.*\bCreature\b|\bCreature\b.*\bLand\b/)
        expect(characteristics.typeLine).toMatch(/\bElemental\b/)
        expect(characteristics.keywords).toContain('Haste')
      } else {
        expect(characteristics.typeLine).not.toMatch(/\bCreature\b/)
        expect(forest.plusOneCounters ?? 0).toBe(0)
      }
    }
  })

  it('sacrifices a land as it enters (Foul Spirit)', () => {
    const game = table()
    game.state.activeSeatId = 1
    game.enter('Foul Spirit', 'spirit')
    game.resolveTop()
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['forest-1'])
  })
})
