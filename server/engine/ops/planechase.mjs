// Effect-engine operations for Planechase (CR 901, CR 701.31, #401):
// `rollPlanarDie`, `planeswalk`, and `chaosEnsues`.

import {
  countExtraPlanarDice,
  getPlanarControllerSeatId,
  hasPlaneswalkLookTopTwo,
  isPlaneCard,
  performPlaneswalk,
  performRollPlanarDie,
  rollPlanarDieFace,
  triggerChaosEnsues,
} from '../planechase.mjs'
import { getCardRuleDefinition, refreshBattlefieldRuleEffects } from '../../card-rules.mjs'
import { randomInt } from '../random.mjs'
import { PLAYER_REF, resolvePlayer } from '../refs.mjs'
import { boolean, literal, optional, union } from '../schema.mjs'
import { defineOp } from './define.mjs'

export const rollPlanarDie = defineOp({
  op: 'rollPlanarDie',
  decides: true,
  fields: {
    optional: optional(boolean()),
  },
  execute(ctx, step, { state, answer } = {}) {
    const seatId = ctx.stackObject.controllerSeatId
    if (!ctx.turnState || ctx.turnState.planechaseEnabled !== true) return undefined

    if (!state && step.optional === true) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seatId,
          prompt: 'Roll the planar die?',
          options: [
            { value: 'yes', label: 'Roll the planar die' },
            { value: 'no', label: 'Decline' },
          ],
        },
        state: { stage: 'confirm' },
      }
    }

    if (state?.stage === 'confirm') {
      if (answer?.value !== 'yes') return undefined
    }

    if (state?.stage === 'chooseFace') {
      const idx = Number(answer?.value)
      performRollPlanarDie(
        ctx.seats,
        ctx.turnState,
        seatId,
        {
          isSpecialAction: false,
          ignoreExtraDice: true,
          forcedFaces: state.rolledFaces,
          chosenFaceIndex: Number.isSafeInteger(idx) ? idx : 0,
        },
        ctx.events,
      )
      return undefined
    }

    // Check Ichor Elixir extra planar die replacement.
    const extra = countExtraPlanarDice(ctx.seats, ctx.turnState, seatId)
    if (extra > 0) {
      const rolledFaces = Array.from({ length: 1 + extra }, () => rollPlanarDieFace())
      const uniqueFaces = new Set(rolledFaces)
      if (uniqueFaces.size > 1) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seatId,
            prompt: 'You rolled multiple planar dice. Choose which result to keep (the other is ignored):',
            options: rolledFaces.map((face, idx) => ({
              value: String(idx),
              label: face === 'planeswalk' ? 'Planeswalk symbol' : face === 'chaos' ? 'Chaos symbol' : 'Blank face',
            })),
          },
          state: { stage: 'chooseFace', rolledFaces },
        }
      }
      performRollPlanarDie(
        ctx.seats,
        ctx.turnState,
        seatId,
        { isSpecialAction: false, ignoreExtraDice: true, forcedFaces: rolledFaces, chosenFaceIndex: 0 },
        ctx.events,
      )
      return undefined
    }

    performRollPlanarDie(ctx.seats, ctx.turnState, seatId, { isSpecialAction: false }, ctx.events)
    return undefined
  },
})

