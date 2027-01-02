// Procedure completion, trigger/copy/modal choice, SBA, and battlefield/library setup marks.

import { getDungeonRooms, planDungeonVenture } from '../../../../shared/dungeon-rooms.ts'
import { getCardSpell, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { findBattlefieldCard, getLandRulesDefinition } from '../../../rules-characteristics.mjs'
import { applyLandCopyCharacteristics } from '../../../rules-mana.mjs'
import { findAvailableBattlefieldPosition, putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import {
  adjustPermanentCounterForRules, clearCardAttachments, countBattlefieldExit, markCardDiscardedThisTurn,
  putPermanentIntoGraveyardForRules, recordEntryCopyChoice, sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { replacedCounterAmount } from '../../../rules-state/counter-replacements.mjs'
import { putCardIntoGraveyard, returnCardToGraveyardUnmoved } from '../../../rules-state/graveyard-moves.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { returnLinkedExileCards } from '../../../rules-state/rules-linked-exile.mjs'
import { moveCardToExile, moveCardToGraveyard, moveCardToLibrary } from '../../../table/card-movement.mjs'
import { noteCompletedDungeonName, noteMonarchChange } from '../../cycling-and-designations.mjs'
import { recordDilemmaFaced } from '../../damage-history.mjs'
import { cardHasEffectiveMadness, exileCardForMadness } from '../../domains/casting-and-spells.mjs'
import { devourCounterCount, getDevourSpec, isValidDevourSacrifice } from '../../domains/combat-runtime.mjs'
import { placePrintedEntryCounters } from '../../entry-counters.mjs'
import { clearExileState } from '../../exile-and-escape-helpers.mjs'
import { placeLandCounters } from '../../land-entries.mjs'
import { copyTargetOptions, replaceTarget } from '../../new-targets.mjs'
import { noteVenture } from '../../player-and-venture-rules.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../../sideboard.mjs'
import { PROCEDURE_CLONE_AND_CAST_MARKS } from './procedure-clone-and-cast-marks.mjs'
import { becomeEnteringCopy, enteringCopyTarget, isLinkedToSourceExile, unlinkExiledCard } from './shared.mjs'

export const PROCEDURE_MARKS = {
  // PO1 / P6.3A: the target(s) chosen for a spliced card's text on the spell.
  spliceTargetChosen: (ctx, step) => {
    const value = ctx.bindings?.[step.data?.binding]?.value
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === ctx.stackObject.id)
    if (!spell || typeof value !== 'string') return undefined
    const seatId = /^seat:(\d+)$/.test(value) ? Number(value.slice(5)) : undefined
    const chosen = seatId !== undefined ? { seatId } : { cardId: value }
    const slotField = step.data?.slot === 'secondTargetCardId' ? 'secondTargetCardId' : null
    spell.instructions = spell.instructions.map((instruction) => {
      if (instruction?.splicedFrom !== step.data.name) return instruction
      if (slotField === 'secondTargetCardId') {
        return { ...instruction, secondTargetCardId: value, spliceChosen: true }
      }
      if (instruction.spliceChosen === true) return instruction
      const { targetCardId: _card, targetSeatId: _seat, targets: _targets, ...rest } = instruction
      const hasSecond = /"slot":"secondTargetCardId"/.test(JSON.stringify(instruction.program ?? []))
      // Untargeted instructions of the spliced text stay as they are.
      return { ...rest, ...(hasSecond ? {} : { spliceChosen: true }), ...(/"slot":"target/.test(JSON.stringify(instruction.program ?? [])) ? seatId !== undefined ? { targetSeatId: seatId } : { targetCardId: value } : {}) }
    })
    spell.targets = [...(spell.targets ?? []), { ...step.data.requirements, ...chosen }]
    ctx.events.push({ type: 'spell-targeted', seatId: ctx.stackObject.controllerSeatId, spellCardId: spell.sourceCardId,
      spellType: spell.cardSnapshot?.type_line ?? '', stackObjectId: spell.id, whileCasting: true,
      ...(seatId !== undefined ? { targetSeatId: seatId } : { cardId: value, targetCardId: value }) })
    return undefined
  },
  spellweaverHelixImprintedCards: (ctx, step) => {
    const ids = step.data?.cardIds
    if (!Array.isArray(ids) || ids.length !== 2 || ids.some((id) => typeof id !== 'string')) return undefined
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (source) source.spellweaverHelixCardIds = [...ids]
    return undefined
  },
  // Thought Prison: exile a selected nonland card from the targeted player's
  // revealed hand and record the values used by its later damage trigger.
  thoughtPrisonCardImprinted: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === step.data?.targetSeatId && !item.isEliminated)
    const card = seat?.handCards?.find((item) => item.id === step.card)
    if (!card || /\bLand\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0])) {
      return 'Choose a nonland card from the revealed hand.'
    }
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand',
      sourceSeatId: seat.id, targetSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id })
    if (!moved.ok) return moved.error
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (source) {
      // The imprinted card is exiled with Thought Prison.
      card.exiledWithCardId = source.id
      source.imprintedCardName = card.name
      source.imprintedCardManaValue = Number(card.cmc ?? card.mana_value ?? 0)
      source.imprintedCardColors = [...(card.colors ?? [])]
    }
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
      ...(source ? { sourceCardId: source.id } : {}) })
    return undefined
  },
  // The target chosen for the trigger (the value bound to data.binding) for
  // the request in data.request.
  triggerTargetChosen: (ctx, step) => ctx.rulesHelpers?.applyTriggerTargetChoice?.(ctx.seats, ctx.turnState,
    ctx.stackObject, step.data?.request ?? {}, ctx.bindings?.[step.data?.binding]?.value, ctx.events)
    ?? undefined,
  // The targets chosen for an "up to N targets" trigger (data.selectedCardIds).
  triggerTargetsChosen: (ctx, step) => ctx.rulesHelpers?.applyTriggerTargetsChoice?.(ctx.seats, ctx.turnState,
    ctx.stackObject, step.data?.request ?? {}, step.data?.selectedCardIds ?? [], ctx.events) ?? undefined,
  // The split of a divided amount among a trigger's chosen targets.
  // RV45: one listed split, or the shares of a `distribute` decision.
  triggerDivisionChosen: (ctx, step) => {
    const chosen = ctx.bindings?.[step.data?.binding]
    return ctx.rulesHelpers?.applyTriggerDivisionChoice?.(ctx.stackObject,
      Array.isArray(chosen) ? chosen.map((entry) => entry.amount) : chosen?.value) ?? undefined
  },
  // B5: the targets chosen for a trigger's next target group (engine/target-groups.mjs).
  triggerTargetGroupChosen: (ctx, step) => ctx.rulesHelpers?.applyTriggerTargetGroup?.(ctx.seats, ctx.turnState, ctx.stackObject,
    step.data?.selectedCardIds ?? ctx.bindings?.[step.data?.binding]?.value ?? [], ctx.events) ?? undefined,
  // The mode chosen for a modal trigger as it goes on the stack (CR 700.17: counts as facing a dilemma).
  triggerModeChosen: (ctx, step) => {
    const err = ctx.rulesHelpers?.applyTriggerModeChoice?.(ctx.stackObject,
      step.data?.selectedCardIds ?? [], ctx.seats, ctx.turnState) ?? undefined
    if (!err && ctx.stackObject?.removedNoModeChosen !== true) {
      recordDilemmaFaced(ctx.turnState, ctx.stackObject?.controllerSeatId, ctx.stackObject?.sourceCardId, ctx.events)
    }
    return err
  },
  // A copy's new target (the value bound to data.binding: a card or stack
  // object id, or a seat id) replaces its target data.targetIndex, when that
  // is still a legal target. 'keep' keeps the original target.
  copyTargetChosen: (ctx, step) => {
    const copy = ctx.stackObject
    const index = step.data?.targetIndex
    const value = ctx.bindings?.[step.data?.binding]?.value
    if (!Number.isSafeInteger(index) || typeof value !== 'string' || value === 'keep') return undefined
    const chosen = copyTargetOptions(ctx.seats, ctx.turnState, copy, index).find((option) => option.value === value)
    if (chosen) replaceTarget(ctx.seats, copy, index, chosen.target)
    return undefined
  },
  // The creature an opponent chose (step.card) as the ability was put on the
  // stack, for the instruction at data.instructionIndex (chosenCardId). An
  // instruction waiting on the 'opponentChoiceCard' placeholder (Nova
  // Pentacle) takes the chosen creature as its target.
  instructionCardChosen: (ctx, step) => {
    const instruction = ctx.stackObject.instructions?.[step.data?.instructionIndex]
    if (typeof step.data?.slot === 'string' && instruction) {
      instruction[step.data.slot] = step.card
      return undefined
    }
    const boundChoice = ctx.bindings?.opponentChoice
    const chosenSeatId = Number.isSafeInteger(boundChoice?.seatId) ? boundChoice.seatId : undefined
    if (instruction?.targetCardId === 'opponentChoiceCard') {
      if (step.card) instruction.targetCardId = step.card
      else if (Number.isSafeInteger(chosenSeatId)) {
        delete instruction.targetCardId
        instruction.targetSeatId = chosenSeatId
      }
      return undefined
    }
    // Or its second target (the creature that fights, or Cuombajj Witches / Diaochan / Mogg Assassin).
    if (instruction?.secondTargetCardId === 'opponentChoiceCard') {
      if (step.card) {
        instruction.secondTargetCardId = step.card
        delete instruction.secondTargetSeatId
      } else if (Number.isSafeInteger(chosenSeatId)) {
        delete instruction.secondTargetCardId
        instruction.secondTargetSeatId = chosenSeatId
      }
      return undefined
    }
    if (!instruction) {
      return 'The ability no longer needs that choice.'
    }
    instruction.chosenCardId = step.card
    // Echo Chamber's creature is the instruction's target: it does nothing
    // when that creature is no longer a legal target.

    return undefined
  },
  // CR 903.9a: owner chooses whether to return a commander from graveyard or exile to the command zone.
  commanderZoneReturnApplied: (ctx, step) => {
    const ownerSeatId = step.data?.ownerSeatId
    const zone = step.data?.zone
    const decision = ctx.bindings?.[step.data?.binding]?.value
    const ownerSeat = ctx.seats.find((item) => item.id === ownerSeatId && !item.isEliminated)
    if (!ownerSeat || (zone !== 'graveyard' && zone !== 'exile')) return undefined
    const listKey = zone === 'graveyard' ? 'graveyardCards' : 'exileCards'
    const countKey = zone === 'graveyard' ? 'graveyardCount' : 'exileCount'
    const cards = ownerSeat[listKey]
    if (!Array.isArray(cards)) return undefined
    const index = cards.findIndex((item) => item?.id === step.card)
    if (index === -1) return undefined
    const card = cards[index]
    if (decision !== 'return') {
      card.commanderZoneChoiceZone = zone
      return undefined
    }
    cards.splice(index, 1)
    ownerSeat[countKey] = cards.length
    delete card.commanderZoneChoiceZone
    delete card.damageMarked
    delete card.deathtouchDamageMarked
    delete card.attachedToCardId
    delete card.attachedToSeatId
    delete card.x
    delete card.y
    delete card.rotation
    delete card.isFlipped
    delete card.isTapped
    delete card.plusOneCounters
    delete card.minusOneCounters
    delete card.showPlusOneCounters
    delete card.enteredTurnNumber
    delete card.battlefieldTimestamp
    delete card.castManaSpent
    delete card.wasCast
    delete card.castBySeatId
    card.isCommander = true
    card.ownerSeatId = ownerSeat.id
    if (card.isPartnerCommander === true && !ownerSeat.partnerCommanderCard) {
      ownerSeat.partnerCommanderCard = card
    } else if (!ownerSeat.commanderCard) {
      ownerSeat.commanderCard = card
    } else if (!ownerSeat.partnerCommanderCard) {
      ownerSeat.partnerCommanderCard = card
    } else {
      ownerSeat.commandZoneCards = [...(ownerSeat.commandZoneCards ?? []), card]
    }
    ctx.events.push(
      { type: 'permanent-put-into-command-zone', seatId: ownerSeat.id, cardId: card.id, cardName: card.name, fromZone: zone },
      { type: 'commander-put-into-command-zone', seatId: ownerSeat.id, cardId: card.id, cardName: card.name, fromZone: zone },
    )
    return undefined
  },
  // The legend rule: of the legendary permanents data.cardIds, the chosen one
  // (data.selectedCardIds) stays and the rest go to their owners' graveyards.
  legendRuleApplied: (ctx, step) => {
    const kept = new Set(step.data?.selectedCardIds ?? [])
    if (kept.size !== 1) return 'Choose one legendary permanent to keep.'
    for (const cardId of step.data?.cardIds ?? []) {
      if (kept.has(cardId) || !findBattlefieldCard(ctx.seats, cardId)) continue
      const moved = putPermanentIntoGraveyardForRules(ctx.seats, ctx.turnState, cardId)
      if (!moved) return 'A legendary permanent could not be put into the graveyard.'
      ctx.events.push(moved.event)
    }
    return undefined
  },
  // Cleanup: the active player discards the chosen cards (data.selectedCardIds)
  // down to the maximum hand size.
  cleanupDiscarded: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === ctx.stackObject.controllerSeatId && !item.isEliminated)
    if (!seat) return undefined
    for (const cardId of step.data?.selectedCardIds ?? []) {
      const cardIndex = seat.handCards?.findIndex((item) => item.id === cardId) ?? -1
      if (cardIndex < 0) continue
      const card = seat.handCards[cardIndex]
      let madnessExile = null
      if (cardHasEffectiveMadness(ctx.seats, ctx.turnState, seat, card)) {
        seat.handCards.splice(cardIndex, 1)
        seat.handCount = seat.handCards.length
        madnessExile = exileCardForMadness(ctx.seats, seat, card)
      } else {
        const moved = moveCardToGraveyard(ctx.seats, { id: card.id, targetSeatId: seat.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
        if (!moved.ok) return moved.error
      }
      markCardDiscardedThisTurn(ctx.turnState, card.id)
      ctx.events.push({
        type: 'card-discarded',
        seatId: seat.id,
        cardId: card.id,
        cardName: card.name,
        cleanupDiscard: true,
        ...(madnessExile?.madnessEventFields ?? {}),
      })
    }
    return undefined
  },
  // The Equipment (step.card) still attached to data.targetCardId takes the
  // color bound to data.binding for its protection.
  attachmentColorChosen: (ctx, step) => {
    const equipment = findBattlefieldCard(ctx.seats, step.card)?.card
    const color = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }[ctx.bindings?.[step.data?.binding]?.value]
    if (equipment && color && equipment.attachedToCardId === step.data?.targetCardId) equipment.chosenProtectionColor = color
    return undefined
  },
  // The Equipment (step.card) still attached to data.targetCardId takes the
  // chosen creature card name and creature type.
  attachmentNameAndTypeChosen: (ctx, step) => {
    const equipment = findBattlefieldCard(ctx.seats, step.card)?.card
    const name = String(ctx.bindings?.[step.data?.nameBinding]?.value ?? '').trim()
    const creatureType = String(ctx.bindings?.[step.data?.typeBinding]?.value ?? '').trim().replace(/\s+/g, ' ')
    if (!equipment || equipment.attachedToCardId !== step.data?.targetCardId || !name || name.length > 100
      || !creatureType) return undefined
    equipment.chosenCreatureName = name
    equipment.chosenCreatureType = creatureType
    return undefined
  },
  // Riot: the resolving creature spell enters with a +1/+1 counter or haste
  // (data.choice 'counter' or 'haste').
  // RV43: the "as this enters" program of a permanent that wasn't cast is done (rules-state markPendingEntryPrograms).
  // RV45 (engine/land-entries.mjs): the life was paid or a card revealed, so the land enters untapped.
  landEntersUntapped: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    if (entered) entered.card.rotation = 0
    return undefined
  },
  landEntersTappedForRad: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    if (!entered) return undefined
    entered.card.rotation = 90
    entered.seat.radCounters = (entered.seat.radCounters ?? 0) + (step.data?.amount ?? 0)
    return undefined
  },
  // The lands it costs weren't sacrificed: it is put into its owner's graveyard.
  landEntryNotPaid: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    if (!entered) return undefined
    const { card, seat } = entered
    clearCardAttachments(ctx.seats, card.id)
    const owner = ctx.seats.find((item) => item.id === card.ownerSeatId) ?? seat
    seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
    seat.battlefieldCount = seat.battlefieldCards.length
    countBattlefieldExit(card)
    card.rotation = 0
    if (card.isToken !== true) putCardIntoGraveyard(owner, card, { from: 'battlefield', seats: ctx.seats, turnState: ctx.turnState })
    return undefined
  },
  landBasicTypeChosen: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    const chosen = ctx.bindings?.[step.data?.binding]?.value
    if (!entered || typeof chosen !== 'string') return undefined
    const [types, subtypes = ''] = String(entered.card.type_line ?? '').split(/\s+[—-]\s+/, 2)
    entered.card.chosenBasicLandType = chosen
    entered.card.type_line = `${types} — ${[...new Set([...subtypes.split(/\s+/).filter(Boolean), chosen])].join(' ')}`
    return undefined
  },
  entryProgramDone: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    if (entered) entered.card.entryProgramPending = false
    return undefined
  },
  graveyardAuraAttached: (ctx, step) => {
    const aura = findBattlefieldCard(ctx.seats, step.card)?.card
    const targetId = Array.isArray(step.data?.selectedCardIds) ? step.data.selectedCardIds[0] : step.card
    if (aura && typeof targetId === 'string') aura.attachedToGraveyardCardId = targetId
    return undefined
  },
  riotChosen: (ctx, step) => {
    const entered = typeof step.card === 'string' ? findBattlefieldCard(ctx.seats, step.card) : null
    if (entered) {
      const placed = step.data?.choice === 'counter' ? replacedCounterAmount(ctx.seats, ctx.turnState, entered.seat, entered.card, '+1/+1', 1).amount : 0
      if (placed > 0) adjustPermanentCounterForRules(entered.seat, entered.card, '+1/+1', placed, ctx.events)
      else if (['counter', 'haste'].includes(step.data?.choice)) entered.card.riotHasteUntilTurnEnd = true
      return undefined
    }
    if (ctx.stackObject.cardSnapshot && ['counter', 'haste'].includes(step.data?.choice)) ctx.stackObject.cardSnapshot.riotChoice = step.data.choice
    return undefined
  },
  // PRE44: the starting chapter (data.chapter) of a Saga with read ahead that entered without being cast (702.155a): it has that many lore
  // counters instead of one, and only the chapter it then has triggers.
  readAheadChosen: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.card)
    if (!entered) return undefined
    const lore = replacedCounterAmount(ctx.seats, ctx.turnState, entered.seat, entered.card, 'lore', step.data.chapter).amount
    entered.card.loreCounters = Math.min(999, lore)
    if (lore > 0) {
      entered.card.sagaChapterUnqueued = true
      ctx.events.push({ type: 'saga-chapter', cardId: entered.card.id, seatId: entered.seat.id, chapterNumber: lore })
    }
    return undefined
  },
  // Tribute: whether the opponent put the counters on the resolving creature
  // spell (data.paid).
  tributeDecided: (ctx, step) => {
    if (ctx.stackObject.cardSnapshot) ctx.stackObject.cardSnapshot.tributePaid = step.data?.paid === true
    return undefined
  },
  // Amplify: the creature cards (data.selectedCardIds) revealed from hand as
  // the resolving creature spell enters.
  amplifyChosen: (ctx, step) => {
    const card = ctx.stackObject.cardSnapshot
    if (card) {
      card.amplifyCardIds = [...new Set(step.data?.selectedCardIds ?? [])]
      card.amplifyChoiceMade = true
    }
    return undefined
  },
  // Devour: the creatures (data.selectedCardIds) the resolving creature spell
  // devours as it enters.
  devourChosen: (ctx, step) => {
    if (ctx.stackObject.cardSnapshot) {
      ctx.stackObject.cardSnapshot.devouredCardIds = [...new Set(step.data?.selectedCardIds ?? [])]
    }
    return undefined
  },
  // P6.3B: Devour on a token or non-cast entering creature (CR 702.82a): sacrifice chosen permanents and add +1/+1 counters.
  devourOnEntry: (ctx, step) => {
    const entered = typeof step.card === 'string' ? findBattlefieldCard(ctx.seats, step.card) : null
    if (!entered) return undefined
    const spec = getDevourSpec(entered.card)
    if (!spec) return undefined
    const selectedIds = [...new Set(step.data?.selectedCardIds ?? [])].filter((id) => id !== entered.card.id)
    const sacrificedCards = []
    for (const cardId of selectedIds) {
      const found = findBattlefieldCard(ctx.seats, cardId)
      if (!found || !isValidDevourSacrifice(ctx.seats, ctx.turnState, entered.seat.id, found, spec)) continue
      const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, cardId)
      if (sacrificed?.event) {
        ctx.events.push(sacrificed.event)
        sacrificedCards.push(found.card)
      }
    }
    if (sacrificedCards.length > 0) {
      entered.card.devouredTypeLines = sacrificedCards.map((card) => card.type_line ?? '')
      const baseAmount = devourCounterCount(spec, sacrificedCards.length)
      const amount = replacedCounterAmount(ctx.seats, ctx.turnState, entered.seat, entered.card, '+1/+1', baseAmount).amount
      if (amount > 0) {
        adjustPermanentCounterForRules(entered.seat, entered.card, '+1/+1', amount, ctx.events, ctx.turnState)
      }
    }
    return undefined
  },
  // The players finished voting (the votes are bound to data.binding).
  votesFinished: (ctx, step) => {
    const votes = ctx.bindings?.[step.data?.binding]?.votes
    ctx.events.push({ type: 'vote-finished', votes: structuredClone(Array.isArray(votes) ? votes : []),
      sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  // The resolving permanent spell enters as a copy of the permanent named by
  // `card` (Sculpting Steel, Clone). The copy's own entry instructions run
  // next. `data` holds the copy's exceptions (CL2, applyCopyExceptions).
  resolvingSpellEntersAsCopy: (ctx, step) => {
    const { seats, stackObject } = ctx
    const target = enteringCopyTarget(seats, step)
    const copy = stackObject.cardSnapshot
    if (!target || !copy || stackObject.kind !== 'spell') return undefined
    becomeEnteringCopy(ctx, copy, target, step.data, stackObject.controllerSeatId, stackObject.xValue ?? copy.spellXValue ?? 0)
    // RV44: the permanent type it resolves as is the copy's (Spark Double as a planeswalker).
    const cardTypes = String(copy.type_line ?? '').split(/\s+[—-]\s+/, 1)[0]
    const isType = (type) => new RegExp(`\\b${type}\\b`, 'i').test(cardTypes)
    if (stackObject.permanentType !== undefined && !isType(stackObject.permanentType)) {
      stackObject.permanentType = ['creature', 'planeswalker', 'battle', 'enchantment', 'artifact', 'land'].find(isType) ?? stackObject.permanentType
    }
    // RV44 (303.4f): a spell that enters as a copy of an Aura had no target: its controller chooses what it enchants as it enters.
    if (/\bAura\b/i.test(String(copy.type_line ?? '').split('//', 1)[0])) copy.entersAsAuraCopy = true
    else delete copy.entersAsAuraCopy
    // The copy's entry instructions follow this one on the resolving spell.
    const entry = getCardSpell(copy)?.effect?.filter((item) => item.entersAsCopyChoice !== true) ?? []
    const index = stackObject.instructions.indexOf(ctx.legacyInstruction)
    if (entry.length > 0 && index >= 0) stackObject.instructions.splice(index + 1, 0, ...structuredClone(entry))
    return undefined
  },
  // DF1: a permanent that entered without being cast becomes the copy it
  // chose as it entered (707.9; data.enteringCardId, the copy's exceptions).
  // Counters of "except it enters with ..." are put on it here; its X is 0.
  enteredPermanentBecomesCopy: (ctx, step) => {
    const target = enteringCopyTarget(ctx.seats, step)
    const entered = findBattlefieldCard(ctx.seats, step.data?.enteringCardId)
    if (!target || !entered || target.card.id === entered.card.id) return undefined
    becomeEnteringCopy(ctx, entered.card, target, step.data, entered.seat.id, 0)
    placePrintedEntryCounters(ctx.seats, ctx.turnState, entered.seat, entered.card)
    const kinds = entered.card.entryCounterKinds
    delete entered.card.entryCounterKinds
    if (typeof kinds === 'string') {
      for (const counterType of kinds.split(',')) adjustPermanentCounterForRules(entered.seat, entered.card, counterType, 1, ctx.events)
    }
    const entries = entered.card.entryCounterEntries
    delete entered.card.entryCounterEntries
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        const { amount } = replacedCounterAmount(ctx.seats, ctx.turnState, entered.seat, entered.card, entry.counterType, entry.amount, { putterSeatId: entered.seat.id })
        if (amount > 0) adjustPermanentCounterForRules(entered.seat, entered.card, entry.counterType, amount, ctx.events, ctx.turnState)
      }
    }
    return undefined
  },
  // T2-B2: Vesuva / Echoing Deeps entering without being played copies the chosen land, enters tapped, and gets its entry counters.
  landEntersAsCopy: (ctx, step) => {
    const entered = findBattlefieldCard(ctx.seats, step.data?.enteringCardId)
    const chosenId = ctx.bindings?.[step.data?.binding]?.[0]?.cardId
    if (!entered || typeof chosenId !== 'string' || chosenId === entered.card.id) return undefined
    const zone = step.data?.zone === 'graveyard' ? 'graveyardCards' : 'battlefieldCards'
    const targetCard = ctx.seats.flatMap((seat) => seat[zone] ?? []).find((item) => item.id === chosenId)
    if (!targetCard) return undefined
    applyLandCopyCharacteristics(entered.card, targetCard, step.data?.zone === 'graveyard')
    entered.card.rotation = 90
    const copiedDef = getLandRulesDefinition(entered.card)
    if (copiedDef?.entry) placeLandCounters(ctx.seats, ctx.turnState, entered.seat, entered.card, copiedDef.entry, ctx.events)
    placePrintedEntryCounters(ctx.seats, ctx.turnState, entered.seat, entered.card)
    recordEntryCopyChoice(entered.card)
    return undefined
  },
  // DF1: the entry held back for its copy choice happens now (rules-stack.mjs,
  // startEntryChoices): its enter triggers see the copy.
  heldEntryReleased: (ctx, step) => {
    if (step.data?.event?.type !== 'permanent-entered') return undefined
    const entered = findBattlefieldCard(ctx.seats, step.data.event.cardId)?.card
    recordEntryCopyChoice(entered)
    // The chapter of a Saga it entered as a copy of (714.3a).
    const chapter = /\bSaga\b/i.test(entered?.type_line ?? '') && entered.loreCounters > 0 ? { chapterNumber: entered.loreCounters } : {}
    const tapped = entered?.rotation === 90 ? { enteredTapped: true } : {}
    ctx.events.push({ ...structuredClone(step.data.event), ...chapter, ...tapped, copyChoiceAsked: true })
    return undefined
  },
  // The exiled card (step.card) goes onto the battlefield under the
  // resolving object's controller's control. If something stops it from
  // entering, it stays in exile.
  exiledCardOntoBattlefieldUnderYourControl: (ctx, step) => {
    const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((item) => item.id === step.card))
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!holder || !controller) return undefined
    const index = holder.exileCards.findIndex((item) => item.id === step.card)
    const [card] = holder.exileCards.splice(index, 1)
    holder.exileCount = holder.exileCards.length
    clearExileState(card)
    const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'exile')
    if (!result.ok || result.entered === false) {
      holder.exileCards.splice(index, 0, card)
      holder.exileCount = holder.exileCards.length
      return result.ok ? undefined : result.error
    }
    return undefined
  },
  // The exiled card (step.card), if it is a land, goes onto the battlefield
  // under its owner's control.
  exiledLandOntoBattlefield: (ctx, step) => {
    const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((item) => item.id === step.card))
    const card = holder?.exileCards.find((item) => item.id === step.card)
    if (!card || !/\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])) return undefined
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated) ?? holder
    holder.exileCards.splice(holder.exileCards.indexOf(card), 1)
    holder.exileCount = holder.exileCards.length
    clearExileState(card)
    card.controllerSeatId = owner.id
    card.rotation = 0
    const position = findAvailableBattlefieldPosition(owner)
    card.x = position.x
    card.y = position.y
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(card)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id, ownerSeatId: card.ownerSeatId,
      cardName: card.name, name: card.name, typeLine: card.type_line, sourceZone: 'exile' })
    return undefined
  },
  // The exiled card (step.card) goes to the bottom of its owner's library.
  exiledCardToLibraryBottom: (ctx, step) => {
    const holder = ctx.seats.find((seat) => (seat.exileCards ?? []).some((item) => item.id === step.card))
    const card = holder?.exileCards.find((item) => item.id === step.card)
    if (!card) return undefined
    delete card.exiledWithCardId
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated) ?? holder
    owner.mainDeck ??= []
    const moved = moveCardToLibrary(ctx.seats, { id: card.id, sourceZone: 'exile', sourceSeatId: holder.id,
      targetSeatId: owner.id, position: 'bottom' })
    return moved.ok ? undefined : moved.error
  },
  // The exiled card (step.card) is no longer suspended.
  suspendEnded: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === step.card)
    if (card) {
      for (const property of ['suspendInExile', 'suspendControllerSeatId', 'suspendReadyToCast',
        'suspendGrantedInExile', 'timeCounters']) delete card[property]
    }
    return undefined
  },
  // The exiled card (step.card) is no longer waiting for its rebound cast.
  reboundEnded: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === step.card)
    if (card) {
      delete card.reboundDue
      delete card.reboundControllerSeatId
    }
    return undefined
  },
  // A "choose one that hasn't been chosen this turn" ability records the mode
  // data.modeId on its source for this turn.
  uniqueModeRecorded: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    if (!source) return undefined
    if (source.card.uniqueModesTurnNumber !== ctx.turnState.turnNumber) {
      source.card.uniqueModesTurnNumber = ctx.turnState.turnNumber
      source.card.uniqueModesChosenThisTurn = []
    }
    source.card.uniqueModesChosenThisTurn ??= []
    if (!source.card.uniqueModesChosenThisTurn.includes(step.data?.modeId)) source.card.uniqueModesChosenThisTurn.push(step.data?.modeId)
    return undefined
  },
  // The controller reveals the hand card named by `card` (reason
  // data.reason).
  handCardRevealed: (ctx, step) => {
    const coEntering = Array.isArray(step.data?.coEnteringCardIds) ? step.data.coEnteringCardIds : []
    const boundList = typeof step.cardFrom === 'string' && Array.isArray(ctx.bindings?.[step.cardFrom]) ? ctx.bindings[step.cardFrom] : null
    const targetIds = boundList?.length ? boundList.map((e) => e?.cardId ?? e?.value).filter((id) => typeof id === 'string') : (typeof step.card === 'string' ? [step.card] : [])
    for (const targetId of targetIds) {
      const seat = step.data?.anyHand === true ? ctx.seats.find((s) => !s.isEliminated && s.handCards?.some((c) => c.id === targetId)) : ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
      const card = seat?.handCards?.find((c) => c.id === targetId) ?? (coEntering.includes(targetId) ? seat?.battlefieldCards?.find((c) => c.id === targetId) : undefined)
      if (!card) { if (step.data?.anyHand === true) continue; return 'Reveal a creature card from your hand.' }
      ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, name: card.name, reason: step.data?.reason })
    }
    return undefined
  },
  // Coin of Fate: of the two creature cards exiled with data.sourceCardId,
  // the one named by `card` goes into the controller's library and the
  // other returns to the battlefield tapped; the controller becomes the
  // monarch.
  coinOfFateResolved: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    // data.sourceCardId: a card id, or 'sourceCard' (the resolving object's source).
    const sourceCardId = step.data?.sourceCardId === 'sourceCard' ? stackObject.sourceCardId : step.data?.sourceCardId
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const linked = seats.flatMap((seat) => (seat.exileCards ?? []).filter((card) => isLinkedToSourceExile(ctx, card, sourceCardId)
      && card.isToken !== true && /\bCreature\b/i.test(card.type_line ?? '')).map((card) => ({ seat, card })))
    const bottomCard = linked.find(({ card }) => card.id === step.card)
    const returnedCard = linked.find(({ card }) => card.id !== step.card)
    if (!bottomCard || !returnedCard || linked.length !== 2 || !controller || !Array.isArray(controller.mainDeck)) {
      return 'The Coin of Fate choice is no longer available.'
    }
    const returnError = returnLinkedExileCards(seats, turnState, sourceCardId, controller.id, ctx.events,
      returnedCard.card.id, false, true, false, true, bottomCard.card.id)
    if (returnError) return returnError
    unlinkExiledCard(bottomCard.card)
    delete bottomCard.card.airbendCastPermission
    const moved = moveCardToLibrary(seats, { id: bottomCard.card.id, sourceZone: 'exile', sourceSeatId: bottomCard.seat.id,
      targetSeatId: controller.id, position: 'top' })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-put-on-library-bottom', cardId: bottomCard.card.id, seatId: controller.id, sourceCardId })
    const previousMonarchSeatId = turnState.monarchSeatId
    if (previousMonarchSeatId !== controller.id) noteMonarchChange(turnState)
    turnState.monarchSeatId = controller.id
    ctx.events.push({ type: 'monarch-gained', seatId: controller.id, sourceCardId })
    // B20: "whenever you become the monarch".
    if (previousMonarchSeatId !== controller.id) ctx.events.push({ type: 'monarch-changed', seatId: controller.id })
    return undefined
  },
  // Venture: the controller moves into room data.roomIndex of the Dungeon
  // data.dungeonCardId (or completes it when it has no next room).
  dungeonVentured: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The player venturing into the Dungeon is no longer in the game.'
    const plan = planDungeonVenture(controller, { dungeonCardId: step.data?.dungeonCardId, roomIndex: step.data?.roomIndex })
    if (plan.error) return plan.error
    // A13: the ventures of each player this turn (Keen-Eared Sentry).
    noteVenture(turnState, controller.id)
    const markCompleted = (dungeon, report = true) => {
      turnState.completedDungeonSeatIds = [...new Set([...(turnState.completedDungeonSeatIds ?? []), controller.id])]
      // B20: the completed dungeon's name ("if you haven't completed Tomb of Annihilation").
      noteCompletedDungeonName(controller, dungeon?.name)
      // B20: "whenever you complete a dungeon" (309.7); entering the last room reports it as that room's ability resolves.
      if (report) ctx.events.push({ type: 'dungeon-completed', seatId: controller.id, cardId: dungeon?.id, dungeonName: dungeon?.name })
    }
    if (plan.completeDungeon) {
      const alreadyCompleted = plan.completeDungeon.dungeonCompleted === true
      plan.completeDungeon.dungeonCompleted = true
      if (!alreadyCompleted) markCompleted(plan.completeDungeon)
      return undefined
    }
    if (!plan.dungeon) return undefined
    const room = getDungeonRooms(plan.dungeon.oracle_text)[plan.roomIndex]
    plan.dungeon.dungeonRoom = plan.roomIndex
    plan.dungeon.dungeonCompleted = plan.completed
    if (!plan.completed) delete plan.dungeon.dungeonCompletionReported
    if (room) {
      ctx.events.push({ type: 'dungeon-room-entered', cardId: plan.dungeon.id, seatId: controller.id, roomIndex: plan.roomIndex,
        roomName: room.name, scryfallUri: plan.dungeon.scryfall_uri, ...(plan.completed ? { completesDungeon: true } : {}) })
    }
    if (plan.completed) markCompleted(plan.dungeon, !room)
    return undefined
  },
  // B20: the last room's ability has resolved: its controller completes the dungeon (309.7; "whenever you complete a dungeon").
  dungeonCompletionReported: (ctx, step) => {
    // Once for the dungeon, even when its last room's ability triggered an additional time (Hama Pashar).
    const dungeon = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === step.data?.dungeonCardId)
    if (dungeon) {
      if (dungeon.dungeonCompletionReported === true) return undefined
      dungeon.dungeonCompletionReported = true
    }
    ctx.events.push({ type: 'dungeon-completed', seatId: ctx.stackObject.controllerSeatId, cardId: step.data?.dungeonCardId,
      dungeonName: step.data?.dungeonName })
    return undefined
  },
  // The card named by `card` in player data.seatId's library enters the
  // battlefield under their control with data.counterAmount +1/+1 counters.
  // The library is data.seatId's, or else the one holding the card.
  libraryCardEntersWithCounters: (ctx, step) => {
    const { seats, turnState } = ctx
    const seat = seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined ? item.id === step.data.seatId
      : (item.mainDeck ?? []).some((card) => card.id === step.card)))
    const index = seat?.mainDeck?.findIndex((card) => card.id === step.card) ?? -1
    if (index < 0) return 'The selected card is no longer among the inspected cards.'
    const [selected] = seat.mainDeck.splice(index, 1)
    const entry = putPermanentCardOntoBattlefield(seats, turnState, seat, selected, ctx.events, 'library')
    if (!entry.ok) return entry.error
    seat.deckCount = seat.mainDeck.length
    if (entry.entered && step.data?.counterAmount > 0) {
      const apply = ctx.rulesHelpers?.applyPlusOneCounters
      if (!apply) return 'This effect needs the counter rules.'
      apply(seats, turnState, { targetCardId: selected.id, amount: step.data.counterAmount }, ctx.events)
    }
    return undefined
  },
  // Each nontoken creature card in every graveyard enters under the
  // controller's control as a black Zombie in addition to its other types.
  graveyardCreaturesReturnAsBlackZombies: (ctx) => {
    const { seats, turnState, stackObject } = ctx
    const enter = ctx.rulesHelpers?.moveResolvedCreatureToBattlefield
    if (!enter) return 'This effect needs the permanent-entry rules.'
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The controller returning creatures is no longer in the game.'
    for (const owner of seats) {
      const creatureCards = (owner.graveyardCards ?? []).filter((card) => card.isToken !== true
        && /\bCreature\b/i.test(card.type_line ?? '') && !isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard'))
      for (const card of creatureCards) {
        const cardType = (card.type_line ?? '').split(/\s+[—-]/, 1)[0].trim()
        const existingSubtypes = (card.type_line ?? '').split(/\s+[—-]/, 2)[1]?.trim() ?? ''
        const zombieTypeLine = `${cardType} — ${existingSubtypes ? `${existingSubtypes} Zombie` : 'Zombie'}`
        const entry = enter(seats, { controllerSeatId: controller.id,
          ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id, permanentType: 'creature',
          cardSnapshot: { ...card, colors: [...new Set([...(card.colors ?? []), 'B'])], type_line: zombieTypeLine } }, turnState, ctx.events)
        if (!entry.ok) return entry.error
        owner.graveyardCards.splice(owner.graveyardCards.indexOf(card), 1)
        owner.graveyardCount = owner.graveyardCards.length
      }
    }
    return undefined
  },
  // Each nontoken nonland permanent card with mana value data.manaValue in
  // the controller's graveyard enters the battlefield.
  graveyardPermanentsWithManaValueReturn: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const enter = ctx.rulesHelpers?.moveResolvedCreatureToBattlefield
    if (!enter) return 'This effect needs the permanent-entry rules.'
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The ability controller is no longer in the game.'
    const manaValue = step.amount !== undefined ? evaluateQuantity(ctx, step.amount) : step.data?.manaValue
    const candidates = (controller.graveyardCards ?? []).filter((card) => card.isToken !== true
      && card.cmc === manaValue
      && /\b(?:Artifact|Battle|Creature|Enchantment|Planeswalker)\b/i.test(card.type_line ?? '')
      && !/\bLand\b/i.test(card.type_line ?? '')
      && !isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard') && !findBattlefieldCard(seats, card.id))
    for (const card of candidates) {
      const typeLine = card.type_line ?? ''
      const permanentType = /\bCreature\b/i.test(typeLine) ? 'creature' : /\bArtifact\b/i.test(typeLine) ? 'artifact'
        : /\bEnchantment\b/i.test(typeLine) ? 'enchantment' : /\bPlaneswalker\b/i.test(typeLine) ? 'planeswalker'
          : /\bBattle\b/i.test(typeLine) ? 'battle' : null
      if (!permanentType) continue
      controller.graveyardCards.splice(controller.graveyardCards.indexOf(card), 1)
      controller.graveyardCount = controller.graveyardCards.length
      const entry = enter(seats, { controllerSeatId: controller.id,
        ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id,
        permanentType, cardSnapshot: structuredClone(card) }, turnState, ctx.events)
      if (!entry.ok) {
        returnCardToGraveyardUnmoved(controller, card)
        return entry.error
      }
      ctx.events.push({ type: 'permanent-entered', cardId: entry.card.id, seatId: controller.id, cardName: entry.card.name,
        scryfallUri: entry.card.scryfall_uri })
    }
    return undefined
  },
  // Gate to the Aether: the top library card of player data.seatId, still the
  // permanent card named by `card`, enters under that player's control.
  libraryTopPermanentEntersForOwner: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const enter = ctx.rulesHelpers?.moveResolvedCreatureToBattlefield
    if (!enter) return 'This effect needs the permanent-entry rules.'
    const seat = seats.find((item) => item.id === step.data?.seatId && !item.isEliminated)
    const card = seat?.mainDeck?.at(-1)
    if (!seat || card?.id !== step.card) return 'The revealed Gate to the Aether card is no longer on top of the library.'
    if (isBattlefieldEntryProhibitedFromZone(seats, card, 'library')) return undefined
    seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
    const typeLine = (card.type_line ?? '').split('//', 1)[0]
    const permanentType = /\bCreature\b/i.test(typeLine) ? 'creature' : /\bArtifact\b/i.test(typeLine) ? 'artifact'
      : /\bEnchantment\b/i.test(typeLine) ? 'enchantment' : 'land'
    card.ownerSeatId ??= seat.id
    const result = enter(seats, { kind: 'spell', controllerSeatId: seat.id, ownerSeatId: card.ownerSeatId,
      sourceCardId: stackObject.sourceCardId, cardSnapshot: card, permanentType, instructions: [] }, turnState, ctx.events)
    return result.ok ? undefined : result.error
  },
  // Time travel: add (data.action 'add') or remove one time counter on the
  // controller's permanent or suspended card named by `card`.
  timeCounterStepped: (ctx, step) => {
    const { seats, stackObject } = ctx
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The player taking the time travel action is no longer in the game.'
    const action = step.data?.action
    const target = findBattlefieldCard(seats, step.card)
    if (target && target.seat.id === controller.id) {
      const current = getCounterAmount(target.card, 'time')
      if (current <= 0 && action === 'remove') return undefined
      const delta = action === 'add' ? 1 : -1
      const adjusted = adjustPermanentCounter(target.card, 'time', delta)
      if (adjusted !== 0) {
        ctx.events.push({ type: delta > 0 ? 'counter-added' : 'counter-removed', cardId: target.card.id,
          seatId: target.seat.id, counterType: 'time', amount: Math.abs(adjusted), remaining: getCounterAmount(target.card, 'time') })
      }
      return undefined
    }
    const owner = seats.find((seat) => seat.exileCards?.some((card) => card.id === step.card
      && card.ownerSeatId === controller.id && card.suspendInExile === true))
    const suspendedCard = owner?.exileCards.find((card) => card.id === step.card)
    if (!owner || !suspendedCard) return undefined
    const current = getCounterAmount(suspendedCard, 'time')
    if (current <= 0 && action === 'remove') return undefined
    const next = action === 'add' ? Math.min(999, current + 1) : current - 1
    if (next === current) return undefined
    suspendedCard.timeCounters = next
    const timeEvt = { type: next > current ? 'counter-added' : 'counter-removed', cardId: suspendedCard.id, seatId: owner.id,
      counterType: 'time', amount: 1, remaining: next }
    Object.defineProperty(timeEvt, 'inExile', { value: true, enumerable: false, configurable: true })
    ctx.events.push(timeEvt)
    if (next === 0 && action === 'remove') {
      ctx.events.push({ type: 'suspend-last-counter-removed', seatId: controller.id, cardId: suspendedCard.id,
        cardName: suspendedCard.name, timeCounters: 0 })
    }
    return undefined
  },
  // Learn: reveal Lesson card from sideboard into hand (data.seatId ?? controller).
  lessonFromSideboardToHand: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.id === (step.data?.seatId ?? ctx.stackObject.controllerSeatId) && !item.isEliminated)
    const eligible = getSeatSideboardCards(seat).find((card) => card.id === step.card && card.isToken !== true
      && (card.ownerSeatId === undefined || card.ownerSeatId === seat.id)
      && /\bLesson\b/i.test((card.type_line ?? '').split('//', 1)[0]))
    if (!eligible) return 'Choose a listed Lesson card you own from outside the game.'
    const lesson = removeSeatSideboardCard(seat, eligible.id)
    if (!lesson) return 'Choose a listed Lesson card you own from outside the game.'
    seat.handCards ??= []
    seat.handCards.push(lesson)
    seat.handCount = seat.handCards.length
    ctx.events.push({ type: 'card-revealed-into-hand', seatId: seat.id, cardId: lesson.id, cardName: lesson.name,
      sourceCardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  // Put one data.counterType counter on the source (data.delta 1) or remove
  // one (data.delta -1), and report it.
  sourceCounterStepped: (ctx, step) => {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
    const counterType = step.data?.counterType
    if (!source || typeof counterType !== 'string') return undefined
    if (step.data?.delta === 1) {
      const added = adjustPermanentCounter(source.card, counterType, 1)
      if (added > 0) {
        ctx.events.push({ type: 'counter-added', cardId: source.card.id, seatId: source.seat.id, counterType, amount: added,
          remaining: getCounterAmount(source.card, counterType) })
      }
      return undefined
    }
    const removed = Math.min(1, getCounterAmount(source.card, counterType))
    if (removed > 0) {
      adjustPermanentCounter(source.card, counterType, -removed)
      ctx.events.push({ type: 'counter-removed', cardId: source.card.id, seatId: source.seat.id, counterType, amount: removed,
        remaining: getCounterAmount(source.card, counterType) })
    }
    return undefined
  },
  ...PROCEDURE_CLONE_AND_CAST_MARKS,
}
