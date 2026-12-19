import type { BattlefieldCard, HandCard, SeatSnapshot, TurnState } from '../models.ts'
import { MANA_SYMBOL_LABELS } from '../../shared/mana-cost.ts'
import { findCardAcrossSeats, type SeatCardZone } from '../domain/card-lookup.ts'

type CardInspectFace = {
  name: string
  manaCost?: string
  typeLine?: string
  oracleText?: string
  stats?: string
  imageUrl?: string
}

type CardInspectRelation = {
  label: string
  detail?: string
  linkedCardId?: string
}

export type CardInspectData = {
  cardId?: string
  name: string
  manaCost?: string
  zoneLabel?: string
  imageUrl?: string
  frontImageUrl?: string
  backImageUrl?: string
  isTransformed?: boolean
  isFaceDownPeek?: boolean
  peekName?: string
  peekManaCost?: string
  peekTypeLine?: string
  peekOracleText?: string
  currentTypeLine?: string
  printedTypeLine?: string
  currentPt?: string
  printedPt?: string
  colors?: string[]
  keywords?: string[]
  abilitiesRemoved?: boolean
  stickers?: { kind: string; text: string; sheetName: string }[]
  attractionLights?: number[]
  visitedThisTurn?: boolean
  myraImprintedCardName?: string
  faces: CardInspectFace[]
  affectingThis: CardInspectRelation[]
  affectedByThis: CardInspectRelation[]
}

type InspectableCard = Partial<BattlefieldCard> & Pick<HandCard, 'id' | 'name' | 'type_line' | 'imageUrl'>

function formatStats(power?: string, toughness?: string, loyalty?: string, defense?: string): string | undefined {
  if (power !== undefined && toughness !== undefined) return `${power}/${toughness}`
  if (loyalty !== undefined) return `Loyalty ${loyalty}`
  if (defense !== undefined) return `Defense ${defense}`
  return undefined
}

function formatCounterSummary(card: Partial<BattlefieldCard>): string[] {
  const parts: string[] = []
  if (Number.isInteger(card.plusOneCounters) && card.plusOneCounters! !== 0) {
    parts.push(`${card.plusOneCounters! > 0 ? '+' : ''}${card.plusOneCounters}/+${card.plusOneCounters} counters (${Math.abs(card.plusOneCounters!)})`)
  }
  if (Number.isInteger(card.minusOneCounters) && card.minusOneCounters! > 0) {
    parts.push(`${card.minusOneCounters} -1/-1 counter${card.minusOneCounters === 1 ? '' : 's'}`)
  }
  const named: Array<[string, number | undefined]> = [
    ['loyalty', card.showNumberCounter && card.loyalty !== undefined ? card.numberCounter : undefined],
    ['defense', card.defenseCounters],
    ['fade', card.fadeCounters],
    ['time', card.timeCounters],
    ['age', card.ageCounters],
    ['charge', card.chargeCounters],
    ['mining', card.miningCounters],
    ['hatchling', card.hatchlingCounters],
    ['luck', card.luckCounters],
    ['depletion', card.depletionCounters],
    ['level', card.levelCounters],
    ['shield', card.shieldCounters],
    ['shadow', card.shadowCounters],
    ['storage', card.storageCounters],
    ['indestructible', card.indestructibleCounters],
  ]
  for (const [label, count] of named) {
    if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
      parts.push(`${count} ${label} counter${count === 1 ? '' : 's'}`)
    }
  }
  if (card.counters && typeof card.counters === 'object') {
    for (const [kind, count] of Object.entries(card.counters)) {
      if (typeof count === 'number' && Number.isInteger(count) && count > 0) {
        parts.push(`${count} ${kind} counter${count === 1 ? '' : 's'}`)
      }
    }
  }
  return parts
}

