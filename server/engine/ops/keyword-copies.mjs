// Token copies of the resolving ability's creature card for keywords
// (Squad, Offspring, Embalm, Eternalize, Encore), through the canonical
// keyword-copy helper.

import { createKeywordCopyToken as createKeywordCopyTokenForRules } from '../../rules-permanents.mjs'
import { replaceTokenCreation } from '../../rules-state/rules-tokens.mjs'
import { arrayOf, boolean, integer, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

const CREATURE_CARD = /\b(?:Creature)\b/i
// V3: Squad also copies a noncreature permanent card (Endless Foot Assault): `anyPermanent`.
const PERMANENT_CARD = /\b(?:Creature|Enchantment|Artifact)\b/i
const LEGENDARY = /\bLegendary\b\s*/i

export const createKeywordCopyToken = defineOp({
  op: 'createKeywordCopyToken',
  fields: {
    count: optional(integer({ min: 1, max: 20 })),
    anyPermanent: optional(boolean()),
    power: optional(string({ maxLength: 8 })),
    toughness: optional(string({ maxLength: 8 })),
    addSubtype: optional(string({ maxLength: 40 })),
    colors: optional(arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 })),
    // Encore: one token per opponent that attacks that opponent this turn if
    // able, with haste, sacrificed at the next end step.
    encore: optional(boolean()),
    // Myriad: one token per other opponent than the defending player,
    // attacking that opponent, nonlegendary.
    myriadDefendingSeatId: optional(integer({ min: 0, max: 64 })),
    // Myriad, one opponent at a time ("you may create a token that's a copy of this creature that's tapped and attacking that player or a
    // planeswalker they control"): the binding holding the opponent ({ seatId }) and, optionally, the binding holding the chosen
    // planeswalker of theirs ([{ cardId }]). The token keeps Legendary (it is an exact copy).
    myriadOpponent: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
    myriadWalker: optional(string({ maxLength: 40, pattern: /^[A-Za-z][A-Za-z0-9_]{0,39}$/ })),
  },
  execute(ctx, step) {
    const { seats, turnState, stackObject, events } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const source = stackObject.cardSnapshot
    if (!seat || !source || !(step.anyPermanent === true ? PERMANENT_CARD : CREATURE_CARD).test(source.type_line ?? '')) {
      return step.error ?? 'This ability requires a creature-card copy.'
    }
    // R45: "if one or more tokens would be created" (Doubling Season, Peregrin Took) applies to these copies as to any token: how many are
    // made instead of `amount`. Tokens made for several opponents at once are one creation.
    const frontTypes = source.type_line.split('//', 1)[0].trim()
    const replacedCount = (amount) => replaceTokenCreation(seats, turnState, stackObject, { seatId: seat.id, amount,
      typeLine: `Token ${frontTypes}${step.addSubtype && !frontTypes.includes(step.addSubtype) ? `${frontTypes.includes('—') ? '' : ' —'} ${step.addSubtype}` : ''}` }, events)
    // The tokens for each of `opponents`, the added ones shared out in the same order.
    const eachOpponent = (opponents) => Array.from({ length: replacedCount(opponents.length) }, (_, index) => opponents[index % opponents.length])
    if (step.myriadOpponent !== undefined) {
      const opponentSeatId = [ctx.bindings[step.myriadOpponent]].flat()[0]?.seatId
      const opponent = seats.find((item) => item.id === opponentSeatId)
      if (!opponent || opponent.id === seat.id || !opponent.resumeToken || opponent.isEliminated) return undefined
      const walkerId = step.myriadWalker === undefined ? undefined : [ctx.bindings[step.myriadWalker]].flat()[0]?.cardId
      const walker = typeof walkerId === 'string'
        ? (opponent.battlefieldCards ?? []).find((card) => card.id === walkerId && /\bPlaneswalker\b/i.test(card.type_line ?? ''))
        : undefined
      turnState.attackers ??= []
      for (let made = replacedCount(1); made > 0; made -= 1) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events)
        if (!result.ok) return result.error
        result.token.rotation = 90
        result.token.myriadTokenTurnNumber = turnState.turnNumber
        turnState.attackers.push({ cardId: result.token.id, defenderSeatId: opponent.id, ...(walker ? { defenderCardId: walker.id } : {}) })
      }
      return undefined
    }
    if (step.myriadDefendingSeatId !== undefined) {
      const defendingSeat = seats.find((item) => item.id === step.myriadDefendingSeatId)
      if (!defendingSeat || defendingSeat.id === seat.id) return step.error ?? 'Myriad requires a defending opponent.'
      turnState.attackers ??= []
      for (const opponent of eachOpponent(seats.filter((item) => item.id !== seat.id && item.id !== defendingSeat.id
        && item.resumeToken && !item.isEliminated))) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events)
        if (!result.ok) return result.error
        result.token.type_line = result.token.type_line.replace(LEGENDARY, '')
        result.token.rotation = 90
        result.token.myriadTokenTurnNumber = turnState.turnNumber
        turnState.attackers.push({ cardId: result.token.id, defenderSeatId: opponent.id })
      }
      return undefined
    }
    if (step.encore) {
      // 702.141a: each token "attacks that opponent this turn if able": it is
      // created untapped and not attacking, with an attack requirement naming
      // that opponent (combat-rules checks it when attackers are declared).
      for (const opponent of eachOpponent(seats.filter((item) => item.id !== seat.id && item.resumeToken && !item.isEliminated))) {
        const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events, { encore: true })
        if (!result.ok) return result.error
        result.token.mustAttackThisTurnTurnNumber = turnState.turnNumber
        result.token.mustAttackSeatId = opponent.id
      }
      return undefined
    }
    const overrides = {
      ...(step.power !== undefined ? { power: step.power } : {}),
      ...(step.toughness !== undefined ? { toughness: step.toughness } : {}),
      ...(step.addSubtype !== undefined ? { addSubtype: step.addSubtype } : {}),
      ...(step.colors !== undefined ? { colors: step.colors } : {}),
    }
    for (let made = replacedCount(step.count ?? 1); made > 0; made -= 1) {
      const result = createKeywordCopyTokenForRules(seats, seat, source, turnState, events, overrides)
      if (!result.ok) return result.error
    }
    return undefined
  },
  describe: () => 'create a token copy of this card',
})
