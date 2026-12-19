// Shared state, constants, target allocation, noun/player resolution, and
// quantity helpers for the clean-room effect-clause compiler.

import { parseSmallInt } from '../mana.mjs'
import { parseQuantity as parseQuantityExpr } from '../statics.mjs'
import { parseObjectFilter, parseTargetPhrase } from '../filters.mjs'

export const PREDEFINED_TOKENS = Object.freeze({
  treasure: {
    name: 'Treasure',
    typeLine: 'Token Artifact — Treasure',
    colors: [],
    keywords: [],
    oracleText: '{T}, Sacrifice this token: Add one mana of any color.',
  },
  food: {
    name: 'Food',
    typeLine: 'Token Artifact — Food',
    colors: [],
    keywords: [],
    oracleText: '{2}, {T}, Sacrifice this token: You gain 3 life.',
  },
  clue: {
    name: 'Clue',
    typeLine: 'Token Artifact — Clue',
    colors: [],
    keywords: [],
    oracleText: '{2}, Sacrifice this artifact: Draw a card.',
  },
  blood: {
    name: 'Blood',
    typeLine: 'Token Artifact — Blood',
    colors: [],
    keywords: [],
    oracleText: '{1}, {T}, Discard a card, Sacrifice this artifact: Draw a card.',
  },
  map: {
    name: 'Map',
    typeLine: 'Token Artifact — Map',
    colors: [],
    keywords: [],
    oracleText: '{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.',
  },
  powerstone: {
    name: 'Powerstone',
    typeLine: 'Token Artifact — Powerstone',
    colors: [],
    keywords: [],
    oracleText: "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell.",
  },
  eldraziSpawn: {
    name: 'Eldrazi Spawn',
    typeLine: 'Token Creature — Eldrazi Spawn',
    power: 0,
    toughness: 1,
    colors: [],
    keywords: [],
    oracleText: 'Sacrifice this token: Add {C}.',
  },
  eldraziScion: {
    name: 'Eldrazi Scion',
    typeLine: 'Token Creature — Eldrazi Scion',
    power: 1,
    toughness: 1,
    colors: [],
    keywords: [],
    oracleText: 'Sacrifice this creature: Add {C}.',
  },
  lander: {
    name: 'Lander',
    typeLine: 'Token Artifact — Lander',
    colors: [],
    keywords: [],
    oracleText: '{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
  },
})

export const EFFECT_COUNTER_TYPES = Object.freeze({
  '+1/+1': '+1/+1',
  '-1/-1': '-1/-1',
  '−1/−1': '-1/-1',
  charge: 'charge',
  loyalty: 'loyalty',
  oil: 'oil',
  time: 'time',
  stun: 'stun',
  shield: 'shield',
  finality: 'finality',
  flying: 'flying',
  'first strike': 'first strike',
  'double strike': 'double strike',
  deathtouch: 'deathtouch',
  haste: 'haste',
  hexproof: 'hexproof',
  indestructible: 'indestructible',
  lifelink: 'lifelink',
  menace: 'menace',
  reach: 'reach',
  trample: 'trample',
  vigilance: 'vigilance',
})

export const CARD_SLOT_TO_FIELD = Object.freeze({
  targetCard: 'targetCardId',
  secondTargetCard: 'secondTargetCardId',
  thirdTargetCard: 'thirdTargetCardId',
  fourthTargetCard: 'fourthTargetCardId',
  fifthTargetCard: 'fifthTargetCardId',
})

export const SEAT_SLOT_TO_FIELD = Object.freeze({
  targetSeat: 'targetSeatId',
  secondTargetSeat: 'secondTargetSeatId',
  thirdTargetSeat: 'thirdTargetSeatId',
})

export const SELF_NOUN_RE = '(?:this (?:creature|artifact|enchantment|planeswalker|permanent|aura|equipment|spell|card))'

export function createEffectState(ctx) {
  return {
    ctx,
    targets: [],
    slotFields: {},
    bindings: {},
    cardSlotsUsed: 0,
    seatSlotsUsed: 0,
    hasStackTarget: false,
    lastTarget: null, // { kind, ref, multi?, cardSlot?, seatSlot?, field? }
    lastAmountVar: null,
    bindCounter: 0,
  }
}

