// Permanent designations, Class levels, Room doors, untap locks, combat requirements, and entering attacking/blocking.

import { setClassLevel } from '../../../shared/class-level.ts'
import { getRoomDoorFaces, getUnlockedRoomDoors, isRoomCard, setRoomDoorUnlocked } from '../../faces/room-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../rules-characteristics.mjs'
import { getRuntimeArray } from '../../rules-state.mjs'
import { blockRequirementExits, currentBlockRequirements, removePermanentFromCombat } from '../combat-restrictions.mjs'
import { notedOnSource } from '../counter-helpers.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, liveSourceEntry, resolveObjects, resolvePlayer, seatedLiveSeats } from '../refs.mjs'
import { boolean, integer, json, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'
import { COMBAT_STEPS, attackTargetOptions, nextAttackChoice, recordChosenAttack } from './tokens.mjs'

// Designations a permanent can gain: monstrous (rule 701.37b), prepared, and
// a Vehicle that stays a creature. Each is stored as a card flag that stays
// until the permanent leaves the battlefield.
const DESIGNATION_FLAGS = {
  monstrous: 'isMonstrous',
  prepared: 'prepared',
  permanentlyAnimatedVehicle: 'isPermanentlyAnimatedVehicle',
}

export const designate = defineOp({
  op: 'designate',
  fields: {
    objects: OBJECT_SET,
    designation: literal('monstrous', 'prepared', 'permanentlyAnimatedVehicle'),
    // UX1: Monstrosity X's X, reported with the event ("up to X target creatures").
    eventX: optional(QUANTITY),
  },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      const already = card[DESIGNATION_FLAGS[step.designation]] === true
      card[DESIGNATION_FLAGS[step.designation]] = true
      // "When this becomes monstrous" (M1).
      if (step.designation === 'monstrous' && !already) {
        const x = step.eventX === undefined ? undefined : evaluateQuantity(ctx, step.eventX)
        ctx.events.push({ type: 'permanent-became-monstrous', cardId: card.id, seatId: seat.id,
          ...(Number.isSafeInteger(x) && x >= 0 ? { xValue: Math.min(999, x) } : {}) })
      }
    }
    return undefined
  },
  describe: (step) => `become ${step.designation}`,
})

// R45: "{cost}: Level N" (716.2a): the Class's level becomes N.
export const gainClassLevel = defineOp({
  op: 'gainClassLevel',
  fields: { objects: OBJECT_SET, level: integer({ min: 2, max: 20 }) },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (setClassLevel(card, step.level)) ctx.events.push({ type: 'class-level-gained', cardId: card.id, seatId: seat.id, level: step.level })
    }
    return undefined
  },
  describe: (step) => `becomes level ${step.level}`,
})

// Unlock one door of a Room (rule 709.5). A door that is already unlocked,
// or a permanent that is not a Room, is unchanged.
export const unlockDoor = defineOp({
  op: 'unlockDoor',
  fields: {
    objects: OBJECT_SET,
    door: integer({ min: 0, max: 1 }),
  },
  execute(ctx, step) {
    for (const { card, seat } of resolveObjects(ctx, step.objects)) {
      if (!isRoomCard(card) || step.door >= getRoomDoorFaces(card).length) continue
      if (getUnlockedRoomDoors(card).includes(step.door) || !setRoomDoorUnlocked(card, step.door, true)) continue
      ctx.events.push({ type: 'room-door-unlocked', cardId: card.id, seatId: seat.id, doorIndex: step.door })
    }
    return undefined
  },
  describe: () => 'unlock a door',
})

