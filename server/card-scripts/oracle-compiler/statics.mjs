// Clean-room static ability & permanent casting/entry fact parser.
// Dispatcher & barrel over domain modules in `./statics/`:
// - `cost-statics.mjs`: spell/permanent casting facts, cost reductions/increases, target tax
// - `entry-facts.mjs`: player statics (PS1), replacement effects, entry facts & entry counters
// - `pt-keyword-statics.mjs`: P/T/keyword statics, Aura/Equipment, combat restrictions, CDAs, lords

import { parseSmallInt } from './mana.mjs'
import { parseObjectFilter } from './filters.mjs'
import { getCounterProperty } from '../../rules-state/rules-counters.mjs'
import {
  tryParseFallbackSpellCostReduction,
  tryParseSpellCastFactsAndCosts,
  tryParseSpellCostModStatics,
  tryParseTargetTaxStatic,
} from './statics/cost-statics.mjs'
import {
  COUNTER_TYPES,
  tryParseEntryFactsAndCounters,
  tryParseExtraPlayerStatics,
  tryParsePlayerStaticsAndReplacements,
} from './statics/entry-facts.mjs'
import {
  parsePTMod,
  parseStaticKeywordList,
  tryParseAuraAndScalingStatics,
  tryParseCombatAndConditionalStatics,
  tryParseGrantedAndLordStatics,
  tryParseLandAndAuraManaStatics,
} from './statics/pt-keyword-statics.mjs'

export { parseStaticKeywordList, parsePTMod }

