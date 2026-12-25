import { sanitizeCardImageUrl } from '../domain/card-lookup.ts'
import { renderCardInspectDetailsInto, type CardInspectData } from './card-inspect.ts'
import { isLandscapeCardFace } from './card-view.ts'

type CardInspectDetailsSource = CardInspectData | (() => CardInspectData | null) | null | undefined

export function createCardPreview() {
  let ctrlKeyHeld = false
  let dragging = false
  let destroyed = false
  let hoveredCard: HTMLElement | null = null
  let hoveredDetailsSource: CardInspectDetailsSource = null

  const preview = document.createElement('div')
  preview.className = 'battlefield-card-preview'
  preview.dataset.testid = 'card-preview'
  preview.setAttribute('popover', 'manual')
  preview.hidden = true
  preview.setAttribute('aria-hidden', 'true')

  const layout = document.createElement('div')
  layout.className = 'card-preview-layout'

  const image = document.createElement('img')
  image.alt = ''

  const infoPanel = document.createElement('aside')
  infoPanel.className = 'card-preview-info'
  infoPanel.dataset.testid = 'card-preview-info'
  infoPanel.hidden = true

  layout.append(image, infoPanel)
  preview.append(layout)
  document.body.append(preview)
  const supportsPopover = typeof preview.showPopover === 'function' && typeof preview.hidePopover === 'function'
  let usePopover = supportsPopover

  function syncInfoPanel(): void {
    const resolved = typeof hoveredDetailsSource === 'function'
      ? hoveredDetailsSource()
      : hoveredDetailsSource ?? null
    const isLandscape = hoveredCard?.dataset.landscapeCard === 'true' || isLandscapeCardFace(resolved)
    layout.classList.toggle('is-landscape', isLandscape)
    image.classList.toggle('is-landscape', isLandscape)
    if (resolved) {
      renderCardInspectDetailsInto(infoPanel, resolved, { compact: true })
      infoPanel.hidden = false
    } else {
      infoPanel.replaceChildren()
      infoPanel.hidden = true
    }
  }

  function refresh(): void {
    if (destroyed) return
    const visible = ctrlKeyHeld && !dragging && Boolean(hoveredCard?.isConnected)
    if (visible) {
      syncInfoPanel()
      preview.hidden = false
      if (usePopover && !preview.matches(':popover-open')) preview.showPopover()
    } else {
      if (usePopover && preview.matches(':popover-open')) preview.hidePopover()
      preview.hidden = true
    }
    preview.setAttribute('aria-hidden', String(!visible))
  }

  function setHoveredCard(
    element: HTMLElement,
    imageUrl: string,
    name: string,
    details?: CardInspectDetailsSource,
    options?: { ctrlKey?: boolean },
  ): void {
    if (options?.ctrlKey) ctrlKeyHeld = true
    hoveredCard = element
    hoveredDetailsSource = details ?? null
    image.src = sanitizeCardImageUrl(imageUrl)
    image.alt = name
    refresh()
  }

  let dragListenersAttached = false
  let dragTarget: EventTarget | null = null

  function detachDragListeners(): void {
    if (dragTarget) {
      dragTarget.removeEventListener('dragend', endDrag)
      dragTarget = null
    }
    dragListenersAttached = false
    window.removeEventListener('dragend', endDrag)
    window.removeEventListener('drop', endDrag)
    window.removeEventListener('pointerdown', endDrag)
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('pointercancel', endDrag)
    window.removeEventListener('pointermove', endDrag)
  }

  function attachDragListeners(target: EventTarget | null): void {
    if (dragTarget && dragTarget !== target) {
      dragTarget.removeEventListener('dragend', endDrag)
      dragTarget = null
    }
    if (target instanceof EventTarget) {
      // If the dragged node is detached during drop/re-render, `dragend` won't bubble to window.
      dragTarget = target
      target.addEventListener('dragend', endDrag, { once: true })
    }
    if (dragListenersAttached) return
    dragListenersAttached = true
    window.addEventListener('dragend', endDrag)
    window.addEventListener('drop', endDrag)
    window.addEventListener('pointerdown', endDrag)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    window.addEventListener('pointermove', endDrag)
  }

  function endDrag(): void {
    detachDragListeners()
    if (!dragging) return
    dragging = false
    refresh()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Control') {
      ctrlKeyHeld = true
      refresh()
    }
  }
  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.key === 'Control') {
      ctrlKeyHeld = false
      refresh()
    }
  }
  const onBlur = (): void => {
    ctrlKeyHeld = false
    dragging = false
    detachDragListeners()
    refresh()
  }
  const onDragStart = (event: DragEvent): void => {
    if (destroyed) return
    dragging = true
    attachDragListeners(event.target)
    refresh()
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('dragstart', onDragStart)

  return {
    attach(element: HTMLElement, imageUrl: string, name: string, details?: CardInspectDetailsSource): void {
      element.addEventListener('pointerenter', (event) => {
        dragging = false
        detachDragListeners()
        if ('ctrlKey' in event && (event as PointerEvent).ctrlKey) ctrlKeyHeld = true
        setHoveredCard(element, imageUrl, name, details)
      })
      element.addEventListener('pointerleave', () => {
        if (hoveredCard === element) {
          hoveredCard = null
          hoveredDetailsSource = null
          refresh()
        }
      })
    },
    getHoveredCard(): HTMLElement | null {
      return hoveredCard?.isConnected ? hoveredCard : null
    },
    setHoveredCard,
    setHost(host: HTMLElement | null): void {
      // Modern browsers with Popover API render `popover="manual"` on document.body
      // in the Top Layer above every open `showModal()` dialog without clipping by
      // dialog `transform` or `overflow: hidden`.
      if (supportsPopover) {
        if (preview.parentElement !== document.body) {
          if (preview.matches(':popover-open')) preview.hidePopover()
          usePopover = true
          preview.setAttribute('popover', 'manual')
          document.body.append(preview)
        }
        refresh()
        return
      }
      if (host) {
        usePopover = false
        preview.removeAttribute('popover')
        host.append(preview)
      } else {
        usePopover = false
        document.body.append(preview)
      }
      refresh()
    },
    clearWithin(container: HTMLElement): void {
      if (hoveredCard && container.contains(hoveredCard)) {
        hoveredCard = null
        hoveredDetailsSource = null
        refresh()
      }
    },
    destroy(): void {
      destroyed = true
      ctrlKeyHeld = false
      dragging = false
      detachDragListeners()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('dragstart', onDragStart)
      hoveredCard = null
      hoveredDetailsSource = null
      if (usePopover && preview.matches(':popover-open')) preview.hidePopover()
      preview.remove()
    },
    refresh,
  }
}