export function nextBind(state, prefix = 'b') {
  state.bindCounter += 1
  return `${prefix}${state.bindCounter}`
}

export function snapshotState(state) {
  return {
    targetsLen: state.targets.length,
    slotFields: { ...state.slotFields },
    bindings: { ...state.bindings },
    cardSlotsUsed: state.cardSlotsUsed,
    seatSlotsUsed: state.seatSlotsUsed,
    hasStackTarget: state.hasStackTarget,
    lastTarget: state.lastTarget,
    bindCounter: state.bindCounter,
  }
}

export function restoreState(state, snap) {
  state.targets.length = snap.targetsLen
  state.slotFields = snap.slotFields
  state.bindings = snap.bindings
  state.cardSlotsUsed = snap.cardSlotsUsed
  state.seatSlotsUsed = snap.seatSlotsUsed
  state.hasStackTarget = snap.hasStackTarget
  state.lastTarget = snap.lastTarget
  state.bindCounter = snap.bindCounter
}

export function allocateTarget(state, phrase) {
  // Unified slot index matching PAIRED_TARGET_SLOTS in server/declared-targets.mjs:
  // slot 0 = targetCard / targetSeat / targetStackObjectId, slot 1 = secondTargetCard / secondTargetSeat, slot 2 = thirdTargetCard / thirdTargetSeat.
  const slotIndex = state.targets.length

  const parsed = parseTargetPhrase(phrase, { slotIndex, allowXTargets: state.ctx.hasX === true })
  if (!parsed) return null

  if (parsed.kind === 'stack') {
    if (state.hasStackTarget || slotIndex > 0) return null
    state.hasStackTarget = true
    state.targets.push(parsed.decl)
    state.slotFields.targetStackObjectId = 'targetStackObject'
    const ref = { kind: 'stack', stackSlot: 'targetStackObjectId' }
    state.lastTarget = ref
    return ref
  }

  if (parsed.kind === 'anyDamage') {
    state.cardSlotsUsed += 1
    state.seatSlotsUsed += 1
    state.targets.push(parsed.decl)
    state.slotFields[CARD_SLOT_TO_FIELD[parsed.cardSlot]] = parsed.cardSlot
    state.slotFields[SEAT_SLOT_TO_FIELD[parsed.seatSlot]] = parsed.seatSlot
    const ref = {
      kind: 'anyDamage',
      cardField: CARD_SLOT_TO_FIELD[parsed.cardSlot],
      seatField: SEAT_SLOT_TO_FIELD[parsed.seatSlot],
    }
    state.lastTarget = ref
    return ref
  }

  if (parsed.kind === 'seat') {
    state.seatSlotsUsed += 1
    state.targets.push(parsed.decl)
    const field = SEAT_SLOT_TO_FIELD[parsed.seatSlot]
    state.slotFields[field] = parsed.seatSlot
    const ref = { kind: 'seat', field, playerRef: { seat: { slot: field } } }
    state.lastTarget = ref
    return ref
  }

  if (parsed.kind === 'card') {
    if (parsed.xTargets) {
      if (state.cardSlotsUsed > 0) return null
      state.cardSlotsUsed += 1
      state.targets.push(parsed.decl)
      state.slotFields.targetCardIds = 'targetCards'
      state.dropIllegalTargets = true
      const ref = { kind: 'card', multi: false, xTargets: true, counted: true, zone: parsed.zone, isCreature: parsed.isCreature === true, field: 'targetCardIds', objRef: { all: { cardIds: { slot: 'targetCardIds' } } } }
      state.lastTarget = ref
      return ref
    }
    if (parsed.multi) {
      if (state.cardSlotsUsed > 0) return null
      state.cardSlotsUsed += 1
      state.targets.push(parsed.decl)
      // Single counted target ("up to two target creatures", "two target Zombie cards"):
      // the engine runs the targeted instruction once per chosen target using `targetCardId: 'targetCard'`!
      state.slotFields.targetCardId = 'targetCard'
      const ref = { kind: 'card', multi: false, counted: true, zone: parsed.zone, isCreature: parsed.isCreature === true, field: 'targetCardId', objRef: { card: { slot: 'targetCardId' } } }
      state.lastTarget = ref
      return ref
    }
    state.cardSlotsUsed += 1
    state.targets.push(parsed.decl)
    if (parsed.decl.requireControllerSeatId === 'defendingSeatId') {
      state.slotFields.defendingSeatId = 'eventDefenderSeat'
    }
    const field = CARD_SLOT_TO_FIELD[parsed.cardSlot]
    state.slotFields[field] = parsed.cardSlot
    const ref = { kind: 'card', multi: false, zone: parsed.zone, isCreature: parsed.isCreature === true, field, objRef: { card: { slot: field } } }
    state.lastTarget = ref
    return ref
  }

  return null
}

