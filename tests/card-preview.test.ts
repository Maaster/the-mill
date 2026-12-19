// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCardPreview } from '../src/ui/card-preview.ts'

describe('card preview', () => {
  let card: HTMLImageElement
  let cardContainer: HTMLDivElement
  let preview: ReturnType<typeof createCardPreview>
  let previewElement: HTMLElement
  let previewImage: HTMLImageElement

  beforeEach(() => {
    document.body.replaceChildren()
    cardContainer = document.createElement('div')
    card = document.createElement('img')
    cardContainer.append(card)
    document.body.append(cardContainer)
    preview = createCardPreview()
    previewElement = document.querySelector<HTMLElement>('.battlefield-card-preview')!
    previewImage = previewElement.querySelector('img')!
    preview.attach(card, 'https://cards.scryfall.io/normal/card.jpg', 'Test Card')
  })

  afterEach(() => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }))
    document.body.replaceChildren()
  })

  it('shows the hovered card when Ctrl is held and hides on key release', () => {
    card.dispatchEvent(new Event('pointerenter'))
    expect(previewElement.hidden).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)
    expect(previewImage.src).toBe('https://cards.scryfall.io/normal/card.jpg')
    expect(previewImage.alt).toBe('Test Card')

    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }))
    expect(previewElement.hidden).toBe(true)
  })

  it('hides the enlarged preview while dragging and restores it afterward', () => {
    card.dispatchEvent(new Event('pointerenter'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)

    card.dispatchEvent(new Event('dragstart', { bubbles: true }))
    expect(previewElement.hidden).toBe(true)

    card.dispatchEvent(new Event('dragend', { bubbles: true }))
    expect(previewElement.hidden).toBe(false)
  })

  it('hides when the pointer leaves the card or its container is cleared', () => {
    card.dispatchEvent(new Event('pointerenter'))
    expect(preview.getHoveredCard()).toBe(card)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)

    card.dispatchEvent(new Event('pointerleave'))
    expect(previewElement.hidden).toBe(true)
    expect(preview.getHoveredCard()).toBe(null)

    card.dispatchEvent(new Event('pointerenter'))
    expect(previewElement.hidden).toBe(false)
    preview.clearWithin(cardContainer)
    expect(previewElement.hidden).toBe(true)
    expect(preview.getHoveredCard()).toBe(null)
  })

  it('can restore the same hovered card after its element is replaced', () => {
    const replacement = document.createElement('a')
    document.body.append(replacement)

    card.dispatchEvent(new Event('pointerenter'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    preview.clearWithin(cardContainer)
    preview.setHoveredCard(replacement, 'https://cards.scryfall.io/normal/back.jpg', 'Test Card back')

    expect(preview.getHoveredCard()).toBe(replacement)
    expect(previewImage.src).toBe('https://cards.scryfall.io/normal/back.jpg')
    expect(previewElement.hidden).toBe(false)
  })

  it('shows immediately when pointer enters while Ctrl is already held', () => {
    const event = new MouseEvent('pointerenter', { ctrlKey: true })
    card.dispatchEvent(event)
    expect(previewElement.hidden).toBe(false)
    expect(previewImage.src).toBe('https://cards.scryfall.io/normal/card.jpg')
  })

  it('recovers Ctrl-zoom when the dragged card is detached before dragend', () => {
    card.dispatchEvent(new Event('pointerenter'))
    card.dispatchEvent(new Event('dragstart', { bubbles: true }))
    // Simulate table re-render removing the dragged card before dragend fires.
    card.remove()
    card.dispatchEvent(new Event('dragend', { bubbles: true }))

    const nextCard = document.createElement('img')
    cardContainer.append(nextCard)
    preview.attach(nextCard, 'https://cards.scryfall.io/normal/next.jpg', 'Next Card')
    nextCard.dispatchEvent(new Event('pointerenter'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)
    expect(previewImage.src).toBe('https://cards.scryfall.io/normal/next.jpg')
  })

  it('recovers Ctrl-zoom after drop or pointer movement even if dragend never fires', () => {
    card.dispatchEvent(new Event('pointerenter'))
    card.dispatchEvent(new Event('dragstart', { bubbles: true }))
    window.dispatchEvent(new Event('drop'))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)

    card.dispatchEvent(new Event('dragstart', { bubbles: true }))
    expect(previewElement.hidden).toBe(true)
    window.dispatchEvent(new Event('pointermove'))
    expect(previewElement.hidden).toBe(false)
  })

  it('renders optional Oracle & active-effects side panel during Ctrl-zoom when details are provided', () => {
    const infoPanel = previewElement.querySelector<HTMLElement>('[data-testid="card-preview-info"]')!
    expect(infoPanel.hidden).toBe(true)

    const detailedCard = document.createElement('button')
    cardContainer.append(detailedCard)
    preview.attach(detailedCard, 'https://cards.scryfall.io/normal/kt.jpg', "Kenrith's Transformation", () => ({
      name: "Kenrith's Transformation",
      manaCost: '{1}{G}',
      currentTypeLine: 'Enchantment — Aura',
      faces: [{ name: "Kenrith's Transformation", oracleText: 'Enchant creature' }],
      affectingThis: [],
      affectedByThis: [{ label: 'Enchanting Grizzly Bears (AI Opponent)' }],
    }))

    detailedCard.dispatchEvent(new Event('pointerenter'))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    expect(previewElement.hidden).toBe(false)
    expect(infoPanel.hidden).toBe(false)
    expect(infoPanel.textContent).toContain('Enchanting Grizzly Bears (AI Opponent)')
    expect(infoPanel.textContent).toContain('Enchant creature')
  })
})
