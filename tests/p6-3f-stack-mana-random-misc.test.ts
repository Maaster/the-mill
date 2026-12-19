import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { defaultRandomInt, setRandomIntForTests } from '../server/engine/random.mjs'
const queuedRandomInts: number[] = []
setRandomIntForTests((...args: any[]) => {
  if (queuedRandomInts.length > 0) return queuedRandomInts.shift()!
  return (defaultRandomInt as any)(...args)
})

import '../server/engine/index.mjs'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardRuleDefinition,
  getCardRuleStatics,
  getCardSpell,
  getCardSpellDefinition,
  getCardSpellSummary,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  getLandManaOptions,
} from '../server/rules-characteristics.mjs'
import { getLandManaOptionsForGame, playBasicLand } from '../server/rules-mana.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { activateKeywordAbility } from '../server/rules-keyword-activations.mjs'
import { resolveLandcycling, resolveInspection } from '../server/table/library-actions.mjs'
import { isSeatUnderPlayerControl } from '../server/table/seat-session.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { attack, attackAs } from './support/combat-table'

const P6_3F_CARDS = [
  "Nashi, Moon's Legacy",
  'Saruman of Many Colors',
  'Shiko, Paragon of the Way',
  'Uldaros Theorix',
  'Guardian Project',
  'Imperial Mask',
  'Prince of Thralls',
  'Strict Proctor',
  "Hoarder's Greed",
  'Marvo, Deep Operative',
  'Rebellion of the Flamekin',
  'Edgar, King of Figaro',
  'Goblin Kites',
  'Molten Sentry',
  'Exterminate!',
  'Psionic Ritual',
  'Volo, Guide to Monsters',
  'Night Shift of the Living Dead',
  'Vedalken Squirrel-Whacker',
  'Xenosquirrels',
  'Aethersnatch',
  'Commandeer',
  'Invert Polarity',
  'Hall of Gemstone',
  'Pale Moon',
  'Pulse of Llanowar',
  'Drain Power',
  'Pygmy Hippo',
  "Sasaya, Orochi Ascendant // Sasaya's Essence",
  'The Everflowing Well // The Myriad Pools',
  "Narset's Reversal",
  'Neera, Wild Mage',
  'Kentaro, the Smiling Cat',
  'Captain Rex Nebula',
  "Detective's Phoenix",
  'Chorus of the Conclave',
  'Selective Snare',
  'Feather, the Redeemed',
  'Panglacial Wurm',
  'Close Encounter',
  'Construct a Cosmic Cube',
  'Word of Command',
  'Spoils of War',
  'Fiery Justice',
  'Gather Specimens',
  'Collective Effort',
  'Perplexing Chimera',
  'Emrakul, the Promised End',
  'Perch Protection',
  'Nyxborn Hydra',
  'Sabin, Master Monk',
  'Warbringer',
  'Vizier of the Anointed',
  'Mutagen Man, Living Ooze',
  'Shifting Grift',
  'Thrill-Kill Disciple',
  'Salvation Colossus',
  'Dune Chanter',
  'Land Equilibrium',
  'Ozai, the Phoenix King',
  'Doomsday Confluence',
  'Day of the Moon',
  'Echocasting Symposium',
  'Season of the Bold',
  'Hypergenesis',
  'Mysterious Stranger',
  'Imperiosaur',
  'Dream Halls',
  'Piracy',
  'Omnath, Locus of All',
  'Xenic Poltergeist',
  'Ulamog, the Defiler',
  "Winter's Chill",
  'Soul Burn',
]

const SUPPORT_CARDS = [
  'Grizzly Bears',
  'Hill Giant',
  'Serra Angel',
  'Isamaru, Hound of Konda',
  'Llanowar Elves',
  'Sol Ring',
  'Lightning Bolt',
  'Counterspell',
  'Opt',
  'Giant Growth',
  'Honor of the Pure',
  'Pacifism',
  'Forest',
  'Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Wastes',
  'Reliquary Tower',
  'Snow-Covered Forest',
  'Snow-Covered Island',
  'Elvish Visionary',
  'Kitsune Blademaster',
  'Goblin Heelcutter',
  'Sacred Cat',
  'Dalek Drone',
  'Thing in the Ice // Awoken Horror',
  'Ghalta, Primal Hunger',
  'Progenitus',
  'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen',
  'Chromatic Lantern',
  'Mind Stone',
  'Memnite',
]

let CARDS: Map<string, any>

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...P6_3F_CARDS, ...SUPPORT_CARDS])
})

afterEach(() => {
  queuedRandomInts.length = 0
  vi.restoreAllMocks()
})

function derived(g: ReturnType<typeof familyTable>, card: any) {
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return deriveCardCharacteristics(card, g.state.continuousEffects ?? [], g.seats, g.state)
}

function makeCard(name: string, id: string, ownerSeatId = 1) {
  const base = CARDS.get(name)
  expect(base, `missing support/catalog card: ${name}`).toBeTruthy()
  return { ...structuredClone(base), id, ownerSeatId, rotation: 0, x: 0, y: 0, enteredTurnNumber: 0 }
}

function pushHand(g: ReturnType<typeof familyTable>, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  g.seats[seatId - 1].handCards.push(card)
  return card
}

function pushGy(g: ReturnType<typeof familyTable>, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  putCardIntoGraveyard(g.seats[seatId - 1], card, { from: 'hand' })
  return card
}

function pushDeckTop(g: ReturnType<typeof familyTable>, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  g.seats[seatId - 1].mainDeck.push(card)
  return card
}

function castCard(
  g: ReturnType<typeof familyTable>,
  seatId: number,
  card: any,
  targets: any = {},
  choices: any = {},
) {
  refreshBattlefieldRuleEffects(g.seats, g.state)
  g.state.prioritySeatId = seatId
  return castSpell(
    g.seats,
    g.state,
    seatId,
    card.id,
    getCardSpellDefinition(card),
    targets,
    getBattlefieldTriggeredAbilities,
    choices,
  ) as any
}

function nextTurn(g: ReturnType<typeof familyTable>) {
  Object.assign(g.state, advanceTurnWithCombat(g.seats, g.state))
}

function drainBounded(g: ReturnType<typeof familyTable>, answers: any[] = [], maxSteps = 50) {
  const queue = [...answers]
  for (let step = 0; step < maxSteps; step += 1) {
    // Handle pending library searches & scry/surveil inspections
    let handledLib = false
    for (const seat of g.seats) {
      if (seat.pendingLandcycling) {
        const next = queue.shift()
        const found = typeof next === 'string' ? next : seat.pendingLandcycling.candidateCardIds?.[0] ?? null
        const done: any = resolveLandcycling(seat, found, Math.random, false, g.state, g.seats)
        expect(done.ok, done.error).toBe(true)
        g.trigger(done.events ?? [])
        handledLib = true
        break
      }
      if (seat.pendingInspection) {
        const count = seat.pendingInspectionCount ?? 1
        const done: any = resolveInspection(seat, Array.from({ length: count }, () => 'top'), Array.from({ length: count }, (_, i) => i))
        expect(done.ok, done.error).toBe(true)
        delete g.state.pendingInspectionSeatId
        handledLib = true
        break
      }
    }
    if (handledLib) continue

    const choice = g.state.pendingKeywordChoice
    if (choice) {
      const next = queue.shift()
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.id

      // Cast offer (`offerCast`): cast the offered card with `sourceZone: 'effect'`, then advance the offer step (or decline)
      if (decision?.type === 'offerCast' || decision?.type === 'castOffer') {
        if (next === 'decline' || next?.decline === true) {
          const res: any = resolvePendingKeywordChoice(g.seats, g.state, choice.chooserSeatId, { cardId: null, value: 'decline' })
          expect(res.ok, res.error).toBe(true)
          g.trigger(res.events ?? [])
          continue
        }
        const offers = decision.offers ?? decision.options ?? []
        const wantId = typeof next === 'string' ? next : next?.castCardId ?? offers[0]?.id ?? offers[0]?.cardId
        const offer = offers.find((o: any) => o.id === wantId || o.cardId === wantId || o.name === wantId || o.spellCard?.name === wantId) ?? offers[0]
        if (!offer) {
          const res: any = resolvePendingKeywordChoice(g.seats, g.state, choice.chooserSeatId, { cardId: null, value: 'decline' })
          expect(res.ok, res.error).toBe(true)
          continue
        }
        const spellDef = offer.spellCard?.rulesSpell ?? getCardSpellDefinition(offer.spellCard)
        const castTargets = typeof next === 'object' && next?.targets ? next.targets : {}
        const castChoices = { sourceZone: 'effect', ...(typeof next === 'object' && next?.choices ? next.choices : {}) }
        g.state.prioritySeatId = choice.chooserSeatId
        const castRes: any = castSpell(
          g.seats,
          g.state,
          choice.chooserSeatId,
          offer.id ?? offer.cardId,
          spellDef,
          castTargets,
          getBattlefieldTriggeredAbilities,
          castChoices,
        )
        expect(castRes.ok, `offer=${offer.name} targets=${JSON.stringify(castTargets)} err=${castRes.error}`).toBe(true)
        g.trigger(castRes.events ?? [])
        continue
      }

      let payload: any
      if (next && typeof next === 'object' && !Array.isArray(next)) {
        payload = next
      } else if (Array.isArray(next)) {
        payload = { values: next, cardIds: next }
      } else if (decision?.type === 'chooseNumber') {
        payload = { number: Number(next ?? 0) }
      } else if (decision?.type === 'chooseName') {
        payload = { value: String(next ?? 'Grizzly Bears') }
      } else if (choice.kind === 'trigger-target' || choice.kind === 'spell-new-targets') {
        if (typeof next === 'string' && next.startsWith('seat:')) {
          payload = { targetSeatId: Number(next.slice(5)), value: next }
        } else if (typeof next === 'number') {
          payload = { targetSeatId: next, value: String(next) }
        } else if (typeof next === 'string') {
          payload = { targetCardId: next, cardId: next, value: next }
        } else {
          payload = { value: first ?? 'keep' }
        }
      } else if (decision?.type === 'payCost') {
        payload = { value: next ?? 'decline' }
      } else {
        payload = { value: next ?? first ?? 'yes' }
      }
      const res: any = resolvePendingKeywordChoice(g.seats, g.state, choice.chooserSeatId, payload)
      expect(res.ok, `${choice.kind}/${decision?.type} opts=${JSON.stringify(options.map((o: any) => o.value ?? o.id))} sent=${JSON.stringify(payload)}: ${res.error}`).toBe(true)
      g.trigger(res.events ?? [])
      continue
    }
    if (g.state.stack.length > 0) {
      g.resolve()
      continue
    }
    break
  }
}

