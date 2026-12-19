import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import { resolveDiscover } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { destroyForRules } from '../server/rules-state/rules-destruction.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveWardPayment,
} from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P12_CARDS = [
  'Borg Cube',
  'Borg Scout Sphere',
  'Class-4 Tactical Cube',
  'Class-F Shuttlecraft',
  'D-7 Battle Cruiser',
  'Deep Space 9',
  'Enterprise NX-01',
  'H.M.S. Bounty, Unlikely Timeship',
  "I.K.S. Negh'Var, Imperial Flagship",
  "K't'inga-Class Battle Cruiser",
  "K'Vort-Class Raider",
  'Oberth-Class Starship',
  "Queen's Diamond",
  'Romulan Bird-of-Prey',
  'S.S. Botany Bay',
  'Sarcophagus, Ship of the Dead',
  'Shuttlecraft Galileo',
  'Starship Enterprise',
  'Suurok-Class Science Vessel',
  'Transwarp Hub',
  'Type-03 Borg Vessel',
  'U.S.S. Cerritos, Following Up',
  'U.S.S. Defiant, Mirror Migrant',
  'U.S.S. Defiant, Tough Little Ship',
  'U.S.S. Discovery, at Black Alert',
  'U.S.S. Enterprise-A, Free Spirit',
  'U.S.S. Enterprise-C, Time-Tossed',
  'U.S.S. Enterprise-D, Galaxy-Class',
  'U.S.S. Enterprise-E, Sovereign',
  'U.S.S. Excelsior, Cutting Edge',
  'U.S.S. Farragut, Bold Explorer',
  'U.S.S. Prometheus, Prototype',
  "U.S.S. Reliant, From Hell's Heart",
  'U.S.S. Stargazer, Here and There',
  'U.S.S. Voyager, Lone Wanderer',
]

const SUPPORT_CARDS = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Grizzly Bears',
  'Hill Giant',
  'Shivan Dragon',
  'Sol Ring',
  'Ornithopter',
  'Myr Enforcer',
  'Shock',
  'Opt',
  'Giant Growth',
  'Pacifism',
  'Colossal Whale',
  'Blood-Sport Champion',
  'Chancellor Gorkon',
  'Aven Mindcensor',
  'Elvish Warrior',
  'Air Elemental',
  'Savannah Lions',
  'Doom Blade',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P12_CARDS, ...SUPPORT_CARDS])
}, 30_000)

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function setMana(seat: any, pool: Record<string, number>) {
  for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  Object.assign(seat.manaCounters, pool)
}

function nextTurn(game: any) {
  const sync = (next: any) => {
    if (next && next !== game.state) {
      for (const key of Object.keys(game.state)) {
        if (!Object.hasOwn(next, key)) delete game.state[key]
      }
      Object.assign(game.state, next)
    }
  }
  for (const step of ['endStep', 'cleanup']) {
    Object.assign(game.state, { step, prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    sync(advanced.turnState)
  }
  game.state.step = 'precombatMain'
  game.state.prioritySeatId = game.state.activeSeatId
  game.state.attackers = []
  game.state.blockers = []
}

function readyToAttack(game: any, seatId: number, card: any) {
  card.summoningSick = false
  card.enteredTurnNumber = 0
  card.rotation = 0
  if (Array.isArray(game.state.cardsEnteredOrChangedControlThisTurn)) {
    game.state.cardsEnteredOrChangedControlThisTurn = game.state.cardsEnteredOrChangedControlThisTurn
      .filter((id: string) => id !== card.id)
  }
  const map = game.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId
  if (map && Array.isArray(map[String(seatId)])) {
    map[String(seatId)] = map[String(seatId)].filter((id: string) => id !== card.id)
  }
}

function playLand(game: any, seatId: number, cardId: string) {
  const res: any = playBasicLand(game.seats, game.state, seatId, cardId, {})
  expect(res.ok, res.error).toBe(true)
  const landed = game.seats[seatId - 1].battlefieldCards.find((c: any) => c.id === cardId)
  game.trigger(res.events?.length ? res.events : [{
    type: 'permanent-entered',
    cardId,
    seatId,
    ownerSeatId: seatId,
    cardName: landed?.name,
    name: landed?.name,
    typeLine: landed?.type_line,
    sourceZone: 'hand',
  }])
  return res
}

function stationShip(game: any, seatId: number, shipId: string, creatureId: string) {
  const res: any = activateKeywordAbility(
    game.seats,
    game.state,
    seatId,
    shipId,
    'station',
    creatureId,
    getBattlefieldTriggeredAbilities,
  )
  expect(res.ok, res.error).toBe(true)
  game.drain()
  return res
}

function drainWithCap(game: any, answers: Array<string | string[]> = [], maxSteps = 50) {
  const queue = [...answers]
  let steps = 0
  while (
    game.state.stack.length > 0
    || game.state.pendingKeywordChoice
    || game.seats.some((s: any) => s.pendingLandcycling)
  ) {
    steps += 1
    if (steps > maxSteps) throw new Error(`drainWithCap exceeded ${maxSteps} steps`)
    if (game.state.pendingKeywordChoice) {
      const choice = game.state.pendingKeywordChoice
      const options = choice.decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) {
        const res: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values: next, cardIds: next })
        expect(res.ok, res.error).toBe(true)
      } else {
        const res: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { value: next ?? first ?? 'yes' })
        expect(res.ok, res.error).toBe(true)
      }
      continue
    }
    game.drain(queue.splice(0))
  }
}