export function buildCardInspectData(
  card: InspectableCard,
  seats: SeatSnapshot[],
  turnState: TurnState,
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string,
  zoneLabel?: string,
): CardInspectData {
  const isFaceDownPeek = Boolean(card.isFlipped && card.faceDownIdentityVisible === true)
  const faces: CardInspectFace[] = Array.isArray(card.card_faces) && card.card_faces.length > 0
    ? card.card_faces.map((face) => ({
      name: face.name ?? card.name,
      manaCost: face.mana_cost,
      typeLine: face.type_line,
      oracleText: face.oracle_text,
      stats: formatStats(face.power, face.toughness, face.loyalty, face.defense),
      imageUrl: face.image_uris?.normal ?? face.image_uris?.grid ?? face.image_uris?.jpeg,
    }))
    : [{
      name: isFaceDownPeek && card.peekName ? card.peekName : card.name,
      manaCost: isFaceDownPeek ? card.peekManaCost : card.mana_cost,
      typeLine: isFaceDownPeek ? (card.peekTypeLine ?? card.type_line) : (card.printedTypeLine ?? card.type_line),
      oracleText: isFaceDownPeek ? card.peekOracleText : card.oracle_text,
      stats: formatStats(card.power, card.toughness, card.loyalty, card.defense),
      imageUrl: isFaceDownPeek && card.peekImageUrl ? card.peekImageUrl : card.imageUrl,
    }]

  const printedTypeLine = card.printedTypeLine ?? card.type_line
  const currentTypeLine = card.type_line
  const printedPt = card.power !== undefined && card.toughness !== undefined
    ? `${card.power}/${card.toughness}`
    : undefined
  const currentPt = typeof card.derivedPower === 'number' && typeof card.derivedToughness === 'number'
    ? `${card.derivedPower}/${card.derivedToughness}`
    : printedPt

  const affectingThis: CardInspectRelation[] = []
  const affectedByThis: CardInspectRelation[] = []

  // 1. Permanents attached TO this card (Auras / Equipment / Fortifications)
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards) {
      if (perm.attachedToCardId === card.id) {
        const isAura = /\bAura\b/i.test(perm.type_line ?? '')
        const isEquip = /\bEquipment\b/i.test(perm.type_line ?? '')
        const verb = isAura ? 'Enchanted by' : isEquip ? 'Equipped by' : 'Attached by'
        affectingThis.push({
          label: `${verb} ${perm.name} (${getSeatDisplayName(seat)})`,
          linkedCardId: perm.id,
        })
      }
    }
  }

  // 2. Active continuous effects from the rules engine applying to this card
  for (const effect of card.activeEffects ?? []) {
    affectingThis.push({
      label: effect.sourceName,
      detail: effect.duration ? `${effect.description} (${effect.duration})` : effect.description,
      linkedCardId: effect.sourceCardId && effect.sourceCardId !== card.id ? effect.sourceCardId : undefined,
    })
  }

  // 3. Counters, marked damage, combat status
  const counters = formatCounterSummary(card)
  if (counters.length > 0) {
    affectingThis.push({ label: 'Counters', detail: counters.join(', ') })
  }
  if (typeof card.damageMarked === 'number' && card.damageMarked > 0) {
    affectingThis.push({
      label: 'Marked damage',
      detail: `${card.damageMarked} damage${card.deathtouchDamageMarked ? ' (deathtouch)' : ''}`,
    })
  }
  const attack = turnState.attackers?.find((entry) => entry.cardId === card.id)
  if (attack) {
    const defenderPerm = attack.defenderCardId
      ? seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === attack.defenderCardId)
      : undefined
    const defenderSeat = seats.find((s) => s.id === attack.defenderSeatId)
    affectingThis.push({
      label: `Attacking ${defenderPerm?.name ?? getSeatDisplayName(defenderSeat ?? { id: attack.defenderSeatId, playerName: null })}`,
      linkedCardId: defenderPerm?.id,
    })
  }
  const block = turnState.blockers?.find((entry) => entry.cardId === card.id)
  if (block) {
    const attackerPerm = seats.flatMap((s) => s.battlefieldCards).find((c) => c.id === block.attackerId)
    affectingThis.push({
      label: `Blocking ${attackerPerm?.name ?? 'attacker'}`,
      linkedCardId: attackerPerm?.id,
    })
  }

  // 4. What THIS card is attached to (Aura / Equipment / Fortification)
  if (card.attachedToCardId) {
    const target = findCardAcrossSeats(seats, card.attachedToCardId)
    if (target) {
      const isAura = /\bAura\b/i.test(card.type_line ?? '')
      const isEquip = /\bEquipment\b/i.test(card.type_line ?? '')
      const verb = isAura ? 'Enchanting' : isEquip ? 'Equipped to' : 'Attached to'
      affectedByThis.push({
        label: `${verb} ${target.card.name} (${getSeatDisplayName(target.seat)})`,
        linkedCardId: target.card.id,
      })
    }
  }
  if (Number.isInteger(card.attachedToSeatId)) {
    const targetSeat = seats.find((s) => s.id === card.attachedToSeatId)
    affectedByThis.push({
      label: `Enchanting ${getSeatDisplayName(targetSeat ?? { id: card.attachedToSeatId!, playerName: null })}`,
    })
  }

  // 5. Permanents on the battlefield currently affected by continuous effects sourced from this card
  for (const seat of seats) {
    for (const perm of seat.battlefieldCards) {
      if (perm.id === card.id) continue
      const matching = (perm.activeEffects ?? []).filter((effect) => effect.sourceCardId === card.id)
      for (const effect of matching) {
        affectedByThis.push({
          label: `${perm.name} (${getSeatDisplayName(seat)})`,
          detail: effect.duration ? `${effect.description} (${effect.duration})` : effect.description,
          linkedCardId: perm.id,
        })
      }
    }
  }

  // 6. Linked cards (Soulbond, Hideaway, Cipher, Champion, Haunt)
  if (card.pairedCardId) {
    const paired = findCardAcrossSeats(seats, card.pairedCardId)
    if (paired) {
      affectedByThis.push({
        label: `Paired with ${paired.card.name}`,
        linkedCardId: paired.card.id,
      })
    }
  }
  if (card.hideawayCardId) {
    const exiled = findCardAcrossSeats(seats, card.hideawayCardId)
    const isHidden = !exiled || exiled.card.isHidden === true || exiled.card.name === 'Face-down card'
    affectedByThis.push({
      label: isHidden ? 'Hideaway: Face-down exiled card' : `Hideaway: ${exiled.card.name}`,
      linkedCardId: isHidden ? undefined : exiled.card.id,
    })
  }
  if (card.cipherEncodedCardId) {
    const encoded = findCardAcrossSeats(seats, card.cipherEncodedCardId)
    if (encoded) affectedByThis.push({ label: `Cipher encoded: ${encoded.card.name}`, linkedCardId: encoded.card.id })
  }
  if (card.championedCardId) {
    const champ = findCardAcrossSeats(seats, card.championedCardId)
    if (champ) affectedByThis.push({ label: `Championed: ${champ.card.name}`, linkedCardId: champ.card.id })
  }
  if (card.hauntsCardId) {
    const haunted = findCardAcrossSeats(seats, card.hauntsCardId)
    if (haunted) affectedByThis.push({ label: `Haunting: ${haunted.card.name}`, linkedCardId: haunted.card.id })
  }

  return {
    cardId: card.id,
    name: isFaceDownPeek && card.peekName ? `${card.name} (${card.peekName})` : card.name,
    manaCost: isFaceDownPeek ? card.peekManaCost : (card.mana_cost ?? faces[0]?.manaCost),
    zoneLabel,
    imageUrl: isFaceDownPeek && card.peekImageUrl
      ? card.peekImageUrl
      : card.isTransformed && card.backImageUrl ? card.backImageUrl : card.imageUrl,
    frontImageUrl: isFaceDownPeek && card.peekImageUrl ? card.peekImageUrl : card.imageUrl,
    backImageUrl: card.backImageUrl,
    isTransformed: card.isTransformed,
    isFaceDownPeek: isFaceDownPeek || undefined,
    peekName: isFaceDownPeek ? card.peekName : undefined,
    peekManaCost: isFaceDownPeek ? card.peekManaCost : undefined,
    peekTypeLine: isFaceDownPeek ? card.peekTypeLine : undefined,
    peekOracleText: isFaceDownPeek ? card.peekOracleText : undefined,
    currentTypeLine,
    printedTypeLine: printedTypeLine !== currentTypeLine ? printedTypeLine : undefined,
    currentPt,
    printedPt: printedPt !== currentPt ? printedPt : undefined,
    colors: card.colors?.map((code) => MANA_SYMBOL_LABELS[code.toUpperCase()] ?? code),
    keywords: card.keywords,
    abilitiesRemoved: card.abilitiesRemoved === true,
    stickers: Array.isArray(card.stickers) && card.stickers.length > 0
      ? card.stickers.map((s) => ({ kind: s.kind, text: s.text, sheetName: s.sheetName }))
      : undefined,
    attractionLights: Array.isArray(card.attractionLights) && card.attractionLights.length > 0
      ? card.attractionLights
      : undefined,
    visitedThisTurn: card.visitedThisTurn === true,
    myraImprintedCardName: card.myraImprintedCardName,
    faces,
    affectingThis,
    affectedByThis,
  }
}

