// Land play, land entry choices, and land mana activation controller.
// Extracted from table-controller.ts with all native window.prompt/confirm calls replaced by PromptDialog.

import {
  manaColors,
  type BattlefieldCard,
  type LandManaAbilityOption,
  type ManaColor,
  type ManaSpellRestriction,
  type SeatSnapshot,
  type ServerResponse,
  type TurnState,
} from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import { attachDialogHideControl, type DialogGalleryContext } from '../ui/decision-dialog-chrome.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import { createTargetGalleryTile } from '../ui/target-gallery.ts'
import {
  ALL_MANA_COLORS,
  MANA_COLOR_LABELS,
  formatManaCostEntries,
} from '../../shared/mana-cost.ts'
import {
  getLandManaAbilityChoices as getSharedLandManaAbilityChoices,
  hasCardSubtype,
  isLandManaOptionAvailable as isSharedLandManaOptionAvailable,
} from '../../shared/auto-tap.ts'

import {
  createLandEntryDialog,
  type LandSourceZone,
  type PlayLandChoices,
} from './land-entry-dialog.ts'

export { hasCardSubtype, type LandSourceZone, type PlayLandChoices }

export const LAND_MANA_COLORS: { id: ManaColor; label: string }[] = ALL_MANA_COLORS.map((id) => ({
  id,
  label: MANA_COLOR_LABELS[id],
}))

function getNextLandPosition(seat: SeatSnapshot): { x: number; y: number } {
  const candidates = [14, 32, 50, 68, 86].flatMap((x) =>
    [18, 50, 82].map((y) => ({ x, y })))
  return candidates.find(({ x, y }) => seat.battlefieldCards.every((card) =>
    Math.abs(card.x - x) >= 15 || Math.abs(card.y - y) >= 28)) ?? { x: 14, y: 18 }
}

export function getLandManaAbilityChoices(
  card: Pick<BattlefieldCard, 'landManaAbilityOptions' | 'landManaOptions' | 'basicLandManaColor'> | undefined,
): LandManaAbilityOption[] {
  return getSharedLandManaAbilityChoices<LandManaAbilityOption>(card)
}

function getManaBundleLabel(colors: ManaColor[]): string {
  return colors
    .map((color) => LAND_MANA_COLORS.find((entry) => entry.id === color)?.label ?? color)
    .join(' and ')
}

