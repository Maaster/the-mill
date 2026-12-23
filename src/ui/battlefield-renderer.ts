import type { BattlefieldCard, CardContextMenuOptions, SeatSnapshot } from '../models.ts'
import type { TableSocket } from '../services/socket.ts'
import type { TableStore } from '../state/table-store.ts'
import { getSeatDisplayName } from '../state/table-store.ts'
import { buildCardInspectData } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { createCardPreview } from './card-preview.ts'
import { BATTLEFIELD_CARD_HEIGHT, BATTLEFIELD_CARD_WIDTH } from '../domain/card-placement.ts'
import { getDungeonRooms, isDungeonCard } from '../../shared/dungeon-rooms.ts'
import { getClassLevelLabel } from '../../shared/class-level.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type BattlefieldRendererDeps = {
  socket: TableSocket
  store: TableStore
  cardPreview: CardPreview
  setCardDragImage: (event: DragEvent, element: HTMLElement) => void
  openCardContextMenu: (
    event: MouseEvent,
    trigger: HTMLElement,
    cardId?: string,
    options?: CardContextMenuOptions,
  ) => void
  openDungeonRoomDialog: (seat: SeatSnapshot, card: BattlefieldCard) => void
  adjustCardCounters: (cardId: string, delta: 1 | -1) => void
  adjustCardNumberCounter: (cardId: string, delta: 1 | -1) => void
  adjustCardPowerToughness: (cardId: string, stat: 'power' | 'toughness', delta: 1 | -1) => void
}

export function formatModifiedStat(base: string, modifier: number): string {
  if (modifier === 0) return base
  const numericBase = Number(base)
  if (base.trim() !== '' && Number.isFinite(numericBase)) return String(numericBase + modifier)
  return `${base}${modifier > 0 ? '+' : ''}${modifier}`
}

export function getStartingLoyaltyCounter(
  card: Pick<BattlefieldCard, 'type_line' | 'loyalty'>,
): number | undefined {
  if (!/\bPlaneswalker\b/i.test(card.type_line) || typeof card.loyalty !== 'string' || !/^\d+$/.test(card.loyalty)) {
    return undefined
  }
  const loyalty = Number(card.loyalty)
  return Number.isSafeInteger(loyalty) ? loyalty : undefined
}

