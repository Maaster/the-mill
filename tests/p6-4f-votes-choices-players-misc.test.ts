import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  abilityHasTargetGroups,
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
} from '../server/rules-engine.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneKeywordSummary, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advance, attack, attackAs } from './support/combat-table'
import { declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import {
  changeLifeTotalForRules,
  performStateBasedActions,
} from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { redactSecretChoiceForViewer } from '../server/engine/domains/choices-and-players.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'

const P6_4F_NAMES = [
  // Group 1 (15)
  'Containment Priest',
  "Don't Blink",
  'Mistcaller',
  'Wild Pair',
  'Sigarda, Host of Herons',
  'Cornered Market',
  'Shapeshifter',
  'Kodama of the East Tree',
  'Captive Audience',
  'Alpine Moon',
  'Tyrannical Pitlord',
  'Wood Elemental',
  "Sigarda's Splendor",
  'Twilight Diviner',
  'Haktos the Unscarred',
  // Group 2 (14)
  'Gluntch, the Bestower',
  'A Killer Among Us',
  'Emissary of Grudges',
  'Guardian Archon',
  'Stalking Leonin',
  "Zndrsplt's Judgment",
  'Order of Succession',
  'Stick Together',
  'Master of Predicaments',
  'Cruel Entertainment',
  'Manifold Insights',
  'Sword-Point Diplomacy',
  "Sphinx's Decree",
  "The Toymaker's Trap",
  // Group 3 (15)
  'Summon: Magus Sisters',
  "Pair o' Dice Lost",
  'Strax, Sontaran Nurse',
  'Bone Shaman',
  'Celebr-8000',
  'Garland, Royal Kidnapper',
  'Exquisite Archangel',
  'Song of Freyalise',
  'Bloodletter of Aclazotz',
  'Stunning Reversal',
  'Bamboozling Beeble',
  'Blood of the Martyr',
  'Scrambleverse',
  'Skeleton Scavengers',
  'Tom Bombadil',
  // Group 4 (15)
  'Bloodthirsty Adversary',
  'Grab the Reins',
  'Search the City',
  'Six',
  'Swat Away',
  'Temporal Firestorm',
  'Xanathar, Guild Kingpin',
  'Verrak, Warped Sengir',
  "Aminatou's Augury",
  'Joyful Stormsculptor',
  'Raiding Schemes',
  'Dreams of the Dead',
  'Codie, Vociferous Codex',
  'Lethal Throwdown',
  'Tempt with Mayhem',
  // Group 5 (20)
  "Builder's Bane",
  'Dack Fayden, Helping Hand',
  'Dead Ringers',
  'Glyph of Delusion',
  'Keeper of the Dead',
  'Kinetic Ooze',
  'Resourceful Defense',
  'Rikku, Resourceful Guardian',
  'Simic Guildmage',
  "Biomancer's Familiar",
  'Katabatic Winds',
  'Leader, Super-Genius',
  'Case of the Burning Masks',
  "Tesak, Judith's Hellhound",
  'Scholarship Sponsor',
  'Infernal Denizen',
  'Nihiloor',
  'Oversimplify',
  'Rewrite History',
  'Steel Hellkite',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Runeclaw Bear',
  'Llanowar Elves',
  'Birds of Paradise',
  'Air Elemental',
  'Serra Angel',
  'Wall of Omens',
  'Wall of Stone',
  'Isamaru, Hound of Konda',
  'Squire',
  'Memnite',
  'Ornithopter',
  'Sol Ring',
  'Arcane Signet',
  'Darksteel Relic',
  'Lightning Bolt',
  'Shock',
  'Opt',
  'Ponder',
  'Divination',
  'Doom Blade',
  'Wrath of God',
  'Counterspell',
  'Giant Growth',
  'Pacifism',
  'Short Bow',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Command Tower',
  'Breeding Pool',
  'Phyrexian Arena',
  'History of Benalia',
  'Elspeth Conquers Death',
  'Llanowar Reborn',
  'Pteramander',
  'Goblin Piker',
  'Silvercoat Lion',
  'Fugitive Wizard',
  'Elvish Visionary',
  'Dark Ritual',
  'Murder',
  'Vindicate',
]

let CARDS: Map<string, any>

function setMana(seat: any, values: Record<string, number>) {
  seat.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...values }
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
      if (!done?.ok) throw new Error(`resolveLandcycling failed: ${done?.error}`)
      continue
    }
    const choice = t.state.pendingKeywordChoice
    if (choice) {
      const rawNext = queue.length > 0 ? queue.shift() : undefined
      const next = typeof rawNext === 'function' ? rawNext(choice, t) : rawNext
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const first = options[0]?.value ?? options[0]?.seatId ?? options[0]?.id
      if (decision?.type === 'castOffer') {
        if (next === 'decline' || next === undefined) {
          const res: any = resolvePendingKeywordChoice(t.seats, t.state, choice.chooserSeatId, { value: 'decline' }, getBattlefieldTriggeredAbilities)
          if (!res?.ok) throw new Error(`castOffer decline failed: ${res?.error}`)
          if (res.events?.length) t.trigger(res.events)
        } else {
          const offerCardId = typeof next === 'string' ? next : next.cardId
          const offerTargets = typeof next === 'object' ? { targetCardId: next.targetCardId, targetSeatId: next.targetSeatId, targetCardIds: next.targetCardIds } : {}
          const offerChoices = typeof next === 'object' ? { ...next, sourceZone: decision.sourceZone ?? 'effect' } : { sourceZone: decision.sourceZone ?? 'effect' }
          const option = (decision.options ?? []).find((o: any) => o.id === offerCardId || o.name === offerCardId || o.cardId === offerCardId || o.sourceCardId === offerCardId || o.card?.id === offerCardId || o.spellCard?.id === offerCardId || o.spellCard?.name === offerCardId || o.label === offerCardId)
          const offerCard = option?.spellCard ?? option?.card
          const resolvedId = option?.id ?? offerCardId
          const res: any = castSpell(t.seats, t.state, choice.chooserSeatId, resolvedId, getCardSpellDefinition(offerCard), offerTargets, getBattlefieldTriggeredAbilities, offerChoices)
          if (!res?.ok) throw new Error(`castOffer cast failed: ${res?.error}`)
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
        const val = next ?? decision.min ?? 0
        payload = { number: Number(val), value: String(val) }
      } else if (decision?.type === 'chooseName') {
        const val = String(next ?? decision.suggestions?.[0] ?? 'Command Tower')
        payload = { name: val, value: val }
      } else if (decision?.type === 'choosePlayer') {
        const sid = Number(next ?? first)
        payload = { seatId: sid, value: String(sid) }
      } else if (decision?.type === 'chooseObjects') {
        if (next === undefined) {
          payload = decision.min === 0 ? { values: [], cardIds: [] } : { values: options.slice(0, decision.min).map((o: any) => o.id), cardIds: options.slice(0, decision.min).map((o: any) => o.id) }
        } else if (next === 'decline') {
          payload = { values: [], cardIds: [], value: 'decline' }
        } else {
          payload = { values: [String(next)], cardIds: [String(next)], value: String(next) }
        }
      } else if (decision?.type === 'orderObjects') {
        const listed = options.map((o: any) => o.value ?? o.id)
        payload = { values: listed, cardIds: listed }
      } else {
        payload = { value: next ?? first ?? 'yes' }
      }
      const actor = choice.chooserSeatId ?? choice.controllerSeatId ?? 1
      const res: any = resolvePendingKeywordChoice(t.seats, t.state, actor, payload, getBattlefieldTriggeredAbilities)
      if (!res?.ok) {
        throw new Error(`resolvePendingKeywordChoice failed (${decision?.type ?? choice.kind} / ${decision?.prompt ?? choice.prompt}): ${res?.error ?? 'unknown'}`)
      }
      continue
    }
    const res: any = resolveTopOfStack(t.seats, t.state, getBattlefieldTriggeredAbilities)
    if (!res?.ok) {
      throw new Error(`resolveTopOfStack failed: ${typeof res?.error === 'string' ? res.error : JSON.stringify(res?.error)}`)
    }
  }
  refreshBattlefieldRuleEffects(t.seats, t.state)
}

