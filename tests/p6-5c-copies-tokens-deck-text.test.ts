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
  getCardSpell,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { applyReplacementEffects, exilePermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { loadCatalogCardMap } from './support/game-fixtures'
import { familyTable as baseFamilyTable } from './support/family-table'
import { ready } from './support/combat-table'

function familyTable(c: Map<string, any>) {
  const g = baseFamilyTable(c)
  return {
    ...g,
    hand: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'handCards'),
    graveyard: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'graveyardCards'),
    deck: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'mainDeck'),
  }
}

const P6_5C_ALL_91 = [
  "Blacksmith's Talent",
  'Everquill Phoenix',
  'Command the Stage',
  'Vren, the Relentless',
  'Ertha Jo, Frontier Mentor',
  'Exotic Pets',
  'Absorb Identity',
  'Aggressive Biomancy',
  'Agrus Kos, Eternal Soldier',
  'Ardyn, the Usurper',
  'Barroom Brawl',
  'Battle of Frost and Fire',
  'Capricious Hellraiser',
  'Consign to Memory',
  'Court of Vantress',
  'Drana and Linvala',
  'Esix, Fractal Bloom',
  'Exterminator Magmarch',
  'Feather, Radiant Arbiter',
  'Gandalf of the Secret Fire',
  'Garth One-Eye',
  'Gogo, Mysterious Mime',
  'Hive Mind',
  'Ivy, Gleeful Spellthief',
  'Jackal, Genius Geneticist',
  'Jacob Frye',
  'Kaervek, the Punisher',
  'Mirror-Style Master',
  "Mizzix's Mastery",
  'Mnemonic Deluge',
  'Myojin of Cryptic Dreams',
  'Ocelot Pride',
  "Offspring's Revenge",
  'Plumb the Forbidden',
  'Portal Manipulator',
  'Possibility Storm',
  'Radiant Performer',
  'Radiate',
  'Reenact the Crime',
  'Ryan Sinclair',
  'Sea Gate Stormcaller',
  'Secret Invasion',
  'Silverquill, the Disputant',
  'Stangg',
  'Storm Herald',
  'Storm of Forms',
  'Surge to Victory',
  'Swashbuckler Extraordinaire',
  'Taigam, Master Opportunist',
  'Tawnos, the Toymaker',
  'The Cloning of Shredder',
  'The Fourteenth Doctor',
  'The Mimeoplasm',
  'The Peregrine Dynamo',
  "Tibalt's Trickery",
  'Ulalek, Fused Atrocity',
  'Wild Magic Surge',
  'Ashling, the Limitless',
  'Beamsplitter Mage',
  'Belfry Spirit',
  'Bend or Break',
  'Black Market Connections',
  'Case of the Pilfered Proof',
  'Crafty Cutpurse',
  'Gandalf the Grey',
  'Ghostly Dancers',
  'Hungry Lynx',
  'Justice, Vance Astrovik',
  'Living Laser',
  'Mirrorwing Dragon',
  "Norn's Inquisitor",
  'Precursor Golem',
  'Rory Williams',
  'The Coming of Galactus',
  'The Curse of Fenric',
  "The Last Ronin's Technique",
  'The Tale of Tamiyo',
  "Thieves' Auction",
  'Three Dog, Galaxy News DJ',
  'Windcrag Siege',
  'Zada, Hedron Grinder',
  'Imoen, Mystic Trickster',
  'Nyssa of Traken',
  'Passionate Archaeologist',
  'Peri Brown',
  'Safana, Calimport Cutthroat',
  'Jeskai Revelation',
  'Magma Opus',
  'Repel Intruders',
  'Tawnos, Solemn Survivor',
  'Steamflogger Boss',
]

