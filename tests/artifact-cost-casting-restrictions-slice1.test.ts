import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { hasPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { compiled } from './support/compiled'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { activateLandAbility, castSpell, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { artifactZoneProgram } from './support/artifact-zone-programs.mjs'

const names = ["Bontu's Monument", 'Catalyst Stone', 'City in a Bottle', 'Cloud Key',
  'Conduit of Worlds', 'Convergence of Dominion', 'Damping Sphere', 'Disruptor Flute',
  'Dream Chisel', "Embalmer's Tools", 'Emerald Medallion', 'Fluctuator',
  "God-Pharaoh's Statue", "Grafdigger's Cage", 'Heartstone', 'Helm of Awakening',
  'Jet Medallion', 'Locket of Yesterdays', 'Mana Matrix', 'Memory Crystal',
  'Panoptic Projektor', 'Pearl Medallion', 'Planar Gate', 'Ruby Medallion',
  'Sapphire Medallion', 'Seal of the Guildpact', 'Stone Calendar', 'The Water Crystal',
  'Thrumming Hivepool', 'Trinisphere', 'Twinning Glass', "Urza's Filter", "Urza's Incubator",
  'Vedalken Orrery', 'Ward of Bones', 'Weathered Runestone', 'Whetwheel']

let cardsPromise: Promise<Map<string, any>> | null = null
async function loadCards(): Promise<any> {
  cardsPromise ??= (async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    try {
      const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(',')
      const result = database.exec(`SELECT name,type_line,cmc,mana_cost,colors,keywords,
        keyword_values,keyword_costs,oracle_text,produced_mana,card_faces,set_code,legalities
        FROM cards WHERE name IN (${escaped})`)
      const loaded = new Map<string, any>()
      for (const row of result[0]?.values ?? []) {
        const [name, type_line, cmc, mana_cost, colors, keywords, keywordValues,
          keywordCosts, oracle_text, producedMana, cardFaces, set, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal' || loaded.has(name)) continue
        loaded.set(name, { id: name, name, type_line, cmc: Number(cmc), mana_cost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), set, tokens: [] })
      }
      return loaded
    } finally { database.close() }
  })()
  return cardsPromise
}

function seats(): any {
  return [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40,
    handCards: [], graveyardCards: [], exileCards: [], mainDeck: [], battlefieldCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 } }))
}
function state(): any {
  return { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain',
    rulesEnabled: true, stack: [], spellCastCountsBySeatThisTurn: { 1: 0, 2: 0 },
    continuousEffects: [], replacementEffects: [] }
}
function spell(id: string, type_line: string, manaCost: number, colors: string[] = []): any {
  return { id, name: id, ownerSeatId: 1, type_line, mana_cost: `{${manaCost}}`, cmc: manaCost,
    colors, keywords: [], keywordValues: {}, keywordCosts: {}, oracle_text: '', tokens: [] }
}
function cast(seatList: any[], game: any, card: any, definition: any, choices: any = {}) {
  seatList[0].handCards.push(card)
  return castSpell(seatList, game, 1, card.id, definition, {}, undefined, {
    sourceZone: 'hand', ...choices,
  })
}
const basicSpellDefinition = (type = 'sorcery', manaCost = 2) => ({
  speed: type === 'instant' ? 'instant' : 'sorcery', manaCost: { generic: manaCost }, instructions: [],
})

// The earthbent land's return trigger, as its producer writes it.
const earthbentReturn = (cardId: string) => ({ type: 'effectProgram', program: [{ op: 'mark',
  mark: 'earthbentLandReturned', card: cardId, data: { ownerSeatId: 2 } }] })

