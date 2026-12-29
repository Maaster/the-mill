// Spell cast dialog face/door/split resolution, title formatting, target submission validation,
// and target button rendering. Extracted from spell-cast-controller.ts.

import type { SeatSnapshot, TurnState } from '../models.ts'
import { resolveGalleryTargetEntry } from '../ui/decision-dialog-chrome.ts'
import {
  createPlayerTargetGalleryTile,
  createTargetGalleryTile,
  type TargetGalleryPreview,
} from '../ui/target-gallery.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import { manaCostText } from '../../shared/mana-cost.ts'
import { parseRoomManaCost } from './action-declaration-pipeline.ts'
import {
  MODAL_BACK_FACE_CLIENT_ZONES,
  type CastDialogShell,
  type DynamicCastControls,
  type SpellCastOptions,
  type SpellCastTargets,
  type SpellSourceZone,
  type SpellTargetChoice,
} from './spell-cast-types.ts'

const formatManaCost = manaCostText

function manaValueFromCostText(manaCost: string | undefined): number {
  let total = 0
  for (const [, symbol] of String(manaCost ?? '').matchAll(/\{([^}]+)\}/g)) {
    if (!symbol) continue
    if (/^\d+$/.test(symbol)) total += Number(symbol)
    else if (symbol === 'X' || symbol === 'Y' || symbol === 'Z') continue
    else if (/^2\//.test(symbol)) total += 2
    else total += 1
  }
  return total
}

function colorsFromManaCostText(manaCost: string | undefined): string[] {
  const found = new Set<string>()
  for (const [, symbol] of String(manaCost ?? '').matchAll(/\{([^}]+)\}/g)) {
    if (!symbol) continue
    for (const letter of ['W', 'U', 'B', 'R', 'G']) {
      if (symbol.includes(letter)) found.add(letter)
    }
  }
  return [...found]
}

export function projectCardFaceCharacteristics(
  card: SeatSnapshot['handCards'][number],
  faceIndex: number,
  rulesSpellOverride?: SeatSnapshot['handCards'][number]['rulesSpell'],
): SeatSnapshot['handCards'][number] {
  const face = card.card_faces?.[faceIndex]
  if (!face) {
    return rulesSpellOverride !== undefined ? { ...card, rulesSpell: rulesSpellOverride } : card
  }
  const hasDevoid = (face.keywords ?? []).some((kw) => kw.toLocaleLowerCase('en') === 'devoid')
    || /\bdevoid\b/i.test(face.oracle_text ?? '')
  const faceColors = hasDevoid
    ? []
    : Array.isArray(face.colors) && face.colors.length > 0
      ? [...face.colors]
      : colorsFromManaCostText(face.mana_cost)
  const faceManaCost = face.mana_cost ?? card.mana_cost
  const faceCmc = typeof face.cmc === 'number'
    ? face.cmc
    : face.mana_cost !== undefined
      ? manaValueFromCostText(face.mana_cost)
      : card.cmc
  return {
    ...card,
    name: face.name ?? card.name,
    type_line: face.type_line ?? card.type_line,
    oracle_text: face.oracle_text ?? card.oracle_text,
    mana_cost: faceManaCost,
    cmc: faceCmc,
    colors: faceColors,
    ...(Array.isArray(face.keywords) ? { keywords: [...face.keywords] } : {}),
    ...(rulesSpellOverride !== undefined ? { rulesSpell: rulesSpellOverride } : {}),
  }
}

export function projectBestowedSpellCard(
  card: SeatSnapshot['handCards'][number],
): SeatSnapshot['handCards'][number] {
  const supertypes = (card.type_line ?? '')
    .split(/\s+[—-]\s+/, 1)[0]!
    .split(/\s+/)
    .filter((word) => word === 'Legendary' || word === 'Snow')
  return {
    ...card,
    type_line: [...supertypes, 'Enchantment — Aura'].join(' '),
  }
}

export type ResolvedSpellFace = {
  card: SeatSnapshot['handCards'][number]
  roomDoorIndex?: number
  adventureFaceIndex?: number
  splitFaceIndex?: number
  modalBackFace?: boolean
}

