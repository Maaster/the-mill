// Composition root for activated abilities, planeswalker loyalty, and keyword abilities.
// Delegates to keyword-activation-controller.ts, activated-ability-controller.ts,
// ability-targets.ts, and ability-labels.ts while preserving the exact public API.

import type { TableSocket } from '../services/socket.ts'
import type { LandManaAbilityOption, SeatSnapshot, TurnState } from '../models.ts'
import type { ActivationDialog, PromptDialog } from '../ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import type { collectAutoTapSources } from '../../shared/auto-tap.ts'
import { getCardCounterAmount, getCardCounterTypes } from './action-declaration-pipeline.ts'
import {
  getActivatedAbilityContextMenuLabel,
  getKeywordAbilityManaCost,
  getLandActivatedAbilityLabel,
} from './ability-labels.ts'
import { createKeywordActivationController } from './keyword-activation-controller.ts'
import { createActivatedAbilityController } from './activated-ability-controller.ts'
import {
  countedTargetOf,
  createAbilityTargetChooser,
  declaredTargetOf,
  withDeclaredTargetPicker,
} from './ability-targets.ts'

type AbilityActivationControllerDeps = {
  socket: TableSocket
  activationDialog: ActivationDialog
  promptDialog: PromptDialog
  autoTapDialog?: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices?: (card: Parameters<typeof collectAutoTapSources>[1] extends (c: infer C) => unknown ? C : never) => LandManaAbilityOption[]
  isLandManaOptionAvailable?: (cardId: string, option: LandManaAbilityOption) => boolean
  resetCastContext: () => void
  closeCardContextMenu: (restoreFocus?: boolean) => void
}

export function createAbilityActivationController(deps: AbilityActivationControllerDeps) {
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
    resetCastContext,
    closeCardContextMenu,
  } = deps

  const keywordController = createKeywordActivationController({
    socket,
    promptDialog,
    autoTapDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
    resetCastContext,
  })

  const { activateLandAbilityRequest } = createActivatedAbilityController({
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
  })

  const {
    chooseLandAbilityTarget,
    chooseCountedAbilityTargets,
    chooseDeclaredGraveyardTarget,
  } = createAbilityTargetChooser({
    activationDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    showTableNotice,
    activateLandAbilityRequest,
  })

  async function runLandActivation(cardId: string | undefined, preselectedAbilityIndex?: number): Promise<void> {
    const owner = ownedSeat()
    const card = owner?.battlefieldCards.find((item) => item.id === cardId)
      ?? owner?.handCards.find((item) => item.id === cardId)
      ?? owner?.graveyardCards.find((item) => item.id === cardId)
    const sourceZone = owner?.handCards.some((item) => item.id === cardId) ? 'hand'
      : owner?.graveyardCards.some((item) => item.id === cardId) ? 'graveyard'
      : 'battlefield'
    const abilities = (card?.landActivatedAbilities ?? [])
      .map((ability, index) => ({ ability, index }))
      .filter(({ ability }) => ability.activationZone === sourceZone
        || (sourceZone === 'battlefield'
          && ability.activationZone !== 'hand'
          && ability.activationZone !== 'graveyard'
          && ability.unpayable !== true))
    closeCardContextMenu(true)
    if (!socket.connected || !cardId || abilities.length === 0) return

    let abilityIndex = 0
    if (preselectedAbilityIndex !== undefined && abilities.some((entry) => entry.index === preselectedAbilityIndex)) {
      abilityIndex = preselectedAbilityIndex
    } else if (abilities.length > 1) {
      if (card) activationDialog.open(card.name, 'DECISION')
      const selectedIndex = await activationDialog.ask({
        kind: 'one',
        eyebrow: 'DECISION',
        question: 'Choose an ability:',
        options: abilities.map((entry) => getActivatedAbilityContextMenuLabel(entry.ability, card?.name)),
      })
      if (selectedIndex === null) return
      abilityIndex = abilities[selectedIndex].index
    } else {
      abilityIndex = abilities[0].index
    }

    const listedAbility = abilities.find((entry) => entry.index === abilityIndex)?.ability
    // Early cost checks before walking the player through targeting dialogs.
    if (listedAbility && card && owner && sourceZone === 'battlefield') {
      const bfCard = card as { rotation?: number; numberCounter?: number; loyalty?: string }
      const rawAbility = listedAbility as { tapCost?: boolean; loyaltyCost?: number; energyCost?: number }
      if (rawAbility.tapCost === true && (bfCard.rotation ?? 0) !== 0) {
        showTableNotice(`${card.name} is already tapped.`)
        return
      }
      if (typeof rawAbility.loyaltyCost === 'number' && rawAbility.loyaltyCost < 0) {
        const currentLoyalty = Number.isInteger(bfCard.numberCounter)
          ? bfCard.numberCounter!
          : (typeof bfCard.loyalty === 'string' && /^\d+$/.test(bfCard.loyalty) ? Number(bfCard.loyalty) : 0)
        if (currentLoyalty < Math.abs(rawAbility.loyaltyCost)) {
          showTableNotice(`${card.name} doesn't have enough loyalty counters to activate that ability.`)
          return
        }
      }
      if (typeof rawAbility.energyCost === 'number' && rawAbility.energyCost > 0
        && (owner.energyCounters ?? 0) < rawAbility.energyCost) {
        showTableNotice(`You don't have enough energy (${rawAbility.energyCost} required) to activate ${card.name}.`)
        return
      }
    }
    if (listedAbility?.targetGroups) {
      await activateLandAbilityRequest(cardId, abilityIndex, undefined, listedAbility)
      return
    }
    const ability = listedAbility ? withDeclaredTargetPicker(listedAbility) : undefined
    const countedTarget = listedAbility ? countedTargetOf(listedAbility) : undefined
    if (countedTarget && card) {
      await chooseCountedAbilityTargets(cardId, card.name, abilityIndex, ability, countedTarget)
      return
    }
    const declaredTarget = listedAbility ? declaredTargetOf(listedAbility) : undefined
    if (declaredTarget?.zone === 'graveyard' && typeof declaredTarget.cardId === 'string' && card) {
      await chooseDeclaredGraveyardTarget(cardId, card.name, abilityIndex, ability, declaredTarget)
      return
    }
    if ((ability?.targetFilter || ability?.targetKind || ability?.targetPlayerChoice
      || ability?.chooseDamageSource === true || ability?.chooseDamageSourceSeparately === true) && card) {
      await chooseLandAbilityTarget(cardId, abilityIndex, ability, card.name)
    } else {
      await activateLandAbilityRequest(cardId, abilityIndex, undefined, ability)
    }
  }

  return {
    ...keywordController,
    runLandActivation,
    getLandActivatedAbilityLabel,
    getKeywordAbilityManaCost,
    getCardCounterTypes,
    getCardCounterAmount,
  }
}
