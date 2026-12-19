// P/T modifiers, static keyword grants, land/Aura statics, combat/blocker
// restrictions, conditional statics, scaling CDAs, granted abilities, and lords/anthems.

import { COLOR_WORD_TO_LETTER, parseSmallInt } from '../mana.mjs'
import { parseObjectFilter } from '../filters.mjs'
import { SELF_NOUN } from './entry-facts.mjs'

// Maps lowercase Oracle keyword text -> exact STATIC_KEYWORDS spelling in card-script-validator.mjs
const STATIC_KEYWORD_MAP = Object.freeze({
  flying: 'Flying',
  'first strike': 'First Strike',
  'double strike': 'Double Strike',
  reach: 'Reach',
  trample: 'Trample',
  vigilance: 'Vigilance',
  deathtouch: 'Deathtouch',
  lifelink: 'Lifelink',
  haste: 'Haste',
  menace: 'Menace',
  hexproof: 'Hexproof',
  indestructible: 'Indestructible',
  defender: 'Defender',
  shroud: 'Shroud',
  fear: 'Fear',
  intimidate: 'Intimidate',
  shadow: 'Shadow',
  horsemanship: 'Horsemanship',
  wither: 'Wither',
  infect: 'Infect',
  undying: 'Undying',
  persist: 'Persist',
  training: 'Training',
  unleash: 'Unleash',
  extort: 'Extort',
  exalted: 'Exalted',
  prowess: 'Prowess',
  skulk: 'Skulk',
  forestwalk: 'Forestwalk',
  islandwalk: 'Islandwalk',
  swampwalk: 'Swampwalk',
  mountainwalk: 'Mountainwalk',
  plainswalk: 'Plainswalk',
  exploit: 'Exploit',
  'living weapon': 'Living weapon',
  'protection from white': 'Protection from white',
  'protection from blue': 'Protection from blue',
  'protection from black': 'Protection from black',
  'protection from red': 'Protection from red',
  'protection from green': 'Protection from green',
  'protection from multicolored': 'Protection from multicolored',
  'protection from creatures': 'Protection from creatures',
  'protection from artifacts': 'Protection from artifacts',
  'protection from instants': 'Protection from instants',
  'protection from enchantments': 'Protection from enchantments',
  'protection from everything': 'Protection from everything',
})

const NON_SUBTYPE_LORD_WORDS = [
  'Other', 'All', 'Each', 'Your', 'You', 'Opponents', 'Attacking', 'Blocking',
  'Tapped', 'Untapped', 'Token', 'Nontoken', 'Artifact', 'Enchantment', 'Legendary',
  'Nonartifact', 'Nonblack', 'Nonwhite', 'Nonblue', 'Nonred', 'Nongreen', 'Colorless',
  'Multicolored', 'Face', 'Enchanted', 'Equipped', 'Commander', 'Modified', 'Historic',
  'Snow', 'Basic',
]

export function parseStaticKeywordList(text) {
  const cleaned = text.trim().replace(/\.$/, '')
  const parts = cleaned
    .split(/,\s+and\s+|\s+and\s+|,\s+/)
    .map((p) => p.trim().toLocaleLowerCase('en'))
    .filter(Boolean)
  if (parts.length === 0) return null
  const out = []
  for (const p of parts) {
    if (!Object.hasOwn(STATIC_KEYWORD_MAP, p)) return null
    out.push(STATIC_KEYWORD_MAP[p])
  }
  return out
}

export function parsePTMod(text) {
  const m = /^([+-−])(\d+)\/([+-−])(\d+)$/.exec(text.trim())
  if (!m) return null
  const p = (m[1] === '+' ? 1 : -1) * Number(m[2])
  const t = (m[3] === '+' ? 1 : -1) * Number(m[4])
  if (!Number.isSafeInteger(p) || !Number.isSafeInteger(t) || Math.abs(p) > 20 || Math.abs(t) > 20) return null
  return { power: p, toughness: t }
}

/**
 * Parse Blood Moon / Harbinger basic land overrides and Wild Growth / Fertile Ground Aura mana statics.
 */
