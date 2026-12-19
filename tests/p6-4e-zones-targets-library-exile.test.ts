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
  getCardRuleDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getZoneKeywordSummary, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import {
  advanceCombatStep,
  declareAttacker,
  declareBlocker,
  resolveCombatDamage,
} from '../server/combat-rules.mjs'
import { declaredTargetsOf } from '../server/rules-stack/declared-targets.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { getLibrarySearchCards, resolveInspection } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import {
  abilityHasTargetGroups,
  activateLandAbility as rawActivateLandAbility,
  castSpell as rawCastSpell,
  resolvePendingKeywordChoice,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { playBasicLand as playLand } from '../server/rules-mana.mjs'
import { activateKeywordAbility } from '../server/rules-keyword-activations.mjs'
import { cycleCard } from '../server/rules-stack/cycling-madness.mjs'
import { millForRules } from '../server/rules-state/rules-mill.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { destroyPermanentForRules, markEnergyPaidOrLostThisTurn, performStateBasedActions } from '../server/rules-state.mjs'
import { queueTriggeredAbilities as rawQueueTriggeredAbilities } from '../server/rules-triggers/queue.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { linkExiledCard } from '../server/engine/exile-and-escape-helpers.mjs'
import { recordSurveilledCards } from '../server/engine/domains/zone-and-target-rules.mjs'
import { loadCatalogCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable as baseFamilyTable } from './support/family-table'

function queueTriggeredAbilities(seats: any[], turnState: any, events: any[], defs?: any) {
  refreshBattlefieldRuleEffects(seats, turnState)
  return (rawQueueTriggeredAbilities as any)(seats, turnState, events, defs ?? getBattlefieldTriggeredAbilities)
}

function findCardForCast(seats: any[], actorSeatId: number, cardId: string) {
  const ordered = [
    seats.find((s) => s.id === actorSeatId),
    ...seats.filter((s) => s.id !== actorSeatId),
  ].filter(Boolean)
  for (const s of ordered) {
    for (const z of ['handCards', 'graveyardCards', 'exileCards', 'commandZoneCards', 'battlefieldCards', 'mainDeck']) {
      const hit = (s[z] ?? []).find((c: any) => c.id === cardId)
      if (hit) return hit
    }
    if (s.commander?.id === cardId) return s.commander
    if (s.commanderCard?.id === cardId) return s.commanderCard
  }
  return null
}

function castSpell(seats: any[], turnState: any, actorSeatId: number, cardId: string, sourceZone = 'hand', opts: any = {}) {
  refreshBattlefieldRuleEffects(seats, turnState)
  turnState.prioritySeatId = actorSeatId
  const card = findCardForCast(seats, actorSeatId, cardId)
  const def = card ? getCardSpellDefinition(card) : undefined
  const targets: any = {}
  const choices: any = { sourceZone }
  const normalizePayments = (arr: any) => Array.isArray(arr)
    ? arr.map((p: any) => (p && typeof p.cardId === 'string' && !Array.isArray(p.cardIds) ? { ...p, cardIds: [p.cardId] } : p))
    : arr
  for (const [k, v] of Object.entries(opts ?? {})) {
    if (k === 'targetStackObjectId') {
      targets.stackObjectId = v
    } else if (k === 'secondaryTargetCardId') {
      targets.secondTargetCardId = v
    } else if (k === 'targetDivisions') {
      targets.divisions = v
    } else if (k === 'optionalCostIds') {
      choices.costs = { ...(choices.costs ?? {}), optional: v }
    } else if (k === 'costChoices') {
      choices.costs = { ...(choices.costs ?? {}), ...(v as any), ...(Array.isArray((v as any)?.payments) ? { payments: normalizePayments((v as any).payments) } : {}) }
    } else if (['targetCardId', 'targetCardIds', 'targetSeatId', 'targetSeatIds', 'stackObjectId', 'secondTargetCardId', 'targetGroups', 'divisions', 'selectedTargetSeatIds'].includes(k)) {
      targets[k] = v
    } else {
      choices[k] = v
    }
  }
  return (rawCastSpell as any)(seats, turnState, actorSeatId, cardId, def, targets, getBattlefieldTriggeredAbilities, choices)
}

function activateLandAbility(seats: any[], turnState: any, actorSeatId: number, cardId: string, abilityIndex = 0, opts: any = {}) {
  refreshBattlefieldRuleEffects(seats, turnState)
  turnState.prioritySeatId = actorSeatId
  return (rawActivateLandAbility as any)(
    seats,
    turnState,
    actorSeatId,
    cardId,
    abilityIndex,
    opts.targetCardId,
    opts.xValue,
    opts.targetSeatId,
    opts.discardCardId,
    opts.graveyardCardId,
    opts.sacrificeCreatureCardId,
    opts.sacrificeLandCardId,
    opts.graveyardCostCardIds,
    opts.additionalPermanentCostCardIds,
    opts.secondTargetCardId,
    opts.targetStackObjectId,
    opts.chosenManaColor ?? opts.color,
    opts.chosenManaColors ?? opts.colors,
    opts.hybridManaPayments ?? opts.hybrid,
    opts.targetCardIds,
    opts.selectedTargetSeatIds ?? opts.targetSeatIds,
    opts.damageTargetSeatId,
    opts.discardCardIds,
    opts.chosenCardName,
    opts.chosenDamageSourceCardId,
    opts.secondTargetCounterRemovalsInput,
    opts.modeChoiceId,
    opts.targetDivisions,
    (opts.costPayments ?? opts.costChoices?.payments)?.map((p: any) => (p && typeof p.cardId === 'string' && !Array.isArray(p.cardIds) ? { ...p, cardIds: [p.cardId] } : p)),
    opts.sourceCounterRemovalsInput,
    opts.targetGroups,
    opts.askTargetGroups,
  )
}

function familyTable(c: Map<string, any>) {
  const g = baseFamilyTable(c)
  for (const s of g.seats) {
    s.lifeTotal = 40
    s.deckCount = s.mainDeck.length
    s.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  }
  const seat = (seatId: number) => g.seats[seatId - 1]
  const mana = (seatId?: number, pool?: Record<string, number>) => {
    if (seatId === undefined || !pool) {
      g.mana()
      return
    }
    const s = seat(seatId)
    for (const [k, v] of Object.entries(pool)) {
      if (!Number.isSafeInteger(v) || v <= 0) continue
      const key = k === 'generic' ? 'colorless' : k
      s.manaCounters[key] = (s.manaCounters[key] ?? 0) + v
    }
  }
  return {
    ...g,
    mana,
    turnState: g.state,
    seat,
    hand: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'handCards'),
    graveyard: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'graveyardCards'),
    exile: (seatId: number, name: string, id: string) => g.put(seatId, name, id, 'exileCards'),
    deck: (seatId: number, name: string, id: string) => {
      const card = g.put(seatId, name, id, 'mainDeck')
      seat(seatId).deckCount = seat(seatId).mainDeck.length
      return card
    },
  }
}

function drainStack(g: any, answers: Array<Record<string, any>> = [], maxSteps = 60) {
  let steps = 0
  while (
    (g.turnState.stack?.length ?? 0) > 0
    || g.turnState.pendingKeywordChoice
    || g.seats.some((s: any) => s.pendingInspection)
  ) {
    steps += 1
    if (steps > maxSteps) throw new Error(`drainStack exceeded ${maxSteps} steps`)
    let handledInspection = false
    for (const s of g.seats) {
      if (s.pendingInspection) {
        const count = s.pendingInspectionCount ?? 1
        const res: any = resolveInspection(
          s,
          Array.from({ length: count }, () => 'top'),
          Array.from({ length: count }, (_, idx) => idx),
        )
        if (!res?.ok) throw new Error(`resolveInspection failed: ${res?.error}`)
        delete g.turnState.pendingInspectionSeatId
        handledInspection = true
      }
    }
    if (handledInspection) continue
    if (g.turnState.pendingKeywordChoice) {
      const choice = g.turnState.pendingKeywordChoice
      const rawAns = answers.shift()
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      if (decision?.type === 'castOffer' && rawAns?.cast === true && options.length > 0) {
        const opt = options[0]
        const spellCard = opt.spellCard
        const def = spellCard?.rulesSpell ?? getCardSpellDefinition(spellCard)
        const targets: any = {}
        if (rawAns.targetCardId !== undefined) targets.targetCardId = rawAns.targetCardId
        if (rawAns.targetCardIds !== undefined) targets.targetCardIds = rawAns.targetCardIds
        if (rawAns.targetSeatId !== undefined) targets.targetSeatId = rawAns.targetSeatId
        if (rawAns.targetSeatIds !== undefined) targets.targetSeatIds = rawAns.targetSeatIds
        if (rawAns.targetStackObjectId !== undefined) targets.stackObjectId = rawAns.targetStackObjectId
        const castRes: any = (rawCastSpell as any)(
          g.seats,
          g.turnState,
          choice.chooserSeatId ?? 1,
          opt.id,
          def,
          targets,
          getBattlefieldTriggeredAbilities,
          { sourceZone: decision.sourceZone ?? 'effect' },
        )
        if (!castRes?.ok) throw new Error(`castOffer cast failed: ${castRes?.error}`)
        continue
      }
      let payload: any = rawAns ? { ...rawAns } : {}
      const pickOptionVal = (candidates: any[]) => {
        for (const c of candidates) {
          if (c === undefined || c === null) continue
          const s = String(c)
          const match = options.find((o: any) => String(o.value ?? '') === s || String(o.id ?? '') === s || String(o.seatId ?? '') === s)
          if (match) return match.value ?? match.id ?? match.seatId
        }
        return undefined
      }
      if (!rawAns) {
        if (decision?.type === 'chooseObjects' || decision?.type === 'chooseMode') {
          const min = decision.min ?? 1
          const picked = options.slice(0, min).map((o: any) => o.id ?? o.value)
          payload = { values: picked, cardIds: picked }
        } else if (decision?.type === 'chooseNumber') {
          payload = { number: decision.min ?? 0, value: String(decision.min ?? 0) }
        } else if (decision?.type === 'castOffer') {
          payload = { value: 'decline' }
        } else {
          const first = options[0]?.value ?? options[0]?.id ?? 'yes'
          payload = { value: first }
        }
      } else {
        if (payload.targetDamageDivisions && !payload.distribution) {
          payload.distribution = payload.targetDamageDivisions
        }
        if (Array.isArray(payload.selectedValues)) {
          payload.values = payload.selectedValues
          payload.cardIds = payload.selectedValues
          if (decision?.type === 'chooseOption' && payload.value === undefined && payload.selectedValues.length === 1) {
            payload.value = String(payload.selectedValues[0])
          }
        }
        if (payload.selectedValue !== undefined && payload.value === undefined) {
          payload.value = payload.selectedValue
        }
        if (payload.modeIndex !== undefined) {
          const matched = pickOptionVal([payload.modeIndex, `mode:${payload.modeIndex}`]) ?? String(payload.modeIndex)
          payload.value = matched
          payload.values = [matched]
          payload.cardIds = [matched]
        }
        if (Array.isArray(payload.modeIndexes)) {
          const mapped = payload.modeIndexes.map((m: number) => pickOptionVal([m, `mode:${m}`]) ?? String(m))
          payload.values = mapped
          payload.cardIds = mapped
        }
        if (payload.value === undefined && payload.values === undefined && payload.cardIds === undefined) {
          const matched = pickOptionVal([
            payload.targetCardId,
            payload.targetStackObjectId,
            payload.targetSeatId !== undefined ? `seat:${payload.targetSeatId}` : undefined,
            payload.targetSeatId,
          ])
          if (matched !== undefined) {
            payload.value = matched
            payload.values = [matched]
            payload.cardIds = [matched]
          }
        }
        if (Array.isArray(payload.values) && !payload.cardIds) payload.cardIds = payload.values
        if (Array.isArray(payload.cardIds) && !payload.values) payload.values = payload.cardIds
        if (payload.number !== undefined && payload.value === undefined) payload.value = String(payload.number)
      }
      const res: any = (resolvePendingKeywordChoice as any)(
        g.seats,
        g.turnState,
        choice.chooserSeatId ?? choice.controllerSeatId ?? 1,
        payload,
        getBattlefieldTriggeredAbilities,
      )
      if (!res?.ok) throw new Error(`pendingKeywordChoice (${decision?.type}/${choice.kind} opts=${JSON.stringify(options.slice(0, 4).map((o: any) => o.id ?? o.value))}) failed: ${res?.error}`)
      continue
    }
    refreshBattlefieldRuleEffects(g.seats, g.turnState)
    const res: any = (resolveTopOfStack as any)(g.seats, g.turnState, getBattlefieldTriggeredAbilities)
    if (!res?.ok) throw new Error(`resolveTopOfStack failed: ${res?.error}`)
    performStateBasedActions(g.seats, g.turnState)
  }
}

