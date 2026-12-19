// A10: Stack sweep (counter/exile all spells/abilities), stack spell color changes,
// and emptying players' mana pools (Mana Short, Power Sink, Kadena's Silencer,
// Summary Dismissal, Reverse the Polarity, Eight-and-a-Half-Tails, Ersatz Gnomes).

import { getRuntimeArray } from '../../rules-state.mjs'
import { PLAYER_SET, resolvePlayers } from '../refs.mjs'
import { arrayOf, literal, optional, string } from '../schema.mjs'
import { setSpellCardColors } from '../../faces/spell-faces.mjs'
import { defineOp } from './define.mjs'
import { counter, exileSpellFromStack } from './stack.mjs'

const ABILITY_KINDS = new Set(['activatedAbility', 'triggeredAbility'])
const MANA_KEYS = ['white', 'blue', 'black', 'red', 'green', 'colorless']

export const emptyManaPool = defineOp({
  op: 'emptyManaPool',
  fields: {
    players: PLAYER_SET,
  },
  execute(ctx, step) {
    for (const seat of resolvePlayers(ctx, step.players)) {
      if (seat.manaCounters && typeof seat.manaCounters === 'object') {
        for (const key of MANA_KEYS) {
          if (typeof seat.manaCounters[key] === 'number') seat.manaCounters[key] = 0
        }
      }
      if (Array.isArray(seat.restrictedMana)) seat.restrictedMana = []
      if (Array.isArray(seat.conditionalMana)) seat.conditionalMana = []
      if (Array.isArray(seat.manaPool)) seat.manaPool = []
      ctx.events.push({ type: 'mana-pool-emptied', seatId: seat.id })
    }
    return undefined
  },
  describe: () => 'empty mana pool',
})

export const sweepStack = defineOp({
  op: 'sweepStack',
  fields: {
    action: literal('counter', 'exile'),
    kind: literal('spells', 'abilities', 'spellsAndAbilities'),
    controller: optional(literal('all', 'opponents', 'you')),
    excludeSelf: optional(literal(true)),
  },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const controllerFilter = step.controller ?? 'all'
    const selfId = ctx.stackObject?.id
    const selfController = ctx.stackObject?.controllerSeatId
    const matching = [...stack].filter((item) => {
      if (step.excludeSelf === true && item.id === selfId) return false
      const isSpell = item.kind === 'spell'
      const isAbility = ABILITY_KINDS.has(item.kind)
      if (step.kind === 'spells' && !isSpell) return false
      if (step.kind === 'abilities' && !isAbility) return false
      if (step.kind === 'spellsAndAbilities' && !isSpell && !isAbility) return false
      if (controllerFilter === 'opponents' && item.controllerSeatId === selfController) return false
      if (controllerFilter === 'you' && item.controllerSeatId !== selfController) return false
      return true
    })
    for (const item of matching) {
      if (step.action === 'counter') {
        counter.execute(ctx, { stackObject: item.id })
      } else if (item.kind === 'spell') {
        exileSpellFromStack.execute(ctx, { stackObject: item.id })
      } else {
        // Abilities cannot be exiled; remove them only if countering.
        counter.execute(ctx, { stackObject: item.id })
      }
    }
    return undefined
  },
  describe: (step) => `${step.action} all ${step.kind} on the stack`,
})

export const setStackSpellColors = defineOp({
  op: 'setStackSpellColors',
  fields: {
    stackObject: string({ maxLength: 64 }),
    colors: arrayOf(literal('W', 'U', 'B', 'R', 'G'), { min: 0, max: 5 }),
    // B25: "until end of turn" (400.7a: the permanent the spell becomes keeps the color that long).
    duration: optional(literal('untilEndOfTurn')),
  },
  execute(ctx, step) {
    const stack = getRuntimeArray(ctx.turnState, 'stack')
    const item = stack.find((entry) => entry.id === step.stackObject && entry.kind === 'spell')
    if (!item) return undefined
    const nextColors = [...step.colors]
    item.colorOverride = nextColors
    if (step.duration) item.colorOverrideDuration = step.duration
    else delete item.colorOverrideDuration
    // B25, RV45S: the card keeps its own colors, for the permanent it becomes (its color then comes from the effect, 400.7a).
    if (item.cardSnapshot && typeof item.cardSnapshot === 'object') item.cardSnapshot = setSpellCardColors(item.cardSnapshot, nextColors)
    ctx.events.push({ type: 'spell-colors-changed', stackObjectId: item.id, colors: nextColors })
    return undefined
  },
  describe: (step) => `set stack spell colors to [${step.colors.join(', ')}]`,
})