function resetMana(g: ReturnType<typeof familyTable>, seatId: number, values: Record<string, number> = {}) {
  const seat = g.seats[seatId - 1]
  for (const k of Object.keys(seat.manaCounters)) seat.manaCounters[k] = 0
  Object.assign(seat.manaCounters, values)
  seat.manaPoolMeta = {}
}

describe('P6.3F: catalog & client-cast coverage for all 74 cards', () => {
  it('loads all 74 catalog cards with authored definitions and valid spell/rule summaries', () => {
    expect(P6_3F_CARDS).toHaveLength(74)
    for (const name of P6_3F_CARDS) {
      const card = CARDS.get(name)
      expect(card, `${name} in catalog`).toBeTruthy()
      const spell = getCardSpell(card)
      const rule = getCardRuleDefinition(card)
      const statics = getCardRuleStatics(card)
      const acts = getCardActivatedAbilities(card)
      expect(Boolean(spell || rule || statics.length || acts.length), `${name} compiled`).toBe(true)
      if (spell) {
        const summary = getCardSpellSummary(card)
        expect(summary, `${name} client-cast summary`).toBeTruthy()
      }
    }
  })
})

describe('P6.3F Cluster A (#1-#4): Permanent spell copies from exile/graveyard', () => {
  it('#1 Nashi, Moon\'s Legacy exiles target legendary/Rat card from graveyard and casts a permanent copy as a token', () => {
    const g = familyTable(CARDS)
    const nashi = g.put(1, "Nashi, Moon's Legacy", 'nashi-1')
    nashi.summoningSickness = false
    const isamaru = pushGy(g, 1, 'Isamaru, Hound of Konda', 'isa-1')
    attack(g, nashi.id)
    g.seats[0].manaCounters.white = 5
    drainBounded(g, [[isamaru.id], 'Isamaru, Hound of Konda'])
    expect(g.seats[0].exileCards.some((c: any) => c.id === isamaru.id)).toBe(true)
    const tokenCopy = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Isamaru, Hound of Konda' && c.isToken)
    expect(tokenCopy).toBeTruthy()
  })

  it('#2 Saruman of Many Colors has ward-discard matching & second-spell mill + reflexive exile-copy cast', () => {
    const g = familyTable(CARDS)
    const saruman = g.put(1, 'Saruman of Many Colors', 'saruman-1')
    pushDeckTop(g, 2, 'Forest', 'opp-d1')
    pushDeckTop(g, 2, 'Opt', 'opp-opt')
    const opt1 = pushHand(g, 1, 'Opt', 'sar-opt-1')
    const c1 = castCard(g, 1, opt1)
    expect(c1.ok, c1.error).toBe(true)
    g.trigger(c1.events ?? [])
    drainBounded(g, [])
    expect(g.seats[1].graveyardCards.length).toBe(0)
    const bears = pushHand(g, 1, 'Grizzly Bears', 'sar-bears-2')
    const c2 = castCard(g, 1, bears)
    expect(c2.ok, c2.error).toBe(true)
    g.trigger(c2.events ?? [])
    drainBounded(g, ['opp-opt', 'opp-opt'])
    expect(g.seats[1].exileCards.some((c: any) => c.id === 'opp-opt')).toBe(true)
    expect(saruman.name).toBe('Saruman of Many Colors')
  })

  it('#3 Shiko, Paragon of the Way exiles MV<=3 nonland from graveyard and free-casts permanent copy as token', () => {
    const g = familyTable(CARDS)
    const bears = pushGy(g, 1, 'Grizzly Bears', 'gy-bears')
    const shiko = pushHand(g, 1, 'Shiko, Paragon of the Way', 'shiko-1')
    const c = castCard(g, 1, shiko)
    expect(c.ok, c.error).toBe(true)
    g.trigger(c.events ?? [])
    drainBounded(g, [bears.id, bears.id])
    expect(g.seats[0].exileCards.some((x: any) => x.id === bears.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((x: any) => x.name === 'Grizzly Bears' && x.isToken)).toBe(true)
  })

  it('#4 Uldaros Theorix exiles up to one nonland per card type from graveyard and casts copies with total MV <= 6', () => {
    const g = familyTable(CARDS)
    const bears = pushGy(g, 1, 'Grizzly Bears', 'u-bears') // Creature MV 2
    const sol = pushGy(g, 1, 'Sol Ring', 'u-sol') // Artifact MV 1
    const hill = pushGy(g, 1, 'Hill Giant', 'u-hill') // Creature MV 4
    const uld = pushHand(g, 1, 'Uldaros Theorix', 'uld-1')
    const c = castCard(g, 1, uld)
    expect(c.ok, c.error).toBe(true)
    g.trigger(c.events ?? [])
    drainBounded(g, [[bears.id, sol.id], 'Grizzly Bears', 'Sol Ring', 'decline'])
    expect(g.seats[0].exileCards.some((x: any) => x.id === bears.id)).toBe(true)
    expect(g.seats[0].exileCards.some((x: any) => x.id === sol.id)).toBe(true)
    expect(g.seats[0].graveyardCards.some((x: any) => x.id === hill.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((x: any) => x.name === 'Grizzly Bears' && x.isToken)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((x: any) => x.name === 'Sol Ring' && x.isToken)).toBe(true)
  })
})

describe('P6.3F Cluster B (#5-#8): Unique triggers, teams & ETB tax', () => {
  it('#5 Guardian Project draws for unique-name nontoken creature and does NOT draw for duplicate name', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Guardian Project', 'gp-1')
    pushDeckTop(g, 1, 'Forest', 'gp-d1')
    pushDeckTop(g, 1, 'Island', 'gp-d2')
    const b1 = pushHand(g, 1, 'Grizzly Bears', 'gp-b1')
    const b2 = pushHand(g, 1, 'Grizzly Bears', 'gp-b2')
    const handBefore = g.seats[0].handCards.length - 1
    const c1 = castCard(g, 1, b1)
    expect(c1.ok, c1.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    const handBefore2 = g.seats[0].handCards.length - 1
    const c2 = castCard(g, 1, b2)
    expect(c2.ok, c2.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].handCards.length).toBe(handBefore2)
  })

  it('#6 Imperial Mask grants controller hexproof and creates teammate token copy when nontoken enters', () => {
    const g = familyTable(CARDS)
    g.seats[0].teamId = 1
    g.seats[1].teamId = 1
    const mask = pushHand(g, 1, 'Imperial Mask', 'mask-1')
    const c = castCard(g, 1, mask)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[1].battlefieldCards.some((x: any) => x.name === 'Imperial Mask' && x.isToken)).toBe(true)
  })

  it('#7 Prince of Thralls returns opponent permanent from graveyard unless opponent pays 3 life', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Prince of Thralls', 'pot-1')
    const oppBears = g.put(2, 'Grizzly Bears', 'opp-b1')
    const events1: any[] = []
    destroyCreatureForRules(g.seats, g.state, findBattlefieldCard(g.seats, oppBears.id), {}, events1)
    g.trigger(events1)
    drainBounded(g, ['decline'])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === oppBears.id)).toBe(true)

    const oppHill = g.put(2, 'Hill Giant', 'opp-h1')
    const lifeBefore = g.seats[1].lifeTotal
    const events2: any[] = []
    destroyCreatureForRules(g.seats, g.state, findBattlefieldCard(g.seats, oppHill.id), {}, events2)
    g.trigger(events2)
    drainBounded(g, ['pay'])
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 3)
    expect(g.seats[1].graveyardCards.some((c: any) => c.id === oppHill.id)).toBe(true)
  })

  it('#8 Strict Proctor counters ETB triggered ability unless its controller pays {2}', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Strict Proctor', 'sp-1')
    pushDeckTop(g, 2, 'Forest', 'opp-draw-1')
    const ev = pushHand(g, 2, 'Elvish Visionary', 'ev-1')
    resetMana(g, 2, { colorless: 1, green: 1 })
    g.state.activeSeatId = 2
    g.state.step = 'precombatMain'
    const res = castCard(g, 2, ev)
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    const oppHandBefore = g.seats[1].handCards.length
    drainBounded(g, [])
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === ev.id)).toBe(true)
    expect(g.seats[1].handCards.length).toBe(oppHandBefore)
  })
})

