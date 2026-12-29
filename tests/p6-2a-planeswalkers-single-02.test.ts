import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

await import('../server/engine/index.mjs')
const { withCardFaceFacts } = await import('../server/faces/face-facts.mjs')
const { openReadOnlySqlite } = await import('../server/sqlite-compat.mjs')
const {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} = await import('../server/card-rules.mjs')
const { advanceCombatStep, advanceTurnWithCombat, declareAttacker } = await import('../server/combat-rules.mjs')
const { activateLandAbility, castSpell, playBasicLand } = await import('../server/rules-engine.mjs')
const { resolveLandcycling } = await import('../server/table/library-actions.mjs')
const { deriveCardCharacteristics } = await import('../server/rules-characteristics.mjs')
const { getCounterAmount } = await import('../server/rules-state/rules-counters.mjs')
const { performStateBasedActions } = await import('../server/rules-state.mjs')
const { familyTable } = await import('./support/family-table')

const ALL_65_NAMES = [
  'Ajani Steadfast',
  'Aminatou, the Fateshifter',
  'Ashiok, Dream Render',
  'Basri Ket',
  "Calix, Destiny's Hand",
  'Chandra, Fire Artisan',
  "Chandra, Flame's Catalyst",
  'Chandra, Pyromaster',
  'Comet, Stellar Pup',
  'Dack Fayden',
  'Domri, Anarch of Bolas',
  'Domri, Chaos Bringer',
  'Dovin Baan',
  'Dovin, Hand of Control',
  'Ellywick Tumblestrum',
  'Garruk, Apex Predator',
  'Garruk, Curse Breaker',
  'Geyadrone Dihada',
  'Gideon Jura',
  'Gideon of the Trials',
  'Huatli, Warrior Poet',
  'Jace, Mirror Mage',
  'Jace, Multiverse Architect',
  'Jace, Wielder of Mysteries',
  'Jaya Ballard',
  'Jeska, Thrice Reborn',
  'Kaito, Bane of Nightmares',
  'Kasmina, Enigma Sage',
  'Kaya, Ghost Assassin',
  'Kaya the Inexorable',
  'Kiora, the Crashing Wave',
  'Koth of the Hammer',
  'Liliana of the Dark Realms',
  'Liliana, Untouched by Death',
  'Lolth, Spider Queen',
  'Lukka, Coppercoat Outcast',
  'Narset, Parter of Veils',
  'Narset Transcendent',
  'Nicol Bolas, Dragon-God',
  'Nissa, Genesis Mage',
  'Nissa, Steward of Elements',
  'Oko, Thief of Crowns',
  'Rowan Kenrith',
  'Saheeli, the Gifted',
  'Sivitri, Dragon Master',
  'Tamiyo, Collector of Tales',
  'Tamiyo, Field Researcher',
  'Teferi, Master of Time',
  'Teferi, Temporal Archmage',
  'Teferi, Time Raveler',
  'Teferi, Timeless Voyager',
  'Teferi, Who Slows the Sunset',
  'Tevesh Szat, Doom of Fools',
  'Teyo, Geometric Tactician',
  'Tezzeret, Betrayer of Flesh',
  'Tezzeret, Cruel Machinist',
  'The Eternal Wanderer',
  'The Wandering Emperor',
  'Tyvar Kell',
  'Ugin, the Ineffable',
  'Urza, Planeswalker',
  'Vivien, Champion of the Wilds',
  "Vraska, Betrayal's Sting",
  'Wrenn and Realmbreaker',
  'Wrenn and Six',
]

const SUPPORT_NAMES = [
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest',
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Llanowar Elves',
  'Elvish Visionary', 'Isamaru, Hound of Konda', 'Shivan Dragon', 'Walking Corpse',
  'Prodigal Sorcerer', 'Ornithopter', 'Memnite',
  'Sol Ring', 'Darksteel Relic', 'Icy Manipulator', "Smuggler's Copter",
  'Pacifism', 'Glorious Anthem',
  'Lightning Bolt', 'Shock', 'Opt', 'Divination', 'Giant Growth', 'Counterspell',
  'Swords to Plowshares', 'Rampant Growth', 'Path to Exile', 'Mind Rot', 'Diabolic Edict', 'Disenchant',
  'Jace Beleren', 'Chandra, Torch of Defiance', 'Ajani Goldmane',
]

const LOST_MINE_ORACLE = 'Cave Entrance — Scry 1. (Leads to: Goblin Lair, Mine Tunnels)\nGoblin Lair — Create a 1/1 red Goblin creature token. (Leads to: Storeroom, Dark Pool)\nMine Tunnels — Create a Treasure token. (Leads to: Dark Pool, Fungi Cavern)\nStoreroom — Put a +1/+1 counter on target creature. (Leads to: Temple of Dumathoin)\nDark Pool — Each opponent loses 1 life and you gain 1 life. (Leads to: Temple of Dumathoin)\nFungi Cavern — Target creature gets -4/-0 until your next turn. (Leads to: Temple of Dumathoin)\nTemple of Dumathoin — Draw a card.'

async function loadCatalogMap(names: string[]) {
  const db = await openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
  try {
    const map = new Map<string, any>()
    const stmt = db.prepare(`
      SELECT cards.id, cards.name, cards.type_line, cards.scryfall_uri, cards.cmc, cards.mana_cost, cards.colors, cards.keywords,
        cards.keyword_values, cards.keyword_costs, cards.loyalty, cards.defense, cards.oracle_text, cards.power, cards.toughness,
        cards.produced_mana, cards.legalities, cards.card_faces, cards.all_parts
      FROM cards
      JOIN card_names ON card_names.card_id = cards.id
      WHERE card_names.name_key = ? AND cards.name = ?
        AND cards.type_line != 'Card'
        AND cards.type_line NOT LIKE 'Card //%'
      ORDER BY CASE
        WHEN cards.legalities LIKE '%"legal"%' OR cards.legalities LIKE '%"banned"%' OR cards.legalities LIKE '%"restricted"%' THEN 0
        ELSE 1
      END, cards.released_at DESC
      LIMIT 1
    `)
    for (const name of [...new Set(names)]) {
      const row: any = stmt.get(name.toLocaleLowerCase('en'), name)
      if (!row) throw new Error(`Missing catalog card: ${name}`)
      const card = withCardFaceFacts({
        id: String(row.id),
        name: String(row.name),
        type_line: String(row.type_line ?? ''),
        scryfall_uri: row.scryfall_uri ?? null,
        cmc: Number(row.cmc),
        mana_cost: row.mana_cost ?? null,
        colors: row.colors ? JSON.parse(row.colors) : [],
        keywords: row.keywords ? JSON.parse(row.keywords) : [],
        keywordValues: row.keyword_values ? JSON.parse(row.keyword_values) : {},
        keywordCosts: row.keyword_costs ? JSON.parse(row.keyword_costs) : {},
        loyalty: row.loyalty ?? null,
        defense: row.defense ?? null,
        oracle_text: row.oracle_text ?? '',
        power: row.power ?? null,
        toughness: row.toughness ?? null,
        produced_mana: row.produced_mana ? JSON.parse(row.produced_mana) : [],
        legalities: row.legalities ? JSON.parse(row.legalities) : {},
        card_faces: row.card_faces ? JSON.parse(row.card_faces) : [],
        all_parts: row.all_parts ? JSON.parse(row.all_parts) : [],
        tokens: [],
      })
      map.set(name, card)
    }
    return map
  } finally {
    db.close()
  }
}

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCatalogMap([...ALL_65_NAMES, ...SUPPORT_NAMES])
}, 30_000)

