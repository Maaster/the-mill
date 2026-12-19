import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compiled, legacy, animated } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'

const names = [
  'Mobile Homestead', 'Mole Module', 'Mukotai Soulripper', 'Mysterious Limousine',
  "N'Yami-Class Mother Ship", 'Nautiloid Ship', 'Necron Monolith', 'Parhelion II',
  'Passenger Ferry', "Raiders' Karve", 'Reaver Titan', 'Recon Craft Theta',
  'Renegade Freighter', 'Ribskiff', 'RMS Titanic', 'Rocketeer Boostbuggy',
  'Rolling Hamsphere', 'Royal Talon Fighter Jet', 'Salvation Engine',
  'Silent Submersible', 'Skysovereign, Consul Flagship', 'Smoldering Stagecoach',
  "Smuggler's Buggy", "Smuggler's Copter", 'Spider-Mobile', 'Subterranean Schooner',
  'TARDIS', 'The Belligerent', 'The Falcon, Airship Restored', 'The Indomitable',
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
      id: String(row[0]), name: String(row[1]), type_line: String(row[2] ?? ''),
      mana_cost: String(row[3] ?? ''), cmc: Number(row[4] ?? 0),
      oracle_text: String(row[5] ?? ''), keywords: JSON.parse(String(row[6] ?? '[]')),
      card_faces: JSON.parse(String(row[7] ?? '[]')), colors: JSON.parse(String(row[8] ?? '[]')),
      power: row[9], toughness: row[10],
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

describe('Vehicles and crew: combat and attack triggers (slice 2)', () => {
  it('loads all 30 assigned cards with printed crew abilities', () => {
    expect(cards.size).toBe(names.length)
    for (const name of names) {
      expect(getCardKeywordAbilitySummary(cards.get(name))?.crew?.amount, name).toBeGreaterThan(0)
    }
  })

  it('preserves the already full Smuggler’s Copter regression', () => {
    expect(definition("Smuggler's Copter")?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'creature-attacks' }),
      expect.objectContaining({ eventType: 'creature-blocks' }),
    ]))
  })

  it('uses only validated instructions for the declarative profiles', () => {
    const invalid = names.flatMap((name) => (definition(name)?.triggeredAbilities ?? [])
      .flatMap((ability: any) => ability.instructions ?? [])
      .filter((instruction: any) => !isValidRuleInstruction(instruction))
      .map((instruction: any) => `${name}: ${instruction.type}`))
    expect(invalid).toEqual([])
  })

  it('compiles the land, token, draw, and attack damage effects', () => {
    expect(definition('Mobile Homestead')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'creature-attacks', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ bind: 'top' })]) }),
      ]) }),
    ]))
    expect(definition('Parhelion II')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject({ type: 'effectProgram', bindings: { attackTarget: 'eventAttackTarget' },
        program: expect.arrayContaining([expect.objectContaining({ op: 'createTokens', amount: 2,
          tapped: true, attacking: { defender: { binding: 'attackTarget' } } })]) })
    expect(definition('Ribskiff')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject(compiled({ type: 'drawCards', count: 1 }))
    expect(definition('Reaver Titan')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject(legacy({ type: 'dealDamageToEachOpponent', amount: 5 }))
    expect(definition('Mole Module')?.triggeredAbilities?.[0]?.instructions)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram',
          program: expect.arrayContaining([expect.objectContaining({ op: 'mill', amount: 4, bind: 'milled' }),
            expect.objectContaining({ op: 'moveChosenGraveyardCard', to: 'battlefield' })]) }),
      ]))
    expect(definition('Necron Monolith')?.triggeredAbilities?.[0]?.instructions?.[0])
      .toMatchObject({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'mill', amount: 3 })]) })
    expect(definition('Nautiloid Ship')?.triggeredAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        eventType: 'permanent-entered', instructions: expect.arrayContaining([
          expect.objectContaining({ type: 'effectProgram', targetSeatId: 'targetSeat' }),
        ]),
      })]))
    expect(definition('RMS Titanic')?.triggeredAbilities?.[0]?.instructions)
      .toEqual(expect.arrayContaining([
        { type: 'effectProgram', program: [{ op: 'sacrifice', objects: { source: true } }] },
        expect.objectContaining({ type: 'effectProgram', count: 'eventDamageAmount',
          program: expect.arrayContaining([expect.objectContaining({ op: 'createTokens',
            amount: { slot: 'count' } })]) }),
      ]))
    expect(definition('Renegade Freighter')?.triggeredAbilities?.[0]?.instructions)
      .toEqual(expect.arrayContaining([legacy({ type: 'addContinuousEffect' })]))
    expect(definition('Spider-Mobile')?.triggeredAbilities?.map((ability: any) => ability.eventType))
      .toEqual(expect.arrayContaining(['creature-attacks', 'creature-blocks']))
    expect(definition('Recon Craft Theta')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ op: 'createTokens', amount: 1,
            token: expect.objectContaining({ power: 0, toughness: 0, plusOneCounters: 1 }) }),
        ]) }),
      ]) }),
      expect.objectContaining({ eventType: 'creature-attacks', instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ op: 'proliferate' })]) }),
      ]) }),
    ]))
    expect(definition('Royal Talon Fighter Jet')?.triggeredAbilities)
      .toHaveLength(2)
    expect(definition('Royal Talon Fighter Jet')?.triggeredAbilities?.every((ability: any) =>
      ability.instructions?.[0]?.type === 'effectProgram')).toBe(true)
    expect(getCardSpellDefinition(cards.get('Royal Talon Fighter Jet')))
      .toMatchObject({ variableManaCost: true, entryCounterFromX: { counterType: '+1/+1' } })
  })

  it('compiles the remaining supported slice 2 Vehicle abilities', () => {
    expect(definition('Mysterious Limousine')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ op: 'exileUntilSourceLeaves', returnOthers: true })] }),
      ]) }),
    ]))
    expect(definition('Passenger Ferry')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', targetCardId: 'targetCard', program: expect.arrayContaining([expect.objectContaining({ do: 'payCost', then: [expect.objectContaining({ op: 'modify' })] })]) }),
      ]) }),
    ]))
    const titanCharacteristics = deriveCardCharacteristics(cards.get('Reaver Titan'), [], [], {})
    expect(titanCharacteristics.protectionFromManaValueAtMost).toBe(3)
    expect(isProtectedFromCard(titanCharacteristics, { cmc: 3 })).toBe(true)
    expect(isProtectedFromCard(titanCharacteristics, { cmc: 4 })).toBe(false)
    expect(definition('Rocketeer Boostbuggy')?.keywordAbilities?.exhaust).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        animated(),
        legacy({ type: 'addCounter', counterType: '+1/+1' }),
      ]) }),
    ]))
    expect(definition('Rolling Hamsphere')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
          expect.objectContaining({ op: 'createTokens', amount: 3,
            token: expect.objectContaining({ name: 'Hamster' }) }),
        ]) }),
        legacy({ type: 'dealDamage' }),
      ]) }),
    ]))
    expect(definition('Salvation Engine')?.continuousEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetSelector: 'otherArtifactCreaturesYouControl' }),
    ]))
    expect(definition('Smoldering Stagecoach')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        expect.objectContaining({ type: 'effectProgram', program: [
          expect.objectContaining({ op: 'grantNextSpellPermission', kind: 'cascade', spellType: 'Instant' }),
          expect.objectContaining({ op: 'grantNextSpellPermission', kind: 'cascade', spellType: 'Sorcery' }),
        ] }),
      ]) }),
    ]))
    expect(definition("Smuggler's Buggy")?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        // RV45: Hideaway 4 itself is the catalog keyword's.
        expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'grantHideawayPlay', castOnly: true })]) }),
      ]) }),
    ]))
    expect(definition('Subterranean Schooner')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ instructions: expect.arrayContaining([
        legacy({ type: 'explore', targetMustBeCrewedBySource: true }),
      ]) }),
    ]))
    expect(definition('The Belligerent')?.playTopCardFromLibraryIfAttackedThisTurn).toBe(true)
    expect(definition('The Falcon, Airship Restored')?.activatedAbilities)
      .toEqual(expect.arrayContaining([expect.objectContaining({ activationZone: 'graveyard' })]))
    expect(definition('The Indomitable')?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'damage-dealt', instructions: expect.arrayContaining([
        expect.objectContaining(compiled({ type: 'drawCards', count: 1 })),
      ]) }),
    ]))
  })

  it('Parhelion II creates two tapped Angels attacking the same defender', () => {
    const parhelion = { ...cards.get('Parhelion II'), id: 's2-parhelion', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [parhelion], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'creature-attacks', cardId: parhelion.id, seatId: 1, defenderSeatId: 2 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    const resolution = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolution.ok, JSON.stringify(resolution)).toBe(true)
    const angels = seats[0].battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Angel')
    expect(angels).toHaveLength(2)
    expect(angels.every((angel: any) => angel.rotation === 90)).toBe(true)
    expect(state.attackers).toEqual(angels.map((angel: any) => ({ cardId: angel.id, defenderSeatId: 2 })))
  })

  it('The Belligerent creates a Treasure when it attacks', () => {
    const ship = { ...cards.get('The Belligerent'), id: 'slice2-belligerent', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [ship], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: ship.id, seatId: 1, defenderSeatId: 2 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(1)
  })

  it('Rolling Hamsphere creates three Hamsters before dealing damage to its target', () => {
    const hamsphere = { ...cards.get('Rolling Hamsphere'), id: 'slice2-hamsphere', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [hamsphere], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: hamsphere.id, seatId: 1, defenderSeatId: 2 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Hamster')).toHaveLength(3)
    expect(seats[1].lifeTotal).toBe(17)
  })

  it('Recon Craft Theta creates an Alien with a +1/+1 counter when it enters', () => {
    const theta = { ...cards.get('Recon Craft Theta'), id: 's2-recon-craft-theta', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [theta], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const event = { type: 'permanent-entered', cardId: theta.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const alien = seats[0].battlefieldCards.find((permanent: any) => permanent.isToken
      && permanent.name === 'Alien')
    expect(alien).toMatchObject({ power: 0, toughness: 0, plusOneCounters: 1, colors: ['U'] })
    expect(deriveCardCharacteristics(alien, state.continuousEffects, seats, state).power).toBe(1)
  })

  it('activates Crew only with legal ready creatures', () => {
    const mobile = { ...cards.get('Mobile Homestead'), id: 'slice2-mobile', ownerSeatId: 1, rotation: 0 }
    const crew = { id: 'slice2-crew', name: 'Crew', ownerSeatId: 1,
      type_line: 'Creature — Human', power: '3', toughness: '3', rotation: 0, keywords: [] }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [mobile, crew], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
      prioritySeatId: 1, passedPrioritySeatIds: [], attackers: [], blockers: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    expect(activateKeywordAbility(seats, state, 1, mobile.id, 'crew', undefined, [], [crew.id]).ok)
      .toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(mobile, [], seats, state).typeLine).toContain('Creature')
    const mount = { id: 'slice2-mount', name: 'Mount', ownerSeatId: 1,
      type_line: 'Creature — Mount', power: '2', toughness: '2', rotation: 0, keywords: [] }
    seats[0].battlefieldCards.push(mount)
    state.continuousEffects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(mobile, state.continuousEffects ?? [], seats, state).keywords)
      .toContain('Haste')
    seats[0].battlefieldCards.splice(seats[0].battlefieldCards.indexOf(mount), 1)
    state.continuousEffects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(mobile, state.continuousEffects ?? [], seats, state).keywords)
      .not.toContain('Haste')
    expect(activateKeywordAbility(seats, state, 1, mobile.id, 'crew', undefined, [], [crew.id]).ok)
      .toBe(false)

  })

  it('links Nautiloid’s exiled graveyard cards and creates Necron Warriors only for milled creatures', () => {
    const ship = { ...cards.get('Nautiloid Ship'), id: 'slice2-nautiloid', ownerSeatId: 1 }
    const monolith = { ...cards.get('Necron Monolith'), id: 'slice2-necron', ownerSeatId: 1 }
    const graveyardCard = { id: 'slice2-exiled-card', name: 'Exiled Creature',
      ownerSeatId: 2, type_line: 'Creature — Alien' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', battlefieldCards: [ship, monolith], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [
          { id: 'slice2-mill-spell', name: 'Spell', type_line: 'Sorcery' },
          { id: 'slice2-mill-creature-a', name: 'Creature A', type_line: 'Creature — Test' },
          { id: 'slice2-mill-creature-b', name: 'Creature B', type_line: 'Creature — Test' },
        ] },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [graveyardCard], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, continuousEffects: [], replacementEffects: [], attackers: [] }
    const exileEvents: any[] = []
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1,
      sourceCardId: ship.id, cardSnapshot: ship }, { type: 'effectProgram', targets: [{ seatId: 'targetSeat' }], targetSeatId: 2, program: [
      { op: 'exileGraveyard', players: { seat: { slot: 'targetSeatId' } }, linkTo: 'source', reportCards: true }] }, exileEvents)).toBeFalsy()
    expect(seats[1].exileCards[0].exiledWithCardId).toBe(ship.id)
    expect(seats[1].graveyardCards).toHaveLength(0)
    expect(seats[1].graveyardCount).toBe(seats[1].graveyardCards.length)
    expect(seats[1].exileCount).toBe(seats[1].exileCards.length)

    const millEvents: any[] = []
    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1,
      sourceCardId: monolith.id, cardSnapshot: monolith },
    definition('Necron Monolith')?.triggeredAbilities?.[0]?.instructions?.[0], millEvents)).toBeFalsy()
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toHaveLength(3)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Necron Warrior'))
      .toHaveLength(2)
  })

  it.each(['battlefield', 'hand'] as const)(
    'lets N’Yami put a revealed permanent into the %s',
    (destination) => {
      const ship = { ...cards.get("N'Yami-Class Mother Ship"), id: 'slice2-nyami', ownerSeatId: 1 }
      const revealed = { id: 'slice2-nyami-top', name: 'Revealed Artifact', type_line: 'Artifact' }
      const seats: any[] = [
        { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [ship], handCards: [],
          graveyardCards: [], exileCards: [], mainDeck: [revealed] },
        { id: 2, resumeToken: 'two', lifeTotal: 40, battlefieldCards: [], handCards: [],
          graveyardCards: [], exileCards: [], mainDeck: [] },
      ]
      const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
        replacementEffects: [], stack: [] }
      const damage = { type: 'damage-dealt', sourceCardId: ship.id, seatId: 1,
        targetSeatId: 2, combatDamage: true }
      const triggers = getBattlefieldTriggeredAbilities(seats, [damage], state)
      expect(queueTriggeredAbilities(seats, state, [damage], triggers)).toBe(1)
      expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
      expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: destination }).ok).toBe(true)
      if (destination === 'battlefield') {
        expect(seats[0].battlefieldCards).toContain(revealed)
      } else {
        expect(seats[0].handCards).toContain(revealed)
        expect(seats[0].handCount).toBe(1)
      }
      expect(seats[0].mainDeck).toHaveLength(0)
      expect(seats[0].deckCount).toBe(0)
      expect(state.stack).toHaveLength(0)
    },
  )

  it('puts a nonpermanent revealed by N’Yami into its controller’s hand', () => {
    const ship = { ...cards.get("N'Yami-Class Mother Ship"), id: 'slice2-nyami-nonpermanent', ownerSeatId: 1 }
    const revealed = { id: 'slice2-nyami-top-instant', name: 'Revealed Instant', type_line: 'Instant' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [ship], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [revealed] },
      { id: 2, resumeToken: 'two', lifeTotal: 40, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: ship.id, seatId: 1,
      targetSeatId: 2, combatDamage: true }
    const triggers = getBattlefieldTriggeredAbilities(seats, [damage], state)

    expect(queueTriggeredAbilities(seats, state, [damage], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(revealed)
    expect(seats[0].handCount).toBe(1)
    expect(seats[0].mainDeck).toHaveLength(0)
    expect(seats[0].deckCount).toBe(0)
  })

  it('restricts Mole Module’s permanent choice to cards milled by that trigger', () => {
    const mole = { ...cards.get('Mole Module'), id: 'slice2-mole', ownerSeatId: 1 }
    const milledArtifact = { id: 'slice2-mole-artifact', name: 'Milled Artifact', type_line: 'Artifact' }
    const unrelatedCreature = { id: 'slice2-old-graveyard', name: 'Old Creature',
      type_line: 'Creature — Test', ownerSeatId: 1 }
    const deck = [
      { id: 'slice2-mole-spell-one', name: 'Spell One', type_line: 'Instant' },
      { id: 'slice2-mole-spell-two', name: 'Spell Two', type_line: 'Sorcery' },
      { id: 'slice2-mole-spell-three', name: 'Spell Three', type_line: 'Sorcery' },
      milledArtifact,
    ]
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [mole], handCards: [],
        graveyardCards: [unrelatedCreature], exileCards: [], mainDeck: deck },
      { id: 2, resumeToken: 'two', lifeTotal: 40, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: mole.id, seatId: 1,
      targetSeatId: 2, combatDamage: true }
    const triggers = getBattlefieldTriggeredAbilities(seats, [damage], state)
    expect(queueTriggeredAbilities(seats, state, [damage], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision.options.map((option: any) => option.value)
      .filter((value: string) => value !== 'decline')).toEqual([milledArtifact.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: milledArtifact.id }).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: milledArtifact.id }))
    expect(seats[0].graveyardCards).toContain(unrelatedCreature)
  })

  it('offers Mukotai Soulripper’s optional sacrifice and applies its counter and menace', () => {
    const soulripper = { ...cards.get('Mukotai Soulripper'), id: 'slice2-soulripper', ownerSeatId: 1 }
    const artifact = { id: 'slice2-sacrifice-artifact', name: 'Sacrifice Artifact',
      ownerSeatId: 1, type_line: 'Artifact' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [soulripper, artifact], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 40, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: soulripper.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(state.pendingKeywordChoice?.decision).toMatchObject({
      type: 'chooseObjects', min: 0, max: 1, options: [{ id: artifact.id }],
    })
    const resolved = resolvePendingKeywordChoice(seats, state, 1, { values: [artifact.id] })
    expect(resolved.ok, resolved.error).toBe(true)
    expect(soulripper.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(soulripper, state.continuousEffects ?? [], seats, state).keywords)
      .toContain('Menace')
    expect(seats[0].graveyardCards).toContain(artifact)
    // The effect engine continues resolution as soon as the choice is made.
    expect(state.stack).toEqual([])
  })

  it('resolves Smuggler’s Copter’s optional draw and discard on attack', () => {
    const copter = { ...cards.get("Smuggler's Copter"), id: 'slice2-copter', ownerSeatId: 1 }
    const discard = { id: 'slice2-copter-discard', name: 'Discard', type_line: 'Sorcery' }
    const draw = { id: 'slice2-copter-draw', name: 'Draw', type_line: 'Instant' }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 40, battlefieldCards: [copter], handCards: [discard],
        graveyardCards: [], exileCards: [], mainDeck: [draw] },
      { id: 2, resumeToken: 'two', battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: copter.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: discard.id }).ok).toBe(true)
    expect(seats[0].handCards.some((card: any) => card.id === draw.id)).toBe(true)
    expect(seats[0].graveyardCards.some((card: any) => card.id === discard.id)).toBe(true)
    expect(state.stack.length === 0 || resolveTopOfStack(seats, state).ok).toBe(true)
  })

  it('sacrifices RMS Titanic after combat damage and creates matching Treasures', () => {
    const titanic = { ...cards.get('RMS Titanic'), id: 'slice2-titanic', ownerSeatId: 1 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [titanic], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: titanic.id, seatId: 1,
      targetSeatId: 2, amount: 3, combatDamage: true }
    const triggers = getBattlefieldTriggeredAbilities(seats, [damage], state)
    expect(queueTriggeredAbilities(seats, state, [damage], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.some((card: any) => card.id === titanic.id)).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure'))
      .toHaveLength(3)
  })

  it('creates Soldiers equal to Royal Talon Fighter Jet’s +1/+1 counters when it attacks', () => {
    const jet = { ...cards.get('Royal Talon Fighter Jet'), id: 'slice2-jet', ownerSeatId: 1,
      plusOneCounters: 3 }
    const seats: any[] = [
      { id: 1, resumeToken: 'one', lifeTotal: 20, battlefieldCards: [jet], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
      { id: 2, resumeToken: 'two', lifeTotal: 20, battlefieldCards: [], handCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] },
    ]
    const state: any = { turnNumber: 1, activeSeatId: 1, continuousEffects: [],
      replacementEffects: [], stack: [] }
    const attack = { type: 'creature-attacks', cardId: jet.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(seats, [attack], state)
    expect(queueTriggeredAbilities(seats, state, [attack], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier'))
      .toHaveLength(3)
  })
})
