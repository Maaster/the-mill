import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardKeywordAbilitySummary,
  getCardRuleDefinition } from '../server/card-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// #339: a token that copies a card has the card's abilities (rule 707.2). The
// legacy producers skipped token cards, so token copies of many artifacts
// lost them; a token copy now reads the copied card's stored definition.

const NAMES = ['Abzan Monument', 'Acorn Catapult']
let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

const tokenCopy = (name: string, id: string) =>
  ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, isToken: true })

describe('token copies of cards (#339)', () => {
  it('keeps an activated ability on a token copy of Acorn Catapult', () => {
    const copy = tokenCopy('Acorn Catapult', 'catapult-token')
    const card = { ...structuredClone(cards.get('Acorn Catapult')), id: 'catapult', ownerSeatId: 1, rotation: 0 }
    expect(getCardActivatedAbilityDefinition(copy)?.activatedAbilities)
      .toEqual(getCardActivatedAbilityDefinition(card)?.activatedAbilities)
    expect(getCardActivatedAbilityDefinition(copy)?.activatedAbilities).toHaveLength(1)
  })

  it('gives an Imposter Mech copy the copied abilities and Crew 3', () => {
    const copied = cards.get('Acorn Catapult')
    const copy = { ...structuredClone(copied), id: 'imposter', ownerSeatId: 1, rotation: 0, type_line: 'Artifact Vehicle',
      oracle_text: `${copied.oracle_text}\nCrew 3`, imposterMechCopied: true }
    expect(getCardActivatedAbilityDefinition(copy)?.activatedAbilities).toHaveLength(1)
    expect(getCardKeywordAbilitySummary(copy)?.crew).toMatchObject({ keyword: 'Crew', amount: 3 })
  })

  it('keeps the enters trigger on a token copy of Abzan Monument', () => {
    const copy = tokenCopy('Abzan Monument', 'monument-token')
    expect(getCardRuleDefinition(copy)?.triggeredAbilities?.some((ability: any) =>
      ability.eventType === 'permanent-entered')).toBe(true)
    const seat = { id: 1, resumeToken: 'seat-1', battlefieldCards: [copy], handCards: [], graveyardCards: [] }
    const event = { type: 'permanent-entered', cardId: copy.id, seatId: 1, typeLine: copy.type_line }
    expect(getBattlefieldTriggeredAbilities([seat], [event], { turnNumber: 1, activeSeatId: 1 })
      .some((ability: any) => ability.sourceCardId === copy.id)).toBe(true)
  })
})
