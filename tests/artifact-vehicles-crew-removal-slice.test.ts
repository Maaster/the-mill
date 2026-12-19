import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getCardActivatedAbilityDefinition,
  getCardKeywordAbilitySummary,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { isValidRuleInstruction, executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'

const names = ['Dermotaxi', 'Dodgy Jalopy', 'Earthrumbler', 'Scrap Compactor', 'Unlicensed Hearse']
let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  try {
    const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = db.exec(`SELECT id,name,type_line,mana_cost,cmc,oracle_text,keywords,card_faces,colors,power,toughness FROM cards WHERE name IN (${escaped})`)[0].values
    cards = new Map(rows.map((r: any[]) => [String(r[1]), { id: String(r[0]), name: String(r[1]),
      type_line: String(r[2] ?? ''), mana_cost: String(r[3] ?? ''), cmc: Number(r[4] ?? 0),
      oracle_text: String(r[5] ?? ''), keywords: JSON.parse(String(r[6] ?? '[]')),
      card_faces: JSON.parse(String(r[7] ?? '[]')), colors: JSON.parse(String(r[8] ?? '[]')),
      power: r[9], toughness: r[10] }]))
  } finally { db.close() }
})

const rule = (name: string) => getCardRuleDefinition(cards.get(name))

describe('Vehicles and crew: removal and control (slice 1)', () => {
  it('loads all five assigned profiles, spells, and valid rules', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardSpellDefinition(cards.get(name)), name).not.toBeNull()
      if (['Dodgy Jalopy', 'Earthrumbler', 'Unlicensed Hearse'].includes(name)) {
        expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount ?? 0, name).toBeGreaterThan(0)
      }
    }
    const invalid = names.flatMap((name) => [
      ...(rule(name)?.triggeredAbilities ?? []),
      ...(rule(name)?.activatedAbilities ?? []),
    ].flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => !isValidRuleInstruction(instruction))
      .map((instruction: any) => `${name}: ${instruction.type}`))
    expect(invalid).toEqual([])
  })

  it('imprints a creature with Dermotaxi and copies it as an artifact Vehicle creature', () => {
    const taxi = { ...cards.get('Dermotaxi'), id: 'taxi', ownerSeatId: 1 }
    const creature: any = { id: 'exiled-creature', name: 'Sample Creature', type_line: 'Creature — Human',
      ownerSeatId: 2, power: '4', toughness: '3', colors: ['G'], keywords: ['Trample'], cmc: 4 }
    const seats: any[] = [
      { id: 1, battlefieldCards: [taxi], graveyardCards: [], exileCards: [], handCards: [], manaCounters: {} },
      { id: 2, battlefieldCards: [], graveyardCards: [creature], exileCards: [], handCards: [], manaCounters: {} },
    ]
    const turn: any = { stack: [], continuousEffects: [], replacementEffects: [], step: 'precombatMain' }
    const stackObject: any = { sourceCardId: taxi.id, controllerSeatId: 1 }
    executeRuleInstruction(seats, turn, stackObject, {"type":"effectProgram","program":[{"do":"if","condition":{"cardIn":{"card":creature.id,"zone":"graveyard","where":{"token":false}}},"then":[{"op":"mark","mark":"graveyardCardExiledByChoice","card":creature.id,"data":{"exiledWithCardId":"source","fromSource":true}}]}]}, [])
    expect(taxi.imprintedCardId).toBe(creature.id)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)
    expect(creature.exiledWithCardId).toBeUndefined()
    executeRuleInstruction(seats, turn, stackObject, { type: 'effectProgram', program: [{ op: 'mark', mark: 'imprintedCreatureCopiedUntilEndOfTurn' }] }, [])
    const copied = deriveCardCharacteristics(taxi, turn.continuousEffects, seats, turn)
    expect(copied.typeLine).toContain('Artifact')
    expect(copied.typeLine).toContain('Creature')
    expect(copied.typeLine).toContain('Vehicle')
    expect(copied.power).toBe(4)
    expect(copied.toughness).toBe(3)
    expect(copied.keywords).toContain('Trample')
    expect(getCardActivatedAbilityDefinition(cards.get('Dermotaxi'))?.activatedAbilities?.[0]
      .additionalPermanentCost).toEqual({ action: 'tap', filter: 'creature', count: 2 })
  })

  it('exiles a legal graveyard card and animates Earthrumbler as a 7/6', () => {
    const earthrumbler = { ...cards.get('Earthrumbler'), id: 'earthrumbler', ownerSeatId: 1 }
    const artifactCard = { id: 'artifact-in-graveyard', name: 'Scrap', type_line: 'Artifact', ownerSeatId: 1 }
    const seats: any[] = [{ id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [earthrumbler], graveyardCards: [artifactCard],
      exileCards: [], handCards: [], manaCounters: {} }]
    const turn: any = { rulesEnabled: true, prioritySeatId: 1, activeSeatId: 1, turnNumber: 1,
      stack: [], continuousEffects: [], replacementEffects: [], step: 'precombatMain', passedPrioritySeatIds: [] }
    const abilities = getCardActivatedAbilityDefinition(cards.get('Earthrumbler'))?.activatedAbilities ?? []
    expect(abilities[0]).toMatchObject({ graveyardCostCount: 1, graveyardCostFilter: 'creatureOrArtifact' })
    const activated = activateLandAbility(seats, turn, 1, earthrumbler.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, [artifactCard.id])
    expect(activated, activated.error).toMatchObject({ ok: true })
    expect(seats[0].exileCards).toContain(artifactCard)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const animated = deriveCardCharacteristics(earthrumbler, turn.continuousEffects, seats, turn)
    expect(animated.typeLine).toContain('Creature')
    expect(animated.power).toBe(7)
    expect(animated.toughness).toBe(6)
  })

  it('exiles up to two cards from one graveyard with Unlicensed Hearse and scales its stats', () => {
    const hearse = { ...cards.get('Unlicensed Hearse'), id: 'hearse', ownerSeatId: 1, rotation: 0 }
    const graveyardCards = [1, 2, 3].map((n) => ({ id: `grave-${n}`, name: `Card ${n}`,
      type_line: 'Creature — Human', ownerSeatId: 2 }))
    const seats: any[] = [
      { id: 1, battlefieldCards: [hearse], graveyardCards: [], exileCards: [], handCards: [], manaCounters: {} },
      { id: 2, battlefieldCards: [], graveyardCards, exileCards: [], handCards: [], manaCounters: {} },
    ]
    const turn: any = { stack: [], continuousEffects: [], replacementEffects: [], step: 'precombatMain' }
    const stackObject: any = { sourceCardId: hearse.id, controllerSeatId: 1,
      targets: graveyardCards.slice(0, 2).map((card) => ({ cardId: card.id })) }
    const instruction = rule('Unlicensed Hearse')?.activatedAbilities?.[0].instructions[0]
    expect(instruction).toMatchObject({ maxTargets: 2, singleGraveyard: true })
    executeRuleInstruction(seats, turn, stackObject, instruction, [])
    expect(seats[1].exileCards).toHaveLength(2)
    const continuousEffects = getBattlefieldContinuousEffects(seats)
    const stats = deriveCardCharacteristics(hearse, continuousEffects, seats, turn)
    expect(stats.power).toBe(2)
    expect(stats.toughness).toBe(2)
  })

  it('lets Unlicensed Hearse choose up to two targets from one graveyard', () => {
    const hearse = { ...cards.get('Unlicensed Hearse'), id: 'hearse-choice', ownerSeatId: 1, rotation: 0 }
    const graveyardCards = [1, 2].map((n) => ({ id: `choice-grave-${n}`, name: `Card ${n}`,
      type_line: 'Creature — Human', ownerSeatId: 2 }))
    const otherGraveyardCard = { id: 'other-graveyard', name: 'Other card',
      type_line: 'Artifact', ownerSeatId: 3 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [hearse], graveyardCards: [],
        exileCards: [], handCards: [], manaCounters: {} },
      { id: 2, resumeToken: 'two', lifeTotal: 40, battlefieldCards: [], graveyardCards,
        exileCards: [], handCards: [], manaCounters: {} },
      { id: 3, resumeToken: 'three', lifeTotal: 40, battlefieldCards: [], graveyardCards: [otherGraveyardCard],
        exileCards: [], handCards: [], manaCounters: {} },
    ]
    const turn: any = { rulesEnabled: true, prioritySeatId: 1, activeSeatId: 1, turnNumber: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [], passedPrioritySeatIds: [] }
    const activated = activateLandAbility(seats, turn, 1, hearse.id, 0)
    expect(activated, activated.error).toMatchObject({ ok: true })
    expect(turn.stack.at(-1)).toMatchObject({ targetKind: 'graveyardCard', multipleTargets: true })
    resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities)
    expect(triggerTargetView(turn)).toMatchObject({ kind: 'triggerTargets', maxTargets: 2,
      singleGraveyard: true })
    expect(resolvePendingKeywordChoice(seats, turn, 1,
      { cardIds: [graveyardCards[0].id, otherGraveyardCard.id] }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, turn, 1,
      { cardIds: graveyardCards.map((card) => card.id) }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[1].exileCards.map((card: any) => card.id))
      .toEqual(['choice-grave-1', 'choice-grave-2'])
    expect(deriveCardCharacteristics(hearse, getBattlefieldContinuousEffects(seats), seats, turn).power).toBe(2)
  })

  it('sets Dodgy Jalopy power from the greatest mana value among creatures', () => {
    const jalopy = { ...cards.get('Dodgy Jalopy'), id: 'jalopy', ownerSeatId: 1 }
    const creatures = [2, 6, 4].map((cmc, n) => ({ id: `creature-${n}`, name: `Creature ${n}`,
      type_line: 'Creature — Human', cmc, power: '2', toughness: '2', ownerSeatId: 1 }))
    const seats: any[] = [{ id: 1, battlefieldCards: [jalopy, ...creatures], graveyardCards: [],
      exileCards: [], handCards: [], manaCounters: {} }]
    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(jalopy, effects, seats, {}).power).toBe(6)
    expect(deriveCardCharacteristics(jalopy, effects, seats, {}).toughness).toBe(5)
  })

  it('preserves both Scrap Compactor sacrifice activations and their target restrictions', () => {
    const abilities = getCardActivatedAbilityDefinition(cards.get('Scrap Compactor'))?.activatedAbilities ?? []
    expect(abilities).toHaveLength(2)
    expect(abilities[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 3 },
      tapCost: true,
      sacrificeSource: true,
      targetFilter: 'creature',
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        amount: 3,
        program: expect.arrayContaining([expect.objectContaining({ op: 'dealDamage' })]),
      })],
    })
    expect(abilities[1]).toMatchObject({ manaCost: { generic: 6 }, tapCost: true,
      sacrificeSource: true, targetFilter: 'creatureOrVehicle',
      instructions: [legacy({ type: 'destroyPermanent', targetFilter: 'creatureOrVehicle' })] })
  })
})