export function renderCardInspectDetailsInto(
  container: HTMLElement,
  data: CardInspectData,
  options: { compact?: boolean; onSelectCardId?: (cardId: string) => void } = {},
): void {
  const { compact = false, onSelectCardId } = options
  container.replaceChildren()

  // Header summary (name, mana cost, current type line, current P/T, badges)
  const header = document.createElement('div')
  header.className = 'card-inspect-header'
  const titleRow = document.createElement('div')
  titleRow.className = 'card-inspect-title-row'
  const title = document.createElement('strong')
  title.className = 'card-inspect-name'
  title.textContent = data.name
  titleRow.append(title)
  if (data.manaCost) {
    const mana = document.createElement('span')
    mana.className = 'card-inspect-mana'
    mana.textContent = data.manaCost
    titleRow.append(mana)
  }
  header.append(titleRow)

  if (data.zoneLabel) {
    const zone = document.createElement('div')
    zone.className = 'card-inspect-zone'
    zone.textContent = data.zoneLabel
    header.append(zone)
  }

  const metaRow = document.createElement('div')
  metaRow.className = 'card-inspect-meta'
  if (data.currentTypeLine) {
    const typeSpan = document.createElement('span')
    typeSpan.className = data.printedTypeLine ? 'card-inspect-type is-modified' : 'card-inspect-type'
    typeSpan.textContent = data.currentTypeLine
    metaRow.append(typeSpan)
  }
  if (data.currentPt) {
    const ptBadge = document.createElement('span')
    ptBadge.className = data.printedPt ? 'card-inspect-pill is-modified' : 'card-inspect-pill'
    ptBadge.textContent = data.printedPt ? `${data.currentPt} (base ${data.printedPt})` : data.currentPt
    metaRow.append(ptBadge)
  }
  if (data.isFaceDownPeek) {
    const faceDownBadge = document.createElement('span')
    faceDownBadge.className = 'card-inspect-pill is-warning'
    faceDownBadge.textContent = 'Face-down'
    metaRow.append(faceDownBadge)
  }
  if (data.abilitiesRemoved) {
    const lostBadge = document.createElement('span')
    lostBadge.className = 'card-inspect-pill is-warning'
    lostBadge.textContent = 'All abilities removed'
    metaRow.append(lostBadge)
  }
  if (data.colors && data.colors.length > 0 && (data.printedTypeLine || data.abilitiesRemoved)) {
    const colorBadge = document.createElement('span')
    colorBadge.className = 'card-inspect-pill'
    colorBadge.textContent = data.colors.join(' / ')
    metaRow.append(colorBadge)
  }
  header.append(metaRow)
  container.append(header)

  // Active Effects & Links (Affecting / Affected by)
  const renderRelationSection = (headingText: string, items: CardInspectRelation[]) => {
    if (items.length === 0) return
    const section = document.createElement('section')
    section.className = 'card-inspect-section'
    const heading = document.createElement('h4')
    heading.className = 'card-inspect-section-title'
    heading.textContent = headingText
    section.append(heading)

    const list = document.createElement('ul')
    list.className = 'card-inspect-effects-list'
    for (const item of items) {
      const li = document.createElement('li')
      li.className = 'card-inspect-effect-item'
      if (!compact && item.linkedCardId && onSelectCardId) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'card-inspect-link-btn'
        btn.textContent = item.label
        btn.addEventListener('click', () => onSelectCardId(item.linkedCardId!))
        li.append(btn)
      } else {
        const labelSpan = document.createElement('span')
        labelSpan.className = 'card-inspect-effect-source'
        labelSpan.textContent = item.label
        li.append(labelSpan)
      }
      if (item.detail) {
        const detailSpan = document.createElement('span')
        detailSpan.className = 'card-inspect-effect-detail'
        detailSpan.textContent = item.detail
        li.append(detailSpan)
      }
      list.append(li)
    }
    section.append(list)
    container.append(section)
  }

  if (data.attractionLights && data.attractionLights.length > 0) {
    const items: CardInspectRelation[] = [
      {
        label: `Lit numbers: ${data.attractionLights.join(', ')}`,
        detail: data.visitedThisTurn ? 'Visited this turn' : 'Not yet visited this turn',
      },
    ]
    if (data.myraImprintedCardName) {
      items.push({ label: `Midway imprinted: ${data.myraImprintedCardName}` })
    }
    renderRelationSection('Attraction', items)
  }

  if (data.stickers && data.stickers.length > 0) {
    renderRelationSection(
      'Stickers on this card',
      data.stickers.map((s) => ({
        label: `[${s.kind.toUpperCase()}] ${s.text}`,
        detail: s.sheetName,
      })),
    )
  }

  renderRelationSection('Affecting this card', data.affectingThis)
  renderRelationSection('Affected by this card', data.affectedByThis)

  // Oracle text section
  const oracleSection = document.createElement('section')
  oracleSection.className = 'card-inspect-section card-inspect-oracle-section'
  const oracleHeading = document.createElement('h4')
  oracleHeading.className = 'card-inspect-section-title'
  oracleHeading.textContent = data.isFaceDownPeek
    ? 'Face-down identity (peek)'
    : data.faces.length > 1 ? 'Oracle text (both faces)' : 'Oracle text'
  oracleSection.append(oracleHeading)

  for (const face of data.faces) {
    const faceBox = document.createElement('div')
    faceBox.className = 'card-inspect-face'
    if (data.isFaceDownPeek && (data.peekName || data.peekTypeLine)) {
      const peekHeader = document.createElement('div')
      peekHeader.className = 'card-inspect-face-header'
      if (data.peekName) {
        const peekNameEl = document.createElement('strong')
        peekNameEl.textContent = data.peekName
        peekHeader.append(peekNameEl)
      }
      if (data.peekManaCost) {
        const peekManaEl = document.createElement('span')
        peekManaEl.className = 'card-inspect-mana'
        peekManaEl.textContent = data.peekManaCost
        peekHeader.append(peekManaEl)
      }
      faceBox.append(peekHeader)
      if (data.peekTypeLine) {
        const peekTypeEl = document.createElement('div')
        peekTypeEl.className = 'card-inspect-face-type'
        peekTypeEl.textContent = data.peekTypeLine
        faceBox.append(peekTypeEl)
      }
    } else if (data.faces.length > 1) {
      const faceHeader = document.createElement('div')
      faceHeader.className = 'card-inspect-face-header'
      const faceName = document.createElement('strong')
      faceName.textContent = face.name
      faceHeader.append(faceName)
      if (face.manaCost) {
        const faceMana = document.createElement('span')
        faceMana.className = 'card-inspect-mana'
        faceMana.textContent = face.manaCost
        faceHeader.append(faceMana)
      }
      faceBox.append(faceHeader)
      if (face.typeLine) {
        const faceType = document.createElement('div')
        faceType.className = 'card-inspect-face-type'
        faceType.textContent = face.typeLine
        faceBox.append(faceType)
      }
    } else if (data.printedTypeLine) {
      const printed = document.createElement('div')
      printed.className = 'card-inspect-face-type'
      printed.textContent = `Printed: ${data.printedTypeLine}`
      faceBox.append(printed)
    }

    const textEl = document.createElement('div')
    textEl.className = 'card-inspect-oracle-text'
    textEl.textContent = face.oracleText?.trim() || '(No rules text)'
    faceBox.append(textEl)

    if (face.stats && data.faces.length > 1) {
      const statsEl = document.createElement('div')
      statsEl.className = 'card-inspect-face-stats'
      statsEl.textContent = face.stats
      faceBox.append(statsEl)
    }
    oracleSection.append(faceBox)
  }
  container.append(oracleSection)
}