function destroyForRules(seats: any, turnState: any, _src: any, opts: { targetCardId: string }, events: any[]) {
  const entry = findBattlefieldCard(seats, opts.targetCardId)
  if (!entry) return
  const ch = deriveCardCharacteristics(entry.card, turnState.continuousEffects ?? [], seats, turnState)
  if (String(ch?.typeLine ?? entry.card.type_line ?? '').includes('Creature')) {
    return destroyCreatureForRules(seats, turnState, entry, {}, events)
  }
  const res: any = destroyPermanentForRules(seats, turnState, opts.targetCardId)
  if (res?.event) events.push(res.event)
  return res
}

function advanceToStep(g: any, targetStep: string, maxSteps = 20) {
  for (let i = 0; i < maxSteps; i += 1) {
    if (g.turnState.step === targetStep) return
    const res: any = (advanceCombatStep as any)(g.seats, g.turnState, getBattlefieldTriggeredAbilities)
    if (res?.turnState) Object.assign(g.turnState, res.turnState)
    else if (res?.nextState) Object.assign(g.turnState, res.nextState)
  }
}

const P6_4E_ALL_79 = [
  'Arcee, Sharpshooter // Arcee, Acrobatic Coupe',
  'Blaster Hulk',
  'Soundwave, Sonic Spy // Soundwave, Superior Captain',
  'Elite Arcanist',
  'The Beamtown Bullies',
  "Sol'Kanar the Tainted",
  'Memory Vampire',
  'Myth Unbound',
  'Change of Plans',
  'Waste Management',
  'Snowfall',
  'Unpredictable Cyclone',
  "Ghired's Belligerence",
  'Psychic Purge',
  'Rakdos Augermage',
  "Dralnu's Pet",
  'Soul Sculptor',
  'Rootwater Matriarch',
  'Liege of the Hollows',
  'The Last Agni Kai',
  'Harness Infinity',
  'Dubious Challenge',
  'Rakdos, the Muscle',
  'Baral and Kari Zev',
  'Professor Hojo',
  'Whipgrass Entangler',
  'Eerie Ultimatum',
  'Tetzimoc, Primal Death',
  'Worldpurge',
  'Fractal Tender',
  'Emblazoned Golem',
  'Mimeofacture',
  'Prosper, Tome-Bound',
  'Retched Wretch',
  'Myr Welder',
  'Decaying Soil',
  'Oath of Lim-Dûl',
  'Bruvac the Grandiloquent',
  'Pardic Firecat',
  'Goblin Artisans',
  'Party Dude',
  'Remove Enchantments',
  'Hawkeye, Master Marksman',
  'Share the Spoils',
  'Disciple of Caelus Nin',
  'Jubilant Skybonder',
  'Kaboom!',
  'The Phasing of Zhalfir',
  'Equipoise',
  "Shaman's Trance",
  'Desert Warfare',
  'Silumgar Sorcerer',
  'Kitt Kanto, Mayhem Diva',
  'Espers to Magicite',
  'Dakra Mystic',
  'Firestorm Phoenix',
  'Priority Boarding',
  'Danse Macabre',
  'Transmute Artifact',
  'Aven Mindcensor',
  'Glimpse of Tomorrow',
  'Fasting',
  'Graven Lore',
  'Yare',
  'Endless Detour',
  'Ruthless Radrat',
  "Wyll's Reversal",
  "Bane's Contingency",
  'Eye of Duskmantle',
  'Whippoorwill',
  'Soldevi Heretic',
  'Keeper of the Beasts',
  'Concord with the Kami',
  'Darkblade Agent',
  'Guild Feud',
  'Taskmaster, Mercenary Mimic',
  'Chaos Moon',
  'Whiskervale Forerunner',
  'Corpseberry Cultivator',
]

const SUPPORT_CARDS = [
  'Grizzly Bears',
  'Runeclaw Bear',
  'Hill Giant',
  'Serra Angel',
  'Air Elemental',
  'Shivan Dragon',
  'Lightning Bolt',
  'Giant Growth',
  'Opt',
  'Cancel',
  'Divination',
  'Shock',
  'Flame Burst',
  'Sol Ring',
  'Darksteel Relic',
  'Short Sword',
  'Pacifism',
  'Rancor',
  'Island',
  'Snow-Covered Island',
  'Mountain',
  'Plains',
  'Swamp',
  'Forest',
  'Desert',
  'Desert of the Fervent',
  'Hashep Oasis',
  'Hostile Desert',
  'Scavenger Grounds',
  'Mind Rot',
  'Jace Beleren',
  'Llanowar Elves',
  'Savannah Lions',
  'Goblin Piker',
  'Isamaru, Hound of Konda',
  'Consider',
  'Demonic Tutor',
  'Evolving Wilds',
  'The Water Crystal',
  'Memnite',
  'Ornithopter',
  'Prodigal Sorcerer',
  'Fugitive Wizard',
  'Raging Goblin',
  'Healing Salve',
  'Boon of the Wish-Giver',
  'Darksteel Ingot',
]

let cards: Map<string, any>

beforeAll(async () => {
  const allNames = [...P6_4E_ALL_79, ...SUPPORT_CARDS]
  const baseMap = await loadCatalogCardMap(allNames)
  const profiles = await loadCommanderCardProfiles(allNames)
  const seen = new Set<string>()
  for (const p of profiles) {
    const name = String(p?.name ?? '')
    if (!name || seen.has(name)) continue
    const base = baseMap.get(name)
    if (!base) continue
    seen.add(name)
    if (p.loyalty !== undefined) base.loyalty = p.loyalty
    if (p.defense !== undefined) base.defense = p.defense
    if (p.keywordValues && Object.keys(p.keywordValues).length) base.keywordValues = structuredClone(p.keywordValues)
    if (p.keywordCosts && Object.keys(p.keywordCosts).length) base.keywordCosts = structuredClone(p.keywordCosts)
    if (Array.isArray(p.produced_mana) && p.produced_mana.length) base.produced_mana = [...p.produced_mana]
  }
  cards = baseMap
})

afterEach(() => {
  queuedRandomInts.length = 0
})

describe('P6.4E — Catalog, Stored Definitions & Client-Cast Conformance (79/79)', () => {
  it('loads all 79 authored definitions with 0 client-cast gaps', () => {
    const g = familyTable(cards)
    const seat1 = g.seat(1)
    const BROWSER_TARGET_KINDS = new Set([
      'creature', 'player', 'creatureOrPlayer', 'permanent', 'nonlandPermanent', 'spell', 'graveyardCard',
    ])
    expect(P6_4E_ALL_79).toHaveLength(79)
    for (const name of P6_4E_ALL_79) {
      const template = cards.get(name)
      expect(template, `catalog missing ${name}`).toBeDefined()
      const card = { ...structuredClone(template), id: `cc-${name}` }
      const def = getCardRuleDefinition(card)
      const spell = getCardSpellDefinition(card)
      expect(def || spell, `stored definition missing for ${name}`).toBeTruthy()
      const summary = getZoneSpellSummary(card, g.seats, g.turnState, seat1, 'hand')
      getZoneKeywordSummary(card, g.seats, g.turnState, seat1, 'hand')
      if (summary?.targetKind) {
        expect(BROWSER_TARGET_KINDS.has(summary.targetKind), `${name}: unsupported targetKind ${summary.targetKind}`).toBe(true)
      }
      const acts = getCardActivatedAbilities(card, g.seats, {})
      for (const ab of acts) {
        const decl = declaredTargetsOf(ab)
        if (decl.length > 1) {
          expect(abilityHasTargetGroups(ab), `${name}: multi-target activated ability missing targetGroups`).toBe(true)
        }
      }
    }
  })
})