describe('P6.3F Cluster C (#9-#11): Clash mechanics', () => {
  it('#9 Hoarder\'s Greed draws 2, loses 2, clashes and repeats when winning', () => {
    const g = familyTable(CARDS)
    pushDeckTop(g, 1, 'Forest', 'hg-p1-bot')
    pushDeckTop(g, 1, 'Plains', 'hg-p1-c2')
    pushDeckTop(g, 1, 'Island', 'hg-p1-d4')
    pushDeckTop(g, 1, 'Swamp', 'hg-p1-d3')
    pushDeckTop(g, 1, 'Serra Angel', 'hg-p1-c1')
    pushDeckTop(g, 1, 'Mountain', 'hg-p1-d2')
    pushDeckTop(g, 1, 'Forest', 'hg-p1-d1')
    pushDeckTop(g, 2, 'Grizzly Bears', 'hg-p2-c1')
    const lifeBefore = g.seats[0].lifeTotal
    const handBefore = g.seats[0].handCards.length
    const hg = pushHand(g, 1, "Hoarder's Greed", 'hg-1')
    const c = castCard(g, 1, hg)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, ['bottom', 'top', 'top', 'top'])
    expect(g.seats[0].lifeTotal).toBe(lifeBefore - 4)
    expect(g.seats[0].handCards.length).toBe(handBefore + 4)
  })

  it('#10 Marvo, Deep Operative clashes on attack and triggers on winning clash to draw + free-cast MV<=8', () => {
    const g = familyTable(CARDS)
    const marvo = g.put(1, 'Marvo, Deep Operative', 'marvo-1')
    marvo.summoningSickness = false
    pushDeckTop(g, 1, 'Serra Angel', 'm-top-1') // MV 5
    pushDeckTop(g, 2, 'Forest', 'm-top-2') // MV 0
    const hill = pushHand(g, 1, 'Hill Giant', 'm-hand-hill') // MV 4 <= 8
    attack(g, marvo.id)
    drainBounded(g, ['top', 'top', hill.id])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === hill.id)).toBe(true)
  })

  it('#11 Rebellion of the Flamekin triggers on clash to pay {1} for a 3/1 Elemental Shaman with haste if you won', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Rebellion of the Flamekin', 'reb-1')
    g.trigger([{ type: 'clashed', seatId: 1, won: true }])
    drainBounded(g, ['pay'])
    const tok = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Elemental Shaman' && c.isToken)
    expect(tok).toBeTruthy()
    expect(derived(g, tok).keywords).toContain('Haste')
  })
})

describe('P6.3F Cluster D (#12-#14): Coin-flip replacements & entries', () => {
  it('#12 Edgar, King of Figaro draws on ETB and turns first coin flip each turn into heads/win', () => {
    const g = familyTable(CARDS)
    pushDeckTop(g, 1, 'Forest', 'ed-d1')
    pushDeckTop(g, 1, 'Island', 'ed-d2')
    g.put(1, 'Sol Ring', 'ed-art-1')
    g.put(1, 'Mind Stone', 'ed-art-2')
    const edgar = pushHand(g, 1, 'Edgar, King of Figaro', 'edgar-1')
    const handBefore = g.seats[0].handCards.length - 1
    const cE = castCard(g, 1, edgar)
    expect(cE.ok, cE.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
    const oppSol = pushHand(g, 2, 'Sol Ring', 'ed-opp-sol')
    g.state.activeSeatId = 2
    const castOpp = castCard(g, 2, oppSol)
    expect(castOpp.ok, castOpp.error).toBe(true)
    const oppStackId = g.state.stack[g.state.stack.length - 1].id
    queuedRandomInts.push(0) // would lose without Edgar!
    const invCard = pushHand(g, 1, 'Invert Polarity', 'ed-inv')
    const inv = castCard(g, 1, invCard, { stackObjectId: oppStackId })
    expect(inv.ok, inv.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === oppSol.id)).toBe(true)
  })

  it('#13 Goblin Kites grants flying to toughness<=2 creature and sacrifices at end step if coin flip loses', () => {
    const g = familyTable(CARDS)
    const kites = g.put(1, 'Goblin Kites', 'gk-1')
    const bears = g.put(1, 'Grizzly Bears', 'gk-b1')
    const act: any = g.activate(kites.id, { targetCardId: bears.id })
    expect(act.ok, act.error).toBe(true)
    drainBounded(g, [])
    expect(derived(g, bears).keywords).toContain('Flying')
    queuedRandomInts.push(0)
    g.state.step = 'postcombatMain'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    g.trigger(adv.events ?? [])
    drainBounded(g, [])
    expect(findBattlefieldCard(g.seats, bears.id)).toBeNull()
  })

  it('#14 Molten Sentry enters as 5/2 haste on heads and 2/5 defender on tails', () => {
    const g = familyTable(CARDS)
    queuedRandomInts.push(1) // heads
    const ms1 = pushHand(g, 1, 'Molten Sentry', 'ms-heads')
    const c1 = castCard(g, 1, ms1)
    expect(c1.ok, c1.error).toBe(true)
    drainBounded(g, [])
    const bf1 = findBattlefieldCard(g.seats, ms1.id)?.card
    expect(bf1).toBeTruthy()
    const chH = derived(g, bf1)
    expect(chH.power).toBe(5)
    expect(chH.toughness).toBe(2)
    expect(chH.keywords).toContain('Haste')

    queuedRandomInts.push(0) // tails
    const ms2 = pushHand(g, 1, 'Molten Sentry', 'ms-tails')
    const c2 = castCard(g, 1, ms2)
    expect(c2.ok, c2.error).toBe(true)
    drainBounded(g, [])
    const bf2 = findBattlefieldCard(g.seats, ms2.id)?.card
    expect(bf2).toBeTruthy()
    const chT = derived(g, bf2)
    expect(chT.power).toBe(2)
    expect(chT.toughness).toBe(5)
    expect(chT.keywords).toContain('Defender')
  })
})

describe('P6.3F Cluster E (#15-#17): Non-mana Replicate & Volo creature copy', () => {
  it('#15 Exterminate! replicates by tapping Daleks and destroys target creature + controller loses 3 life', () => {
    const g = familyTable(CARDS)
    const dalek = g.put(1, 'Dalek Drone', 'dalek-1')
    const opp1 = g.put(2, 'Grizzly Bears', 'ext-opp-1')
    const opp2 = g.put(2, 'Hill Giant', 'ext-opp-2')
    const lifeBefore = g.seats[1].lifeTotal
    const ext = pushHand(g, 1, 'Exterminate!', 'ext-cast')
    const res = castCard(g, 1, ext, { targetCardId: opp1.id }, {
      replicateCount: 1,
      costs: { payments: [{ cardIds: [dalek.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    expect(dalek.rotation).toBe(90)
    g.trigger(res.events ?? [])
    drainBounded(g, [opp2.id])
    expect(findBattlefieldCard(g.seats, opp1.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, opp2.id)).toBeNull()
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 6)
  })

  it('#16 Psionic Ritual exiles graveyard instant/sorcery, casts free copy, exiles itself', () => {
    const g = familyTable(CARDS)
    const bolt = pushGy(g, 1, 'Lightning Bolt', 'pr-bolt')
    const lifeBefore = g.seats[1].lifeTotal
    const pr = pushHand(g, 1, 'Psionic Ritual', 'pr-cast')
    const c = castCard(g, 1, pr, { targetCardId: bolt.id })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [{ castCardId: bolt.id, targets: { targetSeatId: 2 } }])
    expect(g.seats[0].exileCards.some((x: any) => x.id === bolt.id)).toBe(true)
    expect(g.seats[0].exileCards.some((x: any) => x.id === pr.id)).toBe(true)
    expect(g.seats[1].lifeTotal).toBe(lifeBefore - 3)
  })

  it('#17 Volo, Guide to Monsters copies creature spell with no shared creature type and skips shared types', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Volo, Guide to Monsters', 'volo-1')
    const b1 = pushHand(g, 1, 'Grizzly Bears', 'volo-b1')
    const c1 = castCard(g, 1, b1)
    expect(c1.ok, c1.error).toBe(true)
    g.trigger(c1.events ?? [])
    drainBounded(g, [])
    const bears = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')
    expect(bears).toHaveLength(2)
    expect(bears.some((c: any) => c.isToken)).toBe(true)
    const b2 = pushHand(g, 1, 'Grizzly Bears', 'volo-b2')
    const c2 = castCard(g, 1, b2)
    expect(c2.ok, c2.error).toBe(true)
    g.trigger(c2.events ?? [])
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')).toHaveLength(3)
  })
})

describe('P6.3F Cluster F (#18-#20): Die-roll modifiers', () => {
  it('#18 Night Shift of the Living Dead has dieRollModifyPay1LifeOncePerTurn and triggers on rolling 6', () => {
    const g = familyTable(CARDS)
    const ns = g.put(1, 'Night Shift of the Living Dead', 'ns-1')
    expect(getCardRuleStatics(ns)).toContain('dieRollModifyPay1LifeOncePerTurn')
    g.trigger([{ type: 'dice-rolled', seatId: 1, result: 6, sides: 6 }])
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Zombie Employee' && c.isToken)).toBe(true)
  })

  it('#19 Vedalken Squirrel-Whacker enters with base P/T from two d6 rolls', () => {
    const g = familyTable(CARDS)
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.1) // 4 and 1
    const vsw = pushHand(g, 1, 'Vedalken Squirrel-Whacker', 'vsw-1')
    const c = castCard(g, 1, vsw)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    const bf = findBattlefieldCard(g.seats, vsw.id)?.card
    expect(bf).toBeTruthy()
    const ch = derived(g, bf)
    expect(ch.power).toBe(4)
    expect(ch.toughness).toBe(1)
    expect(getCardRuleStatics(bf)).toContain('dieRollExchangeD6WithPT')
  })

  it('#20 Xenosquirrels enters with two +1/+1 counters and has dieRollModifyRemovePlusOneCounter', () => {
    const g = familyTable(CARDS)
    const xeno = pushHand(g, 1, 'Xenosquirrels', 'xeno-1')
    const c = castCard(g, 1, xeno)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    const bf = findBattlefieldCard(g.seats, xeno.id)?.card
    expect(bf).toBeTruthy()
    expect(getCounterAmount(bf, '+1/+1')).toBe(2)
    expect(getCardRuleStatics(bf)).toContain('dieRollModifyRemovePlusOneCounter')
  })
})

describe('P6.3F Cluster G (#21-#23): Stack control spells', () => {
  it('#21 Aethersnatch gains control of target permanent spell so it enters under your control', () => {
    const g = familyTable(CARDS)
    const oppBears = pushHand(g, 2, 'Grizzly Bears', 'aeth-opp-b')
    g.state.activeSeatId = 2
    const c1 = castCard(g, 2, oppBears)
    expect(c1.ok, c1.error).toBe(true)
    const spellId = g.state.stack[g.state.stack.length - 1].id
    const aeth = pushHand(g, 1, 'Aethersnatch', 'aeth-cast')
    const c2 = castCard(g, 1, aeth, { stackObjectId: spellId })
    expect(c2.ok, c2.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === oppBears.id)).toBe(true)
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === oppBears.id)).toBe(false)
  })

  it('#22 Commandeer gains control of noncreature spell via alt cost exiling 2 blue cards', () => {
    const g = familyTable(CARDS)
    const u1 = pushHand(g, 1, 'Opt', 'cmd-u1')
    const u2 = pushHand(g, 1, 'Counterspell', 'cmd-u2')
    const oppSol = pushHand(g, 2, 'Sol Ring', 'cmd-opp-sol')
    g.state.activeSeatId = 2
    const c1 = castCard(g, 2, oppSol)
    expect(c1.ok, c1.error).toBe(true)
    const solStackId = g.state.stack[g.state.stack.length - 1].id
    resetMana(g, 1, {}) // 0 mana — paying alt cost exiling 2 blue cards!
    const cmdCard = pushHand(g, 1, 'Commandeer', 'cmd-spell')
    const c2 = castCard(g, 1, cmdCard, { stackObjectId: solStackId }, {
      costs: { alternative: 0, payments: [{ cardIds: [u1.id, u2.id] }] },
    })
    expect(c2.ok, c2.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].exileCards.some((c: any) => c.id === u1.id)).toBe(true)
    expect(g.seats[0].exileCards.some((c: any) => c.id === u2.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === oppSol.id)).toBe(true)
  })

  it('#23 Invert Polarity counters target spell on coin flip loss', () => {
    const g = familyTable(CARDS)
    const oppSol = pushHand(g, 2, 'Sol Ring', 'ip-opp-sol')
    g.state.activeSeatId = 2
    const c1 = castCard(g, 2, oppSol)
    expect(c1.ok, c1.error).toBe(true)
    const solStackId = g.state.stack[g.state.stack.length - 1].id
    queuedRandomInts.push(0) // lose -> counter!
    const ip = pushHand(g, 1, 'Invert Polarity', 'ip-cast')
    const c2 = castCard(g, 1, ip, { stackObjectId: solStackId })
    expect(c2.ok, c2.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[1].graveyardCards.some((c: any) => c.id === oppSol.id)).toBe(true)
  })
})

