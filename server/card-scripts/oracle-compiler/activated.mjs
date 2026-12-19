// Clean-room compositional activated ability & planeswalker loyalty parser for Scryfall Oracle text.
// Compiles "<Cost>: <Effect / Mana> [Restriction]" into validated native `{ kind: 'activated', ... }`.

import { MANA_SYMBOL_TO_COLOR, parseActivatedManaCost, parseSmallInt } from './mana.mjs'
import { normalizeSelfRef, parseQuantity, parseStaticCondition, stripAbilityWord } from './statics.mjs'
import { parseObjectFilter } from './filters.mjs'
import { compileEffectBlock } from './effects.mjs'

const SELF_NOUN = '(?:this (?:creature|artifact|enchantment|planeswalker|permanent|aura|equipment|card))'

const MANA_COLORS_ALL = ['white', 'blue', 'black', 'red', 'green']

const COST_COUNTER_TYPES = Object.freeze({
  '+1/+1': '+1/+1',
  '-1/-1': '-1/-1',
  '−1/−1': '-1/-1',
  charge: 'charge',
  oil: 'oil',
  time: 'time',
  spore: 'spore',
  storage: 'storage',
  ki: 'ki',
  quest: 'quest',
  brick: 'brick',
  energy: 'energy',
  loyalty: 'loyalty',
  fade: 'fade',
  divinity: 'divinity',
  verse: 'verse',
  luck: 'luck',
  arrow: 'arrow',
  gold: 'gold',
  mining: 'mining',
  pressure: 'pressure',
  wish: 'wish',
  study: 'study',
  page: 'page',
  slime: 'slime',
  blood: 'blood',
  soul: 'soul',
  omen: 'omen',
  fuse: 'fuse',
  egg: 'egg',
  net: 'net',
  seed: 'seed',
  pin: 'pin',
  growth: 'growth',
  ice: 'ice',
  credit: 'credit',
  rust: 'rust',
  matrix: 'matrix',
  gem: 'gem',
  feather: 'feather',
  lore: 'lore',
  age: 'age',
  depletion: 'depletion',
  velocity: 'velocity',
  level: 'level',
  hatchling: 'hatchling',
  muster: 'muster',
  slumber: 'slumber',
  flood: 'flood',
  acorn: 'acorn',
  bounty: 'bounty',
  doom: 'doom',
  hoofprint: 'hoofprint',
  incubation: 'incubation',
  landmark: 'landmark',
  mire: 'mire',
  petal: 'petal',
  scream: 'scream',
  sleep: 'sleep',
  strife: 'strife',
  tide: 'tide',
  treasure: 'treasure',
  vitality: 'vitality',
  winch: 'winch',
})

/**
 * Parse a mana-production body like:
 *  - "Add {G}." / "Add {C}{C}."
 *  - "Add {W} or {U}." / "Add {W}, {U}, or {B}."
 *  - "Add one mana of any color." / "Add two mana of any one color."
 *  - "Add two mana in any combination of colors."
 * Returns validated `mana` object or `null`.
 */