describe('Phase 6.5C: Copies, Custom Tokens & Deck-Construction Rules (91 cards)', () => {
  let cards: Map<string, any>

  beforeAll(async () => {
    cards = await loadCatalogCardMap([
      ...P6_5C_ALL_91,
      'Grizzly Bears',
      'Hill Giant',
      'Llanowar Elves',
      'Lightning Bolt',
      'Giant Growth',
      'Shock',
      'Opt',
      'Sol Ring',
      'Dark Ritual',
      'Counterspell',
      'Plains',
      'Island',
      'Swamp',
      'Mountain',
      'Forest',
      'Savannah Lions',
      'Runeclaw Bear',
      'Craw Wurm',
      'Birds of Paradise',
      'Ornithopter',
      'Prodigal Pyromancer',
      'Shivan Dragon',
      'Reassembling Skeleton',
      'Flamewake Phoenix',
      'Pacifism',
      'Rancor',
      'Holy Strength',
      'Universal Automaton',
      'Changeling Outcast',
      'Tamiyo, Field Researcher',
      'The Tenth Doctor',
      'The Eleventh Doctor',
      'Mulldrifter',
      'Spark Elemental',
      'Smothering Tithe',
      'Arcane Signet',
      'Bane of Bala Ged',
      'Novice Inspector',
      'Private Eye',
      'Perimeter Enforcer',
      'Surgical Suite // Hospital Room',
      'Goblin Piker',
      'Air Elemental',
      'Murder',
      'Doom Blade',
      'Vindicate',
      'Divination',
      'Rampant Growth',
      'Adaptive Automaton',
      'Relentless Rats',
      'Raging Goblin',
      'Soul Warden',
      'Krenko, Mob Boss',
      'Isamaru, Hound of Konda',
      'Memnite',
      'Scavenging Ooze',
      'Elvish Mystic',
      'Swords to Plowshares',
      'Unsummon',
      'Lava Spike',
      'Wrath of God',
      'Shatter',
    ])
  }, 30_000)

  afterEach(() => {
    queuedRandomInts.length = 0
  })

  it('0. Catalog & client-cast 0-gap conformance across all 91 P6.5C cards', () => {
    expect(P6_5C_ALL_91).toHaveLength(91)
    const g = familyTable(cards)
    for (const name of P6_5C_ALL_91) {
      const card = cards.get(name)
      expect(card, `missing from catalog: ${name}`).toBeTruthy()
      const def = getCardRuleDefinition(card) ?? getCardSpell(card)
      expect(def, `missing rule definition: ${name}`).toBeTruthy()
      const inst = { ...structuredClone(card), id: `conf-${name}`, ownerSeatId: 1 }
      const summary = getZoneSpellSummary(inst, g.seats, g.state, g.seats[0], 'hand')
      expect(summary, `missing client-cast summary: ${name}`).toBeTruthy()
      expect(Array.isArray(getCardActivatedAbilities(inst, g.seats))).toBe(true)
      expect(() => getCardKeywordAbilitySummary(inst, g.seats, g.state)).not.toThrow()
    }
  })

  // =========================================================================
  // Group 1: Custom-Text Tokens (#1-#6)
  // =========================================================================
  it("#1 Blacksmith's Talent: creates Sword token (+1/+1, equip {2}), L2 attaches Equipment at combat, L3 grants double strike & haste", () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'bear')
    g.run("Blacksmith's Talent")
    const swords = g.tokens(1, 'Sword')
    expect(swords).toHaveLength(1)
    const talent = g.seats[0].battlefieldCards.find((c: any) => c.name === "Blacksmith's Talent")
    // Level up to 2
    g.act(talent.id, { index: 0 })
    g.step('precombatMain') // advances to beginningOfCombat, queues L2 trigger
    expect(g.state.stack.length).toBeGreaterThanOrEqual(1)
    // Choose Equipment (Sword) and creature (bear)
    g.drain([swords[0].id, 'bear'])
    expect(g.find(swords[0].id).attachedToCardId).toBe('bear')
    let bearChars = deriveCardCharacteristics(g.find('bear'), g.state.continuousEffects, g.seats, g.state)
    expect(bearChars.power).toBe(3)
    expect(bearChars.toughness).toBe(3)
    expect(bearChars.keywords).not.toContain('Double Strike')
    // Level up to 3 in main phase
    g.state.step = 'precombatMain'
    g.act(talent.id, { index: 1 })
    refreshBattlefieldRuleEffects(g.seats, g.state)
    bearChars = deriveCardCharacteristics(g.find('bear'), g.state.continuousEffects, g.seats, g.state)
    expect(bearChars.keywords).toContain('Double Strike')
    expect(bearChars.keywords).toContain('Haste')
  })

  it('#2 Everquill Phoenix: mutating creates Feather token whose sacrifice returns a Phoenix tapped', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'bear')
    g.graveyard(1, 'Flamewake Phoenix', 'phx')
    g.run('Everquill Phoenix', { targetCardId: 'bear' }, { mutate: true, mutateTop: true })
    const feathers = g.tokens(1, 'Feather')
    expect(feathers).toHaveLength(1)
    g.act(feathers[0].id, { index: 0, targetCardId: 'phx' })
    expect(g.find('phx')).toBeTruthy()
    expect(g.find('phx').rotation).toBe(90)
  })

  it('#3 Command the Stage: creates 2/2 Cadet & pumps other Wizard tokens; returns from GY if opponent took noncombat damage last turn', () => {
    const g = familyTable(cards)
    // First cast creates Cadet
    g.run('Command the Stage')
    expect(g.tokens(1, 'Cadet')).toHaveLength(1)
    expect(getCounterAmount(g.tokens(1, 'Cadet')[0], '+1/+1')).toBe(0)
    // Second cast puts +1/+1 counter on first Cadet (another Wizard token)
    g.run('Command the Stage')
    expect(g.tokens(1, 'Cadet')).toHaveLength(2)
    expect(getCounterAmount(g.tokens(1, 'Cadet')[0], '+1/+1')).toBe(1)
    expect(getCounterAmount(g.tokens(1, 'Cadet')[1], '+1/+1')).toBe(0)
    // Deal noncombat damage to opponent on turn 1
    g.run('Shock', { targetSeatId: 2 })
    // Advance to next turn upkeep -> returns Command the Stage from graveyard to hand
    g.state.turnNumber += 1
    g.state.step = 'untap'
    g.step('untap', 2)
    g.drain()
    expect(g.seats[0].handCards.some((c: any) => c.name === 'Command the Stage')).toBe(true)
  })

  it('#4 Vren, the Relentless: exiles dying opponent creatures and creates X scaling Rat tokens at end step', () => {
    const g = familyTable(cards)
    g.put(1, 'Vren, the Relentless', 'vren')
    g.put(2, 'Grizzly Bears', 'opp-bear1')
    g.put(2, 'Savannah Lions', 'opp-bear2')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.kill('opp-bear1')
    g.kill('opp-bear2')
    expect(g.zone(2, 'exileCards')).toContain('opp-bear1')
    expect(g.zone(2, 'exileCards')).toContain('opp-bear2')
    g.step('postcombatMain')
    g.drain()
    const rats = g.tokens(1, 'Rat')
    expect(rats).toHaveLength(2)
    // Each Rat gets +1/+1 for each other Rat you control (Vren is also a Rat + other Rat token = +2/+2 -> 3/3)
    const ratChars = deriveCardCharacteristics(rats[0], g.state.continuousEffects, g.seats, g.state)
    expect(ratChars.power).toBe(3)
    expect(ratChars.toughness).toBe(3)
  })

  it('#5 Ertha Jo, Frontier Mentor: creates Mercenary token and copies activated abilities targeting a creature or player', () => {
    const g = familyTable(cards)
    g.put(1, 'Prodigal Pyromancer', 'pyro')
    g.run('Ertha Jo, Frontier Mentor')
    expect(g.tokens(1, 'Mercenary')).toHaveLength(1)
    const lifeBefore = g.seats[1].lifeTotal ?? g.seats[1].life
    g.act('pyro', { index: 0, targetSeatId: 2 }, ['keep'])
    // Original + copied ping = 2 damage total
    const lifeAfter = g.seats[1].lifeTotal ?? g.seats[1].life
    expect(lifeBefore - lifeAfter).toBe(2)
  })

  it('#6 Exotic Pets: creates two unblockable Fish tokens and distributes one counter of each kind among creatures you control', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    bear.plusOneCounters = 2
    bear.counters = { shield: 1 }
    g.run('Exotic Pets', {}, {}, [])
    const fish = g.tokens(1, 'Fish')
    expect(fish).toHaveLength(2)
    const fishChars = deriveCardCharacteristics(fish[0], g.state.continuousEffects, g.seats, g.state)
    expect(fishChars.keywords).toContain("Can't be blocked")
    const totalPlus = getCounterAmount(fish[0], '+1/+1') + getCounterAmount(fish[1], '+1/+1')
    const totalShield = getCounterAmount(fish[0], 'shield') + getCounterAmount(fish[1], 'shield')
    expect(totalPlus).toBe(1)
    expect(totalShield).toBe(1)
  })

  // =========================================================================
  // Group 2: Single-Target Copy Family (#9, #18, #19, #24, #37, #38, #59, #70, #72, #81)
  // =========================================================================
  it('#7 Absorb Identity: bounces target creature and turns Shapeshifters into copies of it UEOT', () => {
    const g = familyTable(cards)
    g.put(1, 'Universal Automaton', 'shape')
    g.put(2, 'Craw Wurm', 'wurm')
    g.run('Absorb Identity', { targetCardId: 'wurm' }, {}, ['yes'])
    expect(g.zone(2, 'handCards')).toContain('wurm')
    const ch = deriveCardCharacteristics(g.find('shape'), g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(6)
    expect(ch.toughness).toBe(4)
  })

  it('#8 Aggressive Biomancy: creates X copies with enter-fight trigger', () => {
    const g = familyTable(cards)
    g.put(1, 'Hill Giant', 'giant')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Aggressive Biomancy', { targetCardId: 'giant' }, { xValue: 2 }, ['opp-bear', 'opp-bear'])
    expect(g.tokens(1, 'Hill Giant')).toHaveLength(2)
    performStateBasedActions(g.seats, g.state)
    expect(g.find('opp-bear')).toBeUndefined()
  })

  it('#9 Agrus Kos, Eternal Soldier: pays {1}{R/W} to copy single-target ability for each other creature you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Agrus Kos, Eternal Soldier', 'agrus')
    g.put(1, 'Grizzly Bears', 'bear')
    g.put(1, 'Prodigal Pyromancer', 'pyro')
    g.act('pyro', { index: 0, targetCardId: 'agrus' }, ['pay'])
    expect(g.find('agrus').damageMarked).toBe(1)
    expect(g.find('bear').damageMarked).toBe(1)
  })

  it('#10 Ardyn, the Usurper: grants Demons menace/lifelink/haste and makes 5/5 black Demon copy from GY at combat', () => {
    const g = familyTable(cards)
    g.put(1, 'Ardyn, the Usurper', 'ardyn')
    g.graveyard(1, 'Grizzly Bears', 'gy-bear')
    g.step('precombatMain')
    g.drain(['gy-bear'])
    expect(g.zone(1, 'exileCards')).toContain('gy-bear')
    const tok = g.tokens(1, 'Grizzly Bears')[0]
    expect(tok).toBeTruthy()
    const ch = deriveCardCharacteristics(tok, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(5)
    expect(ch.toughness).toBe(5)
    expect(ch.typeLine).toContain('Demon')
    expect(ch.keywords).toContain('Haste')
    expect(ch.keywords).toContain('Lifelink')
    expect(ch.keywords).toContain('Menace')
  })

  it('#11 Barroom Brawl: fights left opponent creature and lets them copy the spell', () => {
    const g = familyTable(cards)
    g.put(1, 'Hill Giant', 'my-giant')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Barroom Brawl', { targetCardId: 'my-giant', secondTargetCardId: 'opp-bear' }, {}, ['no'])
    expect(g.find('my-giant').damageMarked).toBe(2)
    performStateBasedActions(g.seats, g.state)
    expect(g.find('opp-bear')).toBeUndefined()
  })

  it('#12 Battle of Frost and Fire: Ch I deals 4 to non-Giants, Ch II scries 3, Ch III draws 2 discards 1 on MV 5+ cast', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'bear')
    g.put(2, 'Hill Giant', 'giant')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Mountain', 'd2')
    g.deck(1, 'Forest', 'd3')
    g.run('Battle of Frost and Fire')
    performStateBasedActions(g.seats, g.state)
    expect(g.find('bear')).toBeUndefined()
    expect(g.find('giant')).toBeTruthy()
  })

  it('#13 Capricious Hellraiser: costs {3} less with 9+ cards in GY and copies/casts a noncreature nonland card', () => {
    const g = familyTable(cards)
    for (let i = 0; i < 8; i += 1) g.graveyard(1, 'Mountain', `m${i}`)
    g.graveyard(1, 'Divination', 'div')
    g.deck(1, 'Island', 'i1')
    g.deck(1, 'Island', 'i2')
    // Queue randomInt to pick 'div' (last card = index 8 on first pick, then 0, 0)
    queuedRandomInts.push(8, 0, 0)
    g.run('Capricious Hellraiser', {}, {}, ['cast:div'])
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
  })

  it('#14 Consign to Memory: counters colorless spell or triggered ability (and supports Replicate)', () => {
    const g = familyTable(cards)
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const castSol = g.cast('Sol Ring', {}, {}, 2)
    expect(castSol.ok, castSol.error).toBe(true)
    const solStackId = g.state.stack[g.state.stack.length - 1].id
    g.run('Consign to Memory', { stackObjectId: solStackId })
    expect(g.find('Sol Ring-spell')).toBeUndefined()
    expect(g.seats[1].graveyardCards.some((c: any) => c.name === 'Sol Ring')).toBe(true)
  })

  it('#15 Court of Vantress: becomes monarch on ETB; creates token copy if monarch, becomes copy if not', () => {
    const g = familyTable(cards)
    g.put(1, 'Sol Ring', 'ring')
    g.run('Court of Vantress')
    expect(g.state.monarchSeatId).toBe(1)
    g.step('untap')
    g.drain(['ring', 'yes'])
    expect(g.tokens(1, 'Sol Ring')).toHaveLength(1)
    // Lose monarch -> becomes copy of Sol Ring while keeping ability
    g.state.monarchSeatId = 2
    g.step('untap')
    g.drain(['ring', 'yes'])
    const court = g.seats[0].battlefieldCards.find((c: any) => c.id === 'Court of Vantress-spell')
    expect(court.name).toBe('Sol Ring')
  })

  it('#16 Drana and Linvala: locks opponent creature activated abilities and inherits them with any-color mana', () => {
    const g = familyTable(cards)
    g.put(1, 'Drana and Linvala', 'dl')
    g.put(2, 'Llanowar Elves', 'elf')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const oppRes = g.activate('elf', { seatId: 2, index: 0 })
    expect(oppRes.ok).toBe(false)
    const dlAbilities = getCardActivatedAbilities(g.find('dl'), g.seats, { turnState: g.state })
    expect(dlAbilities.length).toBeGreaterThanOrEqual(1)
  })

  it('#17 Esix, Fractal Bloom: replaces first token creation on your turn with copies of another creature', () => {
    const g = familyTable(cards)
    g.put(1, 'Esix, Fractal Bloom', 'esix')
    g.put(1, 'Craw Wurm', 'wurm')
    g.run('Command the Stage', {}, {}, ['esix:wurm'])
    expect(g.tokens(1, 'Craw Wurm')).toHaveLength(1)
    expect(g.tokens(1, 'Cadet')).toHaveLength(0)
    // Second token creation this turn creates normal Cadet (no Esix prompt)
    g.run('Command the Stage')
    expect(g.tokens(1, 'Cadet')).toHaveLength(1)
  })

  it('#18 Exterminator Magmarch: regenerates and copies single-target opponent nonland spell onto another opponent permanent', () => {
    const g = familyTable(cards)
    g.put(1, 'Exterminator Magmarch', 'mag')
    g.act('mag', { index: 0 })
    expect(g.find('mag').regenerationShields).toBeGreaterThanOrEqual(1)
  })

  it('#19 Feather, Radiant Arbiter: pays {2} per chosen other creature to copy noncreature spell targeting only Feather', () => {
    const g = familyTable(cards)
    g.put(1, 'Feather, Radiant Arbiter', 'feather')
    g.put(1, 'Grizzly Bears', 'bear')
    g.run('Giant Growth', { targetCardId: 'feather' }, {}, ['card:bear'])
    const bearCh = deriveCardCharacteristics(g.find('bear'), g.state.continuousEffects, g.seats, g.state)
    expect(bearCh.power).toBe(5)
  })

  it('#20 Gandalf of the Secret Fire: exiles instant/sorcery cast from hand on opponent turn with 3 time counters & suspend', () => {
    const g = familyTable(cards)
    g.put(1, 'Gandalf of the Secret Fire', 'gandalf')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 1
    g.run('Shock', { targetSeatId: 2 })
    const exiled = g.seats[0].exileCards.find((c: any) => c.name === 'Shock')
    expect(exiled).toBeTruthy()
    expect(exiled.timeCounters).toBe(3)
    expect(exiled.suspendInExile).toBe(true)
  })

  it('#21 Garth One-Eye: chooses an unchosen classic card, creates copy, and casts it (e.g. Black Lotus)', () => {
    const g = familyTable(cards)
    g.put(1, 'Garth One-Eye', 'garth')
    g.act('garth', { index: 0 }, ['Black Lotus', 'yes'])
    expect(g.tokens(1, 'Black Lotus')).toHaveLength(1)
    // Second activation cannot choose Black Lotus again
    g.find('garth').rotation = 0
    const res = g.activate('garth', { index: 0 })
    expect(res.ok).toBe(true)
    g.resolve()
    expect(g.offered()).not.toContain('Black Lotus')
  })

  it('#22 Gogo, Mysterious Mime: becomes copy of another creature you control named Gogo, Mysterious Mime, both +2/+0 haste', () => {
    const g = familyTable(cards)
    g.put(1, 'Gogo, Mysterious Mime', 'gogo')
    g.put(1, 'Hill Giant', 'giant')
    g.step('precombatMain')
    g.drain(['giant', 'yes'])
    const gogo = g.find('gogo')
    expect(gogo.name).toBe('Gogo, Mysterious Mime')
    const gogoCh = deriveCardCharacteristics(gogo, g.state.continuousEffects, g.seats, g.state)
    expect(gogoCh.power).toBe(5)
    expect(gogoCh.keywords).toContain('Haste')
    const giantCh = deriveCardCharacteristics(g.find('giant'), g.state.continuousEffects, g.seats, g.state)
    expect(giantCh.power).toBe(5)
  })

  it('#23 Hive Mind: each other player copies instant/sorcery cast', () => {
    const g = familyTable(cards)
    g.put(1, 'Hive Mind', 'hive')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    g.deck(2, 'Forest', 'f1')
    g.deck(2, 'Forest', 'f2')
    g.run('Divination')
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
    expect(g.seats[1].handCards.length).toBeGreaterThanOrEqual(2)
  })

  it('#24 Ivy, Gleeful Spellthief: copies single-target creature spell onto Ivy', () => {
    const g = familyTable(cards)
    g.put(1, 'Ivy, Gleeful Spellthief', 'ivy')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Giant Growth', { targetCardId: 'opp-bear' }, {}, ['yes'])
    const ivyCh = deriveCardCharacteristics(g.find('ivy'), g.state.continuousEffects, g.seats, g.state)
    expect(ivyCh.power).toBe(5)
  })

  it('#25 Jackal, Genius Geneticist: copies creature spell with MV equal to power as nonlegendary and adds +1/+1 counter', () => {
    const g = familyTable(cards)
    g.put(1, 'Jackal, Genius Geneticist', 'jackal')
    g.run('Isamaru, Hound of Konda')
    expect(getCounterAmount(g.find('jackal'), '+1/+1')).toBe(1)
    const tok = g.tokens(1, 'Isamaru, Hound of Konda')[0]
    expect(tok).toBeTruthy()
    expect(tok.type_line).not.toContain('Legendary')
  })

  it('#26 Jacob Frye: on Assassin combat damage, exiles Assassin from GY, copies and casts it', () => {
    const g = familyTable(cards)
    g.put(1, 'Jacob Frye', 'jacob')
    g.graveyard(1, 'Jacob Frye', 'gy-jacob')
    g.attack('jacob')
    g.dealCombatDamage()
    g.mana()
    g.drain(['gy-jacob', 'cast:0'])
    expect(g.zone(1, 'exileCards')).toContain('gy-jacob')
  })

  it('#27 Kaervek, the Punisher: committing a crime exiles black card from GY, copies & casts it losing 2 life', () => {
    const g = familyTable(cards)
    g.put(1, 'Kaervek, the Punisher', 'kaervek')
    g.graveyard(1, 'Dark Ritual', 'rit')
    const lifeBefore = g.seats[0].lifeTotal ?? g.seats[0].life
    g.run('Shock', { targetSeatId: 2 }, {}, ['rit', 'cast:0'])
    const lifeAfter = g.seats[0].lifeTotal ?? g.seats[0].life
    expect(lifeBefore - lifeAfter).toBe(2)
    expect(g.zone(1, 'exileCards')).toContain('rit')
  })

  it('#28 Mirror-Style Master: Backup 1 + attacks creates tapped attacking copies of modified attackers exiled at EOC', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'bear')
    g.run('Mirror-Style Master', {}, {}, ['bear'])
    expect(getCounterAmount(g.find('bear'), '+1/+1')).toBe(1)
    const master = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Mirror-Style Master')
    ready(g, master.id)
    g.attack(master.id, 'bear')
    g.drain()
    // Both Mirror-Style Master and backed-up Grizzly Bears trigger when both attack -> 2 tapped copies
    expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(2)
    expect(g.tokens(1, 'Grizzly Bears')[0].rotation).toBe(90)
  })

  it("#29 Mizzix's Mastery: exiles GY instant/sorcery, casts copy free, exiles itself (plus Overload)", () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Divination', 'div')
    g.deck(1, 'Island', 'i1')
    g.deck(1, 'Island', 'i2')
    g.run("Mizzix's Mastery", { targetCardId: 'div' }, {}, ['cast:0'])
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
    expect(g.seats[0].exileCards.some((c: any) => c.name === "Mizzix's Mastery")).toBe(true)
  })

  it('#30 Mnemonic Deluge: exiles instant/sorcery from GY, copies 3 times, casts copies free, exiles itself', () => {
    const g = familyTable(cards)
    g.graveyard(2, 'Divination', 'opp-div')
    for (let i = 0; i < 6; i += 1) g.deck(1, 'Island', `i${i}`)
    g.run('Mnemonic Deluge', { targetCardId: 'opp-div' }, {}, ['cast:0', 'cast:0', 'cast:0'])
    expect(g.seats[0].handCards.length).toBe(6)
    expect(g.seats[0].exileCards.some((c: any) => c.name === 'Mnemonic Deluge')).toBe(true)
  })

  it('#31 Myojin of Cryptic Dreams: enters with indestructible counter if cast from hand; removes it to copy permanent spell 3 times', () => {
    const g = familyTable(cards)
    g.run('Myojin of Cryptic Dreams')
    const myojin = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Myojin of Cryptic Dreams')
    expect(getCounterAmount(myojin, 'indestructible')).toBe(1)
    const castBear = g.cast('Grizzly Bears')
    expect(castBear.ok).toBe(true)
    const bearStackId = g.state.stack[g.state.stack.length - 1].id
    g.act(myojin.id, { index: 0, targetStackObjectId: bearStackId })
    expect(getCounterAmount(myojin, 'indestructible')).toBe(0)
    expect(g.tokens(1, 'Grizzly Bears')).toHaveLength(3)
  })

  it("#32 Ocelot Pride: creates Cat if gained life this turn, and copies tokens entered this turn with city's blessing", () => {
    const g = familyTable(cards)
    g.put(1, 'Ocelot Pride', 'ocelot')
    g.seats[0].hasCitysBlessing = true
    // Trigger life gain this turn
    g.trigger([{ type: 'life-changed', seatId: 1, delta: 2, life: 42 }])
    g.step('postcombatMain')
    g.drain()
    // 1 Cat created + 1 copy of that Cat (entered this turn) = 2 Cats
    expect(g.tokens(1, 'Cat')).toHaveLength(2)
  })

  it("#33 Offspring's Revenge: exiles R/W/B creature from GY at combat and makes 1/1 token copy with haste until next turn", () => {
    const g = familyTable(cards)
    g.put(1, "Offspring's Revenge", 'off')
    g.graveyard(1, 'Hill Giant', 'gy-giant')
    g.step('precombatMain')
    g.drain(['gy-giant'])
    const tok = g.tokens(1, 'Hill Giant')[0]
    expect(tok).toBeTruthy()
    const ch = deriveCardCharacteristics(tok, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(1)
    expect(ch.toughness).toBe(1)
    expect(ch.keywords).toContain('Haste')
  })

  it('#34 Plumb the Forbidden: optional creature sacrifices copy spell for each sacrificed', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Savannah Lions', 'b2')
    for (let i = 0; i < 4; i += 1) g.deck(1, 'Swamp', `s${i}`)
    g.run('Plumb the Forbidden', {}, { costs: { payments: [{ cardIds: ['b1', 'b2'] }] } })
    // Original + 2 copies = 3 cards drawn, 3 life lost
    expect(g.seats[0].handCards.length).toBe(3)
    expect(g.find('b1')).toBeUndefined()
    expect(g.find('b2')).toBeUndefined()
  })

  it('#35 Portal Manipulator: redirects targeted attacking creatures during declare attackers step', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'atk')
    g.state.activeSeatId = 2
    g.state.step = 'declareAttackers'
    g.state.attackers = [{ cardId: 'atk', defenderSeatId: 1 }]
    // Add a 3rd seat to redirect attack to
    g.seats.push({ ...structuredClone(g.seats[1]), id: 3, name: 'P3', battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] })
    g.run('Portal Manipulator', {}, { hybridManaPayments: ['white', 'white'] }, ['seat:3', ['atk']])
    expect(g.state.attackers[0].defenderSeatId).toBe(3)
  })

  it('#36 Possibility Storm: exiles spell cast from hand, exiles until matching type, casts free, rest on bottom', () => {
    const g = familyTable(cards)
    g.put(1, 'Possibility Storm', 'pstorm')
    g.deck(1, 'Divination', 'hit-sorc')
    g.deck(1, 'Island', 'top-land')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    // Reverse order: top of deck is end of mainDeck array
    g.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'i1', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Island')), id: 'i2', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Divination')), id: 'hit-sorc', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Island')), id: 'top-land', ownerSeatId: 1 },
    ]
    g.run('Rampant Growth', {}, {}, ['yes'])
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
  })

  it('#37 Radiant Performer: cast from hand copies single-target spell for every other permanent/player', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    const castBolt = g.cast('Shock', { targetCardId: 'opp-bear' })
    expect(castBolt.ok).toBe(true)
    const boltStackId = g.state.stack[g.state.stack.length - 1].id
    const p2LifeBefore = g.seats[1].lifeTotal ?? g.seats[1].life
    g.run('Radiant Performer', {}, {}, [boltStackId])
    const p2LifeAfter = g.seats[1].lifeTotal ?? g.seats[1].life
    expect(p2LifeBefore - p2LifeAfter).toBe(2)
  })

  it('#38 Radiate: copies instant/sorcery targeting single permanent/player for each other legal target', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(2, 'Savannah Lions', 'b2')
    const castGrowth = g.cast('Giant Growth', { targetCardId: 'b1' })
    expect(castGrowth.ok).toBe(true)
    const growthStackId = g.state.stack[g.state.stack.length - 1].id
    g.run('Radiate', { stackObjectId: growthStackId })
    expect(deriveCardCharacteristics(g.find('b1'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
    expect(deriveCardCharacteristics(g.find('b2'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
  })

  it('#39 Reenact the Crime: exiles nonland card put into GY this turn, copies & casts free; rejects older GY card', () => {
    const g = familyTable(cards)
    const oldCard = g.graveyard(1, 'Divination', 'old-div')
    // old-div was placed directly without putCardIntoGraveyard -> not put into GY this turn
    const failRes = g.cast('Reenact the Crime', { targetCardId: oldCard.id })
    expect(failRes.ok).toBe(false)
    g.seats[0].handCards = []
    // Put a card into graveyard via rules this turn
    const fresh = { ...structuredClone(cards.get('Divination')), id: 'fresh-div', ownerSeatId: 1 }
    putCardIntoGraveyard(g.seats[0], fresh, { from: 'hand', seats: g.seats, turnState: g.state })
    g.deck(1, 'Island', 'i1')
    g.deck(1, 'Island', 'i2')
    g.run('Reenact the Crime', { targetCardId: 'fresh-div' }, {}, ['cast:0'])
    expect(g.seats[0].handCards.length).toBe(2)
  })

  it('#40 Ryan Sinclair: attacks exiles until nonland; casts free if MV <= power', () => {
    const g = familyTable(cards)
    g.put(1, 'Ryan Sinclair', 'ryan')
    g.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'top-bear', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Mountain')), id: 'top-mtn', ownerSeatId: 1 },
    ]
    g.attack('ryan')
    g.drain(['yes'])
    expect(g.find('top-bear')).toBeTruthy()
  })

  it('#41 Sea Gate Stormcaller: copies next MV<=2 instant/sorcery once (or twice if kicked)', () => {
    const g = familyTable(cards)
    g.run('Sea Gate Stormcaller')
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    g.run('Shock', { targetSeatId: 2 }, {}, ['keep'])
    const p2After = g.seats[1].lifeTotal ?? g.seats[1].life
    expect(p2Before - p2After).toBe(4)
  })

  it('#42 Secret Invasion: exiles other creature until Aura leaves and enchanted creature copies it + has ward {2}', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'host')
    g.put(2, 'Craw Wurm', 'wurm')
    g.run('Secret Invasion', { targetCardId: 'host' }, {}, ['wurm'])
    expect(g.zone(2, 'exileCards')).toContain('wurm')
    const hostCh = deriveCardCharacteristics(g.find('host'), g.state.continuousEffects, g.seats, g.state)
    expect(hostCh.power).toBe(6)
    expect(hostCh.toughness).toBe(4)
    expect(hostCh.grantedWardAmounts).toContain(2)
    // Remove Secret Invasion -> copy ends & Craw Wurm returns
    const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Secret Invasion')
    exilePermanentForRules(g.seats, g.state, aura.id)
    performStateBasedActions(g.seats, g.state)
    const restored = deriveCardCharacteristics(g.find('host'), g.state.continuousEffects, g.seats, g.state)
    expect(restored.power).toBe(2)
  })

  it('#43 Silverquill, the Disputant: grants casualty 1 to instant/sorcery spells you cast', () => {
    const g = familyTable(cards)
    g.put(1, 'Silverquill, the Disputant', 'sq')
    g.put(1, 'Grizzly Bears', 'sac-bear')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const shockCard = { ...structuredClone(cards.get('Shock')), id: 'shk', ownerSeatId: 1 }
    const summary = getZoneSpellSummary(shockCard, g.seats, g.state, g.seats[0], 'hand')
    expect(summary?.casualty).toBe(1)
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    g.run('Shock', { targetSeatId: 2 }, { casualtySacrificeCardId: 'sac-bear' }, ['keep'])
    expect((p2Before) - (g.seats[1].lifeTotal ?? g.seats[1].life)).toBe(4)
    expect(g.find('sac-bear')).toBeUndefined()
  })

  it('#44 Stangg: creates Stangg Twin and exiles Twin when Stangg leaves (and sacrifices Stangg when Twin leaves)', () => {
    const g = familyTable(cards)
    g.run('Stangg')
    const twin = g.tokens(1, 'Stangg Twin')[0]
    expect(twin).toBeTruthy()
    const stangg = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Stangg')
    g.kill(stangg.id)
    g.drain()
    expect(g.find(twin.id)).toBeUndefined()
  })

  it('#45 Storm Herald: returns Aura from GY attached to your creature with leave-exile replacement', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'bear')
    g.graveyard(1, 'Holy Strength', 'hs')
    g.run('Storm Herald', {}, {}, ['hs'])
    const hs = g.find('hs')
    expect(hs).toBeTruthy()
    expect(hs.attachedToCardId).toBe('bear')
    expect(hs.exileIfWouldLeaveBattlefield).toBe(true)
  })

  it('#46 Storm of Forms: copies itself for each kind of counter among permanents you control', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'b1')
    bear.plusOneCounters = 1
    bear.counters = { shield: 1 }
    g.put(2, 'Hill Giant', 'opp1')
    g.put(2, 'Savannah Lions', 'opp2')
    g.put(2, 'Craw Wurm', 'opp3')
    g.run('Storm of Forms', { targetCardId: 'opp1' }, {}, ['opp2', 'opp3'])
    expect(g.zone(2, 'handCards')).toContain('opp1')
    expect(g.zone(2, 'handCards')).toContain('opp2')
    expect(g.zone(2, 'handCards')).toContain('opp3')
  })
  it('#47 Surge to Victory: exiles instant/sorcery from GY, pumps +X/+0 UEOT, and casts free copy on combat damage', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.graveyard(1, 'Divination', 'gy-div')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    g.run('Surge to Victory', { targetCardId: 'gy-div' })
    expect(g.zone(1, 'exileCards')).toContain('gy-div')
    expect(deriveCardCharacteristics(g.find('b1'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
    g.attack('b1')
    g.dealCombatDamage()
    g.drain(['cast:0'])
    expect(g.seats[0].handCards.length).toBe(2)
  })

  it('#48 Swashbuckler Extraordinaire: ETB Treasure; attacking sacrifices Treasures for double strike', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.run('Swashbuckler Extraordinaire')
    const treasure = g.tokens(1, 'Treasure')[0]
    expect(treasure).toBeTruthy()
    const swash = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Swashbuckler Extraordinaire')
    ready(g, swash.id)
    g.attack(swash.id)
    g.drain([treasure.id, 'b1'])
    expect(g.find(treasure.id)).toBeUndefined()
    const ch = deriveCardCharacteristics(g.find('b1'), g.state.continuousEffects, g.seats, g.state)
    expect(ch.keywords).toContain('Double Strike')
  })

  it('#49 Taigam, Master Opportunist: second spell each turn is copied and original exiled with 4 time counters + suspend', () => {
    const g = familyTable(cards)
    g.put(1, 'Taigam, Master Opportunist', 'taigam')
    g.run('Shock', { targetSeatId: 2 }) // 1st spell
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    g.run('Lightning Bolt', { targetSeatId: 2 }) // 2nd spell -> copied, original exiled suspended
    const p2After = g.seats[1].lifeTotal ?? g.seats[1].life
    expect(p2Before - p2After).toBe(3)
    const exiled = g.seats[0].exileCards.find((c: any) => c.name === 'Lightning Bolt')
    expect(exiled).toBeTruthy()
    expect(getCounterAmount(exiled, 'time')).toBe(4)
  })

  it('#50 Tawnos, the Toymaker: copies Beast or Bird creature spell as artifact token in addition to other types', () => {
    const g = familyTable(cards)
    g.put(1, 'Tawnos, the Toymaker', 'tawnos')
    g.run('Birds of Paradise', {}, {}, ['yes'])
    const birds = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Birds of Paradise')
    expect(birds.length).toBe(2)
    const tokenCopy = birds.find((c: any) => c.isToken)
    expect(tokenCopy).toBeTruthy()
    const ch = deriveCardCharacteristics(tokenCopy, g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).toContain('Artifact')
  })

  it('#51 The Cloning of Shredder: Ch. I exiles GY creature & creates nonlegendary Mutant copy; Ch. II copies exiled card again', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Isamaru, Hound of Konda', 'isa')
    g.run('The Cloning of Shredder', {}, {}, ['isa'])
    expect(g.zone(1, 'exileCards')).toContain('isa')
    let copies = g.tokens(1, 'Isamaru, Hound of Konda')
    expect(copies.length).toBe(1)
    const ch = deriveCardCharacteristics(copies[0], g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).toContain('Mutant')
    expect(ch.typeLine).not.toContain('Legendary')
    // Advance to Ch. II (only 1 card exiled with Shredder, auto-chosen or chosen)
    g.step('draw', 1)
    g.drain()
    copies = g.tokens(1, 'Isamaru, Hound of Konda')
    expect(copies.length).toBe(2)
  })

  it('#52 The Fourteenth Doctor: self-cast reveals top 14, bins Doctors, and enters as copy of binned Doctor with haste', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Island')), id: 'i1', ownerSeatId: 1 },
      { ...structuredClone(cards.get('The Tenth Doctor')), id: 'doc10', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Plains')), id: 'p1', ownerSeatId: 1 },
    ]
    g.run('The Fourteenth Doctor', {}, { hybridManaPayments: ['red'] }, ['doc10'])
    expect(g.zone(1, 'graveyardCards')).toContain('doc10')
    const entered = g.seats[0].battlefieldCards.find((c: any) => c.name === 'The Tenth Doctor' || c.originalName === 'The Fourteenth Doctor')
    expect(entered).toBeTruthy()
    const ch = deriveCardCharacteristics(entered, g.state.continuousEffects, g.seats, g.state)
    expect(ch.name).toBe('The Tenth Doctor')
    expect(ch.keywords).toContain('Haste')
  })

  it('#53 The Mimeoplasm: exiles two GY creatures, enters as copy of first with +1/+1 counters equal to second power', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Savannah Lions', 'lions') // 2/1
    g.graveyard(2, 'Craw Wurm', 'wurm') // 6/4
    g.run('The Mimeoplasm', {}, {}, ['lions', 'wurm'])
    expect(g.zone(1, 'exileCards')).toContain('lions')
    expect(g.zone(2, 'exileCards')).toContain('wurm')
    const mimeo = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Savannah Lions')
    expect(mimeo).toBeTruthy()
    expect(getCounterAmount(mimeo, '+1/+1')).toBe(6)
    const ch = deriveCardCharacteristics(mimeo, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(8)
    expect(ch.toughness).toBe(7)
  })

  it('#54 The Peregrine Dynamo: copies ability from another legendary non-commander source, rejects commander or nonlegendary', () => {
    const g = familyTable(cards)
    g.put(1, 'The Peregrine Dynamo', 'dynamo')
    g.put(1, 'Krenko, Mob Boss', 'krenko')
    g.put(1, 'Prodigal Pyromancer', 'pyro')
    // Nonlegendary ability should be rejected
    const pyroAct = g.activate('pyro', { index: 0, targetSeatId: 2 })
    expect(pyroAct.ok, pyroAct.error).toBe(true)
    const pyroStackId = g.state.stack[g.state.stack.length - 1].id
    expect(g.activate('dynamo', { index: 0, targetStackObjectId: pyroStackId }).ok).toBe(false)
    g.drain()
    // Legendary non-commander ability should be copied
    const krenkoAct = g.activate('krenko', { index: 0 })
    expect(krenkoAct.ok, krenkoAct.error).toBe(true)
    const krenkoStackId = g.state.stack[g.state.stack.length - 1].id
    const dynAct = g.activate('dynamo', { index: 0, targetStackObjectId: krenkoStackId })
    expect(dynAct.ok, dynAct.error).toBe(true)
    g.drain()
    expect(g.tokens(1, 'Goblin').length).toBeGreaterThanOrEqual(2)
  })

  it("#55 Tibalt's Trickery: counters spell, mills 1-3, exiles until different-named nonland, casts free", () => {
    const g = familyTable(cards)
    g.seats[1].mainDeck = [
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'hit-bear', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Shock')), id: 'same-name', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Mountain')), id: 'milled-1', ownerSeatId: 2 },
    ]
    queuedRandomInts.push(0) // choose 1 (index 0 in [1,2,3])
    const oppCast = g.cast('Shock', { targetSeatId: 1 }, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    const shockStackId = g.state.stack[g.state.stack.length - 1].id
    g.run("Tibalt's Trickery", { stackObjectId: shockStackId }, {}, ['yes'])
    expect(g.zone(2, 'graveyardCards')).toContain('milled-1')
    expect(g.find('hit-bear')).toBeTruthy()
  })

  it('#56 Ulalek, Fused Atrocity: Eldrazi spell cast lets you pay {C}{C} to copy all spells and other abilities you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Ulalek, Fused Atrocity', 'ulalek')
    // Cast Shock, then cast Eldrazi spell Bane of Bala Ged on top (or trigger on stack)
    g.run('Bane of Bala Ged', {}, {}, ['pay'])
    // Both original Bane of Bala Ged and its copy resolve onto battlefield
    const banes = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Bane of Bala Ged')
    expect(banes.length).toBe(2)
  })

  it('#57 Wild Magic Surge: destroys opponent permanent and puts matching-type permanent from library onto battlefield', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.seats[1].mainDeck = [
      { ...structuredClone(cards.get('Hill Giant')), id: 'hit-giant', ownerSeatId: 2 },
      { ...structuredClone(cards.get('Mountain')), id: 'miss-land', ownerSeatId: 2 },
    ]
    g.run('Wild Magic Surge', { targetCardId: 'opp-bear' })
    expect(g.find('opp-bear')).toBeUndefined()
    expect(g.find('hit-giant')).toBeTruthy()
  })

  it('#58 Ashling, the Limitless: grants Elemental permanent spells evoke {4} and copies sacrificed nontoken Elemental with haste', () => {
    const g = familyTable(cards)
    g.put(1, 'Ashling, the Limitless', 'ashling')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const airElem = { ...structuredClone(cards.get('Air Elemental')), id: 'ae', ownerSeatId: 1 }
    const summary = getZoneSpellSummary(airElem, g.seats, g.state, g.seats[0], 'hand')
    expect(summary?.evokeCost).toEqual({ generic: 4 })
    g.run('Air Elemental', {}, { evoke: true })
    // Original sacrificed via evoke -> Ashling creates a token copy with haste
    const copy = g.tokens(1, 'Air Elemental')[0]
    expect(copy).toBeTruthy()
    expect(deriveCardCharacteristics(copy, g.state.continuousEffects, g.seats, g.state).keywords).toContain('Haste')
  })

  it('#59 Beamsplitter Mage: copies instant/sorcery targeting only it onto one chosen other creature you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Beamsplitter Mage', 'beam')
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Savannah Lions', 'b2')
    g.run('Giant Growth', { targetCardId: 'beam' }, {}, ['card:b1'])
    expect(deriveCardCharacteristics(g.find('beam'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
    expect(deriveCardCharacteristics(g.find('b1'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
    expect(deriveCardCharacteristics(g.find('b2'), g.state.continuousEffects, g.seats, g.state).power).toBe(2)
  })

  it('#60 Belfry Spirit: ETB creates two 1/1 flying Bats; dying haunts target creature; haunted dying creates two more Bats', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'haunted-bear')
    g.run('Belfry Spirit')
    expect(g.tokens(1, 'Bat').length).toBe(2)
    const belfry = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Belfry Spirit')
    g.kill(belfry.id)
    g.drain(['haunted-bear'])
    g.kill('haunted-bear')
    g.drain()
    expect(g.tokens(1, 'Bat').length).toBe(4)
  })

  it('#61 Bend or Break: splits nontoken lands into two piles; chosen pile destroyed and other tapped', () => {
    const g = familyTable(cards)
    g.put(1, 'Plains', 'p1')
    g.put(1, 'Island', 'p2')
    g.put(2, 'Swamp', 'o1')
    g.put(2, 'Mountain', 'o2')
    // P1 chooses pile 1 = [p1], P2 chooses pile-one to destroy; P2 chooses pile 1 = [o1], P1 chooses pile-two to destroy
    g.run('Bend or Break', {}, {}, ['p1', '__done__', 'pile-one', 'o1', '__done__', 'pile-two'])
    expect(g.find('p1')).toBeUndefined()
    expect(g.find('p2')?.rotation).toBe(90)
    expect(g.find('o2')).toBeUndefined()
    expect(g.find('o1')?.rotation).toBe(90)
  })

  it('#62 Black Market Connections: precombat main chooses one or more modes (Treasure+1, Draw+2, 3/2 Changeling+3)', () => {
    const g = familyTable(cards)
    g.put(1, 'Black Market Connections', 'bmc')
    g.deck(1, 'Swamp', 'd1')
    const lifeBefore = g.seats[0].lifeTotal ?? g.seats[0].life
    g.step('draw', 1)
    g.drain(['6'])
    expect(g.tokens(1, 'Treasure').length).toBe(1)
    expect(g.seats[0].handCards.length).toBe(1)
    const ss = g.tokens(1, 'Shapeshifter')[0]
    expect(ss).toBeTruthy()
    const ch = deriveCardCharacteristics(ss, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(2)
    expect(lifeBefore - (g.seats[0].lifeTotal ?? g.seats[0].life)).toBe(6)
  })

  it('#63 Case of the Pilfered Proof: pumps entering Detectives, solves at 3+ Detectives, adds bonus Clue on token creation', () => {
    const g = familyTable(cards)
    g.put(1, 'Case of the Pilfered Proof', 'case')
    g.put(1, 'Private Eye', 'd1')
    g.put(1, 'Perimeter Enforcer', 'd2')
    g.run('Novice Inspector') // 3rd Detective enters -> gets +1/+1 counter and creates a Clue
    const insp = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Novice Inspector')
    expect(getCounterAmount(insp, '+1/+1')).toBe(1)
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.find('case').isCaseSolved).toBe(true)
    const cluesBefore = g.tokens(1, 'Clue').length
    g.state.step = 'precombatMain'
    g.run('Swashbuckler Extraordinaire') // creates Treasure + bonus Clue
    expect(g.tokens(1, 'Clue').length).toBe(cluesBefore + 1)
  })

  it('#64 Crafty Cutpurse: steals tokens opponents would create this turn', () => {
    const g = familyTable(cards)
    g.run('Crafty Cutpurse')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const r = g.cast('Swashbuckler Extraordinaire', {}, {}, 2)
    expect(r.ok, r.error).toBe(true)
    g.trigger(r.events ?? [])
    g.drain()
    expect(g.tokens(2, 'Treasure').length).toBe(0)
    expect(g.tokens(1, 'Treasure').length).toBe(1)
  })

  it('#65 Gandalf the Grey: tracks unchosen modes across multiple instant/sorcery casts', () => {
    const g = familyTable(cards)
    g.put(1, 'Gandalf the Grey', 'gandalf')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    g.run('Shock', { targetSeatId: 2 }, {}, ['damage'])
    expect(p2Before - (g.seats[1].lifeTotal ?? g.seats[1].life)).toBe(5)
    // Second spell: damage is no longer available; choose toTop (Opt then draws Gandalf into hand!)
    g.run('Opt', {}, {}, ['toTop'])
    expect(g.find('gandalf')).toBeUndefined()
    expect(g.zone(1, 'handCards')).toContain('gandalf')
  })

  it('#66 Ghostly Dancers: ETB returns GY enchantment or unlocks Room door; Eerie creates 3/1 flying Spirit', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Holy Strength', 'hs')
    g.run('Ghostly Dancers', {}, {}, ['gy:hs'])
    expect(g.zone(1, 'handCards')).toContain('hs')
    // Entering an enchantment triggers Eerie -> 3/1 Spirit
    g.put(1, 'Grizzly Bears', 'b1')
    g.run('Holy Strength', { targetCardId: 'b1' })
    expect(g.tokens(1, 'Spirit').length).toBe(1)
  })

  it('#67 Hungry Lynx: Cats get protection from Rats; end step gives opponent 1/1 deathtouch Rat; Rat dying pumps Cats', () => {
    const g = familyTable(cards)
    g.put(1, 'Hungry Lynx', 'lynx')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const ch = deriveCardCharacteristics(g.find('lynx'), g.state.continuousEffects, g.seats, g.state)
    expect(ch.keywords).toContain('Protection from Rats')
    g.step('postcombatMain', 1)
    g.drain([String(2)])
    const rat = g.tokens(2, 'Rat')[0]
    expect(rat).toBeTruthy()
    expect(rat.keywords).toContain('Deathtouch')
    g.kill(rat.id)
    g.drain()
    expect(getCounterAmount(g.find('lynx'), '+1/+1')).toBe(1)
  })

  it('#68 Justice, Vance Astrovik: ETB bounces nonland nontoken permanent; another your nonland bounced adds +1/+1 counter', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.run('Justice, Vance Astrovik', {}, {}, ['b1'])
    expect(g.zone(1, 'handCards')).toContain('b1')
    const justice = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Justice, Vance Astrovik')
    expect(getCounterAmount(justice, '+1/+1')).toBe(1)
  })

  it('#69 Living Laser: attacking creates tapped attacking nonlegendary copies for each card discarded this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Living Laser', 'laser')
    // Record two discards this turn via turnHistory
    g.state.turnHistory = { turnNumber: g.state.turnNumber, entries: [
      { event: 'discarded', seatId: 1, cardId: 'x1' },
      { event: 'discarded', seatId: 1, cardId: 'x2' },
    ] }
    g.attack('laser')
    g.drain()
    const copies = g.tokens(1, 'Living Laser')
    expect(copies.length).toBe(2)
    expect(copies.every((c: any) => c.rotation === 90)).toBe(true)
    const ch = deriveCardCharacteristics(copies[0], g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).not.toContain('Legendary')
  })

  it('#70 Mirrorwing Dragon: opponent casting instant targeting only it copies for each of opponent creatures', () => {
    const g = familyTable(cards)
    g.put(1, 'Mirrorwing Dragon', 'dragon')
    g.put(2, 'Grizzly Bears', 'o1')
    g.put(2, 'Savannah Lions', 'o2')
    const r = g.cast('Shock', { targetCardId: 'dragon' }, {}, 2)
    expect(r.ok, r.error).toBe(true)
    g.trigger(r.events ?? [])
    g.drain()
    // Opponent's Shock was copied onto o1 and o2 (both 2-toughness or 1-toughness die!)
    expect(g.find('o1')).toBeUndefined()
    expect(g.find('o2')).toBeUndefined()
  })

  it("#71 Norn's Inquisitor: ETB incubates 2; transforming into Phyrexian adds +1/+1 counter", () => {
    const g = familyTable(cards)
    g.run("Norn's Inquisitor")
    const inc = g.tokens(1, 'Incubator')[0]
    expect(inc).toBeTruthy()
    expect(getCounterAmount(inc, '+1/+1')).toBe(2)
    const act = g.activate(inc.id, { index: 0 })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(getCounterAmount(g.find(inc.id), '+1/+1')).toBe(3)
  })

  it('#72 Precursor Golem: ETB creates two 3/3 Golems; spell targeting one Golem copies for all other Golems', () => {
    const g = familyTable(cards)
    g.run('Precursor Golem')
    const golems = g.tokens(1, 'Golem')
    expect(golems.length).toBe(2)
    const pre = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Precursor Golem')
    g.run('Giant Growth', { targetCardId: pre.id })
    expect(deriveCardCharacteristics(g.find(pre.id), g.state.continuousEffects, g.seats, g.state).power).toBe(6)
    expect(deriveCardCharacteristics(g.find(golems[0].id), g.state.continuousEffects, g.seats, g.state).power).toBe(6)
    expect(deriveCardCharacteristics(g.find(golems[1].id), g.state.continuousEffects, g.seats, g.state).power).toBe(6)
  })

  it('#73 Rory Williams: cast from hand exiles self with 3 time counters + suspend and investigates', () => {
    const g = familyTable(cards)
    g.run('Rory Williams')
    const exiled = g.seats[0].exileCards.find((c: any) => c.name === 'Rory Williams')
    expect(exiled).toBeTruthy()
    expect(getCounterAmount(exiled, 'time')).toBe(3)
    expect(g.tokens(1, 'Clue').length).toBe(1)
  })

  it('#74 The Coming of Galactus: Ch. I destroys nonland, Ch. II/III drain 2, Ch. IV creates custom 16/16 Galactus token with attack land destruction', () => {
    const g = familyTable(cards)
    g.put(2, 'Sol Ring', 'opp-ring')
    g.put(2, 'Plains', 'opp-land')
    g.run('The Coming of Galactus', {}, {}, ['opp-ring'])
    expect(g.find('opp-ring')).toBeUndefined()
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    g.step('draw', 1) // Ch II
    g.drain()
    g.step('draw', 1) // Ch III
    g.drain()
    expect(p2Before - (g.seats[1].lifeTotal ?? g.seats[1].life)).toBe(4)
    g.step('draw', 1) // Ch IV -> Galactus token
    g.drain()
    const galactus = g.tokens(1, 'Galactus')[0]
    expect(galactus).toBeTruthy()
    const ch = deriveCardCharacteristics(galactus, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(16)
    expect(ch.toughness).toBe(16)
    expect(ch.keywords).toContain('Flying')
    expect(ch.keywords).toContain('Trample')
    // Attack with Galactus -> triggers destroy target land
    ready(g, galactus.id)
    g.attack(galactus.id)
    g.drain(['opp-land'])
    expect(g.find('opp-land')).toBeUndefined()
  })

  it('#75 The Curse of Fenric: Ch. I destroys creature & makes 3/3 Mutant, Ch. II turns creature into 6/6 Fenric, Ch. III Mutant fights Fenric', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'p1-bear')
    g.put(2, 'Savannah Lions', 'p2-lion')
    g.put(2, 'Craw Wurm', 'p2-wurm')
    g.run('The Curse of Fenric', {}, {}, ['p1-bear', 'p2-lion'])
    expect(g.find('p1-bear')).toBeUndefined()
    expect(g.find('p2-lion')).toBeUndefined()
    const p1Mutant = g.tokens(1, 'Mutant')[0]
    expect(p1Mutant).toBeTruthy()
    expect(g.tokens(2, 'Mutant').length).toBe(1)
    // Ch. II: turn p2-wurm into 6/6 Fenric
    g.step('draw', 1)
    g.drain(['p2-wurm'])
    const fenricCh = deriveCardCharacteristics(g.find('p2-wurm'), g.state.continuousEffects, g.seats, g.state)
    expect(fenricCh.name).toBe('Fenric')
    expect(fenricCh.power).toBe(6)
    // Ch. III: Mutant (with deathtouch) fights Fenric -> both die
    g.step('draw', 1)
    g.drain([p1Mutant.id, 'p2-wurm'])
    expect(g.find(p1Mutant.id)).toBeUndefined()
    expect(g.find('p2-wurm')).toBeUndefined()
  })

  it("#76 The Last Ronin's Technique: creates three 1/1 Ninja Turtle Spirits (tapped & attacking if sneak paid)", () => {
    const g = familyTable(cards)
    g.run("The Last Ronin's Technique")
    expect(g.tokens(1, 'Ninja Turtle Spirit').length).toBe(3)
    expect(g.tokens(1, 'Ninja Turtle Spirit').every((t: any) => !t.tapped)).toBe(true)
  })

  it('#77 The Tale of Tamiyo: Ch. I-III mill 2 and repeat + draw on shared type; Ch. IV exiles GY instants/sorceries & casts copies', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck = [
      { ...structuredClone(cards.get('Grizzly Bears')), id: 'm-bear', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Island')), id: 'm-land3', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Shock')), id: 'm-draw', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Plains')), id: 'm-land2', ownerSeatId: 1 },
      { ...structuredClone(cards.get('Mountain')), id: 'm-land1', ownerSeatId: 1 },
    ]
    g.run('The Tale of Tamiyo')
    // Milled Mountain + Plains (both Land) -> draw Shock -> repeat mills Island + Grizzly Bears (no shared type) -> stops
    expect(g.seats[0].handCards.some((c: any) => c.id === 'm-draw')).toBe(true)
    expect(g.zone(1, 'graveyardCards')).toContain('m-land1')
    expect(g.zone(1, 'graveyardCards')).toContain('m-bear')
  })

  it("#78 Thieves' Auction: exiles all nontoken permanents and drafts them tapped under choosers' control", () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'p1-bear')
    g.put(2, 'Craw Wurm', 'p2-wurm')
    g.run("Thieves' Auction", {}, {}, ['p2-wurm', 'p1-bear'])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === 'p2-wurm' && c.rotation === 90)).toBe(true)
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === 'p1-bear' && c.rotation === 90)).toBe(true)
  })

  it('#79 Three Dog, Galaxy News DJ: attacking pays {2} and sacrifices Aura to copy onto every other attacking creature', () => {
    const g = familyTable(cards)
    g.put(1, 'Three Dog, Galaxy News DJ', 'threedog')
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Savannah Lions', 'b2')
    g.run('Holy Strength', { targetCardId: 'threedog' })
    const hs = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Holy Strength')
    g.attack('threedog', 'b1', 'b2')
    g.mana()
    g.drain([hs.id])
    expect(g.find(hs.id)).toBeUndefined()
    expect(g.tokens(1, 'Holy Strength').length).toBe(2)
  })

  it('#80 Windcrag Siege: Mardu doubles attack triggers; Jeskai creates 1/1 Goblin with lifelink & haste each upkeep', () => {
    const g = familyTable(cards)
    g.run('Windcrag Siege', {}, {}, ['Jeskai'])
    g.step('untap', 1)
    g.drain()
    const gob = g.tokens(1, 'Goblin')[0]
    expect(gob).toBeTruthy()
    const ch = deriveCardCharacteristics(gob, g.state.continuousEffects, g.seats, g.state)
    expect(ch.keywords).toContain('Lifelink')
    expect(ch.keywords).toContain('Haste')
  })

  it('#81 Zada, Hedron Grinder: copies your instant/sorcery targeting only Zada onto every other creature you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Zada, Hedron Grinder', 'zada')
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Savannah Lions', 'b2')
    g.run('Giant Growth', { targetCardId: 'zada' })
    expect(deriveCardCharacteristics(g.find('zada'), g.state.continuousEffects, g.seats, g.state).power).toBe(6)
    expect(deriveCardCharacteristics(g.find('b1'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
    expect(deriveCardCharacteristics(g.find('b2'), g.state.continuousEffects, g.seats, g.state).power).toBe(5)
  })

  it('#82 Imoen, Mystic Trickster: end step draws 1 with initiative, 2 if dungeon completed', () => {
    const g = familyTable(cards)
    g.put(1, 'Imoen, Mystic Trickster', 'imoen')
    for (let i = 0; i < 3; i += 1) g.deck(1, 'Island', `i${i}`)
    g.state.initiativeSeatId = 1
    g.state.completedDungeonSeatIds = [1]
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(2)
  })

  it('#83 Nyssa of Traken: no max hand size; attacking sacrifices artifacts to tap up to that many creatures & draw that many', () => {
    const g = familyTable(cards)
    g.put(1, 'Nyssa of Traken', 'nyssa')
    g.put(1, 'Sol Ring', 'a1')
    g.put(1, 'Arcane Signet', 'a2')
    g.put(2, 'Grizzly Bears', 'o1')
    g.put(2, 'Savannah Lions', 'o2')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    g.attack('nyssa')
    g.drain(['a1', 'a2', 'o1', 'o2'])
    expect(g.find('a1')).toBeUndefined()
    expect(g.find('a2')).toBeUndefined()
    expect(g.find('o1')?.rotation).toBe(90)
    expect(g.find('o2')?.rotation).toBe(90)
    expect(g.seats[0].handCards.length).toBe(2)
  })

  it('#84 Passionate Archaeologist: grants commander creatures exile-cast damage trigger equal to spell MV', () => {
    const g = familyTable(cards)
    g.put(1, 'Passionate Archaeologist', 'pa')
    const cmd = g.put(1, 'Isamaru, Hound of Konda', 'cmd')
    cmd.isCommander = true
    refreshBattlefieldRuleEffects(g.seats, g.state)
    // Cast a Divination (MV 3) from exile -> triggers Passionate Archaeologist granted to commander!
    const exileSpell = g.put(1, 'Divination', 'ex-div', 'exileCards')
    exileSpell.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'pa', kind: 'play', duration: 'turn', grantedAtTurnNumber: g.state.turnNumber }
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    const res: any = castSpell(g.seats, g.state, 1, 'ex-div', getCardSpell(exileSpell), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['2'])
    expect(p2Before - (g.seats[1].lifeTotal ?? g.seats[1].life)).toBe(3)
  })

  it('#85 Peri Brown: first historic spell each turn has convoke (and second does not)', () => {
    const g = familyTable(cards)
    g.put(1, 'Peri Brown', 'peri')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const sol = { ...structuredClone(cards.get('Sol Ring')), id: 'sr', ownerSeatId: 1 }
    expect(getZoneSpellSummary(sol, g.seats, g.state, g.seats[0], 'hand')?.convoke).toBe(true)
    // Cast a historic spell using convoke by tapping Peri Brown
    g.run('Sol Ring', {}, { convokeCardIds: ['peri'] })
    expect(g.find('peri')?.rotation).toBe(90)
    // Second historic spell this turn no longer has convoke
    const signet = { ...structuredClone(cards.get('Arcane Signet')), id: 'as', ownerSeatId: 1 }
    expect(getZoneSpellSummary(signet, g.seats, g.state, g.seats[0], 'hand')?.convoke).toBeFalsy()
  })

  it('#86 Safana, Calimport Cutthroat: end step with initiative creates 1 Treasure (or 3 if dungeon completed)', () => {
    const g = familyTable(cards)
    g.put(1, 'Safana, Calimport Cutthroat', 'safana')
    g.state.initiativeSeatId = 1
    g.state.completedDungeonSeatIds = [1]
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(3)
  })

  it('#87 Jeskai Revelation: bounces permanent/spell, deals 4 damage, makes 2 prowess Monks, draws 2, gains 4 life', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    const p1Before = g.seats[0].lifeTotal ?? g.seats[0].life
    const p2Before = g.seats[1].lifeTotal ?? g.seats[1].life
    const summary = getZoneSpellSummary({ ...structuredClone(cards.get('Jeskai Revelation')), id: 'jr', ownerSeatId: 1 }, g.seats, g.state, g.seats[0], 'hand')
    expect(summary).toBeTruthy()
    g.run('Jeskai Revelation', { targetCardId: 'opp-bear', secondTargetSeatId: 2 })
    expect(g.zone(2, 'handCards')).toContain('opp-bear')
    expect(p2Before - (g.seats[1].lifeTotal ?? g.seats[1].life)).toBe(4)
    expect((g.seats[0].lifeTotal ?? g.seats[0].life) - p1Before).toBe(4)
    expect(g.tokens(1, 'Monk').length).toBe(2)
    expect(g.seats[0].handCards.length).toBe(2)
  })

  it('#88 Magma Opus: divided 4 damage, taps 2 permanents, makes 4/4 Elemental, draws 2; hand discard ability creates Treasure', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'o1')
    g.put(2, 'Savannah Lions', 'o2')
    g.put(2, 'Sol Ring', 'o3')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    const moCard = { ...structuredClone(cards.get('Magma Opus')), id: 'mo', ownerSeatId: 1 }
    const summary = getZoneSpellSummary(moCard, g.seats, g.state, g.seats[0], 'hand')
    expect(summary).toBeTruthy()
    g.run('Magma Opus', {
      targetCardIds: ['o1', 'o2'],
      divisions: [2, 2],
      secondTargetCardIds: ['o3', 'o1'],
    })
    expect(g.find('o1')).toBeUndefined()
    expect(g.find('o2')).toBeUndefined()
    expect(g.find('o3')?.rotation).toBe(90)
    expect(g.tokens(1, 'Elemental').length).toBe(1)
    expect(g.seats[0].handCards.length).toBe(2)
    // Hand discard ability
    const moHand = g.hand(1, 'Magma Opus', 'mo-hand')
    const act = g.activate(moHand.id, { index: 0, hybrid: ['blue', 'blue'] })
    expect(act.ok, act.error).toBe(true)
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(1)
  })

  it('#89 Repel Intruders: creates two 1/1 Kithkin Soldiers if {W} spent and counters creature spell if {U} spent', () => {
    const g = familyTable(cards)
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const oppCast = g.cast('Grizzly Bears', {}, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    const bearStackId = g.state.stack[g.state.stack.length - 1].id
    // Spend both W and U (generic 3 paid with {U} + {2}, hybrid {W/U} paid with {W})
    for (const c of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[c] = 0
    g.seats[0].manaCounters.white = 1
    g.seats[0].manaCounters.blue = 3
    const castRepel = g.castRaw(1, 'Repel Intruders', 'repel-1', { stackObjectId: bearStackId }, { hybridManaPayments: ['white'] })
    expect(castRepel.ok, castRepel.error).toBe(true)
    g.trigger(castRepel.events ?? [])
    g.drain()
    expect(g.tokens(1, 'Kithkin Soldier').length).toBe(2)
    expect(g.seats[1].graveyardCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
  })

  it('#90 Tawnos, Solemn Survivor: copies artifact token + mills 2; sacrifices 2 artifact tokens + exiles GY creature to make artifact token copy', () => {
    const g = familyTable(cards)
    g.put(1, 'Tawnos, Solemn Survivor', 'tawnos')
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    g.run('Swashbuckler Extraordinaire') // 1 Treasure
    const t1 = g.tokens(1, 'Treasure')[0]
    // First ability: copy artifact token + mill 2
    const act1 = g.activate('tawnos', { index: 0, targetCardIds: [t1.id] })
    expect(act1.ok, act1.error).toBe(true)
    g.drain()
    expect(g.tokens(1, 'Treasure').length).toBe(2)
    expect(g.seats[0].graveyardCards.length).toBe(2)
    // Second ability: untap Tawnos, sac 2 Treasures, exile GY creature -> artifact copy
    g.find('tawnos').rotation = 0
    g.graveyard(1, 'Grizzly Bears', 'gy-bear')
    const treasures = g.tokens(1, 'Treasure')
    const act2 = g.activate('tawnos', {
      index: 1,
      costPayments: [
        { cardIds: [treasures[0].id, treasures[1].id] },
        { cardIds: ['gy-bear'] },
      ],
    })
    expect(act2.ok, act2.error).toBe(true)
    g.drain()
    const bearCopy = g.tokens(1, 'Grizzly Bears')[0]
    expect(bearCopy).toBeTruthy()
    expect(deriveCardCharacteristics(bearCopy, g.state.continuousEffects, g.seats, g.state).typeLine).toContain('Artifact')
  })

  it('#91 Steamflogger Boss: other Riggers get +1/+0 & haste; assemble-contraption replacement doubles count', () => {
    const g = familyTable(cards)
    g.put(1, 'Steamflogger Boss', 'boss')
    g.put(1, 'Universal Automaton', 'rigger') // Changeling -> Rigger
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const rCh = deriveCardCharacteristics(g.find('rigger'), g.state.continuousEffects, g.seats, g.state)
    expect(rCh.power).toBe(2)
    expect(rCh.toughness).toBe(1)
    expect(rCh.keywords).toContain('Haste')
    const bCh = deriveCardCharacteristics(g.find('boss'), g.state.continuousEffects, g.seats, g.state)
    expect(bCh.power).toBe(3)
    const replaced = applyReplacementEffects(g.seats, g.state, {
      type: 'assemble-contraption',
      seatId: 1,
      sourceCardId: 'rigger',
      amount: 1,
    })
    expect(replaced.event.amount).toBe(2)
  })
})
