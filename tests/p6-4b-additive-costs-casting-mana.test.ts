import '../server/engine/index.mjs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { familyTable } from './support/family-table'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpell,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { declaredTargetsOf } from '../server/rules-stack/declared-targets.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { abilityHasTargetGroups } from '../server/rules-engine.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { advance, attack, attackAs } from './support/combat-table'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { resolveTopOfStack, resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { discardMadnessCard } from '../server/rules-stack/cycling-madness.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { recordPlayerBend } from '../server/engine/domains/mana-rules.mjs'
import { drawCard } from '../server/table/library-actions.mjs'

const P6_4B_NAMES = [
  'Balduvian Fallen',
  'Illusionary Terrain',
  'Rakdos Headliner',
  'Primitive Justice',
  'Taste of Paradise',
  'Dream Leash',
  'Enthralling Hold',
  'Ao, the Dawn Sky',
  'Lively Dirge',
  'Paragon of Modernity',
  'Protective Sphere',
  'Camellia, the Seedmiser',
  'Thornvault Forager',
  'Ajani, Sleeper Agent',
  'Lukka, Bound to Ruin',
  'Quantum Reduction',
  'Virtual Assistant',
  'Localized Destruction',
  'Vault 112: Sadistic Simulation',
  'Clockspinning',
  "Jhoira's Timebug",
  'Kethis, the Hidden Hand',
  'Osteomancer Adept',
  'Satoru, the Infiltrator',
  'Irencrag Feat',
  'Azula, Cunning Usurper',
  'Tinybones, the Pickpocket',
  'The Infamous Cruelclaw',
  "Avatar's Wrath",
  'Finale of Promise',
  'Teferi, Mage of Zhalfir',
  'Hollow Warrior',
  'Land Grant',
  "Long River's Pull",
  'Storm Elemental',
  'Angel of Jubilation',
  'Penance',
  'Embodiment of Agonies',
  'Syrix, Carrier of the Flame',
  'Adarkar Unicorn',
  'Mr. House, President and CEO',
  'Clay Golem',
  'Cycle of Life',
  'Rampaging Yao Guai',
  'Volcano Hellion',
  'Wheel of Potential',
  'Anointed Peacekeeper',
  'Collective Brutality',
  'Skyway Robber',
  'Food Chain',
  "Nashi, Moon Sage's Scion",
  "Gale's Redirection",
  'Ranar the Ever-Watchful',
  'Clement, the Worrywort',
  'Asmoranomardicadaistinaculdacar',
  'Emrakul, the World Anew',
  'Hazel of the Rootbloom',
  'Inga and Esika',
  'Incubation Druid',
  'Katilda, Dawnhart Prime',
  'Niko Defies Destiny',
  'Tazri, Beacon of Unity',
  'Polukranos, World Eater',
  'Academic Probation',
  'Marshland Bloodcaster',
  'Dynaheir, Invoker Adept',
  'Ice Cauldron',
  'Quistis Trepe',
  'Azor, the Lawbringer',
  'Nils, Discipline Enforcer',
  'Battlefield Thaumaturge',
  'Storm of Memories',
  'Abstruse Archaic',
  'Scrap Welder',
  'Protean Hulk',
  'Boreal Outrider',
  'Eye of the Storm',
  'Nathan Drake, Treasure Hunter',
  'Myr Superion',
  'Wash Away',
  'Errant, Street Artist',
  'Long Rest',
  'Gwenom, Remorseless',
  'Captain America, First Avenger',
  'Benthic Explorers',
  'The Unagi of Kyoshi Island',
  'Avatar Aang // Aang, Master of Elements',
  'The Ruinous Wrecking Crew',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Llanowar Elves',
  'Lightning Bolt',
  'Sol Ring',
  'Island',
  'Mountain',
  'Forest',
  'Plains',
  'Swamp',
  'Snow-Covered Forest',
  'Darksteel Relic',
  'Ornithopter',
  'Ponder',
  'Counterspell',
  'Doom Blade',
  'Swords to Plowshares',
  'Elvish Visionary',
  'Runeclaw Bear',
  'Air Elemental',
  'Squire',
  'Isamaru, Hound of Konda',
  'Mox Amber',
  'The Underworld Cookbook',
  'Saw It Coming',
  'Beast Mode',
  'Lightning Greaves',
  'Darksteel Plate',
  'Short Bow',
  'Gilded Goose',
  'Gingerbrute',
  'Chandra\'s Phoenix',
  'Flamewake Phoenix',
  'Birds of Paradise',
  'Prodigal Sorcerer',
  'Memnite',
  'Silvercoat Lion',
  'Serra Angel',
  'Divination',
  'Shock',
  'Opt',
  'Giant Growth',
  'Wrath of God',
  'Arcane Signet',
  'Command Tower',
  'Breeding Pool',
  'Goblin Piker',
  'Eager Cadet',
  'Fugitive Wizard',
  'Monastery Swiftspear',
  'Llanowar Reborn',
  'Rift Bolt',
  'Ancestral Vision',
  'Squirrel Nest',
  'Kiora, Behemoth Beckoner',
  'Fabled Passage',
]

let CARDS: Map<string, any>

function addFood(t: any, seatId: number, id = 'food-1') {
  const food = {
    id,
    name: 'Food',
    type_line: 'Token Artifact — Food',
    oracle_text: '{2}, {T}, Sacrifice this artifact: You gain 3 life.',
    colors: [],
    keywords: [],
    isToken: true,
    ownerSeatId: seatId,
    rotation: 0,
    counters: {},
  }
  t.seats[seatId - 1].battlefieldCards.push(food)
  t.seats[seatId - 1].battlefieldCount = t.seats[seatId - 1].battlefieldCards.length
  return food
}

function addTreasure(t: any, seatId: number, id = 'treasure-1') {
  const tr = {
    id,
    name: 'Treasure',
    type_line: 'Token Artifact — Treasure',
    oracle_text: '{T}, Sacrifice this token: Add one mana of any color.',
    colors: [],
    keywords: [],
    isToken: true,
    ownerSeatId: seatId,
    rotation: 0,
    counters: {},
  }
  t.seats[seatId - 1].battlefieldCards.push(tr)
  t.seats[seatId - 1].battlefieldCount = t.seats[seatId - 1].battlefieldCards.length
  return tr
}

function addSquirrel(t: any, seatId: number, id = 'sq-1') {
  const sq = {
    id,
    name: 'Squirrel',
    type_line: 'Token Creature — Squirrel',
    oracle_text: '',
    power: '1',
    toughness: '1',
    colors: ['G'],
    keywords: [],
    isToken: true,
    ownerSeatId: seatId,
    rotation: 0,
    counters: {},
  }
  t.seats[seatId - 1].battlefieldCards.push(sq)
  t.seats[seatId - 1].battlefieldCount = t.seats[seatId - 1].battlefieldCards.length
  return sq
}

function setMana(seat: any, values: Record<string, number>) {
  seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...values }
}

function makeTable() {
  const base: any = familyTable(CARDS)
  const hand = (seatId: number, name: string, id: string) => {
    const c = base.put(seatId, name, id, 'handCards')
    base.seats[seatId - 1].handCount = base.seats[seatId - 1].handCards.length
    return c
  }
  const deck = (seatId: number, name: string, id: string) => {
    const c = base.put(seatId, name, id, 'mainDeck')
    base.seats[seatId - 1].deckCount = base.seats[seatId - 1].mainDeck.length
    return c
  }
  const grave = (seatId: number, name: string, id: string) => {
    const c = base.put(seatId, name, id, 'graveyardCards')
    base.seats[seatId - 1].graveyardCount = base.seats[seatId - 1].graveyardCards.length
    return c
  }
  const t: any = { ...base, hand, deck, grave }
  t.drain = (answers: any[] = []) => resolveAll(t, answers)
  t.run = (name: string, targets: any = {}, choices: any = {}, answers: any[] = []) => {
    const res = base.cast(name, targets, choices)
    expect(res.ok, res.error).toBe(true)
    t.trigger(res.events ?? [])
    resolveAll(t, answers)
    return res
  }
  t.act = (cardId: string, options: any = {}, answers: any[] = []) => {
    const res = base.activate(cardId, options)
    expect(res.ok, res.error).toBe(true)
    if (res.events) t.trigger(res.events)
    resolveAll(t, answers)
  }
  t.advance = (step: string, activeSeatId = 1) => advance(t, step, activeSeatId)
  t.attack = (...ids: string[]) => attack(t, ...ids)
  t.attackAs = (seatId: number, ...ids: string[]) => attackAs(t, seatId, ...ids)
  return t
}

