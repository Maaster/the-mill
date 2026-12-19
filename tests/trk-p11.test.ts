import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  cardHasRule,
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinition,
  getCardLandRulesDefinitions,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { castSourceLabel, findCastCard, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { arePermanentsPreventedFromPhasingIn } from '../server/engine/domains/zone-and-target-rules.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  playBasicLand,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { adjustPermanentCounterForRules } from '../server/rules-state.mjs'
import { getSeatPlayPermissionView } from '../server/table-view.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P11_CARDS = [
  'Tell Me What You See',
  'The City on the Edge of Forever',
  'The Holodeck',
  'The Inner Light',
  'The Measure of a Man',
  'The Naked Time',
  'The Sword of Kahless',
  'The Wrath of Khan',
  'Those Old Scientists',
  'Tricorder',
  'Type-2 Phaser',
  'Unification',
  'Vengeance Mission',
  'Warp Core',
  'Warp Speed',
  'Year of Hell',
  'Artificial Anomaly',
  'Federation Outpost',
  'Gaseous Anomaly',
  "Ni'Var Science Academy",
  'Q Continuum',
  "Quark's Bar",
  'Shore Leave Planet',
  'Spatial Anomaly',
  'Subspace Anomaly',
  'Temporal Anomaly',
  'The Unicomplex',
]

const SUPPORT_CARDS = [
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Grizzly Bears',
  'Hill Giant',
  'Craw Wurm',
  'Savannah Lions',
  'Llanowar Elves',
  'Isamaru, Hound of Konda',
  'Sol Ring',
  'Shock',
  'Boros Charm',
  'Starship Enterprise',
  'Chancellor Gorkon',
  'Seven of Nine',
  'Shivan Dragon',
  'Ornithopter',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P11_CARDS, ...SUPPORT_CARDS])
}, 30_000)

function makeCard(name: string, id: string, ownerSeatId: number) {
  const c = { ...structuredClone(cards.get(name)), id, ownerSeatId }
  if (/\bLand\b/i.test(c.type_line ?? '')) {
    const defs = getCardLandRulesDefinitions(c)
    c.landRulesDefinitions = defs
    c.landRulesDefinition = getCardLandRulesDefinition(c) ?? defs?.[0] ?? null
  }
  return c
}

function putLand(game: any, seatId: number, name: string, id: string) {
  const card = game.put(seatId, name, id)
  const defs = getCardLandRulesDefinitions(card)
  card.landRulesDefinitions = defs
  card.landRulesDefinition = getCardLandRulesDefinition(card) ?? defs?.[0] ?? null
  return card
}

function phasedOutIds(seat: any) {
  return (seat.phasedOutPermanentGroups ?? []).flatMap((g: any) =>
    (g.cards ?? []).map((entry: any) => entry.card?.id).filter(Boolean))
}

function putLibraryCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const c = makeCard(name, id, seatId)
  seat.mainDeck.push(c)
  seat.deckCount = seat.mainDeck.length
  return c
}

function putHandCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const c = makeCard(name, id, seatId)
  seat.handCards.push(c)
  seat.handCount = seat.handCards.length
  return c
}

function putGraveyardCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const c = makeCard(name, id, seatId)
  seat.graveyardCards.push(c)
  seat.graveyardCount = seat.graveyardCards.length
  return c
}

function setMana(seat: any, pool: Record<string, number>) {
  for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  Object.assign(seat.manaCounters, pool)
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function castFrom(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats,
    game.state,
    seatId,
    card.id,
    def,
    targets,
    getBattlefieldTriggeredAbilities,
    choices,
  ) as any
}

function syncState(game: any, next: any) {
  for (const key of Object.keys(game.state)) {
    if (!Object.hasOwn(next, key)) delete game.state[key]
  }
  Object.assign(game.state, next)
}

function advanceToNextTurn(game: any) {
  Object.assign(game.state, {
    step: 'cleanup',
    prioritySeatId: game.state.activeSeatId,
    attackers: [],
    blockers: [],
  })
  const res = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
  expect(res.ok, res.error).toBe(true)
  syncState(game, res.turnState)
  return res
}

function advanceSagaToSeat1Main(game: any, tag: string) {
  putLibraryCard(game, 1, 'Plains', `saga-lib-1-${tag}`)
  putLibraryCard(game, 2, 'Plains', `saga-lib-2-${tag}`)
  advanceEndOfTurn(game)
  advanceEndOfTurn(game)
  game.step('draw', 1)
}

function drainSurveilToGraveyard(game: any, answers: any[] = [], maxSteps = 50) {
  const queue = [...answers]
  for (let i = 0; i < maxSteps; i += 1) {
    let progressed = false
    for (const seat of game.seats) {
      if (seat.pendingLandcycling) {
        const pick = queue.shift() ?? seat.pendingLandcycling.candidateCardIds[0] ?? null
        const res = resolveLandcycling(seat, pick, Math.random, false, game.state, game.seats) as any
        expect(res.ok, res.error).toBe(true)
        progressed = true
      }
      if (seat.pendingInspection) {
        const count = seat.pendingInspectionCount ?? 1
        const res = resolveInspection(
          seat,
          Array.from({ length: count }, () => 'graveyard'),
          Array.from({ length: count }, (_, idx) => idx),
        ) as any
        expect(res.ok, res.error).toBe(true)
        delete game.state.pendingInspectionSeatId
        progressed = true
      }
    }
    if (progressed) continue
    const choice = game.state.pendingKeywordChoice
    if (choice) {
      const options = choice.decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      const payload = Array.isArray(next)
        ? { values: next, cardIds: next }
        : { value: next ?? first ?? 'yes' }
      const res = resolvePendingKeywordChoice(
        game.seats,
        game.state,
        choice.chooserSeatId,
        payload,
        getBattlefieldTriggeredAbilities,
      ) as any
      expect(res.ok, res.error).toBe(true)
      continue
    }
    if (game.state.stack.length > 0) {
      game.resolve()
      continue
    }
    break
  }
  expect(game.state.stack).toHaveLength(0)
  expect(game.state.pendingKeywordChoice ?? null).toBeNull()
  expect(queue).toEqual([])
}

function advanceEndOfTurn(game: any) {
  Object.assign(game.state, {
    step: 'endStep',
    prioritySeatId: game.state.activeSeatId,
    attackers: [],
    blockers: [],
  })
  const toCleanup = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
  expect(toCleanup.ok, toCleanup.error).toBe(true)
  syncState(game, toCleanup.turnState)
  const toNext = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
  expect(toNext.ok, toNext.error).toBe(true)
  syncState(game, toNext.turnState)
  return toNext
}

