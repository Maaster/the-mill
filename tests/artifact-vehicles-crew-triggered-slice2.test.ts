import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition, getCardKeywordAbilitySummary, getCardRuleDefinition }
  from '../server/card-rules.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice }
  from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { activateKeywordAbility, activateLandAbility, resolveTopOfStack }
  from '../server/rules-engine.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'

const names = ['Knight Paladin', 'Magitek Armor', 'Marauding Dreadship', "Marshals' Pathcruiser",
  'Mechtitan Core', 'Mindlink Mech', 'Mizzium Tank', 'Mobilizer Mech', 'Night Scythe',
  'Perilous Snare', 'Phoenix Fleet Airship', 'Possession Engine', "Prodigy's Prototype",
  "Rangers' Aetherhive", "Rangers' Refueler", 'Ripclaw Wrangler', 'S.H.I.E.L.D. Flying Car',
  'S.H.I.E.L.D. Helicarrier', 'Shadowed Caravel', 'Sky Cycle', 'Spotcycle Scouter',
  'Strixhaven Skycoach', 'Subway Train', 'Surgehacker Mech', 'The Fire Nation Drill',
  'The Prima Vista', 'The Prydwen, Steel Flagship', 'Thopter Fabricator', 'Thundering Broodwagon',
  'Turtle Blimp']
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

const createSeat = (id: number, battlefieldCards: any[] = [], manaCounters: any = {}): any => ({
  id, lifeTotal: 40, resumeToken: `seat-${id}`, battlefieldCards, battlefieldCount: battlefieldCards.length,
  handCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters,
})

const createTurn = () => ({ rulesEnabled: true, turnNumber: 2, activeSeatId: 1,
  prioritySeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [],
  replacementEffects: [], passedPrioritySeatIds: [] } as any)

