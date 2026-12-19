import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardAdventureSpellDefinition, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { activateLandAbility, castSpell, deriveCardCharacteristics, expireEndOfTurnEffects, getLandManaOptions, playBasicLand, queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { moveResolvedCreatureToBattlefield } from '../server/rules-instructions.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { beginTurn } from '../server/combat-rules.mjs'

const names = ['Altar of the Brood', 'Amulet of Vigor', "Angel's Tomb", 'Arena of the Ancients',
  'Cauldron of Souls', 'Chalice of the Void', 'Chimeric Coils', 'Clearwater Goblet',
  'Cloudstone Curio', 'Decoction Module', 'Eternity Vessel', 'Gate to the Aether',
  'Genesis Chamber', 'Ghirapur Orrery', 'Glint Hawk Idol', 'Horn of Greed', 'Howling Mine',
  'Isolation Cell', 'Jade Idol', 'Junkyo Bell', 'Lifeline', 'Lucky Clover', 'Mana Web',
  'Mesmeric Orb', 'Mirari', 'Noetic Scales', 'Quicksilver Fountain', 'Rings of Brighthearth',
  'Sands of Time', 'Storm Cauldron']
names.push('Strionic Resonator', 'Tangle Wire', 'The Fantasticar', 'The Pandorica',
  'Veilstone Amulet', 'Void Mirror', 'Worry Beads')

async function loadCards(): Promise<any> {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  try {
    const result = database.exec(`SELECT id,name,type_line,cmc,mana_cost,colors,keywords,
      keyword_values,keyword_costs,oracle_text,produced_mana,card_faces,legalities
      FROM cards WHERE name IN (${escaped})`)
    const cards = new Map<string, any>()
    for (const row of result[0]?.values ?? []) {
      const [id, name, type_line, cmc, mana_cost, colors, keywords, keywordValues,
        keywordCosts, oracle_text, produced_mana, cardFaces, legalities] = row as string[]
      if (JSON.parse(legalities || '{}').commander !== 'legal' || cards.has(name)) continue
      cards.set(name, { id, name, type_line, cmc: Number(cmc), mana_cost,
        colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
        keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
        oracle_text, produced_mana: JSON.parse(produced_mana || '[]'),
        card_faces: JSON.parse(cardFaces || '[]'), tokens: [] })
    }
    return cards
  } finally { database.close() }
}

async function loadAdventureCard(name: string) {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escaped = name.replaceAll("'", "''")
  try {
    const result = database.exec(`SELECT id,name,type_line,cmc,mana_cost,colors,keywords,
      keyword_values,keyword_costs,oracle_text,card_faces FROM cards WHERE name='${escaped}' LIMIT 1`)
    const row = result[0]?.values[0]
    if (!row) throw new Error(`Missing local Adventure test card: ${name}`)
    const [id, cardName, typeLine, cmc, manaCost, colors, keywords, keywordValues,
      keywordCosts, oracleText, cardFaces] = row as string[]
    return { id, name: cardName, type_line: typeLine, cmc: Number(cmc), mana_cost: manaCost,
      colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
      keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
      oracle_text: oracleText, card_faces: JSON.parse(cardFaces || '[]'), tokens: [] }
  } finally { database.close() }
}

function createSeats(): any {
  return [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40,
    mainDeck: [], deckCount: 0, handCards: [], handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
    battlefieldCards: [], battlefieldCount: 0, graveyardCards: [], graveyardCount: 0,
    exileCards: [], exileCount: 0 }))
}

