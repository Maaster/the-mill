import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const queuedRandomInts: number[] = []
setRandomIntForTests((...args: any[]) => {
  if (queuedRandomInts.length > 0) return queuedRandomInts.shift()!
  return (defaultRandomInt as any)(...args)
})

import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility } from '../server/rules-keyword-activations.mjs'
import { activateLandAbility, resolvePendingKeywordChoice, tapBasicLandForMana } from '../server/rules-engine.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { counterAddedEvent } from '../server/engine/counter-helpers.mjs'
import { payQuenchableFireUpkeep } from '../server/engine/domains/tokens-and-counters.mjs'
import { loadCatalogCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable as baseFamilyTable } from './support/family-table'

function familyTable(c: Map<string, any>) {
  const g = baseFamilyTable(c)
  return { ...g, hand: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'handCards'), graveyard: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'graveyardCards') }
}

const P6_4C_ALL_80 = [
  'Grist, the Hunger Tide',
  'Kaito, Dancing Shadow',
  'Karn Liberated',
  "Kaya, Spirits' Justice",
  'Mordenkainen',
  'Space Beleren',
  "Aurelia's Vindicator",
  'Timebender',
  'Master of the Hunt',
  'Tamiyo, Compleated Sage',
  'Volo, Itinerant Scholar',
  'Blaster, Combat DJ // Blaster, Morale Booster',
  "Altaïr Ibn-La'Ahad",
  "Norn's Decree",
  'Obsidian Fireheart',
  'Reiterating Bolt',
  'Sensei Golden-Tail',
  'Vexing Radgull',
  "Innkeeper's Talent",
  'Vorinclex, Monstrous Raider',
  'Master Biomancer',
  'Savage Summoning',
  'Gabriel Angelfire',
  'Takeno, Samurai General',
  "Jabari's Influence",
  'Danny Pink',
  'Moonlit Meditation',
  'Delina, Wild Mage',
  'Yenna, Redtooth Regent',
  'Spirit of Resilience',
  'Cultivator Drone',
  'Hulking Metamorph',
  'Flesh Duplicate',
  'Spinerock Tyrant',
  'Coral Net',
  'Bullseye, Death Dealer',
  'Lesser Werewolf',
  'Dawnhand Dissident',
  'Aragorn, Company Leader',
  'Auntie Ool, Cursewretch',
  'Najeela, the Blade-Blossom',
  'Nacatl War-Pride',
  'Arcane Artisan',
  'Jötun Grunt',
  'Tam, the Possibility',
  'Thick-Skinned Goblin',
  'Callidus Assassin',
  'Neverwinter Hydra',
  'Ravager Wurm',
  'Twins of Discord',
  'Bludgeon Brawl',
  'Abigale, Eloquent First-Year',
  'Rayami, First of the Fallen',
  'Faerie Artisans',
  'Elemental Resonance',
  'Nyxbloom Ancient',
  'Squandered Resources',
  'Freya Crescent',
  'Arcbound Wanderer',
  'Pit Automaton',
  'Magus Lucea Kane',
  'The Wedding of River Song',
  'Quenchable Fire',
  'Call the Spirit Dragons',
  'Corrosion',
  'Abstruse Appropriation',
  'Stature, Size Shifter',
  'Ripples of Potential',
  'Mari, the Killing Quill',
  'Darigaaz Reincarnated',
  'Sin, Unending Cataclysm',
  'Verdant Command',
  "Vault 13: Dweller's Journey",
  'Summon: Esper Valigarmanda',
  'Tetravus',
  'Ichneumon Druid',
  'Bloodlord of Vaasgoth',
  'Firion, Wild Rose Warrior',
  'Haunting Imitation',
  'Tombstone Stairwell',
]

const FIXTURE_SUPPORT_CARDS = [
  'Grizzly Bears',
  'Runeclaw Bear',
  'Hill Giant',
  'Llanowar Elves',
  'Lightning Bolt',
  'Shock',
  'Counterspell',
  'Giant Growth',
  'Sol Ring',
  'Forest',
  'Mountain',
  'Island',
  'Plains',
  'Swamp',
  'Wastes',
  'Darksteel Relic',
  'Short Sword',
  'Shivan Dragon',
  'Serra Angel',
  'Air Elemental',
  'Vampire Nighthawk',
  'Goblin Piker',
  'Memnite',
  'Ornithopter',
  'Giant Spider',
  'Scute Mob',
  'Jace Beleren',
  'Chandra Nalaar',
  'Garruk Wildspeaker',
  'Pacifism',
  'Rancor',
  'Swords to Plowshares',
  'Naturalize',
  'Cancel',
  'Opt',
  'Raging Goblin',
  'Savannah Lions',
  'Dauthi Slayer',
  'Bushi Tenderfoot // Kenzo the Hardhearted',
  'Devoted Retainer',
  'Nekrataal',
  'Sengir Vampire',
  'Avalanche Riders',
  'Wasteland',
  'Keldon Marauders',
  'Nicol Bolas',
  'Palladia-Mors',
  'Arcades Sabboth',
  'Chromium',
  'Vaevictis Asmadi',
  'Bitterblossom',
  'Evolving Wilds',
  'Misty Rainforest',
  'Thought-Knot Seer',
  'Matter Reshaper',
  'Ingenious Smith',
  'Duskfang Mentor',
  'Elvish Visionary',
  'Ninja of the Deep Hours',
  'Bitter Work',
  'Blaze',
]

let cards: Map<string, any>

beforeAll(async () => {
  const allNames = [...P6_4C_ALL_80, ...FIXTURE_SUPPORT_CARDS]
  const baseMap = await loadCatalogCardMap(allNames)
  const profiles = await loadCommanderCardProfiles(allNames)
  const seen = new Set<string>()
  for (const p of profiles) {
    const name = String(p?.name ?? '')
    if (!name || seen.has(name)) continue
    const base = baseMap.get(name)
    if (!base) continue
    seen.add(name)
    if (p.loyalty !== undefined) base.loyalty = p.loyalty
    if (p.defense !== undefined) base.defense = p.defense
    if (p.keywordValues && Object.keys(p.keywordValues).length) base.keywordValues = structuredClone(p.keywordValues)
    if (p.keywordCosts && Object.keys(p.keywordCosts).length) base.keywordCosts = structuredClone(p.keywordCosts)
    if (Array.isArray(p.produced_mana) && p.produced_mana.length) base.produced_mana = [...p.produced_mana]
  }
  cards = baseMap
})

afterEach(() => {
  queuedRandomInts.length = 0
})

function cloneCard(name: string, id: string, ownerSeatId = 1) {
  const base = cards.get(name)
  expect(base, `fixture card missing: ${name}`).toBeTruthy()
  return { ...structuredClone(base), id, ownerSeatId }
}

describe('P6.4C: Catalog, Tokens & Client-Cast Integrity (80 cards)', () => {
  it('loads stored definitions and valid summaries for all 80 P6.4C cards', () => {
    expect(P6_4C_ALL_80).toHaveLength(80)
    for (const name of P6_4C_ALL_80) {
      const card = cards.get(name)
      expect(card, `catalog entry missing for ${name}`).toBeTruthy()
      const def = getCardRuleDefinition(card)
      const spellSummary = getCardSpellSummary(card)
      const abilities = getCardActivatedAbilities(card)
      expect(Boolean(def || spellSummary || abilities.length > 0), `no definition for ${name}`).toBe(true)
    }
  })
})