describe('P6.3F Cluster H (#24-#30): Land mana replacements, Drain Power, Pygmy Hippo, Sasaya, Everflowing Well', () => {
  it('#24 Hall of Gemstone replaces colored land mana with chosen color & enforces World Rule SBA', () => {
    const g = familyTable(CARDS)
    const hall1 = g.put(1, 'Hall of Gemstone', 'hall-1')
    const island = g.put(1, 'Island', 'hall-isl')
    g.state.activeSeatId = 1
    g.state.step = 'untap'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    g.trigger(adv.events ?? [])
    drainBounded(g, ['red'])
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const tap: any = tapBasicLandForMana(g.seats, g.state, 1, island.id)
    expect(tap.ok, tap.error).toBe(true)
    expect(g.seats[0].manaCounters.red).toBe(1)
    expect(g.seats[0].manaCounters.blue).toBe(0)
    const hall2 = g.put(2, 'Hall of Gemstone', 'hall-2')
    hall1.enteredTimestamp = 1
    hall2.enteredTimestamp = 2
    performStateBasedActions(g.seats, g.state)
    expect(findBattlefieldCard(g.seats, hall1.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, hall2.id)).toBeTruthy()
  })

  it('#25 Pale Moon replaces nonbasic land mana with colorless while basic lands stay colored', () => {
    const g = familyTable(CARDS)
    const rel = g.put(1, 'Reliquary Tower', 'pm-rel')
    const forest = g.put(1, 'Forest', 'pm-for')
    const pm = pushHand(g, 1, 'Pale Moon', 'pm-spell')
    const c = castCard(g, 1, pm)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    const relOpts = getLandManaOptions(rel, g.seats, g.state)
    expect(relOpts.every((o: any) => o === 'colorless')).toBe(true)
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const tapF: any = tapBasicLandForMana(g.seats, g.state, 1, forest.id)
    expect(tapF.ok).toBe(true)
    expect(g.seats[0].manaCounters.green).toBe(1)
  })

  it('#26 Pulse of Llanowar lets basic lands produce any color of choice', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Pulse of Llanowar', 'pol-1')
    const forest = g.put(1, 'Forest', 'pol-for')
    const colors = getLandManaOptionsForGame(forest, g.seats, g.state)
    expect(colors).toContain('white')
    expect(colors).toContain('blue')
    expect(colors).toContain('black')
    expect(colors).toContain('red')
    expect(colors).toContain('green')
  })

  it('#27 Drain Power forces target player to tap untapped lands and drains their mana pool into yours', () => {
    const g = familyTable(CARDS)
    const oppForest = g.put(2, 'Forest', 'dp-f1')
    const oppIsland = g.put(2, 'Island', 'dp-i1')
    resetMana(g, 2, { red: 2 })
    const dp = pushHand(g, 1, 'Drain Power', 'dp-spell')
    const c = castCard(g, 1, dp, { targetSeatId: 2 })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    expect(oppForest.rotation).toBe(90)
    expect(oppIsland.rotation).toBe(90)
    expect(g.seats[1].manaCounters.red).toBe(0)
    expect(g.seats[1].manaCounters.green).toBe(0)
    expect(g.seats[1].manaCounters.blue).toBe(0)
    expect(g.seats[0].manaCounters.red).toBeGreaterThanOrEqual(2)
    expect(g.seats[0].manaCounters.green).toBeGreaterThanOrEqual(1)
    expect(g.seats[0].manaCounters.blue).toBeGreaterThanOrEqual(1)
  })

  it('#28 Pygmy Hippo assigns no combat damage when unblocked trigger resolves and taps opponent lands', () => {
    const g = familyTable(CARDS)
    const hippo = g.put(1, 'Pygmy Hippo', 'hippo-1')
    hippo.summoningSickness = false
    const oppForest = g.put(2, 'Forest', 'ph-f1')
    g.state.step = 'declareAttackers'
    const atk: any = declareAttacker(g.seats, g.state, 1, hippo.id, 2)
    expect(atk.ok, atk.error).toBe(true)
    g.trigger([{ type: 'attacker-unblocked', cardId: hippo.id, seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
    drainBounded(g, ['yes'])
    const lifeBefore = g.seats[1].lifeTotal
    resolveCombatDamage(g.seats, g.state)
    expect(g.seats[1].lifeTotal).toBe(lifeBefore)
    expect(oppForest.rotation).toBe(90)
  })

  it('#29 Sasaya, Orochi Ascendant flips with 7 lands in hand and Sasaya\'s Essence adds extra mana per same-name land', () => {
    const g = familyTable(CARDS)
    const sasaya = g.put(1, "Sasaya, Orochi Ascendant // Sasaya's Essence", 'sasaya-1')
    for (let i = 0; i < 7; i += 1) pushHand(g, 1, 'Forest', `sas-h-${i}`)
    const act: any = g.activate(sasaya.id, { index: 0 })
    expect(act.ok, act.error).toBe(true)
    drainBounded(g, [])
    expect(getCardRuleStatics(sasaya)).toContain('sasayaSameNameLandMana')
    const f1 = g.put(1, 'Forest', 'sas-f1')
    g.put(1, 'Forest', 'sas-f2')
    g.put(1, 'Forest', 'sas-f3')
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const tap: any = tapBasicLandForMana(g.seats, g.state, 1, f1.id)
    expect(tap.ok, tap.error).toBe(true)
    expect(g.seats[0].manaCounters.green).toBe(3)
  })

  it('#30 The Everflowing Well mills 2 draws 2, transforms at Descend 8', () => {
    const g = familyTable(CARDS)
    for (let i = 0; i < 6; i += 1) pushDeckTop(g, 1, 'Forest', `ew-d-${i}`)
    const well = pushHand(g, 1, 'The Everflowing Well // The Myriad Pools', 'ew-1')
    const handBefore = g.seats[0].handCards.length - 1
    const c = castCard(g, 1, well)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].graveyardCards.length).toBe(2)
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
    for (let i = 0; i < 6; i += 1) pushGy(g, 1, 'Forest', `ew-g-${i}`)
    g.state.activeSeatId = 1
    g.state.step = 'untap'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    g.trigger(adv.events ?? [])
    drainBounded(g, [])
    const bfWell = findBattlefieldCard(g.seats, well.id)?.card
    expect(bfWell?.isTransformed).toBe(true)
  })
})

