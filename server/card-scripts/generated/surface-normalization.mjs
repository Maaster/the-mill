// Shared runtime-surface normalization & textFacts assembly used by both
// `server/card-scripts/generated/merge.mjs` and `compile.mjs` (`buildCardSurfacesFromDefinition`).

import { withDividedMinTargets } from '../../engine/ability-builders.mjs'
import { parseCraftLine } from '../../engine/craft.mjs'
import { faceKeywordCounts } from '../../faces/face-facts.mjs'
import { TRIGGER_SELF_COUNTER_REMOVAL_CARDS } from './rule-flag-tables.mjs'

// A legacy activated ability without `sacrificeSource` sacrifices its source
// when activated: the default of the land abilities it was written for
// ("{T}, Sacrifice this land: Search ..."). On a nonland card every
// self-sacrificing ability says so, so a missing flag there means "does not
// sacrifice"; it is stored as such.
export const isLandCard = (card) => [card?.type_line, ...(card?.card_faces ?? []).map((face) => face?.type_line)]
  .some((typeLine) => /\bLand\b/.test(typeLine ?? ''))

function withoutDefaultSacrifice(abilities) {
  if (!Array.isArray(abilities) || abilities.every((ability) => ability?.sacrificeSource !== undefined)) return abilities
  return abilities.map((ability) => ability && typeof ability === 'object' && ability.sacrificeSource === undefined
    && !ability.restrictions ? { ...ability, sacrificeSource: false } : ability)
}

function withExplicitSourceSacrifice(card, surfaces) {
  if (isLandCard(card)) return surfaces
  const rule = surfaces.rule?.activatedAbilities
    ? { ...surfaces.rule, activatedAbilities: withoutDefaultSacrifice(surfaces.rule.activatedAbilities) } : surfaces.rule
  const activated = surfaces.activated?.activatedAbilities
    ? { ...surfaces.activated, activatedAbilities: withoutDefaultSacrifice(surfaces.activated.activatedAbilities) }
    : surfaces.activated
  return { ...surfaces, rule, activated }
}

// SW38 (CR 701.17a): a player choice of battlefield permanents to sacrifice
// excludes permanents that cannot be sacrificed (`canBeSacrificed: true`).
// Skips `all: true` and `random: true` selections (which are not player choices).
function collectSacrificedBindings(steps, out = new Set()) {
  if (!Array.isArray(steps)) return out
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue
    if (step.op === 'sacrifice') {
      const bind = step.objects?.binding ?? step.cards?.binding ?? step.cardId?.binding
      if (typeof bind === 'string') out.add(bind)
    }
    for (const key of ['then', 'else', 'body', 'program', 'steps']) {
      if (Array.isArray(step[key])) collectSacrificedBindings(step[key], out)
    }
    if (Array.isArray(step.modes)) {
      for (const mode of step.modes) collectSacrificedBindings(mode?.program ?? mode?.steps, out)
    }
    if (Array.isArray(step.cases)) {
      for (const branch of step.cases) collectSacrificedBindings(branch?.then ?? branch?.program ?? branch?.steps, out)
    }
  }
  return out
}

function patchSacrificeSteps(steps, sacrificedBindings) {
  if (!Array.isArray(steps)) return steps
  let changed = false
  const next = steps.map((step) => {
    if (!step || typeof step !== 'object') return step
    let stepChanged = false
    let updated = step
    if ((step.do === 'chooseObjects' || step.op === 'chooseObjects')
      && step.all !== true && step.random !== true
      && typeof step.bind === 'string' && sacrificedBindings.has(step.bind)) {
      const from = step.from
      if (from && typeof from === 'object' && !from.cards
        && (from.zone === undefined || from.zone === 'battlefield')
        && from.canBeSacrificed === undefined) {
        updated = { ...updated, from: { ...from, canBeSacrificed: true } }
        stepChanged = true
      }
    }
    for (const key of ['then', 'else', 'body', 'program', 'steps']) {
      if (Array.isArray(updated[key])) {
        const inner = patchSacrificeSteps(updated[key], sacrificedBindings)
        if (inner !== updated[key]) {
          if (!stepChanged) updated = { ...updated }
          updated[key] = inner
          stepChanged = true
        }
      }
    }
    if (Array.isArray(updated.modes)) {
      let modesChanged = false
      const modes = updated.modes.map((mode) => {
        if (!mode || typeof mode !== 'object') return mode
        let m = mode
        for (const k of ['program', 'steps']) {
          if (Array.isArray(m[k])) {
            const inner = patchSacrificeSteps(m[k], sacrificedBindings)
            if (inner !== m[k]) { m = { ...m, [k]: inner }; modesChanged = true }
          }
        }
        return m
      })
      if (modesChanged) {
        if (!stepChanged) updated = { ...updated }
        updated.modes = modes
        stepChanged = true
      }
    }
    if (Array.isArray(updated.cases)) {
      let casesChanged = false
      const cases = updated.cases.map((branch) => {
        if (!branch || typeof branch !== 'object') return branch
        let b = branch
        for (const k of ['then', 'program', 'steps']) {
          if (Array.isArray(b[k])) {
            const inner = patchSacrificeSteps(b[k], sacrificedBindings)
            if (inner !== b[k]) { b = { ...b, [k]: inner }; casesChanged = true }
          }
        }
        return b
      })
      if (casesChanged) {
        if (!stepChanged) updated = { ...updated }
        updated.cases = cases
        stepChanged = true
      }
    }
    if (stepChanged) changed = true
    return updated
  })
  return changed ? next : steps
}