function setupTable() {
  const t = familyTable(cards)
  const chars = (card: any) => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    return deriveCardCharacteristics(card, t.state.continuousEffects ?? [], t.seats, t.state) as any
  }
  const hand = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'handCards')
  const deck = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'mainDeck')
  const clearDeck = (seatId: number) => {
    t.seats[seatId - 1].mainDeck = []
    t.seats[seatId - 1].mainDeckCount = 0
  }
  const topOfDeck = (seatId: number) => {
    const d = t.seats[seatId - 1].mainDeck
    return d[d.length - 1]
  }
  const bottomOfDeck = (seatId: number) => t.seats[seatId - 1].mainDeck[0]
  const gy = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'graveyardCards')
  const exile = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'exileCards')
  const cnt = (card: any, type: string) => getCounterAmount(card, type)
  const addDungeon = (seatId: number) => {
    const card = {
      id: `dungeon-${seatId}`,
      name: 'Lost Mine of Phandelver',
      type_line: 'Dungeon',
      oracle_text: LOST_MINE_ORACLE,
      mana_cost: '',
      cmc: 0,
      colors: [],
      keywords: [],
      card_faces: [],
      tokens: [],
      ownerSeatId: seatId,
      rotation: 0,
      x: 0,
      y: 0,
    }
    t.seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const putPW = (seatId: number, name: string, id: string, loyalty?: number) => {
    const c = t.put(seatId, name, id)
    const base = loyalty ?? Number(c.loyalty ?? 3)
    if (base > 0) c.numberCounter = base
    return c
  }
  const setMana = (seatId: number, pool: Partial<Record<string, number>>) => {
    const seat = t.seats[seatId - 1]
    for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
    for (const [k, v] of Object.entries(pool)) {
      const key = k === 'generic' ? 'colorless' : k
      seat.manaCounters[key] = (seat.manaCounters[key] ?? 0) + (v ?? 0)
    }
  }
  const activate = (cardId: string, options: any = {}) => {
    if (!options.keepMana) t.mana()
    const seatId = options.seatId ?? 1
    if (!options.keepPriority) t.state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(t.seats, t.state)
    return (activateLandAbility as any)(
      t.seats, t.state, seatId, cardId, options.index ?? 0,
      options.targetCardId, options.xValue, options.targetSeatId,
      options.discardCardId, options.graveyardCardId, undefined, undefined, undefined,
      options.additionalPermanentCostCardIds, options.secondTargetCardId, options.targetStackObjectId,
      options.color, options.colors, options.hybrid,
      options.targetCardIds, options.selectedTargetSeatIds, undefined, undefined, undefined, undefined, undefined,
      options.modeChoiceId, options.targetDivisions, options.costPayments, undefined,
      options.targetGroups,
    )
  }
  const act = (cardId: string, options: any = {}, answers: any[] = []) => {
    const result = activate(cardId, options)
    expect(result.ok, result.error).toBe(true)
    if (result.events) t.trigger(result.events)
    t.drain(answers)
    return result
  }
  const sba = () => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const res: any = performStateBasedActions(t.seats, t.state)
    if (res.events?.length) t.trigger(res.events)
    return res
  }
  const castCard = (seatId: number, card: any, targets: any = {}, choices: any = {}) => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    t.state.prioritySeatId = seatId
    const res: any = castSpell(
      t.seats, t.state, seatId, card.id,
      getCardSpellDefinition(card),
      targets, getBattlefieldTriggeredAbilities, choices,
    )
    if (res.ok && res.events?.length) t.trigger(res.events)
    return res
  }
  const nextTurn = (step = 'precombatMain') => {
    Object.assign(t.state, { step: 'endStep', prioritySeatId: t.state.activeSeatId, attackers: [], blockers: [] })
    advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
    const next: any = advanceTurnWithCombat(t.seats, t.state)
    Object.assign(t.state, next)
    t.state.step = step
    t.state.prioritySeatId = t.state.activeSeatId
    t.state.passedPrioritySeatIds = []
    t.state.attackersFinalized = false
    refreshBattlefieldRuleEffects(t.seats, t.state)
  }
  const advanceFullTurnTo = (targetSeatId: number, step = 'precombatMain') => {
    for (let guard = 0; guard < 10; guard += 1) {
      nextTurn(step)
      if (t.state.activeSeatId === targetSeatId) return
    }
    throw new Error(`Could not advance to seat ${targetSeatId}`)
  }
  return {
    ...t, activate, act, chars, hand, deck, clearDeck, topOfDeck, bottomOfDeck,
    gy, exile, cnt, addDungeon, putPW, setMana, sba, castCard, nextTurn, advanceFullTurnTo,
  }
}