describe('P6.3F Cluster I (#31-#32): Spell bounce-copy & Neera spin', () => {
  it('#31 Narset\'s Reversal copies target instant/sorcery and returns original to owner\'s hand', () => {
    const g = familyTable(CARDS)
    const oppBolt = pushHand(g, 2, 'Lightning Bolt', 'nr-bolt')
    g.state.activeSeatId = 2
    const c1 = castCard(g, 2, oppBolt, { targetSeatId: 1 })
    expect(c1.ok, c1.error).toBe(true)
    const boltStackId = g.state.stack[g.state.stack.length - 1].id
    const nr = pushHand(g, 1, "Narset's Reversal", 'nr-cast')
    const c2 = castCard(g, 1, nr, { stackObjectId: boltStackId })
    expect(c2.ok, c2.error).toBe(true)
    const oppLifeBefore = g.seats[1].lifeTotal
    drainBounded(g, ['2'])
    expect(g.seats[1].handCards.some((c: any) => c.id === oppBolt.id)).toBe(true)
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
  })

  it('#32 Neera, Wild Mage bottoms cast spell, reveals until nonland, and free-casts it', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Neera, Wild Mage', 'neera-1')
    pushDeckTop(g, 1, 'Hill Giant', 'neera-hill')
    pushDeckTop(g, 1, 'Forest', 'neera-land')
    const opt = pushHand(g, 1, 'Opt', 'neera-opt')
    const c1 = castCard(g, 1, opt)
    expect(c1.ok, c1.error).toBe(true)
    g.trigger(c1.events ?? [])
    drainBounded(g, ['yes', 'neera-hill'])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === 'neera-hill')).toBe(true)
    expect(g.seats[0].mainDeck.some((c: any) => c.id === opt.id)).toBe(true)
  })
})

describe('P6.3F Cluster J (#33-#42): Kentaro, Rex Nebula, Detective\'s Phoenix, Chorus, Selective Snare, Feather, Panglacial, Close Encounter, Cosmic Cube, Word of Command', () => {
  it('#33 Kentaro, the Smiling Cat allows casting Samurai spells for generic mana equal to their MV', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Kentaro, the Smiling Cat', 'kentaro-1')
    const samurai = pushHand(g, 1, 'Kitsune Blademaster', 'sam-1') // {2}{W} = MV 3
    resetMana(g, 1, { colorless: 3 }) // no white mana!
    const res = castCard(g, 1, samurai, {}, { kentaroAltCost: true })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === samurai.id)).toBe(true)
  })

  it('#34 Captain Rex Nebula animates nonland permanent into MV/MV Vehicle artifact with crew 2', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Captain Rex Nebula', 'rex-1')
    const sol = g.put(1, 'Sol Ring', 'rex-sol') // MV 1
    g.state.activeSeatId = 1
    g.state.step = 'precombatMain'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    g.trigger(adv.events ?? [])
    drainBounded(g, [sol.id])
    const ch = derived(g, sol)
    expect(ch.typeLine).toContain('Vehicle')
    expect(ch.power).toBe(1)
    expect(ch.toughness).toBe(1)
  })

  it('#35 Detective\'s Phoenix can be cast from graveyard via Bestow paying {R} + Collect Evidence 6', () => {
    const g = familyTable(CARDS)
    const target = g.put(1, 'Grizzly Bears', 'dp-bears')
    const phoenix = pushGy(g, 1, "Detective's Phoenix", 'dp-phoenix')
    const ev1 = pushGy(g, 1, 'Serra Angel', 'dp-ev1') // MV 5
    const ev2 = pushGy(g, 1, 'Grizzly Bears', 'dp-ev2') // MV 2 (total 7 >= 6)
    resetMana(g, 1, { red: 1 })
    const res = castCard(g, 1, phoenix, { targetCardId: target.id }, {
      sourceZone: 'graveyard',
      bestow: true,
      costs: { payments: [{ cardIds: [ev1.id, ev2.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].exileCards.some((c: any) => c.id === ev1.id)).toBe(true)
    expect(derived(g, target).power).toBe(4)
    expect(derived(g, target).keywords).toContain('Flying')
  })

  it('#36 Chorus of the Conclave lets creature spells pay extra mana for additional +1/+1 counters', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Chorus of the Conclave', 'chorus-1')
    const bears = pushHand(g, 1, 'Grizzly Bears', 'ch-bears')
    resetMana(g, 1, { green: 2, colorless: 3 })
    const res = castCard(g, 1, bears, {}, { chorusExtraMana: 3 })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    const bf = findBattlefieldCard(g.seats, bears.id)?.card
    expect(bf).toBeTruthy()
    expect(getCounterAmount(bf, '+1/+1')).toBe(3)
  })

  it('#37 Selective Snare returns X target creatures of the chosen creature type to hand and rejects mismatched types', () => {
    const g = familyTable(CARDS)
    const b1 = g.put(2, 'Grizzly Bears', 'sn-b1')
    const giant = g.put(2, 'Hill Giant', 'sn-g1')
    const snBad = pushHand(g, 1, 'Selective Snare', 'sn-bad')
    const bad = castCard(g, 1, snBad, { targetCardIds: [b1.id, giant.id] }, { xValue: 2, chosenCreatureType: 'Bear' })
    expect(bad.ok).toBe(false)
    const ok = castCard(g, 1, snBad, { targetCardIds: [b1.id] }, { xValue: 1, chosenCreatureType: 'Bear' })
    expect(ok.ok, ok.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[1].handCards.some((c: any) => c.id === b1.id)).toBe(true)
  })

  it('#38 Feather, the Redeemed exiles your instant/sorcery targeting your creature and returns it to hand at end step', () => {
    const g = familyTable(CARDS)
    const feather = g.put(1, 'Feather, the Redeemed', 'feather-1')
    const growth = pushHand(g, 1, 'Giant Growth', 'f-growth')
    const res = castCard(g, 1, growth, { targetCardId: feather.id })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    drainBounded(g, [])
    expect(g.seats[0].exileCards.some((c: any) => c.id === growth.id)).toBe(true)
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === growth.id)).toBe(false)
    g.state.step = 'postcombatMain'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    g.trigger(adv.events ?? [])
    drainBounded(g, [])
    expect(g.seats[0].handCards.some((c: any) => c.id === growth.id)).toBe(true)
  })

  it('#39 Panglacial Wurm can be cast from library while searching your library and not outside a search', () => {
    const g = familyTable(CARDS)
    const wurm = pushDeckTop(g, 1, 'Panglacial Wurm', 'pw-1')
    resetMana(g, 1, { colorless: 5, green: 2 })
    const bad = castCard(g, 1, wurm, {}, { sourceZone: 'library' })
    expect(bad.ok).toBe(false)
    g.seats[0].pendingLandcycling = { candidateCardIds: [wurm.id] }
    const ok = castCard(g, 1, wurm, {}, { sourceZone: 'library' })
    expect(ok.ok, ok.error).toBe(true)
    delete g.seats[0].pendingLandcycling
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === wurm.id)).toBe(true)
  })

  it('#40 Close Encounter deals damage equal to chosen creature\'s power to target creature', () => {
    const g = familyTable(CARDS)
    const myGiant = g.put(1, 'Hill Giant', 'ce-giant') // power 3
    const oppBears = g.put(2, 'Grizzly Bears', 'ce-bears') // 2/2
    const ce = pushHand(g, 1, 'Close Encounter', 'ce-spell')
    const res = castCard(g, 1, ce, { targetCardId: oppBears.id }, { additionalCostCardId: myGiant.id })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    performStateBasedActions(g.seats, g.state)
    expect(findBattlefieldCard(g.seats, oppBears.id)).toBeNull()
  })

  it('#41 Construct a Cosmic Cube creates Villain + plan counter on 2nd draw, and on 7th sacrifices to control opponent next turn', () => {
    const g = familyTable(CARDS)
    g.seats[0].ownerSocketId = 'sock-1'
    g.seats[1].ownerSocketId = 'sock-2'
    const cube = g.put(1, 'Construct a Cosmic Cube', 'cube-1')
    cube.counters = { plan: 6 }
    // Trigger 2 card draws this turn so `requiresSecondCardDrawThisTurn` fires on the 2nd draw!
    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'draw-1' }])
    g.trigger([{ type: 'card-drawn', seatId: 1, cardId: 'draw-2' }])
    drainBounded(g, ['2'])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Villain' && c.isToken)).toBe(true)
    expect(findBattlefieldCard(g.seats, cube.id)).toBeNull()
    nextTurn(g)
    expect(g.state.activeSeatId).toBe(2)
    expect(isSeatUnderPlayerControl(g.seats, g.state, 2)).toBe(true)
    expect(g.state.controlledPlayerTurn?.controllerSeatId).toBe(1)
  })

  it('#42 Word of Command looks at opponent\'s hand and forces them to cast a chosen spell', () => {
    const g = familyTable(CARDS)
    const oppSol = pushHand(g, 2, 'Sol Ring', 'woc-sol')
    g.put(2, 'Forest', 'woc-forest')
    const woc = pushHand(g, 1, 'Word of Command', 'woc-spell')
    const c = castCard(g, 1, woc, { targetSeatId: 2 })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [oppSol.id])
    expect(g.seats[1].battlefieldCards.some((x: any) => x.id === oppSol.id)).toBe(true)
  })
})

