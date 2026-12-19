// Entry facts, entry counters, player statics (PS1), and standalone replacement effects.

import { parseSmallInt } from '../mana.mjs'
import { parseObjectFilter } from '../filters.mjs'
import { getCounterProperty } from '../../../rules-state/rules-counters.mjs'

export const SELF_NOUN = '(?:this (?:creature|artifact|enchantment|planeswalker|permanent|spell))'

export const COUNTER_TYPES = Object.freeze({
  '+1/+1': '+1/+1',
  '-1/-1': '-1/-1',
  '−1/−1': '-1/-1',
  charge: 'charge',
  loyalty: 'loyalty',
  lore: 'lore',
  oil: 'oil',
  time: 'time',
  age: 'age',
  fade: 'fade',
  spore: 'spore',
  storage: 'storage',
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

/**
 * Parse PS1 player statics, opponent tapped-entry statics, and standalone replacement effects.
 */
export function tryParsePlayerStaticsAndReplacements(strippedStatic, ctx) {
  // --- Player statics (PS1) ---
  if (/^you may look at the top card of your library any time\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { lookAtTopOfLibrary: true } })
    return true
  }
  if (/^play with the top card of your library revealed\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { revealTopOfLibrary: true } })
    return true
  }
  if (/^each player can't cast more than one spell each turn\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'all', playerEffect: { spellsEachTurnLimit: 1 } })
    return true
  }
  if (/^your opponents can't cast spells during your turn\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'opponents', condition: { fact: 'yourTurn' }, playerEffect: { cantCast: {} } })
    return true
  }
  if (/^you have shroud\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { shroud: true } })
    return true
  }
  if (/^you have hexproof\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { hexproof: true } })
    return true
  }
  if (/^you may play lands from your graveyard\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { playLandsFromGraveyard: true } })
    return true
  }
  const castFlash = /^you may cast (?:(sorcery|creature|artifact|enchantment|historic) )?spells as though they had flash\.$/i.exec(strippedStatic)
  if (castFlash) {
    const k = castFlash[1]?.toLocaleLowerCase('en')
    const filter = !k ? {}
      : k === 'historic' ? { historic: true }
      : { types: [k.charAt(0).toUpperCase() + k.slice(1)] }
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { castWithFlash: filter } })
    return true
  }
  const attackTaxMatch = /^creatures can't attack you( or planeswalkers you control)? unless their controller pays \{(\d+)\} for each creature they control that's attacking you( or planeswalkers you control)?\.$/i.exec(strippedStatic)
  if (attackTaxMatch) {
    const generic = Number(attackTaxMatch[2])
    if (generic >= 1 && generic <= 20) {
      const attacking = attackTaxMatch[1] ? 'playerAndPlaneswalkers' : 'player'
      ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { attackTax: { generic, attacking } } })
      return true
    }
  }
  const oppEnterTapped = /^(.+?)\s+your opponents control enter tapped\.$/i.exec(strippedStatic)
  if (oppEnterTapped) {
    const f = parseObjectFilter(oppEnterTapped[1].trim())
    if (f && Object.keys(f).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: { ...f, controller: 'opponents' }, entersTapped: true })
      return true
    }
  }
  if (/^creatures your opponents control enter tapped\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: { types: ['Creature'], controller: 'opponents' }, entersTapped: true })
    return true
  }
  if (/^permanents your opponents control enter tapped\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: { controller: 'opponents' }, entersTapped: true })
    return true
  }

  // --- Opponents' maximum hand size reduced by N ---
  const oppHandRed = /^each opponent's maximum hand size is reduced by (one|two|three|four|five|six|seven|\d+)\.$/i.exec(strippedStatic)
  if (oppHandRed) {
    const n = parseSmallInt(oppHandRed[1], { min: 1, max: 20 })
    if (n !== null) {
      ctx.abilities.push({ kind: 'static', affectedPlayers: 'opponents', playerEffect: { maximumHandSizeChange: -n } })
      return true
    }
  }

  // --- Replacement effects (graveyard-shuffle, discard-to-BF, Phantom, life-gain, token doubler, +1/+1 counter bonus) ---
  if (new RegExp(`^if ${SELF_NOUN} would be put into a graveyard from anywhere, reveal ${SELF_NOUN} and shuffle it into its owner's library instead\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'graveyard-entry',
      condition: { enteringIsSelf: true },
      modification: { type: 'moveInstead', to: 'libraryShuffle' },
      selfReplacement: true,
    })
    return true
  }
  if (/^if a spell or ability an opponent controls causes you to discard this card, put it onto the battlefield instead of putting it into your graveyard\.$/i.test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'graveyard-entry',
      condition: { enteringIsSelf: true, discardedByOpponent: true },
      modification: { type: 'moveInstead', to: 'battlefield' },
      selfReplacement: true,
    })
    return true
  }
  if (/^if damage would be dealt to this (?:creature|permanent), prevent that damage\. remove a \+1\/\+1 counter from this (?:creature|permanent)\.$/i.test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'damage',
      condition: { recipientIsSelf: true },
      modification: { type: 'preventAndRemoveCounters', amount: 1 },
    })
    return true
  }
  const lifePlusRep = /^if you would gain life, you gain that much life plus (\d+) instead\.$/i.exec(strippedStatic)
  if (lifePlusRep) {
    const amount = Number(lifePlusRep[1])
    if (amount >= 1 && amount <= 10) {
      ctx.abilities.push({
        kind: 'replacement',
        eventType: 'life-gain',
        affects: 'controller',
        modification: { type: 'modifyAmount', amount },
      })
      return true
    }
  }
  if (/^if you would gain life, you gain twice that much life instead\.$/i.test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'life-gain',
      affects: 'controller',
      modification: { type: 'doubleLifeGain' },
    })
    return true
  }
  if (/^if one or more tokens would be created under your control, twice that many of those tokens are created instead\.$/i.test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'token-creation',
      affects: 'controller',
      modification: { type: 'multiplyAmount', amount: 2 },
    })
    return true
  }
  if (/^if one or more \+1\/\+1 counters would be put on a creature you control, that many plus one \+1\/\+1 counters are put on it instead\.$/i.test(strippedStatic)) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'counter-placement',
      condition: { counterType: '+1/+1', counterRecipient: { types: ['Creature'], controller: 'you' } },
      modification: { type: 'modifyAmount', amount: 1 },
    })
    return true
  }

  return false
}

/**
 * Parse additional player statics (additional land plays, max hand size, skip draw, cantGainLife).
 */
export function tryParseExtraPlayerStatics(strippedStatic, ctx) {
  if (/^you may play an additional land on each of your turns\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { additionalLandPlays: 1 } })
    return true
  }
  if (/^you have no maximum hand size\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { noMaximumHandSize: true } })
    return true
  }
  if (/^skip your draw step\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { skipDrawStep: true } })
    return true
  }
  if (/^you have hexproof\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'you', playerEffect: { hexproof: true } })
    return true
  }
  if (/^your opponents can't gain life\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'opponents', playerEffect: { cantGainLife: true } })
    return true
  }
  if (/^players can't gain life\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affectedPlayers: 'all', playerEffect: { cantGainLife: true } })
    return true
  }
  return false
}

/**
 * Parse permanent entry facts, untap locks, self damage prevention, group lose-all-abilities,
 * and entry counters (kicked, raid, cast-from-hand, conditional, for-each, where-X, escape, fixed, X).
 */
export function tryParseEntryFactsAndCounters(strippedStatic, ctx, { parseStaticCondition, parseQuantity }) {
  // --- Permanent entry facts ---
  if (new RegExp(`^${SELF_NOUN} enters tapped and doesn't untap during your untap step\\.$`, 'i').test(strippedStatic)) {
    ctx.permanentSpell.entersTapped = true
    ctx.permanentSpell.doesNotUntapDuringUntapStep = true
    return true
  }
  if (new RegExp(`^${SELF_NOUN} enters tapped\\.$`, 'i').test(strippedStatic)) {
    ctx.permanentSpell.entersTapped = true
    return true
  }
  if (new RegExp(`^${SELF_NOUN} enters prepared\\.$`, 'i').test(strippedStatic)) {
    ctx.permanentSpell.entersPrepared = true
    return true
  }
  if (new RegExp(`^${SELF_NOUN} doesn't untap during your untap step\\.$`, 'i').test(strippedStatic)) {
    ctx.permanentSpell.doesNotUntapDuringUntapStep = true
    return true
  }
  if (new RegExp(`^you may choose not to untap ${SELF_NOUN} during your untap step\\.$`, 'i').test(strippedStatic)) {
    ctx.permanentSpell.mayChooseNotToUntap = true
    return true
  }

  // Static untap lock: "Creatures don't untap during their controllers' untap steps." / "Nonbasic lands don't untap during their controllers' untap steps."
  const groupNoUntap = /^(.+?)\s+don't untap during their controllers' untap steps\.$/i.exec(strippedStatic)
  if (groupNoUntap && !/^this /i.test(groupNoUntap[1])) {
    const f = parseObjectFilter(groupNoUntap[1].replace(/^all\s+/i, '').trim())
    if (f && Object.keys(f).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: f, doesNotUntap: true })
      return true
    }
  }

  // Static damage prevention replacement: "Prevent all (combat )?damage that would be dealt to this creature."
  const prevSelfDmg = new RegExp(`^prevent all (combat )?damage that would be dealt to ${SELF_NOUN}\\.$`, 'i').exec(strippedStatic)
  if (prevSelfDmg) {
    ctx.abilities.push({
      kind: 'replacement',
      eventType: 'damage',
      condition: { recipientIsSelf: true, ...(prevSelfDmg[1] ? { combatDamage: true } : {}) },
      modification: { type: 'prevent' },
    })
    return true
  }

  // Static "Creatures lose all abilities." / "<filter> lose all abilities."
  const groupLoseAll = /^(.+?)\s+lose all abilities\.$/i.exec(strippedStatic)
  if (groupLoseAll && !/^this /i.test(groupLoseAll[1])) {
    const f = parseObjectFilter(groupLoseAll[1].replace(/^all\s+/i, '').trim())
    if (f && Object.keys(f).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: f, loseAllAbilities: true })
      return true
    }
  }

  // "If this creature was kicked, it enters with N <kind> counter(s) on it."
  const kickedEntryCnt = new RegExp(
    `^if ${SELF_NOUN} was kicked, it enters with (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it\\.$`,
    'i'
  ).exec(strippedStatic)
  if (kickedEntryCnt) {
    const amount = parseSmallInt(kickedEntryCnt[1], { min: 1, max: 30 })
    const rawKind = kickedEntryCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (amount !== null && counterType) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, amount, ifCostPaid: 'kicker' }]
      return true
    }
  }
  // "Raid — This creature enters with N +1/+1 counter(s) on it if you attacked this turn."
  const raidEntryCnt = new RegExp(
    `^${SELF_NOUN} enters with (a|an|one|two|three|four|five|\\d+) ([+-−]\\d+\\/[+-−]\\d+) counters? on it if you attacked this turn\\.$`,
    'i'
  ).exec(strippedStatic)
  if (raidEntryCnt) {
    const amount = parseSmallInt(raidEntryCnt[1], { min: 1, max: 20 })
    const rawKind = raidEntryCnt[2].trim().replace(/−/g, '-')
    if (amount !== null && (rawKind === '+1/+1' || rawKind === '-1/-1')) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType: rawKind, amount, ifAttackedThisTurn: true }]
      return true
    }
  }

  // "This creature enters with a divinity/+1/+1 counter on it if you cast it from your hand." (Myojin cycle!)
  const castFromHandCnt = new RegExp(
    `^${SELF_NOUN} enters with (a|an|one|two|three|four|five|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it if you cast it from your hand\\.$`,
    'i'
  ).exec(strippedStatic)
  if (castFromHandCnt) {
    const amount = parseSmallInt(castFromHandCnt[1], { min: 1, max: 20 })
    const rawKind = castFromHandCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (amount !== null && counterType) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, amount, ifCastFrom: 'hand' }]
      return true
    }
  }

  // Conditional entry counters: "This creature enters with N <kind> counter(s) on it if <cond>."
  const condEntryCnt = new RegExp(
    `^${SELF_NOUN} enters with (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it if (.+)\\.$`,
    'i'
  ).exec(strippedStatic)
  if (condEntryCnt) {
    const amount = parseSmallInt(condEntryCnt[1], { min: 1, max: 20 })
    const rawKind = condEntryCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    const cond = parseStaticCondition(condEntryCnt[3])
    if (amount !== null && counterType && cond) {
      ctx.permanentSpell.entryCounters = [
        ...(ctx.permanentSpell.entryCounters ?? []),
        { counterType, count: { if: cond, then: amount, else: 0 } },
      ]
      return true
    }
  }

  // Dynamic entry counters: "This creature enters with a <kind> counter on it for each <Q>."
  const forEachEntryCnt = new RegExp(
    `^${SELF_NOUN} enters with (a|an|one|two|three|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it for each (.+)\\.$`,
    'i'
  ).exec(strippedStatic)
  if (forEachEntryCnt) {
    const unit = parseSmallInt(forEachEntryCnt[1], { min: 1, max: 5 })
    const rawKind = forEachEntryCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    const qty = parseQuantity(forEachEntryCnt[3])
    if (unit !== null && counterType && qty) {
      const count = unit === 1 ? qty : { times: [unit, qty] }
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, count }]
      return true
    }
  }

  // Dynamic X entry counters: "This creature enters with X <kind> counters on it, where X is <Q>."
  const whereXEntryCnt = new RegExp(
    `^${SELF_NOUN} enters with X ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters on it, where X is (.+)\\.$`,
    'i'
  ).exec(strippedStatic)
  if (whereXEntryCnt) {
    const rawKind = whereXEntryCnt[1].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    const qty = parseQuantity(whereXEntryCnt[2])
    if (counterType && qty) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, count: qty }]
      return true
    }
  }

  // "This creature escapes with N <kind> counter(s) on it."
  const escapeEntryCnt = new RegExp(
    `^${SELF_NOUN} escapes with (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it\\.$`,
    'i'
  ).exec(strippedStatic)
  if (escapeEntryCnt) {
    const amount = parseSmallInt(escapeEntryCnt[1], { min: 1, max: 30 })
    const rawKind = escapeEntryCnt[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (amount !== null && counterType) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, amount, ifCastFrom: 'escape' }]
      return true
    }
  }

  // "This creature enters with N <kind> counter(s) on it."
  const entryCounterMatch = new RegExp(
    `^${SELF_NOUN} enters with (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? on it\\.$`,
    'i'
  ).exec(strippedStatic)
  if (entryCounterMatch) {
    const amount = parseSmallInt(entryCounterMatch[1], { min: 1, max: 30 })
    const rawKind = entryCounterMatch[2].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (amount !== null && counterType) {
      ctx.permanentSpell.entryCounters = [...(ctx.permanentSpell.entryCounters ?? []), { counterType, amount }]
      return true
    }
  }

  // "This creature enters with X +1/+1 counters on it."
  const entryXMatch = new RegExp(`^${SELF_NOUN} enters with X \\+1\\/\\+1 counters on it\\.$`, 'i').exec(strippedStatic)
  if (entryXMatch && ctx.permanentSpell.variableManaCost) {
    ctx.permanentSpell.entryCounterFromX = { counterType: '+1/+1' }
    return true
  }

  return false
}