// Each permanent doesn't untap during its controller's next untap step.
export const preventUntap = defineOp({
  op: 'preventUntap',
  fields: {
    objects: OBJECT_SET,
    // Instead: it doesn't untap for as long as the source stays on the
    // battlefield (nothing happens if the source is already gone).
    whileSourceOnBattlefield: optional(boolean()),
    // Or for as long as the source remains tapped, or as long as you control
    // the source (UT1; nothing happens if that is already over).
    whileSourceTapped: optional(literal(true)),
    whileYouControlSource: optional(literal(true)),
    // P6.3E: Telekinesis ("doesn't untap during its controller's next two untap steps").
    untapSteps: optional(integer({ min: 1, max: 10 })),
  },
  execute(ctx, step) {
    const sourceId = ctx.stackObject.sourceCardId
    const source = findBattlefieldCard(ctx.seats, sourceId)
    if ((step.whileSourceOnBattlefield || step.whileSourceTapped || step.whileYouControlSource) && !source) return undefined
    if (step.whileSourceTapped && source.card.rotation !== 90) return undefined
    if (step.whileYouControlSource && source.seat.id !== ctx.stackObject.controllerSeatId) return undefined
    for (const { card } of resolveObjects(ctx, step.objects)) {
      if (step.whileSourceTapped) {
        card.doesNotUntapWhileSourceTappedCardIds = [...new Set([...(card.doesNotUntapWhileSourceTappedCardIds ?? []), sourceId])]
        continue
      }
      if (step.whileYouControlSource) {
        const locks = (card.doesNotUntapWhileSourceControlled ?? []).filter((lock) => lock.cardId !== sourceId)
        card.doesNotUntapWhileSourceControlled = [...locks, { cardId: sourceId, seatId: source.seat.id }]
        continue
      }
      if (!step.whileSourceOnBattlefield) {
        if (Number.isSafeInteger(step.untapSteps) && step.untapSteps > 1) {
          card.doesNotUntapNextUntapSteps = Math.max(Number.isSafeInteger(card.doesNotUntapNextUntapSteps) ? card.doesNotUntapNextUntapSteps : 0, step.untapSteps)
        } else {
          card.doesNotUntapNextTurn = true
        }
        continue
      }
      card.doesNotUntapWhileSourceOnBattlefieldCardIds ??= []
      if (!card.doesNotUntapWhileSourceOnBattlefieldCardIds.includes(sourceId)) {
        card.doesNotUntapWhileSourceOnBattlefieldCardIds.push(sourceId)
      }
    }
    return undefined
  },
  describe: () => "doesn't untap",
})

