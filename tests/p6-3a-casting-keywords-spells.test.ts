import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  deriveCardCharacteristics,
  markMiracleDraw,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { drawCard, resolveCascade, resolveDiscover, resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { destroyPermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { discardMadnessCard } from '../server/rules-stack/cycling-madness.mjs'

const P6_3A_NAMES = [
  'Ethereal Forager',
  'Everything Comes to Dust',
  'Knight-Errant of Eos',
  'Lethal Scheme',
  'Soulflayer',
  'Zephyr Singer',
  'Adipose Offspring',
  'Crabomination',
  'Distended Mindbender',
  'Ecological Appreciation',
  'Foul Emissary',
  'Ochre Jelly',
  "Avacyn's Judgment",
  'Falkenrath Gorger',
  'From Under the Floorboards',
  'Grip of Chaos',
  'Shadowgrange Archfiend',
  'Welcome to the Fold',
  'Abaddon the Despoiler',
  'Averna, the Chaos Bloom',
  'Bloodbraid Marauder',
  'Samut, Tyrant of Naktamun',
  'Wild-Magic Sorcerer',
  'Aminatou, Veil Piercer',
  'Bonfire of the Damned',
  'Entreat the Angels',
  'Entreat the Dead',
  'Lorehold, the Historian',
  "Horobi's Whisper",
  'Hundred-Talon Strike',
  'Roar of Jukai',
  'Torrent of Stone',
  'Veil of Secrecy',
  'Counterflux',
  'Eldritch Immunity',
  'Spectacular Showdown',
  'Street Spasm',
  'Karai, Future of the Foot',
  'Leonardo, Leader in Blue',
  'Ninja Teen',
  'Turncoat Kunoichi',
  'In Too Deep',
  'Molten Disaster',
  'Shadow the Hedgehog',
  'Sudden Substitution',
  'Agent Maria Hill',
  "Alchemist's Gambit",
  'Lantern Flare',
  'Silverquill Lecturer',
  'The Twelfth Doctor',
  'Transforming Flourish',
  'Rassilon, the War President',
  'Wort, the Raidmother',
  'Anhelo, the Painter',
  'Ashad, the Lone Cyberman',
  'Back for Seconds',
  'Brave the Wilds',
  "Curator of Sun's Creation",
  'Hit the Mother Lode',
  'Backdraft',
  "Prisoner's Dilemma",
  'Escape Detection',
  'Monastery Raid',
  'Niv-Mizzet Reborn',
  'Niv-Mizzet, Supreme',
  'Elrond, Master of Healing',
  'Fall of the Titans',
  'Blast-Furnace Hellkite',
  'Yasharn, Implacable Earth',
  'Sky Hussar',
  'Bomb Squad',
  'Teval, Arbiter of Virtue',
  'Herigast, Erupting Nullkite',
  'Ezio Auditore da Firenze',
  'Molecule Man',
  'Tannuk, Steadfast Second',
  'Fight with Fire',
  'Hunting Velociraptor',
  'Fury of the Horde',
  "Kaervek's Torch",
  'Shifting Borders',
  'Security Rhox',
  'Arachne, Psionic Weaver',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Lightning Bolt',
  'Shock',
  'Opt',
  'Divination',
  'Cancel',
  'Counterspell',
  'Forest',
  'Mountain',
  'Island',
  'Swamp',
  'Plains',
  'Sol Ring',
  'Ornithopter',
  'Serra Angel',
  'Giant Growth',
  'Raging Goblin',
  'Lava Axe',
  'Dark Ritual',
  'Squire',
  'Llanowar Elves',
  'Vampire Interloper',
  'Colossal Dreadmaw',
  'Royal Assassin',
  'Lightning Helix',
  'Terminate',
  'Reach Through Mists',
  'Lava Spike',
  'Geological Appraiser',
  'Jace, the Mind Sculptor',
  'Darksteel Relic',
  'Evolving Wilds',
  'Sign in Blood',
  'Viscera Seer',
  'Wall of Omens',
  'Shivan Dragon',
  'Azorius Charm',
  'Boros Charm',
  'Dimir Charm',
  'Rakdos Charm',
  'Selesnya Charm',
  'Mind Stone',
  'Pacifism',
  'Glorious Anthem',
  'Beast Mode',
  'Runeclaw Bear',
  'Elvish Visionary',
  'Craw Wurm',
]

let cards: Map<string, any>

beforeAll(async () => {
  const allNames = [...new Set([...P6_3A_NAMES, ...SUPPORT_NAMES])]
  cards = await loadCommanderCardMap(allNames)
  for (const profile of await loadCommanderCardProfiles(allNames) as any[]) {
    cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
  }
}, 60_000)

const table = () => {
  const g: any = familyTable(cards)
  for (const s of g.seats) s.lifeTotal = 40
  const answer = (seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(g.seats, g.state, seatId, choice, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }
  const drain = (answers: any[] = [], maxSteps = 50) => {
    const queue = [...answers]
    const library = () => {
      for (const seat of g.seats) {
        while (seat.pendingLandcycling) {
          const next = queue[0]
          if (Array.isArray(next)) {
            if (next.length) {
              if (next.length === 1) queue.shift()
              else queue[0] = next.slice(1)
            }
          } else queue.shift()
          const found = Array.isArray(next) ? next[0] : next ?? seat.pendingLandcycling.candidateCardIds[0] ?? null
          const done: any = resolveLandcycling(seat, found ?? null, Math.random, false, g.state, g.seats)
          expect(done.ok, done.error).toBe(true)
        }
        if (seat.pendingInspection) {
          const count = seat.pendingInspectionCount ?? 1
          const done: any = resolveInspection(seat, Array.from({ length: count }, () => 'top'), Array.from({ length: count }, (_, idx) => idx))
          expect(done.ok, done.error).toBe(true)
          delete g.state.pendingInspectionSeatId
        }
        if (seat.pendingCascade) {
          const next = queue.shift() ?? 'bottom'
          const done: any = resolveCascade(seat, next === 'cast' ? 'cast' : 'bottom')
          expect(done.ok, done.error).toBe(true)
        }
        if (seat.pendingDiscover) {
          const next = queue.shift() ?? 'hand'
          const done: any = resolveDiscover(seat, next === 'hand' ? 'hand' : 'hand')
          expect(done.ok, done.error).toBe(true)
        }
      }
    }
    for (let guard = 0; guard < maxSteps && (g.state.stack.length || g.state.pendingKeywordChoice || g.seats.some((s: any) => s.pendingLandcycling || s.pendingInspection || s.pendingCascade || s.pendingDiscover)); guard += 1) {
      const choice = g.state.pendingKeywordChoice
      if (!choice) {
        library()
        if (g.state.pendingKeywordChoice) continue
        if (g.state.stack.length) { g.resolve(); continue }
        continue
      }
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) answer(choice.chooserSeatId, { values: next, cardIds: next })
      else if (next && typeof next === 'object') answer(choice.chooserSeatId, next)
      else if (next === undefined && decision?.type === 'castOffer') {
        answer(choice.chooserSeatId, { value: 'decline' })
      } else if (next === undefined && decision?.type === 'orderObjects') {
        const listed = options.map((o: any) => o.value ?? o.id)
        answer(choice.chooserSeatId, { values: listed, cardIds: listed })
      } else {
        answer(choice.chooserSeatId, { value: next ?? first ?? 'yes', ...(decision?.type === 'chooseNumber' ? { number: Number(next) } : {}) })
      }
    }
    expect(queue).toEqual([])
  }
  const addHand = (seatId: number, name: string, id: string) => {
    const c = structuredClone(cards.get(name))
    c.id = id
    c.ownerSeatId = seatId
    g.seats[seatId - 1].handCards.push(c)
    g.seats[seatId - 1].handCount = g.seats[seatId - 1].handCards.length
    return c
  }
  const addGrave = (seatId: number, name: string, id: string) => {
    const c = structuredClone(cards.get(name))
    c.id = id
    c.ownerSeatId = seatId
    g.seats[seatId - 1].graveyardCards.push(c)
    g.seats[seatId - 1].graveyardCount = g.seats[seatId - 1].graveyardCards.length
    return c
  }
  const addExile = (seatId: number, name: string, id: string, extra: any = {}) => {
    const c = structuredClone(cards.get(name))
    c.id = id
    c.ownerSeatId = seatId
    Object.assign(c, extra)
    g.seats[seatId - 1].exileCards.push(c)
    g.seats[seatId - 1].exileCount = g.seats[seatId - 1].exileCards.length
    return c
  }
  const addDeck = (seatId: number, entries: Array<[string, string]>) => {
    const seat = g.seats[seatId - 1]
    // Top of library is the LAST element of mainDeck; pass top-first so entries[0] is on top.
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const [name, id] = entries[i]
      const c = structuredClone(cards.get(name))
      c.id = id
      c.ownerSeatId = seatId
      seat.mainDeck.push(c)
    }
    seat.mainDeckCount = seat.mainDeck.length
  }
  const setMana = (seatId: number, mana: Record<string, number>) => {
    const seat = g.seats[seatId - 1]
    for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
    for (const [k, v] of Object.entries(mana)) {
      const key = k === 'generic' ? 'colorless' : k
      seat.manaCounters[key] = (seat.manaCounters[key] ?? 0) + v
    }
  }
  const castFromZone = (seatId: number, cardId: string, sourceZone: string, targets: any = {}, choices: any = {}) => {
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const seat = g.seats[seatId - 1]
    const zoneKey = (sourceZone === 'graveyard' || sourceZone === 'jumpStart') ? 'graveyardCards'
      : (sourceZone === 'exile' || sourceZone === 'landImpulse') ? 'exileCards' : 'handCards'
    const c = sourceZone === 'madness'
      ? (seat.pendingMadness?.card?.id === cardId ? seat.pendingMadness.card : seat.exileCards.find((x: any) => x.id === cardId))
      : seat[zoneKey].find((x: any) => x.id === cardId)
    expect(c, `missing ${cardId} in ${sourceZone}`).toBeTruthy()
    return castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(c), targets, getBattlefieldTriggeredAbilities, { sourceZone, ...choices }) as any
  }
  const discard = (seatId: number, cardId: string) => {
    refreshBattlefieldRuleEffects(g.seats, g.state)
    return discardMadnessCard(g.seats[seatId - 1], cardId, g.state, g.seats) as any
  }
  const drawMiracle = (seatId: number) => {
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const seat = g.seats[seatId - 1]
    const drawn: any = drawCard(seat, 'top')
    expect(drawn.ok, drawn.error).toBe(true)
    const card = seat.handCards.at(-1)
    const offered = markMiracleDraw(g.state, seat, card, g.seats)
    return {
      ok: true,
      card,
      miracleCardId: offered ? (g.state.pendingKeywordChoice?.decision?.options?.[0]?.id ?? card.id) : null,
    }
  }
  const chars = (c: any) => {
    refreshBattlefieldRuleEffects(g.seats, g.state)
    return deriveCardCharacteristics(c, g.state.continuousEffects ?? [], g.seats, g.state)
  }
  const ready = (id: string) => {
    const c = g.find(id)
    if (c) c.enteredTurnNumber = 0
    if (Array.isArray(g.state.cardsEnteredOrChangedControlThisTurn)) {
      g.state.cardsEnteredOrChangedControlThisTurn = g.state.cardsEnteredOrChangedControlThisTurn.filter((x: string) => x !== id)
    }
    return c
  }
  const combatDamage = (sourceCardId: string, targetSeatId: number, amount: number, sourceSeatId = 1) => {
    const src = g.find(sourceCardId)
    if (src) {
      const ch = chars(src)
      const subtypes = (String(ch.typeLine ?? '').split(/\s+[—-]\s+/)[1] ?? '').split(/\s+/).filter(Boolean).map((s: string) => s.toLocaleLowerCase('en'))
      g.state.prowlDamageThisTurn ??= []
      g.state.prowlDamageThisTurn.push({ seatId: sourceSeatId, cardId: sourceCardId, subtypes, changeling: false, commander: false })
    }
    g.trigger([{
      type: 'damage-dealt',
      sourceCardId,
      sourceControllerSeatId: sourceSeatId,
      sourceIsCreature: true,
      targetSeatId,
      targetControllerSeatId: targetSeatId,
      amount,
      combatDamage: true,
    }])
  }
  return { ...g, answer, drain, addHand, addGrave, addExile, addDeck, setMana, castFromZone, discard, drawMiracle, chars, ready, combatDamage }
}

