// Comprehensive Rules domain effect operations: mana-and-costs.

import { getCardLandRulesDefinitions } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { tapBasicLandForMana } from '../../../rules-mana.mjs'
import { addManaForRules } from '../../../rules-mana/rules-mana-production.mjs'
import { getRuntimeArray } from '../../../rules-state.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import {
  getControlledLandsProducibleManaTypes,
  getLandProducibleManaTypes,
  getUnspentManaLossColor,
  snapshotManaPayment,
} from '../../domains/mana-rules.mjs'
import { recordTemporaryTapManaAddition } from '../../domains/multiface-and-rooms.mjs'
import { markCarpetManaAddedThisTurn } from '../../domains/turn-event-tracking.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { boolean, literal, optional, string } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import { COLOR_NAME_OPTIONS, getSourceExits, MANA_COLORS } from './op-context-helpers.mjs'

const COLOR_LETTER_TO_MANA = Object.freeze({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' })

function colorsLandCouldProduce(card) {
  const colors = new Set()
  const tl = String(card?.type_line ?? '')
  if (/\bPlains\b/i.test(tl)) colors.add('white')
  if (/\bIsland\b/i.test(tl)) colors.add('blue')
  if (/\bSwamp\b/i.test(tl)) colors.add('black')
  if (/\bMountain\b/i.test(tl)) colors.add('red')
  if (/\bForest\b/i.test(tl)) colors.add('green')
  const defs = getCardLandRulesDefinitions(card) ?? []
  for (const def of defs) {
    for (const prod of def?.manaProductions ?? []) {
      if (prod?.anyColor === true) {
        for (const c of ['white', 'blue', 'black', 'red', 'green']) colors.add(c)
      }
      for (const sym of prod?.produces ?? []) {
        const mapped = LAND_PRODUCE_MAP[sym]
        if (mapped) colors.add(mapped)
      }
    }
  }
  const oracle = String(card?.oracle_text ?? '')
  if (/add one mana of any color/i.test(oracle)) {
    for (const c of ['white', 'blue', 'black', 'red', 'green']) colors.add(c)
  }
  for (const m of oracle.matchAll(/Add\s+((?:\{[WUBRGC]\}(?:\s+or\s+)?)+)/gi)) {
    for (const sym of m[1].matchAll(/\{([WUBRGC])\}/gi)) {
      const mapped = LAND_PRODUCE_MAP[sym[1].toUpperCase()]
      if (mapped) colors.add(mapped)
    }
  }
  return [...colors]
}

// ---------------------------------------------------------------------------
// 19. addManaFromSacrificedLand (Squandered Resources)
// ---------------------------------------------------------------------------
const LAND_PRODUCE_MAP = {
  W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless',
  white: 'white', blue: 'blue', black: 'black', red: 'red', green: 'green', colorless: 'colorless',
}

const MANA_LABELS = Object.freeze({
  white: '{W} (White)',
  blue: '{U} (Blue)',
  black: '{B} (Black)',
  red: '{R} (Red)',
  green: '{G} (Green)',
  colorless: '{C} (Colorless)',
})

// ---------------------------------------------------------------------------
// 48. Waste Management (#10): Exile up to 2 target cards from a single graveyard
//     (or target player's graveyard if kicked); create 2/2 black Rogue per creature exiled.
// ---------------------------------------------------------------------------
export const ROGUE_2_2_B = {
  name: 'Rogue',
  typeLine: 'Token Creature — Rogue',
  power: 2,
  toughness: 2,
  colors: ['B'],
  keywords: [],
}

// ---------------------------------------------------------------------------
// 10. addManaEqualToManaCost (Elemental Resonance)
// ---------------------------------------------------------------------------
const SYMBOL_TO_COLOR = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }

export const addIceCauldronNotedMana = defineOp({
  op: 'addIceCauldronNotedMana',
  fields: {},
  execute(ctx) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card ?? ctx.stackObject.cardSnapshot
    if (!seat || !source || !source.iceCauldronNotedMana) return undefined
    const targetCardId = source.iceCauldronLastExiledCardId
    const restriction = typeof targetCardId === 'string' && targetCardId ? `linkedCard:${targetCardId}` : 'unspendable'
    for (const [color, amount] of Object.entries(source.iceCauldronNotedMana)) {
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      const err = addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        type: 'addMana',
        seatId: seat.id,
        color,
        spellRestriction: restriction,
      }, ctx.events, () => amount)
      if (err) return err
    }
    return undefined
  },
  describe: () => 'add last noted mana spendable only on the last exiled card',
})