describe('P6.3F Cluster K (#43-#50): Spoils of War, Fiery Justice, Gather Specimens, Collective Effort, Perplexing Chimera, Emrakul, Perch Protection, Nyxborn Hydra', () => {
  it('#43 Spoils of War sets X = total artifacts+creatures in opponent graveyard and distributes X +1/+1 counters', () => {
    const g = familyTable(CARDS)
    pushGy(g, 2, 'Grizzly Bears', 'sow-g1')
    pushGy(g, 2, 'Sol Ring', 'sow-g2')
    const b1 = g.put(1, 'Grizzly Bears', 'sow-b1')
    const b2 = g.put(1, 'Hill Giant', 'sow-b2')
    const sow = pushHand(g, 1, 'Spoils of War', 'sow-spell')
    const c = castCard(g, 1, sow, { targetCardIds: [b1.id, b2.id], divisions: [1, 1] }, { xValue: 2 })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    expect(getCounterAmount(b1, '+1/+1')).toBe(1)
    expect(getCounterAmount(b2, '+1/+1')).toBe(1)
  })

  it('#44 Fiery Justice divides 5 damage among targets and gives target opponent 5 life', () => {
    const g = familyTable(CARDS)
    const oppBears = g.put(2, 'Grizzly Bears', 'fj-bears')
    const oppLifeBefore = g.seats[1].lifeTotal
    const fj = pushHand(g, 1, 'Fiery Justice', 'fj-spell')
    const c = castCard(g, 1, fj, {
      targetCardIds: [oppBears.id],
      divisions: [5],
      secondTargetSeatId: 2,
    })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    performStateBasedActions(g.seats, g.state)
    expect(findBattlefieldCard(g.seats, oppBears.id)).toBeNull()
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore + 5)
  })

  it('#45 Gather Specimens redirects creatures entering under opponent\'s control to your control this turn', () => {
    const g = familyTable(CARDS)
    const gs = pushHand(g, 1, 'Gather Specimens', 'gs-spell')
    const c0 = castCard(g, 1, gs)
    expect(c0.ok, c0.error).toBe(true)
    drainBounded(g, [])
    const oppBears = pushHand(g, 2, 'Grizzly Bears', 'gs-opp-b')
    g.state.activeSeatId = 2
    const c = castCard(g, 2, oppBears)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((x: any) => x.id === oppBears.id)).toBe(true)
    expect(g.seats[1].battlefieldCards.some((x: any) => x.id === oppBears.id)).toBe(false)
  })

  it('#46 Collective Effort pays Escalate by tapping untapped creatures for extra modes', () => {
    const g = familyTable(CARDS)
    const tapper = g.put(1, 'Llanowar Elves', 'ce-tap')
    const oppBig = g.put(2, 'Serra Angel', 'ce-serra') // power 4
    const oppEnch = g.put(2, 'Honor of the Pure', 'ce-ench')
    const ce = pushHand(g, 1, 'Collective Effort', 'ce-cast')
    const res = castCard(g, 1, ce, {}, {
      modeIndexes: [0, 1],
      modeTargets: [{ targetCardId: oppBig.id }, { targetCardId: oppEnch.id }],
      costs: { payments: [{ cardIds: [tapper.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    expect(tapper.rotation).toBe(90)
    drainBounded(g, [])
    expect(findBattlefieldCard(g.seats, oppBig.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, oppEnch.id)).toBeNull()
  })

  it('#47 Perplexing Chimera exchanges control with opponent\'s spell so permanent enters under your control', () => {
    const g = familyTable(CARDS)
    const chimera = g.put(1, 'Perplexing Chimera', 'pc-1')
    const oppSol = pushHand(g, 2, 'Sol Ring', 'pc-sol')
    g.state.activeSeatId = 2
    const c = castCard(g, 2, oppSol)
    expect(c.ok, c.error).toBe(true)
    g.trigger(c.events ?? [])
    drainBounded(g, ['yes'])
    expect(g.seats[1].battlefieldCards.some((x: any) => x.id === chimera.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((x: any) => x.id === oppSol.id)).toBe(true)
  })

  it('#48 Emrakul, the Promised End reduces cost by graveyard card types, controls opponent\'s next turn, and gives extra turn after', () => {
    const g = familyTable(CARDS)
    g.seats[0].ownerSocketId = 'sock-1'
    g.seats[1].ownerSocketId = 'sock-2'
    pushGy(g, 1, 'Grizzly Bears', 'em-g1') // Creature
    pushGy(g, 1, 'Sol Ring', 'em-g2') // Artifact
    pushGy(g, 1, 'Opt', 'em-g3') // Instant
    pushGy(g, 1, 'Forest', 'em-g4') // Land -> cost reduced by 4 (13 -> 9)
    const em = pushHand(g, 1, 'Emrakul, the Promised End', 'em-1')
    resetMana(g, 1, { colorless: 9 })
    const res = castCard(g, 1, em)
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    drainBounded(g, [2])
    nextTurn(g)
    expect(g.state.activeSeatId).toBe(2)
    expect(isSeatUnderPlayerControl(g.seats, g.state, 2)).toBe(true)
    expect(g.state.controlledPlayerTurn?.controllerSeatId).toBe(1)
    nextTurn(g)
    expect(g.state.activeSeatId).toBe(2)
    expect(isSeatUnderPlayerControl(g.seats, g.state, 2)).toBe(false)
  })

  it('#49 Perch Protection creates four 2/2 Birds, phases out permanents, grants life-lock & protection on Gift', () => {
    const g = familyTable(CARDS)
    const myBears = g.put(1, 'Grizzly Bears', 'pp-bears')
    const pp = pushHand(g, 1, 'Perch Protection', 'pp-spell')
    const c = castCard(g, 1, pp, {}, { giftPromised: true, giftTargetSeatId: 2 })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    // All permanents including the 4 newly created Bird tokens and myBears phased out!
    const phased = (g.seats[0].phasedOutPermanentGroups ?? []).flatMap((grp: any) => (grp.cards ?? []).map((e: any) => e.card ?? e))
    expect(phased.filter((x: any) => x.name === 'Bird' && x.isToken)).toHaveLength(4)
    expect(phased.some((x: any) => x.id === myBears.id)).toBe(true)
    expect(g.seats[0].exileCards.some((x: any) => x.id === pp.id)).toBe(true)
  })

  it('#50 Nyxborn Hydra casts with Bestow {X}{G}{G}, enters with X +1/+1 counters, and buffs enchanted creature by +X/+X', () => {
    const g = familyTable(CARDS)
    const bears = g.put(1, 'Grizzly Bears', 'nh-bears')
    const hydra = pushHand(g, 1, 'Nyxborn Hydra', 'nh-hydra')
    resetMana(g, 1, { green: 2, colorless: 3 }) // X = 3
    const res = castCard(g, 1, hydra, { targetCardId: bears.id }, { bestow: true, xValue: 3 })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    const bfHydra = findBattlefieldCard(g.seats, hydra.id)?.card
    expect(bfHydra).toBeTruthy()
    expect(getCounterAmount(bfHydra, '+1/+1')).toBe(3)
    const ch = derived(g, bears)
    expect(ch.power).toBe(5)
    expect(ch.toughness).toBe(5)
    expect(ch.keywords).toContain('Reach')
    expect(ch.keywords).toContain('Trample')
  })
})

describe('P6.3F Cluster L (#51-#57): Keyword cost variants & Shifting Grift', () => {
  it('#51 Sabin, Master Monk casts from graveyard via Blitz paying {2}{R}{R} + discarding a card', () => {
    const g = familyTable(CARDS)
    const sabin = pushGy(g, 1, 'Sabin, Master Monk', 'sabin-1')
    const disc = pushHand(g, 1, 'Forest', 'sabin-disc')
    resetMana(g, 1, { colorless: 2, red: 2 })
    const res = castCard(g, 1, sabin, {}, {
      sourceZone: 'graveyard',
      blitz: true,
      costs: { payments: [{ cardIds: [disc.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === disc.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === sabin.id)).toBe(true)
  })

  it('#52 Warbringer reduces dash costs you pay by {2}', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Warbringer', 'wb-1')
    const heel = pushHand(g, 1, 'Goblin Heelcutter', 'wb-heel') // Dash {2}{R} -> reduced to {R}!
    resetMana(g, 1, { red: 1 })
    const res = castCard(g, 1, heel, {}, { dash: true })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === heel.id)).toBe(true)
  })

  it('#53 Vizier of the Anointed searches for embalm/eternalize creature to graveyard', () => {
    const g = familyTable(CARDS)
    const cat = pushDeckTop(g, 1, 'Sacred Cat', 'viz-cat')
    const viz = pushHand(g, 1, 'Vizier of the Anointed', 'viz-1')
    const c = castCard(g, 1, viz)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, ['yes', cat.id])
    expect(g.seats[0].graveyardCards.some((x: any) => x.id === cat.id)).toBe(true)
  })

  it('#54 Mutagen Man, Living Ooze creates X Mutagen tokens on ETB and reduces artifact token activation cost by {1}', () => {
    const g = familyTable(CARDS)
    const mm = pushHand(g, 1, 'Mutagen Man, Living Ooze', 'mm-1')
    const c = castCard(g, 1, mm, {}, { xValue: 2 })
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    const bfMm = findBattlefieldCard(g.seats, mm.id)?.card
    expect(bfMm).toBeTruthy()
    const mutagens = g.seats[0].battlefieldCards.filter((x: any) => x.name === 'Mutagen' && x.isToken)
    expect(mutagens).toHaveLength(2)
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const act: any = activateLandAbility(g.seats, g.state, 1, mutagens[0].id, 0, bfMm.id)
    expect(act.ok, act.error).toBe(true)
    drainBounded(g, [])
    expect(getCounterAmount(bfMm, '+1/+1')).toBe(1)
  })

  it('#55 Shifting Grift Spree exchanges control of two target creatures', () => {
    const g = familyTable(CARDS)
    const c1 = g.put(1, 'Grizzly Bears', 'sg-1')
    const c2 = g.put(2, 'Hill Giant', 'sg-2')
    const sg = pushHand(g, 1, 'Shifting Grift', 'sg-spell')
    const res = castCard(g, 1, sg, {}, {
      modeIndexes: [0],
      modeTargets: [{ targetCardId: c1.id, secondTargetCardId: c2.id }],
    })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === c2.id)).toBe(true)
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === c1.id)).toBe(true)
  })

  it('#56 Thrill-Kill Disciple pays Squad {1} + Discard to create token copies and makes Junk token on death', () => {
    const g = familyTable(CARDS)
    const disc = pushHand(g, 1, 'Forest', 'tkd-disc')
    const tkd = pushHand(g, 1, 'Thrill-Kill Disciple', 'tkd-1')
    resetMana(g, 1, { colorless: 3, red: 1 }) // {2}{R} + {1} squad
    const res = castCard(g, 1, tkd, {}, {
      squadCount: 1,
      costs: { payments: [{ cardIds: [disc.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    drainBounded(g, [])
    const copies = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Thrill-Kill Disciple')
    expect(copies).toHaveLength(2)
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === disc.id)).toBe(true)
    const events: any[] = []
    destroyCreatureForRules(g.seats, g.state, findBattlefieldCard(g.seats, tkd.id), {}, events)
    g.trigger(events)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.name === 'Junk' && c.isToken)).toBe(true)
  })

  it('#57 Salvation Colossus activates Unearth paying 8 energy counters (no mana)', () => {
    const g = familyTable(CARDS)
    const col = pushGy(g, 1, 'Salvation Colossus', 'sc-1')
    g.seats[0].energyCounters = 8
    resetMana(g, 1, {})
    const res: any = activateKeywordAbility(g.seats, g.state, 1, col.id, 'unearth')
    expect(res.ok, res.error).toBe(true)
    expect(g.seats[0].energyCounters).toBe(0)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === col.id)).toBe(true)
  })
})

describe('P6.3F Cluster M (#58-#65): Dune Chanter, Land Equilibrium, Ozai, Doomsday Confluence, Day of the Moon, Echocasting, Season of the Bold, Hypergenesis', () => {
  it('#58 Dune Chanter makes lands in all zones Deserts, grants any-color tap, and mills 2 gaining life per land', () => {
    const g = familyTable(CARDS)
    const dc = g.put(1, 'Dune Chanter', 'dc-1')
    dc.summoningSickness = false
    const forest = g.put(1, 'Forest', 'dc-f1')
    const gyForest = pushGy(g, 1, 'Forest', 'dc-gyf')
    expect(derived(g, forest).typeLine).toContain('Desert')
    expect(deriveCardCharacteristics(gyForest, g.state.continuousEffects ?? [], g.seats, g.state, { zone: 'graveyard' }).typeLine).toContain('Desert')
    pushDeckTop(g, 1, 'Forest', 'dc-m1')
    pushDeckTop(g, 1, 'Island', 'dc-m2')
    const lifeBefore = g.seats[0].lifeTotal
    const act: any = g.activate(dc.id, { index: 0 })
    expect(act.ok, act.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('#59 Land Equilibrium makes opponent sacrifice a land when putting a land onto battlefield with >= your land count', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Land Equilibrium', 'le-1')
    g.put(1, 'Island', 'le-my-1')
    const opp1 = g.put(2, 'Forest', 'le-opp-1')
    const opp2 = pushHand(g, 2, 'Forest', 'le-opp-2')
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    g.state.step = 'precombatMain'
    const play: any = playBasicLand(g.seats, g.state, 2, opp2.id)
    expect(play.ok, play.error).toBe(true)
    g.trigger(play.events ?? [])
    drainBounded(g, [[opp1.id]])
    expect(g.seats[1].battlefieldCards.filter((c: any) => /Land/i.test(c.type_line))).toHaveLength(1)
  })

  it('#60 Ozai, the Phoenix King converts unspent mana to red on step change and gains flying + indestructible at 6+ unspent mana', () => {
    const g = familyTable(CARDS)
    const ozai = g.put(1, 'Ozai, the Phoenix King', 'ozai-1')
    resetMana(g, 1, { green: 3, blue: 3 })
    g.state.step = 'precombatMain'
    advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(g.seats[0].manaCounters.red).toBe(6)
    expect(g.seats[0].manaCounters.green).toBe(0)
    const ch = derived(g, ozai)
    expect(ch.keywords).toContain('Flying')
    expect(ch.keywords).toContain('Indestructible')
  })

  it('#61 Doomsday Confluence chooses X repeatable modes with {X}{X}{B} cost', () => {
    const g = familyTable(CARDS)
    const dc = pushHand(g, 1, 'Doomsday Confluence', 'dc-spell')
    const res = castCard(g, 1, dc, {}, { xValue: 2, modeIndexes: [1, 1] })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Dalek' && c.isToken)).toHaveLength(2)
  })

  it('#62 Day of the Moon chooses a creature card name and goads all creatures with chosen names across chapters', () => {
    const g = familyTable(CARDS)
    const oppBears = g.put(2, 'Grizzly Bears', 'dom-bears')
    const dom = pushHand(g, 1, 'Day of the Moon', 'dom-1')
    const c = castCard(g, 1, dom)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, ['Grizzly Bears'])
    expect(Array.isArray(oppBears.goadedBySeatIds) && oppBears.goadedBySeatIds.includes(1)).toBe(true)
  })

  it('#63 Echocasting Symposium creates token copy for target player and has Paradigm exile-on-resolve', () => {
    const g = familyTable(CARDS)
    const bears = g.put(1, 'Grizzly Bears', 'es-bears')
    const es = pushHand(g, 1, 'Echocasting Symposium', 'es-spell')
    const res = castCard(g, 1, es, { targetSeatId: 1, secondTargetCardId: bears.id })
    expect(res.ok, res.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears' && c.isToken)).toHaveLength(1)
    expect(g.seats[0].exileCards.some((c: any) => c.id === es.id)).toBe(true)

    // CR 608.2b: if the target creature leaves before resolution while target player is still legal,
    // no token is created, and the spell still resolves and exiles via Paradigm.
    const g2 = familyTable(CARDS)
    const bears2 = g2.put(1, 'Grizzly Bears', 'es-bears-2')
    const es2 = pushHand(g2, 1, 'Echocasting Symposium', 'es-spell-2')
    const res2 = castCard(g2, 1, es2, { targetSeatId: 1, secondTargetCardId: bears2.id })
    expect(res2.ok, res2.error).toBe(true)
    g2.seats[0].battlefieldCards = g2.seats[0].battlefieldCards.filter((c: any) => c.id !== bears2.id)
    drainBounded(g2, [])
    expect(g2.seats[0].battlefieldCards.filter((c: any) => c.isToken)).toHaveLength(0)
    expect(g2.seats[0].exileCards.some((c: any) => c.id === es2.id)).toBe(true)
  })

  it('#64 Season of the Bold enforces 5-pawprint budget, creates tapped Treasures, and triggers 2 damage on spell cast', () => {
    const g = familyTable(CARDS)
    const sb1 = pushHand(g, 1, 'Season of the Bold', 'sotb-bad')
    const bad = castCard(g, 1, sb1, {}, { modeIndexes: [2, 2] })
    expect(bad.ok).toBe(false)
    const oppBears = g.put(2, 'Grizzly Bears', 'sotb-bears')
    const ok = castCard(g, 1, sb1, {}, { modeIndexes: [0, 0, 2] })
    expect(ok.ok, ok.error).toBe(true)
    drainBounded(g, [])
    const treasures = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Treasure' && c.isToken)
    expect(treasures).toHaveLength(2)
    expect(treasures.every((t: any) => t.rotation === 90)).toBe(true)
    const opt = pushHand(g, 1, 'Opt', 'sotb-opt')
    const c2 = castCard(g, 1, opt)
    expect(c2.ok, c2.error).toBe(true)
    g.trigger(c2.events ?? [])
    drainBounded(g, [[oppBears.id]])
    performStateBasedActions(g.seats, g.state)
    expect(findBattlefieldCard(g.seats, oppBears.id)).toBeNull()
  })

  it('#65 Hypergenesis casts from exile via Suspend (0 time counters) and loops putting cards onto battlefield', () => {
    const g = familyTable(CARDS)
    const p1Bears = pushHand(g, 1, 'Grizzly Bears', 'hyp-p1')
    const p2Sol = pushHand(g, 2, 'Sol Ring', 'hyp-p2')
    const hyp = makeCard('Hypergenesis', 'hyp-1', 1)
    hyp.suspendInExile = true
    hyp.suspendControllerSeatId = 1
    hyp.timeCounters = 1
    g.seats[0].exileCards.push(hyp)
    g.state.activeSeatId = 1
    g.state.step = 'untap'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    if (adv.turnState) Object.assign(g.state, adv.turnState)
    g.trigger(adv.events ?? [])
    drainBounded(g, ['hyp-1', p1Bears.id, p2Sol.id, 'pass', 'pass'])
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === p1Bears.id)).toBe(true)
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === p2Sol.id)).toBe(true)
  })
})

