import type { Player, RulesStackObject, SeatSnapshot } from '../models.ts'
import { findCardAcrossSeats } from '../domain/card-lookup.ts'
import { getSeatLabel } from './table-view-model.ts'

type StackTargetSummary = {
  label: string
  cardId?: string
  seatId?: number
  stackObjectId?: string
}

type StackItemViewModel = {
  id: string
  order: number
  isTop: boolean
  label: string
  kind: RulesStackObject['kind']
  kindLabel: string
  controllerSeatId: number
  controllerName: string
  controllerColor: string
  imageUrl: string | null
  isFaceDown: boolean
  tags: string[]
  targets: StackTargetSummary[]
  sourceCardId: string | null
}

function findCardNameById(seats: readonly SeatSnapshot[], cardId: string): string | null {
  return findCardAcrossSeats(seats, cardId)?.card.name ?? null
}

export function buildStackItemViewModels(
  stack: readonly RulesStackObject[],
  seats: readonly SeatSnapshot[],
  players: readonly Player[],
): StackItemViewModel[] {
  const seatById = new Map(seats.map((seat) => [seat.id, seat]))
  const stackById = new Map(stack.map((item, idx) => [item.id, { item, order: idx + 1 }]))
  const total = stack.length

  // Return in LIFO resolution order (top of stack first).
  return [...stack].reverse().map((item, reverseIndex) => {
    const order = total - reverseIndex
    const controllerSeat = seatById.get(item.controllerSeatId) ?? { id: item.controllerSeatId, playerName: null }
    const controllerName = getSeatLabel(controllerSeat, players)
    const controllerColor = players[item.controllerSeatId - 1]?.color ?? 'mint'
    const snapshot = item.cardSnapshot as {
      isMorphedFaceDown?: boolean
      isDisguisedFaceDown?: boolean
      isManifestedFaceDown?: boolean
      isCloakedFaceDown?: boolean
      isIllusionaryMaskFaceDown?: boolean
      faceDown?: boolean
      imageUrl?: string
    } | null | undefined
    const isFaceDown = item.morphCast === true
      || item.disguiseCast === true
      || Boolean(snapshot?.isMorphedFaceDown)
      || Boolean(snapshot?.isDisguisedFaceDown)
      || Boolean(snapshot?.isManifestedFaceDown)
      || Boolean(snapshot?.isCloakedFaceDown)
      || Boolean(snapshot?.isIllusionaryMaskFaceDown)
      || Boolean(snapshot?.faceDown)
      || snapshot?.imageUrl === '/card-back.webp'
    const imageUrl = isFaceDown
      ? '/card-back.webp'
      : item.cardSnapshot
        ? (item.cardSnapshot.isTransformed && item.cardSnapshot.backImageUrl
          ? item.cardSnapshot.backImageUrl
          : item.cardSnapshot.imageUrl) || null
        : null

    const kindLabel = item.spellCopy || item.epicCopy
      ? 'Copy'
      : item.kind === 'spell'
        ? 'Spell'
        : item.kind === 'triggeredAbility'
          ? 'Trigger'
          : 'Ability'

    const tags: string[] = []
    if (typeof item.xValue === 'number') tags.push(`X=${item.xValue}`)
    if (item.morphCast) tags.push('Morph')
    if (item.disguiseCast) tags.push('Disguise')
    if (item.buybackPaid) tags.push('Buyback')
    if (item.blitzPaid) tags.push('Blitz')
    if (item.dashPaid) tags.push('Dash')
    if (item.warpPaid) tags.push('Warp')
    if (item.bestowPaid) tags.push('Bestow')
    if (item.harmonizePaid) tags.push('Harmonize')
    if (item.reboundOnResolve) tags.push('Rebound')
    if (item.impendingPaid) tags.push('Impending')
    if (typeof item.squadCount === 'number' && item.squadCount > 0) tags.push(`Squad ×${item.squadCount}`)

    const targets: StackTargetSummary[] = []
    for (const target of item.targets ?? []) {
      if (target.cardId) {
        const cardName = findCardNameById(seats, target.cardId) ?? 'Permanent'
        targets.push({ label: cardName, cardId: target.cardId })
      } else if (target.stackObjectId) {
        const targetStack = stackById.get(target.stackObjectId)
        targets.push({
          label: targetStack ? `#${targetStack.order} ${targetStack.item.label}` : 'Stack spell',
          stackObjectId: target.stackObjectId,
        })
      } else {
        const targetSeatId = target.targetSeatId ?? target.seatId
        if (typeof targetSeatId === 'number') {
          const targetSeat = seatById.get(targetSeatId) ?? { id: targetSeatId, playerName: null }
          targets.push({ label: getSeatLabel(targetSeat, players), seatId: targetSeatId })
        }
      }
    }

    return {
      id: item.id,
      order,
      isTop: reverseIndex === 0,
      label: item.label,
      kind: item.kind,
      kindLabel,
      controllerSeatId: item.controllerSeatId,
      controllerName,
      controllerColor,
      imageUrl,
      isFaceDown,
      tags,
      targets,
      sourceCardId: item.sourceCardId,
    }
  })
}

