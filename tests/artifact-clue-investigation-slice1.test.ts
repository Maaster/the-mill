import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const card = (id: string, name: string, type_line: string, oracle_text: string, extra = {}): any => ({
  id, name, type_line, oracle_text, ownerSeatId: 1, rotation: 0, tokens: [], ...extra,
})
const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 40,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  mainDeck: [], handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [] })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
  step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
  continuousEffects: [], replacementEffects: [] })
const activateWithCosts = (s: any, game: any, permanent: any, abilityIndex: number,
  additionalPermanentCostCardIds: string[]) => activateLandAbility(
  [s], game, 1, permanent.id, abilityIndex,
  undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
  additionalPermanentCostCardIds,
)

describe('Artifact clue and investigation slice 1', () => {
  it("Detective's Satchel investigates twice on entry and offers its conditional Thopter ability", () => {
    const s = seat(), game = state()
    const satchel = card('satchel', "Detective's Satchel", 'Artifact',
      'When this artifact enters, investigate twice.\n{T}: Create a 1/1 colorless Thopter artifact creature token with flying. Activate only if you\'ve sacrificed an artifact this turn.')
    s.battlefieldCards.push(satchel)
    const abilities = getBattlefieldTriggeredAbilities([s])
    queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', cardId: satchel.id, seatId: 1 }], abilities)
    expect(resolveTopOfStack([s], game, abilities).ok).toBe(true)
    expect(s.battlefieldCards.filter((item: any) => item.name === 'Clue')).toHaveLength(2)
    const abilitiesList = getCardActivatedAbilityDefinition(satchel)?.activatedAbilities ?? []
    const abilityIndex = abilitiesList.findIndex((ability: any) =>
      ability.activationCondition?.type === 'sacrificedArtifactThisTurn')
    expect(abilitiesList[abilityIndex]?.activationCondition)
      .toEqual({ type: 'sacrificedArtifactThisTurn' })
    expect(activateLandAbility([s], game, 1, satchel.id, abilityIndex).ok).toBe(false)
    game.artifactsSacrificedThisTurnBySeatId = { 1: game.turnNumber }
    expect(activateLandAbility([s], game, 1, satchel.id, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.battlefieldCards.some((item: any) => /Thopter/.test(item.type_line ?? ''))).toBe(true)
  })

  it("Tamiyo's Journal investigates on upkeep and its search requires three Clues", () => {
    const s = seat(), game = state()
    const journal = card('journal', "Tamiyo's Journal", 'Artifact',
      'At the beginning of your upkeep, investigate.\n{T}, Sacrifice three Clues: Search your library for a card, put that card into your hand, then shuffle.')
    s.battlefieldCards.push(journal)
    const abilities = getBattlefieldTriggeredAbilities([s])
    queueTriggeredAbilities([s], game, [{ type: 'upkeep-begins', seatId: 1 }], abilities)
    expect(resolveTopOfStack([s], game, abilities).ok).toBe(true)
    expect(s.battlefieldCards.filter((item: any) => item.name === 'Clue')).toHaveLength(1)
    expect(getCardActivatedAbilityDefinition(journal)?.activatedAbilities?.[0]?.additionalPermanentCost)
      .toMatchObject({ action: 'sacrifice', filter: 'subtype', subtype: 'Clue', count: 3 })
  })

  it("pays Tamiyo's Journal's Clue cost before starting its card search", () => {
    const s = seat(), game = state()
    const journal = card('journal-search', "Tamiyo's Journal", 'Artifact',
      'At the beginning of your upkeep, investigate.\n{T}, Sacrifice three Clues: Search your library for a card, put that card into your hand, then shuffle.')
    const clues = ['clue-a', 'clue-b', 'clue-c'].map((id) => card(id, 'Clue',
      'Token Artifact — Clue', '{2}, Sacrifice this token: Draw a card.', { isToken: true }))
    s.battlefieldCards.push(journal, ...clues)
    const index = getCardActivatedAbilityDefinition(journal)?.activatedAbilities
      ?.findIndex((ability: any) => ability.additionalPermanentCost?.count === 3) ?? -1
    expect(activateWithCosts(s, game, journal, index, clues.map((clue) => clue.id)).ok).toBe(true)
    expect(s.battlefieldCards.filter((item: any) => item.name === 'Clue')).toHaveLength(0)
    expect(game.artifactsSacrificedThisTurnBySeatId?.[1]).toBe(game.turnNumber)
  })

  it('Transmutation Font offers Blood, Clue, or Food and its tutor costs distinct artifact tokens', () => {
    const font = card('font', 'Transmutation Font', 'Artifact',
      '{T}: Create your choice of a Blood token, a Clue token, or a Food token.\n{3}, {T}, Sacrifice three artifact tokens with different names: Search your library for an artifact card, put it onto the battlefield, then shuffle. Activate only as a sorcery.')
    const abilities = getCardActivatedAbilityDefinition(font)?.activatedAbilities ?? []
    expect(abilities).toHaveLength(2)
    expect(abilities[0].instructions[0].program[0].from.values.map((option: any) => option.value)).toEqual(['blood', 'clue', 'food'])
    expect(abilities[1]).toMatchObject({ sorcerySpeed: true,
      additionalPermanentCost: { action: 'sacrifice', filter: 'artifactToken', count: 3, differentNames: true } })
  })

  it('creates the selected Font token through the normal choice resolver', () => {
    const s = seat(), game = state()
    const font = card('font-choice', 'Transmutation Font', 'Artifact',
      '{T}: Create your choice of a Blood token, a Clue token, or a Food token.')
    s.battlefieldCards.push(font)
    const abilityIndex = getCardActivatedAbilityDefinition(font)?.activatedAbilities
      ?.findIndex((ability: any) => JSON.stringify(ability.instructions ?? []).includes('"value":"blood"')) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility([s], game, 1, font.id, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([s], game).pendingKeywordChoice).toBe(true)
    expect(game.pendingKeywordChoice?.decision?.options.map((option: any) => option.value)).toEqual(['blood', 'clue', 'food'])
    const result = resolvePendingKeywordChoice([s], game, 1, { value: 'blood' })
    expect(result.ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(s.battlefieldCards.some((item: any) => item.isToken === true
      && /Blood/.test(item.type_line ?? ''))).toBe(true)
  })

  it('pays Transmutation Font with three differently named artifact tokens', () => {
    const s = seat(), game = state()
    Object.assign(s.manaCounters, { colorless: 3 })
    const font = card('font-tutor', 'Transmutation Font', 'Artifact',
      '{T}: Create your choice of a Blood token, a Clue token, or a Food token.\n{3}, {T}, Sacrifice three artifact tokens with different names: Search your library for an artifact card, put it onto the battlefield, then shuffle. Activate only as a sorcery.')
    const tokens = [
      card('blood-token', 'Blood', 'Token Artifact — Blood', '', { isToken: true }),
      card('clue-token', 'Clue', 'Token Artifact — Clue', '', { isToken: true }),
      card('food-token', 'Food', 'Token Artifact — Food', '', { isToken: true }),
    ]
    s.battlefieldCards.push(font, ...tokens)
    const index = getCardActivatedAbilityDefinition(font)?.activatedAbilities
      ?.findIndex((ability: any) => ability.additionalPermanentCost?.differentNames === true) ?? -1
    expect(activateWithCosts(s, game, font, index, tokens.map((token) => token.id)).ok).toBe(true)
    expect(s.battlefieldCards.filter((item: any) => item.isToken === true)).toHaveLength(0)
  })
})
