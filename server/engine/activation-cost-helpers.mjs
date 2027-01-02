import { printedManaCost } from './object-characteristics.mjs'
import { resolveObjects } from './refs.mjs'
import { normalizeActivated, activeRuleList } from './card-definition.mjs'
// B11: Cost-reduction, activation-cost, and life-for-color helpers.
// Owned exclusively by B11; wired via localized hooks in rules-stack.mjs and rules-casting.mjs.

import { cardHasRule } from '../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { genericCostChange, manaCostReductions } from './costs.mjs'
import { matchesObject } from './filters.mjs'
import { isUnlockDoorAbility, unlockCostReductionForSeat } from './domains/multiface-and-rooms.mjs'
import { getArtifactTokenActivatedReduction } from './domains/mana-rules.mjs'
import { registerActivationCostChanges, withManaAbility, taxesManaAbilities, reduceManaAbilityCosts } from './mana-ability-helpers.mjs'
import { CONDITION, evaluateCondition, evaluateQuantity } from './quantities.mjs'

const FIRST_ACTIVATION_REDUCTION_SYMBOL = Symbol.for('mtg.b11.firstActivationReduction')
const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']

function isCreatureByCharacteristics(card, characteristics) {
  const head = (characteristics?.typeLine ?? card?.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
  return /\bCreature\b/i.test(head)
}

function getTypeLineParts(card, characteristics) {
  const typeLine = characteristics?.typeLine ?? card?.type_line ?? ''
  const [head = '', subtypes = ''] = typeLine.split(/\s+[—-]\s+/, 2)
  return { head, subtypes }
}

function makeOwnerContext(seats, turnState, ownerSeatId, sourceCardId) {
  return {
    seats,
    turnState,
    events: [],
    bindings: {},
    subject: null,
    stackObject: { controllerSeatId: ownerSeatId, sourceCardId },
  }
}

function getFirstActivationUsedSet(turnState, seatId) {
  const tracker = turnState[FIRST_ACTIVATION_REDUCTION_SYMBOL]
  if (!tracker || tracker.turnNumber !== turnState.turnNumber) return null
  return tracker.used.get(seatId) ?? null
}

export function recordFirstActivationReductions(turnState, usedEntries) {
  if (!Array.isArray(usedEntries) || usedEntries.length === 0) return
  let tracker = turnState[FIRST_ACTIVATION_REDUCTION_SYMBOL]
  if (!tracker || tracker.turnNumber !== turnState.turnNumber) {
    tracker = { turnNumber: turnState.turnNumber, used: new Map() }
    Object.defineProperty(turnState, FIRST_ACTIVATION_REDUCTION_SYMBOL, {
      value: tracker,
      writable: true,
      configurable: true,
      enumerable: true,
    })
  }
  for (const { seatId, sourceCardId } of usedEntries) {
    let set = tracker.used.get(seatId)
    if (!set) {
      set = new Set()
      tracker.used.set(seatId, set)
    }
    set.add(sourceCardId)
  }
}

function anyTargetMatchesFilter(seats, turnState, ownerSeatId, sourceCardId, targetCardIds, filter) {
  if (!Array.isArray(targetCardIds) || targetCardIds.length === 0) return false
  const ctx = makeOwnerContext(seats, turnState, ownerSeatId, sourceCardId)
  return targetCardIds.some((cardId) => {
    const found = findBattlefieldCard(seats, cardId)
    return Boolean(found && matchesObject(ctx, found.card, found.seat, filter))
  })
}

// Applies self-ability `cost.reductions`, static `activationCostIncreases`, and static
// `activationCostReductions` to `manaCost` (mutating `manaCost` in place) in CR 601.2f order:
// increases first, then reductions (respecting `minimumTotalMana`).
export function applyActivationCostChanges({
  seats,
  turnState,
  actorSeatId,
  card,
  sourceZone,
  ability,
  targetCardIds = [],
  isManaAbility = false,
  manaCost,
  getCardRuleDefinition,
}) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  const usedFirstReductions = []
  const additionalParts = []
  const sourceCharacteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
  const { head: sourceHead, subtypes: sourceSubtypes } = getTypeLineParts(card, sourceCharacteristics)

  // 1. Static activation cost increases (CR 602.2b / 601.2f); RV47: mana abilities too with `includesManaAbilities` (the card has no
  // "unless they're mana abilities": Gloom). A caller's own reductions may have left `generic` below 0: the increases use that up first.
  if (seat) {
    for (const owner of seats) {
      for (const permanent of owner.battlefieldCards ?? []) {
        const increases = activeRuleList(seats, turnState, permanent, 'activationCostIncreases', getCardRuleDefinition)
        for (const increase of increases) {
          if (isManaAbility && increase.includesManaAbilities !== true) continue
          if (increase.loyaltyOnly === true && ability?.cost?.loyalty === undefined && ability?.loyaltyCost === undefined) continue
          const appliesScope = increase.scope === 'all'
            || (increase.scope === 'opponents' && owner.id !== actorSeatId)
            || (increase.scope === 'you' && owner.id === actorSeatId)
          if (!appliesScope) continue
          if (increase.duringYourTurn === true && turnState.activeSeatId !== owner.id) continue
          if (increase.sourceFilter !== undefined) {
            // RV47: "white enchantments", "nontoken Rebels" are permanents (109.2), not cards in a hand or graveyard (cycling Cast Out).
            if (sourceZone !== 'battlefield') continue
            const ctx = makeOwnerContext(seats, turnState, owner.id, permanent.id)
            if (!matchesObject(ctx, card, seat, increase.sourceFilter)) continue
          }
          if (increase.targetsFilter !== undefined
            && !anyTargetMatchesFilter(seats, turnState, owner.id, permanent.id, targetCardIds, increase.targetsFilter)) {
            continue
          }
          if (Number.isSafeInteger(increase.generic) && increase.generic > 0) {
            manaCost.generic = Math.min(999, (manaCost.generic ?? 0) + increase.generic)
          }
          if (Array.isArray(increase.additionalParts) && increase.additionalParts.length > 0) {
            additionalParts.push(...increase.additionalParts)
          }
        }
        // "Activated abilities of sources with the chosen name cost {2} more to activate" (Skyseer's Chariot; mana abilities too).
        const chosenNameTax = getCardRuleDefinition(permanent)?.increasesActivatedAbilityCostForChosenName
        if (permanent.chosenCardName === card.name && Number.isSafeInteger(chosenNameTax) && chosenNameTax > 0) {
          manaCost.generic = (manaCost.generic ?? 0) + chosenNameTax
        }
      }
    }
  }
  if (manaCost.generic < 0) manaCost.generic = 0

  // 2. Self-ability `cost.reductions` (generic and colored, via engine/costs.mjs).
  const selfReductions = ability?.cost?.reductions
  if (Array.isArray(selfReductions) && selfReductions.length > 0) {
    const genericDelta = genericCostChange(seats, turnState, actorSeatId, card.id, {
      reductions: selfReductions,
      targetCardIds,
    })
    if (genericDelta < 0) {
      manaCost.generic = Math.max(0, (manaCost.generic ?? 0) + genericDelta)
    }
    const coloredDelta = manaCostReductions(seats, turnState, actorSeatId, card.id, {
      reductions: selfReductions,
      targetCardIds,
    })
    for (const [key, amount] of Object.entries(coloredDelta)) {
      if (amount > 0) manaCost[key] = Math.max(0, (manaCost[key] ?? 0) - amount)
    }
  }

  // 3. Static activation cost reductions; RV46: mana abilities too, except with `notManaAbilities` ("Abilities you activate that
  // aren't mana abilities", Zirda).
  if (seat && isUnlockDoorAbility(ability)) {
    const unlockReduction = unlockCostReductionForSeat(seats, turnState, actorSeatId, getCardRuleDefinition)
    if (unlockReduction > 0) {
      manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - unlockReduction)
    }
  }
  if (seat) {
    const matching = []
    for (const owner of seats) {
      for (const permanent of owner.battlefieldCards ?? []) {
        const reductions = activeRuleList(seats, turnState, permanent, 'activationCostReductions', getCardRuleDefinition)
        for (const reduction of reductions) {
          if (reduction.notManaAbilities === true && isManaAbility) continue
          if (reduction.controllerOnly === true && owner.id !== actorSeatId) continue
          if (reduction.duringYourTurn === true && turnState.activeSeatId !== owner.id) continue
          if (reduction.sourceZone === 'graveyard' && sourceZone !== 'graveyard') continue
          if (reduction.sourceZone !== 'graveyard' && sourceZone !== 'battlefield') {
            // CR 109.2: permanent-type reductions apply only on the battlefield; abilityType 'any' (Zirda) applies from any zone.
            if (reduction.abilityType !== 'any') continue
          }
          if (reduction.abilityType === 'creature' && !isCreatureByCharacteristics(card, sourceCharacteristics)) continue
          if (reduction.abilityType === 'artifact' && !/\bArtifact\b/i.test(sourceHead)) continue
          if (reduction.abilityType === 'land' && !/\bLand\b/i.test(sourceHead)) continue
          if (reduction.subtype && !new RegExp(`\\b${reduction.subtype}\\b`, 'i').test(sourceSubtypes)) continue
          if (reduction.requiresCommander === true) {
            const commander = owner.commanderCard ?? owner.partnerCommanderCard
            if (!commander || !(owner.battlefieldCards ?? []).some((item) => item.id === commander.id)) continue
          }
          if (reduction.targetsSource === true && !targetCardIds.includes(permanent.id)) continue
          if (reduction.sourceFilter !== undefined) {
            if (sourceZone !== 'battlefield') continue
            const holder = seats.find((candidate) => (candidate.battlefieldCards ?? []).some((item) => item.id === card.id))
            if (!holder || !matchesObject(makeOwnerContext(seats, turnState, owner.id, permanent.id), card, holder, reduction.sourceFilter)) continue
          }
          if (reduction.targetsFilter !== undefined
            && !anyTargetMatchesFilter(seats, turnState, owner.id, permanent.id, targetCardIds, reduction.targetsFilter)) {
            continue
          }
          if (reduction.condition !== undefined) {
            const ctx = makeOwnerContext(seats, turnState, owner.id, permanent.id)
            if (evaluateCondition(ctx, reduction.condition) !== true) continue
          }
          if (reduction.firstThisTurn === true) {
            const used = getFirstActivationUsedSet(turnState, owner.id)
            if (used?.has(permanent.id)) continue
          }
          const ctx = makeOwnerContext(seats, turnState, owner.id, permanent.id)
          const amount = (Number.isSafeInteger(reduction.generic) ? reduction.generic : 0)
            + (reduction.genericCount !== undefined ? Math.max(0, Number(evaluateQuantity(ctx, reduction.genericCount)) || 0) : 0)
          if (amount <= 0) continue
          matching.push({
            amount,
            minimumTotalMana: reduction.minimumTotalMana ?? 0,
            firstThisTurn: reduction.firstThisTurn === true,
            ownerId: owner.id,
            sourceCardId: permanent.id,
          })
        }
      }
    }
    if (matching.length > 0) {
      // CR 601.2f: apply reductions with minimumTotalMana > 0 (e.g. Heartstone) before unrestricted reductions (e.g. Tezzeret).
      matching.sort((a, b) => (b.minimumTotalMana ?? 0) - (a.minimumTotalMana ?? 0))
      let currentTotal = Object.values(manaCost).reduce((sum, value) => sum + value, 0)
      for (const item of matching) {
        const maxReducible = Math.max(0, currentTotal - Math.max(0, item.minimumTotalMana ?? 0))
        const applied = Math.min(item.amount, maxReducible, manaCost.generic ?? 0)
        manaCost.generic = Math.max(0, (manaCost.generic ?? 0) - applied)
        currentTotal -= applied
        if (item.firstThisTurn) {
          usedFirstReductions.push({ seatId: item.ownerId, sourceCardId: item.sourceCardId })
        }
      }
    }
  }

  // P6.3F (Mutagen Man, Living Ooze): "Activated abilities of artifact tokens you control cost {1} less to activate."
  if (seat && card?.isToken === true && /\bArtifact\b/i.test(sourceHead)) {
    const tokenRed = getArtifactTokenActivatedReduction(
      seats, turnState, actorSeatId, card,
      (p, flag) => cardHasRule(p, flag, seats, turnState) === true,
    )
    if (tokenRed > 0 && Number.isSafeInteger(manaCost.generic)) {
      manaCost.generic = Math.max(0, manaCost.generic - tokenRed)
    }
  }

  return { usedFirstReductions, additionalParts }
}
registerActivationCostChanges(applyActivationCostChanges)