export const planeswalk = defineOp({
  op: 'planeswalk',
  decides: true,
  fields: {
    optional: optional(boolean()),
    mode: optional(union(literal('interplanarTunnel'), literal('spatialMerging'))),
  },
  execute(ctx, step, { state, answer } = {}) {
    const seatId = ctx.stackObject.controllerSeatId
    if (!ctx.turnState || ctx.turnState.planechaseEnabled !== true) return undefined
    const controllerSeatId = getPlanarControllerSeatId(ctx.seats, ctx.turnState) ?? seatId
    const deck = ctx.turnState.planechaseSharedDeck !== false
      ? (ctx.turnState.planarDeck ?? [])
      : ((ctx.seats ?? []).find((s) => s.id === controllerSeatId)?.planarDeck ?? [])

    if (step.mode === 'spatialMerging') {
      const revealedPlanes = []
      const otherRevealed = []
      while (deck.length > 0 && revealedPlanes.length < 2) {
        const next = deck.shift()
        if (isPlaneCard(next)) revealedPlanes.push(next)
        else otherRevealed.push(next)
      }
      for (const card of otherRevealed) deck.push(card)
      if (revealedPlanes.length > 0) {
        performPlaneswalk(ctx.seats, ctx.turnState, seatId, { arrivedCards: revealedPlanes }, ctx.events)
      }
      return undefined
    }

    if (step.mode === 'interplanarTunnel') {
      if (state?.stage === 'interplanarPick') {
        const pickedIdx = Number(answer?.value)
        const planes = state.planes ?? []
        const chosen = (Number.isSafeInteger(pickedIdx) && planes[pickedIdx]) ? planes[pickedIdx] : planes[0]
        const rest = [...planes.filter((p) => p?.id !== chosen?.id), ...(state.others ?? [])]
        for (let i = rest.length - 1; i > 0; i -= 1) {
          const j = randomInt(i + 1)
          ;[rest[i], rest[j]] = [rest[j], rest[i]]
        }
        if (chosen) deck.unshift(chosen)
        for (const card of rest) deck.push(card)
        return undefined
      }
      const planes = []
      const others = []
      while (deck.length > 0 && planes.length < 5) {
        const next = deck.shift()
        if (isPlaneCard(next)) planes.push(next)
        else others.push(next)
      }
      if (planes.length === 0) {
        for (const card of others) deck.push(card)
        return undefined
      }
      if (planes.length === 1) {
        deck.unshift(planes[0])
        for (const card of others) deck.push(card)
        return undefined
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seatId,
          prompt: 'Interplanar Tunnel: Choose a revealed Plane card to put on top of the planar deck (you will planeswalk to it):',
          options: planes.map((p, idx) => ({ value: String(idx), label: p.name })),
        },
        state: { stage: 'interplanarPick', planes, others },
      }
    }

    if (!state && step.optional === true) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: seatId,
          prompt: 'Do you want to planeswalk?',
          options: [
            { value: 'yes', label: 'Planeswalk' },
            { value: 'no', label: 'Stay on current plane' },
          ],
        },
        state: { stage: 'confirm' },
      }
    }

    if (state?.stage === 'confirm') {
      if (answer?.value !== 'yes') return undefined
    }

    if (state?.stage === 'susanForeman') {
      const chosenTop = answer?.value === '1' ? 1 : 0
      const putTopIndexOnBottom = chosenTop === 1 ? 0 : 1
      performPlaneswalk(ctx.seats, ctx.turnState, seatId, { putTopIndexOnBottom }, ctx.events)
      return undefined
    }

    // Susan Foreman replacement: look at top two cards of planar deck, put one on bottom and the other on top, then planeswalk.
    if (hasPlaneswalkLookTopTwo(ctx.seats, ctx.turnState, seatId)) {
      const deck = ctx.turnState.planechaseSharedDeck !== false
        ? (ctx.turnState.planarDeck ?? [])
        : ((ctx.seats ?? []).find((s) => s.id === seatId)?.planarDeck ?? [])
      if (deck.length >= 2) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seatId,
            prompt: 'Susan Foreman: Look at the top two cards of your planar deck. Choose which plane to planeswalk to (the other goes on the bottom):',
            options: [
              { value: '0', label: deck[0].name },
              { value: '1', label: deck[1].name },
            ],
          },
          state: { stage: 'susanForeman' },
        }
      }
    }

    performPlaneswalk(ctx.seats, ctx.turnState, seatId, {}, ctx.events)
    return undefined
  },
})

export const chaosEnsues = defineOp({
  op: 'chaosEnsues',
  fields: {},
  execute(ctx) {
    const seatId = ctx.stackObject.controllerSeatId
    triggerChaosEnsues(ctx.seats, ctx.turnState, seatId, ctx.events)
  },
})

export const setPlanarRule = defineOp({
  op: 'setPlanarRule',
  fields: {
    rule: literal('chaoticAetherBlankIsChaos'),
  },
  execute(ctx, step) {
    if (!ctx.turnState) return undefined
    if (step.rule === 'chaoticAetherBlankIsChaos') {
      ctx.turnState.chaoticAetherActive = true
    }
    return undefined
  },
})

