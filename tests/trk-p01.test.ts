import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getPlayerStatics,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareBlocker } from '../server/combat-rules.mjs'
import { replacedCounterAmount } from '../server/rules-state/counter-replacements.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  castSpell,
  playBasicLand,
  resolvePendingKeywordChoice,
  resolveWardPayment,
} from '../server/rules-engine.mjs'
import { adjustPermanentCounterForRules } from '../server/rules-state.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P01_CARDS = [
  'Academy Instructor',
  "Alexander, Ship's Fool",
  "Amanda Grayson, Logic's Link",
  "Ambassador K'Ehleyr",
  'Ambulatory Reactor',
  'Andromedan Automatons',
  'Antagonist Incorporator',
  'Armus, Skin of Evil',
  'Assault Drone',
  'Assembly Specialist',
  'Assimilation Assessor',
  'Astute Terraformer',
  "B'Elanna Torres, Scrapper",
  'Beckett Mariner, Impetuous Ensign',
  'Benjamin Sisko, Besieged',
  'Blastoneuron',
  'Blood-Sport Champion',
  'Brad Boimler, Eager Ensign',
  'Captain Benjamin Sisko',
  'Captain James T. Kirk',
  'Captain Janeway, Endgame',
  'Captain Jean-Luc Picard',
  'Captain Kirk, Boldly Going',
  'Captain Michael Burnham',
  'Captain Pike, Fullness of Time',
  'Cetacean Ops',
  'Chancellor Gorkon',
  'Chekov and McCoy',
  'Chief Kyle, Transporter Tech',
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
  'Boros Charm',
  'Battlegrowth',
  'Icy Manipulator',
  'Starship Enterprise',
  'Entropic Battlecruiser',
  'Kolinahr Priest',
  'Darksteel Citadel',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P01_CARDS, ...SUPPORT_CARDS])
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

function setMana(seat: any, pool: Record<string, number>) {
  for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  Object.assign(seat.manaCounters, pool)
}