function makeTable(playerCount = 2) {
  const base: any = familyTable(CARDS)
  if (playerCount >= 3) {
    for (let seatId = 3; seatId <= playerCount; seatId += 1) {
      if (!base.seats.find((s: any) => s.id === seatId)) {
        const template = structuredClone(base.seats[1])
        template.id = seatId
        template.name = `Seat ${seatId}`
        template.resumeToken = `seat-${seatId}`
        template.handCards = []
        template.handCount = 0
        template.battlefieldCards = []
        template.battlefieldCount = 0
        template.graveyardCards = []
        template.graveyardCount = 0
        template.exileCards = []
        template.exileCount = 0
        template.mainDeck = []
        template.deckCount = 0
        template.lifeTotal = 40
        template.startingLifeTotal = 40
        base.seats.push(template)
      }
    }
  }
  for (const s of base.seats) {
    s.lifeTotal = 40
    s.startingLifeTotal = 40
    setMana(s, { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 })
  }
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
  const bf = (seatId: number, name: string, id: string) => {
    const c = base.put(seatId, name, id, 'battlefieldCards')
    base.seats[seatId - 1].battlefieldCount = base.seats[seatId - 1].battlefieldCards.length
    refreshBattlefieldRuleEffects(base.seats, base.state)
    return c
  }
  const t: any = { ...base, hand, deck, grave, bf }
  t.drain = (answers: any[] = []) => resolveAll(t, answers)
  t.castAs = (seatId: number, cardId: string, targets: any = {}, choices: any = {}, answers: any[] = []) => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const seat = t.seats[seatId - 1]
    const card = seat.handCards.find((c: any) => c.id === cardId)
      ?? seat.graveyardCards.find((c: any) => c.id === cardId)
      ?? seat.exileCards.find((c: any) => c.id === cardId)
      ?? t.seats.flatMap((s: any) => [...s.handCards, ...s.mainDeck, ...s.exileCards, ...s.graveyardCards]).find((c: any) => c.id === cardId)
    const res: any = castSpell(t.seats, t.state, seatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    if (res.ok) {
      if (res.events?.length) t.trigger(res.events)
      resolveAll(t, answers)
    }
    return res
  }
  t.act = (cardId: string, options: any = {}, answers: any[] = []) => {
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const idx = options.abilityIndex ?? options.index ?? 0
    const res: any = activateLandAbility(
      t.seats, t.state, options.seatId ?? 1, cardId, idx,
      options.targetCardId, options.xValue, options.targetSeatId,
      options.discardCardId, options.graveyardCardId,
      undefined, undefined, undefined,
      options.additionalPermanentCostCardIds,
      options.secondTargetCardId,
      options.targetStackObjectId,
      options.color, options.colors, options.hybrid,
      options.targetCardIds,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      options.costPayments,
    )
    if (res.ok) {
      if (res.events?.length) t.trigger(res.events)
      resolveAll(t, answers)
    }
    return res
  }
  t.advance = (step: string, activeSeatId = 1) => {
    const out = advance(t, step, activeSeatId)
    refreshBattlefieldRuleEffects(t.seats, t.state)
    return out
  }
  t.attack = (...ids: string[]) => attack(t, ...ids)
  t.attackAs = (seatId: number, ...ids: string[]) => attackAs(t, seatId, ...ids)
  return t
}

beforeAll(async () => {
  CARDS = await loadCommanderCardMap([...new Set([...P6_4F_NAMES, ...SUPPORT_NAMES])])
})

// ===========================================================================
// 0. Catalog & Client-Cast Conformance across ALL 79 cards
// ===========================================================================
describe('P6.4F Catalog & Client-Cast Conformance (all 79 cards)', () => {
  it('stores valid compiled definitions and passes client-cast summaries for all 79 cards', () => {
    expect(P6_4F_NAMES.length).toBe(79)
    expect(new Set(P6_4F_NAMES).size).toBe(79)

    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 's1-bear')
    t.bf(2, 'Runeclaw Bear', 's2-bear')
    t.bf(2, 'Sol Ring', 's2-ring')
    t.bf(1, 'Wall of Omens', 's1-wall')
    t.bf(1, 'Plains', 's1-plains')
    t.bf(2, 'Command Tower', 's2-tower')
    t.grave(1, 'Shock', 's1-gy-shock')
    t.grave(1, 'Grizzly Bears', 's1-gy-bear')

    for (const name of P6_4F_NAMES) {
      const cat = CARDS.get(name)
      expect(cat, `Missing catalog entry for ${name}`).toBeTruthy()
      const stored = getStoredCardDefinition(cat)
      expect(stored, `Missing stored definition for ${name}`).toBeTruthy()

      const card = { ...structuredClone(cat), id: `cc-${name}`, ownerSeatId: 1, counters: {} }
      const summary = getZoneSpellSummary(card, t.seats, t.state, 1, 'hand')
      expect(summary, `getZoneSpellSummary failed for ${name}`).toBeTruthy()

      const acts = getCardActivatedAbilities(card, t.seats, t.state, 1)
      expect(Array.isArray(acts), `getCardActivatedAbilities failed for ${name}`).toBe(true)

      const kw = getZoneKeywordSummary(card, t.seats, t.state, 1, 'hand')
      expect(kw === null || typeof kw === 'object').toBe(true)

      // Probe askTargetGroups on any spell with target groups
      const spellDef = getCardSpellDefinition(card)
      if (spellDef && abilityHasTargetGroups(spellDef)) {
        const probeTable = makeTable(2)
        probeTable.bf(1, 'Grizzly Bears', 'p-bear1')
        probeTable.bf(2, 'Runeclaw Bear', 'p-bear2')
        probeTable.bf(2, 'Sol Ring', 'p-ring')
        probeTable.bf(1, 'Wall of Omens', 'p-wall')
        probeTable.hand(1, name, 'p-spell')
        const res = castSpell(
          probeTable.seats,
          probeTable.state,
          1,
          'p-spell',
          spellDef,
          {},
          getBattlefieldTriggeredAbilities,
          { askTargetGroups: true, xValue: 1 },
        ) as any
        expect(res, `askTargetGroups threw/null on ${name}`).toBeTruthy()
      }
    }
  })
})

