import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics, isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// W2B: imported effects creating tokens read from the Oracle text: two tokens
// in one sentence (Wurmcoil Engine), protection from black for the opponent's
// tokens (Hunted Horror), a legendary named token (Tolsimir Wolfblood's Voja)
// and a stored-definition token (T'Challa's Vibranium).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wurmcoil Engine', 'Hunted Horror', 'Tolsimir Wolfblood', "T'Challa, the Black Panther",
    'Grizzly Bears', 'Deadly Grub'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    trigger([{ type: 'permanent-entered', cardId: id, seatId: 1 }])
  }
  const tokens = (seatIndex: number, tokenName: string) => seats[seatIndex].battlefieldCards
    .filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, enter, trigger, tokens, characteristics, resolve }
}

describe('token descriptions from the Oracle text (W2B)', () => {
  it('creates a deathtouch and a lifelink Phyrexian Wurm when Wurmcoil Engine dies', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wurmcoil Engine', 'wurmcoil'))
    const events: any[] = []
    expect(executeRuleInstruction(game.seats, game.state, { id: 'destroy', kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'destroy-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'wurmcoil' } }] }, events)).toBeNull()
    game.trigger(events)
    const wurms = game.tokens(0, 'Phyrexian Wurm')
    expect(wurms).toHaveLength(2)
    expect(wurms.map((wurm: any) => [game.characteristics(wurm).typeLine, wurm.power, wurm.toughness]))
      .toEqual([['Artifact Creature — Phyrexian Wurm', 3, 3], ['Artifact Creature — Phyrexian Wurm', 3, 3]])
    expect(wurms.map((wurm: any) => game.characteristics(wurm).keywords).sort())
      .toEqual([['Deathtouch'], ['Lifelink']])
  })

  it('creates the 6/1 Insect with shroud only when Deadly Grub dies without time counters', () => {
    for (const [timeCounters, insects] of [[2, 0], [0, 1]]) {
      const game = table()
      game.seats[0].battlefieldCards.push({ ...game.copy('Deadly Grub', 'grub'), timeCounters })
      const events: any[] = []
      expect(executeRuleInstruction(game.seats, game.state, { id: 'destroy', kind: 'spell', controllerSeatId: 2,
        sourceCardId: 'destroy-source', instructions: [], targets: [] },
      { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: 'grub' } }] }, events)).toBeNull()
      game.trigger(events)
      const found = game.tokens(0, 'Insect')
      expect(found).toHaveLength(insects)
      if (insects) {
        expect(found[0]).toMatchObject({ power: 6, toughness: 1, colors: ['G'] })
        expect(game.characteristics(found[0]).keywords).toEqual(['Shroud'])
      }
    }
  })

  it('gives the target opponent two Centaurs with protection from black (Hunted Horror)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hunted Horror', 'horror'))
    const events = [{ type: 'permanent-entered', cardId: 'horror', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    expect(triggerTargetView(game.state)).toMatchObject({ targetKind: 'player', candidateSeatIds: [2] })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' }).ok).toBe(true)
    game.resolve()
    const centaurs = game.tokens(1, 'Centaur')
    expect(centaurs).toHaveLength(2)
    expect(centaurs[0]).toMatchObject({ power: 3, toughness: 3, colors: ['G'] })
    const black = { ...game.copy('Grizzly Bears', 'black-source'), colors: ['B'] }
    const green = { ...game.copy('Grizzly Bears', 'green-source'), colors: ['G'] }
    expect(isProtectedFromCard(game.characteristics(centaurs[0]), black, { colors: ['B'], typeLine: 'Creature — Bear' })).toBe(true)
    expect(isProtectedFromCard(game.characteristics(centaurs[0]), green, { colors: ['G'], typeLine: 'Creature — Bear' })).toBe(false)
    expect(game.tokens(0, 'Centaur')).toHaveLength(0)
  })

  it('creates Voja, a legendary 2/2 green and white Wolf (Tolsimir Wolfblood)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Tolsimir Wolfblood', 'tolsimir'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'tolsimir', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const [voja] = game.tokens(0, 'Voja')
    // 2/2, and +1/+1 twice from Tolsimir (another green creature, another white creature).
    expect(game.characteristics(voja)).toMatchObject({ typeLine: 'Legendary Creature — Wolf', power: 4, toughness: 4 })
    expect(voja.colors).toEqual(['G', 'W'])
  })

  it("creates a tapped, indestructible Vibranium token that makes colorless mana (T'Challa)", () => {
    const game = table()
    game.enter("T'Challa, the Black Panther", 'tchalla')
    const [vibranium] = game.tokens(0, 'Vibranium')
    expect(vibranium.rotation).toBe(90)
    expect(game.characteristics(vibranium).keywords).toContain('Indestructible')
    vibranium.rotation = 0
    const activated: any = activateLandAbility(game.seats, game.state, 1, vibranium.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    // Restricted mana: it can't be spent to cast a nonartifact spell.
    expect(game.seats[0].manaCounters.colorless).toBe(0)
    expect(game.seats[0].restrictedManaCounters).toEqual({ 'artifact-spell': expect.objectContaining({ colorless: 1 }) })
  })
})
