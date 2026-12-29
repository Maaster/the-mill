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

function setupTable(): any {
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

describe('P6.2A: Catalog & Stored Definitions (65 cards)', () => {
  it('all 65 single-face Planeswalkers exist in catalog and resolve stored spell definitions', () => {
    expect(ALL_65_NAMES).toHaveLength(65)
    for (const name of ALL_65_NAMES) {
      const card = cards.get(name)
      expect(card, name).toBeTruthy()
      const spellDef = getCardSpellDefinition(card)
      expect(spellDef, `spell definition for ${name}`).toBeTruthy()
    }
  })
})

describe('P6.2A Group 1: Cards 1-16 (Ajani Steadfast -> Garruk, Apex Predator)', () => {
  it('1. Ajani Steadfast: +1 pump/keywords, -2 counters on own creatures & other PWs, -7 emblem reduces damage to 1', () => {
    const t = setupTable()
    const ajani = t.putPW(1, 'Ajani Steadfast', 'ajani', 4)
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')

    // +1
    t.act('ajani', { index: 0, targetCardIds: ['bear'] })
    expect(t.cnt(ajani, 'loyalty')).toBe(5)
    expect(t.chars(bear).power).toBe(3)
    expect(t.chars(bear).toughness).toBe(3)
    expect(t.chars(bear).keywords).toEqual(expect.arrayContaining(['First Strike', 'Vigilance', 'Lifelink']))
    // Negative: once per turn loyalty restriction
    expect(t.activate('ajani', { index: 1 }).ok).toBe(false)

    // -2: +1/+1 counter on creatures, loyalty counter on OTHER planeswalkers (not Ajani himself)
    t.advanceFullTurnTo(1)
    t.act('ajani', { index: 1 })
    expect(t.cnt(ajani, 'loyalty')).toBe(3)
    expect(t.cnt(jace, 'loyalty')).toBe(4)
    expect(t.cnt(bear, '+1/+1')).toBe(1)

    // -7: emblem prevents all but 1 damage to you or planeswalkers you control
    ajani.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('ajani', { index: 2 })
    t.sba()
    expect(t.find('ajani')).toBeUndefined()
    // Bolt seat 1 -> only 1 damage
    const bolt1 = t.hand(2, 'Lightning Bolt', 'bolt1')
    expect(t.castCard(2, bolt1, { targetSeatId: 1 }).ok).toBe(true)
    t.drain()
    expect(t.seats[0].lifeTotal).toBe(19)
    // Bolt Jace -> only 1 loyalty removed (from 4 to 3)
    const bolt2 = t.hand(2, 'Lightning Bolt', 'bolt2')
    expect(t.castCard(2, bolt2, { targetCardId: 'jace' }).ok).toBe(true)
    t.drain()
    expect(t.cnt(jace, 'loyalty')).toBe(3)
  })

  it('2. Aminatou, the Fateshifter: +1 draw & put on top, -1 blink owned permanent, -6 rotate nonlands left/right', () => {
    const t = setupTable()
    const ami = t.putPW(1, 'Aminatou, the Fateshifter', 'ami', 3)
    t.deck(1, 'Island', 'd1')
    t.hand(1, 'Plains', 'h1')
    t.act('ami', { index: 0 }, [['h1']])
    expect(t.cnt(ami, 'loyalty')).toBe(4)
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect(t.topOfDeck(1).id).toBe('h1')

    // -1: blink permanent you own even if opponent controls it
    const bear = t.put(2, 'Grizzly Bears', 'bear')
    bear.ownerSeatId = 1
    t.advanceFullTurnTo(1)
    t.act('ami', { index: 1, targetCardId: 'bear' })
    expect(t.seatOf('bear')).toBe(1)

    // -6: rotate nonlands except Aminatou
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    const ownLand = t.put(1, 'Plains', 'own-land')
    ami.numberCounter = 6
    t.advanceFullTurnTo(1)
    t.act('ami', { index: 2 }, ['left'])
    expect(t.seatOf('opp-giant')).toBe(1)
    expect(t.seatOf('bear')).toBe(2)
    expect(t.seatOf('own-land')).toBe(1)
    expect(oppGiant.id).toBe('opp-giant')
    expect(ownLand.id).toBe('own-land')
  })

  it('3. Ashiok, Dream Render: blocks opponent own library search, allows yours, -1 mills 4 & exiles opp graveyards', () => {
    const t = setupTable()
    t.putPW(1, 'Ashiok, Dream Render', 'ashiok', 5)
    t.clearDeck(2)
    t.deck(2, 'Forest', 'opp-forest')
    t.deck(2, 'Island', 'opp-d1')
    t.deck(2, 'Island', 'opp-d2')
    t.deck(2, 'Island', 'opp-d3')
    t.deck(2, 'Island', 'opp-d4')
    t.gy(2, 'Grizzly Bears', 'opp-gy')

    // Opponent casting Rampant Growth cannot search their own library
    t.advanceFullTurnTo(2)
    const rg = t.hand(2, 'Rampant Growth', 'rg')
    t.setMana(2, { green: 2 })
    expect(t.castCard(2, rg).ok).toBe(true)
    t.drain()
    expect(t.zone(2, 'mainDeck')).toContain('opp-forest')
    expect(t.seats[1].battlefieldCards.some((c: any) => c.id === 'opp-forest')).toBe(false)

    // Seat 1's Path to Exile on opponent's creature DOES allow opponent to search (controlled by seat 1, not opponent)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    const path = t.hand(1, 'Path to Exile', 'path')
    t.setMana(1, { white: 1 })
    expect(t.castCard(1, path, { targetCardId: oppBear.id }).ok).toBe(true)
    t.drain(['opp-forest'])
    expect(t.seatOf('opp-forest')).toBe(2)

    // -1: target player mills 4, then exile each opponent's graveyard
    t.act('ashiok', { index: 0, targetSeatId: 2 })
    expect(t.zone(2, 'graveyardCards')).toEqual([])
    expect(t.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-gy', 'opp-d1', 'opp-d2', 'opp-d3', 'opp-d4']))
  })

  it('4. Basri Ket: +1 counter+indestructible, -2 delayed nontoken attack tokens, -6 combat emblem', () => {
    const t = setupTable()
    const basri = t.putPW(1, 'Basri Ket', 'basri', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    bear.summoningSick = false

    t.act('basri', { index: 0, targetCardIds: ['bear'] })
    expect(t.cnt(bear, '+1/+1')).toBe(1)
    expect(t.chars(bear).keywords).toContain('Indestructible')

    // -2: whenever nontoken creatures attack, create that many tapped & attacking 1/1 Soldiers
    t.advanceFullTurnTo(1)
    t.act('basri', { index: 1 })
    t.attack('bear')
    t.drain()
    const soldiers = t.tokens(1, 'Soldier')
    expect(soldiers).toHaveLength(1)
    expect(soldiers[0].rotation).toBe(90)

    // -6 emblem: at beginning of combat on your turn, create 1/1 Soldier then +1/+1 counter on each creature you control
    basri.numberCounter = 6
    t.advanceFullTurnTo(1)
    t.act('basri', { index: 2 })
    t.step('precombatMain', 1)
    t.drain()
    expect(t.tokens(1, 'Soldier')).toHaveLength(2)
    expect(t.cnt(bear, '+1/+1')).toBe(2)
  })

  it("5. Calix, Destiny's Hand: +1 dig 4 for enchantment, -3 exile until own enchantment leaves, -7 return all enchantments", () => {
    const t = setupTable()
    const calix = t.putPW(1, "Calix, Destiny's Hand", 'calix', 4)
    t.deck(1, 'Pacifism', 'd-pac')
    t.deck(1, 'Plains', 'd-p1')
    t.deck(1, 'Plains', 'd-p2')
    t.deck(1, 'Plains', 'd-p3')
    t.act('calix', { index: 0 }, [['d-pac']])
    expect(t.zone(1, 'handCards')).toContain('d-pac')

    // -3: exile opp creature until your enchantment leaves
    const anthem = t.put(1, 'Glorious Anthem', 'anthem')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    t.act('calix', { index: 1, targetGroups: [{ cardId: 'opp-bear' }, { cardId: 'anthem' }] })
    expect(t.zone(2, 'exileCards')).toContain('opp-bear')
    // Destroy anthem with Disenchant -> oppBear returns!
    const dis = t.hand(2, 'Disenchant', 'dis')
    t.setMana(2, { white: 1, colorless: 1 })
    expect(t.castCard(2, dis, { targetCardId: anthem.id }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('opp-bear')).toBe(2)

    // -7: return all enchantment cards from graveyard to battlefield
    calix.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('calix', { index: 2 })
    expect(t.seatOf('anthem')).toBe(1)
  })

  it('6. Chandra, Fire Artisan: loyalty-removed trigger deals damage, +1 & -7 impulse exile-play', () => {
    const t = setupTable()
    const chandra = t.putPW(1, 'Chandra, Fire Artisan', 'chandra', 4)
    t.deck(1, 'Plains', 'd1')
    t.act('chandra', { index: 0 })
    expect(t.zone(1, 'exileCards')).toContain('d1')

    // Opponent bolts Chandra for 3 -> removes 3 loyalty -> triggers 3 damage to target opponent!
    const bolt = t.hand(2, 'Lightning Bolt', 'bolt')
    expect(t.castCard(2, bolt, { targetCardId: 'chandra' }).ok).toBe(true)
    t.drain()
    expect(t.cnt(chandra, 'loyalty')).toBe(2)
    expect(t.seats[1].lifeTotal).toBe(17)

    // -7: removing 7 loyalty also triggers 7 damage and exiles top 7 cards
    chandra.numberCounter = 8
    for (let i = 1; i <= 7; i += 1) t.deck(1, 'Mountain', `m${i}`)
    t.advanceFullTurnTo(1)
    t.act('chandra', { index: 1 })
    expect(t.seats[1].lifeTotal).toBe(10)
    expect(t.zone(1, 'exileCards')).toContain('m7')
  })

  it("7. Chandra, Flame's Catalyst: +1 3 dmg to opps, -2 cast red instant/sorcery from GY w/ exile, -8 wheel + free cast from hand", () => {
    const t = setupTable()
    const chandra = t.putPW(1, "Chandra, Flame's Catalyst", 'chandra', 5)
    t.act('chandra', { index: 0 })
    expect(t.seats[1].lifeTotal).toBe(17)

    // -2: cast Lightning Bolt from graveyard -> exiles instead of returning to graveyard
    t.gy(1, 'Lightning Bolt', 'gy-bolt')
    t.advanceFullTurnTo(1)
    const act2 = t.activate('chandra', { index: 1, targetCardId: 'gy-bolt' })
    expect(act2.ok, act2.error).toBe(true)
    t.resolve()
    expect(t.choice()?.decision?.type).toBe('castOffer')
    const gyBolt = t.seats[0].graveyardCards.find((c: any) => c.id === 'gy-bolt')
    expect(t.castCard(1, gyBolt, { targetSeatId: 2 }, { sourceZone: 'effect' }).ok).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(14)
    expect(t.zone(1, 'exileCards')).toContain('gy-bolt')
    expect(t.zone(1, 'graveyardCards')).not.toContain('gy-bolt')

    // -8: discard hand, draw 7, cast spells from hand free until EOT
    chandra.numberCounter = 8
    t.hand(1, 'Plains', 'old-hand')
    for (let i = 1; i <= 6; i += 1) t.deck(1, 'Mountain', `m${i}`)
    t.deck(1, 'Shivan Dragon', 'dragon')
    t.advanceFullTurnTo(1)
    t.act('chandra', { index: 2 })
    expect(t.zone(1, 'graveyardCards')).toContain('old-hand')
    expect(t.zone(1, 'handCards')).toHaveLength(7)
    t.setMana(1, {})
    const dragon = t.seats[0].handCards.find((c: any) => c.id === 'dragon')
    expect(t.castCard(1, dragon).ok).toBe(true)
    t.drain()
    expect(t.seatOf('dragon')).toBe(1)
  })

  it('8. Chandra, Pyromaster: +1 ping player + opp creature cant block, 0 impulse, -7 exile 10 & copy 3x free', () => {
    const t = setupTable()
    const chandra = t.putPW(1, 'Chandra, Pyromaster', 'chandra', 4)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.act('chandra', { index: 0, targetGroups: [{ seatId: 2 }, { cardId: 'opp-bear' }] })
    expect(t.seats[1].lifeTotal).toBe(19)
    expect(oppBear.damageMarked).toBe(1)
    expect(t.chars(oppBear).keywords).toContain("Can't block")

    // 0: impulse top card
    t.deck(1, 'Mountain', 'm0')
    t.advanceFullTurnTo(1)
    t.act('chandra', { index: 1 })
    expect(t.zone(1, 'exileCards')).toContain('m0')

    // -7: exile 10, copy Shock 3 times free!
    chandra.numberCounter = 7
    for (let i = 1; i <= 9; i += 1) t.deck(1, 'Mountain', `mx${i}`)
    t.deck(1, 'Shock', 'top-shock')
    t.advanceFullTurnTo(1)
    const act7 = t.activate('chandra', { index: 2 })
    expect(act7.ok, act7.error).toBe(true)
    t.resolve()
    // Choose top-shock if prompted, then cast 3 free copies via castOffer!
    if (t.choice()?.decision?.type === 'chooseObjects') {
      t.answer(1, { cardIds: ['top-shock'], values: ['top-shock'] })
    }
    for (let n = 0; n < 3; n += 1) {
      expect(t.choice()?.decision?.type).toBe('castOffer')
      const opt = t.choice().decision.options[0]
      expect(t.castCard(1, opt.spellCard, { targetSeatId: 2 }, { sourceZone: 'effect' }).ok).toBe(true)
    }
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(13) // 19 - 2*3 = 13
  })

  it('9. Comet, Stellar Pup: deterministic d6 roll tests all 4 branches (1-2 squirrels, 3 regrow <=2, 4-5 dmg then -2, 6 +1 & 2 extra loyalty activations)', () => {
    const t = setupTable()
    const comet = t.putPW(1, 'Comet, Stellar Pup', 'comet', 5)
    t.gy(1, 'Grizzly Bears', 'gy-bear')

    const spy = vi.spyOn(Math, 'random')
    try {
      // Roll 1 -> +2 loyalty, 2 haste Squirrels
      spy.mockReturnValueOnce(0.05) // 1
      t.act('comet', { index: 0 })
      expect(t.cnt(comet, 'loyalty')).toBe(7)
      const sqs = t.tokens(1, 'Squirrel')
      expect(sqs).toHaveLength(2)
      expect(t.chars(sqs[0]).keywords).toContain('Haste')

      // Roll 6 -> +1 loyalty AND can activate Comet two more times this turn!
      t.advanceFullTurnTo(1)
      spy.mockReturnValueOnce(0.95) // 6
      t.act('comet', { index: 0 })
      expect(t.cnt(comet, 'loyalty')).toBe(8)

      // 2nd activation this turn: Roll 3 -> -1 loyalty, return MV<=2 card from GY (only 1 candidate so auto-picked!)
      spy.mockReturnValueOnce(0.45) // 3
      t.act('comet', { index: 0 })
      expect(t.cnt(comet, 'loyalty')).toBe(7)
      expect(t.zone(1, 'handCards')).toContain('gy-bear')

      // 3rd activation this turn: Roll 4 -> deals 7 dmg to opp, then -2 loyalty (to 5)
      spy.mockReturnValueOnce(0.6) // 4
      t.act('comet', { index: 0 }, ['seat:2'])
      expect(t.seats[1].lifeTotal).toBe(13)
      expect(t.cnt(comet, 'loyalty')).toBe(5)

      // 4th activation this turn must fail (only 2 extra = 3 total)
      expect(t.activate('comet', { index: 0 }).ok).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  it('10. Dack Fayden: +1 draw 2 discard 2, -2 steal artifact, -6 emblem steals permanents targeted by your spells', () => {
    const t = setupTable()
    const dack = t.putPW(1, 'Dack Fayden', 'dack', 3)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    t.act('dack', { index: 0, targetSeatId: 1 }, ['d1', 'd2'])
    expect(t.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['d1', 'd2']))

    // -2: steal opponent artifact
    const ring = t.put(2, 'Sol Ring', 'opp-ring')
    t.advanceFullTurnTo(1)
    t.act('dack', { index: 1, targetCardId: ring.id })
    expect(t.seatOf('opp-ring')).toBe(1)

    // -6 emblem: casting Giant Growth targeting opponent's Hill Giant steals it!
    dack.numberCounter = 6
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    t.advanceFullTurnTo(1)
    t.act('dack', { index: 2 })
    const gg = t.hand(1, 'Giant Growth', 'gg')
    expect(t.castCard(1, gg, { targetCardId: oppGiant.id }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('opp-giant')).toBe(1)
  })

  it('11. Domri, Anarch of Bolas: +1/+0 static, +1 mana & uncounterable creatures, -2 fight', () => {
    const t = setupTable()
    const domri = t.putPW(1, 'Domri, Anarch of Bolas', 'domri', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    expect(t.chars(bear).power).toBe(3)
    expect(t.chars(bear).toughness).toBe(2)

    // +1: add R or G, creature spells can't be countered
    t.setMana(1, {})
    t.act('domri', { index: 0, keepMana: true }, ['green'])
    expect(t.seats[0].manaCounters.green).toBe(1)
    t.setMana(1, { green: 2 })
    const handBear = t.hand(1, 'Grizzly Bears', 'hb')
    expect(t.castCard(1, handBear).ok).toBe(true)
    t.setMana(2, { blue: 2 })
    const cs = t.hand(2, 'Counterspell', 'cs')
    const stackId = t.state.stack[0].id
    const csRes = t.castCard(2, cs, { stackObjectId: stackId })
    expect(csRes.ok, csRes.error).toBe(true)
    t.drain()
    expect(t.seatOf('hb')).toBe(1) // Was NOT countered!

    // -2: fight
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    t.advanceFullTurnTo(1)
    t.act('domri', { index: 1, targetGroups: [{ cardId: 'bear' }, { cardId: oppGiant.id }] })
    t.sba()
    expect(t.find('bear')).toBeUndefined()
    expect(t.find('opp-giant')).toBeUndefined()
    expect(t.cnt(domri, 'loyalty')).toBe(2)
  })

  it('12. Domri, Chaos Bringer: +1 mana granting Riot, -3 dig 4 for up to 2 creatures, -8 end step 4/4 Beast emblem', () => {
    const t = setupTable()
    const domri = t.putPW(1, 'Domri, Chaos Bringer', 'domri', 5)
    t.setMana(1, { colorless: 1 })
    t.act('domri', { index: 0, keepMana: true }, ['green'])
    const handBear = t.hand(1, 'Grizzly Bears', 'riot-bear')
    expect(t.castCard(1, handBear).ok).toBe(true)
    t.drain(['haste'])
    const rb = t.find('riot-bear')
    expect(rb).toBeTruthy()
    expect(t.chars(rb).keywords).toContain('Haste')

    // -3: dig 4 for up to 2 creatures
    t.deck(1, 'Grizzly Bears', 'c1')
    t.deck(1, 'Hill Giant', 'c2')
    t.deck(1, 'Forest', 'f1')
    t.deck(1, 'Mountain', 'm1')
    t.advanceFullTurnTo(1)
    t.act('domri', { index: 1 }, [['c1', 'c2']])
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['c1', 'c2']))

    // -8: emblem creates 4/4 Beast with trample at each end step
    domri.numberCounter = 8
    t.advanceFullTurnTo(1)
    t.act('domri', { index: 2 })
    t.step('postcombatMain', 1)
    t.drain()
    const beasts = t.tokens(1, 'Beast')
    expect(beasts).toHaveLength(1)
    expect(t.chars(beasts[0]).keywords).toContain('Trample')
  })

  it('13. Dovin Baan: +1 -3/-0 & cant activate until next turn, -1 gain 2 & draw 1, -7 emblem limits opp untap to 2', () => {
    const t = setupTable()
    const dovin = t.putPW(1, 'Dovin Baan', 'dovin', 3)
    const tim = t.put(2, 'Prodigal Sorcerer', 'tim')
    tim.summoningSick = false

    t.act('dovin', { index: 0, targetCardIds: ['tim'] })
    expect(t.chars(tim).power).toBe(-2)
    expect(t.activate('tim', { seatId: 2, index: 0, targetSeatId: 1 }).ok).toBe(false)

    // -1: gain 2, draw 1
    t.deck(1, 'Island', 'd1')
    t.advanceFullTurnTo(1)
    t.act('dovin', { index: 1 })
    expect(t.seats[0].lifeTotal).toBe(22)
    expect(t.zone(1, 'handCards')).toContain('d1')

    // -7 emblem: opponent can't untap more than 2 permanents during their untap step
    dovin.numberCounter = 7
    const l1 = t.put(2, 'Island', 'l1')
    const l2 = t.put(2, 'Island', 'l2')
    const l3 = t.put(2, 'Island', 'l3')
    t.advanceFullTurnTo(1)
    t.act('dovin', { index: 2 })
    l1.rotation = 90
    l2.rotation = 90
    l3.rotation = 90
    // Advance from seat 1's endStep -> seat 2's untap step runs with max 2 untaps!
    Object.assign(t.state, { step: 'cleanup', prioritySeatId: 1, attackers: [], blockers: [] })
    const adv: any = advanceTurnWithCombat(t.seats, t.state)
    Object.assign(t.state, adv)
    expect(t.state.untapRestrictions?.some((r: any) => r.type === 'permanent' && r.maximum === 2)).toBe(true)
    // Advancing out of untap keeping 0 tapped (trying to untap 3) MUST fail!
    const failUntap: any = advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities, [])
    expect(failUntap.ok).toBe(false)
    // Keeping 1 tapped (untapping only 2) succeeds!
    const okUntap: any = advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities, ['l3'])
    expect(okUntap.ok, okUntap.error).toBe(true)
    expect(l3.rotation).toBe(90)
  })

  it('14. Dovin, Hand of Control: opp artifact/instant/sorcery +1 tax, -1 prevent damage to & by opp permanent', () => {
    const t = setupTable()
    t.putPW(1, 'Dovin, Hand of Control', 'dovin', 5)
    // Opponent trying to cast Lightning Bolt with only 1 red mana fails (costs {1}{R})
    const bolt = t.hand(2, 'Lightning Bolt', 'bolt')
    t.setMana(2, { red: 1 })
    expect(t.castCard(2, bolt, { targetSeatId: 1 }).ok).toBe(false)
    // With 2 mana it succeeds
    t.setMana(2, { red: 1, colorless: 1 })
    expect(t.castCard(2, bolt, { targetSeatId: 1 }).ok).toBe(true)
    t.drain()
    expect(t.seats[0].lifeTotal).toBe(17)

    // -1: prevent damage dealt by & to opponent's Prodigal Sorcerer
    const tim = t.put(2, 'Prodigal Sorcerer', 'tim')
    tim.summoningSick = false
    t.act('dovin', { index: 0, targetCardId: 'tim' })
    t.act('tim', { seatId: 2, index: 0, targetSeatId: 1 })
    expect(t.seats[0].lifeTotal).toBe(17) // prevented!
  })

  it('15. Ellywick Tumblestrum: +1 venture, -2 dig 6 creature (+3 life if legendary), -7 emblem +2/+2 per completed dungeon & trample/haste', () => {
    const t = setupTable()
    const elly = t.putPW(1, 'Ellywick Tumblestrum', 'elly', 4)
    const dg = t.addDungeon(1)
    t.act('elly', { index: 0 })
    expect(dg.dungeonRoom).toBe(0)

    // -2: dig 6, pick legendary Isamaru -> gain 3 life
    t.deck(1, 'Isamaru, Hound of Konda', 'dog')
    for (let i = 1; i <= 5; i += 1) t.deck(1, 'Forest', `f${i}`)
    t.advanceFullTurnTo(1)
    t.act('elly', { index: 1 }, [['dog']])
    expect(t.zone(1, 'handCards')).toContain('dog')
    expect(t.seats[0].lifeTotal).toBe(23)

    // -7 emblem: creatures get trample, haste, +2/+2 per differently named completed dungeon
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    t.seats[0].completedDungeonNames = ['Lost Mine of Phandelver', 'Tomb of Annihilation']
    elly.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('elly', { index: 2 })
    expect(t.chars(bear).keywords).toEqual(expect.arrayContaining(['Trample', 'Haste']))
    expect(t.chars(bear).power).toBe(6) // 2 + 2*2
    expect(t.chars(bear).toughness).toBe(6)
  })

  it('16. Garruk, Apex Predator: +1 destroy other PW, +1 3/3 deathtouch Beast, -3 destroy creature + gain toughness, -8 opp emblem', () => {
    const t = setupTable()
    const garruk = t.putPW(1, 'Garruk, Apex Predator', 'garruk', 5)
    const oppJace = t.putPW(2, 'Jace Beleren', 'opp-jace', 3)
    // Negative: cannot target Garruk himself with +1A
    expect(t.activate('garruk', { index: 0, targetCardId: 'garruk' }).ok).toBe(false)
    t.act('garruk', { index: 0, targetCardId: oppJace.id })
    expect(t.find('opp-jace')).toBeUndefined()

    t.advanceFullTurnTo(1)
    t.act('garruk', { index: 1 })
    const beasts = t.tokens(1, 'Beast')
    expect(beasts).toHaveLength(1)
    expect(t.chars(beasts[0]).keywords).toContain('Deathtouch')

    const oppAngel = t.put(2, 'Serra Angel', 'opp-angel')
    t.advanceFullTurnTo(1)
    t.act('garruk', { index: 2, targetCardId: oppAngel.id })
    expect(t.find('opp-angel')).toBeUndefined()
    expect(t.seats[0].lifeTotal).toBe(24)

    // -8: opponent gets emblem: whenever a creature attacks opponent, it gets +5/+5 and trample
    garruk.numberCounter = 8
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    bear.summoningSick = false
    t.advanceFullTurnTo(1)
    t.act('garruk', { index: 3, targetSeatId: 2 })
    t.attack('bear')
    t.drain()
    expect(t.chars(bear).power).toBe(7)
    expect(t.chars(bear).toughness).toBe(7)
    expect(t.chars(bear).keywords).toContain('Trample')
  })
})

describe('P6.2A Group 2: Cards 17-33 (Garruk, Curse Breaker -> Liliana of the Dark Realms)', () => {
  it('17. Garruk, Curse Breaker: power>=4 ETB draws, +2 untap 2 lands, -3 4/4 Beast (triggers own draw!), -4 opp-attackers +2/+2 trample', () => {
    const t = setupTable()
    const garruk = t.putPW(1, 'Garruk, Curse Breaker', 'garruk', 4)
    t.deck(1, 'Forest', 'd1')
    t.deck(1, 'Forest', 'd2')
    // -3 creates 4/4 Beast -> triggers Garruk's power>=4 draw (draws top card d2)!
    t.act('garruk', { index: 1 })
    expect(t.tokens(1, 'Beast')).toHaveLength(1)
    expect(t.zone(1, 'handCards')).toContain('d2')

    // +2 untaps up to 2 tapped lands
    const f1 = t.put(1, 'Forest', 'f1'); f1.rotation = 90
    const f2 = t.put(1, 'Forest', 'f2'); f2.rotation = 90
    t.advanceFullTurnTo(1)
    t.act('garruk', { index: 0, targetCardIds: ['f1', 'f2'] })
    expect(f1.rotation).toBe(0)
    expect(f2.rotation).toBe(0)

    // -4: creatures attacking opponent get +2/+2 and trample
    garruk.numberCounter = 4
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    bear.summoningSick = false
    t.advanceFullTurnTo(1)
    t.act('garruk', { index: 2 })
    t.attack('bear')
    t.drain()
    expect(t.chars(bear).power).toBe(4)
    expect(t.chars(bear).keywords).toContain('Trample')
  })

  it('18. Geyadrone Dihada: protection from corruption-counter permanents, +1 drain 2 & corruption counter, -3 threaten + counter, -7 steal all corrupted', () => {
    const t = setupTable()
    const geya = t.putPW(1, 'Geyadrone Dihada', 'geya', 4)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.act('geya', { index: 0, targetCardIds: ['opp-bear'] })
    expect(t.seats[0].lifeTotal).toBe(22)
    expect(t.seats[1].lifeTotal).toBe(18)
    expect(t.cnt(oppBear, 'corruption')).toBe(1)

    // Protection from permanents with corruption counters: opp-tim with corruption counter cannot target Geya
    const oppTim = t.put(2, 'Prodigal Sorcerer', 'opp-tim')
    oppTim.summoningSick = false
    oppTim.counters = { corruption: 1 }
    expect(t.activate('opp-tim', { seatId: 2, index: 0, targetCardId: 'geya' }).ok).toBe(false)

    // -3: threaten oppTim + untap + corruption + haste
    t.advanceFullTurnTo(1)
    t.act('geya', { index: 1, targetCardId: 'opp-tim' })
    expect(t.seatOf('opp-tim')).toBe(1)
    expect(t.cnt(oppTim, 'corruption')).toBe(2)
    expect(t.chars(oppTim).keywords).toContain('Haste')

    // -7: permanently gain control of all permanents with corruption counters
    geya.numberCounter = 7
    t.advanceFullTurnTo(1)
    t.act('geya', { index: 2 })
    expect(t.seatOf('opp-bear')).toBe(1)
    expect(t.seatOf('opp-tim')).toBe(1)
  })

  it('19. Gideon Jura: +2 forces opp creatures to attack Gideon next turn, -2 destroys tapped creature, 0 animates 6/6 with damage prevention', () => {
    const t = setupTable()
    const gideon = t.putPW(1, 'Gideon Jura', 'gideon', 6)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false

    // +2 targeting opponent
    t.act('gideon', { index: 0, targetSeatId: 2 })
    // Opponent's next turn: trying to advance out of declareAttackers without attacking Gideon fails!
    t.nextTurn('declareAttackers')
    const finFail: any = advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
    expect(finFail.ok).toBe(false)
    // Declaring oppBear attacking Gideon succeeds!
    const atkRes: any = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1, undefined, undefined, 'gideon')
    expect(atkRes.ok, atkRes.error).toBe(true)

    // -2: destroy tapped creature (oppBear is now tapped from attacking)
    t.advanceFullTurnTo(1)
    const oppUntapped = t.put(2, 'Hill Giant', 'opp-giant')
    expect(t.activate('gideon', { index: 1, targetCardId: oppUntapped.id }).ok).toBe(false)
    t.act('gideon', { index: 1, targetCardId: 'opp-bear' })
    expect(t.find('opp-bear')).toBeUndefined()

    // 0: 6/6 Human Soldier creature still a planeswalker, prevents all damage to him
    t.advanceFullTurnTo(1)
    t.act('gideon', { index: 2 })
    const gc = t.chars(gideon)
    expect(gc.power).toBe(6)
    expect(gc.toughness).toBe(6)
    expect(gc.typeLine).toMatch(/\bCreature\b/)
    expect(gc.typeLine).toMatch(/\bPlaneswalker\b/)
    const bolt = t.hand(2, 'Lightning Bolt', 'bolt')
    expect(t.castCard(2, bolt, { targetCardId: 'gideon' }).ok).toBe(true)
    t.drain()
    expect(gideon.damageMarked ?? 0).toBe(0)
  })

  it('20. Gideon of the Trials: +1 prevent damage by permanent, 0 4/4 indestructible, 0 emblem prevents loss only while Gideon controlled', () => {
    const t = setupTable()
    const gideon = t.putPW(1, 'Gideon of the Trials', 'gideon', 3)
    const tim = t.put(2, 'Prodigal Sorcerer', 'tim')
    tim.summoningSick = false
    t.act('gideon', { index: 0, targetCardId: 'tim' })
    t.act('tim', { seatId: 2, index: 0, targetSeatId: 1 })
    expect(t.seats[0].lifeTotal).toBe(20) // prevented

    // 0A: 4/4 indestructible
    t.advanceFullTurnTo(1)
    t.act('gideon', { index: 1 })
    expect(t.chars(gideon).power).toBe(4)
    expect(t.chars(gideon).keywords).toContain('Indestructible')

    // 0B: emblem prevents losing at 0 life while Gideon is controlled; removing Gideon causes loss
    t.advanceFullTurnTo(1)
    t.act('gideon', { index: 2 })
    t.seats[0].lifeTotal = 0
    t.sba()
    expect(t.seats[0].isEliminated).not.toBe(true)
    gideon.numberCounter = 0
    t.sba()
    expect(t.find('gideon')).toBeUndefined()
    t.sba()
    expect(t.seats[0].isEliminated).toBe(true)
  })

  it('21. Huatli, Warrior Poet: +2 gain greatest power, 0 3/3 Dino, -X divided damage & cant block', () => {
    const t = setupTable()
    const huatli = t.putPW(1, 'Huatli, Warrior Poet', 'huatli', 3)
    t.act('huatli', { index: 1 })
    const dino = t.tokens(1, 'Dinosaur')[0]
    expect(dino).toBeTruthy()
    expect(t.chars(dino).power).toBe(3)

    t.advanceFullTurnTo(1)
    t.act('huatli', { index: 0 })
    expect(t.seats[0].lifeTotal).toBe(23)

    // -X (X=2) divided across 2 creatures
    const opp1 = t.put(2, 'Grizzly Bears', 'o1')
    const opp2 = t.put(2, 'Hill Giant', 'o2')
    t.advanceFullTurnTo(1)
    t.act('huatli', { index: 2, xValue: 2, targetCardIds: ['o1', 'o2'], targetDivisions: [1, 1] })
    expect(opp1.damageMarked).toBe(1)
    expect(opp2.damageMarked).toBe(1)
    expect(t.chars(opp1).keywords).toContain("Can't block")
    expect(t.chars(opp2).keywords).toContain("Can't block")
  })

  it('22. Jace, Mirror Mage: kicked ETB creates nonlegendary 1-loyalty copy, +1 scry 2, 0 draw & lose loyalty equal to MV', () => {
    const t = setupTable()
    const jaceCard = t.hand(1, 'Jace, Mirror Mage', 'jace-hand')
    t.setMana(1, { blue: 2, colorless: 3 })
    const castRes = t.castCard(1, jaceCard, {}, { costs: { optional: ['kicker'] } })
    expect(castRes.ok, castRes.error).toBe(true)
    t.drain()
    const jaces = t.seats[0].battlefieldCards.filter((c: any) => c.name === 'Jace, Mirror Mage')
    expect(jaces).toHaveLength(2)
    const tokenCopy = jaces.find((c: any) => c.isToken)
    expect(tokenCopy).toBeTruthy()
    expect(t.cnt(tokenCopy, 'loyalty')).toBe(1)
    expect(t.chars(tokenCopy).typeLine).not.toMatch(/\bLegendary\b/)

    // +1 scry 2
    const orig = jaces.find((c: any) => !c.isToken)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Grizzly Bears', 'd2')
    t.act(orig.id, { index: 0 })
    expect(t.cnt(orig, 'loyalty')).toBe(5)

    // 0: draw top card (Grizzly Bears MV 2) and remove 2 loyalty
    t.deck(1, 'Grizzly Bears', 'top-bear')
    t.advanceFullTurnTo(1)
    t.act(orig.id, { index: 1 })
    expect(t.cnt(orig, 'loyalty')).toBe(3)
    expect(t.zone(1, 'handCards')).toContain('top-bear')
  })

  it('23. Jace, Multiverse Architect: opp combat tax blocks attacking Jaces if unpaid, +1 draw 2 bottom 1, -3 polymorph own permanent', () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace, Multiverse Architect', 'jace', 4)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false

    // Opponent begins combat, declines {2} -> cannot attack Jace!
    t.advanceFullTurnTo(2, 'precombatMain')
    t.step('precombatMain', 2)
    t.drain(['decline'])
    t.state.step = 'declareAttackers'
    const atkJace: any = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1, undefined, undefined, 'jace')
    expect(atkJace.ok).toBe(false)

    // +1: draw 2, put 1 on bottom
    t.advanceFullTurnTo(1)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    t.act('jace', { index: 0 }, [['d1']])
    expect(t.bottomOfDeck(1).id).toBe('d1')

    // -3: exile another creature you control, polymorph into top creature/PW from library
    const myBear = t.put(1, 'Grizzly Bears', 'my-bear')
    t.clearDeck(1)
    t.deck(1, 'Serra Angel', 'found-angel')
    t.deck(1, 'Island', 'skip-land') // top of deck (popped first)
    t.advanceFullTurnTo(1)
    t.act('jace', { index: 1, targetCardId: myBear.id })
    expect(t.zone(1, 'exileCards')).toContain('my-bear')
    expect(t.seatOf('found-angel')).toBe(1)
    expect(t.cnt(jace, 'loyalty')).toBe(2)
  })

  it('24. Jace, Wielder of Mysteries: empty-library draw wins instead, +1 mill 2 draw 1, -8 draw 7 win if empty', () => {
    const t = setupTable()
    t.putPW(1, 'Jace, Wielder of Mysteries', 'jace', 4)
    t.clearDeck(1)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    // +1 targeting self: mills 2, then tries to draw from empty library -> wins!
    t.act('jace', { index: 0, targetSeatId: 1 })
    expect(t.state.winnerSeatId).toBe(1)

    // Also test -8 with 7 cards in library -> draws all 7 -> library empty -> wins!
    const t2 = setupTable()
    t2.putPW(1, 'Jace, Wielder of Mysteries', 'jace2', 8)
    t2.clearDeck(1)
    for (let i = 1; i <= 7; i += 1) t2.deck(1, 'Island', `i${i}`)
    t2.act('jace2', { index: 1 })
    expect(t2.state.winnerSeatId).toBe(1)
  })

  it('25. Jaya Ballard: +1 {R}{R}{R} instant/sorcery only, +1 rummage up to 3, -8 emblem casts instants/sorceries from GY with exile', () => {
    const t = setupTable()
    const jaya = t.putPW(1, 'Jaya Ballard', 'jaya', 5)
    t.setMana(1, {})
    t.act('jaya', { index: 0, keepMana: true })
    // Restricted {R}{R}{R} can cast Lightning Bolt
    const bolt = t.hand(1, 'Lightning Bolt', 'bolt')
    expect(t.castCard(1, bolt, { targetSeatId: 2 }).ok).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(17)

    // +1B: discard up to 3 (discard 2, decline 3rd), draw 2
    t.hand(1, 'Mountain', 'h1')
    t.hand(1, 'Mountain', 'h2')
    t.deck(1, 'Opt', 'd1')
    t.deck(1, 'Shock', 'd2')
    t.advanceFullTurnTo(1)
    t.act('jaya', { index: 1 }, ['h1', 'h2'])
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2']))

    // -8 emblem: cast Lightning Bolt from graveyard -> exiles on resolve
    jaya.numberCounter = 8
    t.advanceFullTurnTo(1)
    t.act('jaya', { index: 2 })
    t.setMana(1, { red: 1 })
    const gyBolt = t.seats[0].graveyardCards.find((c: any) => c.id === 'bolt')
    expect(gyBolt).toBeTruthy()
    const jayaRecast = t.castCard(1, gyBolt, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
    expect(jayaRecast.ok, jayaRecast.error).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(14)
    expect(t.zone(1, 'exileCards')).toContain('bolt')
  })

  it('26. Jeska, Thrice Reborn: enters with loyalty = commander casts, 0 triples combat damage to opp, -X deals X to up to 3 targets', () => {
    const t = setupTable()
    t.seats[0].commanderCastCounts = { cmd1: 3 }
    const jeskaHand = t.hand(1, 'Jeska, Thrice Reborn', 'jeska-h')
    t.setMana(1, { red: 1, colorless: 2 })
    expect(t.castCard(1, jeskaHand).ok).toBe(true)
    t.drain()
    const jeska = t.find('jeska-h')
    expect(t.cnt(jeska, 'loyalty')).toBe(3)

    // 0: target creature triples combat damage to opponents
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    bear.summoningSick = false
    t.act('jeska-h', { index: 0, targetCardId: 'bear' })
    t.attack('bear')
    t.dealCombatDamage()
    expect(t.seats[1].lifeTotal).toBe(14) // 2 * 3 = 6 dmg

    // -X (X=2) to opponent + opp creature
    const oppGiant = t.put(2, 'Hill Giant', 'og')
    t.advanceFullTurnTo(1)
    t.act('jeska-h', { index: 1, xValue: 2, selectedTargetSeatIds: [2], targetCardIds: ['og'] })
    expect(t.seats[1].lifeTotal).toBe(12)
    expect(oppGiant.damageMarked).toBe(2)
  })

  it('27. Kaito, Bane of Nightmares: static 3/4 Ninja w/ hexproof on your turn (not Planeswalker), +1 Ninja emblem, 0 surveil 2 + opp life-loss draw, -2 tap + 2 stun', () => {
    const t = setupTable()
    const kaito = t.putPW(1, 'Kaito, Bane of Nightmares', 'kaito', 4)
    // During your turn with loyalty >= 1: 3/4 Ninja Creature with Hexproof, NOT Planeswalker
    const kcOwn = t.chars(kaito)
    expect(kcOwn.typeLine).toMatch(/\bCreature\b/)
    expect(kcOwn.typeLine).not.toMatch(/\bPlaneswalker\b/)
    expect(kcOwn.typeLine).toMatch(/\bNinja\b/)
    expect(kcOwn.keywords).toContain('Hexproof')
    expect(kcOwn.power).toBe(3)
    expect(kcOwn.toughness).toBe(4)

    // Still can activate loyalty abilities (CR 606.2)! +1 emblem gives Ninjas +1/+1 -> Kaito becomes 4/5!
    t.act('kaito', { index: 0 })
    expect(t.chars(kaito).power).toBe(4)
    expect(t.chars(kaito).toughness).toBe(5)

    // On opponent's turn: Kaito reverts to Planeswalker (not Creature)
    t.advanceFullTurnTo(2)
    const kcOpp = t.chars(kaito)
    expect(kcOpp.typeLine).toMatch(/\bPlaneswalker\b/)
    expect(kcOpp.typeLine).not.toMatch(/\bCreature\b/)

    // Back to your turn: 0 surveil 2 + draw if opponent lost life this turn
    t.advanceFullTurnTo(1)
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    t.deck(1, 'Swamp', 'd3')
    const bolt = t.hand(1, 'Lightning Bolt', 'bolt')
    t.setMana(1, { red: 1 })
    expect(t.castCard(1, bolt, { targetSeatId: 2 }).ok).toBe(true)
    t.drain()
    const handBefore = t.seats[0].handCards.length
    t.act('kaito', { index: 1 })
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)

    // -2: tap target creature & put 2 stun counters on it
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    t.act('kaito', { index: 2, targetCardId: 'opp-bear' })
    expect(oppBear.rotation).toBe(90)
    expect(t.cnt(oppBear, 'stun')).toBe(2)
  })

  it('28. Kasmina, Enigma Sage: shares loyalty abilities with other own PWs, +2 scry 1, -X Fractal, -8 tutor & free cast matching-color instant/sorcery', () => {
    const t = setupTable()
    const kasmina = t.putPW(1, 'Kasmina, Enigma Sage', 'kasmina', 4)
    const ajani = t.putPW(1, 'Ajani Goldmane', 'ajani', 4)

    // Ajani inherits Kasmina's +2 Scry 1 (index 3)!
    t.deck(1, 'Island', 'd1')
    t.act('ajani', { index: 3 })
    expect(t.cnt(ajani, 'loyalty')).toBe(6)

    // Kasmina -X (X=2) -> 0/0 Fractal with 2 +1/+1 counters (loyalty 4 -> 2, stays alive)
    t.act('kasmina', { index: 1, xValue: 2 })
    const fractals = t.tokens(1, 'Fractal')
    expect(fractals).toHaveLength(1)
    expect(t.cnt(fractals[0], '+1/+1')).toBe(2)

    // Kasmina -8: search for instant/sorcery sharing a color (U or G) -> Opt -> exile -> cast free!
    kasmina.numberCounter = 8
    t.deck(1, 'Opt', 'deck-opt')
    t.deck(1, 'Island', 'after-opt')
    t.advanceFullTurnTo(1)
    const k8 = t.activate('kasmina', { index: 2 })
    expect(k8.ok, k8.error).toBe(true)
    t.resolve()
    // Answer library search for deck-opt directly, then resume Kasmina's continuation to open castOffer
    expect(t.seats[0].pendingLandcycling).toBeTruthy()
    const sr: any = resolveLandcycling(t.seats[0], 'deck-opt', Math.random, false, t.state, t.seats)
    expect(sr.ok, sr.error).toBe(true)
    if (!t.choice() && t.state.stack.length) t.resolve()
    expect(t.choice()?.decision?.type).toBe('castOffer')
    const optCard = t.seats[0].exileCards.find((c: any) => c.id === 'deck-opt')
    expect(optCard).toBeTruthy()
    expect(t.castCard(1, optCard, {}, { sourceZone: 'effect' }).ok).toBe(true)
    t.drain()
    expect(t.zone(1, 'graveyardCards')).toContain('deck-opt')
    expect(t.seats[0].handCards.length).toBeGreaterThanOrEqual(1)
  })

  it('29. Kaya, Ghost Assassin: 0 flicker Kaya or creature & lose 2, -1 drain 2, -2 opp discards & you draw', () => {
    const t = setupTable()
    const kaya = t.putPW(1, 'Kaya, Ghost Assassin', 'kaya', 5)
    t.act('kaya', { index: 1 })
    expect(t.seats[0].lifeTotal).toBe(22)
    expect(t.seats[1].lifeTotal).toBe(18)

    // -2: opp discards 1, you draw 1
    t.hand(2, 'Plains', 'opp-h')
    t.deck(1, 'Swamp', 'd1')
    t.advanceFullTurnTo(1)
    t.act('kaya', { index: 2 })
    expect(t.zone(2, 'graveyardCards')).toContain('opp-h')
    expect(t.zone(1, 'handCards')).toContain('d1')

    // 0: exile Kaya, lose 2 life, return at beginning of next upkeep
    t.advanceFullTurnTo(1)
    t.act('kaya', { index: 0 })
    expect(t.seats[0].lifeTotal).toBe(20)
    expect(t.zone(1, 'exileCards')).toContain('kaya')
    t.advanceFullTurnTo(1, 'untap')
    t.step('untap', 1)
    t.drain()
    expect(t.seatOf('kaya')).toBe(1)
  })

  it('30. Kaya the Inexorable: +1 ghostform counter returns to owner hand & makes 1/1 Spirit on death or exile, -3 exile nonland, -7 upkeep free legendary cast', () => {
    const t = setupTable()
    const kaya = t.putPW(1, 'Kaya the Inexorable', 'kaya', 5)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    t.act('kaya', { index: 0, targetCardIds: ['bear'] })
    expect(t.cnt(bear, 'ghostform')).toBe(1)
    // Kill bear -> returns to hand AND creates 1/1 flying Spirit!
    t.kill('bear')
    t.drain()
    expect(t.zone(1, 'handCards')).toContain('bear')
    expect(t.tokens(1, 'Spirit')).toHaveLength(1)

    // -3: exile nonland permanent
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    t.advanceFullTurnTo(1)
    t.act('kaya', { index: 1, targetCardId: oppRing.id })
    expect(t.zone(2, 'exileCards')).toContain('opp-ring')

    // -7 emblem: at upkeep, cast legendary Isamaru from exile without paying mana cost!
    kaya.numberCounter = 7
    t.exile(1, 'Isamaru, Hound of Konda', 'exiled-dog')
    t.advanceFullTurnTo(1)
    t.act('kaya', { index: 2 })
    t.setMana(1, {})
    t.advanceFullTurnTo(1, 'untap')
    t.step('untap', 1)
    t.resolve()
    if (t.choice()?.decision?.type === 'chooseObjects') {
      t.answer(1, { cardIds: ['exiled-dog'], values: ['exiled-dog'] })
    }
    expect(t.choice()?.decision?.type).toBe('castOffer')
    const exDog = t.seats[0].exileCards.find((c: any) => c.id === 'exiled-dog')
    expect(t.castCard(1, exDog, {}, { sourceZone: 'effect' }).ok).toBe(true)
    t.drain()
    expect(t.seatOf('exiled-dog')).toBe(1)
  })

  it('31. Kiora, the Crashing Wave: +1 prevent dmg to/by opp perm, -1 draw & extra land, -5 end step 9/9 Kraken emblem', () => {
    const t = setupTable()
    const kiora = t.putPW(1, 'Kiora, the Crashing Wave', 'kiora', 2)
    const tim = t.put(2, 'Prodigal Sorcerer', 'tim')
    tim.summoningSick = false
    t.act('kiora', { index: 0, targetCardId: 'tim' })
    t.act('tim', { seatId: 2, index: 0, targetSeatId: 1 })
    expect(t.seats[0].lifeTotal).toBe(20)

    // -1: draw + extra land play
    t.deck(1, 'Island', 'd1')
    t.hand(1, 'Forest', 'f1')
    t.hand(1, 'Forest', 'f2')
    t.advanceFullTurnTo(1)
    t.act('kiora', { index: 1 })
    expect(t.zone(1, 'handCards')).toContain('d1')
    expect((playBasicLand as any)(t.seats, t.state, 1, 'f1').ok).toBe(true)
    expect((playBasicLand as any)(t.seats, t.state, 1, 'f2').ok).toBe(true)

    // -5 emblem: at end step create 9/9 Kraken
    kiora.numberCounter = 5
    t.advanceFullTurnTo(1)
    t.act('kiora', { index: 2 })
    t.step('postcombatMain', 1)
    t.drain()
    const krakens = t.tokens(1, 'Kraken')
    expect(krakens).toHaveLength(1)
    expect(t.chars(krakens[0]).power).toBe(9)
    expect(t.chars(krakens[0]).toughness).toBe(9)
  })

  it('32. Koth of the Hammer: +1 untap & animate 4/4 Mountain, -2 {R} per Mountain, -5 emblem Mountains tap for 1 dmg', () => {
    const t = setupTable()
    const koth = t.putPW(1, 'Koth of the Hammer', 'koth', 4)
    const m1 = t.put(1, 'Mountain', 'm1'); m1.rotation = 90
    t.put(1, 'Mountain', 'm2')
    t.act('koth', { index: 0, targetCardId: 'm1' })
    expect(m1.rotation).toBe(0)
    expect(t.chars(m1).power).toBe(4)
    expect(t.chars(m1).typeLine).toMatch(/\bLand\b/)
    expect(t.chars(m1).typeLine).toMatch(/\bCreature\b/)

    // -2: add {R} per Mountain (2)
    t.advanceFullTurnTo(1)
    t.setMana(1, {})
    t.act('koth', { index: 1, keepMana: true })
    expect(t.seats[0].manaCounters.red).toBe(2)

    // -5 emblem: Mountains have "{T}: deal 1 damage to any target" (index 0 on basic land)
    koth.numberCounter = 5
    t.advanceFullTurnTo(1)
    t.act('koth', { index: 2 })
    t.act('m2', { index: 0, targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(19)
  })

  it('33. Liliana of the Dark Realms: +1 tutor Swamp, -3 +X/+X or -X/-X per Swamp, -6 emblem Swamps tap for {B}{B}{B}{B}', () => {
    const t = setupTable()
    const lili = t.putPW(1, 'Liliana of the Dark Realms', 'lili', 3)
    t.deck(1, 'Swamp', 'deck-swamp')
    t.act('lili', { index: 0 }, ['deck-swamp'])
    expect(t.zone(1, 'handCards')).toContain('deck-swamp')

    const s1 = t.put(1, 'Swamp', 's1')
    t.put(1, 'Swamp', 's2')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.advanceFullTurnTo(1)
    // Choose mode 1 (-X/-X = -2/-2 -> kills 2/2 bear)
    t.act('lili', { index: 1, targetCardId: oppBear.id }, ['1'])
    t.sba()
    expect(t.find('opp-bear')).toBeUndefined()

    // -6 emblem: Swamps tap for {B}{B}{B}{B} (index 0 on basic land)
    lili.numberCounter = 6
    t.advanceFullTurnTo(1)
    t.act('lili', { index: 2 })
    t.setMana(1, {})
    t.act(s1.id, { index: 0, keepMana: true })
    expect(t.seats[0].manaCounters.black).toBe(4)
  })
})