// Pools of Becoming {CHAOS} (mode: 'topThree', default): reveal top 3 of planar deck, trigger their chaos abilities, put on bottom.
// The Fertile Lands of Saulvinia {CHAOS} (mode: 'untilPlane'): reveal until a plane card, trigger its chaos ability, put revealed on bottom.
export const poolsOfBecomingChaos = defineOp({
  op: 'poolsOfBecomingChaos',
  fields: {
    mode: optional(union(literal('topThree'), literal('untilPlane'))),
  },
  execute(ctx, step) {
    const seatId = ctx.stackObject.controllerSeatId
    if (!ctx.turnState || ctx.turnState.planechaseEnabled !== true) return undefined
    const deck = ctx.turnState.planechaseSharedDeck !== false
      ? (ctx.turnState.planarDeck ?? [])
      : ((ctx.seats ?? []).find((s) => s.id === seatId)?.planarDeck ?? [])
    if (!Array.isArray(deck) || deck.length === 0) return undefined
    const revealed = []
    if (step.mode === 'untilPlane') {
      while (deck.length > 0) {
        const next = deck.shift()
        revealed.push(next)
        if (isPlaneCard(next)) break
      }
    } else {
      revealed.push(...deck.splice(0, Math.min(3, deck.length)))
    }
    ctx.turnState.stack ??= []
    const toTrigger = step.mode === 'untilPlane'
      ? revealed.filter(isPlaneCard).slice(-1)
      : revealed
    for (const plane of toTrigger) {
      const rule = getCardRuleDefinition(plane)
      const chaosTriggers = (rule?.triggeredAbilities ?? []).filter((t) => t?.eventType === 'chaos-ensues')
      for (const trig of chaosTriggers) {
        ctx.turnState.stack.push({
          id: `planar-reveal-chaos-${plane.id}-${ctx.turnState.stack.length}`,
          kind: 'triggeredAbility',
          label: `${plane.name} (Chaos)`,
          controllerSeatId: seatId,
          ownerSeatId: seatId,
          sourceCardId: plane.id,
          cardSnapshot: structuredClone(plane),
          instructions: structuredClone(trig.instructions ?? []),
          targets: [],
        })
      }
    }
    for (const plane of revealed) deck.push(plane)
    return undefined
  },
})

export const setPlanarPlayerChoice = defineOp({
  op: 'setPlanarPlayerChoice',
  fields: {
    player: optional(PLAYER_REF),
    choice: optional(union(literal('greenAnchor'), literal('redWaterfall'))),
    flip: optional(boolean()),
  },
  execute(ctx, step) {
    if (!ctx.turnState) return undefined
    ctx.turnState.planarPlayerChoices ??= {}
    if (step.flip === true) {
      const flipped = {}
      for (const seat of ctx.seats ?? []) {
        const current = ctx.turnState.planarPlayerChoices[seat.id]
        if (current === 'greenAnchor') {
          ctx.turnState.planarPlayerChoices[seat.id] = 'redWaterfall'
          flipped[seat.id] = 'redWaterfall'
        } else if (current === 'redWaterfall') {
          ctx.turnState.planarPlayerChoices[seat.id] = 'greenAnchor'
          flipped[seat.id] = 'greenAnchor'
        }
      }
      refreshBattlefieldRuleEffects(ctx.seats ?? [], ctx.turnState)
      ctx.events.push({
        type: 'planar-choices-flipped',
        planeName: ctx.turnState.activePlanes?.[0]?.name ?? 'Two Streams Facility',
        choices: flipped,
      })
      return undefined
    }
    if (step.player && step.choice) {
      const seat = resolvePlayer(ctx, step.player)
      if (seat) {
        ctx.turnState.planarPlayerChoices[seat.id] = step.choice
        refreshBattlefieldRuleEffects(ctx.seats ?? [], ctx.turnState)
        ctx.events.push({
          type: 'planar-choice-made',
          seatId: seat.id,
          choice: step.choice,
          planeName: ctx.turnState.activePlanes?.[0]?.name ?? 'Two Streams Facility',
        })
      }
    }
    return undefined
  },
})