export function createBattlefieldRenderer(deps: BattlefieldRendererDeps) {
  const {
    socket,
    store,
    cardPreview,
    setCardDragImage,
    openCardContextMenu,
    openDungeonRoomDialog,
    adjustCardCounters,
    adjustCardNumberCounter,
    adjustCardPowerToughness,
  } = deps

  function setLinkedHoverCards(sourceCardId: string | null): void {
    document.querySelectorAll<HTMLElement>('.face-up-card.is-linked-hover').forEach((el) => {
      el.classList.remove('is-linked-hover')
    })
    if (!sourceCardId) return
    const allCards = store.getSeats().flatMap((s) => s.battlefieldCards)
    const source = allCards.find((c) => c.id === sourceCardId)
    if (!source) return
    const linkedIds = new Set<string>()
    if (source.attachedToCardId) linkedIds.add(source.attachedToCardId)
    if (source.pairedCardId) linkedIds.add(source.pairedCardId)
    for (const eff of source.activeEffects ?? []) {
      if (eff.sourceCardId && eff.sourceCardId !== sourceCardId) linkedIds.add(eff.sourceCardId)
    }
    for (const other of allCards) {
      if (other.id === sourceCardId) continue
      if (other.attachedToCardId === sourceCardId || other.pairedCardId === sourceCardId) {
        linkedIds.add(other.id)
      } else if (other.activeEffects?.some((eff) => eff.sourceCardId === sourceCardId)) {
        linkedIds.add(other.id)
      }
    }
    for (const linkedId of linkedIds) {
      const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(linkedId) : linkedId
      document.querySelector<HTMLElement>(`.face-up-card[data-battlefield-card-id="${escapedId}"]`)
        ?.classList.add('is-linked-hover')
    }
  }

  function renderBattlefield(seat: SeatSnapshot): void {
    const panel = document.querySelector<HTMLElement>(`.player-panel[data-player-id="${seat.id}"]`)!
    const surface = panel.querySelector<HTMLElement>('[data-battlefield]')!
    const hoveredCardId = cardPreview.getHoveredCard()?.dataset.battlefieldCardId
    cardPreview.clearWithin(surface)
    setLinkedHoverCards(null)
    surface.replaceChildren()

    const tableSeats = store.getSeats()
    const turnState = store.getTurnState()
    const isReadOnly = typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()
    const selectedBattlefieldCardIds = store.getSelectedCardIds()
    const attachedHostIds = new Set(
      tableSeats.flatMap((s) => s.battlefieldCards)
        .map((c) => c.attachedToCardId)
        .filter((id): id is string => typeof id === 'string'),
    )
    const tokenGroupCounts = new Map<string, number>()
    const renderedCards: BattlefieldCard[] = []
    const tokenKeyToRepId = new Map<string, string>()
    for (const candidate of seat.battlefieldCards) {
      const canGroupToken = candidate.isToken === true
        && !candidate.isFlipped
        && (candidate.rotation ?? 0) === 0
        && !candidate.attachedToCardId
        && !candidate.attachedToSeatId
        && !attachedHostIds.has(candidate.id)
        && !candidate.pairedCardId
        && !(candidate.plusOneCounters)
        && !(candidate.minusOneCounters)
        && !(candidate.activeEffects && candidate.activeEffects.length > 0)
        && !(turnState.attackers?.some((a) => a.cardId === candidate.id))
        && !(turnState.blockers?.some((b) => b.cardId === candidate.id))
        && !selectedBattlefieldCardIds.has(candidate.id)
      if (!canGroupToken) {
        renderedCards.push(candidate)
        continue
      }
      const groupKey = [
        candidate.name,
        candidate.type_line ?? '',
        candidate.power ?? '',
        candidate.toughness ?? '',
        (candidate.colors ?? []).join(','),
        (candidate.keywords ?? []).join(','),
      ].join('|')
      const existingRepId = tokenKeyToRepId.get(groupKey)
      if (existingRepId) {
        tokenGroupCounts.set(existingRepId, (tokenGroupCounts.get(existingRepId) ?? 1) + 1)
      } else {
        tokenKeyToRepId.set(groupKey, candidate.id)
        tokenGroupCounts.set(candidate.id, 1)
        renderedCards.push(candidate)
      }
    }

    for (const card of renderedCards) {
      const tokenStackCount = tokenGroupCounts.get(card.id) ?? 1
      const startingLoyaltyCounter = getStartingLoyaltyCounter(card)
      const showNumberCounter = card.showNumberCounter ?? (startingLoyaltyCounter !== undefined)
      const isFaceDownPeek = Boolean(card.isFlipped && card.faceDownIdentityVisible === true)
      const showFaceDownBack = card.isFlipped && card.faceDownIdentityVisible !== true
      const imageUrl = showFaceDownBack
        ? '/card-back.webp'
        : isFaceDownPeek
          ? (card.peekImageUrl || card.imageUrl)
          : card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl
      const imageName = showFaceDownBack
        ? 'Generic card back'
        : isFaceDownPeek
          ? `${card.peekName ?? card.name} (Face-down)`
          : card.isTransformed ? `${card.name} (transformed)` : card.name
      const cardButton = document.createElement('button')
      cardButton.type = 'button'
      const minusOneCounterCount = Number.isInteger(card.minusOneCounters) ? card.minusOneCounters! : 0
      const canAttackNow = Boolean(
        turnState.rulesEnabled
        && turnState.step === 'declareAttackers'
        && turnState.activeSeatId === seat.id
        && seat.isMine
        && !card.isFlipped
        && (card.rotation ?? 0) === 0
        && /\bCreature\b/i.test(card.type_line ?? '')
        && !(card.keywords ?? []).some((k) => k.toLocaleLowerCase('en') === 'defender')
        && (card.enteredTurnNumber !== turnState.turnNumber
          || (card.keywords ?? []).some((k) => k.toLocaleLowerCase('en') === 'haste')),
      )
      cardButton.className = `face-up-card${selectedBattlefieldCardIds.has(card.id) ? ' is-selected' : ''}${isFaceDownPeek ? ' is-face-down-peek' : ''}${showNumberCounter && startingLoyaltyCounter !== undefined ? ' has-loyalty-counter' : ''}${canAttackNow ? ' can-attack-outline' : ''}`
      cardButton.style.width = `${BATTLEFIELD_CARD_WIDTH}px`
      cardButton.style.height = `${BATTLEFIELD_CARD_HEIGHT}px`
      const intensityLabel = card.keywords?.some((keyword) =>
        keyword.toLocaleLowerCase('en') === 'intensity')
        || Number.isSafeInteger(card.intensity)
        || Number.isSafeInteger(card.startingIntensity)
        ? ` - Intensity ${card.intensity ?? card.startingIntensity ?? 0}`
        : ''
      const stickerSummary = card.stickers?.length
        ? ` - Stickers: ${card.stickers.map((s) => `${s.kind}:${s.text}`).join(', ')}`
        : card.nameStickers?.length
          ? ` - Name stickers: ${card.nameStickers.map((sticker) => sticker.text).join(', ')}`
          : ''
      const attractionSummary = card.attractionLights?.length
        ? ` - Lit: ${card.attractionLights.join(', ')}${card.visitedThisTurn ? ' (Visited this turn)' : ''}`
        : ''
      const cardLabel = showFaceDownBack
        ? imageName
        : `${isFaceDownPeek ? `Face-down (${card.peekName ?? card.name})` : card.name} - ${card.type_line}${Number.isInteger(card.attachedToSeatId) ? ` - Enchanting ${getSeatDisplayName(tableSeats.find((entry) => entry.id === card.attachedToSeatId) ?? { id: card.attachedToSeatId!, playerName: null })}` : ''}${card.isToken ? ' - Token' : ''}${card.isCaseSolved ? ' - Solved' : ''}${intensityLabel}${stickerSummary}${attractionSummary}${
          card.card_faces?.length === 2
            && card.card_faces.every((face) => /\bRoom\b/i.test(face.type_line ?? ''))
            ? ` - ${card.card_faces.map((face, index) =>
              `${card.unlockedRoomDoors?.includes(index) ? 'Unlocked' : 'Locked'}: ${face.name}`).join('; ')}`
            : ''
        }`
      cardButton.setAttribute('aria-label', cardLabel)
      cardButton.setAttribute('aria-pressed', String(selectedBattlefieldCardIds.has(card.id)))
      cardButton.title = cardLabel
      cardButton.draggable = !isReadOnly && socket.connected && Boolean(store.ownedSeat()) && (!turnState.rulesEnabled || seat.isMine)
      const rawX = Number.isFinite(card.x) ? card.x : 50
      const rawY = Number.isFinite(card.y) ? card.y : 50
      cardButton.style.left = `${rawX}%`
      cardButton.style.top = `${rawY}%`
      cardButton.style.setProperty('--card-x', `${rawX}%`)
      cardButton.style.setProperty('--card-y', `${rawY}%`)
      cardButton.style.setProperty('--card-rotation', `${Number.isFinite(card.rotation) ? card.rotation : 0}deg`)
      cardButton.dataset.battlefieldCardId = card.id
      const battlefieldDetails = showFaceDownBack
        ? null
        : () => buildCardInspectData(card, store.getSeats(), store.getTurnState(), getSeatDisplayName, `Battlefield · ${getSeatDisplayName(seat)}`)
      cardPreview.attach(cardButton, imageUrl, imageName, battlefieldDetails)
      cardButton.addEventListener('pointerenter', () => setLinkedHoverCards(card.id))
      cardButton.addEventListener('pointerleave', () => setLinkedHoverCards(null))
      cardButton.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey) store.toggleSelectedCard(card.id)
        else store.setSelectedCard(card.id)
      })
      if (!card.isFlipped && isDungeonCard(card.type_line)) {
        cardButton.addEventListener('dblclick', (event) => {
          event.preventDefault()
          event.stopPropagation()
          openDungeonRoomDialog(seat, card)
        })
        const rooms = getDungeonRooms(card.oracle_text)
        if (Number.isInteger(card.dungeonRoom) && rooms[card.dungeonRoom!]) {
          const roomBadge = document.createElement('span')
          roomBadge.className = 'card-bottom-badge'
          roomBadge.textContent = `${card.dungeonCompleted ? 'Completed: ' : ''}Room ${card.dungeonRoom! + 1}: ${rooms[card.dungeonRoom!].name}`
          roomBadge.title = card.dungeonCompleted
            ? `Completed ${card.name}`
            : `Currently exploring ${rooms[card.dungeonRoom!].name}`
          roomBadge.setAttribute('aria-hidden', 'true')
          cardButton.append(roomBadge)
        }
      }
      // AP1: an Aura attached to a player shows that player's name.
      const enchantedSeat = Number.isInteger(card.attachedToSeatId)
        ? tableSeats.find((entry) => entry.id === card.attachedToSeatId) : undefined
      if (enchantedSeat) {
        const enchantedBadge = document.createElement('span')
        enchantedBadge.className = 'card-bottom-badge'
        enchantedBadge.textContent = `Enchanting ${getSeatDisplayName(enchantedSeat)}`
        enchantedBadge.title = `${card.name} is attached to ${getSeatDisplayName(enchantedSeat)}`
        enchantedBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(enchantedBadge)
      }
      const attachedHost = typeof card.attachedToCardId === 'string'
        ? tableSeats.flatMap((entry) => entry.battlefieldCards).find((item) => item.id === card.attachedToCardId)
        : undefined
      if (attachedHost) {
        const attachedBadge = document.createElement('span')
        attachedBadge.className = 'card-bottom-badge'
        const verb = /\bAura\b/i.test(card.type_line ?? '') ? 'Enchanting' : 'Attached:'
        attachedBadge.textContent = `${verb} ${attachedHost.name}`
        attachedBadge.title = `${card.name} is attached to ${attachedHost.name}`
        attachedBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(attachedBadge)
      }
      if (!card.isFlipped && card.card_faces?.length === 2
        && card.card_faces.every((face) => /\bRoom\b/i.test(face.type_line ?? ''))) {
        const unlockedDoors = card.unlockedRoomDoors ?? []
        const doorLabels = card.card_faces.map((face, index) =>
          `${unlockedDoors.includes(index) ? 'Unlocked' : 'Locked'}: ${face.name}`)
        const doorBadge = document.createElement('span')
        doorBadge.className = 'card-bottom-badge'
        doorBadge.textContent = doorLabels.join(' | ')
        doorBadge.title = doorLabels.join('; ')
        doorBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(doorBadge)
      }
      if (!showFaceDownBack && card.stickers && card.stickers.length > 0) {
        const strip = document.createElement('div')
        strip.className = 'card-stickers-strip'
        strip.setAttribute('aria-hidden', 'true')
        const kindPrefix: Record<string, string> = { name: 'N', ability: 'A', pt: 'P/T', art: 'Art' }
        for (const sticker of card.stickers.slice(0, 4)) {
          const pill = document.createElement('span')
          pill.className = `card-sticker-pill is-${sticker.kind}`
          const shortText = sticker.text.length > 22 ? `${sticker.text.slice(0, 20)}…` : sticker.text
          pill.textContent = sticker.kind === 'pt'
            ? sticker.text
            : `${kindPrefix[sticker.kind] ?? sticker.kind}: ${shortText}`
          pill.title = `[${sticker.kind.toUpperCase()}] ${sticker.text} (${sticker.sheetName})`
          strip.append(pill)
        }
        if (card.stickers.length > 4) {
          const more = document.createElement('span')
          more.className = 'card-sticker-pill is-more'
          more.textContent = `+${card.stickers.length - 4}`
          strip.append(more)
        }
        cardButton.append(strip)
      }
      if (!showFaceDownBack && card.attractionLights && card.attractionLights.length > 0) {
        cardButton.classList.toggle('is-attraction-visited', card.visitedThisTurn === true)
        const bar = document.createElement('div')
        bar.className = `attraction-lights-bar${card.visitedThisTurn ? ' is-visited' : ''}`
        bar.setAttribute('aria-hidden', 'true')
        const litSet = new Set(card.attractionLights)
        for (let n = 1; n <= 6; n += 1) {
          const bulb = document.createElement('span')
          bulb.className = `attraction-bulb${litSet.has(n) ? ' is-lit' : ''}`
          bulb.textContent = String(n)
          bar.append(bulb)
        }
        cardButton.append(bar)
        if (card.myraImprintedCardName) {
          const imprintBadge = document.createElement('span')
          imprintBadge.className = 'card-bottom-badge'
          imprintBadge.textContent = `Midway: ${card.myraImprintedCardName}`
          imprintBadge.setAttribute('aria-hidden', 'true')
          cardButton.append(imprintBadge)
        }
      }
      if (!showFaceDownBack && Number.isInteger(card.sprocket)) {
        const sprocketBadge = document.createElement('span')
        const isActiveSprocket = seat.crankSprocket === card.sprocket
        sprocketBadge.className = `card-bottom-badge contraption-sprocket-badge${isActiveSprocket ? ' is-cranked' : ''}`
        sprocketBadge.textContent = isActiveSprocket ? `CRANK! Sprocket ${card.sprocket}` : `Sprocket ${card.sprocket}`
        sprocketBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(sprocketBadge)
      }
      if (!showFaceDownBack && card.augmentedByNames && card.augmentedByNames.length > 0) {
        const augBadge = document.createElement('span')
        augBadge.className = 'card-bottom-badge'
        augBadge.textContent = `Augment: ${card.augmentedByNames.join(', ')}`
        augBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(augBadge)
      }
      cardButton.addEventListener('contextmenu', (event) => openCardContextMenu(
        event,
        cardButton,
        card.id,
        {
          isTransformed: Boolean(card.isTransformed),
          showTransform: Boolean(card.backImageUrl && !card.isFlipped),
          showSort: false,
          showBattlefield: true,
          tokenId: card.tokens?.[0]?.id,
        },
      ))
      cardButton.addEventListener('dragstart', (event) => {
        if (typeof store.isTableReadOnly === 'function' && store.isTableReadOnly()) {
          event.preventDefault()
          return
        }
        setCardDragImage(event, cardButton.querySelector('img') ?? cardButton)
        event.dataTransfer?.setData('application/x-the-mill-card', JSON.stringify({ source: 'battlefield', id: card.id }))
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
      })

      const image = document.createElement('img')
      image.src = sanitizeCardImageUrl(imageUrl)
      image.alt = imageName
      cardButton.append(image)
      if (isFaceDownPeek) {
        const faceDownBadge = document.createElement('span')
        faceDownBadge.className = 'card-face-down-badge'
        faceDownBadge.textContent = 'Face-down'
        faceDownBadge.title = card.peekName ? `Face-down creature (${card.peekName})` : 'Face-down creature'
        faceDownBadge.setAttribute('aria-label', 'Face-down')
        cardButton.append(faceDownBadge)
      }
      if (card.isToken) {
        const tokenBadge = document.createElement('span')
        tokenBadge.className = 'card-token-badge'
        tokenBadge.textContent = tokenStackCount > 1 ? `Token ×${tokenStackCount}` : 'Token'
        tokenBadge.title = tokenStackCount > 1 ? `${tokenStackCount} identical ${card.name} tokens` : 'Token'
        tokenBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(tokenBadge)
      }
      if (card.isRenowned) {
        const renownedBadge = document.createElement('span')
        renownedBadge.className = 'card-renowned-badge'
        renownedBadge.textContent = 'Renowned'
        renownedBadge.setAttribute('aria-label', 'Renowned')
        cardButton.append(renownedBadge)
      }
      const attack = turnState.attackers?.find((entry) => entry.cardId === card.id)
      const block = turnState.blockers?.find((entry) => entry.cardId === card.id)
      const defenderPermanent = attack?.defenderCardId
        ? tableSeats.flatMap((target) => target.battlefieldCards)
          .find((item) => item.id === attack.defenderCardId)
        : undefined
      const combatBadgeText = attack
        ? `Attacking ${defenderPermanent?.name
          ?? getSeatDisplayName(tableSeats.find((target) => target.id === attack.defenderSeatId)
            ?? { id: attack.defenderSeatId, playerName: null })}`
        : block
          ? `Blocking ${tableSeats.flatMap((target) => target.battlefieldCards).find((item) => item.id === block.attackerId)?.name ?? 'attacker'}`
          : ''
      if (combatBadgeText) {
        const combatBadge = document.createElement('span')
        combatBadge.className = 'combat-declaration-badge'
        combatBadge.textContent = combatBadgeText
        combatBadge.setAttribute('aria-hidden', 'true')
        cardButton.append(combatBadge)
      }
      if (minusOneCounterCount > 0) {
        const counterDisplay = document.createElement('span')
        counterDisplay.className = `card-minus-one-counters${card.showPlusOneCounters ? ' is-stacked' : ''}`
        counterDisplay.textContent = `-${minusOneCounterCount}/-${minusOneCounterCount}`
        counterDisplay.setAttribute('aria-label', `${minusOneCounterCount} -1/-1 counter${minusOneCounterCount === 1 ? '' : 's'}`)
        counterDisplay.title = `${minusOneCounterCount} -1/-1 counter${minusOneCounterCount === 1 ? '' : 's'}`
        cardButton.append(counterDisplay)
      }
      const keywordBadges: HTMLElement[] = []
      const classLevelLabel = getClassLevelLabel(card)
      if (classLevelLabel) {
        const classLevelBadge = document.createElement('span')
        classLevelBadge.className = 'card-keyword-counter'
        classLevelBadge.textContent = classLevelLabel
        classLevelBadge.setAttribute('aria-label', classLevelLabel)
        keywordBadges.push(classLevelBadge)
      }
      for (const [counterName, counterCount] of [
        ['Fade', card.fadeCounters],
        ['Time', card.timeCounters],
        ['Age', card.ageCounters],
        ['Charge', card.chargeCounters],
        ['Mining', card.miningCounters],
        ['Hatchling', card.hatchlingCounters],
        ['Luck', card.luckCounters],
        ['Depletion', card.depletionCounters],
        ['Level', card.levelCounters],
        ['Indestructible', card.indestructibleCounters],
      ] as readonly (readonly [string, number | undefined])[]) {
        if (typeof counterCount !== 'number' || !Number.isInteger(counterCount) || counterCount <= 0) continue
        const counterDisplay = document.createElement('span')
        counterDisplay.className = 'card-keyword-counter'
        counterDisplay.textContent = `${counterName} ${counterCount}`
        counterDisplay.setAttribute('aria-label', `${counterCount} ${counterName.toLowerCase()} counter${counterCount === 1 ? '' : 's'}`)
        keywordBadges.push(counterDisplay)
      }
      if (card.counters && typeof card.counters === 'object') {
        for (const [kind, count] of Object.entries(card.counters)) {
          if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) continue
          const lower = kind.toLocaleLowerCase('en')
          if (['+1/+1', '-1/-1', 'loyalty', 'defense', 'fade', 'time', 'age', 'charge', 'mining', 'hatchling', 'luck', 'depletion', 'level', 'indestructible'].includes(lower)) continue
          const label = kind.charAt(0).toUpperCase() + kind.slice(1)
          const counterDisplay = document.createElement('span')
          counterDisplay.className = 'card-keyword-counter'
          counterDisplay.textContent = `${label} ${count}`
          counterDisplay.setAttribute('aria-label', `${count} ${lower} counter${count === 1 ? '' : 's'}`)
          keywordBadges.push(counterDisplay)
        }
      }
      if (!showFaceDownBack && Array.isArray(card.activeEffects) && card.activeEffects.length > 0) {
        const seenModLabels = new Set<string>()
        for (const eff of card.activeEffects) {
          const desc = String(eff.description ?? '').trim()
          if (!desc) continue
          const short = desc.length > 22 ? `${desc.slice(0, 20)}…` : desc
          if (seenModLabels.has(short) || keywordBadges.length >= 6) continue
          seenModLabels.add(short)
          const modBadge = document.createElement('span')
          modBadge.className = 'card-keyword-counter card-modifier-badge'
          modBadge.textContent = short
          modBadge.title = eff.sourceName ? `${eff.sourceName}: ${desc}` : desc
          modBadge.setAttribute('aria-label', modBadge.title)
          keywordBadges.push(modBadge)
        }
      }
      if (!showFaceDownBack && ((card.powerModifier ?? 0) !== 0 || (card.toughnessModifier ?? 0) !== 0) && keywordBadges.length < 6) {
        const pm = card.powerModifier ?? 0
        const tm = card.toughnessModifier ?? 0
        const modBadge = document.createElement('span')
        modBadge.className = 'card-keyword-counter card-modifier-badge'
        modBadge.textContent = `${pm >= 0 ? '+' : ''}${pm}/${tm >= 0 ? '+' : ''}${tm}`
        modBadge.title = `Stat modifier ${modBadge.textContent}`
        keywordBadges.push(modBadge)
      }
      if (keywordBadges.length > 0) {
        const rail = document.createElement('div')
        rail.className = 'card-keyword-counters-rail'
        rail.append(...keywordBadges)
        cardButton.append(rail)
      }
      if (card.showPlusOneCounters) {
        const counterCount = Number.isInteger(card.plusOneCounters) ? card.plusOneCounters! : 0
        const signedCounterCount = counterCount < 0 ? String(counterCount) : `+${counterCount}`
        const counterDisplay = document.createElement('button')
        counterDisplay.type = 'button'
        counterDisplay.className = 'card-plus-one-counters'
        counterDisplay.textContent = `${signedCounterCount}/${signedCounterCount}`
        counterDisplay.disabled = isReadOnly || !socket.connected || !store.ownedSeat() || turnState.rulesEnabled === true
        counterDisplay.setAttribute('aria-label', `Counter modifier: ${signedCounterCount}/${signedCounterCount}. Left-click or press Up to add one; right-click or press Down to remove one.`)
        counterDisplay.title = 'Left-click or press Up to add one; right-click or press Down to remove one.'
        counterDisplay.addEventListener('click', (event) => {
          event.stopPropagation()
          adjustCardCounters(card.id, 1)
        })
        counterDisplay.addEventListener('contextmenu', (event) => {
          event.preventDefault()
          event.stopPropagation()
          adjustCardCounters(card.id, -1)
        })
        counterDisplay.addEventListener('keydown', (event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          event.stopPropagation()
          adjustCardCounters(card.id, event.key === 'ArrowUp' ? 1 : -1)
        })
        cardButton.append(counterDisplay)
      }
      if (showNumberCounter) {
        const counterCount = Number.isInteger(card.numberCounter) ? card.numberCounter! : startingLoyaltyCounter ?? 0
        const counterName = startingLoyaltyCounter === undefined ? 'Counter' : 'Loyalty'
        const counterDisplay = document.createElement('button')
        counterDisplay.type = 'button'
        counterDisplay.className = startingLoyaltyCounter === undefined ? 'card-number-counter' : 'card-number-counter card-loyalty-counter'
        counterDisplay.textContent = String(counterCount)
        counterDisplay.disabled = isReadOnly || !socket.connected || !store.ownedSeat() || turnState.rulesEnabled === true
        counterDisplay.setAttribute('aria-label', `${counterName}: ${counterCount}. Left-click or press Up to add one; right-click or press Down to remove one.`)
        counterDisplay.title = `${counterName}: left-click/Up +1; right-click/Down -1.`
        counterDisplay.addEventListener('click', (event) => {
          event.stopPropagation()
          adjustCardNumberCounter(card.id, 1)
        })
        counterDisplay.addEventListener('contextmenu', (event) => {
          event.preventDefault()
          event.stopPropagation()
          adjustCardNumberCounter(card.id, -1)
        })
        counterDisplay.addEventListener('keydown', (event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          event.stopPropagation()
          adjustCardNumberCounter(card.id, event.key === 'ArrowUp' ? 1 : -1)
        })
        cardButton.append(counterDisplay)
      }
      if (turnState.rulesEnabled && card.abilitiesRemoved === true) {
        const abilitiesBadge = document.createElement('span')
        abilitiesBadge.className = 'card-abilities-removed-badge'
        abilitiesBadge.textContent = 'No abilities'
        abilitiesBadge.title = `${card.type_line || card.name} — loses all abilities`
        cardButton.append(abilitiesBadge)
      }
      const activeFaceStats = card.card_faces?.[card.isTransformed ? 1 : 0]
      const printedPowerRaw = activeFaceStats?.power ?? card.power
      const printedToughnessRaw = activeFaceStats?.toughness ?? card.toughness
      const printedPowerNum = typeof printedPowerRaw === 'string' && /^-?\d+$/.test(printedPowerRaw)
        ? Number(printedPowerRaw)
        : null
      const printedToughnessNum = typeof printedToughnessRaw === 'string' && /^-?\d+$/.test(printedToughnessRaw)
        ? Number(printedToughnessRaw)
        : null
      const hasDerivedPt = turnState.rulesEnabled === true
        && typeof card.derivedPower === 'number'
        && Number.isFinite(card.derivedPower)
        && typeof card.derivedToughness === 'number'
        && Number.isFinite(card.derivedToughness)
      const derivedDiffersFromPrinted = hasDerivedPt && (
        printedPowerNum === null
        || printedToughnessNum === null
        || card.derivedPower !== printedPowerNum
        || card.derivedToughness !== printedToughnessNum
      )
      if (card.showPowerToughness || derivedDiffersFromPrinted || (isFaceDownPeek && hasDerivedPt)) {
        const statControls = document.createElement('span')
        statControls.className = hasDerivedPt ? 'card-pt-controls is-derived' : 'card-pt-controls'
        if (hasDerivedPt) {
          const powerDiff = printedPowerNum === null ? 0 : card.derivedPower! - printedPowerNum
          const toughnessDiff = printedToughnessNum === null ? 0 : card.derivedToughness! - printedToughnessNum
          const summaryTitle = `${card.derivedPower}/${card.derivedToughness} (${card.type_line || card.name}${card.abilitiesRemoved ? ' — abilities removed' : ''})`
          statControls.title = summaryTitle
          statControls.setAttribute('aria-label', `Power and toughness: ${card.derivedPower}/${card.derivedToughness}`)
          for (const [stat, value, diff] of [
            ['power', String(card.derivedPower), powerDiff],
            ['toughness', String(card.derivedToughness), toughnessDiff],
          ] as const) {
            const valueEl = document.createElement('span')
            valueEl.className = `card-pt-control is-readonly${diff > 0 ? ' is-stat-buffed' : diff < 0 ? ' is-stat-debuffed' : ''}`
            valueEl.textContent = value
            statControls.append(valueEl)
            if (stat === 'power') {
              const separator = document.createElement('span')
              separator.className = 'card-pt-separator'
              separator.textContent = '/'
              separator.setAttribute('aria-hidden', 'true')
              statControls.append(separator)
            }
          }
        } else {
          const powerModifier = Number.isInteger(card.powerModifier) ? card.powerModifier! : 0
          const toughnessModifier = Number.isInteger(card.toughnessModifier) ? card.toughnessModifier! : 0
          const powerValue = formatModifiedStat(card.power ?? '0', powerModifier)
          const toughnessValue = formatModifiedStat(card.toughness ?? '0', toughnessModifier)

          for (const [stat, value, label] of [
            ['power', powerValue, 'Power'],
            ['toughness', toughnessValue, 'Toughness'],
          ] as const) {
            const control = document.createElement('button')
            control.type = 'button'
            control.className = 'card-pt-control'
            control.textContent = value
            control.disabled = isReadOnly || !socket.connected || !store.ownedSeat()
            control.setAttribute('aria-label', `${label}: ${value}. Left-click or press Up to add one; right-click or press Down to subtract one.`)
            control.title = `${label}: ${value}. Left-click or press Up to add one; right-click or press Down to subtract one.`
            control.addEventListener('click', (event) => {
              event.stopPropagation()
              adjustCardPowerToughness(card.id, stat, 1)
            })
            control.addEventListener('contextmenu', (event) => {
              event.preventDefault()
              event.stopPropagation()
              adjustCardPowerToughness(card.id, stat, -1)
            })
            control.addEventListener('keydown', (event) => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              event.stopPropagation()
              adjustCardPowerToughness(card.id, stat, event.key === 'ArrowUp' ? 1 : -1)
            })
            statControls.append(control)
            if (stat === 'power') {
              const separator = document.createElement('span')
              separator.className = 'card-pt-separator'
              separator.textContent = '/'
              separator.setAttribute('aria-hidden', 'true')
              statControls.append(separator)
            }
          }
        }
        cardButton.append(statControls)
      }
      surface.append(cardButton)
      if (card.id === hoveredCardId) cardPreview.setHoveredCard(cardButton, imageUrl, imageName, battlefieldDetails)
    }
  }

  return {
    setLinkedHoverCards,
    renderBattlefield,
  }
}
