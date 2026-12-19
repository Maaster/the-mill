import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { castSpell, playBasicLand } from '../server/rules-engine.mjs'
import { changeLifeTotalForRules, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const SPOILER_NAMES = [
  'Abyssal Lotus',
  'Calmwater Mentor',
  'Goramou the Coral-Taken',
  'Ring of Unity',
  'Salinae, the Ocean Mother',
  'Shimmering Citadel',
  'Tecton, Malignant Ruin',
  'The Noble Serpent',
  'Xeketh, Revenist Faithful',
  'Gargantos, the Endbringer',
  'Hela, Mistress of Darkness // Dark Tutor',
  "Hela's Arcanum",
  'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
  'Penance Stare',
  'Rise from the Nether',
  'Temple of Khonshu',
  'The Darkhold',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Llanowar Elves',
  'Hill Giant',
  'Serra Angel',
  'Walking Corpse',
  'Sol Ring',
  'Counterspell',
  'Divination',
  'Shock',
  'Forest',
  'Island',
  'Swamp',
  'Plains',
  'Mountain',
  'Darksteel Citadel',
  'Mind Rot',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap([...SPOILER_NAMES, ...SUPPORT_NAMES])
})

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

function setMana(game: any, seatId: number, pool: Record<string, number>) {
  const seat = game.seats[seatId - 1]
  seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...pool }
}

function castCard(game: any, seatId: number, card: any, targets: any = {}, choices: any = {}) {
  const def = choices.adventureFaceIndex === 1
    ? getCardAdventureSpellDefinition(card, 1)
    : getCardSpellDefinition(card)
  return castSpell(
    game.seats, game.state, seatId, card.id, def,
    targets, getBattlefieldTriggeredAbilities, choices,
  ) as any
}

function makeThreePlayerGame() {
  const game = familyTable(cards) as any
  game.seats.push({
    id: 3,
    name: 'Seat 3',
    resumeToken: 'seat-3',
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    mainDeck: [],
    deckCount: 0,
    commandZoneCards: [],
    commandZoneCount: 0,
    landsPlayedThisTurn: 0,
  })
  return game
}