// CR 608.2h: triggered abilities reading source counters/P/T from frozen legacy definitions
// must use last known information (`battlefieldOrSnapshot`), except cumulative upkeep age-counter
// triggers (CR 702.24a) and triggers that explicitly count counters removed/moved from the source itself.
function upgradeBattlefieldLookup(value) {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const updated = upgradeBattlefieldLookup(item)
      if (updated !== item) changed = true
      return updated
    })
    return changed ? next : value
  }
  if (!value || typeof value !== 'object') return value
  let changed = false
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    const updated = key === 'lookup' && entry === 'battlefield' ? 'battlefieldOrSnapshot' : upgradeBattlefieldLookup(entry)
    if (updated !== entry) changed = true
    out[key] = updated
  }
  return changed ? out : value
}

function withTriggerBattlefieldLki(card, surfaces) {
  if (TRIGGER_SELF_COUNTER_REMOVAL_CARDS.has(card?.name)) return surfaces
  const hasCumUpkeep = /\bcumulative upkeep\b/i.test(String(card?.oracle_text ?? ''))
  const patchTriggerList = (list) => {
    if (!Array.isArray(list)) return list
    let changed = false
    const next = list.map((trigger) => {
      if (!trigger || typeof trigger !== 'object') return trigger
      const json = JSON.stringify(trigger.instructions ?? [])
      if (!json.includes('"lookup":"battlefield"')) return trigger
      if (hasCumUpkeep && trigger.eventType === 'upkeep-begins' && json.includes('"counters":"age"')) return trigger
      const instructions = upgradeBattlefieldLookup(trigger.instructions)
      if (instructions === trigger.instructions) return trigger
      changed = true
      return { ...trigger, instructions }
    })
    return changed ? next : list
  }
  const patchSurface = (surface) => {
    if (!surface?.rule?.triggeredAbilities) return surface
    const triggeredAbilities = patchTriggerList(surface.rule.triggeredAbilities)
    if (triggeredAbilities === surface.rule.triggeredAbilities) return surface
    return { ...surface, rule: { ...surface.rule, triggeredAbilities } }
  }
  let out = patchSurface(surfaces)
  if (out.back) {
    const back = patchSurface(out.back)
    if (back !== out.back) out = { ...out, back }
  }
  return out
}

// CR 101.4: collapse sequential `forEach` over multiple players whose body is a single choice `discard`
// into a simultaneous APNAP `discard` with `players`, so earlier players' discards do not enter
// graveyards before later players choose.
const MULTI_DISCARD_PLAYERS = new Set(['all', 'opponents', 'other', 'each'])
const isMultiDiscardPlayers = (players) => typeof players === 'string'
  ? MULTI_DISCARD_PLAYERS.has(players)
  : Boolean(players && typeof players === 'object' && MULTI_DISCARD_PLAYERS.has(players.set))

function replaceBindingWithSubject(value, bindName) {
  if (Array.isArray(value)) return value.map((item) => replaceBindingWithSubject(item, bindName))
  if (!value || typeof value !== 'object') return value
  if (Object.keys(value).length === 1 && value.binding === bindName) return 'subject'
  const out = {}
  for (const [key, entry] of Object.entries(value)) out[key] = replaceBindingWithSubject(entry, bindName)
  return out
}