export const addManaEqualToManaCost = defineOp({
  op: 'addManaEqualToManaCost',
  decides: true,
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    controller.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

    let pendingHybrids = resume.state?.pendingHybrids
    let idx = resume.state?.idx ?? 0

    if (!pendingHybrids) {
      const [target] = resolveObjects(ctx, step.objects)
      if (!target) return undefined
      const manaCost = String(target.card.mana_cost ?? '')
      pendingHybrids = []
      for (const match of manaCost.matchAll(/\{([^}]+)\}/g)) {
        const sym = match[1].toUpperCase()
        if (sym === 'X' || sym === 'Y' || sym === 'Z') continue
        if (/^\d+$/.test(sym)) {
          controller.manaCounters.colorless += Number(sym)
          continue
        }
        if (SYMBOL_TO_COLOR[sym]) {
          controller.manaCounters[SYMBOL_TO_COLOR[sym]] += 1
          continue
        }
        const parts = sym.split('/').filter((p) => p !== 'P')
        const colorOpts = parts.map((p) => (SYMBOL_TO_COLOR[p] ? SYMBOL_TO_COLOR[p] : (/^\d+$/.test(p) ? `generic:${p}` : null))).filter(Boolean)
        if (colorOpts.length === 1) {
          if (colorOpts[0].startsWith('generic:')) controller.manaCounters.colorless += Number(colorOpts[0].slice(8))
          else controller.manaCounters[colorOpts[0]] += 1
        } else if (colorOpts.length > 1) {
          pendingHybrids.push(colorOpts)
        }
      }
    } else if (resume.answer?.value) {
      const chosen = resume.answer.value
      if (chosen.startsWith('generic:')) controller.manaCounters.colorless += Number(chosen.slice(8))
      else if (Object.hasOwn(controller.manaCounters, chosen)) controller.manaCounters[chosen] += 1
      idx += 1
    }

    if (idx < pendingHybrids.length) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Choose a color of mana to add for this hybrid symbol.',
          options: pendingHybrids[idx].map((c) => ({ value: c, label: c })),
        },
        state: { pendingHybrids, idx },
      }
    }
    return undefined
  },
  describe: () => "add mana equal to a permanent's mana cost",
})

