import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const coins = { queue: [] as number[] }
setRandomIntForTests((...args: any[]) => {
  if (args.length === 1 && args[0] === 2 && coins.queue.length > 0) return coins.queue.shift()
  return (defaultRandomInt as any)(...args)
})

await import('../server/engine/index.mjs')
const { withCardFaceFacts } = await import('../server/faces/face-facts.mjs')
const { openReadOnlySqlite } = await import('../server/sqlite-compat.mjs')
const { getBattlefieldTriggeredAbilities, getCardLandRulesDefinitions, getCardSpellDefinition, refreshBattlefieldRuleEffects } = await import('../server/card-rules.mjs')
const { advanceTurnWithCombat, declareAttacker, passPriority } = await import('../server/combat-rules.mjs')
const { activateLandAbility, activateManaAbility, castSpell, playBasicLand, resolvePendingKeywordChoice } = await import('../server/rules-engine.mjs')
const { performDrawEvent } = await import('../server/rules-state.mjs')
const { advance } = await import('./support/combat-table')
const { familyTable } = await import('./support/family-table')

const ALL_39_NAMES = [
  'Ancestral Recall',
  'Balance',
  'Black Lotus',
  'Channel',
  'Dockside Extortionist',
  'Emrakul, the Aeons Torn',
  "Erayo, Soratami Ascendant // Erayo's Essence",
  'Fastbond',
  'Flash',
  'Golos, Tireless Pilgrim',
  'Griselbrand',
  'Hullbreacher',
  'Iona, Shield of Emeria',
  'Jeweled Lotus',
  'Karakas',
  'Leovold, Emissary of Trest',
  'Library of Alexandria',
  'Limited Resources',
  'Mana Crypt',
  'Mox Emerald',
  'Mox Jet',
  'Mox Pearl',
  'Mox Ruby',
  'Mox Sapphire',
  'Nadu, Winged Wisdom',
  'Paradox Engine',
  'Primeval Titan',
  'Prophet of Kruphix',
  'Recurring Nightmare',
  'Rofellos, Llanowar Emissary',
  'Sundering Titan',
  'Sylvan Primordial',
  'Time Vault',
  'Time Walk',
  'Tinker',
  'Tolarian Academy',
  'Trade Secrets',
  'Upheaval',
  "Yawgmoth's Bargain",
]

const SUPPORT_NAMES = [
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Tropical Island',
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elvish Visionary',
  'Sol Ring', 'Darksteel Citadel', 'Ornithopter', 'Lightning Bolt', 'Counterspell',
  'Opt', 'Giant Growth', 'Spatial Contortion', 'Prodigal Sorcerer', 'Exploration',
  'Hammer of Purphoros', 'Divination', 'Darksteel Ingot', 'Isamaru, Hound of Konda',
]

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
  cards = await loadCatalogMap([...ALL_39_NAMES, ...SUPPORT_NAMES])
})

const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
const richMana = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 20 }

const applyTurn = (game: any, result: any) => {
  expect(result.ok, result.error).toBe(true)
  if (result.turnState && result.turnState !== game.state) {
    for (const key of Object.keys(game.state)) delete game.state[key]
    Object.assign(game.state, result.turnState)
  }
  return result
}

const addSeat3 = (game: any, life = 20) => {
  game.seats.push({
    id: 3, resumeToken: 'seat-3', lifeTotal: life, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [],
    exileCards: [], mainDeck: [], manaCounters: { ...none }, commanderDamage: {},
  })
}

const putDeck = (game: any, seatId: number, cardNames: string[], prefix = 'deck') => {
  const seat = game.seats.find((s: any) => s.id === seatId)
  seat.mainDeck = []
  cardNames.forEach((name, idx) => {
    const template = cards.get(name)
    seat.mainDeck.push({ ...structuredClone(template), id: `${prefix}-${seatId}-${idx}`, ownerSeatId: seatId })
  })
}

const putPerm = (game: any, seatId: number, name: string, id: string) => {
  const card = game.put(seatId, name, id)
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return card
}

const castFromHand = (game: any, seatId: number, cardId: string, targets: any = {}, choices?: any) => {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const seat = game.seats.find((s: any) => s.id === seatId)
  const zoneKey = choices?.sourceZone === 'landImpulse' ? 'exileCards'
    : choices?.sourceZone === 'commander' ? null : 'handCards'
  const card = zoneKey ? seat[zoneKey].find((c: any) => c.id === cardId)
    : seat.commanderCard?.id === cardId ? seat.commanderCard : null
  const spellDef = card ? getCardSpellDefinition(card) : null
  return (castSpell as any)(game.seats, game.state, seatId, cardId, spellDef, targets, getBattlefieldTriggeredAbilities, choices)
}

const tapLandMana = (game: any, seatId: number, cardId: string, color?: string, optionIndex?: number) =>
  (activateManaAbility as any)(game.seats, game.state, seatId, cardId, color, optionIndex)

const activatePermMana = (game: any, seatId: number, cardId: string, color?: string, index = 0) =>
  (activateLandAbility as any)(game.seats, game.state, seatId, cardId, index, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, color)

const playLand = (game: any, seatId: number, cardId: string, position: any = {}) => {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  const res: any = (playBasicLand as any)(game.seats, game.state, seatId, cardId, position)
  if (res.ok) {
    const card = game.find(cardId)
    if (card) {
      game.trigger([
        ...(res.events ?? []),
        { type: 'permanent-entered', cardId, seatId, ownerSeatId: seatId, name: card.name, typeLine: card.type_line, sourceZone: position.sourceZone ?? 'hand' },
        { type: 'land-played', cardId, seatId, ownerSeatId: seatId, name: card.name, typeLine: card.type_line, sourceZone: position.sourceZone ?? 'hand' },
      ])
    }
  }
  return res
}