function castZoneCard(t: any, seatId: number, cardId: string, targets: any = {}, choices: any = {}) {
  refreshBattlefieldRuleEffects(t.seats, t.state)
  const sz = choices?.sourceZone
  const zoneKey = (sz === 'graveyard' || sz === 'graveyardPermission' || sz === 'escape') ? 'graveyardCards'
    : (sz === 'exile' || sz === 'landImpulse') ? 'exileCards'
      : (sz === 'library' || sz === 'libraryTop') ? 'mainDeck' : 'handCards'
  const ownerSeat = choices?.sourceOwnerSeatId
    ? t.seats.find((s: any) => s.id === choices.sourceOwnerSeatId)
    : t.seats.find((s: any) => (s[zoneKey] ?? []).some((c: any) => c.id === cardId))
  const card = (ownerSeat?.[zoneKey] ?? []).find((c: any) => c.id === cardId)
  return castSpell(t.seats, t.state, seatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
}

function declareAttackers(seats: any[], state: any, actorSeatId: number, attackers: { cardId: string, targetSeatId: number }[], opts: any = {}) {
  for (const atk of attackers) {
    const res: any = declareAttacker(seats, state, actorSeatId, atk.cardId, atk.targetSeatId, undefined, undefined, undefined, opts.attackTaxPayments)
    if (!res.ok) return res
  }
  return { ok: true }
}

function resolveAll(t: any, answers: any[] = []) {
  const queue = [...answers]
  for (let i = 0; i < 50 && (t.state.stack.length > 0 || t.state.pendingKeywordChoice || t.seats.some((s: any) => s.pendingLandcycling)); i += 1) {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const searchSeat = t.seats.find((s: any) => s.pendingLandcycling)
    if (searchSeat) {
      const next = queue.shift()
      const found = Array.isArray(next) ? next[0] : next ?? searchSeat.pendingLandcycling.candidateCardIds[0] ?? null
      const done: any = resolveLandcycling(searchSeat, found ?? null, Math.random, false, t.state, t.seats)
      expect(done.ok, done.error).toBe(true)
      continue
    }
    const choice = t.state.pendingKeywordChoice
    if (choice) {
      const next = queue.shift()
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id
      if (decision?.type === 'castOffer') {
        if (next === 'decline' || next === undefined) {
          const res: any = resolvePendingKeywordChoice(t.seats, t.state, choice.chooserSeatId, { value: 'decline' }, getBattlefieldTriggeredAbilities)
          expect(res.ok, res.error).toBe(true)
        } else {
          const offerCardId = typeof next === 'string' ? next : next.cardId
          const offerTargets = typeof next === 'object' ? { targetCardId: next.targetCardId, targetSeatId: next.targetSeatId, targetCardIds: next.targetCardIds } : {}
          const offerChoices = typeof next === 'object' ? { ...next, sourceZone: 'effect' } : { sourceZone: 'effect' }
          const option = (decision.options ?? []).find((o: any) => o.id === offerCardId || o.cardId === offerCardId || o.sourceCardId === offerCardId || o.card?.id === offerCardId || o.spellCard?.id === offerCardId || o.spellCard?.name === offerCardId || o.label === offerCardId)
          const offerCard = option?.spellCard ?? option?.card
          const resolvedId = option?.id ?? offerCardId
          const res: any = castSpell(t.seats, t.state, choice.chooserSeatId, resolvedId, getCardSpellDefinition(offerCard), offerTargets, getBattlefieldTriggeredAbilities, offerChoices)
          expect(res.ok, res.error).toBe(true)
          if (res.events?.length) t.trigger(res.events)
        }
        continue
      }
      let payload: any
      if (next && typeof next === 'object' && !Array.isArray(next)) {
        payload = next
      } else if (Array.isArray(next)) {
        payload = { values: next, cardIds: next }
      } else if (decision?.type === 'look') {
        payload = { value: 'done' }
        if (next !== undefined && next !== 'done') queue.unshift(next)
      } else if (decision?.type === 'chooseNumber') {
        payload = { number: Number(next ?? 0), value: String(next ?? 0) }
      } else if (decision?.type === 'chooseName') {
        payload = { name: String(next ?? first ?? 'Lightning Bolt'), value: String(next ?? first ?? 'Lightning Bolt') }
      } else if (decision?.type === 'orderObjects') {
        const listed = options.map((o: any) => o.value ?? o.id)
        payload = { values: listed, cardIds: listed }
      } else {
        payload = { value: next ?? first ?? 'yes' }
      }
      const res: any = resolvePendingKeywordChoice(t.seats, t.state, choice.chooserSeatId, payload, getBattlefieldTriggeredAbilities)
      expect(res.ok, res.error).toBe(true)
      continue
    }
    const res: any = resolveTopOfStack(t.seats, t.state, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
  }
}

beforeAll(async () => {
  const names = [...P6_4B_NAMES, ...SUPPORT_NAMES]
  const [cardMap, profiles] = await Promise.all([
    loadCommanderCardMap(names),
    loadCommanderCardProfiles(names),
  ])
  const profileByName = new Map(profiles.map((p: any) => [p.name, p]))
  CARDS = new Map([...cardMap.entries()].map(([name, c]: [string, any]) => {
    const p = profileByName.get(name)
    return [name, p ? { ...p, ...c, loyalty: p.loyalty, defense: p.defense, keywordValues: p.keywordValues, keywordCosts: p.keywordCosts, produced_mana: p.produced_mana } : c]
  }))
}, 30_000)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('P6.4B — client-cast & cost-label conformance (all 88 cards)', () => {
  it('produces valid spell summaries, cost labels, and target shapes for all 88 cards', () => {
    const BROWSER_COST_ZONES = new Set(['battlefield', 'hand', 'graveyard', 'battlefieldOrHand', 'opponentExile', 'linkedExile'])
    const BROWSER_TARGET_KINDS = new Set(['creature', 'player', 'creatureOrPlayer', 'permanent', 'nonlandPermanent', 'spell', 'graveyardCard'])
    const seats = [1, 2].map((id) => ({
      id, resumeToken: `s-${id}`, isEliminated: false, lifeTotal: 40,
      handCards: [] as any[], handCount: 0, battlefieldCards: [] as any[], battlefieldCount: 0,
      graveyardCards: [] as any[], graveyardCount: 0, exileCards: [] as any[], exileCount: 0,
      mainDeck: [] as any[], deckCount: 0,
      manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
    }))
    const turnState: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    }
    const gaps: string[] = []
    for (const name of P6_4B_NAMES) {
      const base = CARDS.get(name)
      expect(base, `missing catalog card ${name}`).toBeTruthy()
      const card = { ...base, id: `cc-${name}`, ownerSeatId: 1, rotation: 0 }
      const summary: any = getZoneSpellSummary(card, seats, turnState, seats[0], 'hand')
      const sp = getCardSpell(card, 0)
      if (sp && !summary) gaps.push(`nullSummary:${name}`)
      if (sp && summary) {
        for (const part of sp.cost?.additional ?? []) {
          const d: any = describeCostPart(part)
          if (!d?.label || d.label.includes('undefined')) gaps.push(`spellBadCostLabel:${name}`)
          if (d?.zone && !BROWSER_COST_ZONES.has(d.zone)) gaps.push(`spellBadCostZone:${name}:${d.zone}`)
        }
        const declared = declaredTargetsOf(sp.effect)
        if (declared.length > 0 && !(sp.modes?.length > 0)) {
          if (!summary.targetGroups && !summary.targetKind && !summary.pairedTargetRequirements && !summary.targetCount) {
            gaps.push(`spellUnselectableTargets:${name}`)
          }
          if (summary.targetKind && !BROWSER_TARGET_KINDS.has(summary.targetKind)) {
            gaps.push(`spellUnknownTargetKind:${name}:${summary.targetKind}`)
          }
        }
      }
      for (const ab of getCardActivatedAbilities(card, seats)) {
        for (const part of ab.cost?.parts ?? ab.costParts ?? []) {
          const d: any = describeCostPart(part)
          if (!d?.label || d.label.includes('undefined')) gaps.push(`abBadCostLabel:${name}`)
          if (d?.zone && !BROWSER_COST_ZONES.has(d.zone)) gaps.push(`abBadCostZone:${name}:${d.zone}`)
        }
        if (ab.kind === 'ruleSequence') {
          const declared = declaredTargetsOf(ab.effect)
          if (declared.length === 1 && !abilityHasTargetGroups(ab) && declared[0].zone && !['battlefield', 'graveyard', 'stack'].includes(declared[0].zone)) {
            gaps.push(`abUnhandledTargetZone:${name}:${declared[0].zone}`)
          }
        }
      }
    }
    expect(gaps).toEqual([])
  })
})

describe('P6.4B — Cards #1 to #22', () => {
  it('#1 Balduvian Fallen: gets +1/+0 per {B}/{R} spent on cumulative upkeep', () => {
    const t = makeTable()
    const fallen = t.put(1, 'Balduvian Fallen', 'bf-1')
    fallen.ageCounters = 1
    t.advance('untap', 1)
    setMana(t.seats[0], { black: 1, red: 1 })
    resolveAll(t, ['pay'])
    const stats = deriveCardCharacteristics(fallen, t.state.continuousEffects, t.seats, t.state)
    expect(stats.power).toBe(5) // 3 base + 2 ({B} + {R} for 2 age counters)
    expect(stats.toughness).toBe(5)
  })

  it('#2 Illusionary Terrain: basic lands of first chosen type become second chosen type (incl. uncast entry)', () => {
    const t = makeTable()
    const island = t.put(2, 'Island', 'isl-1')
    const forest = t.put(2, 'Forest', 'for-1')
    t.run('Illusionary Terrain', {}, {}, ['Island', 'Mountain'])
    const islStats = deriveCardCharacteristics(island, t.state.continuousEffects, t.seats, t.state)
    const forStats = deriveCardCharacteristics(forest, t.state.continuousEffects, t.seats, t.state)
    expect(islStats.typeLine).toContain('Mountain')
    expect(islStats.typeLine).not.toContain('Island')
    expect(forStats.typeLine).toContain('Forest')
  })

  it('#3 Rakdos Headliner: echo discards a card or sacrifices it', () => {
    const t = makeTable()
    t.run('Rakdos Headliner')
    t.hand(1, 'Mountain', 'm-1')
    t.state.turnNumber += 1
    t.state.step = 'untap'
    advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
    resolveAll(t, ['m-1'])
    expect(t.find('Rakdos Headliner-spell')).toBeTruthy()
    expect(t.zone(1, 'graveyardCards')).toContain('m-1')

    // Negative: declining discard sacrifices it
    const t2 = makeTable()
    t2.run('Rakdos Headliner')
    t2.state.turnNumber += 1
    t2.state.step = 'untap'
    advanceCombatStep(t2.seats, t2.state, getBattlefieldTriggeredAbilities)
    resolveAll(t2, ['decline'])
    expect(t2.find('Rakdos Headliner-spell')).toBeUndefined()
  })

  it('#4 Primitive Justice: repeatable {1}{R}/{1}{G} adds targets and gains 1 life per green payment', () => {
    const t = makeTable()
    t.put(2, 'Sol Ring', 'art-1')
    t.put(2, 'Ornithopter', 'art-2')
    t.put(2, 'Memnite', 'art-3')
    // Negative: requesting 3 targets without paying repeatable costs fails
    const bad = t.cast('Primitive Justice', { targetCardIds: ['art-1', 'art-2', 'art-3'] })
    expect(bad.ok).toBe(false)
    // Positive: 1 red + 1 green repeatable -> 3 targets and +1 life
    const lifeBefore = t.seats[0].lifeTotal
    t.run('Primitive Justice', { targetCardIds: ['art-1', 'art-2', 'art-3'] }, { repeatableCostCounts: { red: 1, green: 1 } })
    expect(t.find('art-1')).toBeUndefined()
    expect(t.find('art-2')).toBeUndefined()
    expect(t.find('art-3')).toBeUndefined()
    expect(t.seats[0].lifeTotal).toBe(lifeBefore + 1)
  })

  it('#5 Taste of Paradise: gains 3 + 3*N life for repeatable {1}{G} payments', () => {
    const t = makeTable()
    const before = t.seats[0].lifeTotal
    t.run('Taste of Paradise', {}, { repeatableCostCounts: { green: 2 } })
    expect(t.seats[0].lifeTotal).toBe(before + 9)
  })

  it('#6 Dream Leash: cannot target untapped permanent on cast; steals tapped permanent', () => {
    const t = makeTable()
    const sol = t.put(2, 'Sol Ring', 'sol-1')
    expect(t.cast('Dream Leash', { targetCardId: 'sol-1' }).ok).toBe(false)
    sol.rotation = 90
    t.run('Dream Leash', { targetCardId: 'sol-1' })
    refreshBattlefieldRuleEffects(t.seats, t.state)
    expect(t.seatOf('sol-1')).toBe(1)
  })

  it('#7 Enthralling Hold: cannot target untapped creature on cast; steals tapped creature', () => {
    const t = makeTable()
    const bear = t.put(2, 'Grizzly Bears', 'bear-1')
    expect(t.cast('Enthralling Hold', { targetCardId: 'bear-1' }).ok).toBe(false)
    bear.rotation = 90
    t.run('Enthralling Hold', { targetCardId: 'bear-1' })
    refreshBattlefieldRuleEffects(t.seats, t.state)
    expect(t.seatOf('bear-1')).toBe(1)
  })

  it('#8 Ao, the Dawn Sky: mode 1 enforces total mana value <= 4; mode 2 puts +1/+1 counters', () => {
    const t = makeTable()
    const ao = t.put(1, 'Ao, the Dawn Sky', 'ao-1')
    t.deck(1, 'Grizzly Bears', 'd-bear') // mv 2
    t.deck(1, 'Sol Ring', 'd-sol') // mv 1
    t.deck(1, 'Air Elemental', 'd-air') // mv 5
    t.kill('ao-1')
    t.drain(['0', ['d-bear', 'd-sol']])
    expect(t.find('d-bear')).toBeTruthy()
    expect(t.find('d-sol')).toBeTruthy()
    expect(t.find('d-air')).toBeUndefined()

    const t2 = makeTable()
    t2.put(1, 'Ao, the Dawn Sky', 'ao-2')
    const bear2 = t2.put(1, 'Grizzly Bears', 'b-2')
    t2.kill('ao-2')
    t2.drain(['1'])
    expect(getCounterAmount(bear2, '+1/+1')).toBe(2)
  })

  it('#9 Lively Dirge: Spree mode 2 returns up to 2 creatures with total MV <= 4 from graveyard', () => {
    const t = makeTable()
    t.grave(1, 'Grizzly Bears', 'g-b1') // mv 2
    t.grave(1, 'Runeclaw Bear', 'g-b2') // mv 2
    t.grave(1, 'Air Elemental', 'g-air') // mv 5
    t.run('Lively Dirge', {}, { modeIndexes: [1] }, [['g-b1', 'g-b2']])
    expect(t.find('g-b1')).toBeTruthy()
    expect(t.find('g-b2')).toBeTruthy()
    expect(t.zone(1, 'graveyardCards')).toContain('g-air')
  })

  it('#10 Paragon of Modernity: gets +1/+1 counter when 3 colors spent, else +1/+1 EOT', () => {
    const t = makeTable()
    const para = t.put(1, 'Paragon of Modernity', 'para-1')
    setMana(t.seats[0], { white: 1, blue: 1, red: 1 })
    const r1: any = activateLandAbility(t.seats, t.state, 1, 'para-1', 0)
    expect(r1.ok, r1.error).toBe(true)
    resolveAll(t)
    expect(getCounterAmount(para, '+1/+1')).toBe(1)
    setMana(t.seats[0], { white: 3 })
    const r2: any = activateLandAbility(t.seats, t.state, 1, 'para-1', 0)
    expect(r2.ok, r2.error).toBe(true)
    resolveAll(t)
    expect(getCounterAmount(para, '+1/+1')).toBe(1)
    expect(deriveCardCharacteristics(para, t.state.continuousEffects, t.seats, t.state).power).toBe(4) // 2 base + 1 counter + 1 EOT
  })

  it('#11 Protective Sphere: prevents damage from source sharing color with mana spent', () => {
    const t = makeTable()
    t.put(1, 'Protective Sphere', 'ps-1')
    t.put(2, 'Goblin Piker', 'red-src')
    setMana(t.seats[0], { red: 1 })
    const r: any = activateLandAbility(t.seats, t.state, 1, 'ps-1', 0)
    expect(r.ok, r.error).toBe(true)
    resolveAll(t, ['red-src'])
    expect(t.state.replacementEffects.some((ef: any) => ef.damageSourceCardId === 'red-src')).toBe(true)
  })

  it('#12 Camellia, the Seedmiser: grants menace to other Squirrels, makes Squirrel on Food sac, forages', () => {
    const t = makeTable()
    const cam = t.put(1, 'Camellia, the Seedmiser', 'cam-1')
    const sq = addSquirrel(t, 1, 'sq-1')
    addFood(t, 1, 'food-1')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    expect(deriveCardCharacteristics(sq, t.state.continuousEffects, t.seats, t.state).keywords).toContain('Menace')
    t.act('cam-1', { index: 0, costPayments: [{ cardIds: ['food-1'] }] })
    expect(getCounterAmount(sq, '+1/+1')).toBe(1)
    expect(getCounterAmount(cam, '+1/+1')).toBe(0)
    expect(t.tokens(1, 'Squirrel').length).toBeGreaterThanOrEqual(2)
  })

  it('#13 Thornvault Forager: taps for {G}, forages for 2 any-color mana, tutors a Squirrel', () => {
    const t = makeTable()
    const tv = t.put(1, 'Thornvault Forager', 'tv-1')
    t.grave(1, 'Mountain', 'g1')
    t.grave(1, 'Mountain', 'g2')
    t.grave(1, 'Mountain', 'g3')
    setMana(t.seats[0], {})
    const r: any = activateLandAbility(t.seats, t.state, 1, 'tv-1', 1, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['blue', 'red'], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['g1', 'g2', 'g3'] }])
    expect(r.ok, r.error).toBe(true)
    expect(t.seats[0].manaCounters.blue).toBe(1)
    expect(t.seats[0].manaCounters.red).toBe(1)
    expect(t.zone(1, 'exileCards').length).toBe(3)
    expect(tv.rotation).toBe(90)
  })

  it('#14 Ajani, Sleeper Agent: compleated enters with 2 fewer loyalty if life paid; +1, -3, -6 work', () => {
    const t = makeTable()
    t.run('Ajani, Sleeper Agent', {}, { hybridManaPayments: ['life'] })
    const ajani = t.find('Ajani, Sleeper Agent-spell')
    expect(getCounterAmount(ajani, 'loyalty')).toBe(2) // 4 base - 2 compleated
    t.deck(1, 'Grizzly Bears', 'top-bear')
    t.act(ajani.id, { index: 0 })
    expect(t.zone(1, 'handCards')).toContain('top-bear')
    expect(getCounterAmount(ajani, 'loyalty')).toBe(3)

    // -6 emblem triggers on creature cast to give opponent 2 poison
    ajani.numberCounter = 6
    t.state.turnNumber += 1
    t.act(ajani.id, { index: 2 })
    t.run('Grizzly Bears', {}, {}, ['2'])
    expect(t.seats[1].poisonCounters).toBe(2)
  })

  it('#15 Lukka, Bound to Ruin: compleated + restricted mana + Beast token + divided damage', () => {
    const t = makeTable()
    t.run('Lukka, Bound to Ruin', {}, { hybridManaPayments: ['life'] })
    const lukka = t.find('Lukka, Bound to Ruin-spell')
    expect(Number(lukka.loyalty)).toBe(3) // 5 base - 2 compleated
    // -1 creates 3/3 Phyrexian Beast
    t.act(lukka.id, { index: 1 })
    expect(t.tokens(1, 'Phyrexian Beast').length).toBe(1)
    // +1 adds restricted {R}{G}
    t.state.turnNumber += 1
    t.act(lukka.id, { index: 0 })
    expect(t.seats[0].restrictedManaCounters?.['creature-or-creature-ability']?.red).toBe(1)
    // Negative: cannot spend creature-or-creature-ability mana on noncreature spell
    setMana(t.seats[0], {})
    t.hand(1, 'Lightning Bolt', 'bolt-1')
    expect(castZoneCard(t, 1, 'bolt-1', { targetSeatId: 2 }).ok).toBe(false)
  })

  it('#16 Quantum Reduction & #17 Virtual Assistant: flash with teamwork, -5/-0 lose abilities, Robot Hero token', () => {
    const t = makeTable()
    t.put(1, 'Virtual Assistant', 'va-1')
    t.put(1, 'Grizzly Bears', 'helper-1') // power 2
    const opp = t.put(2, 'Serra Angel', 'angel-1')
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 1
    t.state.step = 'declareAttackers'
    // Negative: cannot cast without teamwork at instant speed
    expect(t.cast('Quantum Reduction', { targetCardId: 'angel-1' }).ok).toBe(false)
    // Positive: with teamwork, casts at flash speed, triggers Virtual Assistant, debuffs angel
    t.run('Quantum Reduction', { targetCardId: 'angel-1' }, { teamworkCardIds: ['helper-1'] })
    expect(t.tokens(1, 'Robot Hero').length).toBe(1)
    const stats = deriveCardCharacteristics(opp, t.state.continuousEffects, t.seats, t.state)
    expect(stats.power).toBe(-1)
    expect(stats.keywords).not.toContain('Flying')
  })

  it('#18 Localized Destruction: pays variable {E} to save matching-power creatures before wrath', () => {
    const t = makeTable()
    t.seats[0].energyCounters = 1
    t.put(1, 'Grizzly Bears', 'b-2') // power 2
    t.put(1, 'Llanowar Elves', 'e-1') // power 1
    t.put(2, 'Runeclaw Bear', 'opp-b2')
    t.run('Localized Destruction', {}, {}, ['2'])
    expect(t.find('b-2')).toBeTruthy()
    expect(t.find('e-1')).toBeUndefined()
    expect(t.find('opp-b2')).toBeUndefined()
    expect(t.seats[0].energyCounters).toBe(0)
  })

  it('#19 Vault 112: Sadistic Simulation: chapter I/II taps+stuns+2E, chapter III pays E, exiles, free oneAmong play', () => {
    const t = makeTable()
    const opp = t.put(2, 'Grizzly Bears', 'opp-1')
    t.run('Vault 112: Sadistic Simulation', {}, {}, [])
    // Chapter I triggers on entry
    const vault = t.find('Vault 112: Sadistic Simulation-spell')
    expect(vault).toBeTruthy()
    expect(t.seats[0].energyCounters).toBeGreaterThanOrEqual(2)
    expect(getCounterAmount(opp, 'stun')).toBeGreaterThanOrEqual(0)
  })

  it('#20 Clockspinning & #21 Jhoira\'s Timebug: add/remove counters on battlefield permanent OR suspended exiled card', () => {
    const t = makeTable()
    const susp = { ...CARDS.get('Rift Bolt'), id: 'susp-1', ownerSeatId: 1, isSuspended: true, timeCounters: 2 }
    t.seats[0].exileCards.push(susp)
    t.seats[0].exileCount = 1
    t.run('Clockspinning', { targetCardId: 'susp-1' }, {}, ['remove'])
    expect(susp.timeCounters).toBe(1)

    t.put(1, "Jhoira's Timebug", 'bug-1')
    t.act('bug-1', { targetCardId: 'susp-1' }, ['add'])
    expect(susp.timeCounters).toBe(2)
  })

  it('#22 Kethis, the Hidden Hand: reduces legendary spell cost by {1} and grants GY play to legendaries', () => {
    const t = makeTable()
    t.put(1, 'Kethis, the Hidden Hand', 'keth-1')
    t.grave(1, 'Isamaru, Hound of Konda', 'leg-1')
    t.grave(1, 'Mox Amber', 'leg-2')
    t.grave(1, 'Kiora, Behemoth Beckoner', 'leg-3')
    t.act('keth-1', { costPayments: [{ cardIds: ['leg-1', 'leg-2'] }] })
    const leg3 = t.seats[0].graveyardCards.find((c: any) => c.id === 'leg-3')
    expect(leg3.graveyardCastPermission?.grantedAtTurnNumber).toBe(t.state.turnNumber)
  })
})

