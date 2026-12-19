// Turning a permanent into a creature for a duration.

import { deriveCardCharacteristics } from '../../rules-characteristics.mjs'
import { OBJECT_SET, resolveObjects } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, optional, string, union } from '../schema.mjs'
import { addStoredEffect } from './effects.mjs'
import { defineOp } from './define.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'

// A number (or quantity), or 'fromTarget' (the permanent's own value).
const STAT = union(literal('fromTarget'), QUANTITY)

// The first permanent of `objects` becomes a creature (keeping its types,
// plus Land if it is a land), with base power/toughness, an optional added
// subtype, and keyword changes. The type line is fixed from the permanent's
// characteristics on resolution. Moved from the legacy
// `animatePermanentUntilEndOfTurn` executor, effect by effect.
export const animate = defineOp({
  op: 'animate',
  fields: {
    objects: OBJECT_SET,
    power: optional(STAT),
    toughness: optional(STAT),
    subtype: optional(string({ maxLength: 40 })),
    subtypes: optional(arrayOf(string({ maxLength: 40 }), { max: 8 })),
    addSupertype: optional(string({ maxLength: 40 })),
    addArtifact: optional(boolean()),
    replaceSubtypes: optional(boolean()),
    // AN7: "becomes a 2/2 Soldier creature" (no "in addition to its other
    // types"): Creature replaces its card types (205.1a); supertypes stay (205.1b).
    replaceCardTypes: optional(boolean()),
    removeEquipmentSubtype: optional(boolean()),
    allowNonland: optional(boolean()),
    colors: optional(arrayOf(string({ maxLength: 16 }), { max: 5 })),
    allCreatureTypes: optional(boolean()),
    powerToughnessPerArtifact: optional(boolean()),
    addKeywords: optional(arrayOf(string({ maxLength: 64 }), { max: 16 })),
    removeKeywords: optional(arrayOf(string({ maxLength: 64 }), { max: 16 })),
    duration: optional(string({ maxLength: 40 })),
    // A legacy continuous-effect condition, copied onto each effect.
    condition: optional(json({ maxLength: 2000 })),
    // B22: "gains 'This creature's power and toughness are each equal to ...'": a characteristic-defining power and toughness
    // (engine quantities read from the ability's source and controller, layer 7a) in place of a base power and toughness.
    cdaPower: optional(QUANTITY),
    cdaToughness: optional(QUANTITY),
  },
  execute(ctx, step) {
    // AA1: each object of the set ("all lands become 2/2 creatures").
    for (const target of resolveObjects(ctx, step.objects)) {
      const error = animateOne(ctx, step, target)
      if (error) return error
    }
    return undefined
  },
  describe: () => 'animate',
})

function animateOne(ctx, step, target) {
  {
    const { seats, turnState, stackObject } = ctx
    const characteristics = deriveCardCharacteristics(target.card, turnState.continuousEffects ?? [], seats, turnState)
    const stat = (value, field) => value === 'fromTarget' ? Number(characteristics[field] ?? target.card[field])
      : value !== null && typeof value === 'object' ? evaluateQuantity(ctx, value) : value
    const power = stat(step.power, 'power')
    const toughness = stat(step.toughness, 'toughness')
    const isLand = /\bLand\b/i.test(characteristics.typeLine)
    if (!isLand && step.allowNonland !== true) return step.error ?? 'Only a land can be animated by this instruction.'
    const [typeLine, subtypeLine = ''] = characteristics.typeLine.split(/\s+[—-]\s+/, 2)
    const SUPERTYPES = ['Basic', 'Legendary', 'Snow', 'World', 'Ongoing']
    const types = new Set(typeLine.trim().split(/\s+/).filter((type) => !step.replaceCardTypes || SUPERTYPES.includes(type)))
    if (step.addSupertype) {
      const rest = [...types].filter((t) => t !== step.addSupertype.trim())
      types.clear()
      types.add(step.addSupertype.trim())
      for (const r of rest) types.add(r)
    }
    if (isLand && !step.replaceCardTypes) types.add('Land')
    types.add('Creature')
    if (step.addArtifact === true) types.add('Artifact')
    // AN4: a permanent without subtypes has none to keep (no empty one).
    const existingSubtypes = step.replaceSubtypes ? [] : subtypeLine.trim().split(/\s+/).filter((subtype) => subtype
      && (!step.removeEquipmentSubtype || subtype.toLocaleLowerCase('en') !== 'equipment'))
    const extraSubtypes = [
      ...(step.subtype ? [step.subtype.trim()] : []),
      ...(step.subtypes ?? []).map((s) => s.trim()).filter(Boolean),
    ]
    const subtypes = [...new Set([...existingSubtypes, ...extraSubtypes])]
    const base = {
      targetCardId: target.card.id,
      duration: step.duration ?? 'untilEndOfTurn',
      ...(step.condition ? { condition: structuredClone(step.condition) } : {}),
    }
    const withSource = { targetCardId: base.targetCardId, sourceCardId: stackObject.sourceCardId,
      duration: base.duration, ...(base.condition ? { condition: base.condition } : {}) }
    const effects = [
      { ...withSource, layer: 'type', operation: { type: 'setTypeLine',
        typeLine: subtypes.length > 0 ? `${[...types].join(' ')} — ${subtypes.join(' ')}` : [...types].join(' ') } },
      step.cdaPower !== undefined || step.cdaToughness !== undefined
        // RV44 (604.3a, 613.4b): an ability the permanent gains is no characteristic-defining ability: it applies in layer 7b, by its
        // timestamp, and "you" is the player who controls the permanent then (109.5).
        ? { ...withSource, controllerSeatId: stackObject.controllerSeatId, youAreItsController: true, layer: 'powerToughnessSet', operation: { type: 'setPowerToughnessBy',
          ...(step.cdaPower !== undefined ? { power: structuredClone(step.cdaPower) } : {}), ...(step.cdaToughness !== undefined ? { toughness: structuredClone(step.cdaToughness) } : {}) } }
        : { ...withSource, layer: 'powerToughnessSet', operation: { type: 'setPowerToughness', power, toughness } },
      ...(step.colors !== undefined ? [{ ...withSource, layer: 'color',
        operation: { type: 'setColors', colors: [...step.colors] } }] : []),
      ...(step.addKeywords ?? []).map((keyword) => ({ ...withSource, layer: 'ability',
        operation: { type: 'addKeyword', keyword } })),
      ...(step.allCreatureTypes === true ? [{ ...withSource, layer: 'ability',
        operation: { type: 'addAllCreatureTypes' } }] : []),
      ...(step.powerToughnessPerArtifact === true ? [{ ...withSource, controllerSeatId: stackObject.controllerSeatId,
        layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughnessPerArtifactYouControl' } }] : []),
      // As before, removals carry no source.
      ...(step.removeKeywords ?? []).map((keyword) => ({ ...base, layer: 'ability',
        operation: { type: 'removeKeyword', keyword } })),
    ]
    for (const effect of effects) {
      const error = addStoredEffect(ctx, effect)
      if (error) return step.error ?? error
    }
    return undefined
  }
}
