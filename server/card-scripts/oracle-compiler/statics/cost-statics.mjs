// Cost-related static abilities and spell/permanent casting cost facts:
// cantBeCountered, alternative costs, self cost reductions, additional costs,
// static spell cost increases/reductions, and opponent target tax.

import { COLOR_WORD_TO_LETTER, parsePlainManaCost, parseSmallInt } from '../mana.mjs'
import { parseObjectFilter } from '../filters.mjs'

const SELF_NOUN = '(?:this (?:creature|artifact|enchantment|planeswalker|permanent|spell))'

/**
 * Parse spell/permanent casting facts and self-cost modifiers (applies to both
 * permanents and instants/sorceries).
 */
export function tryParseSpellCastFactsAndCosts(norm, strippedNorm, ctx, { parseStaticCondition }) {
  // --- Spell/permanent casting fact: "This spell can't be countered." ---
  if (/^this spell can't be countered\.$/i.test(norm)) {
    if (ctx.isPermanent) { ctx.permanentSpell.cantBeCountered = true; return true }
    if (ctx.isInstantOrSorcery) { ctx.spellExtras.cantBeCountered = true; return true }
  }

  // --- Alternative mana cost ("You may pay {W}{U}{B}{R}{G} rather than pay this spell's mana cost.") ---
  const altManaCost = /^you may pay ((?:\{[^}]+\})+) rather than pay this spell's mana cost\.$/i.exec(strippedNorm)
  if (altManaCost) {
    const mana = parsePlainManaCost(altManaCost[1])
    if (mana) {
      const alt = { id: 'altCost', parts: [{ mana }] }
      if (ctx.isPermanent) { ctx.permanentSpell.alternativeCosts = [...(ctx.permanentSpell.alternativeCosts ?? []), alt]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.alternativeCosts = [...(ctx.spellExtras.alternativeCosts ?? []), alt]; return true }
    }
  }

  // --- Spell / Permanent self cost reductions ("This spell costs {N} less to cast ...") ---
  const selfCostRedCond = /^this spell costs \{(\d+)\} less to cast if (.+)\.$/i.exec(norm)
  if (selfCostRedCond) {
    const amount = Number(selfCostRedCond[1])
    const condRaw = selfCostRedCond[2].trim()
    if (amount >= 1 && amount <= 20) {
      let change = null
      const ifTgt = /^it targets (?:a|an) (.+)$/i.exec(condRaw)
      if (ifTgt) {
        const filter = parseObjectFilter(ifTgt[1])
        if (filter) change = { amount, ifTarget: filter }
      } else {
        const cond = parseStaticCondition(condRaw)
        if (cond) change = { amount, condition: cond }
      }
      if (change) {
        if (ctx.isPermanent) { ctx.permanentSpell.costReductions = [...(ctx.permanentSpell.costReductions ?? []), change]; return true }
        if (ctx.isInstantOrSorcery) { ctx.spellExtras.costReductions = [...(ctx.spellExtras.costReductions ?? []), change]; return true }
      }
    }
  }
  const selfCostRedForEach = /^this spell costs \{(\d+)\} less to cast for each (.+)\.$/i.exec(norm)
  if (selfCostRedForEach) {
    const unit = Number(selfCostRedForEach[1])
    const rawThing = selfCostRedForEach[2].trim()
    if (unit >= 1 && unit <= 5) {
      let qty = null
      const gyCount = /^(.+?) card in your graveyard$/i.exec(rawThing)
      if (gyCount) {
        const filter = parseObjectFilter(gyCount[1], { allowCardWord: true })
        if (filter) qty = { graveyardCount: { players: 'you', where: filter } }
      } else {
        const filter = parseObjectFilter(rawThing)
        if (filter && Object.keys(filter).length > 0) qty = { count: filter }
      }
      if (qty) {
        const amount = unit === 1 ? qty : { times: [unit, qty] }
        const change = { amount }
        if (ctx.isPermanent) { ctx.permanentSpell.costReductions = [...(ctx.permanentSpell.costReductions ?? []), change]; return true }
        if (ctx.isInstantOrSorcery) { ctx.spellExtras.costReductions = [...(ctx.spellExtras.costReductions ?? []), change]; return true }
      }
    }
  }

  // --- Spell / Permanent additional costs ---
  const addCostSac = /^as an additional cost to cast this spell, sacrifice (a|an|one|two|three|\d+) (.+)\.$/i.exec(norm)
  if (addCostSac) {
    const count = parseSmallInt(addCostSac[1], { min: 1, max: 10 })
    const filter = parseObjectFilter(addCostSac[2])
    if (count !== null && filter) {
      const part = { sacrifice: { filter, count } }
      if (ctx.isPermanent) { ctx.permanentSpell.additionalCosts = [...(ctx.permanentSpell.additionalCosts ?? []), part]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.additionalCosts = [...(ctx.spellExtras.additionalCosts ?? []), part]; return true }
    }
  }
  const addCostDisc = /^as an additional cost to cast this spell, discard (a|an|one|two|three|\d+) cards?\.$/i.exec(norm)
  if (addCostDisc) {
    const count = parseSmallInt(addCostDisc[1], { min: 1, max: 10 })
    if (count !== null) {
      const part = { discard: { count } }
      if (ctx.isPermanent) { ctx.permanentSpell.additionalCosts = [...(ctx.permanentSpell.additionalCosts ?? []), part]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.additionalCosts = [...(ctx.spellExtras.additionalCosts ?? []), part]; return true }
    }
  }
  const addCostLife = /^as an additional cost to cast this spell, pay (\d+) life\.$/i.exec(norm)
  if (addCostLife) {
    const life = Number(addCostLife[1])
    if (life >= 1 && life <= 99) {
      const part = { payLife: life }
      if (ctx.isPermanent) { ctx.permanentSpell.additionalCosts = [...(ctx.permanentSpell.additionalCosts ?? []), part]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.additionalCosts = [...(ctx.spellExtras.additionalCosts ?? []), part]; return true }
    }
  }
  const addCostExileGy = /^as an additional cost to cast this spell, exile (a|an|one|two|three|\d+) (.+?) cards? from your graveyard\.$/i.exec(norm)
  if (addCostExileGy) {
    const count = parseSmallInt(addCostExileGy[1], { min: 1, max: 10 })
    const filter = parseObjectFilter(addCostExileGy[2], { allowCardWord: true })
    if (count !== null && filter) {
      const part = { exileFromGraveyard: { filter, count } }
      if (ctx.isPermanent) { ctx.permanentSpell.additionalCosts = [...(ctx.permanentSpell.additionalCosts ?? []), part]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.additionalCosts = [...(ctx.spellExtras.additionalCosts ?? []), part]; return true }
    }
  }
  const addCostTap = /^as an additional cost to cast this spell, tap (a|an|one|two|three|\d+) untapped (.+)\.$/i.exec(norm)
  if (addCostTap) {
    const count = parseSmallInt(addCostTap[1], { min: 1, max: 10 })
    const filter = parseObjectFilter(addCostTap[2])
    if (count !== null && filter) {
      const part = { tapUntapped: { filter, count } }
      if (ctx.isPermanent) { ctx.permanentSpell.additionalCosts = [...(ctx.permanentSpell.additionalCosts ?? []), part]; return true }
      if (ctx.isInstantOrSorcery) { ctx.spellExtras.additionalCosts = [...(ctx.spellExtras.additionalCosts ?? []), part]; return true }
    }
  }

  return false
}