export function tryParseLandAndAuraManaStatics(strippedStatic, ctx) {
  // --- Nonbasic lands are Mountains / Islands / ... (Blood Moon, Harbinger of the Seas) ---
  const nonbasicAre = /^nonbasic lands are (Plains|Islands|Swamps|Mountains|Forests)\.$/i.exec(strippedStatic)
  if (nonbasicAre) {
    const singular = { plains: 'Plains', islands: 'Island', swamps: 'Swamp', mountains: 'Mountain', forests: 'Forest' }[nonbasicAre[1].toLocaleLowerCase('en')]
    ctx.abilities.push({ kind: 'static', affected: { types: ['Land'], not: { supertypes: ['Basic'] } }, setBasicLandSubtype: singular })
    return true
  }

  // --- Wild Growth / Utopia Sprawl / Fertile Ground: "Whenever enchanted land is tapped for mana, its controller adds an additional {G} / one mana of any color." ---
  if (/\bAura\b/i.test(ctx.typeLine)) {
    const wildGrowth = /^whenever enchanted land is tapped for mana, its controller adds an additional ((?:\{[WUBRGC]\})+)\.$/i.exec(strippedStatic)
    if (wildGrowth) {
      const symMap = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' }
      const syms = [...wildGrowth[1].matchAll(/\{([WUBRGC])\}/g)].map((m) => symMap[m[1]])
      const uniq = [...new Set(syms)]
      if (uniq.length === 1 && syms.length >= 1 && syms.length <= 3) {
        ctx.abilities.push({ kind: 'static', affected: 'attached', additionalManaWhenTapped: { color: uniq[0], amount: syms.length } })
        return true
      }
    }
    const fertileGround = /^whenever enchanted land is tapped for mana, its controller adds an additional (one|two|three) mana of any color\.$/i.exec(strippedStatic)
    if (fertileGround) {
      const amount = parseSmallInt(fertileGround[1], { min: 1, max: 3 })
      if (amount !== null) {
        ctx.abilities.push({
          kind: 'static',
          affected: 'attached',
          additionalManaWhenTapped: { colors: ['white', 'blue', 'black', 'red', 'green'], amount },
        })
        return true
      }
    }
  }
  return false
}

/**
 * Parse Aura basic-land override, enchanted untap lock, and self Aura/Equipment/hand scaling statics.
 */
export function tryParseAuraAndScalingStatics(strippedStatic, ctx) {
  // --- Enchanted land basic land type override ("Enchanted land is an Island.") ---
  const enchBasic = /^enchanted land is (?:a|an) (Plains|Island|Swamp|Mountain|Forest)\.$/i.exec(strippedStatic)
  if (enchBasic && /\bAura\b/i.test(ctx.typeLine)) {
    const bt = enchBasic[1].charAt(0).toUpperCase() + enchBasic[1].slice(1).toLocaleLowerCase('en')
    ctx.abilities.push({ kind: 'static', affected: 'attached', setBasicLandSubtype: bt })
    return true
  }

  // --- Enchanted permanent doesn't untap ---
  if (/\bAura\b/i.test(ctx.typeLine) && /^enchanted (?:permanent|creature|artifact|land) doesn't untap during its controller's untap step\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'attached', doesNotUntap: true })
    return true
  }

  // --- Scaling static: "This creature gets +N/+M for each Aura/Equipment attached to it." / "for each card in your hand." ---
  const scaleAttached = /^this (?:creature|permanent) gets ([+-−]\d+\/[+-−]\d+) for each (Aura|Equipment) attached to it\.$/i.exec(strippedStatic)
  if (scaleAttached) {
    const pt = parsePTMod(scaleAttached[1])
    if (pt && pt.power >= 0 && pt.toughness >= 0 && (pt.power > 0 || pt.toughness > 0)) {
      const cnt = { count: { subtype: scaleAttached[2], attachedToSource: true } }
      const qty = (n) => (n === 0 ? 0 : n === 1 ? structuredClone(cnt) : { times: [n, structuredClone(cnt)] })
      ctx.abilities.push({
        kind: 'static',
        affected: 'self',
        power: qty(pt.power),
        toughness: qty(pt.toughness),
      })
      return true
    }
  }
  const scaleHand = /^this (?:creature|permanent) gets ([+-−]\d+\/[+-−]\d+) for each card in your hand\.$/i.exec(strippedStatic)
  if (scaleHand) {
    const pt = parsePTMod(scaleHand[1])
    if (pt && pt.power >= 0 && pt.toughness >= 0 && (pt.power > 0 || pt.toughness > 0)) {
      const qty = (n) => (n === 0 ? 0 : n === 1 ? { handSize: 'you' } : { times: [n, { handSize: 'you' }] })
      ctx.abilities.push({
        kind: 'static',
        affected: 'self',
        power: qty(pt.power),
        toughness: qty(pt.toughness),
      })
      return true
    }
  }
  return false
}

/**
 * Parse self combat/blocking restrictions, conditional self/lord/attached statics,
 * scaling statics & CDAs, opponent creature statics, and combat-damage assignment statics.
 */
