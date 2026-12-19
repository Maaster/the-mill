import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { graveyardCastStatic } from '../server/rules-casting/graveyard-cast-statics.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { canSacrificePermanentForRules, untapPermanentForRules } from '../server/rules-state.mjs'
import {
  activateLandAbility,
  activateManaAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveWardPayment,
} from '../server/rules-engine.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P05_NAMES = [
  'Lt. Cmdr. Geordi La Forge',
  'Lwaxana Troi, Charming Guest',
  "M'Ress, Crew Coordinator",
  'MACO Strike Team',
  'McCoy, Not a Bricklayer',
  'Melkotian Adjudicator',
  "Miles O'Brien, Transporter Ops",
  'Mr. Spock, Science Officer',
  'Neelix, Moral Support',
  'Nog, Ambitious Cadet',
  'Nyota Uhura, Communications',
  'Obsidian Order Operative',
  'One, Borg Evolved',
  'Optimization Annex',
  'Overflow Submatrix',
  'Pah-Wraith',
  'Pavel Chekov, First Posting',
  'Pet Sehlat',
  'Phlox, Unorthodox Doctor',
  'Photosynthetic Physician',
  'Planet Killer',
  'Primary Unimatrix Adjunct',
  'Q, Stacking the Deck',
  'Q, Your Illustrious Host',
  "Qo'noS Quartermaster",
  'Quark, Humble Proprietor',
  'Ravenous Cosmozoan',
  'Reclamation Specialist',
]

const HELPER_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Sol Ring',
  'Memnite',
  'Ornithopter',
  'Myr Retriever',
  'Surge Node',
  'Shock',
  'Lightning Bolt',
  'Giant Growth',
  'Divination',
  'Boros Charm',
  'Healing Salve',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Faerie Miscreant',
  'Elvish Visionary',
  'Arcane Signet',
  'Shatter',
  'Unsummon',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P05_NAMES, ...HELPER_NAMES])
}, 30_000)

function putLibrary(game: any, seatId: number, name: string, id: string, top = false) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  if (top) seat.mainDeck.unshift(card)
  else seat.mainDeck.push(card)
  seat.deckCount = seat.mainDeck.length
  return card
}

function putGraveyard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}

function putHand(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function drainBounded(game: any, answers: any[] = [], maxSteps = 50) {
  const queue = [...answers]
  for (let i = 0; i < maxSteps; i += 1) {
    if (game.state.pendingKeywordChoice) {
      const choice = game.state.pendingKeywordChoice
      const next = queue.shift()
      const opts = choice.decision?.options ?? choice.options ?? []
      const first = opts[0]?.value ?? opts[0]?.id
      const payload = typeof next === 'object' && next !== null && !Array.isArray(next)
        ? next
        : Array.isArray(next)
          ? { values: next, cardIds: next }
          : { value: next ?? first ?? 'yes', ...(choice.decision?.type === 'chooseNumber' ? { number: Number(next) } : {}) }
      const res: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, payload, getBattlefieldTriggeredAbilities)
      expect(res.ok, res.error).toBe(true)
      continue
    }
    if (game.state.stack.length > 0) {
      game.resolve()
      continue
    }
    return
  }
  throw new Error(`drainBounded exceeded ${maxSteps} steps`)
}