// Combat requirements on creatures this turn: must attack, must block ("blocks
// this turn if able"), must block one attacker ("blocks <this creature> this
// turn / this combat if able", MK1: `attacker`, and `duration` 'untilEndOfCombat'
// for "this combat"), goaded by the controller, or a blocking restriction by
// creature type. KA2: `detain` (701.35a): until the controller's next turn the
// permanent can't attack or block and its activated abilities can't be
// activated (the restriction Edifice of Authority's mark records).
export const combatRequirement = defineOp({
  op: 'combatRequirement',
  fields: {
    objects: OBJECT_SET,
    requirement: literal('mustAttack', 'mustBlock', 'goad', 'ungoad', 'blockOnlySubtype', 'blockNotSubtype', 'mustBlockAttacker', 'detain',
      'cantAttackOrBlockUntilNextTurn', 'mustAttackPlayer', 'mustBeBlocked',
      'mustAttackNextCombat', 'cantAttackControllerWhileCounter', 'mustBlockAllAttackers', 'cantBeSacrificed', 'cantActivateUntilNextTurn',
      'setDirectionLeft', 'setDirectionRight',
      // A12: "that creature can't attack during its controller's next turn" (combat-rules.mjs; it may still block).
      'cantAttackDuringControllerNextTurn',
      // P6.2B: "attacks [permanent] during its controller's next turn if able" (Gideon, Battle-Forged).
      'mustAttackPermanent'),
    subtype: optional(string({ maxLength: 40 })),
    counterType: optional(string({ maxLength: 40 })),
    // AR1: the player a 'mustAttackPlayer' creature attacks this turn if able.
    player: optional(PLAYER_REF),
    attacker: optional(OBJECT_SET),
    // A14: 'whileCurrentControllerControls' (goad): "it's goaded for as long as they control it" (engine/combat-restrictions.mjs).
    duration: optional(literal('untilEndOfTurn', 'untilEndOfCombat', 'untilYourNextTurn', 'untilEndOfYourNextTurn', 'forTheGame', 'whileSourceOnBattlefield',
      'whileCurrentControllerControls', 'whileYouControlSource')),
    // RV36 (611.2c): "each creature blocks this turn if able" also covers creatures that enter or come under a player's control later
    // this turn: the requirement is kept on the turn, not only on the permanents present at resolution. For 'mustBlock'.
    includeLaterCreatures: optional(literal(true)),
  },
  execute(ctx, step) {
    const { turnState, stackObject } = ctx
    if (step.requirement === 'mustBlock' && step.includeLaterCreatures === true) turnState.mustBlockAllCreaturesTurnNumber = turnState.turnNumber
    if (step.requirement === 'mustBlockAttacker') {
      if (!step.attacker) return step.error ?? 'A block requirement needs the attacker to block.'
      // The requirement applies while its controller is the defending player
      // (509.1c); "this turn" keeps it through every combat of the turn.
      const requirements = getRuntimeArray(turnState, 'provokeBlockRequirements')
      for (const { card: attacker } of resolveObjects(ctx, step.attacker)) {
        for (const { card, seat } of resolveObjects(ctx, step.objects)) {
          if (card.id === attacker.id || !seat) continue
          if (currentBlockRequirements(ctx.seats, turnState).some((item) => item.attackerCardId === attacker.id && item.blockerCardId === card.id
            && item.defendingSeatId === seat.id)) continue
          requirements.push({ attackerCardId: attacker.id, blockerCardId: card.id, defendingSeatId: seat.id, ...blockRequirementExits(attacker, card),
            ...(step.duration === 'untilEndOfCombat' ? {} : { turnNumber: turnState.turnNumber }) })
        }
      }
      return undefined
    }
    if (step.requirement === 'mustAttackPlayer') {
      const player = step.player === undefined ? null : resolvePlayer(ctx, step.player)
      if (!player) return undefined
      for (const { card } of resolveObjects(ctx, step.objects)) {
        card.mustAttackPlayer = step.duration === 'untilEndOfYourNextTurn'
          ? { seatId: player.id, untilEndOfControllerNextTurn: true, controllerSeatId: stackObject.controllerSeatId, createdTurnNumber: turnState.turnNumber }
          : { seatId: player.id, turnNumber: turnState.turnNumber }
      }
      return undefined
    }
    if (step.requirement === 'mustAttackPermanent') {
      const targetEntry = (step.attacker ? resolveObjects(ctx, step.attacker) : resolveObjects(ctx, { source: true }))[0]
      if (!targetEntry) return undefined
      for (const { card, seat } of resolveObjects(ctx, step.objects)) {
        card.mustAttackPermanent = {
          cardId: targetEntry.card.id,
          exits: targetEntry.card.battlefieldExits ?? 0,
          untilEndOfControllerNextTurn: true,
          controllerSeatId: seat.id,
          createdTurnNumber: turnState.turnNumber,
        }
      }
      return undefined
    }
    for (const { card } of resolveObjects(ctx, step.objects)) {
      if (step.requirement === 'mustAttack') {
        if (step.duration === 'untilEndOfCombat') card.mustAttackCombat = true
        else card.mustAttackTurnNumber = turnState.turnNumber
      } else if (step.requirement === 'mustAttackNextCombat') {
        card.mustAttackNextCombat = true
      } else if (step.requirement === 'mustBlock') {
        if (step.duration === 'untilEndOfCombat') card.mustBlockCombat = true
        else card.mustBlockTurnNumber = turnState.turnNumber
      } else if (step.requirement === 'mustBlockAllAttackers') {
        card.mustBlockAllAttackersTurnNumber = turnState.turnNumber
      } else if (step.requirement === 'cantBeSacrificed') {
        // B23: "for the rest of the game" / "until the end of your next turn" (engine/b23-control-turns.mjs ends the latter).
        if (step.duration === 'forTheGame') card.cantBeSacrificedForGame = true
        else if (step.duration === 'untilEndOfYourNextTurn') card.cantBeSacrificedUntil = { seatId: ctx.stackObject.controllerSeatId, turnNumber: turnState.turnNumber }
        else card.cantBeSacrificedThisTurn = true
      } else if (step.requirement === 'setDirectionLeft' || step.requirement === 'setDirectionRight') {
        card.chosenDirection = step.requirement === 'setDirectionLeft' ? 'left' : 'right'
      } else if (step.requirement === 'cantAttackControllerWhileCounter') {
        const counterType = step.counterType ?? 'vow'
        const list = Array.isArray(card.cantAttackSeatWhileCounter) ? card.cantAttackSeatWhileCounter : []
        if (!list.some((item) => item.seatId === stackObject.controllerSeatId && item.counterType === counterType)) {
          card.cantAttackSeatWhileCounter = [...list, { seatId: stackObject.controllerSeatId, counterType }]
        }
      } else if (step.requirement === 'mustBeBlocked') {
        // O20H: "must be blocked this turn if able" (combat-rules.mjs reads it as blockers are declared).
        card.mustBeBlockedThisTurnTurnNumber = turnState.turnNumber
      } else if (step.requirement === 'cantActivateUntilNextTurn') {
        card.activatedAbilitiesDisabledUntilNextTurn = { controllerSeatId: stackObject.controllerSeatId, turnNumber: turnState.turnNumber }
      } else if (step.requirement === 'detain') {
        const restriction = { controllerSeatId: stackObject.controllerSeatId, turnNumber: turnState.turnNumber }
        card.cantAttackBlockUntilNextTurn = restriction
        card.activatedAbilitiesDisabledUntilNextTurn = { ...restriction }
      } else if (step.requirement === 'cantAttackDuringControllerNextTurn') {
        const controllerSeatId = ctx.seats.find((seat) => seat.battlefieldCards?.includes(card))?.id
        if (Number.isSafeInteger(controllerSeatId)) {
          card.cantAttackDuringControllerNextTurn = { controllerSeatId, createdTurnNumber: turnState.turnNumber, exits: card.battlefieldExits ?? 0 }
        }
      } else if (step.requirement === 'cantAttackOrBlockUntilNextTurn') {
        card.cantAttackBlockUntilNextTurn = { controllerSeatId: stackObject.controllerSeatId, turnNumber: turnState.turnNumber }
      } else if (step.requirement === 'ungoad') {
        delete card.goadedWhileControlledBy
        delete card.goadedBySeatIds
        delete card.goadedForeverBySeatIds
        delete card.goadedWhileSourceOnBattlefield
      } else if (step.requirement === 'goad') {
        if (step.duration === 'forTheGame') {
          const goaders = Array.isArray(card.goadedForeverBySeatIds) ? card.goadedForeverBySeatIds : []
          if (!goaders.includes(stackObject.controllerSeatId)) {
            card.goadedForeverBySeatIds = [...goaders, stackObject.controllerSeatId]
          }
        } else if (step.duration === 'whileCurrentControllerControls') {
          // A14: goaded by you for as long as its present controller controls it (and it stays this object: cleared as it leaves).
          const controllerSeatId = ctx.seats.find((seat) => seat.battlefieldCards?.includes(card))?.id
          if (Number.isSafeInteger(controllerSeatId)) {
            card.goadedWhileControlledBy = [...(card.goadedWhileControlledBy ?? []), { seatId: stackObject.controllerSeatId, controllerSeatId }]
          }
        } else if ((step.duration === 'whileSourceOnBattlefield' || step.duration === 'whileYouControlSource') && typeof stackObject.sourceCardId === 'string') {
          const list = Array.isArray(card.goadedWhileSourceOnBattlefield) ? card.goadedWhileSourceOnBattlefield : []
          const source = liveSourceEntry(ctx)
          const exits = source?.card.battlefieldExits ?? 0
          const requireControl = step.duration === 'whileYouControlSource'
          if (source && (!requireControl || source.seat?.id === stackObject.controllerSeatId)
            && !list.some((entry) => entry.seatId === stackObject.controllerSeatId && entry.sourceCardId === source.card.id && entry.sourceExits === exits && Boolean(entry.whileYouControlSource) === requireControl)) {
            card.goadedWhileSourceOnBattlefield = [...list, {
              seatId: stackObject.controllerSeatId,
              sourceCardId: source.card.id,
              sourceExits: exits,
              ...(requireControl ? { whileYouControlSource: true } : {}),
            }]
          }
        } else {
          const goaders = Array.isArray(card.goadedBySeatIds) ? card.goadedBySeatIds : []
          if (!goaders.includes(stackObject.controllerSeatId)) {
            card.goadedBySeatIds = [...goaders, stackObject.controllerSeatId]
          }
        }
      } else {
        card.blockingRestrictionUntilTurn = {
          turnNumber: turnState.turnNumber,
          restriction: step.requirement === 'blockOnlySubtype' ? 'onlySubtype' : 'notSubtype',
          subtype: step.subtype,
        }
      }
    }
    return undefined
  },
  describe: () => 'combat requirement',
})