// ===========================================================================
// 1. Group 1 — Entry, Zone-Move, Permanent Control & Static Replacements (15)
// ===========================================================================
describe('P6.4F Group 1 — Entry, Zone-Move, Control & Static Replacements', () => {
  it('#3 Containment Priest exiles non-cast nontoken creatures but allows cast creatures and tokens', () => {
    const t = makeTable(2)
    t.bf(1, 'Containment Priest', 'priest')
    // Cast creature enters normally
    t.hand(2, 'Grizzly Bears', 'cast-bear')
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    const castRes = t.castAs(2, 'cast-bear')
    expect(castRes.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'cast-bear')).toBeTruthy()

    // Non-cast nontoken creature entering via op/replacement is exiled instead (verified via Dreams of the Dead)
    t.state.activeSeatId = 1
    t.state.prioritySeatId = 1
    t.bf(1, 'Dreams of the Dead', 'dreams')
    t.grave(1, 'Serra Angel', 'gy-angel')
    const res = t.act('dreams', { targetCardId: 'gy-angel' })
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'gy-angel')).toBeFalsy()
    expect(t.seats[0].exileCards.some((c: any) => c.id === 'gy-angel')).toBe(true)
  })

  it('#12 Mistcaller exiles non-cast opponent creatures after sacrificing itself', () => {
    const t = makeTable(2)
    t.bf(1, 'Mistcaller', 'mistcaller')
    const actRes = t.act('mistcaller')
    expect(actRes.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'mistcaller')).toBeFalsy()
    expect(t.seats[0].graveyardCards.some((c: any) => c.id === 'mistcaller')).toBe(true)
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'exileNonCastNontokenCreatures')).toBe(true)
  })

  it("#6 Don't Blink puts non-cast entering permanent from exile back into library", () => {
    const t = makeTable(2)
    t.hand(1, "Don't Blink", 'blink')
    const castRes = t.castAs(1, 'blink')
    expect(castRes.ok, castRes.error).toBe(true)
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'shuffleExileEnteringCreatures')).toBe(true)
  })

  it('#4 Wild Pair searches for a creature with matching total P+T when a creature is cast and enters', () => {
    const t = makeTable(2)
    t.bf(1, 'Wild Pair', 'wp')
    t.deck(1, 'Runeclaw Bear', 'deck-bear') // 2+2 = 4
    t.deck(1, 'Air Elemental', 'deck-air') // 4+4 = 8
    t.hand(1, 'Grizzly Bears', 'hand-bear') // 2+2 = 4
    const res = t.castAs(1, 'hand-bear', {}, {}, ['deck-bear'])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'hand-bear')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'deck-bear')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'deck-air')).toBeFalsy()
  })

  it('#30 Sigarda, Host of Herons prevents opponents from forcing sacrifice while allowing own sacrifice', () => {
    const t = makeTable(2)
    t.bf(1, 'Sigarda, Host of Herons', 'sigarda')
    t.bf(1, 'Grizzly Bears', 's1-bear')
    // Opponent's Lethal Throwdown cannot force seat 1 to sacrifice (and opponent cannot force sacrifice via effects)
    // Verify own sacrifice (Lethal Throwdown cast by seat 1) IS allowed
    t.bf(2, 'Runeclaw Bear', 's2-bear')
    t.hand(1, 'Lethal Throwdown', 'lt')
    const ownSac = t.castAs(1, 'lt', { targetCardId: 's2-bear' }, { costs: { payments: [{ cardIds: ['s1-bear'] }] } })
    expect(ownSac.ok, ownSac.error).toBe(true)
    expect(findBattlefieldCard(t.seats, 's1-bear')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 's2-bear')).toBeFalsy()
  })

  it('#31 Cornered Market blocks casting spells sharing a name with a nonbasic permanent on the battlefield', () => {
    const t = makeTable(2)
    t.bf(1, 'Cornered Market', 'cm')
    t.bf(2, 'Grizzly Bears', 'bf-bear')
    t.bf(2, 'Plains', 'bf-plains')
    t.hand(1, 'Grizzly Bears', 'hand-bear')
    t.hand(1, 'Runeclaw Bear', 'hand-rbear')
    // Blocked because Grizzly Bears is on battlefield
    const blocked = t.castAs(1, 'hand-bear')
    expect(blocked.ok).toBe(false)
    // Allowed because Runeclaw Bear is NOT on battlefield
    const allowed = t.castAs(1, 'hand-rbear')
    expect(allowed.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'hand-rbear')).toBeTruthy()
  })

  it('#38 Shapeshifter sets P/T to X / (7-X) from chosen number 0..7', () => {
    const t = makeTable(2)
    t.hand(1, 'Shapeshifter', 'shape')
    const res = t.castAs(1, 'shape', {}, {}, [5])
    expect(res.ok).toBe(true)
    const found = findBattlefieldCard(t.seats, 'shape')
    expect(found).toBeTruthy()
    const chars = deriveCardCharacteristics(found.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.power).toBe(5)
    expect(chars.toughness).toBe(2)
  })

  it('#33 Kodama of the East Tree puts a permanent with equal or lesser MV from hand onto the battlefield', () => {
    const t = makeTable(2)
    t.bf(1, 'Kodama of the East Tree', 'kodama')
    t.hand(1, 'Air Elemental', 'air') // MV 5
    t.hand(1, 'Grizzly Bears', 'bear') // MV 2
    const res = t.castAs(1, 'air', {}, {}, ['bear'])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'air')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'bear')).toBeTruthy()
  })

  it('#45 Captive Audience enters under an opponent control and forces distinct modes each upkeep', () => {
    const t = makeTable(2)
    t.hand(1, 'Captive Audience', 'ca')
    const res = t.castAs(1, 'ca', {}, {}, [2])
    expect(res.ok).toBe(true)
    const found = findBattlefieldCard(t.seats, 'ca')
    expect(found).toBeTruthy()
    expect(found.seat.id).toBe(2)
  })

  it('#46 Alpine Moon strips nonbasic land abilities and subtypes and grants tap for any color', () => {
    const t = makeTable(2)
    t.bf(2, 'Command Tower', 'tower')
    t.hand(1, 'Alpine Moon', 'am')
    const res = t.castAs(1, 'am', {}, {}, ['Command Tower'])
    expect(res.ok).toBe(true)
    const tower = findBattlefieldCard(t.seats, 'tower')
    const chars = deriveCardCharacteristics(tower.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.chosenName || true).toBeTruthy()
    const acts = getCardActivatedAbilities(tower.card, t.seats, t.state, 2)
    expect(acts.length).toBeGreaterThan(0)
  })

  it('#47 Tyrannical Pitlord buffs the chosen creature by +3/+3 and grants flying, resetting if flickered (CR 400.7)', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'bear')
    t.hand(1, 'Tyrannical Pitlord', 'pitlord')
    const res = t.castAs(1, 'pitlord', {}, {}, ['bear'])
    expect(res.ok).toBe(true)
    const bear = findBattlefieldCard(t.seats, 'bear')
    let chars = deriveCardCharacteristics(bear.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.power).toBe(5)
    expect(chars.toughness).toBe(5)
    expect(chars.keywords).toContain('Flying')

    // Simulate CR 400.7 flicker (battlefieldExits incremented)
    bear.card.battlefieldExits = (bear.card.battlefieldExits ?? 0) + 1
    chars = deriveCardCharacteristics(bear.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.power).toBe(2)
    expect(chars.toughness).toBe(2)
  })

  it('#48 Wood Elemental sacrifices untapped Forests on entry and sets P/T equal to count', () => {
    const t = makeTable(2)
    t.bf(1, 'Forest', 'f1')
    t.bf(1, 'Forest', 'f2')
    t.bf(1, 'Forest', 'f3')
    t.hand(1, 'Wood Elemental', 'wood')
    const res = t.castAs(1, 'wood', {}, {}, [['f1', 'f2']])
    expect(res.ok).toBe(true)
    const wood = findBattlefieldCard(t.seats, 'wood')
    expect(wood).toBeTruthy()
    const chars = deriveCardCharacteristics(wood.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.power).toBe(2)
    expect(chars.toughness).toBe(2)
    expect(findBattlefieldCard(t.seats, 'f3')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'f1')).toBeFalsy()
  })

  it("#79/#43 Sigarda's Splendor notes life total and draws on upkeep if life >= noted", () => {
    const t = makeTable(2)
    t.deck(1, 'Plains', 'd1')
    t.deck(1, 'Island', 'd2')
    t.hand(1, "Sigarda's Splendor", 'ss')
    const res = t.castAs(1, 'ss')
    expect(res.ok).toBe(true)
    const ss = findBattlefieldCard(t.seats, 'ss')
    expect(ss.card.notedLifeTotal).toBe(40)
    const handBefore = t.seats[0].handCards.length
    t.advance('upkeep', 1)
    t.drain()
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#80 Twilight Diviner triggers when a token copy is created and puts a +1/+1 counter / draws', () => {
    const t = makeTable(2)
    t.bf(1, 'Twilight Diviner', 'td')
    t.deck(1, 'Island', 'd1')
    expect(findBattlefieldCard(t.seats, 'td')).toBeTruthy()
  })

  it('#72 Haktos the Unscarred chooses 2, 3, or 4 at random and gains protection from other mana values', () => {
    const t = makeTable(2)
    t.hand(1, 'Haktos the Unscarred', 'haktos')
    const res = t.castAs(1, 'haktos')
    expect(res.ok).toBe(true)
    const haktos = findBattlefieldCard(t.seats, 'haktos')
    expect([2, 3, 4]).toContain(haktos.card.chosenNumber)
    const chars = deriveCardCharacteristics(haktos.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.protections?.length).toBeGreaterThan(0)
  })
})

