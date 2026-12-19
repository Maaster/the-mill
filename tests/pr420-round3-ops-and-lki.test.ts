import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { familyTable } from './support/family-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'

const FIXTURE_CARDS = [
  'Endemic Plague',
  'Sanguine Praetor',
  'Soul Exchange',
  'Rest in Peace',
  'Maskwood Nexus',
  'Changeling Outcast',
  'Basal Thrull',
  'Herald of Amity',
  'Strago and Relm',
  'Oona, Queen of the Fae',
  'Oblivion Sower',
  'Grizzly Bears',
  'Runeclaw Bear',
  'Hill Giant',
  'Ornithopter',
  'Memnite',
  'Raging Goblin',
  'Goblin Piker',
  'Pacifism',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Opt',
  'Counterspell',
  'Shock',
]

let cards: Map<string, any>

beforeAll(async () => {
  const wanted = new Set(FIXTURE_CARDS)
  const loaded: any = await loadCatalogCards({ names: FIXTURE_CARDS, distinctByName: true })
  const list = Array.isArray(loaded) ? loaded : (loaded.cards ?? [...loaded.values()])
  cards = new Map(list.filter((c: any) => wanted.has(c.name)).map((c: any) => [c.name, c]))
}, 30_000)

function makeCard(name: string, id: string, ownerSeatId = 1): any {
  const base = cards.get(name)
  if (!base) throw new Error(`Fixture card missing: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    counters: {},
  }
}

function makeToken(seatId: number, id: string, name: string, typeLine: string, power = '1', toughness = '1', colors: string[] = []): any {
  return {
    id,
    name,
    type_line: typeLine,
    power,
    toughness,
    colors,
    cmc: 0,
    mana_cost: '',
    isToken: true,
    ownerSeatId: seatId,
    counters: {},
  }
}

describe('PR #420 Round 3 — Sub-item 1.1: CR 608.2h LKI paidCosts fidelity', () => {
  it('Endemic Plague: sacrificing a Goblin creature token destroys all Goblins and spares non-Goblins', () => {
    const g = familyTable(cards)
    const gobTok = makeToken(1, 'gob-tok', 'Goblin', 'Token Creature — Goblin', '1', '1', ['R'])
    g.seats[0].battlefieldCards.push(gobTok)
    g.put(2, 'Goblin Piker', 'opp-gob')
    g.put(2, 'Grizzly Bears', 'opp-bear')

    g.run('Endemic Plague', {}, { costs: { payments: [{ cardIds: ['gob-tok'] }] } })

    expect(g.find('opp-gob')).toBeFalsy()
    expect(g.find('opp-bear')).toBeTruthy()
  })

  it('Endemic Plague: sacrificing a creature under Rest in Peace (exiled instead of graveyard) still destroys all creatures sharing a creature type', () => {
    const g = familyTable(cards)
    g.put(2, 'Rest in Peace', 'rip')
    g.put(1, 'Raging Goblin', 'my-gob')
    g.put(2, 'Goblin Piker', 'opp-gob')
    g.put(2, 'Grizzly Bears', 'opp-bear')

    g.run('Endemic Plague', {}, { costs: { payments: [{ cardIds: ['my-gob'] }] } })

    expect(g.zone(1, 'exileCards')).toContain('my-gob')
    expect(g.find('opp-gob')).toBeFalsy()
    expect(g.find('opp-bear')).toBeTruthy()
  })

  it('Sanguine Praetor: sacrificing a creature token (MV 0) destroys all MV 0 creatures and spares MV > 0 creatures', () => {
    const g = familyTable(cards)
    const praetor = g.put(1, 'Sanguine Praetor', 'sp')
    const tok = makeToken(1, 'tok-0', 'Goblin', 'Token Creature — Goblin', '1', '1', ['R'])
    g.seats[0].battlefieldCards.push(tok)
    g.put(2, 'Ornithopter', 'opp-mv0')
    g.put(2, 'Grizzly Bears', 'opp-mv2')

    g.act(praetor.id, { index: 0, costPayments: [{ kind: 'sacrifice', cardIds: ['tok-0'] }] })

    expect(g.find('opp-mv0')).toBeFalsy()
    expect(g.find('opp-mv2')).toBeTruthy()
  })

  it('Sanguine Praetor: sacrificing a creature under Rest in Peace still destroys all creatures with matching mana value', () => {
    const g = familyTable(cards)
    g.put(2, 'Rest in Peace', 'rip')
    const praetor = g.put(1, 'Sanguine Praetor', 'sp')
    g.put(1, 'Grizzly Bears', 'my-mv2')
    g.put(2, 'Runeclaw Bear', 'opp-mv2')
    g.put(2, 'Hill Giant', 'opp-mv4')

    g.act(praetor.id, { index: 0, costPayments: [{ kind: 'sacrifice', cardIds: ['my-mv2'] }] })

    expect(g.zone(1, 'exileCards')).toContain('my-mv2')
    expect(g.find('opp-mv2')).toBeFalsy()
    expect(g.find('opp-mv4')).toBeTruthy()
  })

  it('Soul Exchange: exiling a 0/1 Thrull token returns target graveyard creature with a +2/+2 counter', () => {
    const g = familyTable(cards)
    const thrullTok = makeToken(1, 'thrull-tok', 'Thrull', 'Token Creature — Thrull', '0', '1', ['B'])
    g.seats[0].battlefieldCards.push(thrullTok)
    const gyBear = makeCard('Grizzly Bears', 'gy-bear', 1)
    g.seats[0].graveyardCards.push(gyBear)
    g.seats[0].graveyardCount = g.seats[0].graveyardCards.length

    g.run('Soul Exchange', { targetCardId: 'gy-bear' }, { costs: { payments: [{ cardIds: ['thrull-tok'] }] } })

    const returned = g.find('gy-bear')
    expect(returned).toBeTruthy()
    expect(getCounterAmount(returned, '+2/+2')).toBe(1)
  })

  it('Endemic Plague: sacrificing under Maskwood Nexus or sacrificing a Changeling preserves CR 608.2h LKI creature types', () => {
    const g1 = familyTable(cards)
    g1.put(1, 'Maskwood Nexus', 'nexus')
    g1.put(1, 'Grizzly Bears', 'my-bear')
    g1.put(2, 'Goblin Piker', 'opp-gob')
    g1.run('Endemic Plague', {}, { costs: { payments: [{ cardIds: ['my-bear'] }] } })
    expect(g1.find('opp-gob')).toBeFalsy()

    const g2 = familyTable(cards)
    g2.put(1, 'Changeling Outcast', 'my-ch')
    g2.put(2, 'Goblin Piker', 'opp-gob-2')
    g2.run('Endemic Plague', {}, { costs: { payments: [{ cardIds: ['my-ch'] }] } })
    expect(g2.find('opp-gob-2')).toBeFalsy()
  })

  it('Soul Exchange: exiling under Maskwood Nexus, Changeling, or a stolen opponent-owned Thrull puts a +2/+2 counter', () => {
    const g1 = familyTable(cards)
    g1.put(1, 'Maskwood Nexus', 'nexus')
    g1.put(1, 'Grizzly Bears', 'my-bear')
    const gy1 = makeCard('Hill Giant', 'gy-1', 1)
    g1.seats[0].graveyardCards.push(gy1)
    g1.seats[0].graveyardCount = 1
    g1.run('Soul Exchange', { targetCardId: 'gy-1' }, { costs: { payments: [{ cardIds: ['my-bear'] }] } })
    expect(getCounterAmount(g1.find('gy-1'), '+2/+2')).toBe(1)

    const g2 = familyTable(cards)
    const stolenThrull = makeCard('Basal Thrull', 'stolen-thrull', 2)
    g2.seats[0].battlefieldCards.push(stolenThrull)
    const gy2 = makeCard('Hill Giant', 'gy-2', 1)
    g2.seats[0].graveyardCards.push(gy2)
    g2.seats[0].graveyardCount = 1
    g2.run('Soul Exchange', { targetCardId: 'gy-2' }, { costs: { payments: [{ cardIds: ['stolen-thrull'] }] } })
    expect(g2.zone(2, 'exileCards')).toContain('stolen-thrull')
    expect(getCounterAmount(g2.find('gy-2'), '+2/+2')).toBe(1)
  })

  it('Sanguine Praetor: sacrificing a MV 0 creature destroys face-down Morph creatures (MV 0 per CR 708.2)', () => {
    const g = familyTable(cards)
    const praetor = g.put(1, 'Sanguine Praetor', 'sp')
    const tok = makeToken(1, 'tok-0', 'Goblin', 'Token Creature — Goblin', '1', '1', ['R'])
    g.seats[0].battlefieldCards.push(tok)
    const morph = g.put(2, 'Hill Giant', 'opp-morph')
    Object.assign(morph, { isFlipped: true, isMorphedFaceDown: true })
    g.put(2, 'Grizzly Bears', 'opp-mv2')

    g.act(praetor.id, { index: 0, costPayments: [{ kind: 'sacrifice', cardIds: ['tok-0'] }] })

    expect(g.find('opp-morph')).toBeFalsy()
    expect(g.find('opp-mv2')).toBeTruthy()
  })
})

describe('PR #420 Round 3 — Sub-item 2: Top-of-library order (mainDeck.at(-1) top vs mainDeck[0] bottom)', () => {
  it('Herald of Amity exiles the top 8 cards (mainDeck.at(-1) side), not the bottom 8 (mainDeck[0] side)', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    // Clear deck and set explicit bottom (0..7) vs top (8..15)
    g.seats[0].mainDeck = [
      // Bottom 8 (index 0..7): all Mountains (no Aura)
      ...Array.from({ length: 8 }, (_, i) => makeCard('Mountain', `bot-${i}`, 1)),
      // Top 8 (index 8..15): 7 Plains + Pacifism on top
      ...Array.from({ length: 7 }, (_, i) => makeCard('Plains', `top-p-${i}`, 1)),
      makeCard('Pacifism', 'top-aura', 1),
    ]
    g.seats[0].deckCount = g.seats[0].mainDeck.length

    // Cast Herald of Amity and resolve up to the free Aura offerCast prompt
    const castRes = g.cast('Herald of Amity')
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    // Resolve Herald of Amity spell (enters battlefield, queues ETB)
    g.resolve()
    // Resolve ETB trigger: exiles top 8 and pauses on offerCast for top-aura
    g.resolve()

    expect(g.zone(1, 'exileCards')).toContain('top-aura')
    for (let i = 0; i < 7; i += 1) {
      expect(g.zone(1, 'exileCards')).toContain(`top-p-${i}`)
    }
    for (let i = 0; i < 8; i += 1) {
      expect(g.zone(1, 'exileCards')).not.toContain(`bot-${i}`)
      expect(g.zone(1, 'mainDeck')).toContain(`bot-${i}`)
    }
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    // Decline the free cast and drain; all 8 exiled cards return to library bottom
    g.drain(['decline'])
    expect(g.zone(1, 'exileCards')).toHaveLength(0)
    expect(g.zone(1, 'mainDeck')).toHaveLength(16)
  })

  it('Strago and Relm exiles from top (mainDeck.at(-1)) until instant/sorcery/creature, leaving bottom (mainDeck[0]) untouched', () => {
    const g = familyTable(cards)
    const sr = g.put(1, 'Strago and Relm', 'sr')
    sr.summoningSick = false
    // Bottom = Grizzly Bears, middle = Opt, top = Island
    g.seats[1].mainDeck = [
      makeCard('Grizzly Bears', 'bot-bear', 2),
      makeCard('Opt', 'top-opt', 2),
      makeCard('Island', 'top-island', 2),
    ]
    g.seats[1].deckCount = g.seats[1].mainDeck.length

    g.act(sr.id, { index: 0, targetSeatId: 2 }, ['decline'])

    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['top-island', 'top-opt']))
    expect(g.zone(2, 'exileCards')).not.toContain('bot-bear')
    expect(g.zone(2, 'mainDeck')).toContain('bot-bear')
  })

  it('Oona, Queen of the Fae exiles the top X cards (mainDeck.at(-1)), not the bottom X (mainDeck[0])', () => {
    const g = familyTable(cards)
    const oona = g.put(1, 'Oona, Queen of the Fae', 'oona')
    // Bottom = 2 Mountains (non-blue), Top = 2 blue spells (Opt, Counterspell)
    g.seats[1].mainDeck = [
      makeCard('Mountain', 'bot-m1', 2),
      makeCard('Mountain', 'bot-m2', 2),
      makeCard('Opt', 'top-opt', 2),
      makeCard('Counterspell', 'top-cs', 2),
    ]
    g.seats[1].deckCount = g.seats[1].mainDeck.length

    g.act(oona.id, { index: 0, xValue: 2, targetSeatId: 2, hybrid: ['blue'] }, ['U'])

    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['top-opt', 'top-cs']))
    expect(g.zone(2, 'exileCards')).not.toContain('bot-m1')
    expect(g.zone(2, 'exileCards')).not.toContain('bot-m2')
    expect(g.zone(2, 'mainDeck')).toEqual(expect.arrayContaining(['bot-m1', 'bot-m2']))
    expect(g.tokens(1, 'Faerie Rogue')).toHaveLength(2)
  })

  it('Oblivion Sower exiles the top 4 cards (mainDeck.at(-1)), not the bottom 4 (mainDeck[0])', () => {
    const g = familyTable(cards)
    // Bottom 4 = Mountains, Top 4 = Forest + 3 Shocks
    g.seats[1].mainDeck = [
      makeCard('Mountain', 'bot-m0', 2),
      makeCard('Mountain', 'bot-m1', 2),
      makeCard('Mountain', 'bot-m2', 2),
      makeCard('Mountain', 'bot-m3', 2),
      makeCard('Shock', 'top-s0', 2),
      makeCard('Shock', 'top-s1', 2),
      makeCard('Shock', 'top-s2', 2),
      makeCard('Forest', 'top-forest', 2),
    ]
    g.seats[1].deckCount = g.seats[1].mainDeck.length

    g.run('Oblivion Sower', {}, {}, ['2', ['top-forest']])

    expect(g.find('top-forest')).toBeTruthy()
    expect(g.seatOf('top-forest')).toBe(1)
    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['top-s0', 'top-s1', 'top-s2']))
    for (let i = 0; i < 4; i += 1) {
      expect(g.zone(2, 'mainDeck')).toContain(`bot-m${i}`)
      expect(g.zone(2, 'exileCards')).not.toContain(`bot-m${i}`)
    }
  })
})