/**
 * Parse "Spells your opponents cast that target this permanent cost {N} more to cast."
 */
export function tryParseTargetTaxStatic(strippedStatic, ctx) {
  const oppTargetTax = new RegExp(`^spells your opponents cast that target ${SELF_NOUN} cost \\{(\\d+)\\} more to cast\\.$`, 'i').exec(strippedStatic)
  if (oppTargetTax) {
    const generic = Number(oppTargetTax[1])
    if (generic >= 1 && generic <= 10) {
      ctx.abilities.push({ kind: 'static', spellCostIncrease: { spellType: 'any', scope: 'opponents', targetsSource: true, generic } })
      return true
    }
  }
  return false
}

/**
 * Parse static spell cost increases and reductions on permanents.
 */
export function tryParseSpellCostModStatics(strippedStatic, ctx) {
  // --- Static spell cost increases ("Noncreature spells cost {1} more to cast.", "Creature spells cost {1} more to cast.") ---
  const genSpellInc = /^(.+?) spells (your opponents cast )?cost \{(\d+)\} more to cast\.$/i.exec(strippedStatic)
  if (genSpellInc && !/^this$/i.test(genSpellInc[1].trim())) {
    const rawKind = genSpellInc[1].trim()
    const generic = Number(genSpellInc[3])
    const scope = genSpellInc[2] ? 'opponents' : 'all'
    if (generic >= 1 && generic <= 10) {
      const lowerKind = rawKind.toLocaleLowerCase('en')
      const nativeSpellTypes = new Set(['creature', 'instant', 'sorcery', 'artifact', 'enchantment'])
      if (nativeSpellTypes.has(lowerKind)) {
        ctx.abilities.push({ kind: 'static', spellCostIncrease: { spellType: lowerKind, generic, scope } })
        return true
      }
      if (lowerKind === 'noncreature') {
        ctx.abilities.push({ kind: 'static', spellCostIncrease: { spellType: 'any', spellFilter: { not: { types: ['Creature'] } }, generic, scope } })
        return true
      }
      if (lowerKind === 'instant and sorcery' || lowerKind === 'instant or sorcery') {
        ctx.abilities.push({ kind: 'static', spellCostIncrease: { spellType: 'instantOrSorcery', generic, scope } })
        return true
      }
      const spellFilter = parseObjectFilter(rawKind, { allowCardWord: true })
      if (spellFilter && Object.keys(spellFilter).length > 0) {
        ctx.abilities.push({ kind: 'static', spellCostIncrease: { spellType: 'any', spellFilter, generic, scope } })
        return true
      }
    }
  }

  // --- Static spell cost reductions (e.g. "Noncreature spells you cast cost {1} less to cast.", "White spells and blue spells you cast cost {1} less to cast.") ---
  const twoColorRed = /^(white|blue|black|red|green) spells and (white|blue|black|red|green) spells (you cast )?cost \{(\d+)\} less to cast\.$/i.exec(strippedStatic)
  if (twoColorRed) {
    const c1 = COLOR_WORD_TO_LETTER[twoColorRed[1].toLocaleLowerCase('en')]
    const c2 = COLOR_WORD_TO_LETTER[twoColorRed[2].toLocaleLowerCase('en')]
    const generic = Number(twoColorRed[4])
    if (c1 && c2 && generic >= 1 && generic <= 10) {
      ctx.abilities.push({
        kind: 'static',
        spellCostReduction: {
          spellType: 'any',
          spellFilter: { anyOf: [{ hasColor: c1 }, { hasColor: c2 }] },
          generic,
          ...(!twoColorRed[3] ? { scope: 'all' } : {}),
        },
      })
      return true
    }
  }
  const genSpellRed = /^(.+?) spells (you cast )?cost \{(\d+)\} less to cast\.$/i.exec(strippedStatic)
  if (genSpellRed && !/^this$/i.test(genSpellRed[1].trim())) {
    const rawKind = genSpellRed[1].trim()
    const generic = Number(genSpellRed[3])
    const scopeAll = !genSpellRed[2]
    if (generic >= 1 && generic <= 10) {
      const lowerKind = rawKind.toLocaleLowerCase('en')
      const nativeSpellTypes = new Set(['creature', 'instant', 'sorcery', 'artifact', 'enchantment'])
      if (nativeSpellTypes.has(lowerKind)) {
        ctx.abilities.push({
          kind: 'static',
          spellCostReduction: { spellType: lowerKind, generic, ...(scopeAll ? { scope: 'all' } : {}) },
        })
        return true
      }
      let spellFilter = null
      if (lowerKind === 'noncreature') spellFilter = { not: { types: ['Creature'] } }
      else if (lowerKind === 'instant and sorcery' || lowerKind === 'instant or sorcery') {
        ctx.abilities.push({
          kind: 'static',
          spellCostReduction: { spellType: 'instantOrSorcery', generic, ...(scopeAll ? { scope: 'all' } : {}) },
        })
        return true
      } else {
        spellFilter = parseObjectFilter(rawKind, { allowCardWord: true })
      }
      if (spellFilter && Object.keys(spellFilter).length > 0) {
        ctx.abilities.push({
          kind: 'static',
          spellCostReduction: { spellType: 'any', spellFilter, generic, ...(scopeAll ? { scope: 'all' } : {}) },
        })
        return true
      }
    }
  }

  return false
}

/**
 * Fallback simple spell cost reduction matcher.
 */
export function tryParseFallbackSpellCostReduction(norm, ctx) {
  const spellCostRed = /^(creature|instant|sorcery|instant and sorcery|artifact|enchantment) spells you cast cost \{(\d+)\} less to cast\.$/i.exec(norm)
  if (spellCostRed) {
    const typeMap = {
      creature: 'creature',
      instant: 'instant',
      sorcery: 'sorcery',
      'instant and sorcery': 'instantOrSorcery',
      artifact: 'artifact',
      enchantment: 'enchantment',
    }
    const spellType = typeMap[spellCostRed[1].toLocaleLowerCase('en')]
    const generic = Number(spellCostRed[2])
    if (spellType && generic >= 1 && generic <= 10) {
      ctx.abilities.push({ kind: 'static', spellCostReduction: { spellType, generic } })
      return true
    }
  }
  return false
}