describe('TRK P12: Spacecraft & Station (35 cards)', () => {
  it('1. Borg Cube: affinity for artifact creatures, enters/attacks exile-or-assimilate, 12+ artifact creatures flying', () => {
    const game = familyTable(cards)
    game.put(1, 'Myr Enforcer', 'myr-1')
    game.put(1, 'Ornithopter', 'thopter-1')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Affinity for artifact creatures reduces {5}{W}{B} by {2} to {3}{W}{B}.
    const cubeHand = putHandCard(game, 1, 'Borg Cube', 'cube-1')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const summary = getZoneSpellSummary(cubeHand, game.seats, game.state, game.seats[0], 'hand')
    expect(summary).toBeTruthy()
    expect(summary?.affinityFor).toBe('artifactCreatures')
    setMana(game.seats[0], { colorless: 3, white: 1, black: 1 })
    const castRes: any = castSpell(
      game.seats,
      game.state,
      1,
      cubeHand.id,
      getCardSpellDefinition(cubeHand),
      {},
      getBattlefieldTriggeredAbilities,
      {},
    )
    expect(castRes.ok, castRes.error).toBe(true)
    // ETB trigger: nothing exiled with Borg Cube yet -> exiles oppBear.
    game.drain([oppBear.id])
    const cube = game.find('cube-1')
    expect(cube).toBeTruthy()
    expect(game.zone(2, 'exileCards')).toContain(oppBear.id)

    // Below 12 charge counters: not a creature, Myr Enforcer has no flying.
    expect(derived(game, cube).typeLine).not.toContain('Creature')
    expect(derived(game, game.find('myr-1')).keywords).not.toContain('Flying')

    // Station with Myr Enforcer (power 4) puts 4 charge counters on Borg Cube.
    stationShip(game, 1, cube.id, 'myr-1')
    expect(cube.chargeCounters).toBe(4)

    // At 12+ charge counters: becomes 6/6 Artifact Creature and gives artifact creatures you control flying.
    cube.chargeCounters = 12
    expect(derived(game, cube).typeLine).toContain('Creature')
    expect(derived(game, cube).keywords).toContain('Flying')
    expect(derived(game, game.find('myr-1')).keywords).toContain('Flying')

    // Attack with Borg Cube: assimilates oppBear from exile under your control with a +1/+1 counter as Borg artifact creature!
    readyToAttack(game, 1, cube)
    game.attack(cube.id)
    // Attack trigger has up-to-one optional target (decline; single exiled creature oppBear auto-assimilates).
    game.drain(['decline'])
    const assimilated = game.find(oppBear.id)
    expect(assimilated).toBeTruthy()
    expect(game.seatOf(oppBear.id)).toBe(1)
    expect(assimilated.plusOneCounters).toBe(1)
    const assimChars = derived(game, assimilated)
    expect(assimChars.typeLine).toContain('Artifact')
    expect(assimChars.typeLine).toContain('Creature')
    expect(assimChars.typeLine).toContain('Borg')
    expect(assimChars.typeLine).not.toContain('Bear')
  })

  it('2. Borg Scout Sphere: ETB draw a card, 6+ artifact creatures you control have flying', () => {
    const game = familyTable(cards)
    putLibraryCard(game, 1, 'Island', 'lib-1')
    const myr = game.put(1, 'Myr Enforcer', 'myr-1')
    const giant = game.put(1, 'Hill Giant', 'giant-1')
    game.run('Borg Scout Sphere')
    expect(game.zone(1, 'handCards')).toContain('lib-1')

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Borg Scout Sphere')
    expect(derived(game, myr).keywords).not.toContain('Flying')
    expect(derived(game, ship).typeLine).not.toContain('Creature')

    // Station with Myr (4) + Hill Giant (3) -> 7 >= 6.
    stationShip(game, 1, ship.id, myr.id)
    stationShip(game, 1, ship.id, giant.id)
    expect(ship.chargeCounters).toBe(7)
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, myr).keywords).toContain('Flying')
    expect(derived(game, giant).keywords).not.toContain('Flying')
  })

  it('3. Class-4 Tactical Cube: ETB creates two 1/1 Borgs, 7+ flying and artifact creatures get +1/+1', () => {
    const game = familyTable(cards)
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')
    game.run('Class-4 Tactical Cube')
    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(2)
    expect(derived(game, borgs[0])).toMatchObject({ power: 1, toughness: 1 })

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Class-4 Tactical Cube')
    // Below 7+: no +1/+1 buff yet.
    ship.chargeCounters = 6
    expect(derived(game, borgs[0])).toMatchObject({ power: 1, toughness: 1 })
    expect(derived(game, ship).typeLine).not.toContain('Creature')

    // At 7+: flying + artifact creatures get +1/+1 (nonartifact Bear does not).
    stationShip(game, 1, ship.id, bear.id)
    expect(ship.chargeCounters).toBe(8)
    expect(derived(game, ship)).toMatchObject({ power: 5, toughness: 5 })
    expect(derived(game, ship).keywords).toContain('Flying')
    expect(derived(game, borgs[0])).toMatchObject({ power: 2, toughness: 2 })
    expect(derived(game, bear)).toMatchObject({ power: 2, toughness: 2 })
  })

  it('4. Class-F Shuttlecraft: {T} adds any color, 6+ flying and vigilance', () => {
    const game = familyTable(cards)
    const ship = game.put(1, 'Class-F Shuttlecraft', 'shuttle-1')
    setMana(game.seats[0], {})
    const res: any = activateLandAbility(
      game.seats,
      game.state,
      1,
      ship.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'blue',
    )
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)

    expect(derived(game, ship).typeLine).not.toContain('Creature')
    expect(derived(game, ship).keywords).not.toContain('Flying')
    ship.chargeCounters = 6
    const chars = derived(game, ship)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it('5. D-7 Battle Cruiser: 3+ beginning of combat makes 2/1 haste Klingon Warrior sacrificed at end step; 8+ flying', () => {
    const game = familyTable(cards)
    const ship = game.put(1, 'D-7 Battle Cruiser', 'd7-1')
    const giant = game.put(1, 'Hill Giant', 'giant-1')

    // Below 3+: beginning of combat does NOT trigger.
    game.step('precombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Klingon Warrior')).toHaveLength(0)

    // Back to main, station with Hill Giant (power 3) -> 3 charge counters.
    game.state.step = 'precombatMain'
    stationShip(game, 1, ship.id, giant.id)
    expect(ship.chargeCounters).toBe(3)
    expect(derived(game, ship).typeLine).not.toContain('Creature')

    // Beginning of combat at 3+: creates 2/1 red Klingon Warrior with haste.
    game.step('precombatMain', 1)
    game.drain()
    const tokens = game.tokens(1, 'Klingon Warrior')
    expect(tokens).toHaveLength(1)
    expect(derived(game, tokens[0])).toMatchObject({ power: 2, toughness: 1 })
    expect(derived(game, tokens[0]).keywords).toContain('Haste')

    // Beginning of next end step: sacrifices the token.
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Klingon Warrior')).toHaveLength(0)

    // At 8+: becomes 3/3 Artifact Creature with flying.
    ship.chargeCounters = 8
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, ship).keywords).toContain('Flying')
  })

  it('6. Deep Space 9: ETB and upkeep exile top 4 and put permanents onto battlefield; 9+ buffs creatures +3/+3 without becoming a creature', () => {
    const game = familyTable(cards)
    // Top 4 (pushed bottom-to-top): Opt (instant), Shock (instant), Sol Ring (artifact), Grizzly Bears (creature).
    putLibraryCard(game, 1, 'Plains', 'lib-keep-1')
    putLibraryCard(game, 1, 'Opt', 'ds9-opt')
    putLibraryCard(game, 1, 'Shock', 'ds9-shock')
    putLibraryCard(game, 1, 'Sol Ring', 'ds9-ring')
    putLibraryCard(game, 1, 'Grizzly Bears', 'ds9-bear')

    game.run('Deep Space 9')
    // Permanents entered battlefield; instants stayed in exile.
    expect(game.find('ds9-ring')).toBeTruthy()
    expect(game.find('ds9-bear')).toBeTruthy()
    expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['ds9-opt', 'ds9-shock']))

    const ds9 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Deep Space 9')
    // Upkeep trigger also works.
    putLibraryCard(game, 1, 'Island', 'ds9-island')
    game.step('untap', 1)
    game.drain()
    expect(game.find('ds9-island')).toBeTruthy()

    // Below 9+: no +3/+3.
    ds9.chargeCounters = 8
    expect(derived(game, game.find('ds9-bear'))).toMatchObject({ power: 2, toughness: 2 })

    // At 9+: creatures get +3/+3, AND Deep Space 9 does NOT become a creature (CR 722.2a, no P/T)!
    ds9.chargeCounters = 9
    expect(derived(game, game.find('ds9-bear'))).toMatchObject({ power: 5, toughness: 5 })
    expect(derived(game, ds9).typeLine).not.toContain('Creature')
    expect(derived(game, ds9).power).toBeNull()
  })

  it('7. Enterprise NX-01: ETB taps opponent creature and puts stun counter; 6+ flying, vigilance', () => {
    const game = familyTable(cards)
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    const ownBear = game.put(1, 'Grizzly Bears', 'own-bear')

    // Cast targeting opponent's creature.
    game.run('Enterprise NX-01', {}, {}, [oppBear.id])
    expect(oppBear.rotation).toBe(90)
    expect(oppBear.stunCounters).toBe(1)
    expect(ownBear.rotation ?? 0).toBe(0)

    const nx = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Enterprise NX-01')
    nx.chargeCounters = 6
    const chars = derived(game, nx)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it('8. H.M.S. Bounty, Unlikely Timeship: ETB optional Whale tutor; 8+ combat damage draws and grants extra turn once per game if you control a Whale', () => {
    const game = familyTable(cards)
    putLibraryCard(game, 1, 'Colossal Whale', 'whale-lib')
    putLibraryCard(game, 1, 'Island', 'draw-1')
    putLibraryCard(game, 1, 'Plains', 'draw-2')

    // ETB: accept may -> search for Colossal Whale.
    game.run('H.M.S. Bounty, Unlikely Timeship', {}, {}, ['yes', 'whale-lib'])
    expect(game.zone(1, 'handCards')).toContain('whale-lib')

    const bounty = game.seats[0].battlefieldCards.find((c: any) => c.name === 'H.M.S. Bounty, Unlikely Timeship')
    bounty.chargeCounters = 8
    readyToAttack(game, 1, bounty)
    expect(derived(game, bounty).typeLine).toContain('Creature')
    expect(derived(game, bounty).keywords).toContain('Flying')

    // Combat damage WITHOUT controlling a Whale: draws a card, NO extra turn.
    const handBefore = game.seats[0].handCards.length
    game.attack(bounty.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.state.extraTurnSeatIds).toHaveLength(0)

    // Combat damage WITH a Whale on board and haven't begun an extra turn this game -> extra turn queued!
    game.put(1, 'Colossal Whale', 'whale-bf')
    readyToAttack(game, 1, bounty)
    game.state.step = 'precombatMain'
    game.attack(bounty.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.state.extraTurnSeatIds).toContain(1)

    // Advance into the extra turn -> marks seat 1 as having begun an extra turn this game!
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(1)
    expect(game.state.isExtraTurn).toBe(true)

    // Deal combat damage again during/after having begun an extra turn -> draws, NO second extra turn!
    putLibraryCard(game, 1, 'Swamp', 'draw-3')
    readyToAttack(game, 1, bounty)
    game.attack(bounty.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.state.extraTurnSeatIds).toHaveLength(0)
  })

  it("9. I.K.S. Negh'Var, Imperial Flagship: Klingons and Warriors you control have vigilance; 10+ flying, vigilance", () => {
    const game = familyTable(cards)
    const ship = game.put(1, "I.K.S. Negh'Var, Imperial Flagship", 'neghvar')
    const klingon = game.put(1, 'Chancellor Gorkon', 'gorkon')
    const warrior = game.put(1, 'Elvish Warrior', 'elf-warrior')
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')
    const oppWarrior = game.put(2, 'Elvish Warrior', 'opp-warrior')

    expect(derived(game, klingon).keywords).toContain('Vigilance')
    expect(derived(game, warrior).keywords).toContain('Vigilance')
    expect(derived(game, bear).keywords).not.toContain('Vigilance')
    expect(derived(game, oppWarrior).keywords).not.toContain('Vigilance')

    ship.chargeCounters = 10
    const chars = derived(game, ship)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it("10. K't'inga-Class Battle Cruiser: enters or attacks gives 1 or 2 target Klingons/Warriors flying until EOT; 4+ flying", () => {
    const game = familyTable(cards)
    const k1 = game.put(1, 'Chancellor Gorkon', 'k1')
    const w1 = game.put(1, 'Elvish Warrior', 'w1')
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')

    game.run("K't'inga-Class Battle Cruiser", {}, {}, [[k1.id, w1.id]])
    expect(derived(game, k1).keywords).toContain('Flying')
    expect(derived(game, w1).keywords).toContain('Flying')
    expect(derived(game, bear).keywords).not.toContain('Flying')

    // End of turn clears granted flying.
    nextTurn(game)
    expect(derived(game, k1).keywords).not.toContain('Flying')

    // Back to seat 1's turn, station to 4+ and attack -> triggers again.
    nextTurn(game)
    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === "K't'inga-Class Battle Cruiser")
    ship.chargeCounters = 4
    readyToAttack(game, 1, ship)
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, ship).keywords).toContain('Flying')
    game.attack(ship.id)
    game.drain([[w1.id]])
    expect(derived(game, w1).keywords).toContain('Flying')
  })

  it("11. K'Vort-Class Raider: during your turn this Spacecraft and your creatures have hexproof; 4+ flying, menace, haste", () => {
    const game = familyTable(cards)
    const ship = game.put(1, "K'Vort-Class Raider", 'kvort')
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')

    // Seat 1's turn: both have hexproof.
    expect(derived(game, ship).keywords).toContain('Hexproof')
    expect(derived(game, bear).keywords).toContain('Hexproof')

    // Opponent's turn: neither has hexproof.
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    expect(derived(game, ship).keywords).not.toContain('Hexproof')
    expect(derived(game, bear).keywords).not.toContain('Hexproof')

    ship.chargeCounters = 4
    const chars = derived(game, ship)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Menace', 'Haste']))
  })

  it('12. Oberth-Class Starship: ETB searches for basic Plains to hand; 6+ flying', () => {
    const game = familyTable(cards)
    putLibraryCard(game, 1, 'Plains', 'plains-lib')
    putLibraryCard(game, 1, 'Island', 'island-lib')

    game.run('Oberth-Class Starship', {}, {}, ['plains-lib'])
    expect(game.zone(1, 'handCards')).toContain('plains-lib')
    expect(game.zone(1, 'mainDeck')).toContain('island-lib')

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Oberth-Class Starship')
    ship.chargeCounters = 6
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, ship).keywords).toContain('Flying')
  })

  it("13. Queen's Diamond: {T} adds chosen color per charge counter for commander only; 8+ flying, vigilance, haste", () => {
    const game = familyTable(cards)
    const diamond = game.put(1, "Queen's Diamond", 'diamond-1')
    diamond.chargeCounters = 5

    setMana(game.seats[0], {})
    const res: any = activateLandAbility(
      game.seats,
      game.state,
      1,
      diamond.id,
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'green',
    )
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(0)
    expect(game.seats[0].restrictedManaCounters?.commander?.green).toBe(5)

    // Cannot spend commander-only mana on a regular non-commander spell.
    const bear = putHandCard(game, 1, 'Grizzly Bears', 'bear-hand')
    const failCast: any = castSpell(game.seats, game.state, 1, bear.id, getCardSpellDefinition(bear), {}, [], {}, getBattlefieldTriggeredAbilities)
    expect(failCast.ok).toBe(false)

    // CAN spend commander-only mana to cast your commander from the command zone!
    const cmdr = { ...structuredClone(cards.get('Grizzly Bears')), id: 'cmdr-bear', ownerSeatId: 1 }
    game.seats[0].commanderCard = cmdr
    const okCast: any = castSpell(
      game.seats,
      game.state,
      1,
      cmdr.id,
      getCardSpellDefinition(cmdr),
      {},
      [],
      { sourceZone: 'commander' },
      getBattlefieldTriggeredAbilities,
    )
    expect(okCast.ok, okCast.error).toBe(true)

    diamond.chargeCounters = 8
    const chars = derived(game, diamond)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance', 'Haste']))
  })

  it('14. Romulan Bird-of-Prey: Cloaking Device hexproof while noncreature; noncreature spell adds 2 charge counters only while noncreature; 8+ flying', () => {
    const game = familyTable(cards)
    const bop = game.put(1, 'Romulan Bird-of-Prey', 'bop-1')
    bop.chargeCounters = 0

    // Noncreature: has hexproof.
    expect(derived(game, bop).typeLine).not.toContain('Creature')
    expect(derived(game, bop).keywords).toContain('Hexproof')

    // Cast noncreature spell (Sol Ring) -> +2 charge counters.
    game.run('Sol Ring')
    expect(bop.chargeCounters).toBe(2)

    // Cast creature spell (Grizzly Bears) -> no charge counters.
    game.run('Grizzly Bears')
    expect(bop.chargeCounters).toBe(2)

    // Reach 8 charge counters -> becomes creature, loses Cloaking Device hexproof, gains flying.
    bop.chargeCounters = 8
    const chars = derived(game, bop)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toContain('Flying')
    expect(chars.keywords).not.toContain('Hexproof')

    // Casting another noncreature spell while it IS a creature does NOT add charge counters!
    game.run('Opt')
    expect(bop.chargeCounters).toBe(8)
  })

  it('15. S.S. Botany Bay: {T} exiles opponent gy card (mandatory) + optional own gy card linked; 8+ combat damage returns owned exiled creatures', () => {
    const game = familyTable(cards)
    const bay = game.put(1, 'S.S. Botany Bay', 'bay-1')
    const oppBear = putGraveyardCard(game, 2, 'Grizzly Bears', 'opp-gy-bear')
    const oppLand = putGraveyardCard(game, 2, 'Plains', 'opp-gy-land')
    const ownBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'own-gy-bear')
    const ownOpt = putGraveyardCard(game, 1, 'Opt', 'own-gy-opt')

    // Activate {T}: opponent chooses oppBear (mandatory), you choose ownBear.
    game.act(bay.id, {}, [oppBear.id, ownBear.id])
    expect(game.zone(2, 'exileCards')).toContain(oppBear.id)
    expect(game.zone(1, 'exileCards')).toContain(ownBear.id)

    // Activate again (untap): opponent's single remaining gy card oppLand auto-exiles, you choose ownOpt.
    bay.rotation = 0
    game.act(bay.id, {}, [ownOpt.id])
    expect(game.zone(2, 'exileCards')).toContain(oppLand.id)
    expect(game.zone(1, 'exileCards')).toContain(ownOpt.id)

    // Station to 8+ and deal combat damage to opponent: returns ONLY ownBear (creature you own exiled with it), NOT oppBear or ownOpt!
    bay.chargeCounters = 8
    readyToAttack(game, 1, bay)
    game.attack(bay.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.find(ownBear.id)).toBeTruthy()
    expect(game.zone(1, 'exileCards')).toContain(ownOpt.id)
    expect(game.zone(2, 'exileCards')).toContain(oppBear.id)
  })

  it('16. Sarcophagus, Ship of the Dead: other creatures get +1/+0; creature dies puts charge counter only while noncreature; 10+ flying', () => {
    const game = familyTable(cards)
    const sarc = game.put(1, 'Sarcophagus, Ship of the Dead', 'sarc-1')
    const ownBear = game.put(1, 'Grizzly Bears', 'own-bear')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    expect(derived(game, ownBear)).toMatchObject({ power: 3, toughness: 2 })
    expect(derived(game, oppBear)).toMatchObject({ power: 2, toughness: 2 })

    // Creature dies while Sarcophagus is not a creature -> +1 charge counter.
    game.kill(oppBear.id)
    game.drain()
    expect(sarc.chargeCounters).toBe(1)

    // At 10+: becomes 4/4 Artifact Creature with flying (does NOT buff itself because "Other").
    sarc.chargeCounters = 10
    const chars = derived(game, sarc)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toContain('Flying')
    expect(chars).toMatchObject({ power: 4, toughness: 4 })

    // Creature dies while Sarcophagus IS a creature -> intervening-if false, no charge counter!
    game.kill(ownBear.id)
    game.drain()
    expect(sarc.chargeCounters).toBe(10)
  })

  it('17. Shuttlecraft Galileo: landfall creates 1/1 Officer; 6+ attack gives up to 7 attacking creatures flying until EOT', () => {
    const game = familyTable(cards)
    const galileo = game.put(1, 'Shuttlecraft Galileo', 'galileo-1')
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')
    const plains = putHandCard(game, 1, 'Plains', 'plains-1')

    playLand(game, 1, plains.id)
    game.drain()
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(1)
    expect(derived(game, officers[0])).toMatchObject({ power: 1, toughness: 1 })

    // Station to 6+ and attack with Galileo + Bear -> Bear gains flying until EOT.
    galileo.chargeCounters = 6
    readyToAttack(game, 1, galileo)
    readyToAttack(game, 1, bear)
    game.attack(galileo.id, bear.id)
    game.drain([[bear.id]])
    expect(derived(game, bear).keywords).toContain('Flying')
    expect(derived(game, galileo).keywords).toContain('Flying')
  })

  it('18. Starship Enterprise: landfall adds 4 charge counters; 16+ flying and combat damage draws that many cards', () => {
    const game = familyTable(cards)
    const ent = game.put(1, 'Starship Enterprise', 'ent-1')
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Island', `lib-${i}`)

    const plains = putHandCard(game, 1, 'Plains', 'plains-1')
    playLand(game, 1, plains.id)
    game.drain()
    expect(ent.chargeCounters).toBe(4)
    expect(derived(game, ent).typeLine).not.toContain('Creature')

    ent.chargeCounters = 16
    readyToAttack(game, 1, ent)
    expect(derived(game, ent).typeLine).toContain('Creature')
    expect(derived(game, ent).keywords).toContain('Flying')

    const handBefore = game.seats[0].handCards.length
    game.attack(ent.id)
    game.dealCombatDamage()
    game.drain()
    // 4 power -> draws 4 cards.
    expect(game.seats[0].handCards.length).toBe(handBefore + 4)
  })

  it('19. Suurok-Class Science Vessel: ETB draws a card; 5+ flying', () => {
    const game = familyTable(cards)
    putLibraryCard(game, 1, 'Island', 'suurok-draw')
    game.run('Suurok-Class Science Vessel')
    expect(game.zone(1, 'handCards')).toContain('suurok-draw')

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Suurok-Class Science Vessel')
    expect(derived(game, ship).typeLine).not.toContain('Creature')
    ship.chargeCounters = 5
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, ship).keywords).toContain('Flying')
  })

  it("20. Transwarp Hub: ETB mills 5 and takes up to 2 artifacts to hand; 3+ {T} makes target creature unblockable without becoming a creature", () => {
    const game = familyTable(cards)
    // Push 5 cards (top of library is last): 3 artifacts + 2 non-artifacts.
    putLibraryCard(game, 1, 'Plains', 'm1')
    putLibraryCard(game, 1, 'Island', 'm2')
    putLibraryCard(game, 1, 'Sol Ring', 'm-art-1')
    putLibraryCard(game, 1, 'Ornithopter', 'm-art-2')
    putLibraryCard(game, 1, 'Myr Enforcer', 'm-art-3')

    game.run('Transwarp Hub', {}, {}, [['m-art-1', 'm-art-2']])
    expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['m-art-1', 'm-art-2']))
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2', 'm-art-3']))

    const hub = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Transwarp Hub')
    const bear = game.put(1, 'Grizzly Bears', 'bear-1')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Below 3 charge counters: {T} ability cannot be activated!
    const failAct = game.activate(hub.id, { targetCardId: bear.id })
    expect(failAct.ok).toBe(false)

    // At 3+ charge counters: still NOT a creature (no P/T), and {T} makes bear unblockable!
    hub.chargeCounters = 3
    expect(derived(game, hub).typeLine).not.toContain('Creature')
    game.act(hub.id, { targetCardId: bear.id })
    expect(derived(game, bear).keywords).toContain("Can't be blocked")

    // Verify blocker declaration is rejected.
    readyToAttack(game, 1, bear)
    game.attack(bear.id)
    const blockRes: any = declareBlocker(game.seats, game.state, 2, oppBear.id, bear.id)
    expect(blockRes.ok).toBe(false)
  })

  it('21. Type-03 Borg Vessel: artifact spells cost {1} less; 7+ flying and spell cast creates 1/1 Borg token', () => {
    const game = familyTable(cards)
    const vessel = game.put(1, 'Type-03 Borg Vessel', 'vessel-1')
    const ringHand = putHandCard(game, 1, 'Sol Ring', 'ring-hand')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const summary = getZoneSpellSummary(ringHand, game.seats, game.state, game.seats[0], 'hand')
    expect(summary).toBeTruthy()

    // Sol Ring costs {1}, reduced to {0} by Type-03 Borg Vessel!
    setMana(game.seats[0], {})
    const freeCast: any = castSpell(game.seats, game.state, 1, ringHand.id, getCardSpellDefinition(ringHand), {}, [], {}, getBattlefieldTriggeredAbilities)
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    // Below 7+: no Borg token created.
    expect(game.tokens(1, 'Borg')).toHaveLength(0)

    // At 7+: flying + casting any spell creates a 1/1 Borg token.
    vessel.chargeCounters = 7
    expect(derived(game, vessel).typeLine).toContain('Creature')
    expect(derived(game, vessel).keywords).toContain('Flying')
    game.run('Opt')
    expect(game.tokens(1, 'Borg')).toHaveLength(1)
  })

  it('22. U.S.S. Cerritos, Following Up: ETB creates two 1/1 red Officer tokens; 6+ flying', () => {
    const game = familyTable(cards)
    game.run('U.S.S. Cerritos, Following Up')
    expect(game.tokens(1, 'Officer')).toHaveLength(2)

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Cerritos, Following Up')
    ship.chargeCounters = 6
    expect(derived(game, ship).typeLine).toContain('Creature')
    expect(derived(game, ship).keywords).toContain('Flying')
  })

  it('23. U.S.S. Defiant, Mirror Migrant: Flash, ETB phases out itself and up to one target creature you control; 8+ flying', () => {
    const game = familyTable(cards)
    const ownBear = game.put(1, 'Grizzly Bears', 'own-bear')
    const defiantHand = putHandCard(game, 1, 'U.S.S. Defiant, Mirror Migrant', 'defiant-hand')

    // Flash allows casting on opponent's turn!
    nextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    game.state.prioritySeatId = 1
    setMana(game.seats[0], { colorless: 2 })
    const summary = getZoneSpellSummary(defiantHand, game.seats, game.state, game.seats[0], 'hand')
    expect(summary).toBeTruthy()
    expect(defiantHand.keywords).toContain('Flash')
    const flashCast: any = castSpell(game.seats, game.state, 1, defiantHand.id, getCardSpellDefinition(defiantHand), {}, getBattlefieldTriggeredAbilities, {})
    expect(flashCast.ok, flashCast.error).toBe(true)
    game.drain([ownBear.id])

    const phasedIds = () => (game.seats[0].phasedOutPermanentGroups ?? [])
      .flatMap((g: any) => g.cards.map((e: any) => e.card.id))
    expect(phasedIds()).toEqual(expect.arrayContaining(['defiant-hand', ownBear.id]))
    expect(game.find('defiant-hand')).toBeUndefined()
    expect(game.find(ownBear.id)).toBeUndefined()

    // Phases back in on seat 1's next turn untap step; 8+ grants flying.
    nextTurn(game)
    const defiant = game.find('defiant-hand')
    expect(defiant).toBeTruthy()
    expect(game.find(ownBear.id)).toBeTruthy()
    defiant.chargeCounters = 8
    expect(derived(game, defiant).typeLine).toContain('Creature')
    expect(derived(game, defiant).keywords).toContain('Flying')

    // Also verify choosing 0 targets still phases out U.S.S. Defiant itself!
    const game2 = familyTable(cards)
    game2.put(1, 'Grizzly Bears', 'other-bear')
    game2.enter('U.S.S. Defiant, Mirror Migrant', 'defiant-zero')
    game2.drain(['decline'])
    expect(game2.find('defiant-zero')).toBeUndefined()
    expect(game2.find('other-bear')).toBeTruthy()
    const phased2 = (game2.seats[0].phasedOutPermanentGroups ?? [])
      .flatMap((g: any) => g.cards.map((e: any) => e.card.id))
    expect(phased2).toContain('defiant-zero')
  })

  it('24. U.S.S. Defiant, Tough Little Ship: ETB destroys up to one target artifact or enchantment; 5+ flying, hexproof', () => {
    const game = familyTable(cards)
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    game.run('U.S.S. Defiant, Tough Little Ship', {}, {}, [oppRing.id])
    expect(game.find(oppRing.id)).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain(oppRing.id)

    const ship = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Defiant, Tough Little Ship')
    ship.chargeCounters = 5
    const chars = derived(game, ship)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Hexproof']))
  })

  it('25. U.S.S. Discovery, at Black Alert: enters or attacks discover 5; 6+ flying', () => {
    const game = familyTable(cards)
    putLibraryCard(game, 1, 'Grizzly Bears', 'disc-bear')
    putLibraryCard(game, 1, 'Plains', 'disc-land')

    game.run('U.S.S. Discovery, at Black Alert')
    expect(game.seats[0].pendingDiscover?.card?.id).toBe('disc-bear')
    const discRes: any = resolveDiscover(game.seats[0], 'hand')
    expect(discRes.ok, discRes.error).toBe(true)
    expect(game.zone(1, 'handCards')).toContain('disc-bear')

    // Attack at 6+ triggers discover 5 again!
    putLibraryCard(game, 1, 'Sol Ring', 'disc-ring')
    const disc = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Discovery, at Black Alert')
    disc.chargeCounters = 6
    readyToAttack(game, 1, disc)
    expect(derived(game, disc).keywords).toContain('Flying')
    game.attack(disc.id)
    game.drain()
    expect(game.seats[0].pendingDiscover?.card?.id).toBe('disc-ring')
  })

  it('26. U.S.S. Enterprise-A, Free Spirit: Ward {2}, ETB creates three 1/1 red Officer tokens; 6+ flying, lifelink', () => {
    const game = familyTable(cards)
    game.run('U.S.S. Enterprise-A, Free Spirit')
    expect(game.tokens(1, 'Officer')).toHaveLength(3)

    const entA = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Enterprise-A, Free Spirit')
    entA.keywordValues = { Ward: 2 }
    entA.chargeCounters = 6
    const chars = derived(game, entA)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Ward', 'Flying', 'Lifelink']))

    // Opponent targets Enterprise-A with Doom Blade and declines Ward {2} -> countered!
    nextTurn(game)
    const blade = putHandCard(game, 2, 'Doom Blade', 'opp-blade')
    setMana(game.seats[1], { colorless: 1, black: 1 })
    const castBlade: any = castSpell(game.seats, game.state, 2, blade.id, getCardSpellDefinition(blade), { targetCardId: entA.id }, getBattlefieldTriggeredAbilities, {})
    expect(castBlade.ok, castBlade.error).toBe(true)
    // Ward trigger is on top of stack; resolve it to present the Ward {2} payment prompt.
    game.resolve()
    expect(game.state.pendingWardPayment).toBeTruthy()
    const wardRes: any = resolveWardPayment(game.seats, game.state, 2, false)
    expect(wardRes.ok, wardRes.error).toBe(true)
    game.drain()
    expect(game.find(entA.id)).toBeTruthy()
  })

  it('27. U.S.S. Enterprise-C, Time-Tossed: enters or dies (creature or noncreature) optional wheel hand for same count; 3+ flying', () => {
    const game = familyTable(cards)
    putHandCard(game, 1, 'Plains', 'h1')
    putHandCard(game, 1, 'Island', 'h2')
    putLibraryCard(game, 1, 'Swamp', 'd1')
    putLibraryCard(game, 1, 'Mountain', 'd2')
    putLibraryCard(game, 1, 'Forest', 'd3')
    putLibraryCard(game, 1, 'Opt', 'd4')

    // Enters: accept may -> discards 2, draws 2.
    game.run('U.S.S. Enterprise-C, Time-Tossed', {}, {}, ['yes'])
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
    expect(game.seats[0].handCards).toHaveLength(2)

    // Dies as a NONCREATURE artifact (< 3 charge counters): STILL triggers "dies" (CR 700.4)!
    const entC = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Enterprise-C, Time-Tossed')
    expect(derived(game, entC).typeLine).not.toContain('Creature')
    const events: any[] = []
    destroyForRules(game.seats, game.state, findBattlefieldCard(game.seats, entC.id), {}, events)
    game.trigger(events)
    game.drain(['yes'])
    // Discarded the 2 drawn cards and drew 2 fresh ones.
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.zone(1, 'graveyardCards')).toContain(entC.id)

    // Also verify 3+ makes it a flying creature and dying as a creature triggers ONCE (not twice).
    const entC2 = game.put(1, 'U.S.S. Enterprise-C, Time-Tossed', 'entc-2')
    entC2.chargeCounters = 3
    expect(derived(game, entC2).typeLine).toContain('Creature')
    expect(derived(game, entC2).keywords).toContain('Flying')
    game.kill(entC2.id)
    expect(game.stacked(entC2.id)).toBe(1)
    game.drain(['no'])
  })

  it('28. U.S.S. Enterprise-D, Galaxy-Class: first time each turn charge counters put on it impulse-exiles top card playable this turn; 7+ flying, vigilance', () => {
    const game = familyTable(cards)
    const entD = game.put(1, 'U.S.S. Enterprise-D, Galaxy-Class', 'entd-1')
    const b1 = game.put(1, 'Grizzly Bears', 'b1')
    const b2 = game.put(1, 'Grizzly Bears', 'b2')
    putLibraryCard(game, 1, 'Sol Ring', 'top-2')
    putLibraryCard(game, 1, 'Plains', 'top-1')

    // First station this turn puts 2 charge counters -> triggers and exiles top-1 playable this turn!
    stationShip(game, 1, entD.id, b1.id)
    expect(entD.chargeCounters).toBe(2)
    expect(game.zone(1, 'exileCards')).toContain('top-1')
    const exiledTop = game.seats[0].exileCards.find((c: any) => c.id === 'top-1')
    expect(exiledTop?.landImpulsePermission).toBeTruthy()

    // Second station SAME turn -> does NOT trigger again!
    stationShip(game, 1, entD.id, b2.id)
    expect(entD.chargeCounters).toBe(4)
    expect(game.zone(1, 'exileCards')).not.toContain('top-2')

    // Next turn of seat 1: triggers again!
    nextTurn(game)
    nextTurn(game)
    const b3 = game.put(1, 'Hill Giant', 'b3')
    stationShip(game, 1, entD.id, b3.id)
    expect(entD.chargeCounters).toBe(7)
    expect(game.zone(1, 'exileCards')).toContain('top-2')

    const chars = derived(game, entD)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it('29. U.S.S. Enterprise-E, Sovereign: ETB destroys all tapped creatures (and leaves untapped creatures); 8+ flying, vigilance', () => {
    const game = familyTable(cards)
    const tappedOwn = game.put(1, 'Grizzly Bears', 'tapped-own')
    tappedOwn.rotation = 90
    const tappedOpp = game.put(2, 'Hill Giant', 'tapped-opp')
    tappedOpp.rotation = 90
    const untappedOpp = game.put(2, 'Grizzly Bears', 'untapped-opp')

    game.run('U.S.S. Enterprise-E, Sovereign')
    expect(game.find('tapped-own')).toBeUndefined()
    expect(game.find('tapped-opp')).toBeUndefined()
    expect(game.find('untapped-opp')).toBeTruthy()

    const entE = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Enterprise-E, Sovereign')
    entE.chargeCounters = 8
    const chars = derived(game, entE)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it('30. U.S.S. Excelsior, Cutting Edge: ETB destroys target tapped creature an opponent controls; 8+ flying', () => {
    const game = familyTable(cards)
    const tappedOpp = game.put(2, 'Hill Giant', 'tapped-opp')
    tappedOpp.rotation = 90
    const untappedOpp = game.put(2, 'Grizzly Bears', 'untapped-opp')

    game.run('U.S.S. Excelsior, Cutting Edge', {}, {}, [tappedOpp.id])
    expect(game.find(tappedOpp.id)).toBeUndefined()
    expect(game.find(untappedOpp.id)).toBeTruthy()

    const exc = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Excelsior, Cutting Edge')
    exc.chargeCounters = 8
    expect(derived(game, exc).typeLine).toContain('Creature')
    expect(derived(game, exc).keywords).toContain('Flying')
  })

  it('31. U.S.S. Farragut, Bold Explorer: landfall puts creature from hand with permanent haste, bottoms it at next end step and draws; 7+ flying', () => {
    const game = familyTable(cards)
    const farragut = game.put(1, 'U.S.S. Farragut, Bold Explorer', 'farragut-1')
    const dragonHand = putHandCard(game, 1, 'Shivan Dragon', 'dragon-1')
    const plains = putHandCard(game, 1, 'Plains', 'plains-1')
    putLibraryCard(game, 1, 'Island', 'farragut-draw')

    playLand(game, 1, plains.id)
    game.drain([dragonHand.id])

    const dragon = game.find('dragon-1')
    expect(dragon).toBeTruthy()
    expect(derived(game, dragon).keywords).toContain('Haste')

    // At the beginning of the next end step: dragon goes to bottom of library and you draw a card!
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.find('dragon-1')).toBeUndefined()
    expect(game.seats[0].mainDeck[0]?.id).toBe('dragon-1')
    expect(game.zone(1, 'handCards')).toContain('farragut-draw')

    farragut.chargeCounters = 7
    expect(derived(game, farragut).typeLine).toContain('Creature')
    expect(derived(game, farragut).keywords).toContain('Flying')
  })

  it('32. U.S.S. Prometheus, Prototype: artifact creature with flying at 4+; 8+ Multivector Assault Mode damages each other opponent', () => {
    const game = familyTable(cards)
    // Add a 3rd player (seat 3) to test "each other opponent"!
    const seat3 = structuredClone(game.seats[1])
    seat3.id = 3
    seat3.name = 'Seat 3'
    seat3.lifeTotal = 40
    seat3.battlefieldCards = []
    seat3.handCards = []
    seat3.graveyardCards = []
    seat3.exileCards = []
    seat3.mainDeck = []
    game.seats.push(seat3)

    const prom = game.put(1, 'U.S.S. Prometheus, Prototype', 'prom-1')
    readyToAttack(game, 1, prom)

    // At 3 charge counters: NOT a creature yet.
    prom.chargeCounters = 3
    expect(derived(game, prom).typeLine).not.toContain('Creature')

    // At 4 charge counters: IS a 6/6 Artifact Creature with flying! (NOT waiting until 8+!)
    prom.chargeCounters = 4
    const chars4 = derived(game, prom)
    expect(chars4.typeLine).toContain('Creature')
    expect(chars4).toMatchObject({ power: 6, toughness: 6 })
    expect(chars4.keywords).toContain('Flying')

    // Combat damage at 4 charge counters (< 8+): deals 6 to seat 2, NO Multivector Assault Mode damage to seat 3!
    const life2Before = game.seats[1].lifeTotal
    const life3Before = game.seats[2].lifeTotal
    game.attack(prom.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(life2Before - 6)
    expect(game.seats[2].lifeTotal).toBe(life3Before)

    // At 8+ charge counters: deals 6 combat damage to seat 2 AND 6 damage to seat 3!
    prom.chargeCounters = 8
    readyToAttack(game, 1, prom)
    game.state.step = 'precombatMain'
    game.attack(prom.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(life2Before - 12)
    expect(game.seats[2].lifeTotal).toBe(life3Before - 6)
  })

  it("33. U.S.S. Reliant, From Hell's Heart: enters or deals combat damage returns MV <= 4 creature from your graveyard with finality counter; 10+ flying", () => {
    const game = familyTable(cards)
    const gyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
    const gyDragon = putGraveyardCard(game, 1, 'Shivan Dragon', 'gy-dragon') // MV 6 > 4

    // Enters: returns gyBear with finality counter (gyDragon MV 6 is illegal).
    game.run("U.S.S. Reliant, From Hell's Heart", {}, {}, [gyBear.id])
    expect(game.find(gyBear.id)).toBeTruthy()
    expect(game.find(gyBear.id).finalityCounters).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(gyDragon.id)

    // Combat damage at 10+: returns another MV <= 4 creature with a finality counter!
    const gyGiant = putGraveyardCard(game, 1, 'Hill Giant', 'gy-giant')
    const reliant = game.seats[0].battlefieldCards.find((c: any) => c.name === "U.S.S. Reliant, From Hell's Heart")
    reliant.chargeCounters = 10
    readyToAttack(game, 1, reliant)
    expect(derived(game, reliant).keywords).toContain('Flying')
    game.attack(reliant.id)
    game.dealCombatDamage()
    game.drain([gyGiant.id])
    expect(game.find(gyGiant.id)).toBeTruthy()
    expect(game.find(gyGiant.id).finalityCounters).toBe(1)
  })

  it('34. U.S.S. Stargazer, Here and There: 6+ flying and Picard Maneuver makes tapped attacking 4/3 flying Spacecraft Illusion exiled at end of combat', () => {
    const game = familyTable(cards)
    const sg = game.put(1, 'U.S.S. Stargazer, Here and There', 'sg-1')
    sg.chargeCounters = 6
    readyToAttack(game, 1, sg)
    expect(derived(game, sg).typeLine).toContain('Creature')
    expect(derived(game, sg).keywords).toContain('Flying')

    game.attack(sg.id)
    drainWithCap(game)
    const illusions = game.tokens(1, 'Spacecraft Illusion')
    expect(illusions).toHaveLength(1)
    const illusion = illusions[0]
    expect(illusion.rotation).toBe(90)
    expect(derived(game, illusion)).toMatchObject({ power: 4, toughness: 3 })
    expect(derived(game, illusion).keywords).toContain('Flying')
    expect(game.state.attackers.some((a: any) => a.cardId === illusion.id)).toBe(true)

    // Deal combat damage, then advance to end of combat -> token is exiled.
    game.dealCombatDamage()
    game.drain()
    const adv: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    game.drain()
    expect(game.find(illusion.id)).toBeUndefined()
  })

  it('35. U.S.S. Voyager, Lone Wanderer: ETB reveals until 2 lands, puts them onto battlefield tapped and rest on bottom random; 8+ flying, vigilance', () => {
    const game = familyTable(cards)
    // Stack library (top is last): Opt -> Plains -> Shock -> Island -> Mountain.
    putLibraryCard(game, 1, 'Mountain', 'voy-keep')
    putLibraryCard(game, 1, 'Island', 'voy-land-2')
    putLibraryCard(game, 1, 'Shock', 'voy-shock')
    putLibraryCard(game, 1, 'Plains', 'voy-land-1')
    putLibraryCard(game, 1, 'Opt', 'voy-opt')

    game.run('U.S.S. Voyager, Lone Wanderer')
    const l1 = game.find('voy-land-1')
    const l2 = game.find('voy-land-2')
    expect(l1).toBeTruthy()
    expect(l2).toBeTruthy()
    expect(l1.rotation).toBe(90)
    expect(l2.rotation).toBe(90)
    // Opt and Shock went to bottom of library (under Mountain).
    expect(game.seats[0].mainDeck.at(-1)?.id).toBe('voy-keep')
    expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['voy-opt', 'voy-shock', 'voy-keep']))

    const voy = game.seats[0].battlefieldCards.find((c: any) => c.name === 'U.S.S. Voyager, Lone Wanderer')
    voy.chargeCounters = 8
    const chars = derived(game, voy)
    expect(chars.typeLine).toContain('Creature')
    expect(chars.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })
})
