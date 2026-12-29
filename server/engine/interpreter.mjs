// Effect-program interpreter.
//
// A program is a list of steps. A step is a primitive operation
// (`{ op: 'gainLife', ... }`) or a control step (`{ do: 'if', ... }`).
// Execution state lives in a JSON-serializable continuation so a program can
// stop for a player decision, be saved with the game, and resume later.

import { clearHeldDiesReplacements, hasHeldDiesReplacements, holdDiesReplacements } from './zone-replacements.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { countRuleStaticOnController } from './domains/layers-and-text.mjs'
import { recordSorceryDamageEvents } from './domains/casting-and-spells.mjs'
import { dyingCreatureReplacementInfo } from '../rules-state.mjs'
import { DECISION_STEP_HANDLERS } from './decision-steps.mjs'
import { createDelayedTrigger, createReflexiveTrigger } from './delayed.mjs'
import { findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getExtraVillainousChoiceCount } from './domains/combat-statics.mjs'
import { getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { OPERATION_REGISTRY } from './ops/index.mjs'
import { noteCounterPutter } from './turn-history.mjs'
import { notePublicReveals, entryBatchStart, inEntryBatch } from './damage-history.mjs'
import { evaluateCondition, evaluateQuantity } from './quantities.mjs'
import { resolveObjects, resolvePlayer, resolvePlayers, setInTurnOrder } from './refs.mjs'
import { applyLandEntries } from './land-entries.mjs'
import { noteEnteredTogether } from './entry-counters.mjs'
import { executeChooseObjectsStep } from './choose-objects-step.mjs'
import {
  CONTINUATION,
  PROGRAM,
  STEP,
  isDeeplyFrozen,
  loopBinding,
  loopItems,
  validateContinuation,
  validateProgram,
} from './program-validator.mjs'

export {
  CONTINUATION,
  PROGRAM,
  STEP,
  isDeeplyFrozen,
  validateContinuation,
  validateProgram,
}

const MAX_EXECUTED_STEPS = 10000

// A step whose decision is shown as another decision type.
const ANSWER_TYPES = { chooseTarget: 'chooseOption', offerCast: 'castOffer', vote: 'chooseOption', venture: 'chooseOption' }

// The decisions for choices made as an Equipment becomes attached (queued by
// the attach rules on the resolving stack object).
function attachmentChoiceSteps(choices) {
  return choices.slice(0, 8).flatMap((choice) => {
    const card = String(choice.equipmentCardId ?? '')
    const data = { targetCardId: String(choice.targetCardId ?? '') }
    if (choice.kind === 'protectionColor') {
      return [
        { do: 'chooseOption', chooser: 'you', bind: 'attachmentColor', from: 'color',
          prompt: 'Choose a color for the attached Equipment.' },
        { op: 'mark', mark: 'attachmentColorChosen', card, data: { ...data, binding: 'attachmentColor' } },
      ]
    }
    if (choice.kind === 'nameAndType') {
      return [
        { do: 'chooseName', chooser: 'you', nameKind: 'cardName', bind: 'attachmentName',
          prompt: 'Choose a creature card name.' },
        { do: 'chooseName', chooser: 'you', nameKind: 'creatureType', bind: 'attachmentType',
          prompt: 'Choose a creature type.' },
        { op: 'mark', mark: 'attachmentNameAndTypeChosen', card,
          data: { ...data, nameBinding: 'attachmentName', typeBinding: 'attachmentType' } },
      ]
    }
    return []
  })
}

// T2-B2: builds inline entry-choice frames (Clone / Vesuva / Echoing Deeps / land entry choices) for permanents
// put onto the battlefield mid-loop (Primal Surge, Eureka), registered by rules-stack.mjs.
let inlineEntryChoiceBuilder = null
export function setInlineEntryChoiceBuilder(builder) {
  inlineEntryChoiceBuilder = builder
}

export function createContinuation(program, { validated = false } = {}) {
  if (!validated) {
    const error = validateProgram(program)
    if (error) throw new Error(`Invalid effect program: ${error}`)
  }
  return { version: 1, frames: [{ steps: program, pc: 0 }], bindings: {}, pending: null, answer: null }
}

function takeAnswer(continuation, type) {
  const answer = continuation.answer
  if (answer?.type !== type) return null
  continuation.answer = null
  return answer
}

// `{source}` in a prompt names the resolving object's card; `{bound:NAME}`
// names the (first) card in that binding, in any zone.
function wait(continuation, decision, ctx) {
  if (typeof decision.prompt === 'string' && decision.prompt.includes('{source}')) {
    const name = String(ctx?.stackObject?.cardSnapshot?.name ?? ctx?.stackObject?.label ?? 'this permanent').slice(0, 200)
    decision.prompt = decision.prompt.split('{source}').join(name).slice(0, 2000)
  }
  if (typeof decision.prompt === 'string' && decision.prompt.includes('{bound:')) {
    decision.prompt = decision.prompt.replace(/\{bound:([A-Za-z][A-Za-z0-9_]{0,39})\}/g, (_, binding) => {
      const entry = [ctx?.bindings?.[binding]].flat()[0]
      const cardId = entry?.cardId ?? entry?.value
      const card = (ctx?.seats ?? []).flatMap((seat) => ['mainDeck', 'handCards', 'battlefieldCards', 'graveyardCards', 'exileCards']
        .flatMap((zone) => seat[zone] ?? [])).find((item) => item.id === cardId)
      return typeof card?.name === 'string' ? card.name.slice(0, 200) : 'a card'
    }).slice(0, 2000)
  }
  continuation.pending = decision
  return { status: 'waiting', decision }
}

function ensureResumedDiesReplacementsHeld(ctx, continuation, held) {
  if (hasHeldDiesReplacements(ctx.turnState)) {
    const holdFrame = continuation.frames.find((f) => f.holdDies === true)
    if (holdFrame && !held.frame) {
      held.frame = holdFrame
      held.release = () => clearHeldDiesReplacements(ctx.turnState)
    }
    return
  }
  const holdFrame = continuation.frames.find((f) => f.holdDies === true && Array.isArray(f.loop?.cards))
  if (!holdFrame) return
  const remainingEntries = holdFrame.loop.cards
    .slice(holdFrame.loop.index)
    .map((item) => findBattlefieldCard(ctx.seats ?? [], item.cardId))
    .filter(Boolean)
  held.frame = holdFrame
  held.release = holdDiesReplacements(
    ctx.turnState,
    remainingEntries,
    (card, seat) => dyingCreatureReplacementInfo(ctx.seats, ctx.turnState, card, seat),
  )
}

function consumeAdaptOverrideIfApplicable(ctx) {
  const label = String(
    ctx?.legacyInstruction?.label
      ?? ctx?.stackObject?.instructions?.[0]?.label
      ?? ctx?.stackObject?.label
      ?? '',
  )
  const isAdapt = /\bAdapt\b/i.test(label)
    || (Array.isArray(ctx?.legacyInstruction?.program)
      && ctx.legacyInstruction.program.length === 1
      && ctx.legacyInstruction.program[0]?.op === 'addCounters'
      && ctx.legacyInstruction.program[0]?.counterType === '+1/+1'
      && JSON.stringify(ctx.legacyInstruction.program[0]?.objects?.where ?? '').includes('"+1/+1"'))
  if (!isAdapt) return
  const cardId = ctx?.stackObject?.sourceCardId ?? ctx?.legacyInstruction?.program?.[0]?.objects?.card
  const found = typeof cardId === 'string' ? findBattlefieldCard(ctx?.seats ?? [], cardId) : null
  if (found?.card && found.card.adaptAsNoPlusOneUses > 0 && found.card.adaptAsNoPlusOneTurnNumber === ctx?.turnState?.turnNumber) {
    found.card.adaptAsNoPlusOneUses -= 1
  }
}

// Run until the program finishes, fails, or needs a decision.
// Returns { status: 'done' } | { status: 'error', error } |
// { status: 'waiting', decision }.
export function runContinuation(ctx, continuation) {
  const held = { frame: null, release: null }
  let outcome = null
  try {
    ensureResumedDiesReplacementsHeld(ctx, continuation, held)
    outcome = runSteps(ctx, continuation, held)
    if (outcome?.status === 'done' && !outcome.halted) {
      consumeAdaptOverrideIfApplicable(ctx)
    }
    return outcome
  } finally {
    const pausedWithHold = (outcome?.status === 'waiting' || (outcome?.status === 'done' && outcome?.halted === true))
      && continuation.frames.some((f) => f.holdDies === true)
    if (!pausedWithHold) {
      held.release?.()
      clearHeldDiesReplacements(ctx?.turnState)
    }
  }
}

// RV45: "each player / each opponent sacrifices a creature": the players choose in turn order, then everything chosen is sacrificed at the
// same time (101.4). Written as a loop of "choose, sacrifice", which for several players runs as: all choose, then one sacrifice.
function sacrificedTogether(run, step) {
  const [choose, sacrifice, ...rest] = step.body
  if (!step.players || rest.length > 0 || choose?.do !== 'chooseObjects' || choose.append || choose.chooser?.binding !== step.bind
    || typeof choose.bind !== 'string' || sacrifice?.op !== 'sacrifice' || sacrifice.objects?.binding !== choose.bind) return null
  if (resolvePlayers(run, step.players).length < 2) return null
  return [{ ...step, body: [{ ...choose, append: true }] }, { ...sacrifice, objects: { all: { bound: choose.bind } } }]
}

function runSteps(ctx, continuation, held) {
  const baseRun = { ...ctx, bindings: continuation.bindings }
  let executed = 0
  while (continuation.frames.length > 0) {
    if (++executed > MAX_EXECUTED_STEPS) return { status: 'error', error: 'The effect did not finish.' }
    const frame = continuation.frames.at(-1)
    let activeControllerSeatId
    for (let i = continuation.frames.length - 1; i >= 0; i -= 1) {
      if (Number.isSafeInteger(continuation.frames[i].controllerSeatId)) {
        activeControllerSeatId = continuation.frames[i].controllerSeatId
        break
      }
    }
    const run = activeControllerSeatId !== undefined && baseRun.stackObject
      ? { ...baseRun, stackObject: { ...baseRun.stackObject, controllerSeatId: activeControllerSeatId } }
      : baseRun
    if (frame.pc >= frame.steps.length) {
      if (frame.repeat && frame.repeat.count < frame.repeat.max && evaluateCondition(run, frame.repeat.while)) {
        frame.repeat.count += 1
        frame.pc = 0
        continue
      }
      if (frame.loop && frame.loop.index + 1 < loopItems(frame.loop).length) {
        frame.loop.index += 1
        frame.pc = 0
        continuation.bindings[frame.loop.bind] = loopBinding(frame.loop)
        continue
      }
      if (frame.loop) delete continuation.bindings[frame.loop.bind]
      if (frame === held.frame || frame.holdDies === true) {
        held.release?.()
        clearHeldDiesReplacements(run.turnState)
        held.frame = held.release = null
      }
      continuation.frames.pop()
      continue
    }
    const step = frame.steps[frame.pc]

    // P6.3C: Tekuthal, Inquiry Dominus — "If you would proliferate, proliferate twice instead."
    if (step?.do === 'chooseObjects' && frame.steps[frame.pc + 1]?.op === 'proliferate' && frame.proliferateExpanded !== true) {
      const doublers = countRuleStaticOnController(run.seats, run.turnState, run.stackObject?.controllerSeatId, 'proliferateTwice', cardHasRule)
      if (doublers > 0) {
        const hasPlayerLoop = frame.steps[frame.pc + 2]?.do === 'forEach'
          && JSON.stringify(frame.steps[frame.pc + 2]).includes('"proliferate"')
        const sliceLen = hasPlayerLoop ? 3 : 2
        const slice = structuredClone(frame.steps.slice(frame.pc, frame.pc + sliceLen))
        const totalRuns = Math.min(16, 2 ** doublers)
        frame.pc += sliceLen
        const loop = {
          bind: 'proliferatePass',
          entries: Array.from({ length: totalRuns }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.proliferatePass = loopBinding(loop)
        continuation.frames.push({ steps: slice, pc: 0, loop, proliferateExpanded: true })
        continue
      }
    }

    // P6.3C: Topography Tracker / Twists and Turns — explore replacements (CR 701.40 / 614.1).
    if (step?.op === 'inspectLibrary' && step.mode === 'explore' && frame.exploreExpanded !== true) {
      const explorerSeat = step.player !== undefined
        ? resolvePlayer(run, step.player)
        : run.seats.find((s) => s.id === run.stackObject?.controllerSeatId)
      const explorerSeatId = explorerSeat?.id
      const exploreDoublers = countRuleStaticOnController(run.seats, run.turnState, explorerSeatId, 'exploreTwice', cardHasRule)
      const scryReplacers = countRuleStaticOnController(run.seats, run.turnState, explorerSeatId, 'scryBeforeExplore', cardHasRule)
      if (exploreDoublers > 0 || scryReplacers > 0) {
        const totalExplores = Math.min(8, 2 ** exploreDoublers)
        const scrySteps = Array.from({ length: Math.min(16, scryReplacers) }, () => ({
          op: 'inspectLibrary',
          ...(step.player !== undefined ? { player: step.player } : {}),
          mode: 'scry',
          count: 1,
        }))
        const passSteps = [...scrySteps, structuredClone(step)]
        frame.pc += 1
        const loop = {
          bind: 'explorePass',
          entries: Array.from({ length: totalExplores }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.explorePass = loopBinding(loop)
        continuation.frames.push({ steps: passSteps, pc: 0, loop, exploreExpanded: true })
        continue
      }
    }

    if (typeof step.op === 'string') {
      const operation = OPERATION_REGISTRY.get(step.op)
      let result
      const eventsBefore = run.events?.length ?? 0
      const batchStart = entryBatchStart(run.events, frame)
      if (operation.decides) {
        const answer = continuation.answer ?? null
        continuation.answer = null
        result = inEntryBatch(run.turnState, run.events, batchStart, () => operation.execute(run, step, { answer, state: frame.opState }))
        if ((run.events?.length ?? 0) > eventsBefore) {
          const slice = run.events.slice(eventsBefore)
          notePublicReveals(run.turnState, run.seats, slice)
          recordSorceryDamageEvents(run.seats, run.turnState, slice, run.stackObject)
        }
        if (result?.decision) {
          frame.opState = result.state
          return wait(continuation, result.decision, run)
        }
        delete frame.opState
      } else {
        result = inEntryBatch(run.turnState, run.events, batchStart, () => operation.execute(run, step))
        if ((run.events?.length ?? 0) > eventsBefore) {
          const slice = run.events.slice(eventsBefore)
          notePublicReveals(run.turnState, run.seats, slice)
          recordSorceryDamageEvents(run.seats, run.turnState, slice, run.stackObject)
        }
      }
      // RV45: lands this step put onto the battlefield enter together (614.12): tapped or not, with their counters.
      if ((run.events?.length ?? 0) > eventsBefore) {
        const entered = run.events.slice(eventsBefore)
        const count = entered.length
        applyLandEntries(run.seats, run.turnState, entered)
        run.events.push(...entered.slice(count))
        noteEnteredTogether(run.events.slice(batchStart))
      }
      if (Number.isSafeInteger(run.stackObject?.controllerSeatId)) {
        for (const event of (run.events ?? []).slice(eventsBefore)) {
          noteCounterPutter(event, run.stackObject.controllerSeatId)
          if (event && event.causeControllerSeatId === undefined
            && (event.type === 'permanent-destroyed' || event.type === 'permanent-sacrificed' || event.type === 'permanent-left-battlefield')) {
            Object.defineProperty(event, 'causeControllerSeatId', { value: run.stackObject.controllerSeatId, enumerable: false, configurable: true })
          }
        }
      }
      if (result?.halt === true) {
        frame.pc += 1
        const open = continuation.frames.some(({ steps, pc, loop, repeat }) => pc < steps.length || repeat
          || loop && loop.index + 1 < loopItems(loop).length)
        return { status: 'done', ...(open ? { halted: true } : {}) }
      }
      const branch = Array.isArray(result?.branch) ? result.branch : null
      if (result && !branch) return { status: 'error', error: result }
      frame.pc += 1
      if (branch?.length) continuation.frames.push({ steps: branch, pc: 0 })
      const attachmentChoices = run.stackObject?.pendingAttachmentChoices
      if (Array.isArray(attachmentChoices) && attachmentChoices.length > 0) {
        delete run.stackObject.pendingAttachmentChoices
        continuation.frames.push({ steps: attachmentChoiceSteps(attachmentChoices), pc: 0 })
      }
      if (inlineEntryChoiceBuilder && run.stackObject?.kind !== 'entryChoice'
        && (run.events?.length ?? 0) > eventsBefore && continuation.frames.some((item) => item.repeat)) {
        const inlineFrames = inlineEntryChoiceBuilder(run.seats, run.turnState, run.events, run.events.slice(eventsBefore))
        for (let i = inlineFrames.length - 1; i >= 0; i -= 1) {
          continuation.frames.push({ steps: inlineFrames[i].steps, pc: 0, controllerSeatId: inlineFrames[i].controllerSeatId })
        }
      }
      continue
    }

    if (step.do === 'repeat') {
      frame.pc += 1
      if (step.body.length > 0) continuation.frames.push({ steps: step.body, pc: 0, repeat: { while: step.while, count: 1, max: step.max ?? 100 } })
      continue
    }

    if (step.do === 'if') {
      frame.pc += 1
      const branch = evaluateCondition(run, step.condition) ? step.then : step.else ?? []
      if (branch.length > 0) continuation.frames.push({ steps: branch, pc: 0 })
      continue
    }

    if (step.do === 'require') {
      if (!evaluateCondition(run, step.condition)) return { status: 'error', error: step.error }
      frame.pc += 1
      continue
    }

    if (step.do === 'fail') return { status: 'error', error: step.error }

    if (step.do === 'skipRemainingInstructions') {
      if (run.stackObject) run.stackObject.skipRemainingInstructions = true
      frame.pc += 1
      continue
    }

    if (step.do === 'delayedTrigger') {
      createDelayedTrigger(run, step)
      frame.pc += 1
      continue
    }

    if (step.do === 'reflexiveTrigger') {
      createReflexiveTrigger(run, step)
      frame.pc += 1
      continue
    }

    if (step.do === 'forEach') {
      frame.pc += 1
      const together = sacrificedTogether(run, step)
      if (together) {
        delete continuation.bindings[step.body[0].bind]
        continuation.frames.push({ steps: together, pc: 0 })
        continue
      }
      const bound = step.entries === undefined ? null : continuation.bindings[step.entries]
      const resolvedObjects = step.objects ? resolveObjects(run, step.objects) : null
      const loop = step.players
        ? { bind: step.bind, seatIds: resolvePlayers(run, setInTurnOrder(step.players)).map((seat) => seat.id), index: 0 }
        : resolvedObjects
          ? {
            bind: step.bind,
            cards: resolvedObjects.map(({ card, seat }) => ({ cardId: card.id, seatId: seat.id })),
            index: 0,
          }
          : step.times !== undefined
            ? {
              bind: step.bind,
              entries: Array.from({ length: Math.max(0, Math.min(100, evaluateQuantity(run, step.times) || 0)) },
                (_, index) => ({ value: index + 1 })),
              index: 0,
            }
          : step.counterKinds
            ? {
              bind: step.bind,
              entries: [...new Set(resolveObjects(run, step.counterKinds).flatMap(({ card }) => getPermanentCounterTypes(card)))]
                .map((kind) => ({ value: kind })),
              index: 0,
            }
          : step.stackObjects
            ? {
              bind: step.bind,
              entries: stackObjectEntries(run, step.stackObjects),
              index: 0,
            }
          : step.cardIds
            ? {
              bind: step.bind,
              entries: [...new Set(step.cardIds)].slice(0, step.limit ?? 100).map((cardId) => ({ cardId })),
              index: 0,
            }
          : {
            bind: step.bind,
            entries: structuredClone(Array.isArray(bound) ? bound : bound === undefined || bound === null ? [] : [bound]),
            index: 0,
          }
      if (loopItems(loop).length === 0 || step.body.length === 0) continue
      continuation.bindings[step.bind] = loopBinding(loop)
      const shouldHoldDies = held.release === null && Boolean(resolvedObjects) && step.body.some((item) => item.op === 'destroy')
      const nextFrame = { steps: step.body, pc: 0, loop, ...(shouldHoldDies ? { holdDies: true } : {}) }
      continuation.frames.push(nextFrame)
      if (shouldHoldDies) {
        held.frame = nextFrame
        held.release = holdDiesReplacements(run.turnState, resolvedObjects,
          (card, seat) => dyingCreatureReplacementInfo(run.seats, run.turnState, card, seat))
      }
      continue
    }

    // P6.4D (The Valeyard): "If an opponent would face a villainous choice, they face that choice an additional time."
    if (step.do === 'chooseOption' && frame.villainousExpanded !== true
      && typeof step.prompt === 'string' && /villainous choice/i.test(step.prompt)) {
      const chooser = resolvePlayer(run, step.chooser)
      const extra = chooser ? getExtraVillainousChoiceCount(run.seats, run.turnState, chooser.id, cardHasRule, hasLostAllAbilities) : 0
      if (extra > 0) {
        const block = [structuredClone(step)]
        let nextPc = frame.pc + 1
        while (nextPc < frame.steps.length) {
          const follow = frame.steps[nextPc]
          if (follow?.do === 'if' && follow.condition?.chosen === step.bind) {
            block.push(follow)
            nextPc += 1
          } else {
            break
          }
        }
        frame.pc = nextPc
        const loop = {
          bind: 'villainousChoicePass',
          entries: Array.from({ length: 1 + extra }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.villainousChoicePass = loopBinding(loop)
        continuation.frames.push({ steps: block, pc: 0, loop, villainousExpanded: true })
        continue
      }
    }

    if (step.do === 'may') {
      const chooser = resolvePlayer(run, step.chooser)
      const limitedSource = step.oncePerTurn !== undefined ? run.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((card) => card.id === run.stackObject?.sourceCardId) : null
      if (!chooser || limitedSource?.resolvedLimitTurnNumber === run.turnState.turnNumber) {
        frame.pc += 1
        if (step.else?.length) continuation.frames.push({ steps: step.else, pc: 0 })
        continue
      }
      const answer = takeAnswer(continuation, 'yesNo')
      if (!answer) {
        const named = step.promptPlayer === undefined ? null
          : resolvePlayer(run, { binding: step.promptPlayer })
        const shown = step.number === undefined ? null : String(evaluateQuantity(run, step.number))
        const other = step.otherNumber === undefined ? null : String(evaluateQuantity(run, step.otherNumber))
        const fill = (text) => {
          const filled = shown === null ? text : text.split('{n}').join(shown)
          return other === null ? filled : filled.split('{m}').join(other)
        }
        return wait(continuation, {
          type: 'yesNo',
          chooserSeatId: chooser.id,
          prompt: fill(named ? step.prompt.split('{player}').join(typeof named.playerName === 'string' && named.playerName
            ? named.playerName.slice(0, 120) : `Seat ${named.id}`) : step.prompt),
          yesLabel: fill(step.yesLabel ?? 'Yes'),
          noLabel: fill(step.noLabel ?? 'No'),
        }, run)
      }
      frame.pc += 1
      if (answer.value === 'yes' && limitedSource && step.oncePerTurn === true) limitedSource.resolvedLimitTurnNumber = run.turnState.turnNumber
      const branch = answer.value === 'yes' ? step.then : step.else ?? []
      if (branch.length > 0) continuation.frames.push({ steps: branch, pc: 0 })
      continue
    }

    if (step.do === 'chooseObjects') {
      const chooseOutcome = executeChooseObjectsStep(run, step, frame, continuation, { takeAnswer, wait })
      if (chooseOutcome) return chooseOutcome
      continue
    }

    if (step.do === 'chooseMode') {
      const chooser = resolvePlayer(run, step.chooser)
      const answer = takeAnswer(continuation, 'chooseMode')
      if (!answer) {
        if (!chooser) return { status: 'error', error: 'Nobody can choose a mode for this effect.' }
        return wait(continuation, {
          type: 'chooseMode',
          chooserSeatId: chooser.id,
          prompt: step.prompt,
          min: step.min,
          max: Math.min(step.max, step.modes.length),
          options: step.modes.map((mode, index) => ({ value: String(index), label: mode.label })),
        }, run)
      }
      frame.pc += 1
      for (const mode of [...answer.modes].sort((a, b) => b - a)) {
        const program = step.modes[mode]?.program ?? []
        if (program.length > 0) continuation.frames.push({ steps: program, pc: 0 })
      }
      continue
    }

    const handler = DECISION_STEP_HANDLERS[step.do]
    if (handler) {
      const result = handler(run, step, takeAnswer(continuation, ANSWER_TYPES[step.do] ?? step.do))
      if (result.error) return { status: 'error', error: result.error }
      if (result.decision) return wait(continuation, result.decision, run)
      frame.pc += 1
      if (result.branch?.length) continuation.frames.push({ steps: result.branch, pc: 0 })
      continue
    }

    return { status: 'error', error: 'Unsupported effect step.' }
  }
  return { status: 'done' }
}

function stackObjectEntries(run, spec) {
  const you = run.stackObject?.controllerSeatId
  const order = resolvePlayers(run, { set: 'all', turnOrder: true }).map((seat) => seat.id)
  const place = (item) => (order.includes(item.controllerSeatId) ? order.indexOf(item.controllerSeatId) : order.length)
  return [...(run.turnState?.stack ?? [])].reverse()
    .filter((item) => item && item.id !== run.stackObject?.id
      && (spec.controller === 'all' || (spec.controller === 'you') === (item.controllerSeatId === you)))
    .sort((first, second) => place(first) - place(second))
    .slice(0, 100).map((item) => ({ cardId: item.id, seatId: item.controllerSeatId }))
}