describe('TRK / TRC Stage B Package P05 (28 creatures)', () => {
  it('1. Lt. Cmdr. Geordi La Forge: doubles charge counters you put on artifacts you control, not other counters or opponent puts', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Lt. Cmdr. Geordi La Forge', 'geordi')
    const node1 = game.put(1, 'Surge Node', 'node-1')
    node1.chargeCounters = 6
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    const oppNode = game.put(2, 'Surge Node', 'opp-node')
    oppNode.chargeCounters = 4
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // You put 1 charge counter on your artifact -> doubled to 2
    game.act(node1.id, { seatId: 1, index: 0, targetCardId: ring.id })
    expect(ring.chargeCounters).toBe(2)

    // Opponent puts 1 charge counter on your artifact -> Geordi says "If YOU would put", so NOT doubled (+1 -> 3)
    game.state.prioritySeatId = 2
    game.act(oppNode.id, { seatId: 2, index: 0, targetCardId: ring.id })
    expect(ring.chargeCounters).toBe(3)

    // You put 1 charge counter on opponent's artifact -> NOT doubled (+1)
    game.state.prioritySeatId = 1
    node1.rotation = 0
    game.act(node1.id, { seatId: 1, index: 0, targetCardId: oppRing.id })
    expect(oppRing.chargeCounters).toBe(1)

    // Non-charge counters (+1/+1) on an artifact creature you control are NOT doubled
    const memnite = game.put(1, 'Memnite', 'my-memnite')
    const mccoy = game.enter('McCoy, Not a Bricklayer', 'mccoy-check', 1)
    game.drain()
    expect(memnite.plusOneCounters).toBe(1)
    expect(mccoy.plusOneCounters).toBe(1)
  })

  it('2. Lwaxana Troi, Charming Guest: optional untap, doubles triggers of chosen other creature while tapped, ends on untap', () => {
    const game = familyTable(cards) as any
    const lwaxana = game.put(1, 'Lwaxana Troi, Charming Guest', 'lwaxana')
    const melkotian = game.put(1, 'Melkotian Adjudicator', 'melk')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cannot target herself or opponent's creature
    const badSelf = game.activate(lwaxana.id, { seatId: 1, index: 0, targetCardId: lwaxana.id })
    expect(badSelf.ok).toBe(false)
    const badOpp = game.activate(lwaxana.id, { seatId: 1, index: 0, targetCardId: oppBears.id })
    expect(badOpp.ok).toBe(false)

    // Activate targeting Melkotian Adjudicator -> Lwaxana is tapped
    game.act(lwaxana.id, { seatId: 1, index: 0, targetCardId: melkotian.id })
    expect(lwaxana.rotation).toBe(90)

    // Face a dilemma (Boros Charm mode 0) -> Melkotian triggers TWICE (+2 +1/+1 counters)
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(melkotian.plusOneCounters).toBe(2)

    // Untapping Lwaxana ends the continuous effect (even if she later becomes tapped again)
    const untapEvents: any[] = []
    untapPermanentForRules(lwaxana, 1, untapEvents)
    game.trigger(untapEvents)
    lwaxana.rotation = 90
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    // Only triggers ONCE now (+1 -> 3)
    expect(melkotian.plusOneCounters).toBe(3)
  })

  it("3. M'Ress, Crew Coordinator: Landfall creates two 1/1 red Officer tokens on your land, not opponent's land", () => {
    const game = familyTable(cards) as any
    game.put(1, "M'Ress, Crew Coordinator", 'mress')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Opponent land does not trigger
    game.enter('Plains', 'opp-plains', 2)
    game.drain()
    expect(game.tokens(1, 'Officer')).toHaveLength(0)

    // Your land enters -> creates two 1/1 red Officer tokens
    game.enter('Plains', 'my-plains', 1)
    game.drain()
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(2)
    expect(Number(officers[0].power)).toBe(1)
    expect(Number(officers[0].toughness)).toBe(1)
    expect(officers[0].colors).toEqual(['R'])
    expect(officers[0].type_line).toMatch(/\bOfficer\b/)
  })

  it('4. MACO Strike Team: creates a tapped 1/1 red Officer token when opponent targets your creature, not when you do', () => {
    const game = familyTable(cards) as any
    game.put(1, 'MACO Strike Team', 'maco')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Your own spell targeting your creature does NOT trigger
    game.run('Giant Growth', { targetCardId: bears.id })
    expect(game.tokens(1, 'Officer')).toHaveLength(0)

    // Opponent's spell targeting your creature triggers and creates a tapped Officer token
    const oppShock = putHand(game, 2, 'Shock', 'opp-shock')
    game.state.prioritySeatId = 2
    const res = castCard(game, 2, oppShock, { targetCardId: bears.id })
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    game.drain()

    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(1)
    expect(officers[0].rotation).toBe(90)
    expect(officers[0].colors).toEqual(['R'])
  })

  it('5. McCoy, Not a Bricklayer: puts +1/+1 counter on each creature you control when McCoy or another Doctor enters; creatures with counters have lifelink', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Before counters, no lifelink
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Lifelink')

    // McCoy enters -> +1/+1 counter on McCoy and bears (not oppBears)
    const mccoy = game.enter('McCoy, Not a Bricklayer', 'mccoy', 1)
    game.drain()
    expect(mccoy.plusOneCounters).toBe(1)
    expect(bears.plusOneCounters).toBe(1)
    expect(oppBears.plusOneCounters ?? 0).toBe(0)

    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Lifelink')
    expect(deriveCardCharacteristics(mccoy, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Lifelink')

    // Another Doctor entering triggers again -> +1/+1 counter on all three creatures you control
    const phlox = game.enter('Phlox, Unorthodox Doctor', 'phlox', 1)
    game.drain()
    expect(mccoy.plusOneCounters).toBe(2)
    expect(bears.plusOneCounters).toBe(2)
    expect(phlox.plusOneCounters).toBe(1)

    // Non-Doctor creature entering does NOT trigger and has no lifelink without counters
    const giant = game.enter('Hill Giant', 'my-giant', 1)
    game.drain()
    expect(giant.plusOneCounters ?? 0).toBe(0)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(giant, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Lifelink')
  })

  it('6. Melkotian Adjudicator: has flying and vigilance; gets a +1/+1 counter whenever you face a dilemma', () => {
    const game = familyTable(cards) as any
    const melk = game.put(1, 'Melkotian Adjudicator', 'melk')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const ch = deriveCardCharacteristics(melk, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.keywords).toContain('Flying')
    expect(ch.keywords).toContain('Vigilance')

    // Non-modal spell does NOT trigger
    game.run('Shock', { targetSeatId: 2 })
    expect(melk.plusOneCounters ?? 0).toBe(0)

    // Modal spell (face a dilemma) puts a +1/+1 counter
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(melk.plusOneCounters).toBe(1)
  })

  it("7. Miles O'Brien, Transporter Ops: ETB bounces up to one other creature/artifact you control; each end step draws if a permanent returned to your hand this turn", () => {
    const game = familyTable(cards) as any
    const signet = game.put(1, 'Arcane Signet', 'my-signet')
    putLibrary(game, 1, 'Plains', 'lib-1')
    putLibrary(game, 1, 'Island', 'lib-2')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cast Miles O'Brien, bounce Arcane Signet
    game.run("Miles O'Brien, Transporter Ops", {}, {}, [signet.id])
    expect(game.zone(1, 'handCards')).toContain(signet.id)

    // Your end step -> draws a card
    const handBefore = game.seats[0].handCards.length
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Next turn (opponent's turn): advance turn properly so turnNumber increments and per-turn history resets
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
    const toTurn3: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(toTurn3.ok, toTurn3.error).toBe(true)
    for (const key of Object.keys(game.state)) {
      if (!Object.hasOwn(toTurn3.turnState, key)) delete game.state[key]
    }
    Object.assign(game.state, toTurn3.turnState)
    const handOppTurn = game.seats[0].handCards.length
    game.step('postcombatMain', 2)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handOppTurn)

    // If opponent bounces your permanent on opponent's turn, Miles triggers on opponent's end step ("each end step")
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppUnsummon = putHand(game, 2, 'Unsummon', 'opp-unsummon')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.state.step = 'postcombatMain'
    game.mana()
    const castRes = castCard(game, 2, oppUnsummon, { targetCardId: bears.id })
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    game.drain()
    expect(game.zone(1, 'handCards')).toContain(bears.id)

    const handBeforeOppEnd = game.seats[0].handCards.length
    game.step('postcombatMain', 2)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBeforeOppEnd + 1)
  })

  it('8. Mr. Spock, Science Officer: doubles your card draws, not opponent draws', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Mr. Spock, Science Officer', 'spock')
    for (let i = 1; i <= 5; i += 1) putLibrary(game, 1, 'Plains', `p1-${i}`)
    for (let i = 1; i <= 3; i += 1) putLibrary(game, 2, 'Plains', `p2-${i}`)
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Divination draws 2 -> doubled to 4
    const handBefore = game.seats[0].handCards.length
    game.run('Divination')
    expect(game.seats[0].handCards.length).toBe(handBefore + 4)

    // Opponent Divination draws only 2
    const oppDiv = putHand(game, 2, 'Divination', 'opp-div')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppHandBefore = game.seats[1].handCards.length - 1
    const res = castCard(game, 2, oppDiv)
    expect(res.ok, res.error).toBe(true)
    game.drain()
    expect(game.seats[1].handCards.length).toBe(oppHandBefore + 2)
  })

  it('9. Neelix, Moral Support: creates a Food token on entry and gets +1/+1 counter whenever you gain life', () => {
    const game = familyTable(cards) as any
    const neelix = game.enter('Neelix, Moral Support', 'neelix', 1)
    game.drain()

    const foods = game.tokens(1, 'Food')
    expect(foods).toHaveLength(1)
    expect(neelix.plusOneCounters ?? 0).toBe(0)

    // Sacrifice Food to gain 3 life -> Neelix triggers and gets a +1/+1 counter
    game.act(foods[0].id, { seatId: 1, index: 0 })
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(neelix.plusOneCounters).toBe(1)

    // Opponent gaining life does NOT trigger Neelix
    const oppSalve = putHand(game, 2, 'Healing Salve', 'opp-salve')
    game.state.prioritySeatId = 2
    const res = castCard(game, 2, oppSalve, { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    game.drain()
    expect(neelix.plusOneCounters).toBe(1)
  })

  it('10. Nog, Ambitious Cadet: upgrades Rogue -> Ferengi Scout 3/4 (tap surveil 2) -> Ferengi Officer (play lands from graveyard + additional land play)', () => {
    const game = familyTable(cards) as any
    const nog = game.put(1, 'Nog, Ambitious Cadet', 'nog')
    putLibrary(game, 1, 'Plains', 'lib-1')
    putLibrary(game, 1, 'Island', 'lib-2')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Initially a Rogue: activating ability 2 ({3}) does nothing (not a Scout yet)
    game.act(nog.id, { seatId: 1, index: 1 })
    let ch = deriveCardCharacteristics(nog, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.typeLine).toMatch(/\bRogue\b/)
    expect(ch.typeLine).not.toMatch(/\bOfficer\b/)
    expect(getPlayerStatics(game.seats, game.state, 1).playLandsFromGraveyard).toBe(false)
    expect(getPlayerStatics(game.seats, game.state, 1).additionalLandPlays).toBe(0)

    // Activate ability 1 ({1}): becomes Ferengi Scout 3/4 and gains "Whenever Nog becomes tapped, surveil 2."
    game.act(nog.id, { seatId: 1, index: 0 })
    ch = deriveCardCharacteristics(nog, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.typeLine).toMatch(/\bFerengi\b/)
    expect(ch.typeLine).toMatch(/\bScout\b/)
    expect(ch.typeLine).not.toMatch(/\bRogue\b/)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(4)

    // Tapping Nog triggers surveil 2
    nog.rotation = 90
    game.trigger([{ type: 'permanent-became-tapped', cardId: nog.id, seatId: 1, ownerSeatId: 1, name: nog.name, typeLine: ch.typeLine, keywords: ch.keywords }])
    expect(game.state.stack.some((s: any) => s.sourceCardId === nog.id)).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('surveil')
    expect(game.seats[0].pendingInspectionCount).toBe(2)
    game.drain()

    // Activate ability 2 ({3}): becomes Ferengi Officer and gains play lands from graveyard + additional land play
    game.act(nog.id, { seatId: 1, index: 1 })
    ch = deriveCardCharacteristics(nog, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.typeLine).toMatch(/\bFerengi\b/)
    expect(ch.typeLine).toMatch(/\bOfficer\b/)
    expect(ch.typeLine).not.toMatch(/\bScout\b/)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(4)

    const statics = getPlayerStatics(game.seats, game.state, 1)
    expect(statics.playLandsFromGraveyard).toBe(true)
    expect(statics.additionalLandPlays).toBe(1)

    // Play a land from hand AND a second land from graveyard in the same turn
    const handLand = putHand(game, 1, 'Plains', 'hand-plains')
    const gyLand = putGraveyard(game, 1, 'Forest', 'gy-forest')
    const play1: any = playBasicLand(game.seats, game.state, 1, handLand.id, { sourceZone: 'hand' } as any)
    expect(play1.ok, play1.error).toBe(true)
    const play2: any = playBasicLand(game.seats, game.state, 1, gyLand.id, { sourceZone: 'graveyard' } as any)
    expect(play2.ok, play2.error).toBe(true)
    expect(game.seatOf(gyLand.id)).toBe(1)
  })

  it('11. Nyota Uhura, Communications: chooses 0-10 as entering; draws when opponent casts matching MV spell, not other MVs or own spells', () => {
    const game = familyTable(cards) as any
    putLibrary(game, 1, 'Plains', 'lib-1')
    putLibrary(game, 1, 'Island', 'lib-2')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cast Nyota Uhura, choose 0 (verify range is 0..10)
    const castRes = game.cast('Nyota Uhura, Communications')
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    game.resolve()
    const choice = game.choice()
    expect(choice?.decision?.type).toBe('chooseNumber')
    expect(choice?.decision?.min).toBe(0)
    expect(choice?.decision?.max).toBe(10)
    drainBounded(game, ['0'])

    const uhura = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Nyota Uhura, Communications')
    expect(uhura?.chosenNumber).toBe(0)

    // Opponent casts MV 0 Memnite -> seat 1 draws a card
    const handBefore = game.seats[0].handCards.length
    const oppMemnite = putHand(game, 2, 'Memnite', 'opp-memnite')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const r1 = castCard(game, 2, oppMemnite)
    expect(r1.ok, r1.error).toBe(true)
    game.trigger(r1.events ?? [])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Opponent casts MV 1 Shock -> does NOT trigger
    const oppShock = putHand(game, 2, 'Shock', 'opp-shock')
    const r2 = castCard(game, 2, oppShock, { targetSeatId: 1 })
    expect(r2.ok, r2.error).toBe(true)
    game.trigger(r2.events ?? [])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // You cast MV 0 Memnite -> does NOT trigger ("Whenever an opponent casts")
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.run('Memnite')
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('12. Obsidian Order Operative: drains each opponent for 1 and gains 1 life whenever you face a dilemma', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Obsidian Order Operative', 'obs')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Non-modal spell does not trigger
    game.run('Shock', { targetSeatId: 2 })
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(game.seats[1].lifeTotal).toBe(18)

    // Boros Charm (mode 0: 4 damage to seat 2) -> dilemma triggers drain 1/gain 1
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.seats[1].lifeTotal).toBe(13) // 18 - 1 (drain) - 4 (charm)
  })

  it('13. One, Borg Evolved: grants flying, double strike, vigilance, menace, lifelink, and ward {2} to artifact creatures you control only', () => {
    const game = familyTable(cards) as any
    const one = game.put(1, 'One, Borg Evolved', 'one')
    const memnite = game.put(1, 'Memnite', 'my-memnite')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppMemnite = game.put(2, 'Memnite', 'opp-memnite')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    for (const ac of [one, memnite]) {
      const ch = deriveCardCharacteristics(ac, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(ch.keywords).toEqual(expect.arrayContaining(['Flying', 'Double Strike', 'Vigilance', 'Menace', 'Lifelink']))
      expect(ch.grantedWardAmounts).toEqual([2])
    }

    // Non-artifact creature you control and opponent's artifact creature do NOT get them
    const bearsCh = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(bearsCh.keywords).not.toContain('Double Strike')
    expect(bearsCh.grantedWardAmounts ?? []).toEqual([])
    const oppCh = deriveCardCharacteristics(oppMemnite, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(oppCh.keywords).not.toContain('Flying')
    expect(oppCh.grantedWardAmounts ?? []).toEqual([])

    // Ward {2} actually counters opponent's spell if unpaid
    game.seats[1].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
    const oppShock = putHand(game, 2, 'Shock', 'opp-shock')
    game.state.prioritySeatId = 2
    const res = castCard(game, 2, oppShock, { targetCardId: memnite.id })
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    // Resolve ward trigger -> pendingWardPayment opens; seat 2 declines -> Shock is countered
    game.resolve()
    expect(game.state.pendingWardPayment).toBeTruthy()
    const declined: any = resolveWardPayment(game.seats, game.state, 2, false)
    expect(declined.ok, declined.error).toBe(true)
    game.drain()
    // Memnite survived because opponent couldn't pay ward {2}
    expect(game.seatOf(memnite.id)).toBe(1)
  })

  it('14. Optimization Annex: adds +1 to charge counters put on artifacts you control (even when opponent puts them), not other counters', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Optimization Annex', 'annex')
    const node = game.put(1, 'Surge Node', 'node')
    node.chargeCounters = 4
    const oppNode = game.put(2, 'Surge Node', 'opp-node')
    oppNode.chargeCounters = 4
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    const oppRing = game.put(2, 'Sol Ring', 'opp-ring')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // You put 1 charge counter -> 2
    game.act(node.id, { seatId: 1, index: 0, targetCardId: ring.id })
    expect(ring.chargeCounters).toBe(2)

    // Opponent puts 1 charge counter on your artifact -> ALSO +1 (since text says "If one or more charge counters would be put on an artifact you control")
    game.state.prioritySeatId = 2
    game.act(oppNode.id, { seatId: 2, index: 0, targetCardId: ring.id })
    expect(ring.chargeCounters).toBe(4)

    // Opponent's artifact does NOT get +1
    game.state.prioritySeatId = 1
    node.rotation = 0
    game.act(node.id, { seatId: 1, index: 0, targetCardId: oppRing.id })
    expect(oppRing.chargeCounters).toBe(1)
  })

  it('15. Overflow Submatrix: once per your turn casts an artifact creature from graveyard with a finality counter; verified via getZoneSpellSummary', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Overflow Submatrix', 'submatrix')
    const gyMemnite = putGraveyard(game, 1, 'Memnite', 'gy-memnite')
    const gyThopter = putGraveyard(game, 1, 'Ornithopter', 'gy-thopter')
    const gyBears = putGraveyard(game, 1, 'Grizzly Bears', 'gy-bears')
    const gyRing = putGraveyard(game, 1, 'Sol Ring', 'gy-ring')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Client-cast & permission checks: artifact creature is castable from graveyard, non-artifact creature & non-creature artifact are NOT
    expect(graveyardCastStatic(game.seats, game.state, gyMemnite, 1)).toBeTruthy()
    expect(graveyardCastStatic(game.seats, game.state, gyBears, 1)).toBeNull()
    expect(graveyardCastStatic(game.seats, game.state, gyRing, 1)).toBeNull()
    expect(getZoneSpellSummary(gyMemnite, game.seats, game.state, game.seats[0], 'graveyard')).toBeTruthy()

    // Cast first artifact creature from graveyard -> enters with finality counter
    const cast1 = castCard(game, 1, gyMemnite, {}, { sourceZone: 'graveyardPermission' })
    expect(cast1.ok, cast1.error).toBe(true)
    game.drain()
    expect(game.seatOf(gyMemnite.id)).toBe(1)
    expect(game.find(gyMemnite.id).counters?.finality ?? game.find(gyMemnite.id).finalityCounters).toBe(1)

    // Second artifact creature from graveyard in the same turn is REJECTED (once during each of your turns)
    expect(graveyardCastStatic(game.seats, game.state, gyThopter, 1)).toBeNull()
    const cast2 = castCard(game, 1, gyThopter, {}, { sourceZone: 'graveyardPermission' })
    expect(cast2.ok).toBe(false)

    // When the finality-counter creature dies, it is exiled instead
    game.kill(gyMemnite.id)
    expect(game.zone(1, 'exileCards')).toContain(gyMemnite.id)
    expect(game.zone(1, 'graveyardCards')).not.toContain(gyMemnite.id)
  })

  it('16. Pah-Wraith: first strike, haste; Strange new worlds buffs creatures +X/+0 for differently named lands you control', () => {
    const game = familyTable(cards) as any
    const wraith = game.put(1, 'Pah-Wraith', 'wraith')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    // 4 lands, 3 distinct names (two Plains, one Mountain, one Forest)
    game.put(1, 'Plains', 'l1')
    game.put(1, 'Plains', 'l2')
    game.put(1, 'Mountain', 'l3')
    game.put(1, 'Forest', 'l4')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    game.attack(wraith.id)
    game.drain()

    const wCh = deriveCardCharacteristics(wraith, game.state.continuousEffects ?? [], game.seats, game.state)
    const bCh = deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(wCh.keywords).toEqual(expect.arrayContaining(['First strike', 'Haste']))
    expect(wCh.power).toBe(7) // 4 + 3
    expect(wCh.toughness).toBe(4)
    expect(bCh.power).toBe(5) // 2 + 3
    expect(bCh.toughness).toBe(2)
  })

  it('17. Pavel Chekov, First Posting: may replace draw by revealing until chosen land/nonland, putting rest on bottom', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    game.put(1, 'Pavel Chekov, First Posting', 'chekov')
    // Library bottom -> top (mainDeck.pop() is top): Mountain (land), Island (land), Giant Growth (nonland), Shock (nonland)
    putLibrary(game, 1, 'Mountain', 'bot-mountain')
    putLibrary(game, 1, 'Island', 'land-island')
    putLibrary(game, 1, 'Giant Growth', 'mid-growth')
    putLibrary(game, 1, 'Shock', 'top-shock')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cast Divination (2 draws):
    // Draw 1: accept Chekov, choose 'land' -> reveals Shock, Giant Growth, then Island -> puts Island in hand, Shock & Giant Growth on bottom
    // Draw 2: decline Chekov -> draws normally from top (Mountain)
    const castRes = game.cast('Divination')
    expect(castRes.ok, castRes.error).toBe(true)
    game.trigger(castRes.events ?? [])
    drainBounded(game, ['yes', 'land', 'no'])

    expect(game.zone(1, 'handCards')).toContain('land-island')
    expect(game.zone(1, 'handCards')).toContain('bot-mountain')
    expect(game.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['top-shock', 'mid-growth']))
    expect(game.seats[0].mainDeck).toHaveLength(2)
  })

  it("18. Pet Sehlat: can't attack alone, can attack alongside another creature", () => {
    const game = familyTable(cards) as any
    const sehlat = game.put(1, 'Pet Sehlat', 'sehlat')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    sehlat.enteredTurnNumber = 0
    bears.enteredTurnNumber = 0
    refreshBattlefieldRuleEffects(game.seats, game.state)

    game.step('beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []

    // Declaring Pet Sehlat alone fails when advancing out of declareAttackers
    const d1: any = declareAttacker(game.seats, game.state, 1, sehlat.id, 2)
    expect(d1.ok, d1.error).toBe(true)
    const alone: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(alone.ok).toBe(false)

    // Adding Grizzly Bears as a second attacker allows advancing
    const d2: any = declareAttacker(game.seats, game.state, 1, bears.id, 2)
    expect(d2.ok, d2.error).toBe(true)
    const together: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(together.ok, together.error).toBe(true)
  })

  it('19. Phlox, Unorthodox Doctor: draws a card for each creature you control with a counter that deals combat damage to a player', () => {
    const game = familyTable(cards) as any
    const phlox = game.put(1, 'Phlox, Unorthodox Doctor', 'phlox')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const giant = game.put(1, 'Hill Giant', 'giant')
    phlox.plusOneCounters = 1
    bears.plusOneCounters = 1
    // giant has NO counters
    for (let i = 1; i <= 4; i += 1) putLibrary(game, 1, 'Plains', `lib-${i}`)
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const handBefore = game.seats[0].handCards.length
    game.attack(phlox.id, bears.id, giant.id)
    game.dealCombatDamage()
    game.drain()
    // 2 creatures with counters dealt combat damage -> draws 2 cards (giant without counter does not trigger)
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('20. Photosynthetic Physician: reach; {G}, Exile from graveyard at sorcery speed creates a 1/1 red Officer token', () => {
    const game = familyTable(cards) as any
    const gyDoc = putGraveyard(game, 1, 'Photosynthetic Physician', 'gy-doc')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Cannot activate during combat (sorcery speed only)
    game.state.step = 'declareAttackers'
    const badTiming = game.activate(gyDoc.id, { seatId: 1, index: 0 })
    expect(badTiming.ok).toBe(false)

    // Activate during your main phase -> exiled, creates 1/1 red Officer token
    game.state.step = 'precombatMain'
    game.act(gyDoc.id, { seatId: 1, index: 0 })
    expect(game.zone(1, 'exileCards')).toContain(gyDoc.id)
    expect(game.zone(1, 'graveyardCards')).not.toContain(gyDoc.id)
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(1)
    expect(officers[0].colors).toEqual(['R'])
  })

  it('21. Planet Killer: flying, indestructible, attacks each combat if able, gets +1/+1 counters equal to lands damaged player controls', () => {
    const game = familyTable(cards) as any
    const pk = game.put(1, 'Planet Killer', 'pk')
    pk.enteredTurnNumber = 0
    game.put(2, 'Plains', 'opp-l1')
    game.put(2, 'Island', 'opp-l2')
    game.put(2, 'Swamp', 'opp-l3')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const ch = deriveCardCharacteristics(pk, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.keywords).toEqual(expect.arrayContaining(['Flying', 'Indestructible']))
    expect(ch.mustAttack).toBe(true)

    // Must attack: advancing out of declareAttackers with 0 attackers is rejected
    game.state.activeSeatId = 1
    game.state.step = 'declareAttackers'
    game.state.prioritySeatId = 1
    const skipAttack: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(skipAttack.ok).toBe(false)

    // Attacks and deals combat damage to seat 2 (who controls 3 lands) -> +3 +1/+1 counters
    game.attack(pk.id)
    game.dealCombatDamage()
    game.drain()
    expect(pk.plusOneCounters).toBe(3)
    expect(game.seats[1].lifeTotal).toBe(11)
  })

  it('22. Primary Unimatrix Adjunct: grants double strike to artifact creatures you control only', () => {
    const game = familyTable(cards) as any
    const adjunct = game.put(1, 'Primary Unimatrix Adjunct', 'adjunct')
    const memnite = game.put(1, 'Memnite', 'my-memnite')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppMemnite = game.put(2, 'Memnite', 'opp-memnite')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    expect(deriveCardCharacteristics(adjunct, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Double Strike')
    expect(deriveCardCharacteristics(memnite, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Double Strike')
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Double Strike')
    expect(deriveCardCharacteristics(oppMemnite, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Double Strike')
  })

  it('23. Q, Stacking the Deck: shuffles, exiles until nonland, grants exile-copy ability playable only on your turn (works after Q leaves, for both spells and permanents)', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    // Put ONLY nonland Shock in library so shuffle deterministically hits Shock
    const libShock = putLibrary(game, 1, 'Shock', 'lib-shock')
    const handCard1 = putHand(game, 1, 'Plains', 'hand-exile-1')
    const handCard2 = putHand(game, 1, 'Island', 'hand-exile-2')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const q = game.enter('Q, Stacking the Deck', 'q-stack', 1)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain(libShock.id)

    // Remove Q from the battlefield — the exiled card still has the granted ability!
    game.kill(q.id)
    const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === libShock.id)
    const grantedIndex = getCardActivatedAbilities(exiledShock, game.seats, { turnState: game.state }).length - 1
    expect(grantedIndex).toBeGreaterThanOrEqual(0)

    // Cannot activate during opponent's turn
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    const badTurn = game.activate(exiledShock.id, {
      seatId: 1,
      index: grantedIndex,
      costPayments: [{ cardIds: [handCard1.id] }],
    })
    expect(badTurn.ok).toBe(false)

    // During your turn: exile a card from hand, create a copy of Shock and cast it targeting seat 2 (paying {R})
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    const actRes = game.activate(exiledShock.id, {
      seatId: 1,
      index: grantedIndex,
      costPayments: [{ cardIds: [handCard1.id] }],
    })
    expect(actRes.ok, actRes.error).toBe(true)
    expect(game.zone(1, 'exileCards')).toContain(handCard1.id)
    game.resolve()
    // Offer to cast the copy of Shock via sourceZone: 'effect'
    const offerChoice = game.choice()
    expect(offerChoice?.decision?.type).toBe('castOffer')
    const shockOpt = offerChoice.decision.options[0]
    const castCopyRes: any = castSpell(
      game.seats, game.state, 1, shockOpt.id, getCardSpellDefinition(shockOpt.spellCard),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    )
    expect(castCopyRes.ok, castCopyRes.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
    // Original Shock is still in exile and can be copied again!
    expect(game.zone(1, 'exileCards')).toContain(libShock.id)
    expect(handCard2.id).toBeTruthy()

    // Also verify permanent card copy (CR 707.12: resolves as a token creature)
    const game2 = familyTable(cards) as any
    game2.seats[0].mainDeck = []
    const libBears = putLibrary(game2, 1, 'Grizzly Bears', 'lib-bears')
    const handPay = putHand(game2, 1, 'Forest', 'hand-pay')
    game2.enter('Q, Stacking the Deck', 'q-stack-2', 1)
    game2.drain()
    const exiledBears = game2.seats[0].exileCards.find((c: any) => c.id === libBears.id)
    const bearsIdx = getCardActivatedAbilities(exiledBears, game2.seats, { turnState: game2.state }).length - 1
    const actBears = game2.activate(exiledBears.id, {
      seatId: 1,
      index: bearsIdx,
      costPayments: [{ cardIds: [handPay.id] }],
    })
    expect(actBears.ok, actBears.error).toBe(true)
    game2.resolve()
    const bearOffer = game2.choice()
    expect(bearOffer?.decision?.type).toBe('castOffer')
    const bearOpt = bearOffer.decision.options[0]
    const castBearCopy: any = castSpell(
      game2.seats, game2.state, 1, bearOpt.id, getCardSpellDefinition(bearOpt.spellCard),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    )
    expect(castBearCopy.ok, castBearCopy.error).toBe(true)
    game2.drain()
    const bearTokens = game2.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')
    expect(bearTokens).toHaveLength(1)
    expect(bearTokens[0].isToken).toBe(true)
  })

  it('24. Q, Your Illustrious Host: tap 3 untapped Faeries to exile until nonland (leaving lands exiled) and cast it free; rejects with 2 Faeries', () => {
    const game = familyTable(cards) as any
    game.seats[0].mainDeck = []
    const q = game.put(1, 'Q, Your Illustrious Host', 'q-host')
    const f1 = game.put(1, 'Faerie Miscreant', 'f1')
    const f2 = game.put(1, 'Faerie Miscreant', 'f2')
    // Library bottom -> top (mainDeck.pop() is top): Hill Giant, Island, Plains
    putLibrary(game, 1, 'Hill Giant', 'lib-giant')
    putLibrary(game, 1, 'Island', 'lib-land-2')
    putLibrary(game, 1, 'Plains', 'lib-land-1')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Only 2 Faeries -> rejected
    const bad = game.activate(q.id, { seatId: 1, index: 0, costPayments: [{ cardIds: [f1.id, f2.id] }] })
    expect(bad.ok).toBe(false)

    // With 3 untapped Faeries -> taps all 3, exiles 2 lands + Hill Giant, offers free cast of Hill Giant
    const f3 = game.put(1, 'Faerie Miscreant', 'f3')
    const ok = game.activate(q.id, { seatId: 1, index: 0, costPayments: [{ cardIds: [f1.id, f2.id, f3.id] }] })
    expect(ok.ok, ok.error).toBe(true)
    expect(f1.rotation).toBe(90)
    expect(f2.rotation).toBe(90)
    expect(f3.rotation).toBe(90)
    game.resolve()
    const offer = game.choice()
    expect(offer?.decision?.type).toBe('castOffer')
    const giantOpt = offer.decision.options[0]
    expect(giantOpt.free).toBe(true)
    const castFree: any = castSpell(
      game.seats, game.state, 1, giantOpt.id, getCardSpellDefinition(giantOpt.spellCard),
      {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' },
    )
    expect(castFree.ok, castFree.error).toBe(true)
    game.drain()

    expect(game.seatOf('lib-giant')).toBe(1)
    // Lands stay exiled
    expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['lib-land-1', 'lib-land-2']))
  })

  it("25. Qo'noS Quartermaster: menace; adds one mana of any color on attack that persists across steps until end of turn", () => {
    const game = familyTable(cards) as any
    const qm = game.put(1, "Qo'noS Quartermaster", 'qm')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    expect(deriveCardCharacteristics(qm, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Menace')

    // Zero out mana first so we observe exact persistence
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    game.attack(qm.id)
    drainBounded(game, ['U'])
    expect(game.seats[0].manaCounters.blue).toBe(1)

    // Advancing steps/phases during the same turn preserves this mana
    game.step('declareAttackers', 1)
    expect(game.seats[0].manaCounters.blue).toBe(1)
  })

  it("26. Quark, Humble Proprietor: creates a Treasure on each upkeep and prevents you from sacrificing Treasure tokens (opponent can still sacrifice theirs)", () => {
    const game = familyTable(cards) as any
    game.put(1, 'Quark, Humble Proprietor', 'quark')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Your upkeep -> creates a Treasure token
    game.step('untap', 1)
    game.drain()
    expect(game.tokens(1, 'Treasure')).toHaveLength(1)

    // Opponent's upkeep -> creates another Treasure token (2 total)
    game.step('untap', 2)
    game.drain()
    const treasures = game.tokens(1, 'Treasure')
    expect(treasures).toHaveLength(2)

    // You CANNOT sacrifice your Treasure token (both canSacrificePermanentForRules and mana ability fail without tapping)
    const t = treasures[0]
    expect(canSacrificePermanentForRules(game.seats, t.id, game.state)).toBe(false)
    const manaRes: any = activateManaAbility(game.seats, game.state, 1, t.id, 0, 'red')
    expect(manaRes.ok).toBe(false)
    expect(t.rotation ?? 0).toBe(0)
    expect(game.seatOf(t.id)).toBe(1)

    // You CAN still sacrifice non-Treasure artifacts (e.g. a Food token or Reclamation Specialist)
    const spec = game.put(1, 'Reclamation Specialist', 'spec')
    expect(canSacrificePermanentForRules(game.seats, spec.id, game.state)).toBe(true)

    // Opponent CAN still sacrifice their own Treasure token
    const oppTreasure = {
      id: 'opp-treasure',
      name: 'Treasure',
      type_line: 'Token Artifact — Treasure',
      oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
      isToken: true,
      ownerSeatId: 2,
      rotation: 0,
      keywords: [],
      colors: [],
    }
    game.seats[1].battlefieldCards.push(oppTreasure)
    expect(canSacrificePermanentForRules(game.seats, oppTreasure.id, game.state)).toBe(true)
  })

  it('27. Ravenous Cosmozoan: flying, haste; costs {1} less for each noncreature, nonland card in your graveyard (verified via getZoneSpellSummary)', () => {
    const game = familyTable(cards) as any
    const cosmo = putHand(game, 1, 'Ravenous Cosmozoan', 'cosmo')
    // Put 2 noncreature nonland cards + 1 creature + 1 land in graveyard -> reduction should be {2}, so {3}{R}
    putGraveyard(game, 1, 'Shock', 'gy-shock')
    putGraveyard(game, 1, 'Sol Ring', 'gy-ring')
    putGraveyard(game, 1, 'Grizzly Bears', 'gy-bears')
    putGraveyard(game, 1, 'Plains', 'gy-plains')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const summary = getZoneSpellSummary(cosmo, game.seats, game.state, game.seats[0], 'hand')
    expect(summary).toBeTruthy()

    // Insufficient mana ({2}{R}) is rejected
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
    expect(castCard(game, 1, cosmo).ok).toBe(false)

    // Cast with exactly {3}{R} -> succeeds!
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 3 }
    const castRes = castCard(game, 1, cosmo)
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const onField = game.find(cosmo.id)
    expect(onField).toBeDefined()
    const ch = deriveCardCharacteristics(onField, game.state.continuousEffects ?? [], game.seats, game.state)
    expect(ch.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
  })

  it('28. Reclamation Specialist: {1}, Sacrifice an artifact creature: Draw a card (rejects non-artifact creature or non-creature artifact)', () => {
    const game = familyTable(cards) as any
    const spec = game.put(1, 'Reclamation Specialist', 'spec')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const ring = game.put(1, 'Sol Ring', 'my-ring')
    const memnite = game.put(1, 'Memnite', 'my-memnite')
    putLibrary(game, 1, 'Plains', 'lib-1')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Rejects non-artifact creature and non-creature artifact
    expect(game.activate(spec.id, { seatId: 1, index: 0, costPayments: [{ cardIds: [bears.id] }] }).ok).toBe(false)
    expect(game.activate(spec.id, { seatId: 1, index: 0, costPayments: [{ cardIds: [ring.id] }] }).ok).toBe(false)

    // Sacrificing an artifact creature draws a card
    const handBefore = game.seats[0].handCards.length
    game.act(spec.id, { seatId: 1, index: 0, costPayments: [{ cardIds: [memnite.id] }] })
    expect(game.zone(1, 'graveyardCards')).toContain(memnite.id)
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })
})
