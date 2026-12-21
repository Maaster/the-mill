import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled, legacy } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardRuleDefinition } from '../server/card-rules.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'

const names = ['Aethersphere Harvester', 'Alacrian Armory', 'Big Wheel', 'Bomat Bazaar Barge',
  'Boommobile', 'Boosted Sloop', 'Broadcast Rambler', 'Broodheart Engine', 'Burner Rocket',
  "Captain America's Motorcycle", 'Carrion Cruiser', 'Cloudspire Skycycle', 'Clown Car',
  'Cryptcaller Chariot', 'Debris Beetle', 'Demonic Junker', 'Detention Chariot', 'Dune Drifter',
  'Enchanted Carriage', 'Fire Nation Warship', 'Fleetwheel Cruiser', 'Gastal Thrillroller',
  'Ghost Ark', 'Great Gilded Boat', 'Guidelight Matrix', 'Guidelight Pathmaker', 'Haunted Hellride',
  'High-Speed Hoverbike', 'Hulldrifter', 'Invasion Submersible']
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

const definition = (name: string) => getCardRuleDefinition(cards.get(name))

describe('Vehicles and crew: other triggered abilities (slice 1)', () => {
  it('loads all assigned cards with their printed Crew keyword', () => {
    expect(cards.size).toBe(names.length)
    const vehicles = names.filter((name) => getCardKeywordAbilitySummary(cards.get(name))?.crew)
    expect(vehicles.length).toBeGreaterThan(0)
    for (const name of vehicles) expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name).toBeGreaterThan(0)
  })

  it('uses only validated declarative instructions', () => {
    const invalid = names.flatMap((name) => [...(definition(name)?.triggeredAbilities ?? []),
      ...(definition(name)?.activatedAbilities ?? [])].flatMap((a: any) => a.instructions ?? [])
      .filter((i: any) => !isValidRuleInstruction(i)).map((i: any) => `${name}: ${i.type}`))
    expect(invalid).toEqual([])
  })

  it('creates a tapped Zombie when Cryptcaller Chariot’s controller discards', () => {
    const chariot = { ...cards.get('Cryptcaller Chariot'), id: 'slice1-cryptcaller', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [chariot], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'card-discarded', cardId: 'discarded', seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const zombies = seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Zombie')
    expect(zombies).toHaveLength(1)
    expect(zombies[0].rotation).toBe(90)
  })

  it('grows Demonic Junker only when a creature its controller controlled was destroyed', () => {
    const junker = { ...cards.get('Demonic Junker'), id: 'junker', ownerSeatId: 1 }
    const own = { id: 'own', name: 'Own', type_line: 'Creature — Bear', ownerSeatId: 1, power: '2', toughness: '2' }
    const theirs = { id: 'theirs', name: 'Theirs', type_line: 'Creature — Elf', ownerSeatId: 2, power: '1', toughness: '1' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [junker, own], graveyardCards: [], handCards: [], mainDeck: [], exileCards: [] },
      { id: 2, resumeToken: 'two', battlefieldCards: [theirs], graveyardCards: [], handCards: [], mainDeck: [], exileCards: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [], replacementEffects: [], stack: [] }
    const grow = definition('Demonic Junker')?.triggeredAbilities?.[0]?.instructions?.[1]
    const stackObject = { sourceCardId: junker.id, controllerSeatId: 1 }
    const events: any[] = []
    executeRuleInstruction(seats, state, stackObject, compiled({ type: 'destroyPermanent', targetCardId: theirs.id, targetFilter: 'permanent', requireCreature: true }), events)
    executeRuleInstruction(seats, state, stackObject, grow, events)
    expect(junker.plusOneCounters ?? 0).toBe(0)
    executeRuleInstruction(seats, state, stackObject, compiled({ type: 'destroyPermanent', targetCardId: own.id, targetFilter: 'permanent', requireCreature: true }), events)
    executeRuleInstruction(seats, state, stackObject, grow, events)
    expect(junker.plusOneCounters).toBe(2)
  })

  it('Fire Nation Warship creates a Clue when it dies', () => {
    const warship = { ...cards.get('Fire Nation Warship'), id: 'slice1-fire-nation-warship', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [warship], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-destroyed', cardId: warship.id, seatId: 1,
      typeLine: 'Artifact — Vehicle', isToken: false, destination: 'graveyard' }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
  })

  it('compiles common entry, attack, and continuous effects', () => {
    expect(definition('Big Wheel')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: [
          { op: 'discard', player: 'you', count: 1, optional: true, bind: 'discarded' },
          { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'draw', players: 'you', amount: 1 }] }] }),
      ]) }),
    ]))
    expect(definition('Hulldrifter')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        expect.objectContaining(compiled({ type: 'drawCards', count: 2 })),
      ]) }),
    ]))
    expect(definition('Boosted Sloop')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'creature-attacks', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'discard' })]) }),
      ]) }),
    ]))
    expect(definition('Great Gilded Boat')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'creature-attacks', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'discard',
          createTokenIfNonland: expect.objectContaining({ tokenName: 'Human Soldier' }) })]) }),
      ]) }),
    ]))
    expect(definition('Alacrian Armory')?.continuousEffects).toHaveLength(2)
    expect(definition('Alacrian Armory')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'beginning-of-combat', targetKind: 'permanent',
        instructions: expect.arrayContaining([expect.objectContaining({
          type: 'effectProgram',
          targets: [expect.objectContaining({ minTargets: 0, maxTargets: 1 })],
        })]) }),
    ]))
    expect(definition('Guidelight Matrix')?.activatedAbilities).toHaveLength(2)
  })

  it('Broadcast Rambler creates a flying Thopter when it enters', () => {
    const rambler = { ...cards.get('Broadcast Rambler'), id: 'slice1-rambler', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [rambler], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: rambler.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(triggers.some((trigger: any) => trigger.sourceCardId === rambler.id
      && trigger.instructions?.some((instruction: any) => instruction.program?.[0]?.op === 'createTokens'))).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const thopter = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Thopter')
    expect(thopter).toMatchObject({ power: 1, toughness: 1, keywords: ['Flying'] })
  })

  it('Enchanted Carriage creates two 1/1 white Mouse tokens when it enters', () => {
    const carriage = { ...cards.get('Enchanted Carriage'), id: 'slice1-carriage', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [carriage], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: carriage.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const mice = seats[0].battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Mouse')
    expect(mice).toHaveLength(2)
    expect(mice[0]).toMatchObject({ power: 1, toughness: 1, colors: ['W'] })
  })

  it('rolls X dice for Clown Car: a Clown Robot per odd result, a +1/+1 counter per even one', () => {
    const car = { ...cards.get('Clown Car'), id: 'slice1-clown-car', ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [car], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: car.id, seatId: 1, xValue: 4 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    const resolution = resolveTopOfStack(seats, state)
    expect(resolution.ok).toBe(true)
    const roll = resolution.events.find((item: any) => item.type === 'dice-rolled')
    expect(roll).toMatchObject({ dieSides: 6 })
    expect(roll.results).toHaveLength(4)
    const odd = roll.results.filter((value: number) => value % 2 === 1).length
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Clown Robot')).toHaveLength(odd)
    expect(car.plusOneCounters ?? 0).toBe(4 - odd)
  })

  it('compiles the remaining slice 1 Vehicle abilities into supported rules profiles', () => {
    expect(definition('Boommobile')?.keywordAbilities?.exhaust).toEqual(expect.arrayContaining([
      expect.objectContaining({ manaCostX: true, targetFilter: 'anyDamageTarget' }),
    ]))
    expect(definition('Cloudspire Skycycle')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', targetCardIds: 'targetCards', maxTargets: 2 }),
      ]) }),
    ]))
    expect(definition('Clown Car')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', count: 'eventXValue' }),
      ]) }),
    ]))
    expect(definition('Demonic Junker')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        legacy({ type: 'destroyPermanent', onePerController: true, includeController: true }),
        expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({
          condition: { happened: { event: 'creatureDestroyed', controller: 'you' } } })] }),
      ]) }),
    ]))
    expect(definition('Dune Drifter')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject({ type: 'effectProgram', program: expect.arrayContaining([
        expect.objectContaining({ op: 'bindNumber', bind: 'x' }),
        expect.objectContaining({ op: 'moveChosenGraveyardCard', to: 'battlefield' })]) })
    expect(definition('Ghost Ark')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'vehicle-crewed', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: [
          expect.objectContaining({ op: 'mark', mark: 'unearthArtifactCreatures', player: 'you' })] }),
      ]) }),
    ]))
    expect(definition('Invasion Submersible')?.keywordAbilities?.exhaust).toEqual(expect.arrayContaining([
      expect.objectContaining({ waterbendManaDiscount: 3,
        additionalPermanentCost: expect.objectContaining({ filter: 'artifactOrCreature', count: 'waterbend' }) }),
    ]))
  })

  it('saddles a chosen Mount or animates a chosen Vehicle through the shared instruction', () => {
    const armory = { ...cards.get('Alacrian Armory'), id: 'slice1-armory', ownerSeatId: 1 }
    const mount: any = { id: 'slice1-mount-choice', name: 'Mount', ownerSeatId: 1,
      type_line: 'Creature — Mount', power: '2', toughness: '2', keywords: [] }
    const vehicle = { ...cards.get('Fleetwheel Cruiser'), id: 'slice1-vehicle-choice', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [armory, mount, vehicle],
        handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 3, continuousEffects: [], replacementEffects: [] }
    const stackObject = { controllerSeatId: 1, sourceCardId: armory.id }
    expect(executeRuleInstruction(seats, state, stackObject, { type: 'effectProgram', targetCardId: mount.id, program: [{ do: 'if',
      condition: { objects: { card: { slot: 'targetCardId' }, where: { controller: 'you', typeLineHas: 'Mount' } }, match: {} },
      then: [{ op: 'mark', mark: 'mountSaddled', card: { slot: 'targetCardId' } }],
      else: [{ do: 'if', condition: { objects: { card: { slot: 'targetCardId' }, where: { controller: 'you', typeLineHas: 'Vehicle' } },
        match: {} }, then: [{ op: 'animate', objects: { card: { slot: 'targetCardId' } }, power: 'fromTarget',
        toughness: 'fromTarget', subtype: 'Vehicle', allowNonland: true }] }] }] }, [])).toBeFalsy()
    expect(mount.saddledTurnNumber).toBe(3)
    expect(executeRuleInstruction(seats, state, stackObject, { type: 'effectProgram', targetCardId: vehicle.id, program: [{ do: 'if',
      condition: { objects: { card: { slot: 'targetCardId' }, where: { controller: 'you', typeLineHas: 'Mount' } }, match: {} },
      then: [{ op: 'mark', mark: 'mountSaddled', card: { slot: 'targetCardId' } }],
      else: [{ do: 'if', condition: { objects: { card: { slot: 'targetCardId' }, where: { controller: 'you', typeLineHas: 'Vehicle' } },
        match: {} }, then: [{ op: 'animate', objects: { card: { slot: 'targetCardId' } }, power: 'fromTarget',
        toughness: 'fromTarget', subtype: 'Vehicle', allowNonland: true }] }] }] }, [])).toBeFalsy()
    expect(deriveCardCharacteristics(vehicle, state.continuousEffects, seats, state).typeLine)
      .toContain('Creature')
  })

  it('returns Gastal Thrillroller from its graveyard with a finality counter', () => {
    const gastal = { ...cards.get('Gastal Thrillroller'), id: 'slice1-gastal', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [gastal], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 3, continuousEffects: [], replacementEffects: [] }
    const events: any[] = []
    expect(getCardRuleDefinition(gastal)?.activatedAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ activationZone: 'graveyard', discardCostCount: 1,
        instructions: expect.arrayContaining([legacy({ type: 'effectProgram', program: [{ op: 'mark', mark: 'sourceReturnsWithFinality' }] })]) }),
    ]))
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: gastal.id }, { type: 'effectProgram', program: [{ op: 'mark', mark: 'sourceReturnsWithFinality' }] }, events)).toBeFalsy()
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].battlefieldCards[0].finalityCounters).toBe(1)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
  })

  it('lets Big Wheel decline its discard or draws after the chosen discard', () => {
    const wheel = { ...cards.get('Big Wheel'), id: 'slice1-big-wheel', ownerSeatId: 1 }
    const discard = { id: 'slice1-wheel-discard', name: 'Discard', type_line: 'Sorcery' }
    const draw = { id: 'slice1-wheel-draw', name: 'Draw', type_line: 'Instant' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [wheel], handCards: [discard],
        graveyardCards: [], exileCards: [], mainDeck: [draw] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: wheel.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    const choiceResult = resolvePendingKeywordChoice(seats, state, 1, { value: discard.id })
    expect(choiceResult.ok).toBe(true)
    expect(seats[0].graveyardCards.some((card: any) => card.id === discard.id)).toBe(true)
    expect(seats[0].handCards.some((card: any) => card.id === draw.id)).toBe(true)

    const declineWheel = { ...cards.get('Big Wheel'), id: 'slice1-big-wheel-decline', ownerSeatId: 1 }
    const retained = { id: 'slice1-wheel-retained', name: 'Retained', type_line: 'Sorcery' }
    const declineDraw = { id: 'slice1-wheel-decline-draw', name: 'Declined Draw', type_line: 'Instant' }
    const declineSeats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [declineWheel], handCards: [retained],
        graveyardCards: [], exileCards: [], mainDeck: [declineDraw] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const declineState: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const declineEvent = { type: 'permanent-entered', cardId: declineWheel.id, seatId: 1 }
    const declineTriggers = flatBattlefieldTriggers(declineSeats, [declineEvent], declineState)
    expect(queueTriggeredAbilities(declineSeats, declineState, [declineEvent], declineTriggers)).toBe(1)
    expect(resolveTopOfStack(declineSeats, declineState).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice(declineSeats, declineState, 1, { value: 'decline' }).ok).toBe(true)
    expect(declineSeats[0].handCards).toContain(retained)
    expect(declineSeats[0].handCards).not.toContain(declineDraw)
  })

  it('creates Great Gilded Boat’s Recruit Soldier only after a nonland discard', () => {
    const boat = { ...cards.get('Great Gilded Boat'), id: 'slice1-gilded-boat', ownerSeatId: 1 }
    const discard = { id: 'slice1-boat-discard', name: 'Discard', type_line: 'Sorcery' }
    const draw = { id: 'slice1-boat-draw', name: 'Draw', type_line: 'Instant' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [boat], handCards: [discard],
        graveyardCards: [], exileCards: [], mainDeck: [draw] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'creature-attacks', cardId: boat.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discard.id }).ok).toBe(true)
    expect(seats[0].handCards.some((card: any) => card.id === draw.id)).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Human Soldier')).toHaveLength(1)
    expect(state.stack).toHaveLength(0)
  })
})