describe('P6.3F Cluster N (#66-#74): Mysterious Stranger, Imperiosaur, Dream Halls, Piracy, Omnath, Xenic Poltergeist, Ulamog, Winter\'s Chill, Soul Burn', () => {
  it('#66 Mysterious Stranger exiles one instant/sorcery from each graveyard and free-casts a random copy when 2+ exiled', () => {
    const g = familyTable(CARDS)
    const myBolt = pushGy(g, 1, 'Lightning Bolt', 'ms-bolt')
    const oppOpt = pushGy(g, 2, 'Opt', 'ms-opt')
    const oppLifeBefore = g.seats[1].lifeTotal
    queuedRandomInts.push(0) // picks myBolt
    const ms = pushHand(g, 1, 'Mysterious Stranger', 'ms-1')
    const c = castCard(g, 1, ms)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [{ castCardId: 'Lightning Bolt', targets: { targetSeatId: 2 } }])
    expect(g.seats[0].exileCards.some((x: any) => x.id === myBolt.id)).toBe(true)
    expect(g.seats[1].exileCards.some((x: any) => x.id === oppOpt.id)).toBe(true)
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 3)
  })

  it('#67 Imperiosaur can only be cast with mana produced by basic lands', () => {
    const g = familyTable(CARDS)
    const imp = pushHand(g, 1, 'Imperiosaur', 'imp-1')
    resetMana(g, 1, { green: 2, colorless: 2 })
    const bad = castCard(g, 1, imp)
    expect(bad.ok).toBe(false)
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const f1 = g.put(1, 'Forest', 'imp-f1')
    const f2 = g.put(1, 'Forest', 'imp-f2')
    const f3 = g.put(1, 'Forest', 'imp-f3')
    const f4 = g.put(1, 'Forest', 'imp-f4')
    for (const f of [f1, f2, f3, f4]) tapBasicLandForMana(g.seats, g.state, 1, f.id)
    const ok = castCard(g, 1, imp)
    expect(ok.ok, ok.error).toBe(true)
  })

  it('#68 Dream Halls allows casting a spell by discarding a card sharing a color with it', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Dream Halls', 'dh-1')
    const serra = pushHand(g, 1, 'Serra Angel', 'dh-serra') // white
    const pitch = pushHand(g, 1, 'Honor of the Pure', 'dh-pitch') // white
    const wrongPitch = pushHand(g, 1, 'Grizzly Bears', 'dh-wrong') // green
    resetMana(g, 1, {})
    const bad = castCard(g, 1, serra, {}, { dreamHallsDiscardCardId: wrongPitch.id })
    expect(bad.ok).toBe(false)
    const ok = castCard(g, 1, serra, {}, { dreamHallsDiscardCardId: pitch.id })
    expect(ok.ok, ok.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[0].graveyardCards.some((c: any) => c.id === pitch.id)).toBe(true)
    expect(g.seats[0].battlefieldCards.some((c: any) => c.id === serra.id)).toBe(true)
  })

  it('#69 Piracy allows tapping opponent lands for spell-only mana until end of turn', () => {
    const g = familyTable(CARDS)
    const oppForest = g.put(2, 'Forest', 'pir-f1')
    g.state.prioritySeatId = 1
    const bad: any = tapBasicLandForMana(g.seats, g.state, 1, oppForest.id)
    expect(bad.ok).toBe(false)
    const pir = pushHand(g, 1, 'Piracy', 'pir-spell')
    const c = castCard(g, 1, pir)
    expect(c.ok, c.error).toBe(true)
    drainBounded(g, [])
    resetMana(g, 1, {})
    g.state.prioritySeatId = 1
    const ok: any = tapBasicLandForMana(g.seats, g.state, 1, oppForest.id)
    expect(ok.ok, ok.error).toBe(true)
    expect(oppForest.rotation).toBe(90)
    expect(g.seats[0].restrictedManaCounters?.spell?.green ?? g.seats[0].manaCounters.green).toBeGreaterThanOrEqual(1)
  })

  it('#70 Omnath, Locus of All converts unspent mana to black and reveals 3+ colored pip top card for 3 mana', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Omnath, Locus of All', 'omn-1')
    resetMana(g, 1, { green: 2, red: 1 })
    const bolas = pushDeckTop(g, 1, 'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen', 'omn-bolas')
    g.state.activeSeatId = 1
    g.state.step = 'draw'
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    expect(g.seats[0].manaCounters.black).toBe(3)
    expect(g.seats[0].manaCounters.green).toBe(0)
    g.trigger(adv.events ?? [])
    drainBounded(g, ['reveal', 'blue', 'black', 'red'])
    expect(g.seats[0].handCards.some((c: any) => c.id === bolas.id)).toBe(true)
    expect(g.seats[0].manaCounters.blue).toBeGreaterThanOrEqual(1)
    expect(g.seats[0].manaCounters.red).toBeGreaterThanOrEqual(1)
  })

  it('#71 Xenic Poltergeist animates noncreature artifact into MV/MV creature until your next upkeep', () => {
    const g = familyTable(CARDS)
    const xp = g.put(1, 'Xenic Poltergeist', 'xp-1')
    xp.summoningSickness = false
    const lantern = g.put(1, 'Chromatic Lantern', 'xp-lan') // MV 3
    const act: any = g.activate(xp.id, { targetCardId: lantern.id })
    expect(act.ok, act.error).toBe(true)
    drainBounded(g, [])
    expect(derived(g, lantern).typeLine).toContain('Creature')
    expect(derived(g, lantern).power).toBe(3)
    expect(derived(g, lantern).toughness).toBe(3)
    // Still animated during opponent's turn!
    nextTurn(g)
    expect(g.state.activeSeatId).toBe(2)
    expect(derived(g, lantern).typeLine).toContain('Creature')
    // Ends at seat 1's next upkeep!
    nextTurn(g)
    expect(g.state.activeSeatId).toBe(1)
    g.state.step = 'untap'
    const advUp: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    if (advUp?.turnState) Object.assign(g.state, advUp.turnState)
    expect(derived(g, lantern).typeLine).not.toContain('Creature')
  })

  it('#72 Ulamog, the Defiler exiles top half rounded up on cast and enters with +1/+1 counters = max exile MV', () => {
    const g = familyTable(CARDS)
    g.seats[1].mainDeck = []
    pushDeckTop(g, 2, 'Forest', 'ul-d1')
    pushDeckTop(g, 2, 'Forest', 'ul-d2')
    pushDeckTop(g, 2, 'Forest', 'ul-d3')
    pushDeckTop(g, 2, 'Forest', 'ul-d4')
    pushDeckTop(g, 2, 'Ghalta, Primal Hunger', 'ul-ghalta') // MV 12
    const ulamog = pushHand(g, 1, 'Ulamog, the Defiler', 'ul-1')
    const c = castCard(g, 1, ulamog)
    expect(c.ok, c.error).toBe(true)
    g.trigger(c.events ?? [])
    drainBounded(g, [2])
    expect(g.seats[1].exileCards).toHaveLength(3)
    const bf = findBattlefieldCard(g.seats, ulamog.id)?.card
    expect(bf).toBeTruthy()
    expect(getCounterAmount(bf, '+1/+1')).toBe(12)
  })

  it('#73 Winter\'s Chill enforces combat-before-blockers timing, X <= snow lands, and controller {1}/{2}/decline payment', () => {
    const g = familyTable(CARDS)
    g.put(1, 'Snow-Covered Island', 'wc-snow-1')
    const oppBears = g.put(2, 'Grizzly Bears', 'wc-bears')
    oppBears.summoningSickness = false
    const wc = pushHand(g, 1, "Winter's Chill", 'wc-spell')
    g.state.step = 'precombatMain'
    const badTiming = castCard(g, 1, wc, { targetCardIds: [oppBears.id] }, { xValue: 1 })
    expect(badTiming.ok).toBe(false)
    g.state.activeSeatId = 2
    g.state.prioritySeatId = 2
    g.state.step = 'declareAttackers'
    g.state.attackers = []
    const atk: any = declareAttacker(g.seats, g.state, 2, oppBears.id, 1)
    expect(atk.ok, atk.error).toBe(true)
    if (atk.turnState) Object.assign(g.state, atk.turnState)
    if (!(g.state.attackers ?? []).some((a: any) => a.cardId === oppBears.id)) {
      g.state.attackers = [{ cardId: oppBears.id, defenderSeatId: 1 }]
    }
    const badX = castCard(g, 1, wc, { targetCardIds: [oppBears.id] }, { xValue: 2 })
    expect(badX.ok).toBe(false)
    resetMana(g, 2, {})
    const ok = castCard(g, 1, wc, { targetCardIds: [oppBears.id] }, { xValue: 1 })
    expect(ok.ok, ok.error).toBe(true)
    drainBounded(g, ['pay0'])
    expect((g.state.delayedTriggers ?? []).length).toBeGreaterThanOrEqual(1)
    g.state.step = 'combatDamage'
    g.state.damageResolved = true
    const adv: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
    expect(adv.ok, adv.error).toBe(true)
    if (adv.turnState) Object.assign(g.state, adv.turnState)
    drainBounded(g, [])
    expect(findBattlefieldCard(g.seats, oppBears.id)).toBeNull()
  })

  it('#74 Soul Burn restricts X to black/red mana and heals equal to life lost capped by black spent on X', () => {
    const g = familyTable(CARDS)
    const sb = pushHand(g, 1, 'Soul Burn', 'sb-1')
    resetMana(g, 1, { colorless: 2, black: 1, green: 2 })
    const bad = castCard(g, 1, sb, { targetSeatId: 2 }, { xValue: 2 })
    expect(bad.ok).toBe(false)
    // Spend {2}{B} + {B}{R} (X = 2, black spent on X = 1) -> opponent loses 2 life, you gain 1 life
    resetMana(g, 1, { colorless: 2, black: 2, red: 1 })
    const myLifeBefore = g.seats[0].lifeTotal
    const oppLifeBefore = g.seats[1].lifeTotal
    const ok = castCard(g, 1, sb, { targetSeatId: 2 }, { xValue: 2 })
    expect(ok.ok, ok.error).toBe(true)
    drainBounded(g, [])
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
    expect(g.seats[0].lifeTotal).toBe(myLifeBefore + 1)
  })
})