// Returns a map `{ black: 2, ... }` of colors that `actorSeatId` may pay with life
// instead of colored mana (K'rrik, Son of Yawgmoth).
export function getPayLifeForColorMap(seats, actorSeatId, getCardRuleDefinition) {
  const seat = seats.find((candidate) => candidate.id === actorSeatId)
  if (!seat) return {}
  const map = {}
  for (const permanent of seat.battlefieldCards ?? []) {
    for (const entry of getCardRuleDefinition(permanent)?.payLifeForColors ?? []) {
      if (typeof entry?.color === 'string' && Number.isSafeInteger(entry.life) && entry.life > 0) {
        map[entry.color] = map[entry.color] === undefined ? entry.life : Math.min(map[entry.color], entry.life)
      }
    }
  }
  return map
}

// Counts distinct card types shared between a spell and cards exiled with `sourcePermanent` (Cemetery Prowler).
export function sharedCardTypesWithExiledCount(seats, sourcePermanent, spellCharacteristics) {
  if (!sourcePermanent?.id) return 0
  const spellHead = (spellCharacteristics?.typeLine ?? '').split(/\s+[—-]\s+/, 1)[0]
  const exiledCards = seats.flatMap((seat) => (seat.exileCards ?? []).filter((card) => card.exiledWithCardId === sourcePermanent.id))
  if (exiledCards.length === 0) return 0
  let count = 0
  for (const type of CARD_TYPES) {
    const pattern = new RegExp(`\\b${type}\\b`, 'i')
    if (pattern.test(spellHead) && exiledCards.some((card) => pattern.test((card.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]))) {
      count += 1
    }
  }
  return count
}