describe('Vehicles and crew: other triggered abilities (slice 2)', () => {
  it('loads the assigned card roster and reports Crew where printed', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      const card = cards.get(name)
      if (/\bCrew\b/i.test(card.oracle_text)) {
        expect(getCardKeywordAbilitySummary(card)?.crew?.amount, name).toBeGreaterThan(0)
      }
      expect(definition(name), `${name} should resolve to a card rule definition`).toBeTruthy()
    }
  })

  it('uses only valid declarative instructions for implemented card text', () => {
    const invalid = names.flatMap((name) => [...(definition(name)?.triggeredAbilities ?? []),
      ...(definition(name)?.activatedAbilities ?? []), ...(definition(name)?.keywordAbilities?.exhaust ?? [])]
      .flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => !isValidRuleInstruction(instruction))
      .map((instruction: any) => `${name}: ${instruction.type}`))
    expect(invalid).toEqual([])
  })

  it('compiles representative entry and cast triggers from the assigned cards', () => {
    expect(definition('Knight Paladin')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        legacy({ type: 'dealDamageToEachOpponent', amount: 4 }),
      ]) }),
    ]))
    expect(definition('Spotcycle Scouter')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        legacy({ type: 'scry', count: 2 }),
      ]) }),
    ]))
    expect(definition('Night Scythe')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ op: 'createTokens', amount: 1 }),
        ]) }),
      ]) }),
    ]))
  })

  it('Night Scythe creates a 2/2 black Necron Warrior when it enters', () => {
    const scythe = { ...cards.get('Night Scythe'), id: 'slice2-scythe', ownerSeatId: 1 }
    const seats = [createSeat(1, [scythe]), createSeat(2)]
    const state = createTurn()
    const event = { type: 'permanent-entered', cardId: scythe.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const warrior = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Necron Warrior')
    expect(warrior).toMatchObject({ power: 2, toughness: 2, colors: ['B'] })
  })

  it('S.H.I.E.L.D. Helicarrier creates two Soldier tokens when it enters', () => {
    const helicarrier = { ...cards.get('S.H.I.E.L.D. Helicarrier'), id: 'slice2-helicarrier', ownerSeatId: 1 }
    const seats = [createSeat(1, [helicarrier]), createSeat(2)]
    const state = createTurn()
    const event = { type: 'permanent-entered', cardId: helicarrier.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(triggers.some((trigger: any) => trigger.sourceCardId === helicarrier.id
      && trigger.instructions?.some((instruction: any) => instruction.program?.[0]?.op === 'createTokens'))).toBe(true)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const soldiers = seats[0].battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Soldier')
    expect(soldiers).toHaveLength(2)
    expect(soldiers[0]).toMatchObject({ power: 1, toughness: 1, colors: ['W'] })
  })

  it('Turtle Blimp creates a 2/2 red Mutant when it enters', () => {
    const blimp = { ...cards.get('Turtle Blimp'), id: 'slice2-turtle-blimp', ownerSeatId: 1 }
    const seats = [createSeat(1, [blimp]), createSeat(2)]
    const state = createTurn()
    const event = { type: 'permanent-entered', cardId: blimp.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const mutant = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Mutant')
    expect(mutant).toMatchObject({ power: 2, toughness: 2, colors: ['R'] })
  })

  it('Marauding Dreadship creates an Incubator with two counters that can transform', () => {
    const dreadship = { ...cards.get('Marauding Dreadship'), id: 'slice2-dreadship', ownerSeatId: 1 }
    const seats = [createSeat(1, [dreadship], { colorless: 2 }), createSeat(2)]
    const state = createTurn()
    const event = { type: 'permanent-entered', cardId: dreadship.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const incubator = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Incubator')
    expect(incubator).toMatchObject({ plusOneCounters: 2, type_line: 'Token Artifact — Incubator' })
    expect(activateLandAbility(seats, state, 1, incubator.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(incubator.type_line).toBe('Token Artifact Creature — Phyrexian')
    expect(deriveCardCharacteristics(incubator, state.continuousEffects, seats, state).power).toBe(2)
  })

  it('Magitek Armor creates a 1/1 Hero when it enters', () => {
    const armor = { ...cards.get('Magitek Armor'), id: 'slice2-magitek-armor', ownerSeatId: 1 }
    const seats = [createSeat(1, [armor]), createSeat(2)]
    const state = createTurn()
    const event = { type: 'permanent-entered', cardId: armor.id, seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const hero = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Hero')
    expect(hero).toMatchObject({ power: 1, toughness: 1 })
  })

  it('requires legal crew power and turns an uncrewed Vehicle into a creature until end of turn', () => {
    const vehicle = { ...cards.get('Knight Paladin'), id: 'slice2-paladin', ownerSeatId: 1, rotation: 0 }
    const crew = { id: 'slice2-crew', name: 'Crew', ownerSeatId: 1,
      type_line: 'Creature — Pilot', power: '1', toughness: '1', rotation: 0, keywords: [] }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle, crew], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
    ]
    const state: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    expect(deriveCardCharacteristics(vehicle, [], seats, state).typeLine).not.toContain('Creature')
    expect(activateKeywordAbility(seats, state, 1, vehicle.id, 'crew', undefined, [], []).ok).toBe(false)
    expect(activateKeywordAbility(seats, state, 1, vehicle.id, 'crew', undefined, [], [crew.id]).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(deriveCardCharacteristics(vehicle, state.continuousEffects, seats, state).typeLine).toContain('Creature')
    expect(crew.rotation).toBe(90)
  })

  it('activates Marshals’ Pathcruiser Exhaust for all five colors and its counters', () => {
    const vehicle = { ...cards.get("Marshals' Pathcruiser"), id: 'slice2-pathcruiser', ownerSeatId: 1,
      rotation: 0 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {
          white: 1, blue: 1, black: 1, red: 1, green: 1, colorless: 0,
        } },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
    ]
    const state: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    expect(getCardKeywordAbilitySummary(vehicle)?.exhaust).toHaveLength(1)
    const activation = activateKeywordAbility(seats, state, 1, vehicle.id, 'exhaust', undefined,
      [], [], 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(vehicle.plusOneCounters).toBe(2)
    expect(deriveCardCharacteristics(vehicle, state.continuousEffects, seats, state).typeLine).toContain('Creature')
  })

  it('preserves Vehicle power/toughness while applying Mizzium Tank’s temporary bonus', () => {
    const vehicle = { ...cards.get('Mizzium Tank'), id: 'slice2-tank', ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [vehicle], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], manaCounters: {} },
    ]
    const state: any = { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', stack: [], continuousEffects: [], replacementEffects: [],
      passedPrioritySeatIds: [] }
    const ability = definition('Mizzium Tank')?.triggeredAbilities?.find(
      (candidate: any) => candidate.eventType === 'noncreature-spell-cast')
    expect(ability?.instructions).toHaveLength(2)
    for (const template of ability.instructions) {
      const instruction = template.type === 'addContinuousEffect'
        ? { ...template, effect: { ...template.effect, sourceCardId: vehicle.id } }
        : { ...template, targetCardId: vehicle.id }
      expect(executeRuleInstruction(seats, state, { controllerSeatId: 1, sourceCardId: vehicle.id },
        instruction)).toBeFalsy()
    }
    const characteristics = deriveCardCharacteristics(vehicle, state.continuousEffects, seats, state)
    expect(characteristics.typeLine).toContain('Creature')
    expect(Number(characteristics.power)).toBe(Number(vehicle.power) + 1)
    expect(Number(characteristics.toughness)).toBe(Number(vehicle.toughness) + 1)
  })

  it('transforms Marauding Dreadship’s Incubator for {2} and keeps its counters', () => {
    const incubator = { id: 'slice2-incubator', name: 'Incubator', ownerSeatId: 1,
      isToken: true, type_line: 'Token Artifact — Incubator', plusOneCounters: 2,
      oracle_text: '{2}: Transform this artifact. It transforms into a 0/0 Phyrexian artifact creature.',
      power: undefined, toughness: undefined, rotation: 0 }
    const seats = [createSeat(1, [incubator], { colorless: 2 }), createSeat(2)]
    const state = createTurn()
    expect(getCardActivatedAbilityDefinition(incubator)?.activatedAbilities).toHaveLength(1)
    const activated = activateLandAbility(seats, state, 1, incubator.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(incubator.type_line).toBe('Token Artifact Creature — Phyrexian')
    expect(incubator.plusOneCounters).toBe(2)
    expect(deriveCardCharacteristics(incubator, state.continuousEffects, seats, state).power).toBe(2)
  })

  it('returns Mechtitan Core’s four linked permanents tapped when Mechtitan leaves', () => {
    const core = { ...cards.get('Mechtitan Core'), id: 'slice2-core', ownerSeatId: 1,
      type_line: 'Artifact — Vehicle', rotation: 0 }
    const materials = Array.from({ length: 4 }, (_, index) => ({ id: `slice2-material-${index}`,
      ownerSeatId: 1, name: `Artifact ${index}`, type_line: 'Artifact Creature — Construct',
      power: '1', toughness: '1', cmc: 2, rotation: 0, keywords: [], colors: [] }))
    const seats = [createSeat(1, [core, ...materials], { colorless: 5 }), createSeat(2)]
    const state = createTurn()
    const activated = activateLandAbility(seats, state, 1, core.id, 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, materials.map((card) => card.id))
    expect(activated.ok, activated.error).toBe(true)
    expect(seats[0].exileCards).toHaveLength(5)
    expect(seats[0].exileCards.filter((card: any) => card.id !== core.id)
      .every((card: any) => card.exiledWithCardId === core.id)).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const mechtitan = seats[0].battlefieldCards.find((card: any) => card.name === 'Mechtitan')
    expect(mechtitan).toBeTruthy()
    const left = destroyPermanentForRules(seats, state, mechtitan.id)
    expect(left).toBeTruthy()
    queueTriggeredAbilities(seats, state, [left!.event], getBattlefieldTriggeredAbilities)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => materials.some((item) => item.id === card.id)))
      .toHaveLength(4)
    expect(seats[0].battlefieldCards.filter((card: any) => materials.some((item) => item.id === card.id))
      .every((card: any) => card.rotation === 90)).toBe(true)
  })

  it('makes Mindlink Mech copy only its nonlegendary crew member as a 4/3 Vehicle artifact', () => {
    const mech = { ...cards.get('Mindlink Mech'), id: 'slice2-mindlink', ownerSeatId: 1, rotation: 0 }
    const crew = { id: 'slice2-nonlegendary-crew', name: 'Scout', ownerSeatId: 1,
      type_line: 'Creature — Human Scout', power: '2', toughness: '1', rotation: 0,
      colors: ['G'], keywords: [] }
    const legendary = { id: 'slice2-legendary-crew', name: 'Captain', ownerSeatId: 1,
      type_line: 'Legendary Creature — Human', power: '1', toughness: '1', rotation: 0,
      colors: ['W'], keywords: [] }
    const seats = [createSeat(1, [mech, crew, legendary]), createSeat(2)]
    const state = createTurn()
    expect(activateKeywordAbility(seats, state, 1, mech.id, 'crew', undefined,
      getBattlefieldTriggeredAbilities, [crew.id]).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(triggerTargetView(state)).toMatchObject({ kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: crew.id })] })
    expect(triggerTargetView(state)!.candidateCards.some((candidate: any) => candidate.id === legendary.id)).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: crew.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(mech, state.continuousEffects, seats, state)
    expect(characteristics.typeLine).toMatch(/Artifact/)
    expect(characteristics.typeLine).toMatch(/Creature/)
    expect(characteristics.typeLine).toContain('Vehicle')
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Flying')
  })

  it('returns Possession Engine’s creature to its former controller when the Vehicle leaves', () => {
    const engine = { ...cards.get('Possession Engine'), id: 'slice2-engine', ownerSeatId: 1,
      type_line: 'Artifact — Vehicle', rotation: 0 }
    const captive: any = { id: 'slice2-captive', name: 'Captive', ownerSeatId: 2,
      type_line: 'Creature — Human', power: '2', toughness: '2', rotation: 0, keywords: [] }
    const seats = [createSeat(1, [engine]), createSeat(2, [captive])]
    const state = createTurn()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered',
      cardId: engine.id, seatId: 1, typeLine: engine.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: captive.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(captive)
    expect(canBlockAttacker(seats, state, captive, { id: 'attacker', type_line: 'Creature',
      power: '1', toughness: '1' }, seats[0])).toBe(false)
    const left = destroyPermanentForRules(seats, state, engine.id)
    expect(left).toBeTruthy()
    expect(seats[1].battlefieldCards).toContain(captive)
    expect(captive.prohibitAttackAndBlockWhileSourceCardId).toBeUndefined()
  })

  it('lets Prodigy’s Pilot crew a Vehicle with its two-point power bonus', () => {
    const prototype = { ...cards.get("Prodigy's Prototype"), id: 'slice2-prototype',
      ownerSeatId: 1, type_line: 'Artifact — Vehicle', rotation: 0 }
    const otherVehicle = { id: 'slice2-attacking-vehicle', name: 'Attacker', ownerSeatId: 1,
      type_line: 'Artifact Creature — Vehicle', rotation: 0, keywords: [] }
    const seats = [createSeat(1, [prototype, otherVehicle]), createSeat(2)]
    const state = createTurn()
    expect(definition("Prodigy's Prototype")?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject({ type: 'effectProgram', program: expect.arrayContaining([
        expect.objectContaining({ op: 'createTokens', amount: 1,
          token: expect.objectContaining({ name: 'Pilot', crewPowerBonus: 2 }) }),
      ]) })
    const attackEvent = { type: 'creature-attacks', cardId: otherVehicle.id,
      seatId: 1, cardName: otherVehicle.name, typeLine: otherVehicle.type_line,
      cardSubtypes: ['Vehicle'] }
    expect(queueTriggeredAbilities(seats, state, [attackEvent],
      flatBattlefieldTriggers(seats, [attackEvent], state))).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const pilot = seats[0].battlefieldCards.find((card: any) => card.name === 'Pilot')
    expect(pilot).toMatchObject({ power: 1, crewPowerBonus: 2 })
    const vehicle = { ...cards.get('Mizzium Tank'), id: 'slice2-crew-target', ownerSeatId: 1,
      rotation: 0 }
    seats[0].battlefieldCards.push(vehicle)
    expect(activateKeywordAbility(seats, state, 1, vehicle.id, 'crew', undefined, [], [pilot.id]).ok)
      .toBe(true)
  })

  it('Thopter Fabricator creates a Thopter on its controller’s second draw', () => {
    const fabricator = { ...cards.get('Thopter Fabricator'), id: 'slice2-thopter-fabricator', ownerSeatId: 1 }
    const seats = [createSeat(1, [fabricator]), createSeat(2)]
    const state = createTurn()
    const draws = [{ type: 'card-drawn', seatId: 1, cardId: 'draw-1' },
      { type: 'card-drawn', seatId: 1, cardId: 'draw-2' }]
    const triggers = flatBattlefieldTriggers(seats, draws, state)
    expect(queueTriggeredAbilities(seats, state, draws, triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Thopter')).toHaveLength(1)
  })

  it('The Prydwen creates a Human Knight with its artifact-entry bonus', () => {
    const prydwen = { ...cards.get('The Prydwen, Steel Flagship'), id: 'slice2-prydwen', ownerSeatId: 1 }
    const seats = [createSeat(1, [prydwen]), createSeat(2)]
    const state = createTurn()
    state.artifactsEnteredThisTurnBySeatId = { 1: 1 }
    const event = { type: 'permanent-entered', cardId: 'other-artifact', seatId: 1,
      typeLine: 'Artifact', isToken: false }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const knight = seats[0].battlefieldCards.find((card: any) => card.name === 'Human Knight')
    expect(knight).toBeTruthy()
    expect(deriveCardCharacteristics(knight, state.continuousEffects, seats, state)).toMatchObject({
      power: 4, toughness: 4,
    })
  })

  it('Rangers’ Aetherhive creates a Thopter after its Exhaust ability resolves', () => {
    const aetherhive = { ...cards.get("Rangers' Aetherhive"), id: 'slice2-aetherhive', ownerSeatId: 1 }
    const seats = [createSeat(1, [aetherhive]), createSeat(2)]
    const state = createTurn()
    const event = { type: 'activated-ability-activated', seatId: 1,
      stackObjectSnapshot: { label: "Rangers' Aetherhive Exhaust" } }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Thopter')).toHaveLength(1)
  })

  it('taps The Fire Nation Drill only when accepted and destroys a creature with power at most four', () => {
    const drill = { ...cards.get('The Fire Nation Drill'), id: 'slice2-drill', ownerSeatId: 1,
      rotation: 0 }
    const small = { id: 'slice2-small-creature', name: 'Small', ownerSeatId: 2,
      type_line: 'Creature — Scout', power: '4', toughness: '4', rotation: 0, keywords: [] }
    const large = { id: 'slice2-large-creature', name: 'Large', ownerSeatId: 2,
      type_line: 'Creature — Giant', power: '5', toughness: '5', rotation: 0, keywords: [] }
    const seats = [createSeat(1, [drill]), createSeat(2, [small, large])]
    const state = createTurn()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: drill.id,
      seatId: 1, typeLine: drill.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({ kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: small.id })] })
    expect(triggerTargetView(state)!.candidateCards.some((candidate: any) => candidate.id === large.id)).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: small.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(drill.rotation).toBe(90)
    expect(seats[1].battlefieldCards).not.toContain(small)
    expect(seats[1].battlefieldCards).toContain(large)
  })

  it('turns each Phoenix Fleet Airship into a creature at eight controlled copies', () => {
    const airships = Array.from({ length: 8 }, (_, index) => ({
      ...cards.get('Phoenix Fleet Airship'), id: `slice2-airship-${index}`, ownerSeatId: 1,
      isToken: index > 0, rotation: 0,
    }))
    const seats = [createSeat(1, airships), createSeat(2)]
    const state = createTurn()
    expect(deriveCardCharacteristics(airships[0], getBattlefieldContinuousEffects(seats), seats, state)
      .typeLine).toContain('Creature')
    expect(deriveCardCharacteristics(airships[7], getBattlefieldContinuousEffects(seats), seats, state)
      .typeLine).toContain('Creature')
    seats[0].battlefieldCards.pop()
    expect(deriveCardCharacteristics(airships[0], getBattlefieldContinuousEffects(seats), seats, state)
      .typeLine).not.toContain('Creature')
  })

  it('copies Phoenix Fleet Airship at its controller’s end step only after a sacrifice', () => {
    const airship = { ...cards.get('Phoenix Fleet Airship'), id: 'slice2-airship', ownerSeatId: 1, rotation: 0 }
    const seats = [createSeat(1, [airship]), createSeat(2)]
    const state = createTurn()
    const endStep = (seatId: number) => [{ type: 'end-step-begins', seatId }]
    expect(queueTriggeredAbilities(seats, state, endStep(1), getBattlefieldTriggeredAbilities)).toBe(0)
    state.permanentsSacrificedThisTurnBySeatId = { 1: state.turnNumber }
    expect(queueTriggeredAbilities(seats, state, endStep(2), getBattlefieldTriggeredAbilities)).toBe(0)
    expect(queueTriggeredAbilities(seats, state, endStep(1), getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const token = seats[0].battlefieldCards.find((card: any) => card.isToken)
    expect(token).toMatchObject({ name: 'Phoenix Fleet Airship', type_line: 'Token Artifact — Vehicle',
      ownerSeatId: 1, isToken: true })
  })

  it('limits Thundering Broodwagon’s entry target to mana value four or less', () => {
    const wagon = { ...cards.get('Thundering Broodwagon'), id: 'slice2-wagon', ownerSeatId: 1,
      type_line: 'Artifact — Vehicle', rotation: 0 }
    const four = { id: 'slice2-mv4', name: 'Mana value four', ownerSeatId: 2,
      type_line: 'Artifact', cmc: 4, rotation: 0 }
    const five = { id: 'slice2-mv5', name: 'Mana value five', ownerSeatId: 2,
      type_line: 'Enchantment', cmc: 5, rotation: 0 }
    const seats = [createSeat(1, [wagon]), createSeat(2, [four, five])]
    const state = createTurn()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: wagon.id,
      seatId: 1, typeLine: wagon.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({ kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: four.id })] })
    expect(triggerTargetView(state)!.candidateCards.some((candidate: any) => candidate.id === five.id)).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: four.id }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContain(four)
    expect(seats[1].battlefieldCards).toContain(five)
  })
})