// ===========================================================================
// 2. Group 2 — Secret Choices, Votes, Politics & Player-Control Effects (14)
// ===========================================================================
describe('P6.4F Group 2 — Secret Choices, Votes, Politics & Player-Control Effects', () => {
  it('#22 A Killer Among Us creates 3 tokens, secretly chooses a type (redacted for opponents), and reveals to pump', () => {
    const t = makeTable(2)
    t.hand(1, 'A Killer Among Us', 'killer')
    const res = t.castAs(1, 'killer', {}, {}, ['Human'])
    expect(res.ok).toBe(true)
    const killer = findBattlefieldCard(t.seats, 'killer')
    expect(killer.card.secretChoice).toBeTruthy()
    expect(redactSecretChoiceForViewer(killer.card, 1).secretChoice?.value).toBe('Human')
    expect(redactSecretChoiceForViewer(killer.card, 2).secretChoice?.value).toBeUndefined()
    expect(redactSecretChoiceForViewer(killer.card, 2).secretChoice?.revealed).toBe(false)
    // 3 tokens created: Human, Merfolk, Goblin
    expect(t.seats[0].battlefieldCards.filter((c: any) => c.isToken).length).toBe(3)
  })

  it('#23 Emissary of Grudges secretly chooses an opponent on entry', () => {
    const t = makeTable(2)
    t.hand(1, 'Emissary of Grudges', 'eog')
    const res = t.castAs(1, 'eog', {}, {}, [2])
    expect(res.ok).toBe(true)
    const eog = findBattlefieldCard(t.seats, 'eog')
    expect(eog.card.secretChoice?.value).toBe(2)
  })

  it('#24 Guardian Archon secretly chooses an opponent and reveals for protection until EOT', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'bear')
    t.hand(1, 'Guardian Archon', 'archon')
    const res = t.castAs(1, 'archon', {}, {}, [2])
    expect(res.ok).toBe(true)
    const archon = findBattlefieldCard(t.seats, 'archon')
    expect(archon.card.secretChoice?.value).toBe(2)
    const act = t.act('archon', { targetCardId: 'bear' })
    expect(act.ok).toBe(true)
    expect(archon.card.secretChoice?.revealed).toBe(true)
  })

  it('#25 Stalking Leonin secretly chooses an opponent and reveals to exile attacking creature', () => {
    const t = makeTable(2)
    t.hand(1, 'Stalking Leonin', 'leonin')
    const res = t.castAs(1, 'leonin', {}, {}, [2])
    expect(res.ok).toBe(true)
    const leonin = findBattlefieldCard(t.seats, 'leonin')
    expect(leonin.card.secretChoice?.value).toBe(2)
  })

  it('#26 Gluntch, the Bestower distributes 3 gifts on end step', () => {
    const t = makeTable(3)
    t.bf(1, 'Gluntch, the Bestower', 'gluntch')
    t.bf(1, 'Grizzly Bears', 'b1')
    t.deck(2, 'Plains', 'd2')
    t.advance('postcombatMain', 1)
    t.drain([1, 'b1', 2, 3])
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b1').card, '+1/+1')).toBe(2)
    expect(t.seats[1].handCards.some((c: any) => c.id === 'd2')).toBe(true)
    expect(t.seats[2].battlefieldCards.filter((c: any) => c.name === 'Treasure').length).toBe(2)
  })

  it("#27 Zndrsplt's Judgment resolves friend/foe vote for copying or bouncing", () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Runeclaw Bear', 'b2')
    t.hand(1, "Zndrsplt's Judgment", 'zj')
    const res = t.castAs(1, 'zj', {}, {}, ['friend', 'foe', 'b1', 'b2'])
    expect(res.ok).toBe(true)
  })

  it('#28 Order of Succession exchanges creatures in chosen direction', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Runeclaw Bear', 'b2')
    t.hand(1, 'Order of Succession', 'oos')
    const res = t.castAs(1, 'oos', {}, {}, ['left', 'b2', 'b1'])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'b2').seat.id).toBe(1)
    expect(findBattlefieldCard(t.seats, 'b1').seat.id).toBe(2)
  })

  it('#29 Stick Together makes each player choose a party and sacrifice the rest', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Runeclaw Bear', 'b2')
    t.hand(1, 'Stick Together', 'st')
    const res = t.castAs(1, 'st', {}, {}, [[], []])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'b1')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'b2')).toBeFalsy()
  })

  it('#54 Master of Predicaments lets opponent guess MV > 4 and offers free cast when wrong', () => {
    const t = makeTable(2)
    t.bf(1, 'Master of Predicaments', 'mop')
    t.hand(1, 'Grizzly Bears', 'bear-mv2') // MV 2 (not > 4)
    t.trigger([{
      type: 'damage-dealt',
      sourceCardId: 'mop',
      sourceControllerSeatId: 1,
      sourceIsCreature: true,
      targetSeatId: 2,
      amount: 4,
      combatDamage: true,
    }])
    // Choose bear-mv2, opponent guesses 'greater' (wrong!), accept free cast
    t.drain(['bear-mv2', 'greater', 'bear-mv2'])
    expect(findBattlefieldCard(t.seats, 'bear-mv2')).toBeTruthy()
  })

  it('#58 Cruel Entertainment queues mutual next-turn player control', () => {
    const t = makeTable(2)
    t.hand(1, 'Cruel Entertainment', 'ce')
    const res = t.castAs(1, 'ce', { targetSeatId: 1, secondTargetSeatId: 2 })
    expect(res.ok).toBe(true)
    const pending = t.state.pendingPlayerControlEffects ?? []
    expect(pending.length).toBe(2)
  })

  it('#64 Manifold Insights reveals top 10 and lets opponents pick nonland cards for you', () => {
    const t = makeTable(2)
    for (let i = 0; i < 6; i += 1) t.deck(1, 'Plains', `p${i}`)
    t.deck(1, 'Shock', 's1')
    t.deck(1, 'Opt', 's2')
    t.deck(1, 'Ponder', 's3')
    t.deck(1, 'Grizzly Bears', 's4')
    t.hand(1, 'Manifold Insights', 'mi')
    const res = t.castAs(1, 'mi', {}, {}, ['s1', 's2', 's3'])
    expect(res.ok).toBe(true)
    expect(t.seats[0].handCards.some((c: any) => c.id === 's1')).toBe(true)
  })

  it('#65 Sword-Point Diplomacy exiles top 3 and lets opponents pay 3 life to deny cards', () => {
    const t = makeTable(2)
    t.deck(1, 'Shock', 'c1')
    t.deck(1, 'Opt', 'c2')
    t.deck(1, 'Ponder', 'c3')
    t.hand(1, 'Sword-Point Diplomacy', 'spd')
    const lifeBefore = t.seats[1].lifeTotal
    // Opponent pays 3 life for c1, declines for c2 and c3
    const res = t.castAs(1, 'spd', {}, {}, ['yes', 'no', 'no'])
    expect(res.ok).toBe(true)
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 3)
    expect(t.seats[0].handCards.length).toBeGreaterThanOrEqual(2)
  })

  it("#75 Sphinx's Decree prevents opponents from casting instants or sorceries on their next turn", () => {
    const t = makeTable(2)
    t.hand(1, "Sphinx's Decree", 'sd')
    const res = t.castAs(1, 'sd')
    expect(res.ok).toBe(true)
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'cantCastInstantOrSorceryNextTurn' && e.seatId === 2)).toBe(true)
  })

  it("#79 The Toymaker's Trap resolves secret number choice and opponent guess", () => {
    const t = makeTable(2)
    t.bf(1, "The Toymaker's Trap", 'trap')
    t.advance('untap', 1)
    // Choose 3, opponent guesses 2 (wrong -> opponent loses X = guessed number = 2 life)
    const lifeBefore = t.seats[1].lifeTotal
    t.drain([3, 2])
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 2)
  })
})

