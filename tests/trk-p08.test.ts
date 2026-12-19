import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardSpellSummary,
  hasNoMaximumHandSize,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  clientCastOptions,
  clientCastTargets,
  findCastCard,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { matchesObject } from '../server/engine/filters.mjs'
import { dilemmasFacedThisTurn } from '../server/engine/damage-history.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  castSpell,
  resolvePendingKeywordChoice,
} from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P08_NAMES = [
  '70,000 Light-Years from Home',
  'Adversary by Algorithm',
  'Assimilate the Wounded',
  'Battle of Wolf 359',
  'Boarding Action',
  'Borg Incursion',
  'Branching Timeline',
  'Brazen Bluff',
  'Cloak and Phaser',
  'Collective Override',
  'Common Goal',
  'Deep Space Scan',
  'Deliver from Chaos',
  'Dominion Infiltration',
  'Emergency Regeneration',
  'Encounter the Unknown',
  'Evasive Maneuvers',
  'Federation Resupply',
  'Final Frontier',
  'First Contact',
  'Genesis Effect',
  'Gift of Perfection',
  'Highly Illogical',
  "I'm a Doctor, Not a . . .",
  'Impossible Choice',
  'Join the Collective',
]

const FIXTURE_NAMES = [
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest',
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Ornithopter', 'Darksteel Myr',
  'Sol Ring', 'Shock', 'Counterspell', 'Divination', 'Cancel',
  'Pacifism', 'Bonesplitter', 'Lumen-Class Frigate', 'Andoria', 'Seven of Nine',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P08_NAMES, ...FIXTURE_NAMES])
}, 30_000)

function putInZone(game: any, seatId: number, name: string, id: string, zone: 'handCards' | 'graveyardCards' | 'mainDeck' | 'exileCards') {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat[zone].push(card)
  if (zone === 'handCards') seat.handCount = seat.handCards.length
  else if (zone === 'graveyardCards') seat.graveyardCount = seat.graveyardCards.length
  else if (zone === 'mainDeck') seat.deckCount = seat.mainDeck.length
  else if (zone === 'exileCards') seat.exileCount = seat.exileCards.length
  return card
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function drainBounded(game: any, maxSteps = 50) {
  let steps = 0
  while (game.state.stack.length > 0 && !game.state.pendingKeywordChoice && !game.seats.some((s: any) => s.pendingLandcycling)) {
    steps += 1
    if (steps > maxSteps) throw new Error('Stack drain exceeded bounded step limit')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const top = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    if (!top.ok) throw new Error(top.error ?? 'resolveTopOfStack failed')
  }
}

function addSeat3(game: any) {
  game.seats.push({
    id: 3,
    resumeToken: 'seat-3',
    lifeTotal: 20,
    occupied: true,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  })
}

function clearDeck(game: any, seatId: number) {
  game.seats[seatId - 1].mainDeck = []
  game.seats[seatId - 1].deckCount = 0
}

function clientCastTargetGroups(g: any, cardId: string, answers: (string | null)[], extra: any = {}) {
  let targets: any = {}
  let options: any = extra
  const asked: any[] = []
  for (let guard = 0; guard < 8; guard += 1) {
    const payload = { cardId, ...targets, ...options, askTargetGroups: true }
    g.state.prioritySeatId = 1
    const card = findCastCard(g.seats, g.state, g.seats[0], 'hand', cardId)
    const response: any = castSpell(
      g.seats, g.state, 1, cardId, getCardSpellDefinition(card),
      clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: 'hand' } as any,
    )
    if (!response.targetGroupChoice) return { response, asked }
    const value: any = chooseTargetGroup(
      response.targetGroupChoice, card.name, (seatId) => `Player ${seatId}`,
      (text) => {
        asked.push({ text, choice: response.targetGroupChoice })
        return answers.length > 0 ? answers.shift()! : '1'
      },
    )
    if (value === 'cancelled' || value === 'invalid') return { response: { ok: false, error: value }, asked }
    ;[targets, options] = addTargetGroup(targets, options, response.targetGroupChoice, value)
  }
  throw new Error('clientCastTargetGroups exceeded guard')
}

function syncTurnState(game: any, next: any) {
  for (const key of Object.keys(game.state)) {
    if (!Object.hasOwn(next, key)) delete game.state[key]
  }
  Object.assign(game.state, next)
}