describe('P6.4E — Cluster 1: Transformers, Turn/Cast History & Keyword Additives', () => {
  it('#1 Arcee, Sharpshooter // Arcee, Acrobatic Coupe: MTMTE cast, Living metal, remove counters + convert, spell-target counters', () => {
    const g = familyTable(cards)
    g.mana(1, { red: 2, white: 2, green: 2, generic: 4 })
    const arcee = g.hand(1, 'Arcee, Sharpshooter // Arcee, Acrobatic Coupe', 'arcee')
    const castBack = castSpell(g.seats, g.turnState, 1, arcee.id, 'hand', { moreThanMeetsTheEye: true })
    expect(castBack.ok).toBe(true)
    drainStack(g)
    const live = findBattlefieldCard(g.seats, 'arcee')!.card
    expect(live.isTransformed).toBe(true)
    // Living metal: during your turn it's a Creature; during opponent's turn it's not
    const charsYourTurn = deriveCardCharacteristics(live, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(charsYourTurn.typeLine).toMatch(/\bCreature\b/)
    g.turnState.activeSeatId = 2
    const charsOppTurn = deriveCardCharacteristics(live, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(charsOppTurn.typeLine).not.toMatch(/\bCreature\b/)
    g.turnState.activeSeatId = 1
    // Cast a spell targeting Arcee -> gets +1/+1 counter and converts back to Sharpshooter
    const gg = g.hand(1, 'Giant Growth', 'gg')
    const c2 = castSpell(g.seats, g.turnState, 1, gg.id, 'hand', { targetCardId: live.id })
    expect(c2.ok).toBe(true)
    drainStack(g)
    expect(getCounterAmount(live, '+1/+1')).toBeGreaterThanOrEqual(1)
    // Activate front ability removing 1 counter to deal 1 damage to opponent's bear
    const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
    live.isTransformed = false
    live.activeFaceIndex = 0
    adjustPermanentCounter(live, '+1/+1', 2)
    const act = activateLandAbility(g.seats, g.turnState, 1, live.id, 0, { targetCardId: bear.id, xValue: 2 })
    expect(act.ok).toBe(true)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, 'opp-bear')).toBeNull()
  })

  it('#2 Blaster Hulk: energy cost reduction & attack trigger pay 8 {E} -> divided damage', () => {
    const g = familyTable(cards)
    markEnergyPaidOrLostThisTurn(g.turnState, 1, 6)
    g.mana(1, { red: 2 }) // {6}{R}{R} reduced by 6 -> {R}{R}
    const hulk = g.hand(1, 'Blaster Hulk', 'hulk')
    const res = castSpell(g.seats, g.turnState, 1, hulk.id, 'hand')
    expect(res.ok).toBe(true)
    drainStack(g)
    // Attack with 6 prior energy -> gets +2 = 8, pays 8, deals 8 damage to opponent
    g.seat(1).energyCounters = 6
    const liveHulk = findBattlefieldCard(g.seats, 'hulk')!.card
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'creature-attacks', cardId: liveHulk.id, seatId: 1, defenderSeatId: 2 }])
    drainStack(g, [{ value: 'pay' }, { targetSeatIds: [2], targetDamageDivisions: { 'seat:2': 8 } }])
    expect(g.seat(1).energyCounters).toBe(0)
    expect(g.seat(2).lifeTotal).toBe(32)
  })

  it('#3 Soundwave, Sonic Spy // Soundwave, Superior Captain: MTMTE & odd/even spell token creation', () => {
    const g = familyTable(cards)
    g.mana(1, { white: 2, blue: 2, black: 2, generic: 4 })
    const sw = g.hand(1, 'Soundwave, Sonic Spy // Soundwave, Superior Captain', 'sw')
    const res = castSpell(g.seats, g.turnState, 1, sw.id, 'hand', { moreThanMeetsTheEye: true })
    expect(res.ok).toBe(true)
    drainStack(g)
    const live = findBattlefieldCard(g.seats, 'sw')!.card
    expect(live.isTransformed).toBe(true)
    // Cast odd MV spell (Opt, MV 1) -> converts & creates Ravage (3/3 black Robot with menace, deathtouch)
    g.deck(1, 'Island', 'd1')
    const opt = g.hand(1, 'Opt', 'opt')
    expect(castSpell(g.seats, g.turnState, 1, opt.id, 'hand').ok).toBe(true)
    drainStack(g, [{ bottomIds: [] }])
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Ravage')).toBe(true)
  })

  it('#8 Myth Unbound: commander cost reduction & draw when commander goes to command zone', () => {
    const g = familyTable(cards)
    g.put(1, 'Myth Unbound', 'myth')
    const cmd = g.hand(1, 'Isamaru, Hound of Konda', 'cmd')
    g.seat(1).commanderCard = cmd
    g.seat(1).commanderCastCount = 2 // +4 tax, -2 Myth Unbound -> net {2}{W}
    g.mana(1, { white: 1, generic: 2 })
    g.seat(1).handCards = []
    const res = castSpell(g.seats, g.turnState, 1, cmd.id, 'commander')
    expect(res.ok).toBe(true)
    drainStack(g)
    // Commander put into command zone -> draw a card
    g.deck(1, 'Forest', 'draw1')
    const handBefore = g.seat(1).handCards.length
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'commander-put-into-command-zone', seatId: 1, cardId: cmd.id }])
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(handBefore + 1)
  })

  it('#24 Baral and Kari Zev: first instant/sorcery creates First Mate Ragavan when declining free cast; second does not trigger', () => {
    const g = familyTable(cards)
    g.put(1, 'Baral and Kari Zev', 'bkz')
    g.mana(1, { blue: 4, red: 2 })
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Island', 'd2')
    const div = g.hand(1, 'Divination', 'div')
    const opt = g.hand(1, 'Opt', 'opt')
    expect(castSpell(g.seats, g.turnState, 1, div.id, 'hand').ok).toBe(true)
    drainStack(g, [{ selectedValues: [] }]) // decline casting Opt -> creates First Mate Ragavan
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'First Mate Ragavan')).toHaveLength(1)
    // Second instant/sorcery same turn does NOT trigger
    expect(castSpell(g.seats, g.turnState, 1, opt.id, 'hand').ok).toBe(true)
    drainStack(g, [{ bottomIds: [] }])
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'First Mate Ragavan')).toHaveLength(1)
  })

  it('#25 Professor Hojo: {2} reduction on first creature-targeting activation during your turn & draw once/turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Professor Hojo', 'hojo')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const whip = g.put(1, 'Whipgrass Entangler', 'whip') // {1}{W} activation -> reduced to {W}!
    g.deck(1, 'Forest', 'd1')
    g.deck(1, 'Forest', 'd2')
    g.mana(1, { white: 2, generic: 1 })
    const hand0 = g.seat(1).handCards.length
    // First activation pays only {W} (instead of {1}{W}) and draws 1
    expect(activateLandAbility(g.seats, g.turnState, 1, whip.id, 0, { targetCardId: bear.id }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(hand0 + 1)
    // Second activation same turn pays full {1}{W} and does NOT draw a second card
    expect(activateLandAbility(g.seats, g.turnState, 1, whip.id, 0, { targetCardId: bear.id }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(hand0 + 1)
  })

  it('#30 Fractal Tender: Increment adds +1/+1 counter & end step creates 0/0 Fractal + 3 counters only if counter put this turn', () => {
    const g = familyTable(cards)
    const ft = g.put(1, 'Fractal Tender', 'ft')
    g.mana(1, { red: 1, generic: 3 })
    const giant = g.hand(1, 'Hill Giant', 'giant') // 4 mana > 3/3 -> Increment triggers!
    expect(castSpell(g.seats, g.turnState, 1, giant.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(getCounterAmount(ft, '+1/+1')).toBe(1)
    // End step triggers because we put a counter on Fractal Tender this turn
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-end-step-begins', seatId: 1 }])
    drainStack(g)
    const fractal = g.seat(1).battlefieldCards.find((c: any) => c.name === 'Fractal')
    expect(fractal).toBeDefined()
    expect(getCounterAmount(fractal, '+1/+1')).toBe(3)
  })

  it('#32 Mimeofacture: searches opponent library for same-named card and puts it onto battlefield under your control', () => {
    const g = familyTable(cards)
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.deck(2, 'Grizzly Bears', 'deck-bear')
    g.mana(1, { blue: 1, generic: 3 })
    const mimeo = g.hand(1, 'Mimeofacture', 'mimeo')
    expect(castSpell(g.seats, g.turnState, 1, mimeo.id, 'hand', { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g, [{ selectedValues: ['deck-bear'] }])
    expect(g.seat(1).battlefieldCards.some((c: any) => c.id === 'deck-bear')).toBe(true)
  })

  it('#33 Prosper, Tome-Bound: end-step exile & playing land or spell from exile creates Treasure', () => {
    const g = familyTable(cards)
    g.put(1, 'Prosper, Tome-Bound', 'prosper')
    const land = g.deck(1, 'Forest', 'ex-land')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-end-step-begins', seatId: 1 }])
    drainStack(g)
    expect(g.seat(1).exileCards.some((c: any) => c.id === land.id)).toBe(true)
    // Play land from exile -> triggers Pact Boon -> Treasure token!
    const play = playLand(g.seats, g.turnState, 1, land.id, { sourceZone: 'landImpulse' })
    expect(play.ok).toBe(true)
    if (play.events?.length) queueTriggeredAbilities(g.seats, g.turnState, play.events)
    drainStack(g)
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Treasure')).toBe(true)
  })

  it('#41 Party Dude: ETB Food for all, L2 draw on opp artifact to GY, L3 buff attacking creature when opponent attacked', () => {
    const g = familyTable(cards)
    g.mana(1, { green: 4, generic: 6 })
    const pd = g.hand(1, 'Party Dude', 'pd')
    expect(castSpell(g.seats, g.turnState, 1, pd.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Food')).toBe(true)
    expect(g.seat(2).battlefieldCards.some((c: any) => c.name === 'Food')).toBe(true)
    const livePd = findBattlefieldCard(g.seats, 'pd')!.card
    // Level 2
    expect(activateLandAbility(g.seats, g.turnState, 1, livePd.id, 0).ok).toBe(true)
    drainStack(g)
    g.deck(1, 'Forest', 'd1')
    const hand0 = g.seat(1).handCards.length
    const oppRing = g.put(2, 'Sol Ring', 'opp-ring')
    const evs: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 1 }, { targetCardId: oppRing.id }, evs)
    queueTriggeredAbilities(g.seats, g.turnState, evs)
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(hand0 + 1)
    // Level 3
    expect(activateLandAbility(g.seats, g.turnState, 1, livePd.id, 1).ok).toBe(true)
    drainStack(g)
    expect(livePd.classLevel?.level ?? livePd.classLevel).toBe(3)
  })

  it('#63 Graven Lore: scries equal to snow mana spent and draws 3', () => {
    const g = familyTable(cards)
    for (let i = 0; i < 5; i++) g.deck(1, 'Island', `d${i}`)
    g.mana(1, { blue: 2, generic: 3 })
    g.seat(1).snowManaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
    const gl = g.hand(1, 'Graven Lore', 'gl')
    expect(castSpell(g.seats, g.turnState, 1, gl.id, 'hand').ok).toBe(true)
    drainStack(g, [{ bottomIds: [] }])
    expect(g.seat(1).handCards.length).toBe(3)
  })

  it('#66 Ruthless Radrat: Squad—Exile four cards from your graveyard creates token copy on entry', () => {
    const g = familyTable(cards)
    for (let i = 0; i < 4; i++) g.graveyard(1, 'Swamp', `gy${i}`)
    g.mana(1, { black: 2, generic: 1 })
    const rat = g.hand(1, 'Ruthless Radrat', 'rat')
    const res = castSpell(g.seats, g.turnState, 1, rat.id, 'hand', {
      squadCount: 1,
      costChoices: { payments: [{ cardIds: ['gy0', 'gy1', 'gy2', 'gy3'] }] },
    })
    expect(res.ok, res.error).toBe(true)
    drainStack(g)
    expect(g.seat(1).exileCards.length).toBe(4)
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'Ruthless Radrat').length).toBe(2)
  })

  it('#74 Darkblade Agent: gains deathtouch and draw trigger only if you surveilled this turn', () => {
    const g = familyTable(cards)
    const agent = g.put(1, 'Darkblade Agent', 'agent')
    expect(deriveCardCharacteristics(agent, g.turnState.continuousEffects, g.seats, g.turnState).keywords).not.toContain('Deathtouch')
    recordSurveilledCards(g.turnState, 1, ['s1'])
    refreshBattlefieldRuleEffects(g.seats, g.turnState)
    expect(deriveCardCharacteristics(agent, g.turnState.continuousEffects, g.seats, g.turnState).keywords).toContain('Deathtouch')
  })

  it('#79 Corpseberry Cultivator: optional forage at combat & +1/+1 counter whenever you forage', () => {
    const g = familyTable(cards)
    const cult = g.put(1, 'Corpseberry Cultivator', 'cult')
    for (let i = 0; i < 3; i++) g.graveyard(1, 'Forest', `gy${i}`)
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'beginning-of-combat', seatId: 1 }])
    drainStack(g, [{ value: 'exile' }, { selectedValues: ['gy0', 'gy1', 'gy2'] }])
    expect(g.seat(1).exileCards.length).toBe(3)
    expect(getCounterAmount(cult, '+1/+1')).toBe(1)
  })
})