export function tryParseCombatAndConditionalStatics(norm, strippedStatic, ctx, { parseStaticCondition, parseQuantity }) {
  // --- Self combat / untap / targeting statics ---
  if (new RegExp(`^${SELF_NOUN} attacks each combat if able\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', mustAttack: true })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't attack\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', cantAttack: true })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't block and can't be blocked\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't block", "Can't be blocked"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't block\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't block"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't be blocked\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't be blocked"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't attack or block alone\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't attack alone", "Can't block alone"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't attack alone\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't attack alone"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't block alone\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can't block alone"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can only attack alone\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ['Can only attack alone'] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} must be blocked if able\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ['Must be blocked if able'] })
    return true
  }
  if (new RegExp(`^all creatures able to block ${SELF_NOUN} do so\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ['All creatures able to block it do so'] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can block only creatures with flying\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', cantBlockAttackers: { lacksKeyword: 'flying' } })
    return true
  }
  const cantBlockAtk = new RegExp(`^${SELF_NOUN} can't block (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantBlockAtk) {
    const atkFilter = parseObjectFilter(cantBlockAtk[1])
    if (atkFilter && Object.keys(atkFilter).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cantBlockAttackers: atkFilter })
      return true
    }
  }
  if (new RegExp(`^creatures with power less than ${SELF_NOUN}'s power can't block it\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { blockerFilter: { types: ['Creature'], powerLessThanSource: true } } })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can't be blocked by more than one creature\\.$`, 'i').test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { maxBlockers: 1 } })
    return true
  }
  const eachMaxOneBlocker = /^each (.+?) can't be blocked by more than one creature\.$/i.exec(strippedStatic)
  if (eachMaxOneBlocker) {
    const f = parseObjectFilter(eachMaxOneBlocker[1])
    if (f && Object.keys(f).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: f, blockerRestrictions: { maxBlockers: 1 } })
      return true
    }
  }
  const cantBlockByPower = new RegExp(`^${SELF_NOUN} can't be blocked by creatures with power (\\d+) or (less|greater)\\.$`, 'i').exec(strippedStatic)
  if (cantBlockByPower) {
    const n = Number(cantBlockByPower[1])
    if (cantBlockByPower[2].toLocaleLowerCase('en') === 'less' && n >= 0 && n <= 20) {
      ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { powerAtMost: n } })
      return true
    }
    if (cantBlockByPower[2].toLocaleLowerCase('en') === 'greater' && n >= 1 && n <= 20) {
      ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { powerAtLeast: n } })
      return true
    }
  }
  const minBlockersMatch = new RegExp(`^${SELF_NOUN} can't be blocked except by (two|three|four|five|six|seven|eight|\\d+) or more creatures\\.$`, 'i').exec(strippedStatic)
  if (minBlockersMatch) {
    const n = parseSmallInt(minBlockersMatch[1], { min: 2, max: 10 })
    if (n !== null) {
      ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { minBlockers: n } })
      return true
    }
  }
  const cantBlockWhileDef = new RegExp(`^${SELF_NOUN} can't be blocked as long as defending player controls (?:a|an) (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantBlockWhileDef) {
    const f = parseObjectFilter(cantBlockWhileDef[1])
    if (f && Object.keys(f).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cantBeBlockedWhileDefenderControls: f })
      return true
    }
  }
  const cantBlockExceptBy = new RegExp(`^${SELF_NOUN} can't be blocked except by (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantBlockExceptBy) {
    const allowed = parseObjectFilter(cantBlockExceptBy[1])
    if (allowed && Object.keys(allowed).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { blockerFilter: { not: allowed } } })
      return true
    }
  }
  const cantBlockByAny = new RegExp(`^${SELF_NOUN} can't be blocked by (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantBlockByAny) {
    const rawBlk = cantBlockByAny[1].trim()
    let blockerFilter = null
    if (/^black or artifact creatures$/i.test(rawBlk)) {
      blockerFilter = { types: ['Creature'], anyOf: [{ hasColor: 'B' }, { types: ['Artifact'] }] }
    } else {
      blockerFilter = parseObjectFilter(rawBlk)
    }
    if (blockerFilter && Object.keys(blockerFilter).length > 0) {
      ctx.abilities.push({ kind: 'static', affected: 'self', blockerRestrictions: { blockerFilter } })
      return true
    }
  }
  const cantAttackUnless = new RegExp(`^${SELF_NOUN} can't attack unless defending player controls (?:a|an) (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantAttackUnless) {
    const filter = parseObjectFilter(cantAttackUnless[1])
    if (filter) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cantAttackUnlessDefenderControls: filter })
      return true
    }
  }
  const cantAttackDefCond = new RegExp(`^${SELF_NOUN} can't attack unless defending player (.+)\\.$`, 'i').exec(strippedStatic)
  if (cantAttackDefCond) {
    const defLower = cantAttackDefCond[1].trim().toLocaleLowerCase('en')
    let defCond = null
    const gyMore = /^has (two|three|four|five|six|seven|eight|nine|ten|\d+) or more cards in their graveyard$/i.exec(defLower)
    if (gyMore) {
      const n = parseSmallInt(gyMore[1], { min: 1, max: 30 })
      if (n !== null) defCond = { compare: { graveyardSize: 'you' }, is: 'gte', to: n }
    } else if (defLower === 'is poisoned') {
      defCond = { compare: { poisonCounters: 'you' }, is: 'gte', to: 1 }
    }
    if (defCond) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cantAttackUnlessDefender: defCond })
      return true
    }
  }

  // --- Enchanted creature / permanent conditional suffix: "Enchanted creature gets +N/+M as long as <cond>." ---
  const enchCondSuffix = /^(?:enchanted|equipped) creature (.+?) as long as (.+)\.$/i.exec(strippedStatic)
  if (enchCondSuffix && /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)) {
    const cond = parseStaticCondition(enchCondSuffix[2])
    const st = cond ? parseCreatureStaticPredicate(enchCondSuffix[1].trim(), 'attached') : null
    if (cond && st) {
      ctx.abilities.push({ ...st, condition: cond })
      return true
    }
  }

  // --- Conditional self/lord/attached statics (Threshold, Metalcraft, Delirium, Celebration, Your Turn, etc.) ---
  const duringYourTurn = new RegExp(`^during your turn, (?:${SELF_NOUN}|it) (.+)\\.$`, 'i').exec(strippedStatic)
  if (duringYourTurn) {
    const st = parseCreatureStaticPredicate(duringYourTurn[1].trim(), 'self')
    if (st) {
      ctx.abilities.push({ ...st, condition: { fact: 'yourTurn' } })
      return true
    }
  }
  const duringYourTurnGroup = /^during your turn, ([^,]+?)\s+(get|have)\s+(.+)\.$/i.exec(strippedStatic)
  if (duringYourTurnGroup && !/^(?:this |it\b|you )/i.test(duringYourTurnGroup[1])) {
    const f = parseObjectFilter(duringYourTurnGroup[1].replace(/^all\s+/i, '').trim())
    const st = f && Object.keys(f).length > 0 ? parseCreatureStaticPredicate(`${duringYourTurnGroup[2]} ${duringYourTurnGroup[3]}`, f) : null
    if (st) {
      ctx.abilities.push({ ...st, condition: { fact: 'yourTurn' } })
      return true
    }
  }
  const asLongAsPrefix = new RegExp(`^as long as (.+?), (?:${SELF_NOUN}|it) (.+)\\.$`, 'i').exec(strippedStatic)
  if (asLongAsPrefix) {
    const cond = parseStaticCondition(asLongAsPrefix[1])
    const st = cond ? parseCreatureStaticPredicate(asLongAsPrefix[2].trim(), 'self') : null
    if (cond && st) {
      ctx.abilities.push({ ...st, condition: cond })
      return true
    }
  }
  const asLongAsAttached = /^as long as (.+?), (?:enchanted|equipped) creature (.+)\.$/i.exec(strippedStatic)
  if (asLongAsAttached && /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)) {
    const cond = parseStaticCondition(asLongAsAttached[1])
    const st = cond ? parseCreatureStaticPredicate(asLongAsAttached[2].trim(), 'attached') : null
    if (cond && st) {
      ctx.abilities.push({ ...st, condition: cond })
      return true
    }
  }
  const asLongAsGroup = /^as long as (.+?), ([^,]+?)\s+(get|have|don't untap.+|lose all abilities)\s*(.*)\.$/i.exec(strippedStatic)
  if (asLongAsGroup && !/^(?:this |it\b|enchanted |equipped |you )/i.test(asLongAsGroup[2])) {
    const cond = parseStaticCondition(asLongAsGroup[1])
    const f = cond ? parseObjectFilter(asLongAsGroup[2].replace(/^all\s+/i, '').trim()) : null
    if (cond && f && Object.keys(f).length > 0) {
      const predRaw = `${asLongAsGroup[3]} ${asLongAsGroup[4]}`.trim()
      const st = parseCreatureStaticPredicate(predRaw, f)
      if (st) {
        ctx.abilities.push({ ...st, condition: cond })
        return true
      }
    }
  }
  const asLongAsSuffix = new RegExp(`^${SELF_NOUN} (.+?) as long as (.+)\\.$`, 'i').exec(strippedStatic)
  if (asLongAsSuffix) {
    const cond = parseStaticCondition(asLongAsSuffix[2])
    const st = cond ? parseCreatureStaticPredicate(asLongAsSuffix[1].trim(), 'self') : null
    if (cond && st) {
      ctx.abilities.push({ ...st, condition: cond })
      return true
    }
  }
  const asLongAsGroupSuffix = /^([^,]+?)\s+(get|have)\s+(.+?)\s+as long as (.+)\.$/i.exec(strippedStatic)
  if (asLongAsGroupSuffix && !/^(?:this |it\b|enchanted |equipped |you )/i.test(asLongAsGroupSuffix[1])) {
    const cond = parseStaticCondition(asLongAsGroupSuffix[4])
    const f = cond ? parseObjectFilter(asLongAsGroupSuffix[1].replace(/^all\s+/i, '').trim()) : null
    const st = cond && f && Object.keys(f).length > 0 ? parseCreatureStaticPredicate(`${asLongAsGroupSuffix[2]} ${asLongAsGroupSuffix[3]}`, f) : null
    if (st) {
      ctx.abilities.push({ ...st, condition: cond })
      return true
    }
  }

  // --- Scaling statics & CDAs ---
  // "This creature gets +N/+M for each <Q>."
  const getsForEach = new RegExp(`^${SELF_NOUN} gets ([+-−]\\d+\\/[+-−]\\d+) for each (.+)\\.$`, 'i').exec(strippedStatic)
  if (getsForEach) {
    const pt = parsePTMod(getsForEach[1])
    const baseQty = parseQuantity(getsForEach[2])
    if (pt && baseQty && pt.power >= 0 && pt.toughness >= 0 && (pt.power > 0 || pt.toughness > 0)) {
      const qty = (n) => (n === 0 ? 0 : n === 1 ? structuredClone(baseQty) : { times: [n, structuredClone(baseQty)] })
      ctx.abilities.push({
        kind: 'static',
        affected: 'self',
        power: qty(pt.power),
        toughness: qty(pt.toughness),
      })
      return true
    }
  }
  // Generalized CDAs via parseQuantity:
  // "~'s power and toughness are each equal to <Q>."
  const cdaBothGen = new RegExp(`^${SELF_NOUN}'s power and toughness are each equal to (.+)\\.$`, 'i').exec(strippedStatic)
  if (cdaBothGen) {
    const qty = parseQuantity(cdaBothGen[1])
    if (qty) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cdaPower: structuredClone(qty), cdaToughness: structuredClone(qty) })
      return true
    }
  }
  // "~'s power is equal to <Q> and its toughness is equal to that number plus 1." (Lhurgoyf pattern!)
  const cdaPlusOne = new RegExp(`^${SELF_NOUN}'s power is equal to (.+?) and its toughness is equal to that number plus (\\d+)\\.$`, 'i').exec(strippedStatic)
  if (cdaPlusOne) {
    const qty = parseQuantity(cdaPlusOne[1])
    const add = Number(cdaPlusOne[2])
    if (qty && add >= 1 && add <= 10) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cdaPower: structuredClone(qty), cdaToughness: { sum: [structuredClone(qty), add] } })
      return true
    }
  }
  const cdaPowerOnlyGen = new RegExp(`^${SELF_NOUN}'s power is equal to (.+)\\.$`, 'i').exec(strippedStatic)
  if (cdaPowerOnlyGen) {
    const qty = parseQuantity(cdaPowerOnlyGen[1])
    if (qty) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cdaPower: qty })
      return true
    }
  }
  const cdaToughOnlyGen = new RegExp(`^${SELF_NOUN}'s toughness is equal to (.+)\\.$`, 'i').exec(strippedStatic)
  if (cdaToughOnlyGen) {
    const qty = parseQuantity(cdaToughOnlyGen[1])
    if (qty) {
      ctx.abilities.push({ kind: 'static', affected: 'self', cdaToughness: qty })
      return true
    }
  }
  // "Creatures your opponents control get -N/-N." / "Creatures your opponents control attack each combat if able."
  if (/^creatures your opponents control attack each combat if able\.$/i.test(strippedStatic)) {
    ctx.abilities.push({ kind: 'static', affected: 'creaturesOpponentsControl', mustAttack: true })
    return true
  }
  const oppCreatures = /^creatures your opponents control (get|have) (.+)\.$/i.exec(strippedStatic)
  if (oppCreatures) {
    const st = parseCreatureStaticPredicate(`${oppCreatures[1]} ${oppCreatures[2]}`, 'creaturesOpponentsControl')
    if (st) {
      ctx.abilities.push(st)
      return true
    }
  }
  // "Each creature you control with a +1/+1 counter on it has <kws>."
  const eachPlusOne = /^each creature you control with a \+1\/\+1 counter on it (gets|has) (.+)\.$/i.exec(strippedStatic)
  if (eachPlusOne) {
    const st = parseCreatureStaticPredicate(`${eachPlusOne[1]} ${eachPlusOne[2]}`, { types: ['Creature'], controller: 'you', counters: { type: '+1/+1', count: { gte: 1 } } })
    if (st) {
      ctx.abilities.push(st)
      return true
    }
  }
  if (new RegExp(`^${SELF_NOUN} can block an additional creature each combat\\.$`, 'i').test(norm)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', canBlockAdditional: 1 })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can block any number of creatures\\.$`, 'i').test(norm)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', canBlockAnyNumber: true })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} can attack as though it didn't have defender\\.$`, 'i').test(norm)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', keywords: ["Can attack as though it didn't have defender"] })
    return true
  }
  if (new RegExp(`^${SELF_NOUN} assigns combat damage equal to its toughness rather than its power\\.$`, 'i').test(norm)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', assignsDamageByToughness: true })
    return true
  }
  if (new RegExp(`^you may have ${SELF_NOUN} assign its combat damage as though it weren't blocked\\.$`, 'i').test(norm)) {
    ctx.abilities.push({ kind: 'static', affected: 'self', assignsDamageAsUnblocked: true })
    return true
  }

  return false
}

