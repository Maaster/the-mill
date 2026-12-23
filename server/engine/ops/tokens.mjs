// Creating tokens through the canonical token-creation path.

import { createTokenAttachedToSource } from '../../rules-permanents.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities, isCreature } from '../../rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../rules-state/rules-counters.mjs'
import { createTokensForRules } from '../../rules-state/rules-tokens.mjs'
import { cardHasRule, getBattlefieldReplacementEffects } from '../../card-rules.mjs'
import { findAvailableEsixForSeat } from '../domains/layers-and-text.mjs'
import { removeReturnedCombatants } from '../combat-restrictions.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer, resolvePlayers, seatedLiveSeats } from '../refs.mjs'
import { arrayOf, boolean, integer, json, literal, object, optional, string, union } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { triggeredAbility } from '../ability-builders.mjs'

// A token's characteristics.
const TOKEN = object({
  name: string({ maxLength: 120 }),
  typeLine: string({ maxLength: 160 }),
  // A number, or a quantity evaluated as the token is created (X/X tokens).
  power: optional(QUANTITY),
  toughness: optional(QUANTITY),
  crewPowerBonus: optional(integer({ min: 0, max: 999 })),
  powerBonusIfArtifactEnteredThisTurn: optional(object({
    power: integer({ min: 0, max: 999 }),
    toughness: integer({ min: 0, max: 999 }),
  })),
  colors: arrayOf(literal('W', 'U', 'B', 'R', 'G'), { max: 5 }),
  keywords: arrayOf(string({ maxLength: 40 }), { max: 16 }),
  // LT2: the number of a keyword with one ("toxic 1"); KT3: "firebending 1"; P6.3B: "devour 2".
  keywordValues: optional(object({ Toxic: optional(integer({ min: 1, max: 99 })),
    Firebending: optional(integer({ min: 1, max: 99 })),
    Ward: optional(integer({ min: 1, max: 99 })),
    Vanishing: optional(integer({ min: 1, max: 99 })),
    Devour: optional(integer({ min: 1, max: 99 })) })),
  oracleText: optional(string({ maxLength: 500 })),
  // KA1: a number, or a quantity evaluated as the token is created ("incubate X").
  plusOneCounters: optional(QUANTITY),
  loyalty: optional(string({ maxLength: 20 })),
  // K1E: predefined named card tokens with a printed mana cost and mana value (111.10 / 202.3).
  manaCost: optional(string({ maxLength: 40 })),
  cmc: optional(integer({ min: 0, max: 30 })),
})

// Structured form -> the token description the canonical path expects.
function tokenDescription(ctx, step) {
  const player = step.for === undefined ? null : resolvePlayer(ctx, step.for)
  const defender = step.attacking?.defender ? resolvePlayer(ctx, step.attacking.defender) : null
  const eachOpponentIds = step.attacking?.eachOpponent === true
    ? resolvePlayers(ctx, 'opponents').map((opponent) => opponent.id) : null
  const { name, ...characteristics } = step.token
  for (const field of ['power', 'toughness', 'plusOneCounters']) {
    if (characteristics[field] !== undefined) {
      characteristics[field] = Math.max(0, Math.min(999, evaluateQuantity(ctx, characteristics[field])))
    }
  }
  return {
    type: 'createTokens',
    tokenName: name,
    tokenDefinition: structuredClone(characteristics),
    ...(step.for === undefined ? {} : { targetSeatId: player?.id ?? -1 }),
    ...(step.tapped ? { tapped: true } : {}),
    ...(step.attacking?.defender ? { attacking: true, defendingSeatId: defender?.id } : {}),
    ...(eachOpponentIds ? { attacking: true, defendingSeatIds: eachOpponentIds } : {}),
    ...(step.sacrificeAtNextEndStep ? { sacrificeAtNextEndStep: true } : {}),
    ...(step.destroyAtNextEndStep ? { destroyAtNextEndStep: true } : {}),
    ...(step.linkExiledSource ? { linkExiledSourceToCreatedToken: true } : {}),
    ...(step.temporaryKeywords ? { temporaryKeywords: [...step.temporaryKeywords] } : {}),
    ...(step.hasteUntilEndOfTurn ? { grantHasteUntilEndOfTurn: true } : {}),
  }
}