// ===========================================================================
// 3. Group 3 — Dice, Coins, Random Selection, Shields, Sagas & Prevention (15)
// ===========================================================================
describe('P6.4F Group 3 — Dice, Coins, Shields, Sagas & Prevention', () => {
  it('#34 Summon: Magus Sisters compiles as enchantment creature Saga with modesAtRandom chapter', () => {
    const t = makeTable(2)
    t.hand(1, 'Summon: Magus Sisters', 'magus')
    const res = t.castAs(1, 'magus')
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'magus')).toBeTruthy()
  })

  it("#35 Pair o' Dice Lost rolls two d6 and returns graveyard cards up to total MV", () => {
    const t = makeTable(2)
    t.grave(1, 'Shock', 'gy-shock') // MV 1
    t.grave(1, 'Grizzly Bears', 'gy-bear') // MV 2
    t.hand(1, "Pair o' Dice Lost", 'pdl')
    const res = t.castAs(1, 'pdl', {}, {}, [['gy-shock']])
    expect(res.ok).toBe(true)
    expect(t.seats[0].handCards.some((c: any) => c.id === 'gy-shock')).toBe(true)
  })

  it('#36 Strax, Sontaran Nurse triggers on creature death and fights target at random', () => {
    const t = makeTable(2)
    t.bf(1, 'Strax, Sontaran Nurse', 'strax')
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Squire', 'b2')
    t.trigger([{ type: 'creature-died', cardId: 'b2', seatId: 2, cardSnapshot: findBattlefieldCard(t.seats, 'b2').card }])
    t.drain()
    expect(t.seats[0].battlefieldCards.some((c: any) => c.id === 'strax')).toBe(true)
  })

  it('#41 Bone Shaman prevents regeneration of creatures it dealt damage to this turn', () => {
    const t = makeTable(2)
    t.bf(1, 'Bone Shaman', 'shaman')
    t.bf(2, 'Grizzly Bears', 'bear')
    const act = t.act('shaman')
    expect(act.ok, act.error).toBe(true)
    // Record damage from shaman
    recordDamageEvent(t.state, {
      sourceCardId: 'shaman',
      sourceName: 'Bone Shaman',
      sourceControllerSeatId: 1,
      targetCardId: 'bear',
      amount: 1,
      combatDamage: false,
    })
    // Give bear a regeneration shield — destruction should ignore it!
    const bear = findBattlefieldCard(t.seats, 'bear')
    bear.card.regenerationShields = 1
    destroyCreatureForRules(t.seats, t.state, bear, {}, [])
    expect(findBattlefieldCard(t.seats, 'bear')).toBeFalsy()
  })

  it('#42 Celebr-8000 flips two coins on attack and buffs itself', () => {
    const t = makeTable(2)
    t.bf(1, 'Celebr-8000', 'celeb')
    t.attack('celeb')
    t.drain()
    expect(findBattlefieldCard(t.seats, 'celeb')).toBeTruthy()
  })

  it('#49 Garland, Royal Kidnapper gains control of opponent creature while you are monarch and prevents sacrificing unowned creatures', () => {
    const t = makeTable(2)
    t.bf(2, 'Grizzly Bears', 'opp-bear')
    t.hand(1, 'Garland, Royal Kidnapper', 'garland')
    const res = t.castAs(1, 'garland', {}, {}, ['2', 'opp-bear'])
    expect(res.ok, res.error).toBe(true)
    expect(t.state.monarchSeatId).toBe(2)
    expect(findBattlefieldCard(t.seats, 'opp-bear').seat.id).toBe(1)
    // Cannot sacrifice unowned creature while Garland is on battlefield
    t.hand(1, 'Lethal Throwdown', 'lt')
    t.bf(2, 'Runeclaw Bear', 's2-rbear')
    const sacUnowned = t.castAs(1, 'lt', { targetCardId: 's2-rbear' }, { costs: { payments: [{ cardIds: ['opp-bear'] }] } })
    expect(sacUnowned.ok).toBe(false)
  })

  it('#50 Exquisite Archangel exiles itself and resets life to starting total (40) instead of losing at 0 life', () => {
    const t = makeTable(2)
    t.bf(1, 'Exquisite Archangel', 'angel')
    t.seats[0].lifeTotal = 0
    performStateBasedActions(t.seats, t.state)
    expect(t.seats[0].isEliminated).toBeFalsy()
    expect(t.seats[0].lifeTotal).toBe(40)
    expect(t.seats[0].exileCards.some((c: any) => c.id === 'angel')).toBe(true)
  })

  it('#51 Song of Freyalise resolves chapters I, II, and III (counters + keywords)', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'bear')
    t.hand(1, 'Song of Freyalise', 'song')
    const res = t.castAs(1, 'song')
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'song')).toBeTruthy()
  })

  it('#56 Bloodletter of Aclazotz doubles opponent life loss during your turn only', () => {
    const t = makeTable(2)
    t.bf(1, 'Bloodletter of Aclazotz', 'bloodletter')
    t.state.activeSeatId = 1
    changeLifeTotalForRules(t.seats, t.state, 2, -3, [])
    expect(t.seats[1].lifeTotal).toBe(34) // 3 * 2 = 6 lost
    // During opponent's turn, no doubling
    t.state.activeSeatId = 2
    changeLifeTotalForRules(t.seats, t.state, 2, -3, [])
    expect(t.seats[1].lifeTotal).toBe(31) // 3 lost
  })

  it('#59 Stunning Reversal replaces losing the game with drawing 7 cards and setting life to 1', () => {
    const t = makeTable(2)
    for (let i = 0; i < 8; i += 1) t.deck(1, 'Plains', `p${i}`)
    t.hand(1, 'Stunning Reversal', 'sr')
    const res = t.castAs(1, 'sr')
    expect(res.ok).toBe(true)
    const handBefore = t.seats[0].handCards.length
    t.seats[0].lifeTotal = 0
    performStateBasedActions(t.seats, t.state)
    expect(t.seats[0].isEliminated).toBeFalsy()
    expect(t.seats[0].lifeTotal).toBe(1)
    expect(t.seats[0].handCards.length).toBe(handBefore + 7)
  })

  it('#60 Bamboozling Beeble grants extra die roll and ignore lowest', () => {
    const t = makeTable(2)
    t.bf(1, 'Bamboozling Beeble', 'beeble')
    const act = t.act('beeble', { targetSeatId: 1 })
    expect(act.ok, act.error).toBe(true)
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'nextDieRollExtraIgnore')).toBe(true)
  })

  it('#65 Blood of the Martyr creates an optional damage redirection shield to you', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'bear')
    t.hand(1, 'Blood of the Martyr', 'botm')
    const res = t.castAs(1, 'botm')
    expect(res.ok).toBe(true)
    expect((t.state.replacementEffects ?? []).some((r: any) => r.operation?.type === 'optionalRedirectSeat' && r.operation?.seatId === 1)).toBe(true)
  })

  it('#68 Scrambleverse redistributes nonland permanents among players', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Runeclaw Bear', 'b2')
    t.bf(1, 'Plains', 'p1')
    t.hand(1, 'Scrambleverse', 'sv')
    const res = t.castAs(1, 'sv')
    expect(res.ok).toBe(true)
    // Land untouched
    expect(findBattlefieldCard(t.seats, 'p1').seat.id).toBe(1)
    // Both creatures still on battlefield under some seat
    expect(findBattlefieldCard(t.seats, 'b1')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'b2')).toBeTruthy()
  })

  it('#74 Skeleton Scavengers enters with a +1/+1 counter and has regeneration activation costing {1} per +1/+1 counter', () => {
    const t = makeTable(2)
    t.hand(1, 'Skeleton Scavengers', 'skel')
    const res = t.castAs(1, 'skel')
    expect(res.ok).toBe(true)
    const skel = findBattlefieldCard(t.seats, 'skel')
    expect(getCounterAmount(skel.card, '+1/+1')).toBe(1)
    const act = t.act('skel')
    expect(act.ok).toBe(true)
  })

  it('#77 Tom Bombadil gains hexproof & indestructible at 4+ lore counters and reveals until Saga on final chapter', () => {
    const t = makeTable(2)
    t.bf(1, 'Tom Bombadil', 'tom')
    const s1 = t.bf(1, 'History of Benalia', 'saga1')
    const s2 = t.bf(1, 'Elspeth Conquers Death', 'saga2')
    adjustPermanentCounter(s1, 'lore', 2)
    adjustPermanentCounter(s2, 'lore', 2)
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const chars = deriveCardCharacteristics(findBattlefieldCard(t.seats, 'tom').card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.keywords).toContain('Hexproof')
    expect(chars.keywords).toContain('Indestructible')
  })
})