// Remove each creature from combat (it stops attacking or blocking).
export const removeFromCombat = defineOp({
  op: 'removeFromCombat',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) removePermanentFromCombat(ctx.turnState, card.id)
    return undefined
  },
  describe: () => 'remove from combat',
})

// A14 (round 45): "put a creature card from your hand onto the battlefield blocking that creature" (Aetherplasm): the permanent
// a step just put onto the battlefield (`cardsFrom`, a binding of { cardId }) blocks the attacker bound as `attackerFrom`. It
// was never declared as a blocker ("whenever blocks" doesn't trigger for it, 509.1); outside combat after blockers are declared,
// or when the creature is no longer attacking, it just stays on the battlefield.
const BLOCKING_STEPS = new Set(['declareBlockers', 'firstStrikeDamage', 'combatDamage'])
const boundId = (ctx, name) => {
  const bound = [ctx.bindings?.[name]].flat()[0]
  return bound?.cardId ?? bound?.value
}

export const enterBlocking = defineOp({
  op: 'enterBlocking',
  fields: { cardsFrom: BINDING_NAME, attackerFrom: optional(BINDING_NAME), attackerCard: optional(string({ maxLength: 64 })) },
  execute(ctx, step) {
    const { turnState } = ctx
    const blockerId = boundId(ctx, step.cardsFrom)
    const attackerId = typeof step.attackerCard === 'string' ? step.attackerCard : boundId(ctx, step.attackerFrom)
    if (typeof blockerId !== 'string' || typeof attackerId !== 'string' || !BLOCKING_STEPS.has(turnState.step)) return undefined
    if (turnState.damageResolved === true && turnState.step === 'combatDamage') return undefined
    if (!(turnState.attackers ?? []).some((attack) => attack.cardId === attackerId)) return undefined
    const found = findBattlefieldCard(ctx.seats, blockerId)
    if (!found || found.seat.id !== ctx.stackObject.controllerSeatId
      || !isCreature(found.card, deriveCardCharacteristics(found.card, turnState.continuousEffects ?? [], ctx.seats, turnState))) return undefined
    turnState.blockers = [...(turnState.blockers ?? []).filter((entry) => !(entry.cardId === blockerId && entry.attackerId === attackerId)),
      { cardId: blockerId, attackerId }]
    return undefined
  },
  describe: () => 'enter blocking',
})


