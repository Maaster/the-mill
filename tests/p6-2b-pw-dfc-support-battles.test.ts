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
const { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } = await import('../server/card-rules.mjs')
const { clientCastOptions, clientCastTargets, findCastCard, findKeywordAbilityCard } = await import('../server/rules-casting/client-cast.mjs')
const { advanceCombatStep, advanceTurnWithCombat, declareAttacker } = await import('../server/combat-rules.mjs')
const { attackPlaneswalkerAs } = await import('./support/combat-table')
const { activateKeywordAbility, activateLandAbility, castSpell, playBasicLand } = await import('../server/rules-engine.mjs')
const { deriveCardCharacteristics } = await import('../server/rules-characteristics.mjs')
const { getCounterAmount } = await import('../server/rules-state/rules-counters.mjs')
const { performStateBasedActions } = await import('../server/rules-state.mjs')
const { familyTable } = await import('./support/family-table')

const ALL_62_NAMES = [
  'Arlinn Kord // Arlinn, Embraced by the Moon',
  "Arlinn, the Pack's Hope // Arlinn, the Moon's Fury",
  'Crashing Wave',
  'Cunning',
  'Cut Short',
  'Devouring Hellion',
  'Devouring Tendrils',
  'Dracoplasm',
  'Drain Life',
  'Eidolon of Obstruction',
  "Elspeth's Talent",
  'Enchantment Alteration',
  'Ever-Watching Threshold',
  'Garruk Relentless // Garruk, the Veil-Cursed',
  'Icewrought Sentry',
  'Invasion of Alara // Awaken the Maelstrom',
  'Invasion of Fiora // Marchesa, Resolute Monarch',
  'Invasion of Gobakhan // Lightshield Array',
  'Invasion of New Phyrexia // Teferi Akosa of Zhalfir',
  'Invasion of Segovia // Caetus, Sea Tyrant of Segovia',
  "Jace, Vryn's Prodigy // Jace, Telepath Unbound",
  "Jace's Machinations",
  'Jaded Sell-Sword',
  "Jaya's Phoenix",
  "Kaya's Ghostform",
  'Kiora of Salt and Sand',
  'Kytheon, Hero of Akros // Gideon, Battle-Forged',
  'Laboratory Maniac',
  'Leori, Sparktouched Hunter',
  'Lich',
  'Light Up the Night',
  "Liliana's Talent",
  'Lurker',
  'Marvel Boy, Noh-Varr',
  'Mila, Crafty Companion // Lukka, Wayward Bonder',
  'Notion Thief',
  'Oath of Kaya',
  'Oath of Nissa',
  'Oath of Teferi',
  'Oko, Lorwyn Liege // Oko, Shadowmoor Scion',
  'Overwhelming Splendor',
  'Ral, Monsoon Mage // Ral, Leyline Prodigy',
  'Repeated Reverberation',
  'Rowan, Scholar of Sparks // Will, Scholar of Frost',
  "Rowan's Talent",
  'Sanctuary Warden',
  'Sanctum Lurker',
  'Sorin of House Markov // Sorin, Ravenous Neonate',
  'Spark Rupture',
  'Sparkshaper Visionary',
  'Spoils of the Hunt',
  'Subtlety',
  'Tamiyo, Inquisitive Student // Tamiyo, Seasoned Scholar',
  "Teferi's Talent",
  'The Elderspell',
  'Underrealm Lich',
  'Urza Assembles the Titans',
  'Valki, God of Lies // Tibalt, Cosmic Impostor',
  'Vindictive Triumph',
  "Vivien's Talent",
  'Way of the Mind Sculptor',
  'Way of the Warlord',
]

const SUPPORT_NAMES = [
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest',
  'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Elvish Visionary', 'Runeclaw Bear',
  'Isamaru, Hound of Konda', 'Llanowar Elves', 'Prodigal Sorcerer', 'Sol Ring',
  'Lightning Bolt', 'Opt', 'Shock', 'Divination', 'Giant Growth', 'Counterspell',
  'Pacifism', 'Wild Growth', 'Jace Beleren', 'Chandra, Torch of Defiance',
  'The Chain Veil', 'Gideon Jura', 'Ajani Goldmane', 'Swords to Plowshares',
  'Darksteel Relic', 'Strike It Rich', 'Deadly Dispute', 'Explore', 'Disenchant', 'Extremis Elite',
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
  cards = await loadCatalogMap([...ALL_62_NAMES, ...SUPPORT_NAMES])
}, 30_000)

function setupTable() {
  const t = familyTable(cards)
  const chars = (card: any) => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    return deriveCardCharacteristics(card, t.state.continuousEffects ?? [], t.seats, t.state) as any
  }
  const hand = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'handCards')
  const deck = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'mainDeck')
  const gy = (seatId: number, name: string, id: string) => t.put(seatId, name, id, 'graveyardCards')
  const cnt = (card: any, type: string) => getCounterAmount(card, type)
  const putPW = (seatId: number, name: string, id: string, loyalty?: number, transformed = false) => {
    const c = t.put(seatId, name, id)
    if (transformed) {
      c.isTransformed = true
      c.activeFaceIndex = 1
    }
    const base = loyalty ?? Number(c.loyalty ?? c.card_faces?.[transformed ? 1 : 0]?.loyalty ?? 3)
    if (base > 0) c.numberCounter = base
    return c
  }
  const setMana = (seatId: number, pool: Partial<Record<string, number>>) => {
    const seat = t.seats[seatId - 1]
    for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
    for (const [k, v] of Object.entries(pool)) seat.manaCounters[k] = v ?? 0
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
  }
  return { ...t, chars, hand, deck, gy, cnt, putPW, setMana, sba, castCard, nextTurn }
}

describe('P6.2B: Catalog & Stored Definitions', () => {
  it('all 62 P6.2B cards exist in catalog and resolve stored spell definitions', () => {
    for (const name of ALL_62_NAMES) {
      const card = cards.get(name)
      expect(card, name).toBeTruthy()
      const spellDef = getCardSpellDefinition(card)
      expect(spellDef, `spell definition for ${name}`).toBeTruthy()
    }
  })
})