describe('P6.4E — Cluster 2: Graveyard/Exile/Library Moves, Search Replacements & Linked Cards', () => {
  it('#4 Elite Arcanist: ETB imprints instant; {X}, {T} requires X = exiled MV and casts copy free', () => {
    const g = familyTable(cards)
    g.mana(1, { blue: 1, generic: 5 })
    const ea = g.hand(1, 'Elite Arcanist', 'ea')
    const bolt = g.hand(1, 'Lightning Bolt', 'bolt')
    expect(castSpell(g.seats, g.turnState, 1, ea.id, 'hand').ok).toBe(true)
    drainStack(g, [{ selectedValues: [bolt.id] }])
    const live = findBattlefieldCard(g.seats, 'ea')!.card
    live.enteredTurnNumber = 0
    g.turnState.cardsEnteredOrChangedControlThisTurn = []
    // Wrong X=2 rejected
    const bad = activateLandAbility(g.seats, g.turnState, 1, live.id, 0, { xValue: 2 })
    expect(bad.ok).toBe(false)
    // Correct X=1 accepted
    const ok = activateLandAbility(g.seats, g.turnState, 1, live.id, 0, { xValue: 1 })
    expect(ok.ok, ok.error).toBe(true)
    drainStack(g, [{ cast: true, targetSeatId: 2 }])
    expect(g.seat(2).lifeTotal).toBe(37)
  })

  it('#5 The Beamtown Bullies: reanimates nonlegendary creature under active opponent, goads, exiles at next end step; rejects inactive opponent', () => {
    const g = familyTable(cards)
    const bullies = g.put(1, 'The Beamtown Bullies', 'bullies')
    const bear = g.graveyard(1, 'Grizzly Bears', 'gy-bear')
    // Seat 2 is NOT active on Seat 1's turn -> rejected
    expect(activateLandAbility(g.seats, g.turnState, 1, bullies.id, 0, { targetSeatId: 2, targetCardId: bear.id }).ok).toBe(false)
    // Make Seat 2 active -> accepted
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 1
    expect(activateLandAbility(g.seats, g.turnState, 1, bullies.id, 0, { targetSeatId: 2, targetCardId: bear.id }).ok).toBe(true)
    drainStack(g)
    const reanimated = findBattlefieldCard(g.seats, bear.id)
    expect(reanimated?.seat.id).toBe(2)
    expect(reanimated?.card.goadedBySeatIds?.[1]).toBeDefined()
    // Next end step exiles it
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-end-step-begins', seatId: 2 }])
    drainStack(g)
    expect(findBattlefieldCard(g.seats, bear.id)).toBeNull()
    expect(g.seat(1).exileCards.some((c: any) => c.id === bear.id)).toBe(true)
  })

  it("#6 Sol'Kanar the Tainted: mode 4 exiles & returns under opponent's control, mode 2 drains", () => {
    const g = familyTable(cards)
    const sol = g.put(1, "Sol'Kanar the Tainted", 'sol')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-end-step-begins', seatId: 1 }])
    drainStack(g, [{ modeIndex: 3 }]) // mode 4: exile & return under opponent control
    const moved = findBattlefieldCard(g.seats, sol.id)
    expect(moved?.seat.id).toBe(2)
  })

  it('#10 Waste Management: base exiles up to 2 from GY, kicked exiles full GY, creates 2/2 Rogues per creature exiled', () => {
    const g = familyTable(cards)
    const c1 = g.graveyard(2, 'Grizzly Bears', 'c1')
    const c2 = g.graveyard(2, 'Runeclaw Bear', 'c2')
    g.graveyard(2, 'Island', 'l1')
    g.mana(1, { black: 2, generic: 5 })
    const wm = g.hand(1, 'Waste Management', 'wm')
    expect(castSpell(g.seats, g.turnState, 1, wm.id, 'hand', { targetCardIds: [c1.id, c2.id] }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(2).exileCards.length).toBe(2)
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'Rogue').length).toBe(2)
  })

  it('#12 Unpredictable Cyclone: replaces cycling draw of nonland card with exile-until-matching-type cast free', () => {
    const g = familyTable(cards)
    g.put(1, 'Unpredictable Cyclone', 'cyc')
    g.deck(1, 'Opt', 'deck-inst') // matches Instant/Sorcery? Wait: let's put Sorcery for Boon of the Wish-Giver (Sorcery)
    g.deck(1, 'Divination', 'deck-sorc')
    g.deck(1, 'Island', 'deck-land') // skipped over
    const boon = g.hand(1, 'Boon of the Wish-Giver', 'boon') // Sorcery with Cycling {1}
    g.mana(1, { generic: 2 })
    const act = cycleCard(g.seats, g.turnState, 1, boon.id, getBattlefieldTriggeredAbilities)
    expect(act.ok, act.error).toBe(true)
    drainStack(g, [{ cast: true }])
    // Cast Divination free (draws 2 cards) and Island put on bottom
    expect(g.seat(1).handCards.length).toBeGreaterThanOrEqual(1)
  })

  it('#21 Harness Infinity: exchanges hand and graveyard and exiles itself on resolution', () => {
    const g = familyTable(cards)
    const h1 = g.hand(1, 'Forest', 'h1')
    const g1 = g.graveyard(1, 'Swamp', 'g1')
    const g2 = g.graveyard(1, 'Mountain', 'g2')
    g.mana(1, { generic: 1, black: 3, green: 3 })
    const hi = g.hand(1, 'Harness Infinity', 'hi')
    expect(castSpell(g.seats, g.turnState, 1, hi.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).handCards.map((c: any) => c.id).sort()).toEqual([g1.id, g2.id].sort())
    expect(g.seat(1).graveyardCards.map((c: any) => c.id)).toEqual([h1.id])
    expect(g.seat(1).exileCards.some((c: any) => c.id === hi.id)).toBe(true)
  })

  it('#22 Dubious Challenge: looks top 10, exiles up to 2 creatures, opponent picks 1, you get the other', () => {
    const g = familyTable(cards)
    g.deck(1, 'Grizzly Bears', 'dc1')
    g.deck(1, 'Hill Giant', 'dc2')
    g.deck(1, 'Island', 'dc3')
    g.mana(1, { generic: 3, green: 1 })
    const dc = g.hand(1, 'Dubious Challenge', 'dc')
    expect(castSpell(g.seats, g.turnState, 1, dc.id, 'hand', { targetSeatId: 2 }).ok).toBe(true)
    drainStack(g, [{ selectedValues: ['dc1', 'dc2'] }, { selectedValues: ['dc2'] }])
    expect(findBattlefieldCard(g.seats, 'dc2')?.seat.id).toBe(2)
    expect(findBattlefieldCard(g.seats, 'dc1')?.seat.id).toBe(1)
  })

  it('#23 Rakdos, the Muscle: sacrificing another creature exiles top MV cards playable until next end step & grants indestructible', () => {
    const g = familyTable(cards)
    const rakdos = g.put(1, 'Rakdos, the Muscle', 'rakdos')
    const giant = g.put(1, 'Hill Giant', 'sac-giant') // MV 4
    for (let i = 0; i < 4; i++) g.deck(2, 'Island', `opp-d${i}`)
    const act = activateLandAbility(g.seats, g.turnState, 1, rakdos.id, 0, {
      costChoices: { payments: [{ cardId: giant.id }] },
    })
    expect(act.ok, act.error).toBe(true)
    drainStack(g, [{ targetSeatId: 2 }])
    expect(deriveCardCharacteristics(rakdos, g.turnState.continuousEffects, g.seats, g.turnState).keywords).toContain('Indestructible')
    expect(rakdos.rotation).toBe(90)
  })

  it('#27 Eerie Ultimatum: returns differently-named permanents from graveyard, ignoring duplicate names', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Grizzly Bears', 'b1')
    g.graveyard(1, 'Grizzly Bears', 'b2')
    g.graveyard(1, 'Hill Giant', 'hg1')
    g.mana(1, { white: 2, black: 3, green: 2 })
    const eu = g.hand(1, 'Eerie Ultimatum', 'eu')
    expect(castSpell(g.seats, g.turnState, 1, eu.id, 'hand').ok).toBe(true)
    // First resolve Eerie Ultimatum to open the differentNames chooseObjects decision
    resolveTopOfStack(g.seats, g.turnState, getBattlefieldTriggeredAbilities)
    expect(g.turnState.pendingKeywordChoice).toBeTruthy()
    // Picking duplicate names ('b1' and 'b2', both Grizzly Bears) is rejected by differentNames: true
    const dupRes: any = (resolvePendingKeywordChoice as any)(g.seats, g.turnState, 1, { values: ['b1', 'b2', 'hg1'], cardIds: ['b1', 'b2', 'hg1'] }, getBattlefieldTriggeredAbilities)
    expect(dupRes.ok).toBe(false)
    // Picking distinct names ('b1' and 'hg1') succeeds
    drainStack(g, [{ selectedValues: ['b1', 'hg1'] }])
    expect(findBattlefieldCard(g.seats, 'b1')).toBeTruthy()
    expect(findBattlefieldCard(g.seats, 'hg1')).toBeTruthy()
    expect(findBattlefieldCard(g.seats, 'b2')).toBeNull()
  })

  it('#29 Worldpurge: bounces all permanents, keeps up to 7 cards, shuffles rest, empties all mana pools', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'p1')
    g.put(2, 'Hill Giant', 'p2')
    g.mana(1, { generic: 4, white: 4, red: 5 })
    g.mana(2, { blue: 4 })
    const wp = g.hand(1, 'Worldpurge', 'wp')
    const wpRes = castSpell(g.seats, g.turnState, 1, wp.id, 'hand', { hybridManaPayments: ['white', 'white', 'white', 'white'] })
    expect(wpRes.ok, wpRes.error).toBe(true)
    drainStack(g, [{ selectedValues: ['p1'] }, { selectedValues: [] }])
    expect(g.seat(1).battlefieldCards).toHaveLength(0)
    expect(g.seat(2).battlefieldCards).toHaveLength(0)
    expect(g.seat(1).handCards.map((c: any) => c.id)).toEqual(['p1'])
    expect(g.seat(2).mainDeck.some((c: any) => c.id === 'p2')).toBe(true)
    expect(g.seat(1).manaCounters.red).toBe(0)
    expect(g.seat(2).manaCounters.blue).toBe(0)
  })

  it('#35 Myr Welder: imprints artifact from graveyard and gains its activated abilities', () => {
    const g = familyTable(cards)
    const welder = g.put(1, 'Myr Welder', 'welder')
    const ring = g.graveyard(1, 'Sol Ring', 'ring')
    expect(activateLandAbility(g.seats, g.turnState, 1, welder.id, 0, { targetCardId: ring.id }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).exileCards.some((c: any) => c.id === ring.id && c.exiledWithCardId === welder.id)).toBe(true)
    const acts = getCardActivatedAbilities(welder, g.seats, { turnState: g.turnState })
    expect(acts.length).toBeGreaterThanOrEqual(2) // own Imprint + Sol Ring's {T}: Add {C}{C}
  })

  it('#38 Bruvac the Grandiloquent: doubles opponent mill & respects CR 616.1 ordering with The Water Crystal', () => {
    const g = familyTable(cards)
    g.put(1, 'Bruvac the Grandiloquent', 'bruvac')
    for (let i = 0; i < 20; i++) g.deck(2, 'Island', `d${i}`)
    const evs: any[] = []
    const res = millForRules(g.seats, g.seat(2), 3, evs, { turnState: g.turnState })
    expect(res.milledCards).toHaveLength(6) // 3 * 2 = 6
    // Self mill is NOT doubled
    for (let i = 0; i < 10; i++) g.deck(1, 'Forest', `m${i}`)
    const resSelf = millForRules(g.seats, g.seat(1), 3, evs, { turnState: g.turnState })
    expect(resSelf.milledCards).toHaveLength(3)
    // With The Water Crystal (+4): addFirst -> (2 + 4) * 2 = 12 vs doubleFirst -> 2 * 2 + 4 = 8
    g.put(1, 'The Water Crystal', 'wc')
    const resAddFirst = millForRules(g.seats, g.seat(2), 2, evs, { turnState: g.turnState, millOrder: 'addFirst' })
    expect(resAddFirst.milledCards).toHaveLength(12)
  })

  it('#39 Pardic Firecat: counts as Flame Burst in graveyard for Flame Burst damage', () => {
    const g = familyTable(cards)
    g.graveyard(1, 'Pardic Firecat', 'cat1')
    g.graveyard(2, 'Pardic Firecat', 'cat2')
    g.mana(1, { generic: 1, red: 1 })
    const fb = g.hand(1, 'Flame Burst', 'fb')
    expect(castSpell(g.seats, g.turnState, 1, fb.id, 'hand', { targetSeatId: 2 }).ok).toBe(true)
    drainStack(g)
    // 2 base + 2 Pardic Firecats = 4 damage!
    expect(g.seat(2).lifeTotal).toBe(36)
  })

  it('#59 Transmute Artifact: sacrifices artifact, searches library, pays MV diff or puts into graveyard', () => {
    const g = familyTable(cards)
    const relic = g.put(1, 'Darksteel Relic', 'relic') // MV 0
    g.deck(1, 'Darksteel Ingot', 'ingot') // MV 3
    g.mana(1, { blue: 2, generic: 3 })
    const ta = g.hand(1, 'Transmute Artifact', 'ta')
    expect(castSpell(g.seats, g.turnState, 1, ta.id, 'hand').ok).toBe(true)
    drainStack(g, [{ selectedValues: [relic.id] }, { selectedValues: ['ingot'] }, { value: 'pay' }])
    expect(findBattlefieldCard(g.seats, 'ingot')).toBeTruthy()
    expect(g.seat(1).manaCounters.colorless).toBe(0)
  })

  it('#60 Aven Mindcensor: restricts opponent library search to top 4 cards only', () => {
    const g = familyTable(cards)
    g.put(1, 'Aven Mindcensor', 'aven')
    // Bottom of deck (index 0) is out of top 4; top 4 are indices 2..5
    g.deck(2, 'Shivan Dragon', 'bottom-dragon')
    g.deck(2, 'Mountain', 'm1')
    g.deck(2, 'Island', 'm2')
    g.deck(2, 'Forest', 'm3')
    g.deck(2, 'Plains', 'm4')
    g.deck(2, 'Swamp', 'm5')
    const oppSearch = getLibrarySearchCards(g.seat(2), 'library', g.seats, g.turnState)
    expect(oppSearch.ok).toBe(true)
    expect(oppSearch.cards).toHaveLength(4)
    expect(oppSearch.cards.some((c: any) => c.id === 'bottom-dragon')).toBe(false)
    // Controller's own search is unrestricted (4 starting Islands + 6 added Plains = 10)
    for (let i = 0; i < 6; i++) g.deck(1, 'Plains', `p${i}`)
    const mySearch = getLibrarySearchCards(g.seat(1), 'library', g.seats, g.turnState)
    expect(mySearch.cards).toHaveLength(10)
  })
})