// Reduces `manaCost[color]` by up to `count`, and reduces `manaCost.generic` by any remaining amount (Eluge).
export function applyColoredOrGenericReduction(manaCost, color, count) {
  if (!Number.isSafeInteger(count) || count <= 0) return
  const colorAvailable = manaCost[color] ?? 0
  const usedForColor = Math.min(colorAvailable, count)
  if (usedForColor > 0) manaCost[color] = colorAvailable - usedForColor
  const remainder = count - usedForColor
  // RV47: below 0 until the increases are added (601.2f, rules-casting).
  if (remainder > 0) manaCost.generic = (manaCost.generic ?? 0) - remainder
}

// --- Merged from taxed-mana-abilities.mjs ---
// RV47: the activated mana abilities a client lists (granted ones: Cryptolith Rite) while a permanent raises their cost (Gloom): each with
// the cost it has now, and `unpayable` when its controller's mana pool can't pay that: the client doesn't offer those. Every ability keeps
// its index, which the activation request names.
export function withTaxedManaAbilityCosts(card, abilities, seats, turnState, getCardRuleDefinition, canPay) {
  if (!turnState || !abilities.length || !taxesManaAbilities(seats, getCardRuleDefinition)) return abilities
  const controller = seats.find((seat) => (seat.battlefieldCards ?? []).some((permanent) => permanent.id === card.id))
  if (!controller) return abilities
  return abilities.map((listed) => {
    const ability = withManaAbility(normalizeActivated(listed))
    if (ability?.mana?.ability !== true) return listed
    const manaCost = { ...ability.cost.mana }
    applyActivationCostChanges({ seats, turnState, actorSeatId: controller.id, card, sourceZone: 'battlefield', ability,
      isManaAbility: true, manaCost, getCardRuleDefinition })
    return { ...listed, manaCost: { generic: 0, ...manaCost }, ...(canPay(controller, manaCost) ? {} : { unpayable: true }) }
  })
}

