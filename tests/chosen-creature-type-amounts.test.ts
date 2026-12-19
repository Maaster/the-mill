import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX2: "choose a creature type", then an amount counting the permanents of
// that type you control (Distant Melody, Luminescent Rain, Pack's Disdain,
// Roar of the Crowd, Pol Jamaar), a token copy of each creature of that type
// (Kindred Charge), and a target creature becoming that type (Trickery Charm).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Distant Melody', 'Luminescent Rain', "Pack's Disdain", 'Roar of the Crowd',
    'Pol Jamaar, Illusionist', 'Kindred Charge', 'Trickery Charm', 'Llanowar Elves', 'Elvish Mystic', 'Grizzly Bears',
    'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Resolve the stack, answering each decision with the next answer.
  const resolveAll = (answers: any[]) => {
    const decisions: any[] = []
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        decisions.push(choice.decision)
        const response = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, answers.shift())
        expect(response.ok, response.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(answers).toEqual([])
    return decisions
  }
  const cast = (name: string, id: string, choices: any = {}, options: any = {}) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), choices, getBattlefieldTriggeredAbilities,
      options)
    expect(response.ok, response.error).toBe(true)
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, cast, resolveAll, characteristics }
}

const elves = (game: ReturnType<typeof table>) => {
  game.put(1, 'Llanowar Elves', 'elves-1')
  game.put(1, 'Elvish Mystic', 'mystic-1')
  game.put(1, 'Grizzly Bears', 'bears-1')
  // An opponent's Elf doesn't count: "you control".
  game.put(2, 'Llanowar Elves', 'elves-2')
}

describe('an amount of permanents you control of the chosen type', () => {
  it('draws a card for each (Distant Melody)', () => {
    const game = table()
    elves(game)
    game.cast('Distant Melody', 'melody')
    const decisions = game.resolveAll([{ value: 'Elf' }])
    expect(decisions[0]).toMatchObject({ type: 'chooseName', nameKind: 'creatureType' })
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('gains 2 life for each (Luminescent Rain)', () => {
    const game = table()
    elves(game)
    game.cast('Luminescent Rain', 'rain')
    game.resolveAll([{ value: 'Elf' }])
    expect(game.seats[0].lifeTotal).toBe(24)
  })

  it('gives the target creature -1/-1 for each (Pack\'s Disdain)', () => {
    const game = table()
    elves(game)
    const giant = game.put(2, 'Hill Giant', 'giant')
    game.cast("Pack's Disdain", 'disdain', { targetCardId: 'giant' })
    game.resolveAll([{ value: 'Elf' }])
    expect(game.characteristics(giant)).toMatchObject({ power: 1, toughness: 1 })
  })

  it('deals that much damage to any target (Roar of the Crowd)', () => {
    const game = table()
    elves(game)
    game.cast('Roar of the Crowd', 'roar', { targetSeatId: 2 })
    game.resolveAll([{ value: 'Elf' }])
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('draws a card for each creature of that type as it enters (Pol Jamaar, Illusionist)', () => {
    const game = table()
    elves(game)
    game.put(1, 'Pol Jamaar, Illusionist', 'pol')
    const event = { type: 'permanent-entered', cardId: 'pol', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    // Pol Jamaar is a Human Wizard: choosing Wizard draws one.
    game.resolveAll([{ value: 'Wizard' }])
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})

describe('token copies and a target becoming the chosen type', () => {
  it('creates a hasty token copy of each creature you control of the chosen type (Kindred Charge)', () => {
    const game = table()
    elves(game)
    game.cast('Kindred Charge', 'charge')
    game.resolveAll([{ value: 'Elf' }])
    const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(tokens.map((token: any) => token.name).sort()).toEqual(['Elvish Mystic', 'Llanowar Elves'])
    expect(game.characteristics(tokens[0]).keywords).toContain('Haste')
    expect(game.seats[1].battlefieldCards.filter((card: any) => card.isToken)).toEqual([])
  })

  it('makes the target creature the chosen type until end of turn (Trickery Charm)', () => {
    const game = table()
    const bears = game.put(2, 'Grizzly Bears', 'bears-2')
    game.cast('Trickery Charm', 'charm', { targetCardId: 'bears-2' }, { modeIndexes: [1] })
    game.resolveAll([{ value: 'Goblin' }])
    expect(game.characteristics(bears).typeLine).toMatch(/— Goblin$/)
  })
})