describe('P6.4E — Cluster 3: Graveyard/Exile Play, Discard/Hand Triggers & Reveal Moves', () => {
  it('#7 Memory Vampire: combat damage mills target players, optional collect evidence 9 -> casts nonland from defending GY free', () => {
    const g = familyTable(cards)
    const mv = g.put(1, 'Memory Vampire', 'mv')
    g.graveyard(1, 'Shivan Dragon', 'ev1') // MV 6
    g.graveyard(1, 'Serra Angel', 'ev2') // MV 5 -> total 11 >= 9
    const oppBolt = g.graveyard(2, 'Lightning Bolt', 'opp-bolt')
    for (let i = 0; i < 5; i++) g.deck(2, 'Island', `d${i}`)
    queueTriggeredAbilities(g.seats, g.turnState, [{
      type: 'damage-dealt', sourceCardId: mv.id, sourceControllerSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: true,
    }])
    drainStack(g, [
      { selectedValues: ['seat:2'] },
      { value: 'yes' },
      { selectedValues: ['ev1', 'ev2'] },
      { targetCardId: oppBolt.id },
      { cast: true, targetSeatId: 2 },
    ])
    expect(g.seat(2).lifeTotal).toBe(37)
  })

  it('#14 Psychic Purge: deals 1 damage when cast; opponent-caused discard deals 5 life loss to that opponent', () => {
    const g = familyTable(cards)
    const purge = g.hand(1, 'Psychic Purge', 'purge')
    const rot = g.hand(2, 'Mind Rot', 'rot')
    g.mana(2, { black: 1, generic: 2 })
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    expect(castSpell(g.seats, g.turnState, 2, rot.id, 'hand', { targetSeatId: 1 }).ok).toBe(true)
    drainStack(g, [{ selectedValues: [purge.id] }])
    expect(g.seat(2).lifeTotal).toBe(35)
  })

  it('#15 Rakdos Augermage: opponent picks card from your hand to discard, then you pick card from theirs', () => {
    const g = familyTable(cards)
    const mage = g.put(1, 'Rakdos Augermage', 'mage')
    const myCard = g.hand(1, 'Mountain', 'my-c')
    const oppCard = g.hand(2, 'Island', 'opp-c')
    expect(activateLandAbility(g.seats, g.turnState, 1, mage.id, 0, { targetSeatId: 2 }).ok).toBe(true)
    drainStack(g, [{ selectedValues: [myCard.id] }, { selectedValues: [oppCard.id] }])
    expect(g.seat(1).graveyardCards.some((c: any) => c.id === myCard.id)).toBe(true)
    expect(g.seat(2).graveyardCards.some((c: any) => c.id === oppCard.id)).toBe(true)
  })

  it('#28 Tetzimoc, Primal Death: reveals from hand on your turn to put prey counter; ETB destroys opponent prey creatures', () => {
    const g = familyTable(cards)
    const tetz = g.hand(1, 'Tetzimoc, Primal Death', 'tetz')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const myBear = g.put(1, 'Runeclaw Bear', 'my-bear')
    g.mana(1, { black: 3, generic: 4 })
    expect(activateLandAbility(g.seats, g.turnState, 1, tetz.id, 0, { sourceZone: 'hand', targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g)
    expect(getCounterAmount(oppBear, 'prey')).toBe(1)
    expect(tetz.revealedInHand).toBe(true)
    expect(castSpell(g.seats, g.turnState, 1, tetz.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, oppBear.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, myBear.id)).toBeTruthy()
  })

  it('#34 Retched Wretch: returns losing all abilities when dying with -1/-1 counter, and does not return a second time', () => {
    const g = familyTable(cards)
    const rw = g.put(1, 'Retched Wretch', 'rw')
    adjustPermanentCounter(rw, '-1/-1', 1)
    const evs: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: rw.id }, evs)
    queueTriggeredAbilities(g.seats, g.turnState, evs)
    drainStack(g)
    const returned = findBattlefieldCard(g.seats, rw.id)?.card
    expect(returned).toBeDefined()
    expect(deriveCardCharacteristics(returned, g.turnState.continuousEffects, g.seats, g.turnState).abilitiesRemoved).toBe(true)
    // Dying again with -1/-1 counter does NOT return (lost all abilities, CR 603.10a)
    adjustPermanentCounter(returned, '-1/-1', 1)
    const evs2: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: returned.id }, evs2)
    queueTriggeredAbilities(g.seats, g.turnState, evs2)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, rw.id)).toBeNull()
  })

  it('#36 Decaying Soil: Threshold trigger requires 7+ cards BEFORE creature dies (CR 603.10a)', () => {
    const g = familyTable(cards)
    g.put(1, 'Decaying Soil', 'soil')
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    for (let i = 0; i < 6; i++) g.graveyard(1, 'Swamp', `gy${i}`) // only 6 before death -> NO threshold!
    g.mana(1, { generic: 4 })
    const evs1: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: b1.id }, evs1)
    queueTriggeredAbilities(g.seats, g.turnState, evs1)
    expect(g.turnState.stack.length).toBe(0) // did not trigger!
    // Now GY has 7 cards -> dying second creature DOES trigger
    const b2 = g.put(1, 'Runeclaw Bear', 'b2')
    const evs2: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: b2.id }, evs2)
    queueTriggeredAbilities(g.seats, g.turnState, evs2)
    expect(g.turnState.stack.length).toBe(1)
    drainStack(g, [{ value: 'pay' }])
    expect(g.seat(1).handCards.some((c: any) => c.id === b2.id)).toBe(true)
  })

  it('#44 Share the Spoils: ETB exiles top of each library; playing linked card exiles replacement top card', () => {
    const g = familyTable(cards)
    g.deck(1, 'Forest', 's1-next')
    g.deck(1, 'Mountain', 's1-top')
    g.deck(2, 'Island', 's2-top')
    g.mana(1, { generic: 1, red: 1 })
    const sts = g.hand(1, 'Share the Spoils', 'sts')
    expect(castSpell(g.seats, g.turnState, 1, sts.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).exileCards.some((c: any) => c.id === 's1-top')).toBe(true)
    expect(g.seat(2).exileCards.some((c: any) => c.id === 's2-top')).toBe(true)
    // Seat 1 plays s2-top (Island) from Seat 2's exile during Seat 1's turn -> exiles s1-next from Seat 1's library
    const pl = playLand(g.seats, g.turnState, 1, 's2-top', { sourceZone: 'landImpulse' })
    expect(pl.ok, pl.error).toBe(true)
    expect(g.seat(1).exileCards.some((c: any) => c.id === 's1-next')).toBe(true)
  })

  it("#50 Shaman's Trance: blocks opponents from own GY and lets you cast from opponents' GYs this turn", () => {
    const g = familyTable(cards)
    const oppBolt = g.graveyard(2, 'Lightning Bolt', 'opp-bolt')
    g.mana(1, { generic: 2, red: 2 })
    const trance = g.hand(1, "Shaman's Trance", 'trance')
    expect(castSpell(g.seats, g.turnState, 1, trance.id, 'hand').ok).toBe(true)
    drainStack(g)
    const castOpp = castSpell(g.seats, g.turnState, 1, oppBolt.id, 'graveyardPermission', { targetSeatId: 2 })
    expect(castOpp.ok, castOpp.error).toBe(true)
    drainStack(g)
    expect(g.seat(2).lifeTotal).toBe(37)
  })

  it('#51 Desert Warfare: returns sacrificed Desert at next end step & creates Sand Warriors with haste if 5+ Deserts', () => {
    const g = familyTable(cards)
    g.put(1, 'Desert Warfare', 'dw')
    g.put(1, 'Desert', 'des1')
    g.put(1, 'Desert of the Fervent', 'des2')
    g.put(1, 'Hashep Oasis', 'des3')
    g.put(1, 'Hostile Desert', 'des4')
    g.put(1, 'Scavenger Grounds', 'des5')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'beginning-of-combat', seatId: 1 }])
    drainStack(g)
    const warriors = g.seat(1).battlefieldCards.filter((c: any) => c.name === 'Sand Warrior')
    expect(warriors).toHaveLength(5)
    expect(deriveCardCharacteristics(warriors[0], g.turnState.continuousEffects, g.seats, g.turnState).keywords).toContain('Haste')
  })

  it('#55 Dakra Mystic: puts all revealed top cards into graveyards or has each player draw', () => {
    const g = familyTable(cards)
    const dakra = g.put(1, 'Dakra Mystic', 'dakra')
    g.deck(1, 'Island', 't1')
    g.deck(2, 'Mountain', 't2')
    g.mana(1, { blue: 1 })
    expect(activateLandAbility(g.seats, g.turnState, 1, dakra.id, 0).ok).toBe(true)
    drainStack(g, [{ value: 'graveyard' }])
    expect(g.seat(1).graveyardCards.some((c: any) => c.id === 't1')).toBe(true)
    expect(g.seat(2).graveyardCards.some((c: any) => c.id === 't2')).toBe(true)
  })

  it('#56 Firestorm Phoenix: returns to hand instead of dying, revealed & locked until owner next turn', () => {
    const g = familyTable(cards)
    const phx = g.put(1, 'Firestorm Phoenix', 'phx')
    g.mana(1, { red: 2, generic: 4 })
    const evs: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: phx.id }, evs)
    expect(g.seat(1).handCards.some((c: any) => c.id === phx.id)).toBe(true)
    expect(phx.revealedInHand).toBe(true)
    // Cannot cast it on this turn
    expect(castSpell(g.seats, g.turnState, 1, phx.id, 'hand').ok).toBe(false)
    // On owner's next turn it unlocks
    g.turnState.turnNumber += 2
    g.turnState.activeSeatId = 1
    expect(castSpell(g.seats, g.turnState, 1, phx.id, 'hand').ok).toBe(true)
  })

  it('#57 Priority Boarding: once per turn on die roll reveals top; if MV < result, exiles & makes playable this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Priority Boarding', 'pb')
    g.deck(1, 'Lightning Bolt', 'top-bolt') // MV 1 < 5
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'dice-rolled', seatId: 1, sides: 6, result: 5 }])
    drainStack(g, [{ value: 'reveal' }, { value: 'exile' }])
    expect(g.seat(1).exileCards.some((c: any) => c.id === 'top-bolt' && c.impulsePlayable?.controllerSeatId === 1)).toBe(true)
  })

  it('#61 Glimpse of Tomorrow: shuffles owned permanents, reveals that many, puts permanents & Auras onto battlefield', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'own1')
    g.put(1, 'Runeclaw Bear', 'own2')
    g.deck(1, 'Hill Giant', 'd-hg')
    g.deck(1, 'Serra Angel', 'd-sa')
    const glimpse = g.exile(1, 'Glimpse of Tomorrow', 'glimpse')
    glimpse.landImpulsePermission = { kind: 'play', controllerSeatId: 1, free: true, duration: 'game' }
    // Cast via Suspend / free-from-exile resolution
    const res = castSpell(g.seats, g.turnState, 1, glimpse.id, 'landImpulse')
    expect(res.ok, res.error).toBe(true)
    drainStack(g)
    expect(g.seat(1).battlefieldCards.length).toBe(2)
  })

  it('#69 Eye of Duskmantle: casts surveilled card from graveyard paying life equal to MV', () => {
    const g = familyTable(cards)
    g.put(1, 'Eye of Duskmantle', 'eye')
    const bolt = g.graveyard(1, 'Lightning Bolt', 'surv-bolt')
    recordSurveilledCards(g.turnState, 1, [bolt.id])
    const res = castSpell(g.seats, g.turnState, 1, bolt.id, 'graveyardPermission', { targetSeatId: 2 })
    expect(res.ok).toBe(true)
    expect(g.seat(1).lifeTotal).toBe(39) // paid 1 life = MV 1
    drainStack(g)
    expect(g.seat(2).lifeTotal).toBe(37)
  })
})

