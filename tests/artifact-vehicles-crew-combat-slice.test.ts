import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, compiled } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { castSpell, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'

const names = [
  '_____ _____ Rocketship', 'Adrestia', "Adventurer's Airship", 'Aerial Surveyor',
  'Avengers Quinjet', 'Ballista Charger', "Bessie, the Doctor's Roadster",
  'Careening Mine Cart', 'Colossal Plow', 'Cybership', 'Damocles Base, Sword of Kang',
  'Deluxe Dragster', "Esika's Chariot", 'Fell Flagship', 'Filigree Racer',
  'Foreboding Steamboat', 'Getaway Car', 'Golden Argosy', 'Goliath Truck',
  'Hedge Shredder', 'Hoard Hauler', 'Imperial Recovery Unit', 'Jackdaw',
  "Kylox's Voltstrider", 'Lumbering Worldwagon', 'Luxurious Locomotive',
  'Magmatic Galleon', 'Midnight Crusader Shuttle', 'Mighty Servant of Leuk-o',
  'Mobile Garrison',
]

let cards = new Map<string, any>()

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  try {
    const escapedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords, card_faces,
        colors, power, toughness
      FROM cards WHERE name IN (${escapedNames})
      ORDER BY name
    `)[0]
    cards = new Map(result.values.map((row: any[]) => [String(row[1]), {
      id: String(row[0]),
      name: String(row[1]),
      type_line: String(row[2] ?? ''),
      mana_cost: String(row[3] ?? ''),
      cmc: Number(row[4] ?? 0),
      oracle_text: String(row[5] ?? ''),
      keywords: JSON.parse(String(row[6] ?? '[]')),
      card_faces: JSON.parse(String(row[7] ?? '[]')),
      colors: JSON.parse(String(row[8] ?? '[]')),
      power: row[9],
      toughness: row[10],
    }]))
  } finally {
    database.close()
  }
})

function definition(name: string) {
  const card = cards.get(name)
  expect(card, `Missing local card profile for ${name}`).toBeTruthy()
  return getCardRuleDefinition(card)
}

describe('Vehicles and crew: combat and attack triggers', () => {
  it('loads the full assigned slice from the local card catalog', () => {
    expect(cards.size).toBe(names.length)
  })

  it('derives generic Crew from Vehicle Oracle text and preserves printed restrictions', () => {
    for (const name of names.filter((cardName) => cardName !== '_____ _____ Rocketship')) {
      const crew = getCardKeywordAbilitySummary(cards.get(name))?.crew
      expect(crew?.amount, name).toBeGreaterThan(0)
    }
    expect(getCardKeywordAbilitySummary(cards.get('Luxurious Locomotive'))?.crew?.oncePerTurn)
      .toBe(true)
  })

  it('compiles the supported combat and attack patterns', () => {
    expect(definition('Adrestia')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ requiresCrewedByAssassinThisTurn: true }),
    ]))
    expect(definition('Avengers Quinjet')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ eventType: 'permanent-entered' }),
        expect.objectContaining({ eventType: 'creature-attacks' }),
      ]))
    expect(definition("Adventurer's Airship")?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject(expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 1 }), expect.objectContaining({ op: 'discard', count: 1 })]) }))
    expect(definition('Aerial Surveyor')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ requiresEventDefenderControlsMoreLands: true })]))
    expect(definition('Ballista Charger')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({ type: 'dealDamage', amount: 1 })]),
      })]))
    expect(definition("Bessie, the Doctor's Roadster")?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ targetLegendary: true })]),
      })]))
    expect(definition('Careening Mine Cart')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({ type: 'createTokens', tokenName: 'Treasure' })]),
      })]))
    expect(definition('Colossal Plow')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({
          type: 'addMana', persistsUntilEndOfTurn: true,
        })]),
      })]))
    expect(definition('Esika\'s Chariot')?.triggeredAbilities?.length).toBeGreaterThanOrEqual(2)
    expect(definition('Fell Flagship')?.continuousEffects)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        targetSelector: 'creaturesOfSubtypeYouControl', requiredSubtype: 'Pirate',
      })]))
    expect(definition('Goliath Truck')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({ type: 'addPlusOneCountersToTarget', targetMustBeAttacking: true })]),
      })]))
    expect(definition('Hoard Hauler')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ countPerArtifactOfTargetSeat: true })]),
      })]))
    expect(definition('Hedge Shredder')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ eventType: 'creature-attacks', instructions: expect.arrayContaining([
          expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ bind: 'mode' })]) }),
        ]) }),
        expect.objectContaining({ eventType: 'cards-milled', requiresEventMilledLandCards: true }),
      ]))
    expect(definition('Imperial Recovery Unit')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({ type: 'returnCardFromGraveyardToHand', targetManaValueAtMost: 2 })]),
      })]))
    expect(definition('Jackdaw')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ bind: 'mode' })]) })]),
      })]))
    expect(definition('Lumbering Worldwagon')?.scalingBonus)
      .toMatchObject({ per: 'land-you-control', power: 1, toughness: 0 })
    expect(definition('Luxurious Locomotive')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ countPerCreatureThatCrewedSourceThisTurn: true })]),
      })]))
    expect(definition('Magmatic Galleon')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        targetController: 'opponent',
        instructions: expect.arrayContaining([legacy({ type: 'dealDamage', amount: 5 })]),
      })]))
    expect(definition('Damocles Base, Sword of Kang')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        filterCombatDamage: true,
        instructions: expect.arrayContaining([expect.objectContaining({
          type: 'effectProgram', targetSeatId: 'eventTargetSeat',
        })]),
      })]))
    expect(definition('Midnight Crusader Shuttle')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        eventType: 'creature-attacks',
        instructions: expect.arrayContaining([expect.objectContaining({
          type: 'effectProgram', defendingSeatId: 'eventDefenderSeat',
        })]),
      })]))
    expect(definition('Mighty Servant of Leuk-o')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ requiresFirstCrewThisTurn: true, requiresCrewCount: 2 })]))
    expect(definition('Mobile Garrison')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([legacy({ type: 'untapPermanent', excludeSourceCard: true })]),
      })]))
    expect(definition('Cybership')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        filterCombatDamage: true,
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram',
          program: expect.arrayContaining([expect.objectContaining({ mark: 'topCardsEnterAsFaceDownCybermen' })]) })]),
      })]))
    expect(definition('Magmatic Galleon')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        requiresExcessNoncombatDamageToOpponentCreature: true,
      })]))
    expect(definition('Golden Argosy')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        eventType: 'creature-attacks',
        instructions: expect.arrayContaining([legacy({ type: 'effectProgram', program: [{ op: 'mark', mark: 'crewedCreaturesExiledUntilEndStep' }] })]),
      })]))
    expect(definition('Deluxe Dragster')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        filterCombatDamage: true,
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram',
          targetSeatId: 'eventTargetSeat', program: expect.arrayContaining([expect.objectContaining({ do: 'offerCast' })]) })]),
      })]))
    expect(definition('Filigree Racer')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram',
          program: expect.arrayContaining([expect.objectContaining({ condition: { compare: { energy: 'you' }, is: 'gte', to: 2 } })]) })]),
      })]))
    expect(definition('Filigree Racer')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram',
          program: [expect.objectContaining({ op: 'addEnergy', amount: 4 })] })]),
      })]))
    expect(definition('Foreboding Steamboat')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        instructions: expect.arrayContaining([expect.objectContaining({ type: 'effectProgram',
          program: [expect.objectContaining({ do: 'if' })] })]),
      })]))
    expect(definition('Getaway Car')?.triggeredAbilities?.filter((ability: any) =>
      ['creature-attacks', 'creature-blocks'].includes(ability.eventType)))
      .toHaveLength(2)
    expect(definition("Kylox's Voltstrider")?.activatedAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ graveyardCostTotalManaValue: 6 })]))
  })

  it('tracks whether and how a Vehicle was crewed during the turn', () => {
    const vehicle = {
      ...cards.get('Luxurious Locomotive'),
      id: 'luxurious-locomotive-test',
      ownerSeatId: 1,
      rotation: 0,
    }
    const crew = {
      id: 'crew-test', name: 'Crew', ownerSeatId: 1, type_line: 'Creature — Test',
      power: '1', toughness: '1', rotation: 0, keywords: [],
    }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle, crew], handCards: [], graveyardCards: [], manaCounters: {} },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [], graveyardCards: [], manaCounters: {} },
    ]
    const state: any = {
      turnNumber: 4, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], attackers: [], blockers: [], stack: [],
      continuousEffects: [], replacementEffects: [],
    }
    expect(activateKeywordAbility(seats, state, 1, vehicle.id, 'crew', undefined, [], [crew.id]).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    crew.rotation = 0
    expect(activateKeywordAbility(seats, state, 1, vehicle.id, 'crew', undefined, [], [crew.id]).ok)
      .toBe(false)
    expect(deriveCardCharacteristics(vehicle, [], seats, state).typeLine).toContain('Creature')
  })

  it('resolves Jackdaw discard and artifact-count draw as one effect', () => {
    const discard = { id: 'discarded-card', name: 'Discarded', type_line: 'Sorcery' }
    const drawOne = { id: 'draw-one', name: 'Draw One', type_line: 'Instant' }
    const drawTwo = { id: 'draw-two', name: 'Draw Two', type_line: 'Instant' }
    const vehicle = { ...cards.get('Jackdaw'), id: 'jackdaw-test', ownerSeatId: 1 }
    const artifact = { id: 'artifact-test', name: 'Artifact', type_line: 'Artifact' }
    const seats: any[] = [
      {
        id: 1, battlefieldCards: [vehicle, artifact], handCards: [discard], handCount: 1,
        graveyardCards: [], graveyardCount: 0, mainDeck: [drawOne, drawTwo], deckCount: 2,
      },
      { id: 2, battlefieldCards: [], handCards: [], graveyardCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, continuousEffects: [] }
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }
    const events: any[] = []

    expect(executeRuleInstruction(seats, state, stackObject, { type: 'effectProgram', program: [
      { op: 'discardHand', player: 'you' },
      { op: 'draw', players: 'you', amount: { count: { controller: 'you', types: ['Artifact'] } } }] }, events)).toBeFalsy()
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['discarded-card'])
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['draw-two', 'draw-one'])
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'card-discarded', cardId: 'discarded-card',
    })]))
  })

  it('returns only milled land cards tapped under the Vehicle controller', () => {
    const vehicle = { ...cards.get('Hedge Shredder'), id: 'hedge-test', ownerSeatId: 1 }
    const land = { id: 'milled-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 2 }
    const nonland = { id: 'milled-spell', name: 'Spell', type_line: 'Instant', ownerSeatId: 2 }
    const seats: any[] = [
      { id: 1, battlefieldCards: [vehicle], graveyardCards: [], handCards: [] },
      { id: 2, battlefieldCards: [], graveyardCards: [land, nonland], handCards: [] },
    ]
    const state: any = { turnNumber: 1, continuousEffects: [] }
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }
    const events: any[] = []

    expect(executeRuleInstruction(seats, state, stackObject, {
      type: 'effectProgram', program: [{ do: 'forEach',
        cardIds: [land.id, nonland.id], bind: 'milledCard',
        body: [{ op: 'mark', mark: 'graveyardLandReturnedTapped', cardFrom: 'milledCard' }] }],
    }, events)).toBeFalsy()
    expect(seats[2 - 1].graveyardCards.map((card: any) => card.id)).toEqual(['milled-spell'])
    expect(seats[0].battlefieldCards.find((card: any) => card.id === land.id))
      .toMatchObject({ ownerSeatId: 2, rotation: 90 })
  })

  it('puts a selected Hero creature from hand onto the battlefield', () => {
    const vehicle = { ...cards.get('Avengers Quinjet'), id: 'quinjet-test', ownerSeatId: 1 }
    const hero = {
      id: 'hero-test', name: 'Hero', ownerSeatId: 1, type_line: 'Creature — Hero',
      power: '2', toughness: '2', keywords: [],
    }
    const seats: any[] = [
      { id: 1, battlefieldCards: [vehicle], handCards: [hero], handCount: 1, graveyardCards: [] },
      { id: 2, battlefieldCards: [], handCards: [], graveyardCards: [] },
    ]
    const state: any = { turnNumber: 2, continuousEffects: [] }
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }
    const events: any[] = []

    expect(executeRuleInstruction(seats, state, stackObject, {
      type: 'effectProgram', program: [{ op: 'putHandCreatureOntoBattlefield', card: hero.id }],
    }, events)).toBeFalsy()
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].battlefieldCards).toContain(hero)
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'permanent-entered', cardId: hero.id, enteredFromZone: 'hand',
    })]))
  })

  it('gains control of the defending player’s chosen creature and has it attack them', () => {
    const vehicle = { ...cards.get('Midnight Crusader Shuttle'), id: 'midnight-test', ownerSeatId: 1 }
    const creature = {
      id: 'defender-creature', name: 'Defender Creature', ownerSeatId: 2,
      type_line: 'Creature — Test', power: '2', toughness: '2', keywords: [], rotation: 0,
    }
    const seats: any[] = [
      { id: 1, battlefieldCards: [vehicle], handCards: [], graveyardCards: [] },
      { id: 2, battlefieldCards: [creature], handCards: [], graveyardCards: [] },
    ]
    const state: any = {
      turnNumber: 3, step: 'declareAttackers', continuousEffects: [], attackers: [],
    }
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }
    const events: any[] = []

    expect(executeRuleInstruction(seats, state, stackObject, {
      type: 'effectProgram', program: [{"do":"if","condition":{"all":[{"playerExists":{"seat":2}},{"playerExists":"you"}]},"then":[{"do":"if","condition":{"objects":{"card":creature.id,"where":{"controller":{"seat":2},"types":["Creature"]}},"match":{}},"then":[{"op":"gainControlUntilEndOfTurn","objects":{"card":creature.id,"where":{"controller":{"seat":2},"types":["Creature"]}}},{"op":"tap","objects":{"card":creature.id}},{"op":"mark","mark":"joinedAttack","objects":{"card":creature.id},"player":{"seat":2}}]}]}],
    }, events)).toBeFalsy()
    expect(seats[0].battlefieldCards.find((card: any) => card.id === creature.id))
      .toMatchObject({ rotation: 90, temporaryControlReturnSeatId: 2 })
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(state.attackers).toContainEqual({ cardId: creature.id, defenderSeatId: 2 })
  })

  it('puts Cybership’s top two cards onto its controller’s battlefield as face-down Cybermen', () => {
    const vehicle = { ...cards.get('Cybership'), id: 'cybership-test', ownerSeatId: 1 }
    const libraryCards = [
      { id: 'cyber-bottom', name: 'Bottom', type_line: 'Land', ownerSeatId: 2 },
      { id: 'cyber-top-one', name: 'Top One', type_line: 'Sorcery', ownerSeatId: 2 },
      { id: 'cyber-top-two', name: 'Top Two', type_line: 'Creature — Test', ownerSeatId: 2 },
    ]
    const seats: any[] = [
      { id: 1, battlefieldCards: [vehicle], handCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [], mainDeck: libraryCards, deckCount: 3 },
    ]
    const state: any = { turnNumber: 2, continuousEffects: [] }
    const events: any[] = []
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }

    expect(executeRuleInstruction(seats, state, stackObject, { type: 'effectProgram', program: [
      { op: 'mark', mark: 'topCardsEnterAsFaceDownCybermen', player: { seat: 2 }, data: { count: 2 } }] }, events)).toBeFalsy()
    expect(seats[1].mainDeck.map((card: any) => card.id)).toEqual(['cyber-bottom'])
    expect(seats[0].battlefieldCards.filter((card: any) => card.isCybershipCybermanFaceDown))
      .toHaveLength(2)
    for (const card of seats[0].battlefieldCards.filter((item: any) => item.isCybershipCybermanFaceDown)) {
      expect(deriveCardCharacteristics(card).typeLine).toBe('Artifact Creature — Cyberman')
      expect(deriveCardCharacteristics(card).power).toBe(2)
      expect(deriveCardCharacteristics(card).toughness).toBe(2)
    }
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'permanent-entered', cardName: 'Face-down Cyberman', sourceZone: 'library',
    })]))
  })

  it('creates Magmatic Galleon’s Treasure for excess noncombat damage to an opposing creature', () => {
    const vehicle = { ...cards.get('Magmatic Galleon'), id: 'magmatic-test', ownerSeatId: 1 }
    const target = { id: 'overkill-target', name: 'Small Creature', ownerSeatId: 2,
      type_line: 'Creature — Test', power: '1', toughness: '2', keywords: [], rotation: 0 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [vehicle], handCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [target], handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 4, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const damageEvents: any[] = []
    const damageSource = { id: 'damage-source', name: 'Damage Source', type_line: 'Artifact' }

    expect(executeRuleInstruction(seats, state, {
      controllerSeatId: 1, sourceCardId: damageSource.id, cardSnapshot: damageSource,
    }, compiled({ type: 'dealDamage', amount: 5, targetCardId: target.id, sourceCardId: damageSource.id }), damageEvents)).toBeFalsy()
    expect(damageEvents).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'damage-dealt', targetIsCreature: true, targetControllerSeatId: 2, excessDamage: 3,
    })]))

    const triggers = getBattlefieldTriggeredAbilities(seats, damageEvents, state)
    expect(queueTriggeredAbilities(seats, state, damageEvents, triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
  })

  it('returns Golden Argosy’s crew tapped at the next end step even if the Vehicle has left', () => {
    const vehicle = { ...cards.get('Golden Argosy'), id: 'argosy-test', ownerSeatId: 1,
      crewedByCardIdsThisTurn: ['argosy-crew'] }
    const crew = { id: 'argosy-crew', name: 'Crew', ownerSeatId: 2,
      type_line: 'Creature — Test', power: '1', toughness: '1', keywords: [], rotation: 90 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [vehicle], handCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [crew], handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 5, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const events: any[] = []
    const stackObject: any = { controllerSeatId: 1, sourceCardId: vehicle.id, cardSnapshot: vehicle }

    expect(executeRuleInstruction(seats, state, stackObject, { type: 'effectProgram', program: [{ op: 'mark', mark: 'crewedCreaturesExiledUntilEndStep' }] }, events)).toBeFalsy()
    expect(seats[1].battlefieldCards).toHaveLength(0)
    expect(seats[1].exileCards).toEqual(expect.arrayContaining([expect.objectContaining({
      id: crew.id, goldenArgosyReturnAtNextEndStep: true,
    })]))
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(vehicle), 1)
    const endStep = { type: 'end-step-begins', cardId: 'unrelated', seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [endStep], state)
    expect(queueTriggeredAbilities(seats, state, [endStep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).toEqual(expect.arrayContaining([expect.objectContaining({
      id: crew.id, rotation: 90,
    })]))
    expect(seats[1].exileCards).toHaveLength(0)
  })

  it('pays Filigree Racer’s energy before choosing the graveyard spell to grant Jump-start', () => {
    const vehicle = { ...cards.get('Filigree Racer'), id: 'filigree-test', ownerSeatId: 1 }
    const spell: any = { id: 'filigree-spell', name: 'Instant', ownerSeatId: 1,
      type_line: 'Instant', mana_cost: '{U}', cmc: 1, rulesSpell: { permanentType: 'instant' } }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, energyCounters: 2,
        battlefieldCards: [vehicle], handCards: [], graveyardCards: [spell], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 8, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const event = { type: 'creature-attacks', cardId: vehicle.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    const targetChoice = resolveTopOfStack(seats, state)
    expect(targetChoice.pendingKeywordChoice, JSON.stringify(targetChoice)).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(0)
    // A single instant or sorcery in the graveyard is chosen without a prompt.
    if (state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: spell.id }).ok).toBe(true)
    }
    expect(state.stack.length === 0 || resolveTopOfStack(seats, state).ok).toBe(true)
    expect(spell.jumpStartUntilTurnNumber).toBe(state.turnNumber)
  })

  it('lets each player choose Foreboding Steamboat’s linked exile creatures', () => {
    const vehicle = { ...cards.get('Foreboding Steamboat'), id: 'steamboat-test', ownerSeatId: 1 }
    const makeCreature = (id: string, ownerSeatId: number): any => ({
      id, name: id, ownerSeatId, type_line: 'Creature — Test', power: '2', toughness: '2', keywords: [],
    })
    const first = [makeCreature('first-a', 1), makeCreature('first-b', 1)]
    const second = [makeCreature('second-a', 2), makeCreature('second-b', 2)]
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [vehicle, ...first], handCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: second, handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 6, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: vehicle.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    // Each player controls exactly two eligible creatures, so both are exiled without a prompt.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(seats.flatMap((seat) => seat.exileCards).filter((card: any) =>
      card.exiledWithCardId === vehicle.id)).toHaveLength(4)
    for (const seat of seats) {
      expect(seat.battlefieldCount).toBe(seat.battlefieldCards.length)
      expect(seat.exileCount).toBe(seat.exileCards.length)
    }
    expect(vehicle.returnLinkedExileOnLeave).toBe(true)
  })

  it('casts Deluxe Dragster and Kylox spells through the linked zone paths with their replacement destinations', () => {
    const makeSpell = (id: string): any => {
      const spell: any = {
        id, name: 'Test Draw Spell', ownerSeatId: 2, type_line: 'Instant',
        mana_cost: '{U}', cmc: 1, colors: ['U'], keywords: [],
        oracle_text: 'Draw a card.',
      }
      spell.rulesSpell = getCardSpellDefinition(spell)
      expect(spell.rulesSpell).toBeTruthy()
      return spell
    }

    const dragster = { ...cards.get('Deluxe Dragster'), id: 'dragster-cast-test', ownerSeatId: 1 }
    const graveyardSpell = makeSpell('dragster-graveyard-spell')
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [dragster], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [{ id: 'drawn', name: 'Drawn', type_line: 'Creature' }] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [graveyardSpell], exileCards: [], mainDeck: [] },
    ]
    const state: any = { rulesEnabled: true, turnNumber: 9, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', continuousEffects: [], replacementEffects: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: dragster.id, targetSeatId: 2,
      seatId: 1, combatDamage: true }
    const triggers = getBattlefieldTriggeredAbilities(seats, [damage], state)
    expect(triggers).toEqual(expect.arrayContaining([expect.objectContaining({ sourceCardId: dragster.id })]))
    expect(queueTriggeredAbilities(seats, state, [damage], triggers), JSON.stringify({ triggers, damage })).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice.decision.options.map((item: any) => item.id))
      .toContain(graveyardSpell.id)
    const dragsterCast = castSpell(seats, state, 1, graveyardSpell.id, graveyardSpell.rulesSpell, {}, [], {
      sourceZone: 'effect',
    })
    expect(dragsterCast.ok, JSON.stringify({ error: dragsterCast.error, pending: state.pendingKeywordChoice })).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].exileCards.map((card: any) => card.id)).toContain(graveyardSpell.id)

    const voltstrider = { ...cards.get("Kylox's Voltstrider"), id: 'voltstrider-cast-test', ownerSeatId: 1 }
    const exiledSpell = makeSpell('voltstrider-exile-spell')
    exiledSpell.exiledWithCardId = voltstrider.id
    const kyloxSeats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [voltstrider], handCards: [],
        graveyardCards: [], exileCards: [exiledSpell], mainDeck: [{ id: 'kylox-drawn', name: 'Drawn', type_line: 'Creature' }],
        manaCounters: { white: 2, blue: 2, black: 2, red: 2, green: 2, colorless: 2 } },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const kyloxState: any = { rulesEnabled: true, turnNumber: 9, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', continuousEffects: [], replacementEffects: [], stack: [] }
    const kyloxAttack = { type: 'creature-attacks', cardId: voltstrider.id, seatId: 1 }
    const kyloxTriggers = getBattlefieldTriggeredAbilities(kyloxSeats, [kyloxAttack], kyloxState)
    expect(queueTriggeredAbilities(kyloxSeats, kyloxState, [kyloxAttack], kyloxTriggers)).toBe(1)
    expect(resolveTopOfStack(kyloxSeats, kyloxState).ok).toBe(true)
    expect(kyloxState.pendingKeywordChoice.decision.options.map((item: any) => item.id))
      .toContain(exiledSpell.id)
    expect(castSpell(kyloxSeats, kyloxState, 1, exiledSpell.id, exiledSpell.rulesSpell, {}, [], {
      sourceZone: 'effect',
    }).ok).toBe(true)
    // The trigger lets one spell be cast, so it has finished.
    expect(kyloxState.stack).toHaveLength(1)
    expect(resolveTopOfStack(kyloxSeats, kyloxState).ok).toBe(true)
    expect(kyloxSeats[1].mainDeck[0].id).toBe(exiledSpell.id)
    expect(kyloxSeats[1].graveyardCards).toHaveLength(0)
  })

  it('returns Getaway Car’s crew on attack and lets Steamboat investigate from its linked exile', () => {
    const getaway = { ...cards.get('Getaway Car'), id: 'getaway-test', ownerSeatId: 1,
      crewedByCardIdsThisTurn: ['getaway-crew'] }
    const crew = { id: 'getaway-crew', name: 'Crew', ownerSeatId: 1,
      type_line: 'Creature — Test', power: '1', toughness: '1', keywords: [] }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [getaway, crew], handCards: [], graveyardCards: [], exileCards: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [], graveyardCards: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 7, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: getaway.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(state)!.candidateCards.map((card: any) => card.id)).toEqual([crew.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: crew.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(crew)

    const steamboat = { ...cards.get('Foreboding Steamboat'), id: 'steamboat-attack-test', ownerSeatId: 1 }
    const exiled = { id: 'linked-creature', name: 'Linked Creature', ownerSeatId: 2,
      type_line: 'Creature — Test', exiledWithCardId: steamboat.id }
    seats[0].battlefieldCards.push(steamboat)
    seats[1].exileCards.push(exiled)
    const secondState: any = { turnNumber: 7, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const steamboatAttack = { type: 'creature-attacks', cardId: steamboat.id, seatId: 1 }
    const attackTriggers = getBattlefieldTriggeredAbilities(seats, [steamboatAttack], secondState)
    expect(queueTriggeredAbilities(seats, secondState, [steamboatAttack], attackTriggers)).toBe(1)
    // The only linked card is chosen without a prompt.
    expect(resolveTopOfStack(seats, secondState).ok).toBe(true)
    expect(seats[1].graveyardCards).toContain(exiled)
    expect(seats[1].graveyardCount).toBe(1)
    expect(seats[1].exileCount).toBe(0)
    expect(exiled).not.toHaveProperty('exiledWithCardId')
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
  })
})
