// Game-wide EffectDecision / pendingKeywordChoice and Discover / Cascade / Madness modal dialog controller.

import type {
  PendingCascade,
  PendingDiscover,
  PendingKeywordChoice,
  RulesSpellSummary,
  SeatSnapshot,
  ServerResponse,
} from '../models.ts'
import type { CardInspectData, InspectableCard } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { attachCardViewPreview } from '../ui/card-view.ts'
import { attachDialogHideControl, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import { createTargetGalleryTile } from '../ui/target-gallery.ts'
import {
  createChoiceButton,
  PENDING_KEYWORD_CHOICE_RENDERERS,
} from './decision-renderers.ts'
import { socket } from '../services/socket.ts'

export type LibraryCardPreview = {
  attach(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    getInspectData?: () => CardInspectData | null,
  ): void
  setHoveredCard(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    getInspectData?: () => CardInspectData | null,
  ): void
  clearWithin(container: HTMLElement): void
  refresh(): void
}

export type EffectDecisionDialogDeps = {
  ownedSeat: () => SeatSnapshot | undefined
  castFromZone: (
    card: SeatSnapshot['handCards'][number],
    sourceZone: 'madness' | 'cascade' | 'discover' | 'effect',
    onComplete: () => void,
    onCancel: () => void,
  ) => void
  onStateChange: () => void
  onOpenKeywordChoice: () => void
  setDeckStatus: (state: 'idle' | 'loading' | 'success' | 'error', text: string) => void
  cardPreview?: LibraryCardPreview
  galleryContext?: DialogGalleryContext
}

function spellSummaryMayBeUnplayable(spell: RulesSpellSummary | undefined): boolean {
  if (!spell) return true
  if (spell.targetKind || spell.targetGroups || spell.pairedTargetRequirements?.length) return true
  if (spell.modes?.some((mode) => Boolean(mode.targetKind || mode.targetGroups))) return true
  if ((spell.additionalCosts?.length ?? 0) > 0 || (spell.additionalCostChoices?.length ?? 0) > 0) return true
  if (spell.splitFaces?.some((face) => spellSummaryMayBeUnplayable(face))) return true
  if (spell.spellFaces?.some((face) => Boolean(face) && spellSummaryMayBeUnplayable(face ?? undefined))) return true
  if (spell.modalBackFace && spellSummaryMayBeUnplayable(spell.modalBackFace)) return true
  return false
}

export function createEffectDecisionDialog(deps: EffectDecisionDialogDeps) {
  const { ownedSeat, castFromZone, onStateChange, onOpenKeywordChoice, setDeckStatus, cardPreview, galleryContext } = deps

  let pendingDiscover: PendingDiscover | null = null
  let pendingCascade: PendingCascade | null = null
  let pendingMadness: SeatSnapshot['pendingMadness'] = null
  let pendingKeywordChoice: PendingKeywordChoice | null = null
  let isResolvingKeywordChoice = false
  let requestedAction: 'discover' | 'cascade' = 'discover'
  let isResolvingDiscover = false

  const discoverDialog = document.querySelector<HTMLDialogElement>('#discover-dialog')!
  const discoverEyebrow = discoverDialog.querySelector<HTMLElement>('.eyebrow')
  const discoverTitle = document.querySelector<HTMLHeadingElement>('#discover-title')!
  const discoverCloseButton = document.querySelector<HTMLButtonElement>('#discover-close')!
  const discoverHideCtrl = attachDialogHideControl(
    document,
    discoverDialog,
    () => discoverTitle.textContent ?? 'Decision',
    { cardPreview },
  )
  discoverCloseButton.parentElement?.insertBefore(discoverHideCtrl.hideButton, discoverCloseButton)
  const discoverForm = document.querySelector<HTMLFormElement>('#discover-form')!
  const discoverManaValue = document.querySelector<HTMLInputElement>('#discover-mana-value')!
  const discoverStatus = document.querySelector<HTMLOutputElement>('#discover-status')!
  const discoverResult = document.querySelector<HTMLElement>('#discover-result')!
  const discoverCardImage = document.querySelector<HTMLImageElement>('#discover-card-image')!
  const discoverCardName = document.querySelector<HTMLElement>('#discover-card-name')!
  const discoverCardType = document.querySelector<HTMLElement>('#discover-card-type')!
  const discoverChoices = document.querySelector<HTMLDivElement>('#discover-choices')!
  const discoverChoiceButtons = discoverChoices.querySelectorAll<HTMLButtonElement>('[data-discover-choice]')
  const discoverCastNote = document.querySelector<HTMLParagraphElement>('#discover-cast-note')!
  const discoverSubmitButton = discoverForm.querySelector<HTMLButtonElement>('button[type="submit"]')!

  const keywordChoiceDialog = document.querySelector<HTMLDialogElement>('#keyword-choice-dialog')!
  const keywordChoiceEyebrow = keywordChoiceDialog.querySelector<HTMLElement>('.eyebrow')
  const keywordChoiceTitle = document.querySelector<HTMLHeadingElement>('#keyword-choice-title')!
  const keywordChoicePrompt = document.querySelector<HTMLOutputElement>('#keyword-choice-prompt')!
  const keywordChoiceOptions = document.querySelector<HTMLDivElement>('#keyword-choice-options')!
  const keywordChoiceStatus = document.querySelector<HTMLOutputElement>('#keyword-choice-status')!
  const keywordChoiceHideCtrl = attachDialogHideControl(
    document,
    keywordChoiceDialog,
    () => keywordChoiceTitle.textContent ?? 'Rules Choice',
    {
      existingButton: document.querySelector<HTMLButtonElement>('#keyword-choice-hide'),
      cardPreview,
    },
  )

  function submitKeywordChoice(payload: {
    value?: string
    creatureType?: string
    cardName?: string
    cardIds?: string[]
    values?: string[]
    distribution?: Record<string, number>
    seatId?: number
    seatIds?: number[]
    pileOneCardIds?: string[]
    pileTwoCardIds?: string[]
  }): void {
    if (!pendingKeywordChoice || isResolvingKeywordChoice || !socket.connected) return
    isResolvingKeywordChoice = true
    keywordChoiceStatus.textContent = 'Applying your choice...'
    renderKeywordChoice()
    socket.timeout(5000).emit('resolve-keyword-choice', payload, (error: Error | null, response: ServerResponse) => {
      isResolvingKeywordChoice = false
      if (error || !response.ok) {
        keywordChoiceStatus.textContent = error
          ? 'The table server did not respond.'
          : response.error ?? 'Unable to apply the keyword choice.'
        renderKeywordChoice()
        return
      }
      if (!response.waitingForChoice) {
        pendingKeywordChoice = null
        keywordChoiceStatus.textContent = ''
        keywordChoiceHideCtrl.clearHidden()
        keywordChoiceDialog.close()
      } else {
        keywordChoiceStatus.textContent = ''
        onStateChange()
      }
    })
  }

  function formatKeywordChoiceTitle(pending: PendingKeywordChoice): string {
    return pending.sourceCardName?.trim() || 'Choose an option'
  }

  function renderKeywordChoice(): void {
    const pending = pendingKeywordChoice
    cardPreview?.clearWithin(keywordChoiceOptions)
    if (!pending) {
      keywordChoiceOptions.replaceChildren()
      return
    }
    const uiGroup = pending.uiGroup ?? 'decision'
    if (keywordChoiceEyebrow) {
      keywordChoiceEyebrow.textContent = uiGroup === 'targeting'
        ? 'TARGETING'
        : uiGroup === 'search'
          ? 'SEARCH'
          : 'DECISION'
    }
    keywordChoiceDialog.classList.toggle('unified-search-dialog', uiGroup === 'search')
    keywordChoiceTitle.textContent = formatKeywordChoiceTitle(pending)
    keywordChoicePrompt.textContent = pending.kind === 'effect-decision'
      ? pending.decision?.prompt ?? 'Make a choice.'
      : 'Make a choice.'

    const buttons: HTMLElement[] = []
    const addButton = (label: string, value: string, seatId?: number): void => {
      buttons.push(createChoiceButton({
        label,
        value,
        ...(seatId === undefined ? {} : { seatId }),
      }, submitKeywordChoice, isResolvingKeywordChoice))
    }
    const castOffer = pending.kind === 'effect-decision' && pending.decision?.type === 'castOffer'
      ? pending.decision : null
    const choiceRenderer = castOffer ? undefined : PENDING_KEYWORD_CHOICE_RENDERERS[pending.kind]
    if (castOffer) {
      const seats = galleryContext?.getSeats() ?? []
      const turnState = galleryContext?.getTurnState()
      const getSeatDisplayName = galleryContext?.getSeatDisplayName
      const hasImages = castOffer.options.some((option) => Boolean(option.spellCard?.imageUrl))
      const castTiles: HTMLElement[] = []
      for (const option of castOffer.options) {
        const label = option.free ? `Cast ${option.name} without paying its mana cost` : `Cast ${option.name}`
        const imageUrl = option.spellCard?.imageUrl
        const onCastClick = () => {
          if (isResolvingKeywordChoice) return
          isResolvingKeywordChoice = true
          renderKeywordChoice()
          castFromZone(option.spellCard, 'effect', () => {
            pendingKeywordChoice = null
            isResolvingKeywordChoice = false
            keywordChoiceHideCtrl.clearHidden()
            keywordChoiceDialog.close()
            onStateChange()
          }, () => {
            isResolvingKeywordChoice = false
            renderKeywordChoice()
            onStateChange()
          })
        }
        if (hasImages && imageUrl && option.spellCard) {
          const ownerSeat = seats.find((s) => s.id === option.seatId)
          const ownerLabel = ownerSeat && getSeatDisplayName ? getSeatDisplayName(ownerSeat) : undefined
          const tile = createTargetGalleryTile({
            doc: document,
            card: option.spellCard,
            ownerLabel,
            ariaLabel: label,
            onSelect: onCastClick,
            cardPreview,
            seats,
            turnState,
            getSeatDisplayName,
            zoneLabel: option.zone,
          })
          tile.disabled = isResolvingKeywordChoice
          castTiles.push(tile)
        } else {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'rules-cast-target'
          btn.textContent = label
          btn.disabled = isResolvingKeywordChoice
          btn.addEventListener('click', onCastClick)
          castTiles.push(btn)
        }
      }
      if (hasImages) {
        const grid = document.createElement('div')
        grid.className = 'combat-attacker-gallery'
        grid.setAttribute('role', 'group')
        grid.setAttribute('aria-label', 'Offered spells (hold Ctrl to inspect)')
        grid.append(...castTiles)
        buttons.push(grid)
      } else {
        buttons.push(...castTiles)
      }
      const canDeclineMustCast = typeof castOffer.canDeclineMustCast === 'boolean'
        ? castOffer.canDeclineMustCast
        : castOffer.options.every((option) => !option.free || spellSummaryMayBeUnplayable(option.spellCard.rulesSpell))
      if (!castOffer.mustCast || canDeclineMustCast) {
        addButton(castOffer.mustCast ? 'It can’t be cast' : 'Decline', 'decline')
      }
    } else if (choiceRenderer) {
      buttons.push(...choiceRenderer(
        pending,
        submitKeywordChoice,
        isResolvingKeywordChoice,
        (element, imageUrl, name, inspectCard, zoneLabel) => {
          attachCardViewPreview({
            element,
            cardPreview,
            imageUrl,
            name,
            inspectCard,
            seats: galleryContext?.getSeats,
            turnState: galleryContext?.getTurnState,
            getSeatDisplayName: galleryContext?.getSeatDisplayName,
            zoneLabel,
          })
        },
        galleryContext,
      ))
    } else {
      for (const card of pending.candidateCards ?? []) addButton(card.name, card.id)
    }
    keywordChoiceOptions.replaceChildren(...buttons)
    const hasGallery = Boolean(keywordChoiceOptions.querySelector('.combat-attacker-gallery, .decision-card-grid'))
    keywordChoiceDialog.classList.toggle('is-blocker-gallery', hasGallery)
    cardPreview?.refresh()
  }

  function showDiscoverCard(card: InspectableCard): void {
    if (discoverEyebrow) discoverEyebrow.textContent = 'DECISION'
    discoverForm.hidden = true
    discoverResult.hidden = false
    const safeUrl = sanitizeCardImageUrl(card.imageUrl)
    discoverCardImage.src = safeUrl
    discoverCardImage.alt = card.name
    discoverCardName.textContent = card.name
    const owner = ownedSeat()
    const ownerName = owner && galleryContext?.getSeatDisplayName
      ? galleryContext.getSeatDisplayName(owner)
      : owner?.playerName
    discoverCardType.textContent = [ownerName, card.type_line, 'Exile'].filter(Boolean).join(' · ')
    discoverChoices.hidden = false
    discoverChoiceButtons.forEach((button) => { button.disabled = isResolvingDiscover })
    discoverCloseButton.disabled = true
    discoverCloseButton.hidden = true
    cardPreview?.clearWithin(discoverResult)
    attachCardViewPreview({
      element: discoverResult,
      cardPreview,
      imageUrl: safeUrl,
      name: card.name,
      inspectCard: card,
      seats: galleryContext?.getSeats,
      turnState: galleryContext?.getTurnState,
      getSeatDisplayName: galleryContext?.getSeatDisplayName,
      zoneLabel: 'Exile',
    })
  }

  function castFromDiscoverModal(
    card: SeatSnapshot['handCards'][number],
    zone: 'madness' | 'cascade' | 'discover',
    clearPending: () => void,
  ): void {
    isResolvingDiscover = true
    discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = true })
    castFromZone(card, zone, () => {
      clearPending()
      isResolvingDiscover = false
      discoverDialog.close()
      onStateChange()
    }, () => {
      isResolvingDiscover = false
      discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = false })
      onStateChange()
    })
  }

  function syncFromSeat(seat: SeatSnapshot | undefined): boolean {
    if (seat?.pendingDiscover?.card.id !== pendingDiscover?.card.id) {
      pendingDiscover = seat?.pendingDiscover ?? null
      discoverHideCtrl.clearHidden()
    }
    if (seat?.pendingCascade?.card.id !== pendingCascade?.card.id) {
      pendingCascade = seat?.pendingCascade ?? null
      discoverHideCtrl.clearHidden()
    }
    if (seat?.pendingMadness?.card.id !== pendingMadness?.card.id) {
      pendingMadness = seat?.pendingMadness ?? null
      discoverHideCtrl.clearHidden()
    }
    const nextKeywordChoice = seat?.pendingRulesChoice ?? null
    const nextProcedureId = (nextKeywordChoice as (typeof nextKeywordChoice & { procedureId?: string }) | null)?.procedureId
    const prevProcedureId = (pendingKeywordChoice as (typeof pendingKeywordChoice & { procedureId?: string }) | null)?.procedureId
    if (nextKeywordChoice?.stackObjectId !== pendingKeywordChoice?.stackObjectId
      || nextProcedureId !== prevProcedureId
      || nextKeywordChoice?.kind !== pendingKeywordChoice?.kind
      || nextKeywordChoice?.sourceCardId !== pendingKeywordChoice?.sourceCardId) {
      keywordChoiceStatus.textContent = ''
      keywordChoiceHideCtrl.clearHidden()
    }
    pendingKeywordChoice = nextKeywordChoice
    return Boolean(pendingDiscover || pendingCascade || pendingMadness || pendingKeywordChoice)
  }

  function reset(): void {
    pendingDiscover = null
    pendingCascade = null
    pendingMadness = null
    pendingKeywordChoice = null
    isResolvingKeywordChoice = false
    keywordChoiceHideCtrl.clearHidden()
    keywordChoiceDialog.classList.remove('is-blocker-gallery', 'unified-search-dialog')
    if (keywordChoiceDialog.open) keywordChoiceDialog.close()
    isResolvingDiscover = false
    discoverHideCtrl.clearHidden()
    if (discoverDialog.open) discoverDialog.close()
  }

  function closeDiscoverDialog(): void {
    discoverHideCtrl.clearHidden()
    if (discoverDialog.open) discoverDialog.close()
  }

  function renderDialogs(): void {
    if (pendingKeywordChoice) {
      if (discoverDialog.open) discoverDialog.close()
      onOpenKeywordChoice()
      renderKeywordChoice()
      if (!keywordChoiceDialog.open && !keywordChoiceHideCtrl.isTemporarilyHidden()) {
        keywordChoiceHideCtrl.supersedeOthers()
        keywordChoiceDialog.showModal()
      }
    } else {
      keywordChoiceHideCtrl.clearHidden()
      keywordChoiceDialog.classList.remove('is-blocker-gallery')
      if (keywordChoiceDialog.open) {
        keywordChoiceDialog.close()
      }
    }

    if (pendingMadness && !isResolvingDiscover) {
      discoverTitle.textContent = 'Madness'
      showDiscoverCard(pendingMadness.card)
      discoverChoiceButtons[0].textContent = 'Cast with Madness'
      discoverChoiceButtons[1].textContent = 'Put into graveyard'
      discoverCastNote.textContent = 'Madness lets you cast this card from exile for its alternate cost. If you decline, it goes to your graveyard.'
      discoverStatus.textContent = 'Choose whether to cast the discarded card.'
      if (!discoverDialog.open && !discoverHideCtrl.isTemporarilyHidden()) {
        discoverHideCtrl.supersedeOthers()
        discoverDialog.showModal()
      }
    } else if (pendingDiscover || pendingCascade) {
      const isCascade = Boolean(pendingCascade)
      const isRipple = pendingCascade?.keywordRipple === true
      const pending = pendingCascade ?? pendingDiscover!
      discoverTitle.textContent = isRipple ? 'Ripple' : isCascade ? 'Cascade' : 'Discover'
      showDiscoverCard(pending.card)
      discoverChoiceButtons[0].disabled = isResolvingDiscover
        || Boolean(pendingDiscover && !pending.card.rulesSpell)
      discoverChoiceButtons[0].textContent = pendingCascade?.keywordCascade ? 'Cast for free' : 'Cast'
      discoverChoiceButtons[1].textContent = isCascade ? 'Put on bottom' : 'Put into hand'
      discoverCastNote.textContent = pendingCascade?.keywordCascade
        ? 'Cast the card without paying its mana cost. Choose targets and any optional additional costs.'
        : pendingDiscover
          ? pending.card.rulesSpell
            ? 'Cast the card without paying its mana cost, or put it into your hand. Choose targets and any optional additional costs.'
            : 'This card has no supported spell definition, so it can only be put into your hand.'
          : 'Casting is simplified: the card enters the battlefield without resolving spell effects.'
      discoverStatus.textContent = isRipple
        ? `Ripple found a card with the same name among the top ${pending.exiledCount} cards.`
        : isCascade
          ? `Found below X=${pending.manaValue}. ${pending.exiledCount} ${pending.exiledCount === 1 ? 'card was' : 'cards were'} exiled.`
          : `Found at X=${pending.manaValue}. ${pending.exiledCount} ${pending.exiledCount === 1 ? 'card was' : 'cards were'} exiled; the other cards are on the bottom of your library.`
      if (!discoverDialog.open && !discoverHideCtrl.isTemporarilyHidden()) {
        discoverHideCtrl.supersedeOthers()
        discoverDialog.showModal()
      }
    } else {
      if (discoverEyebrow) discoverEyebrow.textContent = 'DECISION'
      discoverTitle.textContent = requestedAction === 'cascade' ? 'Cascade' : 'Discover'
      discoverForm.hidden = false
      discoverResult.hidden = true
      discoverChoices.hidden = true
      discoverCloseButton.disabled = false
      discoverCloseButton.hidden = false
    }
  }

  function startLibraryAction(action: 'discover' | 'cascade', seatId: number): void {
    if (!socket.connected || ownedSeat()?.id !== seatId) return
    requestedAction = action
    discoverForm.reset()
    discoverTitle.textContent = action === 'cascade' ? 'Cascade' : 'Discover'
    discoverSubmitButton.textContent = action === 'cascade' ? 'Cascade' : 'Discover'
    discoverCastNote.textContent = 'Casting is simplified: the card enters the battlefield without resolving spell effects.'
    discoverChoiceButtons[1].textContent = 'Put into hand'
    discoverStatus.textContent = action === 'cascade'
      ? 'Exile from the top until a nonland card with mana value less than X is found.'
      : 'Exile from the top until a nonland card with mana value X or less is found.'
    discoverResult.hidden = true
    discoverChoices.hidden = true
    discoverForm.hidden = false
    discoverHideCtrl.clearHidden()
    discoverHideCtrl.supersedeOthers()
    if (!discoverDialog.open) discoverDialog.showModal()
    discoverManaValue.focus()
  }

  discoverCloseButton.addEventListener('click', () => {
    discoverHideCtrl.clearHidden()
    cardPreview?.clearWithin(discoverResult)
    discoverDialog.close()
  })
  discoverDialog.addEventListener('close', () => {
    if (discoverHideCtrl.isTemporarilyHidden()) return
    cardPreview?.clearWithin(discoverResult)
  })
  keywordChoiceDialog.addEventListener('cancel', (event) => {
    if (pendingKeywordChoice) event.preventDefault()
  })
  discoverDialog.addEventListener('cancel', (event) => {
    if (pendingDiscover || pendingCascade || pendingMadness) event.preventDefault()
  })

  discoverForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const manaValue = Number(discoverManaValue.value)
    if (!Number.isSafeInteger(manaValue) || manaValue < 0 || manaValue > 1000 || !ownedSeat() || pendingDiscover || pendingCascade) return

    discoverSubmitButton.disabled = true
    discoverStatus.textContent = `${requestedAction === 'cascade' ? 'Cascading' : 'Discovering'} with X=${manaValue}...`
    socket.timeout(5000).emit(requestedAction, { manaValue }, (error: Error | null, response: ServerResponse) => {
      discoverSubmitButton.disabled = false
      if (error) {
        discoverStatus.textContent = 'The table server did not respond.'
        return
      }
      if (!response.ok) {
        discoverStatus.textContent = response.error ?? 'Unable to Discover.'
        return
      }
      if (!response.found) {
        discoverStatus.textContent = requestedAction === 'cascade'
          ? `No card with mana value less than X was found. ${response.exiledCount ?? 0} cards were put on the bottom of your library in random order.`
          : `No eligible card was found. ${response.exiledCount ?? 0} cards were put on the bottom of your library in random order.`
        return
      }
      pendingDiscover = requestedAction === 'discover' ? response.pendingDiscover ?? null : null
      pendingCascade = requestedAction === 'cascade' ? response.pendingCascade ?? null : null
      onStateChange()
    })
  })

  discoverChoiceButtons.forEach((button) => button.addEventListener('click', () => {
    if (pendingMadness) {
      if (button.dataset.discoverChoice === 'cast') {
        castFromDiscoverModal(pendingMadness.card, 'madness', () => { pendingMadness = null })
        return
      }
      isResolvingDiscover = true
      discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = true })
      discoverStatus.textContent = 'Putting the discarded card into your graveyard...'
      socket.timeout(5000).emit('resolve-madness', 'graveyard', (error: Error | null, response: ServerResponse) => {
        if (error || !response.ok) {
          isResolvingDiscover = false
          discoverStatus.textContent = error ? 'The table server did not respond.' : response.error ?? 'Unable to resolve Madness.'
          discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = false })
          return
        }
        pendingMadness = null
        isResolvingDiscover = false
        discoverDialog.close()
        onStateChange()
      })
      return
    }
    const isCascade = Boolean(pendingCascade)
    const pending = pendingCascade ?? pendingDiscover
    if (!pending || isResolvingDiscover) return
    const buttonChoice = button.dataset.discoverChoice
    if (buttonChoice !== 'cast' && buttonChoice !== 'hand') return
    if (pendingCascade?.keywordCascade && buttonChoice === 'cast') {
      castFromDiscoverModal(pendingCascade.card, 'cascade', () => { pendingCascade = null })
      return
    }
    if (pendingDiscover && buttonChoice === 'cast') {
      castFromDiscoverModal(pendingDiscover.card, 'discover', () => { pendingDiscover = null })
      return
    }
    const choice = isCascade ? buttonChoice === 'cast' ? 'cast' : 'bottom' : buttonChoice
    const eventName = isCascade ? 'resolve-cascade' : 'resolve-discover'
    isResolvingDiscover = true
    discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = true })
    discoverStatus.textContent = choice === 'cast'
      ? `Casting the ${isCascade ? 'cascaded' : 'discovered'} card...`
      : isCascade ? 'Putting all exiled cards on the bottom of your library...' : 'Putting the discovered card into your hand...'
    socket.timeout(5000).emit(eventName, choice, (error: Error | null, response: ServerResponse) => {
      if (error || !response.ok) {
        isResolvingDiscover = false
        discoverStatus.textContent = error ? 'The table server did not respond.' : response.error ?? 'Unable to resolve Discover.'
        discoverChoiceButtons.forEach((choiceButton) => { choiceButton.disabled = false })
        return
      }
      pendingDiscover = null
      pendingCascade = null
      isResolvingDiscover = false
      discoverDialog.close()
      setDeckStatus(
        'success',
        choice === 'hand'
          ? 'Discover complete. The card was put into your hand.'
          : isCascade && choice === 'bottom'
            ? 'Cascade complete. The exiled cards were put on the bottom in random order.'
            : isCascade
              ? 'Cascade complete. The card entered the battlefield; the other exiled cards went to the bottom in random order.'
              : `${isCascade ? 'Cascade' : 'Discover'} complete. The card entered the battlefield without resolving spell effects.`,
      )
      onStateChange()
    })
  }))

  return {
    syncFromSeat,
    reset,
    closeDiscoverDialog,
    renderDialogs,
    startDiscover: (seatId: number) => startLibraryAction('discover', seatId),
    startCascade: (seatId: number) => startLibraryAction('cascade', seatId),
  }
}