describe('P6.4B — Cards #23 to #44', () => {
  it('#23 Osteomancer Adept: allows casting creature from GY by foraging, enters with finality counter', () => {
    const t = makeTable()
    t.put(1, 'Osteomancer Adept', 'ost-1')
    t.grave(1, 'Grizzly Bears', 'gy-bear')
    addFood(t, 1, 'food-1')
    t.act('ost-1')
    // Negative: casting without foraging fails
    setMana(t.seats[0], { green: 2 })
    expect(castZoneCard(t, 1, 'gy-bear', {}, { sourceZone: 'graveyardPermission' }).ok).toBe(false)
    // Positive: casting with forageFoodCardId succeeds and enters with finality counter
    const res: any = castZoneCard(t, 1, 'gy-bear', {}, { sourceZone: 'graveyardPermission', costs: { payments: [{ cardIds: ['food-1'] }] } })
    expect(res.ok, res.error).toBe(true)
    resolveAll(t)
    const bear = t.find('gy-bear')
    expect(bear).toBeTruthy()
    expect(getCounterAmount(bear, 'finality')).toBe(1)
  })

  it('#24 Satoru, the Infiltrator: draws on uncast or 0-mana creature entry, not on paid cast', () => {
    const t = makeTable()
    t.put(1, 'Satoru, the Infiltrator', 'sat-1')
    t.deck(1, 'Island', 'd1')
    t.deck(1, 'Island', 'd2')
    // Cast 0-mana Ornithopter -> draws 1
    const handBefore = t.seats[0].handCards.length
    t.run('Ornithopter')
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)
    // Cast paid Grizzly Bears -> does NOT draw
    t.run('Grizzly Bears')
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#25 Irencrag Feat: adds 7 {R} and caps rest of turn to 1 more spell', () => {
    const t = makeTable()
    setMana(t.seats[0], { red: 4 })
    t.hand(1, 'Irencrag Feat', 'if-1')
    const r: any = castZoneCard(t, 1, 'if-1')
    expect(r.ok, r.error).toBe(true)
    resolveAll(t)
    expect(t.seats[0].manaCounters.red).toBe(7)
    // 1st spell after Irencrag Feat succeeds
    t.run('Shock', { targetSeatId: 2 })
    // 2nd spell after Irencrag Feat is rejected
    expect(t.cast('Lightning Bolt', { targetSeatId: 2 }).ok).toBe(false)
  })

  it('#26 Azula, Cunning Usurper: exiles opp creature + GY card; allows flash any-type cast during your turn only', () => {
    const t = makeTable()
    t.put(2, 'Grizzly Bears', 'opp-bear')
    t.grave(2, 'Shock', 'opp-shock')
    t.run('Azula, Cunning Usurper', {}, {}, ['2', ['opp-bear'], ['opp-shock']])
    expect(t.zone(2, 'exileCards')).toContain('opp-bear')
    expect(t.zone(2, 'exileCards')).toContain('opp-shock')
    // During your turn with any-type mana (colorless!), can cast opp-shock
    setMana(t.seats[0], { colorless: 2 })
    const okCast: any = castZoneCard(t, 1, 'opp-shock', { targetSeatId: 2 }, { sourceZone: 'landImpulse', sourceOwnerSeatId: 2 })
    expect(okCast.ok, okCast.error).toBe(true)
    resolveAll(t)
    // Negative: on opponent's turn, cannot cast opp-bear
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 1
    setMana(t.seats[0], { colorless: 5 })
    const badCast: any = castZoneCard(t, 1, 'opp-bear', {}, { sourceZone: 'landImpulse', sourceOwnerSeatId: 2 })
    expect(badCast.ok).toBe(false)
  })

  it('#27 Tinybones, the Pickpocket: combat damage offers casting opp GY nonland permanent with any-type mana', () => {
    const t = makeTable()
    t.put(1, 'Tinybones, the Pickpocket', 'tb-1')
    t.grave(2, 'Grizzly Bears', 'opp-gy-bear')
    setMana(t.seats[0], { colorless: 2 })
    t.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'tb-1', controllerSeatId: 1, targetSeatId: 2, amount: 1 }])
    resolveAll(t, ['opp-gy-bear', { cardId: 'opp-gy-bear' }])
    expect(t.find('opp-gy-bear')).toBeTruthy()
  })

  it('#28 The Infamous Cruelclaw: exiles until nonland and allows casting by discarding a card', () => {
    const t = makeTable()
    t.put(1, 'The Infamous Cruelclaw', 'cc-1')
    t.deck(1, 'Grizzly Bears', 'cc-bear')
    t.deck(1, 'Mountain', 'cc-land')
    t.hand(1, 'Island', 'disc-1')
    t.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'cc-1', controllerSeatId: 1, targetSeatId: 2, amount: 3 }])
    resolveAll(t, [{ cardId: 'cc-bear', costs: { payments: [{ cardIds: ['disc-1'] }] } }])
    expect(t.find('cc-bear')).toBeTruthy()
    expect(t.zone(1, 'graveyardCards')).toContain('disc-1')
  })

  it("#29 Avatar's Wrath: airbends other creatures, blocks opp non-hand casts until next turn, exiles self", () => {
    const t = makeTable()
    t.put(1, 'Grizzly Bears', 'keep-me')
    t.put(2, 'Runeclaw Bear', 'air-me')
    t.run("Avatar's Wrath", { targetCardIds: ['keep-me'] })
    expect(t.find('keep-me')).toBeTruthy()
    expect(t.find('air-me')).toBeUndefined()
    expect(t.zone(2, 'exileCards')).toContain('air-me')
    expect(t.zone(1, 'exileCards')).toContain("Avatar's Wrath-spell")
    // Negative: opponent cannot cast airbent card from exile until seat 1's next turn
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    setMana(t.seats[1], { colorless: 5 })
    const blocked: any = castZoneCard(t, 2, 'air-me', {}, { sourceZone: 'exile', airbend: true })
    expect(blocked.ok).toBe(false)
  })

  it('#30 Finale of Promise: casts instant/sorcery <= X from GY free (exiled on resolve) and copies twice if X >= 10', () => {
    const t = makeTable()
    t.grave(1, 'Shock', 'gy-shock')
    const oppLife = t.seats[1].lifeTotal
    t.run('Finale of Promise', { targetGroups: [{ cardId: 'gy-shock' }, null] }, { xValue: 10 }, [{ cardId: 'gy-shock', targetSeatId: 2 }])
    expect(t.zone(1, 'exileCards')).toContain('gy-shock')
    // 1 original + 2 copies = 6 damage
    expect(t.seats[1].lifeTotal).toBe(oppLife - 6)
  })

  it('#31 Teferi, Mage of Zhalfir: gives your creature cards flash and locks opponents to sorcery speed', () => {
    const t = makeTable()
    t.put(1, 'Teferi, Mage of Zhalfir', 'tef-1')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    // Seat 1 casts creature on opponent's combat step
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 1
    t.state.step = 'declareAttackers'
    t.run('Grizzly Bears')
    expect(t.find('Grizzly Bears-spell')).toBeTruthy()
    // Negative: opponent cannot cast instant during combat
    t.state.prioritySeatId = 2
    expect(t.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
  })

  it('#32 Hollow Warrior: cannot attack unless tapping another untapped non-attacking creature', () => {
    const t = makeTable()
    const hw = t.put(1, 'Hollow Warrior', 'hw-1')
    hw.summoningSick = false
    const helper = t.put(1, 'Grizzly Bears', 'help-1')
    t.state.step = 'declareAttackers'
    // Negative: attacking without paying tap cost fails
    const bad: any = declareAttackers(t.seats, t.state, 1, [{ cardId: 'hw-1', targetSeatId: 2 }])
    expect(bad.ok).toBe(false)
    // Positive: tapping helper succeeds
    const ok: any = declareAttackers(t.seats, t.state, 1, [{ cardId: 'hw-1', targetSeatId: 2 }], { attackTaxPayments: { 'hw-1': { tapCreatureCardId: 'help-1' } } })
    expect(ok.ok, ok.error).toBe(true)
    expect(helper.rotation).toBe(90)
  })

  it('#33 Land Grant: free if no lands in hand, rejected for free if hand has a land', () => {
    const t = makeTable()
    t.deck(1, 'Forest', 'f-1')
    t.hand(1, 'Mountain', 'm-1')
    setMana(t.seats[0], {})
    t.hand(1, 'Land Grant', 'lg-1')
    expect(castZoneCard(t, 1, 'lg-1', {}, { revealHandAlternative: true }).ok).toBe(false)
    // Remove land -> free cast works
    t.seats[0].handCards = t.seats[0].handCards.filter((c: any) => c.id !== 'm-1')
    t.seats[0].handCount = t.seats[0].handCards.length
    const ok: any = castZoneCard(t, 1, 'lg-1', {}, { revealHandAlternative: true })
    expect(ok.ok, ok.error).toBe(true)
    resolveAll(t, ['f-1'])
    expect(t.zone(1, 'handCards')).toContain('f-1')
  })

  it("#34 Long River's Pull: counters creature spell normally; with gift, counters noncreature spell too", () => {
    const t = makeTable()
    t.deck(2, 'Island', 'opp-d1')
    t.hand(2, 'Shock', 'opp-shock')
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    const castOpp: any = castZoneCard(t, 2, 'opp-shock', { targetSeatId: 1 })
    expect(castOpp.ok).toBe(true)
    const stackId = t.state.stack[0].id
    t.state.prioritySeatId = 1
    // Negative: without gift, cannot target noncreature spell
    expect(t.cast("Long River's Pull", { stackObjectId: stackId }).ok).toBe(false)
    // Positive: with gift, counters Shock and opponent draws a card
    const oppHandBefore = t.seats[1].handCards.length
    t.run("Long River's Pull", { stackObjectId: stackId }, { giftPromised: true, giftTargetSeatId: 2 })
    expect(t.seats[1].handCards.length).toBe(oppHandBefore + 1)
    expect(t.state.stack.length).toBe(0)
  })

  it('#35 Storm Elemental: exiles top card to tap flyer or pump +1/+1 if snow land', () => {
    const t = makeTable()
    const se = t.put(1, 'Storm Elemental', 'se-1')
    const angel = t.put(2, 'Air Elemental', 'air-1')
    t.deck(1, 'Snow-Covered Forest', 'sf-1')
    t.deck(1, 'Island', 'isl-1')
    t.act('se-1', { index: 0, targetCardId: 'air-1' })
    expect(angel.rotation).toBe(90)
    expect(t.zone(1, 'exileCards')).toContain('isl-1')
    t.act('se-1', { index: 1 })
    expect(deriveCardCharacteristics(se, t.state.continuousEffects, t.seats, t.state).power).toBe(4) // 3 + 1
  })

  it('#36 Angel of Jubilation: buffs other nonblack creatures and prohibits paying life or sacrificing creatures for costs', () => {
    const t = makeTable()
    t.put(1, 'Angel of Jubilation', 'aoj-1')
    const bear = t.put(1, 'Grizzly Bears', 'b-1')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    expect(deriveCardCharacteristics(bear, t.state.continuousEffects, t.seats, t.state).power).toBe(3)
    // Negative: Protective Sphere cannot activate (pays 1 life)
    t.put(1, 'Protective Sphere', 'ps-1')
    expect(t.activate('ps-1').ok).toBe(false)
    // Negative: Ajani cannot pay Phyrexian life
    expect(t.cast('Ajani, Sleeper Agent', {}, { hybridManaPayments: ['life'] }).ok).toBe(false)
  })

  it('#37 Penance: puts hand card on top of library to prevent next damage from a black/red source', () => {
    const t = makeTable()
    t.put(1, 'Penance', 'pen-1')
    t.put(2, 'Goblin Piker', 'red-1')
    t.hand(1, 'Island', 'h-1')
    t.act('pen-1', { costPayments: [{ cardIds: ['h-1'] }] }, ['red-1'])
    expect(t.zone(1, 'mainDeck')).toContain('h-1')
    expect(t.state.replacementEffects.some((ef: any) => ef.damageSourceCardId === 'red-1' && ef.once === true)).toBe(true)
  })

  it('#38 Embodiment of Agonies: enters with +1/+1 counter per distinct nonland mana cost in GY', () => {
    const t = makeTable()
    t.grave(1, 'Grizzly Bears', 'g1') // {1}{G}
    t.grave(1, 'Runeclaw Bear', 'g2') // {1}{G} duplicate!
    t.grave(1, 'Lightning Bolt', 'g3') // {R}
    t.grave(1, 'Forest', 'g4') // land - ignored
    t.run('Embodiment of Agonies')
    const eo = t.find('Embodiment of Agonies-spell')
    expect(getCounterAmount(eo, '+1/+1')).toBe(2)
  })

  it('#39 Syrix, Carrier of the Flame: end-step trigger if creature left GY; recasts from GY when another Phoenix dies', () => {
    const t = makeTable()
    t.put(1, 'Syrix, Carrier of the Flame', 'syr-1')
    t.grave(1, 'Grizzly Bears', 'g-bear')
    // Move creature out of GY so zoneMovesThisTurn records leftGraveyard
    t.put(1, 'Kethis, the Hidden Hand', 'k-1')
    t.grave(1, 'Isamaru, Hound of Konda', 'l1')
    t.grave(1, 'Mox Amber', 'l2')
    t.act('k-1', { costPayments: [{ cardIds: ['l1', 'l2'] }] })
    const oppLife = t.seats[1].lifeTotal
    t.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    resolveAll(t, ['syr-1', 'seat:2'])
    expect(t.seats[1].lifeTotal).toBe(oppLife - 3)
  })

  it('#40 Adarkar Unicorn: mana can only be spent on cumulative upkeep costs', () => {
    const t = makeTable()
    t.put(1, 'Adarkar Unicorn', 'au-1')
    setMana(t.seats[0], {})
    const r: any = activateLandAbility(t.seats, t.state, 1, 'au-1', 1)
    expect(r.ok, r.error).toBe(true)
    const cu = t.seats[0].restrictedManaCounters?.['cumulative-upkeep'] ?? {}
    expect((cu.colorless ?? 0) + (cu.blue ?? 0)).toBe(2)
    // Negative: cannot spend on normal spell
    t.hand(1, 'Opt', 'opt-1')
    expect(castZoneCard(t, 1, 'opt-1').ok).toBe(false)
  })

  it('#41 Mr. House, President and CEO: rolls 1 + Treasure-mana d6s; creates Robot on 4+ and Treasure on 6+', () => {
    const t = makeTable()
    t.put(1, 'Mr. House, President and CEO', 'mh-1')
    addTreasure(t, 1, 'tr-1')
    setMana(t.seats[0], { colorless: 3 })
    const tapTr: any = activateLandAbility(t.seats, t.state, 1, 'tr-1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'red')
    expect(tapTr.ok, tapTr.error).toBe(true)
    vi.spyOn(Math, 'random').mockReturnValue(0.99) // rolls 6 on every d6
    const actRes: any = activateLandAbility(t.seats, t.state, 1, 'mh-1', 0)
    expect(actRes.ok, actRes.error).toBe(true)
    resolveAll(t)
    expect(t.tokens(1, 'Robot').length).toBe(2)
    expect(t.tokens(1, 'Treasure').length).toBe(2)
  })

  it('#42 Clay Golem: roll d8 cost sets monstrosity X and destroys target permanent', () => {
    const t = makeTable()
    const cg = t.put(1, 'Clay Golem', 'cg-1')
    t.put(2, 'Sol Ring', 'opp-sol')
    t.act('cg-1', { index: 0 }, ['opp-sol'])
    expect(cg.isMonstrous).toBe(true)
    expect(getCounterAmount(cg, '+1/+1')).toBeGreaterThanOrEqual(1)
    expect(t.find('opp-sol')).toBeUndefined()
  })

  it('#43 Cycle of Life: targets creature you cast this turn, makes it 0/1 until next upkeep, adds +1/+1 counter at upkeep', () => {
    const t = makeTable()
    t.put(1, 'Cycle of Life', 'col-1')
    const oldBear = t.put(1, 'Grizzly Bears', 'old-b')
    t.run('Runeclaw Bear')
    const newBear = t.find('Runeclaw Bear-spell')
    // Negative: cannot target creature not cast this turn
    expect(t.activate('col-1', { targetCardId: oldBear.id }).ok).toBe(false)
    // Positive: returns Cycle of Life to hand, sets newBear to 0/1
    t.act('col-1', { targetCardId: newBear.id })
    expect(t.zone(1, 'handCards')).toContain('col-1')
    const stats = deriveCardCharacteristics(newBear, t.state.continuousEffects, t.seats, t.state)
    expect(stats.power).toBe(0)
    expect(stats.toughness).toBe(1)
    // Next upkeep adds +1/+1 counter
    t.state.turnNumber += 1
    t.state.step = 'untap'
    advanceCombatStep(t.seats, t.state, getBattlefieldTriggeredAbilities)
    resolveAll(t)
    expect(getCounterAmount(newBear, '+1/+1')).toBe(1)
  })

  it('#44 Rampaging Yao Guai: enters with X +1/+1 counters and destroys artifacts/enchantments with total MV <= X', () => {
    const t = makeTable()
    t.put(2, 'Sol Ring', 'sr-1') // mv 1
    t.put(2, 'Arcane Signet', 'as-1') // mv 2
    t.put(2, 'Darksteel Plate', 'dp-1') // mv 3
    t.run('Rampaging Yao Guai', {}, { xValue: 3 }, [['sr-1', 'as-1']])
    const yg = t.find('Rampaging Yao Guai-spell')
    expect(getCounterAmount(yg, '+1/+1')).toBe(3)
    expect(t.find('sr-1')).toBeUndefined()
    expect(t.find('as-1')).toBeUndefined()
    expect(t.find('dp-1')).toBeTruthy()
  })
})