// --- Merged from upkeep-costs.mjs ---
// B16 (round 42): upkeep payments. `payCost` with `manaCostOf` (an object set): "sacrifice this permanent unless you pay its mana
// cost" (Disruption Aura, Essence Leak): the mana cost of the first object, as printed ({X} is 0; 107.3f no X chosen), with its hybrid
// symbols as hybrid choices and its snow symbols as {S}. A permanent with no mana cost (a land, most tokens) has an unpayable
// cost (RV42: 118.6); a printed {0} can be paid. Phyrexian and {2/C} symbols are choices too ('life2', 'generic2'; manaPaymentWays).
const PRINTED_MANA_COLORS = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

export function parsePrintedManaCost(text) {
  if (typeof text !== 'string' || text.trim() === '') return null
  const symbols = text.match(/\{([^}]+)\}/g)
  if (!symbols || symbols.join('') !== text.replace(/\s+/g, '')) return null
  const mana = {}
  const add = (key, amount = 1) => { mana[key] = (mana[key] ?? 0) + amount }
  for (const symbol of symbols) {
    const value = symbol.slice(1, -1)
    if (/^\d+$/.test(value)) { if (Number(value) > 0) add('generic', Number(value)) } else if (value === 'X') continue
    else if (PRINTED_MANA_COLORS[value]) add(PRINTED_MANA_COLORS[value])
    else if (value === 'S') add('snow')
    else if (/^[WUBRGC]\/[WUBRGC]$/.test(value)) mana.hybrid = [...(mana.hybrid ?? []), [PRINTED_MANA_COLORS[value[0]], PRINTED_MANA_COLORS[value[2]]]]
    else if (/^2\/[WUBRGC]$/.test(value)) mana.hybrid = [...(mana.hybrid ?? []), [PRINTED_MANA_COLORS[value[2]], 'generic2']]
    else if (/^[WUBRGC]\/P$/.test(value)) mana.hybrid = [...(mana.hybrid ?? []), [PRINTED_MANA_COLORS[value[0]], 'life2']]
    else if (/^[WUBRG]\/[WUBRG]\/P$/.test(value)) mana.hybrid = [...(mana.hybrid ?? []), [PRINTED_MANA_COLORS[value[0]], PRINTED_MANA_COLORS[value[2]], 'life2']]
    else return null
  }
  return mana
}