function parseManaProductionBody(body) {
  // Optional trailing mana spend restriction ("This mana can't be spent to cast a nonartifact spell.")
  let manaBody = body.trim()
  let spellRestriction = null
  if (/\s*This mana can't be spent to cast a nonartifact spell\.$/i.test(manaBody)) {
    spellRestriction = 'powerstone'
    manaBody = manaBody.replace(/\s*This mana can't be spent to cast a nonartifact spell\.$/i, '').trim()
  }
  const s = manaBody.replace(/\.$/, '')
  const withRestr = (m) => (m && spellRestriction ? { ...m, spellRestriction } : m)

  // "Add {W}{W}" or "Add {C}" (single homogeneous symbol repeated 1..10 times)
  const symMatch = /^add\s+((?:\{[WUBRGC]\})+)$/i.exec(s)
  if (symMatch) {
    const syms = [...symMatch[1].matchAll(/\{([WUBRGC])\}/g)].map((m) => MANA_SYMBOL_TO_COLOR[m[1]])
    if (syms.length > 0 && syms.length <= 10) {
      const unique = [...new Set(syms)]
      if (unique.length === 1) {
        return withRestr({ colors: unique, amount: syms.length })
      }
      // Mixed fixed mana like "Add {R}{G}" -> each color once if all distinct!
      if (unique.length === syms.length) {
        return withRestr({ colors: unique, amount: 1, each: true })
      }
    }
  }

  // "Add {W} or {U}" / "Add {W}, {U}, or {B}"
  const orMatch = /^add\s+(\{[WUBRGC]\}(?:,\s*\{[WUBRGC]\})*,?\s+or\s+\{[WUBRGC]\})$/i.exec(s)
  if (orMatch) {
    const colors = [...new Set([...orMatch[1].matchAll(/\{([WUBRGC])\}/g)].map((m) => MANA_SYMBOL_TO_COLOR[m[1]]))]
    if (colors.length >= 2) return withRestr({ colors, amount: 1 })
  }

  // "Add one mana of any color" / "Add two mana of any one color"
  const anyOne = /^add\s+(one|two|three|four|five|\d+)\s+mana\s+of\s+any(?:\s+one)?\s+color$/i.exec(s)
  if (anyOne) {
    const amount = parseSmallInt(anyOne[1], { min: 1, max: 10 })
    if (amount !== null) return withRestr({ colors: [...MANA_COLORS_ALL], amount })
  }

  // "Add two mana in any combination of colors"
  const anyCombo = /^add\s+(two|three|four|five|\d+)\s+mana\s+in\s+any\s+combination\s+of\s+colors$/i.exec(s)
  if (anyCombo) {
    const amount = parseSmallInt(anyCombo[1], { min: 2, max: 10 })
    if (amount !== null) return withRestr({ colors: [...MANA_COLORS_ALL], amount, combination: true })
  }

  // "Add {G} for each <Q>" (dynamic mana ability, e.g. Elvish Archdruid / Priest of Titania)
  const forEachMana = /^add\s+\{([WUBRGC])\}\s+for each\s+(.+)$/i.exec(s)
  if (forEachMana) {
    const color = MANA_SYMBOL_TO_COLOR[forEachMana[1].toUpperCase()]
    const qty = parseQuantity(forEachMana[2])
    if (color && qty) {
      return withRestr({ colors: [color], amount: { quantity: qty } })
    }
  }

  // "Add an amount of {R} equal to <Q>"
  const equalMana = /^add an amount of \{([WUBRGC])\} equal to (.+)$/i.exec(s)
  if (equalMana) {
    const color = MANA_SYMBOL_TO_COLOR[equalMana[1].toUpperCase()]
    const qty = parseQuantity(equalMana[2])
    if (color && qty) {
      return withRestr({ colors: [color], amount: { quantity: qty } })
    }
  }

  return null
}

/**
 * Parse a comma-separated activated ability cost string into
 * `{ cost, costParts?, exileSource?, discardSource?, activationZone?, hasX }`.
 */
function parseActivatedCost(rawCost, ctx) {
  const norm = normalizeSelfRef(rawCost, ctx).trim()

  // Planeswalker loyalty cost: "+1", "+2", "0", "−3", "-3", "−X"
  if (/\bPlaneswalker\b/i.test(ctx.typeLine)) {
    const loyMatch = /^([+−-]?)(\d+|X)$/.exec(norm)
    if (loyMatch) {
      if (loyMatch[2] === 'X' && (loyMatch[1] === '−' || loyMatch[1] === '-')) {
        return { cost: { loyalty: 0, loyaltyX: true }, sorcerySpeed: true, hasX: true }
      }
      if (/^\d+$/.test(loyMatch[2])) {
        const sign = (loyMatch[1] === '−' || loyMatch[1] === '-') ? -1 : 1
        const val = sign * Number(loyMatch[2])
        if (val >= -99 && val <= 99) {
          return { cost: { loyalty: val }, sorcerySpeed: true, hasX: false }
        }
      }
    }
  }

  const parts = norm.split(/,\s+/).map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return null

  const cost = {}
  const costParts = []
  let additionalPermanentCost = null
  let allowSourceAdditionalCost
  let exileSource = false
  let discardSource = false
  let activationZone = null
  let hasX = false
  const SIMPLE_PERM_FILTERS = new Set(['creature', 'artifact', 'land'])

  for (const part of parts) {
    if (part === '{T}') {
      if (cost.tap) return null
      cost.tap = true
      continue
    }
    if (part === '{Q}') {
      if (cost.untapSource) return null
      cost.untapSource = true
      continue
    }
    if (/^(?:\{[^}]+\})+$/.test(part)) {
      if (cost.manaCost) return null
      const parsedMana = parseActivatedManaCost(part)
      if (!parsedMana) return null
      Object.assign(cost, parsedMana)
      if (parsedMana.manaX) hasX = true
      continue
    }
    if (new RegExp(`^sacrifice ${SELF_NOUN}$`, 'i').test(part)) {
      if (cost.sacrificeSelf) return null
      cost.sacrificeSelf = true
      continue
    }
    const sacOther = /^sacrifice (a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|\d+) (.+)$/i.exec(part)
    if (sacOther) {
      const isAnother = sacOther[1].toLocaleLowerCase('en') === 'another'
      const count = isAnother ? 1 : parseSmallInt(sacOther[1], { min: 1, max: 10 })
      const nounLower = sacOther[2].trim().toLocaleLowerCase('en')
      if (count === 1 && !additionalPermanentCost && SIMPLE_PERM_FILTERS.has(nounLower)) {
        additionalPermanentCost = { action: 'sacrifice', filter: nounLower, count: 1 }
        if (isAnother) allowSourceAdditionalCost = false
        continue
      }
      const filter = parseObjectFilter(sacOther[2])
      if (count !== null && filter) {
        costParts.push({ sacrifice: { filter: isAnother ? { ...filter, another: true } : filter, count } })
        continue
      }
    }
    if (/^discard a card at random$/i.test(part)) {
      costParts.push({ discard: { count: 1, random: true } })
      continue
    }
    if (/^discard a card$/i.test(part)) {
      if (cost.discardCostCount) return null
      cost.discardCostCount = 1
      continue
    }
    const discN = /^discard (two|three|four|five|\d+) cards?$/i.exec(part)
    if (discN) {
      const count = parseSmallInt(discN[1], { min: 1, max: 10 })
      if (count !== null) {
        costParts.push({ discard: { count } })
        continue
      }
    }
    const discFilter = /^discard (?:a|an) (.+?) card$/i.exec(part)
    if (discFilter) {
      const filter = parseObjectFilter(discFilter[1], { allowCardWord: true })
      if (filter && Object.keys(filter).length > 0) {
        costParts.push({ discard: { filter, count: 1 } })
        continue
      }
    }
    if (/^discard this card$/i.test(part)) {
      discardSource = true
      activationZone = 'hand'
      continue
    }
    if (/^exile this card from your graveyard$/i.test(part)) {
      exileSource = true
      activationZone = 'graveyard'
      continue
    }
    if (new RegExp(`^exile ${SELF_NOUN}$`, 'i').test(part)) {
      exileSource = true
      continue
    }
    const exileGy = /^exile (a|an|one|two|three|four|five|\d+) (.+?) cards? from your graveyard$/i.exec(part)
    if (exileGy) {
      const count = parseSmallInt(exileGy[1], { min: 1, max: 10 })
      const filter = parseObjectFilter(exileGy[2], { allowCardWord: true })
      if (count !== null && filter) {
        costParts.push({ exileFromGraveyard: { filter, count } })
        continue
      }
    }
    const exileGyAny = /^exile (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+) (other )?cards? from your graveyard$/i.exec(part)
    if (exileGyAny) {
      const count = parseSmallInt(exileGyAny[1], { min: 1, max: 10 })
      if (count !== null) {
        costParts.push({ exileFromGraveyard: { filter: exileGyAny[2] ? { another: true } : {}, count } })
        continue
      }
    }
    const payLife = /^pay (\d+) life$/i.exec(part)
    if (payLife) {
      const life = Number(payLife[1])
      if (life >= 1 && life <= 999 && !cost.life) {
        cost.life = life
        continue
      }
    }
    const payEnergy = /^pay ((?:\{E\})+)$/i.exec(part)
    if (payEnergy) {
      const energy = (payEnergy[1].match(/\{E\}/g) ?? []).length
      if (energy >= 1 && energy <= 99 && !cost.energy) {
        cost.energy = energy
        continue
      }
    }
    // "Remove N quest counters from this enchantment and sacrifice it" (Zendikar Quest cycle)
    const remAndSac = new RegExp(`^remove (a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+) ([a-z ]+?) counters? from ${SELF_NOUN} and sacrifice (?:it|${SELF_NOUN})$`, 'i').exec(part)
    if (remAndSac) {
      const rawKind = remAndSac[2].trim().toLocaleLowerCase('en')
      const counterType = COST_COUNTER_TYPES[rawKind]
      const amount = parseSmallInt(remAndSac[1], { min: 1, max: 99 })
      if (counterType && amount !== null && !cost.removeCounter && !cost.sacrificeSelf) {
        cost.removeCounter = { counterType, amount }
        cost.sacrificeSelf = true
        continue
      }
    }
    const remCnt = new RegExp(`^remove (a|an|one|two|three|four|five|\\d+|X) ([+-−]\\d+\\/[+-−]\\d+|[a-z ]+?) counters? from ${SELF_NOUN}$`, 'i').exec(part)
    if (remCnt) {
      const rawKind = remCnt[2].trim().toLocaleLowerCase('en')
      const counterType = COST_COUNTER_TYPES[rawKind]
      const amount = /^X$/i.test(remCnt[1]) ? 'x' : parseSmallInt(remCnt[1], { min: 1, max: 99 })
      if (counterType && amount !== null && !cost.removeCounter) {
        cost.removeCounter = { counterType, amount }
        if (amount === 'x') hasX = true
        continue
      }
    }
    const tapUntapped = /^tap (a|an|another|one|two|three|four|five|\d+) untapped (.+)$/i.exec(part)
    if (tapUntapped) {
      const isAnother = tapUntapped[1].toLocaleLowerCase('en') === 'another'
      const count = isAnother ? 1 : parseSmallInt(tapUntapped[1], { min: 1, max: 10 })
      const nounClean = tapUntapped[2].trim().replace(/\s+you control$/i, '').toLocaleLowerCase('en')
      if (count === 1 && !additionalPermanentCost && nounClean === 'creature') {
        additionalPermanentCost = { action: 'tap', filter: 'creature', count: 1 }
        if (isAnother) allowSourceAdditionalCost = false
        continue
      }
      const filter = parseObjectFilter(tapUntapped[2])
      if (count !== null && filter) {
        costParts.push({ tapUntapped: { filter: isAnother ? { ...filter, another: true } : filter, count } })
        continue
      }
    }
    if (new RegExp(`^return ${SELF_NOUN} to its owner's hand$`, 'i').test(part)) {
      if (cost.returnSourceToHand) return null
      cost.returnSourceToHand = true
      continue
    }
    const retOther = /^return (a|an|one|two|three|\d+) (.+?) to (?:its owner's|their owners') hands?$/i.exec(part)
    if (retOther) {
      const count = parseSmallInt(retOther[1], { min: 1, max: 5 })
      const filter = parseObjectFilter(retOther[2])
      if (count !== null && filter) {
        costParts.push({ returnToHand: { filter, count } })
        continue
      }
    }
    if (new RegExp(`^exert ${SELF_NOUN}$`, 'i').test(part)) {
      if (cost.exert) return null
      cost.exert = true
      continue
    }
    // Unrecognized cost part -> fail closed!
    return null
  }

  if (Object.keys(cost).length === 0 && costParts.length === 0 && !additionalPermanentCost && !exileSource && !discardSource) return null
  if (costParts.length > 4) return null

  return {
    cost,
    ...(costParts.length > 0 ? { costParts } : {}),
    ...(additionalPermanentCost ? { additionalPermanentCost } : {}),
    ...(allowSourceAdditionalCost === false ? { allowSourceAdditionalCost: false } : {}),
    ...(exileSource ? { exileSource: true } : {}),
    ...(discardSource ? { discardSource: true } : {}),
    ...(activationZone ? { activationZone } : {}),
    hasX,
  }
}