function createState(): any {
  return { turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
}

function card(id: string, name: string, type_line: string, ownerSeatId = 1): any {
  return { id, name, ownerSeatId, type_line, mana_cost: '', cmc: 0, colors: [], keywords: [],
    keywordValues: {}, oracle_text: '', tokens: [] }
}

describe('Artifact triggered effects slice 1', () => {
  it('loads and validates a structured local rules profile for all thirty-seven cards', async () => {
    const cards = await loadCards()
    expect([...cards.keys()].sort()).toEqual([...names].sort())
    for (const name of names) {
      const card = cards.get(name)
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      const definition = getCardRuleDefinition(card)
      expect(definition, name).toBeTruthy()
      for (const ability of definition?.triggeredAbilities ?? []) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
      for (const ability of definition?.activatedAbilities ?? []) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
    }
  })

  it('lets Cloudstone Curio return an optional permanent sharing a type with the entrant', () => {
    const seats = createSeats()
    const curio = card('curio', 'Cloudstone Curio', 'Artifact')
    const oldCreature = card('old-creature', 'Old Creature', 'Creature — Human')
    const entering = card('new-creature', 'New Creature', 'Creature — Elf')
    seats[0].battlefieldCards.push(curio, oldCreature, entering)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: entering.id, seatId: 1,
      ownerSeatId: 1, name: entering.name, typeLine: entering.type_line, scryfallUri: 'local:entrant' }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption',
      options: [{ value: oldCreature.id, label: oldCreature.name }, { value: 'decline', label: 'Decline' }] } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: oldCreature.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: oldCreature.id }))
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: entering.id }))
  })

  it('lets Gate to the Aether put the revealed permanent onto its upkeep player’s battlefield', () => {
    const seats = createSeats()
    const gate = card('gate', 'Gate to the Aether', 'Artifact')
    const revealed = card('library-permanent', 'Revealed Artifact', 'Artifact')
    revealed.ownerSeatId = 2
    seats[0].battlefieldCards.push(gate)
    seats[1].mainDeck.push(revealed)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 2 }
    const abilities = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual([revealed.id, 'decline'])
    const choiceResult = resolvePendingKeywordChoice(seats, state, 2, { value: revealed.id })
    expect(choiceResult, JSON.stringify(choiceResult)).toMatchObject({ ok: true })
    expect(state.stack).toHaveLength(0)
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: revealed.id }))
    expect(seats[1].mainDeck).toHaveLength(0)
  })

  it('has Noetic Scales return only the active player’s creatures above their hand size', () => {
    const seats = createSeats()
    const scales = card('scales', 'Noetic Scales', 'Artifact')
    const large = card('large', 'Large Creature', 'Creature — Giant', 2)
    large.power = '3'
    large.toughness = '3'
    const small = card('small', 'Small Creature', 'Creature — Human', 2)
    small.power = '1'
    small.toughness = '1'
    seats[0].battlefieldCards.push(scales)
    seats[1].battlefieldCards.push(large, small)
    seats[1].handCards.push(card('hand-card', 'A Card', 'Sorcery', 2))
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 2 }
    const abilities = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: large.id }))
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ id: small.id }))
  })

  it('lets Cauldron of Souls grant persist to any number of chosen creatures', () => {
    const seats = createSeats()
    const cauldron = card('cauldron', 'Cauldron of Souls', 'Artifact')
    const first = card('first', 'First Creature', 'Creature — Human')
    const second = card('second', 'Second Creature', 'Creature — Elf')
    seats[0].battlefieldCards.push(cauldron, first, second)
    const state = createState()
    const activationArgs: any[] = [seats, state, 1, cauldron.id, 0]
    activationArgs[19] = [first.id, second.id]
    expect(activateLandAbility(...activationArgs).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(first.keywords).toContain('Persist')
    expect(second.keywords).toContain('Persist')
    const death = sacrificePermanentForRules(seats, state, first.id)
    expect(death?.event.type).toBe('creature-died')
    const deathTriggers = flatBattlefieldTriggers(seats, [death.event], state)
    expect(queueTriggeredAbilities(seats, state, [death.event], deathTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: first.id, minusOneCounters: 1 }))
    expireEndOfTurnEffects(state, seats)
    expect(second.keywords).not.toContain('Persist')
  })

  it('has Amulet of Vigor untap only a permanent that entered tapped under its controller’s control', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(card('amulet', 'Amulet of Vigor', 'Artifact'))
    const land = card('tapped-land', 'Tapped Land', 'Land — Forest')
    land.rotation = 90
    seats[0].battlefieldCards.push(land)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: land.id, seatId: 1,
      typeLine: land.type_line, enteredTapped: true, scryfallUri: 'local:land' }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(land.rotation).toBe(0)
  })

  it('has Genesis Chamber create its Myr for the controller of each nontoken creature entrant', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(card('chamber', 'Genesis Chamber', 'Artifact'))
    const entrant = card('entrant', 'Creature', 'Creature — Human', 2)
    seats[1].battlefieldCards.push(entrant)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: entrant.id, seatId: 2,
      typeLine: entrant.type_line, isToken: false, scryfallUri: 'local:creature' }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({ name: 'Myr' }))
    expect(seats[0].battlefieldCards).not.toContainEqual(expect.objectContaining({ name: 'Myr' }))
  })

  it('uses flood counters to turn a land into an Island and removes them when all lands are Islands', () => {
    const seats = createSeats()
    const fountain = card('fountain', 'Quicksilver Fountain', 'Artifact')
    const forest = card('forest', 'Forest', 'Basic Land — Forest')
    const island = card('island', 'Island', 'Basic Land — Island', 2)
    seats[0].battlefieldCards.push(fountain, forest)
    seats[1].battlefieldCards.push(island)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const abilities = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], abilities)).toBe(1)
    // The Forest is the only land that isn't an Island: chosen without a prompt.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(deriveCardCharacteristics(forest).typeLine).toBe('Basic Land — Island')

    const endStep = { type: 'end-step-begins', cardId: fountain.id, seatId: 2,
      sourceTriggeredAbilityEvent: true }
    const endStepAbilities = flatBattlefieldTriggers(seats, [endStep], state)
    expect(queueTriggeredAbilities(seats, state, [endStep], endStepAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(forest.floodCounters).toBeUndefined()
    expect(deriveCardCharacteristics(forest).typeLine).toBe('Basic Land — Forest')
  })

  it('prevents legendary creature untaps while Arena of the Ancients remains on the battlefield', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(card('arena', 'Arena of the Ancients', 'Artifact'))
    const legend = card('legend', 'Legendary Creature', 'Legendary Creature — Human', 2)
    legend.rotation = 90
    const ordinary = card('ordinary', 'Ordinary Creature', 'Creature — Human', 2)
    ordinary.rotation = 90
    seats[1].battlefieldCards.push(legend, ordinary)
    const state = { ...createState(), step: 'cleanup', activeSeatId: 1, prioritySeatId: 1 }
    const next = advanceCombatStep(seats, state)
    expect(next, JSON.stringify(next)).toMatchObject({ ok: true })
    expect(next.turnState.step).toBe('untap')
    expect(legend.rotation).toBe(90)
    expect(ordinary.rotation).toBe(0)
  })

  it('counts Ghirapur Orrery’s extra land play for every player', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(card('orrery', 'Ghirapur Orrery', 'Artifact'))
    seats[1].handCards.push(card('land-one', 'Forest', 'Basic Land — Forest', 2),
      card('land-two', 'Island', 'Basic Land — Island', 2))
    const state = { ...createState(), activeSeatId: 2, prioritySeatId: 2 }
    expect(playBasicLand(seats, state, 2, 'land-one').ok).toBe(true)
    expect(playBasicLand(seats, state, 2, 'land-two').ok).toBe(true)
  })

  it('has Isolation Cell charge an opponent 2 life only when they decline to pay', () => {
    for (const choice of ['pay', 'decline']) {
      const seats = createSeats()
      const cell = card('cell', 'Isolation Cell', 'Artifact')
      seats[0].battlefieldCards.push(cell)
      const state = createState()
      const event = { type: 'spell-cast', seatId: 2, cardId: 'creature-spell',
        cardType: 'Creature', typeLine: 'Creature — Human', manaValue: 2 }
      const abilities = flatBattlefieldTriggers(seats, [event], state)
      expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
      expect(resolvePendingKeywordChoice(seats, state, 2, { value: choice }).ok).toBe(true)
      expect(seats[1].lifeTotal).toBe(choice === 'pay' ? 40 : 38)
    }
  })

  it('has Altar of the Brood mill each opponent when another controlled permanent enters', () => {
    const seats = createSeats()
    const altar = card('altar', 'Altar of the Brood', 'Artifact')
    const entrant = card('entrant', 'Artifact', 'Artifact')
    seats[0].battlefieldCards.push(altar, entrant)
    seats[1].mainDeck.push(card('top', 'Top Card', 'Sorcery', 2))
    seats[1].deckCount = 1
    const state = createState()
    const event = { type: 'permanent-entered', cardId: entrant.id, seatId: 1,
      typeLine: entrant.type_line, scryfallUri: 'local:artifact' }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: 'top' }))
  })

  it('has Horn of Greed draw for the land play event’s player and Howling Mine trigger on an untapped source', () => {
    const seats = createSeats()
    const horn = card('horn', 'Horn of Greed', 'Artifact')
    const mine = card('mine', 'Howling Mine', 'Artifact')
    seats[0].battlefieldCards.push(horn, mine)
    seats[1].mainDeck.push(card('draw-mine', 'Mine Draw', 'Sorcery', 2),
      card('draw-horn', 'Horn Draw', 'Sorcery', 2))
    const state = createState()
    const landPlay = { type: 'land-played', seatId: 2, cardId: 'land' }
    const hornTriggers = flatBattlefieldTriggers(seats, [landPlay], state)
    expect(queueTriggeredAbilities(seats, state, [landPlay], hornTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: 'draw-horn' }))
    const drawStep = { type: 'draw-step-begins', seatId: 2 }
    const mineTriggers = flatBattlefieldTriggers(seats, [drawStep], state)
    expect(queueTriggeredAbilities(seats, state, [drawStep], mineTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: 'draw-mine' }))
    mine.rotation = 90
    const tappedMineTriggers = flatBattlefieldTriggers(seats, [drawStep], state)
    expect(queueTriggeredAbilities(seats, state, [drawStep], tappedMineTriggers)).toBe(0)
  })

  it('has Mesmeric Orb mill the controller of each permanent that becomes untapped', () => {
    const seats = createSeats()
    const orb = card('orb', 'Mesmeric Orb', 'Artifact')
    const land = card('land', 'Forest', 'Land — Forest', 2)
    seats[0].battlefieldCards.push(orb)
    seats[1].battlefieldCards.push(land)
    seats[1].mainDeck.push(card('top', 'Top Card', 'Sorcery', 2))
    const state = createState()
    const event = { type: 'permanent-became-untapped', seatId: 2, cardId: land.id,
      typeLine: land.type_line }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: 'top' }))
  })

  it('uses Clearwater Goblet sunburst counters for an optional upkeep life gain', () => {
    const seats = createSeats()
    const goblet = card('goblet', 'Clearwater Goblet', 'Artifact')
    goblet.chargeCounters = 3
    seats[0].battlefieldCards.push(goblet)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const abilities = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    // The effect engine continues resolution as soon as the choice is made.
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toEqual([])
    expect(seats[0].lifeTotal).toBe(43)
  })

  it('has Decoction Module gain energy on creature entry and return a creature when activated', () => {
    const seats = createSeats()
    const module = card('module', 'Decoction Module', 'Artifact')
    const creature = card('creature', 'Test Creature', 'Creature — Human')
    seats[0].battlefieldCards.push(module, creature)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: creature.id, seatId: 1,
      typeLine: creature.type_line }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].energyCounters).toBe(1)
    const activation = activateLandAbility(seats, state, 1, module.id, 0, creature.id)
    expect(activation.ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it('has Eternity Vessel offer to set its controller’s life to its charge counters on landfall', () => {
    const seats = createSeats()
    const vessel = card('vessel', 'Eternity Vessel', 'Artifact')
    vessel.chargeCounters = 31
    const land = card('land', 'Forest', 'Land — Forest')
    seats[0].battlefieldCards.push(vessel, land)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: land.id, seatId: 1,
      typeLine: land.type_line }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBeTruthy()
    const choice = state.pendingKeywordChoice as any
    expect(choice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(31)
    expect(choice.chooserSeatId).toBe(1)
  })

  it('animates Glint Hawk Idol after another artifact enters and Jade Idol after a Spirit or Arcane spell', () => {
    const seats = createSeats()
    const hawk = card('hawk', 'Glint Hawk Idol', 'Artifact')
    const jade = card('jade', 'Jade Idol', 'Artifact')
    const otherArtifact = card('other', 'Other Artifact', 'Artifact')
    seats[0].battlefieldCards.push(hawk, jade, otherArtifact)
    const state = createState()
    const artifactEntered = { type: 'permanent-entered', cardId: otherArtifact.id,
      seatId: 1, typeLine: otherArtifact.type_line }
    const hawkTriggers = flatBattlefieldTriggers(seats, [artifactEntered], state)
    expect(queueTriggeredAbilities(seats, state, [artifactEntered], hawkTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(hawk, state.continuousEffects, seats, state).typeLine)
      .toContain('Artifact Creature — Bird')
    expect(deriveCardCharacteristics(hawk, state.continuousEffects, seats, state).keywords)
      .toContain('Flying')
    expect(deriveCardCharacteristics(hawk, state.continuousEffects, seats, state).colors)
      .toContain('white')
    const spiritCast = { type: 'spell-cast', cardId: 'spirit-spell', seatId: 1,
      typeLine: 'Instant — Spirit', spellType: 'Instant — Spirit' }
    const jadeTriggers = flatBattlefieldTriggers(seats, [spiritCast], state)
    expect(queueTriggeredAbilities(seats, state, [spiritCast], jadeTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(jade, state.continuousEffects, seats, state).typeLine)
      .toContain('Artifact Creature — Spirit')
  })

  it('has Arena of the Ancients make legendary creatures enter tapped', () => {
    const seats = createSeats()
    const arena = card('arena', 'Arena of the Ancients', 'Artifact')
    const legend = card('legend', 'Legendary Creature', 'Legendary Creature — Human')
    seats[0].battlefieldCards.push(arena)
    const state = createState()
    const stackObject = { cardSnapshot: legend, controllerSeatId: 1, ownerSeatId: 1,
      kind: 'spell', permanentType: 'creature' }
    const result = moveResolvedCreatureToBattlefield(seats, stackObject, state, [])
    expect(result.ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: legend.id, rotation: 90 }))
  })

  it('has Arena of the Ancients tap all legendary creatures when it enters', () => {
    const seats = createSeats()
    const arena = card('arena', 'Arena of the Ancients', 'Artifact')
    const legend = card('legend', 'Legendary Creature', 'Legendary Creature — Human')
    seats[0].battlefieldCards.push(arena)
    seats[1].battlefieldCards.push(legend)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: arena.id, seatId: 1,
      typeLine: arena.type_line, scryfallUri: 'local:arena' }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(legend.rotation).toBe(90)
  })

  it('has Sands of Time let each upkeep player choose which eligible permanents untap', () => {
    const seats = createSeats()
    const sands = card('sands', 'Sands of Time', 'Artifact')
    const land = card('land', 'Forest', 'Land — Forest', 2)
    const creature = card('creature', 'Creature', 'Creature — Human', 2)
    land.rotation = 90
    creature.rotation = 90
    seats[0].battlefieldCards.push(sands)
    seats[1].battlefieldCards.push(land, creature)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 2 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2,
      decision: { type: 'chooseObjects' } })
    expect(resolvePendingKeywordChoice(seats, state, 2, { values: [land.id] }).ok).toBe(true)
    expect(land.rotation).toBe(0)
    expect(creature.rotation).toBe(90)
  })

  it('has Chalice of the Void counter spells with mana value matching its charge counters', () => {
    const seats = createSeats()
    const chalice = card('chalice', 'Chalice of the Void', 'Artifact')
    chalice.chargeCounters = 3
    seats[0].battlefieldCards.push(chalice)
    const targetCard = card('spell-card', 'Three Mana Spell', 'Sorcery', 2)
    const targetSpell = { id: 'target-spell-stack', kind: 'spell', controllerSeatId: 2,
      ownerSeatId: 2, cardSnapshot: targetCard, instructions: [] }
    const state = createState()
    state.stack.push(targetSpell)
    const cast = { type: 'spell-cast', cardId: targetCard.id, seatId: 2,
      typeLine: targetCard.type_line, manaValue: 3, stackObjectId: targetSpell.id,
      stackObjectSnapshot: targetSpell }
    const triggers = flatBattlefieldTriggers(seats, [cast], state)
    expect(queueTriggeredAbilities(seats, state, [cast], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toContainEqual(expect.objectContaining({ id: targetCard.id }))
    expect(state.stack).toHaveLength(0)
  })

  it('has Mana Web tap an opponent’s remaining lands that can make the same mana', () => {
    const seats = createSeats()
    const web = card('web', 'Mana Web', 'Artifact')
    const tappedForest = card('forest-tapped', 'Forest', 'Land — Forest', 2)
    tappedForest.produced_mana = ['G']
    tappedForest.rotation = 90
    const untappedForest = card('forest-ready', 'Forest', 'Land — Forest', 2)
    untappedForest.produced_mana = ['G']
    const mountain = card('mountain', 'Mountain', 'Land — Mountain', 2)
    mountain.produced_mana = ['R']
    seats[0].battlefieldCards.push(web)
    seats[1].battlefieldCards.push(tappedForest, untappedForest, mountain)
    expect(getLandManaOptions(untappedForest, seats, createState())).toContain('green')
    const state = createState()
    const event = { type: 'mana-produced', cardId: tappedForest.id, seatId: 2,
      typeLine: tappedForest.type_line, manaColors: ['green'], isPermanentTappedForMana: true }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(state.stack.at(-1)?.instructions).toContainEqual(expect.objectContaining({
      type: 'effectProgram', targetSeatId: 2, eventCardId: tappedForest.id, manaColors: ['green'],
    }))
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(untappedForest.rotation).toBe(90)
    expect(mountain.rotation).not.toBe(90)
  })

  it('has Storm Cauldron return a land to its owner when it is tapped for mana', () => {
    const seats = createSeats()
    const cauldron = card('cauldron', 'Storm Cauldron', 'Artifact')
    const land = card('opponent-land', 'Forest', 'Land — Forest', 2)
    land.rotation = 90
    seats[0].battlefieldCards.push(cauldron)
    seats[1].battlefieldCards.push(land)
    const state = createState()
    const event = { type: 'mana-produced', cardId: land.id, seatId: 2,
      typeLine: land.type_line, manaColors: ['green'], isPermanentTappedForMana: true }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toContainEqual(expect.objectContaining({ id: land.id }))
    expect(seats[1].battlefieldCards).not.toContainEqual(expect.objectContaining({ id: land.id }))
  })

  it('has Lifeline return a dead creature at the next end step while another creature remains', () => {
    const seats = createSeats()
    const lifeline = { ...card('lifeline', 'Lifeline', 'Artifact'), oracle_text: AUTHORED_CARD_DEFINITIONS
      .find((definition) => definition.name === 'Lifeline')!.oracleText }
    const dying = card('dying', 'Dying Creature', 'Creature — Human')
    const surviving = card('surviving', 'Surviving Creature', 'Creature — Elf')
    seats[0].battlefieldCards.push(lifeline, dying, surviving)
    const state = createState()
    const death = sacrificePermanentForRules(seats, state, dying.id)
    expect(death?.event.type).toBe('creature-died')
    const triggers = flatBattlefieldTriggers(seats, [death!.event], state)
    expect(queueTriggeredAbilities(seats, state, [death!.event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({
      id: dying.id, returnToBattlefieldAtNextEndStep: true,
    }))
    const next = advanceCombatStep(seats, { ...state, step: 'postcombatMain', activeSeatId: 1, prioritySeatId: 1 })
    expect(next, JSON.stringify(next)).toMatchObject({ ok: true })
    while (next.turnState.stack.length > 0) expect(resolveTopOfStack(seats, next.turnState).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: dying.id }))
    expect(seats[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: dying.id }))
  })

  it('has Angel’s Tomb offer its white flying Angel animation when a creature enters', () => {
    const seats = createSeats()
    const tomb = card('tomb', "Angel's Tomb", 'Artifact')
    const entrant = card('entrant', 'Creature', 'Creature — Human')
    seats[0].battlefieldCards.push(tomb, entrant)
    const state = createState()
    const event = { type: 'permanent-entered', cardId: entrant.id, seatId: 1,
      typeLine: entrant.type_line }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    const animationChoice = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
    expect(animationChoice.ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const characteristics = deriveCardCharacteristics(tomb, state.continuousEffects, seats, state)
    expect(characteristics.typeLine, JSON.stringify({ characteristics, state, tomb })).toContain('Artifact Creature — Angel')
    expect(characteristics.colors).toContain('white')
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Flying')
  })

  it('has Chimeric Coils animate for the chosen X and schedule itself for sacrifice', () => {
    const seats = createSeats()
    const coils = card('coils', 'Chimeric Coils', 'Artifact')
    seats[0].battlefieldCards.push(coils)
    const state = createState()
    const activation = activateLandAbility(seats, state, 1, coils.id, 0, undefined, 3)
    expect(activation.ok).toBe(true)
    expect(state.stack.at(-1)?.xValue, JSON.stringify({ activation, stack: state.stack })).toBe(3)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(coils, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(coils.sacrificeAtNextEndStepTurnNumber).toBe(state.turnNumber)
  })

  it.each([
    ['Mirari', 'spell-cast', 'spell', 'Instant'],
    ['Rings of Brighthearth', 'activated-ability-activated', 'activatedAbility', 'Artifact'],
  ])('lets %s copy the qualifying stack object after its optional payment', (name, eventType, kind, typeLine) => {
    const seats = createSeats()
    const copier = card('copier', name, 'Artifact')
    seats[0].battlefieldCards.push(copier)
    const sourceObject = { id: 'source-stack-object', kind, controllerSeatId: 1,
      cardSnapshot: card('source-card', 'Source', typeLine), instructions: [{ type: 'effectProgram', program: [] }], targets: [] }
    const state = createState()
    state.stack.push(sourceObject)
    const event = { type: eventType, cardId: 'source-card', seatId: 1,
      cardType: typeLine, typeLine, spellType: typeLine, stackObjectId: sourceObject.id,
      stackObjectSnapshot: sourceObject }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }).ok).toBe(true)
    expect(state.stack.length, JSON.stringify(state.stack)).toBeGreaterThan(1)
  })

  it('has Ghirapur Orrery draw three cards for each player with an empty hand at upkeep', () => {
    const seats = createSeats()
    const orrery = { ...card('orrery', 'Ghirapur Orrery', 'Artifact'), oracle_text: AUTHORED_CARD_DEFINITIONS
      .find((definition) => definition.name === 'Ghirapur Orrery')!.oracleText }
    seats[0].battlefieldCards.push(orrery)
    seats[1].mainDeck.push(card('draw-1', 'First', 'Sorcery', 2),
      card('draw-2', 'Second', 'Sorcery', 2), card('draw-3', 'Third', 'Sorcery', 2))
    const state = createState()
    // Each player's upkeep (the 22,000 review: `upkeep-begins` is sent only for the active player's own permanents).
    const upkeep = { type: 'turn-upkeep-begins', seatId: 2 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards).toHaveLength(3)
    expect(seats[0].handCards).toHaveLength(0)
  })

  it('makes Lucky Clover copy only a spell stack object cast as an Adventure', () => {
    const seats = createSeats()
    const clover = card('clover', 'Lucky Clover', 'Artifact')
    seats[0].battlefieldCards.push(clover)
    const state = createState()
    const original = { id: 'adventure-spell', kind: 'spell', controllerSeatId: 1, ownerSeatId: 1,
      adventureSpell: true, cardSnapshot: card('adventure-card', 'Adventure Card', 'Instant'),
      instructions: [{ type: 'effectProgram', program: [] }], targets: [] }
    state.stack.push(original)
    const event = { type: 'spell-cast', seatId: 1, cardId: original.cardSnapshot.id,
      spellType: 'Instant — Adventure', typeLine: 'Instant — Adventure',
      stackObjectId: original.id, stackObjectSnapshot: original }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers), JSON.stringify(triggers)).toBe(1)
  })

  it('casts an Adventure face, triggers Lucky Clover, and exiles the card after resolution', async () => {
    const seats = createSeats()
    const clover = card('clover', 'Lucky Clover', 'Artifact')
    seats[0].battlefieldCards.push(clover)
    const adventure: any = await loadAdventureCard('Virtue of Persistence // Locthwain Scorn')
    adventure.id = 'virtue'
    adventure.ownerSeatId = 1
    seats[0].handCards.push(adventure)
    seats[0].manaCounters.black = 1
    seats[0].manaCounters.colorless = 2
    const state = createState()
    const adventureFaceIndex = adventure.card_faces.findIndex((face: any) => /\bAdventure\b/i.test(face.type_line))
    const definition = getCardAdventureSpellDefinition(adventure, adventureFaceIndex)
    expect(definition).toMatchObject({ adventureSpell: true, speed: 'sorcery' })
    const target = card('target-creature', 'Target Creature', 'Creature', 2)
    target.power = '4'
    target.toughness = '4'
    seats[1].battlefieldCards.push(target)
    const cast = castSpell(seats, state, 1, adventure.id, definition,
      { targetCardId: target.id },
      getBattlefieldTriggeredAbilities, { sourceZone: 'hand', adventureFaceIndex })
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(state.stack.some((item: any) => item.cardSnapshot?.adventureSpell === true)).toBe(true)
    expect(state.stack.find((item: any) => item.cardSnapshot?.adventureSpell === true)?.cardSnapshot)
      .toMatchObject({ type_line: 'Sorcery — Adventure', cmc: 2, mana_cost: '{1}{B}' })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards.map((item: any) => item.id)).not.toContain(adventure.id)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].exileCards.map((item: any) => item.id)).toContain(adventure.id)
    expect(seats[0].graveyardCards.map((item: any) => item.id)).not.toContain(adventure.id)
  })

  it('has Worry Beads mill the active player at upkeep', () => {
    const seats = createSeats()
    const beads = card('beads', 'Worry Beads', 'Artifact')
    seats[0].battlefieldCards.push(beads)
    seats[0].mainDeck.push(card('top', 'Top Card', 'Sorcery'))
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards.map((item) => item.id)).toContain('top')
  })

  it('has Void Mirror counter spells cast without colored mana and allow colored casts', () => {
    const seats = createSeats()
    const mirror = card('mirror', 'Void Mirror', 'Artifact')
    seats[0].battlefieldCards.push(mirror)
    const state = createState()
    const spell = card('spell', 'Colorless Spell', 'Sorcery')
    const stackObject = { id: 'void-target', kind: 'spell', controllerSeatId: 2,
      cardSnapshot: spell, instructions: [{ type: 'effectProgram', program: [] }], targets: [] }
    state.stack.push(stackObject)
    const colorlessEvent = { type: 'spell-cast', seatId: 2, cardId: spell.id,
      stackObjectId: stackObject.id, stackObjectSnapshot: stackObject, coloredManaSpent: 0 }
    const triggers = flatBattlefieldTriggers(seats, [colorlessEvent], state)
    expect(queueTriggeredAbilities(seats, state, [colorlessEvent], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.some((item) => item.id === stackObject.id)).toBe(false)

    const coloredSpell = { ...stackObject, id: 'colored-target' }
    state.stack.push(coloredSpell)
    const coloredEvent = { ...colorlessEvent, stackObjectId: coloredSpell.id,
      stackObjectSnapshot: coloredSpell, coloredManaSpent: 1 }
    const coloredTriggers = flatBattlefieldTriggers(seats, [coloredEvent], state)
    expect(queueTriggeredAbilities(seats, state, [coloredEvent], coloredTriggers)).toBe(0)
  })

  it('has Tangle Wire tap the chosen player’s permanents based on its fade counters', () => {
    const seats = createSeats()
    const wire = card('wire', 'Tangle Wire', 'Artifact')
    wire.fadeCounters = 2
    seats[0].battlefieldCards.push(wire)
    const first = card('first', 'First Artifact', 'Artifact')
    const second = card('second', 'Second Creature', 'Creature — Human')
    const third = card('third', 'Third Land', 'Land')
    seats[1].battlefieldCards.push(first, second, third)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 2 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2,
      decision: { type: 'chooseObjects', min: 2, max: 2 } })
    expect(resolvePendingKeywordChoice(seats, state, 2, { values: [first.id, second.id] }).ok).toBe(true)
    expect([first.rotation, second.rotation, third.rotation]).toEqual([90, 90, undefined])
  })

  it('has Veilstone Amulet give creatures you control hexproof after you cast a spell', () => {
    const seats = createSeats()
    const amulet = card('veilstone', 'Veilstone Amulet', 'Artifact')
    const creature = card('creature', 'Protected Creature', 'Creature — Human')
    seats[0].battlefieldCards.push(amulet, creature)
    const state = createState()
    const event = { type: 'spell-cast', seatId: 1, cardId: 'spell', spellType: 'Instant' }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('Hexproof')
  })

  it('activates Strionic Resonator to copy a triggered ability you control', () => {
    const seats = createSeats()
    const resonator = card('resonator', 'Strionic Resonator', 'Artifact')
    seats[0].battlefieldCards.push(resonator)
    const state = createState()
    const original = { id: 'trigger-to-copy', kind: 'triggeredAbility', controllerSeatId: 1,
      instructions: [{ type: 'effectProgram', program: [] }], targets: [], label: 'Example trigger' }
    state.stack.push(original)
    const activation = activateLandAbility(seats, state, 1, resonator.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, original.id)
    expect(activation.ok, JSON.stringify(activation)).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack.filter((item) => item.kind === 'triggeredAbility')).toHaveLength(2)
  })

  it('lets The Fantasticar become a 4/4 artifact creature after a noncreature spell', () => {
    const seats = createSeats()
    const fantasticar = card('fantasticar', 'The Fantasticar', 'Artifact — Vehicle')
    seats[0].battlefieldCards.push(fantasticar)
    const state = createState()
    state.spellCastCountsBySeatThisTurn = { 1: 1 }
    const event = { type: 'spell-cast', seatId: 1, cardId: 'spell', spellType: 'Instant' }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const characteristics = deriveCardCharacteristics(fantasticar, state.continuousEffects, seats, state)
    expect(characteristics.typeLine, JSON.stringify({ characteristics, effects: state.continuousEffects, stack: state.stack }))
      .toMatch(/Artifact Creature/)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
  })

  it('lets The Fantasticar create four flying haste Constructs after its controller’s fourth noncreature spell', () => {
    const seats = createSeats()
    const fantasticar = card('fantasticar', 'The Fantasticar', 'Artifact — Vehicle')
    seats[0].battlefieldCards.push(fantasticar)
    const state = createState()
    state.noncreatureSpellCastCountsBySeatThisTurn = { 1: 4 }
    const event = { type: 'spell-cast', seatId: 1, cardId: 'spell', spellType: 'Instant' }
    const triggers = flatBattlefieldTriggers(seats, [event], state)
    // The trigger's program offers to sacrifice The Fantasticar for Constructs.
    const fourthSpellTrigger = triggers.find((trigger) => trigger.instructions?.some((instruction) =>
      JSON.stringify(instruction).includes('Sacrifice The Fantasticar to create four 4/4 Construct tokens')))
    expect(fourthSpellTrigger).toBeTruthy()
    expect(queueTriggeredAbilities(seats, state, [event], [fourthSpellTrigger])).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const constructs = seats[0].battlefieldCards.filter((permanent) => permanent.name === 'Construct')
    expect(constructs, JSON.stringify({ battlefield: seats[0].battlefieldCards,
      graveyard: seats[0].graveyardCards, stack: state.stack })).toHaveLength(4)
    for (const construct of constructs) {
      const characteristics = deriveCardCharacteristics(construct, state.continuousEffects, seats, state)
      expect(characteristics.power).toBe(4)
      expect(characteristics.toughness).toBe(4)
      expect(characteristics.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))
    }
    expect(seats[0].graveyardCards.map((permanent) => permanent.id)).toContain(fantasticar.id)
  })

  it('has The Pandorica phase out another permanent and keep it out while tapped', () => {
    const seats = createSeats()
    const pandorica = card('pandorica', 'The Pandorica', 'Artifact')
    const target = card('phased-target', 'Target Artifact', 'Artifact', 2)
    seats[0].manaCounters.white = 1
    seats[0].battlefieldCards.push(pandorica)
    seats[1].battlefieldCards.push(target)
    expect(getCardActivatedAbilityDefinition(pandorica)?.activatedAbilities?.[0])
      .toMatchObject({ tapCost: true, manaCost: { white: 1, generic: 1 } })
    const state = createState()
    const activation = activateLandAbility(seats, state, 1, pandorica.id, 0, target.id)
    expect(activation.ok, JSON.stringify(activation)).toBe(true)
    expect(pandorica.rotation).toBe(90)
    const result = resolveTopOfStack(seats, state)
    expect(result.ok, JSON.stringify({ result, stack: state.stack, groups: seats[1].phasedOutPermanentGroups }))
      .toBe(true)
    expect(seats[1].battlefieldCards.some((permanent) => permanent.id === target.id),
      JSON.stringify({ result, stack: state.stack, groups: seats[1].phasedOutPermanentGroups })).toBe(false)
    expect(seats[1].phasedOutPermanentGroups?.[0]?.phaseInOnlyWhenSourceUntappedCardId)
      .toBe(pandorica.id)
    beginTurn(seats, state, 2)
    expect(seats[1].battlefieldCards.some((permanent) => permanent.id === target.id),
      JSON.stringify({ pandorica, groups: seats[1].phasedOutPermanentGroups,
        battlefield: seats[1].battlefieldCards })).toBe(false)
    pandorica.rotation = 0
    const untapped = { type: 'permanent-became-untapped', seatId: 1, cardId: pandorica.id }
    const phaseInTriggers = flatBattlefieldTriggers(seats, [untapped], state)
    expect(queueTriggeredAbilities(seats, state, [untapped], phaseInTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards.some((permanent) => permanent.id === target.id)).toBe(true)
  })

  it('has Junkyo Bell give a chosen creature +X/+X and sacrifice it at the next end step', () => {
    const seats = createSeats()
    const bell = card('bell', 'Junkyo Bell', 'Artifact')
    const target = card('target', 'Chosen Creature', 'Creature — Human')
    target.power = '2'
    target.toughness = '2'
    seats[0].battlefieldCards.push(bell, target)
    const state = createState()
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], state)
    expect(queueTriggeredAbilities(seats, state, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { values: [target.id] }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    const characteristics = deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(target.sacrificeAtNextEndStepTurnNumber).toBe(state.turnNumber)
  })

})