// --- Merged from entered-attacking.mjs ---
// A2B: "put onto the battlefield tapped and attacking" for permanents that did not come from a token step: after a step that moved the card (and, for
// "tapped", entered it tapped), this one has its controller choose what each creature attacks (508.4, as TK1 does for tokens). The creatures are named
// by a binding (`cardsFrom`: [{ cardId }], what a move or a reveal step bound) or an object set; a creature that is not on the battlefield under the
// controller's control, or is not a creature, is skipped. It was never declared as an attacker, so "whenever attacks" doesn't trigger for it; outside
// combat or on another player's turn (508.4b) the permanent stays on the battlefield and isn't attacking.
export const enterAttacking = defineOp({
  op: 'enterAttacking',
  decides: true,
  fields: {
    cardsFrom: optional(BINDING_NAME),
    objects: optional(OBJECT_SET),
    // "that player or a planeswalker they control": limits the choice to that player and what they protect.
    ofPlayer: optional(PLAYER_REF),
    // B23: "attacking that player": that player only (not a planeswalker or battle), so no choice is made.
    attackingPlayer: optional(PLAYER_REF),
  },
  execute(ctx, step, resume = {}) {
    if (resume.state?.attackChoices) {
      const state = resume.state.attackChoices
      const option = attackTargetOptions(ctx, state.controllerSeatId, state.onlySeatId).find((entry) => entry.value === resume.answer?.value)
      if (option) recordChosenAttack(ctx, state.tokenIds.shift(), option)
      return nextAttackChoice(ctx, state)
    }
    if ((step.cardsFrom === undefined) === (step.objects === undefined)) return step.error ?? 'Name the creatures with cardsFrom or objects.'
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const bound = step.cardsFrom === undefined ? [] : [ctx.bindings[step.cardsFrom]].flat().map((entry) => entry?.cardId ?? entry?.value)
    const ids = [...new Set(step.objects ? resolveObjects(ctx, step.objects).map(({ card }) => card.id) : bound)].filter((id) => typeof id === 'string')
    const tokenIds = []
    for (const id of ids) {
      const found = findBattlefieldCard(ctx.seats, id)
      if (!found || found.seat.id !== controllerSeatId
        || !isCreature(found.card, deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))) continue
      found.card.rotation = 90
      tokenIds.push(id)
    }
    if (ctx.turnState.activeSeatId !== controllerSeatId || !COMBAT_STEPS.has(ctx.turnState.step)) return undefined
    if (step.attackingPlayer !== undefined) {
      const defender = resolvePlayer(ctx, step.attackingPlayer)
      if (defender && defender.id !== controllerSeatId && seatedLiveSeats(ctx).some((s) => s.id === defender.id)) {
        for (const id of tokenIds) recordChosenAttack(ctx, id, { seatId: defender.id })
      }
      return undefined
    }
    const onlySeatId = step.ofPlayer !== undefined ? (resolvePlayer(ctx, step.ofPlayer)?.id ?? -1) : undefined
    return nextAttackChoice(ctx, { controllerSeatId, tokenIds, ...(onlySeatId !== undefined ? { onlySeatId } : {}) })
  },
  describe: () => 'the creatures enter attacking',
})