// ---------------------------------------------------------------------------
// 2. Add mana of producible land types or source colors (#59 Incubation Druid, #60 Katilda, #85 Benthic Explorers)
// ---------------------------------------------------------------------------
export const addManaFromDynamicTypes = defineOp({
  op: 'addManaFromDynamicTypes',
  decides: true,
  fields: {
    source: literal('controlledLands', 'paidCostLand', 'sourceColors'),
    amount: optional(QUANTITY),
    spellRestriction: optional(string({ maxLength: 80 })),
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const amount = step.amount === undefined ? 1 : Math.max(0, Math.min(99, evaluateQuantity(ctx, step.amount)))
    if (amount <= 0) return undefined

    let types = []
    if (step.source === 'controlledLands') {
      types = getControlledLandsProducibleManaTypes(seat, ctx.seats, ctx.turnState, deriveCardCharacteristics)
    } else if (step.source === 'paidCostLand') {
      const paidEntry = (ctx.stackObject.paidCosts ?? []).find((p) => p?.kind === 'untapTapped' && Array.isArray(p.cards) && p.cards.length > 0)
      const landSnap = paidEntry?.cards?.[0]
      const landFound = landSnap ? findBattlefieldCard(ctx.seats, landSnap.id) : null
      const landCard = landFound?.card ?? landSnap
      if (landCard) {
        const ch = deriveCardCharacteristics(landCard, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        types = getLandProducibleManaTypes(landCard, ch.typeLine, ch.rulesTextAbilitiesRemoved === true)
      }
    } else if (step.source === 'sourceColors') {
      const src = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card ?? ctx.stackObject.cardSnapshot
      if (src) {
        const ch = deriveCardCharacteristics(src, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        types = [...new Set((ch.colors ?? []).map((c) => COLOR_LETTER_TO_MANA[String(c).toUpperCase()]).filter(Boolean))]
      }
    }
    if (types.length === 0) return undefined

    let chosen = null
    if (resume.state) {
      chosen = types.includes(resume.answer?.value) ? resume.answer.value : types[0]
    } else if (types.length === 1) {
      chosen = types[0]
    } else {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seat.id,
          prompt: `Choose a type of mana to add (${amount}).`,
          options: types.map((t) => ({ value: t, label: MANA_LABELS[t] ?? t })),
        },
        state: { dynamicManaChoice: true },
      }
    }
    const spec = {
      type: 'addMana',
      seatId: seat.id,
      color: chosen,
      ...(step.spellRestriction ? { spellRestriction: step.spellRestriction } : {}),
    }
    const error = addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events, () => amount)
    return error ?? undefined
  },
  describe: () => 'add mana of a dynamic type',
})

export const addManaFromSacrificedLand = defineOp({
  op: 'addManaFromSacrificedLand',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    controller.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

    if (resume.answer?.value) {
      if (Object.hasOwn(controller.manaCounters, resume.answer.value)) {
        controller.manaCounters[resume.answer.value] += 1
      }
      return undefined
    }
    const sacEntry = (ctx.stackObject?.paidCosts ?? []).find((e) => e?.kind === 'sacrifice' && e.cards?.length)
    const sacCard = sacEntry?.cards?.[0]
    if (!sacCard) return undefined
    const produced = colorsLandCouldProduce(sacCard)
    if (produced.length === 0) return undefined
    if (produced.length === 1) {
      controller.manaCounters[produced[0]] += 1
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Choose one type of mana the sacrificed land could produce.',
        options: produced.map((c) => ({ value: c, label: c })),
      },
      state: {},
    }
  },
  describe: () => 'add one mana of any type the sacrificed land could produce',
})

// ---------------------------------------------------------------------------
// 13. addPlayerManaRule (False Dawn)
// ---------------------------------------------------------------------------
export const addPlayerManaRule = defineOp({
  op: 'addPlayerManaRule',
  fields: {
    kind: literal('coloredManaToWhite', 'spendWhiteAsAnyColor'),
    player: optional(PLAYER_REF),
  },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return undefined
    addPlayerEffect(ctx.turnState, {
      kind: step.kind,
      seatId: seat.id,
      controllerSeatId: ctx.stackObject.controllerSeatId,
      duration: 'untilEndOfTurn',
      sourceCardId: ctx.stackObject.sourceCardId,
    })
    if (step.kind === 'spendWhiteAsAnyColor') {
      seat.spendWhiteAsAnyColorTurnNumber = ctx.turnState.turnNumber
    }
    return undefined
  },
  describe: () => 'add a turn-scoped mana rule player effect',
})

