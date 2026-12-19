import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
} from '../server/card-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'

const assignedNames = ['Ring of Immortals']
let cards = new Map<string, any>()
let instant: any
let aura: any
let sorcery: any
let creature: any

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...assignedNames, 'Unsummon', 'Pacifism', 'Divination', 'Llanowar Elves']
    .map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${names})`)[0]?.values ?? []
  try {
    cards = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors, legalities] = row
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      const card = {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''), keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      }
      if (assignedNames.includes(String(name))) cards.set(String(name), card)
      if (name === 'Unsummon') instant = card
      if (name === 'Pacifism') aura = card
      if (name === 'Divination') sorcery = card
      if (name === 'Llanowar Elves') creature = card
    }
  } finally {
    database.close()
  }
})

const seat = (id: number): any => ({
  id, resumeToken: `seat-${id}`, lifeTotal: 20,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})
const turn = (): any => ({
  turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[], replacementEffects: [],
})
const permanent = (card: Record<string, any>, ownerSeatId: number): any => ({
  ...card, ownerSeatId, rotation: 0,
})
function makeSpell(card: Record<string, any>, targetCardId: string): any {
  return {
    id: `spell-${card.name}`,
    kind: 'spell',
    controllerSeatId: 2,
    ownerSeatId: 2,
    sourceCardId: card.id,
    cardSnapshot: card,
    targets: [{ cardId: targetCardId, requirePermanent: true, requireCreature: true }],
    instructions: [],
  }
}
function activate(seats: ReturnType<typeof seat>[], state: ReturnType<typeof turn>,
  sourceId: string, targetStackObjectId: string) {
  return activateLandAbility(seats, state, 1, sourceId, 0, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    targetStackObjectId)
}

describe('Ring of Immortals', () => {
  it('audits its local profile and counter instruction', () => {
    const ring = cards.get('Ring of Immortals')!
    const definition = getCardRuleDefinition(ring)
    const ability = getCardActivatedAbilityDefinition(ring)?.activatedAbilities?.[0]
    expect(definition?.activatedAbilities).toHaveLength(1)
    expect(ability).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 3 },
      tapCost: true,
      targetKind: 'stackObject',
      targetStackFilter: 'instantOrAuraTargetingControllerPermanent',
    })
    expect(isValidRuleInstruction(ability!.instructions[0])).toBe(true)
  })

  it.each([
    ['Unsummon', () => instant],
    ['Pacifism', () => aura],
  ])('counters the eligible %s spell targeting a permanent it controls', (_name, getSpell) => {
    const controller = seat(1)
    const opponent = seat(2)
    const ring = permanent(cards.get('Ring of Immortals')!, 1)
    const target = permanent(creature, 1)
    controller.battlefieldCards.push(ring, target)
    const state = turn()
    const spell = makeSpell(getSpell(), target.id)
    state.stack.push(spell)

    const activation = activate([controller, opponent], state, ring.id, spell.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: spell.cardSnapshot.id }))
  })

  it('rejects sorceries and spells targeting permanents controlled by an opponent', () => {
    for (const spellCard of [sorcery, instant]) {
      const controller = seat(1)
      const opponent = seat(2)
      const ring = permanent(cards.get('Ring of Immortals')!, 1)
      const target = permanent(creature, spellCard === instant ? 2 : 1)
      controller.battlefieldCards.push(ring)
      opponent.battlefieldCards.push(...(spellCard === instant ? [target] : []))
      if (spellCard === sorcery) controller.battlefieldCards.push(target)
      const state = turn()
      const spell = makeSpell(spellCard, target.id)
      state.stack.push(spell)

      expect(activate([controller, opponent], state, ring.id, spell.id).ok).toBe(false)
      expect(state.stack).toHaveLength(1)
      expect(ring.rotation).toBe(0)
      expect(controller.manaCounters.colorless).toBe(20)
    }
  })

  it('rechecks the permanent target when the ability resolves', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const ring = permanent(cards.get('Ring of Immortals')!, 1)
    const target = permanent(creature, 1)
    controller.battlefieldCards.push(ring, target)
    const state = turn()
    const spell = makeSpell(instant, target.id)
    state.stack.push(spell)

    const activation = activate([controller, opponent], state, ring.id, spell.id)
    expect(activation.ok, activation.error).toBe(true)
    controller.battlefieldCards = controller.battlefieldCards.filter((card) => card.id !== target.id)
    opponent.battlefieldCards.push(target)
    resolveTopOfStack([controller, opponent], state)

    expect(state.stack).toContainEqual(expect.objectContaining({ id: spell.id }))
    expect(opponent.graveyardCards).toHaveLength(0)
  })
})
