import type { SeatSnapshot, TurnState } from '../models.ts'
import { findCardAcrossSeats, sanitizeCardImageUrl, type SeatCardZone } from '../domain/card-lookup.ts'
import {
  buildCardInspectData,
  type CardInspectData,
  type CardInspectFace,
  type CardInspectRelation,
  type InspectableCard,
} from '../domain/card-inspect-model.ts'
import { isLandscapeCardFace } from './card-view.ts'

export {
  buildCardInspectData,
  type CardInspectData,
  type CardInspectFace,
  type CardInspectRelation,
  type InspectableCard,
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
  let currentData: CardInspectData | null = null

  function updateArt(): void {
    const activeUrl = showingBack && currentBackUrl ? currentBackUrl : currentFrontUrl
    artImage.src = activeUrl ? sanitizeCardImageUrl(activeUrl) : ''
    artImage.hidden = !activeUrl
    const landscape = Boolean(
      activeUrl
      && currentData
      && isLandscapeCardFace({ ...currentData, isTransformed: showingBack }),
    )
    artImage.classList.toggle('is-landscape', landscape)
    artImage.parentElement?.classList.toggle('is-landscape', landscape)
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
    currentData = data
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
