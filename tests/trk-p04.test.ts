import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { isCreatureGoaded } from '../server/engine/combat-restrictions.mjs'
import { counterAddedEvent } from '../server/engine/counter-helpers.mjs'
import { dilemmasFacedThisTurn } from '../server/engine/damage-history.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell } from '../server/rules-engine.mjs'
import { ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const P04_NAMES = [
  'Hugh, First of Many',
  'Imperial Hullbreachers',
  'Indelicate Healer',
  'Interstellar Effigy',
  'Jadzia Dax, Living Legacy',
  'Jake Sisko, War Correspondent',
  'Janice Rand, Essential Aide',
  'Jett Reno, Problem Solver',
  'Jurati, Cordial Queen',
  'Kai Winn, Faithless Leader',
  'Kang, Suspicious Captain',
  'Kes, Evolving Telepath',
  'Khan, Despot by Design',
  'Khan, Vengeful Heart',
  'Kira Nerys, Firebrand',
  'Kirk, Commanding Officer',
  'Kirk, Man of Action',
  'Koloth, Tribble Hunter',
  'Kor, Cause of Vengeance',
  "L'Rell, Fierce Visionary",
  'La Forge, Thoughtful as Ever',
  "La'An Noonien-Singh, Security",
  'Lieutenant Commander Data',
  'Lieutenant Hikaru Sulu',
  'Lieutenant Nyota Uhura',
  'Locutus of Borg',
  'Locutus, the One Who Speaks',
  'Lore, Positronic Provocateur',
  'Lt. Arex, Ever-Adapting',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Hill Giant',
  'Sol Ring',
  'Ornithopter',
  'Shock',
  'Boros Charm',
  'Giant Growth',
  'Pacifism',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Llanowar Elves',
  'Benalish Hero',
  'Prodigal Sorcerer',
  'Seven of Nine',
  'Raise the Alarm',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...P04_NAMES, ...SUPPORT_NAMES])
}, 30_000)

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

function putExileCard(game: any, seatId: number, name: string, id: string) {
  const seat = game.seats[seatId - 1]
  const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
  return card
}