export function getLandManaAbilityLabel(optionData: LandManaAbilityOption): string {
  const manaCostOptions = optionData.manaCostAlternatives
    ?? (optionData.manaCost ? [optionData.manaCost] : [])
  const costs = [
    manaCostOptions.length > 0
      ? `Pay ${manaCostOptions.map(formatManaCostEntries).join(' or ')}`
      : '',
    optionData.lifeCost ? `pay ${optionData.lifeCost} life` : '',
    optionData.energyCost ? `pay ${optionData.energyCost} energy` : '',
    optionData.tapCreatureForMana ? 'tap an untapped creature you control' : '',
    optionData.sacrificeCreatureForMana ? 'sacrifice a creature you control' : '',
    optionData.sacrificeSubtypeForMana
      ? `sacrifice a ${optionData.sacrificeSubtypeForMana}`
      : '',
    optionData.exileGraveyardCardCount
      ? `exile ${optionData.exileGraveyardCardCount} cards from your graveyard`
      : '',
  ].filter(Boolean)
  const requirements = optionData.requiresSubtypes?.length
    ? ` — only if you control ${optionData.requiresSubtypes.join(' or ')}`
    : ''
  const landCountRequirement = optionData.requiresLandCount
    ? ` — only if you control ${optionData.requiresLandCount} or more lands`
    : ''
  const perLandSubtype = optionData.perLandSubtype
    ? ` per ${optionData.perLandSubtype}`
    : ''
  const scalingText = optionData.scaling?.kind === 'cardType'
    ? ` for each ${optionData.scaling.cardType} you control`
    : ''
  const activationConditionText = optionData.activationCondition?.type === 'chargeCountersAtLeast'
    ? ` (${optionData.activationCondition.minimum}+ charge counters)`
    : ''
  const damage = optionData.damage
    ? ` (this land deals ${optionData.damage} damage to you)`
    : ''
  const colorSource = optionData.anyColorFromOpponentLand
    ? ' (a color an opponent land could produce)'
    : optionData.anyColorAmongLegendaryCreatureCardsInGraveyard
      ? ' (a color among legendary creature cards in your graveyard)'
      : optionData.anyColorAmongExiledCards
        ? ' (a color among cards exiled with this land)'
        : optionData.anyColorAmongControlledGates
          ? ' (a color a Gate you control could produce)'
          : optionData.anyTypeAmongControlledGates
            ? ' (a mana type a Gate you control could produce)'
            : ''
  const restrictionText = optionData.spellRestriction
    ? ` (spend only on ${(() => {
      const restriction = optionData.spellRestriction
      const chosenTypeRestriction =
        /^(creature-spell-type-uncounterable|creature-spell-type|creature-type|chosen-type):(.+)$/
          .exec(restriction)
      const chosenColorRestriction =
        /^monocolored-chosen-color:(white|blue|black|red|green)$/.exec(restriction)
      if (chosenColorRestriction) {
        return `monocolored spells of the chosen ${chosenColorRestriction[1]} color`
      }
      if (chosenTypeRestriction) {
        const [, kind, creatureType] = chosenTypeRestriction
        return kind === 'creature-spell-type-uncounterable'
          ? `creature spells of type ${creatureType} (that spell can't be countered)`
          : kind === 'creature-spell-type'
            ? `creature spells of type ${creatureType}`
            : kind === 'creature-type'
              ? `creature spells of type ${creatureType} or abilities of ${creatureType} creatures`
              : `spells of type ${creatureType} or abilities of sources of type ${creatureType}`
      }
      return ({
        'instant-or-sorcery': 'instant or sorcery spells',
        'second-spell': 'your second spell each turn',
        kicked: 'kicked spells',
        'dragon-spell-or-ability': 'Dragon spells or Dragon abilities',
        'dragon-or-omen': 'Dragon or Omen spells',
        creature: 'creature spells',
        multicolored: 'multicolored spells',
        artifact: 'artifact spells',
        legendary: 'legendary spells',
        'knight-or-equipment': 'Knight or Equipment spells',
        'assassin-or-freerunning': 'Assassin or Freerunning spells, or Assassin abilities',
        devoid: 'spells with devoid',
        'colorless-eldrazi': 'colorless Eldrazi spells or abilities',
        'time-lord-or-alien': 'Time Lord or Alien spells or abilities',
        colorless: 'colorless spells',
        'phyrexian-creature': 'Phyrexian creature spells',
        'lesson-or-shrine': 'Lesson or Shrine spells',
        planeswalker: 'planeswalker spells',
        'land-source': 'activated abilities of land sources',
        'ninja-or-turtle': 'Ninja or Turtle spells',
      } as Partial<Record<ManaSpellRestriction, string>>)[restriction] ?? restriction
    })()})`
    : ''
  const choiceAmount = optionData.amount ?? 1
  const choiceLabel = optionData.manaChoice === 'controlledPermanentColor'
    ? `choose a color of a permanent you control and add ${choiceAmount} mana`
    : optionData.manaChoice === 'basicLandColor'
      ? `choose a color a basic land you control could produce and add ${choiceAmount} mana`
      : ['color', 'colors', 'commanderColor'].includes(optionData.manaChoice ?? '')
        ? optionData.scaling?.kind === 'devotion'
          ? 'choose a color and add mana equal to your devotion'
          : optionData.scaling?.kind === 'monocoloredPermanents'
            ? 'choose a color and add mana for each monocolored permanent of that color'
            : `choose a color and add ${choiceAmount} mana`
        : optionData.manaChoice === 'creatureType'
          ? 'choose a creature type and add any-color mana for each matching creature'
          : optionData.manaChoice === 'colorPair'
            ? 'choose two different colors and add mana of each'
            : optionData.manaChoice === 'colorBundle'
              ? 'choose a color for each mana produced'
              : ''
  const manaLabel = choiceLabel
    || `tap for ${getManaBundleLabel(optionData.colors)}${perLandSubtype}${scalingText}`
  const rawLabel = `${costs.length ? `${costs.join(' and ')}, ` : ''}${manaLabel}${damage}${requirements}${landCountRequirement}${colorSource}${restrictionText}${activationConditionText}${optionData.requiresEmptyManaPool ? ' (only if your mana pool is empty)' : ''}${optionData.rhysticPayment ? ` (any player may pay {${optionData.rhysticPayment}} to stop the mana)` : ''}`
  return rawLabel.length > 0 ? `${rawLabel[0].toUpperCase()}${rawLabel.slice(1)}` : rawLabel
}

type LandControllerDeps = {
  doc: Document
  socket: TableSocket
  promptDialog: PromptDialog
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  ownedSeat: () => SeatSnapshot | undefined
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  onCastSpellFace: (card: SeatSnapshot['handCards'][number]) => void
  galleryContext?: DialogGalleryContext
}

type LandController = {
  playLand: (cardId: string, choices?: PlayLandChoices, sourceZone?: LandSourceZone) => void
  activateLandMana: (cardId: string, manaOptionIndex: number, tappedCreatureCardId?: string, sacrificeCardId?: string) => void
  requestLandManaChoice: (cardId: string, options: LandManaAbilityOption[]) => void
  isLandManaOptionAvailable: (cardId: string, optionData: LandManaAbilityOption) => boolean
  getLandManaAbilityChoices: typeof getLandManaAbilityChoices
  getLandManaAbilityLabel: typeof getLandManaAbilityLabel
  getManaBundleLabel: typeof getManaBundleLabel
  getNextLandPosition: typeof getNextLandPosition
}

export function createLandController(deps: LandControllerDeps): LandController {
  const {
    doc,
    socket,
    promptDialog,
    getSeats,
    getTurnState,
    ownedSeat,
    showTableNotice,
    onCastSpellFace,
    galleryContext,
  } = deps

  const landManaChoiceDialog = doc.querySelector<HTMLDialogElement>('#land-mana-choice-dialog')!
  const landManaChoiceTitle = doc.querySelector<HTMLElement>('#land-mana-choice-title')
  const landManaChoiceSelect = doc.querySelector<HTMLSelectElement>('#land-mana-choice-select')!
  const landManaCreatureLabel = doc.querySelector<HTMLLabelElement>('#land-mana-creature-label')!
  const landManaCreatureSelect = doc.querySelector<HTMLSelectElement>('#land-mana-creature-select')!
  const landManaCreatureGallery = doc.createElement('div')
  landManaCreatureGallery.className = 'combat-attacker-gallery'
  landManaCreatureGallery.hidden = true
  landManaCreatureSelect.parentElement?.insertBefore(landManaCreatureGallery, landManaCreatureSelect)
  const landManaChoiceForm = doc.querySelector<HTMLFormElement>('#land-mana-choice-form')!
  const landManaChoiceStatus = doc.querySelector<HTMLOutputElement>('#land-mana-choice-status')!
  const landManaChoiceCloseButton = doc.querySelector<HTMLButtonElement>('#land-mana-choice-close')!
  const landManaChoiceCancelButton = doc.querySelector<HTMLButtonElement>('#land-mana-choice-cancel')!
  const landManaHideCtrl = attachDialogHideControl(
    doc,
    landManaChoiceDialog,
    () => landManaChoiceTitle?.textContent ?? 'Choose mana output',
    { cardPreview: galleryContext?.cardPreview },
  )
  landManaChoiceCloseButton.parentElement?.insertBefore(landManaHideCtrl.hideButton, landManaChoiceCloseButton)
  let pendingLandManaChoice: { cardId: string } | null = null

  const landEntryDialog = createLandEntryDialog({
    doc,
    promptDialog,
    isConnected: () => socket.connected,
    showTableNotice,
    onCastSpellFace,
    onPlayLand: playLand,
    galleryContext,
  })

  function isLandManaOptionAvailable(cardId: string, optionData: LandManaAbilityOption): boolean {
    return isSharedLandManaOptionAvailable(getSeats(), cardId, optionData)
  }

  async function playLandAsync(
    cardId: string,
    choices: PlayLandChoices = {},
    sourceZone: LandSourceZone = 'hand',
  ): Promise<void> {
    const tableSeats = getSeats()
    const turnState = getTurnState()
    const seat = ownedSeat()
    if (!socket.connected || !seat) {
      showTableNotice('Connect and take a seat before playing a land.')
      return
    }
    const card = sourceZone === 'libraryTop'
      ? seat.libraryTopCard
      : sourceZone === 'sideboard'
        ? (seat.sideboardCards ?? []).find((item) => item.id === cardId)
        : sourceZone === 'landImpulse'
          ? tableSeats.flatMap((owner) => owner.exileCards).find((item) => item.id === cardId)
          : sourceZone === 'ubaMask'
            ? seat.exileCards.find((item) => item.id === cardId)
            : sourceZone === 'tabletDiscovery'
              || sourceZone === 'mayhem'
              || sourceZone === 'graveyard'
              ? seat.graveyardCards.find((item) => item.id === cardId)
              : seat.handCards.find((item) => item.id === cardId)

    const resolvedChoices = await landEntryDialog.resolveLandEntryChoices({
      cardId,
      card,
      choices,
      sourceZone,
      seat,
      tableSeats,
      turnState,
    })
    if (resolvedChoices === null) return

    socket.timeout(5000).emit('play-land', {
      cardId,
      ...(sourceZone !== 'hand' ? { sourceZone } : {}),
      ...resolvedChoices,
      ...getNextLandPosition(seat),
    }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to play that land.')
      else showTableNotice(`${response.cardName ?? 'Land'} played.`, 'success')
    })
  }

  function playLand(
    cardId: string,
    choices: PlayLandChoices = {},
    sourceZone: LandSourceZone = 'hand',
  ): void {
    void playLandAsync(cardId, choices, sourceZone)
  }

  async function pickManaColorSequence(
    title: string,
    count: number,
    available: { id: Exclude<ManaColor, 'colorless'>; label: string }[],
  ): Promise<Exclude<ManaColor, 'colorless'>[] | null> {
    const picked: Exclude<ManaColor, 'colorless'>[] = []
    for (let i = 0; i < count; i += 1) {
      const idx = await promptDialog.chooseOne(
        title,
        count === 1 ? 'Choose a mana color:' : `Choose mana color ${i + 1} of ${count}:`,
        available.map((entry) => entry.label),
        { eyebrow: 'DECISION' },
      )
      if (idx === null) return null
      picked.push(available[idx].id)
    }
    return picked
  }

  async function activateLandManaAsync(
    cardId: string,
    manaOptionIndex: number,
    tappedCreatureCardId?: string,
    sacrificeCardId?: string,
  ): Promise<void> {
    const tableSeats = getSeats()
    const land = tableSeats.flatMap((seat) => seat.battlefieldCards).find((card) => card.id === cardId)
    const option = land?.landManaAbilityOptions?.[manaOptionIndex]
    const landName = land?.name ?? 'Land'
    let manaColor: Exclude<ManaColor, 'colorless'> | undefined
    let chosenManaColors: Exclude<ManaColor, 'colorless'>[] | undefined
    let creatureType: string | undefined

    if (option?.manaChoice === 'controlledPermanentColor' || option?.manaChoice === 'color') {
      const available = option.colors
        .map((color) => LAND_MANA_COLORS.find((entry) => entry.id === color))
        .filter((entry): entry is typeof LAND_MANA_COLORS[number] => Boolean(entry))
      const idx = await promptDialog.chooseOne(
        landName,
        option.manaChoice === 'controlledPermanentColor'
          ? 'Choose a color of a permanent you control:'
          : 'Choose a mana color:',
        available.map((entry) => entry.label),
        { eyebrow: 'DECISION' },
      )
      if (idx === null) return
      manaColor = available[idx]?.id as Exclude<ManaColor, 'colorless'> | undefined
      if (!manaColor) {
        showTableNotice('Choose one of the listed mana colors.')
        return
      }
    } else if (option?.manaChoice === 'creatureType') {
      const entered = await promptDialog.promptText(
        landName,
        'Choose a creature type.',
        { label: 'Creature type', placeholder: 'e.g. Elf', eyebrow: 'DECISION' },
      )
      if (entered === null || !entered.trim()) return
      creatureType = entered.trim()
      const controller = tableSeats.find((seat) =>
        seat.battlefieldCards.some((card) => card.id === cardId))
      const normalizedType = creatureType.toLocaleLowerCase('en')
      const count = controller?.battlefieldCards.filter((creature) => {
        if (creature.isFlipped || !/\bCreature\b/i.test(creature.type_line.split('//')[0])) return false
        if (creature.keywords?.some((keyword) => keyword.toLocaleLowerCase('en') === 'changeling')) return true
        const subtypes = creature.type_line.split(/\s+[—-]\s+/, 2)[1] ?? ''
        return subtypes.split(/\s+/).some((subtype) =>
          subtype.toLocaleLowerCase('en') === normalizedType)
      }).length ?? 0
      if (count > 0) {
        const available = manaColors.map((entry) => ({ id: entry.id, label: entry.label }))
        const seq = await pickManaColorSequence(landName, count, available)
        if (seq === null) return
        chosenManaColors = seq
      } else {
        chosenManaColors = []
      }
    }

    let manaAmount: number | undefined
    let graveyardCardIds: string[] | undefined
    if (option?.exileGraveyardCardCount !== undefined) {
      const graveyardCards = tableSeats.find((seat) =>
        seat.battlefieldCards.some((card) => card.id === cardId))
        ?.graveyardCards?.filter((card) => card.isToken !== true) ?? []
      const count = option.exileGraveyardCardCount
      const indexes = await promptDialog.chooseMany(
        landName,
        `Choose ${count} card${count === 1 ? '' : 's'} from your graveyard to exile:`,
        graveyardCards.map((card) => card.name),
        {
          min: count,
          max: count,
          eyebrow: 'DECISION',
          optionCardIds: graveyardCards.map((card) => card.id),
        },
      )
      if (indexes === null) return
      graveyardCardIds = indexes.map((index) => graveyardCards[index].id)
    }
    if (option?.amountX) {
      const value = await promptDialog.promptNumber(
        landName,
        'Choose a whole-number value for X (0–999).',
        { min: 0, max: 999, initial: 1, label: 'X', eyebrow: 'DECISION' },
      )
      if (value === null) return
      manaAmount = value
    }
    if (option?.manaChoice === 'colorBundle') {
      if (manaAmount === undefined) {
        showTableNotice('Choose a whole-number value for X before selecting mana colors.')
        return
      }
      const available = option.colors
        .filter((color): color is Exclude<ManaColor, 'colorless'> => color !== 'colorless')
        .map((id) => ({
          id,
          label: LAND_MANA_COLORS.find((entry) => entry.id === id)?.label ?? id,
        }))
      const seq = await pickManaColorSequence(landName, manaAmount, available)
      if (seq === null) return
      chosenManaColors = seq
    }

    // PB1A: an Aura or static that adds mana of a chosen color as this permanent is tapped for mana.
    let triggeredManaColors: Exclude<ManaColor, 'colorless'>[] | undefined
    for (const choice of land?.triggeredManaColorChoices ?? []) {
      const allowed = choice.colors
        .filter((color): color is Exclude<ManaColor, 'colorless'> => color !== 'colorless')
        .map((id) => ({
          id,
          label: LAND_MANA_COLORS.find((entry) => entry.id === id)?.label ?? id,
        }))
      const picks = await pickManaColorSequence(`${landName} (additional mana)`, choice.amount, allowed)
      if (picks === null) return
      triggeredManaColors = [...(triggeredManaColors ?? []), ...picks]
    }

    socket.timeout(5000).emit('tap-land-for-mana', {
      cardId,
      manaOptionIndex,
      ...(triggeredManaColors ? { triggeredManaColors } : {}),
      ...(manaColor ? { manaColor } : {}),
      ...(chosenManaColors ? { manaColors: chosenManaColors } : {}),
      ...(creatureType ? { creatureType } : {}),
      ...(manaAmount !== undefined ? { manaAmount } : {}),
      ...(tappedCreatureCardId ? { tappedCreatureCardId } : {}),
      ...(sacrificeCardId ? { sacrificeCardId } : {}),
      ...(graveyardCardIds ? { graveyardCardIds } : {}),
    }, (error: Error | null, response: ServerResponse) => {
      if (error) showTableNotice('The table server did not respond.')
      else if (!response.ok) showTableNotice(response.error ?? 'Unable to activate that land.')
      else if (response.pendingReplacementOrder) {
        showTableNotice(`Choose how to apply the replacement effects for ${response.cardName ?? 'the land'}.`, 'success')
      } else {
        const colors = response.manaColors ?? (response.manaColor ? [response.manaColor] : [])
        const colorLabel = colors.length > 0 ? getManaBundleLabel(colors) : 'mana'
        const costs = [
          response.lifePaid ? `paid ${response.lifePaid} life` : '',
          response.lifeGained ? `gained ${response.lifeGained} life` : '',
          response.damageAmount ? `took ${response.damageAmount} damage` : '',
          response.tappedCreatureName ? `tapped ${response.tappedCreatureName}` : '',
        ].filter(Boolean)
        showTableNotice(`${response.cardName ?? 'Land'} added ${colorLabel} mana${costs.length ? `; ${costs.join(' and ')}` : ''}.`, 'success')
      }
    })
  }

  function activateLandMana(
    cardId: string,
    manaOptionIndex: number,
    tappedCreatureCardId?: string,
    sacrificeCardId?: string,
  ): void {
    void activateLandManaAsync(cardId, manaOptionIndex, tappedCreatureCardId, sacrificeCardId)
  }

  function updateLandManaCreatureChoice(): void {
    const tableSeats = getSeats()
    const pending = pendingLandManaChoice
    const option = pending
      ? tableSeats.flatMap((seat) => seat.battlefieldCards)
        .find((card) => card.id === pending.cardId)
        ?.landManaAbilityOptions?.[Number(landManaChoiceSelect.value)]
      : undefined
    const requiresCreatureTap = option?.tapCreatureForMana === true
    const requiresSacrifice = option?.sacrificeCreatureForMana === true
      || Boolean(option?.sacrificeSubtypeForMana)
    const requiresCreature = requiresCreatureTap || requiresSacrifice
    landManaCreatureLabel.hidden = !requiresCreature
    landManaCreatureSelect.hidden = !requiresCreature
    landManaCreatureSelect.required = requiresCreature
    landManaCreatureLabel.textContent = option?.sacrificeSubtypeForMana
      ? `Choose a ${option.sacrificeSubtypeForMana} to sacrifice`
      : requiresSacrifice
        ? 'Choose a creature to sacrifice'
        : 'Choose an untapped creature to tap'
    landManaCreatureSelect.replaceChildren()
    galleryContext?.cardPreview?.clearWithin(landManaCreatureGallery)
    landManaCreatureGallery.replaceChildren()
    landManaCreatureGallery.hidden = true
    if (!requiresCreature || !pending) {
      landManaChoiceDialog.classList.remove('is-blocker-gallery')
      return
    }
    const sourceSeat = tableSeats.find((seat) =>
      seat.battlefieldCards.some((card) => card.id === pending.cardId))
    const creatures = sourceSeat?.battlefieldCards.filter((card) =>
      !card.isFlipped
      && (!requiresCreatureTap || (card.id !== pending.cardId && (card.rotation ?? 0) === 0))
      && (option?.sacrificeSubtypeForMana
        ? hasCardSubtype(card, option.sacrificeSubtypeForMana)
        : !requiresCreatureTap && !option?.sacrificeCreatureForMana
          || /\bCreature\b/i.test(card.type_line))) ?? []
    const placeholder = doc.createElement('option')
    placeholder.value = ''
    placeholder.textContent = creatures.length > 0
      ? 'Choose a permanent'
      : 'No eligible permanent is available'
    placeholder.disabled = true
    placeholder.selected = true
    landManaCreatureSelect.append(placeholder)
    for (const creature of creatures) {
      const optionElement = doc.createElement('option')
      optionElement.value = creature.id
      optionElement.textContent = creature.name
      landManaCreatureSelect.append(optionElement)
    }
    if (galleryContext && creatures.length > 0 && sourceSeat) {
      const turnState = getTurnState()
      const ownerLabel = galleryContext.getSeatDisplayName(sourceSeat)
      const tiles = creatures.map((creature, idx) => createTargetGalleryTile({
        doc,
        card: creature,
        ownerLabel,
        ariaLabel: creature.name,
        selected: idx === 0,
        onSelect: () => {
          landManaCreatureSelect.value = creature.id
          landManaCreatureGallery.querySelectorAll<HTMLElement>('.target-gallery-card').forEach((el) => {
            const selected = el.dataset.targetCardId === creature.id
            el.classList.toggle('is-selected', selected)
            if (selected) el.setAttribute('aria-selected', 'true')
            else el.removeAttribute('aria-selected')
          })
        },
        onDoubleSelect: () => {
          landManaCreatureSelect.value = creature.id
          landManaChoiceForm.requestSubmit()
        },
        cardPreview: galleryContext.cardPreview,
        seats: tableSeats,
        turnState,
        getSeatDisplayName: galleryContext.getSeatDisplayName,
        zoneLabel: 'battlefield',
      }))
      landManaCreatureGallery.replaceChildren(...tiles)
      landManaCreatureGallery.hidden = false
      landManaCreatureSelect.hidden = true
      landManaChoiceDialog.classList.add('is-blocker-gallery')
      galleryContext.cardPreview?.refresh?.()
    } else {
      landManaChoiceDialog.classList.remove('is-blocker-gallery')
    }
  }

  function requestLandManaChoice(cardId: string, options: LandManaAbilityOption[]): void {
    const [singleOption] = options
    if (!singleOption) return
    if (options.length === 1 && !singleOption.tapCreatureForMana
      && !singleOption.sacrificeCreatureForMana && !singleOption.sacrificeSubtypeForMana
      && singleOption.exileGraveyardCardCount === undefined) {
      activateLandMana(cardId, 0)
      return
    }
    pendingLandManaChoice = { cardId }
    landManaChoiceStatus.textContent = ''
    const optionElements = options.map((optionData, index) => {
      const option = doc.createElement('option')
      option.value = String(index)
      option.textContent = getLandManaAbilityLabel(optionData)
      option.disabled = !isLandManaOptionAvailable(cardId, optionData)
      return option
    })
    landManaChoiceSelect.replaceChildren(...optionElements)
    const firstEnabledOption = optionElements.find((option) => !option.disabled)
    if (firstEnabledOption) {
      firstEnabledOption.selected = true
      landManaChoiceSelect.value = firstEnabledOption.value
    }
    updateLandManaCreatureChoice()
    landManaHideCtrl.clearHidden()
    landManaHideCtrl.supersedeOthers()
    if (!landManaChoiceDialog.open) landManaChoiceDialog.showModal()
  }

  const closeLandManaDialog = (): void => {
    landManaHideCtrl.clearHidden()
    landManaChoiceDialog.close()
  }
  landManaChoiceCloseButton.addEventListener('click', closeLandManaDialog)
  landManaChoiceCancelButton.addEventListener('click', closeLandManaDialog)
  landManaChoiceSelect.addEventListener('change', updateLandManaCreatureChoice)
  landManaChoiceDialog.addEventListener('close', () => {
    if (landManaHideCtrl.isTemporarilyHidden()) return
    landManaHideCtrl.clearHidden()
    galleryContext?.cardPreview?.clearWithin(landManaCreatureGallery)
    landManaCreatureGallery.replaceChildren()
    landManaCreatureGallery.hidden = true
    landManaChoiceDialog.classList.remove('is-blocker-gallery')
    pendingLandManaChoice = null
    landManaCreatureLabel.hidden = true
    landManaCreatureSelect.hidden = true
    landManaCreatureSelect.required = false
    landManaCreatureSelect.replaceChildren()
    landManaChoiceStatus.textContent = ''
  })
  landManaChoiceForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const pending = pendingLandManaChoice
    const manaOptionIndex = Number(landManaChoiceSelect.value)
    if (!pending || !Number.isSafeInteger(manaOptionIndex) || manaOptionIndex < 0 || !socket.connected) return
    const land = getSeats().flatMap((seat) => seat.battlefieldCards)
      .find((card) => card.id === pending.cardId)
    const option = land?.landManaAbilityOptions?.[manaOptionIndex]
    const tappedCreatureCardId = option?.tapCreatureForMana
      ? landManaCreatureSelect.value
      : undefined
    const sacrificeCardId = option?.sacrificeCreatureForMana
      || option?.sacrificeSubtypeForMana
      ? landManaCreatureSelect.value
      : undefined
    if ((option?.tapCreatureForMana || option?.sacrificeCreatureForMana
      || option?.sacrificeSubtypeForMana) && !landManaCreatureSelect.value) {
      landManaChoiceStatus.textContent = 'Choose an eligible permanent to pay the cost.'
      return
    }
    closeLandManaDialog()
    activateLandMana(pending.cardId, manaOptionIndex, tappedCreatureCardId, sacrificeCardId)
  })

  return {
    playLand,
    activateLandMana,
    requestLandManaChoice,
    isLandManaOptionAvailable,
    getLandManaAbilityChoices,
    getLandManaAbilityLabel,
    getManaBundleLabel,
    getNextLandPosition,
  }
}
