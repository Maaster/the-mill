// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { players } from '../src/app-shell.ts'
import type { RulesStackObject, SeatSnapshot } from '../src/models.ts'
import { buildStackItemViewModels, createStackPanelController } from '../src/ui/stack-panel.ts'

function makeSeat(id: number, playerName: string, battlefieldCards: SeatSnapshot['battlefieldCards'] = []): SeatSnapshot {
  return {
    id,
    occupied: true,
    playerName,
    isMine: id === 1,
    isEliminated: false,
    deckCount: 60,
    handCount: 5,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    sideboardCount: 0,
    sideboardCards: [],
    battlefieldCards,
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    hasCityBlessing: false,
    speed: 0,
  }
}

describe('stack-panel (#343 Visualize the Stack)', () => {
  const seats: SeatSnapshot[] = [
    makeSeat(1, 'Alice', [
      {
        id: 'elf-1',
        name: 'Llanowar Elves',
        type_line: 'Creature — Elf Druid',
        scryfall_uri: 'https://scryfall.com/card/elves',
        imageUrl: 'https://cards.scryfall.io/grid/elves.webp',
        x: 30,
        y: 50,
      },
    ]),
    makeSeat(2, 'Bob'),
  ]

  const stack: RulesStackObject[] = [
    {
      id: 'st-1',
      kind: 'spell',
      label: 'Lightning Bolt',
      controllerSeatId: 1,
      sourceCardId: 'bolt-1',
      cardSnapshot: {
        id: 'bolt-1',
        name: 'Lightning Bolt',
        type_line: 'Instant',
        scryfall_uri: 'https://scryfall.com/card/bolt',
        imageUrl: 'https://cards.scryfall.io/grid/bolt.webp',
      },
      targets: [{ cardId: 'elf-1' }],
      instructions: [],
    },
    {
      id: 'st-2',
      kind: 'spell',
      label: 'Counterspell',
      controllerSeatId: 2,
      sourceCardId: 'cs-1',
      cardSnapshot: {
        id: 'cs-1',
        name: 'Counterspell',
        type_line: 'Instant',
        scryfall_uri: 'https://scryfall.com/card/counterspell',
        imageUrl: 'https://cards.scryfall.io/grid/counterspell.webp',
      },
      targets: [{ stackObjectId: 'st-1' }],
      instructions: [],
    },
  ]

  it('orders stack items in LIFO resolution order with resolved target labels', () => {
    const vms = buildStackItemViewModels(stack, seats, players)
    expect(vms).toHaveLength(2)
    expect(vms[0].id).toBe('st-2')
    expect(vms[0].order).toBe(2)
    expect(vms[0].isTop).toBe(true)
    expect(vms[0].targets[0].label).toBe('#1 Lightning Bolt')

    expect(vms[1].id).toBe('st-1')
    expect(vms[1].order).toBe(1)
    expect(vms[1].isTop).toBe(false)
    expect(vms[1].targets[0].label).toBe('Llanowar Elves')
  })

  it('uses card-back art for face-down Morph spells', () => {
    const morphStack: RulesStackObject[] = [
      {
        id: 'st-m',
        kind: 'spell',
        label: 'Face-down creature spell',
        controllerSeatId: 2,
        sourceCardId: 'm-1',
        morphCast: true,
        cardSnapshot: {
          id: 'm-1',
          name: 'Face-down card',
          type_line: 'Creature',
          scryfall_uri: 'https://scryfall.com/card/morph',
          imageUrl: '/card-back.webp',
        },
        targets: [],
        instructions: [],
      },
    ]
    const vms = buildStackItemViewModels(morphStack, seats, players)
    expect(vms[0].isFaceDown).toBe(true)
    expect(vms[0].imageUrl).toBe('/card-back.webp')
    expect(vms[0].tags).toContain('Morph')
  })

  it('auto-opens when spells enter the stack and highlights targeted battlefield cards on hover', () => {
    const panel = document.createElement('aside')
    panel.hidden = true
    const list = document.createElement('div')
    const countBadge = document.createElement('span')
    const toggleButton = document.createElement('button')
    const closeButton = document.createElement('button')
    const onHighlight = vi.fn()

    const controller = createStackPanelController({
      panel,
      list,
      countBadge,
      toggleButton,
      closeButton,
      cardPreview: { attach: vi.fn(), clearWithin: vi.fn(), refresh: vi.fn() },
      onHighlightTargetCards: onHighlight,
    })

    controller.render(stack, seats, players, true)
    expect(controller.isOpen()).toBe(true)
    expect(countBadge.textContent).toBe('2')
    expect(list.querySelectorAll('[data-testid="stack-item"]')).toHaveLength(2)

    const boltNode = list.querySelector<HTMLElement>('[data-stack-item-id="st-1"]')!
    boltNode.dispatchEvent(new Event('pointerenter'))
    expect(onHighlight).toHaveBeenCalledWith(['elf-1'])

    closeButton.click()
    expect(controller.isOpen()).toBe(false)

    // Stack emptying resets collapse state cleanly.
    controller.render([], seats, players, true)
    expect(countBadge.hidden).toBe(true)
  })
})