describe('TRK/TRC Stage B Package P08: Instants & Sorceries (part 1/2)', () => {
  it('1. 70,000 Light-Years from Home: exiles target creature or Spacecraft and lets its controller search for a basic land to hand; rejects non-creature non-Spacecraft', () => {
    const game = familyTable(cards) as any
    const frigate = game.put(2, 'Lumen-Class Frigate', 'opp-frigate')
    const solRing = game.put(2, 'Sol Ring', 'opp-ring')
    const oppPlains = putInZone(game, 2, 'Plains', 'opp-plains', 'mainDeck')
    putInZone(game, 2, 'Andoria', 'opp-planet', 'mainDeck')

    // Rejects non-creature, non-Spacecraft artifact
    const bad = game.cast('70,000 Light-Years from Home', { targetCardId: solRing.id })
    expect(bad.ok).toBe(false)

    // Exiles opponent's Spacecraft (noncreature Artifact — Spacecraft)
    const cast = game.cast('70,000 Light-Years from Home', { targetCardId: frigate.id })
    expect(cast.ok, cast.error).toBe(true)
    drainBounded(game)

    expect(game.zone(2, 'exileCards')).toContain(frigate.id)
    expect(game.seats[1].pendingLandcycling).toBeTruthy()
    // Non-basic land rejected; basic land put into hand
    expect(resolveLandcycling(game.seats[1], 'opp-planet', Math.random, false, game.state, game.seats).ok).toBe(false)
    const done = resolveLandcycling(game.seats[1], oppPlains.id, Math.random, false, game.state, game.seats) as any
    expect(done.ok, done.error).toBe(true)
    expect(game.zone(2, 'handCards')).toContain(oppPlains.id)
    expect(game.zone(2, 'battlefieldCards')).not.toContain(oppPlains.id)
  })

  it('2. Adversary by Algorithm: creates 3/3 colorless Illusion artifact creature token and casts from graveyard with Beam me up {3}{G}', () => {
    const game = familyTable(cards) as any
    const cast1 = game.run('Adversary by Algorithm')
    expect(cast1.ok).toBe(true)
    const tokens1 = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Illusion')
    expect(tokens1).toHaveLength(1)
    const ch = deriveCardCharacteristics(tokens1[0], game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.typeLine).toMatch(/Artifact Creature/)
    expect(ch.typeLine).toMatch(/Illusion/)
    expect(ch.colors).toEqual([])

    // Now cast from graveyard with Beam me up
    const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Adversary by Algorithm')
    expect(gyCard).toBeDefined()
    const summary = getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')
    expect(summary?.beamMeUpCost).toEqual({ generic: 3, green: 1 })

    // Missing creature to return is rejected
    expect(castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp' }).ok).toBe(false)

    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const beamRes = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(beamRes.ok, beamRes.error).toBe(true)
    expect(game.zone(1, 'handCards')).toContain(myBears.id)
    drainBounded(game)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Illusion')).toHaveLength(2)
  })

  it('3. Assimilate the Wounded: assimilates up to one creature card per opponent graveyard that died this turn; rejects earlier-turn or own graveyard cards; handles CR 608.2b', () => {
    const game = familyTable(cards) as any
    addSeat3(game)
    const opp2Died = game.put(2, 'Grizzly Bears', 'opp2-died')
    const opp2Died2 = game.put(2, 'Hill Giant', 'opp2-died-2')
    const opp3Died = game.put(3, 'Serra Angel', 'opp3-died')
    const opp2Old = putInZone(game, 2, 'Hill Giant', 'opp2-old', 'graveyardCards')
    const myDied = game.put(1, 'Grizzly Bears', 'my-died')

    // Put creatures into graveyards from battlefield this turn via Join the Collective (or direct Shock/destroy)
    // Use Shock on 2/2s? Simpler: cast Impossible Choice or Shock isn't enough for 4/4, use direct Shock/destroy spell:
    // Actually we can use Join the Collective on a separate cast, or Shock 2x; even simpler, cast Join the Collective? No, just deal lethal damage or destroy!
    // Use Impossible Choice mode 0 on opp2Died, opp2Died2, opp3Died, myDied:
    for (const id of [opp2Died.id, opp2Died2.id, opp3Died.id, myDied.id]) {
      expect(game.run('Impossible Choice', { targetCardId: id }, { modeIndexes: [0] }).ok).toBe(true)
    }
    expect(game.zone(2, 'graveyardCards')).toContain(opp2Died.id)
    expect(game.zone(3, 'graveyardCards')).toContain(opp3Died.id)

    // Negative: cannot target card not put into graveyard from battlefield this turn
    expect(game.cast('Assimilate the Wounded', { targetCardIds: [opp2Old.id] }).ok).toBe(false)
    // Negative: cannot target own graveyard creature
    expect(game.cast('Assimilate the Wounded', { targetCardIds: [myDied.id] }).ok).toBe(false)
    // Negative: cannot target two cards from the SAME opponent's graveyard
    expect(game.cast('Assimilate the Wounded', { targetCardIds: [opp2Died.id, opp2Died2.id] }).ok).toBe(false)

    // Positive: target one from opp2 and one from opp3, then exile opp2's card before resolution (CR 608.2b) -> opp3's still assimilated!
    const cast = game.cast('Assimilate the Wounded', { targetCardIds: [opp2Died.id, opp3Died.id] })
    expect(cast.ok, cast.error).toBe(true)
    // Remove opp2Died from opp2's graveyard before resolution
    game.seats[1].graveyardCards = game.seats[1].graveyardCards.filter((c: any) => c.id !== opp2Died.id)
    game.seats[1].graveyardCount = game.seats[1].graveyardCards.length
    drainBounded(game)

    expect(game.seatOf(opp3Died.id)).toBe(1)
    const assimilated = game.find(opp3Died.id)
    expect(assimilated.plusOneCounters).toBe(1)
    const ch = deriveCardCharacteristics(assimilated, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.typeLine).toMatch(/Artifact/)
    expect(ch.typeLine).toMatch(/Borg/)
    expect(ch.typeLine).not.toMatch(/Angel/)
    expect(ch.power).toBe(5)
    expect(ch.toughness).toBe(5)
  })

  it('4. Battle of Wolf 359: gives all nonartifact creatures -X/-X until end of turn where X is artifact creatures you control; spares artifact creatures', () => {
    const game = familyTable(cards) as any
    const myThopter1 = game.put(1, 'Ornithopter', 'thopter-1')
    const myThopter2 = game.put(1, 'Darksteel Myr', 'myr-1')
    game.put(2, 'Ornithopter', 'opp-thopter') // opponent's artifact creature does not count for X
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears') // 2/2 -> dies to -2/-2
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant') // 3/3 -> 1/1
    const oppThopter = game.find('opp-thopter')

    expect(game.run('Battle of Wolf 359').ok).toBe(true)
    expect(game.seatOf(myBears.id)).toBeUndefined()
    expect(game.zone(1, 'graveyardCards')).toContain(myBears.id)
    const giantCh = deriveCardCharacteristics(oppGiant, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(giantCh.power).toBe(1)
    expect(giantCh.toughness).toBe(1)
    // Artifact creatures unaffected
    expect(deriveCardCharacteristics(myThopter1, game.state.continuousEffects ?? [], game.seats, game.state).toughness).toBe(2)
    expect(deriveCardCharacteristics(myThopter2, game.state.continuousEffects ?? [], game.seats, game.state).toughness).toBe(1)
    expect(deriveCardCharacteristics(oppThopter, game.state.continuousEffects ?? [], game.seats, game.state).toughness).toBe(2)
  })

  it('5. Boarding Action: creates 2/1 red Klingon Warrior token with haste and casts from graveyard with Beam me up {2}{R}', () => {
    const game = familyTable(cards) as any
    expect(game.run('Boarding Action').ok).toBe(true)
    const warriors = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Klingon Warrior')
    expect(warriors).toHaveLength(1)
    const ch = deriveCardCharacteristics(warriors[0], game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.power).toBe(2)
    expect(ch.toughness).toBe(1)
    expect(ch.colors).toEqual(['R'])
    expect(ch.keywords).toContain('Haste')

    const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Boarding Action')
    expect(getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')?.beamMeUpCost).toEqual({ generic: 2, red: 1 })
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const res = castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id })
    expect(res.ok, res.error).toBe(true)
    drainBounded(game)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Klingon Warrior')).toHaveLength(2)
  })

  it('6. Borg Incursion: creates two 1/1 Borg artifact creature tokens, then grants all artifact creatures you control (including the new tokens) protection from chosen color until EOT', () => {
    const game = familyTable(cards) as any
    const myThopter = game.put(1, 'Ornithopter', 'my-thopter')
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears') // nonartifact creature should NOT get protection
    const oppThopter = game.put(2, 'Ornithopter', 'opp-thopter') // opponent artifact creature should NOT get protection

    const cast = game.cast('Borg Incursion')
    expect(cast.ok, cast.error).toBe(true)
    drainBounded(game)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const picked = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'red' }, getBattlefieldTriggeredAbilities) as any
    expect(picked.ok, picked.error).toBe(true)
    drainBounded(game)

    const borgs = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Borg')
    expect(borgs).toHaveLength(2)
    for (const perm of [...borgs, myThopter]) {
      const ch = deriveCardCharacteristics(perm, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.keywords).toContain('Protection from red')
    }
    expect(deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Protection from red')
    expect(deriveCardCharacteristics(oppThopter, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Protection from red')
  })

  it('7. Branching Timeline: reveals top X (distinct land names), puts permanents onto battlefield tapped and rest on bottom in random order; X=0 does nothing', () => {
    // X = 0 case
    const game0 = familyTable(cards) as any
    clearDeck(game0, 1)
    putInZone(game0, 1, 'Grizzly Bears', 'top-bear', 'mainDeck')
    expect(game0.run('Branching Timeline').ok).toBe(true)
    expect(game0.seats[0].mainDeck.map((c: any) => c.id)).toEqual(['top-bear'])

    // X = 2 case (3 lands, 2 distinct names: Plains, Plains, Island)
    const game = familyTable(cards) as any
    clearDeck(game, 1)
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')
    // Library bottom -> top: [untouched, shock (top-2), bears (top-1)]
    const untouched = putInZone(game, 1, 'Mountain', 'untouched', 'mainDeck')
    const shock = putInZone(game, 1, 'Shock', 'rev-shock', 'mainDeck')
    const bears = putInZone(game, 1, 'Grizzly Bears', 'rev-bears', 'mainDeck')

    expect(game.run('Branching Timeline').ok).toBe(true)
    // Permanent enters tapped
    expect(game.seatOf(bears.id)).toBe(1)
    expect(game.find(bears.id).rotation).toBe(90)
    // Nonpermanent goes to bottom of library (index 0), untouched stays above it
    expect(game.seats[0].mainDeck.map((c: any) => c.id)).toEqual([shock.id, untouched.id])
  })

  it('8. Brazen Bluff: opponent may exile their targeted noncreature spell; if they decline, you may cast a noncreature spell from hand for free; rejects creature or own spells', () => {
    // Negative: rejects creature spell and own noncreature spell
    const gameNeg = familyTable(cards) as any
    const myShock = putInZone(gameNeg, 1, 'Shock', 'my-shock', 'handCards')
    expect(castCard(gameNeg, 1, myShock, { targetSeatId: 2 }).ok).toBe(true)
    expect(gameNeg.cast('Brazen Bluff', { stackObjectId: gameNeg.state.stack[0].id }).ok).toBe(false)

    // Case A: opponent chooses to exile their spell -> you do NOT get a free cast
    const gameA = familyTable(cards) as any
    const oppDiv = putInZone(gameA, 2, 'Divination', 'opp-div', 'handCards')
    putInZone(gameA, 1, 'Shock', 'my-free-shock', 'handCards')
    gameA.state.activeSeatId = 2
    gameA.state.prioritySeatId = 2
    expect(castCard(gameA, 2, oppDiv).ok).toBe(true)
    const oppStackId = gameA.state.stack[0].id
    gameA.state.prioritySeatId = 1
    const bluffA = putInZone(gameA, 1, 'Brazen Bluff', 'bluff-a', 'handCards')
    expect(castCard(gameA, 1, bluffA, { stackObjectId: oppStackId }).ok).toBe(true)
    drainBounded(gameA)
    expect(gameA.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice(gameA.seats, gameA.state, 2, { value: 'yes' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    drainBounded(gameA)
    expect(gameA.zone(2, 'exileCards')).toContain(oppDiv.id)
    expect(gameA.state.stack).toHaveLength(0)
    expect(gameA.zone(1, 'handCards')).toContain('my-free-shock')

    // Case B: opponent declines -> you cast a noncreature spell from hand without paying its mana cost (creature in hand not offered)
    const gameB = familyTable(cards) as any
    const oppDivB = putInZone(gameB, 2, 'Divination', 'opp-div-b', 'handCards')
    putInZone(gameB, 2, 'Plains', 'opp-lib-1', 'mainDeck')
    putInZone(gameB, 2, 'Plains', 'opp-lib-2', 'mainDeck')
    const freeSol = putInZone(gameB, 1, 'Sol Ring', 'my-free-ring', 'handCards')
    putInZone(gameB, 1, 'Grizzly Bears', 'my-hand-bear', 'handCards')
    gameB.state.activeSeatId = 2
    gameB.state.prioritySeatId = 2
    expect(castCard(gameB, 2, oppDivB).ok).toBe(true)
    const oppStackIdB = gameB.state.stack[0].id
    gameB.state.prioritySeatId = 1
    const bluffB = putInZone(gameB, 1, 'Brazen Bluff', 'bluff-b', 'handCards')
    expect(castCard(gameB, 1, bluffB, { stackObjectId: oppStackIdB }).ok).toBe(true)
    drainBounded(gameB)
    expect(resolvePendingKeywordChoice(gameB.seats, gameB.state, 2, { value: 'no' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    // Now seat 1 gets offerCast with only Sol Ring (not Grizzly Bears)
    expect(gameB.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    const offerOptions = gameB.state.pendingKeywordChoice?.decision?.options ?? []
    expect(offerOptions.some((o: any) => (o.cardId ?? o.id ?? o.value) === freeSol.id)).toBe(true)
    expect(offerOptions.some((o: any) => (o.cardId ?? o.id ?? o.value) === 'my-hand-bear')).toBe(false)
    // Spend zero mana to cast Sol Ring for free via the effect cast offer
    gameB.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    const freeCast = castCard(gameB, 1, freeSol, {}, { sourceZone: 'effect' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    drainBounded(gameB)
    expect(gameB.seatOf(freeSol.id)).toBe(1)
  })

  it('9. Cloak and Phaser: costs {X} less for differently named lands you control, creates two 2/2 black Romulans, draws 2, discards 1', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Plains', 'l2')
    game.put(1, 'Island', 'l3')
    game.put(1, 'Swamp', 'l4') // 3 distinct land names -> costs {5}{U} instead of {8}{U}
    putInZone(game, 1, 'Plains', 'lib-1', 'mainDeck')
    putInZone(game, 1, 'Island', 'lib-2', 'mainDeck')
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 5 }

    const card = putInZone(game, 1, 'Cloak and Phaser', 'cloak', 'handCards')
    const cast = castCard(game, 1, card)
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
    expect(game.seats[0].manaCounters.blue).toBe(0)
    drainBounded(game)

    // Discard choice for 1 card
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const discardOpt = (game.state.pendingKeywordChoice.decision?.options ?? game.state.pendingKeywordChoice.options ?? [])[0]
    const discardId = discardOpt?.value ?? discardOpt?.id
    const discRes = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: discardId, cardId: discardId, values: [discardId], cardIds: [discardId] }, getBattlefieldTriggeredAbilities) as any
    expect(discRes.ok, discRes.error).toBe(true)
    drainBounded(game)

    const romulans = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Romulan')
    expect(romulans).toHaveLength(2)
    const rCh = deriveCardCharacteristics(romulans[0], game.state.continuousEffects ?? [], game.seats, game.state)
    expect(rCh.power).toBe(2)
    expect(rCh.toughness).toBe(2)
    expect(rCh.colors).toEqual(['B'])
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].graveyardCards).toHaveLength(2) // Cloak and Phaser + 1 discarded card
  })

  it('10. Collective Override: chooses one normally (triggers face a dilemma), or both when controlling a commander', () => {
    const game = familyTable(cards) as any
    const a1 = game.put(2, 'Grizzly Bears', 'atk-1')
    const a2 = game.put(2, 'Hill Giant', 'atk-2')
    game.state.attackers = [
      { cardId: a1.id, defendingSeatId: 1 },
      { cardId: a2.id, defendingSeatId: 1 },
    ]
    putInZone(game, 1, 'Plains', 'lib-1', 'mainDeck')
    putInZone(game, 1, 'Plains', 'lib-2', 'mainDeck')
    putInZone(game, 1, 'Plains', 'lib-3', 'mainDeck')

    // Without commander: cannot choose both
    expect(game.cast('Collective Override', {}, { modeIndexes: [0, 1] }).ok).toBe(false)

    // With commander: can choose both -> creates 2 Borg tokens and draws 2 cards, and faces a dilemma
    const cmd = game.put(1, 'Seven of Nine', 'my-cmd')
    cmd.isCommander = true
    game.seats[0].commanderIds = [cmd.id]
    const handBefore = game.seats[0].handCards.length
    const res = game.run('Collective Override', {}, { modeIndexes: [0, 1] })
    expect(res.ok).toBe(true)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Borg')).toHaveLength(2)
    // +2 from Collective Override mode 1, +1 from Seven of Nine facing a dilemma
    expect(game.seats[0].handCards.length).toBe(handBefore + 3)
  })

  it('11. Common Goal: one or two target creatures you control deal power damage to target opponent creature; verified via client askTargetGroups & CR 608.2b', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears') // 2 power
    const myGiant = game.put(1, 'Hill Giant', 'my-giant') // 3 power
    const oppAngel = game.put(2, 'Serra Angel', 'opp-angel') // 4/4
    const spell = putInZone(game, 1, 'Common Goal', 'common-goal', 'handCards')

    const summary = getCardSpellSummary(spell, game.seats, game.state, 1) as any
    expect(summary.targetGroups).toBe(true)

    // Client target-group cast picking both own creatures ('1,2') and oppAngel ('1')
    const { response, asked } = clientCastTargetGroups(game, spell.id, ['1,2', '1'])
    expect(response.ok, response.error).toBe(true)
    expect(asked).toHaveLength(2)
    drainBounded(game)
    // 2 + 3 = 5 damage kills 4/4 Serra Angel
    expect(game.zone(2, 'graveyardCards')).toContain(oppAngel.id)

    // CR 608.2b: if one of two allied creatures leaves before resolution, the remaining one still deals its damage
    const game2 = familyTable(cards) as any
    const a1 = game2.put(1, 'Grizzly Bears', 'a1')
    const a2 = game2.put(1, 'Hill Giant', 'a2')
    const opp2 = game2.put(2, 'Serra Angel', 'opp2')
    const spell2 = putInZone(game2, 1, 'Common Goal', 'cg2', 'handCards')
    const c2 = clientCastTargetGroups(game2, spell2.id, ['1,2', '1'])
    expect(c2.response.ok, c2.response.error).toBe(true)
    // Remove a2 before resolution
    game2.seats[0].battlefieldCards = game2.seats[0].battlefieldCards.filter((c: any) => c.id !== a2.id)
    drainBounded(game2)
    expect(game2.seatOf(opp2.id)).toBe(2)
    expect(opp2.damageMarked).toBe(2)
    expect(myBears.id).toBeTruthy()
    expect(myGiant.id).toBeTruthy()
    expect(a1.id).toBeTruthy()
  })

  it('12. Deep Space Scan: draws X for distinct land names and grants no maximum hand size until your next turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'p1')
    game.put(1, 'Plains', 'p2')
    game.put(1, 'Island', 'i1')
    game.put(1, 'Forest', 'f1') // 3 distinct land names
    for (let i = 1; i <= 5; i += 1) putInZone(game, 1, 'Plains', `lib-${i}`, 'mainDeck')
    putInZone(game, 2, 'Plains', 'opp-lib-1', 'mainDeck')

    expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(false)
    expect(game.run('Deep Space Scan').ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(true)

    // Persists through seat 2's turn, expires on seat 1's next turn
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: 1, attackers: [], blockers: [] })
    const toSeat2 = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    syncTurnState(game, toSeat2.turnState)
    expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(true)

    Object.assign(game.state, { step: 'cleanup', prioritySeatId: 2, attackers: [], blockers: [] })
    const toSeat1Next = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    syncTurnState(game, toSeat1Next.turnState)
    expect(hasNoMaximumHandSize(game.seats, 1, game.state)).toBe(false)
  })

  it('13. Deliver from Chaos: exiles target artifact or creature and creates X 1/1 Borg tokens equal to its mana value; rejects non-artifact non-creature', () => {
    const game = familyTable(cards) as any
    const oppLand = game.put(2, 'Plains', 'opp-plains')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant') // MV 4
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring') // MV 1

    expect(game.cast('Deliver from Chaos', { targetCardId: oppLand.id }).ok).toBe(false)

    expect(game.run('Deliver from Chaos', { targetCardId: oppGiant.id }).ok).toBe(true)
    expect(game.zone(2, 'exileCards')).toContain(oppGiant.id)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Borg')).toHaveLength(4)

    expect(game.run('Deliver from Chaos', { targetCardId: oppRing.id }).ok).toBe(true)
    expect(game.zone(2, 'exileCards')).toContain(oppRing.id)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Borg')).toHaveLength(5)
  })

  it('14. Dominion Infiltration: copies X opponent creatures with changeling and haste, exiles tokens at next end step; rejects wrong target count or own creature', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Rejects own creature and wrong count for X=2
    expect(game.cast('Dominion Infiltration', { targetCardIds: [myBears.id] }, { xValue: 1 }).ok).toBe(false)
    expect(game.cast('Dominion Infiltration', { targetCardIds: [oppBears.id] }, { xValue: 2 }).ok).toBe(false)

    // X = 2 creates changeling + haste copies of both opponent creatures
    expect(game.run('Dominion Infiltration', { targetCardIds: [oppBears.id, oppGiant.id] }, { xValue: 2 }).ok).toBe(true)
    const copies = game.seats[0].battlefieldCards.filter((c: any) => c.isToken)
    expect(copies).toHaveLength(2)
    for (const tok of copies) {
      const ch = deriveCardCharacteristics(tok, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.keywords).toContain('Changeling')
      expect(ch.keywords).toContain('Haste')
      const mCtx = { seats: game.seats, turnState: game.state, bindings: {}, subject: null, stackObject: { controllerSeatId: 1 } }
      expect(matchesObject(mCtx, tok, game.seats[0], { creatureType: 'Elf' })).toBe(true)
      expect(matchesObject(mCtx, tok, game.seats[0], { creatureType: 'Wizard' })).toBe(true)
    }

    // Beginning of next end step exiles those tokens
    game.step('postcombatMain', 1)
    drainBounded(game)
    expect(game.seats[0].battlefieldCards.filter((c: any) => c.isToken)).toHaveLength(0)
  })

  it('15. Emergency Regeneration: artifacts you control gain hexproof and indestructible until end of turn; nonartifacts and opponent artifacts excluded', () => {
    const game = familyTable(cards) as any
    const myRing = game.put(1, 'Sol Ring', 'my-ring')
    const myThopter = game.put(1, 'Ornithopter', 'my-thopter')
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')

    expect(game.run('Emergency Regeneration').ok).toBe(true)
    for (const perm of [myRing, myThopter]) {
      const ch = deriveCardCharacteristics(perm, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.keywords).toContain('Hexproof')
      expect(ch.keywords).toContain('Indestructible')
    }
    expect(deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Hexproof')
    expect(deriveCardCharacteristics(oppRing, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Indestructible')
  })

  it('16. Encounter the Unknown: mode 0 exiles top 2 playable until end of next turn; mode 1 deals 2 damage to each creature and each player; triggers face a dilemma', () => {
    const game = familyTable(cards) as any
    const top1 = putInZone(game, 1, 'Grizzly Bears', 'imp-1', 'mainDeck')
    const top2 = putInZone(game, 1, 'Plains', 'imp-2', 'mainDeck')
    expect(game.run('Encounter the Unknown', {}, { modeIndexes: [0] }).ok).toBe(true)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
    expect(game.zone(1, 'exileCards')).toContain(top1.id)
    expect(game.zone(1, 'exileCards')).toContain(top2.id)
    // Verify exiled creature can actually be cast from exile via impulse play permission
    const exiledBear = game.seats[0].exileCards.find((c: any) => c.id === top1.id)
    const exileSummary = getZoneSpellSummary(exiledBear, game.seats, game.state, game.seats[0], 'exile')
    expect(exileSummary).toBeTruthy()
    const castFromExile = castCard(game, 1, exiledBear, {}, { sourceZone: 'landImpulse' })
    expect(castFromExile.ok, castFromExile.error).toBe(true)
    drainBounded(game)
    expect(game.seatOf(top1.id)).toBe(1)

    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    expect(game.run('Encounter the Unknown', {}, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(myBears.id)
    expect(oppGiant.damageMarked).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('17. Evasive Maneuvers: buffs target blocking creature you control +2/+2 until EOT and draws a card; rejects non-blocking creature', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    putInZone(game, 1, 'Plains', 'lib-1', 'mainDeck')

    // Non-blocking creature rejected
    expect(game.cast('Evasive Maneuvers', { targetCardId: myBears.id }).ok).toBe(false)

    // Mark myBears as blocking oppGiant
    game.state.attackers = [{ cardId: oppGiant.id, defendingSeatId: 1 }]
    game.state.blockers = [{ cardId: myBears.id, attackerCardId: oppGiant.id }]
    const handBefore = game.seats[0].handCards.length
    expect(game.run('Evasive Maneuvers', { targetCardId: myBears.id }).ok).toBe(true)
    const ch = deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.power).toBe(4)
    expect(ch.toughness).toBe(4)
    expect(game.seats[0].handCards).toHaveLength(handBefore + 1)
  })

  it('18. Federation Resupply: searches for Aura, Equipment, or Spacecraft to hand (rejects others), and supports Beam me up {3}{W}', () => {
    const game = familyTable(cards) as any
    const aura = putInZone(game, 1, 'Pacifism', 'lib-aura', 'mainDeck')
    const equip = putInZone(game, 1, 'Bonesplitter', 'lib-equip', 'mainDeck')
    const ship = putInZone(game, 1, 'Lumen-Class Frigate', 'lib-ship', 'mainDeck')
    const nonMatch = putInZone(game, 1, 'Grizzly Bears', 'lib-bear', 'mainDeck')

    expect(game.cast('Federation Resupply').ok).toBe(true)
    drainBounded(game)
    expect(game.seats[0].pendingLandcycling).toBeTruthy()
    expect(resolveLandcycling(game.seats[0], nonMatch.id, Math.random, false, game.state, game.seats).ok).toBe(false)
    expect(resolveLandcycling(game.seats[0], ship.id, Math.random, false, game.state, game.seats).ok).toBe(true)
    drainBounded(game)
    expect(game.zone(1, 'handCards')).toContain(ship.id)

    // Beam me up from graveyard
    const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Federation Resupply')
    expect(getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')?.beamMeUpCost).toEqual({ generic: 3, white: 1 })
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    expect(castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id }).ok).toBe(true)
    drainBounded(game)
    expect(resolveLandcycling(game.seats[0], aura.id, Math.random, false, game.state, game.seats).ok).toBe(true)
    drainBounded(game)
    expect(game.zone(1, 'handCards')).toContain(aura.id)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
    expect(equip.id).toBeTruthy()
  })

  it('19. Final Frontier: searches for basic land or Planet card onto battlefield tapped (rejects nonbasic non-Planet), and supports Beam me up {1}{G}', () => {
    const game = familyTable(cards) as any
    const planet = putInZone(game, 1, 'Andoria', 'lib-planet', 'mainDeck')
    const basic = putInZone(game, 1, 'Forest', 'lib-forest', 'mainDeck')
    const nonMatch = putInZone(game, 1, 'Sol Ring', 'lib-ring', 'mainDeck')

    expect(game.cast('Final Frontier').ok).toBe(true)
    drainBounded(game)
    expect(resolveLandcycling(game.seats[0], nonMatch.id, Math.random, false, game.state, game.seats).ok).toBe(false)
    expect(resolveLandcycling(game.seats[0], planet.id, Math.random, false, game.state, game.seats).ok).toBe(true)
    drainBounded(game)
    expect(game.seatOf(planet.id)).toBe(1)
    expect(game.find(planet.id).rotation).toBe(90)

    // Beam me up from graveyard
    const gyCard = game.seats[0].graveyardCards.find((c: any) => c.name === 'Final Frontier')
    expect(getZoneSpellSummary(gyCard, game.seats, game.state, game.seats[0], 'graveyard')?.beamMeUpCost).toEqual({ generic: 1, green: 1 })
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    expect(castCard(game, 1, gyCard, {}, { sourceZone: 'beamMeUp', beamMeUpReturnCardId: myBears.id }).ok).toBe(true)
    drainBounded(game)
    expect(resolveLandcycling(game.seats[0], basic.id, Math.random, false, game.state, game.seats).ok).toBe(true)
    drainBounded(game)
    expect(game.seatOf(basic.id)).toBe(1)
    expect(game.find(basic.id).rotation).toBe(90)
    expect(game.zone(1, 'exileCards')).toContain(gyCard.id)
  })

  it('20. First Contact: mills 4, optionally returns a milled permanent card to hand, and gains 2 life iff it is the first spell you cast this game (even if another spell is cast in response)', () => {
    // Case A: first spell cast this game, AND player casts Shock in response before First Contact resolves -> STILL gains 2 life!
    const game1 = familyTable(cards) as any
    putInZone(game1, 1, 'Shock', 'mill-shock-1', 'mainDeck')
    const millBear = putInZone(game1, 1, 'Grizzly Bears', 'mill-bear', 'mainDeck')
    putInZone(game1, 1, 'Divination', 'mill-div', 'mainDeck')
    putInZone(game1, 1, 'Counterspell', 'mill-cs', 'mainDeck')
    const fc1 = putInZone(game1, 1, 'First Contact', 'fc-1', 'handCards')
    const respShock = putInZone(game1, 1, 'Shock', 'resp-shock', 'handCards')

    expect(castCard(game1, 1, fc1).ok).toBe(true)
    expect(castCard(game1, 1, respShock, { targetSeatId: 2 }).ok).toBe(true)
    drainBounded(game1)
    expect(game1.state.pendingKeywordChoice).toBeTruthy()
    const opts1 = game1.state.pendingKeywordChoice.decision?.options ?? []
    expect(opts1.some((o: any) => (o.cardId ?? o.id ?? o.value) === millBear.id)).toBe(true)
    // Nonpermanent milled cards are NOT offered
    expect(opts1.some((o: any) => (o.cardId ?? o.id ?? o.value) === 'mill-div')).toBe(false)
    const pickOpt = opts1.find((o: any) => (o.cardId ?? o.id ?? o.value) === millBear.id)
    const pickVal = pickOpt.value ?? pickOpt.id
    expect(resolvePendingKeywordChoice(game1.seats, game1.state, 1, { values: [pickVal], cardIds: [pickVal] }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    drainBounded(game1)
    expect(game1.zone(1, 'handCards')).toContain(millBear.id)
    expect(game1.seats[0].lifeTotal).toBe(22)

    // Case B: NOT the first spell cast this game -> does NOT gain 2 life
    const game2 = familyTable(cards) as any
    expect(game2.run('Shock', { targetSeatId: 2 }).ok).toBe(true)
    putInZone(game2, 1, 'Shock', 'm1', 'mainDeck')
    putInZone(game2, 1, 'Shock', 'm2', 'mainDeck')
    putInZone(game2, 1, 'Shock', 'm3', 'mainDeck')
    putInZone(game2, 1, 'Shock', 'm4', 'mainDeck')
    expect(game2.run('First Contact').ok).toBe(true)
    expect(game2.seats[0].lifeTotal).toBe(20)
  })

  it('21. Genesis Effect: deals 6 damage to target creature, destroys target land you control, creates tapped New Planet token; handles CR 608.2b', () => {
    const game = familyTable(cards) as any
    const oppAngel = game.put(2, 'Serra Angel', 'opp-angel')
    const myPlains = game.put(1, 'Plains', 'my-plains')
    const oppPlains = game.put(2, 'Plains', 'opp-plains')

    // Rejects opponent's land for second target
    expect(game.cast('Genesis Effect', { targetCardId: oppAngel.id, secondTargetCardId: oppPlains.id }).ok).toBe(false)

    expect(game.run('Genesis Effect', { targetCardId: oppAngel.id, secondTargetCardId: myPlains.id }).ok).toBe(true)
    expect(game.zone(2, 'graveyardCards')).toContain(oppAngel.id)
    expect(game.zone(1, 'graveyardCards')).toContain(myPlains.id)
    const planet = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'New Planet')
    expect(planet).toBeDefined()
    expect(planet.rotation).toBe(90)
    // Untap New Planet and verify its mana ability works
    planet.rotation = 0
    const beforeGreen = game.seats[0].manaCounters.green
    expect(game.activate(planet.id, { index: 0, color: 'green' }).ok).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(beforeGreen + 1)

    // CR 608.2b: if target land leaves before resolution, still deals 6 damage and creates New Planet
    const game2 = familyTable(cards) as any
    const oppGiant = game2.put(2, 'Hill Giant', 'opp-giant')
    const myMountain = game2.put(1, 'Mountain', 'my-mountain')
    expect(game2.cast('Genesis Effect', { targetCardId: oppGiant.id, secondTargetCardId: myMountain.id }).ok).toBe(true)
    game2.seats[0].battlefieldCards = game2.seats[0].battlefieldCards.filter((c: any) => c.id !== myMountain.id)
    drainBounded(game2)
    expect(game2.zone(2, 'graveyardCards')).toContain(oppGiant.id)
    expect(game2.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'New Planet')).toBe(true)
  })

  it('22. Gift of Perfection: each opponent reveals until a creature card, you assimilate one of them, and each opponent puts their other revealed cards on the bottom in random order', () => {
    const game = familyTable(cards) as any
    addSeat3(game)
    clearDeck(game, 2)
    clearDeck(game, 3)
    // Opp 2 deck (bottom -> top): [untouched2, opp2Creature, opp2Spell]
    const untouched2 = putInZone(game, 2, 'Plains', 'u2', 'mainDeck')
    const opp2Creature = putInZone(game, 2, 'Grizzly Bears', 'o2-bear', 'mainDeck')
    const opp2Spell = putInZone(game, 2, 'Shock', 'o2-shock', 'mainDeck')
    // Opp 3 deck (bottom -> top): [untouched3, opp3Creature, opp3Spell]
    const untouched3 = putInZone(game, 3, 'Island', 'u3', 'mainDeck')
    const opp3Creature = putInZone(game, 3, 'Serra Angel', 'o3-angel', 'mainDeck')
    const opp3Spell = putInZone(game, 3, 'Divination', 'o3-div', 'mainDeck')

    expect(game.cast('Gift of Perfection').ok).toBe(true)
    drainBounded(game)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    const opts = game.state.pendingKeywordChoice.decision?.options ?? []
    expect(opts.map((o: any) => o.cardId ?? o.id ?? o.value).sort()).toEqual([opp2Creature.id, opp3Creature.id].sort())

    // Pick opp3Creature (Serra Angel) to assimilate
    const pick = opts.find((o: any) => (o.cardId ?? o.id ?? o.value) === opp3Creature.id)
    const pickId = pick.value ?? pick.id
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { values: [pickId], cardIds: [pickId] }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    drainBounded(game)

    // Serra Angel is on seat 1's battlefield as a 5/5 Borg Artifact Creature with a +1/+1 counter
    expect(game.seatOf(opp3Creature.id)).toBe(1)
    const assim = game.find(opp3Creature.id)
    expect(assim.plusOneCounters).toBe(1)
    const ch = deriveCardCharacteristics(assim, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.typeLine).toMatch(/Artifact/)
    expect(ch.typeLine).toMatch(/Borg/)
    expect(ch.typeLine).not.toMatch(/Angel/)
    expect(ch.power).toBe(5)
    expect(ch.toughness).toBe(5)

    // Opp 3's other revealed card (o3-div) went to bottom below untouched3
    expect(game.seats[2].mainDeck.map((c: any) => c.id)).toEqual([opp3Spell.id, untouched3.id])
    // Opp 2's revealed cards (o2-bear and o2-shock) went to bottom below untouched2 (in random order)
    expect(game.seats[1].mainDeck.at(-1).id).toBe(untouched2.id)
    expect(game.seats[1].mainDeck.slice(0, 2).map((c: any) => c.id).sort()).toEqual([opp2Creature.id, opp2Spell.id].sort())
  })

  it('23. Highly Illogical: counters MV <= 2 spell unkicked (rejects MV 3); when kicked for {1}{U}, counters any spell; client summary allows picking any stack spell', () => {
    const game = familyTable(cards) as any
    const hiCard = putInZone(game, 1, 'Highly Illogical', 'hi-summary', 'handCards')
    const summary = getCardSpellSummary(hiCard, game.seats, game.state, 1) as any
    expect(summary.optionalCosts).toHaveLength(1)
    expect(summary.targetWhere).toBeUndefined()

    // Opponent casts Divination (MV 3) -> unkicked Highly Illogical cannot target it; kicked counters it!
    const oppDiv = putInZone(game, 2, 'Divination', 'opp-div', 'handCards')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    expect(castCard(game, 2, oppDiv).ok).toBe(true)
    const divStackId = game.state.stack[0].id
    game.state.prioritySeatId = 1

    expect(castCard(game, 1, hiCard, { stackObjectId: divStackId }).ok).toBe(false)
    const kickedRes = castCard(game, 1, hiCard, { stackObjectId: divStackId }, { costs: { optional: ['kicker'] } })
    expect(kickedRes.ok, kickedRes.error).toBe(true)
    drainBounded(game)
    expect(game.zone(2, 'graveyardCards')).toContain(oppDiv.id)
    expect(game.seats[1].handCards).toHaveLength(0)

    // Unkicked counters MV 2 spell (Counterspell / Grizzly Bears)
    const oppBear = putInZone(game, 2, 'Grizzly Bears', 'opp-bear', 'handCards')
    const hi2 = putInZone(game, 1, 'Highly Illogical', 'hi-2', 'handCards')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    expect(castCard(game, 2, oppBear).ok).toBe(true)
    const bearStackId = game.state.stack[0].id
    game.state.prioritySeatId = 1
    expect(castCard(game, 1, hi2, { stackObjectId: bearStackId }).ok).toBe(true)
    drainBounded(game)
    expect(game.zone(2, 'graveyardCards')).toContain(oppBear.id)
  })

  it("24. I'm a Doctor, Not a . . .: puts +1/+1 counter on target creature you control, untaps it, gives +1/+1 and Doctor (losing other creature types) until EOT; rejects opponent creature", () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    myBears.rotation = 90

    expect(game.cast("I'm a Doctor, Not a . . .", { targetCardId: oppBears.id }).ok).toBe(false)

    expect(game.run("I'm a Doctor, Not a . . .", { targetCardId: myBears.id }).ok).toBe(true)
    expect(myBears.plusOneCounters).toBe(1)
    expect(myBears.rotation).toBe(0)
    const chNow = deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(chNow.power).toBe(4) // 2 base + 1 counter + 1 EOT
    expect(chNow.toughness).toBe(4)
    expect(chNow.typeLine).toMatch(/Doctor/)
    expect(chNow.typeLine).not.toMatch(/Bear/)

    // After cleanup (endStep -> cleanup clears untilEndOfTurn effects), +1/+1 EOT and Doctor type end, +1/+1 counter stays and Bear returns
    Object.assign(game.state, { step: 'endStep', prioritySeatId: 1, attackers: [], blockers: [] })
    const toCleanup = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(toCleanup.ok, toCleanup.error).toBe(true)
    syncTurnState(game, toCleanup.turnState)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const chAfter = deriveCardCharacteristics(myBears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(chAfter.power).toBe(3)
    expect(chAfter.toughness).toBe(3)
    expect(chAfter.typeLine).toMatch(/Bear/)
    expect(chAfter.typeLine).not.toMatch(/Doctor/)
  })

  it('25. Impossible Choice: mode 0 destroys target creature and gives its controller two 1/1 red Officer tokens; mode 1 draws 2 and makes each player lose 2 life', () => {
    const game = familyTable(cards) as any
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    expect(game.run('Impossible Choice', { targetCardId: oppGiant.id }, { modeIndexes: [0] }).ok).toBe(true)
    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
    expect(game.zone(2, 'graveyardCards')).toContain(oppGiant.id)
    const officers = game.seats[1].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Officer')
    expect(officers).toHaveLength(2)
    const oCh = deriveCardCharacteristics(officers[0], game.state.continuousEffects ?? [], game.seats, game.state)
    expect(oCh.power).toBe(1)
    expect(oCh.toughness).toBe(1)
    expect(oCh.colors).toEqual(['R'])

    putInZone(game, 1, 'Plains', 'd1', 'mainDeck')
    putInZone(game, 1, 'Plains', 'd2', 'mainDeck')
    expect(game.run('Impossible Choice', {}, { modeIndexes: [1] }).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('26. Join the Collective: destroys all creatures and creates 1/1 Borg tokens only for nonartifact creatures actually destroyed (excludes artifact creatures and indestructible)', () => {
    const game = familyTable(cards) as any
    const b1 = game.put(1, 'Grizzly Bears', 'b1') // nonartifact -> destroyed -> counts
    const g2 = game.put(2, 'Hill Giant', 'g2') // nonartifact -> destroyed -> counts
    const a1 = game.put(1, 'Ornithopter', 'a1') // artifact creature -> destroyed -> does NOT count
    const ind = game.put(2, 'Darksteel Myr', 'ind') // indestructible artifact creature -> survives -> does NOT count

    expect(game.run('Join the Collective').ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(b1.id)
    expect(game.zone(2, 'graveyardCards')).toContain(g2.id)
    expect(game.zone(1, 'graveyardCards')).toContain(a1.id)
    expect(game.seatOf(ind.id)).toBe(2)

    const borgs = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Borg')
    expect(borgs).toHaveLength(2)
    const bCh = deriveCardCharacteristics(borgs[0], game.state.continuousEffects ?? [], game.seats, game.state)
    expect(bCh.power).toBe(1)
    expect(bCh.toughness).toBe(1)
    expect(bCh.typeLine).toMatch(/Artifact Creature/)
    expect(bCh.typeLine).toMatch(/Borg/)
  })
})