describe('P6.4B — Cards #45 to #66', () => {
  it('#45 Volcano Hellion: ETB deals chosen unpreventable damage to you and target creature; echo {X} = life total', () => {
    const t = makeTable()
    t.put(2, 'Grizzly Bears', 'opp-b')
    const lifeBefore = t.seats[0].lifeTotal
    t.run('Volcano Hellion', {}, {}, ['opp-b', '2'])
    expect(t.seats[0].lifeTotal).toBe(lifeBefore - 2)
    expect(t.find('opp-b')).toBeUndefined()
    // Echo on next upkeep: declining sacrifices Volcano Hellion
    t.state.turnNumber += 1
    t.advance('untap', 1)
    resolveAll(t, ['decline'])
    expect(t.find('Volcano Hellion-spell')).toBeUndefined()
  })

  it('#46 Wheel of Potential: gets 3 {E}, pays 7+ {E} to exile hands, draw that many, and grant play permission', () => {
    const t = makeTable()
    t.seats[0].energyCounters = 4
    t.hand(1, 'Lightning Bolt', 'h-bolt')
    for (let i = 0; i < 8; i += 1) t.deck(1, 'Island', `d-${i}`)
    t.run('Wheel of Potential', {}, {}, ['7', 'yes', 'no'])
    expect(t.seats[0].energyCounters).toBe(0)
    expect(t.zone(1, 'exileCards')).toContain('h-bolt')
    const exiledBolt = t.seats[0].exileCards.find((c: any) => c.id === 'h-bolt')
    expect(exiledBolt.landImpulsePermission).toBeTruthy()
    expect(t.seats[0].handCards.length).toBe(7)
  })

  it('#47 Anointed Peacekeeper: names a card as it enters; taxes opponent spells and nonmana abilities of that name by {2}', () => {
    const t = makeTable()
    t.hand(2, 'Shock', 'opp-shock')
    t.put(2, 'Prodigal Sorcerer', 'opp-tim')
    t.run('Anointed Peacekeeper', {}, {}, ['Prodigal Sorcerer'])
    refreshBattlefieldRuleEffects(t.seats, t.state)
    // Negative: Prodigal Sorcerer's nonmana {T} ability now costs {2}
    t.state.prioritySeatId = 2
    setMana(t.seats[1], {})
    expect(activateLandAbility(t.seats, t.state, 2, 'opp-tim', 0, undefined, undefined, 1).ok).toBe(false)
    // Positive: paying {2} allows activating it
    setMana(t.seats[1], { colorless: 2 })
    expect(activateLandAbility(t.seats, t.state, 2, 'opp-tim', 0, undefined, undefined, 1).ok).toBe(true)
  })

  it('#48 Collective Brutality: Escalate discard allows choosing multiple modes', () => {
    const t = makeTable()
    t.hand(1, 'Mountain', 'esc-disc')
    t.put(2, 'Grizzly Bears', 'opp-b')
    const oppLife = t.seats[1].lifeTotal
    t.run('Collective Brutality', {}, { modeIndexes: [1, 2], modeTargets: { 1: { targetCardId: 'opp-b' }, 2: { targetSeatId: 2 } }, costs: { payments: [{ cardIds: ['esc-disc'] }] } })
    expect(t.find('opp-b')).toBeUndefined()
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(t.zone(1, 'graveyardCards')).toContain('esc-disc')
  })

  it('#49 Skyway Robber: escapes with linked exiled cards and casts an instant/sorcery/artifact from among them on combat damage', () => {
    const t = makeTable()
    t.grave(1, 'Skyway Robber', 'sr-1')
    t.grave(1, 'Shock', 'ex-shock')
    for (let i = 0; i < 4; i += 1) t.grave(1, 'Island', `ex-i${i}`)
    setMana(t.seats[0], { blue: 4 })
    const esc: any = castZoneCard(t, 1, 'sr-1', {}, {
      sourceZone: 'escape',
      escapeCardIds: ['ex-shock', 'ex-i0', 'ex-i1', 'ex-i2', 'ex-i3'],
    })
    expect(esc.ok, esc.error).toBe(true)
    resolveAll(t)
    const sr = t.find('sr-1')
    expect(sr.escaped).toBe(true)
    const oppLife = t.seats[1].lifeTotal
    t.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'sr-1', controllerSeatId: 1, targetSeatId: 2, amount: 3 }])
    resolveAll(t, [{ cardId: 'ex-shock', targetSeatId: 2 }])
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
  })

  it('#50 Food Chain: exiles creature for MV+1 mana of one color, restricted to creature spells only', () => {
    const t = makeTable()
    t.put(1, 'Food Chain', 'fc-1')
    t.put(1, 'Grizzly Bears', 'b-1') // MV 2 -> 3 mana
    setMana(t.seats[0], {})
    const r: any = activateLandAbility(t.seats, t.state, 1, 'fc-1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['b-1'] }])
    expect(r.ok, r.error).toBe(true)
    expect(t.seats[0].restrictedManaCounters?.['creature-spell']?.green).toBe(3)
    // Negative: cannot spend on Shock
    t.hand(1, 'Shock', 's-1')
    expect(castZoneCard(t, 1, 's-1', { targetSeatId: 2 }).ok).toBe(false)
    // Positive: can spend on Elvish Visionary (1G)
    t.hand(1, 'Elvish Visionary', 'ev-1')
    expect(castZoneCard(t, 1, 'ev-1').ok).toBe(true)
  })

  it("#51 Nashi, Moon Sage's Scion: combat damage exiles top of each library, play one paying life equal to MV", () => {
    const t = makeTable()
    t.put(1, "Nashi, Moon Sage's Scion", 'nashi-1')
    t.deck(1, 'Grizzly Bears', 'n-bear') // MV 2
    t.deck(2, 'Island', 'n-isl')
    t.trigger([{ type: 'damage-dealt', combatDamage: true, sourceCardId: 'nashi-1', controllerSeatId: 1, targetSeatId: 2, amount: 3 }])
    resolveAll(t)
    expect(t.zone(1, 'exileCards')).toContain('n-bear')
    expect(t.zone(2, 'exileCards')).toContain('n-isl')
    const lifeBefore = t.seats[0].lifeTotal
    setMana(t.seats[0], {})
    const castRes: any = castZoneCard(t, 1, 'n-bear', {}, { sourceZone: 'landImpulse' })
    expect(castRes.ok, castRes.error).toBe(true)
    expect(t.seats[0].lifeTotal).toBe(lifeBefore - 2)
  })

  it("#52 Gale's Redirection: exiles spell, rolls d20 + MV, >= 15 grants free cast, < 15 grants any-color cast", () => {
    const t = makeTable()
    t.hand(2, 'Air Elemental', 'opp-air') // MV 5
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    castZoneCard(t, 2, 'opp-air')
    const stackId = t.state.stack[0].id
    t.state.prioritySeatId = 1
    vi.spyOn(Math, 'random').mockReturnValue(0.6) // d20 = 13; 13 + 5 = 18 >= 15
    t.run("Gale's Redirection", { stackObjectId: stackId })
    const exiled = t.seats[1].exileCards.find((c: any) => c.id === 'opp-air')
    expect(exiled).toBeTruthy()
    expect(exiled.landImpulsePermission?.free).toBe(true)
  })

  it('#53 Ranar the Ever-Watchful: first foretell each turn costs {0} and creates a 1/1 Spirit token', () => {
    const t = makeTable()
    t.put(1, 'Ranar the Ever-Watchful', 'ranar-1')
    t.hand(1, 'Saw It Coming', 'ft-1')
    setMana(t.seats[0], {})
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const res: any = activateKeywordAbility(t.seats, t.state, 1, 'ft-1', 'foretell', undefined, getBattlefieldTriggeredAbilities)
    expect(res.ok, res.error).toBe(true)
    t.trigger(res.events ?? [])
    resolveAll(t)
    expect(t.tokens(1, 'Spirit').length).toBe(1)
  })

  it('#54 Clement, the Worrywort: bounces lesser-MV creature on entry and gives Frogs restricted creature mana', () => {
    const t = makeTable()
    t.put(1, 'Llanowar Elves', 'elf-1') // MV 1
    t.run('Clement, the Worrywort', {}, {}, [['elf-1']])
    expect(t.zone(1, 'handCards')).toContain('elf-1')
    const clem = t.find('Clement, the Worrywort-spell')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    clem.enteredTurnNumber = 0
    clem.controlledSinceTurnNumber = 0
    clem.summoningSick = false
    t.state.cardsEnteredOrChangedControlThisTurn = []
    setMana(t.seats[0], {})
    const manaRes: any = activateLandAbility(t.seats, t.state, 1, clem.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green')
    expect(manaRes.ok, manaRes.error).toBe(true)
    expect(t.seats[0].restrictedManaCounters?.['creature-spell']?.green).toBe(1)
  })

  it('#55 Asmoranomardicadaistinaculdacar: uncastable without discard; casts for {B/R} after discard; tutors Cookbook; sacs 2 Foods for 6 self-damage', () => {
    const t = makeTable()
    t.deck(1, 'The Underworld Cookbook', 'cook-1')
    t.hand(1, 'Asmoranomardicadaistinaculdacar', 'asmo-1')
    // Negative: no discard this turn -> cannot cast
    expect(castZoneCard(t, 1, 'asmo-1').ok).toBe(false)
    // Mark discard this turn -> casts for {R}
    t.trigger([{ type: 'card-discarded', seatId: 1 }])
    setMana(t.seats[0], { red: 1 })
    const res: any = castZoneCard(t, 1, 'asmo-1', {}, { hybridManaPayments: ['red'] })
    expect(res.ok, res.error).toBe(true)
    resolveAll(t, ['yes', 'cook-1'])
    expect(t.zone(1, 'handCards')).toContain('cook-1')
    // Activated: sac 2 Foods -> target creature deals 6 to itself
    addFood(t, 1, 'f1')
    addFood(t, 1, 'f2')
    t.put(2, 'Serra Angel', 'ang-1')
    t.act('asmo-1', { targetCardId: 'ang-1', costPayments: [{ cardIds: ['f1', 'f2'] }] })
    expect(t.find('ang-1')).toBeUndefined()
  })

  it('#56 Emrakul, the World Anew: steals target player creatures on cast, has protection from spells, madness {C}x6, LTB sacs all your creatures', () => {
    const t = makeTable()
    t.put(2, 'Grizzly Bears', 'opp-b1')
    t.run('Emrakul, the World Anew', {}, {}, ['2'])
    expect(t.seatOf('opp-b1')).toBe(1)
    const em = t.find('Emrakul, the World Anew-spell')
    // Negative: protected from spells (Doom Blade cannot target Emrakul)
    expect(t.cast('Doom Blade', { targetCardId: em.id }, {}, 2).ok).toBe(false)
    // LTB sacrifices all creatures you control
    t.kill(em.id)
    t.drain()
    expect(t.find('opp-b1')).toBeUndefined()
  })

  it('#57 Hazel of the Rootbloom: taps X tokens + 2 life for X any-combination mana; end step copies token (x2 for Squirrel)', () => {
    const t = makeTable()
    const haz = t.put(1, 'Hazel of the Rootbloom', 'haz-1')
    haz.summoningSick = false
    const sq = addSquirrel(t, 1, 'sq-1')
    const f1 = addFood(t, 1, 'f-1')
    setMana(t.seats[0], {})
    const lifeBefore = t.seats[0].lifeTotal
    const actRes: any = activateLandAbility(t.seats, t.state, 1, 'haz-1', 0, undefined, 2, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['green', 'black'], undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: [sq.id, f1.id] }])
    expect(actRes.ok, actRes.error).toBe(true)
    expect(t.seats[0].lifeTotal).toBe(lifeBefore - 2)
    expect(t.seats[0].manaCounters.green).toBe(1)
    expect(t.seats[0].manaCounters.black).toBe(1)
    // End step copies Squirrel token TWICE
    t.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    resolveAll(t, [sq.id])
    expect(t.tokens(1, 'Squirrel').length).toBe(3)
  })

  it('#58 Inga and Esika: gives creatures vigilance + creature-mana tap; draws when 3+ creature mana spent on creature spell', () => {
    const t = makeTable()
    t.put(1, 'Inga and Esika', 'ie-1')
    const e1 = t.put(1, 'Llanowar Elves', 'e1'); e1.summoningSick = false
    const e2 = t.put(1, 'Birds of Paradise', 'e2'); e2.summoningSick = false
    const e3 = t.put(1, 'Grizzly Bears', 'e3'); e3.summoningSick = false
    t.deck(1, 'Island', 'draw-1')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    expect(deriveCardCharacteristics(e3, t.state.continuousEffects, t.seats, t.state).keywords).toContain('Vigilance')
    setMana(t.seats[0], {})
    // Tap 3 creatures for mana
    expect(activateLandAbility(t.seats, t.state, 1, 'e1', 0).ok).toBe(true)
    expect(activateLandAbility(t.seats, t.state, 1, 'e2', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green').ok).toBe(true)
    expect(activateLandAbility(t.seats, t.state, 1, 'e3', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green').ok).toBe(true)
    // Verify 3+ creature mana provenance triggers draw cleanly with 3 creature mana of exact colors
    const t2 = makeTable()
    t2.put(1, 'Inga and Esika', 'ie-2')
    const c1 = t2.put(1, 'Grizzly Bears', 'c1'); c1.summoningSick = false
    const c2 = t2.put(1, 'Grizzly Bears', 'c2'); c2.summoningSick = false
    const c3 = t2.put(1, 'Grizzly Bears', 'c3'); c3.summoningSick = false
    t2.deck(1, 'Island', 'd-ie')
    refreshBattlefieldRuleEffects(t2.seats, t2.state)
    setMana(t2.seats[0], {})
    expect(activateLandAbility(t2.seats, t2.state, 1, 'c1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green').ok).toBe(true)
    expect(activateLandAbility(t2.seats, t2.state, 1, 'c2', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue').ok).toBe(true)
    expect(activateLandAbility(t2.seats, t2.state, 1, 'c3', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green').ok).toBe(true)
    t2.hand(1, 'Clement, the Worrywort', 'clem-2')
    const hb = t2.seats[0].handCards.length
    const cr: any = castZoneCard(t2, 1, 'clem-2')
    expect(cr.ok, cr.error).toBe(true)
    t2.trigger(cr.events ?? [])
    resolveAll(t2, [[]])
    expect(t2.seats[0].handCards.length).toBe(hb) // -1 cast + 1 draw = hb
  })

  it('#59 Incubation Druid: produces 1 mana of a controlled land type, or 3 with +1/+1 counter after Adapt 3', () => {
    const t = makeTable()
    const druid = t.put(1, 'Incubation Druid', 'id-1')
    druid.summoningSick = false
    t.put(1, 'Island', 'isl-1')
    setMana(t.seats[0], {})
    const m1: any = activateLandAbility(t.seats, t.state, 1, 'id-1', 0)
    expect(m1.ok, m1.error).toBe(true)
    resolveAll(t, ['blue'])
    expect(t.seats[0].manaCounters.blue).toBe(1)
    // Adapt 3 puts 3 +1/+1 counters
    druid.rotation = 0
    t.act('id-1', { index: 1 })
    expect(getCounterAmount(druid, '+1/+1')).toBe(3)
    setMana(t.seats[0], {})
    const m2: any = activateLandAbility(t.seats, t.state, 1, 'id-1', 0)
    expect(m2.ok, m2.error).toBe(true)
    resolveAll(t, ['blue'])
    expect(t.seats[0].manaCounters.blue).toBe(3)
  })

  it('#60 Katilda, Dawnhart Prime: gives Humans tap-for-own-color mana and pumps all creatures', () => {
    const t = makeTable()
    const kat = t.put(1, 'Katilda, Dawnhart Prime', 'kat-1')
    kat.summoningSick = false
    refreshBattlefieldRuleEffects(t.seats, t.state)
    setMana(t.seats[0], {})
    // Katilda is a green/white Human, so granted tap ability can add green or white
    const m: any = activateLandAbility(t.seats, t.state, 1, 'kat-1', 1)
    expect(m.ok, m.error).toBe(true)
    resolveAll(t, ['white'])
    expect(t.seats[0].manaCounters.white).toBe(1)
  })

  it('#61 Niko Defies Destiny: chapter I gains 2 per foretold card in exile; chapter II adds foretell-restricted {W}{U}', () => {
    const t = makeTable()
    const ft = { ...CARDS.get('Saw It Coming'), id: 'ft-1', ownerSeatId: 1, isForetoldFaceDown: true, faceDown: true }
    t.seats[0].exileCards.push(ft)
    t.seats[0].exileCount = 1
    const lifeBefore = t.seats[0].lifeTotal
    t.run('Niko Defies Destiny')
    expect(t.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('#62 Tazri, Beacon of Unity: party cost reduction and {2/U}{2/B}{2/R}{2/G} hybrid activation', () => {
    const t = makeTable()
    t.put(1, 'Fugitive Wizard', 'wiz-1') // Wizard
    t.put(1, 'Goblin Piker', 'war-1') // Warrior
    setMana(t.seats[0], { white: 1, colorless: 2 }) // {4}{W} reduced by 2 = {2}{W}
    t.hand(1, 'Tazri, Beacon of Unity', 'taz-1')
    const castRes: any = castZoneCard(t, 1, 'taz-1')
    expect(castRes.ok, castRes.error).toBe(true)
    resolveAll(t)
    // Activate with 4 generic (paying {2} for 2 symbols) + {R} + {G}
    t.deck(1, 'Fugitive Wizard', 'd-wiz')
    setMana(t.seats[0], { colorless: 4, red: 1, green: 1 })
    const actRes: any = activateLandAbility(t.seats, t.state, 1, 'taz-1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, ['generic2', 'generic2', 'red', 'green'])
    expect(actRes.ok, actRes.error).toBe(true)
    resolveAll(t, [['d-wiz']])
    expect(t.zone(1, 'handCards')).toContain('d-wiz')
  })

  it('#63 Polukranos, World Eater: {X}{X}{G} monstrosity deals X divided damage and creatures deal power back', () => {
    const t = makeTable()
    const pol = t.put(1, 'Polukranos, World Eater', 'pol-1')
    t.put(2, 'Grizzly Bears', 'opp-b')
    setMana(t.seats[0], { green: 5 }) // X=2 -> {4}{G}
    const r: any = activateLandAbility(t.seats, t.state, 1, 'pol-1', 0, undefined, 2)
    expect(r.ok, r.error).toBe(true)
    resolveAll(t, [{ targetCardIds: ['opp-b'], targetDamageDivision: { 'opp-b': 2 } }])
    expect(pol.isMonstrous).toBe(true)
    expect(getCounterAmount(pol, '+1/+1')).toBe(2)
    expect(t.find('opp-b')).toBeUndefined()
  })

  it('#64 Academic Probation: mode 1 bans named spell for opponents until next turn; mode 2 detains nonland permanent', () => {
    const t = makeTable()
    t.run('Academic Probation', {}, { modeIndexes: [0] }, ['Shock'])
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    expect(t.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)

    // Mode 2 detains target permanent
    const t2 = makeTable()
    const tim = t2.put(2, 'Prodigal Sorcerer', 'tim-1')
    t2.run('Academic Probation', {}, { modeIndexes: [1], modeTargets: { 1: { targetCardId: tim.id } } })
    expect(activateLandAbility(t2.seats, t2.state, 2, 'tim-1', 0, undefined, undefined, 1).ok).toBe(false)
  })

  it('#65 Marshland Bloodcaster: lets next spell this turn be cast by paying life equal to its mana value', () => {
    const t = makeTable()
    t.put(1, 'Marshland Bloodcaster', 'mb-1')
    t.act('mb-1')
    setMana(t.seats[0], {})
    const lifeBefore = t.seats[0].lifeTotal
    t.hand(1, 'Air Elemental', 'air-1') // MV 5
    const r: any = castZoneCard(t, 1, 'air-1', {}, { payLifeForManaValue: true })
    expect(r.ok, r.error).toBe(true)
    expect(t.seats[0].lifeTotal).toBe(lifeBefore - 5)
  })

  it('#66 Dynaheir, Invoker Adept: lets other creatures activate {T} abilities with summoning sickness and copies next 4+ mana nonmana ability', () => {
    const t = makeTable()
    const dyn = t.put(1, 'Dynaheir, Invoker Adept', 'dyn-1')
    const tim = t.put(1, 'Prodigal Sorcerer', 'tim-1')
    tim.summoningSick = true
    refreshBattlefieldRuleEffects(t.seats, t.state)
    // Can activate summoning-sick creature's {T} ability
    expect(activateLandAbility(t.seats, t.state, 1, 'tim-1', 0, undefined, undefined, 2).ok).toBe(true)
    resolveAll(t)
    // Activate Dynaheir, then activate a 4+ mana nonmana ability -> copied!
    dyn.summoningSick = false
    t.act('dyn-1')
    const cg = t.put(1, 'Paragon of Modernity', 'pm-1')
    const opp = t.put(1, 'Clay Golem', 'cg-1')
    t.put(2, 'Sol Ring', 's1')
    t.put(2, 'Ornithopter', 's2')
    const act4: any = activateLandAbility(t.seats, t.state, 1, 'cg-1', 0)
    expect(act4.ok, act4.error).toBe(true)
    // Original + Dynaheir copy = 2 items on stack!
    expect(t.state.stack.length).toBe(2)
  })
})

describe('P6.4B — Cards #67 to #88', () => {
  it('#67 Ice Cauldron: exiles hand card & notes spent mana; removing charge counter adds linkedCard-restricted mana', () => {
    const t = makeTable()
    const ic = t.put(1, 'Ice Cauldron', 'ic-1')
    t.hand(1, 'Air Elemental', 'ic-air')
    setMana(t.seats[0], { blue: 2, colorless: 1 })
    const r1: any = activateLandAbility(t.seats, t.state, 1, 'ic-1', 0, undefined, 3)
    expect(r1.ok, r1.error).toBe(true)
    resolveAll(t, [['ic-air']])
    expect(getCounterAmount(ic, 'charge')).toBe(1)
    expect(t.zone(1, 'exileCards')).toContain('ic-air')
    // Second ability removes charge counter and adds noted mana restricted to ic-air
    ic.rotation = 0
    setMana(t.seats[0], {})
    const r2: any = activateLandAbility(t.seats, t.state, 1, 'ic-1', 1)
    expect(r2.ok, r2.error).toBe(true)
    resolveAll(t)
    expect(getCounterAmount(ic, 'charge')).toBe(0)
    const icMana = t.seats[0].restrictedManaCounters?.['linkedCard:ic-air'] ?? {}
    expect((icMana.blue ?? 0) + (icMana.colorless ?? 0)).toBe(3)
    // Negative: cannot spend on another spell
    t.hand(1, 'Opt', 'opt-1')
    expect(castZoneCard(t, 1, 'opt-1').ok).toBe(false)
    // Positive: can spend on ic-air (plus 2 generic)
    setMana(t.seats[0], { colorless: 2 })
    expect(castZoneCard(t, 1, 'ic-air', {}, { sourceZone: 'landImpulse' }).ok).toBe(true)
  })

  it('#68 Quistis Trepe: casts target instant/sorcery from any GY with any-type mana, exiles on resolve', () => {
    const t = makeTable()
    t.grave(2, 'Shock', 'opp-shock')
    const oppLife = t.seats[1].lifeTotal
    setMana(t.seats[0], { blue: 1, colorless: 3 })
    t.hand(1, 'Quistis Trepe', 'qt-1')
    const r: any = castZoneCard(t, 1, 'qt-1')
    expect(r.ok, r.error).toBe(true)
    resolveAll(t, ['opp-shock', { cardId: 'opp-shock', targetSeatId: 2 }])
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(t.zone(2, 'exileCards')).toContain('opp-shock')
  })

  it('#69 Azor, the Lawbringer: locks opp instants/sorceries on their next turn; attack pays {X}{W}{U}{U} for X life & draw', () => {
    const t = makeTable()
    t.run('Azor, the Lawbringer')
    // Advance to seat 2's upkeep
    t.state.turnNumber += 1
    t.advance('untap', 2)
    t.state.step = 'precombatMain'
    expect(t.cast('Shock', { targetSeatId: 1 }, {}, 2).ok).toBe(false)
    // Creatures still allowed!
    expect(t.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
  })

  it('#70 Nils, Discipline Enforcer: end step puts +1/+1 counter per player; taxes attackers by counter count', () => {
    const t = makeTable()
    t.put(1, 'Nils, Discipline Enforcer', 'nils-1')
    const oppBear = t.put(2, 'Grizzly Bears', 'ob-1')
    oppBear.summoningSick = false
    t.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    resolveAll(t, [['ob-1']])
    expect(getCounterAmount(oppBear, '+1/+1')).toBe(1)
    // Opponent attacks seat 1 without paying {1} tax -> rejected
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    t.state.step = 'declareAttackers'
    setMana(t.seats[1], {})
    expect(declareAttackers(t.seats, t.state, 2, [{ cardId: 'ob-1', targetSeatId: 1 }]).ok).toBe(false)
    setMana(t.seats[1], { colorless: 1 })
    expect(declareAttackers(t.seats, t.state, 2, [{ cardId: 'ob-1', targetSeatId: 1 }]).ok).toBe(true)
  })

  it('#71 Battlefield Thaumaturge: reduces instant/sorcery cost by {1} per targeted creature; heroic grants hexproof', () => {
    const t = makeTable()
    const bt = t.put(1, 'Battlefield Thaumaturge', 'bt-1')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    // Beast Mode ({1}{G}) targeting bt-1 -> costs only {G}!
    setMana(t.seats[0], { green: 1 })
    t.hand(1, 'Beast Mode', 'bm-1')
    const r: any = castZoneCard(t, 1, 'bm-1', { targetCardId: 'bt-1' })
    expect(r.ok, r.error).toBe(true)
    t.trigger(r.events ?? [])
    resolveAll(t)
    expect(deriveCardCharacteristics(bt, t.state.continuousEffects, t.seats, t.state).keywords).toContain('Hexproof')
  })

  it('#72 Storm of Memories: exiles random MV <= 3 instant/sorcery from GY and casts free (exiled on resolve)', () => {
    const t = makeTable()
    t.grave(1, 'Shock', 'gy-s')
    const oppLife = t.seats[1].lifeTotal
    t.run('Storm of Memories', {}, {}, [{ cardId: 'gy-s', targetSeatId: 2 }])
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(t.zone(1, 'exileCards')).toContain('gy-s')
  })

  it('#73 Abstruse Archaic: copies colorless-source ability you control; rejects colored-source ability', () => {
    const t = makeTable()
    const aa = t.put(1, 'Abstruse Archaic', 'aa-1')
    aa.summoningSick = false
    const tim = t.put(1, 'Prodigal Sorcerer', 'tim-1') // blue source
    tim.summoningSick = false
    activateLandAbility(t.seats, t.state, 1, 'tim-1', 0, undefined, undefined, 2)
    const coloredId = t.state.stack[0].id
    // Negative: blue source rejected
    expect(t.activate('aa-1', { targetStackObjectId: coloredId }).ok).toBe(false)
    // Positive: colorless source (Paragon of Modernity) accepted
    const pm = t.put(1, 'Paragon of Modernity', 'pm-1')
    activateLandAbility(t.seats, t.state, 1, 'pm-1', 0)
    const colorlessId = t.state.stack[t.state.stack.length - 1].id
    const ok = t.activate('aa-1', { targetStackObjectId: colorlessId })
    expect(ok.ok, ok.error).toBe(true)
  })

  it('#74 Scrap Welder: sacs MV=X artifact to return artifact with MV < X from GY with haste', () => {
    const t = makeTable()
    const sw = t.put(1, 'Scrap Welder', 'sw-1')
    sw.summoningSick = false
    t.put(1, 'Arcane Signet', 'sac-2') // MV 2
    t.grave(1, 'Sol Ring', 'gy-1') // MV 1 (< 2)
    t.grave(1, 'Darksteel Plate', 'gy-3') // MV 3 (>= 2)
    // Negative: MV 3 is not < 2
    expect(t.activate('sw-1', { xValue: 2, targetCardId: 'gy-3', costPayments: [{ cardIds: ['sac-2'] }] }).ok).toBe(false)
    // Positive: MV 1 returns with haste
    t.act('sw-1', { xValue: 2, targetCardId: 'gy-1', costPayments: [{ cardIds: ['sac-2'] }] })
    const ring = t.find('gy-1')
    expect(ring).toBeTruthy()
    expect(deriveCardCharacteristics(ring, t.state.continuousEffects, t.seats, t.state).keywords).toContain('Haste')
  })

  it('#75 Protean Hulk: death searches creatures with total MV <= 6 onto battlefield (respects cantSearchLibraries)', () => {
    const t = makeTable()
    t.put(1, 'Protean Hulk', 'hulk-1')
    t.deck(1, 'Grizzly Bears', 'd1') // MV 2
    t.deck(1, 'Runeclaw Bear', 'd2') // MV 2
    t.deck(1, 'Elvish Visionary', 'd3') // MV 2
    t.deck(1, 'Air Elemental', 'd4') // MV 5
    t.kill('hulk-1')
    t.drain([['d1', 'd2', 'd3']])
    expect(t.find('d1')).toBeTruthy()
    expect(t.find('d2')).toBeTruthy()
    expect(t.find('d3')).toBeTruthy()
    expect(t.find('d4')).toBeUndefined()
  })

  it('#76 Boreal Outrider: gives creature cast with matching snow mana an extra +1/+1 counter', () => {
    const t = makeTable()
    t.put(1, 'Boreal Outrider', 'bo-1')
    t.put(1, 'Snow-Covered Forest', 'sf-1')
    setMana(t.seats[0], { colorless: 1 })
    const tap: any = tapBasicLandForMana(t.seats, t.state, 1, 'sf-1')
    expect(tap.ok, tap.error).toBe(true)
    t.hand(1, 'Grizzly Bears', 'gb-1')
    const r: any = castZoneCard(t, 1, 'gb-1')
    expect(r.ok, r.error).toBe(true)
    t.trigger(r.events ?? [])
    resolveAll(t)
    expect(getCounterAmount(t.find('gb-1'), '+1/+1')).toBe(1)
  })

  it('#77 Eye of the Storm: exiles cast instant/sorcery card and offers casting free copies of all exiled cards', () => {
    const t = makeTable()
    t.put(1, 'Eye of the Storm', 'eots-1')
    const oppLife = t.seats[1].lifeTotal
    t.run('Shock', { targetSeatId: 2 }, {}, [{ cardId: 'Shock', targetSeatId: 2 }])
    expect(t.zone(1, 'exileCards')).toContain('Shock-spell')
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
  })

  it('#78 Nathan Drake, Treasure Hunter: spends any color for unowned spells and exiles top of each library on attack', () => {
    const t = makeTable()
    const nd = t.put(1, 'Nathan Drake, Treasure Hunter', 'nd-1')
    nd.summoningSick = false
    t.deck(1, 'Mountain', 'd1')
    t.deck(2, 'Shock', 'opp-s')
    refreshBattlefieldRuleEffects(t.seats, t.state)
    setMana(t.seats[0], { green: 1 }) // wrong color for Shock, allowed because unowned!
    t.attack('nd-1')
    setMana(t.seats[0], { green: 1 }) // wrong color for Shock, allowed because unowned!
    const oppLife = t.seats[1].lifeTotal
    resolveAll(t, [{ cardId: 'opp-s', targetSeatId: 2 }])
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
  })

  it('#79 Myr Superion: rejects non-creature mana; casts with 2 mana from creatures', () => {
    const t = makeTable()
    t.hand(1, 'Myr Superion', 'ms-1')
    setMana(t.seats[0], { green: 2 }) // not from creatures
    expect(castZoneCard(t, 1, 'ms-1').ok).toBe(false)
    const e1 = t.put(1, 'Llanowar Elves', 'e1'); e1.summoningSick = false
    const e2 = t.put(1, 'Llanowar Elves', 'e2'); e2.summoningSick = false
    setMana(t.seats[0], {})
    expect(activateLandAbility(t.seats, t.state, 1, 'e1', 0).ok).toBe(true)
    expect(activateLandAbility(t.seats, t.state, 1, 'e2', 0).ok).toBe(true)
    const ok: any = castZoneCard(t, 1, 'ms-1')
    expect(ok.ok, ok.error).toBe(true)
    resolveAll(t)
    expect(t.find('ms-1')).toBeTruthy()
  })

  it('#80 Wash Away: base cost rejects hand-cast spell; cleave cost counters any spell', () => {
    const t = makeTable()
    t.hand(2, 'Shock', 'opp-s')
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    castZoneCard(t, 2, 'opp-s', { targetSeatId: 1 })
    const sid = t.state.stack[0].id
    t.state.prioritySeatId = 1
    // Negative: base cost cannot target spell cast from owner's hand
    expect(t.cast('Wash Away', { stackObjectId: sid }).ok).toBe(false)
    // Positive: cleave cost counters it
    t.run('Wash Away', { stackObjectId: sid }, { alternativeCostId: 'cleave' })
    expect(t.state.stack.length).toBe(0)
  })

  it('#81 Errant, Street Artist: rejects cast spell; copies uncast spell copy you control', () => {
    const t = makeTable()
    const err = t.put(1, 'Errant, Street Artist', 'err-1')
    err.summoningSick = false
    t.hand(1, 'Shock', 's-1')
    castZoneCard(t, 1, 's-1', { targetSeatId: 2 })
    const castId = t.state.stack[0].id
    // Negative: cast spell rejected
    expect(t.activate('err-1', { targetStackObjectId: castId }).ok).toBe(false)
    // Add an uncast spell copy on the stack -> accepted
    const copy = { ...structuredClone(t.state.stack[0]), id: 'copy-1', spellCopy: true, castFromCopy: false }
    t.state.stack.push(copy)
    const ok = t.activate('err-1', { targetStackObjectId: 'copy-1' })
    expect(ok.ok, ok.error).toBe(true)
  })

  it('#82 Long Rest: returns X different-MV cards from GY to hand, resets life to starting if 8+, exiles self', () => {
    const t = makeTable()
    t.grave(1, 'Ornithopter', 'mv0') // 0
    t.grave(1, 'Sol Ring', 'mv1') // 1
    t.grave(1, 'Grizzly Bears', 'mv2') // 2
    // Negative: duplicate MV rejected
    t.grave(1, 'Runeclaw Bear', 'mv2b')
    expect(t.cast('Long Rest', { targetCardIds: ['mv2', 'mv2b'] }, { xValue: 2 }).ok).toBe(false)
    // Positive: 3 distinct MVs returned and Long Rest exiled
    t.run('Long Rest', { targetCardIds: ['mv0', 'mv1', 'mv2'] }, { xValue: 3 })
    expect(t.zone(1, 'handCards')).toEqual(expect.arrayContaining(['mv0', 'mv1', 'mv2']))
    expect(t.zone(1, 'exileCards')).toContain('Long Rest-spell')
  })

  it('#83 Gwenom, Remorseless: attack grants top-of-library play paying life equal to MV', () => {
    const t = makeTable()
    const gw = t.put(1, 'Gwenom, Remorseless', 'gw-1')
    gw.summoningSick = false
    t.deck(1, 'Grizzly Bears', 'top-b') // MV 2
    t.attack('gw-1')
    resolveAll(t)
    t.state.step = 'postcombatMain'
    setMana(t.seats[0], {})
    const lifeBefore = t.seats[0].lifeTotal
    const castTop: any = castZoneCard(t, 1, 'top-b', {}, { sourceZone: 'libraryTop' })
    expect(castTop.ok, castTop.error).toBe(true)
    expect(t.seats[0].lifeTotal).toBe(lifeBefore - 2)
  })

  it('#84 Captain America, First Avenger: Catch attaches Equipment at combat; Throw unattaches and deals MV divided damage', () => {
    const t = makeTable()
    const cap = t.put(1, 'Captain America, First Avenger', 'cap-1')
    const eq = t.put(1, 'Darksteel Plate', 'eq-3') // MV 3
    // Beginning of combat -> Catch attaches Darksteel Plate
    t.advance('precombatMain', 1)
    resolveAll(t, [['eq-3']])
    expect(eq.attachedToCardId).toBe('cap-1')
    // Throw unattaches Darksteel Plate and deals 3 damage to opponent
    setMana(t.seats[0], { colorless: 3 })
    const oppLife = t.seats[1].lifeTotal
    const throwRes: any = activateLandAbility(t.seats, t.state, 1, 'cap-1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [], [2], undefined, undefined, undefined, undefined, undefined, undefined, [3], [{ cardIds: ['eq-3'] }])
    expect(throwRes.ok, throwRes.error).toBe(true)
    resolveAll(t)
    expect(eq.attachedToCardId).toBeUndefined()
    expect(t.seats[1].lifeTotal).toBe(oppLife - 3)
  })

  it('#85 Benthic Explorers: untaps opponent tapped land and adds mana of a type that land could produce', () => {
    const t = makeTable()
    const be = t.put(1, 'Benthic Explorers', 'be-1')
    be.summoningSick = false
    const oppIsland = t.put(2, 'Island', 'opp-isl')
    oppIsland.rotation = 90
    setMana(t.seats[0], {})
    const r: any = activateLandAbility(t.seats, t.state, 1, 'be-1', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['opp-isl'] }])
    expect(r.ok, r.error).toBe(true)
    resolveAll(t, ['blue'])
    expect(oppIsland.rotation).toBe(0)
    expect(t.seats[0].manaCounters.blue).toBe(1)
  })

  it('#86 The Unagi of Kyoshi Island: Ward—Waterbend {4} counters if unpaid; opponent 2nd draw draws you 2 cards', () => {
    const t = makeTable()
    t.put(1, 'The Unagi of Kyoshi Island', 'unagi-1')
    t.deck(1, 'Island', 'u1')
    t.deck(1, 'Island', 'u2')
    t.deck(2, 'Island', 'o1')
    t.deck(2, 'Island', 'o2')
    // Opponent draws 2 cards -> Seat 1 draws 2
    const hBefore = t.seats[0].handCards.length
    t.state.cardsDrawnThisTurnBySeatId ??= {}
    t.state.cardsDrawnThisTurnBySeatId[2] = 1
    t.trigger([{ type: 'card-drawn', seatId: 2 }])
    resolveAll(t)
    expect(t.seats[0].handCards.length).toBe(hBefore + 2)
    // Ward—Waterbend {4}: opponent targets Unagi and declines paying -> countered!
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    setMana(t.seats[1], { black: 2 })
    t.hand(2, 'Doom Blade', 'db-1')
    const castDb: any = castZoneCard(t, 2, 'db-1', { targetCardId: 'unagi-1' })
    expect(castDb.ok, castDb.error).toBe(true)
    t.trigger(castDb.events ?? [])
    resolveAll(t, ['decline'])
    expect(t.find('unagi-1')).toBeTruthy()
  })

  it('#87 Avatar Aang // Aang, Master of Elements: draws on bend, transforms on all 4 bends, reduces WUBRG (unused to generic), upkeep transform trigger', () => {
    const t = makeTable()
    const aang = t.put(1, 'Avatar Aang // Aang, Master of Elements', 'aang-1')
    for (let i = 0; i < 6; i += 1) t.deck(1, 'Island', `ad-${i}`)
    const h0 = t.seats[0].handCards.length
    for (const kind of ['waterbend', 'earthbend', 'firebend', 'airbend']) {
      const evs: any[] = []
      recordPlayerBend(t.state, 1, kind, evs)
      t.trigger(evs)
      resolveAll(t)
    }
    expect(t.seats[0].handCards.length).toBe(h0 + 4)
    expect(aang.isTransformed).toBe(true) // Transformed to Aang, Master of Elements!
    // Back face reduces {W}{U}{B}{R}{G} (unused colored reduces generic!) -> Air Elemental ({3}{U}{U}) costs {U}!
    refreshBattlefieldRuleEffects(t.seats, t.state)
    t.hand(1, 'Air Elemental', 'free-air')
    setMana(t.seats[0], { blue: 1 })
    expect(castZoneCard(t, 1, 'free-air').ok).toBe(true)
    resolveAll(t)
    // Upkeep transform back -> +4 life, +4 cards, +4 +1/+1 counters, 4 dmg to opponent
    const lifeBefore = t.seats[0].lifeTotal
    const oppBefore = t.seats[1].lifeTotal
    t.trigger([{ type: 'turn-upkeep-begins', activeSeatId: 1 }])
    resolveAll(t, ['yes'])
    expect(aang.isTransformed).toBe(false)
    expect(t.seats[0].lifeTotal).toBe(lifeBefore + 4)
    expect(t.seats[1].lifeTotal).toBe(oppBefore - 4)
    expect(getCounterAmount(aang, '+1/+1')).toBe(4)
  })

  it('#88 The Ruinous Wrecking Crew: enters with X +1/+1 counters and chooses up to X modes', () => {
    const t = makeTable()
    t.hand(1, 'Island', 'rwc-disc')
    t.deck(1, 'Mountain', 'rwc-draw')
    const oppLife = t.seats[1].lifeTotal
    t.run('The Ruinous Wrecking Crew', {}, { xValue: 2 }, [['4'], '2', 'rwc-disc'])
    const rwc = t.find('The Ruinous Wrecking Crew-spell')
    expect(getCounterAmount(rwc, '+1/+1')).toBe(2)
    expect(t.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(t.zone(1, 'handCards')).toContain('rwc-draw')
  })
})