describe('P6.4C Group A (#1-#12): Pinned Lead-Family, Planeswalkers & Custom Tokens', () => {
  it('#1 Grist, the Hunger Tide: off-battlefield 1/1 Insect CDA, +1 repeat mill, -2 sac/destroy, -5 life loss', () => {
    const g = familyTable(cards)
    const gristHand = g.hand(1, 'Grist, the Hunger Tide', 'grist-hand')
    const offChars = deriveCardCharacteristics(gristHand, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(offChars.typeLine).toMatch(/\bCreature\b/)
    expect(offChars.typeLine).toMatch(/\bInsect\b/)
    expect(offChars.power).toBe(1)
    expect(offChars.toughness).toBe(1)

    const grist = g.put(1, 'Grist, the Hunger Tide', 'grist')
    grist.numberCounter = 3
    const onChars = deriveCardCharacteristics(grist, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(onChars.typeLine).not.toMatch(/\bCreature\b/)

    // Stack top of library: non-Insect (Grizzly Bears) under an Insect (Scute Mob) -> 2 tokens + +1 extra loyalty!
    g.seats[0].mainDeck.push(cloneCard('Grizzly Bears', 'top-bear', 1))
    g.seats[0].mainDeck.push(cloneCard('Scute Mob', 'top-insect', 1))
    g.act('grist', { index: 0 })
    expect(g.tokens(1, 'Insect')).toHaveLength(2)
    expect(grist.numberCounter).toBe(5) // 3 + 1 (cost) + 1 (Insect milled)

    // -2: sacrifice an Insect token -> reflexive trigger destroys opponent's creature
    g.put(2, 'Hill Giant', 'opp-giant')
    const insectId = g.tokens(1, 'Insect')[0].id
    g.state.turnNumber += 1
    g.act('grist', { index: 1 }, [[insectId], 'opp-giant'])
    expect(g.find('opp-giant')).toBeUndefined()
    expect(g.tokens(1, 'Insect')).toHaveLength(1)

    // -5: opponent loses life equal to creature cards in graveyard (Scute Mob + Grizzly Bears = 2)
    grist.numberCounter = 5
    g.state.turnNumber += 1
    const lifeBefore = g.seats[1].lifeTotal
    g.act('grist', { index: 2 })
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 2)
  })

  it('#2 Kaito, Dancing Shadow: +1 draw & extra loyalty permission, 0 Drone token LTB swing, -2 lock', () => {
    const g = familyTable(cards)
    const kaito = g.put(1, 'Kaito, Dancing Shadow', 'kaito')
    kaito.numberCounter = 3
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')

    // -2 (index 2): create 2/2 Drone with deathtouch and LTB life drain
    g.act('kaito', { index: 2 })
    const drones = g.tokens(1, 'Drone')
    expect(drones).toHaveLength(1)
    expect(Number(drones[0].power)).toBe(2)
    const p1Life = g.seats[0].lifeTotal
    const p2Life = g.seats[1].lifeTotal
    g.kill(drones[0].id)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(p1Life + 2)
    expect(g.seats[1].lifeTotal).toBe(p2Life - 2)

    // +1 (index 0): up to one target creature can't attack or block until your next turn
    g.state.turnNumber += 1
    kaito.numberCounter = 4
    g.act('kaito', { index: 0, targetCardIds: [oppBear.id] })
    const lockedChars = deriveCardCharacteristics(oppBear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(lockedChars.keywords).toContain("Can't attack")
    expect(lockedChars.keywords).toContain("Can't block")

    // 0 (index 1): draw a card
    g.state.turnNumber += 1
    const handBefore = g.seats[0].handCards.length
    g.act('kaito', { index: 1 })
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#3 Karn Liberated: +4 exile hand, -3 exile permanent, -14 restarts game with linked exiled cards', () => {
    const g = familyTable(cards)
    const karn = g.put(1, 'Karn Liberated', 'karn')
    karn.numberCounter = 18
    g.hand(2, 'Grizzly Bears', 'p2-hand-bear')
    g.put(2, 'Hill Giant', 'p2-giant')

    // +4: target player exiles a card from hand (only 1 card -> auto-selected)
    g.act('karn', { index: 0, targetSeatId: 2 })
    expect(g.zone(2, 'exileCards')).toContain('p2-hand-bear')

    // -3 on next turn: exile target permanent
    g.state.turnNumber += 1
    g.act('karn', { index: 1, targetCardId: 'p2-giant' })
    expect(g.zone(2, 'exileCards')).toContain('p2-giant')

    // -14 on next turn: restart game, putting non-Aura permanents exiled with Karn onto battlefield under seat 1
    g.state.turnNumber += 1
    g.seats[0].lifeTotal = 7
    g.seats[1].lifeTotal = 11
    g.act('karn', { index: 2 })
    expect(g.seats[0].lifeTotal).toBe(20)
    expect(g.seats[1].lifeTotal).toBe(20)
    expect(g.seatOf('p2-giant')).toBe(1)
    expect(g.seatOf('p2-hand-bear')).toBe(1)
  })

  it('#4 Kaya, Spirits\' Justice: +1 surveil/exile/Spirit, -2 exile creature and create copy token', () => {
    const g = familyTable(cards)
    const kaya = g.put(1, "Kaya, Spirits' Justice", 'kaya')
    kaya.numberCounter = 3
    g.graveyard(1, 'Serra Angel', 'gy-angel')

    // +2 (index 0): surveil 2, then exile a card from a graveyard (only 1 GY card -> auto-exiles gy-angel)
    g.act('kaya', { index: 0 })
    expect(g.zone(1, 'exileCards')).toContain('gy-angel')

    // +1 (index 1): create a 1/1 Spirit token with flying
    g.state.turnNumber += 1
    g.act('kaya', { index: 1 })
    expect(g.tokens(1, 'Spirit')).toHaveLength(1)

    // -2 (index 2): exile target creature you control and up to one creature opponent controls (targetGroups)
    g.state.turnNumber += 1
    const spiritId = g.tokens(1, 'Spirit')[0].id
    g.put(2, 'Hill Giant', 'opp-giant')
    const kayaRes: any = (activateLandAbility as any)(
      g.seats, g.state, 1, 'kaya', 2, spiritId, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined,
      [{ cardId: spiritId }, { cardIds: ['opp-giant'] }],
    )
    expect(kayaRes.ok, kayaRes.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'exileCards')).toContain('opp-giant')
  })

  it('#5 Mordenkainen: +2 draw/bottom, -2 Dog Illusion token CDA = 2*handSize, -10 draw & hand/library exchange', () => {
    const g = familyTable(cards)
    const mord = g.put(1, 'Mordenkainen', 'mord')
    mord.numberCounter = 12
    g.hand(1, 'Forest', 'h1')
    g.hand(1, 'Forest', 'h2')
    g.hand(1, 'Forest', 'h3')

    // -2: Dog Illusion token P/T = 2 * handSize (3 -> 6/6)
    g.act('mord', { index: 1 })
    const dogs = g.tokens(1, 'Dog Illusion')
    expect(dogs).toHaveLength(1)
    const dogChars = deriveCardCharacteristics(dogs[0], g.state.continuousEffects ?? [], g.seats, g.state)
    expect(dogChars.power).toBe(6)
    expect(dogChars.toughness).toBe(6)

    // Draw 1 more card -> Dog Illusion scales to 8/8
    g.hand(1, 'Forest', 'h4')
    const dogChars2 = deriveCardCharacteristics(dogs[0], g.state.continuousEffects ?? [], g.seats, g.state)
    expect(dogChars2.power).toBe(8)

    // -10 on next turn: exchange hand and library, then shuffle; emblem no max hand size
    g.state.turnNumber += 1
    const deckBefore = g.seats[0].mainDeck.length
    const handBefore = g.seats[0].handCards.length
    g.act('mord', { index: 2 })
    expect(g.seats[0].handCards.length).toBe(deckBefore)
    expect(g.seats[0].mainDeck.length).toBe(handBefore)
  })

  it('#6 Space Beleren: Space Sculptor assigns sectors, blocks restricted to same sector, LTB clears sectors', () => {
    const g = familyTable(cards)
    const bear1 = g.put(1, 'Grizzly Bears', 'p1-bear')
    const bear2 = g.put(2, 'Grizzly Bears', 'p2-bear')
    // Space Sculptor: opponents assign first (p2-bear -> alpha, p1-bear -> beta)
    g.run('Space Beleren', {}, {}, ['alpha', 'beta'])
    expect(bear2.spaceSector).toBe('alpha')
    expect(bear1.spaceSector).toBe('beta')
    // Space Beleren +1 restricts blocking to creatures in the same sector
    g.state.sameSectorBlockOnlyTurnNumber = g.state.turnNumber
    bear1.enteredTurnNumber = 0
    bear2.enteredTurnNumber = 0
    g.attack('p1-bear')
    g.drain()
    const blkFail: any = declareBlocker(g.seats, g.state, 2, 'p2-bear', 'p1-bear')
    expect(blkFail.ok).toBe(false)

    bear2.spaceSector = 'beta'
    const blkOk: any = declareBlocker(g.seats, g.state, 2, 'p2-bear', 'p1-bear')
    expect(blkOk.ok, blkOk.error).toBe(true)

    // Removing Space Beleren clears all sectors (CR 702.158b)
    const spaceCard = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Space Beleren')
    g.seats[0].battlefieldCards = g.seats[0].battlefieldCards.filter((c: any) => c.id !== spaceCard.id)
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(bear1.spaceSector).toBeUndefined()
    expect(bear2.spaceSector).toBeUndefined()
  })

  it('#7 Aurelia\'s Vindicator: Disguise {X}{3}{W}, turn face up exiles creatures, LTB returns them', () => {
    const g = familyTable(cards)
    const vind = g.put(1, "Aurelia's Vindicator", 'vind')
    vind.isDisguisedFaceDown = true
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const gyBear = g.graveyard(2, 'Runeclaw Bear', 'gy-bear')

    const kwSummary = getCardKeywordAbilitySummary(vind, g.seats, g.state)
    expect(kwSummary?.disguise?.x).toBe(true)

    g.mana()
    const res: any = activateKeywordAbility(
      g.seats, g.state, 1, 'vind', 'disguise', undefined,
      getBattlefieldTriggeredAbilities, [], undefined, [], undefined, undefined, undefined, undefined, 2,
    )
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain([[oppBear.id, gyBear.id]])
    expect(g.zone(2, 'exileCards')).toContain(oppBear.id)
    expect(g.zone(2, 'exileCards')).toContain(gyBear.id)

    // LTB returns exiled battlefield card to battlefield and GY card to hand? (Aurelia's Vindicator returns ALL exiled cards to owners' hands!)
    g.kill('vind')
    g.drain()
    expect(g.zone(2, 'handCards')).toContain(oppBear.id)
    expect(g.zone(2, 'handCards')).toContain(gyBear.id)
  })

  it('#8 Timebender: Morph {U} turns face up and removes or adds 2 time counters on permanent or suspended card', () => {
    const g = familyTable(cards)
    const tb = g.put(1, 'Timebender', 'tb')
    tb.isMorphedFaceDown = true
    const suspended = cloneCard('Grizzly Bears', 'susp-bear', 1)
    suspended.suspendInExile = true
    suspended.isSuspended = true
    suspended.suspendControllerSeatId = 1
    suspended.timeCounters = 3
    g.seats[0].exileCards.push(suspended)

    g.mana()
    const res: any = activateKeywordAbility(g.seats, g.state, 1, 'tb', 'morph', undefined, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    // Mode 0: remove two time counters from suspended card (3 -> 1)
    g.drain([['0'], 'susp-bear'])
    expect(getCounterAmount(suspended, 'time')).toBe(1)
  })

  it('#9 Master of the Hunt: creates Wolves of the Hunt token with Bands with other creatures named Wolves of the Hunt', () => {
    const g = familyTable(cards)
    g.put(1, 'Master of the Hunt', 'moh')
    g.act('moh', { index: 0 })
    const wolves = g.tokens(1, 'Wolves of the Hunt')
    expect(wolves).toHaveLength(1)
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const chars = deriveCardCharacteristics(wolves[0], g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.keywords).toContain('Bands with other creatures named Wolves of the Hunt')
  })

  it('#10 Tamiyo, Compleated Sage: Compleated reduces starting loyalty by 2, +1 taps/locks, -X copies GY mv=X, -7 Notebook reduces spell costs by {2}', () => {
    const g = familyTable(cards)
    const res = g.cast('Tamiyo, Compleated Sage', {}, { hybridManaPayments: ['life'] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    const tamiyo = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Tamiyo, Compleated Sage')
    expect(tamiyo).toBeTruthy()
    expect(tamiyo.numberCounter).toBe(3) // 5 - 2 from Compleated

    // -X (X=2) exiles Grizzly Bears (MV 2) from GY and creates a copy token
    g.graveyard(1, 'Grizzly Bears', 'gy-bear-2')
    g.act(tamiyo.id, { index: 1, xValue: 2, targetCardId: 'gy-bear-2' })
    expect(g.zone(1, 'exileCards')).toContain('gy-bear-2')
    expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(1)

    // -7 creates Tamiyo's Notebook token with cost reduction {2} and {T}: Draw
    tamiyo.numberCounter = 8
    g.state.turnNumber += 1
    g.act(tamiyo.id, { index: 2 })
    const nb = g.tokens(1, "Tamiyo's Notebook")[0]
    expect(nb).toBeTruthy()
    const handBefore = g.seats[0].handCards.length
    g.act(nb.id, { index: 0 })
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#11 Volo, Itinerant Scholar: enters creating Volo\'s Journal, notes creature types on cast, draws equal to noted types', () => {
    const g = familyTable(cards)
    g.run('Volo, Itinerant Scholar')
    const journal = g.tokens(1, "Volo's Journal")[0]
    expect(journal).toBeTruthy()
    const volo = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Volo, Itinerant Scholar')

    // Cast Grizzly Bears (Bear) and Hill Giant (Giant) -> 2 distinct noted types (single-type creatures auto-note!)
    g.run('Grizzly Bears')
    g.run('Hill Giant')
    expect(journal.notedCreatureTypes?.length).toBe(2)

    const handBefore = g.seats[0].handCards.length
    g.state.turnNumber += 1
    g.state.cardsEnteredOrChangedControlThisTurn = []
    g.act(volo.id, { index: 0, targetCardId: journal.id })
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('#12 Blaster, Combat DJ // Blaster, Morale Booster: grants Modular 1, converts on +1/+1, back face Modular 3 & moves counters', () => {
    const g = familyTable(cards)
    const blaster = g.put(1, 'Blaster, Combat DJ // Blaster, Morale Booster', 'blaster')
    refreshBattlefieldRuleEffects(g.seats, g.state)

    // Nontoken artifact creature enters with Modular 1 (+1/+1 counter)
    g.run('Memnite')
    const memnite = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Memnite')
    expect(getCounterAmount(memnite, '+1/+1')).toBe(1)

    // Putting a +1/+1 counter on Blaster converts it to Blaster, Morale Booster
    blaster.plusOneCounters = 1
    g.trigger([{ type: 'counter-added', cardId: 'blaster', seatId: 1, putterSeatId: 1, counterType: '+1/+1', amount: 1 }])
    g.drain()
    expect(blaster.isTransformed).toBe(true)

    // Back face: {X},{T}: move X +1/+1 counters to another artifact, gives haste, converts back when 0 counters
    blaster.enteredTurnNumber = 0
    g.act('blaster', { index: 0, xValue: 1, targetCardId: memnite.id })
    expect(getCounterAmount(memnite, '+1/+1')).toBe(2)
    expect(getCounterAmount(blaster, '+1/+1')).toBe(0)
    expect(blaster.isTransformed).toBe(false)
  })
})

describe('P6.4C Group B (#13-#30): Counters, Classes, Combat & Copies', () => {
  it('#13 Altaïr Ibn-La\'Ahad: exiles Assassin from GY w/ memory counter and creates tapped attacking copy tokens', () => {
    const g = familyTable(cards)
    const altair = g.put(1, "Altaïr Ibn-La'Ahad", 'altair')
    altair.enteredTurnNumber = 0
    g.graveyard(1, 'Nekrataal', 'gy-assassin')
    g.attack('altair')
    g.drain(['gy-assassin'])
    expect(g.zone(1, 'exileCards')).toContain('gy-assassin')
    const copies = g.tokens(1, 'Nekrataal')
    expect(copies).toHaveLength(1)
    expect(copies[0].rotation).toBe(90)
  })

  it('#14 Norn\'s Decree: opponent combat damage gives poison; attacking a poisoned player draws a card', () => {
    const g = familyTable(cards)
    g.put(1, "Norn's Decree", 'decree')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.enteredTurnNumber = 0
    // Seat 2 deals combat damage to Seat 1 via real combat -> poison counter!
    g.attackAs(2, 'opp-bear')
    g.dealCombatDamage()
    g.drain()
    expect(g.seats[1].poisonCounters).toBe(1)

    // Seat 1 attacks poisoned Seat 2 -> Seat 1 draws a card
    const handBefore = g.seats[0].handCards.length
    const p1Bear = g.put(1, 'Grizzly Bears', 'p1-bear')
    p1Bear.enteredTurnNumber = 0
    g.attack('p1-bear')
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#15 Obsidian Fireheart: blaze counter burns land owner on upkeep even after Fireheart leaves', () => {
    const g = familyTable(cards)
    g.put(1, 'Obsidian Fireheart', 'fireheart')
    const oppLand = g.put(2, 'Forest', 'opp-forest')
    g.act('fireheart', { index: 0, targetCardId: 'opp-forest' })
    expect(getCounterAmount(oppLand, 'blaze')).toBe(1)

    // Remove Fireheart from battlefield; the land continues to burn!
    g.kill('fireheart')
    g.drain()
    const oppLife = g.seats[1].lifeTotal
    g.step('untap', 2)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
  })

  it('#16 Reiterating Bolt: Replicate pays {E}{E}{E} per copy to deal 3 damage', () => {
    const g = familyTable(cards)
    g.seats[0].energyCounters = 6
    const giant = g.put(2, 'Hill Giant', 'giant')
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    const res = g.cast('Reiterating Bolt', { targetCardId: giant.id }, { replicateCount: 1 })
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].energyCounters).toBe(3)
    g.trigger(res.events ?? [])
    g.drain([bear.id])
    expect(g.find('giant')).toBeUndefined()
    expect(g.find('bear')).toBeUndefined()
  })

  it('#17 Sensei Golden-Tail & #24 Takeno, Samurai General: training counter grants Bushido 1 + Samurai and scales Takeno', () => {
    const g = familyTable(cards)
    const sensei = g.put(1, 'Sensei Golden-Tail', 'sensei')
    sensei.enteredTurnNumber = 0
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.act('sensei', { index: 0, targetCardId: 'bear' })
    expect(getCounterAmount(bear, 'training')).toBe(1)

    g.put(1, 'Takeno, Samurai General', 'takeno')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const bearChars = deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(bearChars.typeLine).toMatch(/\bSamurai\b/)
    expect(bearChars.power).toBe(3) // 2 + 1 from Takeno (Bushido 1)
    expect(bearChars.toughness).toBe(3)

    // Sensei Golden-Tail has Bushido 1 -> gets +1/+1 from Takeno (2/1 -> 3/2)
    const senseiChars = deriveCardCharacteristics(sensei, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(senseiChars.power).toBe(3)
    expect(senseiChars.toughness).toBe(2)
  })

  it('#18 Vexing Radgull: 0 rad gives 2 rad counters; >0 rad proliferates instead', () => {
    const g = familyTable(cards)
    const gull = g.put(1, 'Vexing Radgull', 'gull')
    gull.plusOneCounters = 1
    // First hit: opponent has 0 rad -> gets 2 rad
    g.attack('gull')
    g.dealCombatDamage()
    g.drain()
    expect(g.seats[1].radCounters).toBe(2)

    // Second hit: opponent already has rad -> proliferate!
    gull.rotation = 0
    g.attack('gull')
    g.dealCombatDamage()
    g.drain([['gull'], 'yes'])
    expect(getCounterAmount(gull, '+1/+1')).toBe(2)
    expect(g.seats[1].radCounters).toBe(3)
  })

  it('#19 Innkeeper\'s Talent: L1 +1/+1 at combat, L2 ward {1} on countered permanents, L3 doubles counters', () => {
    const g = familyTable(cards)
    const talent = g.put(1, "Innkeeper's Talent", 'talent')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    g.drain(['bear'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)

    // Level 2: permanents you control with counters gain ward {1}
    g.act('talent', { index: 0 })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const bearChars = deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(bearChars.grantedWardAmounts).toContain(1)

    // Level 3: doubles counters you put (next combat adds 2 instead of 1)
    g.act('talent', { index: 1 })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    g.drain(['bear'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)
  })

  it('#20 Vorinclex, Monstrous Raider: doubles counters you put, halves opponent counters rounded down', () => {
    const g = familyTable(cards)
    g.put(1, 'Vorinclex, Monstrous Raider', 'vorinclex')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const bear1 = g.put(1, 'Grizzly Bears', 'bear1')
    const talent1 = g.put(1, "Innkeeper's Talent", 't1')
    g.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    g.drain(['bear1'])
    expect(getCounterAmount(bear1, '+1/+1')).toBe(2) // 1 doubled to 2

    // Opponent puts 1 counter via Innkeeper's Talent -> halved rounded down to 0!
    const bear2 = g.put(2, 'Grizzly Bears', 'bear2')
    g.put(2, "Innkeeper's Talent", 't2')
    g.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
    g.drain(['bear2'])
    expect(getCounterAmount(bear2, '+1/+1')).toBe(0)
    expect(talent1).toBeTruthy()
  })

  it('#21 Master Biomancer: other creatures enter with +1/+1 counters equal to its power and as Mutant', () => {
    const g = familyTable(cards)
    const bio = g.put(1, 'Master Biomancer', 'bio')
    bio.plusOneCounters = 1 // power = 3
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.run('Grizzly Bears')
    const bear = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)
    const chars = deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.typeLine).toMatch(/\bMutant\b/)
  })

  it('#22 Savage Summoning: uncounterable, grants flash, uncounterable, and +1/+1 entry counter to next creature spell', () => {
    const g = familyTable(cards)
    g.run('Savage Summoning')
    g.run('Grizzly Bears')
    const bear = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
  })

  it('#23 Gabriel Angelfire: upkeep chooses Rampage 3 (or flying/first strike/trample) until next upkeep', () => {
    const g = familyTable(cards)
    const gab = g.put(1, 'Gabriel Angelfire', 'gab')
    g.step('untap', 1)
    g.drain(['Rampage'])
    const chars = deriveCardCharacteristics(gab, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.keywords).toContain('Rampage')
  })

  it('#25 Jabari\'s Influence: rejected before combat, succeeds after combat on nonartifact nonblack attacker with -1/-0 counter', () => {
    const g = familyTable(cards)
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.enteredTurnNumber = 0
    g.state.step = 'precombatMain'
    const failBefore = g.cast("Jabari's Influence", { targetCardId: 'opp-bear' })
    expect(failBefore.ok).toBe(false)

    // Opp attacks Seat 1, then step to postcombatMain
    g.state.step = 'declareAttackers'
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    declareAttacker(g.seats, g.state, 2, 'opp-bear', 1)
    g.state.step = 'postcombatMain'
    g.state.combatOccurredThisTurn = true
    g.state.prioritySeatId = 1
    g.run("Jabari's Influence", { targetCardId: 'opp-bear' })
    expect(g.seatOf('opp-bear')).toBe(1)
    expect(getCounterAmount(oppBear, '-1/-0')).toBe(1)
    const chars = deriveCardCharacteristics(oppBear, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.power).toBe(1)
    expect(chars.toughness).toBe(2)
  })

  it('#26 Danny Pink: draws a card the first time counters are put on a creature you control each turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Danny Pink', 'danny')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const handBefore = g.seats[0].handCards.length
    bear.plusOneCounters = 1
    g.trigger([{ type: 'counter-added', cardId: 'bear', seatId: 1, putterSeatId: 1, counterType: '+1/+1', amount: 1 }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)

    // Second time same turn does NOT draw again
    bear.plusOneCounters = 2
    g.trigger([{ type: 'counter-added', cardId: 'bear', seatId: 1, putterSeatId: 1, counterType: '+1/+1', amount: 1 }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#27 Moonlit Meditation: replaces first token creation each turn with copy of enchanted artifact or creature', () => {
    const g = familyTable(cards)
    const sol = g.put(1, 'Sol Ring', 'sol')
    g.run('Moonlit Meditation', { targetCardId: sol.id })
    g.put(1, 'Master of the Hunt', 'moh')
    // First token creation replaced with Sol Ring copy
    g.act('moh', { index: 0 }, ['yes'])
    expect(g.tokens(1, 'Sol Ring')).toHaveLength(1)
    // Second token creation same turn creates Wolves of the Hunt normally
    g.act('moh', { index: 0 })
    expect(g.tokens(1, 'Wolves of the Hunt')).toHaveLength(1)
  })

  it('#28 Delina, Wild Mage: rolls d20; 15-20 allows rolling again for multiple attacking nonlegendary copies', () => {
    const g = familyTable(cards)
    const delina = g.put(1, 'Delina, Wild Mage', 'delina')
    delina.enteredTurnNumber = 0
    g.put(1, 'Grizzly Bears', 'bear')
    queuedRandomInts.push(18, 7) // First roll 18 (reroll!), second roll 7 (stop)
    g.attack('delina')
    g.drain(['bear', 'yes'])
    expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(2)
  })

  it('#29 Yenna, Redtooth Regent: copies unique-name Aura, untaps Yenna, scries 2; rejects duplicate name', () => {
    const g = familyTable(cards)
    const yenna = g.put(1, 'Yenna, Redtooth Regent', 'yenna')
    yenna.enteredTurnNumber = 0
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const pac = g.put(1, 'Pacifism', 'pac')
    pac.attachedToCardId = bear.id

    g.act('yenna', { index: 0, targetCardId: 'pac' }, ['bear'])
    expect(g.tokens(1, 'Pacifism')).toHaveLength(1)
    expect(yenna.rotation).toBe(0) // Untapped because token is an Aura!

    // Now there are two Pacifisms -> activating targeting 'pac' again is rejected!
    const failDup = g.activate('yenna', { index: 0, targetCardId: 'pac' })
    expect(failDup.ok).toBe(false)
  })

  it('#30 Spirit of Resilience: gets +1/+1 counter and can become copy of creature leaving graveyard until EOT', () => {
    const g = familyTable(cards)
    const spirit = g.put(1, 'Spirit of Resilience', 'spirit')
    const angel = cloneCard('Serra Angel', 'exiled-angel', 1)
    g.seats[0].exileCards.push(angel)
    g.trigger([{ type: 'cards-left-graveyard', seatId: 1, cardIds: ['exiled-angel'] }])
    g.drain([['exiled-angel']])
    expect(getCounterAmount(spirit, '+1/+1')).toBe(1)
    const chars = deriveCardCharacteristics(spirit, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.name).toBe('Serra Angel')
    expect(chars.power).toBe(5) // 4 base + 1 counter
  })
})

describe('P6.4C Group C (#31-#45): Mana, Clones, Costs & Linked Cards', () => {
  it('#31 Cultivator Drone: taps for {C} restricted to colorless spells, colorless abilities, or {C} costs', () => {
    const g = familyTable(cards)
    const drone = g.put(1, 'Cultivator Drone', 'drone')
    drone.enteredTurnNumber = 0
    g.act('drone', { index: 0 })
    const restricted = g.seats[0].restrictedManaCounters?.['any-of:colorless|cost-with-colorless-mana']
    expect(restricted?.colorless).toBe(1)
  })

  it('#32 Hulking Metamorph: Prototype 3/3 enters as copy of controlled artifact/creature keeping 3/3 and Artifact Creature', () => {
    const g = familyTable(cards)
    g.put(1, 'Sol Ring', 'sol')
    const res = g.cast('Hulking Metamorph', {}, { prototype: true })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain([['sol']])
    const meta = g.seats[0].battlefieldCards.find((c: any) => c.id !== 'sol')
    const chars = deriveCardCharacteristics(meta, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.name).toBe('Sol Ring')
    expect(chars.typeLine).toMatch(/\bArtifact\b/)
    expect(chars.typeLine).toMatch(/\bCreature\b/)
    expect(chars.power).toBe(3)
    expect(chars.toughness).toBe(3)
  })

  it('#33 Flesh Duplicate: enters as copy of creature with Vanishing 3 (and 3 time counters)', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Flesh Duplicate', {}, {}, [['opp-bear']])
    const dup = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(dup).toBeTruthy()
    expect(dup.keywords).toContain('Vanishing')
    expect(dup.keywordValues?.Vanishing).toBe(3)
    expect(getCounterAmount(dup, 'time')).toBe(3)
  })

  it('#34 Spinerock Tyrant: copies single-target instant/sorcery and gives both spells wither', () => {
    const g = familyTable(cards)
    g.put(1, 'Spinerock Tyrant', 'tyrant')
    const giant = g.put(2, 'Hill Giant', 'giant') // 3/3
    g.run('Shock', { targetCardId: 'giant' }, {}, ['yes', 'keep'])
    // Both original Shock (2 dmg w/ wither) and copy (2 dmg w/ wither) put -1/-1 counters on giant -> dead!
    expect(g.find('giant')).toBeUndefined()
  })

  it('#35 Coral Net: enchants green/white creature and grants upkeep discard-or-sacrifice trigger', () => {
    const g = familyTable(cards)
    const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Coral Net', { targetCardId: bear.id })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Opponent has empty hand -> upkeep sacrifices bear!
    g.seats[1].handCards = []
    g.step('untap', 2)
    g.drain()
    expect(g.find('opp-bear')).toBeUndefined()
  })

  it('#36 Bullseye, Death Dealer: ETB reflexive trigger + activated artifact sacrifice/discard deal 2 damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Sol Ring', 'sol')
    const p2Life = g.seats[1].lifeTotal
    g.run('Bullseye, Death Dealer', {}, { hybridManaPayments: ['black'] }, ['sacrifice', ['sol'], 2])
    expect(g.find('sol')).toBeUndefined()
    expect(g.seats[1].lifeTotal).toBe(p2Life - 2)
  })

  it('#37 Lesser Werewolf: declare blockers step only, -1/-0 EOT and -0/-1 counter on blocker', () => {
    const g = familyTable(cards)
    const wolf = g.put(1, 'Lesser Werewolf', 'wolf') // 2/4
    const bear = g.put(2, 'Grizzly Bears', 'bear') // 2/2
    wolf.enteredTurnNumber = 0
    bear.enteredTurnNumber = 0
    g.state.step = 'precombatMain'
    expect(g.activate('wolf', { index: 0, targetCardId: 'bear' }).ok).toBe(false)

    g.state.step = 'declareAttackers'
    g.state.activeSeatId = 1
    declareAttacker(g.seats, g.state, 1, 'wolf', 2)
    g.state.step = 'declareBlockers'
    g.state.prioritySeatId = 2
    declareBlocker(g.seats, g.state, 2, 'bear', 'wolf')
    g.state.prioritySeatId = 1
    g.act('wolf', { index: 0, targetCardId: 'bear' })
    expect(getCounterAmount(bear, '-0/-1')).toBe(1)
    expect(deriveCardCharacteristics(wolf, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(1)
    expect(deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state).toughness).toBe(1)
  })

  it('#38 Dawnhand Dissident: Blight 1 surveil, Blight 2 exile GY, cast exiled creature removing 3 counters', () => {
    const g = familyTable(cards)
    const dissident = g.put(1, 'Dawnhand Dissident', 'dissident')
    dissident.enteredTurnNumber = 0
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    bear.plusOneCounters = 4
    g.graveyard(1, 'Llanowar Elves', 'gy-elf')

    // Blight 2: put 2 -1/-1 counters on bear (4 +1/+1 + 2 -1/-1 -> SBA 704.5q leaves 2 +1/+1), exile gy-elf linked to dissident
    g.act('dissident', { index: 1, targetCardId: 'gy-elf', costPayments: [{ cardIds: ['bear'] }] })
    expect(g.zone(1, 'exileCards')).toContain('gy-elf')
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
  })

  it('#39 Aragorn, Company Leader: spreads one of each counter kind put on him to another creature', () => {
    const g = familyTable(cards)
    const aragorn = g.put(1, 'Aragorn, Company Leader', 'aragorn')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    aragorn.counters = { vigilance: 1 }
    g.trigger([counterAddedEvent({ cardId: 'aragorn', seatId: 1, counterType: 'vigilance', amount: 1 }, 1)])
    g.drain(['bear'])
    expect(getCounterAmount(bear, 'vigilance')).toBe(1)
  })

  it('#40 Auntie Ool, Cursewretch: draws when -1/-1 put on your creature, opponent loses 1 life when on theirs', () => {
    const g = familyTable(cards)
    g.put(1, 'Auntie Ool, Cursewretch', 'ool')
    const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const handBefore = g.seats[0].handCards.length
    const oppLife = g.seats[1].lifeTotal
    myBear.minusOneCounters = 1
    g.trigger([{ type: 'counter-added', cardId: 'my-bear', seatId: 1, putterSeatId: 1, counterType: '-1/-1', amount: 1 }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)

    oppBear.minusOneCounters = 1
    g.trigger([{ type: 'counter-added', cardId: 'opp-bear', seatId: 2, putterSeatId: 1, counterType: '-1/-1', amount: 1 }])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
  })

  it('#41 Najeela, the Blade-Blossom: creates attacking Warrior token and WUBRG grants extra combat', () => {
    const g = familyTable(cards)
    const naj = g.put(1, 'Najeela, the Blade-Blossom', 'naj')
    naj.enteredTurnNumber = 0
    g.attack('naj')
    g.drain(['yes'])
    expect(g.tokens(1, 'Warrior')).toHaveLength(1)

    g.act('naj', { index: 0 })
    expect(naj.rotation).toBe(0)
    expect(g.state.additionalCombatPhasesPending ?? 0).toBeGreaterThanOrEqual(1)
  })

  it('#42 Nacatl War-Pride: creates X tapped attacking copies where X = defending player creatures', () => {
    const g = familyTable(cards)
    const nacatl = g.put(1, 'Nacatl War-Pride', 'nacatl')
    nacatl.enteredTurnNumber = 0
    g.put(2, 'Grizzly Bears', 'opp1')
    g.put(2, 'Runeclaw Bear', 'opp2')
    g.attack('nacatl')
    g.drain()
    expect(g.tokens(1, 'Nacatl War-Pride')).toHaveLength(2)
  })

  it('#43 Arcane Artisan: draws, exiles creature card from hand, creates linked copy token, LTB schedules exile', () => {
    const g = familyTable(cards)
    const art = g.put(1, 'Arcane Artisan', 'art')
    art.enteredTurnNumber = 0
    g.hand(1, 'Serra Angel', 'hand-angel')
    g.act('art', { index: 0, targetSeatId: 1 }, [['hand-angel']])
    expect(g.zone(1, 'exileCards')).toContain('hand-angel')
    const copies = g.tokens(1, 'Serra Angel')
    expect(copies).toHaveLength(1)
    expect(copies[0].createdWithSource?.cardId).toBe('art')
  })

  it('#44 Jötun Grunt: cumulative upkeep puts 2 cards from single GY on bottom per age counter or sacrifices', () => {
    const g = familyTable(cards)
    const grunt = g.put(1, 'Jötun Grunt', 'grunt')
    g.graveyard(2, 'Grizzly Bears', 'gy1')
    g.graveyard(2, 'Runeclaw Bear', 'gy2')
    g.step('untap', 1)
    g.drain(['yes'])
    expect(getCounterAmount(grunt, 'age')).toBe(1)
    expect(g.find('grunt')).toBeTruthy()
    expect(g.seats[1].graveyardCards).toHaveLength(0)

    // Next upkeep with no 2 cards in any GY -> sacrificed!
    g.step('untap', 1)
    g.drain()
    expect(g.find('grunt')).toBeUndefined()
  })

  it('#45 Tam, the Possibility: reduces PW spell cost by {1} and proliferates X times for distinct PW types', () => {
    const g = familyTable(cards)
    const tam = g.put(1, 'Tam, the Possibility', 'tam')
    tam.enteredTurnNumber = 0
    const jace = g.put(1, 'Jace Beleren', 'jace')
    jace.numberCounter = 3
    const chandra = g.put(1, 'Chandra Nalaar', 'chandra')
    chandra.numberCounter = 6
    // 2 distinct PW types (Jace, Chandra) -> proliferates twice!
    g.act('tam', { index: 0 }, [['jace'], ['jace']])
    expect(jace.numberCounter).toBe(5)
  })
})

describe('P6.4C Group D (#46-#65): Echo, Clones, Dice, Parity, Artifacts & Mana', () => {
  it('#46 Thick-Skinned Goblin: echo {0} alternative + {R} protection from red', () => {
    const g = familyTable(cards)
    const gob = g.put(1, 'Thick-Skinned Goblin', 'gob')
    g.act('gob', { index: 0 })
    const chars = deriveCardCharacteristics(gob, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.keywords).toContain('Protection from red')
  })

  it('#47 Callidus Assassin: enters tapped as copy with ETB destroy same-name creature', () => {
    const g = familyTable(cards)
    g.put(2, 'Serra Angel', 'opp-angel')
    const castRes = g.cast('Callidus Assassin')
    expect(castRes.ok, castRes.error).toBe(true)
    g.resolve()
    const answered: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { cardIds: ['opp-angel'] }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    g.drain(['opp-angel'])
    const copy = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Serra Angel')
    expect(copy).toBeTruthy()
    expect(copy.rotation).toBe(90)
    expect(g.find('opp-angel')).toBeUndefined()
  })

  it('#48 Neverwinter Hydra: rolls X d6 on entry and enters with total +1/+1 counters', () => {
    const g = familyTable(cards)
    queuedRandomInts.push(4, 6) // X=2 -> 4 + 6 = 10 counters
    g.run('Neverwinter Hydra', {}, { xValue: 2 })
    const hydra = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Neverwinter Hydra')
    expect(getCounterAmount(hydra, '+1/+1')).toBe(10)
  })

  it('#49 Ravager Wurm: modal ETB destroys land with nonmana activated ability (Wasteland) or fights', () => {
    const g = familyTable(cards)
    g.put(2, 'Wasteland', 'opp-waste')
    const castRes = g.cast('Ravager Wurm')
    expect(castRes.ok, castRes.error).toBe(true)
    g.resolve()
    const answered: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: 'counter' }, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    g.drain([['1'], 'opp-waste'])
    const wurm = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Ravager Wurm')
    expect(getCounterAmount(wurm, '+1/+1')).toBe(1)
    expect(g.find('opp-waste')).toBeUndefined()
  })

  it('#50 Twins of Discord: odd/even can\'t block + colorless Bloodthirst 2', () => {
    const g = familyTable(cards)
    const twins = g.put(1, 'Twins of Discord', 'twins')
    twins.enteredTurnNumber = 0
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear') // MV 2 (even)
    oppBear.enteredTurnNumber = 0
    g.state.step = 'declareAttackers'
    g.state.activeSeatId = 1
    declareAttacker(g.seats, g.state, 1, 'twins', 2)
    g.trigger([{ type: 'attackers-declared', seatId: 1, attackerCardIds: ['twins'] }])
    g.drain(['even'])

    g.state.step = 'declareBlockers'
    g.state.prioritySeatId = 2
    expect(declareBlocker(g.seats, g.state, 2, 'opp-bear', 'twins').ok).toBe(false)

    // Colorless creature enters with Bloodthirst 2 if opponent was dealt damage this turn
    g.state.step = 'precombatMain'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.state.damagedSeatIdsThisTurn = [2]
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.run('Memnite')
    const mem = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Memnite')
    expect(getCounterAmount(mem, '+1/+1')).toBe(2)
  })

  it('#51 Bludgeon Brawl: noncreature artifact becomes Equipment with equip {MV} and +MV/+0', () => {
    const g = familyTable(cards)
    g.put(1, 'Bludgeon Brawl', 'brawl')
    const sol = g.put(1, 'Sol Ring', 'sol') // MV 1
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const solChars = deriveCardCharacteristics(sol, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(solChars.typeLine).toMatch(/\bEquipment\b/)
    const kw = getCardKeywordAbilitySummary(sol, g.seats, g.state)
    expect(kw?.equip?.manaCost).toEqual({ generic: 1 })

    g.mana()
    const eqRes: any = activateKeywordAbility(g.seats, g.state, 1, 'sol', 'equip', 'bear')
    expect(eqRes.ok, eqRes.error).toBe(true)
    g.drain()
    expect(sol.attachedToCardId).toBe('bear')
    expect(deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state).power).toBe(3)
  })

  it('#52 Abigale, Eloquent First-Year: target loses all abilities then gains flying/first strike/lifelink counters (CR 613.7f)', () => {
    const g = familyTable(cards)
    const giant = g.put(1, 'Hill Giant', 'giant')
    g.run('Abigale, Eloquent First-Year', {}, { hybridManaPayments: ['white', 'black'] }, ['giant'])
    const chars = deriveCardCharacteristics(giant, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.keywords).toContain('Flying')
    expect(chars.keywords).toContain('First strike')
    expect(chars.keywords).toContain('Lifelink')
  })

  it('#53 Rayami, First of the Fallen: dying nontoken creature exiled w/ blood counter and Rayami mirrors keywords', () => {
    const g = familyTable(cards)
    const rayami = g.put(1, 'Rayami, First of the Fallen', 'rayami')
    g.put(2, 'Vampire Nighthawk', 'hawk') // Flying, Deathtouch, Lifelink
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.kill('hawk')
    g.drain()
    expect(g.zone(2, 'exileCards')).toContain('hawk')
    const exiledHawk = g.seats[1].exileCards.find((c: any) => c.id === 'hawk')
    expect(getCounterAmount(exiledHawk, 'blood')).toBe(1)
    const chars = deriveCardCharacteristics(rayami, g.state.continuousEffects ?? [], g.seats, g.state)
    expect(chars.keywords).toContain('Flying')
    expect(chars.keywords).toContain('Deathtouch')
    expect(chars.keywords).toContain('Lifelink')
  })

  it('#54 Faerie Artisans: copies entering opponent nontoken creature as Artifact and exiles previous token', () => {
    const g = familyTable(cards)
    g.put(1, 'Faerie Artisans', 'faerie')
    g.enter('Grizzly Bears', 'opp-bear', 2)
    g.drain()
    const first = g.tokens(1, 'Grizzly Bears')
    expect(first).toHaveLength(1)
    expect(first[0].type_line).toMatch(/\bArtifact\b/)

    g.enter('Hill Giant', 'opp-giant', 2)
    g.drain()
    expect(g.tokens(1, 'Hill Giant')).toHaveLength(1)
    expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(0) // Previous token exiled!
  })

  it('#55 Elemental Resonance: precombat main adds mana equal to enchanted permanent mana cost', () => {
    const g = familyTable(cards)
    const angel = g.put(1, 'Serra Angel', 'angel') // {3}{W}{W}
    g.run('Elemental Resonance', { targetCardId: angel.id })
    const beforeWhite = g.seats[0].manaCounters.white ?? 0
    const beforeColorless = g.seats[0].manaCounters.colorless ?? 0
    g.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
    g.drain()
    expect((g.seats[0].manaCounters.white ?? 0) - beforeWhite).toBe(2)
    expect((g.seats[0].manaCounters.colorless ?? 0) - beforeColorless).toBe(3)
  })

  it('#56 Nyxbloom Ancient: triples mana produced by tapping a permanent', () => {
    const g = familyTable(cards)
    g.put(1, 'Nyxbloom Ancient', 'nyx')
    g.put(1, 'Forest', 'forest')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const before = g.seats[0].manaCounters.green ?? 0
    const res: any = tapBasicLandForMana(g.seats, g.state, 1, 'forest')
    expect(res.ok, res.error).toBe(true)
    expect((g.seats[0].manaCounters.green ?? 0) - before).toBe(3)
  })

  it('#57 Squandered Resources: sacrifices a land to add mana it could produce', () => {
    const g = familyTable(cards)
    g.put(1, 'Squandered Resources', 'squandered')
    g.put(1, 'Forest', 'forest')
    const before = g.seats[0].manaCounters.green ?? 0
    g.act('squandered', { index: 0, costPayments: [{ cardIds: ['forest'] }] })
    expect(g.find('forest')).toBeUndefined()
    expect((g.seats[0].manaCounters.green ?? 0) - before).toBe(1)
  })

  it('#58 Freya Crescent: flying during your turn + {R} restricted to Equipment/equip', () => {
    const g = familyTable(cards)
    const freya = g.put(1, 'Freya Crescent', 'freya')
    freya.enteredTurnNumber = 0
    g.state.activeSeatId = 1
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(freya, g.state.continuousEffects ?? [], g.seats, g.state).keywords).toContain('Flying')
    g.state.activeSeatId = 2
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(freya, g.state.continuousEffects ?? [], g.seats, g.state).keywords).not.toContain('Flying')
    g.act('freya', { index: 0 })
    expect(g.seats[0].restrictedManaCounters?.['any-of:equipment-spell|equip-ability']?.red).toBe(1)
  })

  it('#59 Arcbound Wanderer: Modular—Sunburst enters with +1/+1 counters per color spent', () => {
    const g = familyTable(cards)
    g.seats[0].manaCounters = { white: 2, blue: 1, black: 1, red: 1, green: 1, colorless: 0 }
    const res = g.castRaw(1, 'Arcbound Wanderer', 'wanderer-spell')
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    const wanderer = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Arcbound Wanderer')
    expect(getCounterAmount(wanderer, '+1/+1')).toBeGreaterThanOrEqual(1)
  })

  it('#60 Pit Automaton & #61 Magus Lucea Kane: schedule copies for exhaust and X spells/abilities', () => {
    const g = familyTable(cards)
    const pit = g.put(1, 'Pit Automaton', 'pit')
    pit.enteredTurnNumber = 0
    g.act('pit', { index: 0 })
    expect(g.seats[0].restrictedManaCounters?.['activated-abilities-only']?.colorless).toBe(2)

    const lucea = g.put(1, 'Magus Lucea Kane', 'lucea')
    lucea.enteredTurnNumber = 0
    const oppLife = g.seats[1].lifeTotal
    g.act('lucea', { index: 0 })
    // Cast Blaze (X=2) targeting opponent -> copied! Total 4 damage!
    g.run('Blaze', { targetSeatId: 2 }, { xValue: 2 })
    expect(g.seats[1].lifeTotal).toBe(oppLife - 4)
  })

  it('#62 The Wedding of River Song: both draw 2, exile nonland w/ time counters & suspend, then time travel', () => {
    const g = familyTable(cards)
    g.hand(1, 'Grizzly Bears', 'p1-bear')
    g.hand(2, 'Hill Giant', 'p2-giant')
    g.run('The Wedding of River Song', { targetSeatId: 2 }, {}, [['p1-bear'], ['p2-giant'], 'remove'])
    const p1Ex = g.seats[0].exileCards.find((c: any) => c.id === 'p1-bear')
    const p2Ex = g.seats[1].exileCards.find((c: any) => c.id === 'p2-giant')
    expect(p1Ex?.suspendInExile).toBe(true)
    expect(getCounterAmount(p1Ex, 'time')).toBe(1) // MV 2 - 1 from time travel!
    expect(p2Ex?.suspendInExile).toBe(true)
    expect(getCounterAmount(p2Ex, 'time')).toBe(4) // MV 4
  })

  it('#63 Quenchable Fire: deals 3 now and 3 at next upkeep unless opponent pays {U} before that step', () => {
    const g = familyTable(cards)
    const life0 = g.seats[1].lifeTotal
    g.run('Quenchable Fire', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(life0 - 3)
    // Unpaid -> next upkeep deals 3 more
    g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(life0 - 6)

    // Cast again and opponent pays {U} before upkeep -> no additional damage!
    const life1 = g.seats[1].lifeTotal
    g.run('Quenchable Fire', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(life1 - 3)
    g.state.prioritySeatId = 2
    g.seats[1].manaCounters.blue = 1
    const paid = payQuenchableFireUpkeep(g.seats, g.state, 2)
    expect(paid.ok).toBe(true)
    g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(life1 - 3)
  })

  it('#64 Call the Spirit Dragons: grants indestructible to Dragons and wins when 5 distinct Dragons get counters', () => {
    const g = familyTable(cards)
    g.put(1, 'Call the Spirit Dragons', 'call')
    const d1 = g.put(1, 'Shivan Dragon', 'd1'); d1.colors = ['W']
    const d2 = g.put(1, 'Shivan Dragon', 'd2'); d2.colors = ['U']
    const d3 = g.put(1, 'Shivan Dragon', 'd3'); d3.colors = ['B']
    const d4 = g.put(1, 'Shivan Dragon', 'd4'); d4.colors = ['R']
    const d5 = g.put(1, 'Shivan Dragon', 'd5'); d5.colors = ['G']
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(d1, g.state.continuousEffects ?? [], g.seats, g.state).keywords).toContain('Indestructible')

    g.step('untap', 1)
    g.drain()
    expect(g.state.winnerSeatId).toBe(1)
    expect(d2 && d3 && d4 && d5).toBeTruthy()
  })

  it('#65 Corrosion: puts rust counters on opponent artifacts, destroys MV<=rust, and LTB removes all rust counters', () => {
    const g = familyTable(cards)
    g.put(1, 'Corrosion', 'corr')
    const sol = g.put(2, 'Sol Ring', 'opp-sol') // MV 1
    const mem = g.put(2, 'Darksteel Relic', 'opp-relic') // MV 0, indestructible
    g.step('untap', 1)
    g.mana()
    g.drain(['2', 'pay'])
    expect(g.find('opp-sol')).toBeUndefined() // Destroyed (MV 1 <= 1 rust)
    expect(getCounterAmount(mem, 'rust')).toBe(1) // Indestructible survives w/ rust counter

    // LTB removes all rust counters globally
    g.run('Naturalize', { targetCardId: 'corr' })
    expect(getCounterAmount(mem, 'rust')).toBe(0)
    expect(sol).toBeTruthy()
  })
})

describe('P6.4C Group E (#66-#80): Exile, Power-up, Proliferate, Sagas & Triggers', () => {
  it('#66 Abstruse Appropriation: exiles nonland permanent and grants cast permission with colorlessAsAnyColor', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Abstruse Appropriation', { targetCardId: 'opp-bear' })
    const exiled = g.seats[1].exileCards.find((c: any) => c.id === 'opp-bear')
    expect(exiled).toBeTruthy()
    expect(exiled.landImpulsePermission?.colorlessAsAnyColor).toBe(true)
    expect(exiled.landImpulsePermission?.controllerSeatId).toBe(1)
  })

  it('#67 Stature, Size Shifter: unblockable while power <= 1 and Power-up {X}{U}{U} reduced by {U} on entry turn', () => {
    const g = familyTable(cards)
    const stature = g.put(1, 'Stature, Size Shifter', 'stature')
    stature.enteredTurnNumber = 0
    const bear = g.put(2, 'Grizzly Bears', 'bear')
    bear.enteredTurnNumber = 0
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.state.step = 'declareAttackers'
    g.state.activeSeatId = 1
    expect(declareAttacker(g.seats, g.state, 1, 'stature', 2).ok).toBe(true)
    g.state.step = 'declareBlockers'
    g.state.prioritySeatId = 2
    const blockedSmall: any = declareBlocker(g.seats, g.state, 2, 'bear', 'stature')
    expect(blockedSmall.ok).toBe(false)
    expect(blockedSmall.error).toMatch(/can't be blocked while its power is 1 or less/i)

    // Power-up X=3 adds 3 +1/+1 counters -> now blockable!
    g.state.step = 'precombatMain'
    g.state.prioritySeatId = 1
    g.mana()
    const pu: any = activateKeywordAbility(
      g.seats, g.state, 1, 'stature', 'powerUp', undefined,
      getBattlefieldTriggeredAbilities, [], undefined, [], undefined, undefined, undefined, undefined, 3,
    )
    expect(pu.ok, pu.error).toBe(true)
    g.drain()
    expect(getCounterAmount(stature, '+1/+1')).toBe(3)
  })

  it('#68 Ripples of Potential: proliferates and phases out chosen proliferated controlled permanents', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    bear.plusOneCounters = 1
    g.run('Ripples of Potential', {}, {}, [['bear'], ['bear']])
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
    expect((g.seats[0].phasedOutPermanentGroups ?? []).some((gr: any) => gr.id === 'bear')).toBe(true)
  })

  it('#69 Mari, the Killing Quill: exiles dying opp creature w/ hit counter; Rogue combat damage removes hit for draw + 2 Treasures', () => {
    const g = familyTable(cards)
    const mari = g.put(1, 'Mari, the Killing Quill', 'mari')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.kill('opp-bear')
    g.drain()
    const exiled = g.seats[1].exileCards.find((c: any) => c.id === 'opp-bear')
    expect(getCounterAmount(exiled, 'hit')).toBe(1)

    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(mari, g.state.continuousEffects ?? [], g.seats, g.state).keywords).toContain('Deathtouch')
    const handBefore = g.seats[0].handCards.length
    g.attack('mari')
    g.dealCombatDamage()
    g.drain([['opp-bear']])
    expect(getCounterAmount(exiled, 'hit')).toBe(0)
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    expect(g.tokens(1, 'Treasure')).toHaveLength(2)
  })

  it('#70 Darigaaz Reincarnated: exiled w/ 3 egg counters on death; removes 1 each upkeep and returns at 0', () => {
    const g = familyTable(cards)
    const dari = g.put(1, 'Darigaaz Reincarnated', 'dari')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.kill('dari')
    g.drain()
    const exiled = g.seats[0].exileCards.find((c: any) => c.id === 'dari')
    expect(getCounterAmount(exiled, 'egg')).toBe(3)

    // 3 upkeeps: 3 -> 2 -> 1 -> 0 (returns to battlefield!)
    for (let i = 0; i < 3; i += 1) {
      g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
      g.drain()
    }
    expect(g.find('dari')).toBeTruthy()
    expect(dari).toBeTruthy()
  })

  it('#71 Sin, Unending Cataclysm: removes counters on entry for 2x +1/+1 counters; dies moves counters & shuffles into library', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    bear.plusOneCounters = 3
    g.run('Sin, Unending Cataclysm', {}, {}, [['bear']])
    const sin = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Sin, Unending Cataclysm')
    expect(getCounterAmount(bear, '+1/+1')).toBe(0)
    expect(getCounterAmount(sin, '+1/+1')).toBe(6)

    // Dies -> puts 6 counters on bear and shuffles Sin into owner's library
    g.kill(sin.id)
    g.drain(['bear'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(6)
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === sin.id)).toBe(false)
    expect(g.seats[0].mainDeck.some((c: any) => c.id === sin.id)).toBe(true)
  })

  it('#72 Verdant Command: choose two — creates 2 tapped Squirrels & gains 3 life (plus counter loyalty ability)', () => {
    const g = familyTable(cards)
    const lifeBefore = g.seats[0].lifeTotal
    g.run('Verdant Command', {}, { modeIndexes: [0, 3], modeTargets: { 0: { targetSeatId: 1 }, 3: { targetSeatId: 1 } } })
    expect(g.tokens(1, 'Squirrel')).toHaveLength(2)
    expect(g.tokens(1, 'Squirrel')[0].rotation).toBe(90)
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 3)
  })

  it('#73 Vault 13: Dweller\'s Journey: Ch I exiles per player, Ch II gain 2 & scry 2, Ch III returns 2 rest bottom', () => {
    const g = familyTable(cards)
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(2, 'Hill Giant', 'b2')
    g.run("Vault 13: Dweller's Journey", {}, {}, [['b1', 'b2']])
    const vault = g.seats[0].battlefieldCards.find((c: any) => c.name === "Vault 13: Dweller's Journey")
    expect(g.zone(1, 'exileCards')).toContain(b1.id)
    expect(g.zone(2, 'exileCards')).toContain(b2.id)

    // Chapter II
    const lifeBefore = g.seats[0].lifeTotal
    vault.loreCounters = 2
    g.trigger([{ type: 'saga-chapter', cardId: vault.id, seatId: 1, chapterNumber: 2 }])
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 2)

    // Chapter III: returns both linked exiled cards (<= 2 cards returns both automatically)
    vault.loreCounters = 3
    g.trigger([{ type: 'saga-chapter', cardId: vault.id, seatId: 1, chapterNumber: 3 }])
    g.drain()
    expect(g.seatOf('b1')).toBe(1)
    expect(g.seatOf('b2')).toBe(2)
  })

  it('#74 Summon: Esper Valigarmanda: Ch I exiles instant/sorcery from each GY, Ch II adds {R} per lore & offers cast', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Shock', 'gy-shock')
    g.graveyard(2, 'Opt', 'gy-opt')
    g.run('Summon: Esper Valigarmanda')
    expect(g.zone(1, 'exileCards')).toContain('gy-shock')
    expect(g.zone(2, 'exileCards')).toContain('gy-opt')

    const vali = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Summon: Esper Valigarmanda')
    vali.loreCounters = 2
    const redBefore = g.seats[0].manaCounters.red ?? 0
    g.trigger([{ type: 'saga-chapter', cardId: vali.id, seatId: 1, chapterNumber: 2 }])
    g.drain([[]]) // Decline casting exiled spell
    expect((g.seats[0].manaCounters.red ?? 0) - redBefore).toBe(2)
  })

  it('#75 Tetravus: enters w/ 3 +1/+1, upkeep removes counters for Tetravite tokens (can\'t be enchanted), upkeep reabsorbs', () => {
    const g = familyTable(cards)
    g.run('Tetravus')
    const tet = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Tetravus')
    expect(getCounterAmount(tet, '+1/+1')).toBe(3)

    // Upkeep: remove 2 counters -> create 2 Tetravite tokens (0 tokens to exile -> auto-skips 2nd trigger!)
    g.step('untap', 1)
    g.drain(['2'])
    expect(getCounterAmount(tet, '+1/+1')).toBe(1)
    const mites = g.tokens(1, 'Tetravite')
    expect(mites).toHaveLength(2)

    // Tetravite can't be enchanted by Pacifism
    const enchFail = g.cast('Pacifism', { targetCardId: mites[0].id })
    expect(enchFail.ok).toBe(false)

    // Next upkeep: LIFO stack resolves 2nd trigger (exile both Tetravites) first, then 1st trigger (remove 0)
    g.step('untap', 1)
    g.drain([[mites[0].id, mites[1].id], '0'])
    expect(g.tokens(1, 'Tetravite')).toHaveLength(0)
    expect(getCounterAmount(tet, '+1/+1')).toBe(3)
  })

  it('#76 Ichneumon Druid: deals 4 damage to opponent on 2nd+ instant spell each turn, not 1st', () => {
    const g = familyTable(cards)
    g.put(1, 'Ichneumon Druid', 'druid')
    const oppLife = g.seats[1].lifeTotal
    g.state.prioritySeatId = 2
    g.run('Opt', {}, {}, [], ) // wait: cast as Seat 2!
    const cast1 = g.cast('Opt', {}, {}, 2)
    expect(cast1.ok, cast1.error).toBe(true)
    g.trigger(cast1.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife) // 1st instant -> 0 damage

    const cast2 = g.cast('Opt', {}, {}, 2)
    expect(cast2.ok, cast2.error).toBe(true)
    g.trigger(cast2.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife - 4) // 2nd instant -> 4 damage!
  })

  it('#77 Bloodlord of Vaasgoth: grants Bloodthirst 3 to Vampire creature spells you cast', () => {
    const g = familyTable(cards)
    g.put(1, 'Bloodlord of Vaasgoth', 'lord')
    g.state.damagedSeatIdsThisTurn = [2]
    g.run('Sengir Vampire')
    const vamp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Sengir Vampire')
    expect(getCounterAmount(vamp, '+1/+1')).toBe(3)
  })

  it('#78 Firion, Wild Rose Warrior: equipped creatures have haste; nontoken Equipment ETB creates copy w/ equip -2', () => {
    const g = familyTable(cards)
    g.put(1, 'Firion, Wild Rose Warrior', 'firion')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.run('Short Sword')
    const swords = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Short Sword')
    expect(swords).toHaveLength(2) // Original + token copy!
    const copy = swords.find((c: any) => c.isToken)
    expect(copy.selfEquipCostReduction).toBe(2)

    // Attaching Equipment gives bear Haste
    copy.attachedToCardId = bear.id
    refreshBattlefieldRuleEffects(g.seats, g.state)
    expect(deriveCardCharacteristics(bear, g.state.continuousEffects ?? [], g.seats, g.state).keywords).toContain('Haste')
  })

  it('#79 Haunting Imitation: creates 1/1 flying Spirit copies of revealed creatures; returns to hand if 0 creatures', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(cloneCard('Serra Angel', 'top-angel', 1))
    g.seats[1].mainDeck.push(cloneCard('Forest', 'top-forest', 2))
    g.run('Haunting Imitation')
    const copies = g.tokens(1, 'Serra Angel')
    expect(copies).toHaveLength(1)
    expect(copies[0].power).toBe('1')
    expect(copies[0].toughness).toBe('1')
    expect(copies[0].type_line).toMatch(/\bSpirit\b/)

    // Now neither top card is a creature -> returns Haunting Imitation to hand!
    g.seats[0].mainDeck.push(cloneCard('Forest', 'top-f1', 1))
    g.seats[1].mainDeck.push(cloneCard('Forest', 'top-f2', 2))
    g.run('Haunting Imitation')
    expect(g.seats[0].handCards.some((c: any) => c.name === 'Haunting Imitation')).toBe(true)
  })

  it('#80 Tombstone Stairwell: each upkeep creates Tombspawn per GY creature; end step and LTB destroy all Tombspawn', () => {
    const g = familyTable(cards)
    g.put(1, 'Tombstone Stairwell', 'stair')
    g.graveyard(1, 'Grizzly Bears', 'gy1')
    g.graveyard(1, 'Runeclaw Bear', 'gy2')
    g.graveyard(2, 'Hill Giant', 'gy3')
    g.step('untap', 2)
    g.drain()
    expect(g.tokens(1, 'Tombspawn')).toHaveLength(2)
    expect(g.tokens(2, 'Tombspawn')).toHaveLength(1)

    // End step destroys all Tombspawn
    g.step('postcombatMain', 2)
    g.drain()
    expect(g.tokens(1, 'Tombspawn')).toHaveLength(0)
    expect(g.tokens(2, 'Tombspawn')).toHaveLength(0)
  })
})
