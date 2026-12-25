import type { SeatSnapshot, ServerResponse, TurnState } from '../models.ts'
import type { CardInspectData } from '../domain/card-inspect-model.ts'
import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import type { TableSocket } from '../services/socket.ts'
import type { createCardPreview } from './card-preview.ts'
import { isLandscapeCardFace } from './card-view.ts'

type CardPreview = ReturnType<typeof createCardPreview>

export type PlanechaseAndSubgameHudParams = {
  turnState: TurnState
  seats?: SeatSnapshot[]
  mine: SeatSnapshot | undefined
  isConnected: boolean
  isReadOnly?: boolean
  socket: TableSocket
  cardPreview?: CardPreview
  getSeatDisplayName?: (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string
}

function buildPlanarInspectData(plane: NonNullable<TurnState['activePlanes']>[number]): CardInspectData {
  return {
    cardId: plane.id,
    name: plane.name,
    zoneLabel: 'Active Plane · Command Zone',
    imageUrl: plane.imageUrl ?? '',
    frontImageUrl: plane.imageUrl ?? '',
    currentTypeLine: plane.type_line,
    printedTypeLine: plane.type_line,
    faces: [{
      name: plane.name,
      typeLine: plane.type_line,
      oracleText: plane.oracle_text,
      imageUrl: plane.imageUrl,
    }],
    affectingThis: [],
    affectedByThis: [],
  }
}

export function renderPlanechaseAndSubgameHud({
  turnState,
  seats = [],
  mine,
  isConnected,
  isReadOnly = false,
  socket,
  cardPreview,
  getSeatDisplayName = (s) => s.playerName || `Seat ${s.id}`,
}: PlanechaseAndSubgameHudParams): void {
  const subgameBanner = document.querySelector<HTMLElement>('#subgame-banner')
  const depth = turnState.subgameDepth ?? 0
  document.body.classList.toggle('is-subgame-active', depth > 0)
  document.body.classList.toggle('is-subgame-nested', depth >= 2)

  const togglePlanechaseBtn = document.querySelector<HTMLButtonElement>('#toggle-planechase')
  const togglePlanechaseDeckBtn = document.querySelector<HTMLButtonElement>('#toggle-planechase-deck-mode')
  const planechaseEnabled = turnState.planechaseEnabled === true
  const planechaseShared = turnState.planechaseSharedDeck !== false
  if (togglePlanechaseBtn) {
    togglePlanechaseBtn.textContent = planechaseEnabled ? 'Planechase: On' : 'Planechase: Off'
    togglePlanechaseBtn.setAttribute('aria-pressed', planechaseEnabled ? 'true' : 'false')
    togglePlanechaseBtn.classList.toggle('is-active', planechaseEnabled)
    togglePlanechaseBtn.disabled = isReadOnly || !mine || turnState.gameStarted === true
  }
  if (togglePlanechaseDeckBtn) {
    togglePlanechaseDeckBtn.hidden = !planechaseEnabled
    togglePlanechaseDeckBtn.textContent = planechaseShared ? 'Planar Deck: Shared' : 'Planar Deck: Per-Player'
    togglePlanechaseDeckBtn.disabled = isReadOnly || !mine || turnState.gameStarted === true
  }

  const planechaseBanner = document.querySelector<HTMLElement>('#planechase-banner')
  const activePlanes = turnState.activePlanes ?? []
  const showPlanechaseBanner = planechaseEnabled && turnState.gameStarted === true && activePlanes.length > 0
  if (planechaseBanner) {
    planechaseBanner.hidden = !showPlanechaseBanner
    let latestPlaneForPreview = activePlanes[0] ?? null
    ;(planechaseBanner as HTMLElement & { __activePlane?: typeof latestPlaneForPreview }).__activePlane = latestPlaneForPreview
    if (cardPreview && planechaseBanner.dataset.previewBound !== 'true') {
      planechaseBanner.dataset.previewBound = 'true'
      planechaseBanner.dataset.landscapeCard = 'true'
      planechaseBanner.addEventListener('pointerenter', (event) => {
        const active = (planechaseBanner as HTMLElement & { __activePlane?: typeof latestPlaneForPreview }).__activePlane
        if (!active?.imageUrl) return
        const ctrlHeld = 'ctrlKey' in event && (event as MouseEvent).ctrlKey === true
        planechaseBanner.dataset.landscapeCard = String(isLandscapeCardFace(active))
        cardPreview.setHoveredCard(
          planechaseBanner,
          active.imageUrl,
          active.name,
          () => {
            const cur = (planechaseBanner as HTMLElement & { __activePlane?: typeof latestPlaneForPreview }).__activePlane
            return cur ? buildPlanarInspectData(cur) : null
          },
          { ctrlKey: ctrlHeld },
        )
      })
      planechaseBanner.addEventListener('pointerleave', () => {
        if (cardPreview.getHoveredCard() === planechaseBanner) {
          cardPreview.clearWithin(planechaseBanner)
        }
      })
    } else if (cardPreview && cardPreview.getHoveredCard() === planechaseBanner) {
      if (latestPlaneForPreview?.imageUrl) {
        planechaseBanner.dataset.landscapeCard = String(isLandscapeCardFace(latestPlaneForPreview))
        cardPreview.setHoveredCard(
          planechaseBanner,
          latestPlaneForPreview.imageUrl,
          latestPlaneForPreview.name,
          () => buildPlanarInspectData(latestPlaneForPreview),
        )
      } else {
        cardPreview.clearWithin(planechaseBanner)
      }
    }
    if (showPlanechaseBanner) {
      const currentPlane = activePlanes[0]
      const labelEl = planechaseBanner.querySelector<HTMLElement>('#planechase-banner-label')
      if (labelEl) {
        const deckRemaining = turnState.planarDeckCount ?? 0
        const namesLabel = activePlanes.length > 1
          ? `PLANES: ${activePlanes.map((p) => p.name).join(' & ')}`
          : `PLANE: ${currentPlane.name} (${currentPlane.type_line})`
        labelEl.textContent = `${namesLabel} · Deck ${deckRemaining}`
        labelEl.title = 'Hold Ctrl while hovering to view active Plane card'
      }
      const choiceChipsEl = planechaseBanner.querySelector<HTMLElement>('#planechase-choice-chips')
      if (choiceChipsEl) {
        const rawChoices = turnState.planarPlayerChoices ?? {}
        const choiceEntries = Object.entries(rawChoices).filter(([, val]) => val === 'greenAnchor' || val === 'redWaterfall')
        choiceChipsEl.replaceChildren()
        choiceChipsEl.hidden = choiceEntries.length === 0
        for (const [rawSeatId, choiceVal] of choiceEntries) {
          const seatId = Number(rawSeatId)
          const seat = seats.find((s) => s.id === seatId)
          if (seat?.isEliminated) continue
          const playerName = seat ? getSeatDisplayName(seat) : `Seat ${seatId}`
          const isGreen = choiceVal === 'greenAnchor'
          const chip = document.createElement('span')
          chip.className = `planechase-choice-chip ${isGreen ? 'is-green-anchor' : 'is-red-waterfall'}`
          chip.textContent = `${playerName}: ${isGreen ? '⚓ +1 Land' : '🌊 +2/+0 Haste'}`
          chip.title = isGreen
            ? `${playerName} chose Green Anchor (may play an additional land each turn)`
            : `${playerName} chose Red Waterfall (creatures get +2/+0 and have haste)`
          choiceChipsEl.append(chip)
        }
      }
      const dieBadge = planechaseBanner.querySelector<HTMLElement>('#planechase-die-badge')
      if (dieBadge) {
        const lastRoll = turnState.lastPlanarDieRoll
        if (lastRoll) {
          dieBadge.hidden = false
          dieBadge.textContent = lastRoll.face === 'planeswalk'
            ? 'Last Roll: Planeswalk'
            : lastRoll.face === 'chaos'
              ? 'Last Roll: Chaos!'
              : 'Last Roll: Blank'
        } else {
          dieBadge.hidden = true
        }
      }
      const rollBtn = planechaseBanner.querySelector<HTMLButtonElement>('#planechase-roll-die-btn')
      if (rollBtn) {
        const nextCost = Math.max(0, turnState.planarDieRollsThisTurn ?? 0)
        rollBtn.textContent = nextCost === 0 ? 'Roll Planar Die (Free)' : `Roll Planar Die ({${nextCost}})`
        const isMyMain = Boolean(
          mine
          && turnState.activeSeatId === mine.id
          && (turnState.prioritySeatId === null || turnState.prioritySeatId === mine.id)
          && (turnState.step === 'precombatMain' || turnState.step === 'postcombatMain')
          && (turnState.stack?.length ?? 0) === 0
          && !turnState.gameOver,
        )
        rollBtn.disabled = isReadOnly || !isMyMain
      }
      const inspectBtn = planechaseBanner.querySelector<HTMLButtonElement>('#planechase-inspect-btn')
      if (inspectBtn) {
        inspectBtn.onclick = () => {
          const dialog = document.querySelector<HTMLDialogElement>('#planechase-dialog')
          const body = document.querySelector<HTMLElement>('#planechase-dialog-body')
          const closeBtn = document.querySelector<HTMLButtonElement>('#planechase-dialog-close')
          if (!dialog || !body) return
          body.replaceChildren()
          for (const plane of activePlanes) {
            const cardWrap = document.createElement('article')
            cardWrap.className = 'planechase-card-detail'
            const landscape = isLandscapeCardFace(plane)
            if (landscape) cardWrap.classList.add('is-landscape')
            if (plane.imageUrl) {
              const imgWrap = document.createElement('div')
              imgWrap.className = `planechase-card-image-wrap${landscape ? ' is-landscape' : ''}`
              const img = document.createElement('img')
              img.className = `planechase-card-image${landscape ? ' is-landscape' : ''}`
              img.src = sanitizeCardImageUrl(plane.imageUrl)
              img.alt = plane.name
              if (landscape) img.dataset.landscapeCard = 'true'
              cardPreview?.attach(img, plane.imageUrl, plane.name, () => buildPlanarInspectData(plane))
              imgWrap.append(img)
              cardWrap.append(imgWrap)
            }
            const meta = document.createElement('div')
            meta.className = 'planechase-card-meta'
            const h3 = document.createElement('h3')
            h3.textContent = plane.name
            const typeLine = document.createElement('p')
            typeLine.className = 'planechase-card-type'
            typeLine.textContent = plane.type_line
            const oracle = document.createElement('p')
            oracle.className = 'planechase-card-oracle'
            oracle.textContent = plane.oracle_text || 'No oracle text.'
            meta.append(h3, typeLine, oracle)
            cardWrap.append(meta)
            body.append(cardWrap)
          }
          if (closeBtn) closeBtn.onclick = () => dialog.close()
          if (!dialog.open) dialog.showModal()
        }
      }
    }
  }

  if (subgameBanner) {
    subgameBanner.hidden = depth <= 0
    if (depth > 0) {
      const labelEl = subgameBanner.querySelector<HTMLElement>('#subgame-banner-label')
      if (labelEl) {
        labelEl.textContent = `SUBGAME (Depth ${depth}) — ${turnState.subgameSourceName ?? 'Subgame'} · Starting life ${turnState.subgameStartingLife ?? 40}`
      }
      const peekBtn = subgameBanner.querySelector<HTMLButtonElement>('#subgame-peek-parent-btn')
      const parentBoards = turnState.subgameParentBoards ?? []
      if (peekBtn) {
        peekBtn.hidden = parentBoards.length === 0
        peekBtn.onclick = () => {
          const dialog = document.querySelector<HTMLDialogElement>('#parent-board-dialog')
          const body = document.querySelector<HTMLElement>('#parent-board-body')
          const closeBtn = document.querySelector<HTMLButtonElement>('#parent-board-close')
          if (!dialog || !body) return
          body.replaceChildren()
          for (const board of [...parentBoards].reverse()) {
            const section = document.createElement('section')
            section.className = 'parent-board-level'
            const h3 = document.createElement('h3')
            h3.className = 'parent-board-level-title'
            h3.textContent = `${board.label} · Turn ${board.turnNumber} (paused by ${board.sourceName})`
            section.append(h3)
            const grid = document.createElement('div')
            grid.className = 'parent-board-seats-grid'
            for (const s of board.seats) {
              const seatBox = document.createElement('div')
              seatBox.className = `parent-board-seat${s.isEliminated ? ' is-eliminated' : ''}`
              const header = document.createElement('div')
              header.className = 'parent-board-seat-header'
              header.textContent = `${s.playerName} — Life ${s.lifeTotal}${s.poisonCounters > 0 ? ` · P ${s.poisonCounters}` : ''}${s.ticketCounters > 0 ? ` · TK ${s.ticketCounters}` : ''}${s.isEliminated ? ' (Eliminated)' : ''}`
              const zones = document.createElement('div')
              zones.className = 'parent-board-seat-zones'
              zones.textContent = `Hand: ${s.handCount} · Library: ${s.deckCount} · Graveyard: ${s.graveyardCount}`
              seatBox.append(header, zones)
              const ul = document.createElement('ul')
              ul.className = 'parent-board-bf-list'
              if (s.battlefieldCards.length === 0) {
                const empty = document.createElement('li')
                empty.className = 'parent-board-empty'
                empty.textContent = 'No permanents on battlefield'
                ul.append(empty)
              } else {
                for (const perm of s.battlefieldCards) {
                  const li = document.createElement('li')
                  li.textContent = `${perm.name}${perm.tapped ? ' (Tapped)' : ''}`
                  ul.append(li)
                }
              }
              seatBox.append(ul)
              grid.append(seatBox)
            }
            section.append(grid)
            body.append(section)
          }
          if (closeBtn) closeBtn.onclick = () => dialog.close()
          if (!dialog.open) dialog.showModal()
        }
      }
      const concedeBtn = subgameBanner.querySelector<HTMLButtonElement>('#subgame-concede-btn')
      if (concedeBtn) {
        concedeBtn.disabled = isReadOnly || !isConnected || !mine || mine.isEliminated
        concedeBtn.onclick = () => {
          if (isReadOnly || !socket.connected || !mine || mine.isEliminated) return
          socket.emit('concede-subgame', (res?: ServerResponse) => {
            if (res && !res.ok && res.error) {
              console.warn('Concede subgame failed:', res.error)
            }
          })
        }
      }
    }
  }
}

export function renderSeatSupplementalHud(seat: SeatSnapshot): void {
  const stickerBtn = document.querySelector<HTMLButtonElement>(`[data-sticker-sheets-btn="${seat.id}"]`)
  if (stickerBtn) {
    const sheets = seat.stickerSheets ?? []
    stickerBtn.hidden = sheets.length === 0
    const placedCount = sheets.reduce((n, sh) => n + sh.stickers.filter((s) => Boolean(s.placedOnCardId)).length, 0)
    stickerBtn.textContent = placedCount > 0 ? `Stickers (${placedCount})` : 'Stickers'
    stickerBtn.onclick = () => {
      const dialog = document.querySelector<HTMLDialogElement>('#sticker-sheets-dialog')
      const title = document.querySelector<HTMLElement>('#sticker-sheets-title')
      const grid = document.querySelector<HTMLElement>('#sticker-sheets-grid')
      const closeBtn = document.querySelector<HTMLButtonElement>('#sticker-sheets-close')
      if (!dialog || !grid) return
      if (title) title.textContent = `${seat.playerName ?? `Seat ${seat.id}`}'s Sticker Sheets (${seat.ticketCounters ?? 0} {TK})`
      grid.replaceChildren()
      for (const sheet of sheets) {
        const cardEl = document.createElement('div')
        cardEl.className = 'sticker-sheet-card'
        const h3 = document.createElement('h3')
        h3.className = 'sticker-sheet-name'
        h3.textContent = sheet.name
        cardEl.append(h3)
        const list = document.createElement('ul')
        list.className = 'sticker-sheet-list'
        for (const s of sheet.stickers) {
          const li = document.createElement('li')
          li.className = `sticker-sheet-item is-${s.kind}${s.placedOnCardId ? ' is-placed' : ''}`
          const kindTag = document.createElement('span')
          kindTag.className = `sticker-kind-tag is-${s.kind}`
          kindTag.textContent = s.kind === 'pt' ? 'P/T' : s.kind.toUpperCase()
          const textSpan = document.createElement('span')
          textSpan.className = 'sticker-item-text'
          textSpan.textContent = s.text
          const metaSpan = document.createElement('span')
          metaSpan.className = 'sticker-item-meta'
          metaSpan.textContent = s.placedOnCardId
            ? `On ${s.placedOnCardName ?? 'card'}`
            : s.cost > 0 ? `${s.cost} TK` : 'Free'
          li.append(kindTag, textSpan, metaSpan)
          list.append(li)
        }
        cardEl.append(list)
        grid.append(cardEl)
      }
      if (closeBtn) closeBtn.onclick = () => dialog.close()
      if (!dialog.open) dialog.showModal()
    }
  }

  const attractionsBtn = document.querySelector<HTMLButtonElement>(`[data-attractions-btn="${seat.id}"]`)
  if (attractionsBtn) {
    const openAttractions = seat.battlefieldCards.filter((c) => /\bAttraction\b/i.test(c.type_line ?? ''))
    const deckCount = seat.attractionPileCount ?? seat.attractionPile?.length ?? 0
    const junkyard = seat.junkyardCards ?? []
    const hasAny = openAttractions.length > 0 || deckCount > 0 || junkyard.length > 0
    attractionsBtn.hidden = !hasAny
    const rollTag = seat.lastAttractionRoll ? ` · d6:${seat.lastAttractionRoll.result}` : ''
    attractionsBtn.textContent = `Attractions (${openAttractions.length}/${deckCount})${rollTag}`
    attractionsBtn.onclick = () => {
      const dialog = document.querySelector<HTMLDialogElement>('#attractions-dialog')
      const title = document.querySelector<HTMLElement>('#attractions-dialog-title')
      const body = document.querySelector<HTMLElement>('#attractions-dialog-body')
      const closeBtn = document.querySelector<HTMLButtonElement>('#attractions-dialog-close')
      if (!dialog || !body) return
      if (title) title.textContent = `${seat.playerName ?? `Seat ${seat.id}`}'s Attractions`
      body.replaceChildren()

      if (seat.lastAttractionRoll) {
        const banner = document.createElement('div')
        banner.className = 'attractions-roll-banner'
        const hitCount = seat.lastAttractionRoll.visitedCardIds.length
        banner.textContent = `Last Visit Roll (Turn ${seat.lastAttractionRoll.turnNumber}): rolled ${seat.lastAttractionRoll.result} — ${hitCount} Attraction${hitCount === 1 ? '' : 's'} visited`
        body.append(banner)
      }

      const openHeading = document.createElement('h3')
      openHeading.className = 'attractions-section-title'
      openHeading.textContent = `Open on Battlefield (${openAttractions.length}) · Attraction Deck: ${deckCount} remaining`
      body.append(openHeading)

      if (openAttractions.length > 0) {
        const grid = document.createElement('div')
        grid.className = 'attractions-cards-grid'
        for (const attr of openAttractions) {
          const tile = document.createElement('div')
          tile.className = `attraction-tile${attr.visitedThisTurn ? ' is-visited' : ''}`
          const header = document.createElement('div')
          header.className = 'attraction-tile-header'
          const nameEl = document.createElement('strong')
          nameEl.textContent = attr.name
          const lightsRow = document.createElement('div')
          lightsRow.className = 'attraction-tile-lights'
          const lit = new Set(attr.attractionLights ?? [])
          for (let n = 1; n <= 6; n += 1) {
            const bulb = document.createElement('span')
            bulb.className = `attraction-bulb${lit.has(n) ? ' is-lit' : ''}`
            bulb.textContent = String(n)
            lightsRow.append(bulb)
          }
          header.append(nameEl, lightsRow)
          const text = document.createElement('p')
          text.className = 'attraction-tile-text'
          text.textContent = attr.oracle_text || 'Visit ability'
          tile.append(header, text)
          if (attr.myraImprintedCardName) {
            const imp = document.createElement('div')
            imp.className = 'attraction-tile-imprint'
            imp.textContent = `Midway imprinted: ${attr.myraImprintedCardName}`
            tile.append(imp)
          }
          grid.append(tile)
        }
        body.append(grid)
      }

      if (junkyard.length > 0) {
        const junkHeading = document.createElement('h3')
        junkHeading.className = 'attractions-section-title'
        junkHeading.textContent = `Junkyard (${junkyard.length})`
        body.append(junkHeading)
        const ul = document.createElement('ul')
        ul.className = 'attractions-junkyard-list'
        for (const card of junkyard) {
          const li = document.createElement('li')
          li.textContent = card.name
          ul.append(li)
        }
        body.append(ul)
      }

      if (closeBtn) closeBtn.onclick = () => dialog.close()
      if (!dialog.open) dialog.showModal()
    }
  }
}