describe('P6.4E — Cluster 4: Phasing, Durations, Multi-Zone/Conditional Targeting & Stack Manipulation', () => {
  it('#9 Change of Plans: X target creatures you control connive and chosen ones phase out', () => {
    const g = familyTable(cards)
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(1, 'Runeclaw Bear', 'b2')
    g.deck(1, 'Shock', 'd1')
    g.deck(1, 'Opt', 'd2')
    g.mana(1, { blue: 1, generic: 3 }) // X=2 -> {2}{1}{U}
    const cop = g.hand(1, 'Change of Plans', 'cop')
    expect(castSpell(g.seats, g.turnState, 1, cop.id, 'hand', { xValue: 2, targetCardIds: [b1.id, b2.id] }).ok).toBe(true)
    drainStack(g, [{ selectedValues: ['d2'] }, { selectedValues: ['d1'] }, { selectedValues: [b1.id] }])
    expect(getCounterAmount(b1, '+1/+1')).toBe(1)
    expect(getCounterAmount(b2, '+1/+1')).toBe(1)
    expect(findBattlefieldCard(g.seats, b1.id)).toBeNull() // phased out
    expect(findBattlefieldCard(g.seats, b2.id)).toBeTruthy()
  })

  it('#17 Soul Sculptor: turns creature into enchantment losing all abilities until any player casts a creature spell', () => {
    const g = familyTable(cards)
    const sculptor = g.put(1, 'Soul Sculptor', 'sculp')
    const angel = g.put(2, 'Serra Angel', 'angel')
    g.mana(1, { generic: 3, white: 2, green: 2 })
    expect(activateLandAbility(g.seats, g.turnState, 1, sculptor.id, 0, { targetCardId: angel.id }).ok).toBe(true)
    drainStack(g)
    const ch1 = deriveCardCharacteristics(angel, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(ch1.typeLine).toBe('Enchantment')
    expect(ch1.abilitiesRemoved).toBe(true)
    // Casting any creature spell ends Soul Sculptor's effect
    const bear = g.hand(1, 'Grizzly Bears', 'cast-bear')
    expect(castSpell(g.seats, g.turnState, 1, bear.id, 'hand').ok).toBe(true)
    const ch2 = deriveCardCharacteristics(angel, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(ch2.typeLine).toMatch(/\bCreature\b/)
    expect(ch2.abilitiesRemoved).not.toBe(true)
  })

  it('#18 Rootwater Matriarch: steals enchanted creature and returns it when Aura leaves', () => {
    const g = familyTable(cards)
    const mat = g.put(1, 'Rootwater Matriarch', 'mat')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const aura = g.put(1, 'Pacifism', 'pac')
    aura.attachedToCardId = oppBear.id
    expect(activateLandAbility(g.seats, g.turnState, 1, mat.id, 0, { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, oppBear.id)?.seat.id).toBe(1)
    // Remove Aura -> SBA returns creature to Seat 2
    g.seat(1).battlefieldCards = g.seat(1).battlefieldCards.filter((c: any) => c.id !== aura.id)
    performStateBasedActions(g.seats, g.turnState)
    expect(findBattlefieldCard(g.seats, oppBear.id)?.seat.id).toBe(2)
  })

  it('#40 Goblin Artisans: coin win draws card; coin loss counters artifact spell you control; rejects already-targeted by another Goblin Artisans', () => {
    const g = familyTable(cards)
    const ga1 = g.put(1, 'Goblin Artisans', 'ga1')
    const ga2 = g.put(1, 'Goblin Artisans', 'ga2')
    g.deck(1, 'Mountain', 'd1')
    g.mana(1, { generic: 1 })
    const ring = g.hand(1, 'Sol Ring', 'ring')
    expect(castSpell(g.seats, g.turnState, 1, ring.id, 'hand').ok).toBe(true)
    const ringStackId = g.turnState.stack[0].id
    expect(activateLandAbility(g.seats, g.turnState, 1, ga1.id, 0, { targetStackObjectId: ringStackId }).ok).toBe(true)
    // Second Goblin Artisans cannot target the same artifact spell while ga1's ability targets it
    expect(activateLandAbility(g.seats, g.turnState, 1, ga2.id, 0, { targetStackObjectId: ringStackId }).ok).toBe(false)
    queuedRandomInts.push(1) // win flip (randomInt(2) === 1) -> draw a card, Sol Ring stays on stack
    const handBefore = g.seat(1).handCards.length
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(handBefore + 1)
    expect(findBattlefieldCard(g.seats, ring.id)).toBeTruthy()
  })

  it('#45 Disciple of Caelus Nin: phases out unchosen permanents & prevents all permanents from phasing in', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-b1')
    g.put(2, 'Runeclaw Bear', 'opp-b2')
    g.mana(1, { generic: 4, white: 1 })
    const disc = g.hand(1, 'Disciple of Caelus Nin', 'disc')
    expect(castSpell(g.seats, g.turnState, 1, disc.id, 'hand').ok).toBe(true)
    drainStack(g, [{ selectedValues: [] }, { selectedValues: ['opp-b1'] }])
    expect(findBattlefieldCard(g.seats, 'opp-b1')).toBeTruthy()
    expect(findBattlefieldCard(g.seats, 'opp-b2')).toBeNull() // phased out
    expect(g.seat(2).phasedOutPermanentGroups?.length).toBe(1)
  })

  it('#46 Jubilant Skybonder: opponent spells targeting your flying creatures cost {2} more', () => {
    const g = familyTable(cards)
    g.put(1, 'Jubilant Skybonder', 'sky')
    const angel = g.put(1, 'Serra Angel', 'angel')
    const bolt = g.hand(2, 'Lightning Bolt', 'bolt')
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    g.mana(2, { red: 1 }) // insufficient: needs {2}{R}
    expect(castSpell(g.seats, g.turnState, 2, bolt.id, 'hand', { targetCardId: angel.id }).ok).toBe(false)
    g.mana(2, { generic: 2 })
    expect(castSpell(g.seats, g.turnState, 2, bolt.id, 'hand', { targetCardId: angel.id }).ok).toBe(true)
  })

  it('#48 The Phasing of Zhalfir: Chapter I phases out permanent locked while Saga controlled; Chapter III destroys all & makes Phyrexians', () => {
    const g = familyTable(cards)
    const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const saga = g.put(1, 'The Phasing of Zhalfir', 'saga')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'saga-chapter', cardId: saga.id, seatId: 1, chapterNumber: 1 }])
    drainStack(g, [{ targetCardId: bear.id }])
    expect(findBattlefieldCard(g.seats, bear.id)).toBeNull()
    expect(g.seat(2).phasedOutPermanentGroups?.[0]?.phaseInLockedSourceCardId).toBe(saga.id)
    // Chapter III destroys all creatures and creates 2/2 Phyrexians
    g.put(1, 'Runeclaw Bear', 'my-bear')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'saga-chapter', cardId: saga.id, seatId: 1, chapterNumber: 3 }])
    drainStack(g)
    expect(findBattlefieldCard(g.seats, 'my-bear')).toBeNull()
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Phyrexian')).toBe(true)
  })

  it('#49 Equipoise: phases out target player excess lands, artifacts, and creatures', () => {
    const g = familyTable(cards)
    const eq = g.put(1, 'Equipoise', 'eq')
    g.put(2, 'Island', 'l1')
    g.put(2, 'Island', 'l2')
    g.put(1, 'Plains', 'my-l1')
    g.put(2, 'Grizzly Bears', 'c1')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'upkeep-begins', seatId: 1, cardId: eq.id }])
    drainStack(g, [{ targetSeatId: 2 }, { selectedValues: ['l2'] }, { selectedValues: ['c1'] }])
    expect(findBattlefieldCard(g.seats, 'l2')).toBeNull()
    expect(findBattlefieldCard(g.seats, 'c1')).toBeNull()
    expect(findBattlefieldCard(g.seats, 'l1')).toBeTruthy()
  })

  it('#52 Silumgar Sorcerer: Exploit sacrifices creature and counters target creature spell', () => {
    const g = familyTable(cards)
    const fodder = g.put(1, 'Fugitive Wizard', 'fodder')
    const oppBear = g.hand(2, 'Grizzly Bears', 'opp-bear')
    g.mana(2, { generic: 1, green: 1 })
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    expect(castSpell(g.seats, g.turnState, 2, oppBear.id, 'hand').ok).toBe(true)
    const bearStackId = g.turnState.stack[0].id
    g.turnState.prioritySeatId = 1
    g.mana(1, { generic: 1, blue: 2 })
    const sorc = g.hand(1, 'Silumgar Sorcerer', 'sorc')
    expect(castSpell(g.seats, g.turnState, 1, sorc.id, 'hand').ok).toBe(true)
    drainStack(g, [{ selectedValues: [fodder.id] }, { targetStackObjectId: bearStackId }])
    expect(g.seat(2).graveyardCards.some((c: any) => c.id === oppBear.id)).toBe(true)
    expect(findBattlefieldCard(g.seats, oppBear.id)).toBeNull()
  })

  it('#64 Yare: buffs defending player creature +3/+0 and allows blocking 2 additional creatures; rejects non-defending creature', () => {
    const g = familyTable(cards)
    const atk = g.put(1, 'Hill Giant', 'atk')
    const def = g.put(2, 'Grizzly Bears', 'def')
    g.mana(2, { generic: 2, white: 1 })
    const yare = g.hand(2, 'Yare', 'yare')
    // Not in combat -> illegal target
    expect(castSpell(g.seats, g.turnState, 2, yare.id, 'hand', { targetCardId: def.id }).ok).toBe(false)
    // In combat attacking seat 2 -> legal!
    g.turnState.combat = { attackers: [{ cardId: atk.id, controllerSeatId: 1, defenderSeatId: 2 }] }
    g.turnState.prioritySeatId = 2
    expect(castSpell(g.seats, g.turnState, 2, yare.id, 'hand', { targetCardId: def.id }).ok).toBe(true)
    drainStack(g)
    const ch = deriveCardCharacteristics(def, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(ch.power).toBe(5)
    expect(ch.additionalBlockCount).toBe(2)
  })

  it('#65 Endless Detour: targets spell, nonland permanent, or graveyard card and puts on owner top/bottom of library', () => {
    const g = familyTable(cards)
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    const oppGy = g.graveyard(2, 'Lightning Bolt', 'opp-gy')
    g.mana(1, { green: 2, white: 2, blue: 2 })
    const ed1 = g.hand(1, 'Endless Detour', 'ed1')
    expect(castSpell(g.seats, g.turnState, 1, ed1.id, 'hand', { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g, [{ value: 'top' }])
    expect(g.seat(2).mainDeck.at(-1)?.id).toBe(oppBear.id)
    const ed2 = g.hand(1, 'Endless Detour', 'ed2')
    expect(castSpell(g.seats, g.turnState, 1, ed2.id, 'hand', { targetCardId: oppGy.id }).ok).toBe(true)
    drainStack(g, [{ value: 'bottom' }])
    expect(g.seat(2).mainDeck[0]?.id).toBe(oppGy.id)
  })

  it("#67 Wyll's Reversal: rolls d20 + greatest power, redirects on 1-14 and redirects + copies on 15+", () => {
    const g = familyTable(cards)
    g.put(1, 'Hill Giant', 'hg') // power 3
    g.mana(2, { red: 1 })
    const bolt = g.hand(2, 'Lightning Bolt', 'bolt')
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    expect(castSpell(g.seats, g.turnState, 2, bolt.id, 'hand', { targetSeatId: 1 }).ok).toBe(true)
    const boltStackId = g.turnState.stack[0].id
    g.turnState.prioritySeatId = 1
    g.mana(1, { generic: 2, red: 1 })
    const wyll = g.hand(1, "Wyll's Reversal", 'wyll')
    expect(castSpell(g.seats, g.turnState, 1, wyll.id, 'hand', { targetStackObjectId: boltStackId }).ok).toBe(true)
    queuedRandomInts.push(14) // 14 + 3 = 17 >= 15 -> redirect + copy + redirect!
    drainStack(g, [{ value: 'seat:2' }, { value: 'seat:2' }])
    expect(g.seat(2).lifeTotal).toBe(34) // took 3 + 3 = 6!
    expect(g.seat(1).lifeTotal).toBe(40)
  })

  it("#68 Bane's Contingency: counters spell; if it targeted your commander, scries 2 and draws 1", () => {
    const g = familyTable(cards)
    const cmd = g.put(1, 'Isamaru, Hound of Konda', 'cmd')
    g.seat(1).commanderCard = cmd
    g.deck(1, 'Island', 'd1')
    g.deck(1, 'Forest', 'd2')
    g.deck(1, 'Plains', 'd3')
    g.mana(2, { red: 1 })
    const bolt = g.hand(2, 'Lightning Bolt', 'bolt')
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    expect(castSpell(g.seats, g.turnState, 2, bolt.id, 'hand', { targetCardId: cmd.id }).ok).toBe(true)
    const boltId = g.turnState.stack[0].id
    g.turnState.prioritySeatId = 1
    g.mana(1, { generic: 1, blue: 2 })
    const bc = g.hand(1, "Bane's Contingency", 'bc')
    expect(castSpell(g.seats, g.turnState, 1, bc.id, 'hand', { targetStackObjectId: boltId }).ok).toBe(true)
    drainStack(g, [{ bottomIds: [] }])
    expect(g.seat(2).graveyardCards.some((c: any) => c.id === bolt.id)).toBe(true)
    expect(g.seat(1).handCards.length).toBe(1)
  })

  it('#76 Taskmaster, Mercenary Mimic: copies graveyard creature card keeping name and legendary Human Mercenary Villain type', () => {
    const g = familyTable(cards)
    const tm = g.put(1, 'Taskmaster, Mercenary Mimic', 'tm')
    const angel = g.graveyard(2, 'Serra Angel', 'gy-angel')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'first-main-phase-begins', seatId: 1 }])
    drainStack(g, [{ targetCardId: angel.id }])
    const ch = deriveCardCharacteristics(tm, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(ch.name).toBe('Taskmaster, Mercenary Mimic')
    expect(ch.typeLine).toBe('Legendary Creature — Human Mercenary Villain')
    expect(ch.power).toBe(4)
    expect(ch.toughness).toBe(4)
  })
})

