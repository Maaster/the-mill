import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MA1: mana amounts given by a count, as an engine quantity evaluated as the
// ability (or spell) resolves: permanents you control or on the battlefield
// (changelings count as every creature type), the source's power, creature
// cards in your graveyard, the source's charge counters, a target's mana value.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Elvish Archdruid', 'Priest of Titania', 'Llanowar Elves', 'Changeling Outcast',
    'Heronblade Elite', 'Overgrown Battlement', 'Wall of Wood', 'Grizzly Bears', 'Leafkin Avenger', 'Leatherback Baloth',
    'Deathbloom Ritualist', 'Forest', 'Battle Hymn', 'Black Market', 'Energy Tap', 'Wirewood Channeler', 'Neheb, the Eternal'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
    ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  // Activates the card's first ability (a mana ability; "any one color" takes the chosen color).
  const tap = (cardId: string, color?: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, color)
    expect(activated.ok, activated.error).toBe(true)
    // A mana ability resolves at once, without the stack (605.3b).
    expect(activated.manaAbilityResolved).toBe(true)
    expect(state.stack).toEqual([])
    return seats[0].manaCounters
  }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}, resolve = true) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    if (resolve) resolveTop()
  }
  return { seats, state, copy, tap, cast, resolveTop }
}

describe('mana amounts given by a count (MA1)', () => {
  it('adds {G} for each Elf you control, a changeling counted and an opponent\'s Elf not (Elvish Archdruid)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Elvish Archdruid', 'archdruid'), game.copy('Llanowar Elves', 'elves'),
      game.copy('Changeling Outcast', 'outcast'), game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Llanowar Elves', 'their-elves', 2))
    expect(game.tap('archdruid')).toMatchObject({ green: 3, colorless: 0 })
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })

  it('adds {G} for each Elf on the battlefield, any player\'s (Priest of Titania)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Priest of Titania', 'priest'), game.copy('Changeling Outcast', 'outcast'))
    game.seats[1].battlefieldCards.push(game.copy('Llanowar Elves', 'their-elves', 2))
    expect(game.tap('priest')).toMatchObject({ green: 3 })
  })

  it('adds X mana of the chosen color, X the number of Elves on the battlefield (Wirewood Channeler)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Wirewood Channeler', 'channeler'), game.copy('Llanowar Elves', 'elves'))
    game.seats[1].battlefieldCards.push(game.copy('Llanowar Elves', 'their-elves', 2))
    expect(game.tap('channeler', 'blue')).toMatchObject({ blue: 3, green: 0 })
  })

  it('adds X mana of the chosen color, X its power with counters (Heronblade Elite)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Heronblade Elite', 'elite', 1, { plusOneCounters: 2 }))
    // Printed 1/1, two +1/+1 counters.
    expect(game.tap('elite', 'white')).toMatchObject({ white: 3 })
  })

  it('counts creatures with defender, or with power 4 or greater, you control (Overgrown Battlement, Leafkin Avenger)', () => {
    const walls = table()
    walls.seats[0].battlefieldCards.push(walls.copy('Overgrown Battlement', 'battlement'), walls.copy('Wall of Wood', 'wall'),
      walls.copy('Grizzly Bears', 'bears'))
    walls.seats[1].battlefieldCards.push(walls.copy('Wall of Wood', 'their-wall', 2))
    expect(walls.tap('battlement')).toMatchObject({ green: 2 })
    const big = table()
    // Leafkin Avenger (4/3) counts itself; the Bears (2/2) don't count.
    big.seats[0].battlefieldCards.push(big.copy('Leafkin Avenger', 'avenger'), big.copy('Leatherback Baloth', 'baloth'),
      big.copy('Grizzly Bears', 'bears'))
    expect(big.tap('avenger')).toMatchObject({ green: 2 })
  })

  it('counts creature cards in your graveyard (Deathbloom Ritualist)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Deathbloom Ritualist', 'ritualist'))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'dead-bears'), game.copy('Llanowar Elves', 'dead-elves'),
      game.copy('Forest', 'dead-forest'))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    expect(game.tap('ritualist', 'black')).toMatchObject({ black: 2 })
  })

  it('adds {R} for each creature you control as the spell resolves (Battle Hymn)', () => {
    const game = table({ red: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Llanowar Elves', 'elves'),
      game.copy('Leatherback Baloth', 'baloth'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast('Battle Hymn', 'hymn')
    expect(game.seats[0].manaCounters).toMatchObject({ red: 3 })
  })

  it('adds {C} equal to the tapped creature\'s mana value (Energy Tap)', () => {
    const game = table({ blue: 1 })
    game.seats[0].battlefieldCards.push(game.copy('Leatherback Baloth', 'baloth'))
    game.cast('Energy Tap', 'tap', { targetCardId: 'baloth' })
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
    expect(game.seats[0].manaCounters).toMatchObject({ colorless: 3, blue: 0 })
    // "If you do": a creature tapped in response is no longer a legal target, so nothing happens.
    const tapped = table({ blue: 1 })
    tapped.seats[0].battlefieldCards.push(tapped.copy('Leatherback Baloth', 'baloth'))
    tapped.cast('Energy Tap', 'tap', { targetCardId: 'baloth' }, false)
    tapped.seats[0].battlefieldCards[0].rotation = 90
    tapped.resolveTop()
    expect(tapped.seats[0].manaCounters).toMatchObject({ colorless: 0 })
  })

  it('adds {B} for each charge counter at the beginning of your first main phase (Black Market)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Black Market', 'market', 1, { chargeCounters: 2 }))
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'first-main-phase-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolveTop()
    expect(game.seats[0].manaCounters).toMatchObject({ black: 2 })
  })

  it('adds {R} for each 1 life your opponents lost this turn at your postcombat main phase (Neheb, the Eternal)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Neheb, the Eternal', 'neheb'))
    // Your own life loss doesn't count.
    game.state.lifeLostBySeatThisTurn = { 1: 2, 2: 3 }
    game.state.step = 'postcombatMain'
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'second-main-phase-begins', seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    game.resolveTop()
    expect(game.seats[0].manaCounters).toMatchObject({ red: 3 })
  })
})