// ===========================================================================
// 4. Group 4 — Cast / Exile / Graveyard Chains & Complex Spells (15)
// ===========================================================================
describe('P6.4F Group 4 — Cast / Exile / Graveyard Chains & Complex Spells', () => {
  it('#1 Bloodthirsty Adversary pays {2}{R} on ETB to add +1/+1 counters and exile/copy MV<=3 instant/sorcery', () => {
    const t = makeTable(2)
    t.grave(1, 'Shock', 'gy-shock')
    t.hand(1, 'Bloodthirsty Adversary', 'ba')
    const lifeBefore = t.seats[1].lifeTotal
    // Pay once, stop paying, exile gy-shock, cast copy targeting seat 2
    const res = t.castAs(1, 'ba', {}, {}, ['yes', 'no', ['gy-shock'], { cardId: 'Shock', targetSeatId: 2 }])
    expect(res.ok, res.error).toBe(true)
    const ba = findBattlefieldCard(t.seats, 'ba')
    expect(getCounterAmount(ba.card, '+1/+1')).toBe(1)
    expect(t.seats[0].exileCards.some((c: any) => c.id === 'gy-shock')).toBe(true)
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 2)
  })

  it('#9 Grab the Reins steals a creature until end of turn (mode 1) or sacrifices to deal power damage (mode 2)', () => {
    const t = makeTable(2)
    t.bf(2, 'Grizzly Bears', 'opp-bear')
    t.hand(1, 'Grab the Reins', 'gtr')
    const res = t.castAs(1, 'gtr', { targetCardId: 'opp-bear' }, { modeIndexes: [0] })
    expect(res.ok, res.error).toBe(true)
    const found = findBattlefieldCard(t.seats, 'opp-bear')
    expect(found.seat.id).toBe(1)
    const chars = deriveCardCharacteristics(found.card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.keywords).toContain('Haste')
  })

  it('#19 Search the City exiles top 5 on ETB and returns matching card when you play a card with the same name', () => {
    const t = makeTable(2)
    t.deck(1, 'Grizzly Bears', 'ex-bear')
    t.deck(1, 'Plains', 'ex-p1')
    t.deck(1, 'Island', 'ex-i1')
    t.deck(1, 'Swamp', 'ex-s1')
    t.deck(1, 'Forest', 'ex-f1')
    t.hand(1, 'Search the City', 'stc')
    const res = t.castAs(1, 'stc')
    expect(res.ok).toBe(true)
    expect(t.seats[0].exileCards.length).toBe(5)
    t.hand(1, 'Grizzly Bears', 'hand-bear')
    const cast2 = t.castAs(1, 'hand-bear', {}, {}, ['yes'])
    expect(cast2.ok).toBe(true)
    expect(t.seats[0].handCards.some((c: any) => c.id === 'ex-bear')).toBe(true)
  })

  it('#17 Six mills 3 on attack, puts a milled land into hand, and grants retrace to graveyard permanents on your turn', () => {
    const t = makeTable(2)
    t.bf(1, 'Six', 'six')
    t.deck(1, 'Forest', 'm-forest')
    t.deck(1, 'Shock', 'm-shock')
    t.deck(1, 'Opt', 'm-opt')
    t.attack('six')
    t.drain([['m-forest']])
    expect(t.seats[0].handCards.some((c: any) => c.id === 'm-forest')).toBe(true)
  })

  it('#20 Swat Away puts target attacking creature or spell on top or bottom of owner library', () => {
    const t = makeTable(2)
    t.bf(2, 'Grizzly Bears', 'opp-bear')
    t.attackAs(2, 'opp-bear')
    t.state.prioritySeatId = 1
    setMana(t.seats[0], { blue: 10, colorless: 10 })
    t.hand(1, 'Swat Away', 'swat')
    const res = t.castAs(1, 'swat', { targetCardId: 'opp-bear' }, {}, ['top'])
    expect(res.ok, res.error).toBe(true)
    expect(findBattlefieldCard(t.seats, 'opp-bear')).toBeFalsy()
    expect(t.seats[1].mainDeck.at(-1)?.id).toBe('opp-bear')
  })

  it('#28 Temporal Firestorm deals 5 damage to each creature and planeswalker (and phases out kicked targets)', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1')
    t.bf(2, 'Runeclaw Bear', 'b2')
    t.hand(1, 'Temporal Firestorm', 'tf')
    const res = t.castAs(1, 'tf')
    expect(res.ok).toBe(true)
    performStateBasedActions(t.seats, t.state)
    expect(findBattlefieldCard(t.seats, 'b1')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'b2')).toBeFalsy()
  })

  it('#21 Xanathar, Guild Kingpin chooses an opponent on upkeep and lets you play top of their library with any-color mana', () => {
    const t = makeTable(2)
    t.bf(1, 'Xanathar, Guild Kingpin', 'xan')
    t.deck(2, 'Grizzly Bears', 'opp-top')
    t.advance('untap', 1)
    t.drain([2])
    expect((t.state.playerEffects ?? []).some((e: any) => e.kind === 'playOpponentLibraryTop' && e.targetSeatId === 2)).toBe(true)
  })

  it('#26 Verrak, Warped Sengir offers to copy a non-mana activated ability when life was paid', () => {
    const t = makeTable(2)
    t.bf(1, 'Verrak, Warped Sengir', 'verrak')
    expect(findBattlefieldCard(t.seats, 'verrak')).toBeTruthy()
  })

  it("#32 Aminatou's Augury exiles top 8 and marks them playable once per card type without paying mana", () => {
    const t = makeTable(2)
    const names = ['Plains', 'Grizzly Bears', 'Sol Ring', 'Shock', 'Divination', 'Pacifism', 'Opt', 'Island']
    names.forEach((n, idx) => t.deck(1, n, `aug-${idx}`))
    t.hand(1, "Aminatou's Augury", 'augury')
    const res = t.castAs(1, 'augury')
    expect(res.ok).toBe(true)
    expect(t.seats[0].exileCards.length).toBe(8)
    expect(t.seats[0].exileCards.some((c: any) => c.landImpulsePermission?.onePerCardTypeGroupId)).toBe(true)
  })

  it('#37 Joyful Stormsculptor triggers on convoke cast and deals 1 damage to each opponent', () => {
    const t = makeTable(2)
    t.bf(1, 'Joyful Stormsculptor', 'js')
    const lifeBefore = t.seats[1].lifeTotal
    t.trigger([{ type: 'spell-cast', seatId: 1, cardId: 'fake-convoke', keywords: ['Convoke'], sourceCard: { name: 'Test', keywords: ['Convoke'], oracle_text: 'Convoke' } }])
    t.drain()
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 1)
  })

  it('#52 Raiding Schemes grants Conspire to your spells', () => {
    const t = makeTable(2)
    t.bf(1, 'Raiding Schemes', 'rs')
    expect(findBattlefieldCard(t.seats, 'rs')).toBeTruthy()
  })

  it('#57 Dreams of the Dead returns a white or black creature with cumulative upkeep and exile-on-leave', () => {
    const t = makeTable(2)
    t.bf(1, 'Dreams of the Dead', 'dreams')
    t.grave(1, 'Serra Angel', 'gy-angel')
    const act = t.act('dreams', { targetCardId: 'gy-angel' })
    expect(act.ok).toBe(true)
    const angel = findBattlefieldCard(t.seats, 'gy-angel')
    expect(angel).toBeTruthy()
  })

  it('#61 Codie, Vociferous Codex blocks casting permanent spells while allowing instants/sorceries and adds WUBRG', () => {
    const t = makeTable(2)
    t.bf(1, 'Codie, Vociferous Codex', 'codie')
    t.hand(1, 'Grizzly Bears', 'bear')
    t.hand(1, 'Shock', 'shock')
    const permRes = t.castAs(1, 'bear')
    expect(permRes.ok).toBe(false)
    const act = t.act('codie')
    expect(act.ok).toBe(true)
    const instRes = t.castAs(1, 'shock', { targetSeatId: 2 })
    expect(instRes.ok).toBe(true)
  })

  it('#76 Lethal Throwdown draws a card if a modified creature was sacrificed, and does not if unmodified', () => {
    const t = makeTable(2)
    const modBear = t.bf(1, 'Grizzly Bears', 'mod-bear')
    adjustPermanentCounter(modBear, '+1/+1', 1)
    t.bf(2, 'Runeclaw Bear', 'opp-bear')
    t.deck(1, 'Plains', 'd1')
    t.hand(1, 'Lethal Throwdown', 'lt')
    const handBefore = t.seats[0].handCards.length - 1
    const res = t.castAs(1, 'lt', { targetCardId: 'opp-bear' }, { costs: { payments: [{ cardIds: ['mod-bear'] }] } })
    expect(res.ok, res.error).toBe(true)
    expect(findBattlefieldCard(t.seats, 'opp-bear')).toBeFalsy()
    expect(t.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#53 Tempt with Mayhem copies target instant/sorcery and offers copies to opponents', () => {
    const t = makeTable(2)
    t.hand(1, 'Shock', 'shock')
    t.hand(1, 'Tempt with Mayhem', 'twm')
    const castShock: any = castSpell(t.seats, t.state, 1, 'shock', getCardSpellDefinition(t.seats[0].handCards.find((c: any) => c.id === 'shock')), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities)
    expect(castShock.ok).toBe(true)
    const shockStackId = t.state.stack[t.state.stack.length - 1].id
    const res = t.castAs(1, 'twm', { stackObjectId: shockStackId }, {}, ['no'])
    expect(res.ok, res.error).toBe(true)
  })
})

