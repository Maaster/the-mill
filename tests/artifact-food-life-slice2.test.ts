import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { markSeatLostLifeThisTurn } from '../server/rules-state.mjs'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'

const MED_KIT_ORACLE = AUTHORED_CARD_DEFINITIONS
  .find((definition) => definition.name === "Survivor's Med Kit")!.oracleText

const card = (id: string, name: string, type_line: string, oracle_text: string, extra = {}) => ({
  id, ownerSeatId: 1, name, type_line, oracle_text, rotation: 0, tokens: [], ...extra,
})
const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 30, radCounters: 0, energyCounters: 0,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  mainDeck: [], handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [] })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
  step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
  continuousEffects: [], replacementEffects: [], lifeLostTotalThisTurn: 0 })

describe('Food and life artifact slice 2', () => {
  it('compiles every Commander-legal local printing profile for all nine assigned cards', async () => {
    const names = ["Survivor's Med Kit", 'Tainted Sigil', 'The Underworld Cookbook',
      'Thopter Foundry', 'Three Bowls of Porridge', "Tinker's Tote", 'Trading Post',
      "Witch's Oven", "Woodweaver's Puzzleknot"]
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const rows = database.exec(`SELECT name,type_line,oracle_text,legalities FROM cards WHERE name IN (${names
      .map((name) => `'${name.replaceAll("'", "''")}'`).join(',')})`)
    const seen = new Set<string>()
    const profiles = new Map<string, Set<string>>()
    try {
      for (const [name, typeLine, oracleText, legalities] of rows[0]?.values ?? []) {
        const cardName = String(name)
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        seen.add(cardName)
        const profile = `${typeLine}\u0000${oracleText}`
        const cardProfiles = profiles.get(cardName) ?? new Set<string>()
        cardProfiles.add(profile)
        profiles.set(cardName, cardProfiles)
        expect(getCardActivatedAbilityDefinition(card(String(cardName), cardName,
          String(typeLine), String(oracleText)) )?.activatedAbilities?.length,
        `${cardName} profile`).toBeGreaterThan(0)
      }
    } finally {
      database.close()
    }
    expect([...seen].sort()).toEqual([...names].sort())
    expect([...profiles.values()].every((items) => items.size === 1)).toBe(true)
  })

  it('defines all requested activated profiles and one-use modes', () => {
    const cards = [
      card('medkit', "Survivor's Med Kit", 'Artifact', MED_KIT_ORACLE),
      card('sigil', 'Tainted Sigil', 'Artifact', '{T}, Sacrifice this artifact: You gain life equal to the total life lost by all players this turn.'),
      card('cookbook', 'The Underworld Cookbook', 'Artifact — Book', '{T}, Discard a card: Create a Food token.\n{4}, {T}, Sacrifice this artifact: Return target creature card from your graveyard to your hand.'),
      card('foundry', 'Thopter Foundry', 'Artifact', '{1}, Sacrifice a nontoken artifact: Create a 1/1 blue Thopter artifact creature token with flying. You gain 1 life.'),
      card('bowls', 'Three Bowls of Porridge', 'Artifact — Food', 'Choose one that hasn\'t been chosen —'),
      card('tote', "Tinker's Tote", 'Artifact', '{W}, Sacrifice this artifact: You gain 3 life.'),
      card('post', 'Trading Post', 'Artifact', '{1}, {T}, Pay 1 life: Create a 0/1 white Goat creature token.'),
      card('oven', "Witch's Oven", 'Artifact', 'If the sacrificed creature\'s toughness was 4 or greater, create two Food tokens instead.'),
      card('puzzle', "Woodweaver's Puzzleknot", 'Artifact', '{2}{G}, Sacrifice this artifact: You gain 3 life and get {E}{E}{E}.'),
    ]
    const expected = [3, 1, 2, 1, 3, 1, 4, 1, 1]
    cards.forEach((item, index) => {
      const abilities = getCardActivatedAbilityDefinition(item)?.activatedAbilities ?? []
      expect(abilities, item.name).toHaveLength(expected[index])
    })
    expect(getCardActivatedAbilityDefinition(cards[0])?.activatedAbilities?.every((ability: any) => ability.oncePerObject)).toBe(true)
    expect(getCardActivatedAbilityDefinition(cards[4])?.activatedAbilities?.every((ability: any) => ability.oncePerObject)).toBe(true)
  })

  it('gains life equal to tracked life lost this turn with Tainted Sigil', () => {
    const s = seat(), game = state()
    const sigil = card('sigil', 'Tainted Sigil', 'Artifact',
      '{T}, Sacrifice this artifact: You gain life equal to the total life lost by all players this turn.')
    s.battlefieldCards.push(sigil)
    markSeatLostLifeThisTurn(game, 1, [s], 7)
    expect(activateLandAbility([s], game, 1, sigil.id, 0).ok).toBe(true)
    const resolution = resolveTopOfStack([s], game)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(s.lifeTotal).toBe(37)
  })

  it('lets Survivor’s Med Kit remove all target-player rad counters and consumes its unique mode', () => {
    const s = seat(), opponent = { ...seat(), id: 2, resumeToken: 'seat-2', radCounters: 5 }
    const game = state()
    s.manaCounters.colorless = 1
    const kit = card('medkit', "Survivor's Med Kit", 'Artifact', MED_KIT_ORACLE)
    s.battlefieldCards.push(kit)
    const ability = getCardActivatedAbilityDefinition(kit)?.activatedAbilities?.[2]
    expect(ability).toMatchObject({ targetKind: 'player', oncePerObject: true })
    const activated = activateLandAbility([s, opponent], game, 1, kit.id, 2, undefined, undefined, 2)
    expect(activated, JSON.stringify(activated)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([s, opponent], game).ok).toBe(true)
    expect(opponent.radCounters).toBe(0)
    expect(s.battlefieldCards).not.toContain(kit)
  })

  it('requires a nontoken artifact for Thopter Foundry and creates a flying Thopter', () => {
    const s = seat(), game = state()
    s.manaCounters.colorless = 1
    const foundry = card('foundry', 'Thopter Foundry', 'Artifact',
      '{1}, Sacrifice a nontoken artifact: Create a 1/1 blue Thopter artifact creature token with flying. You gain 1 life.')
    const artifact = card('artifact', 'Prophetic Prism', 'Artifact', '')
    s.battlefieldCards.push(foundry, artifact)
    const ability = getCardActivatedAbilityDefinition(foundry)?.activatedAbilities?.[0]
    expect(ability?.additionalPermanentCost).toMatchObject({ filter: 'artifact', nontokenOnly: true })
    expect(activateLandAbility([s], game, 1, foundry.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['artifact']).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.battlefieldCards.some((item: any) => item.name === 'Thopter'
      && item.isToken && item.keywords?.includes('Flying'))).toBe(true)
    expect(s.lifeTotal).toBe(31)
  })

  it('creates Food from The Underworld Cookbook after discarding a card', () => {
    const s = seat(), game = state()
    const cookbook = card('cookbook', 'The Underworld Cookbook', 'Artifact — Book',
      '{T}, Discard a card: Create a Food token.\n{4}, {T}, Sacrifice this artifact: Return target creature card from your graveyard to your hand.',
      { tokens: [{ name: 'Food', type_line: 'Token Artifact — Food', colors: [], keywords: [],
        oracle_text: '{2}, {T}, Sacrifice this token: You gain 3 life.', scryfall_uri: 'local:Food token' }] })
    const discard = card('discard', 'Discard Me', 'Sorcery', '')
    s.handCards.push(discard)
    s.battlefieldCards.push(cookbook)
    expect(activateLandAbility([s], game, 1, cookbook.id, 0, undefined, undefined, undefined,
      discard.id).ok).toBe(true)
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(s.battlefieldCards.some((item: any) => item.name === 'Food' && item.isToken)).toBe(true)
    expect(s.graveyardCards).toContain(discard)
  })

  it('pays Witch’s Oven with a creature and scales Food to its toughness', () => {
    const s = seat(), game = state()
    const oven = card('oven', "Witch's Oven", 'Artifact',
      '{T}, Sacrifice a creature: Create a Food token. If the sacrificed creature\'s toughness was 4 or greater, create two Food tokens instead.',
      { tokens: [{ name: 'Food', type_line: 'Token Artifact — Food', colors: [], keywords: [],
        oracle_text: '{2}, {T}, Sacrifice this token: You gain 3 life.', scryfall_uri: 'local:Food token' }] })
    const creature = card('creature', 'Large Creature', 'Creature — Beast', '', { power: '3', toughness: '4' })
    s.battlefieldCards.push(oven, creature)
    const activation = activateLandAbility([s], game, 1, oven.id, 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['creature'])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack([s], game)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.filter((item: any) => item.name === 'Food')).toHaveLength(2)
  })

  it('creates Tinkers Tote Gnomes and Woodweaver entry life triggers', () => {
    const s = seat(), game = state()
    const tote = card('tote', "Tinker's Tote", 'Artifact',
      'When this artifact enters, create two 1/1 colorless Gnome artifact creature tokens.')
    const puzzle = card('puzzle', "Woodweaver's Puzzleknot", 'Artifact',
      'When this artifact enters, you gain 3 life and get {E}{E}{E} (three energy counters).')
    s.battlefieldCards.push(tote, puzzle)
    const definitions = flatBattlefieldTriggers([s])
    expect(definitions.some((ability: any) => ability.sourceCardId === tote.id
      && ability.instructions?.some((instruction: any) => instruction.program?.[0]?.op === 'createTokens'))).toBe(true)
    const triggers = queueTriggeredAbilities([s], game, [
      { type: 'permanent-entered', cardId: tote.id, seatId: 1 },
      { type: 'permanent-entered', cardId: puzzle.id, seatId: 1 },
    ], definitions)
    expect(triggers).toBeGreaterThan(0)
    while (game.stack.length) expect(resolveTopOfStack([s], game, definitions).ok).toBe(true)
    expect(s.battlefieldCards.filter((item: any) => /Gnome/.test(item.type_line))).toHaveLength(2)
    expect(s.lifeTotal).toBe(33)
    expect(s.energyCounters).toBe(3)
  })
})