// ============================================================================
// 3. Forced land mana activation and drain (#27 Drain Power, #28 Pygmy Hippo)
// ============================================================================
export const forceActivateLandManaAndDrain = defineOp({
  op: 'forceActivateLandManaAndDrain',
  fields: {
    targetPlayer: PLAYER_REF,
    addToController: optional(boolean()),
    bindLostTotal: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const targetSeat = resolvePlayer(ctx, step.targetPlayer)
    const controllerSeat = resolvePlayer(ctx, 'you')
    if (step.bindLostTotal) ctx.bindings[step.bindLostTotal] = { value: 0 }
    if (!targetSeat || !controllerSeat) return undefined
    // 1. Target player activates a mana ability of each untapped land they control
    const lands = [...(targetSeat.battlefieldCards ?? [])]
    const savedPriority = ctx.turnState.prioritySeatId
    ctx.turnState.prioritySeatId = targetSeat.id
    try {
      for (const card of lands) {
        if (card.rotation === 90) continue
        const ch = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!/\bLand\b/i.test(ch.typeLine ?? card.type_line ?? '')) continue
        // Try activating a mana ability of this land via canonical tapBasicLandForMana
        const res = tapBasicLandForMana(ctx.seats, ctx.turnState, targetSeat.id, card.id)
        if (res?.ok && Array.isArray(res.events)) ctx.events.push(...res.events)
      }
    } finally {
      ctx.turnState.prioritySeatId = savedPriority
    }
    // 2. Target player loses all unspent mana (respecting replacement effects like Kruphix/Ozai/Omnath)
    const convertedTo = getUnspentManaLossColor(targetSeat)
    targetSeat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    let totalLost = 0
    const lostByColor = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    if (convertedTo) {
      // If unspent mana loss is replaced by converting to a color, no mana is lost!
      let converted = 0
      for (const c of MANA_COLORS) {
        if (c === convertedTo) continue
        const amt = Math.max(0, targetSeat.manaCounters[c] ?? 0)
        converted += amt
        targetSeat.manaCounters[c] = 0
      }
      targetSeat.manaCounters[convertedTo] = (targetSeat.manaCounters[convertedTo] ?? 0) + converted
    } else {
      for (const c of MANA_COLORS) {
        const amt = Math.max(0, Number.isSafeInteger(targetSeat.manaCounters[c]) ? targetSeat.manaCounters[c] : 0)
        if (amt > 0) {
          lostByColor[c] += amt
          totalLost += amt
          targetSeat.manaCounters[c] = 0
        }
      }
      // Also empty restricted mana pools
      for (const restriction of Object.keys(targetSeat.restrictedManaCounters ?? {})) {
        const pool = targetSeat.restrictedManaCounters[restriction]
        if (!pool) continue
        for (const c of MANA_COLORS) {
          const amt = Math.max(0, Number.isSafeInteger(pool[c]) ? pool[c] : 0)
          if (amt > 0) {
            lostByColor[c] += amt
            totalLost += amt
            pool[c] = 0
          }
        }
      }
      targetSeat.snowManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      targetSeat.endOfTurnManaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      targetSeat.firebendingManaCounters = { red: 0 }
      targetSeat.landManaProvenance = []
    }
    if (step.bindLostTotal) ctx.bindings[step.bindLostTotal] = { value: totalLost }
    if (step.addToController === true && totalLost > 0) {
      controllerSeat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      for (const c of MANA_COLORS) {
        if (lostByColor[c] > 0) controllerSeat.manaCounters[c] = (controllerSeat.manaCounters[c] ?? 0) + lostByColor[c]
      }
    }
    return undefined
  },
  describe: () => 'force target player to activate land mana abilities and lose all unspent mana',
})

// ---------------------------------------------------------------------------
// 3. Ice Cauldron (#67): note activation mana & last exiled card, and add noted mana
// ---------------------------------------------------------------------------
export const noteIceCauldronMana = defineOp({
  op: 'noteIceCauldronMana',
  fields: {
    exiledFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!source) return undefined
    const bound = step.exiledFrom ? [ctx.bindings[step.exiledFrom]].flat().filter(Boolean) : []
    source.iceCauldronNotedMana = snapshotManaPayment(ctx.stackObject.activationManaPaid)
    source.iceCauldronLastExiledCardId = bound[0]?.cardId ?? null
    return undefined
  },
  describe: () => 'note activation mana and exiled card on source',
})

// ---------------------------------------------------------------------------
// 26. Bubbling Muck (#85): Until end of turn, whenever ANY player taps a Swamp for mana, add {B}.
// ---------------------------------------------------------------------------
const p64aBubblingMuck = defineOp({
  op: 'p64aBubblingMuck',
  fields: {},
  execute(ctx) {
    // seatId: null means any player (supported by temporaryTapManaAdditions).
    recordTemporaryTapManaAddition(ctx.turnState, null, { subtype: 'Swamp' }, { color: 'black', amount: 1 })
    return undefined
  },
})