function withSimultaneousDiscard(value) {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const updated = withSimultaneousDiscard(item)
      if (updated !== item) changed = true
      return updated
    })
    return changed ? next : value
  }
  if (!value || typeof value !== 'object') return value
  if (value.do === 'forEach' && isMultiDiscardPlayers(value.players) && typeof value.bind === 'string'
    && Array.isArray(value.body) && value.body.length === 1) {
    const inner = value.body[0]
    if (inner?.op === 'discard' && inner.random !== true
      && inner.player && typeof inner.player === 'object' && inner.player.binding === value.bind
      && !(inner.loseLifeByManaValue && typeof inner.loseLifeByManaValue === 'object' && inner.loseLifeByManaValue.binding === value.bind)) {
      const { player: _player, ...rest } = inner
      const collapsed = replaceBindingWithSubject({ ...rest, players: value.players }, value.bind)
      return collapsed
    }
  }
  let changed = false
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    const updated = withSimultaneousDiscard(entry)
    if (updated !== entry) changed = true
    out[key] = updated
  }
  return changed ? out : value
}

function withSacrificeChoiceFilter(value) {
  if (Array.isArray(value)) {
    let arr = value
    if (arr.some((item) => item && typeof item === 'object' && (item.op || item.do))) {
      const bindings = collectSacrificedBindings(arr)
      if (bindings.size > 0) arr = patchSacrificeSteps(arr, bindings)
    }
    let changed = arr !== value
    const next = arr.map((item) => {
      const updated = withSacrificeChoiceFilter(item)
      if (updated !== item) changed = true
      return updated
    })
    return changed ? next : value
  }
  if (!value || typeof value !== 'object') return value
  let changed = false
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    const updated = withSacrificeChoiceFilter(entry)
    if (updated !== entry) changed = true
    out[key] = updated
  }
  return changed ? out : value
}

// Ensure Equipment enters-attached triggers whose attach step restricts `to.where`
// to `"controller": "you"` also declare `requireController: true` on their target,
// preventing opponent creatures from appearing in the target window (e.g. Iron Man Armor).
function hasControllerYouConstraint(where) {
  if (!where || typeof where !== 'object') return false
  if (where.controller === 'you') return true
  if (Array.isArray(where.allOf) && where.allOf.some(hasControllerYouConstraint)) return true
  return false
}

function patchEntersAttachedTriggers(list) {
  if (!Array.isArray(list)) return list
  let changed = false
  const next = list.map((trigger) => {
    if (!trigger || typeof trigger !== 'object' || trigger.eventType !== 'permanent-entered') return trigger
    const inst = trigger.instructions?.[0]
    const firstStep = inst?.type === 'effectProgram' ? inst.program?.[0] : null
    const target = inst?.targets?.[0]
    if (firstStep?.op !== 'attach' || !target || typeof target !== 'object') return trigger
    if (target.requireController !== undefined || target.requireOpponentControlled !== undefined) return trigger
    if (!hasControllerYouConstraint(firstStep.to?.where)) return trigger
    changed = true
    const singleTargetOnly = trigger.instructions.length === 1 && inst.targets.length === 1 && trigger.targetKind !== 'pairedTargets'
    const patchedTargets = [{ ...target, requireController: true }, ...inst.targets.slice(1)]
    const patchedInstructions = [
      {
        ...inst,
        ...(singleTargetOnly ? { targetController: 'controller' } : {}),
        targets: patchedTargets,
      },
      ...trigger.instructions.slice(1),
    ]
    return {
      ...trigger,
      ...(singleTargetOnly && trigger.targetKind === 'creature' ? { targetController: 'controller' } : {}),
      instructions: patchedInstructions,
    }
  })
  return changed ? next : list
}

function withEntersAttachedTargetController(surfaces) {
  const patchSurface = (surface) => {
    if (!surface?.rule?.triggeredAbilities) return surface
    const triggeredAbilities = patchEntersAttachedTriggers(surface.rule.triggeredAbilities)
    if (triggeredAbilities === surface.rule.triggeredAbilities) return surface
    return { ...surface, rule: { ...surface.rule, triggeredAbilities } }
  }
  let out = patchSurface(surfaces)
  if (out.back) {
    const back = patchSurface(out.back)
    if (back !== out.back) out = { ...out, back }
  }
  return out
}

// Strip legacy `"Animate this land"` labels from non-land permanents (e.g. Iron Man Armor,
// Keyrunes, Dragon Monuments, Totems) so activated-ability label synthesis describes the
// creature animation accurately instead of calling an artifact/enchantment a land.
function stripMisleadingLandAnimateLabels(list) {
  if (!Array.isArray(list)) return list
  let changed = false
  const next = list.map((ability) => {
    if (!ability || typeof ability !== 'object' || ability.label !== 'Animate this land') return ability
    changed = true
    const { label: _removed, ...rest } = ability
    return rest
  })
  return changed ? next : list
}