describe('P6.3A: Catalog & Client-Cast Conformance (83 cards)', () => {
  it('loads all 83 cards with valid definitions and client-cast summaries', () => {
    expect(P6_3A_NAMES.length).toBe(83)
    const g = table()
    for (const name of P6_3A_NAMES) {
      const c = cards.get(name)
      expect(c, `catalog missing ${name}`).toBeTruthy()
      const def = getCardSpellDefinition(c)
      expect(def, `spell definition missing for ${name}`).toBeTruthy()
      const handId = `check-${name}`
      const handCard = g.addHand(1, name, handId)
      const summary = getZoneSpellSummary(handCard, g.seats, g.state, g.seats[0], 'hand')
      expect(summary, `zone spell summary missing for ${name}`).toBeTruthy()
    }
  })
})

describe('P6.3A Cluster 1: Convoke & Delve References (#1-#6)', () => {
  it('#1 Ethereal Forager: delves instant linked and returns it to hand on attack', () => {
    const g = table()
    g.addGrave(1, 'Opt', 'gy-opt')
    g.addGrave(1, 'Grizzly Bears', 'gy-bear')
    g.addHand(1, 'Ethereal Forager', 'forager')
    g.setMana(1, { blue: 2, generic: 2 })
    const res = g.castFromZone(1, 'forager', 'hand', {}, { delveCardIds: ['gy-opt', 'gy-bear'] })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('forager')
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['gy-opt', 'gy-bear']))
    g.ready('forager')
    g.trigger([{ type: 'creature-attacks', cardId: 'forager', seatId: 1, defendingSeatId: 2 }])
    // Only gy-opt (instant) is legal to return, not gy-bear (creature).
    g.drain([['gy-opt']])
    expect(g.zone(1, 'handCards')).toContain('gy-opt')
    expect(g.zone(1, 'exileCards')).toContain('gy-bear')
  })

  it('#2 Everything Comes to Dust: spares creatures sharing a type with a convoker and exiles others + artifacts + enchantments', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'my-bear')
    g.put(2, 'Runeclaw Bear', 'opp-bear')
    g.put(2, 'Squire', 'opp-squire')
    g.put(2, 'Sol Ring', 'opp-ring')
    g.put(2, 'Glorious Anthem', 'opp-anthem')
    g.addHand(1, 'Everything Comes to Dust', 'dust')
    g.setMana(1, { white: 3, generic: 6 })
    const res = g.castFromZone(1, 'dust', 'hand', {}, { convokeCardIds: ['my-bear'] })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('my-bear')
    expect(g.zone(2, 'battlefieldCards')).toContain('opp-bear')
    expect(g.zone(2, 'battlefieldCards')).not.toContain('opp-squire')
    expect(g.zone(2, 'battlefieldCards')).not.toContain('opp-ring')
    expect(g.zone(2, 'battlefieldCards')).not.toContain('opp-anthem')
  })

  it('#3 Knight-Errant of Eos: reveals up to two creature cards with MV <= convoke count', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'c1')
    g.put(1, 'Squire', 'c2')
    g.addDeck(1, [
      ['Llanowar Elves', 'd-mv1'],
      ['Runeclaw Bear', 'd-mv2'],
      ['Serra Angel', 'd-mv5'],
      ['Forest', 'd-land'],
      ['Shock', 'd-inst'],
      ['Plains', 'd-land2'],
    ])
    g.addHand(1, 'Knight-Errant of Eos', 'knight')
    g.setMana(1, { white: 1, generic: 2 })
    const res = g.castFromZone(1, 'knight', 'hand', {}, { convokeCardIds: ['c1', 'c2'] })
    expect(res.ok, res.error).toBe(true)
    g.drain([['d-mv1', 'd-mv2']])
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d-mv1', 'd-mv2']))
    expect(g.zone(1, 'handCards')).not.toContain('d-mv5')
  })

  it('#4 Lethal Scheme: destroys target creature and each convoker connives', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'conv1')
    g.put(1, 'Squire', 'conv2')
    g.put(2, 'Serra Angel', 'victim')
    g.addDeck(1, [['Shock', 'draw1'], ['Forest', 'draw2']])
    g.addHand(1, 'Lethal Scheme', 'scheme')
    g.setMana(1, { black: 2 })
    const res = g.castFromZone(1, 'scheme', 'hand', { targetCardId: 'victim' }, { convokeCardIds: ['conv1', 'conv2'] })
    expect(res.ok, res.error).toBe(true)
    // First convoker discards nonland 'draw1' (+1/+1), second discards land 'draw2' (no counter)
    g.drain(['draw1', 'draw2'])
    expect(g.zone(2, 'battlefieldCards')).not.toContain('victim')
    expect(g.find('conv1').plusOneCounters ?? 0).toBe(1)
    expect(g.find('conv2').plusOneCounters ?? 0).toBe(0)
  })

  it('#5 Soulflayer: gains keywords from creature cards exiled with its delve ability', () => {
    const g = table()
    g.addGrave(1, 'Serra Angel', 'gy-angel')
    g.addExile(1, 'Raging Goblin', 'unrelated-goblin')
    g.addHand(1, 'Soulflayer', 'flayer')
    g.setMana(1, { black: 2, generic: 3 })
    const res = g.castFromZone(1, 'flayer', 'hand', {}, { delveCardIds: ['gy-angel'] })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    const ch = g.chars(g.find('flayer'))
    expect(ch.keywords).toContain('Flying')
    expect(ch.keywords).toContain('Vigilance')
    expect(ch.keywords).not.toContain('Haste')
  })

  it('#6 Zephyr Singer: puts a flying counter on each creature that convoked it', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'conv1')
    g.put(1, 'Squire', 'nonconv')
    g.addHand(1, 'Zephyr Singer', 'singer')
    g.setMana(1, { blue: 2, generic: 1 })
    const res = g.castFromZone(1, 'singer', 'hand', {}, { convokeCardIds: ['conv1'] })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find('conv1').flyingCounters ?? 0).toBe(1)
    expect(g.find('nonconv').flyingCounters ?? 0).toBe(0)
  })
})