// The mana cost of the first object of the set, or null when it has none (a face-down permanent too) or it can't be read.
export function manaCostOfObjects(ctx, objects) {
  const [entry] = resolveObjects(ctx, objects)
  if (!entry) return null
  return parsePrintedManaCost(printedManaCost(entry.card))
}

// --- Activation restrictions (A1 / O4A / B4) ---
const MAX_PER_TURN = 20
const TURN_STEPS = [
  'untap', 'upkeep', 'draw', 'precombatMain', 'beginningOfCombat', 'declareAttackers',
  'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat', 'postcombatMain', 'endStep', 'cleanup',
]

export function activationRestrictionError(restriction, path = 'restriction') {
  if (!restriction || typeof restriction !== 'object' || Array.isArray(restriction)) return `${path} must be an object.`
  const keys = Object.keys(restriction)
  if (!keys.length || keys.some((key) => !['condition', 'steps', 'firstCombat', 'perTurn', 'once', 'count'].includes(key))) {
    return `${path} has unknown or no fields.`
  }
  if (restriction.condition !== undefined) {
    const error = CONDITION.check(restriction.condition, `${path}.condition`)
    if (error) return error
  }
  if (restriction.steps !== undefined && !(Array.isArray(restriction.steps) && restriction.steps.length > 0
    && restriction.steps.length <= TURN_STEPS.length && new Set(restriction.steps).size === restriction.steps.length
    && restriction.steps.every((step) => TURN_STEPS.includes(step)))) return `${path}.steps must list distinct turn steps.`
  if (restriction.firstCombat !== undefined && restriction.firstCombat !== true) return `${path}.firstCombat must be true.`
  if (restriction.perTurn !== undefined && !(Number.isSafeInteger(restriction.perTurn)
    && restriction.perTurn >= 1 && restriction.perTurn <= MAX_PER_TURN)) return `${path}.perTurn must be 1-${MAX_PER_TURN}.`
  if (restriction.once !== undefined && restriction.once !== true) return `${path}.once must be true.`
  if (restriction.count !== undefined && restriction.count !== true) return `${path}.count must be true.`
  return null
}

function activationsThisTurn(card, abilityIndex, turnState) {
  const record = card.activationCountsByIndex?.[abilityIndex]
  return record?.turnNumber === turnState.turnNumber ? record.count : 0
}

export function activationRestrictionFailure(seats, turnState, seatId, card, abilityIndex, restriction) {
  if (!restriction) return null
  if (restriction.steps && !restriction.steps.includes(turnState.step)) {
    return 'That ability can\'t be activated during this step.'
  }
  if (restriction.firstCombat && (turnState.combatPhaseNumber ?? 0) > 1) {
    return 'That ability can only be activated before the first combat.'
  }
  if (restriction.perTurn !== undefined && activationsThisTurn(card, abilityIndex, turnState) >= restriction.perTurn) {
    return `That ability can be activated only ${restriction.perTurn} times each turn.`
  }
  if (restriction.once === true && (card.activationCountsByIndex?.[abilityIndex]?.total ?? 0) >= 1) {
    return 'That ability can be activated only once.'
  }
  if (restriction.condition !== undefined && evaluateCondition({ seats, turnState, events: [], bindings: {}, subject: null,
    stackObject: { controllerSeatId: seatId, sourceCardId: card.id } }, restriction.condition) !== true) {
    return 'That ability\'s activation condition isn\'t met.'
  }
  return null
}

export function recordRestrictedActivation(card, abilityIndex, turnState, restriction) {
  if (restriction?.perTurn === undefined && restriction?.once !== true && restriction?.count !== true) return
  card.activationCountsByIndex ??= {}
  card.activationCountsByIndex[abilityIndex] = { turnNumber: turnState.turnNumber,
    count: activationsThisTurn(card, abilityIndex, turnState) + 1,
    total: (card.activationCountsByIndex[abilityIndex]?.total ?? 0) + 1 }
}
