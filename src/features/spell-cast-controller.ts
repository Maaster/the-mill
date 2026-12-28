// Spell casting controller: cast dialog orchestration, auto-tap integration, and
// socket 'cast-rule-spell' submission. Delegates cost rendering to spell-cast-costs.ts,
// target selection to spell-cast-targets.ts, and face/dialog helpers to spell-cast-dialog.ts.

import type { TableSocket } from '../services/socket.ts'
import type {
  BattlefieldCard,
  CastCostPart,
  LandManaAbilityOption,
  SeatSnapshot,
  ServerResponse,
  TurnState,
} from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import { attachDialogHideControl } from '../ui/decision-dialog-chrome.ts'
import type { TargetGalleryPreview } from '../ui/target-gallery.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import { manaCostText } from '../../shared/mana-cost.ts'
import { addTargetGroup, type TargetGroupValue } from './target-group-prompt.ts'
import {
  emitWithTargetGroupLoop,
  tryAutoTapForManaCost,
} from './action-declaration-pipeline.ts'
import type {
  CastDialogShell,
  DynamicCastControls,
  ModeTarget,
  SpellCastCostContext,
  SpellCastOptions,
  SpellCastTargets,
  SpellSourceZone,
} from './spell-cast-types.ts'
import {
  analyzeSpellCostFlags,
  readSpellCastOptions,
} from './spell-cast-costs.ts'
import { populateSpellCastCostControls } from './spell-cast-cost-controls.ts'
import {
  collectModeTargets,
  collectSpellTargetChoices,
} from './spell-cast-targets.ts'
import {
  renderSpellCastTargetButtons,
  resolveSpellFaceSelection,
  spellCastDialogTitle,
} from './spell-cast-dialog.ts'

export type { ModeTarget, SpellCastOptions, SpellSourceZone }

type SpellCastControllerDeps = {
  doc: Document
  socket: TableSocket
  promptDialog: PromptDialog
  autoTapDialog: ReturnType<typeof createAutoTapDialogController>
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  getLandManaAbilityChoices: (card: BattlefieldCard) => LandManaAbilityOption[]
  isLandManaOptionAvailable: (cardId: string, option: LandManaAbilityOption) => boolean
  cardPreview?: TargetGalleryPreview
}

