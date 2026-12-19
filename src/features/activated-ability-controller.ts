// Activated ability controller: orchestrates activationDialog prompt helpers
// (land-ability-activation.ts) and submits 'activate-land-ability' with auto-tap retry.

import type { Socket } from 'socket.io-client'
import type { BattlefieldCard, LandManaAbilityOption, SeatSnapshot, TurnState } from '../models.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import type { TargetGroupValue } from './target-group-prompt.ts'
import {
  emitWithTargetGroupLoop,
  tryAutoTapForManaCost,
  type SeatDisplayNameFn,
} from './action-declaration-pipeline.ts'
import type { LandActivatedAbility } from './ability-labels.ts'
import {
  collectActivationModeChoice,
  collectGraveyardChoices,
  collectManaAndNameChoices,
  collectOpponentTargetChoice,
  collectPermanentCostChoices,
  collectSecondTargetChoice,
  collectXAndCounterChoices,
  type LandAbilityPromptContext,
} from './land-ability-activation.ts'

type ActivatedAbilityControllerDeps = {
  socket: Socket
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  autoTapDialog?: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat?: () => SeatSnapshot | undefined
  getSeatDisplayName: SeatDisplayNameFn
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices?: (card: BattlefieldCard) => LandManaAbilityOption[]
  isLandManaOptionAvailable?: (cardId: string, option: LandManaAbilityOption) => boolean
}