export async function resolveSpellFaceSelection(
  initialCard: SeatSnapshot['handCards'][number],
  sourceZone: SpellSourceZone,
  promptDialog: PromptDialog,
  showTableNotice: (message: string, state?: 'error' | 'success') => void,
): Promise<ResolvedSpellFace | null> {
  let card = initialCard
  let roomDoorIndex: number | undefined
  let adventureFaceIndex: number | undefined
  let modalBackFace: boolean | undefined

  const escapeOptions = sourceZone === 'escape' ? card.rulesSpell?.escapeOptions ?? [] : []
  if (escapeOptions.length > 1 && card.rulesSpell) {
    const idx = await promptDialog.chooseOne(
      card.name,
      `Choose an escape cost for ${card.name}:`,
      escapeOptions.map((option) => `${formatManaCost(option.manaCost)} and exile ${option.exileCount} other cards`),
      { eyebrow: 'DECISION' },
    )
    if (idx === null) return null
    const chosen = escapeOptions[idx]
    if (!chosen) return null
    card = { ...card, rulesSpell: { ...card.rulesSpell, escapeCost: chosen.manaCost, escapeExileCount: chosen.exileCount } }
  }

  const roomFaces = card.card_faces?.length === 2
    && card.card_faces.every((face) => /\bRoom\b/i.test(face.type_line ?? ''))
    ? card.card_faces
    : null
  if (roomFaces) {
    const picked = await promptDialog.chooseOne(
      card.name,
      'Choose a Room door to cast:',
      roomFaces.map((face) => `${face.name} (${face.mana_cost})`),
      { eyebrow: 'DECISION' },
    )
    if (picked === null) return null
    roomDoorIndex = picked
    const manaCost = parseRoomManaCost(roomFaces[roomDoorIndex].mana_cost)
    if (!manaCost || !card.rulesSpell) {
      showTableNotice('The selected Room door has an unsupported mana cost.')
      return null
    }
    card = {
      ...projectCardFaceCharacteristics(card, roomDoorIndex),
      rulesSpell: {
        ...card.rulesSpell,
        hybridManaSymbols: manaCost.hybridManaSymbols,
      },
    }
  }

  let splitFaceIndex: number | undefined
  const splitFaces = card.rulesSpell?.splitFaces
  const aftermathHalf = splitFaces?.findIndex((face) => face.aftermathCost !== undefined) ?? -1
  if (splitFaces?.length === 2 && aftermathHalf >= 0) {
    splitFaceIndex = sourceZone === 'aftermath' ? aftermathHalf : 1 - aftermathHalf
    card = projectCardFaceCharacteristics(card, splitFaceIndex, splitFaces[splitFaceIndex])
  } else if (splitFaces?.length === 2) {
    const castCard = card
    const picked = await promptDialog.chooseOne(
      castCard.name,
      `Choose a half of ${castCard.name} to cast:`,
      splitFaces.map((face, index) => `${face.name}${castCard.card_faces?.[index]?.mana_cost ? ` — ${castCard.card_faces[index].mana_cost}` : ''}`),
      { eyebrow: 'DECISION' },
    )
    if (picked === null) return null
    splitFaceIndex = picked
    card = projectCardFaceCharacteristics(card, picked, splitFaces[picked])
  }

  const adventureFaces = card.card_faces?.map((face, index) => ({ face, index }))
    .filter(({ face }) => /\b(?:Adventure|Omen)\b/i.test(face.type_line ?? '')
      && /\b(?:Instant|Sorcery)\b/i.test((face.type_line ?? '').split('—', 1)[0])) ?? []
  const vengeanceBackFace = sourceZone === 'aftermath' && card.rulesSpell?.spellFaces?.[1]?.vengeance === true
    ? card.rulesSpell.spellFaces[1] : undefined
  const modalSpellBackFace = !roomFaces && !splitFaces && adventureFaces.length === 0 && !vengeanceBackFace
    && MODAL_BACK_FACE_CLIENT_ZONES.has(sourceZone) && card.rulesSpell?.spellFaces?.[1]?.vengeance !== true
    ? card.rulesSpell?.spellFaces?.[1] : undefined
  const modalPermanentBackFace = !roomFaces && !splitFaces && adventureFaces.length === 0 && !vengeanceBackFace
    && !modalSpellBackFace && MODAL_BACK_FACE_CLIENT_ZONES.has(sourceZone)
    ? card.rulesSpell?.modalBackFace : undefined

  if (card.prepareCopy) {
    adventureFaceIndex = 1
    card = projectCardFaceCharacteristics(card, 1, card.rulesSpell?.spellFaces?.[1] ?? card.rulesSpell)
  } else if (vengeanceBackFace) {
    adventureFaceIndex = 1
    card = {
      ...projectCardFaceCharacteristics(card, 1, vengeanceBackFace),
      mana_cost: vengeanceBackFace.manaCostText ?? card.card_faces?.[1]?.mana_cost,
    }
  } else if (adventureFaces.length > 0 && (sourceZone === 'hand' || sourceZone === 'commander' || sourceZone === 'effect')) {
    const faceLabels = [
      `${card.card_faces?.[0]?.name ?? card.name}${card.card_faces?.[0]?.mana_cost ? ` — ${card.card_faces[0].mana_cost}` : ''}`,
      ...adventureFaces.map(({ face }) => `${face.name} — ${face.mana_cost}`),
    ]
    const picked = await promptDialog.chooseOne(card.name, 'Choose a face to cast:', faceLabels, { eyebrow: 'DECISION' })
    if (picked === null) return null
    if (picked > 0) {
      const chosen = adventureFaces[picked - 1]
      adventureFaceIndex = chosen.index
      card = projectCardFaceCharacteristics(
        card,
        chosen.index,
        card.rulesSpell?.spellFaces?.[chosen.index] ?? {
          ...card.rulesSpell,
          speed: /\bInstant\b/i.test(chosen.face.type_line ?? '') ? 'instant' : 'sorcery',
          targetKind: undefined,
        },
      )
    } else {
      card = projectCardFaceCharacteristics(card, 0)
    }
  } else if (modalSpellBackFace || modalPermanentBackFace) {
    const backSummary = modalSpellBackFace ?? modalPermanentBackFace!
    const backMana = backSummary.manaCostText ?? card.card_faces?.[1]?.mana_cost ?? ''
    const frontLabel = `${card.card_faces?.[0]?.name ?? card.name} — ${card.card_faces?.[0]?.mana_cost ?? card.mana_cost ?? ''}`
    const backLabel = `${backSummary.name} — ${backMana}`
    const picked = await promptDialog.chooseOne(card.name, 'Choose a face to cast:', [frontLabel, backLabel], { eyebrow: 'DECISION' })
    if (picked === null) return null
    if (picked === 1) {
      if (modalSpellBackFace) adventureFaceIndex = 1
      else modalBackFace = true
      card = {
        ...projectCardFaceCharacteristics(card, 1, backSummary),
        mana_cost: backMana,
      }
    } else {
      card = projectCardFaceCharacteristics(card, 0)
    }
  } else if (adventureFaces.length > 0 && card.card_faces?.[0]) {
    card = projectCardFaceCharacteristics(card, 0)
  }

  return { card, roomDoorIndex, adventureFaceIndex, splitFaceIndex, modalBackFace }
}