export function createCardInspectDialog(deps: {
  getSeats: () => SeatSnapshot[]
  getTurnState: () => TurnState
  getSeatDisplayName: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
  onAskJudge?: (cardId: string) => void
}) {
  const dialog = document.querySelector<HTMLDialogElement>('#card-inspect-dialog')!
  const titleEl = document.querySelector<HTMLElement>('#card-inspect-title')!
  const closeButton = document.querySelector<HTMLButtonElement>('#card-inspect-close')!
  const backButton = document.querySelector<HTMLButtonElement>('#card-inspect-back')!
  const flipButton = document.querySelector<HTMLButtonElement>('#card-inspect-flip')!
  const askJudgeButton = document.querySelector<HTMLButtonElement>('#card-inspect-ask-judge')
  const artImage = document.querySelector<HTMLImageElement>('#card-inspect-image')!
  const detailsContainer = document.querySelector<HTMLElement>('#card-inspect-details')!

  let historyStack: string[] = []
  let currentCardId: string | null = null
  let currentFrontUrl = ''
  let currentBackUrl = ''
  let showingBack = false

  function updateArt(): void {
    const activeUrl = showingBack && currentBackUrl ? currentBackUrl : currentFrontUrl
    artImage.src = activeUrl
    artImage.hidden = !activeUrl
    flipButton.hidden = !currentBackUrl
    flipButton.textContent = showingBack ? 'Show front face' : 'Show back face'
  }

  function renderCardById(cardId: string, pushHistory: boolean): boolean {
    const seats = deps.getSeats()
    const found = findCardAcrossSeats(seats, cardId)
    if (!found) return false
    const zoneNames: Record<SeatCardZone, string> = {
      battlefield: 'Battlefield',
      hand: 'Hand',
      graveyard: 'Graveyard',
      exile: 'Exile',
      commander: 'Command Zone',
      partnerCommander: 'Command Zone',
      companion: 'Command Zone',
      phasedOut: 'Phased Out',
      library: 'Library',
      sideboard: 'Sideboard',
      attraction: 'Attraction Deck',
      junkyard: 'Junkyard',
      contraption: 'Contraption Deck',
      scrapyard: 'Scrapyard',
    }
    if (pushHistory && currentCardId && currentCardId !== cardId) {
      historyStack.push(currentCardId)
    }
    currentCardId = cardId
    const data = buildCardInspectData(
      found.card,
      seats,
      deps.getTurnState(),
      deps.getSeatDisplayName,
      `${zoneNames[found.zone]} · ${deps.getSeatDisplayName(found.seat)}`,
    )
    renderData(data)
    return true
  }

  function renderData(data: CardInspectData): void {
    titleEl.textContent = data.name
    const rawFront = data.frontImageUrl ?? data.imageUrl ?? ''
    const rawBack = data.backImageUrl ?? ''
    if (rawBack && rawBack !== rawFront) {
      currentFrontUrl = rawFront
      currentBackUrl = rawBack
      showingBack = data.isTransformed === true
    } else {
      currentFrontUrl = data.imageUrl ?? ''
      currentBackUrl = ''
      showingBack = false
    }
    artImage.alt = data.name
    updateArt()
    backButton.hidden = historyStack.length === 0
    if (askJudgeButton) {
      askJudgeButton.hidden = !(deps.onAskJudge && currentCardId)
    }
    renderCardInspectDetailsInto(detailsContainer, data, {
      compact: false,
      onSelectCardId: (linkedId) => {
        renderCardById(linkedId, true)
      },
    })
  }

  function openByCardId(cardId: string): boolean {
    historyStack = []
    currentCardId = null
    if (!renderCardById(cardId, false)) return false
    if (!dialog.open) dialog.showModal()
    return true
  }

  function openWithData(data: CardInspectData): void {
    historyStack = []
    currentCardId = data.cardId ?? null
    renderData(data)
    if (!dialog.open) dialog.showModal()
  }

  function close(): void {
    if (dialog.open) dialog.close()
  }

  closeButton.addEventListener('click', close)
  backButton.addEventListener('click', () => {
    const prevId = historyStack.pop()
    if (prevId) renderCardById(prevId, false)
    backButton.hidden = historyStack.length === 0
    if (askJudgeButton) {
      askJudgeButton.hidden = !(deps.onAskJudge && currentCardId)
    }
  })
  flipButton.addEventListener('click', () => {
    showingBack = !showingBack
    updateArt()
  })
  askJudgeButton?.addEventListener('click', () => {
    const targetId = currentCardId
    close()
    if (targetId) deps.onAskJudge?.(targetId)
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close()
  })

  return {
    openByCardId,
    openWithData,
    close,
  }
}
