// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { buildCardInspectData, renderCardInspectDetailsInto } from '../src/ui/card-inspect.ts'
import { getLandManaAbilityLabel } from '../src/features/land-controller.ts'
import type { SeatSnapshot, TurnState } from '../src/models.ts'

function mkSeat(partial: Partial<SeatSnapshot> & { id: number; playerName: string }): SeatSnapshot {
  return {
    occupied: true,
    isEliminated: false,
    isMine: partial.id === 1,
    deckCount: 0,
    fetchableBasicLands: [],
    lifeTotal: 40,
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    phasedOutCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    ...partial,
  } as unknown as SeatSnapshot
}

describe('card inspector & land label formatting', () => {
  it('summarizes active effects, attachments, derived stats, and both-face Oracle text', () => {
    const kenrithCard: any = {
      id: 'kt-1',
      name: "Kenrith's Transformation",
      type_line: 'Enchantment — Aura',
      mana_cost: '{1}{G}',
      imageUrl: 'https://example.invalid/kt.jpg',
      oracle_text: "Enchant creature\nWhen Kenrith's Transformation enters, draw a card.\nEnchanted creature loses all abilities and is a green Elk creature with base power and toughness 3/3.",
      attachedToCardId: 'bears-1',
    }
    const bearsCard: any = {
      id: 'bears-1',
      name: 'Grizzly Bears',
      type_line: 'Creature — Elk',
      printedTypeLine: 'Creature — Bear',
      mana_cost: '{1}{G}',
      power: '2',
      toughness: '2',
      derivedPower: 3,
      derivedToughness: 3,
      colors: ['G'],
      abilitiesRemoved: true,
      imageUrl: 'https://example.invalid/bears.jpg',
      oracle_text: '',
      activeEffects: [
        {
          sourceCardId: 'kt-1',
          sourceName: "Kenrith's Transformation",
          description: 'Becomes Green · Creature type becomes Elk · Loses all abilities · Base P/T 3/3',
        },
      ],
    }
    const seats = [
      mkSeat({ id: 1, playerName: 'Setup', battlefieldCards: [kenrithCard] }),
      mkSeat({ id: 2, playerName: 'AI Opponent', battlefieldCards: [bearsCard] }),
    ]
    const turnState: TurnState = { turnNumber: 2, activeSeatId: 1, rulesEnabled: true }
    const getName = (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => seat.playerName ?? `Seat ${seat.id}`

    const bearsData = buildCardInspectData(bearsCard, seats, turnState, getName, 'Battlefield · AI Opponent')
    expect(bearsData.currentTypeLine).toBe('Creature — Elk')
    expect(bearsData.printedTypeLine).toBe('Creature — Bear')
    expect(bearsData.currentPt).toBe('3/3')
    expect(bearsData.printedPt).toBe('2/2')
    expect(bearsData.abilitiesRemoved).toBe(true)
    expect(bearsData.affectingThis.some((item) => item.label.includes("Enchanted by Kenrith's Transformation"))).toBe(true)
    expect(bearsData.affectingThis.some((item) => item.detail?.includes('Base P/T 3/3'))).toBe(true)

    const ktData = buildCardInspectData(kenrithCard, seats, turnState, getName, 'Battlefield · Setup')
    expect(ktData.affectedByThis.some((item) => item.label === 'Enchanting Grizzly Bears (AI Opponent)' && item.linkedCardId === 'bears-1')).toBe(true)
    expect(ktData.affectedByThis.some((item) => item.detail?.includes('Loses all abilities'))).toBe(true)

    // Render into DOM and click linked card button
    const container = document.createElement('div')
    const onSelectCardId = vi.fn()
    renderCardInspectDetailsInto(container, ktData, { onSelectCardId })
    const linkBtn = container.querySelector<HTMLButtonElement>('.card-inspect-link-btn')!
    expect(linkBtn).not.toBeNull()
    linkBtn.click()
    expect(onSelectCardId).toHaveBeenCalledWith('bears-1')
    expect(container.textContent).toContain("When Kenrith's Transformation enters, draw a card.")
  })

  it('renders both faces of MDFC cards and keeps face-down Hideaway cards hidden', () => {
    const mdfc: any = {
      id: 'mdfc-1',
      name: 'Bala Ged Recovery // Bala Ged Sanctuary',
      type_line: 'Sorcery // Land',
      imageUrl: 'https://example.invalid/mdfc.jpg',
      card_faces: [
        { name: 'Bala Ged Recovery', mana_cost: '{2}{G}', type_line: 'Sorcery', oracle_text: 'Return target card from your graveyard to your hand.' },
        { name: 'Bala Ged Sanctuary', mana_cost: '', type_line: 'Land', oracle_text: 'Bala Ged Sanctuary enters tapped.\n{T}: Add {G}.' },
      ],
    }
    const bridge: any = {
      id: 'bridge-1',
      name: 'Mosswort Bridge',
      type_line: 'Land',
      imageUrl: 'https://example.invalid/bridge.jpg',
      oracle_text: 'Hideaway 4',
      hideawayCardId: 'hidden-1',
    }
    const hiddenExile: any = {
      id: 'hidden-1',
      name: 'Face-down card',
      type_line: 'Card',
      imageUrl: '/card-back.webp',
      isHidden: true,
    }
    const seats = [
      mkSeat({ id: 1, playerName: 'Setup', handCards: [mdfc], battlefieldCards: [bridge], exileCards: [hiddenExile] }),
    ]
    const getName = (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => seat.playerName ?? `Seat ${seat.id}`

    const mdfcData = buildCardInspectData(mdfc, seats, { turnNumber: 1, activeSeatId: 1 }, getName, 'Hand · Setup')
    expect(mdfcData.faces).toHaveLength(2)
    expect(mdfcData.faces[0].oracleText).toContain('Return target card')
    expect(mdfcData.faces[1].oracleText).toContain('{T}: Add {G}.')

    const bridgeData = buildCardInspectData(bridge, seats, { turnNumber: 1, activeSeatId: 1 }, getName, 'Battlefield · Setup')
    expect(bridgeData.affectedByThis).toContainEqual({
      label: 'Hideaway: Face-down exiled card',
      linkedCardId: undefined,
    })
  })

  it('capitalizes land mana ability labels when there is no preceding cost', () => {
    expect(getLandManaAbilityLabel({ colors: ['green'] })).toBe('Tap for Green')
    expect(getLandManaAbilityLabel({ colors: ['white', 'blue'] })).toBe('Tap for White and Blue')
    expect(getLandManaAbilityLabel({ colors: [], manaChoice: 'color', amount: 1 })).toBe('Choose a color and add 1 mana')
    expect(getLandManaAbilityLabel({ colors: ['green'], manaCost: { generic: 1 } })).toBe('Pay {1}, tap for Green')
  })
})
