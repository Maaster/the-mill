import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { dilemmasFacedThisTurn } from '../server/engine/damage-history.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
} from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P06_CARDS = [
  'Reconnaissance Partition',
  'Rok-Tahk, Budding Scientist',
  'Rutherford, Upgraded Ensign',
  'Salt Vampire',
  'Sam Kirk, Xenoanthropologist',
  'Saru, Unthreatened',
  'Saurian Explorer',
  'Savvy Profiteer',
  'Scotty, Chief Engineer',
  'Sela, Tal Shiar Paradox',
  'Seven of Nine, Tertiary Adjunct',
  'Seven of Nine, Unassimilated',
  'Species 8472',
  'Spock, Always Your Friend',
  'Spock, Voice of Reason',
  'Spot, Felis catus',
  'Starfleet Security',
  'Starfleet Spanner Jockey',
  'Storied Veteran',
  'Stratagem Emulator',
  "Subcommander T'Pol",
  'Sulu, Heroic Helmsman',
  'Sulu, Space Swashbuckler',
  'Supplementation Node',
  'Suus Mahna Practitioner',
  'Sylvia Tilly, Joy of Discovery',
  "T'Pring, Never Parted",
  'Tal Shiar Analyst',
]

const HELPER_CARDS = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Wastes',
  'Snow-Covered Plains',
  'Grizzly Bears',
  'Hill Giant',
  'Ornithopter',
  'Memnite',
  'Isamaru, Hound of Konda',
  'Shock',
  'Divination',
  'Sol Ring',
  'Short Sword',
  'Prodigal Pyromancer',
  'Rod of Ruin',
  'Borg Scout Sphere',
  'Consulate Dreadnought',
  'Shorikai, Genesis Engine',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P06_CARDS, ...HELPER_CARDS])
}, 30_000)

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function zeroMana(game: any, seatId: number) {
  const seat = game.seats[seatId - 1]
  for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 0
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function finishTurn(game: any) {
  Object.assign(game.state, { step: 'endStep', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
  for (let i = 0; i < 2; i += 1) {
    const next = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(next.ok, next.error).toBe(true)
    for (const key of Object.keys(game.state)) {
      if (!Object.hasOwn(next.turnState, key)) delete game.state[key]
    }
    Object.assign(game.state, next.turnState)
  }
}

function activateMode(game: any, seatId: number, cardId: string, abilityIndex: number, modeId: string, extra: any = {}) {
  return activateLandAbility(
    game.seats, game.state, seatId, cardId, abilityIndex,
    extra.targetCardId, extra.xValue, extra.targetSeatId,
    extra.discardCardId, extra.graveyardCardId, undefined, undefined, undefined,
    extra.additionalPermanentCostCardIds, undefined, extra.targetStackObjectId,
    extra.color, extra.colors, extra.hybrid, extra.targetCardIds,
    undefined, undefined, undefined, undefined, undefined, undefined,
    modeId, undefined, extra.costPayments, extra.sourceCounterRemovals,
  ) as any
}

function castFromSeat(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

describe('TRK/TRC Stage B — Package P06: Creatures (part 6/7, 28 cards)', () => {
  it('1. Reconnaissance Partition: enters with 2 charge counters, removes any counter for basic land search or draw, rejects when no counters', () => {
    const game = familyTable(cards) as any
    const libPlains = putLibraryCard(game, 1, 'Plains', 'lib-plains')
    putLibraryCard(game, 1, 'Island', 'lib-island')
    putLibraryCard(game, 1, 'Forest', 'lib-forest')

    game.run('Reconnaissance Partition')
    const rp = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Reconnaissance Partition')
    expect(rp).toBeDefined()
    expect(rp.chargeCounters).toBe(2)
    rp.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []

    // Mode 0: search for basic land tapped
    const m0 = activateMode(game, 1, rp.id, 0, 'mode-0', { sourceCounterRemovals: { charge: 1 } })
    expect(m0.ok, m0.error).toBe(true)
    game.trigger(m0.events ?? [])
    game.drain([libPlains.id])
    expect(rp.chargeCounters).toBe(1)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
    const foundPlains = game.find(libPlains.id)
    expect(foundPlains).toBeDefined()
    expect(foundPlains.rotation).toBe(90)

    // Untap and activate Mode 1: draw a card (removes last counter)
    rp.rotation = 0
    const handBefore = game.seats[0].handCards.length
    const m1 = activateMode(game, 1, rp.id, 0, 'mode-1', { sourceCounterRemovals: { charge: 1 } })
    expect(m1.ok, m1.error).toBe(true)
    game.trigger(m1.events ?? [])
    game.drain()
    expect(rp.chargeCounters ?? 0).toBe(0)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Negative: cannot activate with 0 counters
    rp.rotation = 0
    const noCounters = activateMode(game, 1, rp.id, 0, 'mode-1')
    expect(noCounters.ok).toBe(false)

    // Removing a non-charge counter (+1/+1) also works ("Remove a counter from this creature")
    rp.plusOneCounters = 1
    const withPlusOne = activateMode(game, 1, rp.id, 0, 'mode-1', { sourceCounterRemovals: { '+1/+1': 1 } })
    expect(withPlusOne.ok, withPlusOne.error).toBe(true)
    game.trigger(withPlusOne.events ?? [])
    game.drain()
    expect(rp.plusOneCounters ?? 0).toBe(0)
  })

  it('2. Rok-Tahk, Budding Scientist: creates legendary 0/1 indestructible Murf token and grants creatures {T}: Add {G}{G}', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    bears.enteredTurnNumber = 0
    oppBears.enteredTurnNumber = 0

    game.run('Rok-Tahk, Budding Scientist')
    const murfs = game.tokens(1, 'Murf')
    expect(murfs).toHaveLength(1)
    const murf = murfs[0]
    const murfChars = derived(game, murf)
    expect(murfChars.typeLine).toMatch(/Legendary/)
    expect(murfChars.typeLine).toMatch(/Ooze/)
    expect(murfChars.typeLine).toMatch(/Slug/)
    expect(murfChars.power).toBe(0)
    expect(murfChars.toughness).toBe(1)
    expect(murfChars.keywords).toContain('Indestructible')

    // Controlled creature taps for {G}{G}
    zeroMana(game, 1)
    const addRes = activateLandAbility(game.seats, game.state, 1, bears.id, 0) as any
    expect(addRes.ok, addRes.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(2)
    expect(bears.rotation).toBe(90)

    // Negative: opponent's creature does NOT gain the mana ability
    const oppRes = activateLandAbility(game.seats, game.state, 2, oppBears.id, 0) as any
    expect(oppRes.ok).toBe(false)
  })

  it('3. Rutherford, Upgraded Ensign: ETB digs top 6 for an artifact, and Spacecraft casts put +1/+1 counter on target creature', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    putLibraryCard(game, 1, 'Forest', 'lib-3')
    const ring = putLibraryCard(game, 1, 'Sol Ring', 'lib-ring')
    putLibraryCard(game, 1, 'Mountain', 'lib-5')
    putLibraryCard(game, 1, 'Swamp', 'lib-6')

    const deckBefore = game.seats[0].mainDeck.length
    game.run('Rutherford, Upgraded Ensign', {}, {}, [[ring.id]])
    expect(game.zone(1, 'handCards')).toContain(ring.id)
    expect(game.seats[0].mainDeck).toHaveLength(deckBefore - 1)

    // Casting a non-Spacecraft artifact spell does NOT trigger Spacecraft trigger
    const nonSpacecraft = putHandCard(game, 1, 'Sol Ring', 'hand-ring')
    const c1 = castFromSeat(game, 1, nonSpacecraft)
    expect(c1.ok, c1.error).toBe(true)
    game.trigger(c1.events ?? [])
    game.drain()
    expect(bears.plusOneCounters ?? 0).toBe(0)

    // Casting a Spacecraft spell triggers +1/+1 counter on target creature
    const spacecraft = putHandCard(game, 1, 'Borg Scout Sphere', 'hand-sphere')
    const c2 = castFromSeat(game, 1, spacecraft)
    expect(c2.ok, c2.error).toBe(true)
    game.trigger(c2.events ?? [])
    game.drain([bears.id])
    expect(bears.plusOneCounters).toBe(1)
  })

  it('4. Salt Vampire: ETB optionally exiles a nonland card from target opponent hand and opponent draws; declining does neither', () => {
    const game = familyTable(cards) as any
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    const oppPlains = putHandCard(game, 2, 'Plains', 'opp-plains')
    const oppDraw = putLibraryCard(game, 2, 'Island', 'opp-draw')

    // Choose to exile Shock -> opponent exiles Shock and draws Island
    game.run('Salt Vampire', {}, {}, [2, [oppShock.id]])
    expect(game.zone(2, 'exileCards')).toContain(oppShock.id)
    expect(game.zone(2, 'handCards')).toContain(oppDraw.id)
    expect(game.zone(2, 'handCards')).toContain(oppPlains.id)

    // Negative / decline: if player declines (empty selection), opponent neither exiles nor draws
    const oppShock2 = putHandCard(game, 2, 'Shock', 'opp-shock-2')
    const oppDraw2 = putLibraryCard(game, 2, 'Forest', 'opp-draw-2')
    const sv2 = game.enter('Salt Vampire', 'sv-2', 1)
    expect(sv2).toBeDefined()
    game.drain([2, []])
    expect(game.zone(2, 'handCards')).toContain(oppShock2.id)
    expect(game.zone(2, 'mainDeck')).toContain(oppDraw2.id)
  })

  it('5. Sam Kirk, Xenoanthropologist: investigates when opponent casts a creature spell, not on own creature or opponent noncreature', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Sam Kirk, Xenoanthropologist', 'sam-kirk')

    // Own creature spell -> does NOT trigger
    game.run('Grizzly Bears')
    expect(game.tokens(1, 'Clue')).toHaveLength(0)

    // Opponent noncreature spell -> does NOT trigger
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    const r1 = castFromSeat(game, 2, oppShock, { targetSeatId: 1 })
    expect(r1.ok, r1.error).toBe(true)
    game.trigger(r1.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Clue')).toHaveLength(0)

    // Opponent creature spell -> investigates (creates Clue token)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppBear = putHandCard(game, 2, 'Grizzly Bears', 'opp-bear')
    const r2 = castFromSeat(game, 2, oppBear)
    expect(r2.ok, r2.error).toBe(true)
    game.trigger(r2.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Clue')).toHaveLength(1)
  })

  it('6. Saru, Unthreatened: grants hexproof until end of turn to another controlled creature, cannot target self or opponent creature', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')

    game.run('Saru, Unthreatened', {}, {}, [myBears.id])
    const saru = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Saru, Unthreatened')
    expect(derived(game, myBears).keywords).toContain('Hexproof')
    expect(derived(game, saru).keywords).not.toContain('Hexproof')

    // Opponent's Shock cannot target hexproof myBears
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    const badTarget = castFromSeat(game, 2, oppShock, { targetCardId: myBears.id })
    expect(badTarget.ok).toBe(false)

    // Negative: Saru's ETB target prompt only offers another creature you control (not self, not opponent's)
    game.enter('Saru, Unthreatened', 'saru-2', 1)
    const offered = game.offered()
    expect(offered).toContain(myBears.id)
    expect(offered).toContain(saru.id)
    expect(offered).not.toContain('saru-2')
    expect(offered).not.toContain(oppBears.id)
    game.drain([myBears.id])

    // Hexproof wears off at end of turn
    putLibraryCard(game, 1, 'Plains', 'p1')
    putLibraryCard(game, 2, 'Plains', 'p2')
    finishTurn(game)
    expect(derived(game, myBears).keywords).not.toContain('Hexproof')
  })

  it('7. Saurian Explorer: landfall pumps +2/+2 until end of turn; {6} sorcery-speed creates tapped New Planet token that triggers landfall and taps for any color', () => {
    const game = familyTable(cards) as any
    const explorer = game.put(1, 'Saurian Explorer', 'explorer')
    expect(derived(game, explorer).power).toBe(4)
    expect(derived(game, explorer).toughness).toBe(3)

    // Negative: cannot activate during combat (sorcery speed)
    game.state.step = 'declareAttackers'
    const badTiming = game.activate(explorer.id, { index: 0 })
    expect(badTiming.ok).toBe(false)

    // Main phase: activate {6} -> creates tapped New Planet token -> triggers Landfall (+2/+2)
    game.state.step = 'precombatMain'
    game.act(explorer.id, { index: 0 })
    const planets = game.tokens(1, 'New Planet')
    expect(planets).toHaveLength(1)
    expect(planets[0].rotation).toBe(90)
    expect(derived(game, explorer).power).toBe(6)
    expect(derived(game, explorer).toughness).toBe(5)

    // Second landfall stacks to +4/+4 (8/7)
    game.enter('Forest', 'forest-1', 1)
    game.drain()
    expect(derived(game, explorer).power).toBe(8)
    expect(derived(game, explorer).toughness).toBe(7)

    // Untapped New Planet adds any color
    planets[0].rotation = 0
    zeroMana(game, 1)
    const manaRes = activateLandAbility(game.seats, game.state, 1, planets[0].id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, 'blue') as any
    expect(manaRes.ok, manaRes.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it('8. Savvy Profiteer: {T} adds {R}; {3}, {T} creates a Treasure token; rejects when tapped or insufficient mana', () => {
    const game = familyTable(cards) as any
    const profiteer = game.put(1, 'Savvy Profiteer', 'profiteer')
    profiteer.enteredTurnNumber = 0

    // Ability 0: {T}: Add {R}
    zeroMana(game, 1)
    const rRes = activateLandAbility(game.seats, game.state, 1, profiteer.id, 0) as any
    expect(rRes.ok, rRes.error).toBe(true)
    expect(game.seats[0].manaCounters.red).toBe(1)
    expect(profiteer.rotation).toBe(90)

    // Negative: cannot activate ability 1 while tapped
    game.mana()
    const tappedFail = activateLandAbility(game.seats, game.state, 1, profiteer.id, 1) as any
    expect(tappedFail.ok).toBe(false)

    // Untap, insufficient mana fails
    profiteer.rotation = 0
    zeroMana(game, 1)
    const noManaFail = activateLandAbility(game.seats, game.state, 1, profiteer.id, 1) as any
    expect(noManaFail.ok).toBe(false)

    // With {3}, creates Treasure token
    game.act(profiteer.id, { index: 1 })
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)
  })

  it('9. Scotty, Chief Engineer: taps an untapped artifact you control to make target creature unblockable this turn; rejects without untapped artifact', () => {
    const game = familyTable(cards) as any
    const scotty = game.put(1, 'Scotty, Chief Engineer', 'scotty')
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBlocker = game.put(2, 'Grizzly Bears', 'opp-blocker')
    bears.enteredTurnNumber = 0

    // Negative: fails if Sol Ring is tapped (no untapped artifact)
    ring.rotation = 90
    const tappedArtifactFail = game.activate(scotty.id, {
      index: 0,
      targetCardId: bears.id,
      costPayments: [{ cardIds: [ring.id] }],
    })
    expect(tappedArtifactFail.ok).toBe(false)

    // Untap Sol Ring -> activate succeeds, taps Sol Ring, makes bears unblockable
    ring.rotation = 0
    game.act(scotty.id, {
      index: 0,
      targetCardId: bears.id,
      costPayments: [{ cardIds: [ring.id] }],
    })
    expect(ring.rotation).toBe(90)
    expect(derived(game, bears).keywords).toContain("Can't be blocked")

    // Verify oppBlocker cannot block bears
    game.state.step = 'declareAttackers'
    const atk = declareAttacker(game.seats, game.state, 1, bears.id, 2) as any
    expect(atk.ok, atk.error).toBe(true)
    game.state.step = 'declareBlockers'
    const blk = declareBlocker(game.seats, game.state, 2, oppBlocker.id, bears.id) as any
    expect(blk.ok).toBe(false)
  })

  it('10. Sela, Tal Shiar Paradox: attack exiles up to one card from a graveyard; leaving own graveyard creates tapped 2/2 black Romulan, opponent graveyard does not', () => {
    const game = familyTable(cards) as any
    const sela = game.put(1, 'Sela, Tal Shiar Paradox', 'sela')
    sela.enteredTurnNumber = 0
    const myGy = putGraveyardCard(game, 1, 'Plains', 'my-gy')
    const oppGy = putGraveyardCard(game, 2, 'Plains', 'opp-gy')

    // Attacking and exiling own graveyard card triggers Romulan token creation (tapped 2/2 black)
    game.attack(sela.id)
    game.drain([myGy.id])

    expect(game.zone(1, 'exileCards')).toContain(myGy.id)
    const romulans = game.tokens(1, 'Romulan')
    expect(romulans).toHaveLength(1)
    expect(romulans[0].rotation).toBe(90)
    expect(derived(game, romulans[0]).power).toBe(2)
    expect(derived(game, romulans[0]).toughness).toBe(2)

    // Exiling an opponent's graveyard card does NOT create a Romulan token
    putLibraryCard(game, 1, 'Island', 'sela-lib-1')
    putLibraryCard(game, 2, 'Island', 'sela-lib-2')
    finishTurn(game)
    finishTurn(game)
    sela.rotation = 0
    game.attack(sela.id)
    game.drain([oppGy.id])
    expect(game.zone(2, 'exileCards')).toContain(oppGy.id)
    expect(game.tokens(1, 'Romulan')).toHaveLength(1)
  })

  it('11. Seven of Nine, Tertiary Adjunct: loots and triggers reflexive +2 charge counters on artifact only when discarding a nonland', () => {
    const game = familyTable(cards) as any
    const seven = game.put(1, 'Seven of Nine, Tertiary Adjunct', 'seven')
    seven.enteredTurnNumber = 0
    const sphere = game.put(1, 'Borg Scout Sphere', 'sphere')
    const landInHand = putHandCard(game, 1, 'Plains', 'hand-land')
    const nonlandInHand = putHandCard(game, 1, 'Shock', 'hand-shock')
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Mountain', 'lib-2')

    // Discard a land -> NO reflexive trigger, 0 charge counters
    game.act(seven.id, { index: 0 }, [landInHand.id])
    expect(game.zone(1, 'graveyardCards')).toContain(landInHand.id)
    expect(sphere.chargeCounters ?? 0).toBe(0)

    // Discard a nonland -> reflexive trigger puts 2 charge counters on target artifact
    seven.rotation = 0
    game.act(seven.id, { index: 0 }, [nonlandInHand.id, sphere.id])
    expect(game.zone(1, 'graveyardCards')).toContain(nonlandInHand.id)
    expect(sphere.chargeCounters).toBe(2)
  })

  it('12. Seven of Nine, Unassimilated: precombat main draws and discards unless 5+ distinct lands; {6}{U} permanently sets base P/T 7/9 only with 7+ distinct lands', () => {
    const game = familyTable(cards) as any
    const seven = game.put(1, 'Seven of Nine, Unassimilated', 'seven-u')
    const discardable = putHandCard(game, 1, 'Shock', 'hand-shock')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    putLibraryCard(game, 1, 'Swamp', 'lib-3')

    // 4 differently named lands -> must discard after drawing
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Island', 'l2')
    game.put(1, 'Swamp', 'l3')
    game.put(1, 'Mountain', 'l4')
    game.put(1, 'Plains', 'l4-dup') // duplicate name doesn't count as 5th

    game.step('draw', 1)
    game.drain([discardable.id])
    expect(game.zone(1, 'graveyardCards')).toContain(discardable.id)

    // Cannot activate {6}{U} with < 7 distinct lands
    const fail6 = game.activate(seven.id, { index: 0 })
    expect(fail6.ok).toBe(false)

    // 5th distinct land -> precombat main draws without discarding
    game.put(1, 'Forest', 'l5')
    const handBefore5 = game.seats[0].handCards.length
    game.step('draw', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore5 + 1)

    // 6th and 7th distinct lands -> {6}{U} permanently sets base P/T to 7/9 (survives turn change!)
    game.put(1, 'Wastes', 'l6')
    game.put(1, 'Snow-Covered Plains', 'l7')
    game.act(seven.id, { index: 0 })
    expect(derived(game, seven).power).toBe(7)
    expect(derived(game, seven).toughness).toBe(9)

    putLibraryCard(game, 2, 'Plains', 'opp-lib')
    finishTurn(game)
    expect(derived(game, seven).power).toBe(7)
    expect(derived(game, seven).toughness).toBe(9)
  })

  it('13. Species 8472: gains life equal to distinct lands, cannot be blocked by artifact creatures, cannot be targeted by opponent artifact abilities', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Island', 'l2')
    game.put(1, 'Swamp', 'l3')
    game.put(1, 'Plains', 'l3-dup')

    const lifeBefore = game.seats[0].lifeTotal
    game.run('Species 8472')
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 3)

    const s8472 = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Species 8472')
    s8472.enteredTurnNumber = 0
    game.state.cardsEnteredOrChangedControlThisTurn = []
    const oppArtifactCreature = game.put(2, 'Ornithopter', 'opp-thopter')
    const oppNormalCreature = game.put(2, 'Grizzly Bears', 'opp-bears')
    const oppRod = game.put(2, 'Rod of Ruin', 'opp-rod')
    const oppPyro = game.put(2, 'Prodigal Pyromancer', 'opp-pyro')
    oppPyro.enteredTurnNumber = 0
    const myRod = game.put(1, 'Rod of Ruin', 'my-rod')

    // Blocking check: artifact creature cannot block, normal creature can
    game.attack(s8472.id)
    expect((declareBlocker(game.seats, game.state, 2, oppArtifactCreature.id, s8472.id) as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, oppNormalCreature.id, s8472.id) as any).ok).toBe(true)

    // Targeting check: opponent's artifact ability (Rod of Ruin) rejected; opponent's nonartifact ability (Prodigal Pyromancer) and own artifact ability allowed
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    const oppArtAbil = game.activate(oppRod.id, { seatId: 2, index: 0, targetCardId: s8472.id })
    expect(oppArtAbil.ok).toBe(false)
    const oppNonArtAbil = game.activate(oppPyro.id, { seatId: 2, index: 0, targetCardId: s8472.id })
    expect(oppNonArtAbil.ok, oppNonArtAbil.error).toBe(true)
    game.drain()
    game.state.prioritySeatId = 1
    const myArtAbil = game.activate(myRod.id, { seatId: 1, index: 0, targetCardId: s8472.id })
    expect(myArtAbil.ok, myArtAbil.error).toBe(true)
    game.drain()
  })

  it('14. Spock, Always Your Friend: looks at top 4, may reveal noncreature nonland to hand, puts rest on bottom in chosen order', () => {
    const game = familyTable(cards) as any
    // Bottom of deck first, top of deck last
    const cBottom = putLibraryCard(game, 1, 'Mountain', 'lib-keep')
    const cLand = putLibraryCard(game, 1, 'Plains', 'lib-land')
    const cCreature = putLibraryCard(game, 1, 'Grizzly Bears', 'lib-creature')
    const cShock = putLibraryCard(game, 1, 'Shock', 'lib-shock')
    const cRing = putLibraryCard(game, 1, 'Sol Ring', 'lib-ring')

    // Choose Shock to hand; order rest [cRing, cCreature, cLand] on bottom
    game.run('Spock, Always Your Friend', {}, {}, [[cShock.id], [cRing.id, cCreature.id, cLand.id]])
    expect(game.zone(1, 'handCards')).toContain(cShock.id)
    expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe(cBottom.id)
    expect(game.seats[0].mainDeck.slice(0, 3).map((c: any) => c.id)).toEqual([cRing.id, cCreature.id, cLand.id])

    // Negative: cannot choose creature or land (top 4 are only lands/creatures -> skips pick, orders bottom)
    const lib2Land = putLibraryCard(game, 1, 'Island', 'lib2-land')
    const lib2Bear = putLibraryCard(game, 1, 'Grizzly Bears', 'lib2-bear')
    const lib2Land2 = putLibraryCard(game, 1, 'Plains', 'lib2-land-2')
    const lib2Bear2 = putLibraryCard(game, 1, 'Hill Giant', 'lib2-bear-2')
    game.enter('Spock, Always Your Friend', 'spock-2', 1)
    game.drain()
    expect(game.zone(1, 'handCards')).not.toContain(lib2Land.id)
    expect(game.zone(1, 'handCards')).not.toContain(lib2Bear.id)
    expect(game.zone(1, 'handCards')).not.toContain(lib2Land2.id)
    expect(game.zone(1, 'handCards')).not.toContain(lib2Bear2.id)
  })

  it('15. Spock, Voice of Reason: {2}, {T} draws for each nontoken permanent you control that entered this turn (excludes tokens and prior-turn permanents)', () => {
    const game = familyTable(cards) as any
    const spock = game.put(1, 'Spock, Voice of Reason', 'spock-vr')
    spock.enteredTurnNumber = 0
    const oldLand = game.put(1, 'Plains', 'old-land')
    oldLand.enteredTurnNumber = 0

    // Two nontoken permanents entered this turn + one token entered this turn
    const newBear = game.put(1, 'Grizzly Bears', 'new-bear')
    newBear.enteredTurnNumber = game.state.turnNumber
    const newRing = game.put(1, 'Sol Ring', 'new-ring')
    newRing.enteredTurnNumber = game.state.turnNumber
    game.seats[0].battlefieldCards.push({
      id: 'new-token',
      name: 'Borg',
      type_line: 'Token Artifact Creature — Borg',
      isToken: true,
      ownerSeatId: 1,
      enteredTurnNumber: game.state.turnNumber,
      rotation: 0,
      counters: {},
      keywords: [],
      colors: [],
    })
    // Opponent nontoken permanent entered this turn does NOT count
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-new-bear')
    oppBear.enteredTurnNumber = game.state.turnNumber

    for (let i = 1; i <= 4; i += 1) putLibraryCard(game, 1, 'Island', `lib-${i}`)
    const handBefore = game.seats[0].handCards.length
    game.act(spock.id, { index: 0 })
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('16. Spot, Felis catus: creates Food on self ETB and another nontoken legendary permanent ETB (not tokens or nonlegendary), and {4}, sac Food destroys artifact', () => {
    const game = familyTable(cards) as any
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')

    // Spot enters -> 1 Food
    game.run('Spot, Felis catus')
    const spot = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Spot, Felis catus')
    expect(game.tokens(1, 'Food')).toHaveLength(1)

    // Another nontoken legendary permanent enters -> 2nd Food
    game.enter('Isamaru, Hound of Konda', 'isamaru', 1)
    game.drain()
    expect(game.tokens(1, 'Food')).toHaveLength(2)

    // Negative: nonlegendary creature does NOT trigger
    game.enter('Grizzly Bears', 'bears', 1)
    game.drain()
    expect(game.tokens(1, 'Food')).toHaveLength(2)

    // Negative: token legendary creature (Murf) does NOT trigger
    const murfTok = {
      id: 'tok-murf',
      name: 'Murf',
      type_line: 'Token Legendary Creature — Ooze Slug',
      isToken: true,
      ownerSeatId: 1,
      enteredTurnNumber: game.state.turnNumber,
      rotation: 0,
      counters: {},
      keywords: ['Indestructible'],
      colors: ['G'],
    }
    game.seats[0].battlefieldCards.push(murfTok)
    game.trigger([{ type: 'permanent-entered', cardId: murfTok.id, seatId: 1, ownerSeatId: 1, cardName: 'Murf', name: 'Murf', typeLine: murfTok.type_line }])
    game.drain()
    expect(game.tokens(1, 'Food')).toHaveLength(2)

    // Activate {4}, Sacrifice a Food: Destroy target artifact
    const food1 = game.tokens(1, 'Food')[0]
    game.act(spot.id, { index: 0, targetCardId: oppRing.id, costPayments: [{ cardIds: [food1.id] }] })
    expect(game.tokens(1, 'Food')).toHaveLength(1)
    expect(game.zone(2, 'graveyardCards')).toContain(oppRing.id)

    // Negative: cannot sacrifice a non-Food (Grizzly Bears) to pay
    const oppRing2 = game.put(2, 'Sol Ring', 'opp-ring-2')
    const badSac = game.activate(spot.id, { index: 0, targetCardId: oppRing2.id, costPayments: [{ cardIds: ['bears'] }] })
    expect(badSac.ok).toBe(false)
  })

  it('17. Starfleet Security: investigates when dying during your turn, does NOT trigger during opponent turn', () => {
    const game = familyTable(cards) as any
    const sec1 = game.put(1, 'Starfleet Security', 'sec-1')
    expect(derived(game, sec1).keywords).toContain('Haste')

    // Dies during your turn -> Clue created
    game.state.activeSeatId = 1
    game.kill(sec1.id)
    game.drain()
    expect(game.tokens(1, 'Clue')).toHaveLength(1)

    // Dies during opponent's turn -> NO Clue created
    const sec2 = game.put(1, 'Starfleet Security', 'sec-2')
    game.state.activeSeatId = 2
    game.kill(sec2.id)
    game.drain()
    expect(game.tokens(1, 'Clue')).toHaveLength(1)
  })

  it('18. Starfleet Spanner Jockey: has defender, cannot attack until you cast a noncreature spell this turn', () => {
    const game = familyTable(cards) as any
    const jockey = game.put(1, 'Starfleet Spanner Jockey', 'jockey')
    jockey.enteredTurnNumber = 0

    // Negative: cannot attack before casting a noncreature spell
    game.state.step = 'declareAttackers'
    const cantAtk1 = declareAttacker(game.seats, game.state, 1, jockey.id, 2) as any
    expect(cantAtk1.ok).toBe(false)

    // Casting a creature spell still does NOT allow attacking
    game.state.step = 'precombatMain'
    game.run('Grizzly Bears')
    game.state.step = 'declareAttackers'
    const cantAtk2 = declareAttacker(game.seats, game.state, 1, jockey.id, 2) as any
    expect(cantAtk2.ok).toBe(false)

    // Casting a noncreature spell (Sol Ring) allows attacking as though it didn't have defender
    game.state.step = 'precombatMain'
    game.run('Sol Ring')
    game.state.step = 'declareAttackers'
    const canAtk = declareAttacker(game.seats, game.state, 1, jockey.id, 2) as any
    expect(canAtk.ok, canAtk.error).toBe(true)
  })

  it('19. Storied Veteran: cannot block; castable from graveyard via client-cast summary with finality counter (exiled on death), no finality counter from hand', () => {
    const game = familyTable(cards) as any

    // Cast from hand -> NO finality counter, cannot block
    game.run('Storied Veteran')
    const fromHand = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Storied Veteran')
    expect(fromHand.finalityCounters ?? 0).toBe(0)
    expect(derived(game, fromHand).keywords).toContain("Can't block")

    // Verify blocking is rejected
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.enteredTurnNumber = 0
    game.attackAs(2, oppBear.id)
    expect((declareBlocker(game.seats, game.state, 1, fromHand.id, oppBear.id) as any).ok).toBe(false)

    // Kill it -> goes to graveyard (no finality counter)
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'precombatMain'
    game.kill(fromHand.id)
    game.drain()
    expect(game.zone(1, 'graveyardCards')).toContain(fromHand.id)

    // Client-cast summary exposes graveyard castability
    const summary = getZoneSpellSummary(fromHand, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary).toBeTruthy()
    expect(summary?.selfCastZone).toBe('graveyard')

    // Cast from graveyard -> enters with 1 finality counter
    game.mana()
    const castGy = castFromSeat(game, 1, fromHand, {}, { sourceZone: 'graveyard' })
    expect(castGy.ok, castGy.error).toBe(true)
    game.trigger(castGy.events ?? [])
    game.drain()
    const returned = game.find(fromHand.id)
    expect(returned).toBeDefined()
    expect(returned.finalityCounters).toBe(1)

    // When it would die with a finality counter, it is exiled instead
    game.kill(returned.id)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(returned.id)
    expect(game.zone(1, 'graveyardCards')).not.toContain(returned.id)
  })

  it('20. Stratagem Emulator: dies trigger creates X 1/1 colorless Borg artifact creature tokens using LKI power', () => {
    const game = familyTable(cards) as any
    const emu = game.put(1, 'Stratagem Emulator', 'emu')
    // Pump power from 2 to 4 via two +1/+1 counters -> LKI power = 4
    emu.plusOneCounters = 2
    expect(derived(game, emu).power).toBe(4)

    game.kill(emu.id)
    game.drain()

    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(4)
    const bChars = derived(game, borgs[0])
    expect(bChars.typeLine).toMatch(/Artifact/)
    expect(bChars.typeLine).toMatch(/Creature/)
    expect(bChars.typeLine).toMatch(/Borg/)
    expect(bChars.power).toBe(1)
    expect(bChars.toughness).toBe(1)
    expect(bChars.colors).toEqual([])
  })

  it("21. Subcommander T'Pol: Flash; ETB modal counters activated/triggered ability OR taps + stuns up to one artifact/creature and counts as facing a dilemma", () => {
    const game = familyTable(cards) as any
    const oppRod = game.put(2, 'Rod of Ruin', 'opp-rod')
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // Mode 0: Counter target activated ability on the stack (Rod of Ruin dealing 1 to seat 1)
    game.state.prioritySeatId = 2
    const rodAct = game.activate(oppRod.id, { seatId: 2, index: 0, targetSeatId: 1 })
    expect(rodAct.ok, rodAct.error).toBe(true)
    const rodStackId = game.state.stack[game.state.stack.length - 1].id
    const lifeBefore = game.seats[0].lifeTotal

    game.state.prioritySeatId = 1
    const tpol1 = putHandCard(game, 1, "Subcommander T'Pol", 'tpol-1')
    expect(derived(game, tpol1).keywords).toContain('Flash')
    const cast1 = castFromSeat(game, 1, tpol1)
    expect(cast1.ok, cast1.error).toBe(true)
    game.trigger(cast1.events ?? [])
    game.resolve() // resolves T'Pol -> queues ETB mode choice
    const mode0Val = game.offered()[0]
    expect(mode0Val).toBeTruthy()
    game.drain([[mode0Val], rodStackId])

    expect(game.seats[0].lifeTotal).toBe(lifeBefore)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)

    // Mode 1: Tap + stun counter on opponent's creature (with empty stack, only mode 1 is legal so engine advances straight to target selection)
    game.enter("Subcommander T'Pol", 'tpol-2', 1)
    expect(game.offered()).toContain(oppBear.id)
    game.drain([[oppBear.id]])
    expect(oppBear.rotation).toBe(90)
    expect(oppBear.stunCounters).toBe(1)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(2)

    // Mode 1 with 0 targets ("up to one") succeeds cleanly
    game.enter("Subcommander T'Pol", 'tpol-3', 1)
    game.drain([[]])
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(3)
  })

  it('22. Sulu, Heroic Helmsman: stations Spacecraft and crews Vehicles as though power were tripled (2*3=6 crews Crew 6, fails Crew 8, stations +6 charge counters)', () => {
    const game = familyTable(cards) as any
    const sulu = game.put(1, 'Sulu, Heroic Helmsman', 'sulu-hh')
    const sphere = game.put(1, 'Borg Scout Sphere', 'sphere')
    const dreadnought = game.put(1, 'Consulate Dreadnought', 'dreadnought')
    const shorikai = game.put(1, 'Shorikai, Genesis Engine', 'shorikai')
    dreadnought.keywordValues = { ...(dreadnought.keywordValues ?? {}), Crew: 6 }
    shorikai.keywordValues = { ...(shorikai.keywordValues ?? {}), Crew: 8 }
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Negative: Sulu (power 2 -> tripled 6) CANNOT crew Shorikai (Crew 8) alone
    const crewFail = activateKeywordAbility(
      game.seats, game.state, 1, shorikai.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [sulu.id],
    ) as any
    expect(crewFail.ok).toBe(false)

    // Positive: Sulu (power 2 -> tripled 6) CAN crew Consulate Dreadnought (Crew 6) alone
    const crewOk = activateKeywordAbility(
      game.seats, game.state, 1, dreadnought.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [sulu.id],
    ) as any
    expect(crewOk.ok, crewOk.error).toBe(true)
    game.drain()
    expect(sulu.rotation).toBe(90)
    expect(derived(game, dreadnought).typeLine).toMatch(/Creature/)

    // Station: Sulu with a +1/+1 counter (power 3 -> tripled 9) puts 9 charge counters on Borg Scout Sphere
    sulu.rotation = 0
    sulu.plusOneCounters = 1
    const stationRes = activateKeywordAbility(
      game.seats, game.state, 1, sphere.id, 'station', sulu.id,
      getBattlefieldTriggeredAbilities,
    ) as any
    expect(stationRes.ok, stationRes.error).toBe(true)
    game.drain()
    expect(sulu.rotation).toBe(90)
    expect(sphere.chargeCounters).toBe(9)
  })

  it('23. Sulu, Space Swashbuckler: draws when tapped only if an Equipment or Spacecraft entered under your control this turn (still true if it left)', () => {
    const game = familyTable(cards) as any
    const sulu = game.put(1, 'Sulu, Space Swashbuckler', 'sulu-ss')
    sulu.enteredTurnNumber = 0
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')

    // Negative: no Equipment or Spacecraft entered -> tapping Sulu does NOT draw
    const hand0 = game.seats[0].handCards.length
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, sulu.id, 2) as any).ok).toBe(true)
    game.trigger([{ type: 'permanent-became-tapped', cardId: sulu.id, seatId: 1 }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand0)

    // Equipment enters AND is destroyed before Sulu taps -> turn fact still true -> draws a card!
    sulu.rotation = 0
    game.state.attackers = []
    game.state.step = 'precombatMain'
    const sword = game.enter('Short Sword', 'sword-1', 1)
    game.drain()
    game.kill(sword.id)
    game.drain()

    sulu.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: sulu.id, seatId: 1 }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)

    // Next turn: Equipment from previous turn no longer counts; Spacecraft entering this turn DOES count
    putLibraryCard(game, 2, 'Plains', 'opp-lib')
    finishTurn(game)
    finishTurn(game)
    sulu.rotation = 0
    const handNext = game.seats[0].handCards.length
    sulu.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: sulu.id, seatId: 1 }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handNext)

    sulu.rotation = 0
    game.enter('Borg Scout Sphere', 'sphere-1', 1)
    game.drain()
    const handAfterSphere = game.seats[0].handCards.length
    sulu.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: sulu.id, seatId: 1 }])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handAfterSphere + 1)
  })

  it('24. Supplementation Node: grants artifact creatures you control combat-damage-to-player +1/+1 counter trigger (not nonartifact creatures)', () => {
    const game = familyTable(cards) as any
    const node = game.put(1, 'Supplementation Node', 'node')
    const memnite = game.put(1, 'Memnite', 'memnite')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    node.enteredTurnNumber = 0
    memnite.enteredTurnNumber = 0
    bears.enteredTurnNumber = 0
    refreshBattlefieldRuleEffects(game.seats, game.state)

    game.attack(node.id, memnite.id, bears.id)
    game.dealCombatDamage()
    game.drain()

    expect(node.plusOneCounters).toBe(1)
    expect(memnite.plusOneCounters).toBe(1)
    expect(bears.plusOneCounters ?? 0).toBe(0)
  })

  it('25. Suus Mahna Practitioner: {4}{U}, {T} taps target creature and costs {X} less for distinct lands (minimum {U})', () => {
    const game = familyTable(cards) as any
    const prac = game.put(1, 'Suus Mahna Practitioner', 'prac')
    prac.enteredTurnNumber = 0
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')

    // With 0 lands: {1}{U} is NOT enough (costs {4}{U})
    zeroMana(game, 1)
    game.seats[0].manaCounters.blue = 1
    game.seats[0].manaCounters.colorless = 1
    const failNoLands = activateLandAbility(game.seats, game.state, 1, prac.id, 0, oppBear.id) as any
    expect(failNoLands.ok).toBe(false)

    // With 3 distinct lands (+ 1 duplicate): costs {1}{U}, succeeds with {1}{U}!
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Island', 'l2')
    game.put(1, 'Swamp', 'l3')
    game.put(1, 'Plains', 'l3-dup')
    const okReduced = activateLandAbility(game.seats, game.state, 1, prac.id, 0, oppBear.id) as any
    expect(okReduced.ok, okReduced.error).toBe(true)
    game.trigger(okReduced.events ?? [])
    game.drain()
    expect(oppBear.rotation).toBe(90)
    expect(game.seats[0].manaCounters.blue).toBe(0)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
  })

  it('26. Sylvia Tilly, Joy of Discovery: ETB surveils 2; beginning of combat optionally pays {1} and exiles a graveyard card for reflexive +1/+1 counter', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const top1 = putLibraryCard(game, 1, 'Plains', 'lib-1')
    const top2 = putLibraryCard(game, 1, 'Island', 'lib-2')

    // Cast Sylvia Tilly -> surveil 2 -> put top2 to graveyard, keep top1 on top
    const castRes = game.cast('Sylvia Tilly, Joy of Discovery')
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve() // resolves creature onto battlefield + queues ETB
    game.resolve() // resolves ETB -> starts surveil 2 inspection
    expect(game.seats[0].pendingInspection).toBe('surveil')
    const insp = resolveInspection(game.seats[0], ['graveyard', 'top'], [0, 1]) as any
    expect(insp.ok, insp.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    expect(game.zone(1, 'graveyardCards')).toContain(top2.id)
    expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe(top1.id)

    // Beginning of combat -> pay {1} and exile one of two graveyard cards -> reflexive trigger puts +1/+1 counter on bears
    const extraGy = putGraveyardCard(game, 1, 'Mountain', 'gy-extra')
    game.step('precombatMain', 1)
    game.mana()
    game.drain(['pay', [top2.id], bears.id])
    expect(game.zone(1, 'exileCards')).toContain(top2.id)
    expect(game.zone(1, 'graveyardCards')).toContain(extraGy.id)
    expect(bears.plusOneCounters).toBe(1)

    // Negative: declining payment exiles nothing and adds no counter
    game.step('precombatMain', 1)
    game.mana()
    game.drain(['decline'])
    expect(game.zone(1, 'graveyardCards')).toContain(extraGy.id)
    expect(bears.plusOneCounters).toBe(1)

    // Negative: with empty graveyard, beginning of combat skips payment and adds no counter
    game.seats[0].graveyardCards = []
    game.seats[0].graveyardCount = 0
    game.step('precombatMain', 1)
    game.mana()
    game.drain()
    expect(bears.plusOneCounters).toBe(1)
  })

  it("27. T'Pring, Never Parted: ETB optionally makes another controlled creature fight opponent creature; draw for each fighter that dies this turn, none if declined", () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    putLibraryCard(game, 1, 'Forest', 'lib-3')

    // Both 2/2 creatures fight and BOTH die -> draw 2 cards!
    const handBefore = game.seats[0].handCards.length
    game.run("T'Pring, Never Parted", {}, {}, [myBears.id, oppBears.id, 'yes'])
    expect(game.zone(1, 'graveyardCards')).toContain(myBears.id)
    expect(game.zone(2, 'graveyardCards')).toContain(oppBears.id)
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)

    // Decline fight -> neither fights, and killing one later does NOT draw a card!
    const game2 = familyTable(cards) as any
    const myGiant = game2.put(1, 'Hill Giant', 'my-giant')
    const oppGiant = game2.put(2, 'Hill Giant', 'opp-giant')
    putLibraryCard(game2, 1, 'Plains', 'lib2-1')
    const handBeforeDecline = game2.seats[0].handCards.length
    game2.run("T'Pring, Never Parted", {}, {}, [myGiant.id, oppGiant.id, 'no'])
    expect(myGiant.damageMarked ?? 0).toBe(0)
    expect(oppGiant.damageMarked ?? 0).toBe(0)
    game2.kill(oppGiant.id)
    game2.drain()
    expect(game2.seats[0].handCards.length).toBe(handBeforeDecline)
  })

  it('28. Tal Shiar Analyst: {T} deals 1 damage to each opponent; untaps when you cast a noncreature spell (not creature spell)', () => {
    const game = familyTable(cards) as any
    const analyst = game.put(1, 'Tal Shiar Analyst', 'analyst')
    analyst.enteredTurnNumber = 0
    const oppLifeBefore = game.seats[1].lifeTotal

    // Tap to deal 1 damage to opponent
    game.act(analyst.id, { index: 0 })
    expect(analyst.rotation).toBe(90)
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 1)

    // Casting a creature spell does NOT untap it
    game.run('Grizzly Bears')
    expect(analyst.rotation).toBe(90)

    // Casting a noncreature spell untaps it -> can ping again
    game.run('Sol Ring')
    expect(analyst.rotation).toBe(0)
    game.act(analyst.id, { index: 0 })
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
  })
})