type StackPanelControllerOptions = {
  panel: HTMLElement
  list: HTMLElement
  countBadge: HTMLElement
  toggleButton: HTMLButtonElement
  closeButton: HTMLButtonElement
  cardPreview: {
    attach(element: HTMLElement, imageUrl: string, name: string): void
    clearWithin(container: HTMLElement): void
    refresh(): void
  }
  onHighlightTargetCards?: (cardIds: string[]) => void
  onStackItemContextMenu?: (event: MouseEvent, element: HTMLElement, item: StackItemViewModel) => void
  onAskJudge?: (item: StackItemViewModel) => void
}

export function createStackPanelController(options: StackPanelControllerOptions) {
  let userCollapsedForNonEmpty = false
  let manualOpenWhenEmpty = false
  let lastStackCount = 0

  function setPanelVisible(visible: boolean): void {
    options.panel.hidden = !visible
    options.toggleButton.setAttribute('aria-expanded', String(visible))
    options.toggleButton.classList.toggle('is-open', visible)
  }

  options.toggleButton.addEventListener('click', () => {
    const currentlyOpen = !options.panel.hidden
    if (lastStackCount > 0) {
      userCollapsedForNonEmpty = currentlyOpen
      setPanelVisible(!currentlyOpen)
    } else {
      manualOpenWhenEmpty = !currentlyOpen
      setPanelVisible(!currentlyOpen)
    }
  })

  options.closeButton.addEventListener('click', () => {
    if (lastStackCount > 0) userCollapsedForNonEmpty = true
    manualOpenWhenEmpty = false
    setPanelVisible(false)
  })

  return {
    render(stack: readonly RulesStackObject[], seats: readonly SeatSnapshot[], players: readonly Player[], rulesEnabled: boolean): void {
      const items = rulesEnabled ? buildStackItemViewModels(stack, seats, players) : []
      const count = items.length

      if (count === 0) {
        userCollapsedForNonEmpty = false
      } else if (lastStackCount === 0) {
        // Automatically reveal the stack panel when the first spell/ability hits the stack.
        userCollapsedForNonEmpty = false
        manualOpenWhenEmpty = false
      }
      lastStackCount = count

      options.countBadge.textContent = String(count)
      options.countBadge.hidden = count === 0
      options.toggleButton.classList.toggle('has-items', count > 0)
      options.toggleButton.setAttribute('aria-label', count > 0 ? `Stack (${count} ${count === 1 ? 'item' : 'items'})` : 'Stack (empty)')

      const shouldShow = count > 0 ? !userCollapsedForNonEmpty : manualOpenWhenEmpty
      setPanelVisible(shouldShow)

      options.cardPreview.clearWithin(options.list)
      options.onHighlightTargetCards?.([])

      if (count === 0) {
        const empty = document.createElement('p')
        empty.className = 'stack-panel-empty'
        empty.textContent = rulesEnabled
          ? 'The stack is empty.'
          : 'Enable Rules to cast spells onto the stack.'
        options.list.replaceChildren(empty)
        return
      }

      const nodes = items.map((item) => {
        const card = document.createElement('article')
        card.className = `stack-item${item.isTop ? ' is-top' : ''}`
        card.dataset.stackItemId = item.id
        card.dataset.testid = 'stack-item'
        card.style.setProperty('--seat-color', `var(--${item.controllerColor})`)
        card.setAttribute('aria-label', `Stack item ${item.order}: ${item.label}, controlled by ${item.controllerName}`)

        const artWrap = document.createElement('div')
        artWrap.className = 'stack-item-art'
        if (item.imageUrl) {
          const img = document.createElement('img')
          img.src = item.imageUrl
          img.alt = item.isFaceDown ? 'Face-down spell' : item.label
          img.draggable = false
          artWrap.append(img)
          options.cardPreview.attach(card, item.imageUrl, item.isFaceDown ? 'Face-down spell' : item.label)
        } else {
          const placeholder = document.createElement('span')
          placeholder.className = 'stack-item-art-fallback'
          placeholder.textContent = item.kindLabel[0]
          artWrap.append(placeholder)
        }

        const body = document.createElement('div')
        body.className = 'stack-item-body'

        const metaRow = document.createElement('div')
        metaRow.className = 'stack-item-meta'
        const orderBadge = document.createElement('span')
        orderBadge.className = 'stack-item-order'
        orderBadge.textContent = item.isTop ? `#${item.order} · Next` : `#${item.order}`
        const kindBadge = document.createElement('span')
        kindBadge.className = `stack-item-kind stack-kind-${item.kind}`
        kindBadge.textContent = item.kindLabel
        metaRow.append(orderBadge, kindBadge)
        if (options.onAskJudge && !item.isFaceDown) {
          const judgeBtn = document.createElement('button')
          judgeBtn.type = 'button'
          judgeBtn.className = 'stack-item-judge-btn'
          judgeBtn.dataset.testid = 'stack-ask-judge'
          judgeBtn.textContent = 'Ask Judge'
          judgeBtn.addEventListener('click', (event) => {
            event.stopPropagation()
            options.onAskJudge?.(item)
          })
          metaRow.append(judgeBtn)
        }

        const title = document.createElement('div')
        title.className = 'stack-item-title'
        title.textContent = item.label

        const controller = document.createElement('div')
        controller.className = 'stack-item-controller'
        const dot = document.createElement('span')
        dot.className = 'stack-controller-dot'
        dot.setAttribute('aria-hidden', 'true')
        const controllerText = document.createElement('span')
        controllerText.textContent = item.controllerName
        controller.append(dot, controllerText)

        body.append(metaRow, title, controller)

        if (item.tags.length > 0) {
          const tagRow = document.createElement('div')
          tagRow.className = 'stack-item-tags'
          for (const tag of item.tags) {
            const chip = document.createElement('span')
            chip.className = 'stack-item-tag'
            chip.textContent = tag
            tagRow.append(chip)
          }
          body.append(tagRow)
        }

        if (item.targets.length > 0) {
          const targetsRow = document.createElement('div')
          targetsRow.className = 'stack-item-targets'
          for (const target of item.targets) {
            const targetPill = document.createElement('span')
            targetPill.className = 'stack-target-pill'
            targetPill.textContent = `→ ${target.label}`
            targetsRow.append(targetPill)
          }
          body.append(targetsRow)
        }

        const targetCardIds = item.targets
          .map((t) => t.cardId)
          .filter((id): id is string => typeof id === 'string')
        if (targetCardIds.length > 0 && options.onHighlightTargetCards) {
          card.addEventListener('pointerenter', () => options.onHighlightTargetCards?.(targetCardIds))
          card.addEventListener('pointerleave', () => options.onHighlightTargetCards?.([]))
        }

        if (options.onStackItemContextMenu) {
          card.addEventListener('contextmenu', (event) => {
            options.onStackItemContextMenu?.(event, card, item)
          })
        }

        card.append(artWrap, body)
        return card
      })

      options.list.replaceChildren(...nodes)
      options.cardPreview.refresh()
    },
    isOpen(): boolean {
      return !options.panel.hidden
    },
  }
}