describe('P6.1D Commander-banned power cards (all 39)', () => {
  // 1. Ancestral Recall
  it('1. Ancestral Recall: target player draws 3 cards; rejects non-player targets', () => {
    const game: any = familyTable(cards)
    putDeck(game, 1, ['Island', 'Island', 'Island', 'Island'])
    putDeck(game, 2, ['Plains', 'Plains', 'Plains'])
    putPerm(game, 2, 'Grizzly Bears', 'bears')
    game.put(1, 'Ancestral Recall', 'ar-bad', 'handCards')
    expect(castFromHand(game, 1, 'ar-bad', { targetCardId: 'bears' }).ok).toBe(false)
    game.seats[0].handCards = []
    expect(game.cast('Ancestral Recall', { targetSeatId: 1 }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.cast('Ancestral Recall', { targetSeatId: 2 }).ok).toBe(true)
    game.drain()
    expect(game.seats[1].handCards).toHaveLength(3)
  })

  // 2. Balance
  it('2. Balance: equalizes lands, then cards in hand, then creatures down to the fewest', () => {
    const game: any = familyTable(cards)
    for (const id of ['p1', 'p2', 'p3']) game.put(1, 'Plains', id)
    game.put(2, 'Forest', 'f1')
    for (const id of ['h1', 'h2', 'h3']) game.put(1, 'Island', id, 'handCards')
    game.put(2, 'Island', 'oh1', 'handCards')
    game.put(1, 'Grizzly Bears', 'c1')
    game.put(1, 'Hill Giant', 'c2')
    const res = game.cast('Balance')
    expect(res.ok, res.error).toBe(true)
    game.resolve()
    game.answer(1, { values: ['p2'], cardIds: ['p2'] })
    game.drain(['h1', 'h2'])
    expect(game.zone(1, 'battlefieldCards')).toEqual(['p2'])
    expect(game.zone(1, 'handCards')).toEqual(['h3'])
    expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['p1', 'p3', 'c1', 'c2', 'h1', 'h2']))
    expect(game.zone(2, 'battlefieldCards')).toEqual(['f1'])
    expect(game.zone(2, 'handCards')).toEqual(['oh1'])
  })

  // 3. Black Lotus
  it('3. Black Lotus: casts for {0}; {T}, sacrifice adds 3 mana of chosen color; cannot activate while tapped', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    game.put(1, 'Black Lotus', 'lotus', 'handCards')
    const castRes = castFromHand(game, 1, 'lotus')
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const lotus = game.find('lotus')
    expect(lotus).toBeTruthy()
    lotus.rotation = 90
    expect(activatePermMana(game, 1, 'lotus', 'blue').ok).toBe(false)
    lotus.rotation = 0
    const res = activatePermMana(game, 1, 'lotus', 'blue')
    expect(res.ok, res.error).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(3)
    expect(game.zone(1, 'graveyardCards')).toContain('lotus')
  })

  // 4. Channel
  it('4. Channel: until end of turn, pay 1 life to add {C}; fails if insufficient life, for opponent, or after turn ends', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none, green: 2 }
    game.put(1, 'Channel', 'channel', 'handCards')
    expect(activateManaAbility(game.seats, game.state, 1, 'player-mana-effect', 1).ok).toBe(false)
    const castRes = castFromHand(game, 1, 'channel')
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const paid = activateManaAbility(game.seats, game.state, 1, 'player-mana-effect', 5)
    expect(paid.ok, paid.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(15)
    expect(game.seats[0].manaCounters.colorless).toBe(5)
    // Cannot pay more life than life total (CR 119.4)
    expect(activateManaAbility(game.seats, game.state, 1, 'player-mana-effect', 16).ok).toBe(false)
    // Opponent cannot use your Channel
    game.state.prioritySeatId = 2
    expect(activateManaAbility(game.seats, game.state, 2, 'player-mana-effect', 1).ok).toBe(false)
    // Expires after turn ends
    game.state.prioritySeatId = 1
    const next = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, next)
    game.state.prioritySeatId = 1
    expect(activateManaAbility(game.seats, game.state, 1, 'player-mana-effect', 1).ok).toBe(false)
  })

  // 5. Dockside Extortionist
  it('5. Dockside Extortionist: creates Treasure tokens equal to artifacts and enchantments opponents control (no double count)', () => {
    const game: any = familyTable(cards)
    game.put(2, 'Sol Ring', 'opp-art')
    game.put(2, 'Exploration', 'opp-ench')
    game.put(2, 'Hammer of Purphoros', 'opp-art-ench')
    game.put(1, 'Sol Ring', 'own-art')
    const res = game.cast('Dockside Extortionist')
    expect(res.ok, res.error).toBe(true)
    game.drain()
    expect(game.tokens(1, 'Treasure')).toHaveLength(3)
    const game2: any = familyTable(cards)
    expect(game2.cast('Dockside Extortionist').ok).toBe(true)
    game2.drain()
    expect(game2.tokens(1, 'Treasure')).toHaveLength(0)
  })

  // 6. Emrakul, the Aeons Torn
  it('6. Emrakul, the Aeons Torn: uncounterable, cast extra turn, flying, annihilator 6, protection from colored spells, GY shuffle', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none, colorless: 15 }
    game.seats[1].manaCounters = { ...none, blue: 2, red: 1, colorless: 5 }
    game.put(1, 'Emrakul, the Aeons Torn', 'emrakul', 'handCards')
    game.put(2, 'Counterspell', 'cs', 'handCards')
    const castRes = castFromHand(game, 1, 'emrakul')
    expect(castRes.ok, castRes.error).toBe(true)
    const emrakulStack = game.state.stack.find((s: any) => s.sourceCardId === 'emrakul' && s.kind === 'spell')
    expect(emrakulStack).toBeTruthy()
    game.state.prioritySeatId = 2
    const csRes = castFromHand(game, 2, 'cs', { stackObjectId: emrakulStack.id })
    expect(csRes.ok, csRes.error).toBe(true)
    game.drain()
    const emrakul = game.find('emrakul')
    expect(emrakul).toBeTruthy()
    expect(game.state.extraTurnSeatIds).toContain(1)
    expect(emrakul.keywords).toContain('Flying')

    // Protection from colored spells: Lightning Bolt (red spell) cannot target; Spatial Contortion (colorless) CAN; Prodigal Sorcerer ability CAN!
    game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
    game.put(2, 'Spatial Contortion', 'contortion', 'handCards')
    putPerm(game, 2, 'Prodigal Sorcerer', 'tim')
    game.state.prioritySeatId = 2
    expect(castFromHand(game, 2, 'bolt', { targetCardId: 'emrakul' }).ok).toBe(false)
    expect(castFromHand(game, 2, 'contortion', { targetCardId: 'emrakul' }).ok).toBe(true)
    game.drain()
    game.state.prioritySeatId = 2
    const timRes = (activateLandAbility as any)(game.seats, game.state, 2, 'tim', 0, 'emrakul')
    expect(timRes.ok, timRes.error).toBe(true)
    game.drain()
    expect(emrakul.damageMarked).toBe(1)

    // Take Emrakul's extra turn, then attack to trigger Annihilator 6!
    const extraTurn = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, extraTurn)
    expect(game.state.activeSeatId).toBe(1)
    for (let i = 0; i < 6; i++) game.put(2, 'Plains', `opp-land-${i}`)
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    applyTurn(game, declareAttacker(game.seats, game.state, 1, 'emrakul', 2))
    for (const seat of game.seats) applyTurn(game, passPriority(game.seats, game.state, seat.id, getBattlefieldTriggeredAbilities))
    game.resolve()
    if (game.state.pendingKeywordChoice) {
      game.answer(2, { values: ['opp-land-0', 'opp-land-1', 'opp-land-2', 'opp-land-3', 'opp-land-4', 'opp-land-5'] })
    }
    game.drain()
    expect(game.zone(2, 'graveyardCards').filter((id: string) => id.startsWith('opp-land-'))).toHaveLength(6)

    // GY shuffle trigger when put into graveyard from anywhere
    const game3: any = familyTable(cards)
    putPerm(game3, 1, 'Emrakul, the Aeons Torn', 'emrakul-sac')
    game3.put(1, 'Island', 'gy-card', 'graveyardCards')
    expect(game3.cast('Balance').ok).toBe(true)
    game3.drain()
    expect(game3.zone(1, 'graveyardCards')).toEqual([])
    expect(game3.seats[0].mainDeck.map((c: any) => c.id)).toEqual(expect.arrayContaining(['emrakul-sac', 'gy-card']))
  })

  // 7. Erayo, Soratami Ascendant // Erayo's Essence
  it("7. Erayo, Soratami Ascendant // Erayo's Essence: flips on 4th spell of a turn; Essence counters opponent's 1st spell each turn", () => {
    const game: any = familyTable(cards)
    const erayo = putPerm(game, 1, "Erayo, Soratami Ascendant // Erayo's Essence", 'erayo')
    expect(game.view(erayo).keywords).toContain('Flying')
    // Cast 3 spells: should NOT flip
    for (let i = 1; i <= 3; i++) {
      expect(game.castRaw(1, 'Ornithopter', `thop-${i}`).ok).toBe(true)
      game.drain()
    }
    expect(erayo.isTransformed).not.toBe(true)
    // 4th spell of turn -> flips Erayo!
    expect(game.castRaw(1, 'Ornithopter', 'thop-4').ok).toBe(true)
    game.drain()
    expect(erayo.isTransformed).toBe(true)
    // Advance to seat 2's turn: seat 2's first spell is countered, second resolves!
    const next = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, next)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    game.seats[1].manaCounters = { ...richMana }
    expect(game.castRaw(2, 'Grizzly Bears', 'opp-s1').ok).toBe(true)
    game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain('opp-s1')
    expect(game.zone(2, 'battlefieldCards')).not.toContain('opp-s1')
    // Opponent's 2nd spell is NOT countered
    expect(game.castRaw(2, 'Grizzly Bears', 'opp-s2').ok).toBe(true)
    game.drain()
    expect(game.zone(2, 'battlefieldCards')).toContain('opp-s2')
  })

  // 8. Fastbond
  it('8. Fastbond: unlimited land plays; 1st land deals 0 damage, 2nd and 3rd deal 1 damage each', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Fastbond', 'fastbond')
    for (const id of ['f1', 'f2', 'f3']) game.put(1, 'Forest', id, 'handCards')
    expect(playLand(game, 1, 'f1').ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(20)
    expect(playLand(game, 1, 'f2').ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(playLand(game, 1, 'f3').ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(18)
    // Opponent does NOT get extra land plays
    const next = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, next)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    game.put(2, 'Forest', 'of1', 'handCards')
    game.put(2, 'Forest', 'of2', 'handCards')
    expect(playLand(game, 2, 'of1').ok).toBe(true)
    expect(playLand(game, 2, 'of2').ok).toBe(false)
  })

  // 9. Flash
  it('9. Flash: puts creature from hand onto battlefield; keep by paying cost reduced by {2}, else ETB triggers and it is sacrificed', () => {
    // Case A: Pay reduced cost ({3}{R} Hill Giant -> {1}{R}) -> stays!
    const game: any = familyTable(cards)
    game.put(1, 'Hill Giant', 'giant', 'handCards')
    game.seats[0].manaCounters = { ...none, blue: 1, red: 1, colorless: 2 } // {1}{U} for Flash + {1}{R} left
    game.put(1, 'Flash', 'flash1', 'handCards')
    const c1 = castFromHand(game, 1, 'flash1')
    expect(c1.ok, c1.error).toBe(true)
    game.resolve()
    game.answer(1, { value: 'giant' })
    game.answer(1, { value: 'pay' })
    game.drain()
    expect(game.zone(1, 'battlefieldCards')).toContain('giant')
    expect(game.seats[0].manaCounters.red).toBe(0)
    expect(game.seats[0].manaCounters.colorless).toBe(0)

    // Case B: Decline payment -> creature enters (ETB triggers!), then sacrificed!
    const game2: any = familyTable(cards)
    putDeck(game2, 1, ['Island'])
    game2.put(1, 'Elvish Visionary', 'vis', 'handCards')
    expect(game2.cast('Flash').ok).toBe(true)
    game2.resolve()
    expect((resolvePendingKeywordChoice as any)(game2.seats, game2.state, 1, { value: 'vis' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect((resolvePendingKeywordChoice as any)(game2.seats, game2.state, 1, { value: 'decline' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    game2.drain()
    expect(game2.zone(1, 'graveyardCards')).toContain('vis')
    expect(game2.seats[0].handCards).toHaveLength(1)
  })

  // 10. Golos, Tireless Pilgrim
  it('10. Golos, Tireless Pilgrim: ETB searches for land tapped; {2}{W}{U}{B}{R}{G} exiles top 3 to play free this turn', () => {
    const game: any = familyTable(cards)
    putDeck(game, 1, ['Grizzly Bears', 'Island', 'Opt', 'Forest'])
    expect(game.cast('Golos, Tireless Pilgrim').ok).toBe(true)
    game.drain(['yes', 'deck-1-3'])
    const forest = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Forest')
    expect(forest).toBeTruthy()
    expect(forest.rotation).toBe(90)

    const golos = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Golos, Tireless Pilgrim')
    game.seats[0].manaCounters = { ...none, white: 1, blue: 1, black: 1, red: 1, green: 1 } // missing {2}
    expect((activateLandAbility as any)(game.seats, game.state, 1, golos.id, 0).ok).toBe(false)
    game.seats[0].manaCounters = { white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 2 }
    expect((activateLandAbility as any)(game.seats, game.state, 1, golos.id, 0).ok).toBe(true)
    game.drain()
    expect(game.seats[0].exileCards).toHaveLength(3)
    const exiledBears = game.seats[0].exileCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(exiledBears).toBeTruthy()
    const freeCast = castFromHand(game, 1, exiledBears.id, {}, { sourceZone: 'landImpulse' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    game.drain()
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Grizzly Bears')).toBe(true)
  })

  // 11. Griselbrand
  it('11. Griselbrand: flying, lifelink; Pay 7 life draws 7 cards; fails below 7 life', () => {
    const game: any = familyTable(cards)
    const grisel = putPerm(game, 1, 'Griselbrand', 'grisel')
    expect(grisel.keywords).toEqual(expect.arrayContaining(['Flying', 'Lifelink']))
    putDeck(game, 1, Array(10).fill('Swamp'))
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'grisel', 0).ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(13)
    expect(game.seats[0].handCards).toHaveLength(7)
    game.seats[0].lifeTotal = 6
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'grisel', 0).ok).toBe(false)
  })

  // 12. Hullbreacher
  it('12. Hullbreacher: has flash; replaces opponent extra draws with Treasure, allows opponent first draw-step draw', () => {
    const game: any = familyTable(cards)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    game.seats[0].manaCounters = { ...richMana }
    game.put(1, 'Hullbreacher', 'hb', 'handCards')
    const castRes = castFromHand(game, 1, 'hb')
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    putDeck(game, 2, ['Island', 'Island', 'Island', 'Island', 'Island'])
    // Opponent's 1st draw in their draw step is allowed
    game.state.step = 'draw'
    game.state.activeSeatId = 2
    const first = performDrawEvent(game.seats, game.state, 2, 1, undefined, { drawStepDraw: true })
    expect(first.ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.tokens(1, 'Treasure')).toHaveLength(0)
    // Extra draws replaced with 3 Treasures for seat 1!
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    expect(game.cast('Ancestral Recall', { targetSeatId: 2 }).ok).toBe(true)
    game.drain()
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(game.tokens(1, 'Treasure')).toHaveLength(3)
    // Your own draws are NOT replaced
    putDeck(game, 1, ['Island', 'Island', 'Island'])
    expect(game.cast('Ancestral Recall', { targetSeatId: 1 }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  // 13. Iona, Shield of Emeria
  it('13. Iona, Shield of Emeria: flying; as enters choose a color; opponents cannot cast spells of chosen color', () => {
    const game: any = familyTable(cards)
    game.put(1, 'Iona, Shield of Emeria', 'iona', 'handCards')
    game.seats[0].manaCounters = { ...richMana }
    const castRes = castFromHand(game, 1, 'iona')
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain(['U'])
    const iona = game.find('iona')
    expect(iona.keywords).toContain('Flying')
    expect(['U', 'blue']).toContain(iona.chosenManaColor)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Opponent cannot cast blue spell (Opt), CAN cast red spell (Lightning Bolt)
    game.state.prioritySeatId = 2
    game.seats[1].manaCounters = { ...richMana }
    game.put(2, 'Opt', 'opp-opt', 'handCards')
    game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
    expect(castFromHand(game, 2, 'opp-opt').ok).toBe(false)
    expect(castFromHand(game, 2, 'opp-bolt', { targetSeatId: 1 }).ok).toBe(true)
    game.drain()
    // Controller CAN still cast blue spells
    game.state.prioritySeatId = 1
    expect(game.cast('Opt').ok).toBe(true)
  })

  // 14. Jeweled Lotus
  it('14. Jeweled Lotus: adds 3 mana of one color spendable ONLY to cast your commander', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    putPerm(game, 1, 'Jeweled Lotus', 'jlotus')
    const tap = activatePermMana(game, 1, 'jlotus', 'red')
    expect(tap.ok, tap.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain('jlotus')
    expect(game.seats[0].restrictedManaCounters?.commander?.red).toBe(3)
    // CANNOT spend to cast non-commander Lightning Bolt ({R})
    game.put(1, 'Lightning Bolt', 'bolt', 'handCards')
    expect(castFromHand(game, 1, 'bolt', { targetSeatId: 2 }).ok).toBe(false)
    // CAN spend to cast your commander from command zone!
    const cmdr = { ...structuredClone(cards.get('Dockside Extortionist')), id: 'my-cmdr', ownerSeatId: 1, isCommander: true }
    game.seats[0].commanderCard = cmdr
    const castCmdr = castFromHand(game, 1, 'my-cmdr', {}, { sourceZone: 'commander' })
    expect(castCmdr.ok, castCmdr.error).toBe(true)
    expect(game.seats[0].restrictedManaCounters.commander.red).toBe(1) // spent 2 of 3 red for {1}{R}
  })

  // 15. Karakas
  it('15. Karakas: taps for {W}; bounces target legendary creature; rejects non-legendary creature', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    const k = putPerm(game, 1, 'Karakas', 'karakas')
    k.landRulesDefinitions = getCardLandRulesDefinitions(k)
    expect(tapLandMana(game, 1, 'karakas', 'white').ok).toBe(true)
    expect(game.seats[0].manaCounters.white).toBe(1)
    k.rotation = 0
    putPerm(game, 2, 'Grizzly Bears', 'nonleg')
    putPerm(game, 2, 'Isamaru, Hound of Konda', 'leg')
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'karakas', 0, 'nonleg').ok).toBe(false)
    const bounce = (activateLandAbility as any)(game.seats, game.state, 1, 'karakas', 0, 'leg')
    expect(bounce.ok, bounce.error).toBe(true)
    game.drain()
    expect(game.zone(2, 'handCards')).toContain('leg')
    expect(game.zone(2, 'battlefieldCards')).not.toContain('leg')
  })

  // 16. Leovold, Emissary of Trest
  it('16. Leovold, Emissary of Trest: opponents limited to 1 draw/turn; draws when you or your permanent is targeted by opponent', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Leovold, Emissary of Trest', 'leo')
    putDeck(game, 1, ['Island', 'Island', 'Island', 'Island'])
    putDeck(game, 2, ['Plains', 'Plains', 'Plains'])
    // Opponent draws 1st card -> ok; 2nd card -> blocked!
    expect(performDrawEvent(game.seats, game.state, 2, 1).ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(1)
    expect(performDrawEvent(game.seats, game.state, 2, 1).ok).toBe(true)
    expect(game.seats[1].handCards).toHaveLength(1)
    // Controller can draw multiple cards
    expect(performDrawEvent(game.seats, game.state, 1, 2).ok).toBe(true)
    expect(game.seats[0].handCards).toHaveLength(2)
    // Opponent targets you with Lightning Bolt -> may draw a card
    game.seats[1].manaCounters = { ...richMana }
    game.put(2, 'Lightning Bolt', 'opp-bolt', 'handCards')
    game.state.prioritySeatId = 2
    expect(castFromHand(game, 2, 'opp-bolt', { targetSeatId: 1 }).ok).toBe(true)
    game.drain(['yes'])
    expect(game.seats[0].handCards).toHaveLength(3)
    // You targeting your own permanent does NOT trigger Leovold
    game.state.prioritySeatId = 1
    expect(game.cast('Giant Growth', { targetCardId: 'leo' }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  // 17. Library of Alexandria
  it('17. Library of Alexandria: taps for {C}; draws a card ONLY when you have exactly 7 cards in hand', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    const lib = putPerm(game, 1, 'Library of Alexandria', 'loa')
    lib.landRulesDefinitions = getCardLandRulesDefinitions(lib)
    putDeck(game, 1, ['Island', 'Island'])
    expect(tapLandMana(game, 1, 'loa', 'colorless').ok).toBe(true)
    expect(game.seats[0].manaCounters.colorless).toBe(1)
    lib.rotation = 0
    for (let i = 0; i < 6; i++) game.put(1, 'Plains', `h${i}`, 'handCards')
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'loa', 0).ok).toBe(false)
    game.put(1, 'Plains', 'h6', 'handCards')
    game.put(1, 'Plains', 'h7', 'handCards')
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'loa', 0).ok).toBe(false)
    game.seats[0].handCards.pop()
    expect(game.seats[0].handCards).toHaveLength(7)
    const draw = (activateLandAbility as any)(game.seats, game.state, 1, 'loa', 0)
    expect(draw.ok, draw.error).toBe(true)
    game.drain()
    expect(game.seats[0].handCards).toHaveLength(8)
  })

  // 18. Limited Resources
  it('18. Limited Resources: ETB each player keeps 5 lands; neither player can play lands while 10+ lands are on battlefield', () => {
    const game: any = familyTable(cards)
    for (let i = 1; i <= 7; i++) game.put(1, 'Plains', `p${i}`)
    for (let i = 1; i <= 4; i++) game.put(2, 'Forest', `f${i}`)
    expect(game.cast('Limited Resources').ok).toBe(true)
    game.resolve() // resolves enchantment -> queues ETB trigger
    game.resolve() // resolves ETB trigger -> opens chooseObjects for seat 1
    game.answer(1, { values: ['p1', 'p2', 'p3', 'p4', 'p5'], cardIds: ['p1', 'p2', 'p3', 'p4', 'p5'] })
    game.drain()
    expect(game.zone(1, 'battlefieldCards').filter((id: string) => id.startsWith('p'))).toHaveLength(5)
    expect(game.zone(2, 'battlefieldCards').filter((id: string) => id.startsWith('f'))).toHaveLength(4)
    // Total lands = 9 -> CAN play 10th land
    game.put(1, 'Plains', 'p10', 'handCards')
    expect(playLand(game, 1, 'p10').ok).toBe(true)
    // Total lands = 10 -> CANNOT play lands
    const next = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, next)
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 2
    game.put(2, 'Forest', 'f11', 'handCards')
    expect(playLand(game, 2, 'f11').ok).toBe(false)
  })

  // 19. Mana Crypt (deterministic coin flip via node:crypto mock)
  it('19. Mana Crypt: taps for {C}{C}; upkeep coin flip win deals 0, lose deals 3 damage; ignores opponent upkeep', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    putPerm(game, 1, 'Mana Crypt', 'crypt')
    const tap = activatePermMana(game, 1, 'crypt')
    expect(tap.ok, tap.error).toBe(true)
    expect(game.seats[0].manaCounters.colorless).toBe(2)

    // Opponent upkeep does not trigger
    const t2 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t2)
    advance(game, 'untap', 2)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(20)

    // Your upkeep: coin flip 0 (lose) -> 3 damage!
    coins.queue.push(0)
    const t3 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t3)
    advance(game, 'untap', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(17)

    // Next your upkeep: coin flip 1 (win) -> 0 damage!
    const t4 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t4)
    const t5 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t5)
    coins.queue.push(1)
    advance(game, 'untap', 1)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  // 20-24. Mox Emerald, Mox Jet, Mox Pearl, Mox Ruby, Mox Sapphire
  it('20-24. All five Moxen cast for {0} and tap for their color', () => {
    const moxen: Array<[string, string]> = [
      ['Mox Emerald', 'green'],
      ['Mox Jet', 'black'],
      ['Mox Pearl', 'white'],
      ['Mox Ruby', 'red'],
      ['Mox Sapphire', 'blue'],
    ]
    for (const [name, color] of moxen) {
      const game: any = familyTable(cards)
      game.seats[0].manaCounters = { ...none }
      game.put(1, name, 'mox', 'handCards')
      const c = castFromHand(game, 1, 'mox')
      expect(c.ok, c.error).toBe(true)
      game.drain()
      const t = activatePermMana(game, 1, 'mox')
      expect(t.ok, t.error).toBe(true)
      expect(game.seats[0].manaCounters[color]).toBe(1)
      expect(activatePermMana(game, 1, 'mox').ok).toBe(false)
    }
  })

  // 25. Nadu, Winged Wisdom
  it('25. Nadu, Winged Wisdom: flying; creatures you control trigger up to twice/turn when targeted (land->battlefield, nonland->hand)', () => {
    const game: any = familyTable(cards)
    const nadu = putPerm(game, 1, 'Nadu, Winged Wisdom', 'nadu')
    expect(nadu.keywords).toContain('Flying')
    putPerm(game, 1, 'Grizzly Bears', 'bears')
    putPerm(game, 1, 'Prodigal Sorcerer', 'tim')
    // Top of mainDeck is the LAST element: Forest (1st), Opt (2nd), Plains (3rd — for nadu), Island (4th)
    putDeck(game, 1, ['Island', 'Plains', 'Opt', 'Forest'])
    // 1st target on bears (spell: Giant Growth) -> Forest put onto battlefield!
    expect(game.castRaw(1, 'Giant Growth', 'gg1', { targetCardId: 'bears' }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Forest')).toBe(true)
    // 2nd target on bears (ability: Prodigal Sorcerer) -> Opt put into hand!
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'tim', 0, 'bears').ok).toBe(true)
    game.drain()
    expect(game.seats[0].handCards.some((c: any) => c.name === 'Opt')).toBe(true)
    // 3rd target on SAME bears this turn -> does NOT trigger (max 2/turn across spells + abilities)!
    const deckBefore = game.seats[0].mainDeck.length
    expect(game.castRaw(1, 'Giant Growth', 'gg2', { targetCardId: 'bears' }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].mainDeck).toHaveLength(deckBefore)
    // Different creature you control (nadu) STILL has its own 2 triggers!
    expect(game.castRaw(1, 'Giant Growth', 'gg3', { targetCardId: 'nadu' }).ok).toBe(true)
    game.drain()
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Plains')).toBe(true)
  })

  // 26. Paradox Engine
  it('26. Paradox Engine: untaps all nonland permanents you control on your cast; leaves lands tapped and ignores opponent casts', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Paradox Engine', 'engine')
    const ring = putPerm(game, 1, 'Sol Ring', 'ring')
    const bears = putPerm(game, 1, 'Grizzly Bears', 'bears')
    const island = putPerm(game, 1, 'Island', 'island')
    ring.rotation = 90
    bears.rotation = 90
    island.rotation = 90
    // Opponent casting a spell does NOT trigger Paradox Engine
    game.state.prioritySeatId = 2
    game.seats[1].manaCounters = { ...richMana }
    game.put(2, 'Opt', 'opp-opt', 'handCards')
    expect(castFromHand(game, 2, 'opp-opt').ok).toBe(true)
    game.drain()
    expect(ring.rotation).toBe(90)
    // You cast a spell -> nonlands untap, land stays tapped!
    game.state.prioritySeatId = 1
    expect(game.cast('Ornithopter').ok).toBe(true)
    game.drain()
    expect(ring.rotation).toBe(0)
    expect(bears.rotation).toBe(0)
    expect(island.rotation).toBe(90)
  })

  // 27. Primeval Titan
  it('27. Primeval Titan: trample; ETB and attack each may search for up to 2 lands onto battlefield tapped', () => {
    const game: any = familyTable(cards)
    putDeck(game, 1, ['Forest', 'Island', 'Plains', 'Mountain', 'Grizzly Bears'])
    expect(game.cast('Primeval Titan').ok).toBe(true)
    game.drain(['yes', ['deck-1-0', 'deck-1-1']])
    const titan = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Primeval Titan')
    expect(titan.keywords).toContain('Trample')
    expect(game.find('deck-1-0')?.rotation).toBe(90)
    expect(game.find('deck-1-1')?.rotation).toBe(90)
    // Attack trigger fetches 2 more lands tapped
    titan.enteredTurnNumber = 0
    titan.enteredControlTurnNumber = 0
    game.state.turnNumber += 1
    advance(game, 'beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    applyTurn(game, declareAttacker(game.seats, game.state, 1, titan.id, 2))
    for (const seat of game.seats) applyTurn(game, passPriority(game.seats, game.state, seat.id, getBattlefieldTriggeredAbilities))
    game.drain(['yes', ['deck-1-2', 'deck-1-3']])
    expect(game.find('deck-1-2')?.rotation).toBe(90)
    expect(game.find('deck-1-3')?.rotation).toBe(90)
  })

  // 28. Prophet of Kruphix
  it("28. Prophet of Kruphix: untaps your creatures & lands on opponent's untap step (not artifacts); creature spells have flash", () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Prophet of Kruphix', 'prophet')
    const bears = putPerm(game, 1, 'Grizzly Bears', 'bears')
    const forest = putPerm(game, 1, 'Forest', 'forest')
    const ring = putPerm(game, 1, 'Sol Ring', 'ring')
    bears.rotation = 90
    forest.rotation = 90
    ring.rotation = 90
    const next = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, next)
    expect(bears.rotation).toBe(0)
    expect(forest.rotation).toBe(0)
    expect(ring.rotation).toBe(90)
    // During opponent's turn, seat 1 can cast creature spells as though flash, but NOT sorceries!
    advance(game, 'precombatMain', 2)
    game.state.prioritySeatId = 1
    game.seats[0].manaCounters = { ...richMana }
    game.put(1, 'Grizzly Bears', 'flash-bears', 'handCards')
    game.put(1, 'Divination', 'sorc', 'handCards')
    expect(castFromHand(game, 1, 'sorc').ok).toBe(false)
    expect(castFromHand(game, 1, 'flash-bears').ok).toBe(true)
  })

  // 29. Recurring Nightmare
  it('29. Recurring Nightmare: sorcery-speed sac creature + return self to hand to reanimate target creature from graveyard', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Recurring Nightmare', 'rn')
    putPerm(game, 1, 'Grizzly Bears', 'sac-bears')
    game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
    // Cannot activate during opponent's turn (sorcery speed)
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 1
    expect(game.activate('rn', { targetCardId: 'gy-giant', additionalPermanentCostCardIds: ['sac-bears'] }).ok).toBe(false)
    // Activate during your main phase with empty stack
    game.state.activeSeatId = 1
    game.state.step = 'precombatMain'
    const act = game.activate('rn', { targetCardId: 'gy-giant', additionalPermanentCostCardIds: ['sac-bears'] })
    expect(act.ok, act.error).toBe(true)
    expect(game.zone(1, 'handCards')).toContain('rn')
    expect(game.zone(1, 'graveyardCards')).toContain('sac-bears')
    game.drain()
    expect(game.zone(1, 'battlefieldCards')).toContain('gy-giant')
  })

  // 30. Rofellos, Llanowar Emissary
  it('30. Rofellos, Llanowar Emissary: {T} adds {G} for each Forest you control (ignores opponent Forests)', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    putPerm(game, 1, 'Rofellos, Llanowar Emissary', 'rof')
    putPerm(game, 1, 'Forest', 'f1')
    putPerm(game, 1, 'Forest', 'f2')
    putPerm(game, 1, 'Tropical Island', 'trop')
    putPerm(game, 2, 'Forest', 'opp-f')
    const tap = activatePermMana(game, 1, 'rof')
    expect(tap.ok, tap.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(3)
  })

  // 31. Sundering Titan
  it('31. Sundering Titan: ETB and LTB choose 1 land of each basic land type (dual can cover multiple) and destroy them', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Plains', 'p1')
    putPerm(game, 2, 'Tropical Island', 'trop')
    putPerm(game, 2, 'Swamp', 's1')
    putPerm(game, 2, 'Mountain', 'm1')
    expect(game.cast('Sundering Titan').ok).toBe(true)
    game.drain()
    expect(game.zone(1, 'graveyardCards')).toContain('p1')
    expect(game.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['trop', 's1', 'm1']))
    // LTB trigger destroys lands again
    putPerm(game, 2, 'Forest', 'f2')
    expect(game.cast('Balance').ok).toBe(true)
    game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain('f2')
  })

  // 32. Sylvan Primordial
  it('32. Sylvan Primordial: reach; ETB destroys 1 noncreature permanent per opponent and fetches up to X Forests tapped', () => {
    const game: any = familyTable(cards)
    addSeat3(game)
    putPerm(game, 2, 'Sol Ring', 's2-ring')
    putPerm(game, 2, 'Exploration', 's2-ench') // 2nd noncreature so seat 1 gets a real target choice!
    putPerm(game, 2, 'Grizzly Bears', 's2-bears') // Creature -> illegal target!
    putPerm(game, 3, 'Exploration', 's3-ench')
    putDeck(game, 1, ['Forest', 'Tropical Island', 'Island'])
    expect(game.cast('Sylvan Primordial').ok).toBe(true)
    game.resolve() // resolves creature -> ETB trigger opens target choice
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    const optionIds = (choice.decision?.options ?? choice.options ?? []).map((o: any) => o.id ?? o.value)
    expect(optionIds).not.toContain('s2-bears')
    game.answer(1, { values: ['s2-ring', 's3-ench'], cardIds: ['s2-ring', 's3-ench'] })
    game.resolve() // resolves ETB trigger -> destroys both, asks for up to 2 Forests
    game.answer(1, { values: ['deck-1-0', 'deck-1-1'], cardIds: ['deck-1-0', 'deck-1-1'] })
    game.drain()
    expect(game.zone(2, 'graveyardCards')).toContain('s2-ring')
    expect(game.zone(3, 'graveyardCards')).toContain('s3-ench')
    expect(game.find('deck-1-0')?.rotation).toBe(90)
    expect(game.find('deck-1-1')?.rotation).toBe(90)
    expect(game.seats[0].battlefieldCards.find((c: any) => c.name === 'Sylvan Primordial')?.keywords).toContain('Reach')
  })

  // 33. Time Vault
  it('33. Time Vault: enters tapped, stays tapped on untap step, may skip turn to untap, then {T} takes an extra turn', () => {
    const game: any = familyTable(cards)
    game.put(1, 'Time Vault', 'vault', 'handCards')
    game.seats[0].manaCounters = { ...richMana }
    const castRes = castFromHand(game, 1, 'vault')
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()
    const vault = game.find('vault')
    expect(vault.rotation).toBe(90)
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'vault', 0).ok).toBe(false)

    // Advance seat 1 -> seat 2 -> back to seat 1 (prompts seat 1 to skip turn to untap!)
    const t2 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t2)
    expect(game.state.activeSeatId).toBe(2)

    // Decline skipping turn -> seat 1 takes turn normally, Time Vault stays tapped!
    const t3Pending = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t3Pending)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'no' }).ok).toBe(true)
    expect(game.state.activeSeatId).toBe(1)
    expect(vault.rotation).toBe(90)

    // Advance seat 1 -> seat 2 -> seat 1 again: ACCEPT skipping turn -> skips seat 1's turn AND untaps Time Vault!
    const t4 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t4)
    expect(game.state.activeSeatId).toBe(2)
    const t5Pending = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t5Pending)
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(game.state.activeSeatId).toBe(2)
    expect(vault.rotation).toBe(0)

    // Next turn is seat 1's (untapped -> no prompt): tap Time Vault to take an extra turn!
    const t6 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t6)
    expect(game.state.activeSeatId).toBe(1)
    expect(game.state.pendingKeywordChoice).toBeFalsy()
    game.state.step = 'precombatMain'
    game.state.prioritySeatId = 1
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'vault', 0).ok).toBe(true)
    game.drain()
    expect(vault.rotation).toBe(90)
    expect(game.state.extraTurnSeatIds).toContain(1)
  })

  // 34. Time Walk
  it('34. Time Walk: grants controller an extra turn after this one', () => {
    const game: any = familyTable(cards)
    expect(game.cast('Time Walk').ok).toBe(true)
    game.drain()
    expect(game.state.extraTurnSeatIds).toEqual([1])
    const next = advanceTurnWithCombat(game.seats, game.state)
    expect(next.activeSeatId).toBe(1)
  })

  // 35. Tinker
  it('35. Tinker: requires sacrificing an artifact; searches library for an artifact card onto battlefield', () => {
    const game: any = familyTable(cards)
    putDeck(game, 1, ['Sol Ring', 'Island'])
    game.put(1, 'Tinker', 'tinker', 'handCards')
    game.seats[0].manaCounters = { ...richMana }
    expect(castFromHand(game, 1, 'tinker').ok).toBe(false)
    putPerm(game, 1, 'Ornithopter', 'thop')
    const res = castFromHand(game, 1, 'tinker', {}, { costs: { payments: [{ cardIds: ['thop'] }] } })
    expect(res.ok, res.error).toBe(true)
    expect(game.zone(1, 'graveyardCards')).toContain('thop')
    game.drain(['deck-1-0'])
    expect(game.seats[0].battlefieldCards.some((c: any) => c.name === 'Sol Ring')).toBe(true)
  })

  // 36. Tolarian Academy
  it('36. Tolarian Academy: {T} adds {U} for each artifact you control (ignores opponent artifacts)', () => {
    const game: any = familyTable(cards)
    game.seats[0].manaCounters = { ...none }
    const acad = putPerm(game, 1, 'Tolarian Academy', 'acad')
    acad.landRulesDefinitions = getCardLandRulesDefinitions(acad)
    putPerm(game, 1, 'Sol Ring', 'a1')
    putPerm(game, 1, 'Ornithopter', 'a2')
    putPerm(game, 1, 'Darksteel Citadel', 'a3')
    putPerm(game, 2, 'Sol Ring', 'opp-a')
    expect(tapLandMana(game, 1, 'acad', 'blue').ok).toBe(true)
    expect(game.seats[0].manaCounters.blue).toBe(3)
  })

  // 37. Trade Secrets
  it('37. Trade Secrets: targets opponent only; opponent draws 2, you draw 0-4, opponent may repeat', () => {
    const game: any = familyTable(cards)
    putDeck(game, 1, Array(10).fill('Island'))
    putDeck(game, 2, Array(10).fill('Plains'))
    game.put(1, 'Trade Secrets', 'ts-bad', 'handCards')
    expect(castFromHand(game, 1, 'ts-bad', { targetSeatId: 1 }).ok).toBe(false)
    game.seats[0].handCards = []
    expect(game.cast('Trade Secrets', { targetSeatId: 2 }).ok).toBe(true)
    game.resolve()
    // Iteration 1: opponent drew 2, seat 1 chooses 3 -> opponent chooses Repeat (yes)
    expect(game.seats[1].handCards).toHaveLength(2)
    game.answer(1, { value: 3, number: 3 })
    expect(game.seats[0].handCards).toHaveLength(3)
    game.answer(2, { value: 'yes' })
    // Iteration 2: opponent drew 2 more (4 total), seat 1 chooses 4 (7 total) -> opponent stops (no)
    expect(game.seats[1].handCards).toHaveLength(4)
    game.answer(1, { value: 4, number: 4 })
    expect(game.seats[0].handCards).toHaveLength(7)
    game.answer(2, { value: 'no' })
    game.drain()
    expect(game.seats[1].handCards).toHaveLength(4)
    expect(game.seats[0].handCards).toHaveLength(7)
  })

  // 38. Upheaval
  it('38. Upheaval: returns all permanents of all players to their owners hands', () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, 'Island', 'i1')
    putPerm(game, 1, 'Sol Ring', 'r1')
    putPerm(game, 2, 'Grizzly Bears', 'b2')
    putPerm(game, 2, 'Exploration', 'e2')
    expect(game.cast('Upheaval').ok).toBe(true)
    game.drain()
    expect(game.zone(1, 'battlefieldCards')).toEqual([])
    expect(game.zone(2, 'battlefieldCards')).toEqual([])
    expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['i1', 'r1']))
    expect(game.zone(2, 'handCards')).toEqual(expect.arrayContaining(['b2', 'e2']))
  })

  // 39. Yawgmoth's Bargain
  it("39. Yawgmoth's Bargain: skips your draw step; Pay 1 life draws a card; fails at 0 life", () => {
    const game: any = familyTable(cards)
    putPerm(game, 1, "Yawgmoth's Bargain", 'bargain')
    putDeck(game, 1, ['Swamp', 'Swamp', 'Swamp'])
    const t2 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t2)
    const t3 = advanceTurnWithCombat(game.seats, game.state)
    Object.assign(game.state, t3)
    advance(game, 'precombatMain', 1)
    expect(game.seats[0].handCards).toHaveLength(0)
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'bargain', 0).ok).toBe(true)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[0].handCards).toHaveLength(1)
    game.seats[0].lifeTotal = 0
    expect((activateLandAbility as any)(game.seats, game.state, 1, 'bargain', 0).ok).toBe(false)
  })
})