function playLandCard(game: any, seatId: number, card: any, options: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const res = playBasicLand(game.seats, game.state, seatId, card.id, options) as any
  if (res.ok) {
    game.trigger([
      {
        type: 'permanent-entered',
        cardId: card.id,
        seatId,
        ownerSeatId: card.ownerSeatId ?? seatId,
        cardName: card.name,
        name: card.name,
        typeLine: card.type_line,
        sourceZone: options.sourceZone ?? 'hand',
      },
      ...(res.events ?? []),
    ])
  }
  return res
}

describe('TRK / TRC Stage B Package P11: Artifacts, Enchantments & Lands (27 cards)', () => {
  it('1. Tell Me What You See: opponent choice (draw vs lose 4 + surveil 1) and face-a-dilemma optional self-bounce', () => {
    // Path A: target opponent chooses to let you draw a card; then facing a dilemma bounces it.
    const gameA = familyTable(cards) as any
    putLibraryCard(gameA, 1, 'Plains', 'lib-1')
    putLibraryCard(gameA, 1, 'Island', 'lib-2')
    const handBefore = gameA.seats[0].handCards.length

    gameA.run('Tell Me What You See', {}, {}, ['2', 'draw'])
    expect(gameA.seats[0].handCards.length).toBe(handBefore + 1)
    expect(gameA.seats[1].lifeTotal).toBe(20)
    expect(gameA.seats[0].graveyardCards).toHaveLength(0)
    const tmwys = gameA.seats[0].battlefieldCards.find((c: any) => c.name === 'Tell Me What You See')
    expect(tmwys).toBeDefined()

    // Face a dilemma (cast modal Boros Charm mode 0) -> accept bounce
    gameA.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] }, ['yes'])
    expect(gameA.seats[1].lifeTotal).toBe(16)
    expect(gameA.zone(1, 'handCards')).toContain(tmwys.id)
    expect(gameA.seatOf(tmwys.id)).toBeUndefined()

    // Path B: target opponent declines -> loses 4 life and controller surveils 1 into graveyard; declining dilemma bounce leaves it on battlefield.
    const gameB = familyTable(cards) as any
    const topCard = putLibraryCard(gameB, 1, 'Swamp', 'top-swamp')
    const handBeforeB = gameB.seats[0].handCards.length
    const resB = gameB.cast('Tell Me What You See')
    expect(resB.ok).toBe(true)
    gameB.trigger(resB.events ?? [])
    drainSurveilToGraveyard(gameB, ['2', 'decline'])

    expect(gameB.seats[0].handCards.length).toBe(handBeforeB)
    expect(gameB.seats[1].lifeTotal).toBe(16)
    expect(gameB.zone(1, 'graveyardCards')).toContain(topCard.id)

    const tmwysB = gameB.seats[0].battlefieldCards.find((c: any) => c.name === 'Tell Me What You See')
    gameB.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] }, ['no'])
    expect(gameB.seatOf(tmwysB.id)).toBe(1)
  })

  it('2. The City on the Edge of Forever: I phases out artifacts & creatures + creates 0/1 Human preventing phase-in; II draw 2 & each loses 2; III sac creature token for 5 life (or 0 if none)', () => {
    const game = familyTable(cards) as any
    const myBear = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    const myEnch = game.put(1, 'Warp Speed', 'my-ench')
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Plains', `lib-${i}`)

    // Chapter I: all artifacts & creatures phase out (enchantment stays); 0/1 white Human token created
    game.run('The City on the Edge of Forever')
    expect(game.find(myBear.id)).toBeUndefined()
    expect(game.find(oppRing.id)).toBeUndefined()
    expect(game.find(oppGiant.id)).toBeUndefined()
    expect(phasedOutIds(game.seats[0])).toContain(myBear.id)
    expect(phasedOutIds(game.seats[1])).toContain(oppRing.id)
    expect(phasedOutIds(game.seats[1])).toContain(oppGiant.id)
    expect(game.seatOf(myEnch.id)).toBe(1)

    const humanToken = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Human')
    expect(humanToken).toBeDefined()
    expect(derived(game, humanToken).power).toBe(0)
    expect(derived(game, humanToken).toughness).toBe(1)
    expect(arePermanentsPreventedFromPhasingIn(game.seats, game.state, cardHasRule)).toBe(true)

    // Advance to seat 1's next turn -> Chapter II (draw 2, each player loses 2); phased-out permanents stayed phased out!
    const handBeforeII = game.seats[0].handCards.length
    advanceSagaToSeat1Main(game, 'city-2')
    game.drain()
    expect(phasedOutIds(game.seats[0])).toContain(myBear.id)
    expect(game.seats[0].handCards.length).toBe(handBeforeII + 2)
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)

    // Advance to seat 1's next turn -> Chapter III sacrifices the Human token (sole creature token) and gains 5 life
    advanceSagaToSeat1Main(game, 'city-3')
    game.drain()
    expect(game.find(humanToken.id)).toBeUndefined()
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(arePermanentsPreventedFromPhasingIn(game.seats, game.state, cardHasRule)).toBe(false)

    // Next untap for seat 1: with the Human token gone, myBear phases back in!
    advanceSagaToSeat1Main(game, 'city-4')
    expect(game.seatOf(myBear.id)).toBe(1)

    // Negative case: if you control no creature tokens on Chapter III, you gain 0 life
    const gameNoTok = familyTable(cards) as any
    for (let i = 1; i <= 6; i += 1) putLibraryCard(gameNoTok, 1, 'Plains', `nt-lib-${i}`)
    gameNoTok.run('The City on the Edge of Forever')
    const tok = gameNoTok.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Human')
    gameNoTok.seats[0].battlefieldCards = gameNoTok.seats[0].battlefieldCards.filter((c: any) => c.id !== tok.id)
    advanceSagaToSeat1Main(gameNoTok, 'nt-2')
    gameNoTok.drain()
    expect(gameNoTok.seats[0].lifeTotal).toBe(18)
    advanceSagaToSeat1Main(gameNoTok, 'nt-3')
    gameNoTok.drain()
    expect(gameNoTok.seats[0].lifeTotal).toBe(18)
  })

  it('3. The Holodeck: once per turn plays a permanent (spell or land) from sideboard or graveyard, rejects non-permanents and opponent turns, and exposes client-cast/table-view flags', () => {
    const game = familyTable(cards) as any
    const sbBear = makeCard('Grizzly Bears', 'sb-bear', 1)
    const sbLand = makeCard('Forest', 'sb-forest', 1)
    const sbShock = makeCard('Shock', 'sb-shock', 1)
    game.seats[0].sideboardCards = [sbBear, sbLand, sbShock]
    const gyBear = putGraveyardCard(game, 1, 'Savannah Lions', 'gy-lions')
    const gyLand = putGraveyardCard(game, 1, 'Plains', 'gy-plains')
    const gyShock = putGraveyardCard(game, 1, 'Shock', 'gy-shock')

    // Before Holodeck: sideboard play rejected & table-view flag absent
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canPlayFromSideboard).toBeUndefined()
    expect(castFrom(game, 1, sbBear, {}, { sourceZone: 'sideboard' }).ok).toBe(false)

    // Cast The Holodeck
    game.run('The Holodeck')
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canPlayFromSideboard).toBe(true)
    expect(castSourceLabel('sideboard')).toBe('sideboard')
    expect(findCastCard(game.seats, game.state, game.seats[0], 'sideboard', sbBear.id)?.id).toBe(sbBear.id)
    expect(getZoneSpellSummary(sbBear, game.seats, game.state, game.seats[0], 'sideboard')?.sideboardCastPermitted).toBe(true)
    expect(getZoneSpellSummary(sbShock, game.seats, game.state, game.seats[0], 'sideboard')?.sideboardCastPermitted).toBeUndefined()
    expect(getZoneSpellSummary(gyBear, game.seats, game.state, game.seats[0], 'graveyard')?.graveyardCastPermitted).toBe(true)

    // Negative: non-permanent card (Shock) from sideboard or graveyard is rejected
    expect(castFrom(game, 1, sbShock, { targetSeatId: 2 }, { sourceZone: 'sideboard' }).ok).toBe(false)
    expect(castFrom(game, 1, gyShock, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

    // Turn 1: Cast permanent creature from sideboard -> succeeds, consumes once-per-turn cap
    const castSb = castFrom(game, 1, sbBear, {}, { sourceZone: 'sideboard' })
    expect(castSb.ok, castSb.error).toBe(true)
    game.drain()
    expect(game.seatOf(sbBear.id)).toBe(1)
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canPlayFromSideboard).toBeUndefined()

    // Same turn: second play (from sideboard OR graveyard) is rejected!
    expect(playLandCard(game, 1, sbLand, { sourceZone: 'sideboard' }).ok).toBe(false)
    expect(castFrom(game, 1, gyBear, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    expect(playLandCard(game, 1, gyLand, { sourceZone: 'graveyard' }).ok).toBe(false)

    // Turn 2 (opponent's turn): Holodeck does NOT permit play on opponent's turn
    advanceToNextTurn(game)
    expect(game.state.activeSeatId).toBe(2)
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canPlayFromSideboard).toBeUndefined()
    expect(castFrom(game, 1, gyBear, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

    // Turn 3 (seat 1's turn): Play land from sideboard -> succeeds and consumes once-per-turn cap
    advanceToNextTurn(game)
    expect(game.state.activeSeatId).toBe(1)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    expect(getSeatPlayPermissionView(game.seats, game.state, game.seats[0]).canPlayFromSideboard).toBe(true)
    const playSbLand = playLandCard(game, 1, sbLand, { sourceZone: 'sideboard' })
    expect(playSbLand.ok, playSbLand.error).toBe(true)
    expect(game.seatOf(sbLand.id)).toBe(1)
    expect(castFrom(game, 1, gyBear, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)

    // Turn 5 (seat 1's turn): Cast permanent from graveyard -> succeeds
    advanceToNextTurn(game)
    advanceToNextTurn(game)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    setMana(game.seats[0], { white: 10, green: 10, colorless: 10 })
    const castGy = castFrom(game, 1, gyBear, {}, { sourceZone: 'graveyardPermission' })
    expect(castGy.ok, castGy.error).toBe(true)
    game.drain()
    expect(game.seatOf(gyBear.id)).toBe(1)

    // Turn 7 (seat 1's turn): Play land from graveyard -> succeeds
    advanceToNextTurn(game)
    advanceToNextTurn(game)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    const playGyLand = playLandCard(game, 1, gyLand, { sourceZone: 'graveyard' })
    expect(playGyLand.ok, playGyLand.error).toBe(true)
    expect(game.seatOf(gyLand.id)).toBe(1)
  })

  it('4. The Inner Light: I reanimates green/white creature (rejects red), II draws equal to combat damage dealt to player, III gains greatest power life + Treasure', () => {
    const game = familyTable(cards) as any
    const gyGreen = putGraveyardCard(game, 1, 'Craw Wurm', 'gy-wurm')
    const gyRed = putGraveyardCard(game, 1, 'Hill Giant', 'gy-red')
    const mySmall = game.put(1, 'Grizzly Bears', 'my-bears')
    for (let i = 1; i <= 10; i += 1) putLibraryCard(game, 1, 'Plains', `il-lib-${i}`)

    // Chapter I: only green or white creature card in your graveyard is offered/legal (gyRed rejected)
    const castRes = game.cast('The Inner Light')
    expect(castRes.ok).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve() // resolves Saga onto battlefield -> Chapter I triggers and asks for target
    const choiceI = game.state.pendingKeywordChoice
    expect(choiceI).toBeTruthy()
    const optIds = (choiceI.decision?.options ?? []).map((o: any) => o.value ?? o.id)
    expect(optIds).toContain(gyGreen.id)
    expect(optIds).not.toContain(gyRed.id)
    game.drain([gyGreen.id])
    expect(game.seatOf(gyGreen.id)).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(gyRed.id)

    // Advance to Chapter II: target Craw Wurm (6/4) -> combat damage to opponent draws 6 cards!
    advanceSagaToSeat1Main(game, 'il-2')
    game.drain([gyGreen.id])
    const handBeforeCombat = game.seats[0].handCards.length
    const wurmOnBf = game.find(gyGreen.id)
    wurmOnBf.enteredTurnNumber = 0
    delete wurmOnBf.controlChangedTurnNumber
    game.attack(gyGreen.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].handCards.length).toBe(handBeforeCombat + 6)

    // Advance to Chapter III: greatest power among creatures you control (Craw Wurm = 6 vs Grizzly Bears = 2) -> gain 6 life + Treasure token
    const lifeBeforeIII = game.seats[0].lifeTotal
    advanceSagaToSeat1Main(game, 'il-3')
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(lifeBeforeIII + 6)
    const treasure = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Treasure')
    expect(treasure).toBeDefined()
    expect(mySmall.id).toBe('my-bears')
  })

  it('5. The Measure of a Man: I exiles nontoken artifact/creature (rejects token, allows 0 targets), II investigates Clue, III returns exiled card under owner + gain 2 life', () => {
    const game = familyTable(cards) as any
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    const oppToken = {
      id: 'opp-tok',
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      power: '1',
      toughness: '1',
      colors: ['W'],
      keywords: [],
      isToken: true,
      ownerSeatId: 2,
      enteredTurnNumber: 0,
      rotation: 0,
      counters: {},
    }
    game.seats[1].battlefieldCards.push(oppToken)

    // Cast The Measure of a Man -> Chapter I offers oppGiant (nontoken) and NOT oppToken
    const castRes = game.cast('The Measure of a Man')
    expect(castRes.ok).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve()
    const choiceI = game.state.pendingKeywordChoice
    expect(choiceI).toBeTruthy()
    const optIds = (choiceI.decision?.options ?? []).map((o: any) => o.value ?? o.id)
    expect(optIds).toContain(oppGiant.id)
    expect(optIds).not.toContain(oppToken.id)
    game.drain([oppGiant.id])
    expect(game.zone(2, 'exileCards')).toContain(oppGiant.id)

    // Chapter II -> Investigate (Clue token)
    advanceSagaToSeat1Main(game, 'meas-2')
    game.drain()
    const clue = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Clue')
    expect(clue).toBeDefined()

    // Chapter III -> returns oppGiant under its owner's (seat 2) control and seat 1 gains 2 life
    advanceSagaToSeat1Main(game, 'meas-3')
    game.drain()
    expect(game.seatOf(oppGiant.id)).toBe(2)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('6. The Naked Time: I fetches basic Mountain tapped, II gives entering own creatures +1/+1 counter and haste (not opponent creatures), III sacrifices a land', () => {
    const game = familyTable(cards) as any
    const libMtn = putLibraryCard(game, 1, 'Mountain', 'lib-mtn')
    const libPlains = putLibraryCard(game, 1, 'Plains', 'lib-plains')

    // Chapter I: search for basic Mountain -> enters tapped (Plains ineligible)
    const castRes = game.cast('The Naked Time')
    expect(castRes.ok).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve() // enters -> Chapter I triggers
    game.resolve() // Chapter I resolves -> pendingLandcycling search
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toContain(libMtn.id)
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).not.toContain(libPlains.id)
    game.drain([libMtn.id])
    const mtnOnBf = game.find(libMtn.id)
    expect(mtnOnBf).toBeDefined()
    expect(mtnOnBf.rotation).toBe(90)

    // Chapter II: whenever a creature you control enters this turn, +1/+1 counter and haste until EOT
    advanceSagaToSeat1Main(game, 'nt-2')
    game.drain()
    game.run('Grizzly Bears')
    const enteredBear = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(enteredBear.plusOneCounters).toBe(1)
    expect(derived(game, enteredBear).keywords).toContain('Haste')
    expect(derived(game, enteredBear).power).toBe(3)

    // Opponent creature entering does NOT trigger Chapter II's delayed trigger
    const oppBear = putHandCard(game, 2, 'Grizzly Bears', 'opp-hand-bear')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    expect(castFrom(game, 2, oppBear).ok).toBe(true)
    game.drain()
    expect(oppBear.plusOneCounters ?? 0).toBe(0)
    expect(derived(game, oppBear).keywords).not.toContain('Haste')
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1

    // Chapter III: sacrifice a land (add a second land so player chooses which land to sacrifice)
    const extraForest = putLand(game, 1, 'Forest', 'extra-forest')
    advanceSagaToSeat1Main(game, 'nt-3')
    game.drain([[libMtn.id]])
    expect(game.find(libMtn.id)).toBeUndefined()
    expect(game.zone(1, 'graveyardCards')).toContain(libMtn.id)
    expect(game.find(extraForest.id)).toBeDefined()
  })

  it('7. The Sword of Kahless: equips for {2}, grants +2/+2 and attack trigger putting a Klingon/Warrior creature from top 5 onto battlefield', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    bears.enteredTurnNumber = 0
    const sword = game.put(1, 'The Sword of Kahless', 'sword')

    // Put 5 cards on top of library: 1 Klingon (Chancellor Gorkon), 1 Bear (ineligible), 3 lands
    const deckBefore = game.seats[0].mainDeck.length
    putLibraryCard(game, 1, 'Plains', 'l1')
    putLibraryCard(game, 1, 'Island', 'l2')
    putLibraryCard(game, 1, 'Grizzly Bears', 'l3-bear')
    const gorkon = putLibraryCard(game, 1, 'Chancellor Gorkon', 'l4-gorkon')
    putLibraryCard(game, 1, 'Swamp', 'l5')

    // Equip {2}
    const eqRes = activateKeywordAbility(
      game.seats,
      game.state,
      1,
      sword.id,
      'equip',
      bears.id,
      getBattlefieldTriggeredAbilities,
    ) as any
    expect(eqRes.ok, eqRes.error).toBe(true)
    game.drain()
    expect(derived(game, bears).power).toBe(4)
    expect(derived(game, bears).toughness).toBe(4)

    // Equipped creature attacks -> look at top 5, only Chancellor Gorkon is eligible (not Grizzly Bears), put onto battlefield
    game.attack(bears.id)
    game.resolve()
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    const offeredIds = (choice.decision?.options ?? []).map((o: any) => o.value ?? o.id)
    expect(offeredIds).toContain(gorkon.id)
    expect(offeredIds).not.toContain('l3-bear')
    game.drain([[gorkon.id]])
    expect(game.seatOf(gorkon.id)).toBe(1)
    expect(game.seats[0].mainDeck.length).toBe(deckBefore + 4)
  })

  it('8. The Wrath of Khan: I deals 4 & steals at next combat until EOT (untap + haste), II optional exile hand to draw, III opponent sacrifices nontoken permanent', () => {
    const game = familyTable(cards) as any
    const oppDragon = game.put(2, 'Shivan Dragon', 'opp-dragon') // 5/5 survives 4 damage
    oppDragon.rotation = 90 // tapped to verify untap
    const oppToken = {
      id: 'opp-tok',
      name: 'Soldier',
      type_line: 'Token Creature — Soldier',
      power: '1',
      toughness: '1',
      colors: ['W'],
      keywords: [],
      isToken: true,
      ownerSeatId: 2,
      enteredTurnNumber: 0,
      rotation: 0,
      counters: {},
    }
    game.seats[1].battlefieldCards.push(oppToken)
    const handCard = putHandCard(game, 1, 'Plains', 'hand-plains')
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Island', `khan-lib-${i}`)

    // Chapter I: deals 4 damage to Shivan Dragon
    game.run('The Wrath of Khan', {}, {}, [oppDragon.id])
    expect(oppDragon.damageMarked).toBe(4)
    expect(game.seatOf(oppDragon.id)).toBe(2)

    // Advance to beginning of combat this turn -> delayed trigger steals Shivan Dragon until EOT, untaps it, grants Haste
    game.step('precombatMain', 1)
    game.drain()
    expect(game.seatOf(oppDragon.id)).toBe(1)
    expect(oppDragon.rotation).toBe(0)
    expect(derived(game, oppDragon).keywords).toContain('Haste')

    // End turn -> returns to opponent at EOT
    advanceEndOfTurn(game)
    expect(game.seatOf(oppDragon.id)).toBe(2)

    // Advance to seat 1's next main -> Chapter II: exile card from hand -> draw 1
    advanceEndOfTurn(game)
    putLibraryCard(game, 1, 'Mountain', 'khan-draw-2')
    const handBeforeII = game.seats[0].handCards.length
    game.step('draw', 1)
    game.drain([[handCard.id]])
    expect(game.zone(1, 'exileCards')).toContain(handCard.id)
    expect(game.seats[0].handCards.length).toBe(handBeforeII) // -1 exiled, +1 Chapter II draw

    // Chapter III: opponent sacrifices a nontoken permanent (oppDragon & oppRing offered, oppToken excluded)
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    advanceSagaToSeat1Main(game, 'khan-3')
    game.resolve()
    const sacChoice = game.state.pendingKeywordChoice
    expect(sacChoice).toBeTruthy()
    const sacOpts = (sacChoice.decision?.options ?? []).map((o: any) => o.value ?? o.id)
    expect(sacOpts).toContain(oppDragon.id)
    expect(sacOpts).toContain(oppRing.id)
    expect(sacOpts).not.toContain(oppToken.id)
    game.drain([[oppDragon.id]])
    expect(game.zone(2, 'graveyardCards')).toContain(oppDragon.id)
    expect(game.seatOf(oppRing.id)).toBe(2)
    expect(game.seatOf(oppToken.id)).toBe(2)
  })

  it('9. Those Old Scientists: I draw 2 discard 2, II returns artifact/instant/sorcery from GY (rejects creature), III shuffles up to 2 cards across graveyards into owners libraries', () => {
    const game = familyTable(cards) as any
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Island', `sci-lib-${i}`)
    const gyRing = putGraveyardCard(game, 1, 'Sol Ring', 'gy-ring')
    const gyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
    const oppGyShock = putGraveyardCard(game, 2, 'Shock', 'opp-gy-shock')

    // Chapter I: draw 2, discard 2
    game.run('Those Old Scientists')
    expect(game.seats[0].graveyardCards.length).toBe(4) // gyRing, gyBear + 2 discarded

    // Chapter II: returns up to 1 artifact/instant/sorcery from your GY to hand (gyBear rejected)
    advanceSagaToSeat1Main(game, 'sci-2')
    const choiceII = game.state.pendingKeywordChoice
    expect(choiceII).toBeTruthy()
    const optsII = (choiceII.decision?.options ?? []).map((o: any) => o.value ?? o.id)
    expect(optsII).toContain(gyRing.id)
    expect(optsII).not.toContain(gyBear.id)
    game.drain([gyRing.id])
    expect(game.zone(1, 'handCards')).toContain(gyRing.id)

    // Chapter III: choose up to 2 target cards in graveyards (1 own + 1 opponent) -> shuffled into respective owners' libraries
    advanceSagaToSeat1Main(game, 'sci-3')
    const lib1Before = game.seats[0].mainDeck.length
    const lib2Before = game.seats[1].mainDeck.length
    game.drain([[gyBear.id, oppGyShock.id]])
    expect(game.zone(1, 'graveyardCards')).not.toContain(gyBear.id)
    expect(game.zone(2, 'graveyardCards')).not.toContain(oppGyShock.id)
    expect(game.seats[0].mainDeck.some((c: any) => c.id === gyBear.id)).toBe(true)
    expect(game.seats[1].mainDeck.some((c: any) => c.id === oppGyShock.id)).toBe(true)
    expect(game.seats[0].mainDeck.length).toBe(lib1Before + 1)
    expect(game.seats[1].mainDeck.length).toBe(lib2Before + 1)
  })

  it('10. Tricorder: equips for {1}, gives +1/+1, and surveils 1 when equipped creature attacks', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    bears.enteredTurnNumber = 0
    const tricorder = game.put(1, 'Tricorder', 'tricorder')
    const topCard = putLibraryCard(game, 1, 'Mountain', 'top-mtn')

    const eqRes = activateKeywordAbility(
      game.seats,
      game.state,
      1,
      tricorder.id,
      'equip',
      bears.id,
      getBattlefieldTriggeredAbilities,
    ) as any
    expect(eqRes.ok, eqRes.error).toBe(true)
    game.drain()
    expect(derived(game, bears).power).toBe(3)
    expect(derived(game, bears).toughness).toBe(3)

    game.attack(bears.id)
    drainSurveilToGraveyard(game)
    expect(game.zone(1, 'graveyardCards')).toContain(topCard.id)
  })

  it('11. Type-2 Phaser: ETB taps opponent creature + puts stun counter (blocks untap), gives +3/+0, equips for {3}', () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Cast Type-2 Phaser -> ETB targets opponent's creature (cannot target own)
    game.run('Type-2 Phaser', {}, {}, [oppGiant.id])
    expect(oppGiant.rotation).toBe(90)
    expect(getCounterAmount(oppGiant, 'stun')).toBe(1)

    // Equip {3} to own creature -> +3/+0 (2/2 -> 5/2)
    const phaser = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Type-2 Phaser')
    const eqRes = activateKeywordAbility(
      game.seats,
      game.state,
      1,
      phaser.id,
      'equip',
      myBears.id,
      getBattlefieldTriggeredAbilities,
    ) as any
    expect(eqRes.ok, eqRes.error).toBe(true)
    game.drain()
    expect(derived(game, myBears).power).toBe(5)
    expect(derived(game, myBears).toughness).toBe(2)

    // Advance to seat 2's untap step -> stun counter removed instead of untapping
    advanceToNextTurn(game)
    expect(oppGiant.rotation).toBe(90)
    expect(getCounterAmount(oppGiant, 'stun')).toBe(0)
  })

  it('12. Unification: I owner draws 2 & shuffles creature into library, II puts Spacecraft from hand or graveyard onto battlefield, III both players draw 2', () => {
    const game = familyTable(cards) as any
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    for (let i = 1; i <= 6; i += 1) {
      putLibraryCard(game, 1, 'Plains', `u1-${i}`)
      putLibraryCard(game, 2, 'Island', `u2-${i}`)
    }
    const gyCraft = putGraveyardCard(game, 1, 'Starship Enterprise', 'gy-craft')

    // Chapter I: target opponent's creature -> opponent draws 2 and shuffles oppBear into opponent's library
    const oppHandBefore = game.seats[1].handCards.length
    game.run('Unification', {}, {}, [oppBear.id])
    expect(game.seats[1].handCards.length).toBe(oppHandBefore + 2)
    expect(game.find(oppBear.id)).toBeUndefined()
    expect(game.seats[1].mainDeck.some((c: any) => c.id === oppBear.id)).toBe(true)

    // Chapter II: put Spacecraft card from graveyard onto battlefield
    advanceSagaToSeat1Main(game, 'uni-2')
    game.drain([[gyCraft.id]])
    expect(game.seatOf(gyCraft.id)).toBe(1)

    // Chapter III: you and target opponent each draw 2 cards
    advanceSagaToSeat1Main(game, 'uni-3')
    const p1HandBefore = game.seats[0].handCards.length
    const p2HandBefore = game.seats[1].handCards.length
    game.drain(['2'])
    expect(game.seats[0].handCards.length).toBe(p1HandBefore + 2)
    expect(game.seats[1].handCards.length).toBe(p2HandBefore + 2)
  })

  it('13. Vengeance Mission: puts quest counter whenever any creature dies; target opponent loses 1 life (<7) or 2 life (7+)', () => {
    const game = familyTable(cards) as any
    const vm = game.put(1, 'Vengeance Mission', 'vm')
    const bear1 = game.put(2, 'Grizzly Bears', 'opp-bear-1')
    const bear2 = game.put(1, 'Grizzly Bears', 'my-bear-2')

    // First death: 0 -> 1 quest counter -> opponent loses 1 life
    game.kill(bear1.id)
    game.drain(['2'])
    expect(getCounterAmount(vm, 'quest')).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(19)

    // Set to 6 quest counters -> next death brings it to 7 -> opponent loses 2 life instead!
    adjustPermanentCounterForRules(game.seats[0], vm, 'quest', 5, [], game.state)
    game.kill(bear2.id)
    game.drain(['2'])
    expect(getCounterAmount(vm, 'quest')).toBe(7)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('14. Warp Core: ETB may search for basic land to hand; {1},{T} puts 2 charge counters on target Spacecraft at sorcery speed only', () => {
    const game = familyTable(cards) as any
    const libForest = putLibraryCard(game, 1, 'Forest', 'lib-forest')
    const craft = game.put(1, 'Starship Enterprise', 'craft')
    const bears = game.put(1, 'Grizzly Bears', 'bears')

    // Cast Warp Core -> accept optional search for basic land
    game.run('Warp Core', {}, {}, [libForest.id])
    expect(game.zone(1, 'handCards')).toContain(libForest.id)
    const core = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Warp Core')

    // Negative: non-Spacecraft target is rejected
    expect(game.activate(core.id, { targetCardId: bears.id }).ok).toBe(false)

    // Negative: sorcery speed only (rejected during combat)
    game.state.step = 'declareAttackers'
    expect(game.activate(core.id, { targetCardId: craft.id }).ok).toBe(false)

    // Main phase: puts 2 charge counters on Starship Enterprise
    game.state.step = 'precombatMain'
    game.act(core.id, { targetCardId: craft.id })
    expect(getCounterAmount(craft, 'charge')).toBe(2)
  })

  it('15. Warp Speed: lands enter untapped, ETB searches basic land or Planet to hand, Strange new worlds reduces {7}{U}{U} by distinct land names', () => {
    const game = familyTable(cards) as any
    const libPlanet = putLibraryCard(game, 1, 'Shore Leave Planet', 'lib-planet')
    putLibraryCard(game, 1, 'Plains', 'lib-draw-1')
    putLibraryCard(game, 1, 'Island', 'lib-draw-2')

    // Cast Warp Speed -> ETB searches for Planet card into hand
    game.run('Warp Speed', {}, {}, [libPlanet.id])
    expect(game.zone(1, 'handCards')).toContain(libPlanet.id)
    const warpSpeed = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Warp Speed')

    // Static: Shore Leave Planet normally enters tapped, but with Warp Speed enters untapped!
    const playPlanet = playLandCard(game, 1, libPlanet)
    expect(playPlanet.ok, playPlanet.error).toBe(true)
    expect(game.find(libPlanet.id).rotation).toBe(0)

    // Add 3 more distinct land names + 1 duplicate Plains -> 4 distinct land names (Shore Leave Planet, Plains, Island, Forest)
    game.put(1, 'Plains', 'l-p1')
    game.put(1, 'Plains', 'l-p2') // duplicate name does not increase X
    game.put(1, 'Island', 'l-i1')
    game.put(1, 'Forest', 'l-f1')

    // {7}{U}{U} minus {4} = {3}{U}{U}. With {2}{U}{U} it must fail!
    setMana(game.seats[0], { colorless: 2, blue: 2 })
    const failRes = activateLandAbility(game.seats, game.state, 1, warpSpeed.id, 0) as any
    expect(failRes.ok).toBe(false)

    // With {3}{U}{U} it succeeds, sacrifices Warp Speed, and draws 2 cards
    const handBefore = game.seats[0].handCards.length
    setMana(game.seats[0], { colorless: 3, blue: 2 })
    const okRes = activateLandAbility(game.seats, game.state, 1, warpSpeed.id, 0) as any
    expect(okRes.ok, okRes.error).toBe(true)
    game.drain()
    expect(game.find(warpSpeed.id)).toBeUndefined()
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('16. Year of Hell: Chapters I, II, and III each have each player draw 1 and take 2 damage', () => {
    const game = familyTable(cards) as any
    for (let i = 1; i <= 8; i += 1) {
      putLibraryCard(game, 1, 'Island', `yoh-1-${i}`)
      putLibraryCard(game, 2, 'Mountain', `yoh-2-${i}`)
    }
    const p1Hand = game.seats[0].handCards.length
    const p2Hand = game.seats[1].handCards.length

    // Chapter I
    game.run('Year of Hell')
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].handCards.length).toBe(p1Hand + 1)
    expect(game.seats[1].handCards.length).toBe(p2Hand + 1)

    // Chapter II
    advanceSagaToSeat1Main(game, 'yoh-2')
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(16)
    expect(game.seats[1].lifeTotal).toBe(16)

    // Chapter III
    advanceSagaToSeat1Main(game, 'yoh-3')
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(14)
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Year of Hell')).toBe(false)
  })

  it('17-21. Anomaly lands (Artificial, Gaseous, Spatial, Subspace, Temporal): enter untapped, tap for {C}, and sacrifice for effect + tapped New Planet token', () => {
    // Artificial Anomaly: {T}: Add {C}; {3}{B}, {T}, sac -> opp loses 2, you gain 2 + tapped New Planet
    {
      const game = familyTable(cards) as any
      const card = putHandCard(game, 1, 'Artificial Anomaly', 'aa')
      expect(playLandCard(game, 1, card).ok).toBe(true)
      expect(game.find(card.id).rotation).toBe(0)
      const cBefore = game.seats[0].manaCounters.colorless
      const tapRes = tapBasicLandForMana(game.seats, game.state, 1, card.id) as any
      expect(tapRes.ok, tapRes.error).toBe(true)
      expect(game.seats[0].manaCounters.colorless).toBe(cBefore + 1)
      expect(game.find(card.id).rotation).toBe(90)
      game.find(card.id).rotation = 0
      game.act(card.id, { index: 0 })
      expect(game.find(card.id)).toBeUndefined()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(22)
      const np = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'New Planet')
      expect(np).toBeDefined()
      expect(np.rotation).toBe(90)
      np.rotation = 0
      const blueBefore = game.seats[0].manaCounters.blue
      expect(game.activate(np.id, { index: 0, color: 'blue' }).ok).toBe(true)
      expect(game.seats[0].manaCounters.blue).toBe(blueBefore + 1)
    }

    // Gaseous Anomaly: {5}{U}, {T}, sac -> draw 2 + tapped New Planet
    {
      const game = familyTable(cards) as any
      putLibraryCard(game, 1, 'Island', 'g1')
      putLibraryCard(game, 1, 'Island', 'g2')
      const card = putLand(game, 1, 'Gaseous Anomaly', 'ga')
      const handBefore = game.seats[0].handCards.length
      game.act(card.id, { index: 0 })
      expect(game.seats[0].handCards.length).toBe(handBefore + 2)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'New Planet' && c.rotation === 90)).toBe(true)
    }

    // Spatial Anomaly: {4}{R}, {T}, sac -> 2 damage to target creature + tapped New Planet
    {
      const game = familyTable(cards) as any
      const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
      const card = putLand(game, 1, 'Spatial Anomaly', 'sa')
      game.act(card.id, { index: 0, targetCardId: oppBear.id })
      expect(game.find(oppBear.id)).toBeUndefined()
      expect(game.zone(2, 'graveyardCards')).toContain(oppBear.id)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'New Planet' && c.rotation === 90)).toBe(true)
    }

    // Subspace Anomaly: {4}{W}, {T}, sac -> two 1/1 red Officer tokens + tapped New Planet
    {
      const game = familyTable(cards) as any
      const card = putLand(game, 1, 'Subspace Anomaly', 'sub')
      game.act(card.id, { index: 0 })
      const officers = game.seats[0].battlefieldCards.filter((c: any) => c.isToken && c.name === 'Officer')
      expect(officers).toHaveLength(2)
      expect(derived(game, officers[0]).power).toBe(1)
      expect(derived(game, officers[0]).toughness).toBe(1)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'New Planet' && c.rotation === 90)).toBe(true)
    }

    // Temporal Anomaly: {3}{G}, {T}, sac -> mill 4, put a permanent card from among them into hand (Shock ineligible) + tapped New Planet
    {
      const game = familyTable(cards) as any
      const permCard = putLibraryCard(game, 1, 'Grizzly Bears', 'ta-bear')
      const nonPerm = putLibraryCard(game, 1, 'Shock', 'ta-shock')
      putLibraryCard(game, 1, 'Shock', 'ta-shock2')
      putLibraryCard(game, 1, 'Shock', 'ta-shock3')
      const card = putLand(game, 1, 'Temporal Anomaly', 'ta')
      const actRes = game.activate(card.id, { index: 0 })
      expect(actRes.ok, actRes.error).toBe(true)
      game.resolve()
      const choice = game.state.pendingKeywordChoice
      expect(choice).toBeTruthy()
      const opts = (choice.decision?.options ?? []).map((o: any) => o.value ?? o.id)
      expect(opts).toContain(permCard.id)
      expect(opts).not.toContain(nonPerm.id)
      game.drain([[permCard.id]])
      expect(game.zone(1, 'handCards')).toContain(permCard.id)
      expect(game.seats[0].battlefieldCards.some((c: any) => c.isToken && c.name === 'New Planet' && c.rotation === 90)).toBe(true)
    }
  })

  it("22-26. Enters-untapped modal lands (Federation Outpost, Ni'Var Science Academy, Q Continuum, Quark's Bar, The Unicomplex): tapped w/ <2 lands (no trigger), untapped w/ >=2 lands (modal + dilemma), tapping in response still resolves", () => {
    // 22. Federation Outpost: <2 lands enters tapped with no trigger; >=2 lands enters untapped -> mode 0 gains 2 life & triggers Seven of Nine (dilemma!)
    {
      const gameTapped = familyTable(cards) as any
      const fo1 = putHandCard(gameTapped, 1, 'Federation Outpost', 'fo-tapped')
      expect(playLandCard(gameTapped, 1, fo1).ok).toBe(true)
      expect(gameTapped.find(fo1.id).rotation).toBe(90)
      expect(gameTapped.state.stack).toHaveLength(0)
      expect(gameTapped.state.pendingKeywordChoice ?? null).toBeNull()

      const gameUntapped = familyTable(cards) as any
      gameUntapped.put(1, 'Plains', 'p1')
      gameUntapped.put(1, 'Plains', 'p2')
      gameUntapped.put(1, 'Seven of Nine', 'seven')
      putLibraryCard(gameUntapped, 1, 'Island', 'draw-1')
      const handBefore = gameUntapped.seats[0].handCards.length
      const fo2 = putHandCard(gameUntapped, 1, 'Federation Outpost', 'fo-untapped')
      expect(playLandCard(gameUntapped, 1, fo2).ok).toBe(true)
      expect(gameUntapped.find(fo2.id).rotation).toBe(0)
      // Tap Federation Outpost in response BEFORE resolving trigger -> still resolves (no intervening "if")!
      gameUntapped.find(fo2.id).rotation = 90
      gameUntapped.drain([['0']])
      expect(gameUntapped.seats[0].lifeTotal).toBe(22)
      // Seven of Nine drew 1 card because modal trigger = facing a dilemma (CR 700.17)
      expect(gameUntapped.seats[0].handCards.length).toBe(handBefore) // -1 played land, +1 Seven of Nine draw
    }

    // 23. Ni'Var Science Academy: mode 0 gives target creature flying until EOT; mode 1 surveils 1
    {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'i1')
      game.put(1, 'Island', 'i2')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const nsa = putHandCard(game, 1, "Ni'Var Science Academy", 'nsa')
      expect(playLandCard(game, 1, nsa).ok).toBe(true)
      game.drain([['0'], bear.id])
      expect(derived(game, bear).keywords).toContain('Flying')
      advanceEndOfTurn(game)
      expect(derived(game, bear).keywords).not.toContain('Flying')
    }

    // 24. Q Continuum: mode 0 gives target creature +1/+1 and vigilance until EOT
    {
      const game = familyTable(cards) as any
      game.put(1, 'Forest', 'f1')
      game.put(1, 'Forest', 'f2')
      const bear = game.put(1, 'Grizzly Bears', 'bear')
      const qc = putHandCard(game, 1, 'Q Continuum', 'qc')
      expect(playLandCard(game, 1, qc).ok).toBe(true)
      game.drain([['0'], bear.id])
      expect(derived(game, bear).power).toBe(3)
      expect(derived(game, bear).toughness).toBe(3)
      expect(derived(game, bear).keywords).toContain('Vigilance')
    }

    // 25. Quark's Bar: mode 0 deals 1 damage to each opponent; mode 1 surveils 1
    {
      const game = familyTable(cards) as any
      game.put(1, 'Mountain', 'm1')
      game.put(1, 'Mountain', 'm2')
      const qb = putHandCard(game, 1, "Quark's Bar", 'qb')
      expect(playLandCard(game, 1, qb).ok).toBe(true)
      game.drain([['0']])
      expect(game.seats[1].lifeTotal).toBe(19)

      // Mode 1: Surveil 1 into graveyard
      const gameS = familyTable(cards) as any
      gameS.put(1, 'Mountain', 'ms1')
      gameS.put(1, 'Mountain', 'ms2')
      const top = putLibraryCard(gameS, 1, 'Swamp', 'qb-top')
      const qb2 = putHandCard(gameS, 1, "Quark's Bar", 'qb2')
      expect(playLandCard(gameS, 1, qb2).ok).toBe(true)
      drainSurveilToGraveyard(gameS, [['1']])
      expect(gameS.zone(1, 'graveyardCards')).toContain(top.id)
    }

    // 26. The Unicomplex: mode 0 puts target creature card from your graveyard on top of your library
    {
      const game = familyTable(cards) as any
      game.put(1, 'Swamp', 's1')
      game.put(1, 'Swamp', 's2')
      putLibraryCard(game, 1, 'Plains', 'bottom-plains')
      const gyBear = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
      const uni = putHandCard(game, 1, 'The Unicomplex', 'uni')
      expect(playLandCard(game, 1, uni).ok).toBe(true)
      game.drain([['0'], gyBear.id])
      expect(game.zone(1, 'graveyardCards')).not.toContain(gyBear.id)
      expect(game.seats[0].mainDeck.at(-1)?.id).toBe(gyBear.id)
    }
  })

  it('27. Shore Leave Planet: enters tapped, taps for {U}, and {4}{U} becomes nonlegendary Robot artifact copy of own creature until EOT', () => {
    const game = familyTable(cards) as any
    const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru') // Legendary 2/2 Dog
    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    const slp = putHandCard(game, 1, 'Shore Leave Planet', 'slp')

    expect(playLandCard(game, 1, slp).ok).toBe(true)
    const slpOnBf = game.find(slp.id)
    expect(slpOnBf.rotation).toBe(90)
    slpOnBf.rotation = 0

    // Negative: cannot target opponent's creature
    expect(game.activate(slp.id, { index: 0, targetCardId: oppBear.id }).ok).toBe(false)

    // Taps for {U}
    const blueBefore = game.seats[0].manaCounters.blue
    expect((tapBasicLandForMana(game.seats, game.state, 1, slp.id) as any).ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(blueBefore + 1)

    // Activate {4}{U} targeting legendary Isamaru -> becomes nonlegendary Robot Artifact Creature copy until EOT (legend rule does NOT kill either!)
    game.act(slp.id, { index: 0, targetCardId: isamaru.id })
    expect(game.find(isamaru.id)).toBeDefined()
    expect(game.find(slp.id)).toBeDefined()
    const copyDerived = derived(game, slpOnBf)
    expect(copyDerived.power).toBe(2)
    expect(copyDerived.toughness).toBe(2)
    expect(copyDerived.typeLine).toMatch(/\bArtifact\b/)
    expect(copyDerived.typeLine).toMatch(/\bCreature\b/)
    expect(copyDerived.typeLine).toMatch(/\bRobot\b/)
    expect(copyDerived.typeLine).not.toMatch(/\bLegendary\b/)

    // Reverts at end of turn
    advanceEndOfTurn(game)
    const reverted = derived(game, game.find(slp.id))
    expect(reverted.typeLine).toMatch(/\bLand\b/)
    expect(reverted.typeLine).not.toMatch(/\bRobot\b/)
  })
})