// TK1: "create a token that's tapped and attacking" with nothing named as
// what it attacks. 508.4: as each token enters, its controller chooses which
// defending player, planeswalker a defending player controls or battle a
// defending player protects it attacks; it was never declared as an
// attacker, so "whenever ... attacks" doesn't trigger for it. 508.4b: under
// the control of a player other than the active player, or outside combat,
// it enters but isn't attacking.
export const COMBAT_STEPS = new Set(['declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endOfCombat'])

const seatName = (seat) => typeof seat.playerName === 'string' && seat.playerName ? seat.playerName.slice(0, 120) : `Player ${seat.id}`

export function attackTargetOptions(ctx, controllerSeatId, onlySeatId) {
  // U1: `ofPlayer` limits the choice to that player and the planeswalkers and battles they protect ("that player or a planeswalker they control").
  const opponents = seatedLiveSeats(ctx).filter((seat) => seat.id !== controllerSeatId
    && (onlySeatId === undefined || seat.id === onlySeatId))
  const options = []
  for (const opponent of opponents) {
    options.push({ value: `seat:${opponent.id}`, label: seatName(opponent), seatId: opponent.id })
  }
  for (const seat of ctx.seats) {
    for (const permanent of seat.battlefieldCards ?? []) {
      const typeLine = deriveCardCharacteristics(permanent, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine ?? ''
      const protector = /\bBattle\b/i.test(typeLine) ? permanent.battleProtectorSeatId
        : /\bPlaneswalker\b/i.test(typeLine) ? seat.id : null
      const defending = opponents.find((opponent) => opponent.id === protector)
      if (!defending) continue
      options.push({ value: `card:${permanent.id}`, seatId: defending.id, cardId: permanent.id,
        label: `${permanent.name} (${seatName(defending)})`.slice(0, 300) })
    }
  }
  return options
}

export function recordChosenAttack(ctx, tokenId, option) {
  // A creature that left combat by leaving the battlefield can return attacking (400.7).
  removeReturnedCombatants(ctx.seats, ctx.turnState)
  const attackers = ctx.turnState.attackers ??= []
  if (attackers.some((attack) => attack.cardId === tokenId)) return
  attackers.push({ cardId: tokenId, defenderSeatId: option.seatId, ...(option.cardId ? { defenderCardId: option.cardId } : {}) })
}

// The created creature tokens still on the controller's battlefield wait for
// their choice, one at a time; with one option it is made for them.
export function nextAttackChoice(ctx, state) {
  const { controllerSeatId } = state
  while (state.tokenIds.length > 0) {
    const options = attackTargetOptions(ctx, controllerSeatId, state.onlySeatId)
    const token = findBattlefieldCard(ctx.seats, state.tokenIds[0])
    if (!token || token.seat.id !== controllerSeatId || options.length === 0) {
      state.tokenIds.shift()
      continue
    }
    if (options.length === 1) {
      recordChosenAttack(ctx, state.tokenIds.shift(), options[0])
      continue
    }
    const statsText = (token.card.power !== undefined || token.card.toughness !== undefined)
      ? `${token.card.power ?? '?'}/${token.card.toughness ?? '?'}`
      : ''
    const kwText = Array.isArray(token.card.keywords) && token.card.keywords.length > 0
      ? token.card.keywords.slice(0, 4).join(', ')
      : ''
    const summary = [statsText, kwText].filter(Boolean).join(' · ')
    return { decision: { type: 'chooseOption', chooserSeatId: controllerSeatId,
      prompt: `Choose what ${token.card.name}${summary ? ` (${summary})` : ''} is attacking.`,
      options: options.map(({ value, label }) => ({ value, label })) }, state: { attackChoices: state } }
  }
  return undefined
}

function chooseAttacks(ctx, eventsBefore, onlySeatId, forSeatId) {
  const controllerSeatId = Number.isSafeInteger(forSeatId) ? forSeatId : ctx.stackObject.controllerSeatId
  if (ctx.turnState.activeSeatId !== controllerSeatId || !COMBAT_STEPS.has(ctx.turnState.step)) return undefined
  const tokenIds = ctx.events.slice(eventsBefore).filter((event) => event.type === 'token-created'
    && typeof event.cardId === 'string').map((event) => event.cardId).filter((cardId, index, all) => {
    const token = findBattlefieldCard(ctx.seats, cardId)
    return all.indexOf(cardId) === index && token?.seat.id === controllerSeatId
      && isCreature(token.card, deriveCardCharacteristics(token.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))
  })
  return nextAttackChoice(ctx, { controllerSeatId, tokenIds, ...(onlySeatId !== undefined ? { onlySeatId } : {}) })
}

// Create `amount` (times `multiplier`) tokens with the given
// characteristics. Legacy: `fromInstruction` uses the legacy instruction being
// executed as the token description; some legacy helpers locate that
// instruction on the stack by identity to open follow-up choices.
export const createTokens = defineOp({
  op: 'createTokens',
  decides: true,
  fields: {
    token: optional(TOKEN),
    // Who gets the tokens (default: the controller).
    for: optional(PLAYER_REF),
    tapped: optional(boolean()),
    // `defender`: the player it attacks; `chosen`: the controller chooses (TK1);
    // `eachOpponent`: simultaneous tokens attacking each opponent in turn (RV47S).
    attacking: optional(union(object({ defender: PLAYER_REF }), object({ chosen: literal(true), ofPlayer: optional(PLAYER_REF) }),
      object({ eachOpponent: literal(true) }))),
    sacrificeAtNextEndStep: optional(boolean()),
    mobilizeToken: optional(boolean()),
    destroyAtNextEndStep: optional(boolean()),
    // AE1: "exile it at the beginning of the next end step".
    exileAtNextEndStep: optional(boolean()),
    linkExiledSource: optional(boolean()),
    temporaryKeywords: optional(arrayOf(string({ maxLength: 40 }), { max: 16 })),
    hasteUntilEndOfTurn: optional(boolean()),
    fromInstruction: optional(literal(true)),
    // A legacy token description embedded in the step (for an instruction
    // nested inside another legacy instruction).
    spec: optional(json({ maxLength: 20000 })),
    amount: QUANTITY,
    // The amount is multiplied by this, for "for each" token counts.
    multiplier: optional(QUANTITY),
    // TX5: the tokens this step created, as [{ cardId, seatId }], for later
    // steps ("create a 0/0 Fractal creature token. Put X +1/+1 counters on it").
    bind: optional(BINDING_NAME),
    // P6.3B: inline triggered abilities on created tokens (e.g. Ashiok, Wicked Manipulator's Nightmare tokens).
    addTriggers: optional(arrayOf(json({ maxLength: 8000 }), { min: 1, max: 4 })),
    // P6.4C: link created tokens to source permanent (`createdWithSource`, for Tetravus & Tombstone Stairwell).
    linkToSource: optional(literal(true)),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.attackChoices) {
      const state = resume.state.attackChoices
      const option = attackTargetOptions(ctx, state.controllerSeatId, state.onlySeatId).find((entry) => entry.value === resume.answer?.value)
      if (option) recordChosenAttack(ctx, state.tokenIds.shift(), option)
      return nextAttackChoice(ctx, state)
    }
    // TO1: tokens for a player who isn't there (a binding that names nobody,
    // a player who left the game): none are created, and the rest goes on,
    // unless the step names its own error for that case.
    if (!resume.state && step.for !== undefined && step.token && step.error === undefined
      && !resolvePlayer(ctx, step.for)) return undefined
    const spec = resume.state?.spec ?? step.spec
      ?? (step.fromInstruction ? ctx.legacyInstruction : step.token ? tokenDescription(ctx, step) : null)
    if (!spec || typeof spec !== 'object') return step.error ?? 'The token description is missing.'
    const count = resume.state?.count ?? (() => {
      const baseCount = evaluateQuantity(ctx, step.amount)
      const multiplier = step.multiplier === undefined ? 1 : evaluateQuantity(ctx, step.multiplier)
      return { baseCount, count: baseCount * multiplier }
    })()
    let effectiveSpec = spec
    if (resume.state?.tokenReplacementChoice) {
      const { tokens } = resume.state.tokenReplacementChoice
      const answerValue = resume.answer?.value
      if (typeof answerValue === 'string' && answerValue.startsWith('token:')) {
        const chosenTok = tokens[Number(answerValue.slice(6))]
        if (chosenTok) {
          effectiveSpec = { ...spec, tokenName: chosenTok.name, tokenDefinition: structuredClone(chosenTok) }
        }
      }
    } else if (!resume.state && spec.choice === undefined && spec.skipTokenReplacements !== true && count.baseCount > 0 && count.count > 0) {
      const seatId = Number.isSafeInteger(spec.targetSeatId) ? spec.targetSeatId : ctx.stackObject.controllerSeatId
      const seat = ctx.seats.find((entry) => entry.id === seatId && !entry.isEliminated)
      const choiceEffect = seat && getBattlefieldReplacementEffects(ctx.seats).find((effect) => {
        if (effect.eventType !== 'token-creation' || effect.operation?.type !== 'replaceTokenChoice'
          || effect.controllerSeatId !== seat.id || !Array.isArray(effect.operation.tokens)) return false
        const requiredType = effect.condition?.tokenType
        if (!requiredType) return true
        const typeLine = spec.tokenDefinition?.typeLine ?? ''
        return new RegExp(`\\b${requiredType}\\b`, 'i').test(typeLine)
      })
      if (choiceEffect) {
        const tokens = choiceEffect.operation.tokens
        const options = [
          ...(choiceEffect.operation.optional !== false
            ? [{ value: 'keep', label: `Create ${spec.tokenName ?? 'original'} token(s)` }] : []),
          ...tokens.map((tok, index) => ({
            value: `token:${index}`,
            label: tok.power !== undefined || tok.toughness !== undefined
              ? `Create ${tok.power ?? '?'}/${tok.toughness ?? '?'} ${tok.name} token(s)`
              : `Create ${tok.name} token(s)`,
          })),
        ]
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Choose which tokens to create instead.',
            options,
          },
          state: { spec, count, tokenReplacementChoice: { tokens: structuredClone(tokens) } },
        }
      }
    }
    if ((!resume.state || resume.state?.tokenReplacementChoice) && effectiveSpec.choice === undefined) {
      const seatId = Number.isSafeInteger(effectiveSpec.targetSeatId) ? effectiveSpec.targetSeatId : ctx.stackObject.controllerSeatId
      const seat = ctx.seats.find((entry) => entry.id === seatId && !entry.isEliminated)
      const crownEffect = seat && getBattlefieldReplacementEffects(ctx.seats).find((effect) => {
        const equipment = findBattlefieldCard(ctx.seats, effect.sourceCardId)?.card
        return effect.eventType === 'token-creation'
          && effect.operation?.type === 'replaceWithAttachedCreatureCopies'
          && effect.controllerSeatId === seat.id
          && typeof equipment?.attachedToCardId === 'string'
          && equipment.mirrormindReplacementTurnNumber !== ctx.turnState.turnNumber
      })
      const crown = crownEffect && findBattlefieldCard(ctx.seats, crownEffect.sourceCardId)?.card
      const creature = crown && findBattlefieldCard(ctx.seats, crown.attachedToCardId)
      const attachedChars = creature ? deriveCardCharacteristics(creature.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState) : null
      const crownIsAura = /\bAura\b/i.test(crown?.type_line ?? '')
      if (count.baseCount > 0 && count.count > 0 && crown && creature
        && (isCreature(creature.card, attachedChars) || (crownIsAura && /\bArtifact\b/i.test(attachedChars?.typeLine ?? '')))) {
        return { decision: { type: 'yesNo', chooserSeatId: seat.id,
          prompt: `Use ${crown.name} to create copies of the attached permanent instead?`,
          yesLabel: 'Create copies', noLabel: 'Create the tokens' },
        state: { spec: { ...effectiveSpec, mirrormindCrownCardId: crown.id,
          mirrormindCreatureCardId: creature.card.id }, count } }
      }
      // P6.5C: Esix, Fractal Bloom — first time you would create one or more tokens during each of your turns
      const esix = seat && count.baseCount > 0 && count.count > 0 && !effectiveSpec.esixChecked
        ? findAvailableEsixForSeat(ctx.seats, ctx.turnState, seat, cardHasRule, hasLostAllAbilities)
        : null
      if (esix) {
        const otherCreatures = ctx.seats.flatMap((s) => (s.battlefieldCards ?? [])
          .filter((c) => c.id !== esix.id && isCreature(c, deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))))
        if (otherCreatures.length > 0) {
          return {
            decision: {
              type: 'chooseOption',
              chooserSeatId: seat.id,
              prompt: `${esix.name}: choose a creature other than ${esix.name} to create copies of instead, or create the original tokens.`,
              options: [
                { value: '__decline__', label: `Create original ${effectiveSpec.tokenName ?? 'token'}(s)` },
                ...otherCreatures.map((c) => ({ value: `esix:${c.id}`, label: `Create copies of ${c.name}` })),
              ],
            },
            state: { spec: { ...effectiveSpec, esixChecked: true }, count, esixChoice: true },
          }
        }
      }
    } else if (resume.state?.esixChoice === true) {
      const val = resume.answer?.value
      if (typeof val === 'string' && val.startsWith('esix:')) {
        effectiveSpec.esixCopyCardId = val.slice(5)
      }
    } else if (!resume.state?.tokenReplacementChoice) {
      effectiveSpec.choice = resume.answer?.value === 'yes' ? 'do' : 'decline'
    }
    const eventsBefore = ctx.events.length
    const error = createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, effectiveSpec, ctx.events, () => {
      return count
    })
    if (error) return step.error ?? error
    if (step.bind !== undefined) {
      ctx.bindings[step.bind] = ctx.events.slice(eventsBefore)
        .filter((event) => event.type === 'token-created' && typeof event.cardId === 'string')
        .map((event) => ({ cardId: event.cardId, seatId: event.seatId }))
    }
    // AE1: "Exile it/them at the beginning of the next end step": each token
    // this step created (during an end step, the next turn's end step).
    if (step.exileAtNextEndStep) {
      const turnNumber = ctx.turnState.turnNumber + (ctx.turnState.step === 'endStep' ? 1 : 0)
      for (const event of ctx.events.slice(eventsBefore)) {
        if (event.type !== 'token-created') continue
        const created = findBattlefieldCard(ctx.seats, event.cardId)?.card
        if (created) created.exileAtNextEndStepTurnNumber = turnNumber
      }
    }
    if (Array.isArray(step.addTriggers) && step.addTriggers.length > 0) {
      const added = step.addTriggers.filter((ability) => ability?.kind === 'triggered').flatMap((ability) => triggeredAbility(ability))
      for (const event of ctx.events.slice(eventsBefore)) {
        if (event.type !== 'token-created') continue
        const created = findBattlefieldCard(ctx.seats, event.cardId)?.card
        if (created) created.copiedTriggeredAbilities = [...(created.copiedTriggeredAbilities ?? []), ...structuredClone(added)]
      }
    }
    if (step.linkToSource === true && typeof ctx.stackObject?.sourceCardId === 'string') {
      const sourceId = ctx.stackObject.sourceCardId
      const snap = ctx.stackObject.cardSnapshot
      const live = findBattlefieldCard(ctx.seats, sourceId)?.card
      const exits = (snap?.id === sourceId ? snap.battlefieldExits : live?.battlefieldExits) ?? 0
      for (const event of ctx.events.slice(eventsBefore)) {
        if (event.type !== 'token-created') continue
        const created = findBattlefieldCard(ctx.seats, event.cardId)?.card
        if (created) created.createdWithSource = { cardId: sourceId, exits }
      }
    }
    if (step.mobilizeToken === true) {
      for (const event of ctx.events.slice(eventsBefore)) {
        if (event.type !== 'token-created') continue
        const created = findBattlefieldCard(ctx.seats, event.cardId)?.card
        if (created) {
          created.mobilizeToken = true
          created.mobilizeSacrificeTurnNumber = ctx.turnState.turnNumber
        }
      }
    }
    if (!step.attacking?.chosen) return undefined
    const only = step.attacking.ofPlayer !== undefined ? (resolvePlayer(ctx, step.attacking.ofPlayer)?.id ?? -1) : undefined
    const forSeatId = step.for !== undefined ? resolvePlayer(ctx, step.for)?.id : effectiveSpec.targetSeatId
    return chooseAttacks(ctx, eventsBefore, only, forSeatId)
  },
  describe: () => 'create tokens',
})