// ---------------------------------------------------------------------------
// 21. Carpet of Flowers (#60): May add X mana of any one color (X = Islands target opponent controls); mark added only if > 0.
// ---------------------------------------------------------------------------
const p64aCarpetOfFlowersMana = defineOp({
  op: 'p64aCarpetOfFlowersMana',
  decides: true,
  fields: {
    opponentSeat: PLAYER_REF,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (resume?.state) {
      const state = resume.state
      const color = resume.answer?.value ?? resume.answer?.selectedValues?.[0] ?? 'decline'
      if (color === 'decline' || !['white', 'blue', 'black', 'red', 'green'].includes(color)) return undefined
      if (state.amount <= 0) return undefined
      controller.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      controller.manaCounters[color] = (controller.manaCounters[color] ?? 0) + state.amount
      markCarpetManaAddedThisTurn(ctx.turnState, ctx.stackObject.sourceCardId, getSourceExits(ctx))
      ctx.events.push({ type: 'mana-produced', seatId: controller.id, sourceCardId: ctx.stackObject.sourceCardId, color, amount: state.amount })
      return undefined
    }
    const opp = resolvePlayer(ctx, step.opponentSeat)
    if (!opp) return undefined
    let islands = 0
    for (const perm of opp.battlefieldCards ?? []) {
      const chars = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      if (/\bIsland\b/i.test(String(chars?.typeLine ?? perm.type_line ?? ''))) islands += 1
    }
    if (islands <= 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: `Carpet of Flowers: Add ${islands} mana of any one color?`,
        options: [
          { value: 'white', label: `Add ${islands} {W}` },
          { value: 'blue', label: `Add ${islands} {U}` },
          { value: 'black', label: `Add ${islands} {B}` },
          { value: 'red', label: `Add ${islands} {R}` },
          { value: 'green', label: `Add ${islands} {G}` },
          { value: 'decline', label: 'Decline' },
        ],
      },
      state: { amount: islands },
    }
  },
})

// ============================================================================
// #3 Bigger on the Inside:
//    Target player adds two mana of any one color. The next spell they cast this
//    turn has cascade.
// ============================================================================
const p65eBiggerOnTheInsideEffect = defineOp({
  op: 'p65eBiggerOnTheInsideEffect',
  decides: true,
  fields: { player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const targetSeat = resolvePlayer(ctx, step.player)
    if (!targetSeat || targetSeat.isEliminated) return undefined
    if (resume?.state) {
      const color = typeof resume.answer?.value === 'string' ? resume.answer.value : 'green'
      const validColor = ['white', 'blue', 'black', 'red', 'green'].includes(color) ? color : 'green'
      addManaForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
        targetSeatId: targetSeat.id,
        mana: { [validColor]: 2 },
      }, ctx.events, () => 2)
      getRuntimeArray(ctx.turnState, 'nextSpellCascadePermissions').push({
        controllerSeatId: targetSeat.id,
        spellType: null,
        grantedAtTurnNumber: ctx.turnState.turnNumber,
      })
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: targetSeat.id,
        prompt: 'Choose a color to add two mana of that color (and give your next spell this turn cascade).',
        options: COLOR_NAME_OPTIONS,
      },
      state: { targetSeatId: targetSeat.id },
    }
  },
  describe: () => 'target player adds two mana of one color and next spell has cascade',
})

export const MANA_PRODUCTION_AND_RULES_OPS = [
  addIceCauldronNotedMana,
  addManaEqualToManaCost,
  addManaFromDynamicTypes,
  addManaFromSacrificedLand,
  addPlayerManaRule,
  forceActivateLandManaAndDrain,
  noteIceCauldronMana,
  p64aBubblingMuck,
  p64aCarpetOfFlowersMana,
  p65eBiggerOnTheInsideEffect,
]