export function spellCastDialogTitle(cardName: string, sourceZone: SpellSourceZone): string {
  if (sourceZone === 'tabletDiscovery') return `Play ${cardName} from your graveyard with Tablet of Discovery`
  if (sourceZone === 'graveyardPermission') return `Cast ${cardName} from your graveyard`
  if (sourceZone === 'graveyard') return `Cast ${cardName} with Flashback`
  if (sourceZone === 'aftermath') return `Cast ${cardName} with Aftermath`
  if (sourceZone === 'escape') return `Cast ${cardName} with Escape`
  if (sourceZone === 'jumpStart') return `Cast ${cardName} with Jump-start`
  if (sourceZone === 'retrace') return `Cast ${cardName} with Retrace`
  if (sourceZone === 'harmonize') return `Cast ${cardName} with Harmonize`
  if (sourceZone === 'beamMeUp') return `Cast ${cardName} with Beam me up`
  if (sourceZone === 'disturb') return `Cast ${cardName} with Disturb`
  if (sourceZone === 'madness') return `Cast ${cardName} with Madness`
  if (sourceZone === 'cascade' || sourceZone === 'discover') return `Cast ${cardName} for free`
  return `Cast ${cardName}`
}

export function resolveCastTargetsForSubmit(
  shell: CastDialogShell,
  controls: DynamicCastControls,
  sourceZone: SpellSourceZone,
  normalTargetKind: string | undefined,
  targets: SpellCastTargets,
): SpellCastTargets | null {
  if (sourceZone === 'beamMeUp' && !controls.beamMeUpCreature?.value) {
    shell.status.textContent = 'Choose a creature you control to return for Beam me up.'
    return null
  }
  if (controls.bestow?.checked && controls.awaken?.checked) {
    shell.status.textContent = 'Choose only one alternate casting cost.'
    return null
  }
  if (controls.awaken?.checked) {
    if (!controls.awakenLand?.value) {
      shell.status.textContent = 'Choose a land to target with Awaken.'
      return null
    }
    if (controls.awakenLand.dataset.separate !== 'true') return { targetCardId: controls.awakenLand.value }
  }
  if (controls.bestow?.checked && !targets.targetCardId) {
    shell.status.textContent = 'Choose a creature to enchant with Bestow.'
    return null
  }
  if (controls.mutate?.checked && !targets.targetCardId) {
    shell.status.textContent = 'Choose a non-Human creature you control to mutate.'
    return null
  }
  if (controls.mutate?.checked) return targets
  if (!controls.bestow?.checked && !normalTargetKind) return {}
  return targets
}