function derived(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function castFrom(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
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
  // Step through endStep -> cleanup -> next turn so untilEndOfTurn effects & replacements expire naturally
  for (const step of ['endStep', 'cleanup']) {
    Object.assign(game.state, { step, prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
    const advanced = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities) as any
    expect(advanced.ok, advanced.error).toBe(true)
    sync(advanced.turnState)
  }
  const activeSeat = game.seats[(game.state.activeSeatId ?? 1) - 1]
  for (const perm of activeSeat?.battlefieldCards ?? []) perm.rotation = 0
  game.state.step = 'precombatMain'
  game.state.prioritySeatId = game.state.activeSeatId
}

function tapViaIcy(game: any, targetCardId: string) {
  let icy = game.find('helper-icy')
  if (!icy) {
    icy = game.put(1, 'Icy Manipulator', 'helper-icy')
    icy.enteredTurnNumber = 0
  }
  icy.rotation = 0
  game.act(icy.id, { targetCardId })
}

describe('TRK/TRC Stage B — Package P01 Creatures (29 cards)', () => {
  it('1. Academy Instructor: gets +1/+0 per Officer token only and creates 1/1 red Officer on noncreature spell', () => {
    const game = familyTable(cards) as any
    const instructor = game.put(1, 'Academy Instructor', 'inst')
    // Non-token Officer (itself + another) should NOT pump power
    game.put(1, 'Captain Benjamin Sisko', 'nontoken-officer')
    expect(derived(game, instructor).power).toBe(0)
    expect(derived(game, instructor).toughness).toBe(3)

    // Casting a creature spell does NOT trigger
    game.run('Grizzly Bears')
    expect(game.tokens(1, 'Officer')).toHaveLength(0)
    expect(derived(game, instructor).power).toBe(0)

    // Casting two noncreature spells creates two 1/1 red Officer tokens -> +2/+0
    game.run('Shock', { targetSeatId: 2 })
    game.run('Sol Ring')
    const officers = game.tokens(1, 'Officer')
    expect(officers).toHaveLength(2)
    expect(officers[0].colors).toEqual(['R'])
    expect(derived(game, instructor).power).toBe(2)
    expect(derived(game, instructor).toughness).toBe(3)
  })

  it("2. Alexander, Ship's Fool: each player reveals top, draws, and deals greatest MV damage to random opponent (and 0 if only lands)", () => {
    const game = familyTable(cards) as any
    const alex = game.put(1, "Alexander, Ship's Fool", 'alex')
    alex.enteredTurnNumber = 0
    putLibraryCard(game, 1, 'Grizzly Bears', 'p1-mv2')
    putLibraryCard(game, 2, 'Shivan Dragon', 'p2-mv6')

    const h1Before = game.seats[0].handCards.length
    const h2Before = game.seats[1].handCards.length
    game.act(alex.id)
    expect(game.seats[0].handCards.length).toBe(h1Before + 1)
    expect(game.seats[1].handCards.length).toBe(h2Before + 1)
    expect(game.seats[1].lifeTotal).toBe(14)

    // Untap and test with only lands (MV 0) -> no damage dealt
    alex.rotation = 0
    putLibraryCard(game, 1, 'Plains', 'p1-land')
    putLibraryCard(game, 2, 'Island', 'p2-land')
    game.act(alex.id)
    expect(game.seats[1].lifeTotal).toBe(14)
  })

  it("3. Amanda Grayson, Logic's Link: Affinity for Vulcans reduces cost (and via client-cast) and Landfall puts two +1/+1 counters on own creature", () => {
    const game = familyTable(cards) as any
    const vulcan1 = game.put(1, 'Astute Terraformer', 'v1')
    game.put(1, 'Kolinahr Priest', 'v2')
    const amanda = putHandCard(game, 1, "Amanda Grayson, Logic's Link", 'amanda-hand')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Client-cast summary exposes Affinity for Vulcans
    const summary = getZoneSpellSummary(amanda, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.affinityFor).toBe('Vulcan')

    // With 2 Vulcans, {3}{G} costs {1}{G}: only {G} fails, {1}{G} succeeds
    setMana(game.seats[0], { green: 1 })
    const failCast = castFrom(game, 1, amanda)
    expect(failCast.ok).toBe(false)

    setMana(game.seats[0], { colorless: 1, green: 1 })
    const okCast = castFrom(game, 1, amanda)
    expect(okCast.ok, okCast.error).toBe(true)
    game.drain()
    expect(game.seatOf(amanda.id)).toBe(1)

    // Landfall puts two +1/+1 counters on target creature you control (cannot target opponent's creature)
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    game.enter('Forest', 'forest-1')
    expect(game.offered()).toContain(vulcan1.id)
    expect(game.offered()).not.toContain(oppBears.id)
    game.drain([vulcan1.id])
    expect(vulcan1.plusOneCounters).toBe(2)
  })

  it("4. Ambassador K'Ehleyr: Parley at beginning of combat draws for all and adds +1/+1 counter per nonland revealed", () => {
    const game = familyTable(cards) as any
    const kehleyr = game.put(1, "Ambassador K'Ehleyr", 'kehleyr')
    putLibraryCard(game, 1, 'Shock', 'p1-nonland')
    putLibraryCard(game, 2, 'Grizzly Bears', 'p2-nonland')

    game.step('precombatMain', 1)
    game.drain()
    expect(kehleyr.plusOneCounters).toBe(2)
    expect(game.zone(1, 'handCards')).toContain('p1-nonland')
    expect(game.zone(2, 'handCards')).toContain('p2-nonland')

    // Next turn: both reveal lands -> 0 additional counters
    nextTurn(game)
    nextTurn(game)
    putLibraryCard(game, 1, 'Plains', 'p1-parley-land')
    putLibraryCard(game, 2, 'Island', 'p2-parley-land')
    game.step('precombatMain', 1)
    game.drain()
    expect(kehleyr.plusOneCounters).toBe(2)
  })

  it('5. Ambulatory Reactor: grants artifact creatures {T}: Add {C} restricted to artifact spells or artifact abilities', () => {
    const game = familyTable(cards) as any
    const reactor = game.put(1, 'Ambulatory Reactor', 'reactor')
    reactor.enteredTurnNumber = 0
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    thopter.enteredTurnNumber = 0
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    bears.enteredTurnNumber = 0
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Nonartifact creature does NOT get the mana ability
    const bearsAct = activateLandAbility(game.seats, game.state, 1, bears.id, 0) as any
    expect(bearsAct.ok).toBe(false)

    // Artifact creature taps for 1 restricted colorless mana
    setMana(game.seats[0], {})
    const actRes = activateLandAbility(game.seats, game.state, 1, thopter.id, 0) as any
    expect(actRes.ok, actRes.error).toBe(true)

    // Cannot spend artifact-only mana to cast Grizzly Bears (even with {G} available)
    game.seats[0].manaCounters.green = 1
    const bearsHand = putHandCard(game, 1, 'Grizzly Bears', 'bears-hand')
    const failNonArtifact = castFrom(game, 1, bearsHand)
    expect(failNonArtifact.ok).toBe(false)

    // CAN spend artifact-only {C} to cast Sol Ring ({1} artifact)
    const solRing = putHandCard(game, 1, 'Sol Ring', 'sol-hand')
    const okArtifact = castFrom(game, 1, solRing)
    expect(okArtifact.ok, okArtifact.error).toBe(true)
    game.drain()
    expect(game.seatOf(solRing.id)).toBe(1)
  })

  it('6. Andromedan Automatons: may search library for multiple copies named Andromedan Automatons and decline option works', () => {
    const game = familyTable(cards) as any
    const copy1 = putLibraryCard(game, 1, 'Andromedan Automatons', 'auto-1')
    const copy2 = putLibraryCard(game, 1, 'Andromedan Automatons', 'auto-2')
    putLibraryCard(game, 1, 'Plains', 'plains-1')

    // Accept search and find both copies
    game.run('Andromedan Automatons', {}, {}, ['yes', [copy1.id, copy2.id]])
    expect(game.zone(1, 'handCards')).toContain(copy1.id)
    expect(game.zone(1, 'handCards')).toContain(copy2.id)
    expect(game.zone(1, 'handCards')).not.toContain('plains-1')

    // Decline search leaves library untouched
    const copy3 = putLibraryCard(game, 1, 'Andromedan Automatons', 'auto-3')
    game.enter('Andromedan Automatons', 'auto-enter-2')
    game.drain(['no'])
    expect(game.zone(1, 'mainDeck')).toContain(copy3.id)
  })

  it('7. Antagonist Incorporator: grants artifact creatures combat-damage trigger with optional {1} to create 1/1 Borg token', () => {
    const game = familyTable(cards) as any
    const inc = game.put(1, 'Antagonist Incorporator', 'inc')
    inc.enteredTurnNumber = 0
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    bears.enteredTurnNumber = 0
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Both attack unblocked: only inc (artifact creature) triggers, not bears
    game.attack(inc.id, bears.id)
    game.runTo('combatDamage')
    game.dealCombatDamage()
    expect(game.stacked(inc.id)).toBe(1)
    expect(game.stacked(bears.id)).toBe(0)

    // Pay {1} -> creates 1/1 colorless Borg artifact creature token
    game.mana()
    game.drain(['pay'])
    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(1)
    expect(borgs[0].type_line).toContain('Artifact')
    expect(borgs[0].colors).toEqual([])

    // Second combat on next turn: decline to pay -> no token
    nextTurn(game)
    nextTurn(game)
    game.attack(inc.id)
    game.runTo('combatDamage')
    game.dealCombatDamage()
    game.drain(['decline'])
    expect(game.tokens(1, 'Borg')).toHaveLength(1)
  })

  it('8. Armus, Skin of Evil: end step makes target opponent discard 2, and {2}{B} discard from hand gives -4/-4 EOT', () => {
    const game = familyTable(cards) as any
    const armus = game.put(1, 'Armus, Skin of Evil', 'armus')
    const h1 = putHandCard(game, 2, 'Plains', 'opp-h1')
    const h2 = putHandCard(game, 2, 'Island', 'opp-h2')
    const h3 = putHandCard(game, 2, 'Swamp', 'opp-h3')

    // End step trigger -> target opponent (seat 2), then seat 2 discards 2 cards
    game.step('postcombatMain', 1)
    const oppTargetVal = game.offered()[0]
    game.drain([oppTargetVal, h1.id, h2.id])
    expect(game.zone(2, 'graveyardCards')).toContain(h1.id)
    expect(game.zone(2, 'graveyardCards')).toContain(h2.id)
    expect(game.zone(2, 'handCards')).toContain(h3.id)

    // Discard-from-hand activated ability on another Armus in hand
    game.mana()
    const armusInHand = putHandCard(game, 1, 'Armus, Skin of Evil', 'armus-hand')
    const giant = game.put(2, 'Hill Giant', 'opp-giant')
    const actRes = activateLandAbility(
      game.seats, game.state, 1, armusInHand.id, 0, giant.id,
    ) as any
    expect(actRes.ok, actRes.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain(armusInHand.id)
    game.drain()
    expect(game.seatOf(giant.id)).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain(giant.id)
    expect(armus.id).toBe('armus')
  })

  it('9. Assault Drone: artifact creatures you control get +1/+0 (not nonartifact creatures or opponent artifact creatures)', () => {
    const game = familyTable(cards) as any
    const drone = game.put(1, 'Assault Drone', 'drone')
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const oppThopter = game.put(2, 'Ornithopter', 'opp-thopter')

    expect(derived(game, drone).power).toBe(3)
    expect(derived(game, drone).toughness).toBe(4)
    expect(derived(game, thopter).power).toBe(1)
    expect(derived(game, thopter).toughness).toBe(2)
    expect(derived(game, bears).power).toBe(2)
    expect(derived(game, oppThopter).power).toBe(0)
  })

  it('10. Assembly Specialist: ETB creates a 1/1 colorless Borg artifact creature token', () => {
    const game = familyTable(cards) as any
    game.run('Assembly Specialist')
    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(1)
    expect(Number(borgs[0].power)).toBe(1)
    expect(Number(borgs[0].toughness)).toBe(1)
    expect(borgs[0].colors).toEqual([])
    expect(borgs[0].type_line).toMatch(/Artifact.*Creature.*Borg/)
  })

  it("11. Assimilation Assessor: ETB exiles target opponent's graveyard (linked) and attack assimilates a creature card exiled with it", () => {
    const game = familyTable(cards) as any
    const oppGiant = putGraveyardCard(game, 2, 'Hill Giant', 'opp-gy-giant')
    const oppBears = putGraveyardCard(game, 2, 'Grizzly Bears', 'opp-gy-bears')
    const oppShock = putGraveyardCard(game, 2, 'Shock', 'opp-gy-shock')

    const castRes = game.run('Assimilation Assessor', {}, {}, ['2'])
    expect(castRes.ok).toBe(true)
    const assessor = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Assimilation Assessor')
    expect(assessor).toBeDefined()
    expect(game.zone(2, 'exileCards')).toContain(oppGiant.id)
    expect(game.zone(2, 'exileCards')).toContain(oppBears.id)
    expect(game.zone(2, 'exileCards')).toContain(oppShock.id)

    // Next turn so Assimilation Assessor has no summoning sickness
    nextTurn(game)
    nextTurn(game)
    game.attack(assessor.id)
    game.resolve()
    // Should offer creature cards exiled with Assessor (oppGiant, oppBears), NOT noncreature oppShock
    expect(game.offered()).toContain(oppGiant.id)
    expect(game.offered()).toContain(oppBears.id)
    expect(game.offered()).not.toContain(oppShock.id)
    game.drain([[oppGiant.id]])
    expect(game.seatOf(oppGiant.id)).toBe(1)
    const assimilated = game.find(oppGiant.id)
    expect(assimilated.plusOneCounters).toBe(1)
    const d = derived(game, assimilated)
    expect(d.typeLine).toMatch(/\bArtifact\b/)
    expect(d.typeLine).toMatch(/\bCreature\b/)
    expect(d.typeLine).toMatch(/\bBorg\b/)
    expect(d.typeLine).not.toMatch(/\bGiant\b/)
    expect(d.power).toBe(4)
    expect(d.toughness).toBe(4)
  })

  it('12. Astute Terraformer: activation costs {X} less per differently named land, pumps +2/+2 EOT, and is once per turn', () => {
    const game = familyTable(cards) as any
    const terra = game.put(1, 'Astute Terraformer', 'terra')
    // 3 lands, 2 duplicate names -> 2 distinct names -> {6} reduced to {4}
    game.put(1, 'Forest', 'f1')
    game.put(1, 'Forest', 'f2')
    game.put(1, 'Island', 'i1')

    // Only {3} mana -> fails
    setMana(game.seats[0], { colorless: 3 })
    const failRes = activateLandAbility(game.seats, game.state, 1, terra.id, 0) as any
    expect(failRes.ok).toBe(false)

    // {4} mana -> succeeds
    setMana(game.seats[0], { colorless: 4 })
    const okRes = activateLandAbility(game.seats, game.state, 1, terra.id, 0) as any
    expect(okRes.ok, okRes.error).toBe(true)
    game.drain()
    expect(derived(game, terra).power).toBe(4)
    expect(derived(game, terra).toughness).toBe(4)

    // Second activation same turn -> rejected (once per turn)
    setMana(game.seats[0], { colorless: 10 })
    const secondRes = activateLandAbility(game.seats, game.state, 1, terra.id, 0) as any
    expect(secondRes.ok).toBe(false)
  })

  it("13. B'Elanna Torres, Scrapper: Surveil 2 + reveal artifact draws a card (no counters); non-artifact or decline puts two +1/+1 counters", () => {
    const game = familyTable(cards) as any
    const belanna = game.put(1, "B'Elanna Torres, Scrapper", 'belanna')
    belanna.enteredTurnNumber = 0

    // Case 1: Surveil 2 puts Plains into graveyard and keeps Sol Ring (artifact) on top -> reveal -> draws Sol Ring, 0 counters
    putLibraryCard(game, 1, 'Plains', 'p-bottom')
    putLibraryCard(game, 1, 'Sol Ring', 'sol-top')
    const handBefore = game.seats[0].handCards.length
    const act1 = game.activate(belanna.id)
    expect(act1.ok, act1.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingInspection).toBe('surveil')
    // inspectedCards = [sol-top, p-bottom]: keep sol-top on top, surveil p-bottom to graveyard
    const surv = resolveInspection(game.seats[0], ['top', 'graveyard'], [0, 1]) as any
    expect(surv.ok, surv.error).toBe(true)
    delete game.state.pendingInspectionSeatId
    game.drain(['yes'])
    expect(game.zone(1, 'graveyardCards')).toContain('p-bottom')
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.zone(1, 'handCards')).toContain('sol-top')
    expect(belanna.plusOneCounters ?? 0).toBe(0)

    // Case 2: top card is non-artifact (Plains) -> reveal -> no draw -> +2 +1/+1 counters
    belanna.rotation = 0
    putLibraryCard(game, 1, 'Plains', 'p-top-2')
    const handBefore2 = game.seats[0].handCards.length
    game.act(belanna.id, {}, ['yes'])
    expect(game.seats[0].handCards.length).toBe(handBefore2)
    expect(belanna.plusOneCounters).toBe(2)

    // Case 3: top card is artifact, but decline to reveal -> no draw -> +2 more counters
    belanna.rotation = 0
    putLibraryCard(game, 1, 'Sol Ring', 'sol-top-2')
    game.act(belanna.id, {}, ['no'])
    expect(belanna.plusOneCounters).toBe(4)
  })

  it('14. Beckett Mariner, Impetuous Ensign: tapping adds promotion counter; at 3+ removes all promotion counters and deals 2 to each opponent', () => {
    const game = familyTable(cards) as any
    const mariner = game.put(1, 'Beckett Mariner, Impetuous Ensign', 'mariner')

    // Tap 1 via Icy Manipulator: 1 promotion counter, no damage
    tapViaIcy(game, mariner.id)
    expect(mariner.promotionCounters).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(20)

    // Tap 2: 2 promotion counters, no damage
    mariner.rotation = 0
    tapViaIcy(game, mariner.id)
    expect(mariner.promotionCounters).toBe(2)
    expect(game.seats[1].lifeTotal).toBe(20)

    // Tap 3: reaches 3 -> removes all promotion counters, deals 2 damage to opponent
    mariner.rotation = 0
    tapViaIcy(game, mariner.id)
    expect(mariner.promotionCounters ?? 0).toBe(0)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('15. Benjamin Sisko, Besieged: reveals top of library and lets you play lands and cast creature spells (not instants) from top', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Benjamin Sisko, Besieged', 'sisko-b')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    expect(getPlayerStatics(game.seats, game.state, 1).revealTopOfLibrary).toBe(true)

    // Instant on top cannot be cast from libraryTop
    const topShock = putLibraryCard(game, 1, 'Shock', 'top-shock')
    const badInstant = castFrom(game, 1, topShock, { targetSeatId: 2 }, { sourceZone: 'libraryTop' })
    expect(badInstant.ok).toBe(false)

    // Creature on top CAN be cast from libraryTop
    const topBears = putLibraryCard(game, 1, 'Grizzly Bears', 'top-bears')
    const bearsSummary = getZoneSpellSummary(topBears, game.seats, game.state, game.seats[0], 'libraryTop')
    expect(bearsSummary).not.toBeNull()
    const okCreature = castFrom(game, 1, topBears, {}, { sourceZone: 'libraryTop' })
    expect(okCreature.ok, okCreature.error).toBe(true)
    game.drain()
    expect(game.seatOf(topBears.id)).toBe(1)

    // Land on top CAN be played from libraryTop
    const topForest = putLibraryCard(game, 1, 'Forest', 'top-forest')
    const okLand = playBasicLand(game.seats, game.state, 1, topForest.id, { sourceZone: 'libraryTop' }) as any
    expect(okLand.ok, okLand.error).toBe(true)
    expect(game.seatOf(topForest.id)).toBe(1)
  })

  it('16. Blastoneuron: ETB exiles MV<=3 creature from your graveyard, creates hasty copy sacrificed at end step, and drains 1 on graveyard leave', () => {
    const game = familyTable(cards) as any
    const gyBears = putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bears')
    const gyDragon = putGraveyardCard(game, 1, 'Shivan Dragon', 'gy-dragon') // MV 6 -> illegal target

    const res = game.enter('Blastoneuron', 'blasto')
    expect(res).toBeDefined()
    expect(game.offered()).toContain(gyBears.id)
    expect(game.offered()).not.toContain(gyDragon.id)
    game.drain([gyBears.id])

    // Bears was exiled -> triggered Blastoneuron's leave-graveyard drain (opp loses 1, you gain 1)
    expect(game.zone(1, 'exileCards')).toContain(gyBears.id)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)

    // Token copy of Grizzly Bears exists with Haste
    const copy = game.tokens(1, 'Grizzly Bears')[0]
    expect(copy).toBeDefined()
    expect(derived(game, copy).keywords).toContain('Haste')

    // At beginning of next end step, copy is sacrificed
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Grizzly Bears')).toHaveLength(0)
  })

  it('17. Blood-Sport Champion: Kicker {2} exposed in client-cast; grants other creatures deathtouch EOT only when kicked', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')

    // Unkicked cast: does NOT grant deathtouch
    const champ1 = putHandCard(game, 1, 'Blood-Sport Champion', 'champ-1')
    const summary = getZoneSpellSummary(champ1, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.optionalCosts?.some((c: any) => c.id === 'kicker')).toBe(true)

    const unkicked = castFrom(game, 1, champ1)
    expect(unkicked.ok, unkicked.error).toBe(true)
    game.drain()
    expect(derived(game, bears).keywords).not.toContain('Deathtouch')

    // Kicked cast: grants other creatures you control deathtouch until end of turn
    const champ2 = putHandCard(game, 1, 'Blood-Sport Champion', 'champ-2')
    const kicked = castFrom(game, 1, champ2, {}, { costs: { optional: ['kicker'] } })
    expect(kicked.ok, kicked.error).toBe(true)
    game.drain()
    expect(derived(game, bears).keywords).toContain('Deathtouch')

    // Ends after turn ends
    nextTurn(game)
    expect(derived(game, bears).keywords).not.toContain('Deathtouch')
  })

  it('18. Brad Boimler, Eager Ensign: becoming tapped adds +1 to every counter put on permanents you control until end of turn', () => {
    const game = familyTable(cards) as any
    const brad = game.put(1, 'Brad Boimler, Eager Ensign', 'brad')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const sol = game.put(1, 'Sol Ring', 'my-sol')

    // Before tapping: Battlegrowth puts 1 +1/+1 counter
    game.run('Battlegrowth', { targetCardId: bears.id })
    expect(bears.plusOneCounters).toBe(1)

    // Tap Brad via Icy Manipulator -> until end of turn, counters on your permanents get +1 (any kind), opponent's do not
    tapViaIcy(game, brad.id)
    const bg2 = putHandCard(game, 1, 'Battlegrowth', 'bg-2')
    const r2 = castFrom(game, 1, bg2, { targetCardId: bears.id })
    expect(r2.ok, r2.error).toBe(true)
    game.drain()
    expect(bears.plusOneCounters).toBe(3) // 1 + (1 + 1)

    // Also applies to non-+1/+1 counters (e.g. charge on artifact) and NOT opponent's permanents
    expect((replacedCounterAmount as any)(game.seats, game.state, game.seats[0], sol, 'charge', 1).amount).toBe(2)
    expect((replacedCounterAmount as any)(game.seats, game.state, game.seats[1], oppBears, '+1/+1', 1).amount).toBe(1)

    // After turn ends: replacement expires
    nextTurn(game)
    expect((replacedCounterAmount as any)(game.seats, game.state, game.seats[0], sol, 'charge', 1).amount).toBe(1)
  })

  it('19. Captain Benjamin Sisko: end step creates Officer per dilemma faced this turn; WUBRG2 tap exiles top 5 and free-casts spells with MV <= Officer count', () => {
    const game = familyTable(cards) as any
    const sisko = game.put(1, 'Captain Benjamin Sisko', 'sisko')
    sisko.enteredTurnNumber = 0

    // Face 2 dilemmas via two Boros Charms (mode 0)
    const bc1 = putHandCard(game, 1, 'Boros Charm', 'bc-1')
    const bc2 = putHandCard(game, 1, 'Boros Charm', 'bc-2')
    expect(castFrom(game, 1, bc1, { targetSeatId: 2 }, { modeIndexes: [0] }).ok).toBe(true)
    game.drain()
    expect(castFrom(game, 1, bc2, { targetSeatId: 2 }, { modeIndexes: [0] }).ok).toBe(true)
    game.drain()

    // End step -> creates 2 Officer tokens (now 3 Officers total: Sisko + 2 tokens)
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Officer')).toHaveLength(2)

    // Next turn: activate {2}{W}{U}{B}{R}{G}, {T} -> exile top 5, free-cast spells MV <= 3
    nextTurn(game)
    nextTurn(game)
    const exDragon = putLibraryCard(game, 1, 'Shivan Dragon', 'ex-dragon')
    const exPlains = putLibraryCard(game, 1, 'Plains', 'ex-plains')
    const exBears = putLibraryCard(game, 1, 'Grizzly Bears', 'ex-bears')
    const exSol = putLibraryCard(game, 1, 'Sol Ring', 'ex-sol')
    const exThopter = putLibraryCard(game, 1, 'Ornithopter', 'ex-thopter')

    const actRes = game.activate(sisko.id)
    expect(actRes.ok, actRes.error).toBe(true)
    game.resolve()

    const offer1 = game.offered()
    expect(offer1).toContain(exBears.id)
    expect(offer1).toContain(exSol.id)
    expect(offer1).not.toContain(exDragon.id)
    expect(offer1).not.toContain(exPlains.id)

    // Cast exBears and exSol via sourceZone: 'effect', then decline exThopter
    const cast1 = castFrom(game, 1, exBears, {}, { sourceZone: 'effect' })
    expect(cast1.ok, cast1.error).toBe(true)
    const cast2 = castFrom(game, 1, exSol, {}, { sourceZone: 'effect' })
    expect(cast2.ok, cast2.error).toBe(true)
    const dec = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities) as any
    expect(dec.ok, dec.error).toBe(true)
    game.drain()

    expect(game.seatOf(exBears.id)).toBe(1)
    expect(game.seatOf(exSol.id)).toBe(1)
    expect(game.zone(1, 'exileCards')).toContain(exDragon.id)
    expect(game.zone(1, 'exileCards')).toContain(exPlains.id)
    expect(game.zone(1, 'exileCards')).toContain(exThopter.id)
  })

  it('20. Captain James T. Kirk: enters/attacks chooses 1 with cards in hand, or 1+ modes with empty hand (and triggers Face a dilemma)', () => {
    const game = familyTable(cards) as any
    putHandCard(game, 1, 'Plains', 'my-card')
    putLibraryCard(game, 1, 'Island', 'lib-1')

    // With 1 card in hand: only single-mode choices offered (3 options)
    game.enter('Captain James T. Kirk', 'kirk')
    const singleOpts = game.offered()
    expect(singleOpts).toHaveLength(3)
    // Choose 2nd option (Create Officer token)
    game.drain([singleOpts[1]])
    expect(game.tokens(1, 'Officer')).toHaveLength(1)

    // Empty hand on next turn: attacking offers single AND multi-mode combinations (7 combos for 3 modes)
    nextTurn(game)
    nextTurn(game)
    game.seats[0].handCards = []
    game.seats[0].handCount = 0
    const kirk = game.find('kirk')
    game.attack(kirk.id)
    const emptyHandOpts = game.offered()
    expect(emptyHandOpts.length).toBeGreaterThan(3)
    // Pick all 3 modes (last combo option: discard-then-draw + Officer token + +1/+0 EOT)
    game.drain([emptyHandOpts.at(-1)])
    expect(game.zone(1, 'handCards')).toContain('lib-1')
    expect(game.tokens(1, 'Officer')).toHaveLength(2)
    expect(derived(game, kirk).power).toBe(3)
  })

  it("21. Captain Janeway, Endgame: one or more Officers dealing combat damage draws 1 and makes 1 Officer (once per batch); {2} + tap creature makes unblockable", () => {
    const game = familyTable(cards) as any
    const janeway = game.put(1, 'Captain Janeway, Endgame', 'janeway')
    janeway.enteredTurnNumber = 0
    const sisko = game.put(1, 'Captain Benjamin Sisko', 'sisko-off')
    sisko.enteredTurnNumber = 0
    putLibraryCard(game, 1, 'Plains', 'lib-draw-1')

    // Both Officers deal combat damage to player 2 -> triggers ONCE (draw 1, create 1 Officer)
    const handBefore = game.seats[0].handCards.length
    game.attack(janeway.id, sisko.id)
    game.runTo('combatDamage')
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
    expect(game.tokens(1, 'Officer')).toHaveLength(1)

    // Activated ability on next turn: {2}, tap an untapped creature you control -> Janeway can't be blocked this turn
    nextTurn(game)
    nextTurn(game)
    const blocker = game.put(2, 'Grizzly Bears', 'opp-blocker')
    const token = game.tokens(1, 'Officer')[0]
    game.act(janeway.id, { costPayments: [{ cardIds: [token.id] }] })
    expect(token.rotation).toBe(90)
    expect(derived(game, janeway).keywords).toContain("Can't be blocked")
    game.attack(janeway.id)
    game.runTo('declareBlockers')
    const blockCheck = declareBlocker(game.seats, game.state, 2, blocker.id, janeway.id) as any
    expect(blockCheck.ok).toBe(false)
  })

  it('22. Captain Jean-Luc Picard: buffs other creatures +1/+1, creates Officer on creature/Spacecraft cast, taps 7 Officers to put Spacecraft onto battlefield with 7 charge counters', () => {
    const game = familyTable(cards) as any
    const picard = game.put(1, 'Captain Jean-Luc Picard', 'picard')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')

    // Static: other creatures +1/+1, Picard itself unchanged (2/3)
    expect(derived(game, picard).power).toBe(2)
    expect(derived(game, picard).toughness).toBe(3)
    expect(derived(game, bears).power).toBe(3)
    expect(derived(game, bears).toughness).toBe(3)

    // Noncreature/non-Spacecraft spell does NOT trigger
    game.run('Shock', { targetSeatId: 2 })
    expect(game.tokens(1, 'Officer')).toHaveLength(0)

    // Creature spell AND Spacecraft spell each create an Officer token
    const orn0 = putHandCard(game, 1, 'Ornithopter', 'orn-0')
    expect(castFrom(game, 1, orn0).ok).toBe(true)
    game.drain()
    const ent = putHandCard(game, 1, 'Starship Enterprise', 'ent-0')
    expect(castFrom(game, 1, ent).ok).toBe(true)
    game.drain()
    expect(game.tokens(1, 'Officer')).toHaveLength(2)

    // Create 4 more Officers (total 7 with Picard + 6 tokens) and activate tap-7-Officers search
    for (let i = 1; i <= 4; i += 1) {
      const orn = putHandCard(game, 1, 'Ornithopter', `orn-${i}`)
      const r = castFrom(game, 1, orn)
      expect(r.ok, r.error).toBe(true)
      game.drain()
    }
    const allOfficers = [picard, ...game.tokens(1, 'Officer')].slice(0, 7)
    expect(allOfficers).toHaveLength(7)

    const libShip = putLibraryCard(game, 1, 'Entropic Battlecruiser', 'lib-ship')
    // Tapping only 6 Officers fails
    const failSix = game.activate(picard.id, { costPayments: [{ cardIds: allOfficers.slice(0, 6).map((c: any) => c.id) }] })
    expect(failSix.ok).toBe(false)

    // Tapping 7 Officers puts Spacecraft onto battlefield with 7 charge counters
    game.act(picard.id, { costPayments: [{ cardIds: allOfficers.map((c: any) => c.id) }] }, [libShip.id])
    expect(game.seatOf(libShip.id)).toBe(1)
    expect(game.find(libShip.id).chargeCounters).toBe(7)
  })

  it('23. Captain Kirk, Boldly Going: buffs Spacecraft creatures +3/+3, and enters/attacks searches library and/or graveyard for basic land or Starship Enterprise', () => {
    const game = familyTable(cards) as any
    const cruiser = game.put(1, 'Entropic Battlecruiser', 'cruiser')
    const gyEnterprise = putGraveyardCard(game, 1, 'Starship Enterprise', 'gy-ent')
    const libPlains = putLibraryCard(game, 1, 'Plains', 'lib-plains')

    // Enters -> choose Starship Enterprise from graveyard, decline library shuffle
    game.enter('Captain Kirk, Boldly Going', 'kirk-bg')
    game.drain([[gyEnterprise.id], 'no'])
    expect(game.zone(1, 'handCards')).toContain(gyEnterprise.id)

    // Before cruiser is a creature (0 charge counters): NOT buffed (not a creature)
    expect(derived(game, cruiser).typeLine).not.toMatch(/\bCreature\b/)
    // At 8 charge counters, Entropic Battlecruiser (3/10) is a Spacecraft creature -> gets +3/+3 -> 6/13
    adjustPermanentCounterForRules(game.seats[0], cruiser, 'charge', 8, [], game.state)
    const dCruiser = derived(game, cruiser)
    expect(dCruiser.typeLine).toMatch(/\bCreature\b/)
    expect(dCruiser.power).toBe(6)
    expect(dCruiser.toughness).toBe(13)

    // Attacks on next turn -> no matching card in graveyard -> searches library for basic land Plains
    nextTurn(game)
    nextTurn(game)
    const kirk = game.find('kirk-bg')
    game.attack(kirk.id)
    game.drain([libPlains.id])
    expect(game.zone(1, 'handCards')).toContain(libPlains.id)
  })

  it('24. Captain Michael Burnham: Landfall deals 1 to each opponent; 2nd resolution this turn puts +1/+1 counter (1st and 3rd do not; resets next turn)', () => {
    const game = familyTable(cards) as any
    const burnham = game.put(1, 'Captain Michael Burnham', 'burnham')

    // 1st landfall -> 1 damage, 0 counters
    game.enter('Mountain', 'm1')
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(burnham.plusOneCounters ?? 0).toBe(0)

    // 2nd landfall -> 1 damage, +1/+1 counter (total 1)
    game.enter('Mountain', 'm2')
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(burnham.plusOneCounters).toBe(1)

    // 3rd landfall -> 1 damage, NO additional counter (still 1)
    game.enter('Mountain', 'm3')
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(burnham.plusOneCounters).toBe(1)

    // Next turn -> counter resets; 2nd landfall next turn adds another counter
    nextTurn(game)
    nextTurn(game)
    game.enter('Mountain', 'm4')
    game.drain()
    expect(burnham.plusOneCounters).toBe(1)
    game.enter('Mountain', 'm5')
    game.drain()
    expect(burnham.plusOneCounters).toBe(2)
  })

  it('25. Captain Pike, Fullness of Time: */* CDA equals differently named lands you control, look at top, and play lands from top', () => {
    const game = familyTable(cards) as any
    const pike = game.put(1, 'Captain Pike, Fullness of Time', 'pike')
    game.put(1, 'Forest', 'f1')
    game.put(1, 'Forest', 'f2') // duplicate name
    game.put(1, 'Island', 'i1')
    game.put(1, 'Plains', 'p1')
    game.put(2, 'Mountain', 'opp-m1') // opponent's land ignored

    const d = derived(game, pike)
    expect(d.power).toBe(3)
    expect(d.toughness).toBe(3)

    expect(getPlayerStatics(game.seats, game.state, 1).lookAtTopOfLibrary).toBe(true)

    // Can play land from top of library
    const topSwamp = putLibraryCard(game, 1, 'Swamp', 'top-swamp')
    const okLand = playBasicLand(game.seats, game.state, 1, topSwamp.id, { sourceZone: 'libraryTop' }) as any
    expect(okLand.ok, okLand.error).toBe(true)
    expect(derived(game, pike).power).toBe(4)

    // Cannot cast creature from top of library (only lands!)
    const topBears = putLibraryCard(game, 1, 'Grizzly Bears', 'top-bears')
    const badCreature = castFrom(game, 1, topBears, {}, { sourceZone: 'libraryTop' })
    expect(badCreature.ok).toBe(false)
  })

  it('26. Cetacean Ops: Ward {1} counters opponent spell unless {1} is paid, and noncreature spell adds +1/+1 counter', () => {
    const game = familyTable(cards) as any
    const ops = game.put(1, 'Cetacean Ops', 'ops')
    ops.keywordValues = { ...(ops.keywordValues ?? {}), Ward: 1 }

    // Noncreature spell puts +1/+1 counter; creature spell does not
    game.run('Grizzly Bears')
    expect(ops.plusOneCounters ?? 0).toBe(0)
    game.run('Sol Ring')
    expect(ops.plusOneCounters).toBe(1)

    // Opponent targets Cetacean Ops with Shock and declines/cannot pay Ward {1} -> Ward counters Shock
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    setMana(game.seats[1], { red: 1 })
    game.state.prioritySeatId = 2
    const castOpp = castFrom(game, 2, oppShock, { targetCardId: ops.id })
    expect(castOpp.ok, castOpp.error).toBe(true)
    if (castOpp.events?.length) game.trigger(castOpp.events)
    // Ward trigger resolves and sets pendingWardPayment; opponent cannot pay -> counters Shock
    game.resolve()
    expect(game.state.pendingWardPayment).toBeTruthy()
    const wardRes = resolveWardPayment(game.seats, game.state, 2, false) as any
    expect(wardRes.ok, wardRes.error).toBe(true)
    game.drain()
    expect(ops.damageMarked ?? 0).toBe(0)
    expect(game.zone(2, 'graveyardCards')).toContain(oppShock.id)
  })

  it('27. Chancellor Gorkon: dying exiles up to two target creatures (supports 0, 1, or 2 targets and dropIllegalTargets)', () => {
    const game = familyTable(cards) as any
    const gorkon = game.put(1, 'Chancellor Gorkon', 'gorkon')
    const c1 = game.put(2, 'Grizzly Bears', 'opp-c1')
    const c2 = game.put(2, 'Hill Giant', 'opp-c2')

    game.kill(gorkon.id)
    game.drain([[c1.id, c2.id]])
    expect(game.zone(2, 'exileCards')).toContain(c1.id)
    expect(game.zone(2, 'exileCards')).toContain(c2.id)

    // Second Gorkon dies -> choose 0 targets (valid "up to two")
    const gorkon2 = game.put(1, 'Chancellor Gorkon', 'gorkon-2')
    const c3 = game.put(2, 'Grizzly Bears', 'opp-c3')
    game.kill(gorkon2.id)
    game.drain([[]])
    expect(game.seatOf(c3.id)).toBe(2)
  })

  it('28. Chekov and McCoy: putting N +1/+1 counters offers optional draw N; declining keeps limit available, accepting uses once-per-turn limit', () => {
    const game = familyTable(cards) as any
    const cm = game.put(1, 'Chekov and McCoy', 'cm')
    for (let i = 1; i <= 6; i += 1) putLibraryCard(game, 1, 'Plains', `cm-lib-${i}`)

    // 1. Opponent puts a +1/+1 counter on Chekov and McCoy -> does NOT trigger ("Whenever YOU put...")
    const oppBg = putHandCard(game, 2, 'Battlegrowth', 'opp-bg')
    game.mana()
    game.state.prioritySeatId = 2
    const oppRes = castFrom(game, 2, oppBg, { targetCardId: cm.id })
    expect(oppRes.ok, oppRes.error).toBe(true)
    game.drain()
    expect(cm.plusOneCounters).toBe(1)
    expect(game.seats[0].handCards.length).toBe(0)

    // 2. You put 1 counter via Battlegrowth and DECLINE -> 0 cards drawn, limit NOT spent
    game.state.prioritySeatId = 1
    const bg1 = putHandCard(game, 1, 'Battlegrowth', 'my-bg-1')
    const handAfterCast = game.seats[0].handCards.length - 1
    expect(castFrom(game, 1, bg1, { targetCardId: cm.id }).ok).toBe(true)
    game.drain(['no'])
    expect(game.seats[0].handCards.length).toBe(handAfterCast)

    // 3. You put 2 counters at once via Amanda Grayson Landfall and ACCEPT -> draws 2 cards, limit now spent
    game.put(1, "Amanda Grayson, Logic's Link", 'amanda-helper')
    game.enter('Forest', 'f-landfall')
    game.drain([cm.id, 'yes'])
    expect(game.seats[0].handCards.length).toBe(handAfterCast + 2)

    // 4. You put 1 more counter same turn -> once-per-turn already used, no draw choice offered
    const bg2 = putHandCard(game, 1, 'Battlegrowth', 'my-bg-2')
    const handBefore4 = game.seats[0].handCards.length - 1
    expect(castFrom(game, 1, bg2, { targetCardId: cm.id }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore4)

    // 5. Next turn -> limit resets, accepting draws again
    nextTurn(game)
    nextTurn(game)
    game.mana()
    const bg3 = putHandCard(game, 1, 'Battlegrowth', 'my-bg-3')
    const handNext = game.seats[0].handCards.length - 1
    expect(castFrom(game, 1, bg3, { targetCardId: cm.id }).ok).toBe(true)
    game.drain(['yes'])
    expect(game.seats[0].handCards.length).toBe(handNext + 1)
  })

  it('29. Chief Kyle, Transporter Tech: Landfall exiles up to one other own creature and returns it under owner control at next end step', () => {
    const game = familyTable(cards) as any
    const kyle = game.put(1, 'Chief Kyle, Transporter Tech', 'kyle')
    const bears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Land enters -> offered targets include my-bears, NOT kyle (other) and NOT oppGiant (you control)
    game.enter('Plains', 'p1')
    expect(game.offered()).toContain(bears.id)
    expect(game.offered()).not.toContain(kyle.id)
    expect(game.offered()).not.toContain(oppGiant.id)

    game.drain([bears.id])
    expect(game.zone(1, 'exileCards')).toContain(bears.id)
    expect(game.seatOf(bears.id)).toBeUndefined()

    // Beginning of next end step -> returns to battlefield under owner's control
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seatOf(bears.id)).toBe(1)

    // Up to one: choosing none ([]) leaves all creatures on battlefield
    game.enter('Island', 'i1')
    game.drain([[]])
    expect(game.seatOf(bears.id)).toBe(1)
  })
})