describe('P6.2A Group 3: Cards 34-49 (Liliana, Untouched by Death -> Teferi, Temporal Archmage)', () => {
  it('34. Liliana, Untouched by Death: +1 mill 3 & drain if Zombie, -2 -X/-X per Zombie, -3 cast Zombies from GY', () => {
    const t = setupTable()
    const lili = t.putPW(1, 'Liliana, Untouched by Death', 'lili', 4)
    t.deck(1, 'Walking Corpse', 'z1')
    t.deck(1, 'Swamp', 's1')
    t.deck(1, 'Swamp', 's2')
    t.act('lili', { index: 0 })
    expect(t.seats[0].lifeTotal).toBe(22)
    expect(t.seats[1].lifeTotal).toBe(18)

    // -2: -X/-X where X = Zombies you control (2)
    t.put(1, 'Walking Corpse', 'z-bf1')
    t.put(1, 'Walking Corpse', 'z-bf2')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    t.act('lili', { index: 1, targetCardId: oppBear.id })
    t.sba()
    expect(t.find('opp-bear')).toBeUndefined()

    // -3: cast Zombie from graveyard this turn
    t.advanceFullTurnTo(1)
    t.act('lili', { index: 2 })
    t.setMana(1, { black: 2 })
    const gyZomb = t.seats[0].graveyardCards.find((c: any) => c.id === 'z1')
    expect(gyZomb).toBeTruthy()
    expect(t.castCard(1, gyZomb, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('z1')).toBe(1)
  })

  it('35. Lolth, Spider Queen: creature death adds loyalty, 0 draw & lose 1, -3 two 2/1 Spiders, -8 emblem drains to 8 life lost', () => {
    const t = setupTable()
    const lolth = t.putPW(1, 'Lolth, Spider Queen', 'lolth', 4)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    t.kill(bear.id)
    t.drain()
    expect(t.cnt(lolth, 'loyalty')).toBe(5)

    // 0: draw 1 lose 1
    t.deck(1, 'Swamp', 'd1')
    t.act('lolth', { index: 0 })
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect(t.seats[0].lifeTotal).toBe(19)

    // -3: create two 2/1 Spiders with reach and menace
    t.advanceFullTurnTo(1)
    t.act('lolth', { index: 1 })
    const spiders = t.tokens(1, 'Spider')
    expect(spiders).toHaveLength(2)
    expect(t.chars(spiders[0]).keywords).toEqual(expect.arrayContaining(['Reach', 'Menace']))

    // -8 emblem: combat damage to opponent when they lost < 8 life makes them lose the difference (8 total)
    lolth.numberCounter = 8
    spiders[0].summoningSick = false
    t.advanceFullTurnTo(1)
    t.act('lolth', { index: 2 })
    t.attack(spiders[0].id)
    t.dealCombatDamage()
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(12) // 20 - 2 combat - 6 emblem = 12
  })

  it('36. Lukka, Coppercoat Outcast: +1 exile 3 & cast creatures only while controlling Lukka, -2 polymorph to higher MV, -7 creatures deal power to opps', () => {
    const t = setupTable()
    const lukka = t.putPW(1, 'Lukka, Coppercoat Outcast', 'lukka', 5)
    t.deck(1, 'Mountain', 'm1')
    t.deck(1, 'Grizzly Bears', 'ex-bear')
    t.deck(1, 'Mountain', 'm2')
    t.act('lukka', { index: 0 })
    expect(t.zone(1, 'exileCards')).toContain('ex-bear')
    // Can cast ex-bear from exile while Lukka is controlled!
    const exBear = t.seats[0].exileCards.find((c: any) => c.id === 'ex-bear')
    t.setMana(1, { green: 2 })
    expect(t.castCard(1, exBear, {}, { sourceZone: 'landImpulse' }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('ex-bear')).toBe(1)

    // Verify negative: if Lukka leaves battlefield, another exiled creature can no longer be cast from exile!
    t.deck(1, 'Mountain', 'm3')
    t.deck(1, 'Hill Giant', 'ex-giant')
    t.deck(1, 'Mountain', 'm4')
    t.advanceFullTurnTo(1)
    t.act('lukka', { index: 0 })
    lukka.numberCounter = 0
    t.sba()
    const exGiant = t.seats[0].exileCards.find((c: any) => c.id === 'ex-giant')
    t.setMana(1, { red: 4 })
    expect(t.castCard(1, exGiant, {}, { sourceZone: 'landImpulse' }).ok).toBe(false)

    // -2: exile Grizzly Bears (MV 2) -> polymorph into Shivan Dragon (MV 6), skipping Llanowar Elves (MV 1)
    const lukka2 = t.putPW(1, 'Lukka, Coppercoat Outcast', 'lukka2', 7)
    t.clearDeck(1)
    t.deck(1, 'Shivan Dragon', 'found-dragon')
    t.deck(1, 'Llanowar Elves', 'skip-elf') // top of deck (popped first)
    t.act('lukka2', { index: 1, targetCardId: 'ex-bear' })
    expect(t.zone(1, 'exileCards')).toContain('ex-bear')
    expect(t.seatOf('found-dragon')).toBe(1)

    // -7: each creature you control deals damage equal to its power to each opponent
    lukka2.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('lukka2', { index: 2 })
    expect(t.seats[1].lifeTotal).toBe(15) // Shivan Dragon deals 5
  })

  it('37. Narset, Parter of Veils: opp cant draw more than 1 card/turn, -2 dig 4 noncreature nonland', () => {
    const t = setupTable()
    t.putPW(1, 'Narset, Parter of Veils', 'narset', 5)
    t.deck(2, 'Island', 'o1')
    t.deck(2, 'Island', 'o2')
    t.deck(2, 'Island', 'o3')
    // Opponent casts Divination -> only draws 1 card instead of 2!
    t.advanceFullTurnTo(2)
    const div = t.hand(2, 'Divination', 'div')
    t.setMana(2, { blue: 3 })
    expect(t.castCard(2, div).ok).toBe(true)
    t.drain()
    expect(t.seats[1].handCards).toHaveLength(1)

    // -2: dig 4 for noncreature nonland (Opt), not creature/land
    t.advanceFullTurnTo(1)
    t.deck(1, 'Opt', 'd-opt')
    t.deck(1, 'Grizzly Bears', 'd-bear')
    t.deck(1, 'Island', 'd-i1')
    t.deck(1, 'Island', 'd-i2')
    t.act('narset', { index: 0 }, [['d-opt']])
    expect(t.zone(1, 'handCards')).toContain('d-opt')
  })

  it('38. Narset Transcendent: +1 look top 1 noncreature nonland, -2 next instant/sorcery from hand gains Rebound, -9 opp cant cast noncreature spells', () => {
    const t = setupTable()
    const narset = t.putPW(1, 'Narset Transcendent', 'narset', 6)
    t.deck(1, 'Opt', 'top-opt')
    t.act('narset', { index: 0 }, [['top-opt']])
    expect(t.zone(1, 'handCards')).toContain('top-opt')

    // -2: next instant/sorcery cast from hand gains Rebound -> exiles on resolve!
    t.advanceFullTurnTo(1)
    t.act('narset', { index: 1 })
    const bolt = t.hand(1, 'Lightning Bolt', 'bolt')
    t.setMana(1, { red: 1 })
    expect(t.castCard(1, bolt, { targetSeatId: 2 }).ok).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(17)
    expect(t.zone(1, 'exileCards')).toContain('bolt')

    // -9 emblem: opponents can't cast noncreature spells (Lightning Bolt blocked, Grizzly Bears allowed)
    narset.numberCounter = 9
    t.advanceFullTurnTo(1)
    t.act('narset', { index: 2 })
    t.advanceFullTurnTo(2)
    const oppBolt = t.hand(2, 'Lightning Bolt', 'opp-bolt')
    const oppBear = t.hand(2, 'Grizzly Bears', 'opp-bear')
    t.setMana(2, { red: 1, green: 2 })
    expect(t.castCard(2, oppBolt, { targetSeatId: 1 }).ok).toBe(false)
    expect(t.castCard(2, oppBear).ok).toBe(true)
  })

  it('39. Nicol Bolas, Dragon-God: inherits all other PWs loyalty abilities, +1 draw & opp exiles hand/perm, -3 destroy creature/PW, -8 opp without legendary creature/PW loses', () => {
    const t = setupTable()
    const bolas = t.putPW(1, 'Nicol Bolas, Dragon-God', 'bolas', 4)
    const oppJace = t.putPW(2, 'Jace Beleren', 'opp-jace', 3)

    // Bolas inherits Jace Beleren's loyalty abilities (index 3 is Jace's +2 each player draws)!
    t.deck(1, 'Swamp', 'd1')
    t.deck(2, 'Island', 'o1')
    t.act('bolas', { index: 3 })
    expect(t.cnt(bolas, 'loyalty')).toBe(6)
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect(t.zone(2, 'handCards')).toContain('o1')

    // +1: draw 1, opponent exiles a card from hand or permanent they control
    t.deck(1, 'Swamp', 'd2')
    t.advanceFullTurnTo(1)
    t.act('bolas', { index: 0 }, [['o1']])
    expect(t.zone(1, 'handCards')).toContain('d2')
    expect(t.zone(2, 'exileCards')).toContain('o1')

    // -3: destroy target creature or planeswalker
    t.advanceFullTurnTo(1)
    t.act('bolas', { index: 1, targetCardId: oppJace.id })
    expect(t.find('opp-jace')).toBeUndefined()

    // -8: opponent controls no legendary creature or planeswalker -> loses the game!
    bolas.numberCounter = 8
    t.advanceFullTurnTo(1)
    t.act('bolas', { index: 2 })
    expect(t.seats[1].isEliminated).toBe(true)
  })

  it('40. Nissa, Genesis Mage: +2 untap up to 2 creatures & 2 lands, -3 +5/+5, -10 dig 10 put creatures/lands onto battlefield', () => {
    const t = setupTable()
    const nissa = t.putPW(1, 'Nissa, Genesis Mage', 'nissa', 5)
    const bear = t.put(1, 'Grizzly Bears', 'bear'); bear.rotation = 90
    const f1 = t.put(1, 'Forest', 'f1'); f1.rotation = 90
    t.act('nissa', { index: 0, targetGroups: [{ cardIds: ['bear'] }, { cardIds: ['f1'] }] })
    expect(bear.rotation).toBe(0)
    expect(f1.rotation).toBe(0)

    // -3: +5/+5 EOT
    t.advanceFullTurnTo(1)
    t.act('nissa', { index: 1, targetCardId: 'bear' })
    expect(t.chars(bear).power).toBe(7)
    expect(t.chars(bear).toughness).toBe(7)

    // -10: look at top 10, put creatures/lands onto battlefield
    nissa.numberCounter = 10
    t.deck(1, 'Serra Angel', 'd-angel')
    t.deck(1, 'Forest', 'd-forest')
    t.deck(1, 'Lightning Bolt', 'd-bolt')
    t.advanceFullTurnTo(1)
    t.act('nissa', { index: 2 }, [['d-angel', 'd-forest']])
    expect(t.seatOf('d-angel')).toBe(1)
    expect(t.seatOf('d-forest')).toBe(1)
    expect(t.zone(1, 'mainDeck')).toContain('d-bolt')
  })

  it('41. Nissa, Steward of Elements: enters with X loyalty, +2 scry 2, 0 top card land/creature<=loyalty to battlefield, -6 two 5/5 flying haste lands', () => {
    const t = setupTable()
    const nissaHand = t.hand(1, 'Nissa, Steward of Elements', 'nissa-h')
    t.setMana(1, { green: 1, blue: 1, colorless: 4 })
    expect(t.castCard(1, nissaHand, {}, { xValue: 4 }).ok).toBe(true)
    t.drain()
    const nissa = t.find('nissa-h')
    expect(t.cnt(nissa, 'loyalty')).toBe(4)

    // 0: top card is Hill Giant (MV 4 <= 4 loyalty) -> put onto battlefield!
    t.deck(1, 'Hill Giant', 'top-giant')
    t.act('nissa-h', { index: 1 }, [['top-giant']])
    expect(t.seatOf('top-giant')).toBe(1)

    // +2 scry 2 -> loyalty becomes 6
    t.deck(1, 'Forest', 'f1')
    t.deck(1, 'Island', 'i1')
    t.advanceFullTurnTo(1)
    t.act('nissa-h', { index: 0 })
    expect(t.cnt(nissa, 'loyalty')).toBe(6)

    // -6: untap up to 2 lands you control, become 5/5 flying haste Elementals
    const bf1 = t.put(1, 'Forest', 'bf1'); bf1.rotation = 90
    t.advanceFullTurnTo(1)
    t.act('nissa-h', { index: 2, targetCardIds: ['bf1'] })
    expect(bf1.rotation).toBe(0)
    expect(t.chars(bf1).power).toBe(5)
    expect(t.chars(bf1).keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
  })

  it('42. Oko, Thief of Crowns: +2 Food token, +1 Elk 3/3 losing abilities, -5 exchange artifact/creature with opp power<=3 creature', () => {
    const t = setupTable()
    const oko = t.putPW(1, 'Oko, Thief of Crowns', 'oko', 4)
    t.act('oko', { index: 0 })
    const food = t.tokens(1, 'Food')[0]
    expect(food).toBeTruthy()

    // +1: turn Serra Angel into a 3/3 green Elk with no abilities
    const oppAngel = t.put(2, 'Serra Angel', 'opp-angel')
    t.advanceFullTurnTo(1)
    t.act('oko', { index: 1, targetCardId: oppAngel.id })
    const ac = t.chars(oppAngel)
    expect(ac.power).toBe(3)
    expect(ac.toughness).toBe(3)
    expect(ac.typeLine).toMatch(/\bElk\b/)
    expect(ac.keywords).not.toContain('Flying')

    // -5: exchange Food for Elk (power 3 <= 3)! (Negative: Craw Wurm power 6 cannot be targeted)
    const oppWurm = t.put(2, 'Craw Wurm', 'opp-wurm')
    oko.numberCounter = 5
    t.advanceFullTurnTo(1)
    expect(t.activate('oko', { index: 2, targetGroups: [{ cardId: food.id }, { cardId: oppWurm.id }] }).ok).toBe(false)
    t.act('oko', { index: 2, targetGroups: [{ cardId: food.id }, { cardId: oppAngel.id }] })
    expect(t.seatOf(food.id)).toBe(2)
    expect(t.seatOf(oppAngel.id)).toBe(1)
  })

  it('43. Rowan Kenrith: +2 target player creatures must attack next turn, -2 3 dmg to tapped creatures, -8 emblem copies non-mana activated abilities', () => {
    const t = setupTable()
    const rowan = t.putPW(1, 'Rowan Kenrith', 'rowan', 4)
    const oppTapped = t.put(2, 'Serra Angel', 'opp-tapped'); oppTapped.rotation = 90
    const oppUntapped = t.put(2, 'Grizzly Bears', 'opp-untapped'); oppUntapped.summoningSick = false

    // -2: 3 damage to tapped creatures target player controls only
    t.act('rowan', { index: 1, targetSeatId: 2 })
    expect(oppTapped.damageMarked).toBe(3)
    expect(oppUntapped.damageMarked ?? 0).toBe(0)

    // +2: during target player's next turn, their creatures must attack if able
    t.advanceFullTurnTo(1)
    t.act('rowan', { index: 0, targetSeatId: 2 })
    t.nextTurn('declareAttackers')
    const finFail: any = advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
    expect(finFail.ok).toBe(false)

    // -8 emblem: whenever you activate a non-mana ability, copy it!
    rowan.numberCounter = 8
    const tim = t.put(1, 'Prodigal Sorcerer', 'tim'); tim.summoningSick = false
    t.advanceFullTurnTo(1)
    t.act('rowan', { index: 2, targetSeatId: 1 })
    t.act('tim', { index: 0, targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(18) // 1 original + 1 copy = 2 dmg
  })

  it('44. Saheeli, the Gifted: +1 Servo, +1 next spell affinity for artifacts, -7 haste token copies of artifacts exiled at end step', () => {
    const t = setupTable()
    const saheeli = t.putPW(1, 'Saheeli, the Gifted', 'saheeli', 4)
    t.act('saheeli', { index: 0 })
    expect(t.tokens(1, 'Servo')).toHaveLength(1)

    // +1B: next spell has affinity for artifacts (we have 1 Servo + 1 Sol Ring = 2 discount)
    t.put(1, 'Sol Ring', 'ring')
    t.advanceFullTurnTo(1)
    t.act('saheeli', { index: 1 })
    const giant = t.hand(1, 'Hill Giant', 'giant') // {3}{R} - 2 = {1}{R}
    t.setMana(1, { red: 1, colorless: 1 })
    expect(t.castCard(1, giant).ok).toBe(true)
    t.drain()
    expect(t.seatOf('giant')).toBe(1)

    // -7: copy each artifact with haste, exile at next end step
    saheeli.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('saheeli', { index: 2 })
    const ringCopies = t.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring' && c.isToken)
    expect(ringCopies).toHaveLength(1)
    expect(t.chars(ringCopies[0]).keywords).toContain('Haste')
    t.step('postcombatMain', 1)
    t.drain()
    expect(t.seats[0].battlefieldCards.filter((c: any) => c.name === 'Sol Ring' && c.isToken)).toHaveLength(0)
  })

  it('45. Sivitri, Dragon Master: +1 2-life attack tax, -3 tutor Dragon, -7 destroy all non-Dragon creatures', () => {
    const t = setupTable()
    const sivitri = t.putPW(1, 'Sivitri, Dragon Master', 'sivitri', 4)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear'); oppBear.summoningSick = false

    // +1: until your next turn, opponent must pay 2 life per creature attacking you or your PWs
    t.act('sivitri', { index: 0 })
    t.nextTurn('declareAttackers')
    t.seats[1].lifeTotal = 1
    // Cannot afford 2 life -> attack rejected!
    const failAtk: any = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1)
    expect(failAtk.ok).toBe(false)
    // With 10 life -> attack succeeds and pays 2 life -> 8 life!
    t.seats[1].lifeTotal = 10
    const okAtk: any = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1)
    expect(okAtk.ok, okAtk.error).toBe(true)
    expect(t.seats[1].lifeTotal).toBe(8)

    // -3: tutor Dragon
    t.deck(1, 'Shivan Dragon', 'deck-dragon')
    t.advanceFullTurnTo(1)
    t.act('sivitri', { index: 1 }, ['deck-dragon'])
    expect(t.zone(1, 'handCards')).toContain('deck-dragon')

    // -7: destroy all non-Dragon creatures (Dragon survives, Bear dies)
    sivitri.numberCounter = 7
    t.put(1, 'Shivan Dragon', 'bf-dragon')
    t.advanceFullTurnTo(1)
    t.act('sivitri', { index: 2 })
    expect(t.seatOf('bf-dragon')).toBe(1)
    expect(t.find('opp-bear')).toBeUndefined()
  })

  it('46. Tamiyo, Collector of Tales: blocks opp discard & sacrifice, +1 name & reveal 4, -3 regrow any card', () => {
    const t = setupTable()
    const tamiyo = t.putPW(1, 'Tamiyo, Collector of Tales', 'tamiyo', 5)
    t.hand(1, 'Island', 'h1')
    t.hand(1, 'Forest', 'h2')
    t.put(1, 'Grizzly Bears', 'my-bear')

    // Opponent casts Mind Rot & Diabolic Edict -> Tamiyo prevents BOTH discard and sacrifice!
    t.advanceFullTurnTo(2)
    const mr = t.hand(2, 'Mind Rot', 'mr')
    t.setMana(2, { black: 3 })
    expect(t.castCard(2, mr, { targetSeatId: 1 }).ok).toBe(true)
    t.drain()
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['h1', 'h2']))

    const edict = t.hand(2, 'Diabolic Edict', 'edict')
    t.setMana(2, { black: 2 })
    expect(t.castCard(2, edict, { targetSeatId: 1 }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('my-bear')).toBe(1)

    // +1: name Lightning Bolt, reveal top 4 -> matching go to hand, rest to graveyard
    t.advanceFullTurnTo(1)
    t.deck(1, 'Lightning Bolt', 'b1')
    t.deck(1, 'Lightning Bolt', 'b2')
    t.deck(1, 'Forest', 'f1')
    t.deck(1, 'Island', 'i1')
    t.act('tamiyo', { index: 0 }, ['Lightning Bolt'])
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['b1', 'b2']))
    expect(t.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['f1', 'i1']))

    // -3: return target card from graveyard to hand
    t.advanceFullTurnTo(1)
    t.act('tamiyo', { index: 1, targetCardId: 'f1' })
    expect(t.zone(1, 'handCards')).toContain('f1')
    expect(t.cnt(tamiyo, 'loyalty')).toBe(3)
  })

  it('47. Tamiyo, Field Researcher: +1 up to 2 creatures combat-dmg draw, -2 tap & freeze 2 nonlands, -7 draw 3 + Omniscience emblem', () => {
    const t = setupTable()
    const tamiyo = t.putPW(1, 'Tamiyo, Field Researcher', 'tamiyo', 4)
    const bear = t.put(1, 'Grizzly Bears', 'bear'); bear.summoningSick = false
    t.deck(1, 'Island', 'd1')
    t.act('tamiyo', { index: 0, targetCardIds: ['bear'] })
    t.attack('bear')
    t.dealCombatDamage()
    t.drain()
    expect(t.zone(1, 'handCards')).toContain('d1')

    // -2: tap & don't untap during controller's next untap step
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    t.advanceFullTurnTo(1)
    t.act('tamiyo', { index: 1, targetCardIds: [oppRing.id] })
    expect(oppRing.rotation).toBe(90)
    t.nextTurn('precombatMain')
    expect(oppRing.rotation).toBe(90)

    // -7: draw 3 + emblem free cast from hand
    tamiyo.numberCounter = 7
    t.deck(1, 'Shivan Dragon', 'd-drag')
    t.deck(1, 'Island', 'd2')
    t.deck(1, 'Island', 'd3')
    t.advanceFullTurnTo(1)
    t.act('tamiyo', { index: 2 })
    t.setMana(1, {})
    const drag = t.seats[0].handCards.find((c: any) => c.id === 'd-drag')
    expect(t.castCard(1, drag).ok).toBe(true)
    t.drain()
    expect(t.seatOf('d-drag')).toBe(1)
  })

  it('48. Teferi, Master of Time: instant-speed loyalty on opp turn, +1 loot, -3 phase out opp creature, -10 two extra turns', () => {
    const t = setupTable()
    const tef = t.putPW(1, 'Teferi, Master of Time', 'tef', 3)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')

    // Can activate on opponent's turn at instant speed!
    t.advanceFullTurnTo(2)
    t.act('tef', { index: 0 }, ['d2'])
    expect(t.cnt(tef, 'loyalty')).toBe(4)
    expect(t.zone(1, 'graveyardCards')).toContain('d2')

    // -3: phase out opponent's creature
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 1, targetCardId: oppBear.id })
    expect(t.find('opp-bear')).toBeUndefined()
    expect((t.seats[1].phasedOutPermanentGroups ?? []).some((g: any) => g.cards.some((c: any) => c.card.id === 'opp-bear'))).toBe(true)

    // -10: take two extra turns
    tef.numberCounter = 10
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 2 })
    expect((t.state.extraTurnSeatIds ?? []).filter((s: number) => s === 1)).toHaveLength(2)
  })

  it('49. Teferi, Temporal Archmage: +1 top 2 pick 1, -1 untap up to 4 permanents, -10 emblem grants instant-speed loyalty to all own PWs', () => {
    const t = setupTable()
    const tef = t.putPW(1, 'Teferi, Temporal Archmage', 'tef', 5)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Opt', 'd2')
    t.act('tef', { index: 0 }, [['d2']])
    expect(t.zone(1, 'handCards')).toContain('d2')

    // -1: untap up to 4 permanents
    const i1 = t.put(1, 'Island', 'i1'); i1.rotation = 90
    const i2 = t.put(1, 'Island', 'i2'); i2.rotation = 90
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 1, targetCardIds: ['i1', 'i2'] })
    expect(i1.rotation).toBe(0)
    expect(i2.rotation).toBe(0)

    // -10 emblem: Jace Beleren can now activate loyalty abilities on opponent's turn!
    tef.numberCounter = 10
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 2 })
    t.advanceFullTurnTo(2)
    t.deck(1, 'Island', 'j1')
    t.deck(2, 'Island', 'j2')
    t.act('jace', { index: 0 })
    expect(t.cnt(jace, 'loyalty')).toBe(5)
  })
})

