import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, resolveTopOfStack } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'

const seat = (id: number): any => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40,
  mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [],
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 10 } })
const card = (id: string, name: string, oracle_text: string): any => ({ id, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
  replacementEffects: [] })

describe('Artifact draw/hand discard slice 1', () => {
  it.each([
    ['Jalum Tome', '{2}, {T}: Draw a card, then discard a card.', 1, 1],
    ['Emmessi Tome', '{5}, {T}: Draw two cards, then discard a card.', 2, 1],
    ['Obelisk of Alara', '{1}{U}, {T}: Draw a card, then discard a card.', 1, 1],
  ])('compiles %s draw-then-discard activation', (name, oracle, draws, discards) => {
    const ability = getCardActivatedAbilityDefinition(card(name, name, oracle))
      ?.activatedAbilities?.find((candidate) => candidate.instructions?.some((instruction) =>
        JSON.stringify(instruction).includes('"op":"discard"')))
    expect(ability?.instructions).toContainEqual(expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: draws }), expect.objectContaining({ op: 'discard', count: discards })]) }))
  })

  it('resolves Jalum Tome by drawing first and then selecting a card to discard', () => {
    const players = [seat(1)]
    const turn = state()
    const tome = card('jalum', 'Jalum Tome', '{2}, {T}: Draw a card, then discard a card.')
    const discarded = { id: 'old', name: 'Old card', type_line: 'Sorcery' }
    const drawn = { id: 'new', name: 'New card', type_line: 'Creature' }
    players[0].handCards.push(discarded)
    players[0].mainDeck.push(drawn)
    players[0].battlefieldCards.push(tome)
    players[0].manaCounters.colorless = 2

    expect(activateLandAbility(players, turn, 1, tome.id).ok).toBe(true)
    expect(resolveTopOfStack(players, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(players, turn, 1, { value: discarded.id }).ok).toBe(true)
    expect(players[0].handCards).toContainEqual(drawn)
    expect(players[0].graveyardCards).toContainEqual(discarded)
  })

  it('lets Disrupting Scepter make a target player discard during its controller\'s turn', () => {
    const players = [seat(1), seat(2)]
    const turn = state()
    const scepter = card('scepter', 'Disrupting Scepter',
      '{3}, {T}: Target player discards a card. Activate only during your turn.')
    const discarded = { id: 'discarded', name: 'Test card', type_line: 'Sorcery' }
    players[0].battlefieldCards.push(scepter)
    players[1].handCards.push(discarded)
    players[1].handCount = 1
    players[0].manaCounters.colorless = 3

    expect(getCardActivatedAbilityDefinition(scepter)?.activatedAbilities?.[0])
      .toMatchObject({ yourTurnOnly: true, targetKind: 'player' })
    expect(activateLandAbility(players, turn, 1, scepter.id, 0, undefined, undefined, 2))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turn).ok).toBe(true)
    expect(resolvePendingKeywordChoice(players, turn, 2, { value: discarded.id }).ok).toBe(true)
    expect(players[1].handCards).toEqual([])
    expect(players[1].graveyardCards).toContainEqual(expect.objectContaining({ id: 'discarded' }))
  })

  it('lets Scepter of Fugue make a target player discard during its controller\'s turn', () => {
    const players = [seat(1), seat(2)]
    const turn = state()
    const scepter = card('fugue', 'Scepter of Fugue',
      '{1}{B}, {T}: Target player discards a card. Activate only during your turn.')
    const discarded = { id: 'opponent-card', name: 'Test card', type_line: 'Sorcery' }
    players[0].battlefieldCards.push(scepter)
    players[1].handCards.push(discarded)
    players[0].manaCounters.black = 1
    players[0].manaCounters.colorless = 1

    expect(activateLandAbility(players, turn, 1, scepter.id, 0, undefined, undefined, 2).ok)
      .toBe(true)
    expect(resolveTopOfStack(players, turn).ok).toBe(true)
    expect(resolvePendingKeywordChoice(players, turn, 2, { value: discarded.id }).ok).toBe(true)
    expect(players[1].graveyardCards).toContainEqual(discarded)
  })
})