describe('P6.3A Cluster 2: Emerge (#7-#12)', () => {
  it('#7 Adipose Offspring: creates 1 Alien normally or toughness-many Aliens when emerged', () => {
    const g = table()
    g.run('Adipose Offspring')
    expect(g.tokens(1, 'Alien').length).toBe(1)

    const g2 = table()
    g2.put(1, 'Wall of Omens', 'wall') // 0/4, MV 2
    g2.addHand(1, 'Adipose Offspring', 'adipose')
    g2.setMana(1, { white: 1, generic: 3 }) // {5}{W} reduced by 2 = {3}{W}
    const res = g2.castFromZone(1, 'adipose', 'hand', {}, { emergeSacrificeCardId: 'wall' })
    expect(res.ok, res.error).toBe(true)
    g2.drain()
    expect(g2.tokens(1, 'Alien').length).toBe(4)
  })

  it('#8 Crabomination: emerges from an artifact and exiles 3 opponent zones for a free cast', () => {
    const g = table()
    g.put(1, 'Mind Stone', 'stone') // artifact MV 2
    g.addDeck(2, [['Shock', 'opp-top']])
    g.addGrave(2, 'Opt', 'opp-gy')
    g.addHand(2, 'Lightning Bolt', 'opp-hand')
    g.addHand(1, 'Crabomination', 'crab')
    g.setMana(1, { black: 2, generic: 3 }) // {5}{B}{B} - 2 = {3}{B}{B}
    const res = g.castFromZone(1, 'crab', 'hand', {}, { emergeSacrificeCardId: 'stone' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    // Target opponent (seat 2), then decline free cast offer
    g.drain(['2', { value: 'decline' }])
    expect(g.zone(1, 'graveyardCards')).toContain('stone')
    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['opp-top', 'opp-gy', 'opp-hand']))
  })

  it('#9 Distended Mindbender: cast trigger reveals opponent hand and discards MV<=3 nonland and MV>=4 card', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'fodder') // MV 2
    g.addHand(2, 'Shock', 'low-card')
    g.addHand(2, 'Opt', 'low-card-2')
    g.addHand(2, 'Serra Angel', 'high-card')
    g.addHand(2, 'Shivan Dragon', 'high-card-2')
    g.addHand(2, 'Forest', 'land-card')
    g.addHand(1, 'Distended Mindbender', 'bender')
    g.setMana(1, { black: 2, generic: 3 }) // {5}{B}{B} - 2 = {3}{B}{B}
    const res = g.castFromZone(1, 'bender', 'hand', {}, { emergeSacrificeCardId: 'fodder' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['2', ['low-card'], ['high-card']])
    expect(g.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['low-card', 'high-card']))
    expect(g.zone(2, 'handCards')).toContain('land-card')
  })

  it('#10 Ecological Appreciation: searches library+graveyard for distinct creatures MV<=X, opponent shuffles 2, rest enter, spell exiled', () => {
    const g = table()
    g.addDeck(1, [['Grizzly Bears', 'c1'], ['Squire', 'c2'], ['Llanowar Elves', 'c3']])
    g.addGrave(1, 'Runeclaw Bear', 'c4')
    g.addHand(1, 'Ecological Appreciation', 'eco')
    g.setMana(1, { green: 1, generic: 4 }) // X=2 + {2}{G}
    const res = g.castFromZone(1, 'eco', 'hand', {}, { xValue: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain([['c1', 'c2', 'c3', 'c4'], ['c1', 'c2']])
    expect(g.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['c3', 'c4']))
    expect(g.zone(1, 'mainDeck')).toEqual(expect.arrayContaining(['c1', 'c2']))
    expect(g.zone(1, 'exileCards')).toContain('eco')
  })

  it('#11 Foul Emissary: ETB digs top 4 for creature, and sacrificing for emerge creates 3/2 Eldrazi Horror', () => {
    const g = table()
    g.addDeck(1, [['Squire', 'found-crea'], ['Forest', 'l1'], ['Island', 'l2'], ['Shock', 'i1']])
    g.run('Foul Emissary', {}, {}, [['found-crea']])
    expect(g.zone(1, 'handCards')).toContain('found-crea')
    const emissary = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Foul Emissary')
    g.addHand(1, 'Distended Mindbender', 'bender')
    g.setMana(1, { black: 2, generic: 2 }) // {5}{B}{B} - 3 = {2}{B}{B}
    const res = g.castFromZone(1, 'bender', 'hand', {}, { emergeSacrificeCardId: emissary.id })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['2'])
    expect(g.tokens(1, 'Eldrazi Horror').length).toBe(1)
  })

  it('#12 Ochre Jelly: enters with X counters, splits at end step with half rounded down when >=2 counters', () => {
    const g = table()
    g.addHand(1, 'Ochre Jelly', 'jelly')
    g.setMana(1, { green: 1, generic: 5 })
    const res = g.castFromZone(1, 'jelly', 'hand', {}, { xValue: 5 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find('jelly').plusOneCounters).toBe(5)
    g.kill('jelly')
    g.drain()
    // Fire end-step-begins for delayed trigger
    g.trigger([{ type: 'end-step-begins', seatId: 1 }])
    g.drain()
    const copies = g.tokens(1, 'Ochre Jelly')
    expect(copies.length).toBe(1)
    expect(copies[0].plusOneCounters).toBe(2) // floor(5/2) = 2
  })
})

describe('P6.3A Cluster 3: Madness (#13-#18)', () => {
  it("#13 Avacyn's Judgment: divides 2 normally and X when cast for madness", () => {
    const g = table()
    g.addHand(1, "Avacyn's Judgment", 'avacyn')
    const disc = g.discard(1, 'avacyn')
    expect(disc.ok, disc.error).toBe(true)
    expect(g.seats[0].pendingMadness?.card?.id).toBe('avacyn')
    g.setMana(1, { red: 1, generic: 4 })
    const castRes = g.castFromZone(1, 'avacyn', 'madness', {
      targetSeatIds: [2], divisions: [4],
    }, { xValue: 4 })
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(36)
  })

  it('#14 Falkenrath Gorger: grants madness (equal to mana cost) to Vampire cards you own', () => {
    const g = table()
    g.put(1, 'Falkenrath Gorger', 'gorger')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.addHand(1, 'Vampire Interloper', 'vamp')
    g.addHand(1, 'Grizzly Bears', 'bear')
    const d1 = g.discard(1, 'vamp')
    expect(d1.ok, d1.error).toBe(true)
    expect(g.seats[0].pendingMadness?.card?.id).toBe('vamp')
    g.seats[0].pendingMadness = null
    const d2 = g.discard(1, 'bear')
    expect(d2.ok).toBe(false)
  })

  it('#15 From Under the Floorboards: makes 3 Zombies + 3 life normally, or X when cast via madness', () => {
    const g = table()
    g.run('From Under the Floorboards')
    expect(g.tokens(1, 'Zombie').length).toBe(3)
    expect(g.seats[0].lifeTotal).toBe(43)

    const g2 = table()
    g2.addHand(1, 'From Under the Floorboards', 'floor')
    g2.discard(1, 'floor')
    g2.setMana(1, { black: 2, generic: 4 })
    const res = g2.castFromZone(1, 'floor', 'madness', {}, { xValue: 4 })
    expect(res.ok, res.error).toBe(true)
    g2.drain()
    expect(g2.tokens(1, 'Zombie').length).toBe(4)
    expect(g2.seats[0].lifeTotal).toBe(44)
  })

  it('#16 Grip of Chaos: triggers on a single-target spell and reselects target randomly among legal targets', () => {
    const g = table()
    g.put(1, 'Grip of Chaos', 'grip')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.addHand(1, 'Lightning Bolt', 'bolt')
    g.setMana(1, { red: 1 })
    const res = g.castFromZone(1, 'bolt', 'hand', { targetCardId: 'opp-bear' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    // Grip of Chaos trigger should be on the stack above Lightning Bolt!
    expect(g.state.stack.some((s: any) => s.sourceCardId === 'grip')).toBe(true)
    g.drain()
    // Either opp-bear died or one of the two seats took 3 damage
    const dealtSomewhere = !g.zone(2, 'battlefieldCards').includes('opp-bear') || g.seats[0].lifeTotal === 37 || g.seats[1].lifeTotal === 37
    expect(dealtSomewhere).toBe(true)
  })

  it('#17 Shadowgrange Archfiend: madness costs {2}{B} + 8 life, ETB makes opponents sac greatest power and gains that life', () => {
    const g = table()
    g.put(2, 'Squire', 'small') // 1/2
    g.put(2, 'Shivan Dragon', 'big') // 5/5
    g.addHand(1, 'Shadowgrange Archfiend', 'archfiend')
    g.discard(1, 'archfiend')
    g.setMana(1, { black: 1, generic: 2 })
    const res = g.castFromZone(1, 'archfiend', 'madness')
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].lifeTotal).toBe(32) // paid 8 life
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('big')
    expect(g.zone(2, 'battlefieldCards')).toContain('small')
    expect(g.seats[0].lifeTotal).toBe(37) // gained 5 life
  })

  it('#18 Welcome to the Fold: steals toughness<=2 normally and toughness<=X via madness', () => {
    const g = table()
    g.put(2, 'Serra Angel', 'angel') // 4/4
    g.addHand(1, 'Welcome to the Fold', 'welcome')
    g.discard(1, 'welcome')
    g.setMana(1, { blue: 2, generic: 4 })
    const res = g.castFromZone(1, 'welcome', 'madness', { targetCardId: 'angel' }, { xValue: 4 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seatOf('angel')).toBe(1)
  })
})

describe('P6.3A Cluster 4: Cascade (#19-#23)', () => {
  it('#19 Abaddon the Despoiler: grants cascade to hand spells with MV <= opponent life lost during your turn', () => {
    const g = table()
    g.put(1, 'Abaddon the Despoiler', 'abaddon')
    g.seats[1].lifeTotal = 37
    g.state.lifeLostBySeatThisTurn = { 2: 3 }
    g.addDeck(1, [['Forest', 'l1'], ['Shock', 'hit-mv1']])
    g.addHand(1, 'Divination', 'div') // MV 3
    g.setMana(1, { blue: 1, generic: 2 })
    const res = g.castFromZone(1, 'div', 'hand')
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    expect(g.state.stack.some((s: any) => /cascade/i.test(s.label ?? ''))).toBe(true)
    g.drain(['bottom'])
  })

  it('#20 Averna, the Chaos Bloom: puts an exiled land from cascade onto battlefield tapped before cast decision', () => {
    const g = table()
    g.put(1, 'Averna, the Chaos Bloom', 'averna')
    g.put(1, 'Abaddon the Despoiler', 'abaddon')
    g.state.lifeLostBySeatThisTurn = { 2: 4 }
    g.addDeck(1, [['Forest', 'casc-land'], ['Shock', 'casc-spell']])
    g.addHand(1, 'Divination', 'div')
    g.setMana(1, { blue: 1, generic: 2 })
    const res = g.castFromZone(1, 'div', 'hand')
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['casc-land', 'bottom'])
    expect(g.zone(1, 'battlefieldCards')).toContain('casc-land')
    expect(g.find('casc-land').rotation).toBe(90)
  })

  it('#21 Bloodbraid Marauder: cascades only with delirium (4+ card types in graveyard)', () => {
    const g = table()
    g.addDeck(1, [['Shock', 'hit']])
    g.addHand(1, 'Bloodbraid Marauder', 'bm1')
    g.setMana(1, { red: 1, generic: 1 })
    const r1 = g.castFromZone(1, 'bm1', 'hand')
    expect(r1.ok, r1.error).toBe(true)
    expect(g.state.stack.some((s: any) => /cascade/i.test(s.label ?? ''))).toBe(false)
    g.drain()

    // Now add 4 card types to graveyard
    g.addGrave(1, 'Forest', 'g1') // Land
    g.addGrave(1, 'Grizzly Bears', 'g2') // Creature
    g.addGrave(1, 'Opt', 'g3') // Instant
    g.addGrave(1, 'Sol Ring', 'g4') // Artifact
    g.addHand(1, 'Bloodbraid Marauder', 'bm2')
    g.setMana(1, { red: 1, generic: 1 })
    const r2 = g.castFromZone(1, 'bm2', 'hand')
    expect(r2.ok, r2.error).toBe(true)
    g.trigger(r2.events ?? [])
    expect(g.state.stack.some((s: any) => /cascade/i.test(s.label ?? ''))).toBe(true)
    g.drain(['bottom'])
  })

  it('#22 Samut, Tyrant of Naktamun: gives your instants/sorceries split second, blocking responses', () => {
    const g = table()
    g.put(1, 'Samut, Tyrant of Naktamun', 'samut')
    g.addHand(1, 'Lightning Bolt', 'bolt')
    g.addHand(2, 'Counterspell', 'cs')
    g.setMana(1, { red: 1 })
    g.setMana(2, { blue: 2 })
    const r1 = g.castFromZone(1, 'bolt', 'hand', { targetSeatId: 2 })
    expect(r1.ok, r1.error).toBe(true)
    g.state.prioritySeatId = 2
    const r2 = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(r2.ok).toBe(false)
    expect(r2.error).toMatch(/split second/i)
  })

  it('#23 Wild-Magic Sorcerer: first spell cast from exile each turn has cascade, second does not', () => {
    const g = table()
    g.put(1, 'Wild-Magic Sorcerer', 'wms')
    g.addDeck(1, [['Shock', 'casc1'], ['Opt', 'casc2']])
    g.addExile(1, 'Divination', 'ex1', { landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'game', allowNormalMana: true } })
    g.addExile(1, 'Divination', 'ex2', { landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'game', allowNormalMana: true } })
    g.setMana(1, { blue: 2, generic: 4 })
    const r1 = g.castFromZone(1, 'ex1', 'landImpulse')
    expect(r1.ok, r1.error).toBe(true)
    g.trigger(r1.events ?? [])
    expect(g.state.stack.some((s: any) => /cascade/i.test(s.label ?? ''))).toBe(true)
    g.drain(['bottom'])

    g.setMana(1, { blue: 2, generic: 4 })
    const r2 = g.castFromZone(1, 'ex2', 'landImpulse')
    expect(r2.ok, r2.error).toBe(true)
    g.trigger(r2.events ?? [])
    expect(g.state.stack.some((s: any) => /cascade/i.test(s.label ?? ''))).toBe(false)
  })
})