describe('Pre-release spoilers: NAU/NAC (9 cards) & MDD/MDC (8 cards)', () => {
  // 1. Abyssal Lotus
  it('Abyssal Lotus: enters tapped, requires descend 8 (8 permanent cards in graveyard), exiles to add 3 mana of one color', () => {
    const game = familyTable(cards) as any
    game.run('Abyssal Lotus')
    const lotus = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Abyssal Lotus')
    expect(lotus).toBeDefined()
    expect(lotus.rotation).toBe(90) // enters tapped

    // Untap; put 7 permanent cards + 2 instants/sorceries in graveyard -> Descend 8 NOT met
    lotus.rotation = 0
    for (let i = 1; i <= 7; i += 1) putGraveyardCard(game, 1, 'Forest', `gy-perm-${i}`)
    putGraveyardCard(game, 1, 'Shock', 'gy-inst-1')
    putGraveyardCard(game, 1, 'Divination', 'gy-sorc-1')
    expect(game.activate(lotus.id, { index: 0, color: 'blue' }).ok).toBe(false)

    // 8th permanent card -> Descend 8 met -> exiles itself and adds 3 blue mana
    putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-perm-8')
    const blueBefore = game.seats[0].manaCounters.blue
    const act = game.activate(lotus.id, { index: 0, color: 'blue' })
    expect(act.ok, act.error).toBe(true)
    game.drain()
    expect(game.seats[0].battlefieldCards.some((c: any) => c.id === lotus.id)).toBe(false)
    expect(game.seats[0].exileCards.some((c: any) => c.id === lotus.id)).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(blueBefore + 3)
  })

  // 2. Calmwater Mentor
  it('Calmwater Mentor: ETB searches for up to two creature cards with power 2 or less into hand and excludes power 3+', () => {
    const game = familyTable(cards) as any
    putLibraryCard(game, 1, 'Grizzly Bears', 'lib-bear') // 2/2
    putLibraryCard(game, 1, 'Llanowar Elves', 'lib-elf') // 1/1
    putLibraryCard(game, 1, 'Hill Giant', 'lib-giant') // 3/3 (ineligible)

    const cast = game.cast('Calmwater Mentor')
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    // Resolve spell -> ETB trigger on stack -> resolve ETB -> prompts "may"
    game.resolve()
    game.resolve()
    expect(game.choice()).toBeDefined()
    game.answer(1, { value: 'yes' })

    // Library search should offer only power <= 2 creatures
    const pending = game.seats[0].pendingLandcycling
    expect(pending).toBeDefined()
    expect(pending.candidateCardIds).toContain('lib-bear')
    expect(pending.candidateCardIds).toContain('lib-elf')
    expect(pending.candidateCardIds).not.toContain('lib-giant')

    // Drain choosing both eligible creatures
    game.drain([['lib-bear', 'lib-elf']])
    expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lib-bear', 'lib-elf']))
    expect(game.zone(1, 'mainDeck')).toContain('lib-giant')
  })

  // 3. Goramou the Coral-Taken
  it('Goramou the Coral-Taken: creates a Blood token on ETB; discarding land(s) exiles one and returns it tapped at next end step', () => {
    const game = familyTable(cards) as any
    game.run('Goramou the Coral-Taken')
    expect(game.tokens(1, 'Blood')).toHaveLength(1)

    // Discarding a nonland card does NOT trigger Goramou
    putGraveyardCard(game, 1, 'Shock', 'gy-shock')
    game.trigger([{ type: 'card-discarded', seatId: 1, cardId: 'gy-shock' }])
    expect(game.state.stack).toHaveLength(0)

    // Discarding two land cards via Mind Rot triggers ONCE (batch) and lets us exile one from graveyard
    putHandCard(game, 1, 'Forest', 'hand-forest-1')
    putHandCard(game, 1, 'Island', 'hand-island-2')
    const rot = game.cast('Mind Rot', { targetSeatId: 1 })
    expect(rot.ok, rot.error).toBe(true)
    game.trigger(rot.events ?? [])
    game.resolve() // prompts first discard
    game.answer(1, { value: 'hand-forest-1' })
    const secondDiscard: any = game.answer(1, { value: 'hand-island-2' })
    game.trigger(secondDiscard.events ?? [])
    expect(game.state.stack).toHaveLength(1) // batch: one trigger for both discarded lands

    game.drain([['hand-forest-1']])
    expect(game.zone(1, 'exileCards')).toContain('hand-forest-1')
    expect(game.zone(1, 'graveyardCards')).toContain('hand-island-2')

    // At the beginning of the next end step, the exiled Forest enters the battlefield tapped
    game.step('postcombatMain', 1)
    game.drain()
    const returnedForest = game.find('hand-forest-1')
    expect(returnedForest).toBeDefined()
    expect(returnedForest.rotation).toBe(90)
  })

  // 4. Ring of Unity
  it('Ring of Unity: grants "{T}: Add {C}{C}." to all artifacts you control (and not opponents\' artifacts)', () => {
    const game = familyTable(cards) as any
    const ring = game.put(1, 'Ring of Unity', 'ring')
    const myRock = game.put(1, 'Darksteel Citadel', 'my-citadel')
    const oppRock = game.put(2, 'Darksteel Citadel', 'opp-citadel')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const cBefore = game.seats[0].manaCounters.colorless
    const r1 = game.activate('ring', { index: 0 })
    expect(r1.ok, r1.error).toBe(true)
    expect(ring.rotation).toBe(90)
    expect(game.seats[0].manaCounters.colorless).toBe(cBefore + 2)

    // Darksteel Citadel has its own {T}: Add {C} (index 0) plus granted {T}: Add {C}{C} (index 1).
    // (Note: familyTable's activate resets manaCounters to 20 before activating, so +2 => 22.)
    const r2 = game.activate('my-citadel', { index: 1 })
    expect(r2.ok, r2.error).toBe(true)
    expect(myRock.rotation).toBe(90)
    expect(game.seats[0].manaCounters.colorless).toBe(22)

    // Opponent does NOT get the granted ability (only index 0 exists, index 1 is refused)
    game.state.prioritySeatId = 2
    game.state.activeSeatId = 2
    expect(game.activate('opp-citadel', { index: 1, seatId: 2 }).ok).toBe(false)
    expect(oppRock.rotation ?? 0).toBe(0)
  })

  // 5. Salinae, the Ocean Mother
  it('Salinae, the Ocean Mother: devotion-to-blue cost reduction and copies artifact or creature spells as 1/1 Fish creatures', () => {
    const game = familyTable(cards) as any
    // Put two permanents with {U}{U} mana costs (devotion to blue = 4 -> Salinae {6}{U}{U} costs {2}{U}{U})
    const perm1 = game.put(1, 'Grizzly Bears', 'dev-1')
    perm1.mana_cost = '{U}{U}'
    const perm2 = game.put(1, 'Llanowar Elves', 'dev-2')
    perm2.mana_cost = '{U}{U}'
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const salinaeCard = putHandCard(game, 1, 'Salinae, the Ocean Mother', 'salinae')
    setMana(game, 1, { colorless: 1, blue: 2 }) // 1 short -> fails
    expect(castCard(game, 1, salinaeCard).ok).toBe(false)
    setMana(game, 1, { colorless: 2, blue: 2 }) // exact {2}{U}{U} -> succeeds
    const castSalinae = castCard(game, 1, salinaeCard)
    expect(castSalinae.ok, castSalinae.error).toBe(true)
    game.trigger(castSalinae.events ?? [])
    game.drain()
    expect(game.find('salinae')).toBeDefined()

    // Cast a creature spell (Hill Giant, 3/3 Giant) -> copied as 1/1 Giant Fish token
    const giantCard = putHandCard(game, 1, 'Hill Giant', 'giant')
    setMana(game, 1, { colorless: 3, red: 1 })
    const castGiant = castCard(game, 1, giantCard)
    expect(castGiant.ok, castGiant.error).toBe(true)
    game.trigger(castGiant.events ?? [])
    game.drain()
    const giantCopy = game.tokens(1, 'Hill Giant')[0]
    expect(giantCopy).toBeDefined()
    expect(game.view(giantCopy).power).toBe(1)
    expect(game.view(giantCopy).toughness).toBe(1)
    expect(game.view(giantCopy).typeLine).toMatch(/Creature/)
    expect(game.view(giantCopy).typeLine).toMatch(/Giant/)
    expect(game.view(giantCopy).typeLine).toMatch(/Fish/)

    // Cast a noncreature artifact spell (Sol Ring) -> copied as 1/1 Artifact Creature — Fish token!
    const solCard = putHandCard(game, 1, 'Sol Ring', 'sol-ring')
    setMana(game, 1, { colorless: 1 })
    const castSol = castCard(game, 1, solCard)
    expect(castSol.ok, castSol.error).toBe(true)
    game.trigger(castSol.events ?? [])
    game.drain()
    const solCopy = game.tokens(1, 'Sol Ring')[0]
    expect(solCopy).toBeDefined()
    expect(game.view(solCopy).power).toBe(1)
    expect(game.view(solCopy).toughness).toBe(1)
    expect(game.view(solCopy).typeLine).toMatch(/Artifact/)
    expect(game.view(solCopy).typeLine).toMatch(/Creature/)
    expect(game.view(solCopy).typeLine).toMatch(/Fish/)

    // Cast a sorcery (Divination) -> does NOT trigger Salinae
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    const divCard = putHandCard(game, 1, 'Divination', 'div')
    setMana(game, 1, { colorless: 2, blue: 1 })
    const castDiv = castCard(game, 1, divCard)
    expect(castDiv.ok, castDiv.error).toBe(true)
    game.trigger(castDiv.events ?? [])
    expect(game.state.stack).toHaveLength(1) // only Divination, no copy trigger
  })

  // 6. Shimmering Citadel
  it('Shimmering Citadel: enters tapped, adds {W}/{U}, and Exhaust draws 2, gains 1 life, adds depletion counter once only', () => {
    const game = familyTable(cards) as any
    putLibraryCard(game, 1, 'Plains', 'lib-1')
    putLibraryCard(game, 1, 'Island', 'lib-2')
    const citadelCard = putHandCard(game, 1, 'Shimmering Citadel', 'citadel')
    citadelCard.landRulesDefinition = getCardLandRulesDefinition(citadelCard)
    const played: any = playBasicLand(game.seats, game.state, 1, 'citadel')
    expect(played.ok, played.error).toBe(true)
    const citadel = game.find('citadel')
    expect(citadel).toBeDefined()
    expect(citadel.rotation).toBe(90)
    expect(getCardLandRulesDefinition(citadel)?.manaProductions).toEqual([['W'], ['U']])

    // Untap and activate Exhaust once
    citadel.rotation = 0
    const handBefore = game.seats[0].handCards.length
    const lifeBefore = game.seats[0].lifeTotal
    game.act('citadel', { index: 0 })
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 1)
    expect(citadel.depletionCounters ?? citadel.counters?.depletion).toBe(1)

    // Second activation refused even after untapping
    citadel.rotation = 0
    expect(game.activate('citadel', { index: 0 }).ok).toBe(false)
  })

  // 7. Tecton, Malignant Ruin
  it('Tecton, Malignant Ruin: fathomless descent reduces cost per permanent card in graveyard; draws when sacrificing another permanent only', () => {
    const game = familyTable(cards) as any
    for (let i = 1; i <= 4; i += 1) putGraveyardCard(game, 1, 'Swamp', `gy-perm-${i}`)
    putGraveyardCard(game, 1, 'Shock', 'gy-inst-1')
    putGraveyardCard(game, 1, 'Divination', 'gy-sorc-1')

    // {6}{B}{B} reduced by 4 permanents = {2}{B}{B}
    const tectonCard = putHandCard(game, 1, 'Tecton, Malignant Ruin', 'tecton')
    setMana(game, 1, { colorless: 1, black: 2 }) // 1 generic short -> fails
    expect(castCard(game, 1, tectonCard).ok).toBe(false)
    setMana(game, 1, { colorless: 2, black: 2 }) // exact {2}{B}{B} -> succeeds
    const castTecton = castCard(game, 1, tectonCard)
    expect(castTecton.ok, castTecton.error).toBe(true)
    game.trigger(castTecton.events ?? [])
    game.drain()

    // Sacrifice another permanent -> draws a card
    putLibraryCard(game, 1, 'Swamp', 'lib-draw-1')
    putLibraryCard(game, 1, 'Swamp', 'lib-draw-2')
    game.put(1, 'Grizzly Bears', 'sac-bear')
    const handBefore = game.seats[0].handCards.length
    const sac1: any = sacrificePermanentForRules(game.seats, game.state, 'sac-bear')
    expect(sac1?.event).toBeDefined()
    game.trigger([sac1.event])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)

    // Sacrificing Tecton itself does NOT trigger draw ("another permanent")
    const sac2: any = sacrificePermanentForRules(game.seats, game.state, 'tecton')
    expect(sac2?.event).toBeDefined()
    game.trigger([sac2.event])
    game.drain()
    expect(game.seats[0].handCards.length).toBe(handBefore + 1)
  })

  // 8. The Noble Serpent
  it('The Noble Serpent: mills 4 on your first upkeep from command zone (not second), and returns target sea monster on end step', () => {
    const game = familyTable(cards) as any
    const serpentCmd = { ...structuredClone(cards.get('The Noble Serpent')), id: 'noble-cmd', ownerSeatId: 1 }
    game.seats[0].commanderCard = serpentCmd
    game.seats[0].commandZoneCards = [serpentCmd]
    game.seats[0].commandZoneCount = 1
    for (let i = 1; i <= 8; i += 1) putLibraryCard(game, 1, 'Island', `lib-${i}`)

    // First upkeep (turnsTaken = 1) -> mills 4
    game.state.turnsTakenBySeatId = { 1: 1, 2: 0 }
    game.step('untap', 1)
    game.drain()
    expect(game.seats[0].graveyardCards.length).toBe(4)

    // Second turn upkeep (turnsTaken = 2) -> does NOT trigger again
    game.state.turnsTakenBySeatId = { 1: 2, 2: 1 }
    game.state.turnNumber = 3
    game.state.stepCountsThisTurn = {}
    game.step('untap', 1)
    game.drain()
    expect(game.seats[0].graveyardCards.length).toBe(4)

    // On battlefield: end step returns target sea monster (Kraken), NOT non-sea-monster (Bear)
    game.put(1, 'The Noble Serpent', 'noble-bf')
    putGraveyardCard(game, 1, 'Tecton, Malignant Ruin', 'gy-kraken') // Elemental Kraken
    putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-bear')
    game.step('postcombatMain', 1)
    expect(game.choice()).toBeDefined()
    expect(game.offered()).toContain('gy-kraken')
    expect(game.offered()).not.toContain('gy-bear')
    game.drain(['gy-kraken'])
    expect(game.find('gy-kraken')).toBeDefined()
  })

  // 9. Xeketh, Revenist Faithful
  it('Xeketh, Revenist Faithful: grants emerge (equal to mana cost) to sea monsters and draws 2 discard 1 when a creature emerges', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Xeketh, Revenist Faithful', 'xeketh')
    game.put(1, 'Hill Giant', 'sac-giant') // MV 4
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Client summary exposes granted emergeCost for a sea monster in hand, NOT for a non-sea-monster
    const krakenHand = putHandCard(game, 1, 'Tecton, Malignant Ruin', 'hand-kraken') // {6}{B}{B}
    const bearHand = putHandCard(game, 1, 'Grizzly Bears', 'hand-bear')
    const krakenSummary = getZoneSpellSummary(krakenHand, game.seats, game.state, game.seats[0], 'hand')
    const bearSummary = getZoneSpellSummary(bearHand, game.seats, game.state, game.seats[0], 'hand')
    expect(krakenSummary?.emergeCost).toEqual({ generic: 6, black: 2 })
    expect(bearSummary?.emergeCost).toBeUndefined()

    // Cast Tecton via granted emerge sacrificing Hill Giant (MV 4 -> pays {2}{B}{B})
    putLibraryCard(game, 1, 'Island', 'lib-1')
    putLibraryCard(game, 1, 'Swamp', 'lib-2')
    setMana(game, 1, { colorless: 2, black: 2 })
    const emergedCast = castCard(game, 1, krakenHand, {}, { emergeSacrificeCardId: 'sac-giant' })
    expect(emergedCast.ok, emergedCast.error).toBe(true)
    game.trigger(emergedCast.events ?? [])
    game.drain(['hand-bear'])

    // Tecton entered via emerge -> Xeketh triggered -> drew 2, discarded hand-bear
    expect(game.find('hand-kraken')).toBeDefined()
    expect(game.zone(1, 'graveyardCards')).toContain('hand-bear')
    expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lib-1', 'lib-2']))

    // Casting a sea monster normally (NOT emerged) does NOT trigger Xeketh
    const whaleHand = putHandCard(game, 1, 'Salinae, the Ocean Mother', 'hand-whale')
    setMana(game, 1, { colorless: 6, blue: 2 })
    const normalCast = castCard(game, 1, whaleHand)
    expect(normalCast.ok, normalCast.error).toBe(true)
    game.trigger(normalCast.events ?? [])
    game.drain()
    expect(game.choice()).toBeFalsy()
  })

  // 10. Gargantos, the Endbringer
  it('Gargantos, the Endbringer: enters with 3 +1/+1 counters, doubles them on upkeep, and splashes combat damage to each other opponent', () => {
    const game = makeThreePlayerGame()
    game.run('Gargantos, the Endbringer')
    const gargantos = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Gargantos, the Endbringer')
    expect(gargantos).toBeDefined()
    expect(gargantos.plusOneCounters).toBe(3)
    expect(game.view(gargantos).power).toBe(3)
    expect(game.view(gargantos).keywords).toContain('Deathtouch')

    // Upkeep doubles counters: 3 -> 6
    game.step('untap', 1)
    game.drain()
    expect(gargantos.plusOneCounters).toBe(6)
    expect(game.view(gargantos).power).toBe(6)

    // Combat damage of 6 to seat 2 deals 6 to seat 3 (and 0 to seat 1, no extra to seat 2)
    const seat1Before = game.seats[0].lifeTotal
    const seat2Before = game.seats[1].lifeTotal
    const seat3Before = game.seats[2].lifeTotal
    // Advance to next turn so Gargantos does not have summoning sickness
    game.state.turnNumber += 1
    gargantos.enteredBattlefieldTurnNumber = 0
    gargantos.controlledSinceTurnNumber = 0
    delete gargantos.summoningSick
    game.attack(gargantos.id)
    game.dealCombatDamage()
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(seat1Before)
    expect(game.seats[1].lifeTotal).toBe(seat2Before - 6)
    expect(game.seats[2].lifeTotal).toBe(seat3Before - 6)
  })

  // 11. Hela, Mistress of Darkness // Dark Tutor
  it('Hela, Mistress of Darkness // Dark Tutor: once-per-turn life-loss Zombies on your turn; Vengeance casts only from graveyard and exiles', () => {
    const game = familyTable(cards) as any
    const helaHand = putHandCard(game, 1, 'Hela, Mistress of Darkness // Dark Tutor', 'hela')

    // Client summary exposes vengeanceCost and marks spellFaces[1] as vengeance
    const summary = getZoneSpellSummary(helaHand, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.vengeanceCost).toEqual({ generic: 1, black: 2 })
    expect(summary?.spellFaces?.[1]?.vengeance).toBe(true)

    // Casting Vengeance face from hand is REFUSED
    setMana(game, 1, { colorless: 1, black: 2 })
    expect(castCard(game, 1, helaHand, {}, { adventureFaceIndex: 1 }).ok).toBe(false)

    // Cast Hela front face
    setMana(game, 1, { colorless: 4, black: 2 })
    const castHela = castCard(game, 1, helaHand)
    expect(castHela.ok, castHela.error).toBe(true)
    game.trigger(castHela.events ?? [])
    game.drain()

    // Life loss during YOUR turn: decline first -> offered again on second -> accept creates 2 tapped Zombies -> third does NOT create more
    const lossEvents1: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 2, -1, lossEvents1)
    game.trigger(lossEvents1)
    game.drain(['no'])
    expect(game.tokens(1, 'Zombie')).toHaveLength(0)

    const lossEvents2: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 1, -2, lossEvents2) // controller losing life also triggers ("a player")
    game.trigger(lossEvents2)
    game.drain(['yes'])
    const zombies = game.tokens(1, 'Zombie')
    expect(zombies).toHaveLength(2)
    expect(zombies.every((z: any) => z.rotation === 90)).toBe(true)

    // Third life loss same turn: already did it once this turn
    const lossEvents3: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 2, -3, lossEvents3)
    game.trigger(lossEvents3)
    game.drain()
    expect(game.tokens(1, 'Zombie')).toHaveLength(2)

    // Opponent's turn life loss does NOT trigger Hela
    game.state.activeSeatId = 2
    game.state.turnNumber += 1
    const lossEventsOpp: any[] = []
    changeLifeTotalForRules(game.seats, game.state, 2, -2, lossEventsOpp)
    game.trigger(lossEventsOpp)
    game.drain()
    expect(game.tokens(1, 'Zombie')).toHaveLength(2)

    // Cast Dark Tutor (Vengeance) from graveyard -> tutor to hand (test 1) and tutor to graveyard (test 2), lose 3 life, exile card
    game.state.activeSeatId = 1
    game.state.prioritySeatId = 1
    game.state.step = 'precombatMain'
    const helaGy1 = putGraveyardCard(game, 1, 'Hela, Mistress of Darkness // Dark Tutor', 'hela-gy-1')
    putLibraryCard(game, 1, 'Sol Ring', 'lib-ring')
    putLibraryCard(game, 1, 'Swamp', 'lib-swamp')
    const lifeBeforeTutor = game.seats[0].lifeTotal
    setMana(game, 1, { colorless: 1, black: 2 })
    const castV1 = castCard(game, 1, helaGy1, {}, { adventureFaceIndex: 1, sourceZone: 'aftermath' })
    expect(castV1.ok, castV1.error).toBe(true)
    game.trigger(castV1.events ?? [])
    game.drain([['lib-ring'], 'hand'])
    expect(game.zone(1, 'handCards')).toContain('lib-ring')
    expect(game.seats[0].lifeTotal).toBe(lifeBeforeTutor - 3)
    const exiledHela = game.seats[0].exileCards.find((c: any) => c.id === 'hela-gy-1')
    expect(exiledHela).toBeDefined()
    expect(exiledHela.landImpulsePermission).toBeUndefined() // plain exile, NOT adventure permission

    // Second Vengeance cast via sourceZone='graveyard' putting tutored card into graveyard
    const helaGy2 = putGraveyardCard(game, 1, 'Hela, Mistress of Darkness // Dark Tutor', 'hela-gy-2')
    setMana(game, 1, { colorless: 1, black: 2 })
    const castV2 = castCard(game, 1, helaGy2, {}, { adventureFaceIndex: 1, sourceZone: 'graveyard' })
    expect(castV2.ok, castV2.error).toBe(true)
    game.trigger(castV2.events ?? [])
    game.drain([['lib-swamp'], 'graveyard'])
    expect(game.zone(1, 'graveyardCards')).toContain('lib-swamp')
    expect(game.zone(1, 'exileCards')).toContain('hela-gy-2')
  })

  // 12. Hela's Arcanum
  it("Hela's Arcanum: pawprint budget up to 5 {P}, repeatable targeted modes, dies-return-tapped, and non-Zombie power <= 3 wipe", () => {
    const game = familyTable(cards) as any
    const bear = game.put(1, 'Grizzly Bears', 'bear') // 2/2 non-Zombie
    game.put(1, 'Llanowar Elves', 'elf') // 1/1 non-Zombie
    game.put(2, 'Walking Corpse', 'zombie') // 2/2 Zombie
    game.put(2, 'Serra Angel', 'angel') // 4/4 non-Zombie

    // Over budget (3 + 3 = 6 > 5) rejected
    const arcOver = putHandCard(game, 1, "Hela's Arcanum", 'arc-over')
    setMana(game, 1, { colorless: 3, black: 2 })
    expect(castCard(game, 1, arcOver, {}, { modeIndexes: [2, 2] }).ok).toBe(false)

    // Choose Mode 0 twice on bear (2 {P}) + Mode 1 once on elf (2 {P}) = 4 {P}
    const cast1 = castCard(
      game, 1, arcOver, {},
      {
        modeIndexes: [0, 0, 1],
        modeTargets: {
          0: [{ targetCardId: 'bear' }, { targetCardId: 'bear' }],
          1: { targetCardId: 'elf' },
        },
      },
    )
    expect(cast1.ok, cast1.error).toBe(true)
    game.trigger(cast1.events ?? [])
    game.drain()
    expect(game.view(bear).power).toBe(4) // 2 + 1 + 1
    expect(game.view(bear).keywords).toContain('Deathtouch')

    // Cast Mode 2 ({P}{P}{P} = 3 {P}): destroys elf (power 1, non-Zombie), spares bear (now power 4), zombie (Zombie), angel (power 4)
    // And elf returns to battlefield tapped because of Mode 1's dies trigger!
    const arcWipe = putHandCard(game, 1, "Hela's Arcanum", 'arc-wipe')
    setMana(game, 1, { colorless: 3, black: 2 })
    const cast2 = castCard(game, 1, arcWipe, {}, { modeIndexes: [2] })
    expect(cast2.ok, cast2.error).toBe(true)
    game.trigger(cast2.events ?? [])
    game.drain()
    expect(game.find('bear')).toBeDefined()
    expect(game.find('zombie')).toBeDefined()
    expect(game.find('angel')).toBeDefined()
    const returnedElf = game.find('elf')
    expect(returnedElf).toBeDefined()
    expect(returnedElf.rotation).toBe(90)
  })

  // 13. Magik, Illyana Rasputin // Darkchild, Demon Uncaged
  it('Magik // Darkchild: front upkeep impulse exiles 1 & transforms after 2 sacrifices; back casts directly as MDFC, exiles until nonland, and pays 4 life for indestructible + tap', () => {
    const game = familyTable(cards) as any
    const magikHand = putHandCard(game, 1, 'Magik, Illyana Rasputin // Darkchild, Demon Uncaged', 'magik')

    // Transforming MDFC (CR 712.3): client summary exposes modalBackFace
    const summary = getZoneSpellSummary(magikHand, game.seats, game.state, game.seats[0], 'hand')
    expect(summary?.modalBackFace?.name).toBe('Darkchild, Demon Uncaged')

    // Cast front face for {1}{B}{R}
    setMana(game, 1, { colorless: 1, black: 1, red: 1 })
    const castMagik = castCard(game, 1, magikHand)
    expect(castMagik.ok, castMagik.error).toBe(true)
    game.trigger(castMagik.events ?? [])
    game.drain()
    const magik = game.find('magik')
    expect(magik).toBeDefined()
    expect(game.view(magik).power).toBe(3)

    // Front upkeep exiles top card of library with play-this-turn permission
    putLibraryCard(game, 1, 'Shock', 'lib-top-shock')
    game.step('untap', 1)
    game.drain()
    const exiledTop = game.seats[0].exileCards.find((c: any) => c.id === 'lib-top-shock')
    expect(exiledTop).toBeDefined()
    expect(exiledTop.landImpulsePermission?.kind).toBe('play')

    // End step with only 1 sacrificed permanent -> does NOT trigger transform
    game.put(1, 'Grizzly Bears', 'sac-1')
    const s1: any = sacrificePermanentForRules(game.seats, game.state, 'sac-1')
    expect(s1?.event).toBeDefined()
    game.trigger([s1.event])
    game.step('postcombatMain', 1)
    game.drain()
    expect(magik.isTransformed).not.toBe(true)

    // Sacrifice a second permanent same turn -> end step triggers and transforms Magik into Darkchild (4/4)
    game.put(1, 'Llanowar Elves', 'sac-2')
    const s2: any = sacrificePermanentForRules(game.seats, game.state, 'sac-2')
    expect(s2?.event).toBeDefined()
    game.trigger([s2.event])
    game.step('postcombatMain', 1)
    game.drain(['yes'])
    expect(magik.isTransformed).toBe(true)
    expect(game.view(magik).power).toBe(4)
    expect(game.view(magik).toughness).toBe(4)

    // Back upkeep: exiles lands until a nonland card, and grants play-this-turn to ALL of them
    putLibraryCard(game, 1, 'Sol Ring', 'lib-dc-ring') // bottom of the 3
    putLibraryCard(game, 1, 'Mountain', 'lib-dc-land-2')
    putLibraryCard(game, 1, 'Swamp', 'lib-dc-land-1') // top
    game.step('untap', 1)
    game.drain()
    for (const id of ['lib-dc-land-1', 'lib-dc-land-2', 'lib-dc-ring']) {
      const ex = game.seats[0].exileCards.find((c: any) => c.id === id)
      expect(ex).toBeDefined()
      expect(ex.landImpulsePermission?.kind).toBe('play')
    }

    // Back activated ability: Pay 4 life -> indestructible until EOT + tap Darkchild
    const lifeBefore = game.seats[0].lifeTotal
    game.act('magik', { index: 0 })
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 4)
    expect(game.view(magik).keywords).toContain('Indestructible')
    expect(magik.rotation).toBe(90)

    // Also verify casting Darkchild directly from hand as modal back face for {3}{B}{R}
    const game2 = familyTable(cards) as any
    const dcHand = putHandCard(game2, 1, 'Magik, Illyana Rasputin // Darkchild, Demon Uncaged', 'dc-direct')
    setMana(game2, 1, { colorless: 3, black: 1, red: 1 })
    const castBack = castCard(game2, 1, dcHand, {}, { modalBackFace: true })
    expect(castBack.ok, castBack.error).toBe(true)
    game2.trigger(castBack.events ?? [])
    game2.drain()
    const dc = game2.find('dc-direct')
    expect(dc.isTransformed).toBe(true)
    expect(game2.view(dc).power).toBe(4)
  })

  // 14. Penance Stare
  it('Penance Stare: destroys target attacking creature with mana value 3 or less; refuses non-attacking or MV 4+', () => {
    const game = familyTable(cards) as any
    const bear = game.put(2, 'Grizzly Bears', 'opp-bear') // MV 2
    const giant = game.put(2, 'Hill Giant', 'opp-giant') // MV 4
    const stareCard = putHandCard(game, 1, 'Penance Stare', 'stare')
    setMana(game, 1, { white: 1 })

    // Not attacking -> refused
    expect(castCard(game, 1, stareCard, { targetCardId: 'opp-bear' }).ok).toBe(false)

    // Mark both as attacking -> giant (MV 4) refused, bear (MV 2) destroyed
    bear.enteredBattlefieldTurnNumber = 0
    giant.enteredBattlefieldTurnNumber = 0
    game.attackAs(2, 'opp-bear', 'opp-giant')
    game.state.prioritySeatId = 1
    setMana(game, 1, { white: 1 })
    expect(castCard(game, 1, stareCard, { targetCardId: 'opp-giant' }).ok).toBe(false)
    const castStare = castCard(game, 1, stareCard, { targetCardId: 'opp-bear' })
    expect(castStare.ok, castStare.error).toBe(true)
    game.trigger(castStare.events ?? [])
    game.drain()
    expect(game.find('opp-bear')).toBeUndefined()
    expect(game.zone(2, 'graveyardCards')).toContain('opp-bear')
  })

  // 15. Rise from the Nether
  it('Rise from the Nether: creates 3/1 black Mindless-One tokens equal to noncreature, nonland cards in your graveyard', () => {
    const game = familyTable(cards) as any
    putGraveyardCard(game, 1, 'Shock', 'gy-1') // Instant -> counts
    putGraveyardCard(game, 1, 'Divination', 'gy-2') // Sorcery -> counts
    putGraveyardCard(game, 1, 'Sol Ring', 'gy-3') // Artifact -> counts
    putGraveyardCard(game, 1, 'Grizzly Bears', 'gy-4') // Creature -> does NOT count
    putGraveyardCard(game, 1, 'Mountain', 'gy-5') // Land -> does NOT count
    putGraveyardCard(game, 2, 'Shock', 'opp-gy-1') // Opponent's -> does NOT count

    game.run('Rise from the Nether')
    const tokens = game.tokens(1, 'Mindless-One')
    expect(tokens).toHaveLength(3)
    expect(game.view(tokens[0]).power).toBe(3)
    expect(game.view(tokens[0]).toughness).toBe(1)
    expect(game.view(tokens[0]).colors).toEqual(['B'])
    expect(game.view(tokens[0]).typeLine).toContain('Mindless-One')
  })

  // 16. Temple of Khonshu
  it('Temple of Khonshu: enters tapped unless you control a Dimension and produces {W} or {B}', () => {
    const game = familyTable(cards) as any
    const t1Card = putHandCard(game, 1, 'Temple of Khonshu', 'temple-1')
    t1Card.landRulesDefinition = getCardLandRulesDefinition(t1Card)
    const p1: any = playBasicLand(game.seats, game.state, 1, 'temple-1')
    expect(p1.ok, p1.error).toBe(true)
    const t1 = game.find('temple-1')
    expect(t1.rotation).toBe(90) // tapped without Dimension
    expect(getCardLandRulesDefinition(t1)?.manaProductions).toEqual([['W'], ['B']])

    // Control a permanent with subtype Dimension -> enters untapped (fresh game/turn)
    const game2 = familyTable(cards) as any
    const dim = game2.put(1, 'Plains', 'dim-perm')
    dim.type_line = 'Land — Dimension'
    const t2Card = putHandCard(game2, 1, 'Temple of Khonshu', 'temple-2')
    t2Card.landRulesDefinition = getCardLandRulesDefinition(t2Card)
    const p2: any = playBasicLand(game2.seats, game2.state, 1, 'temple-2')
    expect(p2.ok, p2.error).toBe(true)
    const t2 = game2.find('temple-2')
    expect(t2.rotation ?? 0).toBe(0) // untapped!
  })

  // 17. The Darkhold
  it('The Darkhold: {T} adds sin counter, draws per sin counter, loses life equal to hand size; {6}{B}{B}, {T} sets all life totals to lowest at sorcery speed', () => {
    const game = makeThreePlayerGame()
    const darkhold = game.put(1, 'The Darkhold', 'darkhold')
    for (let i = 1; i <= 5; i += 1) putLibraryCard(game, 1, 'Swamp', `lib-${i}`)

    // First {T}: 1 sin counter -> draw 1 (hand=1) -> lose 1 life (20 -> 19)
    const startLife = game.seats[0].lifeTotal
    game.act('darkhold', { index: 0 })
    expect(darkhold.counters?.sin ?? darkhold.sinCounters).toBe(1)
    expect(game.seats[0].handCards.length).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(startLife - 1)

    // Second {T}: 2 sin counters -> draw 2 (hand=3) -> lose 3 life
    darkhold.rotation = 0
    game.act('darkhold', { index: 0 })
    expect(darkhold.counters?.sin ?? darkhold.sinCounters).toBe(2)
    expect(game.seats[0].handCards.length).toBe(3)
    expect(game.seats[0].lifeTotal).toBe(startLife - 4)

    // Second ability: sorcery-speed only -> refused on opponent's turn
    darkhold.rotation = 0
    game.seats[0].lifeTotal = 30
    game.seats[1].lifeTotal = 12
    game.seats[2].lifeTotal = 25
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    expect(game.activate('darkhold', { index: 1 }).ok).toBe(false)

    // On your main phase with empty stack -> sets all players to 12
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    game.act('darkhold', { index: 1 })
    expect(game.seats[0].lifeTotal).toBe(12)
    expect(game.seats[1].lifeTotal).toBe(12)
    expect(game.seats[2].lifeTotal).toBe(12)
  })
})
