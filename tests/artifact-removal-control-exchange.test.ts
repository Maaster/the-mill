import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import {
  advanceCombatStep,
  beginTurn,
} from '../server/combat-rules.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  countLandsWithSubtype,
  deriveCardCharacteristics,
} from '../server/rules-characteristics.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

const assignedNames = ["Eriette's Tempting Apple", 'Vedalken Shackles']
let cards = new Map<string, any>()
let island: any
let creature: any
let shacklesPrintings: any[] = []

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...assignedNames, 'Island', 'Llanowar Elves']
    .map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${names}) ORDER BY name, id`)[0]?.values ?? []
  try {
    cards = new Map()
    shacklesPrintings = []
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
      if ([...assignedNames, 'Island'].includes(String(name)) && !cards.has(String(name))) {
        cards.set(String(name), card)
      }
      if (name === 'Vedalken Shackles') shacklesPrintings.push(card)
      if (name === 'Island') island = card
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
const permanent = (card: Record<string, any>, ownerSeatId: number, extra = {}): any => ({
  ...card, ownerSeatId, rotation: 0, ...extra,
})
function makeCreature(id: string, ownerSeatId: number, power: number): any {
  return permanent(creature, ownerSeatId, {
    id, power: String(power), toughness: '2',
  })
}
function activate(seats: ReturnType<typeof seat>[], state: ReturnType<typeof turn>,
  sourceId: string, abilityIndex = 0, options: Record<string, any> = {}) {
  return activateLandAbility(seats, state, options.actorSeatId ?? 1, sourceId, abilityIndex,
    options.targetCardId, options.xValue, options.targetSeatId, options.discardCardId,
    options.graveyardCardId, options.sacrificeCreatureCardId, options.sacrificeLandCardId,
    options.graveyardCostCardIds, options.additionalPermanentCostCardIds,
    options.secondTargetCardId, options.targetStackObjectId)
}

describe('Artifact removal and control: control and exchange', () => {
  it('audits both local profiles and every structured instruction', () => {
    const apple = cards.get("Eriette's Tempting Apple")!
    const shackles = cards.get('Vedalken Shackles')!
    const appleDefinition = getCardRuleDefinition(apple)
    const shacklesDefinition = getCardRuleDefinition(shackles)
    expect(appleDefinition?.activatedAbilities).toHaveLength(2)
    expect(appleDefinition?.triggeredAbilities).toHaveLength(1)
    expect(shacklesDefinition).toMatchObject({
      mayChooseNotToUntap: true,
      activatedAbilities: [{
        manaCost: { generic: 2 },
        tapCost: true,
        targetPowerAtMostIslandCount: true,
      }],
    })
    expect(shacklesPrintings.length).toBeGreaterThan(1)
    for (const printing of shacklesPrintings) {
      expect(getCardRuleDefinition(printing)).toMatchObject({
        mayChooseNotToUntap: true,
        activatedAbilities: [{ targetPowerAtMostIslandCount: true }],
      })
    }
    for (const definition of [appleDefinition, shacklesDefinition]) {
      for (const ability of [
        ...(definition?.activatedAbilities ?? []),
        ...(definition?.triggeredAbilities ?? []),
      ]) {
        expect((ability.instructions ?? []).every(isValidRuleInstruction)).toBe(true)
      }
    }
  })

  it('gains temporary control, untaps, and grants haste when Eriette’s Apple enters', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const apple = permanent(cards.get("Eriette's Tempting Apple")!, 1)
    const target = makeCreature('apple-target', 2, 1)
    target.rotation = 90
    controller.battlefieldCards.push(apple)
    opponent.battlefieldCards.push(target)
    const state = turn()
    const event = {
      type: 'permanent-entered', cardId: apple.id, seatId: 1,
      ownerSeatId: 1, name: apple.name, typeLine: apple.type_line,
    }
    const definitions = getBattlefieldTriggeredAbilities([controller, opponent], [event], state)

    expect(queueTriggeredAbilities([controller, opponent], state, [event], definitions)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([controller, opponent], state, 1, {
      value: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({
      id: target.id, rotation: 0, temporaryControlReturnTurnNumber: 1,
    }))
    expect(deriveCardCharacteristics(
      target, state.continuousEffects, [controller, opponent], state,
    ).keywords).toContain('Haste')
    expireEndOfTurnEffects(state, [controller, opponent])
    expect(opponent.battlefieldCards).toContain(target)
    expect(deriveCardCharacteristics(
      target, state.continuousEffects, [controller, opponent], state,
    ).keywords).not.toContain('Haste')
  })

  it('sacrifices itself to gain 3 life', () => {
    const controller = seat(1)
    const apple = permanent(cards.get("Eriette's Tempting Apple")!, 1)
    controller.battlefieldCards.push(apple)
    const state = turn()
    const activation = activate([controller], state, apple.id, 0)

    expect(activation.ok, activation.error).toBe(true)
    expect(controller.battlefieldCards).not.toContainEqual(expect.objectContaining({ id: apple.id }))
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: apple.id }))
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.lifeTotal).toBe(23)
  })

  it('sacrifices itself to make a target opponent lose 3 life', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const apple = permanent(cards.get("Eriette's Tempting Apple")!, 1)
    controller.battlefieldCards.push(apple)
    const state = turn()
    const activation = activate([controller, opponent], state, apple.id, 1, {
      targetSeatId: opponent.id,
    })

    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(17)
    expect(controller.battlefieldCards).not.toContainEqual(expect.objectContaining({ id: apple.id }))
  })

  it('takes control of a creature whose power is within its Island count', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const shackles = permanent(cards.get('Vedalken Shackles')!, 1)
    const target = makeCreature('shackles-target', 2, 1)
    controller.battlefieldCards.push(shackles, permanent(island, 1))
    opponent.battlefieldCards.push(target)
    const state = turn()

    const activation = activate([controller, opponent], state, shackles.id, 0, {
      targetCardId: target.id,
    })
    expect(activation.ok, activation.error).toBe(true)
    expect(shackles.rotation).toBe(90)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(controller.battlefieldCards).toContain(target)
    expect(target.controlLinkedSourceCardId).toBe(shackles.id)
    expect(target.controlLinkedRequiresSourceTapped).toBe(true)
  })

  it('rejects a creature larger than its Island count and rechecks the count on resolution', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const shackles = permanent(cards.get('Vedalken Shackles')!, 1)
    const islandPermanent = permanent(island, 1)
    const tooLarge = makeCreature('shackles-too-large', 2, 2)
    controller.battlefieldCards.push(shackles, islandPermanent)
    opponent.battlefieldCards.push(tooLarge)
    const state = turn()

    expect(activate([controller, opponent], state, shackles.id, 0, {
      targetCardId: tooLarge.id,
    }).ok).toBe(false)
    expect(shackles.rotation).toBe(0)
    const target = makeCreature('shackles-target', 2, 1)
    opponent.battlefieldCards.push(target)
    const activation = activate([controller, opponent], state, shackles.id, 0, {
      targetCardId: target.id,
    })
    expect(activation.ok, activation.error).toBe(true)
    const stackTarget = state.stack.at(-1)?.targets?.[0]
    expect(stackTarget).toMatchObject({ requirePowerAtMostIslandCount: true })
    controller.battlefieldCards.splice(controller.battlefieldCards.indexOf(islandPermanent), 1)
    expect(countLandsWithSubtype([controller, opponent], 'Island', state, 1)).toBe(0)
    expect(isLegalTarget([controller, opponent], state, stackTarget, 1, shackles)).toBe(false)
    resolveTopOfStack([controller, opponent], state)

    expect(opponent.battlefieldCards).toContain(target)
    expect(controller.battlefieldCards).not.toContain(target)
  })

  it('keeps linked control if Shackles is chosen to stay tapped, then returns control when untapped', () => {
    const controller = seat(1)
    const opponent = seat(2)
    const shackles = permanent(cards.get('Vedalken Shackles')!, 1)
    const target = makeCreature('shackles-target', 2, 1)
    controller.battlefieldCards.push(shackles, permanent(island, 1))
    opponent.battlefieldCards.push(target)
    const state = turn()
    expect(activate([controller, opponent], state, shackles.id, 0, {
      targetCardId: target.id,
    }).ok).toBe(true)
    resolveTopOfStack([controller, opponent], state)

    const untap = beginTurn([controller, opponent], state, 1)
    expect(untap.optionalUntapCardIds).toContain(shackles.id)
    expect(controller.battlefieldCards).toContain(target)
    const keptTapped = advanceCombatStep([controller, opponent], untap, [], [shackles.id])
    expect(keptTapped.ok).toBe(true)
    expect(shackles.rotation).toBe(90)
    expect(controller.battlefieldCards).toContain(target)
    expect(target.controlLinkedRequiresSourceTapped).toBe(true)

    const nextUntap = beginTurn([controller, opponent], state, 1)
    const untapped = advanceCombatStep([controller, opponent], nextUntap)
    expect(untapped.ok).toBe(true)
    expect(shackles.rotation).toBe(0)
    expect(opponent.battlefieldCards).toContain(target)
    expect(target.controlLinkedSourceCardId).toBeUndefined()
  })
})