// Spend all of a source's counters to create the same number of tokens, once
// the source has reached the threshold (Lightning Coils).
export const spendSourceCountersForTokens = defineOp({
  op: 'spendSourceCountersForTokens',
  fields: {
    counterType: string({ maxLength: 40 }),
    minimum: integer({ min: 1, max: 999 }),
    spec: json({ maxLength: 20000 }),
  },
  execute(ctx, step) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!source) return undefined
    const count = getCounterAmount(source.card, step.counterType)
    if (count < step.minimum) return undefined
    adjustPermanentCounter(source.card, step.counterType, -count)
    const error = createTokensForRules(ctx.seats, ctx.turnState, ctx.stackObject, step.spec, ctx.events,
      () => ({ baseCount: count, count }))
    return error ? step.error ?? error : undefined
  },
  describe: () => 'spend source counters to create tokens',
})

// A token description as legacy card definitions write it: power and
// toughness may be strings, colors may be letters or names.
const ATTACHED_TOKEN = object({
  name: string({ maxLength: 120 }),
  typeLine: string({ maxLength: 160 }),
  power: union(integer({ min: 0, max: 999 }), string({ maxLength: 4, pattern: /^\d{1,3}$/ })),
  toughness: union(integer({ min: 0, max: 999 }), string({ maxLength: 4, pattern: /^\d{1,3}$/ })),
  colors: optional(arrayOf(string({ maxLength: 10 }), { max: 5 })),
  keywords: optional(arrayOf(string({ maxLength: 40 }), { max: 16 })),
})

// Create one creature token and attach the source Equipment to it (Living
// Weapon, For Mirrodin!). With `countersFromSourceX`, the token gets +1/+1
// counters equal to the X paid for the source.
export const createAttachedToken = defineOp({
  op: 'createAttachedToken',
  fields: {
    token: ATTACHED_TOKEN,
    countersFromSourceX: optional(boolean()),
  },
  execute(ctx, step) {
    const { name, ...tokenDefinition } = step.token
    const spec = {
      type: 'createTokenAndAttachSource',
      tokenName: name,
      tokenDefinition,
      ...(step.countersFromSourceX ? { initialPlusOneCountersFromSourceX: true } : {}),
    }
    createTokenAttachedToSource(ctx.seats, ctx.turnState, ctx.stackObject, spec, ctx.events,
      ctx.legacyInstruction ?? spec)
    return undefined
  },
  describe: () => 'create a token and attach the source to it',
})