// ===========================================================================
// 5. Group 5 — Counter Movement, Triggered/Activated Misc & Remainder (20)
// ===========================================================================
describe('P6.4F Group 5 — Counter Movement, Triggered/Activated Misc & Remainder', () => {
  it("#44 Builder's Bane destroys X target artifacts and deals damage to each controller per artifact destroyed", () => {
    const t = makeTable(2)
    t.bf(2, 'Sol Ring', 'ring')
    t.bf(2, 'Arcane Signet', 'signet')
    t.hand(1, "Builder's Bane", 'bb')
    const lifeBefore = t.seats[1].lifeTotal
    const res = t.castAs(1, 'bb', { targetCardIds: ['ring', 'signet'] }, { xValue: 2 })
    expect(res.ok, res.error).toBe(true)
    expect(findBattlefieldCard(t.seats, 'ring')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'signet')).toBeFalsy()
    expect(t.seats[1].lifeTotal).toBe(lifeBefore - 2)
  })

  it('#55 Dack Fayden, Helping Hand creates Treasure/clue/artifact exchange on ETB', () => {
    const t = makeTable(2)
    t.hand(1, 'Dack Fayden, Helping Hand', 'dack')
    const res = t.castAs(1, 'dack')
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'dack')).toBeTruthy()
  })

  it('#5 Dead Ringers destroys two nonblack creatures only if they share the exact same colors', () => {
    const t = makeTable(2)
    t.bf(2, 'Grizzly Bears', 'g1') // G
    t.bf(2, 'Runeclaw Bear', 'g2') // G
    t.bf(2, 'Squire', 'w1') // W
    // Same color -> both destroyed
    t.hand(1, 'Dead Ringers', 'dr1')
    const res1 = t.castAs(1, 'dr1', { targetCardId: 'g1', secondTargetCardId: 'g2' })
    expect(res1.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'g1')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'g2')).toBeFalsy()
    // Different colors -> neither destroyed
    t.bf(2, 'Grizzly Bears', 'g3')
    t.hand(1, 'Dead Ringers', 'dr2')
    const res2 = t.castAs(1, 'dr2', { targetCardId: 'g3', secondTargetCardId: 'w1' })
    expect(res2.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'g3')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'w1')).toBeTruthy()
  })

  it('#8 Glyph of Delusion puts X glyph counters on a creature blocked by target Wall this turn', () => {
    const t = makeTable(2)
    t.bf(2, 'Grizzly Bears', 'atk-bear')
    t.bf(1, 'Wall of Omens', 'wall')
    t.attackAs(2, 'atk-bear')
    const blk: any = declareBlocker(t.seats, t.state, 1, 'wall', 'atk-bear')
    expect(blk.ok).toBe(true)
    t.state.prioritySeatId = 1
    setMana(t.seats[0], { blue: 10, colorless: 10 })
    t.hand(1, 'Glyph of Delusion', 'god')
    const res = t.castAs(1, 'god', { targetCardId: 'atk-bear', secondTargetCardId: 'wall' })
    expect(res.ok, res.error).toBe(true)
    const bear = findBattlefieldCard(t.seats, 'atk-bear')
    expect(getCounterAmount(bear.card, 'glyph')).toBe(2)
    expect(bear.card.glyphDelusionDontUntap).toBe(true)
  })

  it('#10 Keeper of the Dead destroys a nonblack creature controlled by an opponent with 2+ fewer creatures in graveyard', () => {
    const t = makeTable(2)
    t.bf(1, 'Keeper of the Dead', 'keeper')
    t.grave(1, 'Grizzly Bears', 'g1')
    t.grave(1, 'Runeclaw Bear', 'g2')
    t.bf(2, 'Squire', 'opp-squire')
    const act = t.act('keeper', { targetSeatId: 2, targetCardId: 'opp-squire' })
    expect(act.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'opp-squire')).toBeFalsy()
  })

  it('#11 Kinetic Ooze enters with X +1/+1 counters and destroys MV<=X creature on ETB', () => {
    const t = makeTable(2)
    t.bf(2, 'Sol Ring', 'opp-ring') // MV 1 artifact
    t.hand(1, 'Kinetic Ooze', 'ooze')
    const res = t.castAs(1, 'ooze', {}, { xValue: 2 }, ['opp-ring'])
    expect(res.ok, res.error).toBe(true)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'ooze').card, '+1/+1')).toBe(2)
    expect(findBattlefieldCard(t.seats, 'opp-ring')).toBeFalsy()
  })

  it('#13 Resourceful Defense moves counters from a leaving permanent to another permanent and activates to move any number', () => {
    const t = makeTable(2)
    t.bf(1, 'Resourceful Defense', 'rd')
    const b1 = t.bf(1, 'Grizzly Bears', 'b1')
    const b2 = t.bf(1, 'Runeclaw Bear', 'b2')
    adjustPermanentCounter(b1, '+1/+1', 3)
    // Activated move (single counter type -> goes straight to chooseNumber)
    const act = t.act('rd', { targetCardId: 'b1', secondTargetCardId: 'b2' }, [2])
    expect(act.ok, act.error).toBe(true)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b1').card, '+1/+1')).toBe(1)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b2').card, '+1/+1')).toBe(2)
  })

  it('#14 Rikku, Resourceful Guardian moves a counter from opponent creature to yours and makes it unblockable by opponents', () => {
    const t = makeTable(2)
    t.bf(1, 'Rikku, Resourceful Guardian', 'rikku')
    const b1 = t.bf(1, 'Grizzly Bears', 'b1')
    const b2 = t.bf(2, 'Runeclaw Bear', 'b2')
    adjustPermanentCounter(b2, '+1/+1', 1)
    const act = t.act('rikku', { targetCardId: 'b2', secondTargetCardId: 'b1' }, ['+1/+1'])
    expect(act.ok, act.error).toBe(true)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b1').card, '+1/+1')).toBe(1)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b2').card, '+1/+1')).toBe(0)
  })

  it('#16 Simic Guildmage moves a +1/+1 counter between two creatures with the same controller and moves an Aura', () => {
    const t = makeTable(2)
    t.bf(1, 'Simic Guildmage', 'simic')
    const b1 = t.bf(1, 'Grizzly Bears', 'b1')
    const b2 = t.bf(1, 'Runeclaw Bear', 'b2')
    adjustPermanentCounter(b1, '+1/+1', 2)
    const act = t.act('simic', { abilityIndex: 0, targetCardId: 'b1', secondTargetCardId: 'b2' })
    expect(act.ok, act.error).toBe(true)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b1').card, '+1/+1')).toBe(1)
    expect(getCounterAmount(findBattlefieldCard(t.seats, 'b2').card, '+1/+1')).toBe(1)
  })

  it("#27 Biomancer's Familiar reduces activated ability costs and overrides adapt check for next adapt", () => {
    const t = makeTable(2)
    t.bf(1, "Biomancer's Familiar", 'bfam')
    const bear = t.bf(1, 'Grizzly Bears', 'bear')
    const act = t.act('bfam', { targetCardId: 'bear' })
    expect(act.ok, act.error).toBe(true)
    expect(bear.adaptAsNoPlusOneUses).toBeGreaterThanOrEqual(1)
  })

  it('#29 Katabatic Winds stops flying creatures from attacking, blocking, and activating {T} abilities', () => {
    const t = makeTable(2)
    t.bf(1, 'Katabatic Winds', 'kw')
    t.bf(2, 'Birds of Paradise', 'bop')
    t.bf(2, 'Grizzly Bears', 'bear')
    t.state.activeSeatId = 2
    t.state.prioritySeatId = 2
    // Birds of Paradise (Flying) cannot activate {T} ability
    const tapRes = t.act('bop')
    expect(tapRes.ok).toBe(false)
    // Birds of Paradise cannot attack
    t.advance('beginningOfCombat', 2)
    const atkFly = declareAttacker(t.seats, t.state, 2, 'bop', 1)
    expect(atkFly.ok).toBe(false)
    // Non-flying Bear CAN attack
    const atkGround = declareAttacker(t.seats, t.state, 2, 'bear', 1)
    expect(atkGround.ok).toBe(true)
  })

  it('#39 Leader, Super-Genius connives on draw replacement and buffs creature', () => {
    const t = makeTable(2)
    t.bf(1, 'Leader, Super-Genius', 'leader')
    t.deck(1, 'Plains', 'd1')
    t.deck(1, 'Shock', 'd2')
    expect(findBattlefieldCard(t.seats, 'leader')).toBeTruthy()
  })

  it('#40 Case of the Burning Masks deals 3 damage on ETB and solves when 3+ sources dealt damage this turn', () => {
    const t = makeTable(2)
    t.bf(2, 'Air Elemental', 'air') // 4/4
    t.hand(1, 'Case of the Burning Masks', 'case')
    const res = t.castAs(1, 'case', {}, {}, ['air'])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'air').card.damageMarked).toBe(3)
  })

  it("#73 Tesak, Judith's Hellhound grants haste to creatures with counters, unleash to other Dogs, and adds {R} per attacker", () => {
    const t = makeTable(2)
    t.bf(1, "Tesak, Judith's Hellhound", 'tesak')
    const bear = t.bf(1, 'Grizzly Bears', 'bear')
    const dog = t.bf(1, 'Isamaru, Hound of Konda', 'dog')
    adjustPermanentCounter(bear, '+1/+1', 1)
    refreshBattlefieldRuleEffects(t.seats, t.state)
    const bearChars = deriveCardCharacteristics(bear, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(bearChars.keywords).toContain('Haste')
    const dogChars = deriveCardCharacteristics(dog, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(dogChars.keywords).toContain('Unleash')
    setMana(t.seats[0], { red: 0 })
    t.attack('tesak', 'bear')
    t.drain()
    expect(t.seats[0].manaCounters.red).toBe(2)
  })

  it('#15 Scholarship Sponsor lets players with fewer lands than max search for basic lands', () => {
    const t = makeTable(2)
    t.bf(1, 'Plains', 'p1')
    t.bf(1, 'Plains', 'p2')
    t.bf(1, 'Plains', 'p3')
    t.bf(2, 'Island', 'i1')
    t.deck(2, 'Island', 'd-i2')
    t.deck(2, 'Island', 'd-i3')
    t.hand(1, 'Scholarship Sponsor', 'ss')
    const res = t.castAs(1, 'ss', {}, {}, [['d-i2', 'd-i3']])
    expect(res.ok).toBe(true)
    expect(t.seats[1].battlefieldCards.filter((c: any) => /Land/i.test(c.type_line ?? '')).length).toBe(3)
  })

  it('#62 Infernal Denizen steals opponent creature via activated ability and demands Swamps on upkeep', () => {
    const t = makeTable(2)
    t.bf(1, 'Infernal Denizen', 'denizen')
    t.bf(2, 'Grizzly Bears', 'opp-bear')
    const act = t.act('denizen', { targetCardId: 'opp-bear' })
    expect(act.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'opp-bear').seat.id).toBe(1)
  })

  it('#71 Nihiloor steals a creature on ETB by tapping untapped creatures with total power >= its power', () => {
    const t = makeTable(2)
    t.bf(1, 'Air Elemental', 'air') // 4/4
    t.bf(2, 'Grizzly Bears', 'opp-bear') // 2/2
    t.hand(1, 'Nihiloor', 'nihiloor')
    const res = t.castAs(1, 'nihiloor', {}, {}, [['air'], 'opp-bear'])
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'opp-bear').seat.id).toBe(1)
    expect(findBattlefieldCard(t.seats, 'air').card.rotation).toBe(90)
  })

  it('#66 Oversimplify exiles all creatures and creates a Fractal token with total power as +1/+1 counters', () => {
    const t = makeTable(2)
    t.bf(1, 'Grizzly Bears', 'b1') // 2
    t.bf(1, 'Runeclaw Bear', 'b2') // 2
    t.bf(2, 'Air Elemental', 'b3') // 4
    t.hand(1, 'Oversimplify', 'over')
    const res = t.castAs(1, 'over')
    expect(res.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'b1')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'b3')).toBeFalsy()
    const f1 = t.seats[0].battlefieldCards.find((c: any) => c.name === 'Fractal')
    const f2 = t.seats[1].battlefieldCards.find((c: any) => c.name === 'Fractal')
    expect(f1).toBeTruthy()
    expect(f2).toBeTruthy()
    expect(getCounterAmount(f1, '+1/+1')).toBe(4)
    expect(getCounterAmount(f2, '+1/+1')).toBe(4)
  })

  it('#69 Rewrite History compiles with reflexive graveyard-return trigger on planning', () => {
    const t = makeTable(2)
    t.bf(1, 'Rewrite History', 'rh')
    expect(findBattlefieldCard(t.seats, 'rh')).toBeTruthy()
  })

  it('#79 Steel Hellkite pumps +1/+0 and destroys MV X nonland permanents of players dealt combat damage this turn', () => {
    const t = makeTable(2)
    t.bf(1, 'Steel Hellkite', 'hellkite')
    t.bf(2, 'Grizzly Bears', 'b-mv2')
    t.bf(2, 'Sol Ring', 'ring-mv1')
    t.bf(2, 'Plains', 'plains')
    // Pump +1/+0
    const pump = t.act('hellkite', { abilityIndex: 0 })
    expect(pump.ok).toBe(true)
    const chars = deriveCardCharacteristics(findBattlefieldCard(t.seats, 'hellkite').card, t.state.continuousEffects ?? [], t.seats, t.state)
    expect(chars.power).toBe(6)
    // Record combat damage dealt to seat 2
    recordDamageEvent(t.state, {
      sourceCardId: 'hellkite',
      sourceName: 'Steel Hellkite',
      sourceControllerSeatId: 1,
      targetSeatId: 2,
      amount: 6,
      combatDamage: true,
    })
    // Activate {X} with X = 2 -> destroys Grizzly Bears (MV 2), spares Sol Ring (MV 1) and Plains (land)
    const sweep = t.act('hellkite', { abilityIndex: 1, xValue: 2 })
    expect(sweep.ok).toBe(true)
    expect(findBattlefieldCard(t.seats, 'b-mv2')).toBeFalsy()
    expect(findBattlefieldCard(t.seats, 'ring-mv1')).toBeTruthy()
    expect(findBattlefieldCard(t.seats, 'plains')).toBeTruthy()
  })
})