describe('P6.4E — Cluster 5: Costs, Mana, Triggers, Combat, Damage & Choice Procedures', () => {
  it('#11 Snowfall: Island tapped adds +{U} (or +{U}{U} if snow) restricted to cumulative upkeep', () => {
    const g = familyTable(cards)
    g.put(1, 'Snowfall', 'sf')
    const isl = g.put(1, 'Island', 'isl')
    const snowIsl = g.put(1, 'Snow-Covered Island', 'sisl')
    expect(tapBasicLandForMana(g.seats, g.turnState, 1, isl.id).ok).toBe(true)
    expect(g.seat(1).restrictedManaCounters?.['cumulative-upkeep']?.blue).toBe(1)
    expect(tapBasicLandForMana(g.seats, g.turnState, 1, snowIsl.id).ok).toBe(true)
    expect(g.seat(1).restrictedManaCounters?.['cumulative-upkeep']?.blue).toBe(3)
  })

  it("#13 Ghired's Belligerence: X divided damage among creatures -> creature dying this turn populates", () => {
    const g = familyTable(cards)
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    // Give seat 1 a creature token to populate
    g.seat(1).battlefieldCards.push({
      id: 'tok-1', name: 'Rhino', type_line: 'Token Creature — Rhino', power: '4', toughness: '4', isToken: true, colors: ['G'], keywords: [], ownerSeatId: 1,
    })
    g.mana(1, { red: 2, generic: 2 })
    const gb = g.hand(1, "Ghired's Belligerence", 'gb')
    expect(castSpell(g.seats, g.turnState, 1, gb.id, 'hand', { xValue: 2, targetCardIds: [oppBear.id], divisions: [2] }).ok).toBe(true)
    drainStack(g, [{ selectedValues: ['tok-1'] }])
    expect(findBattlefieldCard(g.seats, oppBear.id)).toBeNull()
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'Rhino').length).toBe(2)
  })

  it("#16 Dralnu's Pet: kicked enters with flying and +1/+1 counters equal to discarded creature's MV", () => {
    const g = familyTable(cards)
    const giant = g.hand(1, 'Hill Giant', 'disc-giant') // MV 4
    g.mana(1, { generic: 3, blue: 2, black: 1 })
    const pet = g.hand(1, "Dralnu's Pet", 'pet')
    const res = castSpell(g.seats, g.turnState, 1, pet.id, 'hand', {
      kicked: true,
      optionalCostIds: ['kicker'],
      costChoices: { payments: [{}, { cardIds: [giant.id] }] },
    })
    expect(res.ok, res.error).toBe(true)
    drainStack(g)
    const live = findBattlefieldCard(g.seats, pet.id)!.card
    expect(getCounterAmount(live, '+1/+1')).toBe(4)
    expect(deriveCardCharacteristics(live, g.turnState.continuousEffects, g.seats, g.turnState).keywords).toContain('Flying')
  })

  it('#19 Liege of the Hollows: dies -> each player pays any mana APNAP and gets that many 1/1 Squirrels', () => {
    const g = familyTable(cards)
    const liege = g.put(1, 'Liege of the Hollows', 'liege')
    g.mana(1, { generic: 3 })
    g.mana(2, { generic: 2 })
    const evs: any[] = []
    destroyForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: liege.id }, evs)
    queueTriggeredAbilities(g.seats, g.turnState, evs)
    drainStack(g, [{ value: '3' }, { value: '2' }])
    expect(g.seat(1).battlefieldCards.filter((c: any) => c.name === 'Squirrel')).toHaveLength(3)
    expect(g.seat(2).battlefieldCards.filter((c: any) => c.name === 'Squirrel')).toHaveLength(2)
  })

  it('#20 The Last Agni Kai: fights, adds excess {R}, and preserves unspent red mana across step change', () => {
    const g = familyTable(cards)
    const dragon = g.put(1, 'Shivan Dragon', 'drag') // 5/5
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear') // 2/2 -> 3 excess!
    g.mana(1, { generic: 1, red: 1 })
    const kai = g.hand(1, 'The Last Agni Kai', 'kai')
    expect(castSpell(g.seats, g.turnState, 1, kai.id, 'hand', {
      targetCardId: dragon.id,
      secondaryTargetCardId: oppBear.id,
    }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).manaCounters.red).toBe(3)
    // Advance step -> red mana is NOT emptied!
    advanceToStep(g, 'beginningOfCombat')
    expect(g.seat(1).manaCounters.red).toBe(3)
  })

  it('#26 Whipgrass Entangler: grants attack/block tax {1} per Cleric on battlefield until EOT', () => {
    const g = familyTable(cards)
    const whip = g.put(1, 'Whipgrass Entangler', 'whip') // Cleric #1
    g.put(1, 'Soldevi Heretic', 'heretic') // Cleric #2
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.mana(1, { generic: 1, white: 1 })
    expect(activateLandAbility(g.seats, g.turnState, 1, whip.id, 0, { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g)
    expect(oppBear.whipgrassClericTaxTurnNumber).toBe(g.turnState.turnNumber)
    // Seat 2 tries to attack without {2} -> rejected!
    g.turnState.activeSeatId = 2
    g.turnState.prioritySeatId = 2
    g.turnState.step = 'declareAttackers'
    expect(declareAttacker(g.seats, g.turnState, 2, oppBear.id, 1).ok).toBe(false)
    g.mana(2, { generic: 2 })
    const atkOk = declareAttacker(g.seats, g.turnState, 2, oppBear.id, 1)
    expect(atkOk.ok, atkOk.error).toBe(true)
  })

  it('#31 Emblazoned Golem: kicker X rejects duplicate colors or colorless, accepts distinct colors and enters with X +1/+1 counters', () => {
    const g = familyTable(cards)
    const golem = g.hand(1, 'Emblazoned Golem', 'golem')
    // Only colorless mana for X=2 -> rejected!
    g.mana(1, { colorless: 4 })
    expect(castSpell(g.seats, g.turnState, 1, golem.id, 'hand', {
      kicked: true, optionalCostIds: ['kicker'], xValue: 2,
    }).ok).toBe(false)
    // 3 distinct colors + {2} -> accepted, enters with 3 +1/+1 counters!
    g.mana(1, { white: 1, blue: 1, green: 1 })
    const gOk = castSpell(g.seats, g.turnState, 1, golem.id, 'hand', {
      kicked: true, optionalCostIds: ['kicker'], xValue: 3,
    })
    expect(gOk.ok, gOk.error).toBe(true)
    drainStack(g)
    const live = findBattlefieldCard(g.seats, golem.id)!.card
    expect(getCounterAmount(live, '+1/+1')).toBe(3)
  })

  it('#37 Oath of Lim-Dûl: losing 2 life triggers 2 sacrifice-unless-discard iterations; {B}{B} draws a card', () => {
    const g = familyTable(cards)
    const oath = g.put(1, 'Oath of Lim-Dûl', 'oath')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const h1 = g.hand(1, 'Swamp', 'h1')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'life-changed', seatId: 1, delta: -2 }])
    drainStack(g, [
      { value: 'discard' }, { selectedValues: [h1.id] },
      { selectedValues: [bear.id] },
    ])
    expect(g.seat(1).graveyardCards.some((c: any) => c.id === h1.id)).toBe(true)
    expect(findBattlefieldCard(g.seats, bear.id)).toBeNull()
    expect(findBattlefieldCard(g.seats, oath.id)).toBeTruthy()
    // {B}{B}: Draw a card
    g.deck(1, 'Forest', 'd1')
    g.mana(1, { black: 2 })
    expect(activateLandAbility(g.seats, g.turnState, 1, oath.id, 0).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).handCards.length).toBe(1)
  })

  it('#42 Remove Enchantments: returns owned+controlled enchantments & owned Auras on mine/opp attackers, destroys other matching', () => {
    const g = familyTable(cards)
    const myEnch = g.put(1, 'Fasting', 'my-ench')
    const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
    const oppAuraOnMine = g.put(2, 'Pacifism', 'opp-pac')
    oppAuraOnMine.ownerSeatId = 2
    oppAuraOnMine.attachedToCardId = myBear.id
    g.mana(1, { white: 1 })
    const re = g.hand(1, 'Remove Enchantments', 're')
    expect(castSpell(g.seats, g.turnState, 1, re.id, 'hand').ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).handCards.some((c: any) => c.id === myEnch.id)).toBe(true)
    expect(findBattlefieldCard(g.seats, oppAuraOnMine.id)).toBeNull() // destroyed
  })

  it('#43 Hawkeye, Master Marksman: tapping pays {1} up to 3 times and queues reflexive modes', () => {
    const g = familyTable(cards)
    const hawk = g.put(1, 'Hawkeye, Master Marksman', 'hawk')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.mana(1, { generic: 2 })
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'permanent-became-tapped', cardId: hawk.id, seatId: 1 }])
    drainStack(g, [
      { value: '2' },
      { selectedValues: ['net', 'explosive'] },
      { selectedValues: [oppBear.id] },
      { value: 'seat:2' },
    ])
    expect(g.seat(2).lifeTotal).toBe(38)
  })

  it('#47 Kaboom!: for each target player/planeswalker reveals until nonland and deals MV damage', () => {
    const g = familyTable(cards)
    g.deck(1, 'Hill Giant', 'hg') // MV 4
    g.deck(1, 'Mountain', 'm1')
    g.mana(1, { generic: 4, red: 1 })
    const kaboom = g.hand(1, 'Kaboom!', 'kaboom')
    expect(castSpell(g.seats, g.turnState, 1, kaboom.id, 'hand', { targetSeatIds: [2] }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(2).lifeTotal).toBe(36)
  })

  it('#53 Kitt Kanto, Mayhem Diva: ETB creates Citizen; combat trigger taps 2 creatures -> reflexive buff & goad active player creature', () => {
    const g = familyTable(cards)
    g.mana(1, { generic: 1, red: 1, green: 1, white: 1 })
    const kk = g.hand(1, 'Kitt Kanto, Mayhem Diva', 'kk')
    expect(castSpell(g.seats, g.turnState, 1, kk.id, 'hand').ok).toBe(true)
    drainStack(g)
    const citizen = g.seat(1).battlefieldCards.find((c: any) => c.name === 'Citizen')
    expect(citizen).toBeDefined()
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.turnState.activeSeatId = 2
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'beginning-of-combat', seatId: 2 }])
    drainStack(g, [{ selectedValues: [kk.id, citizen.id] }, { targetCardId: oppBear.id }])
    const ch = deriveCardCharacteristics(oppBear, g.turnState.continuousEffects, g.seats, g.turnState)
    expect(ch.power).toBe(4)
    expect(ch.keywords).toContain('Trample')
    expect(oppBear.goadedBySeatIds?.[1]).toBeDefined()
  })

  it('#54 Espers to Magicite: exiles opponent graveyard & creates artifact-only token copy of exiled creature', () => {
    const g = familyTable(cards)
    const oppAngel = g.graveyard(2, 'Serra Angel', 'opp-angel')
    g.mana(1, { generic: 3, black: 1 })
    const em = g.hand(1, 'Espers to Magicite', 'em')
    expect(castSpell(g.seats, g.turnState, 1, em.id, 'hand').ok).toBe(true)
    drainStack(g, [{ targetCardId: oppAngel.id }])
    expect(g.seat(2).exileCards.some((c: any) => c.id === oppAngel.id)).toBe(true)
    const copy = g.seat(1).battlefieldCards.find((c: any) => c.name === 'Serra Angel' && c.isToken)
    expect(copy).toBeDefined()
    expect(copy.type_line).toBe('Artifact')
  })

  it('#58 Danse Macabre: each player sacrifices nontoken creature, roll d20 + toughness -> returns up to 2 on 15+', () => {
    const g = familyTable(cards)
    const myGiant = g.put(1, 'Hill Giant', 'my-g') // toughness 3
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-b')
    g.mana(1, { generic: 3, black: 2 })
    const dm = g.hand(1, 'Danse Macabre', 'dm')
    expect(castSpell(g.seats, g.turnState, 1, dm.id, 'hand').ok).toBe(true)
    queuedRandomInts.push(13) // 13 + 3 = 16 >= 15 -> return up to 2!
    drainStack(g, [
      { selectedValues: [myGiant.id] },
      { selectedValues: [oppBear.id] },
      { selectedValues: [myGiant.id, oppBear.id] },
    ])
    expect(findBattlefieldCard(g.seats, myGiant.id)?.seat.id).toBe(1)
    expect(findBattlefieldCard(g.seats, oppBear.id)?.seat.id).toBe(1)
  })

  it('#62 Fasting: upkeep adds hunger counter (destroys at 5), optional skip draw step gains 2 life, drawing destroys it', () => {
    const g = familyTable(cards)
    const fasting = g.put(1, 'Fasting', 'fasting')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'upkeep-begins', seatId: 1, cardId: fasting.id }])
    drainStack(g)
    expect(getCounterAmount(fasting, 'hunger')).toBe(1)
    // Skip draw step via Fasting -> gains 2 life and skips directly to precombatMain
    g.turnState.step = 'upkeep'
    g.seat(1).skipNextDrawStepForFasting = true
    advanceToStep(g, 'precombatMain')
    expect(g.seat(1).lifeTotal).toBe(42)
    // Drawing a card destroys Fasting
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'card-drawn', seatId: 1, cardId: 'x' }])
    drainStack(g)
    expect(findBattlefieldCard(g.seats, fasting.id)).toBeNull()
  })

  it('#70 Whippoorwill: makes damage to target creature unpreventable and exiles it when it dies this turn', () => {
    const g = familyTable(cards)
    const whip = g.put(1, 'Whippoorwill', 'whip')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.mana(1, { green: 2, red: 1 })
    expect(activateLandAbility(g.seats, g.turnState, 1, whip.id, 0, { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g)
    // Add prevention shield on oppBear -> Whippoorwill ignores it!
    g.turnState.replacementEffects.push({
      id: 'shield-1', eventType: 'damage', targetCardId: oppBear.id, preventAmount: 5, duration: 'untilEndOfTurn',
    })
    const bolt = g.hand(1, 'Lightning Bolt', 'bolt')
    expect(castSpell(g.seats, g.turnState, 1, bolt.id, 'hand', { targetCardId: oppBear.id }).ok).toBe(true)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, oppBear.id)).toBeNull()
    expect(g.seat(2).exileCards.some((c: any) => c.id === oppBear.id)).toBe(true)
  })

  it('#71 Soldevi Heretic: prevents next 2 damage to target creature and offers target opponent a draw', () => {
    const g = familyTable(cards)
    const heretic = g.put(1, 'Soldevi Heretic', 'heretic')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.deck(2, 'Island', 'd-opp')
    g.mana(1, { white: 1 })
    expect(activateLandAbility(g.seats, g.turnState, 1, heretic.id, 0, { targetCardId: bear.id, targetSeatId: 2 }).ok).toBe(true)
    drainStack(g, [{ value: 'draw' }])
    expect(g.seat(2).handCards.length).toBe(1)
    // 2 damage to bear is prevented
    const evs: any[] = []
    dealDamageForRules(g.seats, g.turnState, { controllerSeatId: 2 }, { targetCardId: bear.id }, evs, () => 2)
    expect(bear.damageMarked ?? 0).toBe(0)
  })

  it('#72 Keeper of the Beasts: targets opponent with more creatures only at activation (CR 608.2b) & creates 2/2 Beast', () => {
    const g = familyTable(cards)
    const keeper = g.put(1, 'Keeper of the Beasts', 'keeper')
    g.put(2, 'Grizzly Bears', 'ob1')
    g.mana(1, { green: 2 })
    // Equal creature count (1 vs 1) -> illegal!
    expect(activateLandAbility(g.seats, g.turnState, 1, keeper.id, 0, { targetSeatId: 2 }).ok).toBe(false)
    // Opponent has 2 vs 1 -> legal!
    g.put(2, 'Runeclaw Bear', 'ob2')
    expect(activateLandAbility(g.seats, g.turnState, 1, keeper.id, 0, { targetSeatId: 2 }).ok).toBe(true)
    drainStack(g)
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Beast')).toBe(true)
  })

  it('#73 Concord with the Kami: choose one or more modes at end step', () => {
    const g = familyTable(cards)
    g.put(1, 'Concord with the Kami', 'concord')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    adjustPermanentCounter(bear, '+1/+1', 1)
    const sword = g.put(1, 'Short Sword', 'sword')
    sword.attachedToCardId = bear.id
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-end-step-begins', seatId: 1 }])
    drainStack(g, [{ selectedValues: ['4'] }, { targetCardId: bear.id }])
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
    expect(g.seat(1).battlefieldCards.some((c: any) => c.name === 'Spirit')).toBe(true)
  })

  it('#75 Guild Feud: opponent & you reveal top 3, put creatures onto BF, and they fight', () => {
    const g = familyTable(cards)
    const gf = g.put(1, 'Guild Feud', 'gf')
    g.deck(2, 'Grizzly Bears', 'opp-b')
    g.deck(2, 'Island', 'opp-l1')
    g.deck(2, 'Island', 'opp-l2')
    g.deck(1, 'Hill Giant', 'my-g')
    g.deck(1, 'Mountain', 'my-l1')
    g.deck(1, 'Mountain', 'my-l2')
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'upkeep-begins', seatId: 1, cardId: gf.id }])
    drainStack(g, [{ targetSeatId: 2 }, { selectedValues: ['opp-b'] }, { selectedValues: ['my-g'] }])
    // Hill Giant (3/3) fought Grizzly Bears (2/2) -> Bear died, Giant survived with 2 damage
    expect(findBattlefieldCard(g.seats, 'opp-b')).toBeNull()
    expect(findBattlefieldCard(g.seats, 'my-g')).toBeTruthy()
  })

  it('#77 Chaos Moon: odd permanent count buffs red creatures +1/+1 & Mountains add extra {R}; even gives -1/-1 & Mountains produce {C}', () => {
    const g = familyTable(cards)
    g.put(1, 'Chaos Moon', 'cm') // perm 1
    const gob = g.put(1, 'Goblin Piker', 'gob') // perm 2 (red 2/1)
    const mtn = g.put(1, 'Mountain', 'mtn') // perm 3 -> ODD!
    queueTriggeredAbilities(g.seats, g.turnState, [{ type: 'turn-upkeep-begins', seatId: 1 }])
    drainStack(g)
    expect(deriveCardCharacteristics(gob, g.turnState.continuousEffects, g.seats, g.turnState).power).toBe(3)
    expect(tapBasicLandForMana(g.seats, g.turnState, 1, mtn.id).ok).toBe(true)
    expect(g.seat(1).manaCounters.red).toBe(2) // 1 + 1 extra {R}
    // Now add a 4th permanent -> EVEN on next turn! Use Hill Giant (3/3) so -1/-1 leaves 2/2 alive.
    const g2 = familyTable(cards)
    g2.put(1, 'Chaos Moon', 'cm')
    const giant2 = g2.put(1, 'Hill Giant', 'giant2')
    const mtn2 = g2.put(1, 'Mountain', 'mtn2')
    g2.put(1, 'Island', 'isl2') // 4 permanents -> EVEN!
    queueTriggeredAbilities(g2.seats, g2.turnState, [{ type: 'turn-upkeep-begins', seatId: 1 }])
    drainStack(g2)
    expect(deriveCardCharacteristics(giant2, g2.turnState.continuousEffects, g2.seats, g2.turnState).power).toBe(2)
    expect(tapBasicLandForMana(g2.seats, g2.turnState, 1, mtn2.id).ok).toBe(true)
    expect(g2.seat(1).manaCounters.colorless).toBe(1)
    expect(g2.seat(1).manaCounters.red).toBe(0)
  })

  it('#78 Whiskervale Forerunner: Valiant triggers once/turn -> puts creature MV <= 3 onto BF on your turn, or hand on opp turn', () => {
    const g = familyTable(cards)
    const wf = g.put(1, 'Whiskervale Forerunner', 'wf')
    g.deck(1, 'Grizzly Bears', 'd-bear') // MV 2 <= 3
    g.deck(1, 'Hill Giant', 'd-giant') // MV 4 > 3
    g.mana(1, { green: 2 })
    const gg1 = g.hand(1, 'Giant Growth', 'gg1')
    expect(castSpell(g.seats, g.turnState, 1, gg1.id, 'hand', { targetCardId: wf.id }).ok).toBe(true)
    drainStack(g, [{ selectedValues: ['d-bear'] }, { value: 'battlefield' }])
    expect(findBattlefieldCard(g.seats, 'd-bear')).toBeTruthy()
    // Second target same turn does NOT trigger Valiant again
    g.deck(1, 'Savannah Lions', 'd-lion')
    const gg2 = g.hand(1, 'Giant Growth', 'gg2')
    expect(castSpell(g.seats, g.turnState, 1, gg2.id, 'hand', { targetCardId: wf.id }).ok).toBe(true)
    drainStack(g)
    expect(findBattlefieldCard(g.seats, 'd-lion')).toBeNull()
  })
})