describe('Cost, casting, and restrictions slice 01', () => {
  it('lets a player cast sorceries during another player’s turn with Vedalken Orrery', async () => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    seatsInGame[1].battlefieldCards.push(structuredClone(loaded.get('Vedalken Orrery')))
    const game = state()
    game.activeSeatId = 2
    game.prioritySeatId = 1
    const result = cast(seatsInGame, game, spell('orrery-sorcery', 'Sorcery', 0),
      basicSpellDefinition())
    expect(result).toMatchObject({ ok: true })
  })

  it('loads all 37 Commander-legal local profiles and spell definitions', async () => {
    const loaded = await loadCards()
    expect([...loaded.keys()].sort()).toEqual([...names].sort())
    for (const name of names) {
      const card = loaded.get(name)
      expect(getCardSpellDefinition(card), name).toBeTruthy()
      const profile = getCardRuleDefinition(card)
      expect(profile, name).toBeTruthy()
      for (const ability of [...(profile.activatedAbilities ?? []), ...(profile.triggeredAbilities ?? [])]) {
        expect(ability.instructions.every(isValidRuleInstruction), `${name} instructions`).toBe(true)
      }
    }
  })

  it('compiles the cohort’s triggered, static, and activated ability exceptions', async () => {
    const loaded = await loadCards()
    const profile = (name: string) => getCardRuleDefinition(loaded.get(name))
    expect(profile("Bontu's Monument")?.triggeredAbilities?.some((ability: any) =>
      ability.eventType === 'spell-cast')).toBe(true)
    expect(profile("God-Pharaoh's Statue")?.triggeredAbilities?.some((ability: any) =>
      ability.eventType === 'end-step-begins')).toBe(true)
    expect(profile('City in a Bottle')?.triggeredAbilities?.some((ability: any) =>
      ability.filterEventArabianNights === true)).toBe(true)
    expect(profile('Panoptic Projektor')?.doublesFaceUpTriggers).toBe(true)
    expect(profile('The Water Crystal')?.activatedAbilities).toHaveLength(1)
    expect(profile('Thrumming Hivepool')?.triggeredAbilities?.some((ability: any) =>
      ability.eventType === 'upkeep-begins')).toBe(true)
    expect(profile("Embalmer's Tools")?.activatedAbilities?.[0]?.additionalPermanentCost)
      .toMatchObject({ action: 'tap', filter: 'subtype', subtype: 'Zombie' })
  })

  it.each([
    ['Helm of Awakening', 'sorcery', 2, [], 1],
    ['Pearl Medallion', 'sorcery', 1, ['W'], 0],
    ['Planar Gate', 'creature', 2, [], 0],
    ['Mana Matrix', 'instant', 2, [], 0],
    ['Locket of Yesterdays', 'sorcery', 2, [], 0],
    ['Cloud Key', 'creature', 2, [], 1],
    ['Seal of the Guildpact', 'sorcery', 2, ['U', 'R'], 0],
    ['The Water Crystal', 'sorcery', 2, ['U'], 1],
    ["Urza's Filter", 'sorcery', 2, ['U', 'R'], 0],
    ["Urza's Incubator", 'creature', 2, [], 0],
    ['Stone Calendar', 'sorcery', 2, [], 1],
    ["Bontu's Monument", 'creature', 2, ['B'], 1],
  ])('applies %s as a structured spell cost reduction', async (reducerName, type, cost, colors, remaining) => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    const reducer = structuredClone(loaded.get(reducerName))
    if (reducerName === 'Cloud Key') reducer.chosenSpellType = 'creature'
    if (reducerName === 'Seal of the Guildpact') reducer.chosenColors = ['blue', 'red']
    if (reducerName === "Urza's Incubator") reducer.chosenCreatureType = 'Human'
    seatsInGame[0].battlefieldCards.push(reducer)
    if (reducerName === 'Locket of Yesterdays') {
      seatsInGame[0].graveyardCards.push({ name: 'priced', id: 'old-1' }, { name: 'priced', id: 'old-2' })
    }
    const card = spell(reducerName === 'Locket of Yesterdays' ? 'priced' : `priced-${reducerName}`,
      type === 'creature' ? 'Creature — Human' : type[0].toUpperCase() + type.slice(1), cost, colors)
    const response = cast(seatsInGame, state(), card, {
      ...basicSpellDefinition(type, cost), ...(type === 'creature' ? { permanentType: 'creature' } : {}),
    })
    expect(response.ok, response.error).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(20 - remaining)
  })

  it('applies Trinisphere after other cost reducers and only while it is untapped', async () => {
    const reducer = (await loadCards()).get('Trinisphere')
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push(structuredClone(reducer),
      { id: 'medallion', name: 'Helm of Awakening', type_line: 'Artifact', tokens: [] })
    const first = cast(seatsInGame, state(), spell('one-mana', 'Sorcery', 1), basicSpellDefinition('sorcery', 1))
    expect(first.ok).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(17)

    const tappedSeats = seats()
    tappedSeats[0].battlefieldCards.push({ ...structuredClone(reducer), rotation: 90 })
    const second = cast(tappedSeats, state(), spell('one-mana-tapped-sphere', 'Sorcery', 1), basicSpellDefinition('sorcery', 1))
    expect(second.ok).toBe(true)
    expect(tappedSeats[0].manaCounters.colorless).toBe(19)
  })

  it('taxes later spells with Damping Sphere and opponents with God-Pharaoh’s Statue', async () => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push(structuredClone(loaded.get('Damping Sphere')))
    const dampingState = state()
    dampingState.spellCastCountsBySeatThisTurn[1] = 1
    const dampingCast = cast(seatsInGame, dampingState, spell('later-spell', 'Sorcery', 1), basicSpellDefinition('sorcery', 1))
    expect(dampingCast.ok).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(18)

    const statueSeats = seats()
    statueSeats[0].battlefieldCards.push(structuredClone(loaded.get("God-Pharaoh's Statue")))
    const opponentCard = spell('opponent-spell', 'Sorcery', 1)
    opponentCard.ownerSeatId = 2
    statueSeats[1].handCards.push(opponentCard)
    const opponentState = state()
    opponentState.prioritySeatId = 2
    opponentState.activeSeatId = 2
    const response = castSpell(statueSeats, opponentState, 2, opponentCard.id,
      basicSpellDefinition('sorcery', 1), {}, undefined, { sourceZone: 'hand' })
    expect(response.ok).toBe(true)
    expect(statueSeats[1].manaCounters.colorless).toBe(17)
  })

  it('applies Catalyst Stone flashback discount and taxes opposing flashback casts', async () => {
    const catalyst = (await loadCards()).get('Catalyst Stone')
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push(structuredClone(catalyst))
    const card = spell('flashback-card', 'Sorcery', 0)
    card.keywords = ['Flashback']
    card.keywordCosts = { Flashback: { generic: 4 } }
    card.flashbackCost = { generic: 4 }
    seatsInGame[0].graveyardCards.push(card)
    const response = castSpell(seatsInGame, state(), 1, card.id,
      { ...basicSpellDefinition('sorcery', 0), flashbackCost: { generic: 4 } }, {}, undefined,
      { sourceZone: 'graveyard' })
    expect(response.ok, response.error).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(18)
  })

  it('reduces Thrumming Hivepool’s cost for each Sliver and preserves affinity rules', async () => {
    const hivepool = (await loadCards()).get('Thrumming Hivepool')
    expect(getCardSpellDefinition(hivepool)?.affinityFor).toBe('slivers')
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push({ id: 'sliver-1', name: 'Sliver A', type_line: 'Creature — Sliver', tokens: [] },
      { id: 'sliver-2', name: 'Sliver B', type_line: 'Creature — Sliver', tokens: [] })
    const card = structuredClone(hivepool)
    card.id = 'hivepool-spell'
    const response = cast(seatsInGame, state(), card, getCardSpellDefinition(hivepool))
    expect(response.ok, response.error).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(16)
  })

  it('Grafdigger’s Cage and Weathered Runestone block casting spells from graveyards and libraries', async () => {
    const loaded = await loadCards()
    for (const [name, canCast] of [
      ["Grafdigger's Cage", false],
      ['Weathered Runestone', false],
    ] as const) {
      const seatsInGame = seats()
      seatsInGame[0].battlefieldCards.push(structuredClone(loaded.get(name)))
      const graveyardCard = spell(`grave-${name}`, 'Creature — Human', 1)
      graveyardCard.keywords = ['Flashback']
      graveyardCard.keywordCosts = { Flashback: { generic: 1 } }
      graveyardCard.flashbackCost = { generic: 1 }
      seatsInGame[0].graveyardCards.push(graveyardCard)
      const result = castSpell(seatsInGame, state(), 1, graveyardCard.id,
        { ...basicSpellDefinition('sorcery', 1), permanentType: 'creature',
          flashbackCost: { generic: 1 } }, {}, undefined,
        { sourceZone: 'graveyard' })
      expect(result.ok, `${name}: ${result.error}`).toBe(canCast)

      const librarySeats = seats()
      librarySeats[0].battlefieldCards.push(structuredClone(loaded.get(name)))
      const libraryCard = spell(`library-${name}`, 'Creature — Human', 1)
      librarySeats[0].mainDeck.push(libraryCard)
      librarySeats[0].planetariumTopCardPermission = {
        turnNumber: 1, cardId: libraryCard.id,
      }
      const libraryResult = castSpell(librarySeats, state(), 1, libraryCard.id,
        { ...basicSpellDefinition('sorcery', 1), permanentType: 'creature' }, {}, undefined,
        { sourceZone: 'libraryTop' })
      expect(libraryResult.ok, `${name}: ${libraryResult.error}`).toBe(canCast)
    }
  })

  it.each([
    ["Grafdigger's Cage", 'graveyard', 'Creature — Human', true],
    ["Grafdigger's Cage", 'library', 'Creature — Human', true],
    ["Grafdigger's Cage", 'library', 'Artifact', false],
    ['Weathered Runestone', 'graveyard', 'Artifact', true],
    ['Weathered Runestone', 'graveyard', 'Land', false],
    ['Weathered Runestone', 'library', 'Enchantment', true],
    ['Weathered Runestone', 'library', 'Land', false],
  ] as const)('%s correctly handles %s entry for %s', async (ruleName, zone, typeLine, blocked) => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push(structuredClone(loaded.get(ruleName)))
    const targetSeat = seatsInGame[1]
    const card = { id: 'entry-candidate', ownerSeatId: 2, name: 'Entry candidate',
      type_line: typeLine, cmc: 2, tokens: [] }
    const instruction = zone === 'graveyard'
      ? { type: 'effectProgram', program: [{ op: 'returnPermanentFromGraveyard', card: card.id }] }
      : { type: 'effectProgram', program: [{ op: 'mark', mark: 'manifestDreaded', card: card.id, data: { seatId: targetSeat.id } }] }
    if (zone === 'graveyard') targetSeat.graveyardCards.push(card)
    else targetSeat.mainDeck.push(card)
    const stackObject = { controllerSeatId: 1, sourceCardId: 'entry-source',
      instructions: [instruction] }
    executeRuleInstruction(seatsInGame, state(), stackObject, instruction, [])

    const remainsInSource = zone === 'graveyard'
      ? targetSeat.graveyardCards.some((candidate) => candidate.id === card.id)
      : targetSeat.mainDeck.some((candidate) => candidate.id === card.id)
    const destinationSeat = zone === 'graveyard' ? seatsInGame[0] : targetSeat
    expect(remainsInSource).toBe(blocked)
    expect(destinationSeat.battlefieldCards.some((candidate) => candidate.id === card.id))
      .toBe(!blocked)
  })

  it('respects source-zone restrictions for creature lands and pending graveyard returns', async () => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push(structuredClone(loaded.get("Grafdigger's Cage")))
    const dryadArbor = { id: 'dryad-arbor', ownerSeatId: 2, name: 'Dryad Arbor',
      type_line: 'Land Creature — Forest Dryad', tokens: [] }
    seatsInGame[1].graveyardCards.push(dryadArbor)
    const game = state()
    executeRuleInstruction(seatsInGame, game, {
      controllerSeatId: 2,
    }, earthbentReturn(dryadArbor.id), [])
    expect(seatsInGame[1].graveyardCards).toContain(dryadArbor)

    const exileDryadArbor = { ...dryadArbor, id: 'exiled-dryad-arbor' }
    seatsInGame[1].exileCards.push(exileDryadArbor)
    executeRuleInstruction(seatsInGame, game, {
      controllerSeatId: 2,
    }, earthbentReturn(exileDryadArbor.id), [])
    expect(seatsInGame[1].battlefieldCards.some((card) => card.id === exileDryadArbor.id))
      .toBe(true)

    const runestoneSeats = seats()
    runestoneSeats[0].battlefieldCards.push(structuredClone(loaded.get('Weathered Runestone')))
    const blockedCard = { id: 'blocked-artifact', ownerSeatId: 1, name: 'Artifact',
      type_line: 'Artifact', tokens: [] }
    runestoneSeats[0].graveyardCards.push(blockedCard)
    const returnStack = { id: 'return-stack', kind: 'activatedAbility', controllerSeatId: 1,
      sourceCardId: 'return-source',
      instructions: [{ type: 'effectProgram', program: [
        { do: 'chooseOption', chooser: 'you', bind: 'graveyardCard',
          prompt: 'Choose a qualifying card in your graveyard to move to the battlefield.',
          from: { cards: { player: 'you', zones: [{ zone: 'graveyard', label: 'Move',
            where: { token: false, typeLineHas: 'Artifact' } }] } } },
        { op: 'moveChosenGraveyardCard', cardFrom: 'graveyardCard', to: 'battlefield' }] }] }
    const pendingGame = { ...state(), pendingKeywordChoice: {
      kind: 'land-graveyard-card', chooserSeatId: 1,
      stackObjectId: returnStack.id, instructionIndex: 0,
      candidateCards: [{ id: blockedCard.id, name: blockedCard.name, seatId: 1 }],
    } }
    pendingGame.stack.push(returnStack)
    const selection = resolvePendingKeywordChoice(runestoneSeats, pendingGame, 1,
      { value: blockedCard.id })
    expect(selection.ok).toBe(false)
    expect(runestoneSeats[0].graveyardCards).toContain(blockedCard)
  })

  it('applies The Water Crystal’s +4 replacement to shared and direct mill paths', async () => {
    const waterCrystal = (seatList: any[]) => {
      seatList[0].battlefieldCards.push({ id: 'water-crystal', name: 'The Water Crystal',
        type_line: 'Artifact', tokens: [], oracle_text: 'Blue spells you cast cost {1} less to cast.\nIf an opponent would mill one or more cards, they mill that many cards plus four instead.\n{4}{U}{U}, {T}: Each opponent mills cards equal to the number of cards in your hand.' })
    }
    const library = (count = 12, typeLine = 'Sorcery') => Array.from({ length: count }, (_, index) => ({
      id: `library-${index}`, ownerSeatId: 2, name: `Library card ${index}`,
      type_line: typeLine, cmc: 1, mana_cost: '{U}', tokens: [],
    }))
    const run = (seatList: any[], controllerSeatId: number, instruction: any,
      extra: Record<string, any> = {}) => {
      const events: any[] = []
      // Instructions run as card definitions do, compiled into effect programs.
      const compiledInstruction = compiled(instruction)
      const stackObject = { controllerSeatId, sourceCardId: 'mill-source',
        instructions: [compiledInstruction], ...extra }
      executeRuleInstruction(seatList, state(), stackObject, compiledInstruction, events)
      return events
    }

    const shared = seats()
    waterCrystal(shared)
    shared[1].mainDeck = library()
    run(shared, 1, { type: 'millCards', seatId: 2, count: 2 })
    expect(shared[1].graveyardCards).toHaveLength(6)
    expect(shared[1].deckCount).toBe(shared[1].mainDeck.length)
    expect(shared[1].graveyardCount).toBe(shared[1].graveyardCards.length)

    const targetMill = seats()
    waterCrystal(targetMill)
    targetMill[1].mainDeck = library()
    run(targetMill, 1, { type: 'effectProgram', program: [{ op: 'mill', players: { seat: 2 }, amount: 2 }] })
    expect(targetMill[1].graveyardCards).toHaveLength(6)
    expect(targetMill[1].deckCount).toBe(targetMill[1].mainDeck.length)
    expect(targetMill[1].graveyardCount).toBe(targetMill[1].graveyardCards.length)

    const selfMill = seats()
    waterCrystal(selfMill)
    selfMill[0].mainDeck = library()
    run(selfMill, 1, { type: 'millCards', seatId: 1, count: 2 })
    expect(selfMill[0].graveyardCards).toHaveLength(2)
    expect(selfMill[0].deckCount).toBe(selfMill[0].mainDeck.length)
    expect(selfMill[0].graveyardCount).toBe(selfMill[0].graveyardCards.length)

    for (const [action, expected] of [
      ['wandOfVertebraeMill', 5],
      ['timepieceMill', 6],
      ['wondrousCrucible', 6],
    ] as const) {
      const seatList = seats()
      waterCrystal(seatList)
      seatList[1].mainDeck = library(12, action === 'wondrousCrucible' ? 'Land' : 'Sorcery')
      seatList[1].battlefieldCards.push({ id: 'mill-source', name: action,
        type_line: 'Artifact', tokens: [] })
      const replacementInstruction = action === 'wandOfVertebraeMill'
        ? { type: 'millCards', seatId: 2, count: 1 }
        : action === 'timepieceMill'
          ? { type: 'millCards', seatId: 2, count: 2,
            eventCardOrder: 'bottomFirst', reportAmount: true }
          : artifactZoneProgram('wondrousCrucible')
      run(seatList, 2, replacementInstruction)
      expect(seatList[1].graveyardCards, action).toHaveLength(expected)
    }

    const millBottom = seats()
    waterCrystal(millBottom)
    millBottom[1].mainDeck = library(12, 'Land')
    run(millBottom, 1, { type: 'effectProgram', program: [{"op":"mark","mark":"libraryBottomMilled","player":{"seat":2}},{"do":"if","condition":{"happened":{"event":"creatureCardMilled"}},"then":[{"op":"createTokens","amount":1,"token":{"name":"Zombie","typeLine":"Token Creature — Zombie","colors":["B"],"power":2,"toughness":2,"keywords":[],"oracleText":""}}]}] },
    { targetSeatId: 2 })
    expect(millBottom[1].graveyardCards).toHaveLength(5)

    const grantPermission = seats()
    waterCrystal(grantPermission)
    grantPermission[1].mainDeck = library()
    run(grantPermission, 2, { type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] })
    expect(grantPermission[1].graveyardCards).toHaveLength(5)

    const helm = seats()
    waterCrystal(helm)
    helm[1].mainDeck = library(12, 'Land')
    run(helm, 1, { type: 'effectProgram', program: [{ op: 'mark', mark: 'milledUntilCreatureToController',
      player: { seat: 2 }, amount: 2 }] })
    expect(helm[1].graveyardCards).toHaveLength(6)

    const palantir = seats()
    waterCrystal(palantir)
    palantir[1].mainDeck = library()
    palantir[1].battlefieldCards.push({ id: 'mill-source', name: 'Palantír of Orthanc',
      type_line: 'Artifact', counters: { influence: 2 }, tokens: [] })
    run(palantir, 2, { type: 'effectProgram', program: [{ op: 'mark', mark: 'influenceMillLifeLoss', player: { seat: 1 } }] },
      { targetSeatId: 1 })
    expect(palantir[1].graveyardCards).toHaveLength(6)

    const dissector = seats()
    waterCrystal(dissector)
    dissector[1].mainDeck = library()
    run(dissector, 1, { type: 'effectProgram', program: [{ op: 'mark', mark: 'thoughtDissectorRevealed', player: { seat: 2 }, amount: 2 }] })
    expect(dissector[1].graveyardCards).toHaveLength(6)

    const restrictedDissector = seats()
    waterCrystal(restrictedDissector)
    restrictedDissector[0].battlefieldCards.push({ id: 'cage', name: "Grafdigger's Cage",
      type_line: 'Artifact', tokens: [] })
    restrictedDissector[1].mainDeck = [
      ...library(7),
      { id: 'artifact-creature', ownerSeatId: 2, name: 'Artifact creature',
        type_line: 'Artifact Creature — Golem', cmc: 2, tokens: [] },
    ]
    restrictedDissector[0].battlefieldCards.push({ id: 'mill-source', name: 'Thought Dissector',
      type_line: 'Artifact', tokens: [] })
    run(restrictedDissector, 1, { type: 'effectProgram', program: [{ op: 'mark', mark: 'thoughtDissectorRevealed', player: { seat: 2 }, amount: 2 }] })
    expect(restrictedDissector[1].graveyardCards).toHaveLength(5)
    expect(restrictedDissector[0].battlefieldCards.some((card) => card.id === 'artifact-creature'))
      .toBe(false)

    const costMill = seats()
    waterCrystal(costMill)
    const manaMillSource = { id: 'mana-mill', name: 'Mill for mana', type_line: 'Artifact',
      oracle_text: "{T}, Mill a card: For each colored mana symbol in the milled card's mana cost, add one mana of that color. (Activate only as an instant. For example, if the card's mana cost is {3}{U}{U}{B}, you add {U}{U}{B}.)",
      tokens: [] }
    costMill[1].battlefieldCards.push(manaMillSource)
    costMill[1].mainDeck = library()
    const game = state()
    game.activeSeatId = 2
    game.prioritySeatId = 2
    const activation = activateLandAbility(costMill, game, 2, manaMillSource.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(game.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(costMill[1].graveyardCards).toHaveLength(5)
    expect(costMill[1].manaCounters.blue).toBe(1)
  })

  it('applies Ward of Bones only when its opponent has more of the spell type', async () => {
    const ward = (await loadCards()).get('Ward of Bones')
    const seatsInGame = seats()
    seatsInGame[0].battlefieldCards.push({ ...structuredClone(ward), id: 'ward' },
      { id: 'own-creature', ownerSeatId: 1, name: 'own', type_line: 'Creature — Human' })
    seatsInGame[1].battlefieldCards.push({ id: 'opp-creature-a', ownerSeatId: 2, name: 'opp-a', type_line: 'Creature — Human' },
      { id: 'opp-creature-b', ownerSeatId: 2, name: 'opp-b', type_line: 'Creature — Human' })
    const card = spell('ward-test', 'Creature — Human', 1)
    seatsInGame[1].handCards.push(card)
    const game = state()
    game.activeSeatId = 2
    game.prioritySeatId = 2
    const response = castSpell(seatsInGame, game, 2, card.id,
      { ...basicSpellDefinition('sorcery', 1), permanentType: 'creature' }, {}, undefined,
      { sourceZone: 'hand' })
    expect(response.ok).toBe(false)
  })

  it('lets Twinning Glass cast a spell with the name of a spell cast this turn for free', async () => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    const glass = { ...structuredClone(loaded.get('Twinning Glass')), id: 'twinning-glass', ownerSeatId: 1 }
    const twin = { ...spell('twin-opt', 'Instant', 1), name: 'Opt', oracle_text: 'Draw a card.' }
    const other = { ...spell('other-spell', 'Instant', 1), name: 'Other Spell', oracle_text: 'Draw a card.' }
    seatsInGame[0].battlefieldCards.push(glass)
    seatsInGame[0].handCards.push(twin, other)
    const game: any = state()
    game.spellCastNamesBySeatThisTurn = { 1: ['Opt'] }
    expect(activateLandAbility(seatsInGame, game, 1, glass.id).ok).toBe(true)
    const manaBefore = seatsInGame[0].manaCounters.colorless
    expect(resolveTopOfStack(seatsInGame, game).ok).toBe(true)
    expect(game.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer', sourceZone: 'effect' })
    expect(game.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual([twin.id])
    const response = castSpell(seatsInGame, game, 1, twin.id, getCardSpellDefinition(twin), {}, [],
      { sourceZone: 'effect' })
    expect(response.ok, response.error).toBe(true)
    expect(seatsInGame[0].manaCounters.colorless).toBe(manaBefore)
    expect(game.pendingKeywordChoice).toBeNull()
    expect(game.stack.map((item: any) => item.cardSnapshot?.id)).toEqual([twin.id])
  })

  it('lets Conduit of Worlds cast a targeted nonland permanent from the graveyard and locks further casts', async () => {
    const loaded = await loadCards()
    const seatsInGame = seats()
    const conduit = { ...structuredClone(loaded.get('Conduit of Worlds')), id: 'conduit' }
    const target = { ...structuredClone(loaded.get('Cloud Key')), id: 'graveyard-cloud-key', ownerSeatId: 1 }
    seatsInGame[0].battlefieldCards.push(conduit)
    seatsInGame[0].graveyardCards.push(target)
    const game = state()
    game.spellCastCountsBySeatThisTurn[1] = 0
    const activation = activateLandAbility(seatsInGame, game, 1, conduit.id, 0,
      undefined, undefined, undefined, undefined, target.id)
    expect(activation.ok, activation.error).toBe(true)
    const resolution = resolveTopOfStack(seatsInGame, game)
    expect(resolution.ok, JSON.stringify(resolution)).toBe(true)
    expect(game.pendingKeywordChoice?.decision?.options?.map((option: any) => option.id)).toEqual([target.id])
    const selected = castSpell(seatsInGame, game, 1, target.id, getCardSpellDefinition(target), {}, [],
      { sourceZone: 'effect' })
    expect(selected.ok, selected.error).toBe(true)
    expect(game.pendingKeywordChoice).toBeNull()
    expect(game.stack.map((item: any) => item.cardSnapshot?.id)).toEqual([target.id])
    expect(hasPlayerEffect(game, 'cantCastSpells', 1)).toBe(true)
    const blocked = cast(seatsInGame, game, spell('second-spell', 'Sorcery', 0), basicSpellDefinition())
    expect(blocked.ok).toBe(false)
  })
})
