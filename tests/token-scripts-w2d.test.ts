import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// W2D: tokens with rules text, authored in the imported form (authored/tokens.mjs):
// dies triggers that make more tokens (Reef Worm, Mitotic Slime), an attack trigger
// (Pestbrood Sloth's Pests), an activated ability (Nesting Dragon's Dragon), and
// statics (The Sentry's The Void, Station Monitor's Drone).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Reef Worm', 'Mitotic Slime', 'Pestbrood Sloth', 'Nesting Dragon', 'The Sentry, Golden Guardian',
    'Into the Fae Court', 'Forest'])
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
  const destroy = (cardId: string) => {
    const events: any[] = []
    expect(executeRuleInstruction(seats, state, { id: `destroy-${cardId}`, kind: 'spell', controllerSeatId: 2,
      sourceCardId: 'destroy-source', instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'destroy', objects: { card: cardId } }] }, events)).toBeNull()
    trigger(events)
  }
  const tokens = (seatIndex: number, tokenName: string) => seats[seatIndex].battlefieldCards
    .filter((card: any) => card.isToken && card.name === tokenName)
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  return { seats, state, copy, resolve, trigger, destroy, tokens, characteristics }
}

describe('tokens with rules text in the imported form (W2D)', () => {
  it('turns Reef Worm into a Fish, the Fish into a Whale and the Whale into a Kraken', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Reef Worm', 'worm'))
    game.destroy('worm')
    const [fish] = game.tokens(0, 'Fish')
    expect(game.characteristics(fish)).toMatchObject({ power: 3, toughness: 3 })
    game.destroy(fish.id)
    const [whale] = game.tokens(0, 'Whale')
    expect(game.characteristics(whale)).toMatchObject({ power: 6, toughness: 6 })
    game.destroy(whale.id)
    const [kraken] = game.tokens(0, 'Kraken')
    expect(game.characteristics(kraken)).toMatchObject({ power: 9, toughness: 9 })
    expect(kraken.colors).toEqual(['U'])
  })

  it("splits Mitotic Slime's Oozes into two 1/1 Oozes each", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mitotic Slime', 'slime'))
    game.destroy('slime')
    const oozes = game.tokens(0, 'Ooze')
    expect(oozes.map((ooze: any) => [ooze.power, ooze.toughness])).toEqual([[2, 2], [2, 2]])
    game.destroy(oozes[0].id)
    expect(game.tokens(0, 'Ooze').map((ooze: any) => [ooze.power, ooze.toughness]).sort())
      .toEqual([[1, 1], [1, 1], [2, 2]])
  })

  it('gains 1 life when a Pest from Pestbrood Sloth attacks', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Pestbrood Sloth', 'sloth'))
    game.destroy('sloth')
    const [pest] = game.tokens(0, 'Pest')
    expect(pest.colors).toEqual(['B', 'G'])
    game.trigger([{ type: 'creature-attacks', cardId: pest.id, seatId: 1, defendingSeatId: 2 }])
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it("hatches Nesting Dragon's Dragon Egg into a 2/2 flying Dragon that pumps for {R}", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Nesting Dragon', 'nesting'), game.copy('Forest', 'forest'))
    game.trigger([{ type: 'permanent-entered', cardId: 'forest', seatId: 1, typeLine: 'Basic Land — Forest' }])
    const [egg] = game.tokens(0, 'Dragon Egg')
    expect(game.characteristics(egg)).toMatchObject({ power: 0, toughness: 2, keywords: ['Defender'] })
    game.destroy(egg.id)
    const [dragon] = game.tokens(0, 'Dragon')
    expect(game.characteristics(dragon)).toMatchObject({ power: 2, toughness: 2, keywords: ['Flying'] })
    game.seats[0].manaCounters.red = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, dragon.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.characteristics(dragon).power).toBe(3)
  })

  it('gives the target opponent The Void, which attacks each combat if able (The Sentry)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('The Sentry, Golden Guardian', 'sentry'))
    const events = [{ type: 'permanent-entered', cardId: 'sentry', seatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' }).ok).toBe(true)
    game.resolve()
    const [theVoid] = game.tokens(1, 'The Void')
    expect(game.characteristics(theVoid)).toMatchObject({ typeLine: 'Legendary Creature — Horror Villain', power: 5, toughness: 5,
      mustAttack: true })
    expect(game.characteristics(theVoid).keywords).toEqual(expect.arrayContaining(['Flying', 'Indestructible']))
  })

  it("gives Into the Fae Court's Faerie flying and a block restriction to fliers", () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 3 }
    game.seats[0].mainDeck.push(...[1, 2, 3].map((index) => game.copy('Forest', `library-${index}`)))
    const spell = game.copy('Into the Fae Court', 'fae-court')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const [faerie] = game.tokens(0, 'Faerie')
    const characteristics: any = game.characteristics(faerie)
    expect(characteristics.keywords).toEqual(['Flying'])
    expect(characteristics.cantBlockAttackerFilters).toEqual([{ types: ['Creature'], lacksKeyword: 'Flying' }])
  })
})