function putToken(game: any, seatId: number, spec: Record<string, any>) {
  const seat = game.seats[seatId - 1]
  const token = {
    isToken: true,
    ownerSeatId: seatId,
    enteredTurnNumber: 0,
    rotation: 0,
    counters: {},
    keywords: [],
    colors: [],
    ...spec,
  }
  seat.battlefieldCards.push(token)
  seat.battlefieldCount = seat.battlefieldCards.length
  return token
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function statsOf(game: any, card: any) {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}

function tapPermanent(game: any, seatId: number, card: any) {
  card.rotation = 90
  game.trigger([{ type: 'permanent-became-tapped', cardId: card.id, seatId }])
}

function nextTurn(game: any) {
  // Drive endStep -> cleanup (which expires untilEndOfTurn effects) -> next turn untap
  const active = game.state.activeSeatId
  for (const stepName of ['endStep', 'cleanup']) {
    Object.assign(game.state, { step: stepName, activeSeatId: active, prioritySeatId: active, attackers: [], blockers: [] })
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    const next = advanced.turnState
    for (const key of Object.keys(game.state)) {
      if (!Object.hasOwn(next, key)) delete game.state[key]
    }
    Object.assign(game.state, next)
  }
  game.mana()
}

function nextOwnTurn(game: any) {
  nextTurn(game)
  nextTurn(game)
}

describe('TRK/TRC Stage B — Package P04 (29 Creatures)', () => {
  it('1. Hugh, First of Many: grants replicate {2}{U} to artifact spells you cast (and not non-artifacts), creating token copies', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Hugh, First of Many', 'hugh')
    const solRing = putHandCard(game, 1, 'Sol Ring', 'hand-sol')
    const bears = putHandCard(game, 1, 'Grizzly Bears', 'hand-bears')

    const artSummary = getZoneSpellSummary(solRing, game.seats, game.state, game.seats[0], 'hand')
    expect(artSummary?.replicateCost).toEqual({ generic: 2, blue: 1 })
    const nonArtSummary = getZoneSpellSummary(bears, game.seats, game.state, game.seats[0], 'hand')
    expect(nonArtSummary?.replicateCost).toBeUndefined()

    // Non-artifact rejects replicateCount
    const badBear = castCard(game, 1, bears, {}, { replicateCount: 1 })
    expect(badBear.ok).toBe(false)

    // Artifact spell replicated twice creates 2 token copies + 1 original = 3 Sol Rings
    const ok = castCard(game, 1, solRing, {}, { replicateCount: 2 })
    expect(ok.ok, ok.error).toBe(true)
    game.drain()
    const solRings = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring')
    expect(solRings).toHaveLength(3)
    expect(solRings.filter((c: any) => c.isToken === true)).toHaveLength(2)
  })

  it('2. Imperial Hullbreachers: Squad {2} creates N token copies (0 when unpaid), has Flying and Battle cry', () => {
    const game = familyTable(cards) as any
    const hull = putHandCard(game, 1, 'Imperial Hullbreachers', 'hull-1')
    const summary = getZoneSpellSummary(hull, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.squadCost).toEqual({ generic: 2 })

    // Cast with squadCount = 2 -> original + 2 token copies
    const res = castCard(game, 1, hull, {}, { squadCount: 2 })
    expect(res.ok, res.error).toBe(true)
    game.drain()
    const allHulls = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Imperial Hullbreachers')
    expect(allHulls).toHaveLength(3)
    expect(allHulls.filter((c: any) => c.isToken === true)).toHaveLength(2)
    expect(statsOf(game, allHulls[0]).keywords).toContain('Flying')

    // Squad unpaid -> only 1 permanent
    const game2 = familyTable(cards) as any
    const hull2 = putHandCard(game2, 1, 'Imperial Hullbreachers', 'hull-2')
    const res2 = castCard(game2, 1, hull2, {}, { squadCount: 0 })
    expect(res2.ok, res2.error).toBe(true)
    game2.drain()
    expect(game2.seats[0].battlefieldCards.filter((c: any) => c.name === 'Imperial Hullbreachers')).toHaveLength(1)

    // Battle cry: attacking with Hullbreachers + Grizzly Bears buffs Bears to 3/2, leaves Hullbreachers 2/2
    const bears = game2.put(1, 'Grizzly Bears', 'bears')
    ready(game2, hull2.id)
    ready(game2, bears.id)
    game2.attack(hull2.id, bears.id)
    game2.drain()
    expect(statsOf(game2, bears).power).toBe(3)
    expect(statsOf(game2, bears).toughness).toBe(2)
    expect(statsOf(game2, hull2).power).toBe(2)
  })

  it('3. Indelicate Healer: self or another Klingon/Warrior entering grants lifelink EOT; non-Klingon/Warrior does not', () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const healer = game.enter('Indelicate Healer', 'healer', 1)
    game.drain()
    expect(statsOf(game, bears).keywords).toContain('Lifelink')
    expect(statsOf(game, healer).keywords).toContain('Lifelink')

    // Next turn: lifelink wears off; non-Klingon/Warrior entering does NOT trigger
    nextOwnTurn(game)
    expect(statsOf(game, bears).keywords).not.toContain('Lifelink')
    game.enter('Hill Giant', 'giant', 1)
    game.drain()
    expect(statsOf(game, bears).keywords).not.toContain('Lifelink')

    // Another Klingon Warrior entering DOES trigger
    game.enter('Kor, Cause of Vengeance', 'kor', 1)
    game.drain()
    expect(statsOf(game, bears).keywords).toContain('Lifelink')
  })

  it("4. Interstellar Effigy: bounces target opponent creature on ETB and rejects own creature", () => {
    const game = familyTable(cards) as any
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')

    // Enter with only own creature -> no valid target; with opponent creature -> bounces it
    const effigy = game.enter('Interstellar Effigy', 'effigy', 1)
    expect(game.offered()).toContain(oppGiant.id)
    expect(game.offered()).not.toContain(myBears.id)
    game.drain([oppGiant.id])
    expect(game.zone(2, 'handCards')).toContain(oppGiant.id)
    expect(game.seatOf(myBears.id)).toBe(1)
    expect(game.seatOf(effigy.id)).toBe(1)
  })

  it('5. Jadzia Dax, Living Legacy: first main phase adds +1/+1 counter and {G} for all counters; Transfer Symbiont activates from hand', () => {
    const game = familyTable(cards) as any
    const jadzia = game.put(1, 'Jadzia Dax, Living Legacy', 'jadzia')
    // Put a non-+1/+1 counter on Jadzia beforehand to test "number of counters on her" (all kinds)
    adjustPermanentCounter(jadzia, 'shield', 1)
    game.seats[0].manaCounters.green = 0

    // Advance from draw -> precombatMain triggers first main phase
    game.step('draw', 1)
    game.drain()
    expect(getCounterAmount(jadzia, '+1/+1')).toBe(1)
    // 1 shield + 1 +1/+1 = 2 total counters -> 2 green mana added
    expect(game.seats[0].manaCounters.green).toBe(2)

    // Transfer Symbiont cannot be activated from battlefield
    const badAct = game.activate(jadzia.id, { index: 0, targetCardId: jadzia.id })
    expect(badAct.ok).toBe(false)

    // Activate Transfer Symbiont from hand -> discards Jadzia, puts two +1/+1 counters on target creature
    const handJadzia = putHandCard(game, 1, 'Jadzia Dax, Living Legacy', 'hand-jadzia')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.act(handJadzia.id, { index: 0, targetCardId: bears.id })
    expect(game.zone(1, 'graveyardCards')).toContain(handJadzia.id)
    expect(getCounterAmount(bears, '+1/+1')).toBe(2)
  })

  it('6. Jake Sisko, War Correspondent: Landfall gains 1 life each time, investigates only on the second resolution each turn', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Jake Sisko, War Correspondent', 'jake')
    const life0 = game.seats[0].lifeTotal

    // 1st landfall: +1 life, 0 Clues
    game.enter('Forest', 'land-1', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(life0 + 1)
    expect(game.tokens(1, 'Clue')).toHaveLength(0)

    // 2nd landfall: +1 life, 1 Clue
    game.enter('Plains', 'land-2', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(life0 + 2)
    expect(game.tokens(1, 'Clue')).toHaveLength(1)

    // 3rd landfall same turn: +1 life, still only 1 Clue
    game.enter('Island', 'land-3', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(life0 + 3)
    expect(game.tokens(1, 'Clue')).toHaveLength(1)
  })

  it('7. Janice Rand, Essential Aide: triggers when a commander you control enters or attacks (not non-commanders), adds +1/+1 and ramps tapped land', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Janice Rand, Essential Aide', 'janice')

    // Deck top (popped from end): Shock, Grizzly Bears, Forest (3rd from top), Mountain (bottom)
    putLibraryCard(game, 1, 'Mountain', 'lib-mtn')
    putLibraryCard(game, 1, 'Forest', 'lib-forest')
    putLibraryCard(game, 1, 'Grizzly Bears', 'lib-bears')
    putLibraryCard(game, 1, 'Shock', 'lib-shock')

    // Non-commander entering does NOT trigger
    game.enter('Hill Giant', 'non-cmd', 1)
    game.drain()
    expect(getCounterAmount(game.find('non-cmd'), '+1/+1')).toBe(0)
    expect(game.seatOf('lib-forest')).toBeUndefined()

    // Commander entering triggers Janice Rand
    const cmd = game.put(1, 'Kirk, Man of Action', 'cmd-kirk')
    game.seats[0].commanderCard = cmd
    game.trigger([{ type: 'permanent-entered', cardId: cmd.id, seatId: 1, ownerSeatId: 1, cardName: cmd.name, name: cmd.name, typeLine: cmd.type_line }])
    game.drain()
    expect(getCounterAmount(cmd, '+1/+1')).toBe(1)
    const rampedForest = game.find('lib-forest')
    expect(rampedForest).toBeDefined()
    expect(rampedForest.rotation).toBe(90)
    // Shock and Grizzly Bears went to bottom of library (still in mainDeck)
    expect(game.zone(1, 'mainDeck')).toContain('lib-shock')
    expect(game.zone(1, 'mainDeck')).toContain('lib-bears')

    // Commander attacking triggers Janice Rand again
    putLibraryCard(game, 1, 'Plains', 'lib-plains')
    putLibraryCard(game, 1, 'Sol Ring', 'lib-sol')
    ready(game, cmd.id)
    game.attack(cmd.id)
    game.drain()
    expect(getCounterAmount(cmd, '+1/+1')).toBe(2)
    expect(game.find('lib-plains')?.rotation).toBe(90)
  })

  it('8. Jett Reno, Problem Solver: dilemma adds +1/+1 counter; becoming tapped surveils 1 when power < 4 and draws 1 when power >= 4', () => {
    const game = familyTable(cards) as any
    const jett = game.put(1, 'Jett Reno, Problem Solver', 'jett')
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    putLibraryCard(game, 1, 'Forest', 'lib-3')

    // Facing a dilemma (Boros Charm mode 0) adds a +1/+1 counter (power 1 -> 2)
    const handBefore = game.seats[0].handCards.length
    game.run('Boros Charm', { targetSeatId: 2 }, { modeIndexes: [0] })
    expect(getCounterAmount(jett, '+1/+1')).toBe(1)

    // Power 2 (< 4): becoming tapped surveils 1 (does not draw)
    tapPermanent(game, 1, jett)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore)

    // Add 2 more +1/+1 counters -> power 4 (>= 4): becoming tapped draws a card instead
    adjustPermanentCounter(jett, '+1/+1', 2)
    jett.rotation = 0
    tapPermanent(game, 1, jett)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('9. Jurati, Cordial Queen: one or more artifact creatures dealing combat damage triggers once and copies target artifact token you control', () => {
    const game = familyTable(cards) as any
    const jurati = game.put(1, 'Jurati, Cordial Queen', 'jurati')
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const solRing = game.put(1, 'Sol Ring', 'nontoken-art')
    const clue: any = putToken(game, 1, {
      id: 'tok-clue',
      name: 'Clue',
      type_line: 'Token Artifact — Clue',
      oracle_text: '{2}, Sacrifice this token: Draw a card.',
    })
    ready(game, jurati.id)
    ready(game, thopter.id)
    ready(game, bears.id)

    // Negative: non-artifact creature dealing combat damage does NOT trigger Jurati
    game.attack(bears.id)
    game.dealCombatDamage()
    expect(game.state.stack).toHaveLength(0)

    // Positive: 2 artifact creatures (Jurati 3/3 + Ornithopter with +1/+1 so both deal damage!) deal combat damage simultaneously -> triggers ONCE
    adjustPermanentCounter(thopter, '+1/+1', 1)
    game.endTurn()
    game.endTurn()
    game.attack(jurati.id, thopter.id)
    game.dealCombatDamage()
    // Only 1 trigger queued (oncePerBatch), targeting Clue token (nontoken Sol Ring excluded)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(game.offered()).toContain(clue.id)
    expect(game.offered()).not.toContain(solRing.id)
    game.drain([clue.id])
    expect(game.tokens(1, 'Clue')).toHaveLength(2)
  })

  it('10. Kai Winn, Faithless Leader: chooses nonland name on entry; opponent loses 3 life on cast or ability activation (any zone) of chosen name', () => {
    const game = familyTable(cards) as any
    const kai = putHandCard(game, 1, 'Kai Winn, Faithless Leader', 'kai')
    const castRes = castCard(game, 1, kai)
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain(['Sol Ring'])
    expect(game.find('kai')?.chosenCardName).toBe('Sol Ring')

    const oppLife0 = game.seats[1].lifeTotal
    const myLife0 = game.seats[0].lifeTotal

    // Opponent casts Sol Ring on opponent's turn -> loses 3 life
    nextTurn(game)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    const oppSol = putHandCard(game, 2, 'Sol Ring', 'opp-sol')
    const oppCast = castCard(game, 2, oppSol)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.trigger(oppCast.events ?? [])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLife0 - 3)

    // Opponent activates Sol Ring's mana ability -> loses another 3 life
    game.act(oppSol.id, { seatId: 2, index: 0 })
    expect(game.seats[1].lifeTotal).toBe(oppLife0 - 6)

    // Negative: opponent casts differently named spell -> no life loss; you cast Sol Ring -> no life loss
    const oppBears = putHandCard(game, 2, 'Grizzly Bears', 'opp-bears')
    const oppCastBears = castCard(game, 2, oppBears)
    expect(oppCastBears.ok, oppCastBears.error).toBe(true)
    game.trigger(oppCastBears.events ?? [])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLife0 - 6)

    nextTurn(game)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    const mySol = putHandCard(game, 1, 'Sol Ring', 'my-sol')
    const myCast = castCard(game, 1, mySol)
    expect(myCast.ok, myCast.error).toBe(true)
    game.trigger(myCast.events ?? [])
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(myLife0)

    // Any-zone activation: choose Jadzia Dax, Living Legacy -> opponent activating Transfer Symbiont from hand triggers Kai Winn!
    const game2 = familyTable(cards) as any
    const kai2 = putHandCard(game2, 1, 'Kai Winn, Faithless Leader', 'kai-2')
    castCard(game2, 1, kai2)
    game2.drain(['Jadzia Dax, Living Legacy'])
    const oppJadzia = putHandCard(game2, 2, 'Jadzia Dax, Living Legacy', 'opp-jadzia')
    const oppTarget = game2.put(2, 'Grizzly Bears', 'opp-target')
    const oppLife2 = game2.seats[1].lifeTotal
    game2.pass(1)
    game2.act(oppJadzia.id, { seatId: 2, index: 0, targetCardId: oppTarget.id })
    expect(game2.seats[1].lifeTotal).toBe(oppLife2 - 3)
  })

  it('11. Kang, Suspicious Captain: goads self and opponent creature while you control Kang, triggers once on goaded attackers, ends on control loss', () => {
    const game = familyTable(cards) as any
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    const myBears = game.put(1, 'Grizzly Bears', 'my-bears')
    const kang = game.enter('Kang, Suspicious Captain', 'kang', 1)
    game.drain([oppGiant.id])

    expect(isCreatureGoaded(kang, game.seats, game.state)).toBe(true)
    expect(isCreatureGoaded(oppGiant, game.seats, game.state)).toBe(true)

    // Kang attacks (a goaded creature!) -> puts +1/+1 counter on target creature you control
    ready(game, kang.id)
    game.attack(kang.id)
    game.drain([myBears.id])
    expect(getCounterAmount(myBears, '+1/+1')).toBe(1)

    // Losing control of Kang (opponent gains control) ends goad on BOTH Kang and oppGiant
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((c: any) => c.id !== kang.id)
    game.seats[1].battlefieldCards.push(kang)
    expect(isCreatureGoaded(kang, game.seats, game.state)).toBe(false)
    expect(isCreatureGoaded(oppGiant, game.seats, game.state)).toBe(false)
  })

  it('12. Kes, Evolving Telepath: adds time counter and draws X at your end step; sacrifices at 9+ time counters', () => {
    const game = familyTable(cards) as any
    const kes = game.put(1, 'Kes, Evolving Telepath', 'kes')
    for (let i = 1; i <= 15; i += 1) putLibraryCard(game, 1, 'Island', `lib-${i}`)

    const hand0 = game.seats[0].handCards.length
    game.step('postcombatMain', 1)
    game.drain()
    expect(getCounterAmount(kes, 'time')).toBe(1)
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)
    expect(game.seatOf(kes.id)).toBe(1)

    // With 8 time counters -> adds 9th, draws 9 cards, sacrifices Kes
    adjustPermanentCounter(kes, 'time', 7)
    const handBefore9 = game.seats[0].handCards.length
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore9 + 9)
    expect(game.seatOf(kes.id)).toBeUndefined()
    expect(game.zone(1, 'graveyardCards')).toContain(kes.id)
  })

  it('13. Khan, Despot by Design: Trample and deals 1 damage to each opponent and each creature opponents control', () => {
    const game = familyTable(cards) as any
    const myElves = game.put(1, 'Llanowar Elves', 'my-elves')
    const oppElves = game.put(2, 'Llanowar Elves', 'opp-elves')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const myLife0 = game.seats[0].lifeTotal
    const oppLife0 = game.seats[1].lifeTotal

    const khan = game.enter('Khan, Despot by Design', 'khan', 1)
    game.drain()
    expect(statsOf(game, khan).keywords).toContain('Trample')
    expect(game.seats[1].lifeTotal).toBe(oppLife0 - 1)
    expect(game.seats[0].lifeTotal).toBe(myLife0)
    expect(game.seatOf(oppElves.id)).toBeUndefined() // 1/1 died
    expect(oppBears.damageMarked).toBe(1)
    expect(game.seatOf(myElves.id)).toBe(1)
    expect(myElves.damageMarked ?? 0).toBe(0)
  })

  it('14. Khan, Vengeful Heart: castable from exile (verified via client-cast), optional sacrifice another creature/artifact draws 2', () => {
    const game = familyTable(cards) as any
    const khanExile = putExileCard(game, 1, 'Khan, Vengeful Heart', 'exile-khan')
    const sol = game.put(1, 'Sol Ring', 'my-sol')
    game.put(1, 'Grizzly Bears', 'my-other-bear')
    putLibraryCard(game, 1, 'Swamp', 'lib-1')
    putLibraryCard(game, 1, 'Swamp', 'lib-2')

    const summary = getZoneSpellSummary(khanExile, game.seats, game.state, game.seats[0], 'exile')
    expect(summary).toBeTruthy()

    const hand0 = game.seats[0].handCards.length
    const castRes = castCard(game, 1, khanExile, {}, { sourceZone: 'exile' })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain(['yes', sol.id])
    expect(game.seatOf(khanExile.id)).toBe(1)
    expect(game.zone(1, 'graveyardCards')).toContain(sol.id)
    expect(game.seats[0].handCards.length).toBe(hand0 + 2)

    // Negative: declining sacrifice draws 0 cards
    const game2 = familyTable(cards) as any
    game2.put(1, 'Sol Ring', 'my-sol-2')
    putLibraryCard(game2, 1, 'Swamp', 'lib-a')
    putLibraryCard(game2, 1, 'Swamp', 'lib-b')
    const hand2 = game2.seats[0].handCards.length
    game2.enter('Khan, Vengeful Heart', 'khan-2', 1)
    game2.drain(['no'])
    expect(game2.seatOf('my-sol-2')).toBe(1)
    expect(game2.seats[0].handCards.length).toBe(hand2)
  })

  it('15. Kira Nerys, Firebrand: creatures enter tapped & attacking while you control an attacker; another creature entering gets +1/+1 EOT', () => {
    const game = familyTable(cards) as any
    const kira = game.put(1, 'Kira Nerys, Firebrand', 'kira')
    expect(statsOf(game, kira).keywords).toContain('Trample')

    // Outside combat: another creature enters untapped, not attacking, and gets +1/+1 EOT
    const outBears = putHandCard(game, 1, 'Grizzly Bears', 'out-bears')
    const res1 = castCard(game, 1, outBears)
    expect(res1.ok).toBe(true)
    game.drain()
    expect(outBears.rotation ?? 0).toBe(0)
    expect(game.state.attackers ?? []).toHaveLength(0)
    expect(statsOf(game, outBears).power).toBe(3)
    expect(statsOf(game, outBears).toughness).toBe(3)

    // During combat while Kira is attacking: casting Raise the Alarm creates two 1/1 Soldier tokens that enter TAPPED AND ATTACKING + get +1/+1 EOT!
    ready(game, kira.id)
    game.attack(kira.id)
    game.mana()
    const alarm = putHandCard(game, 1, 'Raise the Alarm', 'alarm-1')
    const alarmRes = castCard(game, 1, alarm)
    expect(alarmRes.ok, alarmRes.error).toBe(true)
    game.drain()
    const soldiers = game.tokens(1, 'Soldier')
    expect(soldiers).toHaveLength(2)
    for (const soldier of soldiers) {
      expect(soldier.rotation).toBe(90)
      expect(game.state.attackers.some((a: any) => a.cardId === soldier.id && a.defenderSeatId === 2)).toBe(true)
      expect(statsOf(game, soldier).power).toBe(2)
      expect(statsOf(game, soldier).toughness).toBe(2)
    }

    // Negative: opponent casting Raise the Alarm during seat 1's combat does NOT enter attacking or get +1/+1
    game.pass(1)
    game.mana()
    const oppAlarm = putHandCard(game, 2, 'Raise the Alarm', 'opp-alarm')
    const oppAlarmRes = castCard(game, 2, oppAlarm)
    expect(oppAlarmRes.ok, oppAlarmRes.error).toBe(true)
    game.drain()
    const oppSoldiers = game.tokens(2, 'Soldier')
    expect(oppSoldiers).toHaveLength(2)
    for (const soldier of oppSoldiers) {
      expect(soldier.rotation ?? 0).toBe(0)
      expect(game.state.attackers.some((a: any) => a.cardId === soldier.id)).toBe(false)
      expect(statsOf(game, soldier).power).toBe(1)
    }
  })

  it('16. Kirk, Commanding Officer: impulse-exiles top card when attacking with total power >= 8 (not < 8); {2}, Sac destroys artifact/enchantment', () => {
    const game = familyTable(cards) as any
    const kirk = game.put(1, 'Kirk, Commanding Officer', 'kirk') // 3/3
    const giant = game.put(1, 'Hill Giant', 'giant') // 3/3 -> total 6 (< 8)
    putLibraryCard(game, 1, 'Shock', 'lib-shock')
    ready(game, kirk.id)
    ready(game, giant.id)

    // Total power 6 (< 8) -> does NOT trigger
    game.attack(kirk.id)
    game.drain()
    expect(game.zone(1, 'exileCards')).toHaveLength(0)

    // Add a 2/2 -> total power 8 (>= 8) -> triggers, exiles top card playable this turn
    nextOwnTurn(game)
    game.put(1, 'Grizzly Bears', 'bears')
    game.attack(kirk.id)
    game.drain()
    expect(game.zone(1, 'exileCards')).toContain('lib-shock')

    // Cast the exiled Shock this turn via landImpulse!
    game.runTo('postcombatMain')
    game.mana()
    const lifeBeforeShock = game.seats[1].lifeTotal
    const exiledShock = game.seats[0].exileCards.find((c: any) => c.id === 'lib-shock')
    const castExiled = castCard(game, 1, exiledShock, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
    expect(castExiled.ok, castExiled.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(lifeBeforeShock - 2)

    // Activated {2}, Sacrifice Kirk: destroys target artifact/enchantment (rejects plain creature)
    const oppSol = game.put(2, 'Sol Ring', 'opp-sol')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    expect(game.activate(kirk.id, { index: 0, targetCardId: oppBears.id }).ok).toBe(false)
    game.act(kirk.id, { index: 0, targetCardId: oppSol.id })
    expect(game.zone(1, 'graveyardCards')).toContain(kirk.id)
    expect(game.zone(2, 'graveyardCards')).toContain(oppSol.id)
  })

  it('17. Kirk, Man of Action: buffs other Officers/Artificers/Doctors/Pilots/Scientists/Spacecraft creatures you control +2/+2 (not self or non-matching)', () => {
    const game = familyTable(cards) as any
    const kirk = game.put(1, 'Kirk, Man of Action', 'kirk') // 3/3 Officer (self)
    const sulu = game.put(1, 'Lieutenant Hikaru Sulu', 'sulu') // 3/3 Pilot
    const reno = game.put(1, 'Jett Reno, Problem Solver', 'reno') // 1/2 Artificer
    const healer = game.put(1, 'Indelicate Healer', 'healer') // 3/3 Doctor
    const bears = game.put(1, 'Grizzly Bears', 'bears') // 2/2 Bear
    const oppSulu = game.put(2, 'Lieutenant Hikaru Sulu', 'opp-sulu') // opponent Pilot
    const spacecraft = putToken(game, 1, {
      id: 'tok-ship',
      name: 'Enterprise',
      type_line: 'Artifact Creature — Spacecraft',
      power: '4',
      toughness: '4',
    })

    expect(statsOf(game, kirk).power).toBe(3)
    expect(statsOf(game, sulu).power).toBe(5)
    expect(statsOf(game, sulu).toughness).toBe(5)
    expect(statsOf(game, reno).power).toBe(3)
    expect(statsOf(game, reno).toughness).toBe(4)
    expect(statsOf(game, healer).power).toBe(5)
    expect(statsOf(game, spacecraft).power).toBe(6)
    expect(statsOf(game, bears).power).toBe(2)
    expect(statsOf(game, oppSulu).power).toBe(3)
  })

  it('18. Koloth, Tribble Hunter: each player creates two 1/1 Tribbles at your end step; all Tribbles get +1/+0, are goaded, and cant block', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Koloth, Tribble Hunter', 'koloth')

    game.step('postcombatMain', 1)
    game.drain()
    const myTribbles = game.tokens(1, 'Tribble')
    const oppTribbles = game.tokens(2, 'Tribble')
    expect(myTribbles).toHaveLength(2)
    expect(oppTribbles).toHaveLength(2)

    for (const tribble of [...myTribbles, ...oppTribbles]) {
      const derived = statsOf(game, tribble)
      expect(derived.power).toBe(2)
      expect(derived.toughness).toBe(1)
      expect(derived.keywords).toContain("Can't block")
      expect(isCreatureGoaded(tribble, game.seats, game.state)).toBe(true)
    }
  })

  it('19. Kor, Cause of Vengeance: attacking optionally sacrifices another creature to draw 1 and buff Klingons/Warriors +2/+2 EOT', () => {
    const game = familyTable(cards) as any
    const kor = game.put(1, 'Kor, Cause of Vengeance', 'kor') // 4/4 Klingon Warrior Officer
    const sacFodder = game.put(1, 'Grizzly Bears', 'fodder')
    const otherBear = game.put(1, 'Grizzly Bears', 'other-bear')
    putLibraryCard(game, 1, 'Mountain', 'lib-1')
    ready(game, kor.id)

    const hand0 = game.seats[0].handCards.length
    game.attack(kor.id)
    game.drain(['yes', sacFodder.id])
    expect(game.zone(1, 'graveyardCards')).toContain(sacFodder.id)
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)
    expect(statsOf(game, kor).power).toBe(6)
    expect(statsOf(game, kor).toughness).toBe(6)
    expect(statsOf(game, otherBear).power).toBe(2)

    // Negative: declining sacrifice draws nothing and gives no buff
    nextOwnTurn(game)
    const hand1 = game.seats[0].handCards.length
    game.attack(kor.id)
    game.drain(['no'])
    expect(game.seats[0].handCards.length).toBe(hand1)
    expect(statsOf(game, kor).power).toBe(4)
  })

  it("20. L'Rell, Fierce Visionary: creates hasty 2/1 Klingon Warrior at begin combat sacrificed at next end step; {2}, sac another creature/artifact surveils 1", () => {
    const game = familyTable(cards) as any
    const lrell = game.put(1, "L'Rell, Fierce Visionary", 'lrell')
    const sol = game.put(1, 'Sol Ring', 'my-sol')
    putLibraryCard(game, 1, 'Swamp', 'lib-swamp')

    // Beginning of combat creates 2/1 red Klingon Warrior with Haste
    game.step('precombatMain', 1)
    game.drain()
    const warriors = game.tokens(1, 'Klingon Warrior')
    expect(warriors).toHaveLength(1)
    expect(statsOf(game, warriors[0]).power).toBe(2)
    expect(statsOf(game, warriors[0]).toughness).toBe(1)
    expect(statsOf(game, warriors[0]).keywords).toContain('Haste')

    // Next end step sacrifices the token
    game.step('postcombatMain', 1)
    game.drain()
    expect(game.tokens(1, 'Klingon Warrior')).toHaveLength(0)

    // Activated ability: cannot sacrifice L'Rell herself; sacrificing Sol Ring succeeds and surveils 1
    expect(game.activate(lrell.id, { index: 0, costPayments: [{ cardIds: [lrell.id] }] }).ok).toBe(false)
    const actRes = game.activate(lrell.id, { index: 0, costPayments: [{ cardIds: [sol.id] }] })
    expect(actRes.ok, actRes.error).toBe(true)
    game.trigger(actRes.events ?? [])
    game.resolve()
    // Put lib-swamp into graveyard via surveil
    expect(game.seats[0].pendingInspection).toBe('surveil')
    const done: any = resolveInspection(game.seats[0], ['graveyard'], [0])
    expect(done.ok).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain('lib-swamp')
    expect(game.zone(1, 'graveyardCards')).toContain(sol.id)
  })

  it('21. La Forge, Thoughtful as Ever: creates 1/1 blue flying Faerie per permanent you control that you put a counter on this turn', () => {
    const game = familyTable(cards) as any
    const laForge = game.put(1, 'La Forge, Thoughtful as Ever', 'laforge')
    const p1 = game.put(1, 'Grizzly Bears', 'p1')
    const p2 = game.put(1, 'Hill Giant', 'p2')
    const p3 = game.put(1, 'Sol Ring', 'p3')

    // You put 2 counters on p1 (counts as 1 permanent), 1 counter on p2 (2nd permanent); opponent puts 1 counter on p3 (does NOT count!)
    adjustPermanentCounter(p1, '+1/+1', 2)
    adjustPermanentCounter(p2, '+1/+1', 1)
    adjustPermanentCounter(p3, 'charge', 1)
    game.trigger([
      counterAddedEvent({ cardId: p1.id, seatId: 1, counterType: '+1/+1', amount: 1 }, 1),
      counterAddedEvent({ cardId: p1.id, seatId: 1, counterType: '+1/+1', amount: 1 }, 1),
      counterAddedEvent({ cardId: p2.id, seatId: 1, counterType: '+1/+1', amount: 1 }, 1),
      counterAddedEvent({ cardId: p3.id, seatId: 1, counterType: 'charge', amount: 1 }, 2),
    ])

    game.act(laForge.id, { index: 0 })
    const faeries = game.tokens(1, 'Faerie')
    expect(faeries).toHaveLength(2)
    expect(statsOf(game, faeries[0]).keywords).toContain('Flying')

    // Next turn: 0 permanents had counters put by you this turn -> creates 0 Faeries
    nextOwnTurn(game)
    laForge.rotation = 0
    game.act(laForge.id, { index: 0 })
    expect(game.tokens(1, 'Faerie')).toHaveLength(2)
  })

  it("22. La'An Noonien-Singh, Security: attacking with total power >= 8 stops target creature blocking this turn (not when power < 8)", () => {
    const game = familyTable(cards) as any
    const laan = game.put(1, "La'An Noonien-Singh, Security", 'laan') // 4/3
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    ready(game, laan.id)

    // Total power 4 (< 8): no trigger
    game.attack(laan.id)
    game.drain()
    expect(statsOf(game, oppGiant).keywords).not.toContain("Can't block")

    // Add another 4/3 -> total power 8 (>= 8): triggers, target creature can't block this turn
    nextOwnTurn(game)
    const kira = game.put(1, 'Kira Nerys, Firebrand', 'kira') // 4/3 -> total 8
    ready(game, kira.id)
    game.attack(laan.id)
    game.drain([oppGiant.id])
    expect(statsOf(game, oppGiant).keywords).toContain("Can't block")

    game.runTo('declareBlockers')
    const badBlock: any = declareBlocker(game.seats, game.state, 2, oppGiant.id, laan.id)
    expect(badBlock.ok).toBe(false)
  })

  it('23. Lieutenant Commander Data: any player noncreature spell adds +1/+1 counter; {1}, remove 3 counters from among creatures draws a card', () => {
    const game = familyTable(cards) as any
    const data = game.put(1, 'Lieutenant Commander Data', 'data')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    putLibraryCard(game, 1, 'Island', 'lib-1')

    // You cast noncreature spell (Sol Ring) -> +1/+1 counter
    game.run('Sol Ring')
    expect(getCounterAmount(data, '+1/+1')).toBe(1)

    // Opponent casts noncreature spell (Shock) -> +1/+1 counter
    game.pass(1)
    const oppShock = putHandCard(game, 2, 'Shock', 'opp-shock')
    const oppCast = castCard(game, 2, oppShock, { targetSeatId: 1 })
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.trigger(oppCast.events ?? [])
    game.drain()
    expect(getCounterAmount(data, '+1/+1')).toBe(2)

    // Creature spell does NOT trigger Data
    game.state.prioritySeatId = 1
    game.run('Grizzly Bears')
    expect(getCounterAmount(data, '+1/+1')).toBe(2)

    // Negative: only 2 counters total -> cannot activate remove-3-counters ability
    expect(game.activate(data.id, { index: 0 }).ok).toBe(false)

    // Put 1 counter on bears -> total 3 counters across 2 creatures -> activate and draw 1 card
    adjustPermanentCounter(bears, 'shield', 1)
    const hand0 = game.seats[0].handCards.length
    game.act(data.id, {
      index: 0,
      costPayments: [{ cardIds: [data.id, data.id, bears.id], counterTypes: ['+1/+1', '+1/+1', 'shield'] }],
    })
    expect(getCounterAmount(data, '+1/+1')).toBe(0)
    expect(getCounterAmount(bears, 'shield')).toBe(0)
    expect(game.seats[0].handCards.length).toBe(hand0 + 1)
  })

  it("24. Lieutenant Hikaru Sulu: explores when tapped (land to hand, nonland adds +1/+1); {2}{U} makes target creature unblockable EOT", () => {
    const game = familyTable(cards) as any
    const sulu = game.put(1, 'Lieutenant Hikaru Sulu', 'sulu')
    const oppGiant = game.put(2, 'Hill Giant', 'opp-giant')
    putLibraryCard(game, 1, 'Shock', 'lib-shock')
    putLibraryCard(game, 1, 'Forest', 'lib-forest')

    // Top card is Forest -> explore puts it into hand, no +1/+1 counter
    tapPermanent(game, 1, sulu)
    game.drain()
    expect(game.zone(1, 'handCards')).toContain('lib-forest')
    expect(getCounterAmount(sulu, '+1/+1')).toBe(0)

    // Top card is Shock (nonland) -> explore puts +1/+1 counter on Sulu
    sulu.rotation = 0
    tapPermanent(game, 1, sulu)
    game.drain()
    expect(getCounterAmount(sulu, '+1/+1')).toBe(1)

    // {2}{U}: target creature can't be blocked this turn
    sulu.rotation = 0
    ready(game, sulu.id)
    game.act(sulu.id, { index: 0, targetCardId: sulu.id })
    expect(statsOf(game, sulu).keywords).toContain("Can't be blocked")
    game.attack(sulu.id)
    game.runTo('declareBlockers')
    const blocked: any = declareBlocker(game.seats, game.state, 2, oppGiant.id, sulu.id)
    expect(blocked.ok).toBe(false)
  })

  it('25. Lieutenant Nyota Uhura: exiles top X of opponent library (X = distinct land names), casts instant/sorcery free, puts rest on bottom', () => {
    const game = familyTable(cards) as any
    const uhura = game.put(1, 'Lieutenant Nyota Uhura', 'uhura')
    // 3 distinct land names (Island duplicated) -> X = 3
    game.put(1, 'Plains', 'my-plains')
    game.put(1, 'Island', 'my-island-1')
    game.put(1, 'Island', 'my-island-2')
    game.put(1, 'Forest', 'my-forest')

    // Opponent library (top 3: Shock, Grizzly Bears, Mountain; 4th stays untouched)
    putLibraryCard(game, 2, 'Swamp', 'opp-swamp')
    putLibraryCard(game, 2, 'Mountain', 'opp-mtn')
    putLibraryCard(game, 2, 'Grizzly Bears', 'opp-bears')
    putLibraryCard(game, 2, 'Shock', 'opp-shock')

    const oppLife0 = game.seats[1].lifeTotal
    const actRes = game.activate(uhura.id, { index: 0, targetSeatId: 2 })
    expect(actRes.ok, actRes.error).toBe(true)
    game.trigger(actRes.events ?? [])
    game.resolve()
    // Only Shock (instant) is offered; Grizzly Bears (creature) and Mountain (land) are excluded
    const offeredIds = (game.choice()?.decision?.options ?? []).map((o: any) => o.id ?? o.cardId)
    expect(offeredIds).toEqual(['opp-shock'])
    const oppShockCard = game.seats.flatMap((s: any) => s.exileCards).find((c: any) => c.id === 'opp-shock')
    const castOffered = castCard(game, 1, oppShockCard, { targetSeatId: 2 }, { sourceZone: 'effect' })
    expect(castOffered.ok, castOffered.error).toBe(true)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLife0 - 2)
    // Shock resolved to opponent's graveyard; Mountain and Grizzly Bears returned to bottom of opponent's library; none left in exile
    expect(game.zone(2, 'graveyardCards')).toContain('opp-shock')
    expect(game.zone(2, 'exileCards')).toHaveLength(0)
    expect(game.zone(2, 'mainDeck')).toContain('opp-mtn')
    expect(game.zone(2, 'mainDeck')).toContain('opp-bears')
    expect(game.zone(2, 'mainDeck')).toContain('opp-swamp')
  })

  it('26. Locutus of Borg: has Lifelink and grants combat-damage Borg token trigger to artifact creatures you control (not non-artifact creatures)', () => {
    const game = familyTable(cards) as any
    const locutus = game.put(1, 'Locutus of Borg', 'locutus')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(statsOf(game, locutus).keywords).toContain('Lifelink')

    ready(game, locutus.id)
    ready(game, bears.id)
    game.attack(locutus.id, bears.id)
    game.dealCombatDamage()
    game.drain()

    // Only Locutus (artifact creature) triggers, creating 1 colorless 1/1 Borg artifact creature token (Bears does NOT)
    const borgs = game.tokens(1, 'Borg')
    expect(borgs).toHaveLength(1)
    const borgStats = statsOf(game, borgs[0])
    expect(borgStats.power).toBe(1)
    expect(borgStats.toughness).toBe(1)
    expect(borgStats.typeLine).toMatch(/\bArtifact\b/)
    expect(borgStats.typeLine).toMatch(/\bBorg\b/)
    expect(borgStats.colors).toEqual([])
  })

  it('27. Locutus, the One Who Speaks: artifact creatures you control get +1/+1; discard from hand deals 2 damage to target creature and gains 2 life', () => {
    const game = familyTable(cards) as any
    const locutus = game.put(1, 'Locutus, the One Who Speaks', 'locutus')
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    const bears = game.put(1, 'Grizzly Bears', 'bears')

    expect(statsOf(game, locutus).power).toBe(2)
    expect(statsOf(game, locutus).toughness).toBe(2)
    expect(statsOf(game, thopter).power).toBe(1)
    expect(statsOf(game, thopter).toughness).toBe(3)
    expect(statsOf(game, bears).power).toBe(2)

    // Hand discard activation deals 2 damage to target creature (killing Grizzly Bears) and gains 2 life
    const handLocutus = putHandCard(game, 1, 'Locutus, the One Who Speaks', 'hand-locutus')
    const oppBears = game.put(2, 'Grizzly Bears', 'opp-bears')
    const life0 = game.seats[0].lifeTotal
    game.act(handLocutus.id, { index: 0, targetCardId: oppBears.id })
    expect(game.zone(1, 'graveyardCards')).toContain(handLocutus.id)
    expect(game.zone(2, 'graveyardCards')).toContain(oppBears.id)
    expect(game.seats[0].lifeTotal).toBe(life0 + 2)
  })

  it("28. Lore, Positronic Provocateur: hybrid {1}{U/B}{U/B}, modal ETB (mode 0 buffs +1/+0 & unblockable, mode 1 surveils 2) and faces a dilemma", () => {
    const game = familyTable(cards) as any
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const lore = putHandCard(game, 1, 'Lore, Positronic Provocateur', 'lore-1')
    const castRes = castCard(game, 1, lore, {}, { hybridManaPayments: ['blue', 'black'] })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain(['0', bears.id])

    expect(dilemmasFacedThisTurn(game.state, 1)).toBe(1)
    expect(statsOf(game, bears).power).toBe(3)
    expect(statsOf(game, bears).toughness).toBe(2)
    expect(statsOf(game, bears).keywords).toContain("Can't be blocked")

    // Mode 1: Surveil 2 (fresh table so Legend Rule doesn't fire on a second Lore)
    const game2 = familyTable(cards) as any
    putLibraryCard(game2, 1, 'Swamp', 'lib-s1')
    putLibraryCard(game2, 1, 'Island', 'lib-s2')
    const lore2 = putHandCard(game2, 1, 'Lore, Positronic Provocateur', 'lore-2')
    const castRes2 = castCard(game2, 1, lore2, {}, { hybridManaPayments: ['blue', 'blue'] })
    expect(castRes2.ok, castRes2.error).toBe(true)
    game2.drain(['1'])
    expect(dilemmasFacedThisTurn(game2.state, 1)).toBe(1)
  })

  it('29. Lt. Arex, Ever-Adapting: Trample, CDA P/T = distinct land names, ETB draws 3 and puts up to 3 lands from hand tapped', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Plains', 'my-plains')
    game.put(1, 'Island', 'my-island-1')
    game.put(1, 'Island', 'my-island-2')
    putLibraryCard(game, 1, 'Forest', 'lib-forest')
    putLibraryCard(game, 1, 'Mountain', 'lib-mtn')
    putLibraryCard(game, 1, 'Shock', 'lib-shock')

    const arex = game.enter('Lt. Arex, Ever-Adapting', 'arex', 1)
    expect(statsOf(game, arex).keywords).toContain('Trample')
    // Before resolution: 2 distinct land names (Plains, Island) -> 2/2
    expect(statsOf(game, arex).power).toBe(2)
    expect(statsOf(game, arex).toughness).toBe(2)

    // Resolution: draws Forest, Mountain, Shock; chooses Forest and Mountain to put onto battlefield tapped
    game.drain([['lib-forest', 'lib-mtn']])
    expect(game.zone(1, 'handCards')).toContain('lib-shock')
    expect(game.find('lib-forest')?.rotation).toBe(90)
    expect(game.find('lib-mtn')?.rotation).toBe(90)
    // Now 4 distinct land names (Plains, Island, Forest, Mountain) -> 4/4!
    expect(statsOf(game, arex).power).toBe(4)
    expect(statsOf(game, arex).toughness).toBe(4)
  })
})
