// Land entry choice modal dialog (#land-entry-choice-dialog) and land-entry prompt flow.

import {
  manaColors,
  type ManaColor,
  type SeatSnapshot,
  type TurnState,
  type ZoneCardSnapshot,
} from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import { attachDialogHideControl, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import { createTargetGalleryCheckboxTile, createTargetGalleryTile } from '../ui/target-gallery.ts'
import { hasCardSubtype } from '../../shared/auto-tap.ts'

export { hasCardSubtype }

export type LandSourceZone =
  | 'hand'
  | 'graveyard'
  | 'landImpulse'
  | 'ubaMask'
  | 'tabletDiscovery'
  | 'libraryTop'
  | 'mayhem'
  | 'sideboard'

export type PlayLandChoices = {
  faceIndex?: number
  payLifeForUntapped?: boolean
  enterTappedForRadCounters?: boolean
  revealCardId?: string | null
  beholdControlledSubtype?: boolean
  chosenManaColor?: Exclude<ManaColor, 'colorless'>
  chosenBasicLandType?: string
  chosenCreatureType?: string
  sacrificeLandCardIds?: string[]
  copyLandCardId?: string | null
  beginWithLuckCounter?: boolean
  exileCardId?: string
}

export type LandEntryChoiceKind =
  | 'reveal'
  | 'sacrificeTwo'
  | 'sacrificeSwamp'
  | 'sacrificeForest'
  | 'sacrificeMountain'
  | 'copyLand'
  | 'gemstone'

export type PendingLandEntryChoice = {
  cardId: string
  kind: LandEntryChoiceKind
  sourceZone?: LandSourceZone
  baseChoices?: PlayLandChoices
}

export type LandEntryDialogConfig = {
  cardId: string
  kind: LandEntryChoiceKind
  sourceZone?: LandSourceZone
  baseChoices?: PlayLandChoices
  title: string
  label: string
  submitLabel: string
  declineLabel?: string | null
  status?: string
  multiple?: boolean
  candidates: { id: string; name: string; type_line: string }[]
}

export type LandEntryDialogDeps = {
  doc: Document
  promptDialog: PromptDialog
  isConnected: () => boolean
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  onCastSpellFace: (card: SeatSnapshot['handCards'][number]) => void
  onPlayLand: (cardId: string, choices?: PlayLandChoices, sourceZone?: LandSourceZone) => void
  galleryContext?: DialogGalleryContext
}

export type ResolveLandEntryChoicesInput = {
  cardId: string
  card: ZoneCardSnapshot | null | undefined
  choices: PlayLandChoices
  sourceZone: LandSourceZone
  seat: SeatSnapshot
  tableSeats: SeatSnapshot[]
  turnState: TurnState
}

export type LandEntryDialog = {
  openLandEntryChoiceDialog: (config: LandEntryDialogConfig) => void
  resolveLandEntryChoices: (input: ResolveLandEntryChoicesInput) => Promise<PlayLandChoices | null>
}

export function createLandEntryDialog(deps: LandEntryDialogDeps): LandEntryDialog {
  const {
    doc,
    promptDialog,
    isConnected,
    showTableNotice,
    onCastSpellFace,
    onPlayLand,
    galleryContext,
  } = deps

  const landEntryChoiceDialog = doc.querySelector<HTMLDialogElement>('#land-entry-choice-dialog')!
  const landEntryEyebrow = landEntryChoiceDialog.querySelector<HTMLElement>('.eyebrow')
  if (landEntryEyebrow) landEntryEyebrow.textContent = 'DECISION'
  const landEntryChoiceTitle = doc.querySelector<HTMLHeadingElement>('#land-entry-choice-title')!
  const landEntryChoiceLabel = doc.querySelector<HTMLLabelElement>(
    '#land-entry-choice-label, label[for="land-entry-choice-select"]',
  )
  const landEntryChoiceForm = doc.querySelector<HTMLFormElement>('#land-entry-choice-form')!
  const landEntryChoiceSelect = doc.querySelector<HTMLSelectElement>('#land-entry-choice-select')!
  const landEntryGallery = doc.createElement('div')
  landEntryGallery.className = 'combat-attacker-gallery'
  landEntryGallery.hidden = true
  landEntryChoiceSelect.parentElement?.insertBefore(landEntryGallery, landEntryChoiceSelect)
  const landEntryChoiceStatus = doc.querySelector<HTMLOutputElement>('#land-entry-choice-status')!
  const landEntryChoiceCloseButton = doc.querySelector<HTMLButtonElement>('#land-entry-choice-close')!
  const landEntryHideCtrl = attachDialogHideControl(
    doc,
    landEntryChoiceDialog,
    () => landEntryChoiceTitle.textContent ?? 'Land entry choice',
    { cardPreview: galleryContext?.cardPreview },
  )
  landEntryChoiceCloseButton.parentElement?.insertBefore(landEntryHideCtrl.hideButton, landEntryChoiceCloseButton)
  const landEntryChoiceCancelButton = doc.querySelector<HTMLButtonElement>('#land-entry-choice-cancel')!
  const landEntryChoiceDeclineButton = doc.querySelector<HTMLButtonElement>('#land-entry-choice-decline')!
  const landEntryChoiceSubmitButton = doc.querySelector<HTMLButtonElement>('#land-entry-choice-submit')!
  let pendingLandEntryChoice: PendingLandEntryChoice | null = null

  function openLandEntryChoiceDialog(config: LandEntryDialogConfig): void {
    pendingLandEntryChoice = {
      cardId: config.cardId,
      kind: config.kind,
      sourceZone: config.sourceZone,
      baseChoices: config.baseChoices ? { ...config.baseChoices } : undefined,
    }
    if (landEntryEyebrow) landEntryEyebrow.textContent = 'DECISION'
    landEntryChoiceSelect.multiple = config.multiple === true
    landEntryChoiceTitle.textContent = config.title
    if (landEntryChoiceLabel) landEntryChoiceLabel.textContent = config.label
    landEntryChoiceSubmitButton.textContent = config.submitLabel
    if (config.declineLabel === null) {
      landEntryChoiceDeclineButton.hidden = true
      landEntryChoiceDeclineButton.textContent = 'Decline'
    } else {
      landEntryChoiceDeclineButton.hidden = false
      landEntryChoiceDeclineButton.textContent = config.declineLabel ?? 'Decline'
    }
    landEntryChoiceSelect.replaceChildren(...config.candidates.map((candidate, idx) => {
      const option = doc.createElement('option')
      option.value = candidate.id
      option.textContent = `${candidate.name} — ${candidate.type_line}`
      if (!config.multiple && idx === 0) option.selected = true
      return option
    }))

    galleryContext?.cardPreview?.clearWithin(landEntryGallery)
    const seats = galleryContext?.getSeats() ?? []
    const turnState = galleryContext?.getTurnState()
    const getSeatDisplayName = galleryContext?.getSeatDisplayName
    const resolved = seats.length > 0
      ? config.candidates.map((c) => findCardAcrossSeats(seats, c.id))
      : []
    const hasVisual = resolved.length === config.candidates.length && resolved.length > 0 && resolved.every(Boolean)
    if (hasVisual) {
      const tiles = config.candidates.map((candidate, idx) => {
        const entry = resolved[idx]!
        const ownerLabel = getSeatDisplayName ? getSeatDisplayName(entry.seat) : undefined
        if (config.multiple) {
          const input = doc.createElement('input')
          input.type = 'checkbox'
          input.value = candidate.id
          return createTargetGalleryCheckboxTile({
            doc,
            input,
            card: entry.card,
            ownerLabel,
            ariaLabel: candidate.name,
            onToggle: () => {
              const opt = landEntryChoiceSelect.options[idx]
              if (opt) opt.selected = input.checked
            },
            cardPreview: galleryContext?.cardPreview,
            seats,
            turnState,
            getSeatDisplayName,
            zoneLabel: entry.zone,
          })
        }
        return createTargetGalleryTile({
          doc,
          card: entry.card,
          ownerLabel,
          ariaLabel: candidate.name,
          selected: idx === 0,
          onSelect: () => {
            landEntryChoiceSelect.value = candidate.id
            landEntryGallery.querySelectorAll<HTMLElement>('.target-gallery-card').forEach((el, tileIdx) => {
              el.classList.toggle('is-selected', tileIdx === idx)
              if (tileIdx === idx) el.setAttribute('aria-selected', 'true')
              else el.removeAttribute('aria-selected')
            })
          },
          onDoubleSelect: () => {
            landEntryChoiceSelect.value = candidate.id
            landEntryChoiceForm.requestSubmit()
          },
          cardPreview: galleryContext?.cardPreview,
          seats,
          turnState,
          getSeatDisplayName,
          zoneLabel: entry.zone,
        })
      })
      landEntryGallery.replaceChildren(...tiles)
      landEntryGallery.hidden = false
      landEntryChoiceSelect.hidden = true
      landEntryChoiceDialog.classList.add('is-blocker-gallery')
    } else {
      landEntryGallery.replaceChildren()
      landEntryGallery.hidden = true
      landEntryChoiceSelect.hidden = false
      landEntryChoiceDialog.classList.remove('is-blocker-gallery')
    }

    landEntryChoiceStatus.textContent = config.status ?? ''
    landEntryHideCtrl.clearHidden()
    landEntryHideCtrl.supersedeOthers()
    if (!landEntryChoiceDialog.open) landEntryChoiceDialog.showModal()
  }

  async function resolveLandEntryChoices(
    input: ResolveLandEntryChoicesInput,
  ): Promise<PlayLandChoices | null> {
    const { cardId, card, sourceZone, seat, tableSeats, turnState } = input
    let choices = input.choices

    if (card?.landFaceIndex === 1 && choices.faceIndex === undefined) {
      const landFaceName = card.card_faces?.[1]?.name ?? card.name
      if (card.rulesSpell) {
        const cancelLabel = sourceZone === 'hand' ? `Cast ${card.name}` : 'Leave in exile'
        const playAsLand = await promptDialog.confirm(
          card.name,
          `Play ${landFaceName} as a land?`,
          { confirmLabel: `Play ${landFaceName} (land)`, cancelLabel, eyebrow: 'DECISION', card, zoneLabel: sourceZone },
        )
        if (!playAsLand) {
          if (sourceZone === 'hand') onCastSpellFace(card)
          return null
        }
      }
      choices = { ...choices, faceIndex: 1 }
    }
    if (card?.landEntryChoice?.kind === 'payLifeOrTapped'
      && choices.payLifeForUntapped === undefined) {
      const { payLife } = card.landEntryChoice
      const canPay = seat.lifeTotal >= payLife
      const options = canPay
        ? [`Pay ${payLife} life (enter untapped)`, 'Enter tapped']
        : ['Enter tapped']
      const picked = await promptDialog.chooseOne(
        card.name,
        `Pay ${payLife} life to have ${card.name} enter untapped?`,
        options,
        { eyebrow: 'DECISION' },
      )
      if (picked === null) return null
      choices = { ...choices, payLifeForUntapped: canPay && picked === 0 }
    }
    if (card?.landEntryChoice?.kind === 'mayEnterTappedForRadCounters'
      && choices.enterTappedForRadCounters === undefined) {
      const picked = await promptDialog.chooseOne(
        card.name,
        `Have ${card.name} enter tapped to get ${card.landEntryChoice.amount} rad counters?`,
        ['Enter tapped (+rad)', 'Enter untapped'],
        { eyebrow: 'DECISION' },
      )
      if (picked === null) return null
      choices = { ...choices, enterTappedForRadCounters: picked === 0 }
    }
    if (card?.landEntryChoice?.kind === 'revealOrTapped'
      && choices.revealCardId === undefined) {
      const revealSubtypes = card.landEntryChoice.subtypes
      const controlSubtype = card.landEntryChoice.controlSubtype
      const satisfiesControlCondition = controlSubtype
        ? seat.battlefieldCards.some((permanent) =>
          hasCardSubtype(permanent, controlSubtype))
        : false
      if (card.landEntryChoice.optionalBehold === true && satisfiesControlCondition) {
        const behold = await promptDialog.confirm(
          card.name,
          `Behold a ${controlSubtype} you control to have ${card.name} enter untapped?`,
          { confirmLabel: `Behold ${controlSubtype}`, cancelLabel: 'Enter tapped', eyebrow: 'DECISION', card, zoneLabel: sourceZone },
        )
        choices = {
          ...choices,
          revealCardId: null,
          beholdControlledSubtype: behold,
        }
      } else {
        const candidates = satisfiesControlCondition
          ? []
          : seat.handCards.filter((handCard) => handCard.id !== card.id
            && revealSubtypes.some((subtype) =>
              hasCardSubtype(handCard, subtype)))
        if (candidates.length > 0) {
          openLandEntryChoiceDialog({
            cardId,
            kind: 'reveal',
            sourceZone,
            baseChoices: choices,
            title: `Reveal for ${card.name}?`,
            label: 'Reveal one matching card from your hand',
            submitLabel: 'Reveal and enter untapped',
            declineLabel: 'Decline and enter tapped',
            status: '',
            candidates,
          })
          return null
        }
        choices = { ...choices, revealCardId: null }
      }
    }
    if ((card?.landEntryChoice?.kind === 'chooseColor'
      || card?.landEntryChoice?.kind === 'revealOrTapped'
        && card.landEntryChoice.chooseColor === true)
      && choices.chosenManaColor === undefined) {
      const excludedColor = card.landEntryChoice.excludedColor
      const availableColors = manaColors.filter((color) => color.id !== excludedColor)
      const picked = await promptDialog.chooseOne(
        card.name,
        'Choose a color:',
        availableColors.map((color) => color.label),
        { eyebrow: 'DECISION' },
      )
      if (picked === null) return null
      const color = availableColors[picked]
      if (!color) return null
      choices = { ...choices, chosenManaColor: color.id }
    }
    if ((card?.landEntryChoice?.kind === 'chooseBasicLandType'
      || card?.landEntryChoice?.kind === 'chooseBasicLandTypePayLife')
      && choices.chosenBasicLandType === undefined) {
      const landTypes = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']
      const picked = await promptDialog.chooseOne(
        card.name,
        'Choose a basic land type:',
        landTypes,
        { eyebrow: 'DECISION' },
      )
      if (picked === null) return null
      const landType = landTypes[picked]
      if (!landType) return null
      choices = { ...choices, chosenBasicLandType: landType }
    }
    if (card?.landEntryChoice?.kind === 'chooseBasicLandTypePayLife'
      && choices.payLifeForUntapped === undefined) {
      const { payLife } = card.landEntryChoice
      const pay = seat.lifeTotal >= payLife && await promptDialog.confirm(
        card.name,
        `Pay ${payLife} life to have ${card.name} enter untapped?`,
        { confirmLabel: `Pay ${payLife} life`, cancelLabel: 'Enter tapped', eyebrow: 'DECISION', card, zoneLabel: sourceZone },
      )
      choices = { ...choices, payLifeForUntapped: pay }
    }
    if (card?.landEntryChoice?.kind === 'chooseCreatureType'
      && choices.chosenCreatureType === undefined) {
      const creatureTypes = card.landEntryChoice.options
      let creatureType: string | undefined
      if (creatureTypes) {
        const picked = await promptDialog.chooseOne(
          card.name,
          'Choose a creature type:',
          creatureTypes,
          { eyebrow: 'DECISION' },
        )
        if (picked === null) return null
        creatureType = creatureTypes[picked]
      } else {
        // Use the live searchable creature-type picker (same endpoint as Roaming Throne / decision-renderers).
        let catalogTypes: string[] = []
        try {
          const response = await fetch('/api/cards/creature-types', { headers: { Accept: 'application/json' } })
          if (response.ok) {
            const payload = await response.json() as { types?: string[] }
            if (Array.isArray(payload.types)) catalogTypes = payload.types
          }
        } catch {
          catalogTypes = []
        }
        if (catalogTypes.length > 0) {
          const picked = await promptDialog.chooseOne(
            card.name,
            'Choose a creature type:',
            catalogTypes,
            { eyebrow: 'DECISION' },
          )
          if (picked === null) return null
          creatureType = catalogTypes[picked]
        } else {
          const entered = await promptDialog.promptText(
            card.name,
            'Choose a creature type:',
            { label: 'Creature type', placeholder: 'e.g. Elf', eyebrow: 'DECISION' },
          )
          if (entered === null) return null
          creatureType = entered.trim().replace(/\s+/g, ' ')
        }
      }
      if (!creatureType || !/^[A-Za-z][A-Za-z'’ -]{0,39}$/.test(creatureType)) {
        showTableNotice('Choose a valid creature type.')
        return null
      }
      choices = { ...choices, chosenCreatureType: creatureType }
    }
    if (card?.landEntryChoice?.kind === 'sacrificeTwoLands'
      && choices.sacrificeLandCardIds === undefined) {
      const candidates = seat.battlefieldCards.filter((permanent) =>
        /\bLand\b/i.test(permanent.type_line) && permanent.isFlipped !== true
        && (permanent.rotation ?? 0) === 0)
      if (candidates.length >= 2) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'sacrificeTwo',
          sourceZone,
          baseChoices: choices,
          title: `Sacrifice two lands for ${card.name}?`,
          label: 'Choose two untapped lands to sacrifice',
          submitLabel: 'Sacrifice two lands',
          declineLabel: 'Decline (put into graveyard)',
          status: 'Select exactly two untapped lands.',
          multiple: true,
          candidates,
        })
        return null
      }
      choices = { ...choices, sacrificeLandCardIds: [] }
    }
    if (card?.landEntryChoice?.kind === 'sacrificeSwamp'
      && choices.sacrificeLandCardIds === undefined) {
      const candidates = seat.battlefieldCards.filter((permanent) =>
        permanent.isFlipped !== true && hasCardSubtype(permanent, 'Swamp'))
      if (candidates.length > 0) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'sacrificeSwamp',
          sourceZone,
          baseChoices: choices,
          title: `Sacrifice a Swamp for ${card.name}?`,
          label: 'Choose a Swamp to sacrifice',
          submitLabel: 'Sacrifice Swamp',
          declineLabel: 'Decline (put into graveyard)',
          status: 'Choose a Swamp to sacrifice, or decline and put the land into your graveyard.',
          candidates,
        })
        return null
      }
      choices = { ...choices, sacrificeLandCardIds: [] }
    }
    if (card?.landEntryChoice?.kind === 'sacrificeForest'
      && choices.sacrificeLandCardIds === undefined) {
      const candidates = seat.battlefieldCards.filter((permanent) =>
        permanent.isFlipped !== true && hasCardSubtype(permanent, 'Forest'))
      if (candidates.length > 0) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'sacrificeForest',
          sourceZone,
          baseChoices: choices,
          title: `Sacrifice a Forest for ${card.name}?`,
          label: 'Choose a Forest to sacrifice',
          submitLabel: 'Sacrifice Forest',
          declineLabel: 'Decline (put into graveyard)',
          status: 'Choose a Forest to sacrifice, or decline and put the land into your graveyard.',
          candidates,
        })
        return null
      }
      choices = { ...choices, sacrificeLandCardIds: [] }
    }
    if (card?.landEntryChoice?.kind === 'sacrificeMountain'
      && choices.sacrificeLandCardIds === undefined) {
      const candidates = seat.battlefieldCards.filter((permanent) =>
        permanent.isFlipped !== true && (permanent.rotation ?? 0) === 0
        && hasCardSubtype(permanent, 'Mountain'))
      if (candidates.length > 0) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'sacrificeMountain',
          sourceZone,
          baseChoices: choices,
          title: `Sacrifice an untapped Mountain for ${card.name}?`,
          label: 'Choose an untapped Mountain to sacrifice',
          submitLabel: 'Sacrifice Mountain',
          declineLabel: 'Decline (put into graveyard)',
          status: 'Choose an untapped Mountain to sacrifice, or decline and put the land into your graveyard.',
          candidates,
        })
        return null
      }
      choices = { ...choices, sacrificeLandCardIds: [] }
    }
    if (card?.landEntryChoice?.kind === 'copyLandFromGraveyard'
      && choices.copyLandCardId === undefined) {
      const candidates = tableSeats.flatMap((item) => item.graveyardCards)
        .filter((graveyardCard) => /\bLand\b/i.test(graveyardCard.type_line))
      if (candidates.length > 0) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'copyLand',
          sourceZone,
          baseChoices: choices,
          title: `Copy a land with ${card.name}?`,
          label: 'Choose a land card in a graveyard to copy',
          submitLabel: 'Copy chosen land',
          declineLabel: 'Decline (enter normally)',
          status: 'Choose a land card in a graveyard. It enters tapped as a copy, with Cave added.',
          candidates,
        })
        return null
      }
      choices = { ...choices, copyLandCardId: null }
    }
    if (card?.landEntryChoice?.kind === 'copyLandFromBattlefield'
      && choices.copyLandCardId === undefined) {
      const candidates = tableSeats.flatMap((item) => item.battlefieldCards)
        .filter((permanent) => permanent.isFlipped !== true
          && /\bLand\b/i.test(permanent.type_line))
      if (candidates.length > 0) {
        openLandEntryChoiceDialog({
          cardId,
          kind: 'copyLand',
          sourceZone,
          baseChoices: choices,
          title: `Copy a land with ${card.name}?`,
          label: 'Choose a land on the battlefield to copy',
          submitLabel: 'Copy chosen land',
          declineLabel: 'Decline (enter untapped)',
          status: 'Choose a land on the battlefield. The copy enters tapped; declining leaves Vesuva untapped.',
          candidates,
        })
        return null
      }
      choices = { ...choices, copyLandCardId: null }
    }
    if (sourceZone === 'hand'
      && card?.landEntryChoice?.kind === 'gemstoneCavernsOpeningHand'
      && choices.beginWithLuckCounter === undefined
      && turnState.gemstoneCavernsOpeningWindowOpen === true
      && turnState.turnNumber === 1
      && turnState.activeSeatId !== seat.id) {
      const candidates = seat.handCards.filter((handCard) => handCard.id !== card.id)
      if (candidates.length === 0) {
        showTableNotice('Exile another card from your hand to begin with Gemstone Caverns.')
        return null
      }
      openLandEntryChoiceDialog({
        cardId,
        kind: 'gemstone',
        sourceZone,
        baseChoices: choices,
        title: 'Begin with Gemstone Caverns?',
        label: 'Choose a card from your hand to exile',
        submitLabel: 'Exile card and begin',
        declineLabel: null,
        status: 'Choose a card to exile. Gemstone Caverns will enter with a luck counter.',
        candidates,
      })
      return null
    }
    return choices
  }

  landEntryChoiceCloseButton.addEventListener('click', () => {
    landEntryHideCtrl.clearHidden()
    landEntryChoiceDialog.close()
  })
  landEntryChoiceCancelButton.addEventListener('click', () => {
    landEntryHideCtrl.clearHidden()
    landEntryChoiceDialog.close()
  })
  landEntryChoiceDialog.addEventListener('close', () => {
    if (landEntryHideCtrl.isTemporarilyHidden()) return
    landEntryHideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(landEntryGallery)
    landEntryGallery.replaceChildren()
    landEntryGallery.hidden = true
    landEntryChoiceSelect.hidden = false
    landEntryChoiceDialog.classList.remove('is-blocker-gallery')
    pendingLandEntryChoice = null
    landEntryChoiceSelect.multiple = false
    landEntryChoiceSelect.replaceChildren()
    landEntryChoiceStatus.textContent = ''
    if (landEntryChoiceLabel) landEntryChoiceLabel.textContent = 'Choose an option'
    landEntryChoiceDeclineButton.hidden = false
    landEntryChoiceDeclineButton.textContent = 'Decline'
    landEntryChoiceSubmitButton.textContent = 'Confirm'
  })
  landEntryChoiceForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const pending = pendingLandEntryChoice
    if (!pending || !isConnected()) return
    const base = pending.baseChoices ?? {}
    if (pending.kind === 'gemstone') {
      const exileCardId = landEntryChoiceSelect.value
      if (!exileCardId) return
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, beginWithLuckCounter: true, exileCardId }, pending.sourceZone)
      return
    }
    if (pending.kind === 'sacrificeTwo') {
      const sacrificeLandCardIds = [...landEntryChoiceSelect.selectedOptions]
        .map((option) => option.value)
      if (sacrificeLandCardIds.length !== 2) {
        landEntryChoiceStatus.textContent = 'Select exactly two untapped lands.'
        return
      }
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, sacrificeLandCardIds }, pending.sourceZone)
      return
    }
    if (pending.kind === 'sacrificeSwamp') {
      const sacrificeCardId = landEntryChoiceSelect.value
      if (!sacrificeCardId) {
        landEntryChoiceStatus.textContent = 'Choose a Swamp to sacrifice.'
        return
      }
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, sacrificeLandCardIds: [sacrificeCardId] }, pending.sourceZone)
      return
    }
    if (pending.kind === 'sacrificeForest') {
      const sacrificeCardId = landEntryChoiceSelect.value
      if (!sacrificeCardId) {
        landEntryChoiceStatus.textContent = 'Choose a Forest to sacrifice.'
        return
      }
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, sacrificeLandCardIds: [sacrificeCardId] }, pending.sourceZone)
      return
    }
    if (pending.kind === 'sacrificeMountain') {
      const sacrificeCardId = landEntryChoiceSelect.value
      if (!sacrificeCardId) {
        landEntryChoiceStatus.textContent = 'Choose an untapped Mountain to sacrifice.'
        return
      }
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, sacrificeLandCardIds: [sacrificeCardId] }, pending.sourceZone)
      return
    }
    if (pending.kind === 'copyLand') {
      const copyLandCardId = landEntryChoiceSelect.value
      if (!copyLandCardId) return
      landEntryChoiceDialog.close()
      onPlayLand(pending.cardId, { ...base, copyLandCardId }, pending.sourceZone)
      return
    }
    const revealCardId = landEntryChoiceSelect.value
    if (!revealCardId) return
    landEntryChoiceDialog.close()
    onPlayLand(pending.cardId, { ...base, revealCardId }, pending.sourceZone)
  })
  landEntryChoiceDeclineButton.addEventListener('click', () => {
    const pending = pendingLandEntryChoice
    if (!pending || !isConnected()) return
    const base = pending.baseChoices ?? {}
    landEntryChoiceDialog.close()
    if (pending.kind === 'gemstone') return
    if (pending.kind === 'sacrificeTwo' || pending.kind === 'sacrificeSwamp'
      || pending.kind === 'sacrificeForest' || pending.kind === 'sacrificeMountain') {
      onPlayLand(pending.cardId, { ...base, sacrificeLandCardIds: [] }, pending.sourceZone)
    } else if (pending.kind === 'copyLand') {
      onPlayLand(pending.cardId, { ...base, copyLandCardId: null }, pending.sourceZone)
    } else {
      onPlayLand(pending.cardId, { ...base, revealCardId: null }, pending.sourceZone)
    }
  })

  return {
    openLandEntryChoiceDialog,
    resolveLandEntryChoices,
  }
}
