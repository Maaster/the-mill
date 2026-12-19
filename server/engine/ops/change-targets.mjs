// CT1: changing the targets of another spell or ability on the stack (rule
// 115.7). The new targets are chosen by the resolving ability's controller
// among the targets that are legal for the changed object: its own target
// requirements, checked for its controller and source (hexproof, protection).
//
// Modes:
// - 'change' ("change the target(s) of ...", 115.7a): each target is changed
//   to another legal target; a target with no other legal target is unchanged.
// - 'chooseNew' ("you may choose new targets for ...", 115.7d; also "you may
//   change any targets of ...", 115.7c): each target is kept or changed to
//   another legal target.
// - 'changeOneToSource' ("you may change a target of ... to <this>", 115.7b):
//   one target that could legally be this ability's source permanent becomes
//   it.
// `newTarget` narrows the new targets ("the new target must be a player / a
// creature"). `ifSingleCreatureTarget`: nothing happens unless the object has
// exactly one target and it is a creature (Meddle).
//
// A changed target "becomes the target" of the object: a spell-targeted or
// ability-targeted event is reported for it (Ward, "becomes the target"
// triggers).

import { randomInt } from '../random.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { inferTargetsFromInstructions, isLegalTarget, sourceWithAnnouncedX } from '../../rules-targeting.mjs'
import { publicCardName, publicStackObjectName } from '../filters.mjs'
import { newTargetCandidates, replaceTarget } from '../new-targets.mjs'
import { literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

const MAX_TARGETS = 10
const MAX_OPTIONS = 299

function stackObjectOf(ctx, id) {
  return (ctx.turnState.stack ?? []).find((item) => item.id === id && item.id !== ctx.stackObject.id) ?? null
}

function targetsOf(object) {
  if (!object.targets?.length) object.targets = inferTargetsFromInstructions(object.instructions ?? [])
  return object.targets
}

function cardName(ctx, cardId) {
  return publicCardName(findBattlefieldCard(ctx.seats, cardId)?.card, 'a card')
}

function seatName(seat) {
  return typeof seat.playerName === 'string' && seat.playerName ? seat.playerName.slice(0, 120) : `Player ${seat.id}`
}

function isCreatureCard(ctx, cardId) {
  const found = findBattlefieldCard(ctx.seats, cardId)
  return Boolean(found && isCreature(found.card, deriveCardCharacteristics(found.card,
    ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)))
}

// The other legal targets for target `index` of the object (engine/new-targets.mjs), as options ('card:<id>', 'seat:<id>',
// 'stack:<id>'). An object or player that is another of its targets stays out.
function newTargetOptions(ctx, step, object, index) {
  targetsOf(object)
  return newTargetCandidates(ctx.seats, ctx.turnState, object, index, { distinct: true })
    .filter(({ kind, id }) => step.newTarget === undefined || (step.newTarget === 'player' ? kind === 'seat' : kind === 'card' && isCreatureCard(ctx, id)))
    .slice(0, MAX_OPTIONS).map(({ kind, id, label, target }) => ({ value: `${kind}:${id}`, target,
      label: `Change the target to ${kind === 'seat' ? seatName(ctx.seats.find((seat) => seat.id === id) ?? { id }) : label}` }))
}

// Returns the indexes of the targets tied to the changed one ("target creature that player controls").
function applyChange(ctx, object, index, option) {
  const next = option.target
  const tied = replaceTarget(ctx.seats, object, index, next)
  if (next.stackObjectId !== undefined) return tied
  ctx.events.push({
    type: object.kind === 'spell' ? 'spell-targeted' : 'ability-targeted',
    seatId: object.controllerSeatId,
    ...(typeof next.cardId === 'string' ? { cardId: next.cardId, targetCardId: next.cardId } : { targetSeatId: next.seatId }),
    ...(object.kind === 'spell'
      ? { spellCardId: object.sourceCardId, spellType: object.cardSnapshot?.type_line ?? '' }
      : { cardId: object.sourceCardId, ...(typeof next.cardId === 'string' ? { targetCardId: next.cardId } : {}) }),
    stackObjectId: object.id,
    targetChanged: true,
  })
  return tied
}

// The targets that could legally become the ability's source permanent.
function sourceOptions(ctx, object) {
  const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
  if (!source || typeof source.id !== 'string') return []
  const targets = targetsOf(object)
  if (targets.some((target) => target.cardId === source.id)) return []
  return targets.slice(0, MAX_TARGETS).flatMap((target, index) => {
    const candidate = newTargetCandidates(ctx.seats, ctx.turnState, object, index, { distinct: true }).find(({ kind, id }) => kind === 'card' && id === source.id)?.target
    if (!candidate) return []
    const current = typeof target.cardId === 'string' ? cardName(ctx, target.cardId)
      : typeof target.stackObjectId === 'string' ? publicStackObjectName((ctx.turnState.stack ?? []).find((item) => item.id === target.stackObjectId))
      : seatName(ctx.seats.find((seat) => seat.id === target.seatId) ?? { id: target.seatId })
    return [{ value: `index:${index}`, label: `Change the target ${current} to ${String(source.name ?? 'this').slice(0, 120)}`,
      index, target: candidate }]
  })
}

function decide(ctx, prompt, options, state, chooserSeatId = ctx.stackObject.controllerSeatId) {
  return { decision: { type: 'chooseOption', chooserSeatId,
    prompt: prompt.slice(0, 300), options: options.map(({ value, label }) => ({ value, label })) }, state }
}

export const changeTargets = defineOp({
  op: 'changeTargets',
  decides: true,
  fields: {
    stackObject: string({ maxLength: 64 }),
    mode: literal('change', 'chooseNew', 'changeOneToSource', 'reselectRandom'),
    chooser: optional(literal('you', 'spellController')),
    newTarget: optional(literal('creature', 'player')),
    ifSingleCreatureTarget: optional(literal(true)),
    // FD1: "if target spell has only one target and that target is this creature".
    ifSingleTargetIsSource: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    const object = stackObjectOf(ctx, step.stackObject)
    if (!object) return undefined
    const label = publicStackObjectName(object, 'the spell').slice(0, 120)
    if (step.mode === 'reselectRandom') {
      const targets = targetsOf(object)
      if (targets.length !== 1) return undefined
      const current = targets[0]
      const others = newTargetCandidates(ctx.seats, ctx.turnState, object, 0, { distinct: true })
      const allCandidates = [
        ...(isLegalTarget(ctx.seats, ctx.turnState, current, object.controllerSeatId, sourceWithAnnouncedX(object.cardSnapshot, object.xValue))
          ? [{ target: current, isCurrent: true }] : []),
        ...others.map((o) => ({ target: o.target, isCurrent: false })),
      ]
      if (allCandidates.length === 0) return undefined
      const pick = allCandidates[randomInt(allCandidates.length)]
      if (!pick.isCurrent) applyChange(ctx, object, 0, pick)
      return undefined
    }
    if (!resume.state && step.ifSingleCreatureTarget) {
      const targets = targetsOf(object)
      if (targets.length !== 1 || typeof targets[0].cardId !== 'string' || !isCreatureCard(ctx, targets[0].cardId)) return undefined
    }
    if (!resume.state && step.ifSingleTargetIsSource) {
      const targets = targetsOf(object)
      if (targets.length !== 1 || targets[0].cardId !== ctx.stackObject?.sourceCardId) return undefined
    }
    if (step.mode === 'changeOneToSource') {
      const options = sourceOptions(ctx, object)
      const chosen = resume.state ? options.find((option) => option.value === resume.answer?.value)
        : options.length === 1 ? options[0] : null
      if (chosen) {
        applyChange(ctx, object, chosen.index, chosen)
        return undefined
      }
      if (options.length === 0) return undefined
      return decide(ctx, `Choose the target of ${label} to change.`, options, { asked: true })
    }
    let index = resume.state?.index ?? 0
    // The targets a change tied to another object or player: such a target that is no longer legal can't be kept.
    const tied = new Set(resume.state?.tied ?? [])
    const change = (option) => { for (const other of applyChange(ctx, object, index, option)) tied.add(other) }
    if (resume.state) {
      const options = newTargetOptions(ctx, step, object, index)
      const chosen = options.find((option) => option.value === resume.answer?.value)
      if (chosen) change(chosen)
      // A choice that is no longer legal is asked again.
      else if (resume.answer?.value !== 'keep' || step.mode !== 'chooseNew') {
        if (options.length > 0) return ask(ctx, step, object, index, options, label, tied)
      }
      index += 1
    }
    const targets = targetsOf(object)
    for (; index < Math.min(targets.length, MAX_TARGETS); index += 1) {
      const options = newTargetOptions(ctx, step, object, index)
      if (options.length === 0) continue
      if (step.mode === 'change' && options.length === 1) {
        change(options[0])
        continue
      }
      return ask(ctx, step, object, index, options, label, tied)
    }
    return undefined
  },
  describe: (step) => step.mode === 'chooseNew' ? 'choose new targets for a spell or ability'
    : 'change the target of a spell or ability',
})

function ask(ctx, step, object, index, options, label, tied) {
  const keepable = !tied.has(index) || isLegalTarget(ctx.seats, ctx.turnState, object.targets[index], object.controllerSeatId,
    sourceWithAnnouncedX(object.cardSnapshot, object.xValue))
  const keep = step.mode === 'chooseNew' && keepable ? [{ value: 'keep', label: 'Keep the current target' }] : []
  const chooserSeatId = step.chooser === 'spellController' ? object.controllerSeatId : ctx.stackObject.controllerSeatId
  return decide(ctx, step.mode === 'chooseNew' ? `Choose a new target for ${label}, or keep the current one.`
    : `Choose the new target for ${label}.`, [...keep, ...options], { index, ...(tied.size > 0 ? { tied: [...tied] } : {}) }, chooserSeatId)
}