// --- Merged from unblocked-damage.mjs ---
// SC4: "You may have this creature assign its combat damage as though it
// weren't blocked" (510.1c). Asks each blocked attacker's controller, one
// creature at a time, and records the answers for this combat damage step in
// `turnState.unblockedCombatDamage` ({ turnNumber, step, decidedCardIds,
// cardIds }), which resolveCombatDamage (combat-rules.mjs) reads.
export const chooseUnblockedCombatDamage = defineOp({
  op: 'chooseUnblockedCombatDamage',
  decides: true,
  fields: { choices: json() },
  execute(ctx, step, resume = {}) {
    const choices = Array.isArray(step.choices) ? step.choices : []
    const state = resume.state ?? { index: 0, cardIds: [] }
    if (resume.state) {
      if (resume.answer?.value === 'yes' && choices[state.index]) state.cardIds.push(choices[state.index].cardId)
      state.index += 1
    }
    if (state.index >= choices.length) {
      const recorded = ctx.turnState.unblockedCombatDamage
      const same = recorded?.turnNumber === ctx.turnState.turnNumber && recorded?.step === ctx.turnState.step
      ctx.turnState.unblockedCombatDamage = { turnNumber: ctx.turnState.turnNumber, step: ctx.turnState.step,
        decidedCardIds: [...new Set([...(same ? recorded.decidedCardIds ?? [] : []), ...choices.map((choice) => choice.cardId)])],
        cardIds: [...new Set([...(same ? recorded.cardIds ?? [] : []), ...state.cardIds])] }
      return undefined
    }
    const current = choices[state.index]
    return {
      decision: { type: 'yesNo', chooserSeatId: current.seatId,
        prompt: `Have ${String(current.name ?? 'this creature').slice(0, 120)} assign its combat damage as though it weren't blocked?`,
        yesLabel: 'Assign as though unblocked', noLabel: 'Assign to blockers' },
      state,
    }
  },
  describe: () => 'choose combat damage as though unblocked',
})