/**
 * Parse quoted granted abilities, Aura/Equipment attached creature statics, and lord/anthem statics.
 */
export function tryParseGrantedAndLordStatics(norm, strippedStatic, ctx, { parseStaticCondition }) {
  // --- Quoted granted abilities ("Enchanted creature gets +N/+M and has '<ability>'", "As long as <cond>, this creature has '<ability>'", "Enchanted creature has '<ability>'") ---
  const ptAndGrantQuote = /^(.+?)\s+gets?\s+([+-−]\d+\/[+-−]\d+)\s+and\s+(?:has|have)\s+"([^"]+)"\.?$/i.exec(strippedStatic)
  if (ptAndGrantQuote && ctx.parseGrantedAbility) {
    const subjRaw = ptAndGrantQuote[1].trim()
    const pt = parsePTMod(ptAndGrantQuote[2])
    const innerText = ptAndGrantQuote[3].trim()
    let affected = null
    if (/^(?:enchanted|equipped) (?:creature|land|artifact|permanent)$/i.test(subjRaw) && /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)) {
      affected = 'attached'
    } else if (!/^this /i.test(subjRaw)) {
      const f = parseObjectFilter(subjRaw.replace(/^all\s+/i, '').trim())
      if (f && Object.keys(f).length > 0) affected = f
    }
    if (pt && affected) {
      const granted = ctx.parseGrantedAbility(innerText)
      if (granted && granted.length > 0 && granted.every((a) => a.kind === 'activated' || a.kind === 'triggered')) {
        ctx.abilities.push({ kind: 'static', affected, power: pt.power, toughness: pt.toughness })
        ctx.abilities.push({ kind: 'static', affected, grantAbilities: granted })
        return true
      }
    }
  }
  const condGrantQuote = new RegExp(`^as long as (.+?), (?:${SELF_NOUN}|it) has "([^"]+)"\\.?$`, 'i').exec(strippedStatic)
  if (condGrantQuote && ctx.parseGrantedAbility) {
    const cond = parseStaticCondition(condGrantQuote[1])
    const granted = cond ? ctx.parseGrantedAbility(condGrantQuote[2].trim()) : null
    if (cond && granted && granted.length > 0 && granted.every((a) => a.kind === 'activated' || a.kind === 'triggered')) {
      ctx.abilities.push({ kind: 'static', affected: 'self', condition: cond, grantAbilities: granted })
      return true
    }
  }
  const grantQuote = /^(.+?)\s+(?:has|have)\s+"([^"]+)"\.?$/i.exec(strippedStatic)
  if (grantQuote && ctx.parseGrantedAbility) {
    const subjRaw = grantQuote[1].trim()
    const innerText = grantQuote[2].trim()
    let affected = null
    if (/^(?:enchanted|equipped) (?:creature|land|artifact|permanent)$/i.test(subjRaw) && /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)) {
      affected = 'attached'
    } else if (!/^this /i.test(subjRaw)) {
      const f = parseObjectFilter(subjRaw.replace(/^all\s+/i, '').trim())
      if (f && Object.keys(f).length > 0) affected = f
    }
    if (affected) {
      const granted = ctx.parseGrantedAbility(innerText)
      if (granted && granted.length > 0 && granted.every((a) => a.kind === 'activated' || a.kind === 'triggered')) {
        ctx.abilities.push({ kind: 'static', affected, grantAbilities: granted })
        return true
      }
    }
  }

  // --- Aura / Equipment attached creature statics ---
  const attachedBase = /^(?:enchanted|equipped) creature (.+)\.$/i.exec(norm)
  if (attachedBase && /\b(?:Aura|Equipment)\b/i.test(ctx.typeLine)) {
    const rest = attachedBase[1].trim()
    const staticObj = parseCreatureStaticPredicate(rest, 'attached')
    if (staticObj) {
      ctx.abilities.push(staticObj)
      return true
    }
  }
  if (/^you control enchanted creature\.$/i.test(norm) && /\bAura\b/i.test(ctx.typeLine)) {
    ctx.abilities.push({ kind: 'static', affected: 'attached', gainControl: true })
    return true
  }

  // --- Simple lord / anthem statics ---
  // e.g. "Creatures you control get +1/+1.", "Other Goblin creatures you control get +1/+1 and have haste."
  const groupMatch = /^(other )?(?:(white|blue|black|red|green) )?(?:([A-Z][a-z]+) )?creatures you control (get|have) (.+)\.$/i.exec(norm)
  if (groupMatch) {
    const isOther = Boolean(groupMatch[1])
    const colorWord = groupMatch[2]?.toLocaleLowerCase('en')
    const subtype = groupMatch[3]
    const verb = groupMatch[4].toLocaleLowerCase('en')
    const pred = `${verb} ${groupMatch[5].trim()}`
    const filter = { types: ['Creature'], controller: 'you' }
    if (isOther) filter.another = true
    if (colorWord) filter.hasColor = COLOR_WORD_TO_LETTER[colorWord]
    if (subtype) {
      if (!NON_SUBTYPE_LORD_WORDS.includes(subtype)) {
        filter.subtype = subtype
      } else {
        filter._skip = true
      }
    }
    const staticObj = filter._skip ? null : parseCreatureStaticPredicate(pred, filter)
    if (staticObj) {
      ctx.abilities.push(staticObj)
      return true
    }
  }
  // Filtered lord fallback: e.g. "Enchanted creatures you control get +2/+2.", "Commander creatures you control get +2/+2 and have indestructible."
  const filtGroupMatch = /^([A-Za-z][^.,"]+?\s+you control)\s+(get|have)\s+(.+)\.$/i.exec(norm)
  if (filtGroupMatch && !/^you\b/i.test(filtGroupMatch[1])) {
    const f = parseObjectFilter(filtGroupMatch[1].trim())
    if (f && Object.keys(f).length > 0) {
      const st = parseCreatureStaticPredicate(`${filtGroupMatch[2].toLocaleLowerCase('en')} ${filtGroupMatch[3].trim()}`, f)
      if (st) {
        ctx.abilities.push(st)
        return true
      }
    }
  }

  // "All <Subtype> creatures get +1/+1." / "All creatures get -1/-1."
  const allMatch = /^all (?:(white|blue|black|red|green) )?(?:([A-Z][a-z]+) )?creatures (get|have) (.+)\.$/i.exec(norm)
  if (allMatch) {
    const colorWord = allMatch[1]?.toLocaleLowerCase('en')
    const subtype = allMatch[2]
    const verb = allMatch[3].toLocaleLowerCase('en')
    const pred = `${verb} ${allMatch[4].trim()}`
    const filter = { types: ['Creature'] }
    if (colorWord) filter.hasColor = COLOR_WORD_TO_LETTER[colorWord]
    if (subtype) {
      if (!NON_SUBTYPE_LORD_WORDS.includes(subtype)) {
        filter.subtype = subtype
      } else {
        filter._skip = true
      }
    }
    const staticObj = filter._skip ? null : parseCreatureStaticPredicate(pred, filter)
    if (staticObj) {
      ctx.abilities.push(staticObj)
      return true
    }
  }

  // --- Generalized lord / anthem statics via parseObjectFilter ---
  // e.g. "Other Elves you control get +1/+1.", "Other creatures you control with flying get +1/+1.",
  // "Artifact creatures you control have vigilance.", "All Sliver creatures have flying."
  const genLord = /^(.+?)\s+(get|have)\s+(.+)\.$/i.exec(strippedStatic)
  if (genLord && !/^(?:this |enchanted |equipped |you |each player|all players)/i.test(genLord[1])) {
    const subjRaw = genLord[1].replace(/^all\s+/i, '').trim()
    const filter = parseObjectFilter(subjRaw)
    if (filter && Object.keys(filter).length > 0 && (filter.types?.includes('Creature') || filter.subtype)) {
      const staticObj = parseCreatureStaticPredicate(`${genLord[2]} ${genLord[3]}`, filter)
      if (staticObj) {
        ctx.abilities.push(staticObj)
        return true
      }
    }
  }

  return false
}

export function parseCreatureStaticPredicate(rest, affected) {
  const lower = rest.toLocaleLowerCase('en')

  if (lower === "doesn't untap during its controller's untap step") {
    return { kind: 'static', affected, doesNotUntap: true }
  }
  if (lower === "can't attack") {
    return { kind: 'static', affected, cantAttack: true }
  }
  if (lower === "can't block") {
    return { kind: 'static', affected, keywords: ["Can't block"] }
  }
  if (lower === "can't attack or block") {
    return { kind: 'static', affected, cantAttack: true, keywords: ["Can't block"] }
  }
  if (lower === "can't attack or block, and its activated abilities can't be activated") {
    return { kind: 'static', affected, cantAttack: true, keywords: ["Can't block"], cantBeActivated: {} }
  }
  if (lower === "its activated abilities can't be activated") {
    return { kind: 'static', affected, cantBeActivated: {} }
  }
  const cantBlockByColorPred = /^can't be blocked by (white|blue|black|red|green|artifact) creatures$/i.exec(rest)
  if (cantBlockByColorPred) {
    const kind = cantBlockByColorPred[1].toLocaleLowerCase('en')
    const blockerFilter = COLOR_WORD_TO_LETTER[kind]
      ? { types: ['Creature'], hasColor: COLOR_WORD_TO_LETTER[kind] }
      : { types: ['Artifact', 'Creature'] }
    return { kind: 'static', affected, blockerRestrictions: { blockerFilter } }
  }
  const ptAndGoad = /^gets?\s+([+-−]\d+\/[+-−]\d+)\s+and\s+is\s+goaded$/i.exec(rest)
  if (ptAndGoad) {
    const pt = parsePTMod(ptAndGoad[1])
    if (pt) return { kind: 'static', affected, power: pt.power, toughness: pt.toughness, goaded: true }
  }
  if (lower === 'is goaded') {
    return { kind: 'static', affected, goaded: true }
  }
  if (lower === 'attacks each combat if able') {
    return { kind: 'static', affected, mustAttack: true }
  }
  if (lower === "can't be blocked") {
    return { kind: 'static', affected, keywords: ["Can't be blocked"] }
  }
  if (lower === 'loses all abilities') {
    return { kind: 'static', affected, loseAllAbilities: true }
  }
  if (lower === 'must be blocked if able') {
    return { kind: 'static', affected, keywords: ['Must be blocked if able'] }
  }
  if (lower === "can attack as though it didn't have defender") {
    return { kind: 'static', affected, keywords: ["Can attack as though it didn't have defender"] }
  }
  if (lower === 'all creatures able to block it do so') {
    return { kind: 'static', affected, keywords: ['All creatures able to block it do so'] }
  }
  const basePtKw = /^has base power and toughness (\d+)\/(\d+)(?: and (?:has )?(.+))?$/i.exec(rest)
  if (basePtKw) {
    const bp = Number(basePtKw[1])
    const bt = Number(basePtKw[2])
    if (bp >= 0 && bp <= 99 && bt >= 0 && bt <= 99) {
      if (!basePtKw[3]) return { kind: 'static', affected, basePower: bp, baseToughness: bt }
      if (/^loses all abilities$/i.test(basePtKw[3].trim())) {
        return { kind: 'static', affected, basePower: bp, baseToughness: bt, loseAllAbilities: true }
      }
      const kws = parseStaticKeywordList(basePtKw[3])
      if (kws) return { kind: 'static', affected, basePower: bp, baseToughness: bt, keywords: kws }
    }
  }
  const cantBlockExceptPred = /^can't be blocked except by (.+)$/i.exec(rest)
  if (cantBlockExceptPred) {
    const allowed = parseObjectFilter(cantBlockExceptPred[1])
    if (allowed && Object.keys(allowed).length > 0) {
      return { kind: 'static', affected, blockerRestrictions: { blockerFilter: { not: allowed } } }
    }
  }
  const cantBlockByPred = /^can't be blocked by (.+)$/i.exec(rest)
  if (cantBlockByPred) {
    const blockerFilter = parseObjectFilter(cantBlockByPred[1])
    if (blockerFilter && Object.keys(blockerFilter).length > 0) {
      return { kind: 'static', affected, blockerRestrictions: { blockerFilter } }
    }
  }
  // 3-part comma+and Aura/Equipment predicates: "gets +3/+3, must be blocked if able, and is goaded"
  const threePart = /^gets?\s+([+-−]\d+\/[+-−]\d+),\s+([^,]+),\s+and\s+(.+)$/i.exec(rest)
  if (threePart) {
    const pt = parsePTMod(threePart[1])
    const p1 = parseCreatureStaticPredicate(threePart[2].trim(), affected)
    const p2 = parseCreatureStaticPredicate(threePart[3].trim(), affected)
    if (pt && p1 && p2) {
      const merged = { ...p1, ...p2, kind: 'static', affected, power: pt.power, toughness: pt.toughness }
      if (p1.keywords && p2.keywords) merged.keywords = [...new Set([...p1.keywords, ...p2.keywords])]
      return merged
    }
  }

  // "gets +N/+M and has <keywords>" / "get +N/+M and have <keywords>"
  const ptAndKw = /^gets?\s+([+-−]\d+\/[+-−]\d+)\s+and\s+(?:has|have)\s+(.+)$/i.exec(rest)
  if (ptAndKw) {
    const pt = parsePTMod(ptAndKw[1])
    const kws = parseStaticKeywordList(ptAndKw[2])
    if (pt && kws) return { kind: 'static', affected, power: pt.power, toughness: pt.toughness, keywords: kws }
  }

  // "gets +N/+M and loses all abilities"
  const ptAndLoseAll = /^gets?\s+([+-−]\d+\/[+-−]\d+)\s+and\s+loses?\s+all abilities$/i.exec(rest)
  if (ptAndLoseAll) {
    const pt = parsePTMod(ptAndLoseAll[1])
    if (pt) return { kind: 'static', affected, power: pt.power, toughness: pt.toughness, loseAllAbilities: true }
  }

  // "gets +N/+M and can't attack/block/be blocked"
  const ptAndRestr = /^gets?\s+([+-−]\d+\/[+-−]\d+)\s+and\s+(can't attack|can't block|can't attack or block|can't be blocked|attacks each combat if able|must be blocked if able)$/i.exec(rest)
  if (ptAndRestr) {
    const pt = parsePTMod(ptAndRestr[1])
    const extra = parseCreatureStaticPredicate(ptAndRestr[2], affected)
    if (pt && extra) return { ...extra, power: pt.power, toughness: pt.toughness }
  }

  // "gets +N/+M"
  const ptOnly = /^gets?\s+([+-−]\d+\/[+-−]\d+)$/i.exec(rest)
  if (ptOnly) {
    const pt = parsePTMod(ptOnly[1])
    if (pt) return { kind: 'static', affected, power: pt.power, toughness: pt.toughness }
  }

  // "has <keywords>" / "have <keywords>"
  const kwOnly = /^(?:has|have)\s+(.+)$/i.exec(rest)
  if (kwOnly) {
    const kws = parseStaticKeywordList(kwOnly[1])
    if (kws) return { kind: 'static', affected, keywords: kws }
  }

  return null
}