export function renderSpellCastTargetButtons(opts: {
  shell: CastDialogShell
  controls: DynamicCastControls
  card: SeatSnapshot['handCards'][number]
  sourceZone: SpellSourceZone
  normalTargetKind: string | undefined
  choices: readonly SpellTargetChoice[]
  getDialogCastOptions: () => SpellCastOptions
  castRuleSpell: (cardId: string, targets: SpellCastTargets, options: SpellCastOptions, onComplete?: () => void, onCancel?: () => void) => void
  onComplete?: () => void
  onCancel?: () => void
  seats?: SeatSnapshot[]
  turnState?: TurnState
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  cardPreview?: TargetGalleryPreview
  onBackToDecisions?: () => void
}): void {
  const {
    shell, controls, card, sourceZone, normalTargetKind, choices, getDialogCastOptions,
    castRuleSpell, onComplete, onCancel, seats = [], turnState, getSeatDisplayName, cardPreview,
    onBackToDecisions,
  } = opts
  const hasBestowOption = Boolean(controls.bestow)
  const doc = shell.targets.ownerDocument

  const galleryTiles: HTMLButtonElement[] = []
  const actionButtons: HTMLButtonElement[] = []

  const handleChoiceClick = (targets: SpellCastTargets, mutate?: boolean) => {
    if (mutate && !controls.mutate?.checked) {
      shell.status.textContent = 'Select Mutate before choosing this creature.'
      return
    }
    if (hasBestowOption && !normalTargetKind
      && !controls.bestow?.checked && !controls.awaken?.checked) {
      shell.status.textContent = 'Select Bestow or Awaken before choosing this target.'
      return
    }
    const castTargets = resolveCastTargetsForSubmit(shell, controls, sourceZone, normalTargetKind, controls.overload?.checked ? {} : targets)
    if (!castTargets) return
    castRuleSpell(card.id, castTargets, getDialogCastOptions(), onComplete, onCancel)
  }

  for (const { label, targets, mutate } of choices) {
    const isSingleVisualTarget = !targets.targetCardIds
      && !targets.targetSeatIds
      && !targets.secondTargetCardId
      && !targets.secondTargetSeatId
      && (Boolean(targets.targetCardId) || targets.targetSeatId !== undefined || Boolean(targets.stackObjectId))
    const resolvedEntry = isSingleVisualTarget
      ? resolveGalleryTargetEntry({
        seats,
        turnState,
        cardId: targets.targetCardId,
        seatId: targets.targetSeatId,
        stackObjectId: targets.stackObjectId,
      })
      : undefined
    const ariaLabel = !hasBestowOption || normalTargetKind ? label : `Cast with Bestow targeting ${label}`
    if (resolvedEntry?.kind === 'player') {
      const displayName = getSeatDisplayName
        ? getSeatDisplayName(resolvedEntry.seat)
        : (resolvedEntry.seat.playerName ?? `Player ${resolvedEntry.seat.id}`)
      const tile = createPlayerTargetGalleryTile({
        doc,
        seat: resolvedEntry.seat,
        displayName,
        ariaLabel,
        onSelect: () => handleChoiceClick(targets, mutate),
        cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
      })
      galleryTiles.push(tile)
    } else if (resolvedEntry?.kind === 'card') {
      const ownerLabel = resolvedEntry.ownerSeat && getSeatDisplayName
        ? getSeatDisplayName(resolvedEntry.ownerSeat)
        : undefined
      const tile = createTargetGalleryTile({
        doc,
        card: resolvedEntry.card,
        ownerLabel,
        ariaLabel,
        onSelect: () => handleChoiceClick(targets, mutate),
        cardPreview,
        seats,
        turnState,
        getSeatDisplayName,
        zoneLabel: resolvedEntry.zone,
      })
      galleryTiles.push(tile)
    } else {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'rules-cast-target'
      button.textContent = ariaLabel
      button.addEventListener('click', () => handleChoiceClick(targets, mutate))
      actionButtons.push(button)
    }
  }

  if (!normalTargetKind) {
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'rules-cast-target'
    button.textContent = `Cast ${card.name}${card.rulesSpell?.bestowCost ? ' normally' : ''}`
    button.addEventListener('click', () => {
      const castTargets = resolveCastTargetsForSubmit(shell, controls, sourceZone, normalTargetKind, {})
      if (!castTargets) return
      castRuleSpell(card.id, castTargets, { ...getDialogCastOptions() }, onComplete, onCancel)
    })
    actionButtons.push(button)
  }
  if (card.rulesSpell?.overloadCost) {
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'rules-cast-target'
    button.textContent = `Cast ${card.name} with Overload`
    button.addEventListener('click', () => {
      if (controls.overload) controls.overload.checked = true
      castRuleSpell(card.id, {}, { ...getDialogCastOptions(), overload: true }, onComplete, onCancel)
    })
    actionButtons.push(button)
  }

  if (onBackToDecisions) {
    const backBtn = doc.createElement('button')
    backBtn.type = 'button'
    backBtn.className = 'rules-cast-target'
    backBtn.dataset.testid = 'cast-back-to-decisions'
    backBtn.textContent = '← Back to choices'
    backBtn.addEventListener('click', onBackToDecisions)
    actionButtons.unshift(backBtn)
  }

  const gallery = galleryTiles.length > 0 ? doc.createElement('div') : null
  if (gallery) {
    gallery.className = 'combat-attacker-gallery'
    gallery.setAttribute('role', 'group')
    gallery.setAttribute('aria-label', 'Target cards (hold Ctrl to zoom)')
    gallery.append(...galleryTiles)
  }

  const children: HTMLElement[] = []
  if (gallery) children.push(gallery)
  if (actionButtons.length > 0) {
    if (gallery) {
      const actionRow = doc.createElement('div')
      actionRow.className = 'target-gallery-actions'
      actionRow.append(...actionButtons)
      children.push(actionRow)
    } else {
      children.push(...actionButtons)
    }
  }
  cardPreview?.clearWithin(shell.targets)
  shell.targets.replaceChildren(...children)

  const syncGalleryVisibility = () => {
    const modes = card.rulesSpell?.modes
    let hideCardTargetsForModes = false
    if (controls.modes && modes) {
      const checked = [...controls.modes.querySelectorAll<HTMLInputElement>('input:checked')]
        .map((input) => Number(input.value))
        .filter((idx) => Number.isInteger(idx) && idx >= 0)
      const numbered = [...controls.modes.querySelectorAll<HTMLInputElement>('input[type="number"][data-mode-index]')]
        .filter((input) => Number(input.value) > 0)
        .map((input) => Number(input.dataset.modeIndex))
        .filter((idx) => Number.isInteger(idx) && idx >= 0)
      const selected = [...new Set([...checked, ...numbered])]
      hideCardTargetsForModes = selected.length > 0
        && !controls.bestow?.checked
        && !controls.mutate?.checked
        && selected.every((idx) => !modes[idx]?.targetKind)
    }
    const showGallery = Boolean(gallery) && !hideCardTargetsForModes
    if (gallery) gallery.hidden = !showGallery
    shell.dialog.classList.toggle('is-blocker-gallery', showGallery)
  }

  syncGalleryVisibility()
  if (controls.modes) {
    controls.modes.addEventListener('change', syncGalleryVisibility)
  }
}