/**
 * Strip trailing activation restriction sentences from an activated ability body.
 */
function stripRestrictions(rawBody, ctx) {
  let body = rawBody.trim()
  let sorcerySpeed = false
  let oncePerTurn = false
  let maxPerTurn = null
  let anyPlayer = false
  let restriction = null
  let activationZone = null

  let changed = true
  while (changed) {
    changed = false
    if (/\s*Activate only as a sorcery\.$/i.test(body)) {
      sorcerySpeed = true
      body = body.replace(/\s*Activate only as a sorcery\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only once each turn\.$/i.test(body)) {
      oncePerTurn = true
      body = body.replace(/\s*Activate only once each turn\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate no more than twice each turn\.$/i.test(body)) {
      restriction = { ...(restriction ?? {}), perTurn: 2 }
      body = body.replace(/\s*Activate no more than twice each turn\.$/i, '').trim()
      changed = true
    } else if (/\s*Any player may activate this ability\.$/i.test(body)) {
      anyPlayer = true
      body = body.replace(/\s*Any player may activate this ability\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only during your turn, before attackers are declared\.$/i.test(body)) {
      restriction = {
        ...(restriction ?? {}),
        condition: { fact: 'yourTurn' },
        steps: ['untap', 'upkeep', 'draw', 'precombatMain', 'beginningOfCombat'],
        firstCombat: true,
      }
      body = body.replace(/\s*Activate only during your turn, before attackers are declared\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only during your upkeep\.$/i.test(body)) {
      restriction = { ...(restriction ?? {}), condition: { fact: 'yourTurn' }, steps: ['upkeep'] }
      body = body.replace(/\s*Activate only during your upkeep\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only during your turn\.$/i.test(body)) {
      restriction = { ...(restriction ?? {}), condition: { fact: 'yourTurn' } }
      body = body.replace(/\s*Activate only during your turn\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only during combat\.$/i.test(body)) {
      restriction = { ...(restriction ?? {}), condition: { fact: 'duringCombat' } }
      body = body.replace(/\s*Activate only during combat\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only if this creature is attacking\.$/i.test(normalizeSelfRef(body, ctx))) {
      restriction = { ...(restriction ?? {}), condition: { objects: { source: true }, match: { attacking: true } } }
      body = body.replace(/\s*Activate only if .+ is attacking\.$/i, '').trim()
      changed = true
    } else if (/\s*Activate only from your graveyard\.$/i.test(body)) {
      activationZone = 'graveyard'
      body = body.replace(/\s*Activate only from your graveyard\.$/i, '').trim()
      changed = true
    } else {
      const actIf = /\s*Activate only if ([^.]+)\.$/i.exec(body)
      if (actIf) {
        const cond = parseStaticCondition(actIf[1])
        if (cond) {
          restriction = { ...(restriction ?? {}), condition: cond }
          body = body.slice(0, actIf.index).trim()
          changed = true
        }
      }
    }
  }

  return { body, sorcerySpeed, oncePerTurn, maxPerTurn, anyPlayer, restriction, activationZone }
}

/**
 * Attempt to parse a single Oracle line as an activated ability.
 * Returns `{ kind: 'activated', ... }` or `null`.
 */
export function tryParseActivatedLine(line, ctx) {
  if (!ctx.isPermanent) return null
  const trimmed = line.trim()
  // Power-up — {cost}: <effect>
  const powerUpMatch = /^Power-up\s+—\s+((?:\{[^}]+\})+):\s+(.+)$/i.exec(trimmed)
  if (powerUpMatch) {
    const parsedMana = parseActivatedManaCost(powerUpMatch[1])
    if (parsedMana && !parsedMana.hybridMana && !parsedMana.phyrexianMana) {
      const compiled = compileEffectBlock(powerUpMatch[2], { ...ctx, hasX: parsedMana.manaX === true })
      if (compiled && !compiled.targets) {
        return {
          kind: 'powerUp',
          cost: { manaCost: parsedMana.manaCost, ...(parsedMana.manaX ? { manaX: true } : {}) },
          effect: compiled.effect,
        }
      }
    }
  }

  // Boast — {cost}: <effect> (only on creatures; emits native kind: 'boast')
  const boastMatch = /^Boast\s+—\s+((?:\{[^}]+\})+):\s+(.+)$/i.exec(trimmed)
  if (boastMatch && /\bCreature\b/i.test(ctx.typeLine)) {
    const parsedMana = parseActivatedManaCost(boastMatch[1])
    if (parsedMana && !parsedMana.hybridMana && !parsedMana.phyrexianMana) {
      const compiled = compileEffectBlock(boastMatch[2], { ...ctx, hasX: parsedMana.manaX === true })
      if (compiled) {
        return {
          kind: 'boast',
          cost: { manaCost: parsedMana.manaCost, ...(parsedMana.manaX ? { manaX: true } : {}) },
          ...compiled,
        }
      }
    }
    return null
  }

  // Exhaust — <cost>: <effect> (emits exhaust: true)
  let isExhaust = false
  let workLine = trimmed
  const exhaustMatch = /^Exhaust\s+—\s+(.+)$/i.exec(trimmed)
  if (exhaustMatch) {
    isExhaust = true
    workLine = exhaustMatch[1].trim()
  } else {
    // Strip CR 207.2c/d ability/flavor words while preserving Forecast / Max speed / Boast / Exhaust.
    workLine = stripAbilityWord(trimmed)
  }

  const colonIdx = workLine.indexOf(':')
  if (colonIdx <= 0) return null

  const costRaw = workLine.slice(0, colonIdx).trim()
  const bodyRaw = workLine.slice(colonIdx + 1).trim()
  if (!costRaw || !bodyRaw) return null
  // Guard: cost part should not contain a sentence period or quotes
  if (costRaw.includes('.') || costRaw.includes('"')) return null

  const parsedCost = parseActivatedCost(costRaw, ctx)
  if (!parsedCost) return null

  const restr = stripRestrictions(bodyRaw, ctx)
  if (!restr.body) return null

  const sorcerySpeed = parsedCost.sorcerySpeed || restr.sorcerySpeed
  let activationZone = parsedCost.activationZone ?? restr.activationZone

  // Detect implicit graveyard activation ("{1}{B}: Return this card from your graveyard to your hand.")
  if (!activationZone && /^return this card from your graveyard to /i.test(restr.body)) {
    activationZone = 'graveyard'
  }

  // 1. Mana ability? (Only when no loyalty cost, no graveyard zone, no energy cost, no phyrexian mana)
  if (parsedCost.cost.loyalty === undefined && !activationZone && !parsedCost.cost.energy && !parsedCost.cost.phyrexianMana) {
    const mana = parseManaProductionBody(restr.body)
    if (mana) {
      return {
        kind: 'activated',
        cost: parsedCost.cost,
        ...(parsedCost.costParts ? { costParts: parsedCost.costParts } : {}),
        ...(parsedCost.additionalPermanentCost ? { additionalPermanentCost: parsedCost.additionalPermanentCost } : {}),
        ...(parsedCost.allowSourceAdditionalCost === false ? { allowSourceAdditionalCost: false } : {}),
        ...(parsedCost.exileSource ? { exileSource: true } : {}),
        ...(sorcerySpeed ? { sorcerySpeed: true } : {}),
        ...(isExhaust ? { exhaust: true } : {}),
    ...(restr.oncePerTurn ? { oncePerTurn: true } : {}),
        ...(restr.restriction ? { restriction: restr.restriction } : {}),
        mana,
      }
    }
  }

  // 2. Effect ability
  const effectCtx = { ...ctx, hasX: parsedCost.hasX }
  const compiled = compileEffectBlock(restr.body, effectCtx)
  if (!compiled) return null

  return {
    kind: 'activated',
    cost: parsedCost.cost,
    ...(parsedCost.costParts ? { costParts: parsedCost.costParts } : {}),
    ...(parsedCost.additionalPermanentCost ? { additionalPermanentCost: parsedCost.additionalPermanentCost } : {}),
    ...(parsedCost.allowSourceAdditionalCost === false ? { allowSourceAdditionalCost: false } : {}),
    ...(parsedCost.exileSource ? { exileSource: true } : {}),
    ...(parsedCost.discardSource ? { discardSource: true } : {}),
    ...(activationZone ? { activationZone } : {}),
    ...(sorcerySpeed ? { sorcerySpeed: true } : {}),
    ...(isExhaust ? { exhaust: true } : {}),
    ...(restr.oncePerTurn ? { oncePerTurn: true } : {}),
    ...(restr.anyPlayer ? { anyPlayer: true } : {}),
    ...(restr.restriction ? { restriction: restr.restriction } : {}),
    ...compiled,
  }
}