describe('P6.3A Cluster 5: Miracle (#24-#28)', () => {
  it('#24 Aminatou, Veil Piercer: grants miracle (cost reduced by {4}) to enchantment cards drawn first', () => {
    const g = table()
    g.put(1, 'Aminatou, Veil Piercer', 'aminatou')
    g.addDeck(1, [['Glorious Anthem', 'anthem']]) // {1}{W}{W} -> miracle {W}{W}
    const drawRes = g.drawMiracle(1)
    expect(drawRes.ok).toBe(true)
    expect(drawRes.miracleCardId).toBe('anthem')
    g.setMana(1, { white: 2 }) // reduced by {4} -> only {W}{W}
    const castRes = g.castFromZone(1, 'anthem', 'effect')
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('anthem')
  })

  it('#25 Bonfire of the Damned: Miracle {X}{R} deals X to target player and their creatures without double-charging X', () => {
    const g = table()
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.addDeck(1, [['Bonfire of the Damned', 'bonfire']])
    const drawRes = g.drawMiracle(1)
    expect(drawRes.miracleCardId).toBe('bonfire')
    g.setMana(1, { red: 1, generic: 3 }) // {X}{R} with X=3 = 4 mana total (NOT 7!)
    const res = g.castFromZone(1, 'bonfire', 'effect', { targetSeatId: 2 }, { xValue: 3 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(37)
    expect(g.zone(2, 'battlefieldCards')).not.toContain('opp-bear')
  })

  it('#26 Entreat the Angels: Miracle {X}{W}{W} creates X 4/4 Flying Angels', () => {
    const g = table()
    g.addDeck(1, [['Entreat the Angels', 'entreat']])
    const drawRes = g.drawMiracle(1)
    expect(drawRes.miracleCardId).toBe('entreat')
    g.setMana(1, { white: 2, generic: 2 }) // X=2
    const res = g.castFromZone(1, 'entreat', 'effect', {}, { xValue: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.tokens(1, 'Angel').length).toBe(2)
  })

  it('#27 Entreat the Dead: Miracle {X}{B}{B} returns X target creatures from graveyard to battlefield', () => {
    const g = table()
    g.addGrave(1, 'Grizzly Bears', 'gy1')
    g.addGrave(1, 'Squire', 'gy2')
    g.addDeck(1, [['Entreat the Dead', 'edead']])
    const drawRes = g.drawMiracle(1)
    expect(drawRes.miracleCardId).toBe('edead')
    g.setMana(1, { black: 2, generic: 2 })
    const res = g.castFromZone(1, 'edead', 'effect', { targetCardIds: ['gy1', 'gy2'] }, { xValue: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['gy1', 'gy2']))
  })

  it('#28 Lorehold, the Historian: grants Miracle {2} to instants/sorceries and loots on opponent upkeep', () => {
    const g = table()
    g.put(1, 'Lorehold, the Historian', 'lorehold')
    g.addDeck(1, [['Lava Axe', 'axe'], ['Forest', 'draw2']]) // {4}{R} -> miracle {2}
    const drawRes = g.drawMiracle(1)
    expect(drawRes.miracleCardId).toBe('axe')
    g.setMana(1, { generic: 2 })
    const res = g.castFromZone(1, 'axe', 'effect', { targetSeatId: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(35)
    // Opponent upkeep loot
    g.addHand(1, 'Plains', 'disc')
    g.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
    g.drain(['yes', 'disc'])
    expect(g.zone(1, 'graveyardCards')).toContain('disc')
    expect(g.zone(1, 'handCards')).toContain('draw2')
  })
})

describe('P6.3A Cluster 6: Splice Cost Parts (#29-#33)', () => {
  it("#29 Horobi's Whisper: splices onto Arcane by exiling 4 graveyard cards", () => {
    const g = table()
    g.put(1, 'Swamp', 'swamp')
    g.put(2, 'Grizzly Bears', 'victim')
    for (let i = 1; i <= 4; i += 1) g.addGrave(1, 'Forest', `gy${i}`)
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, "Horobi's Whisper", 'whisper')
    g.addDeck(1, [['Island', 'd1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'arcane', 'hand', {}, {
      spliceCardIds: ['whisper'],
      costs: { payments: [{ cardIds: ['gy1', 'gy2', 'gy3', 'gy4'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain(['victim'])
    expect(g.zone(2, 'battlefieldCards')).not.toContain('victim')
    expect(g.zone(1, 'exileCards').length).toBe(4)
  })

  it('#30 Hundred-Talon Strike: splices onto Arcane by tapping a white creature', () => {
    const g = table()
    g.put(1, 'Squire', 'wcrea')
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, 'Hundred-Talon Strike', 'hts')
    g.addDeck(1, [['Island', 'd1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'arcane', 'hand', {}, {
      spliceCardIds: ['hts'],
      costs: { payments: [{ cardIds: ['wcrea'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain(['wcrea'])
    expect(g.find('wcrea').rotation).toBe(90)
    const ch = g.chars(g.find('wcrea'))
    expect(ch.power).toBe(2)
    expect(ch.keywords).toContain('First Strike')
  })

  it('#31 Roar of Jukai: splices onto Arcane by giving an opponent 5 life', () => {
    const g = table()
    g.put(1, 'Forest', 'forest')
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, 'Roar of Jukai', 'roar')
    g.addDeck(1, [['Island', 'd1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'arcane', 'hand', {}, {
      spliceCardIds: ['roar'],
      costs: { payments: [{ seatId: 2 }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(45)
  })

  it('#32 Torrent of Stone: splices onto Arcane by sacrificing two Mountains and deals 4 damage', () => {
    const g = table()
    g.put(1, 'Mountain', 'm1')
    g.put(1, 'Mountain', 'm2')
    g.put(2, 'Serra Angel', 'angel')
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, 'Torrent of Stone', 'torrent')
    g.addDeck(1, [['Island', 'd1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'arcane', 'hand', {}, {
      spliceCardIds: ['torrent'],
      costs: { payments: [{ cardIds: ['m1', 'm2'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain(['angel'])
    expect(g.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2']))
    expect(g.zone(2, 'battlefieldCards')).not.toContain('angel')
  })

  it('#33 Veil of Secrecy: splices onto Arcane by returning a blue creature and grants shroud + unblockable', () => {
    const g = table()
    g.put(1, 'Zephyr Singer', 'ucrea')
    g.put(1, 'Grizzly Bears', 'bear')
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, 'Veil of Secrecy', 'veil')
    g.addDeck(1, [['Island', 'd1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'arcane', 'hand', {}, {
      spliceCardIds: ['veil'],
      costs: { payments: [{ cardIds: ['ucrea'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain(['bear'])
    expect(g.zone(1, 'handCards')).toContain('ucrea')
    const ch = g.chars(g.find('bear'))
    expect(ch.keywords).toContain('Shroud')
    expect(ch.keywords).toContain("Can't be blocked")
  })
})

describe('P6.3A Cluster 7: Overload (#34-#37)', () => {
  it('#34 Counterflux: overloaded counters all opponent spells on the stack', () => {
    const g = table()
    g.addHand(2, 'Opt', 'opp1')
    g.addHand(2, 'Shock', 'opp2')
    g.addHand(1, 'Counterflux', 'flux')
    g.setMana(2, { blue: 1, red: 1 })
    g.state.prioritySeatId = 2
    expect(g.castFromZone(2, 'opp1', 'hand').ok).toBe(true)
    expect(g.castFromZone(2, 'opp2', 'hand', { targetSeatId: 1 }).ok).toBe(true)
    g.state.prioritySeatId = 1
    g.setMana(1, { blue: 2, red: 1, generic: 1 })
    const res = g.castFromZone(1, 'flux', 'hand', {}, { overload: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'graveyardCards')).toEqual(expect.arrayContaining(['opp1', 'opp2']))
    expect(g.seats[0].lifeTotal).toBe(40)
  })

  it('#35 Eldritch Immunity: overloaded gives all creatures you control protection from each color', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(1, 'Squire', 'b2')
    g.addHand(1, 'Eldritch Immunity', 'ei')
    g.setMana(1, { colorless: 1, generic: 4 })
    const res = g.castFromZone(1, 'ei', 'hand', {}, { overload: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.chars(g.find('b1')).protections).toEqual(expect.arrayContaining(['white', 'blue', 'black', 'red', 'green']))
    expect(g.chars(g.find('b2')).protections).toEqual(expect.arrayContaining(['white', 'blue', 'black', 'red', 'green']))
  })

  it('#36 Spectacular Showdown: overloaded puts double strike counter on and goads each creature', () => {
    const g = table()
    g.put(2, 'Grizzly Bears', 'ob1')
    g.put(2, 'Squire', 'ob2')
    g.addHand(1, 'Spectacular Showdown', 'ss')
    g.setMana(1, { red: 3, generic: 4 })
    const res = g.castFromZone(1, 'ss', 'hand', {}, { overload: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find('ob1').doubleStrikeCounters).toBe(1)
    expect(g.find('ob2').doubleStrikeCounters).toBe(1)
  })

  it('#37 Street Spasm: overloaded {X}{X}{R}{R} deals X to each non-flying opponent creature', () => {
    const g = table()
    g.put(2, 'Grizzly Bears', 'ground1')
    g.put(2, 'Squire', 'ground2')
    g.put(2, 'Serra Angel', 'flyer')
    g.addHand(1, 'Street Spasm', 'spasm')
    g.setMana(1, { red: 2, generic: 4 }) // X=2 -> 2*2 generic + RR = 6 mana
    const res = g.castFromZone(1, 'spasm', 'hand', {}, { overload: true, xValue: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('ground1')
    expect(g.zone(2, 'battlefieldCards')).not.toContain('ground2')
    expect(g.zone(2, 'battlefieldCards')).toContain('flyer')
  })
})

describe('P6.3A Cluster 8: Sneak (#38-#41)', () => {
  it('#38 Karai, Future of the Foot: combat damage returns gy creature to battlefield if sneak paid this turn, else hand', () => {
    const g = table()
    g.put(1, 'Squire', 'atk')
    g.ready('atk')
    g.addGrave(1, 'Serra Angel', 'gy-angel')
    g.addHand(1, 'Karai, Future of the Foot', 'karai')
    g.state.step = 'declareBlockers'
    g.state.blockersFinalized = true
    g.state.attackers = [{ cardId: 'atk', defenderSeatId: 2 }]
    g.setMana(1, { white: 1, black: 1, generic: 2 })
    const res = g.castFromZone(1, 'karai', 'hand', {}, { sneak: true, sneakReturnCardId: 'atk' })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    g.combatDamage('karai', 2, 3, 1)
    g.drain(['gy-angel'])
    expect(g.zone(1, 'battlefieldCards')).toContain('gy-angel')
  })

  it('#39 Leonardo, Leader in Blue: gives creatures +2/+0 on sneak ETB and activates for first strike', () => {
    const g = table()
    g.put(1, 'Squire', 'atk')
    g.put(1, 'Grizzly Bears', 'ally')
    g.addHand(1, 'Leonardo, Leader in Blue', 'leo')
    g.state.step = 'declareBlockers'
    g.state.blockersFinalized = true
    g.state.attackers = [{ cardId: 'atk', defenderSeatId: 2 }]
    g.setMana(1, { white: 2, generic: 3 })
    const res = g.castFromZone(1, 'leo', 'hand', {}, { sneak: true, sneakReturnCardId: 'atk' })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.chars(g.find('ally')).power).toBe(4)
    g.act('leo')
    expect(g.chars(g.find('leo')).keywords).toContain('First Strike')
  })

  it('#40 Ninja Teen: Class levels 1-3 including granting Sneak {3}{B} to graveyard creatures', () => {
    const g = table()
    g.put(1, 'Ninja Teen', 'nt')
    g.put(1, 'Squire', 's1')
    g.kill('s1')
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(39) // Level 1 trigger
    g.act('nt', { index: 0 }) // Level 2
    g.put(1, 'Grizzly Bears', 'b1')
    expect(g.chars(g.find('b1')).power).toBe(3)
    expect(g.chars(g.find('b1')).keywords).toContain('Menace')
    g.act('nt', { index: 1 }) // Level 3
    g.addGrave(1, 'Serra Angel', 'gy-angel')
    g.state.step = 'declareBlockers'
    g.state.blockersFinalized = true
    g.state.attackers = [{ cardId: 'b1', defenderSeatId: 2 }]
    g.setMana(1, { black: 1, generic: 3 })
    const sneakRes = g.castFromZone(1, 'gy-angel', 'graveyard', {}, { sneak: true, sneakReturnCardId: 'b1' })
    expect(sneakRes.ok, sneakRes.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('gy-angel')
  })

  it('#41 Turncoat Kunoichi: exiles until leaves normally, or permanently when sneaked', () => {
    const g = table()
    g.put(1, 'Squire', 'atk')
    g.put(2, 'Serra Angel', 'opp-angel')
    g.addHand(1, 'Turncoat Kunoichi', 'tk')
    g.state.step = 'declareBlockers'
    g.state.blockersFinalized = true
    g.state.attackers = [{ cardId: 'atk', defenderSeatId: 2 }]
    g.setMana(1, { white: 1, black: 1, generic: 2 })
    const res = g.castFromZone(1, 'tk', 'hand', {}, { sneak: true, sneakReturnCardId: 'atk' })
    expect(res.ok, res.error).toBe(true)
    g.drain(['opp-angel'])
    expect(g.zone(2, 'exileCards')).toContain('opp-angel')
    g.kill('tk')
    g.drain()
    // Permanently exiled because sneak was paid!
    expect(g.zone(2, 'exileCards')).toContain('opp-angel')
  })
})

describe('P6.3A Cluster 9: Split Second (#42-#45)', () => {
  it('#42 In Too Deep: has split second and turns enchanted creature into a colorless Clue artifact', () => {
    const g = table()
    g.put(2, 'Serra Angel', 'angel')
    g.addHand(1, 'In Too Deep', 'deep')
    g.addHand(2, 'Counterspell', 'cs')
    g.setMana(1, { blue: 2 })
    g.setMana(2, { blue: 2 })
    const r1 = g.castFromZone(1, 'deep', 'hand', { targetCardId: 'angel' })
    expect(r1.ok, r1.error).toBe(true)
    g.state.prioritySeatId = 2
    const r2 = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(r2.ok).toBe(false)
    expect(r2.error).toMatch(/split second/i)
    g.drain()
    const ch = g.chars(g.find('angel'))
    expect(ch.typeLine).toMatch(/Artifact/i)
    expect(ch.typeLine).toMatch(/Clue/i)
    expect(ch.typeLine).not.toMatch(/Creature/i)
    expect(ch.colors).toEqual([])
  })

  it('#43 Molten Disaster: gains split second only when kicked and damages non-flying creatures + players', () => {
    const g = table()
    g.put(2, 'Grizzly Bears', 'bear')
    g.put(2, 'Serra Angel', 'angel')
    g.addHand(1, 'Molten Disaster', 'md')
    g.addHand(2, 'Counterspell', 'cs')
    g.setMana(1, { red: 3, generic: 2 }) // {X}{R}{R} + kicker {R} with X=2
    g.setMana(2, { blue: 2 })
    const r1 = g.castFromZone(1, 'md', 'hand', {}, { xValue: 2, costs: { optional: ['kicker'] } })
    expect(r1.ok, r1.error).toBe(true)
    g.state.prioritySeatId = 2
    const r2 = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(r2.ok).toBe(false)
    expect(r2.error).toMatch(/split second/i)
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('bear')
    expect(g.zone(2, 'battlefieldCards')).toContain('angel')
    expect(g.seats[0].lifeTotal).toBe(38)
    expect(g.seats[1].lifeTotal).toBe(38)
  })

  it('#44 Shadow the Hedgehog: grants split second if artifact mana spent and draws on haste creature death', () => {
    const g = table()
    g.put(1, 'Shadow the Hedgehog', 'shadow')
    g.put(1, 'Sol Ring', 'ring')
    g.put(1, 'Raging Goblin', 'gob')
    g.kill('gob')
    g.addDeck(1, [['Plains', 'draw1']])
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('draw1')

    // Tap Sol Ring for colorless artifact mana (without resetting manaCounters to 20!), cast Divination
    g.setMana(1, { blue: 1 })
    const tapRing: any = activateLandAbility(g.seats, g.state, 1, 'ring', 0)
    expect(tapRing.ok, tapRing.error).toBe(true)
    g.addHand(1, 'Divination', 'div')
    g.addHand(2, 'Counterspell', 'cs')
    g.setMana(2, { blue: 2 })
    const r1 = g.castFromZone(1, 'div', 'hand')
    expect(r1.ok, r1.error).toBe(true)
    g.state.prioritySeatId = 2
    const r2 = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(r2.ok).toBe(false)
    expect(r2.error).toMatch(/split second/i)
  })

  it('#45 Sudden Substitution: exchanges control of target noncreature spell and target creature, new controller may retarget', () => {
    const g = table()
    g.put(1, 'Squire', 'my-squire')
    g.addHand(2, 'Lightning Bolt', 'opp-bolt')
    g.addHand(1, 'Sudden Substitution', 'sub')
    g.setMana(2, { red: 1 })
    g.state.prioritySeatId = 2
    const boltRes = g.castFromZone(2, 'opp-bolt', 'hand', { targetSeatId: 1 })
    expect(boltRes.ok, boltRes.error).toBe(true)
    g.state.prioritySeatId = 1
    g.setMana(1, { blue: 2, generic: 2 })
    const subRes = g.castFromZone(1, 'sub', 'hand', {
      targetGroups: [{ stackObjectId: boltRes.stackObject.id }, { cardId: 'my-squire' }],
    })
    expect(subRes.ok, subRes.error).toBe(true)
    // Seat 1 now controls opp-bolt and retargets it at Seat 2!
    g.drain(['seat:2'])
    expect(g.seatOf('my-squire')).toBe(2)
    expect(g.seats[1].lifeTotal).toBe(37)
    expect(g.seats[0].lifeTotal).toBe(40)
  })
})

describe('P6.3A Cluster 10: Teamwork & Cleave (#46-#48)', () => {
  it('#46 Agent Maria Hill: triggers when tapped to pay a teamwork cost', () => {
    const g = table()
    g.put(1, 'Agent Maria Hill', 'maria')
    g.put(1, 'Grizzly Bears', 'bear')
    g.addDeck(1, [['Plains', 'd1']])
    g.addHand(1, 'Beast Mode', 'bm')
    g.setMana(1, { green: 1, generic: 1 })
    const res = g.castFromZone(1, 'bm', 'hand', { targetCardId: 'bear' }, { teamworkCardIds: ['maria'] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.find('maria').plusOneCounters).toBe(1)
    expect(g.zone(1, 'handCards')).toContain('d1')
  })

  it("#47 Alchemist's Gambit: cleaved gives extra turn without end-step lose trigger and exiles itself", () => {
    const g = table()
    g.addHand(1, "Alchemist's Gambit", 'gambit')
    g.setMana(1, { blue: 2, red: 1, generic: 4 })
    const res = g.castFromZone(1, 'gambit', 'hand', {}, { costs: { alternative: 0 } })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('gambit')
    expect((g.state.extraTurnSeatIds ?? []).length).toBeGreaterThan(0)
    expect((g.state.delayedTriggers ?? []).length).toBe(0)
  })

  it('#48 Lantern Flare: normal uses creature count, cleaved {X}{R}{W} uses announced X', () => {
    const g = table()
    g.put(2, 'Serra Angel', 'angel') // 4/4
    g.addHand(1, 'Lantern Flare', 'flare')
    g.setMana(1, { red: 1, white: 1, generic: 4 }) // X=4 with 0 creatures controlled
    const res = g.castFromZone(1, 'flare', 'hand', { targetCardId: 'angel' }, { costs: { alternative: 0 }, xValue: 4 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('angel')
    expect(g.seats[0].lifeTotal).toBe(44)
  })
})

describe('P6.3A Cluster 11: Demonstrate (#49-#51)', () => {
  it('#49 Silverquill Lecturer: grants demonstrate to creature spells you cast', () => {
    const g = table()
    g.put(1, 'Silverquill Lecturer', 'lec')
    g.addHand(1, 'Grizzly Bears', 'bear')
    g.setMana(1, { green: 1, generic: 1 })
    const res = g.castFromZone(1, 'bear', 'hand')
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    expect(g.state.stack.some((s: any) => /demonstrate/i.test(s.label ?? ''))).toBe(true)
    g.drain(['yes'])
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears').length).toBe(2)
    expect(g.seats[1].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears').length).toBe(1)
  })

  it('#50 The Twelfth Doctor: grants demonstrate to first spell cast not from hand and grows when you copy a spell', () => {
    const g = table()
    g.put(1, 'The Twelfth Doctor', 'doc')
    g.addExile(1, 'Opt', 'ex-opt', { landImpulsePermission: { controllerSeatId: 1, kind: 'play', duration: 'game', allowNormalMana: true } })
    g.addDeck(1, [['Plains', 'd1'], ['Island', 'd2']])
    g.addDeck(2, [['Forest', 'od1']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'ex-opt', 'landImpulse')
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    expect(g.state.stack.some((s: any) => /demonstrate/i.test(s.label ?? ''))).toBe(true)
    g.drain(['yes'])
    expect(g.find('doc').plusOneCounters ?? 0).toBeGreaterThanOrEqual(1)
  })

  it('#51 Transforming Flourish: demonstrates and destroys opponent creature then exiles until nonland with free cast', () => {
    const g = table()
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.addDeck(2, [['Forest', 'land1'], ['Squire', 'hit-crea']])
    g.addHand(1, 'Transforming Flourish', 'tf')
    g.setMana(1, { red: 1, generic: 2 })
    const res = g.castFromZone(1, 'tf', 'hand', { targetCardId: 'opp-bear' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    // Decline demonstrate copy so we test the base resolution cleanly
    g.drain(['no'])
    expect(g.zone(2, 'battlefieldCards')).not.toContain('opp-bear')
    expect(g.zone(2, 'exileCards')).toContain('hit-crea')
    expect(g.seats[1].exileCards.find((c: any) => c.id === 'hit-crea')?.landImpulsePermission?.free).toBe(true)
  })
})

describe('P6.3A Cluster 12: Remaining Structural Keywords (#52-#83)', () => {
  it('#52 Rassilon, the War President: upkeep impulse + grants conspire to noncreature spells from exile', () => {
    const g = table()
    g.put(1, 'Rassilon, the War President', 'rass')
    g.put(1, 'Raging Goblin', 'r1')
    g.put(1, 'Raging Goblin', 'r2')
    g.addDeck(1, [['Lightning Bolt', 'ex-bolt']])
    g.trigger([{ type: 'upkeep-begins', seatId: 1, cardId: 'rass' }])
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(38)
    expect(g.zone(1, 'exileCards')).toContain('ex-bolt')
    g.setMana(1, { red: 1 })
    const res = g.castFromZone(1, 'ex-bolt', 'landImpulse', { targetSeatId: 2 }, { conspireCardIds: ['r1', 'r2'] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(34) // 3 + 3 from conspire copy
  })

  it('#53 Wort, the Raidmother: creates 2 Goblin Warriors and grants conspire to red/green instants and sorceries', () => {
    const g = table()
    g.run('Wort, the Raidmother', {}, { hybridManaPayments: ['red', 'green'] })
    const gobs = g.tokens(1, 'Goblin Warrior')
    expect(gobs.length).toBe(2)
    g.addHand(1, 'Lightning Bolt', 'bolt')
    g.setMana(1, { red: 1 })
    const res = g.castFromZone(1, 'bolt', 'hand', { targetSeatId: 2 }, { conspireCardIds: [gobs[0].id, gobs[1].id] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(34)
  })

  it('#54 Anhelo, the Painter: grants casualty 2 to the first instant/sorcery cast each turn', () => {
    const g = table()
    g.put(1, 'Anhelo, the Painter', 'anhelo')
    g.put(1, 'Grizzly Bears', 'fodder') // power 2
    g.addHand(1, 'Lightning Bolt', 'bolt')
    g.setMana(1, { red: 1 })
    const res = g.castFromZone(1, 'bolt', 'hand', { targetSeatId: 2 }, { casualtySacrificeCardId: 'fodder' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toContain('fodder')
    expect(g.seats[1].lifeTotal).toBe(34)
  })

  it('#55 Ashad, the Lone Cyberman: grants casualty 2 to first nonlegendary artifact spell and grows when you sac another creature', () => {
    const g = table()
    g.put(1, 'Ashad, the Lone Cyberman', 'ashad')
    g.put(1, 'Grizzly Bears', 'fodder')
    g.addHand(1, 'Mind Stone', 'stone')
    g.setMana(1, { generic: 2 })
    const res = g.castFromZone(1, 'stone', 'hand', {}, { casualtySacrificeCardId: 'fodder' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.find('ashad').plusOneCounters).toBe(1)
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Mind Stone').length).toBe(2)
  })

  it('#56 Back for Seconds: bargained returns one MV<=4 creature to battlefield and the other to hand', () => {
    const g = table()
    g.put(1, 'Sol Ring', 'ring')
    g.addGrave(1, 'Grizzly Bears', 'gy-bear') // MV 2
    g.addGrave(1, 'Shivan Dragon', 'gy-drag') // MV 6
    g.addHand(1, 'Back for Seconds', 'bfs')
    g.setMana(1, { black: 1, generic: 2 })
    const res = g.castFromZone(1, 'bfs', 'hand', { targetCardIds: ['gy-bear', 'gy-drag'] }, { bargainSacrificeCardId: 'ring' })
    expect(res.ok, res.error).toBe(true)
    g.drain([['gy-bear']])
    expect(g.zone(1, 'battlefieldCards')).toContain('gy-bear')
    expect(g.zone(1, 'handCards')).toContain('gy-drag')
  })

  it('#57 Brave the Wilds: bargained animates target land into 3/3 Elemental with haste and searches a basic land', () => {
    const g = table()
    g.put(1, 'Forest', 'land1')
    g.put(1, 'Sol Ring', 'ring')
    g.addDeck(1, [['Plains', 'basic-plains']])
    g.addHand(1, 'Brave the Wilds', 'brave')
    g.setMana(1, { green: 1 })
    const res = g.castFromZone(1, 'brave', 'hand', { targetCardIds: ['land1'] }, { bargainSacrificeCardId: 'ring' })
    expect(res.ok, res.error).toBe(true)
    g.drain(['basic-plains'])
    const ch = g.chars(g.find('land1'))
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.keywords).toContain('Haste')
    expect(g.zone(1, 'handCards')).toContain('basic-plains')
  })

  it("#58 Curator of Sun's Creation & #59 Hit the Mother Lode: discover 10 makes Treasure difference and Curator triggers once", () => {
    const g = table()
    g.put(1, "Curator of Sun's Creation", 'curator')
    g.addDeck(1, [['Divination', 'disc1'], ['Grizzly Bears', 'disc2']]) // MV 3 then MV 2
    g.addHand(1, 'Hit the Mother Lode', 'lode')
    g.setMana(1, { red: 3, generic: 4 })
    const res = g.castFromZone(1, 'lode', 'hand')
    expect(res.ok, res.error).toBe(true)
    // First discover puts MV-3 Divination into hand (7 treasures), Curator triggers once and discovers MV-2 Bears into hand!
    g.drain(['hand', 'hand'])
    expect(g.tokens(1, 'Treasure').length).toBe(7)
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['disc1', 'disc2']))
  })

  it('#60 Backdraft: deals floor(sorceryDamage/2) to a player who cast a sorcery this turn', () => {
    const g = table()
    g.addHand(2, 'Lava Axe', 'axe') // sorcery dealing 5
    g.setMana(2, { red: 1, generic: 4 })
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    const r1 = g.castFromZone(2, 'axe', 'hand', { targetSeatId: 1 })
    expect(r1.ok, r1.error).toBe(true)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(35)
    g.state.prioritySeatId = 1
    g.addHand(1, 'Backdraft', 'bd')
    g.setMana(1, { red: 1, generic: 1 })
    const r2 = g.castFromZone(1, 'bd', 'hand')
    expect(r2.ok, r2.error).toBe(true)
    g.drain(['2'])
    expect(g.seats[1].lifeTotal).toBe(38) // floor(5/2) = 2
  })

  it("#61 Prisoner's Dilemma: deals 4 for all silence, 8 for all snitch", () => {
    const g = table()
    g.run("Prisoner's Dilemma", {}, {}, ['silence'])
    expect(g.seats[1].lifeTotal).toBe(36)
    g.run("Prisoner's Dilemma", {}, {}, ['snitch'])
    expect(g.seats[1].lifeTotal).toBe(28)
  })

  it('#62 Escape Detection: freerunning returns a blue creature you control to cast without paying mana', () => {
    const g = table()
    g.put(1, 'Royal Assassin', 'assn')
    g.put(1, 'Zephyr Singer', 'ucrea')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.addDeck(1, [['Island', 'd1']])
    g.combatDamage('assn', 2, 1, 1)
    g.addHand(1, 'Escape Detection', 'ed')
    g.setMana(1, {})
    const res = g.castFromZone(1, 'ed', 'hand', { targetCardId: 'opp-bear' }, { freerunning: true, costs: { payments: [{ cardIds: ['ucrea'] }] } })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('ucrea')
    expect(g.zone(2, 'handCards')).toContain('opp-bear')
    expect(g.zone(1, 'handCards')).toContain('d1')
  })

  it('#63 Monastery Raid: freerunning {X}{R} exiles top X cards for play', () => {
    const g = table()
    g.put(1, 'Royal Assassin', 'assn')
    g.combatDamage('assn', 2, 1, 1)
    g.addDeck(1, [['Forest', 'd1'], ['Island', 'd2'], ['Plains', 'd3'], ['Swamp', 'd4']])
    g.addHand(1, 'Monastery Raid', 'raid')
    g.setMana(1, { red: 1, generic: 4 })
    const res = g.castFromZone(1, 'raid', 'hand', {}, { freerunning: true, xValue: 4 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['d1', 'd2', 'd3', 'd4']))
  })

  it('#64 Niv-Mizzet Reborn: reveals top 10 and chooses up to one card per exact 2-color pair', () => {
    const g = table()
    g.addDeck(1, [
      ['Azorius Charm', 'wu'],
      ['Boros Charm', 'rw'],
      ['Lightning Helix', 'rw2'],
      ['Shock', 'mono-r'],
      ['Forest', 'land'],
    ])
    g.run('Niv-Mizzet Reborn', {}, {}, ['wu', 'rw'])
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['wu', 'rw']))
    expect(g.zone(1, 'handCards')).not.toContain('mono-r')
  })

  it('#65 Niv-Mizzet, Supreme: grants jump-start to exact-2-color instants/sorceries in graveyard', () => {
    const g = table()
    g.put(1, 'Niv-Mizzet, Supreme', 'niv')
    g.addGrave(1, 'Lightning Helix', 'gy-helix')
    g.addGrave(1, 'Shock', 'gy-shock')
    g.addHand(1, 'Forest', 'disc')
    g.setMana(1, { red: 1, white: 1 })
    const okRes = g.castFromZone(1, 'gy-helix', 'jumpStart', { targetSeatId: 2 }, { discardCardId: 'disc' })
    expect(okRes.ok, okRes.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(37)
    expect(g.zone(1, 'exileCards')).toContain('gy-helix')

    // Monocolored Shock does NOT get jump-start
    g.addHand(1, 'Island', 'disc2')
    g.setMana(1, { red: 1 })
    const failRes = g.castFromZone(1, 'gy-shock', 'jumpStart', { targetSeatId: 2 }, { discardCardId: 'disc2' })
    expect(failRes.ok).toBe(false)
  })

  it('#66 Elrond, Master of Healing: scrying puts +1/+1 counters on up to X creatures, and opponent targeting draws', () => {
    const g = table()
    g.put(1, 'Elrond, Master of Healing', 'elrond')
    g.put(1, 'Grizzly Bears', 'bear')
    g.addDeck(1, [['Forest', 'd1'], ['Island', 'd2']])
    g.trigger([{ type: 'scry-completed', seatId: 1, cardsLookedAt: 1 }])
    g.drain([['bear']])
    expect(g.find('bear').plusOneCounters).toBe(1)

    // Opponent targets bear with +1/+1 counter -> Elrond triggers draw
    g.addHand(2, 'Shock', 'opp-shock')
    g.state.prioritySeatId = 2
    g.setMana(2, { red: 1 })
    const res = g.castFromZone(2, 'opp-shock', 'hand', { targetCardId: 'bear' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['yes'])
    expect(g.zone(1, 'handCards')).toContain('d1')
  })

  it('#67 Fall of the Titans: surge {X}{R} deals X to each of up to two targets after casting another spell', () => {
    const g = table()
    g.put(2, 'Serra Angel', 'angel')
    g.addHand(1, 'Opt', 'first')
    g.addDeck(1, [['Mountain', 'd1']])
    g.setMana(1, { blue: 1 })
    g.castFromZone(1, 'first', 'hand')
    g.drain()
    g.addHand(1, 'Fall of the Titans', 'fall')
    g.setMana(1, { red: 1, generic: 4 }) // Surge {4}{R} with X=4 (NOT 9 mana!)
    const res = g.castFromZone(1, 'fall', 'hand', { targetCardIds: ['angel'], targetSeatIds: [2] }, { surge: true, xValue: 4 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('angel')
    expect(g.seats[1].lifeTotal).toBe(36)
  })

  it('#68 Blast-Furnace Hellkite: artifact offering reduces mana cost and gives attackers vs opponents double strike', () => {
    const g = table()
    g.put(1, 'Mind Stone', 'stone') // MV 2
    g.addHand(1, 'Blast-Furnace Hellkite', 'bfh')
    g.setMana(1, { red: 2, generic: 5 }) // {7}{R}{R} - 2 = {5}{R}{R}
    const res = g.castFromZone(1, 'bfh', 'hand', {}, { offeringSacrificeCardId: 'stone' })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('bfh')
    expect(g.zone(1, 'graveyardCards')).toContain('stone')
    g.put(1, 'Grizzly Bears', 'atk')
    g.state.attackers = [{ cardId: 'atk', defenderSeatId: 2 }]
    expect(g.chars(g.find('atk')).keywords).toContain('Double Strike')
  })

  it('#69 Yasharn, Implacable Earth: ETB searches basic Forest & Plains and blocks life/nonland-sac costs (allowing land sac)', () => {
    const g = table()
    g.addDeck(1, [['Forest', 'bf'], ['Plains', 'bp']])
    g.run('Yasharn, Implacable Earth', {}, {}, ['bf', 'bp'])
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['bf', 'bp']))

    // Blocks sacrificing a creature to Viscera Seer
    g.put(1, 'Viscera Seer', 'seer')
    g.put(1, 'Grizzly Bears', 'bear')
    const sacRes = g.activate('seer', { additionalPermanentCostCardIds: ['bear'] })
    expect(sacRes.ok).toBe(false)
    expect(sacRes.error).toMatch(/Yasharn/i)

    // Still allows sacrificing a land (Evolving Wilds)
    g.put(1, 'Evolving Wilds', 'ew')
    const landRes = g.activate('ew')
    expect(landRes.ok, landRes.error).toBe(true)
  })

  it('#70 Sky Hussar: ETB untaps your creatures and Forecast taps 2 W/U creatures during upkeep to draw', () => {
    const g = table()
    g.put(1, 'Squire', 'w1')
    g.put(1, 'Zephyr Singer', 'u1')
    g.addDeck(1, [['Plains', 'd1']])
    g.addHand(1, 'Sky Hussar', 'hussar')
    g.state.step = 'upkeep'
    g.state.activeSeatId = 1
    const fc = activateKeywordAbility(g.seats, g.state, 1, 'hussar', 'forecast', undefined, getBattlefieldTriggeredAbilities, [], undefined, ['w1', 'u1']) as any
    expect(fc.ok, fc.error).toBe(true)
    g.drain()
    expect(g.find('w1').rotation).toBe(90)
    expect(g.find('u1').rotation).toBe(90)
    expect(g.zone(1, 'handCards')).toContain('d1')
    // Now cast Sky Hussar -> ETB untaps both!
    g.state.step = 'precombatMain'
    g.setMana(1, { white: 1, blue: 1, generic: 3 })
    const castRes = g.castFromZone(1, 'hussar', 'hand')
    expect(castRes.ok, castRes.error).toBe(true)
    g.drain()
    expect(g.find('w1').rotation).toBe(0)
    expect(g.find('u1').rotation).toBe(0)
  })

  it('#71 Bomb Squad: adds fuse counters and blows up at 4+ counters dealing 4 damage to controller', () => {
    const g = table()
    g.put(1, 'Bomb Squad', 'bs')
    g.ready('bs')
    g.put(2, 'Grizzly Bears', 'target')
    g.find('target').fuseCounters = 3
    g.act('bs', { targetCardId: 'target' })
    expect(g.zone(2, 'battlefieldCards')).not.toContain('target')
    expect(g.seats[1].lifeTotal).toBe(36)
  })

  it('#72 Teval, Arbiter of Virtue: grants delve to spells you cast and loses life equal to MV', () => {
    const g = table()
    g.put(1, 'Teval, Arbiter of Virtue', 'teval')
    g.addGrave(1, 'Forest', 'g1')
    g.addGrave(1, 'Island', 'g2')
    g.addHand(1, 'Divination', 'div') // MV 3 = {2}{U}
    g.addDeck(1, [['Plains', 'd1'], ['Swamp', 'd2']])
    g.setMana(1, { blue: 1 })
    const res = g.castFromZone(1, 'div', 'hand', {}, { delveCardIds: ['g1', 'g2'] })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
    expect(g.seats[0].lifeTotal).toBe(37) // lost 3 life
  })

  it('#73 Herigast, Erupting Nullkite: cast trigger exiles hand to draw 3 and grants emerge to creature spells', () => {
    const g = table()
    g.put(1, 'Grizzly Bears', 'fodder') // MV 2
    g.addHand(1, 'Herigast, Erupting Nullkite', 'heri')
    g.addHand(1, 'Forest', 'h1')
    g.addDeck(1, [['Plains', 'd1'], ['Island', 'd2'], ['Swamp', 'd3']])
    g.setMana(1, { red: 2, generic: 4 }) // {6}{R}{R} - 2 = {4}{R}{R}
    const res = g.castFromZone(1, 'heri', 'hand', {}, { emergeSacrificeCardId: 'fodder' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['yes'])
    expect(g.zone(1, 'exileCards')).toContain('h1')
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d1', 'd2', 'd3']))
    // Now cast Serra Angel ({3}{W}{W}) using granted emerge sacrificing a 3-MV creature -> costs {W}{W}!
    g.put(1, 'Wall of Omens', 'w2') // MV 2
    g.addHand(1, 'Serra Angel', 'angel')
    g.setMana(1, { white: 2, generic: 1 })
    const r2 = g.castFromZone(1, 'angel', 'hand', {}, { emergeSacrificeCardId: 'w2' })
    expect(r2.ok, r2.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('angel')
  })

  it('#74 Ezio Auditore da Firenze: grants freerunning {B}{B} to Assassins and WUBRG kills opponent at <=10 life', () => {
    const g = table()
    g.put(1, 'Ezio Auditore da Firenze', 'ezio')
    g.seats[1].lifeTotal = 10
    g.setMana(1, { white: 1, blue: 1, black: 1, red: 1, green: 1 })
    g.combatDamage('ezio', 2, 3, 1)
    g.drain(['pay'])
    performStateBasedActions(g.seats, g.state)
    expect(g.seats[1].pendingLossReason === 'effect' || g.seats[1].isEliminated === true || g.state.gameOver === true).toBe(true)

    // Freerunning {B}{B} on Assassin
    const g2 = table()
    g2.put(1, 'Ezio Auditore da Firenze', 'ezio')
    g2.combatDamage('ezio', 2, 3, 1)
    g2.drain()
    g2.addHand(1, 'Royal Assassin', 'ra') // {1}{B}{B} -> freerunning {B}{B}
    g2.setMana(1, { black: 2 })
    const res = g2.castFromZone(1, 'ra', 'hand', {}, { freerunning: true })
    expect(res.ok, res.error).toBe(true)
    g2.drain()
    expect(g2.zone(1, 'battlefieldCards')).toContain('ra')
  })

  it('#75 Molecule Man: grants miracle {0} to nonland cards drawn first', () => {
    const g = table()
    g.put(1, 'Molecule Man', 'mm')
    g.addDeck(1, [['Shivan Dragon', 'drag']])
    const drawRes = g.drawMiracle(1)
    expect(drawRes.miracleCardId).toBe('drag')
    g.setMana(1, {})
    const res = g.castFromZone(1, 'drag', 'effect')
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('drag')
  })

  it('#76 Tannuk, Steadfast Second: gives other creatures haste and grants warp {2}{R} to artifacts & red creatures', () => {
    const g = table()
    g.put(1, 'Tannuk, Steadfast Second', 'tannuk')
    g.put(1, 'Grizzly Bears', 'bear')
    expect(g.chars(g.find('bear')).keywords).toContain('Haste')
    expect(g.chars(g.find('tannuk')).keywords).not.toContain('Haste')
    g.addHand(1, 'Shivan Dragon', 'drag')
    g.setMana(1, { red: 1, generic: 2 })
    const res = g.castFromZone(1, 'drag', 'hand', {}, { warp: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('drag')
  })

  it('#77 Fight with Fire: deals 5 to creature normally, or 10 divided among any targets when kicked', () => {
    const g = table()
    g.put(2, 'Serra Angel', 'angel')
    g.addHand(1, 'Fight with Fire', 'fwf')
    g.setMana(1, { red: 2, generic: 7 }) // {2}{R} + {5}{R}
    const res = g.castFromZone(1, 'fwf', 'hand', {
      targetCardIds: ['angel'], targetSeatIds: [2], divisions: [4, 6],
    }, { costs: { optional: ['kicker'] } })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(2, 'battlefieldCards')).not.toContain('angel')
    expect(g.seats[1].lifeTotal).toBe(34)
  })

  it('#78 Hunting Velociraptor: grants prowl {2}{R} to Dinosaur spells after Dinosaur combat damage', () => {
    const g = table()
    g.put(1, 'Hunting Velociraptor', 'hv')
    g.combatDamage('hv', 2, 3, 1)
    g.addHand(1, 'Colossal Dreadmaw', 'dread') // {4}{G}{G} -> prowl {2}{R}
    g.setMana(1, { red: 1, generic: 2 })
    const res = g.castFromZone(1, 'dread', 'hand', {}, { prowl: true })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('dread')
  })

  it('#79 Fury of the Horde: alternative cost exiling 2 red cards grants extra combat phase', () => {
    const g = table()
    g.addHand(1, 'Fury of the Horde', 'fury')
    g.addHand(1, 'Shock', 'r1')
    g.addHand(1, 'Lightning Bolt', 'r2')
    g.setMana(1, {})
    const res = g.castFromZone(1, 'fury', 'hand', {}, {
      costs: { alternative: 0, payments: [{ cardIds: ['r1', 'r2'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['r1', 'r2']))
  })

  it("#80 Kaervek's Torch: deals X to any target and taxes spells targeting it on the stack by {2}", () => {
    const g = table()
    g.addHand(1, "Kaervek's Torch", 'torch')
    g.addHand(2, 'Counterspell', 'cs')
    g.setMana(1, { red: 1, generic: 3 })
    const r1 = g.castFromZone(1, 'torch', 'hand', { targetSeatId: 2 }, { xValue: 3 })
    expect(r1.ok, r1.error).toBe(true)
    // Counterspell ({U}{U}) fails with only {U}{U} because of {2} tax!
    g.state.prioritySeatId = 2
    g.setMana(2, { blue: 2 })
    const failCs = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(failCs.ok).toBe(false)
    // Succeeds with {2}{U}{U}
    g.setMana(2, { blue: 2, generic: 2 })
    const okCs = g.castFromZone(2, 'cs', 'hand', { stackObjectId: r1.stackObject.id })
    expect(okCs.ok, okCs.error).toBe(true)
  })

  it('#81 Shifting Borders: exchanges control of two target lands, both standalone and spliced onto Arcane', () => {
    const g = table()
    g.put(1, 'Island', 'l1')
    g.put(2, 'Forest', 'l2')
    g.addHand(1, 'Shifting Borders', 'sb')
    g.setMana(1, { blue: 1, generic: 3 })
    const res = g.castFromZone(1, 'sb', 'hand', { targetCardId: 'l1', secondTargetCardId: 'l2' })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seatOf('l1')).toBe(2)
    expect(g.seatOf('l2')).toBe(1)

    // Now spliced onto Reach Through Mists -> exchanges them back!
    g.addHand(1, 'Reach Through Mists', 'arcane')
    g.addHand(1, 'Shifting Borders', 'sb2')
    g.addDeck(1, [['Plains', 'd1']])
    g.setMana(1, { blue: 2, generic: 3 })
    const spRes = g.castFromZone(1, 'arcane', 'hand', {}, { spliceCardIds: ['sb2'] })
    expect(spRes.ok, spRes.error).toBe(true)
    g.drain(['l1', 'l2'])
    expect(g.seatOf('l1')).toBe(1)
    expect(g.seatOf('l2')).toBe(2)
  })

  it('#82 Security Rhox: alternative {R}{G} succeeds with Treasure mana and fails with land mana', () => {
    const g = table()
    g.addHand(1, 'Security Rhox', 'rhox')
    g.setMana(1, { red: 1, green: 1 })
    const failRes = g.castFromZone(1, 'rhox', 'hand', {}, { treasureOnlyAlternative: true })
    expect(failRes.ok).toBe(false)

    // Produce Treasure mana via two Treasure tokens
    g.seats[0].battlefieldCards.push(
      { id: 't1', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, ownerSeatId: 1, oracle_text: '{T}, Sacrifice this token: Add one mana of any color.' },
      { id: 't2', name: 'Treasure', type_line: 'Token Artifact — Treasure', isToken: true, ownerSeatId: 1, oracle_text: '{T}, Sacrifice this token: Add one mana of any color.' },
    )
    g.setMana(1, {})
    g.act('t1', { color: 'red' })
    g.act('t2', { color: 'green' })
    const okRes = g.castFromZone(1, 'rhox', 'hand', {}, { treasureOnlyAlternative: true })
    expect(okRes.ok, okRes.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'battlefieldCards')).toContain('rhox')
  })

  it('#83 Arachne, Psionic Weaver: web-slinging {W}, looks at opponent hand, chooses noncreature type, taxes that type by {1}', () => {
    const g = table()
    g.put(1, 'Squire', 'tapped-crea')
    g.find('tapped-crea').rotation = 90
    g.addHand(2, 'Shock', 'opp-inst')
    g.addHand(1, 'Arachne, Psionic Weaver', 'arachne')
    g.setMana(1, { white: 1 })
    const res = g.castFromZone(1, 'arachne', 'hand', {}, {
      costs: { alternative: 0, payments: [{ cardIds: ['tapped-crea'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.drain(['Instant'])
    expect(g.zone(1, 'handCards')).toContain('tapped-crea')
    expect(g.zone(1, 'battlefieldCards')).toContain('arachne')

    // Opponent's Instant (Shock, {R}) now costs {1}{R}!
    g.state.prioritySeatId = 2
    g.setMana(2, { red: 1 })
    const failShock = g.castFromZone(2, 'opp-inst', 'hand', { targetSeatId: 1 })
    expect(failShock.ok).toBe(false)
    g.setMana(2, { red: 1, generic: 1 })
    const okShock = g.castFromZone(2, 'opp-inst', 'hand', { targetSeatId: 1 })
    expect(okShock.ok, okShock.error).toBe(true)
  })
})