/**
 * Emit steps over a target/object reference, wrapping multi-target card lists in `forEach`.
 */
export function withObjects(state, objDesc, makeSteps) {
  if (objDesc.kind === 'card' && objDesc.multi) {
    const b = nextBind(state, 'tgt')
    return [{
      do: 'forEach',
      cardIds: { slot: 'targetCardIds' },
      bind: b,
      body: makeSteps({ binding: b }),
    }]
  }
  return makeSteps(objDesc.objRef)
}

export function parseQuantity(token, ctx, { allowX = true, state = null } = {}) {
  const s = String(token ?? '').trim()
  if (/^X$/i.test(s) && allowX) {
    if (state?.whereX) return structuredClone(state.whereX)
    if (ctx.hasX) return { stackX: { max: 999 } }
  }
  if (/^(?:this creature's|its) power$/i.test(s) && ctx.isPermanent) {
    return { powerOfSource: { lookup: 'battlefieldOrSnapshot' } }
  }
  if (/^(?:this creature's|its) toughness$/i.test(s) && ctx.isPermanent) {
    return { toughnessOfSource: { lookup: 'battlefieldOrSnapshot' } }
  }
  return parseSmallInt(s, { min: 1, max: 100 })
}

export function parseAmountWithForEach(rawAmount, forEachTail, ctx, state = null) {
  const base = parseQuantity(rawAmount, ctx, { state })
  if (base === null) return null
  if (!forEachTail) return base
  const qty = parseQuantityExpr(forEachTail, { state })
  if (!qty) return null
  if (base === 1) return qty
  if (typeof base === 'number') return { times: [base, qty] }
  return null
}

export function parseWhereXClause(rawExpr, state) {
  const s = rawExpr.trim().replace(/\.$/, '')
  // Target/event object stats: "that creature's power", "its toughness", "that permanent's mana value"
  const statOf = /^(its|that (?:creature|permanent|artifact|enchantment|card)'s)\s+(power|toughness|mana value)$/i.exec(s)
  if (statOf) {
    const stat = statOf[2].toLocaleLowerCase('en')
    let cardRef = null
    if (state.lastTarget?.kind === 'card' && !state.lastTarget.multi && state.lastTarget.field) {
      cardRef = { slot: state.lastTarget.field }
    } else if (state.ctx.defaultPronounEventCard) {
      state.slotFields.eventCardId = 'eventCard'
      cardRef = { slot: 'eventCardId' }
    } else if (state.ctx.isPermanent && /^its$/i.test(statOf[1])) {
      if (stat === 'power') return { powerOfSource: { lookup: 'battlefieldOrSnapshot' } }
      if (stat === 'toughness') return { toughnessOfSource: { lookup: 'battlefieldOrSnapshot' } }
    }
    if (cardRef) {
      if (stat === 'power') return { powerOf: { card: cardRef } }
      if (stat === 'toughness') return { toughnessOf: { card: cardRef } }
      if (stat === 'mana value') return { manaValueOf: cardRef }
    }
  }
  const gen = parseQuantityExpr(s, { state })
  if (gen) return gen
  const greatestP = /^the greatest (power|toughness) among (.+)$/i.exec(s)
  if (greatestP) {
    const f = parseObjectFilter(greatestP[2])
    if (f && Object.keys(f).length > 0) {
      return { aggregate: { op: 'greatest', of: greatestP[1].toLocaleLowerCase('en'), zones: ['battlefield'], where: f } }
    }
  }
  if (/^(?:this creature's|its) power$/i.test(s) && state.ctx.isPermanent) {
    return { powerOfSource: { lookup: 'battlefieldOrSnapshot' } }
  }
  if (/^(?:this creature's|its) toughness$/i.test(s) && state.ctx.isPermanent) {
    return { toughnessOfSource: { lookup: 'battlefieldOrSnapshot' } }
  }
  return null
}

/**
 * Resolve an object noun phrase (self, attached, pronoun "it"/"that creature", target, or "all/each <filter>").
 */
export function resolveObjectNoun(phrase, state) {
  const s = phrase.trim()
  const lower = s.toLocaleLowerCase('en')

  if (state.ctx.isPermanent && new RegExp(`^${SELF_NOUN_RE}$`, 'i').test(lower)) {
    return { kind: 'card', multi: false, objRef: { source: true } }
  }
  if (state.ctx.isPermanent && /^(?:enchanted|equipped) (?:creature|permanent|land|artifact|enchantment)$/i.test(lower)
    && /\b(?:Aura|Equipment)\b/i.test(state.ctx.typeLine)) {
    return { kind: 'card', multi: false, objRef: { attachedToSource: true } }
  }
  if (/^(?:it|that (?:creature|permanent|artifact|enchantment|land|planeswalker|card))$/i.test(lower)) {
    if (state.lastTarget?.kind === 'card') return state.lastTarget
    if (state.ctx.defaultPronounEventTargetCard) {
      state.bindings.evTgt = 'eventTargetCard'
      return { kind: 'card', multi: false, objRef: { binding: 'evTgt' } }
    }
    if (state.ctx.defaultPronounEventCard) {
      state.slotFields.eventCardId = 'eventCard'
      return { kind: 'card', multi: false, objRef: { card: { slot: 'eventCardId' } } }
    }
    if (state.ctx.defaultPronounObject) return { kind: 'card', multi: false, objRef: state.ctx.defaultPronounObject }
    if (state.ctx.isPermanent && !state.lastTarget) return { kind: 'card', multi: false, objRef: { source: true } }
    return null
  }
  if (/^(?:them|those (?:creatures|permanents|artifacts|enchantments|lands))$/i.test(lower)) {
    if (state.lastTarget?.kind === 'card' && (state.lastTarget.multi || state.lastTarget.counted)) return state.lastTarget
    if (state.lastTarget?.kind === 'all') return state.lastTarget
    return null
  }
  if (/^(?:up to (?:one|two|three|four|five|\d+|X) |(?:each of )?(?:two|three|four|five|\d+|X) |another )?target\b/i.test(lower)) {
    const t = allocateTarget(state, s)
    return t && t.kind === 'card' ? t : null
  }

  // "all <filter>" / "each <filter>" / "<filter> you control" / bare plural "<filter>" (e.g. "Attacking creatures", "Creatures")
  const allMatch = /^(?:all|each)\s+(.+)$/i.exec(s)
  if (allMatch) {
    const filter = parseObjectFilter(allMatch[1], { xExpr: state.whereX })
    if (filter) {
      if (filter.controller === 'defending' && state.ctx.defaultDefenderSeat) {
        state.slotFields.targetSeatId = state.ctx.defaultDefenderSeat
        filter.controller = { seat: { slot: 'targetSeatId' } }
      }
      // On spells like "Target creature you control gets +2/+1 and each other creature you control gets +1/+1"
      // (Phalanx Tactics), "each other" excludes the previously targeted card, not the source permanent!
      if (!state.ctx.isPermanent && filter.another === true && state.lastTarget?.kind === 'card' && state.lastTarget.field) {
        const { another: _drop, ...restFilter } = filter
        const excl = { ...restFilter, excludeCard: { slot: state.lastTarget.field } }
        const ref = { kind: 'all', multi: false, objRef: { all: excl } }
        state.lastTarget = ref
        return ref
      }
      const ref = { kind: 'all', multi: false, objRef: { all: filter } }
      state.lastTarget = ref
      return ref
    }
  }
  if (!/^target\b/i.test(s) && !/^(?:a|an|this|that|the|its|their)\b/i.test(s)
    && (/\s+(?:you control|an opponent controls|your opponents control|opponents control)$/i.test(s)
      || /\b(?:creatures|permanents|artifacts|enchantments|lands|planeswalkers|tokens)\b/i.test(s))) {
    const filter = parseObjectFilter(s)
    if (filter && Object.keys(filter).length > 0) {
      const ref = { kind: 'all', multi: false, objRef: { all: filter } }
      state.lastTarget = ref
      return ref
    }
  }
  return null
}

export function resolvePlayerNoun(phrase, state) {
  const lower = phrase.trim().toLocaleLowerCase('en')
  if (lower === 'you') return { kind: 'player', players: 'you', single: true }
  if (lower === 'each opponent') return { kind: 'player', players: 'opponents', single: false }
  if (lower === 'each player') return { kind: 'player', players: 'all', single: false }
  if (lower === 'target player' || lower === 'target opponent') {
    const t = allocateTarget(state, phrase)
    if (!t) return null
    return { kind: 'player', players: t.playerRef, single: true }
  }
  if (lower === 'that player' || lower === 'they') {
    if (state.lastTarget?.kind === 'seat') return { kind: 'player', players: state.lastTarget.playerRef, single: true }
    if (state.ctx.defaultEventPlayer) {
      if (state.ctx.defaultEventPlayer === 'eventTargetSeat' || state.ctx.defaultEventPlayer === 'eventDefenderSeat' || state.ctx.defaultEventPlayer === 'eventSeat') {
        state.slotFields.targetSeatId = state.ctx.defaultEventPlayer
        return { kind: 'player', players: { seat: { slot: 'targetSeatId' } }, single: true }
      }
      state.bindings.eventP = state.ctx.defaultEventPlayer
      return { kind: 'player', players: { binding: 'eventP' }, single: true }
    }
    return null
  }
  if (lower === 'defending player' && state.ctx.defaultDefenderSeat) {
    state.slotFields.targetSeatId = state.ctx.defaultDefenderSeat
    return { kind: 'player', players: { seat: { slot: 'targetSeatId' } }, single: true }
  }
  if (lower === 'enchanted player' && state.ctx.isPermanent && /\bAura\b/i.test(state.ctx.typeLine)) {
    return { kind: 'player', players: 'enchantedPlayer', single: true }
  }
  if (/^(?:its|that creature's|that permanent's|that spell's) controller$/i.test(lower)) {
    if (state.boundTargetController) {
      return { kind: 'player', players: { binding: state.boundTargetController }, single: true }
    }
    if (state.lastTarget?.kind === 'card' && !state.lastTarget.multi && state.lastTarget.field) {
      return { kind: 'player', players: { playerOrController: { card: { slot: state.lastTarget.field } } }, single: true }
    }
  }
  return null
}

/**
 * Split a paragraph into sentences, merging "It can't be regenerated." back onto its preceding Destroy sentence.
 */
export function splitSentences(text) {
  const raw = text.trim().split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean)
  const merged = []
  for (const s of raw) {
    if (/^(?:it|they|that creature|that permanent|a creature destroyed this way) can't be regenerated\.$/i.test(s) && merged.length > 0 && /^destroy\b/i.test(merged.at(-1))) {
      merged[merged.length - 1] = `${merged.at(-1)} It can't be regenerated.`
    } else {
      merged.push(s)
    }
  }
  return merged
}

export function splitOnHaltingOps(program) {
  const chunks = []
  let current = []
  for (const step of program) {
    current.push(step)
    if (step.op === 'inspectLibrary' || step.op === 'searchLibrary') {
      chunks.push(current)
      current = []
    }
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}