describe('P6.2A Group 4: Cards 50-65 (Teferi, Time Raveler -> Wrenn and Six)', () => {
  it('50. Teferi, Time Raveler: locks opps to sorcery speed, +1 flash for sorceries, -3 bounce + draw', () => {
    const t = setupTable()
    const tef = t.putPW(1, 'Teferi, Time Raveler', 'tef', 4)

    // Negative: opponent cannot cast Instant on seat 1's turn!
    const oppBolt = t.hand(2, 'Lightning Bolt', 'opp-bolt')
    t.setMana(2, { red: 1 })
    expect(t.castCard(2, oppBolt, { targetSeatId: 1 }).ok).toBe(false)

    // +1: seat 1 can cast Sorcery (Divination) during opponent's turn!
    t.act('tef', { index: 0 })
    t.advanceFullTurnTo(2)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    const div = t.hand(1, 'Divination', 'div')
    t.setMana(1, { blue: 3 })
    expect(t.castCard(1, div).ok).toBe(true)
    t.drain()
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))

    // -3: bounce artifact/creature/enchantment + draw
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    t.deck(1, 'Plains', 'd3')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 1, targetCardIds: [oppRing.id] })
    expect(t.zone(2, 'handCards')).toContain('opp-ring')
    expect(t.zone(1, 'handCards')).toContain('d3')
    expect(t.cnt(tef, 'loyalty')).toBe(2)
  })

  it('51. Teferi, Timeless Voyager: +1 draw, -3 tuck creature on top, -8 phase out opp creatures cant phase in until end of your next turn', () => {
    const t = setupTable()
    const tef = t.putPW(1, 'Teferi, Timeless Voyager', 'tef', 4)
    t.deck(1, 'Island', 'd1')
    t.act('tef', { index: 0 })
    expect(t.zone(1, 'handCards')).toContain('d1')

    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 1, targetCardId: oppBear.id })
    expect(t.topOfDeck(2).id).toBe('opp-bear')

    // -8: opponent creatures phase out and do NOT phase back in on opponent's next turn!
    tef.numberCounter = 8
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 2, targetSeatId: 2 })
    expect(t.find('opp-giant')).toBeUndefined()
    expect((t.seats[1].phasedOutPermanentGroups ?? []).some((g: any) => g.cards.some((c: any) => c.card.id === 'opp-giant'))).toBe(true)
    t.nextTurn('precombatMain') // Seat 2's turn -> STILL phased out!
    expect(t.find('opp-giant')).toBeUndefined()
    expect((t.seats[1].phasedOutPermanentGroups ?? []).some((g: any) => g.cards.some((c: any) => c.card.id === 'opp-giant'))).toBe(true)
  })

  it('52. Teferi, Who Slows the Sunset: +1 untap own / tap opp artifact+creature+land & gain 2, -2 top 3 pick 1 order rest bottom, -7 emblem untap on opp untap & draw on opp draw', () => {
    const t = setupTable()
    const tef = t.putPW(1, 'Teferi, Who Slows the Sunset', 'tef', 4)
    const myRing = t.put(1, 'Sol Ring', 'my-ring'); myRing.rotation = 90
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    const myLand = t.put(1, 'Island', 'my-land'); myLand.rotation = 90

    t.act('tef', { index: 0, targetGroups: [{ cardId: 'my-ring' }, { cardId: 'opp-bear' }, { cardId: 'my-land' }] })
    expect(myRing.rotation).toBe(0)
    expect(oppBear.rotation).toBe(90)
    expect(myLand.rotation).toBe(0)
    expect(t.seats[0].lifeTotal).toBe(22)

    // -2: top 3 pick 1, order rest on bottom
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Plains', 'd2')
    t.deck(1, 'Opt', 'd3')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 1 }, [['d3'], ['d1', 'd2']])
    expect(t.zone(1, 'handCards')).toContain('d3')

    // -7 emblem: untap own permanents on opponent's untap step & draw on opponent's draw step
    tef.numberCounter = 7
    myRing.rotation = 90
    t.deck(1, 'Island', 'opp-draw-card')
    t.advanceFullTurnTo(1)
    t.act('tef', { index: 2 })
    t.nextTurn('untap')
    expect(myRing.rotation).toBe(0)
    t.step('untap', 2) // -> upkeep
    t.step('upkeep', 2) // -> draw
    t.drain()
    expect(t.zone(1, 'handCards')).toContain('opp-draw-card')
  })

  it('53. Tevesh Szat, Doom of Fools: +2 two Thrulls, +1 sac another creature (+1 extra card for commander), -10 steal all commanders & put CZ commanders onto battlefield', () => {
    const t = setupTable()
    const szat = t.putPW(1, 'Tevesh Szat, Doom of Fools', 'szat', 4)
    t.act('szat', { index: 0 })
    expect(t.tokens(1, 'Thrull')).toHaveLength(2)

    // +1: sacrifice a commander -> draw 3 cards!
    const myCmd = t.put(1, 'Isamaru, Hound of Konda', 'my-cmd')
    myCmd.isCommander = true
    t.deck(1, 'Swamp', 'd1'); t.deck(1, 'Swamp', 'd2'); t.deck(1, 'Swamp', 'd3')
    t.advanceFullTurnTo(1)
    t.act('szat', { index: 1 }, [['my-cmd']])
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2', 'd3']))

    // -10: steal battlefield commander AND pull opponent's commander from command zone!
    szat.numberCounter = 10
    const oppBfCmd = t.put(2, 'Isamaru, Hound of Konda', 'opp-bf-cmd')
    oppBfCmd.isCommander = true
    const oppCzCmd = { ...cards.get('Shivan Dragon'), id: 'opp-cz-cmd', isCommander: true, ownerSeatId: 2 }
    t.seats[1].commanderCard = oppCzCmd
    t.advanceFullTurnTo(1)
    t.act('szat', { index: 2 })
    expect(t.seatOf('opp-bf-cmd')).toBe(1)
    expect(t.seatOf('opp-cz-cmd')).toBe(1)
  })

  it('54. Teyo, Geometric Tactician: ETB 0/4 Wall, +1 both draw, -2 choose left/right attack direction', () => {
    const t = setupTable()
    const teyo = t.enter('Teyo, Geometric Tactician', 'teyo', 1)
    teyo.numberCounter = 3
    t.drain()
    const walls = t.tokens(1, 'Wall')
    expect(walls).toHaveLength(1)
    expect(t.chars(walls[0]).keywords).toEqual(expect.arrayContaining(['Defender', 'Flying']))

    // +1: you and target opponent each draw
    t.deck(1, 'Plains', 'd1')
    t.deck(2, 'Island', 'o1')
    t.act('teyo', { index: 0, targetSeatId: 2 })
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect(t.zone(2, 'handCards')).toContain('o1')

    // -2: choose left -> installs attackOnlyNearestDirection player effect with subtype 'left'
    t.advanceFullTurnTo(1)
    t.act('teyo', { index: 1 }, ['left'])
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'attackOnlyNearestDirection' && e.subtype === 'left')).toBe(true)
  })

  it('55. Tezzeret, Betrayer of Flesh: first artifact activation -2 generic, +1 draw 2 discard 1 artifact (stops), -2 animate artifact 4/4 (Vehicle keeps P/T), -6 emblem draw on artifact tap', () => {
    const t = setupTable()
    const tezz = t.putPW(1, 'Tezzeret, Betrayer of Flesh', 'tezz', 4)

    // Static: Icy Manipulator ({1}, {T}) costs {0} for first artifact activation this turn!
    const icy = t.put(1, 'Icy Manipulator', 'icy')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.setMana(1, {})
    expect(t.activate('icy', { index: 0, targetCardId: oppBear.id, keepMana: true }).ok).toBe(true)
    t.drain()
    expect(oppBear.rotation).toBe(90)

    // +1: draw 2, discard an artifact -> stops after 1 discard!
    t.hand(1, 'Sol Ring', 'h-ring')
    t.hand(1, 'Island', 'h-land')
    t.deck(1, 'Island', 'd1'); t.deck(1, 'Island', 'd2')
    t.act('tezz', { index: 0 }, ['h-ring'])
    expect(t.zone(1, 'graveyardCards')).toEqual(['h-ring'])
    expect(t.zone(1, 'handCards')).toHaveLength(3)

    // -2: Sol Ring becomes 4/4 artifact creature; Smuggler's Copter (Vehicle) becomes artifact creature keeping 3/3!
    const ring = t.put(1, 'Sol Ring', 'bf-ring')
    const copter = t.put(1, "Smuggler's Copter", 'copter')
    t.advanceFullTurnTo(1)
    t.act('tezz', { index: 1, targetCardId: ring.id })
    expect(t.chars(ring).power).toBe(4)
    expect(t.chars(ring).typeLine).toMatch(/\bArtifact\b/)
    expect(t.chars(ring).typeLine).toMatch(/\bCreature\b/)

    t.advanceFullTurnTo(1)
    t.act('tezz', { index: 1, targetCardId: copter.id })
    expect(t.chars(copter).power).toBe(3)
    expect(t.chars(copter).typeLine).toMatch(/\bCreature\b/)

    // -6 emblem: tapping an artifact you control draws a card!
    tezz.numberCounter = 6
    t.deck(1, 'Opt', 'tap-draw')
    t.advanceFullTurnTo(1)
    t.act('tezz', { index: 2 })
    t.act('bf-ring', { index: 0 })
    expect(t.zone(1, 'handCards')).toContain('tap-draw')
  })

  it('56. Tezzeret, Cruel Machinist: +1 draw, 0 animate artifact 5/5 until next turn, -7 put hand cards face down as 5/5 artifact creatures', () => {
    const t = setupTable()
    const tezz = t.putPW(1, 'Tezzeret, Cruel Machinist', 'tezz', 4)
    t.deck(1, 'Island', 'd1')
    t.act('tezz', { index: 0 })
    expect(t.zone(1, 'handCards')).toContain('d1')

    const ring = t.put(1, 'Sol Ring', 'ring')
    t.advanceFullTurnTo(1)
    t.act('tezz', { index: 1, targetCardId: ring.id })
    expect(t.chars(ring).power).toBe(5)
    expect(t.chars(ring).toughness).toBe(5)

    // -7: put hand cards onto battlefield face down as 5/5 artifact creatures
    tezz.numberCounter = 7
    t.hand(1, 'Lightning Bolt', 'h-bolt')
    t.advanceFullTurnTo(1)
    t.act('tezz', { index: 2 }, [['h-bolt']])
    const fd = t.find('h-bolt')
    expect(fd).toBeTruthy()
    expect(fd.isFaceDown).toBe(true)
    const fdc = t.chars(fd)
    expect(fdc.power).toBe(5)
    expect(fdc.toughness).toBe(5)
    expect(fdc.typeLine).toMatch(/\bArtifact\b/)
    expect(fdc.typeLine).toMatch(/\bCreature\b/)
  })

  it('57. The Eternal Wanderer: max 1 attacker static, +1 delayed flicker, 0 2/2 double-strike Samurai, -4 choose 1 per player & sac rest', () => {
    const t = setupTable()
    const ew = t.putPW(1, 'The Eternal Wanderer', 'ew', 5)
    const o1 = t.put(2, 'Grizzly Bears', 'o1'); o1.summoningSick = false
    const o2 = t.put(2, 'Hill Giant', 'o2'); o2.summoningSick = false

    // Static: at most 1 creature can attack The Eternal Wanderer!
    t.nextTurn('declareAttackers')
    expect((declareAttacker(t.seats, t.state, 2, 'o1', 1, undefined, undefined, 'ew') as any).ok).toBe(true)
    expect((declareAttacker(t.seats, t.state, 2, 'o2', 1, undefined, undefined, 'ew') as any).ok).toBe(false)

    // 0: 2/2 Samurai with double strike
    t.advanceFullTurnTo(1)
    t.act('ew', { index: 1 })
    const sam = t.tokens(1, 'Samurai')[0]
    expect(sam).toBeTruthy()
    expect(t.chars(sam).keywords).toContain('Double strike')

    // -4: choose 1 creature per player to keep, sacrifice the rest
    t.put(1, 'Grizzly Bears', 'my-bear')
    t.advanceFullTurnTo(1)
    t.act('ew', { index: 2 }, [[sam.id], ['o2']])
    expect(t.find(sam.id)).toBeTruthy()
    expect(t.find('my-bear')).toBeUndefined()
    expect(t.find('o2')).toBeTruthy()
    expect(t.find('o1')).toBeUndefined()

    // +1: exile o2 until seat 2's next end step
    t.advanceFullTurnTo(1)
    t.act('ew', { index: 0, targetCardIds: ['o2'] })
    expect(t.zone(2, 'exileCards')).toContain('o2')
    t.nextTurn('postcombatMain')
    t.step('postcombatMain', 2)
    t.drain()
    expect(t.seatOf('o2')).toBe(2)
  })

  it('58. The Wandering Emperor: Flash + instant-speed loyalty only on turn entered, +1 counter & first strike, -1 2/2 vigilance Samurai, -2 exile tapped creature & gain 2', () => {
    const t = setupTable()
    // Cast with Flash on opponent's turn!
    t.advanceFullTurnTo(2)
    const empHand = t.hand(1, 'The Wandering Emperor', 'emp-h')
    t.setMana(1, { white: 2, colorless: 2 })
    expect(t.castCard(1, empHand).ok).toBe(true)
    t.drain()
    const emp = t.find('emp-h')
    expect(emp).toBeTruthy()

    // Can activate -2 on opponent's turn because she entered this turn!
    const oppTapped = t.put(2, 'Grizzly Bears', 'opp-tapped'); oppTapped.rotation = 90
    t.act('emp-h', { index: 2, targetCardId: 'opp-tapped' })
    expect(t.zone(2, 'exileCards')).toContain('opp-tapped')
    expect(t.seats[0].lifeTotal).toBe(22)

    // On a later opponent turn (did NOT enter this turn), instant-speed loyalty is rejected!
    t.advanceFullTurnTo(1)
    t.act('emp-h', { index: 1 }) // -1 Samurai on own turn works
    expect(t.tokens(1, 'Samurai')).toHaveLength(1)
    t.advanceFullTurnTo(2)
    expect(t.activate('emp-h', { index: 0 }).ok).toBe(false)
  })

  it('59. Tyvar Kell: Elves tap for {B}, +1 counter/untap/deathtouch Elf, 0 Elf Warrior token, -6 emblem Elf casts give haste EOT & draw 2', () => {
    const t = setupTable()
    const tyvar = t.putPW(1, 'Tyvar Kell', 'tyvar', 3)
    const elf = t.put(1, 'Llanowar Elves', 'elf'); elf.summoningSick = false

    // Static: Elves have "{T}: Add {B}" (index 1 after native {G})
    t.setMana(1, {})
    t.act('elf', { index: 1, keepMana: true })
    expect(t.seats[0].manaCounters.black).toBe(1)
    expect(elf.rotation).toBe(90)

    // +1: +1/+1 counter, untap, deathtouch EOT
    t.act('tyvar', { index: 0, targetCardIds: ['elf'] })
    expect(elf.rotation).toBe(0)
    expect(t.cnt(elf, '+1/+1')).toBe(1)
    expect(t.chars(elf).keywords).toContain('Deathtouch')

    // 0: 1/1 Elf Warrior token
    t.advanceFullTurnTo(1)
    t.act('tyvar', { index: 1 })
    expect(t.tokens(1, 'Elf Warrior')).toHaveLength(1)

    // -6 emblem: casting Elf gives it haste until EOT & draws 2!
    tyvar.numberCounter = 6
    t.deck(1, 'Forest', 'd1'); t.deck(1, 'Forest', 'd2')
    t.advanceFullTurnTo(1)
    t.act('tyvar', { index: 2 })
    const elfHand = t.hand(1, 'Llanowar Elves', 'elf2')
    t.setMana(1, { green: 1 })
    expect(t.castCard(1, elfHand).ok).toBe(true)
    t.drain()
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))
    expect(t.chars(t.find('elf2')).keywords).toContain('Haste')
  })

  it('60. Ugin, the Ineffable: colorless spells cost {2} less, +1 exile face-down + 2/2 Spirit that returns card to hand on LTB, -3 destroy colored permanent', () => {
    const t = setupTable()
    t.putPW(1, 'Ugin, the Ineffable', 'ugin', 4)

    // Static: colorless spell (Icy Manipulator MV 4) costs {2} instead of {4}!
    const icy = t.hand(1, 'Icy Manipulator', 'icy')
    t.setMana(1, { colorless: 2 })
    expect(t.castCard(1, icy).ok).toBe(true)
    t.drain()
    expect(t.seatOf('icy')).toBe(1)

    // +1: exile top card face down, create 2/2 colorless Spirit; when Spirit leaves, card goes to hand!
    t.deck(1, 'Lightning Bolt', 'top-bolt')
    t.act('ugin', { index: 0 })
    const spirit = t.tokens(1, 'Spirit')[0]
    expect(spirit).toBeTruthy()
    expect(t.zone(1, 'exileCards')).toContain('top-bolt')
    t.kill(spirit.id)
    t.drain()
    expect(t.zone(1, 'handCards')).toContain('top-bolt')

    // -3: destroys colored permanent, rejects colorless permanent!
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    expect(t.activate('ugin', { index: 1, targetCardId: oppRing.id }).ok).toBe(false)
    t.act('ugin', { index: 1, targetCardId: oppBear.id })
    expect(t.find('opp-bear')).toBeUndefined()
  })

  it('61. Urza, Planeswalker: twice-per-turn loyalty static, +2 discount & gain 2, +1 draw 2 discard 1, 0 two Soldiers, -3 exile nonland, -10 indestructible own art/PW & wipe nonlands', () => {
    const t = setupTable()
    const urza = t.putPW(1, 'Urza, Planeswalker', 'urza', 7)

    // Twice per turn! Activate +2 AND 0 in the same turn, then 3rd fails!
    t.act('urza', { index: 0 })
    expect(t.seats[0].lifeTotal).toBe(22)
    t.act('urza', { index: 2 })
    expect(t.tokens(1, 'Soldier')).toHaveLength(2)
    expect(t.activate('urza', { index: 1 }).ok).toBe(false)

    // +2 discount applies to Divination ({2}{U} -> {U})
    const div = t.hand(1, 'Divination', 'div')
    t.deck(1, 'Island', 'd1'); t.deck(1, 'Island', 'd2')
    t.setMana(1, { blue: 1 })
    expect(t.castCard(1, div).ok).toBe(true)
    t.drain()

    // Next turn: -3 exile opp nonland, then -10 indestructible own artifacts/PWs & destroy all nonlands!
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    const myRing = t.put(1, 'Sol Ring', 'my-ring')
    urza.numberCounter = 14
    t.advanceFullTurnTo(1)
    t.act('urza', { index: 3, targetCardId: oppRing.id })
    expect(t.zone(2, 'exileCards')).toContain('opp-ring')

    t.act('urza', { index: 4 })
    expect(t.find('my-ring')).toBeTruthy()
    expect(t.find('urza')).toBeTruthy()
    expect(t.find('opp-bear')).toBeUndefined()
  })

  it('62. Vivien, Champion of the Wilds: flash for creatures, +1 reach & vigilance until next turn, -2 look 3 exile 1 face down castable if creature', () => {
    const t = setupTable()
    t.putPW(1, 'Vivien, Champion of the Wilds', 'viv', 4)

    // Static: cast creature on opponent's turn!
    t.advanceFullTurnTo(2)
    const flashBear = t.hand(1, 'Grizzly Bears', 'fb')
    t.setMana(1, { green: 2 })
    expect(t.castCard(1, flashBear).ok).toBe(true)
    t.drain()
    expect(t.seatOf('fb')).toBe(1)

    // +1: reach & vigilance until next turn
    t.advanceFullTurnTo(1)
    t.act('viv', { index: 0, targetCardIds: ['fb'] })
    expect(t.chars(t.find('fb')).keywords).toEqual(expect.arrayContaining(['Reach', 'Vigilance']))

    // -2: look 3, exile Hill Giant face down, castable from exile!
    t.deck(1, 'Hill Giant', 'd-giant')
    t.deck(1, 'Forest', 'd-f1')
    t.deck(1, 'Forest', 'd-f2')
    t.advanceFullTurnTo(1)
    t.act('viv', { index: 1 }, [['d-giant'], ['d-f1', 'd-f2']])
    const exGiant = t.seats[0].exileCards.find((c: any) => c.id === 'd-giant')
    expect(exGiant).toBeTruthy()
    t.setMana(1, { red: 4 })
    expect(t.castCard(1, exGiant, {}, { sourceZone: 'landImpulse' }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('d-giant')).toBe(1)
  })

  it("63. Vraska, Betrayal's Sting: Compleated life payment enters w/ -2 loyalty, 0 draw/lose 1/proliferate, -2 creature -> Treasure, -9 top up poison to 9", () => {
    const t = setupTable()
    // Cast paying 2 life for {B/P} -> enters with 4 loyalty instead of 6!
    const vHand = t.hand(1, "Vraska, Betrayal's Sting", 'vraska-h')
    t.setMana(1, { black: 1, colorless: 4 })
    expect(t.castCard(1, vHand, {}, { phyrexianLifePayments: { black: 1 } }).ok).toBe(true)
    t.drain()
    const vraska = t.find('vraska-h')
    expect(t.cnt(vraska, 'loyalty')).toBe(4)
    expect(t.seats[0].lifeTotal).toBe(18)

    // 0: draw 1, lose 1, proliferate (bumps Vraska from 4 -> 5!)
    t.deck(1, 'Swamp', 'd1')
    t.act('vraska-h', { index: 0 }, [['vraska-h']])
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect(t.seats[0].lifeTotal).toBe(17)
    expect(t.cnt(vraska, 'loyalty')).toBe(5)

    // -2: turn opponent's Serra Angel into a Treasure artifact with no other types/abilities
    const oppAngel = t.put(2, 'Serra Angel', 'opp-angel')
    t.advanceFullTurnTo(1)
    t.act('vraska-h', { index: 1, targetCardId: oppAngel.id })
    const ac = t.chars(oppAngel)
    expect(ac.typeLine).toMatch(/\bArtifact\b/)
    expect(ac.typeLine).not.toMatch(/\bCreature\b/)
    expect(ac.typeLine).toMatch(/\bTreasure\b/)
    expect(ac.keywords).not.toContain('Flying')

    // -9: opponent has 2 poison -> gets 7 more to reach 9!
    vraska.numberCounter = 9
    t.seats[1].poisonCounters = 2
    t.advanceFullTurnTo(1)
    t.act('vraska-h', { index: 2, targetSeatId: 2 })
    expect(t.seats[1].poisonCounters).toBe(9)
  })

  it('64. Wrenn and Realmbreaker: lands tap for any color, +1 animate 3/3 land w/ vig/hexproof/haste, -2 mill 3 return permanent, -7 emblem play lands & cast permanents from GY', () => {
    const t = setupTable()
    const wrenn = t.putPW(1, 'Wrenn and Realmbreaker', 'wrenn', 4)
    const forest = t.put(1, 'Forest', 'f1')

    // Static: Forest can tap for blue mana (granted ability index 0 on basic land)
    t.setMana(1, {})
    t.act('f1', { index: 0, color: 'blue', keepMana: true })
    expect(t.seats[0].manaCounters.blue).toBe(1)

    // +1: animate land into 3/3 Elemental with vigilance, hexproof, haste
    t.act('wrenn', { index: 0, targetCardIds: ['f1'] })
    const fc = t.chars(forest)
    expect(fc.power).toBe(3)
    expect(fc.typeLine).toMatch(/\bLand\b/)
    expect(fc.typeLine).toMatch(/\bCreature\b/)
    expect(fc.keywords).toEqual(expect.arrayContaining(['Vigilance', 'Hexproof', 'Haste']))

    // -2: mill 3, put permanent card from among milled into hand
    t.deck(1, 'Grizzly Bears', 'm-bear')
    t.deck(1, 'Lightning Bolt', 'm-bolt')
    t.deck(1, 'Opt', 'm-opt')
    t.advanceFullTurnTo(1)
    t.act('wrenn', { index: 1 }, [['m-bear']])
    expect(t.zone(1, 'handCards')).toContain('m-bear')

    // -7 emblem: play lands & cast permanent spells from graveyard!
    wrenn.numberCounter = 7
    t.gy(1, 'Forest', 'gy-forest')
    t.gy(1, 'Sol Ring', 'gy-ring')
    t.advanceFullTurnTo(1)
    t.act('wrenn', { index: 2 })
    expect((playBasicLand as any)(t.seats, t.state, 1, 'gy-forest', { sourceZone: 'graveyard' }).ok).toBe(true)
    t.setMana(1, { colorless: 1 })
    const gyRing = t.seats[0].graveyardCards.find((c: any) => c.id === 'gy-ring')
    expect(t.castCard(1, gyRing, {}, { sourceZone: 'graveyardPermission' }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('gy-ring')).toBe(1)
  })

  it('65. Wrenn and Six: +1 return land from GY, -1 ping 1 any target, -7 emblem grants Retrace to instants/sorceries in GY', () => {
    const t = setupTable()
    const w6 = t.putPW(1, 'Wrenn and Six', 'w6', 3)
    t.gy(1, 'Forest', 'gy-forest')
    t.act('w6', { index: 0, targetCardIds: ['gy-forest'] })
    expect(t.zone(1, 'handCards')).toContain('gy-forest')

    // -1: deal 1 damage to any target
    t.advanceFullTurnTo(1)
    t.act('w6', { index: 1, targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(19)

    // -7 emblem: cast Lightning Bolt from graveyard via Retrace by discarding a land!
    w6.numberCounter = 7
    t.gy(1, 'Lightning Bolt', 'gy-bolt')
    t.advanceFullTurnTo(1)
    t.act('w6', { index: 2 })
    t.setMana(1, { red: 1 })
    const gyBolt = t.seats[0].graveyardCards.find((c: any) => c.id === 'gy-bolt')
    const castRes = t.castCard(1, gyBolt, { targetSeatId: 2 }, { sourceZone: 'retrace', discardCardId: 'gy-forest' })
    expect(castRes.ok, castRes.error).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(16)
    expect(t.zone(1, 'graveyardCards')).toContain('gy-forest')
  })
})