export function createSpellCastController(deps: SpellCastControllerDeps) {
  const {
    doc,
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
    cardPreview,
  } = deps

  const shell: CastDialogShell = {
    dialog: doc.querySelector<HTMLDialogElement>('#rules-cast-dialog')!,
    title: doc.querySelector<HTMLHeadingElement>('#rules-cast-title')!,
    prompt: doc.querySelector<HTMLElement>('#rules-cast-prompt')!,
    optionsContainer: doc.querySelector<HTMLDivElement>('#rules-cast-dynamic-options')!,
    targets: doc.querySelector<HTMLDivElement>('#rules-cast-targets')!,
    status: doc.querySelector<HTMLOutputElement>('#rules-cast-status')!,
    closeButton: doc.querySelector<HTMLButtonElement>('#rules-cast-close')!,
  }
  const castHideCtrl = attachDialogHideControl(
    doc,
    shell.dialog,
    () => shell.title.textContent ?? 'Cast Spell',
    {
      existingButton: doc.querySelector<HTMLButtonElement>('#rules-cast-hide'),
      cardPreview,
      onSupersede: () => {
        if (activeCastSourceZone !== 'madness') {
          activeCastCancel?.()
          resetCastContext()
        }
      },
    },
  )

  const formatManaCost = manaCostText
  let activeCastSourceZone: SpellSourceZone = 'hand'
  let activeCastComplete: (() => void) | null = null
  let activeCastCancel: (() => void) | null = null
  let rulesCastCostPartList: CastCostPart[] = []
  let activeControls: DynamicCastControls = {}

  const costContext: SpellCastCostContext = {
    shell,
    getSeats,
    getTurnState,
    ownedSeat,
    getSeatDisplayName,
    getActiveCastSourceZone: () => activeCastSourceZone,
    setCostPartList: (parts) => { rulesCastCostPartList = parts },
    getCostPartList: () => rulesCastCostPartList,
  }

  function resetCastContext(): void {
    castHideCtrl.clearHidden()
    activeCastSourceZone = 'hand'
    activeCastComplete = null
    activeCastCancel = null
    rulesCastCostPartList = []
    activeControls = {}
    shell.optionsContainer.replaceChildren()
    shell.optionsContainer.hidden = true
  }

  function showCastError(message: string): void {
    if (shell.dialog.open) shell.status.textContent = message
    else showTableNotice(message)
  }

  async function castRuleSpellAsync(
    cardId: string,
    targets: SpellCastTargets & { targetGroups?: TargetGroupValue[] } = {},
    options: SpellCastOptions = { sourceZone: 'hand' },
    onComplete?: () => void,
    onCancel?: () => void,
  ): Promise<void> {
    const cancelIfDialogClosed = (): void => {
      if (!shell.dialog.open) {
        onCancel?.()
        resetCastContext()
      }
    }

    const castingSeat = ownedSeat()
    if (!socket.connected || !castingSeat) {
      showCastError('Connect and take a seat before casting.')
      cancelIfDialogClosed()
      return
    }
    if (options.forgerFoundryExile === undefined) {
      const card = [
        ...castingSeat.handCards,
        ...(castingSeat.commanderCard ? [castingSeat.commanderCard] : []),
        ...(castingSeat.partnerCommanderCard ? [castingSeat.partnerCommanderCard] : []),
        ...castingSeat.graveyardCards,
        ...getSeats().flatMap((owner) => owner.exileCards),
        ...(options.sourceZone === 'whispersteelDagger' ? getSeats().flatMap((owner) => owner.graveyardCards) : []),
      ].find((candidate) => candidate.id === cardId)
      const hasForgerMana = castingSeat.landManaProvenance?.some((mana) =>
        mana.effect.type === 'forgerFoundryReplacement') === true
      if (card && hasForgerMana && typeof card.cmc === 'number'
        && Number.isFinite(card.cmc) && card.cmc <= 3
        && /\b(?:Instant|Sorcery)\b/i.test(card.type_line)
        && !/\bLand\b/i.test(card.type_line)) {
        options = {
          ...options,
          forgerFoundryExile: await promptDialog.confirm(
            card.name,
            'If this spell uses mana from Forger’s Foundry, exile it instead of putting it into its owner’s graveyard as it resolves?',
            { confirmLabel: 'Exile on resolve', cancelLabel: 'Put in graveyard', eyebrow: "FORGER'S FOUNDRY" },
          ),
        }
      }
    }

    const modalCard = [
      ...getSeats().flatMap((owner) => [
        ...owner.handCards,
        ...(owner.commanderCard ? [owner.commanderCard] : []),
        ...(owner.partnerCommanderCard ? [owner.partnerCommanderCard] : []),
        ...(owner.companionCard ? [owner.companionCard] : []),
        ...owner.graveyardCards,
        ...owner.exileCards,
        ...(owner.sideboardCards ?? []),
        ...(owner.libraryTopCard ? [owner.libraryTopCard] : []),
        ...(owner.pendingDiscover?.card ? [owner.pendingDiscover.card] : []),
        ...(owner.pendingCascade?.card ? [owner.pendingCascade.card] : []),
      ]),
    ].find((candidate) => candidate.id === cardId)

    if (modalCard?.rulesSpell?.modeCount && options.modeIndexes) {
      const modeTargets = await collectModeTargets(
        { shell, promptDialog, getSeats, getTurnState, getSeatDisplayName },
        modalCard,
        options.modeIndexes,
        castingSeat.id,
      )
      if (!modeTargets) {
        cancelIfDialogClosed()
        return
      }
      options = { ...options, modeTargets }
    }

    const spellName = modalCard?.name ?? 'this spell'
    emitWithTargetGroupLoop({
      socket,
      event: 'cast-rule-spell',
      initialState: { requestTargets: targets, requestOptions: options },
      buildPayload: ({ requestTargets, requestOptions }) => ({
        cardId,
        ...requestTargets,
        ...requestOptions,
        askTargetGroups: true,
      }),
      applyTargetGroup: ({ requestTargets, requestOptions }, choice, value) => {
        const [nextTargets, nextOptions] = addTargetGroup(requestTargets, requestOptions, choice, value)
        return { requestTargets: nextTargets, requestOptions: nextOptions }
      },
      sourceName: spellName,
      getSeats,
      getSeatDisplayName,
      promptDialog,
      onNeededManaCost: (state, response, retry) => tryAutoTapForManaCost({
        socket,
        currentSeat: ownedSeat(),
        response,
        actionName: spellName,
        autoTapDialog,
        getLandManaAbilityChoices,
        isLandManaOptionAvailable,
        onError: (message) => {
          showCastError(message)
          cancelIfDialogClosed()
        },
        onPausedForChoice: () => {
          if (shell.dialog.open) shell.dialog.close()
          onCancel?.()
          resetCastContext()
          showTableNotice('Resolve the replacement effect choice before casting.', 'success')
        },
        onTapped: () => retry(state),
        onCancel: cancelIfDialogClosed,
      }),
      onCancel: cancelIfDialogClosed,
      onResult: (error, response) => {
        if (error) {
          showCastError('The table server did not respond.')
          cancelIfDialogClosed()
        } else if (!response.ok) {
          showCastError(response.error ?? 'Unable to cast this spell.')
          cancelIfDialogClosed()
        } else {
          shell.dialog.close()
          onComplete?.()
          resetCastContext()
          showTableNotice(`${response.stackObject?.label ?? 'Spell'} added to the stack.`, 'success')
        }
      },
    })
  }

  function castRuleSpell(
    cardId: string,
    targets: SpellCastTargets & { targetGroups?: TargetGroupValue[] } = {},
    options: SpellCastOptions = { sourceZone: 'hand' },
    onComplete?: () => void,
    onCancel?: () => void,
  ): void {
    void castRuleSpellAsync(cardId, targets, options, onComplete, onCancel)
  }

  async function openRulesCastDialogAsync(
    initialCard: SeatSnapshot['handCards'][number],
    sourceZone: SpellSourceZone = 'hand',
    onComplete?: () => void,
    onCancel?: () => void,
  ): Promise<void> {
    const resolvedFace = await resolveSpellFaceSelection(initialCard, sourceZone, promptDialog, showTableNotice)
    if (!resolvedFace) {
      onCancel?.()
      return
    }
    const { card, roomDoorIndex, adventureFaceIndex, splitFaceIndex, modalBackFace } = resolvedFace
    const faceOptions = {
      ...(roomDoorIndex !== undefined ? { roomDoorIndex } : {}),
      ...(adventureFaceIndex !== undefined ? { adventureFaceIndex } : {}),
      ...(splitFaceIndex !== undefined ? { splitFaceIndex } : {}),
      ...(modalBackFace === true ? { modalBackFace: true } : {}),
    }
    const getDialogCastOptions = (): SpellCastOptions => ({
      ...readSpellCastOptions(activeControls, sourceZone, rulesCastCostPartList),
      ...faceOptions,
    })

    activeCastSourceZone = sourceZone
    activeCastComplete = onComplete ?? null
    activeCastCancel = onCancel ?? null

    const targetKind = sourceZone === 'aftermath' && card.rulesSpell?.aftermathTargetKind !== undefined
      ? card.rulesSpell.aftermathTargetKind ?? undefined
      : card.rulesSpell?.targetKind ?? (card.rulesSpell?.bestowCost ? 'creature' : undefined)
    const normalTargetKind = sourceZone === 'aftermath' && card.rulesSpell?.aftermathTargetKind !== undefined
      ? card.rulesSpell.aftermathTargetKind ?? undefined
      : card.rulesSpell?.targetKind

    const flags = analyzeSpellCostFlags(card, sourceZone, ownedSeat(), getTurnState())
    if (!targetKind && !flags.hasOptionalCosts && !flags.hasGraveyardCostChoice
      && sourceZone !== 'madness' && sourceZone !== 'cascade') {
      castRuleSpell(card.id, {}, { sourceZone, ...faceOptions }, onComplete, onCancel)
      return
    }

    activeControls = populateSpellCastCostControls(costContext, card, sourceZone, normalTargetKind, flags)

    const targetResult = await collectSpellTargetChoices(
      { shell, controls: activeControls, promptDialog, getSeats, getTurnState, ownedSeat, getSeatDisplayName, showTableNotice },
      card,
      targetKind,
    )
    if (!targetResult) {
      onCancel?.()
      resetCastContext()
      return
    }
    const { choices, promptText } = targetResult
    shell.prompt.textContent = promptText

    if (targetKind && choices.length === 0 && !card.rulesSpell?.overloadCost && !card.rulesSpell?.bestowCost) {
      showTableNotice(`There are no legal targets for ${card.name}.`)
      onCancel?.()
      resetCastContext()
      return
    }
    if (!targetKind) shell.prompt.textContent = `Choose optional costs for ${card.name}, then cast it.`
    else if (card.rulesSpell?.overloadCost) {
      shell.prompt.textContent = `Choose a target, or pay Overload to affect each opponent's creatures.`
    }
    if (sourceZone === 'aftermath') {
      const graveyardFaceCost = card.rulesSpell?.vengeanceCost ?? card.rulesSpell?.aftermathCost
      const graveyardFaceLabel = card.rulesSpell?.vengeance === true || card.rulesSpell?.vengeanceCost ? 'Vengeance' : 'Aftermath'
      shell.prompt.textContent = targetKind
        ? `${shell.prompt.textContent} ${graveyardFaceLabel} cost: ${formatManaCost(graveyardFaceCost)}.`
        : `Cast the ${graveyardFaceLabel} face of ${card.name} for ${formatManaCost(graveyardFaceCost)}.`
    }

    shell.title.textContent = spellCastDialogTitle(card.name, sourceZone)
    shell.closeButton.textContent = sourceZone === 'madness' ? 'Put into graveyard' : 'Cancel'
    shell.status.textContent = ''
    renderSpellCastTargetButtons({
      shell,
      controls: activeControls,
      card,
      sourceZone,
      normalTargetKind,
      choices,
      getDialogCastOptions,
      castRuleSpell,
      onComplete,
      onCancel,
      seats: getSeats(),
      turnState: getTurnState(),
      getSeatDisplayName,
      cardPreview,
    })
    castHideCtrl.clearHidden()
    castHideCtrl.supersedeOthers()
    if (!shell.dialog.open) shell.dialog.showModal()
  }

  function openRulesCastDialog(
    card: SeatSnapshot['handCards'][number],
    sourceZone: SpellSourceZone = 'hand',
    onComplete?: () => void,
    onCancel?: () => void,
  ): void {
    void openRulesCastDialogAsync(card, sourceZone, onComplete, onCancel)
  }

  shell.closeButton.addEventListener('click', () => {
    if (activeCastSourceZone !== 'madness') {
      shell.dialog.close()
      activeCastCancel?.()
      resetCastContext()
      return
    }
    shell.closeButton.disabled = true
    socket.timeout(5000).emit('resolve-madness', 'graveyard', (error: Error | null, response: ServerResponse) => {
      shell.closeButton.disabled = false
      if (error || !response.ok) {
        shell.status.textContent = error ? 'The table server did not respond.' : response.error ?? 'Unable to decline Madness.'
        return
      }
      shell.dialog.close()
      activeCastComplete?.()
      resetCastContext()
      showTableNotice('The Madness card was put into its owner’s graveyard.', 'success')
    })
  })

  shell.dialog.addEventListener('cancel', (event) => {
    if (activeCastSourceZone === 'madness') {
      event.preventDefault()
      return
    }
    activeCastCancel?.()
    resetCastContext()
  })

  return {
    castRuleSpell,
    openRulesCastDialog,
    resetCastContext,
  }
}