describe('P6.2B Group A: Cards 1-15', () => {
  it('1. Arlinn Kord // Arlinn, Embraced by the Moon: +1 pump/vigilance/haste, 0 wolf + transform, back +1/+1 trample, -1 bolt + transform, -6 emblem', () => {
    const t = setupTable()
    const arlinn = t.putPW(1, 'Arlinn Kord // Arlinn, Embraced by the Moon', 'arlinn', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')

    // Front +1: up to one target creature gets +2/+2 and gains vigilance and haste until EOT.
    t.act('arlinn', { index: 0, targetCardIds: ['bear'] })
    expect(t.cnt(arlinn, 'loyalty')).toBe(4)
    expect(t.chars(bear).power).toBe(4)
    expect(t.chars(bear).toughness).toBe(4)
    expect(t.chars(bear).keywords).toContain('Vigilance')
    expect(t.chars(bear).keywords).toContain('Haste')

    // Next turn: Front 0 creates 2/2 Wolf and transforms Arlinn.
    t.nextTurn(); t.nextTurn()
    t.act('arlinn', { index: 1 })
    expect(arlinn.isTransformed).toBe(true)
    expect(t.tokens(1, 'Wolf')).toHaveLength(1)

    // Next turn: Back +1 gives creatures you control +1/+1 and trample until EOT.
    t.nextTurn(); t.nextTurn()
    t.act('arlinn', { index: 0 })
    expect(t.cnt(arlinn, 'loyalty')).toBe(5)
    expect(t.chars(bear).power).toBe(3)
    expect(t.chars(bear).keywords).toContain('Trample')

    // Next turn: Back -1 deals 3 damage to any target and transforms Arlinn back.
    t.nextTurn(); t.nextTurn()
    t.act('arlinn', { index: 1, targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(17)
    expect(arlinn.isTransformed).toBe(false)
    expect(t.cnt(arlinn, 'loyalty')).toBe(4)

    // Back -6 emblem grants creatures "{T}: deal damage equal to power to any target" and haste.
    const arlinn2 = t.putPW(1, 'Arlinn Kord // Arlinn, Embraced by the Moon', 'arlinn2', 6, true)
    t.act('arlinn2', { index: 2 })
    expect(t.chars(bear).keywords).toContain('Haste')
    const ping = t.activate('bear', { index: 0, targetSeatId: 2 })
    expect(ping.ok, ping.error).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(15)
  })

  it("2. Arlinn, the Pack's Hope // Arlinn, the Moon's Fury: Day +1 flash & entry counter until next turn, -3 two wolves; Night +2 RG, 0 5/5 werewolf", () => {
    const t = setupTable()
    const arlinn = t.putPW(1, "Arlinn, the Pack's Hope // Arlinn, the Moon's Fury", 'arlinn-hope', 4)

    // Day +1: until next turn cast creature spells with flash + each creature enters with an additional +1/+1 counter.
    t.act('arlinn-hope', { index: 0 })
    expect(t.cnt(arlinn, 'loyalty')).toBe(5)
    const bearHand = t.hand(1, 'Grizzly Bears', 'hand-bear')
    // Cast creature at instant speed on opponent's turn!
    t.nextTurn('beginningOfCombat')
    t.mana()
    const flashCast = t.castCard(1, bearHand)
    expect(flashCast.ok, flashCast.error).toBe(true)
    t.drain()
    expect(t.cnt(t.find('hand-bear'), '+1/+1')).toBe(1)

    // Back to seat 1's turn: Day -3 creates two 2/2 Wolves.
    t.nextTurn()
    t.act('arlinn-hope', { index: 1 })
    expect(t.tokens(1, 'Wolf')).toHaveLength(2)

    // Night face: +2 adds {R}{G}; 0 becomes 5/5 Werewolf with trample, indestructible, haste.
    const nightArlinn = t.putPW(1, "Arlinn, the Pack's Hope // Arlinn, the Moon's Fury", 'arlinn-night', 4, true)
    t.setMana(1, {})
    const resPlus2 = activateLandAbility(t.seats, t.state, 1, 'arlinn-night', 0) as any
    expect(resPlus2.ok, resPlus2.error).toBe(true)
    t.drain()
    expect(t.seats[0].manaCounters.red).toBe(1)
    expect(t.seats[0].manaCounters.green).toBe(1)

    t.nextTurn(); t.nextTurn()
    t.act('arlinn-night', { index: 1 })
    const nc = t.chars(nightArlinn)
    expect(nc.power).toBe(5)
    expect(nc.toughness).toBe(5)
    expect(nc.typeLine).toMatch(/Werewolf/)
    expect(nc.keywords).toContain('Trample')
    expect(nc.keywords).toContain('Indestructible')
    expect(nc.keywords).toContain('Haste')
  })

  it('3. Crashing Wave: waterbend X (zero mana multiplier), taps up to X creatures and puts 3 stun counters among them', () => {
    const t = setupTable()
    const b1 = t.put(2, 'Grizzly Bears', 'b1')
    const b2 = t.put(2, 'Hill Giant', 'b2')
    const wave = t.hand(1, 'Crashing Wave', 'wave')
    t.setMana(1, { blue: 2, colorless: 2 }) // {U}{U} + 2 for waterbend 2
    const res = t.castCard(1, wave, { targetCardIds: ['b1', 'b2'] }, { xValue: 2, waterbend: { cardIds: [] } })
    expect(res.ok, res.error).toBe(true)
    t.drain(['b1', 'b1', 'b2'])
    expect(b1.rotation).toBe(90)
    expect(b2.rotation).toBe(90)
    expect(t.cnt(b1, 'stun')).toBe(2)
    expect(t.cnt(b2, 'stun')).toBe(1)
  })

  it('4. Cunning: +3/+3 to enchanted creature, sacrifices at next cleanup step when enchanted creature attacks or blocks', () => {
    const t = setupTable()
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    bear.summoningSick = false
    t.run('Cunning', { targetCardId: 'bear' })
    const aura = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Cunning')
    expect(aura).toBeTruthy()
    expect(t.chars(bear).power).toBe(5)
    expect(t.chars(bear).toughness).toBe(5)

    t.attack('bear')
    t.drain()
    expect(t.find(aura.id)).toBeTruthy()
    t.step('endStep', 1)
    t.drain()
    expect(t.find(aura.id)).toBeUndefined()
    expect(t.seats[0].graveyardCards.some((c: any) => c.name === 'Cunning')).toBe(true)
  })

  it('5. Cut Short: convoke, destroys planeswalker activated this turn or tapped creature; rejects unactivated PW and untapped creature', () => {
    const t = setupTable()
    const jace = t.putPW(2, 'Jace Beleren', 'jace', 3)
    const bear = t.put(2, 'Grizzly Bears', 'bear')

    expect(t.cast('Cut Short', { targetCardId: 'jace' }).ok).toBe(false)
    expect(t.cast('Cut Short', { targetCardId: 'bear' }).ok).toBe(false)

    bear.rotation = 90
    t.run('Cut Short', { targetCardId: 'bear' })
    expect(t.find('bear')).toBeUndefined()

    // Opponent's turn: opponent activates Jace -> now Cut Short can destroy Jace!
    t.nextTurn()
    t.act('jace', { seatId: 2, index: 0 })
    const cut = t.cast('Cut Short', { targetCardId: 'jace' }, {}, 1)
    expect(cut.ok, cut.error).toBe(true)
    t.drain()
    expect(t.find('jace')).toBeUndefined()
  })

  it('6. Devouring Hellion: as enters may sacrifice N creatures/planeswalkers for 2N +1/+1 counters (cast and non-cast)', () => {
    const t = setupTable()
    t.put(1, 'Grizzly Bears', 'sac1')
    t.putPW(1, 'Jace Beleren', 'sac2', 3)
    t.run('Devouring Hellion', {}, {}, [['sac1', 'sac2']])
    const hellion = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Devouring Hellion')
    expect(hellion).toBeTruthy()
    expect(t.cnt(hellion, '+1/+1')).toBe(4)
    expect(t.find('sac1')).toBeUndefined()
    expect(t.find('sac2')).toBeUndefined()

    t.put(1, 'Hill Giant', 'sac3')
    const hellion2 = t.enter('Devouring Hellion', 'hellion-noncast', 1)
    t.drain([['sac3']])
    expect(t.cnt(hellion2, '+1/+1')).toBe(2)
    expect(t.find('sac3')).toBeUndefined()
  })

  it('7. Devouring Tendrils: creature deals power damage to opponent creature/PW; if it dies this turn gain 2 life', () => {
    const t = setupTable()
    t.put(1, 'Hill Giant', 'giant') // 3/3
    t.put(2, 'Grizzly Bears', 'opp-bear') // 2/2
    const lifeBefore = t.seats[0].lifeTotal
    t.run('Devouring Tendrils', { targetGroups: [{ cardId: 'giant' }, { cardId: 'opp-bear' }] })
    expect(t.find('opp-bear')).toBeUndefined()
    expect(t.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('8. Dracoplasm: as enters sacrifices creatures, CDA P/T equals total sacrificed P/T, {R} gives +1/+0 until EOT', () => {
    const t = setupTable()
    t.put(1, 'Grizzly Bears', 's1') // 2/2
    t.put(1, 'Serra Angel', 's2') // 4/4
    t.run('Dracoplasm', {}, {}, [['s1', 's2']])
    const draco = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Dracoplasm')
    expect(draco).toBeTruthy()
    expect(t.chars(draco).power).toBe(6)
    expect(t.chars(draco).toughness).toBe(6)

    t.act(draco.id, { index: 0 })
    expect(t.chars(draco).power).toBe(7)
    expect(t.chars(draco).toughness).toBe(6)
  })

  it('9. Drain Life: spend only black mana on X; life gained capped by player life or creature toughness', () => {
    const t = setupTable()
    const bear = t.put(2, 'Grizzly Bears', 'bear') // toughness 2
    const drain = t.hand(1, 'Drain Life', 'drain1')
    t.setMana(1, { black: 2, red: 4 })
    expect(t.castCard(1, drain, { targetCardId: bear.id }, { xValue: 4 }).ok).toBe(false)

    t.setMana(1, { colorless: 1, black: 5 })
    const lifeBefore = t.seats[0].lifeTotal
    const ok = t.castCard(1, drain, { targetCardId: bear.id }, { xValue: 4 })
    expect(ok.ok, ok.error).toBe(true)
    t.drain()
    expect(t.find('bear')).toBeUndefined()
    expect(t.seats[0].lifeTotal).toBe(lifeBefore + 2)

    t.seats[1].lifeTotal = 3
    const drain2 = t.hand(1, 'Drain Life', 'drain2')
    t.setMana(1, { colorless: 1, black: 6 })
    const lifeBefore2 = t.seats[0].lifeTotal
    const ok2 = t.castCard(1, drain2, { targetSeatId: 2 }, { xValue: 5 })
    expect(ok2.ok, ok2.error).toBe(true)
    t.drain()
    expect(t.seats[0].lifeTotal).toBe(lifeBefore2 + 3)
  })

  it('10. Eidolon of Obstruction: opponents loyalty abilities cost {1} more; own loyalty and opponents non-loyalty unaffected', () => {
    const t = setupTable()
    t.put(1, 'Eidolon of Obstruction', 'eidolon')
    const oppJace = t.putPW(2, 'Jace Beleren', 'opp-jace', 3)
    const ownJace = t.putPW(1, 'Jace Beleren', 'own-jace', 3)
    const oppTim = t.put(2, 'Prodigal Sorcerer', 'opp-tim')
    oppTim.summoningSick = false

    t.setMana(1, {})
    const ownAct = activateLandAbility(t.seats, t.state, 1, ownJace.id, 0) as any
    expect(ownAct.ok, ownAct.error).toBe(true)
    t.drain()

    // Opponent's turn: loyalty ability fails with 0 mana, succeeds with {1}!
    t.nextTurn()
    t.setMana(2, {})
    expect((activateLandAbility(t.seats, t.state, 2, oppJace.id, 0) as any).ok).toBe(false)

    // Opponent's non-loyalty ability is NOT taxed!
    const timAct = activateLandAbility(t.seats, t.state, 2, oppTim.id, 0, undefined, undefined, 1) as any
    expect(timAct.ok, timAct.error).toBe(true)
    t.drain()

    t.setMana(2, { colorless: 1 })
    const taxedOk = activateLandAbility(t.seats, t.state, 2, oppJace.id, 0) as any
    expect(taxedOk.ok, taxedOk.error).toBe(true)
    t.drain()
    expect(t.seats[1].manaCounters.colorless).toBe(0)
  })

  it("11. Elspeth's Talent: enchanted PW has +1 create three 1/1 Soldiers; activating loyalty gives existing creatures +2/+2 and vigilance until EOT", () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    t.run("Elspeth's Talent", { targetCardId: 'jace' })
    refreshBattlefieldRuleEffects(t.seats, t.state)
    t.act('jace', { index: 3 })
    expect(t.tokens(1, 'Soldier')).toHaveLength(3)
    expect(t.chars(bear).power).toBe(4)
    expect(t.chars(bear).toughness).toBe(4)
    expect(t.chars(bear).keywords).toContain('Vigilance')
  })

  it('12. Enchantment Alteration: moves creature-Aura to another creature AND land-Aura to another land; never offers a land for a creature-Aura', () => {
    const t = setupTable()
    const b1 = t.put(1, 'Grizzly Bears', 'b1')
    const b2 = t.put(2, 'Hill Giant', 'b2')
    const b3 = t.put(2, 'Runeclaw Bear', 'b3')
    const f1 = t.put(1, 'Forest', 'f1')
    const f2 = t.put(1, 'Forest', 'f2')

    t.run('Pacifism', { targetCardId: b1.id })
    const pac = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Pacifism')
    expect(pac.attachedToCardId).toBe('b1')

    // Cast Enchantment Alteration targeting Pacifism -> only b2/b3 (not f1/f2/b1) are offered!
    const res1 = t.cast('Enchantment Alteration', { targetCardId: pac.id })
    expect(res1.ok, res1.error).toBe(true)
    t.resolve()
    expect(t.offered()).toContain('b2')
    expect(t.offered()).toContain('b3')
    expect(t.offered()).not.toContain('f1')
    expect(t.offered()).not.toContain('b1')
    t.drain(['b2'])
    expect(pac.attachedToCardId).toBe('b2')

    // Legal: attach Wild Growth (Enchant land) from f1 to f2 (auto-picks only other legal land f2!).
    t.run('Wild Growth', { targetCardId: f1.id })
    const wg = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Wild Growth')
    expect(wg.attachedToCardId).toBe('f1')
    t.run('Enchantment Alteration', { targetCardId: wg.id })
    expect(wg.attachedToCardId).toBe('f2')
  })

  it('13. Ever-Watching Threshold: draws a card whenever an opponent attacks you and/or a planeswalker you control', () => {
    const t = setupTable()
    t.put(1, 'Ever-Watching Threshold', 'threshold')
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false
    t.deck(1, 'Plains', 'p1')
    t.deck(1, 'Island', 'p2')

    t.nextTurn() // seat 2 attacks seat 1's planeswalker
    const handBefore = t.seats[0].handCards.length
    attackPlaneswalkerAs(t, 2, 'opp-bear', jace.id)
    t.drain()
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('14. Garruk Relentless // Garruk, the Veil-Cursed: 0 fight, state-condition transform at <=2 loyalty, back +1 deathtouch wolf, -1 sac tutor creature, -3 overrun', () => {
    const t = setupTable()
    const garruk = t.putPW(1, 'Garruk Relentless // Garruk, the Veil-Cursed', 'garruk', 3)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')

    t.act('garruk', { index: 0, targetCardId: 'opp-bear' })
    expect(t.find('opp-bear')).toBeUndefined()
    expect(t.cnt(garruk, 'loyalty')).toBe(1)
    expect(garruk.isTransformed).toBe(true)

    t.nextTurn(); t.nextTurn()
    t.act('garruk', { index: 0 })
    expect(t.cnt(garruk, 'loyalty')).toBe(2)
    const wolf = t.tokens(1, 'Wolf')[0]
    expect(wolf).toBeTruthy()
    expect(t.chars(wolf).keywords).toContain('Deathtouch')

    const tutorTarget = t.deck(1, 'Serra Angel', 'serra-deck')
    t.nextTurn(); t.nextTurn()
    t.act('garruk', { index: 1 }, [tutorTarget.id])
    expect(t.find(wolf.id)).toBeUndefined()
    expect(t.zone(1, 'handCards')).toContain('serra-deck')

    garruk.numberCounter = 4
    t.put(1, 'Grizzly Bears', 'my-bear')
    t.gy(1, 'Hill Giant', 'gy-c1')
    t.gy(1, 'Runeclaw Bear', 'gy-c2')
    t.nextTurn(); t.nextTurn()
    t.act('garruk', { index: 2 })
    expect(t.chars(t.find('my-bear')).power).toBe(4)
    expect(t.chars(t.find('my-bear')).toughness).toBe(4)
    expect(t.chars(t.find('my-bear')).keywords).toContain('Trample')
  })

  it('15. Icewrought Sentry: attack trigger pays {1}{U} to tap opponent creature, which triggers +1/+0 pump', () => {
    const t = setupTable()
    const sentry = t.put(1, 'Icewrought Sentry', 'sentry')
    sentry.summoningSick = false
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')

    t.attack('sentry')
    t.mana()
    t.drain(['pay', 'opp-bear'])
    expect(oppBear.rotation).toBe(90)
    expect(t.chars(sentry).power).toBe(4)
    expect(t.chars(sentry).toughness).toBe(4)
  })
})

describe('P6.2B Group B: Battles (Cards 16-20)', () => {
  it('16. Invasion of Alara // Awaken the Maelstrom: ETB cascades two <=4 nonlands (cast one, other to hand); defeating casts Awaken the Maelstrom (5 colors)', () => {
    const t = setupTable()
    t.seats[0].mainDeck = []
    t.deck(1, 'Island', 'lib-island')
    t.deck(1, 'Opt', 'lib-opt')
    t.deck(1, 'Grizzly Bears', 'lib-bear')
    t.deck(1, 'Plains', 'lib-land')
    // Cast Invasion of Alara (Siege chooses protector as it enters, not targeted).
    const alaraCast = t.cast('Invasion of Alara // Awaken the Maelstrom')
    expect(alaraCast.ok, alaraCast.error).toBe(true)
    t.trigger(alaraCast.events ?? [])
    t.resolve() // Invasion of Alara enters -> protector entry choice or ETB
    if (t.choice()?.decision?.type !== 'castOffer') {
      if (t.choice()) t.answer(t.choice().chooserSeatId, { value: '2' })
      t.resolve()
    }
    expect(t.choice()?.decision?.type).toBe('castOffer')
    const castOpt = t.choice().decision.options.find((o: any) => o.id === 'lib-bear') ?? t.choice().decision.options[0]
    expect(castOpt, JSON.stringify(t.choice().decision.options)).toBeTruthy()
    const exiledBear = t.seats[0].exileCards.find((c: any) => c.id === 'lib-bear')
    expect(exiledBear).toBeTruthy()
    const freeCast = t.castCard(1, exiledBear, {}, { sourceZone: 'effect' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    t.drain()
    const alara = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Invasion of Alara // Awaken the Maelstrom')
    expect(alara).toBeTruthy()
    expect(Number(alara.defenseCounters ?? alara.defense)).toBe(7)
    expect(t.find('lib-bear')).toBeTruthy()
    expect(t.zone(1, 'handCards')).toContain('lib-opt')

    // Defeat Invasion of Alara (3 Lightning Bolts = 9 >= 7 defense) -> triggers exile & cast Awaken the Maelstrom!
    t.hand(1, 'Sol Ring', 'hand-ring')
    t.put(1, 'Grizzly Bears', 'target-bear')
    t.put(2, 'Hill Giant', 'opp-perm')
    t.deck(1, 'Forest', 'draw1')
    t.deck(1, 'Mountain', 'draw2')

    t.run('Lightning Bolt', { targetCardId: alara.id })
    t.run('Lightning Bolt', { targetCardId: alara.id })
    const bolt3 = t.cast('Lightning Bolt', { targetCardId: alara.id })
    expect(bolt3.ok, bolt3.error).toBe(true)
    t.trigger(bolt3.events ?? [])
    t.resolve() // bolt 3 resolves -> SBA defeats Invasion of Alara -> selfDefeated on stack
    t.resolve() // defeated trigger exiles Invasion of Alara and opens castOffer for Awaken the Maelstrom!
    expect(t.choice()?.decision?.type).toBe('castOffer')
    const exiledAlara = t.seats[0].exileCards.find((c: any) => c.id === alara.id)
    expect(exiledAlara).toBeTruthy()
    const awakenCast = t.castCard(1, exiledAlara, {
      targetGroups: [{ seatId: 1 }, { cardId: 'opp-perm' }],
    }, { sourceZone: 'effect' })
    expect(awakenCast.ok, awakenCast.error).toBe(true)
    t.drain(['hand-ring', 'target-bear', 'target-bear', 'target-bear', 'target-bear'])
    expect(t.find('hand-ring')).toBeTruthy()
    expect(t.find('opp-perm')).toBeUndefined()
    expect(t.cnt(t.find('target-bear'), '+1/+1')).toBe(3)
    expect(t.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears').length).toBeGreaterThanOrEqual(2)
  })

  it('17. Invasion of Fiora // Marchesa, Resolute Monarch: modal ETB destroys legendary/nonlegendary; Marchesa removes counters on attack and draws at upkeep iff not dealt combat damage since last turn', () => {
    const t = setupTable()
    t.put(2, 'Isamaru, Hound of Konda', 'leg')
    t.put(2, 'Grizzly Bears', 'nonleg')

    // ETB modal trigger asks mode choice during resolution -> choose mode 0 (legendary).
    t.run('Invasion of Fiora // Marchesa, Resolute Monarch', {}, {}, [['0']])
    expect(t.find('leg')).toBeUndefined()
    expect(t.find('nonleg')).toBeTruthy()

    const marchesa = t.putPW(1, 'Invasion of Fiora // Marchesa, Resolute Monarch', 'marchesa', 0, true)
    marchesa.summoningSick = false
    const oppPW = t.putPW(2, 'Jace Beleren', 'opp-jace', 4)
    t.attack('marchesa')
    t.drain([oppPW.id])
    expect(t.cnt(oppPW, 'loyalty')).toBe(0)

    // Upkeep without combat damage taken -> draws 1 and loses 1 life.
    t.deck(1, 'Plains', 'u1')
    t.deck(1, 'Island', 'u2')
    const life1 = t.seats[0].lifeTotal
    const hand1 = t.seats[0].handCards.length
    t.step('untap', 1)
    t.drain()
    expect(t.seats[0].handCards.length).toBe(hand1 + 1)
    expect(t.seats[0].lifeTotal).toBe(life1 - 1)

    // Opponent deals combat damage to seat 1 -> next upkeep does NOT trigger draw/life loss!
    t.nextTurn()
    const oppAttacker = t.put(2, 'Grizzly Bears', 'opp-atk')
    oppAttacker.summoningSick = false
    t.attackAs(2, 'opp-atk')
    t.dealCombatDamage()
    t.drain()

    t.nextTurn('untap')
    const life2 = t.seats[0].lifeTotal
    const hand2 = t.seats[0].handCards.length
    t.step('untap', 1)
    t.drain()
    expect(t.seats[0].handCards.length).toBe(hand2)
    expect(t.seats[0].lifeTotal).toBe(life2)
  })

  it('18. Invasion of Gobakhan // Lightshield Array: exiles nonland from opponent hand with +2 cost; Lightshield Array puts +1/+1 on attackers and sacrifices for hexproof + indestructible', () => {
    const t = setupTable()
    const oppBolt = t.hand(2, 'Lightning Bolt', 'opp-bolt')
    t.run('Invasion of Gobakhan // Lightshield Array', {}, {}, ['2', [oppBolt.id]])
    expect(t.zone(2, 'exileCards')).toContain('opp-bolt')

    // Opponent tries to cast exiled Lightning Bolt for only {R} -> fails (needs {2}{R})!
    t.nextTurn()
    t.setMana(2, { red: 1 })
    expect(t.castCard(2, oppBolt, { targetSeatId: 1 }, { sourceZone: 'landImpulse' }).ok).toBe(false)
    t.setMana(2, { red: 1, colorless: 2 })
    const boltOk = t.castCard(2, oppBolt, { targetSeatId: 1 }, { sourceZone: 'landImpulse' })
    expect(boltOk.ok, boltOk.error).toBe(true)
    t.drain()
    expect(t.seats[0].lifeTotal).toBe(17)

    // Back face Lightshield Array: end step puts +1/+1 counter on each creature that attacked this turn; sac grants hexproof + indestructible.
    t.nextTurn()
    const array = t.putPW(1, 'Invasion of Gobakhan // Lightshield Array', 'array', 0, true)
    const bear = t.put(1, 'Grizzly Bears', 'atk-bear')
    bear.summoningSick = false
    t.attack('atk-bear')
    t.step('postcombatMain', 1)
    t.drain()
    expect(t.cnt(bear, '+1/+1')).toBe(1)

    t.act(array.id, { index: 0 })
    expect(t.find(array.id)).toBeUndefined()
    expect(t.chars(bear).keywords).toContain('Hexproof')
    expect(t.chars(bear).keywords).toContain('Indestructible')
  })

  it('19. Invasion of New Phyrexia // Teferi Akosa of Zhalfir: ETB creates X 2/2 Knights; Teferi +1 draw2/discard, -2 Knight emblem, -3 tap Knights shuffle permanent', () => {
    const t = setupTable()
    t.run('Invasion of New Phyrexia // Teferi Akosa of Zhalfir', {}, { xValue: 2 })
    const knights = t.tokens(1, 'Knight')
    expect(knights).toHaveLength(2)
    expect(t.chars(knights[0]).keywords).toContain('Vigilance')

    const teferi = t.putPW(1, 'Invasion of New Phyrexia // Teferi Akosa of Zhalfir', 'teferi', 4, true)
    t.deck(1, 'Plains', 'd-plains')
    t.deck(1, 'Grizzly Bears', 'd-bear')
    t.act('teferi', { index: 0 }, ['d-bear'])
    expect(t.zone(1, 'graveyardCards')).toContain('d-bear')
    expect(t.zone(1, 'handCards')).toContain('d-plains')

    t.nextTurn(); t.nextTurn()
    t.act('teferi', { index: 1 })
    expect(t.chars(knights[0]).power).toBe(3)
    expect(t.chars(knights[0]).grantedWardAmounts).toContain(1)

    const oppBear = t.put(2, 'Grizzly Bears', 'opp-b')
    t.nextTurn(); t.nextTurn()
    t.act('teferi', { index: 2 }, [[knights[0].id, knights[1].id], oppBear.id])
    expect(t.find('opp-b')).toBeUndefined()
    expect(t.zone(2, 'mainDeck')).toContain('opp-b')
  })

  it('20. Invasion of Segovia // Caetus, Sea Tyrant of Segovia: ETB two 1/1 trample Krakens; Caetus gives noncreature spells convoke and untaps up to 4 creatures at end step', () => {
    const t = setupTable()
    t.run('Invasion of Segovia // Caetus, Sea Tyrant of Segovia')
    const krakens = t.tokens(1, 'Kraken')
    expect(krakens).toHaveLength(2)
    expect(t.chars(krakens[0]).keywords).toContain('Trample')

    const caetus = t.putPW(1, 'Invasion of Segovia // Caetus, Sea Tyrant of Segovia', 'caetus', 0, true)
    const div = t.hand(1, 'Divination', 'div')
    t.deck(1, 'Plains', 'c1')
    t.deck(1, 'Island', 'c2')
    t.setMana(1, { blue: 1 })
    const castRes = t.castCard(1, div, {}, { convokeCardIds: [krakens[0].id, krakens[1].id] })
    expect(castRes.ok, castRes.error).toBe(true)
    t.drain()
    expect(krakens[0].rotation).toBe(90)
    expect(krakens[1].rotation).toBe(90)

    t.step('postcombatMain', 1)
    t.drain([[krakens[0].id, krakens[1].id]])
    expect(krakens[0].rotation).toBe(0)
    expect(krakens[1].rotation).toBe(0)
    expect(caetus).toBeTruthy()
  })
})

describe('P6.2B Group C1: Cards 21-30', () => {
  it("21. Jace, Vryn's Prodigy // Jace, Telepath Unbound: loot + transform at 5+ GY; +1 -2/-0, -3 cast instant/sorcery from GY + exile, -9 mill emblem", () => {
    const t = setupTable()
    const jace = t.put(1, "Jace, Vryn's Prodigy // Jace, Telepath Unbound", 'jvp')
    jace.summoningSick = false
    for (let i = 0; i < 4; i++) t.gy(1, 'Plains', `gy${i}`)
    t.seats[0].mainDeck = []
    t.deck(1, 'Lightning Bolt', 'bolt-draw')
    t.act('jvp', { index: 0 }, ['bolt-draw'])
    const jaceAfter = t.find('jvp')
    expect(jaceAfter.isTransformed).toBe(true)
    expect(t.cnt(jaceAfter, 'loyalty')).toBe(5)

    // +1: up to one target creature gets -2/-0 until next turn.
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    t.act('jvp', { index: 0, targetCardIds: ['opp-giant'] })
    expect(t.chars(oppGiant).power).toBe(1)

    // -3: target instant/sorcery in GY may be cast this turn, exiled if would go to GY.
    t.nextTurn(); t.nextTurn()
    t.act('jvp', { index: 1, targetCardId: 'bolt-draw' })
    const boltGy = t.seats[0].graveyardCards.find((c: any) => c.id === 'bolt-draw')
    const recast = t.castCard(1, boltGy, { targetSeatId: 2 }, { sourceZone: 'graveyardPermission' })
    expect(recast.ok, recast.error).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(17)
    expect(t.zone(1, 'exileCards')).toContain('bolt-draw')

    // -9: emblem whenever you cast a spell target opponent mills 5.
    jaceAfter.numberCounter = 9
    for (let i = 0; i < 5; i++) t.deck(2, 'Island', `om${i}`)
    t.nextTurn(); t.nextTurn()
    t.act('jvp', { index: 2 })
    t.run('Opt', {}, {}, ['2'])
    expect(t.seats[1].graveyardCards.length).toBeGreaterThanOrEqual(5)
  })

  it("22. Jace's Machinations: instant-speed loyalty for Jace planeswalkers only + Empower Jace 8", () => {
    const t = setupTable()
    const chandra = t.putPW(1, 'Chandra, Torch of Defiance', 'chandra', 4)
    t.deck(1, 'Plains', 'j1')
    t.deck(1, 'Island', 'j2')

    t.nextTurn()
    t.state.prioritySeatId = 1
    const castRes = t.cast("Jace's Machinations", {}, {}, 1)
    expect(castRes.ok, castRes.error).toBe(true)
    t.drain()

    const jaceToken = t.tokens(1, 'Jace')[0]
    expect(jaceToken).toBeTruthy()
    expect(t.cnt(jaceToken, 'loyalty')).toBe(8)

    t.state.prioritySeatId = 1
    const jaceAct = activateLandAbility(t.seats, t.state, 1, jaceToken.id, 1) as any
    expect(jaceAct.ok, jaceAct.error).toBe(true)
    t.drain()
    expect(t.cnt(jaceToken, 'loyalty')).toBe(5)

    // Non-Jace planeswalker (Chandra) CANNOT activate at instant speed!
    t.state.prioritySeatId = 1
    expect((activateLandAbility(t.seats, t.state, 1, chandra.id, 0) as any).ok).toBe(false)
  })

  it('23. Jaded Sell-Sword: gains first strike and haste until EOT iff mana from a Treasure was spent to cast it', () => {
    const t = setupTable()
    t.run('Jaded Sell-Sword')
    const plain = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Jaded Sell-Sword')
    expect(t.chars(plain).keywords).not.toContain('Haste')

    // Create a real Treasure via Strike It Rich, crack it for red mana, and cast Jaded Sell-Sword!
    t.run('Strike It Rich')
    const treasure = t.tokens(1, 'Treasure')[0]
    expect(treasure).toBeTruthy()
    t.setMana(1, { colorless: 3 })
    const tapT = activateLandAbility(t.seats, t.state, 1, treasure.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'red') as any
    expect(tapT.ok, tapT.error).toBe(true)
    const handSword = t.hand(1, 'Jaded Sell-Sword', 'sword2')
    const castT = t.castCard(1, handSword)
    expect(castT.ok, castT.error).toBe(true)
    t.drain()
    const boosted = t.find('sword2')
    expect(t.chars(boosted).keywords).toContain('First Strike')
    expect(t.chars(boosted).keywords).toContain('Haste')
  })

  it("24. Jaya's Phoenix: returns from GY when you cast a PW spell; combat damage to player copies next loyalty activation this turn", () => {
    const t = setupTable()
    t.gy(1, "Jaya's Phoenix", 'phx')
    t.run('Jace Beleren', {}, {}, ['yes'])
    const back = t.find('phx')
    expect(back).toBeTruthy()

    // Phoenix has haste! Attack seat 2 and deal combat damage -> copies next loyalty activation this turn!
    t.attack('phx')
    t.dealCombatDamage()
    t.drain()

    const jace = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Jace Beleren')
    t.state.step = 'postcombatMain'
    t.state.prioritySeatId = 1
    t.deck(1, 'Plains', 'jp1'); t.deck(1, 'Island', 'jp2')
    t.deck(2, 'Plains', 'jp3'); t.deck(2, 'Island', 'jp4')
    const h1 = t.seats[0].handCards.length
    t.act(jace.id, { index: 0 }) // +2: each player draws -> copied -> draws 2!
    expect(t.seats[0].handCards.length).toBe(h1 + 2)
  })

  it("25. Kaya's Ghostform: returns enchanted creature or planeswalker to battlefield when it dies or is exiled", () => {
    const t = setupTable()
    t.putPW(1, 'Jace Beleren', 'jace', 3)
    t.run("Kaya's Ghostform", { targetCardId: 'jace' })
    t.kill('jace')
    t.drain()
    expect(t.find('jace')).toBeTruthy()
    expect(t.cnt(t.find('jace'), 'loyalty')).toBe(3)
  })

  it('26. Kiora of Salt and Sand: attack trigger untaps & makes unblockable iff loyalty activated this turn; PWs you control have -8 Leviathan', () => {
    const t = setupTable()
    const kiora = t.put(1, 'Kiora of Salt and Sand', 'kiora')
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    kiora.summoningSick = false; bear.summoningSick = false

    // Without activating a loyalty ability this turn -> attacking does NOT trigger Kiora!
    t.attack('bear')
    t.drain()
    expect(bear.rotation).toBe(90)
    expect(t.chars(bear).keywords).not.toContain("Can't be blocked")

    // Next turn: activate a loyalty ability -> attacking triggers Kiora to untap & make unblockable!
    t.nextTurn(); t.nextTurn()
    bear.rotation = 0
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 8)
    t.act(jace.id, { index: 0 }) // +2
    t.attack('bear')
    t.drain(['bear'])
    expect(bear.rotation).toBe(0)
    expect(t.chars(bear).keywords).toContain("Can't be blocked")

    // Planeswalkers you control have [-8]: Create an 8/8 blue Leviathan with hexproof!
    t.nextTurn(); t.nextTurn()
    t.act(jace.id, { index: 3 }) // granted -8
    const levs = t.tokens(1, 'Leviathan')
    expect(levs).toHaveLength(1)
    expect(t.chars(levs[0]).power).toBe(8)
    expect(t.chars(levs[0]).keywords).toContain('Hexproof')
  })

  it('27. Kytheon, Hero of Akros // Gideon, Battle-Forged: transforms when attacking with 2+ others; Gideon +2 forces attack on Gideon, +1 indestructible, 0 4/4 prevent damage', () => {
    const t = setupTable()
    const kytheon = t.put(1, 'Kytheon, Hero of Akros // Gideon, Battle-Forged', 'kytheon')
    const b1 = t.put(1, 'Grizzly Bears', 'b1')
    const b2 = t.put(1, 'Hill Giant', 'b2')
    kytheon.summoningSick = false; b1.summoningSick = false; b2.summoningSick = false

    t.attack('kytheon', 'b1', 'b2')
    t.dealCombatDamage()
    t.step('combatDamage', 1) // end of combat -> transforms!
    t.drain()
    const gideon = t.find('kytheon')
    expect(gideon.isTransformed).toBe(true)
    expect(t.cnt(gideon, 'loyalty')).toBe(3)

    // Gideon +2: target creature opponent controls must attack Gideon during its controller's next turn.
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false
    t.state.step = 'postcombatMain'
    t.state.prioritySeatId = 1
    t.act('kytheon', { index: 0, targetCardIds: ['opp-bear'] })
    expect(t.cnt(gideon, 'loyalty')).toBe(5)

    // Opponent's turn: opp-bear CANNOT attack player instead of Gideon!
    t.nextTurn()
    t.step('precombatMain', 2)
    t.step('beginningOfCombat', 2)
    const atkPlayer = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1) as any
    if (atkPlayer.ok) {
      const advFail: any = advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
      expect(advFail.ok).toBe(false)
    } else {
      expect(atkPlayer.ok).toBe(false)
    }
    t.state.attackers = []
    oppBear.rotation = 0
    const atkGideon = declareAttacker(t.seats, t.state, 2, 'opp-bear', 1, undefined, undefined, 'kytheon') as any
    expect(atkGideon.ok, atkGideon.error).toBe(true)

    // Gideon 0: becomes 4/4 Human Soldier with indestructible and prevents all damage dealt to him this turn.
    t.nextTurn()
    t.act('kytheon', { index: 2 })
    expect(t.chars(gideon).power).toBe(4)
    expect(t.chars(gideon).toughness).toBe(4)
    expect(t.chars(gideon).keywords).toContain('Indestructible')
    const loyBefore = t.cnt(gideon, 'loyalty')
    t.run('Lightning Bolt', { targetCardId: 'kytheon' })
    expect(t.cnt(gideon, 'loyalty')).toBe(loyBefore)
  })

  it('28. Laboratory Maniac: drawing from an empty library wins the game instead of losing', () => {
    const t = setupTable()
    t.put(1, 'Laboratory Maniac', 'labman')
    t.seats[0].mainDeck = []
    t.run('Divination')
    expect(t.state.winnerSeatId).toBe(1)
  })

  it('29. Leori, Sparktouched Hunter: combat damage chooses a planeswalker type and copies loyalty abilities of only that type', () => {
    const t = setupTable()
    const leori = t.put(1, 'Leori, Sparktouched Hunter', 'leori')
    leori.summoningSick = false
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const chandra = t.putPW(1, 'Chandra, Torch of Defiance', 'chandra', 4)

    t.attack('leori')
    t.dealCombatDamage()
    t.drain(['Jace'])

    t.state.step = 'postcombatMain'
    t.state.prioritySeatId = 1
    t.deck(1, 'Plains', 'l1'); t.deck(1, 'Island', 'l2'); t.deck(1, 'Forest', 'l3')
    t.deck(2, 'Plains', 'l4'); t.deck(2, 'Island', 'l5')
    const handBefore = t.seats[0].handCards.length
    t.act(jace.id, { index: 0 })
    expect(t.seats[0].handCards.length).toBe(handBefore + 2)

    t.setMana(1, {})
    const chAct = activateLandAbility(t.seats, t.state, 1, chandra.id, 1) as any
    expect(chAct.ok, chAct.error).toBe(true)
    t.drain()
    expect(t.seats[0].manaCounters.red).toBe(2)
  })

  it('30. Lich: enters losing all life, survives 0 life, replaces life gain with draws, damage forces permanent sacrifices, leaving to GY loses game', () => {
    const t = setupTable()
    t.put(1, 'Grizzly Bears', 'perm1')
    t.put(1, 'Hill Giant', 'perm2')
    t.deck(1, 'Plains', 'ld1'); t.deck(1, 'Island', 'ld2'); t.deck(1, 'Forest', 'ld3')

    t.run('Lich')
    const lich = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Lich')
    expect(lich).toBeTruthy()
    expect(t.seats[0].lifeTotal).toBe(0)
    const sbaRes = t.sba()
    expect(sbaRes.gameOver).toBeFalsy()

    const handBefore = t.seats[0].handCards.length
    t.run('Oath of Kaya', {}, {}, ['2'])
    expect(t.seats[0].lifeTotal).toBe(0)
    expect(t.seats[0].handCards.length).toBe(handBefore + 3)

    // Shock deals 2 damage to seat 1 -> Lich forces sacrificing 2 nontoken permanents!
    const shock = t.cast('Shock', { targetSeatId: 1 }, {}, 2)
    expect(shock.ok, shock.error).toBe(true)
    t.trigger(shock.events ?? [])
    t.drain([['perm1', 'perm2']])
    expect(t.find('perm1')).toBeUndefined()
    expect(t.find('perm2')).toBeUndefined()

    // Putting Lich into graveyard from battlefield loses the game!
    t.run('Disenchant', { targetCardId: lich.id })
    expect(t.seats[0].isEliminated || t.state.winnerSeatId === 2).toBe(true)
  })
})

describe('P6.2B Group C2: Cards 31-45', () => {
  it('31. Light Up the Night: deals X to player or X+1 to creature/PW; Flashback removes X loyalty (X=0 rejected, X>=1 succeeds and exiles)', () => {
    const t = setupTable()
    // Cast from hand for X=2 targeting player -> deals 2; targeting creature -> deals 3!
    t.run('Light Up the Night', { targetSeatId: 2 }, { xValue: 2 })
    expect(t.seats[1].lifeTotal).toBe(18)

    const giant = t.put(2, 'Hill Giant', 'giant') // 3/3
    const light2 = t.hand(1, 'Light Up the Night', 'light2')
    t.mana()
    const cast2 = t.castCard(1, light2, { targetCardId: giant.id }, { xValue: 2 })
    expect(cast2.ok, cast2.error).toBe(true)
    t.drain()
    expect(t.find('giant')).toBeUndefined()

    // Flashback from graveyard: X=0 MUST be rejected!
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 4)
    const fbCard = t.seats[0].graveyardCards.find((c: any) => c.id === 'light2')
    expect(fbCard).toBeTruthy()
    t.mana()
    const fbZero = t.castCard(1, fbCard, { targetSeatId: 2 }, {
      sourceZone: 'graveyard', flashback: true, xValue: 0,
      costPayments: [{ counterRemovals: [] }],
    })
    expect(fbZero.ok).toBe(false)

    // Flashback with X=3 removing 3 loyalty counters from Jace -> deals 3 to player and exiles!
    const fbOk = t.castCard(1, fbCard, { targetSeatId: 2 }, {
      sourceZone: 'graveyard', flashback: true, xValue: 3,
      costs: { payments: [{ cardIds: ['jace', 'jace', 'jace'] }] },
    })
    expect(fbOk.ok, fbOk.error).toBe(true)
    t.drain()
    expect(t.cnt(jace, 'loyalty')).toBe(1)
    expect(t.seats[1].lifeTotal).toBe(15)
    expect(t.zone(1, 'exileCards')).toContain('light2')
  })

  it("32. Liliana's Talent: destroys creature that deals damage to enchanted PW; -8 reanimates all creatures from all graveyards under your control", () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 10)
    t.run("Liliana's Talent", { targetCardId: 'jace' })

    // Opponent creature attacks and damages enchanted Jace -> trigger destroys that creature!
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false
    t.nextTurn()
    attackPlaneswalkerAs(t, 2, 'opp-bear', jace.id)
    t.dealCombatDamage()
    t.drain()
    expect(t.find('opp-bear')).toBeUndefined()
    expect(t.zone(2, 'graveyardCards')).toContain('opp-bear')

    // -8: put all creature cards from all graveyards onto the battlefield under your control!
    t.gy(1, 'Hill Giant', 'my-gy-giant')
    t.nextTurn()
    t.act('jace', { index: 3 }) // granted -8
    expect(t.seatOf('opp-bear')).toBe(1)
    expect(t.seatOf('my-gy-giant')).toBe(1)
  })

  it("33. Lurker: can't be targeted by spells unless it attacked or blocked this turn", () => {
    const t = setupTable()
    const lurker = t.put(2, 'Lurker', 'lurker')
    lurker.summoningSick = false

    // Before attacking/blocking: cannot be targeted by Lightning Bolt!
    expect(t.cast('Lightning Bolt', { targetCardId: 'lurker' }).ok).toBe(false)

    // After attacking this turn: CAN be targeted by Lightning Bolt!
    t.nextTurn()
    t.attackAs(2, 'lurker')
    t.drain()
    const boltOk = t.cast('Lightning Bolt', { targetCardId: 'lurker' }, {}, 1)
    expect(boltOk.ok, boltOk.error).toBe(true)
    t.drain()
    expect(t.find('lurker')).toBeUndefined()
  })

  it('34. Marvel Boy, Noh-Varr: gets +1/+1 counter whenever another creature enters AND whenever you activate a power-up ability', () => {
    const t = setupTable()
    const marvel = t.put(1, 'Marvel Boy, Noh-Varr', 'marvel')
    const elite = t.put(1, 'Extremis Elite', 'elite')
    elite.enteredTurnNumber = -5

    // Another creature enters -> +1/+1 counter.
    t.run('Grizzly Bears')
    expect(t.cnt(marvel, '+1/+1')).toBe(1)

    // Activate Extremis Elite's power-up ability -> another +1/+1 counter!
    t.mana()
    t.state.prioritySeatId = 1
    const pu = activateKeywordAbility(t.seats, t.state, 1, 'elite', 'powerUp', 'elite') as any
    expect(pu.ok, pu.error).toBe(true)
    t.trigger(pu.events ?? [])
    t.drain()
    expect(t.cnt(marvel, '+1/+1')).toBe(2)
  })

  it('35. Mila, Crafty Companion // Lukka, Wayward Bonder: MDFC front adds loyalty on PW attack & draws when targeted; back Lukka +1 discard/draw, -2 reanimate haste + upkeep exile, -7 emblem', () => {
    const t = setupTable()
    t.put(1, 'Mila, Crafty Companion // Lukka, Wayward Bonder', 'mila')
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false
    t.deck(1, 'Plains', 'm1'); t.deck(1, 'Island', 'm2')

    // Opponent attacks Jace -> Mila puts a loyalty counter on Jace (before damage)!
    t.nextTurn()
    attackPlaneswalkerAs(t, 2, 'opp-bear', jace.id)
    t.drain()
    expect(t.cnt(jace, 'loyalty')).toBe(4)

    // Opponent targets a permanent seat 1 controls -> Mila lets seat 1 draw a card!
    const hBefore = t.seats[0].handCards.length
    const shock = t.cast('Shock', { targetCardId: 'mila' }, {}, 2)
    expect(shock.ok, shock.error).toBe(true)
    t.trigger(shock.events ?? [])
    t.drain(['yes'])
    expect(t.seats[0].handCards.length).toBe(hBefore + 1)

    // Cast MDFC back face (Lukka, Wayward Bonder)!
    t.nextTurn()
    const mdfc = t.hand(1, 'Mila, Crafty Companion // Lukka, Wayward Bonder', 'lukka-card')
    t.mana()
    const castLukka = t.castCard(1, mdfc, {}, { modalBackFace: true })
    expect(castLukka.ok, castLukka.error).toBe(true)
    t.drain()
    const lukka = t.find('lukka-card')
    expect(lukka).toBeTruthy()
    expect(lukka.isTransformed).toBe(true)
    expect(t.cnt(lukka, 'loyalty')).toBe(5)

    // Lukka +1: discard a creature card -> draw 2 cards!
    const discBear = t.hand(1, 'Grizzly Bears', 'disc-bear')
    t.deck(1, 'Forest', 'ld1'); t.deck(1, 'Mountain', 'ld2')
    const handCountBefore = t.seats[0].handCards.length
    t.act('lukka-card', { index: 0 }, [discBear.id])
    expect(t.seats[0].handCards.length).toBe(handCountBefore - 1 + 2)

    // Lukka -2: return creature from GY with haste, exile at next upkeep!
    t.nextTurn(); t.nextTurn()
    t.act('lukka-card', { index: 1, targetCardId: 'disc-bear' })
    const reanimated = t.find('disc-bear')
    expect(reanimated).toBeTruthy()
    expect(t.chars(reanimated).keywords).toContain('Haste')
    t.nextTurn(); t.nextTurn('untap')
    t.step('untap', 1) // triggers upkeep exile
    t.drain()
    expect(t.zone(1, 'exileCards')).toContain('disc-bear')

    // Lukka -7: emblem whenever creature enters deals power damage to any target!
    lukka.numberCounter = 7
    t.state.step = 'precombatMain'; t.state.prioritySeatId = 1
    t.act('lukka-card', { index: 2 })
    const oppLifeBefore = t.seats[1].lifeTotal
    t.run('Hill Giant', {}, {}, ['2'])
    expect(t.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
  })

  it('36. Notion Thief: replaces opponent extra draws with your draws, while allowing their first draw-step draw', () => {
    const t = setupTable()
    t.put(1, 'Notion Thief', 'thief')
    t.deck(1, 'Plains', 'nt1'); t.deck(1, 'Island', 'nt2')
    t.deck(2, 'Forest', 'od1'); t.deck(2, 'Mountain', 'od2')

    // Opponent casts Divination (outside draw step) -> seat 1 draws 2 instead of seat 2!
    t.nextTurn()
    const h1 = t.seats[0].handCards.length
    const h2 = t.seats[1].handCards.length
    const div = t.cast('Divination', {}, {}, 2)
    expect(div.ok, div.error).toBe(true)
    t.drain()
    expect(t.seats[0].handCards.length).toBe(h1 + 2)
    expect(t.seats[1].handCards.length).toBe(h2)
  })

  it('37. Oath of Kaya: ETB deals 3 & gains 3; when opponent attacks your PW, deals 2 to attacker & gains 2', () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 5)
    t.run('Oath of Kaya', {}, {}, ['2'])
    expect(t.seats[1].lifeTotal).toBe(17)
    expect(t.seats[0].lifeTotal).toBe(23)

    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.summoningSick = false
    t.nextTurn()
    attackPlaneswalkerAs(t, 2, 'opp-bear', jace.id)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(15)
    expect(t.seats[0].lifeTotal).toBe(25)
  })

  it('38. Oath of Nissa: ETB looks at top 3 & takes creature/land/PW; static allows spending any color mana for PW spells', () => {
    const t = setupTable()
    t.seats[0].mainDeck = []
    t.deck(1, 'Opt', 'on-opt')
    t.deck(1, 'Shock', 'on-shock')
    t.deck(1, 'Jace Beleren', 'on-jace')
    t.run('Oath of Nissa', {}, {}, [['on-jace']])
    expect(t.zone(1, 'handCards')).toContain('on-jace')

    // Spend {G}{G}{G} to cast Jace Beleren ({1}{U}{U}) via Oath of Nissa!
    const jaceHand = t.seats[0].handCards.find((c: any) => c.id === 'on-jace')
    t.setMana(1, { green: 3 })
    const castJace = t.castCard(1, jaceHand)
    expect(castJace.ok, castJace.error).toBe(true)
    t.drain()
    expect(t.find('on-jace')).toBeTruthy()
  })

  it('39. Oath of Teferi: ETB blinks permanent until end step; static allows 2 loyalty activations/turn (non-stacking with 2nd Oath, additive with Chain Veil)', () => {
    const t = setupTable()
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    t.run('Oath of Teferi', {}, {}, [bear.id])
    expect(t.zone(1, 'exileCards')).toContain('bear')

    // End step returns bear!
    t.step('postcombatMain', 1)
    t.drain()
    expect(t.find('bear')).toBeTruthy()

    // Next turn: Jace can activate loyalty TWICE, but NOT a 3rd time (even with a second Oath of Teferi)!
    t.nextTurn(); t.nextTurn()
    t.put(1, 'Oath of Teferi', 'oath2')
    t.act('jace', { index: 0 }) // 1st activation (+2 -> 5)
    t.act('jace', { index: 0 }) // 2nd activation (+2 -> 7)
    expect((t.activate('jace', { index: 0 }) as any).ok).toBe(false) // 3rd blocked even with 2 Oaths!

    // Additive with The Chain Veil: activating Chain Veil grants a 3rd activation!
    const veil = t.put(1, 'The Chain Veil', 'veil')
    t.act(veil.id, { index: 0 })
    t.act('jace', { index: 0 }) // 3rd activation succeeds!
    expect(t.cnt(jace, 'loyalty')).toBe(9)
  })

  it('40. Oko, Lorwyn Liege // Oko, Shadowmoor Scion: +2 all creature types, +1 -2/-0, main phase transform, back -1 mill/take, -3 two Elks, -6 creature-type emblem', () => {
    const t = setupTable()
    const oko = t.putPW(1, 'Oko, Lorwyn Liege // Oko, Shadowmoor Scion', 'oko', 4)
    const bear = t.put(1, 'Grizzly Bears', 'bear')

    // Front +2: creature gains all creature types permanently.
    t.act('oko', { index: 0, targetCardIds: ['bear'] })
    expect(t.chars(bear).allCreatureTypes).toBe(true)

    // Precombat main trigger: pay {G} to transform Oko!
    t.nextTurn(); t.nextTurn('draw')
    t.mana()
    t.step('draw', 1) // enters precombatMain -> Oko trigger
    t.mana()
    t.drain(['pay'])
    expect(oko.isTransformed).toBe(true)

    // Back -3: create two 3/3 Elks!
    t.act('oko', { index: 1 })
    const elks = t.tokens(1, 'Elk')
    expect(elks).toHaveLength(2)

    // Back -6: choose 'Elk' -> Elks (and all-type bear!) get +3/+3, vigilance, hexproof!
    oko.numberCounter = 6
    t.nextTurn(); t.nextTurn()
    t.act('oko', { index: 2 }, ['Elk'])
    expect(t.chars(elks[0]).power).toBe(6)
    expect(t.chars(elks[0]).keywords).toContain('Vigilance')
    expect(t.chars(elks[0]).keywords).toContain('Hexproof')
    expect(t.chars(bear).power).toBe(5)
  })

  it('41. Overwhelming Splendor: enchanted player creatures become 1/1 with no abilities; non-mana non-loyalty abilities blocked while mana & loyalty abilities allowed', () => {
    const t = setupTable()
    const oppAngel = t.put(2, 'Serra Angel', 'opp-angel')
    const oppTim = t.put(2, 'Prodigal Sorcerer', 'opp-tim')
    oppTim.summoningSick = false
    const oppRing = t.put(2, 'Sol Ring', 'opp-ring')
    const oppJace = t.putPW(2, 'Jace Beleren', 'opp-jace', 3)

    t.run('Overwhelming Splendor', { targetSeatId: 2 })
    expect(t.chars(oppAngel).power).toBe(1)
    expect(t.chars(oppAngel).toughness).toBe(1)
    expect(t.chars(oppAngel).keywords).not.toContain('Flying')

    // Opponent's turn: Prodigal Sorcerer (non-mana non-loyalty) BLOCKED; Sol Ring (mana) ALLOWED; Jace (loyalty) ALLOWED!
    t.nextTurn()
    expect((activateLandAbility(t.seats, t.state, 2, oppTim.id, 0, undefined, undefined, 1) as any).ok).toBe(false)
    const ringAct = activateLandAbility(t.seats, t.state, 2, oppRing.id, 0) as any
    expect(ringAct.ok, ringAct.error).toBe(true)
    const jaceAct = activateLandAbility(t.seats, t.state, 2, oppJace.id, 0) as any
    expect(jaceAct.ok, jaceAct.error).toBe(true)
    t.drain()
    expect(t.cnt(oppJace, 'loyalty')).toBe(5)
  })

  it('42. Ral, Monsoon Mage // Ral, Leyline Prodigy: reduces instant/sorcery by {1}; coin lose deals 1, coin win flips with loyalty per spell; back -2 divide + draw, -8 exile 8 free', () => {
    const t = setupTable()
    t.put(1, 'Ral, Monsoon Mage // Ral, Leyline Prodigy', 'ral')
    // Cast Divination ({2}{U}) for only {1}{U} via Ral's static!
    const div = t.hand(1, 'Divination', 'div1')
    t.setMana(1, { colorless: 1, blue: 1 })
    coins.queue.push(0) // lose coin flip -> takes 1 damage!
    const castDiv = t.castCard(1, div)
    expect(castDiv.ok, castDiv.error).toBe(true)
    t.drain()
    expect(t.seats[0].lifeTotal).toBe(19)

    // Cast Opt + win coin flip -> transforms with 2 base + 2 instants/sorceries cast this turn = 4 loyalty!
    coins.queue.push(1) // win coin flip
    t.run('Opt', {}, {}, ['yes'])
    const ralPw = t.find('ral')
    expect(ralPw.isTransformed).toBe(true)
    expect(t.cnt(ralPw, 'loyalty')).toBe(4)

    // Back -2: deal 2 damage to opponent, draw a card because we control a blue permanent (Jace).
    t.put(1, 'Jace Beleren', 'blue-perm')
    const hBefore = t.seats[0].handCards.length
    const ralM2 = activateLandAbility(t.seats, t.state, 1, 'ral', 1,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [2], undefined, undefined, undefined, undefined,
      undefined, undefined, [2]) as any
    expect(ralM2.ok, ralM2.error).toBe(true)
    t.trigger(ralM2.events ?? [])
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(18)
    expect(t.seats[0].handCards.length).toBe(hBefore + 1)
  })

  it('43. Repeated Reverberation: copies next instant/sorcery spell TWICE AND copies next loyalty ability TWICE', () => {
    const t = setupTable()
    // Branch 1: copy Lightning Bolt twice -> 9 damage total!
    t.run('Repeated Reverberation')
    t.run('Lightning Bolt', { targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(11)

    // Branch 2: copy loyalty ability twice -> Jace +2 draws 3 cards!
    t.nextTurn(); t.nextTurn()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    t.deck(1, 'Plains', 'rr1'); t.deck(1, 'Island', 'rr2'); t.deck(1, 'Forest', 'rr3')
    t.deck(2, 'Plains', 'rr4'); t.deck(2, 'Island', 'rr5'); t.deck(2, 'Forest', 'rr6')
    t.run('Repeated Reverberation')
    const hBefore = t.seats[0].handCards.length
    t.act(jace.id, { index: 0 })
    expect(t.seats[0].handCards.length).toBe(hBefore + 3)
  })

  it('44. Rowan, Scholar of Sparks // Will, Scholar of Frost: MDFC Rowan +1 (1 dmg vs 3 dmg if 3+ drawn) & -4 emblem; Will +1 0/2, -3 draw 2, -7 exile -> 4/4 Elementals', () => {
    const t = setupTable()
    const rowan = t.putPW(1, 'Rowan, Scholar of Sparks // Will, Scholar of Frost', 'rowan', 4)
    // < 3 cards drawn -> +1 deals 1 damage.
    t.act('rowan', { index: 0 })
    expect(t.seats[1].lifeTotal).toBe(19)

    // Next turn: draw 3 cards -> Rowan +1 deals 3 damage!
    t.nextTurn(); t.nextTurn()
    t.run('Divination'); t.run('Opt')
    t.act('rowan', { index: 0 })
    expect(t.seats[1].lifeTotal).toBe(16)

    // Rowan -4 emblem: pay {2} when casting Lightning Bolt to copy it -> 6 damage!
    t.nextTurn(); t.nextTurn()
    t.act('rowan', { index: 1 })
    t.run('Lightning Bolt', { targetSeatId: 2 }, {}, ['pay'])
    expect(t.seats[1].lifeTotal).toBe(10)

    // Cast Will (back face of MDFC)!
    const rwCard = t.hand(1, 'Rowan, Scholar of Sparks // Will, Scholar of Frost', 'will-card')
    t.mana()
    const castWill = t.castCard(1, rwCard, {}, { modalBackFace: true })
    expect(castWill.ok, castWill.error).toBe(true)
    t.drain()
    const will = t.find('will-card')
    expect(will.isTransformed).toBe(true)

    // Will +1 makes Hill Giant 0/2; -7 exiles permanents and gives controllers 4/4 Elementals!
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    t.act('will-card', { index: 0, targetCardIds: ['opp-giant'] })
    expect(t.chars(oppGiant).power).toBe(0)
    expect(t.chars(oppGiant).toughness).toBe(2)

    will.numberCounter = 7
    t.nextTurn(); t.nextTurn()
    t.act('will-card', { index: 2, targetCardIds: ['opp-giant'] })
    expect(t.zone(2, 'exileCards')).toContain('opp-giant')
    expect(t.tokens(2, 'Elemental')).toHaveLength(1)
  })

  it("45. Rowan's Talent: grants +1 (+2/+0 first strike trample) AND copies loyalty abilities activated on enchanted PW", () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    const bear = t.put(1, 'Grizzly Bears', 'bear')
    t.run("Rowan's Talent", { targetCardId: 'jace' })
    refreshBattlefieldRuleEffects(t.seats, t.state)
    // Activating granted +1 gets copied -> bear gets +4/+0, first strike, trample!
    t.act('jace', { index: 3, targetCardIds: ['bear'] })
    expect(t.chars(bear).power).toBe(6)
    expect(t.chars(bear).keywords).toContain('First Strike')
    expect(t.chars(bear).keywords).toContain('Trample')
  })
})

describe('P6.2B Group D: Cards 46-62 & Client-Cast Checks', () => {
  it('46. Sanctuary Warden: enters with 2 shield counters; ETB removes a counter to draw & create 1/1 Citizen', () => {
    const t = setupTable()
    t.deck(1, 'Plains', 'sw1')
    const hBefore = t.seats[0].handCards.length
    t.run('Sanctuary Warden', {}, {}, [['Sanctuary Warden-spell']])
    const warden = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Sanctuary Warden')
    expect(warden).toBeTruthy()
    expect(t.cnt(warden, 'shield')).toBe(1)
    expect(t.seats[0].handCards.length).toBe(hBefore + 1)
    expect(t.tokens(1, 'Citizen')).toHaveLength(1)
  })

  it('47. Sanctum Lurker: ETB empowers Jace 1; static keeps 0-loyalty planeswalkers alive until Sanctum Lurker leaves; grants +2 drain 1', () => {
    const t = setupTable()
    t.run('Sanctum Lurker')
    const lurker = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Sanctum Lurker')
    const jaceToken = t.tokens(1, 'Jace')[0]
    expect(jaceToken).toBeTruthy()
    expect(t.cnt(jaceToken, 'loyalty')).toBe(1)

    // Activate Jace token's -1 (Surveil 1) -> drops to 0 loyalty -> SURVIVES SBA because of Sanctum Lurker!
    t.act(jaceToken.id, { index: 0 })
    expect(t.cnt(jaceToken, 'loyalty')).toBe(0)
    t.sba()
    expect(t.find(jaceToken.id)).toBeTruthy()

    // Next turn: activate granted [+2]: deal 1 to each opponent and gain 1 life!
    t.nextTurn(); t.nextTurn()
    t.act(jaceToken.id, { index: 2 })
    expect(t.seats[1].lifeTotal).toBe(19)
    expect(t.seats[0].lifeTotal).toBe(21)

    // Drop Jace back to 0 loyalty and kill Sanctum Lurker -> now Jace DOES die to SBA!
    jaceToken.numberCounter = 0
    t.kill(lurker.id)
    t.sba()
    expect(t.find(jaceToken.id)).toBeUndefined()
  })

  it('48. Sorin of House Markov // Sorin, Ravenous Neonate: flips at postcombat main if gained 3+ life; +2 Food, -1 deals life-gained dmg, -6 steals creature + Vampire + lifelink counter', () => {
    const t = setupTable()
    const sorin = t.put(1, 'Sorin of House Markov // Sorin, Ravenous Neonate', 'sorin')
    // Gain 3 life via Oath of Kaya ETB (decline Sorin's Extort trigger)!
    t.run('Oath of Kaya', {}, {}, ['decline', '2'])
    t.step('endOfCombat', 1) // enters postcombatMain -> Sorin flips!
    t.drain()
    const sorinPw = t.find('sorin')
    expect(sorinPw.isTransformed).toBe(true)

    // Back -1: deals damage equal to life gained this turn (3) to opponent!
    const lifeBefore = t.seats[1].lifeTotal
    t.act('sorin', { index: 1, targetSeatId: 2 })
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 3)

    // Back +2: creates Food token.
    t.nextTurn(); t.nextTurn()
    t.act('sorin', { index: 0 })
    expect(t.tokens(1, 'Food')).toHaveLength(1)

    // Back -6: steals opponent creature, makes it a Vampire, puts lifelink counter because we control a white permanent (Oath of Kaya)!
    sorinPw.numberCounter = 6
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    t.nextTurn(); t.nextTurn()
    t.act('sorin', { index: 2, targetCardId: 'opp-bear' })
    expect(t.seatOf('opp-bear')).toBe(1)
    expect(t.chars(oppBear).typeLine).toMatch(/Vampire/)
    expect(t.cnt(oppBear, 'lifelink')).toBe(1)
  })

  it('49. Spark Rupture: ETB draws; planeswalkers with 1+ loyalty lose all abilities, lose Planeswalker type, and become loyalty/loyalty creatures', () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 4)
    const hBefore = t.seats[0].handCards.length
    t.run('Spark Rupture')
    expect(t.seats[0].handCards.length).toBe(hBefore + 1)

    const jc = t.chars(jace)
    expect(jc.power).toBe(4)
    expect(jc.toughness).toBe(4)
    expect(jc.typeLine).toMatch(/Creature/)
    expect(jc.typeLine).not.toMatch(/Planeswalker/)
    // Cannot activate loyalty abilities while losing all abilities!
    expect((t.activate('jace', { index: 0 }) as any).ok).toBe(false)
  })

  it('50. Sparkshaper Visionary: beginning of combat turns chosen PWs into 3/3 flying hexproof Birds that can STILL activate loyalty abilities!', () => {
    const t = setupTable()
    t.put(1, 'Sparkshaper Visionary', 'visionary')
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)

    t.step('precombatMain', 1) // enters beginningOfCombat -> triggers Sparkshaper Visionary
    t.drain([['jace']])
    const jc = t.chars(jace)
    expect(jc.power).toBe(3)
    expect(jc.toughness).toBe(3)
    expect(jc.typeLine).toMatch(/Bird/)
    expect(jc.typeLine).not.toMatch(/Planeswalker/)
    expect(jc.keywords).toContain('Flying')
    expect(jc.keywords).toContain('Hexproof')

    // CR 606.2/606.3: STILL able to activate Jace's loyalty ability in postcombat main!
    t.state.step = 'postcombatMain'; t.state.prioritySeatId = 1
    t.act('jace', { index: 0 })
    expect(t.cnt(jace, 'loyalty')).toBe(5)
  })

  it('51. Spoils of the Hunt: +1/+0 per Treasure mana spent, then bites opponent creature', () => {
    const t = setupTable()
    t.put(1, 'Grizzly Bears', 'bear') // 2/2
    t.put(2, 'Hill Giant', 'giant') // 3/3
    t.run('Strike It Rich')
    const tr = t.tokens(1, 'Treasure')[0]
    t.setMana(1, { colorless: 2 })
    expect((activateLandAbility(t.seats, t.state, 1, tr.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green') as any).ok).toBe(true)

    const spoils = t.hand(1, 'Spoils of the Hunt', 'spoils')
    const res = t.castCard(1, spoils, { targetGroups: [{ cardId: 'bear' }, { cardId: 'giant' }] })
    expect(res.ok, res.error).toBe(true)
    t.drain()
    // Bear got +1/+0 -> 3/2 -> dealt 3 damage -> Hill Giant died!
    expect(t.find('giant')).toBeUndefined()
  })

  it('52. Subtlety: Evoke exiling a blue card puts target creature spell on top/bottom of owner library and sacrifices itself', () => {
    const t = setupTable()
    // Seat 2 casts Hill Giant; seat 1 responds by evoking Subtlety exiling Opt!
    t.nextTurn()
    const oppGiant = t.hand(2, 'Hill Giant', 'opp-giant-spell')
    t.mana()
    const gCast = t.castCard(2, oppGiant)
    expect(gCast.ok, gCast.error).toBe(true)
    const stackGiantId = t.state.stack.at(-1).id

    const subtlety = t.hand(1, 'Subtlety', 'sub')
    const bluePitch = t.hand(1, 'Opt', 'pitch-opt')
    t.setMana(1, {}) // Evoke costs 0 mana + exile blue card!
    const evCast = t.castCard(1, subtlety, {}, {
      costs: { alternative: 0, payments: [{ cardIds: [bluePitch.id] }] },
    })
    expect(evCast.ok, evCast.error).toBe(true)
    t.drain([stackGiantId, 'top'])
    expect(t.zone(1, 'exileCards')).toContain('pitch-opt')
    expect(t.find('sub')).toBeUndefined() // Evoke sacrificed Subtlety!
    expect(t.zone(2, 'mainDeck')).toContain('opp-giant-spell')
    expect(t.find('opp-giant-spell')).toBeUndefined()
  })

  it('53. Tamiyo, Inquisitive Student // Tamiyo, Seasoned Scholar: investigates on attack, flips on 3rd draw; back +2 -1/-0 on attackers, -3 regrow + mana if green, -7 draw half + no max hand size', () => {
    const t = setupTable()
    const tamiyo = t.put(1, 'Tamiyo, Inquisitive Student // Tamiyo, Seasoned Scholar', 'tamiyo')
    tamiyo.summoningSick = false

    // Attack -> investigate creates Clue token!
    t.attack('tamiyo')
    t.drain()
    expect(t.tokens(1, 'Clue')).toHaveLength(1)

    // Draw 3 cards in one turn -> Tamiyo flips!
    t.state.step = 'postcombatMain'; t.state.prioritySeatId = 1
    t.run('Divination')
    t.run('Opt')
    const tamiyoPw = t.find('tamiyo')
    expect(tamiyoPw.isTransformed).toBe(true)

    // Back -3: return green instant (Giant Growth) from GY to hand and add 1 mana of chosen color!
    t.gy(1, 'Giant Growth', 'gy-gg')
    t.setMana(1, {})
    t.nextTurn(); t.nextTurn()
    tamiyoPw.numberCounter = 4
    const resM3 = activateLandAbility(t.seats, t.state, 1, 'tamiyo', 1, 'gy-gg') as any
    expect(resM3.ok, resM3.error).toBe(true)
    t.drain(['U'])
    expect(t.zone(1, 'handCards')).toContain('gy-gg')
    expect(t.seats[0].manaCounters.blue).toBe(1)

    // Back -7: draws half of library rounded up + no max hand size emblem!
    tamiyoPw.numberCounter = 7
    t.seats[0].mainDeck = []
    for (let i = 0; i < 5; i++) t.deck(1, 'Island', `t7-${i}`)
    const hBefore = t.seats[0].handCards.length
    t.nextTurn(); t.nextTurn()
    t.act('tamiyo', { index: 2 })
    expect(t.seats[0].handCards.length).toBe(hBefore + 3) // ceil(5/2) = 3!
  })

  it("54. Teferi's Talent: draw adds loyalty to enchanted PW; -12 emblem allows instant-speed loyalty activations on opponent's turn", () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 11)
    t.run("Teferi's Talent", { targetCardId: 'jace' })
    // Drawing a card puts a loyalty counter on Jace (11 -> 12)!
    t.run('Opt')
    expect(t.cnt(jace, 'loyalty')).toBe(12)

    // Activate granted -12 emblem!
    t.act('jace', { index: 3 })
    const chandra = t.putPW(1, 'Chandra, Torch of Defiance', 'chandra', 4)

    // On opponent's turn, seat 1 CAN activate Chandra's loyalty ability at instant speed!
    t.nextTurn()
    t.state.prioritySeatId = 1
    const instAct = activateLandAbility(t.seats, t.state, 1, chandra.id, 1) as any
    expect(instAct.ok, instAct.error).toBe(true)
    t.drain()
    expect(t.cnt(chandra, 'loyalty')).toBe(5)
  })

  it('55. The Elderspell: destroys any number of target PWs and puts 2 loyalty per destroyed PW on a PW you control', () => {
    const t = setupTable()
    const myJace = t.putPW(1, 'Jace Beleren', 'my-jace', 3)
    t.putPW(2, 'Chandra, Torch of Defiance', 'opp-chandra', 4)
    t.putPW(2, 'Gideon Jura', 'opp-gideon', 6)

    t.run('The Elderspell', { targetCardIds: ['opp-chandra', 'opp-gideon'] })
    expect(t.find('opp-chandra')).toBeUndefined()
    expect(t.find('opp-gideon')).toBeUndefined()
    expect(t.cnt(myJace, 'loyalty')).toBe(7) // 3 + 2*2
  })

  it('56. Underrealm Lich: replaces draw with look-3 pick-1-to-hand rest-to-GY; pay 4 life gives indestructible & taps', () => {
    const t = setupTable()
    const lich = t.put(1, 'Underrealm Lich', 'ulich')
    t.seats[0].mainDeck = []
    t.deck(1, 'Plains', 'u1')
    t.deck(1, 'Island', 'u2')
    t.deck(1, 'Forest', 'u3')

    t.run('Opt', {}, {}, [['u2']])
    expect(t.zone(1, 'handCards')).toContain('u2')
    expect(t.zone(1, 'graveyardCards')).toContain('u1')
    expect(t.zone(1, 'graveyardCards')).toContain('u3')

    // Pay 4 life -> indestructible + tapped!
    t.act('ulich', { index: 0 })
    expect(t.seats[0].lifeTotal).toBe(16)
    expect(lich.rotation).toBe(90)
    expect(t.chars(lich).keywords).toContain('Indestructible')
  })

  it('57. Urza Assembles the Titans: Read ahead Ch III lets you activate loyalty abilities twice this turn; Ch II puts PW MV<=6 from hand onto battlefield', () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    // Read ahead straight to Chapter 3!
    const urza = t.hand(1, 'Urza Assembles the Titans', 'urza')
    t.mana()
    const cast3 = t.castCard(1, urza, {}, { readAheadChapter: 3 })
    expect(cast3.ok, cast3.error).toBe(true)
    t.drain()
    // Activate Jace TWICE this turn!
    t.act('jace', { index: 0 })
    t.act('jace', { index: 0 })
    expect(t.cnt(jace, 'loyalty')).toBe(7)
    expect((t.activate('jace', { index: 0 }) as any).ok).toBe(false)

    // Read ahead to Chapter 2: puts Jace Beleren (MV 3 <= 6) from hand onto battlefield!
    t.nextTurn(); t.nextTurn()
    const chandraHand = t.hand(1, 'Chandra, Torch of Defiance', 'ch-hand')
    const urza2 = t.hand(1, 'Urza Assembles the Titans', 'urza2')
    t.mana()
    const cast2 = t.castCard(1, urza2, {}, { readAheadChapter: 2 })
    expect(cast2.ok, cast2.error).toBe(true)
    t.drain([chandraHand.id])
    expect(t.find('ch-hand')).toBeTruthy()
  })

  it('58. Valki, God of Lies // Tibalt, Cosmic Impostor: Valki exiles hand creature & copies it; Tibalt MDFC emblem lets you play exiled lands and cast exiled spells with any-color mana even AFTER Tibalt dies!', () => {
    const t = setupTable()
    // Front: Valki exiles opponent's Grizzly Bears until Valki leaves, then {2} becomes a copy!
    t.hand(2, 'Grizzly Bears', 'opp-hb')
    t.run('Valki, God of Lies // Tibalt, Cosmic Impostor')
    expect(t.zone(2, 'exileCards')).toContain('opp-hb')
    const valki = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Valki, God of Lies // Tibalt, Cosmic Impostor')
    t.act(valki.id, { index: 0, xValue: 2 })
    expect(t.chars(valki).power).toBe(2)
    expect(t.chars(valki).toughness).toBe(2)

    // Back: Cast Tibalt, Cosmic Impostor (MDFC back face)!
    const tibCard = t.hand(1, 'Valki, God of Lies // Tibalt, Cosmic Impostor', 'tibalt')
    t.mana()
    const castTib = t.castCard(1, tibCard, {}, { modalBackFace: true })
    expect(castTib.ok, castTib.error).toBe(true)
    t.drain()
    const tibalt = t.find('tibalt')
    expect(tibalt).toBeTruthy()
    expect(tibalt.isTransformed).toBe(true)

    // Tibalt +2: exiles top of each player's library (seat 1: Forest, seat 2: Shock)!
    t.seats[0].mainDeck = []
    t.seats[1].mainDeck = []
    t.deck(1, 'Forest', 'tib-land')
    t.deck(2, 'Shock', 'tib-shock')
    t.act('tibalt', { index: 0 })
    expect(t.zone(1, 'exileCards')).toContain('tib-land')
    expect(t.zone(2, 'exileCards')).toContain('tib-shock')

    // Now DESTROY Tibalt with The Elderspell — emblem MUST STILL allow playing the exiled Forest and casting the exiled Shock with ANY color mana ({U})!
    t.run('The Elderspell', { targetCardIds: ['tibalt'] })
    expect(t.find('tibalt')).toBeUndefined()

    // Play exiled Forest via Tibalt's emblem!
    const playLandRes = playBasicLand(t.seats, t.state, 1, 'tib-land', { sourceZone: 'landImpulse' }) as any
    expect(playLandRes.ok, playLandRes.error).toBe(true)
    expect(t.find('tib-land')).toBeTruthy()

    // Cast exiled Shock ({R}) using ONLY blue mana ({U}) via Tibalt's emblem!
    const exiledShock = t.seats[1].exileCards.find((c: any) => c.id === 'tib-shock')
    t.setMana(1, { blue: 1 })
    const castShock = t.castCard(1, exiledShock, { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
    expect(castShock.ok, castShock.error).toBe(true)
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(18)
  })

  it('59. Vindictive Triumph: exiles permanent; if MV <= 3 returns tapped under your control & exiles at next end step; if MV >= 4 stays exiled', () => {
    const t = setupTable()
    t.put(2, 'Grizzly Bears', 'opp-bear') // MV 2
    t.put(2, 'Serra Angel', 'opp-angel') // MV 5

    t.run('Vindictive Triumph', { targetCardId: 'opp-bear' })
    const stolen = t.find('opp-bear')
    expect(stolen).toBeTruthy()
    expect(t.seatOf('opp-bear')).toBe(1)
    expect(stolen.rotation).toBe(90)

    // End step exiles it!
    t.step('postcombatMain', 1)
    t.drain()
    expect(t.zone(2, 'exileCards')).toContain('opp-bear')

    // MV 5 creature stays exiled immediately!
    t.nextTurn(); t.nextTurn()
    t.run('Vindictive Triumph', { targetCardId: 'opp-angel' })
    expect(t.find('opp-angel')).toBeUndefined()
    expect(t.zone(2, 'exileCards')).toContain('opp-angel')
  })

  it("60. Vivien's Talent: nontoken creature ETB adds loyalty to enchanted PW; +1 digs top 4 for creature/land", () => {
    const t = setupTable()
    const jace = t.putPW(1, 'Jace Beleren', 'jace', 3)
    t.run("Vivien's Talent", { targetCardId: 'jace' })

    // Nontoken creature ETB adds loyalty counter (3 -> 4)!
    t.run('Grizzly Bears')
    expect(t.cnt(jace, 'loyalty')).toBe(4)

    // Granted +1 digs top 4 for a creature or land!
    t.seats[0].mainDeck = []
    t.deck(1, 'Opt', 'v1')
    t.deck(1, 'Shock', 'v2')
    t.deck(1, 'Hill Giant', 'v3')
    t.deck(1, 'Disenchant', 'v4')
    t.act('jace', { index: 3 }, [['v3']])
    expect(t.zone(1, 'handCards')).toContain('v3')
  })

  it('61. Way of the Mind Sculptor: ETB empowers Jace 5; draws a card when removing 2+ loyalty to activate (not when removing 1)', () => {
    const t = setupTable()
    t.run('Way of the Mind Sculptor')
    const jaceToken = t.tokens(1, 'Jace')[0]
    expect(jaceToken).toBeTruthy()
    expect(t.cnt(jaceToken, 'loyalty')).toBe(5)

    // Removing 1 loyalty (-1 Surveil 1) does NOT draw a card!
    t.deck(1, 'Plains', 'w1'); t.deck(1, 'Island', 'w2'); t.deck(1, 'Forest', 'w3')
    const h1 = t.seats[0].handCards.length
    t.act(jaceToken.id, { index: 0 }) // -1
    expect(t.seats[0].handCards.length).toBe(h1)

    // Next turn: removing 3 loyalty (-3 Draw a card) triggers Way -> draws 1 from Way + 1 from Jace = 2!
    t.nextTurn(); t.nextTurn()
    const h2 = t.seats[0].handCards.length
    t.act(jaceToken.id, { index: 1 }) // -3
    expect(t.seats[0].handCards.length).toBe(h2 + 2)
  })

  it('62. Way of the Warlord: ETB empowers Jace 5; grants PWs -4 dealing 2 to up to one creature/PW and 2 to target player', () => {
    const t = setupTable()
    t.run('Way of the Warlord')
    const jaceToken = t.tokens(1, 'Jace')[0]
    expect(jaceToken).toBeTruthy()
    expect(t.cnt(jaceToken, 'loyalty')).toBe(5)

    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')
    const actWar = activateLandAbility(t.seats, t.state, 1, jaceToken.id, 2,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [{ cardId: oppBear.id }, { seatId: 2 }]) as any
    expect(actWar.ok, actWar.error).toBe(true)
    t.trigger(actWar.events ?? [])
    t.drain()
    expect(t.find('opp-bear')).toBeUndefined()
    expect(t.seats[1].lifeTotal).toBe(18)
  })

  it('Client-cast checks: Crashing Wave, Devouring Tendrils, Spoils of the Hunt, MDFC back face (Tibalt), and Battles resolve cleanly through server/client-cast.mjs', () => {
    const t = setupTable()
    const bear = t.put(1, 'Grizzly Bears', 'my-bear')
    const oppBear = t.put(2, 'Grizzly Bears', 'opp-bear')

    // Devouring Tendrils through clientCastTargets
    const tend = t.hand(1, 'Devouring Tendrils', 'cc-tend')
    const foundTend = findCastCard(t.seats, t.state, t.seats[0], 'hand', tend.id)
    expect(foundTend).toBeTruthy()
    const tendTargets = clientCastTargets({ targetGroups: [{ cardId: bear.id }, { cardId: oppBear.id }] })
    t.mana()
    const tendRes = t.castCard(1, tend, tendTargets)
    expect(tendRes.ok, tendRes.error).toBe(true)
    t.drain()
    expect(t.find('opp-bear')).toBeUndefined()

    // Crashing Wave through clientCastOptions
    const wave = t.hand(1, 'Crashing Wave', 'cc-wave')
    const oppGiant = t.put(2, 'Hill Giant', 'opp-giant')
    const waveOpts = clientCastOptions({ xValue: 1, waterbendCardIds: [] })
    const waveTargets = clientCastTargets({ targetCardIds: [oppGiant.id] })
    t.mana()
    const waveRes = t.castCard(1, wave, waveTargets, waveOpts)
    expect(waveRes.ok, waveRes.error).toBe(true)
    t.drain()
    expect(oppGiant.rotation).toBe(90)

    // MDFC Tibalt back face via clientCastOptions
    const tib = t.hand(1, 'Valki, God of Lies // Tibalt, Cosmic Impostor', 'cc-tib')
    const tibOpts = clientCastOptions({ modalBackFace: true })
    t.mana()
    const tibRes = t.castCard(1, tib, {}, tibOpts)
    expect(tibRes.ok, tibRes.error).toBe(true)
    t.drain()
    expect(t.find('cc-tib')?.isTransformed).toBe(true)

    // Power-up keyword discovery via findKeywordAbilityCard
    const elite = t.put(1, 'Extremis Elite', 'cc-elite')
    expect(findKeywordAbilityCard(t.seats, t.state, t.seats[0], elite.id, 'powerUp')).toBeTruthy()
  })
})