export function normalizeSelfRef(line, ctx) {
  let s = line.trim()
  if (ctx.cardName) {
    const esc = ctx.cardName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    s = s.replace(new RegExp(esc, 'g'), 'this permanent')
    const commaShort = ctx.cardName.split(',')[0].trim()
    if (commaShort.length >= 3 && commaShort !== ctx.cardName) {
      const escShort = commaShort.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      s = s.replace(new RegExp(`\\b${escShort}\\b`, 'g'), 'this permanent')
    }
    const theMatch = /^([A-Z][a-z]{2,}(?:'s)?)\s+the\s+/.exec(ctx.cardName)
    if (theMatch && !/^(?:The|One|Two|All|For|Out|Eye|Way|Day|War|God|Sun|Sea|Sky|End|Age|Art)$/i.test(theMatch[1])) {
      const escThe = theMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      s = s.replace(new RegExp(`\\b${escThe}\\b`, 'g'), 'this permanent')
    }
  }
  return s
}

const RESERVED_DASH_PREFIX = /^(?:Boast|Exhaust|Max speed|Forecast|To solve|Solved|Visit|Choose\b|Level\b|Kicker|Multikicker|Buyback|Entwine|Escalate|Flashback|Cycling|Morph|Megamorph|Disguise|Equip|Reconfigure|Madness|Evoke|Prowl|Dash|Blitz|Surge|Spectacle|Escape|Encore|Unearth|Embalm|Eternalize|Disturb|Ninjutsu|Squad|Offspring|Warp|Plot|Foretell|Suspend|Miracle|Emerge|Overload|Cleave|Craft|Impending|Collect evidence|Freerunning|Spree|Tiered|Bargain|Gift|Saddle|Crew|[IVX]+(?:,\s*[IVX]+)*)$/i

/**
 * Strip CR 207.2c ability words (Landfall, Domain, Threshold, Converge, Morbid,
 * Revolt, Celebration, Descend 4, etc.) and CR 207.2d flavor words while preserving
 * mechanical em-dash prefixes (Boast, Exhaust, Forecast, Max speed, Case, Saga, Modal).
 */
export function stripAbilityWord(line) {
  const s = String(line ?? '').trim()
  const m = /^([A-Za-z][A-Za-z0-9' -]{1,36})\s+—\s+(.+)$/.exec(s)
  if (!m) return s
  const prefix = m[1].trim()
  if (RESERVED_DASH_PREFIX.test(prefix)) return s
  return m[2].trim()
}

/**
 * Parse a clean-room MTG quantity phrase into a validated native `QUANTITY`
 * expression (`server/engine/quantities.mjs`), or `null` if unrecognized.
 * Supports both `"for each <phrase>"` and `"equal to (the )?<phrase>"`.
 */
export function parseQuantity(rawText, { state = null } = {}) {
  const s = String(rawText ?? '').trim().replace(/\.$/, '')
  if (!s) return null

  const twiceMatch = /^twice (?:the )?(.+)$/i.exec(s)
  if (twiceMatch) {
    const inner = parseQuantity(twiceMatch[1], { state })
    if (inner) return { times: [2, inner] }
  }
  const plusMatch = /^(.+?)\s+plus\s+(\d+|one|two|three|four|five)$/i.exec(s)
  if (plusMatch) {
    const inner = parseQuantity(plusMatch[1], { state })
    const add = parseSmallInt(plusMatch[2], { min: 1, max: 20 })
    if (inner && add !== null) return { sum: [inner, add] }
  }

  // Strip optional leading "the "
  const noThe = s.replace(/^the\s+/i, '').trim()
  const noTheLower = noThe.toLocaleLowerCase('en')

  if (noTheLower === 'your life total') return { lifeTotal: 'you' }
  if (noTheLower === 'number of basic land types among lands you control'
    || noTheLower === 'basic land type among lands you control') {
    return { domain: 'you' }
  }
  if (/^(?:number of )?colors? of mana spent to cast (?:it|this (?:spell|creature|permanent|artifact|enchantment))$/i.test(noTheLower)) {
    return { manaSpent: 'colors' }
  }
  if (/^(?:number of )?cards? in your hand$/i.test(noTheLower)) {
    return { handSize: 'you' }
  }
  if (/^(?:number of )?cards? in your graveyard$/i.test(noTheLower)) {
    return { graveyardSize: 'you' }
  }
  if (/^(?:number of )?cards? in all graveyards$/i.test(noTheLower)) {
    return { graveyardCount: { players: 'all', where: {} } }
  }
  if (/^(?:number of )?creatures? that died this turn$/i.test(noTheLower)) {
    return { watcher: 'creaturesDiedThisTurn' }
  }
  if (/^(?:number of )?creatures? that died under your control this turn$/i.test(noTheLower)) {
    return { watcher: 'creaturesDiedThisTurn', player: 'you' }
  }

  // Counters on self: "(number of )?<type> counters? on (it|this ...)"
  const cntOnSelf = /^(?:number of )?([+-−]\d+\/[+-−]\d+|[a-z ]+?) counters? on (?:it|this (?:creature|artifact|enchantment|planeswalker|permanent))$/i.exec(noThe)
  if (cntOnSelf) {
    const rawKind = cntOnSelf[1].trim().toLocaleLowerCase('en').replace(/−/g, '-')
    const counterType = COUNTER_TYPES[rawKind] ?? (getCounterProperty(rawKind) !== null ? rawKind : null)
    if (counterType) {
      if (state?.ctx?.inGraveyardTrigger) {
        state.bindings.diedSrc = 'eventCard'
        return { countersOf: { card: { binding: 'diedSrc' }, counters: counterType } }
      }
      return { counters: counterType, of: { lookup: 'battlefieldOrSnapshot' } }
    }
  }

  // Greatest power / greatest mana value / total power
  const greatestPower = /^greatest power among (.+)$/i.exec(noThe)
  if (greatestPower) {
    const f = parseObjectFilter(greatestPower[1])
    if (f && Object.keys(f).length > 0) return { greatestPower: f }
  }
  const greatestMv = /^greatest mana value among (.+)$/i.exec(noThe)
  if (greatestMv) {
    const f = parseObjectFilter(greatestMv[1])
    if (f && Object.keys(f).length > 0) {
      return { aggregate: { op: 'greatest', of: 'manaValue', zones: ['battlefield'], where: f } }
    }
  }
  const totalPower = /^total power (?:of|among) (.+)$/i.exec(noThe)
  if (totalPower) {
    const f = parseObjectFilter(totalPower[1])
    if (f && Object.keys(f).length > 0) return { totalPower: f }
  }

  // Graveyard card counts: "(number of )?<filter> cards? in (your|all|each opponent's) graveyards?"
  const gyMatch = /^(?:number of )?(.+?)\s+cards?\s+in\s+(your|all|each opponent's|your opponents')\s+graveyards?$/i.exec(noThe)
  if (gyMatch) {
    const filter = parseObjectFilter(gyMatch[1], { allowCardWord: true })
    if (filter) {
      const who = gyMatch[2].toLocaleLowerCase('en')
      const players = who === 'your' ? 'you' : who === 'all' ? 'all' : 'opponents'
      return { graveyardCount: { players, where: filter } }
    }
  }

  // Battlefield object counts: "(number of )?<filter>"
  const bfRaw = noThe.replace(/^number of\s+/i, '').trim()
  // Reject phrases with possessive/clauses that aren't simple battlefield filters
  if (/\b(?:graveyard|hand|library|exile|turn|spell|mana|damage|life)\b/i.test(bfRaw)) return null
  const bfFilter = parseObjectFilter(bfRaw)
  if (bfFilter && Object.keys(bfFilter).length > 0) {
    return { count: bfFilter }
  }

  return null
}

const STATIC_DEPS = { parseStaticCondition, parseQuantity }

export function tryParseStaticOrFactLine(line, ctx) {
  const norm = normalizeSelfRef(line, ctx)
  const strippedNorm = stripAbilityWord(norm)

  if (tryParseSpellCastFactsAndCosts(norm, strippedNorm, ctx, STATIC_DEPS)) return true
  if (!ctx.isPermanent) return false

  // Strip optional ability word prefix (e.g. "Threshold — ", "Metalcraft — ", "Delirium — ", "Converge — ", UB flavor words)
  const strippedStatic = strippedNorm

  if (tryParsePlayerStaticsAndReplacements(strippedStatic, ctx)) return true
  if (tryParseTargetTaxStatic(strippedStatic, ctx)) return true
  if (tryParseLandAndAuraManaStatics(strippedStatic, ctx)) return true
  if (tryParseSpellCostModStatics(strippedStatic, ctx)) return true
  if (tryParseAuraAndScalingStatics(strippedStatic, ctx)) return true
  if (tryParseExtraPlayerStatics(strippedStatic, ctx)) return true
  if (tryParseEntryFactsAndCounters(strippedStatic, ctx, STATIC_DEPS)) return true
  if (tryParseCombatAndConditionalStatics(norm, strippedStatic, ctx, STATIC_DEPS)) return true
  if (tryParseGrantedAndLordStatics(norm, strippedStatic, ctx, STATIC_DEPS)) return true
  if (tryParseFallbackSpellCostReduction(norm, ctx)) return true

  return false
}

export function parseStaticCondition(rawCond) {
  const s = String(rawCond ?? '').trim().replace(/\.$/, '')
  const lower = s.toLocaleLowerCase('en')
  if (lower === "it's your turn") return { fact: 'yourTurn' }
  if (lower === "it's not your turn") return { not: { fact: 'yourTurn' } }
  if (lower === "it's attacking" || lower === 'this creature is attacking') return { objects: { source: true }, match: { attacking: true } }
  if (lower === "it's blocking" || lower === 'this creature is blocking') return { objects: { source: true }, match: { blocking: true } }
  if (lower === "it's tapped") return { objects: { source: true }, match: { tapped: true } }
  if (lower === "it's untapped") return { objects: { source: true }, match: { tapped: false } }
  if (lower === 'this creature is enchanted' || lower === 'this permanent is enchanted') {
    return { objects: { source: true }, match: { enchanted: true } }
  }
  if (lower === 'this creature is equipped' || lower === 'this permanent is equipped') {
    return { objects: { source: true }, match: { equipped: true } }
  }
  if (lower === 'this creature is enchanted or equipped' || lower === 'this permanent is enchanted or equipped') {
    return { any: [{ objects: { source: true }, match: { enchanted: true } }, { objects: { source: true }, match: { equipped: true } }] }
  }
  if (lower === 'there are seven or more cards in your graveyard' || lower === 'seven or more cards are in your graveyard') {
    return { compare: { graveyardSize: 'you' }, is: 'gte', to: 7 }
  }
  if (lower === 'there are four or more card types among cards in your graveyard') {
    return { compare: { graveyardCardTypes: 'you' }, is: 'gte', to: 4 }
  }
  if (lower === 'you have no cards in hand') {
    return { compare: { handSize: 'you' }, is: 'eq', to: 0 }
  }
  if (lower === 'you have more cards in hand than each opponent') {
    return { compare: { handSize: 'you' }, is: 'gt', to: { amongOpponents: 'most', of: { handSize: 'you' } } }
  }
  if (lower === 'a creature died this turn') {
    return { compare: { watcher: 'creaturesDiedThisTurn' }, is: 'gte', to: 1 }
  }
  const nDiedThisTurn = /^(two|three|four|five|\d+) or more creatures died this turn$/i.exec(lower)
  if (nDiedThisTurn) {
    const n = parseSmallInt(nDiedThisTurn[1], { min: 1, max: 20 })
    if (n !== null) return { compare: { watcher: 'creaturesDiedThisTurn' }, is: 'gte', to: n }
  }
  if (lower === 'a permanent left the battlefield under your control this turn'
    || lower === 'a permanent you controlled left the battlefield this turn') {
    return { fact: 'permanentLeftBattlefieldThisTurn' }
  }
  if (lower === 'two or more nonland permanents entered the battlefield under your control this turn') {
    return { compare: { thisTurn: { event: 'entered', players: 'you', where: { not: { types: ['Land'] } } } }, is: 'gte', to: 2 }
  }
  if (lower === 'you control three or more artifacts') {
    return { compare: { count: { types: ['Artifact'], controller: 'you' } }, is: 'gte', to: 3 }
  }
  if (lower === "you have the city's blessing") {
    return { fact: 'hasCityBlessing' }
  }
  if (lower === "you're the monarch" || lower === 'you are the monarch') {
    return { fact: 'isMonarch' }
  }
  if (lower === 'you control your commander') {
    return { exists: { commander: true, controller: 'you' } }
  }
  if (lower === 'this permanent is an enchantment' || lower === 'this creature is an enchantment') {
    return { objects: { source: true }, match: { types: ['Enchantment'] } }
  }
  if (lower === 'this creature is tapped' || lower === 'this permanent is tapped') {
    return { objects: { source: true }, match: { tapped: true } }
  }
  if (lower === 'this creature is untapped' || lower === 'this permanent is untapped') {
    return { objects: { source: true }, match: { tapped: false } }
  }
  const selfHasCntN = /^(?:this (?:creature|enchantment|artifact|permanent)|it) has (two|three|four|five|six|seven|eight|nine|ten|\d+) or more (\+1\/\+1|-1\/-1|divinity|charge|oil|quest|loyalty|time) counters on it$/i.exec(lower)
  if (selfHasCntN) {
    const n = parseSmallInt(selfHasCntN[1], { min: 1, max: 30 })
    if (n !== null) return { compare: { counters: selfHasCntN[2], of: { lookup: 'battlefield' } }, is: 'gte', to: n }
  }
  const selfHasCnt = /^(?:this (?:creature|enchantment|artifact|permanent)|it) has (?:a|an) (\+1\/\+1|-1\/-1|divinity|charge|oil|quest|loyalty|time) counter on it$/i.exec(lower)
  if (selfHasCnt) {
    return { objects: { source: true }, match: { counters: { type: selfHasCnt[1], count: { gte: 1 } } } }
  }
  // Compound "A and B" (e.g. "it's your turn and you control four or more Mountains")
  const andIdx = s.indexOf(' and ')
  if (andIdx > 0 && !/\binstant and sorcery\b/i.test(s.slice(Math.max(0, andIdx - 12), andIdx + 14))) {
    const left = parseStaticCondition(s.slice(0, andIdx))
    const right = left ? parseStaticCondition(s.slice(andIdx + 5)) : null
    if (left && right) return { all: [left, right] }
  }
  const noOnBf = /^no (.+?) are on the battlefield$/i.exec(s)
  if (noOnBf) {
    const f = parseObjectFilter(noOnBf[1])
    if (f && Object.keys(f).length > 0) return { not: { exists: f } }
  }
  const oppCtrlOne = /^an opponent controls (?:a|an) (.+)$/i.exec(s)
  if (oppCtrlOne) {
    const filter = parseObjectFilter(oppCtrlOne[1])
    if (filter) return { exists: { ...filter, controller: 'opponents' } }
  }
  if (lower === 'an opponent controls more lands than you') {
    const lands = { count: { types: ['Land'], controller: 'you' } }
    return { compare: { amongOpponents: 'most', of: lands }, is: 'gt', to: lands }
  }
  const lifeGte = /^you have (\d+) or more life$/i.exec(lower)
  if (lifeGte) {
    return { compare: { lifeTotal: 'you' }, is: 'gte', to: Number(lifeGte[1]) }
  }
  const lifeLte = /^you have (\d+) or less life$/i.exec(lower)
  if (lifeLte) {
    return { compare: { lifeTotal: 'you' }, is: 'lte', to: Number(lifeLte[1]) }
  }
  const oppLifeLte = /^an opponent has (\d+) or less life$/i.exec(lower)
  if (oppLifeLte) {
    return { compare: { amongOpponents: 'least', of: { lifeTotal: 'you' } }, is: 'lte', to: Number(oppLifeLte[1]) }
  }
  const gyCountCond = /^(?:there are|you have) (two|three|four|five|six|seven|eight|nine|ten|\d+) or more (.+?) cards in your graveyard$/i.exec(s)
  if (gyCountCond) {
    const n = parseSmallInt(gyCountCond[1], { min: 1, max: 30 })
    const filter = parseObjectFilter(gyCountCond[2], { allowCardWord: true })
    if (n !== null && filter) {
      return { compare: { graveyardCount: { players: 'you', where: filter } }, is: 'gte', to: n }
    }
  }
  const totalPowerCond = /^creatures you control have total power (\d+) or greater$/i.exec(s)
  if (totalPowerCond) {
    return { compare: { totalPower: { types: ['Creature'], controller: 'you' } }, is: 'gte', to: Number(totalPowerCond[1]) }
  }
  const ctrlExactOne = /^you control exactly one (.+)$/i.exec(s)
  if (ctrlExactOne) {
    const filter = parseObjectFilter(ctrlExactOne[1])
    if (filter) return { compare: { count: { ...filter, controller: 'you' } }, is: 'eq', to: 1 }
  }
  const ctrlMore = /^you control (two|three|four|five|six|seven|eight|nine|ten|\d+) or more (.+)$/i.exec(s)
  if (ctrlMore) {
    const n = parseSmallInt(ctrlMore[1], { min: 1, max: 20 })
    const filter = parseObjectFilter(ctrlMore[2])
    if (n !== null && filter) {
      return { compare: { count: { ...filter, controller: 'you' } }, is: 'gte', to: n }
    }
  }
  const dontCtrlOther = /^you don't control another (.+)$/i.exec(s)
  if (dontCtrlOther) {
    const filter = parseObjectFilter(dontCtrlOther[1])
    if (filter) return { not: { exists: { ...filter, controller: 'you', another: true } } }
  }
  const ctrlOther = /^you control another (.+)$/i.exec(s)
  if (ctrlOther) {
    const filter = parseObjectFilter(ctrlOther[1])
    if (filter) return { exists: { ...filter, controller: 'you', another: true } }
  }
  const ctrlOne = /^you control (?:a|an) (.+)$/i.exec(s)
  if (ctrlOne) {
    const filter = parseObjectFilter(ctrlOne[1])
    if (filter) return { exists: { ...filter, controller: 'you' } }
  }
  return null
}