// A11: "Target unblocked attacking creature becomes blocked" (Trap Runner, CR 509.1h).
export const becomeBlocked = defineOp({
  op: 'becomeBlocked',
  fields: { objects: OBJECT_SET },
  execute(ctx, step) {
    for (const { card } of resolveObjects(ctx, step.objects)) {
      const attack = (ctx.turnState.attackers ?? []).find((entry) => entry.cardId === card.id)
      if (!attack || attack.remainsBlocked === true
        || (ctx.turnState.blockers ?? []).some((blocker) => blocker.attackerId === card.id)) continue
      attack.remainsBlocked = true
      const attacker = findBattlefieldCard(ctx.seats, card.id)
      ctx.events.push({
        type: 'creature-becomes-blocked',
        cardId: card.id,
        seatId: attacker?.seat.id,
        defenderSeatId: attack.defenderSeatId,
        ...(attack.defenderCardId ? { targetCardId: attack.defenderCardId } : { targetSeatId: attack.defenderSeatId }),
        blockerCount: 0,
        blockerCardIds: [],
        combatCreatureCardIds: [],
      })
    }
    return undefined
  },
  describe: () => 'become blocked',
})

export const addEntryCounters = defineOp({
  op: 'addEntryCounters',
  fields: { amount: QUANTITY, counterType: optional(string({ maxLength: 40 })) },
  execute(ctx, step) {
    const spell = ctx.stackObject
    if (spell?.kind !== 'spell') return step.error ?? 'Only a resolving permanent spell enters with counters.'
    const amount = Math.max(0, Math.min(999, evaluateQuantity(ctx, step.amount)))
    if (step.counterType && step.counterType !== '+1/+1') {
      if (amount > 0) {
        spell.selfCastEntryCounters = [...(spell.selfCastEntryCounters ?? []), { counterType: step.counterType, amount }]
      }
      return undefined
    }
    spell.entryPlusOneCounters = Math.min(999, (Number.isSafeInteger(spell.entryPlusOneCounters) ? spell.entryPlusOneCounters : 0) + amount)
    return undefined
  },
  describe: (step) => `enter with ${step.counterType ?? '+1/+1'} counters`,
})

export const noteOnSource = defineOp({
  op: 'noteOnSource',
  fields: { valueFrom: BINDING_NAME },
  execute(ctx, step) {
    const value = ctx.bindings?.[step.valueFrom]?.value
    const card = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!card || typeof value !== 'string' || !value) return undefined
    card.notedValues = { exits: card.battlefieldExits ?? 0, values: [...notedOnSource(card), value].slice(-50) }
    return undefined
  },
  describe: () => 'note a value on the source',
})
