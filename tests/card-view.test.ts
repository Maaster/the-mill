import { describe, expect, it, vi } from 'vitest'
import {
  attachCardViewPreview,
  formatCardStatsMeta,
  resolveCardImageUrl,
} from '../src/ui/card-view.ts'

describe('shared card-view helpers (#18)', () => {
  it('resolves transformed and face-down image URLs consistently', () => {
    expect(resolveCardImageUrl({
      imageUrl: 'https://cards.scryfall.io/front.jpg',
      backImageUrl: 'https://cards.scryfall.io/back.jpg',
      isTransformed: false,
    })).toBe('https://cards.scryfall.io/front.jpg')

    expect(resolveCardImageUrl({
      imageUrl: 'https://cards.scryfall.io/front.jpg',
      backImageUrl: 'https://cards.scryfall.io/back.jpg',
      isTransformed: true,
    })).toBe('https://cards.scryfall.io/back.jpg')

    expect(resolveCardImageUrl({
      imageUrl: 'https://cards.scryfall.io/front.jpg',
      isFaceDown: true,
    })).toBe('/card-back.webp')
  })

  it('formats creature P/T with counter/modifier deltas, planeswalker loyalty, and battle defense', () => {
    expect(formatCardStatsMeta({
      power: '2',
      toughness: '3',
      plusOneCounters: 2,
      minusOneCounters: 1,
      powerModifier: 1,
      keywords: ['Flying', 'Vigilance', 'Lifelink'],
    }, { ownerLabel: 'Alice', maxKeywords: 2 })).toBe('4/4 · Flying, Vigilance · Alice')

    expect(formatCardStatsMeta({
      power: '2',
      toughness: '2',
      currentPower: 5,
      currentToughness: 5,
      keywords: ['Haste'],
    })).toBe('5/5 · Haste')

    expect(formatCardStatsMeta({
      type_line: 'Legendary Planeswalker — Jace',
      loyalty: '4',
      numberCounter: 6,
    })).toBe('Loyalty 6')

    expect(formatCardStatsMeta({
      type_line: 'Battle — Siege',
      defense: '5',
      defenseCounters: 3,
    })).toBe('Defense 3')
  })

  it('skips preview attachment when disabled or imageUrl is empty', () => {
    const attach = vi.fn()
    const cardPreview = { attach, clearWithin: vi.fn() }
    const element = {} as HTMLElement

    attachCardViewPreview({ element, cardPreview, imageUrl: '', name: 'Blank' })
    attachCardViewPreview({ element, cardPreview, imageUrl: 'https://cards.scryfall.io/x.jpg', name: 'Hidden', disabled: true })
    expect(attach).not.toHaveBeenCalled()

    attachCardViewPreview({ element, cardPreview, imageUrl: 'https://cards.scryfall.io/x.jpg', name: 'Bolt' })
    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach).toHaveBeenCalledWith(element, 'https://cards.scryfall.io/x.jpg', 'Bolt', undefined)
  })
})