export function createActivatedAbilityController(deps: ActivatedAbilityControllerDeps) {
  const {
    socket,
    activationDialog,
    promptDialog,
    autoTapDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
  } = deps

  const promptCtx: LandAbilityPromptContext = {
    activationDialog,
    getSeats,
    getTurnState,
    getSeatDisplayName,
    showTableNotice,
  }

  async function activateLandAbilityRequest(
    cardId: string,
    abilityIndex: number,
    targetCardId?: string,
    initialAbility?: LandActivatedAbility,
    initialTargetSeatId?: number,
    targetStackObjectId?: string,
    selectedXValue?: number,
    selectedTargetSeatIds?: number[],
    damageTargetSeatId?: number,
    selectedDamageSourceCardId?: string,
    selectedTargetCardIds?: string[],
    targetDivisions?: number[],
  ): Promise<void> {
    const modeRes = await collectActivationModeChoice(promptCtx, initialAbility)
    if (!modeRes.ok) return
    const ability = modeRes.ability

    const secondTargetRes = await collectSecondTargetChoice(promptCtx, ability, targetCardId)
    if (!secondTargetRes.ok) return

    const opponentRes = await collectOpponentTargetChoice(promptCtx, ability, initialTargetSeatId)
    if (!opponentRes.ok) return

    const graveyardRes = await collectGraveyardChoices(promptCtx, ability)
    if (!graveyardRes.ok) return

    const permCostRes = await collectPermanentCostChoices(promptCtx, cardId, ability, selectedXValue)
    if (!permCostRes.ok) return

    const xCounterRes = await collectXAndCounterChoices(
      promptCtx,
      cardId,
      ability,
      secondTargetRes.secondTargetCardId,
      permCostRes.xValue,
    )
    if (!xCounterRes.ok) return

    const manaNameRes = await collectManaAndNameChoices(promptCtx, cardId, ability, xCounterRes.xValue)
    if (!manaNameRes.ok) return

    activationDialog.close()
    const sourceName = getSeats().flatMap((seat) => [...seat.battlefieldCards, ...(seat.graveyardCards ?? [])])
      .find((candidate) => candidate.id === cardId)?.name ?? 'this ability'

    emitWithTargetGroupLoop<TargetGroupValue[]>({
      socket,
      event: 'activate-land-ability',
      initialState: [],
      buildPayload: (targetGroups) => ({
        cardId,
        abilityIndex,
        ...(targetCardId ? { targetCardId } : {}),
        ...(opponentRes.targetSeatId !== undefined ? { targetSeatId: opponentRes.targetSeatId } : {}),
        ...(targetStackObjectId ? { targetStackObjectId } : {}),
        ...(secondTargetRes.secondTargetCardId ? { secondTargetCardId: secondTargetRes.secondTargetCardId } : {}),
        ...(xCounterRes.xValue !== undefined ? { xValue: xCounterRes.xValue } : {}),
        ...(permCostRes.discardCardId ? { discardCardId: permCostRes.discardCardId } : {}),
        ...(permCostRes.discardCardIds ? { discardCardIds: permCostRes.discardCardIds } : {}),
        ...(graveyardRes.graveyardCardId ? { graveyardCardId: graveyardRes.graveyardCardId } : {}),
        ...(graveyardRes.graveyardCostCardIds ? { graveyardCostCardIds: graveyardRes.graveyardCostCardIds } : {}),
        ...(permCostRes.sacrificeCreatureCardId ? { sacrificeCreatureCardId: permCostRes.sacrificeCreatureCardId } : {}),
        ...(permCostRes.sacrificeLandCardId ? { sacrificeLandCardId: permCostRes.sacrificeLandCardId } : {}),
        ...(permCostRes.additionalPermanentCostCardIds ? { additionalPermanentCostCardIds: permCostRes.additionalPermanentCostCardIds } : {}),
        ...(permCostRes.costPartPayments ? { costPayments: permCostRes.costPartPayments } : {}),
        ...(selectedTargetSeatIds ? { selectedTargetSeatIds } : {}),
        ...(selectedTargetCardIds ? { targetCardIds: selectedTargetCardIds } : {}),
        ...(targetDivisions ? { targetDivisions } : {}),
        ...(damageTargetSeatId !== undefined ? { damageTargetSeatId } : {}),
        ...(manaNameRes.selectedManaColor ? { manaColor: manaNameRes.selectedManaColor } : {}),
        ...(manaNameRes.selectedManaColors ? { manaColors: manaNameRes.selectedManaColors } : {}),
        ...(manaNameRes.selectedHybridManaPayments ? { hybridManaPayments: manaNameRes.selectedHybridManaPayments } : {}),
        ...(manaNameRes.selectedCardName ? { chosenCardName: manaNameRes.selectedCardName } : {}),
        ...(xCounterRes.secondTargetCounterRemovals ? { secondTargetCounterRemovals: xCounterRes.secondTargetCounterRemovals } : {}),
        ...(xCounterRes.sourceCounterRemovals ? { sourceCounterRemovals: xCounterRes.sourceCounterRemovals } : {}),
        ...(modeRes.modeChoiceId ? { modeChoiceId: modeRes.modeChoiceId } : {}),
        ...(selectedDamageSourceCardId ? { chosenDamageSourceCardId: selectedDamageSourceCardId } : {}),
        ...(ability?.targetGroups ? { askTargetGroups: true, targetGroups } : {}),
      }),
      applyTargetGroup: (targetGroups, _choice, value) => [...targetGroups, value],
      sourceName,
      getSeats,
      getSeatDisplayName,
      promptDialog,
      onNeededManaCost: (state, response, retry) => {
        if (!autoTapDialog || !getLandManaAbilityChoices || !isLandManaOptionAvailable) return false
        const excludedIds = new Set<string>()
        if (ability?.tapCost === true || ability?.sacrificeSource === true || ability?.exileSource === true) {
          excludedIds.add(cardId)
        }
        if (permCostRes.sacrificeCreatureCardId) excludedIds.add(permCostRes.sacrificeCreatureCardId)
        if (permCostRes.sacrificeLandCardId) excludedIds.add(permCostRes.sacrificeLandCardId)
        for (const id of permCostRes.additionalPermanentCostCardIds ?? []) excludedIds.add(id)
        for (const payment of permCostRes.costPartPayments ?? []) {
          for (const id of payment.cardIds ?? []) excludedIds.add(id)
        }
        return tryAutoTapForManaCost({
          socket,
          currentSeat: ownedSeat ? ownedSeat() : getSeats().find((seat) => seat.isMine),
          response,
          actionName: sourceName,
          autoTapDialog,
          getLandManaAbilityChoices,
          isLandManaOptionAvailable: (candidateId, option) =>
            !excludedIds.has(candidateId) && isLandManaOptionAvailable(candidateId, option),
          onError: (message) => showTableNotice(message),
          onPausedForChoice: () => {
            showTableNotice('Resolve the replacement effect choice before activating this ability.', 'success')
          },
          onTapped: () => retry(state),
        })
      },
      onResult: (error, response) => {
        if (error) showTableNotice('The table server did not respond.')
        else if (!response.ok) showTableNotice(response.error ?? 'Unable to activate that land ability.')
        else {
          showTableNotice(`${response.cardName ?? 'Land'} activated its ability.`, 'success')
        }
      },
    })
  }

  return { activateLandAbilityRequest }
}