function withNonlandAnimateLabel(card, surfaces) {
  if (isLandCard(card)) return surfaces
  const patchSurface = (surface) => {
    if (!surface) return surface
    let out = surface
    if (out.rule?.activatedAbilities) {
      const updated = stripMisleadingLandAnimateLabels(out.rule.activatedAbilities)
      if (updated !== out.rule.activatedAbilities) out = { ...out, rule: { ...out.rule, activatedAbilities: updated } }
    }
    if (out.activated?.activatedAbilities) {
      const updated = stripMisleadingLandAnimateLabels(out.activated.activatedAbilities)
      if (updated !== out.activated.activatedAbilities) out = { ...out, activated: { ...out.activated, activatedAbilities: updated } }
    }
    return out
  }
  let out = patchSurface(surfaces)
  if (out.back && !/\bLand\b/.test(card?.card_faces?.[1]?.type_line ?? '')) {
    const back = patchSurface(out.back)
    if (back !== out.back) out = { ...out, back }
  }
  return out
}

export function withoutLegacyClauseTags(value) {
  if (Array.isArray(value)) return value.map(withoutLegacyClauseTags)
  if (!value || typeof value !== 'object') return value
  const entries = Object.entries(value)
    .filter(([key]) => !(key === 'clause' && value.type === 'effectProgram'))
    .map(([key, entry]) => [key, withoutLegacyClauseTags(entry)])
  return Object.fromEntries(entries)
}

export function applyCardTextFacts(card, surfaces, options = {}) {
  const faces = Array.isArray(card?.card_faces) ? card.card_faces.length : 0
  // CV1 (round 28): "Partner with <name>" as printed (its partner search reads
  // textFacts.partnerWith; card-rules extractPartnerWithName): for a card the producers
  // never saw, and over a fact they misread across lines (Jenny Flint).
  const partnerWith = String(card?.oracle_text ?? '').split('\n').find((line) => line.startsWith('Partner with '))
    ?.slice('Partner with '.length).split(' (')[0].trim()
  if (partnerWith && surfaces.textFacts?.partnerWith !== partnerWith) {
    surfaces.textFacts = { ...surfaces.textFacts, partnerWith }
  }
  // Repeated keywords on a single-faced card not in `base/` (e.g. "Prowess, prowess" on Reverend Mother Jessica).
  if (faces === 0 && !surfaces.textFacts?.keywordCounts) {
    const counts = faceKeywordCounts(card?.oracle_text)
    if (Object.keys(counts).length > 0) surfaces.textFacts = { ...(surfaces.textFacts ?? {}), keywordCounts: counts }
  }
  if (options.hasTwoFaceDef) {
    const frontCrew = !surfaces.textFacts?.crew
      ? /(?:^|\n)Crew (\d+)(?:\s|\(|$)/.exec(card.card_faces?.[0]?.oracle_text ?? '') : null
    if (frontCrew) surfaces.textFacts = { ...(surfaces.textFacts ?? {}), crew: { amount: Number(frontCrew[1]) } }
    // B2: an authored two-faced card's "Craft with <materials> <cost>" (engine/craft.mjs).
    const craft = parseCraftLine(card.card_faces?.[0]?.oracle_text)
    if (craft) surfaces.textFacts = { ...(surfaces.textFacts ?? {}), craft }
  }
  return surfaces
}

export function buildBackFaceTextFacts(backOracleText, hasDef = true) {
  const counts = faceKeywordCounts(backOracleText)
  const crewMatch = hasDef ? /(?:^|\n)Crew (\d+)(?:\s|\(|$)/.exec(backOracleText ?? '') : null
  const textFacts = {
    ...(Object.keys(counts).length > 0 ? { keywordCounts: counts } : {}),
    ...(crewMatch ? { crew: { amount: Number(crewMatch[1]) } } : {}),
  }
  return Object.keys(textFacts).length > 0 ? textFacts : null
}

export function normalizeMergedSurfaces(card, surfaces) {
  return withoutLegacyClauseTags(
    withNonlandAnimateLabel(
      card,
      withEntersAttachedTargetController(
        withSimultaneousDiscard(
          withTriggerBattlefieldLki(
            card,
            withSacrificeChoiceFilter(
              withDividedMinTargets(
                withExplicitSourceSacrifice(card, surfaces),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}
