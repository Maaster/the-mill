import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { activateLandAbility, castSpell, resolveTopOfStack } from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Decanter of Endless Water', 'Dimir Keyrune', 'Dimir Signet',
  'Dragonstorm Globe', 'Drake-Skull Cameo', 'Dromoka Monument', 'Dungeon Map',
  'Ebony Fly', 'Energy Refractor', 'Ether', 'Extraplanar Lens',
  'Fabrication Foundry', 'Fellwar Stone', 'Fieldmist Borderpost', 'Firdoch Core',
  'Fire Diamond', 'Firemind Vessel', 'Firewild Borderpost', 'Foriysian Totem',
  'Forsaken Monument', 'Fountain of Ichor', 'Fractured Powerstone',
  'Gatewatch Beacon', 'Gauntlet of Might', 'Gauntlet of Power',
  "Gideon's Memorial", 'Gilded Lotus', 'Glistening Sphere', 'Golgari Keyrune',
  'Golgari Signet',
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [] as Array<Record<string, any>>,
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }
}

function createTurnState(): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as Array<Record<string, any>>,
    continuousEffects: [],
    replacementEffects: [],
  }
}

function createArtifact(name: string, oracleText: string, keywords: string[] = []): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Artifact',
    mana_cost: '{3}',
    cmc: 3,
    colors: [],
    keywords,
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    rotation: 0,
  }
  return { ...card, ...getCardActivatedAbilityDefinition(card) }
}

function activate(
  seat: ReturnType<typeof createSeat>,
  state: ReturnType<typeof createTurnState>,
  cardId: string,
  chosenColor?: string,
  chosenColors?: string[],
  abilityIndex = 0,
  otherSeats: ReturnType<typeof createSeat>[] = [],
) {
  return activateLandAbility(
    [seat, ...otherSeats], state, 1, cardId, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenColor, chosenColors,
  )
}

describe('fixed and chosen artifact mana slice 9', () => {
  it('audits all 30 names across the local Commander-legal Oracle profiles', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT id, name, type_line, mana_cost, oracle_text, keywords, card_faces, legalities
      FROM cards WHERE name IN (${escapedNames})
    `)
    const legalProfiles = new Map<string, Set<string>>()
    const localCards = new Map<string, any>()
    try {
      for (const [id, name, typeLine, manaCost, oracleText, keywords, cardFaces, legalities]
        of result[0]?.values ?? []) {
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        const faces = JSON.parse(String(cardFaces || '[]'))
        const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
          face.oracle_text ?? '').join(' // '))
        legalProfiles.set(String(name), legalProfiles.get(String(name)) ?? new Set())
        legalProfiles.get(String(name))?.add(profile)
        localCards.set(String(name), localCards.get(String(name)) ?? {
          id,
          name,
          type_line: typeLine,
          mana_cost: manaCost,
          oracle_text: oracleText,
          keywords: JSON.parse(String(keywords || '[]')),
          card_faces: faces,
        })
      }
    } finally {
      database.close()
    }
    expect([...legalProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalProfiles.get(name), name).toHaveProperty('size', 1)
    }
    for (const name of [
      'Dimir Signet', 'Drake-Skull Cameo', 'Energy Refractor', 'Fellwar Stone',
      'Fire Diamond', 'Firemind Vessel', 'Gilded Lotus', 'Golgari Signet',
    ]) {
      const card = localCards.get(name)
      expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities, name).toHaveLength(1)
      expect(getCardSpellDefinition(card), name).not.toBeNull()
    }
  })

  it('resolves fixed signet pairs after paying the activation cost', () => {
    for (const [name, colors] of [
      ['Dimir Signet', ['blue', 'black']],
      ['Golgari Signet', ['black', 'green']],
    ] as Array<[string, string[]]>) {
      const seat = createSeat()
      const state = createTurnState()
      const signet = createArtifact(name, `{1}, {T}: Add ${colors
        .map((color) => ({ white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' }[color]))
        .map((symbol) => `{${symbol}}`).join('')}.`)
      seat.manaCounters.colorless = 1
      seat.battlefieldCards.push(signet)

      expect(activate(seat, state, signet.id).ok).toBe(true)
      expect(seat.manaCounters.colorless).toBe(0)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      for (const color of colors) expect(seat.manaCounters[color as keyof typeof seat.manaCounters]).toBe(1)
    }
  })

  it('enforces distinct colors on Firemind Vessel and supports one-color bundles', () => {
    const vesselSeat = createSeat()
    const vesselState = createTurnState()
    const vessel = createArtifact('Firemind Vessel', 'This artifact enters tapped.\n{T}: Add two mana of different colors.')
    vessel.rotation = 0
    vesselSeat.battlefieldCards.push(vessel)

    expect(activate(vesselSeat, vesselState, vessel.id, undefined, ['red', 'red']).ok).toBe(false)
    expect(activate(vesselSeat, vesselState, vessel.id, undefined, ['red', 'blue']).ok).toBe(true)
    expect(vesselState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(vesselSeat.manaCounters).toMatchObject({ red: 1, blue: 1 })

    const lotusSeat = createSeat()
    const lotusState = createTurnState()
    const lotus = createArtifact('Gilded Lotus', '{T}: Add three mana of any one color.')
    lotusSeat.battlefieldCards.push(lotus)
    expect(activate(lotusSeat, lotusState, lotus.id, 'green').ok).toBe(true)
    expect(lotusState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(lotusSeat.manaCounters.green).toBe(3)
  })

  it('pays Energy Refractor’s generic cost and supports its enter draw trigger', () => {
    const refractor = createArtifact(
      'Energy Refractor',
      'When this artifact enters, draw a card.\n{2}: Add one mana of any color.',
    )
    expect(getCardSpellDefinition(refractor)).not.toBeNull()
    const seat = createSeat()
    const state = createTurnState()
    seat.mainDeck = [{ id: 'drawn-card', name: 'Drawn card', type_line: 'Sorcery', cmc: 1 }]
    seat.handCards.push(refractor)
    seat.manaCounters.colorless = 3
    expect(castSpell([seat], state, 1, refractor.id, getCardSpellDefinition(refractor)!).ok)
      .toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.battlefieldCards.some((card) => card.id === refractor.id)).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.handCards.some((card) => card.id === 'drawn-card')).toBe(true)
    expect(seat.mainDeck).toHaveLength(0)

    const abilitySeat = createSeat()
    const abilityState = createTurnState()
    const ability = getCardActivatedAbilityDefinition(refractor)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ manaCost: { generic: 2 }, manaChoice: 'color' })
    abilitySeat.manaCounters.colorless = 2
    abilitySeat.battlefieldCards.push(refractor)
    expect(activate(abilitySeat, abilityState, refractor.id, 'blue').ok).toBe(true)
    expect(abilitySeat.manaCounters.colorless).toBe(0)
    expect(abilityState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(abilitySeat.manaCounters.blue).toBe(1)
  })

  it('preserves mana-only fallback for other unsupported non-mana rules text', () => {
    const supportedManaOnly = [
      ['Dimir Keyrune', '{T}: Add {U} or {B}.\n{U}{B}: This artifact becomes a 2/2 blue and black Horror artifact creature until end of turn and can’t be blocked this turn.'],
      ['Fieldmist Borderpost', 'You may pay {1} and return a basic land you control to its owner’s hand rather than pay this spell’s mana cost.\nThis artifact enters tapped.\n{T}: Add {W} or {U}.'],
    ] as const
    for (const [name, oracleText] of supportedManaOnly) {
      expect(getCardActivatedAbilityDefinition(createArtifact(name, oracleText))?.activatedAbilities?.length, name)
        .toBeGreaterThan(0)
      expect(getCardSpellDefinition(createArtifact(name, oracleText)), name).toMatchObject({
        speed: 'sorcery', permanentType: 'artifact', instructions: [],
      })
    }
    expect(getCardSpellDefinition(createArtifact(
      'Dungeon Map',
      '{T}: Add {C}.\n{3}, {T}: Venture into the dungeon. Activate only as a sorcery. (Enter the first room or advance to the next room.)',
    ))).not.toBeNull()
    expect(getCardSpellDefinition(createArtifact(
      'Decanter of Endless Water',
      'You have no maximum hand size.\n{T}: Add one mana of any color.',
    ))).not.toBeNull()
    expect(getCardSpellDefinition(createArtifact(
      'Dragonstorm Globe',
      'Each Dragon you control enters with an additional +1/+1 counter on it.\n{T}: Add one mana of any color.',
    ))).not.toBeNull()
    const glistening = createArtifact(
      'Glistening Sphere',
      'This artifact enters tapped.\nWhen this artifact enters, proliferate.\n{T}: Add one mana of any color.\nCorrupted — {T}: Add three mana of any one color. Activate only if an opponent has three or more poison counters.',
    )
    expect(getCardActivatedAbilityDefinition(glistening)?.activatedAbilities).toHaveLength(2)
    expect(getCardSpellDefinition(glistening)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(createArtifact(
      'Fellwar Stone',
      '{T}: Add one mana of any color that a land an opponent controls could produce.',
    ))?.activatedAbilities?.[0]).toMatchObject({ manaChoice: 'opponentLandColor' })
    expect(getCardSpellDefinition(createArtifact(
      'Fellwar Stone',
      '{T}: Add one mana of any color that a land an opponent controls could produce.',
    ))).not.toBeNull()
  })

  it('parses Dungeon Map venture as a sorcery-speed ability', () => {
    const map = createArtifact(
      'Dungeon Map',
      '{T}: Add {C}.\n{3}, {T}: Venture into the dungeon. Activate only as a sorcery. (Enter the first room or advance to the next room.)',
    )
    expect(getCardActivatedAbilityDefinition(map)?.activatedAbilities).toContainEqual(
      expect.objectContaining({
        manaCost: { generic: 3 },
        tapCost: true,
        sorcerySpeed: true,
        instructions: [{ type: 'effectProgram', program: [{ do: 'venture' }] }],
      }),
    )
  })

  it('enforces Dungeon Map sorcery timing and advances the chosen Dungeon', () => {
    const seat = createSeat()
    const state = createTurnState()
    const map = createArtifact(
      'Dungeon Map',
      '{T}: Add {C}.\n{3}, {T}: Venture into the dungeon. Activate only as a sorcery. (Enter the first room or advance to the next room.)',
    )
    const dungeon = {
      id: 'dungeon-map-test',
      name: 'Test Dungeon',
      type_line: 'Dungeon',
      oracle_text: 'First Room — Draw a card.',
      rotation: 0,
    }
    seat.manaCounters.colorless = 3
    seat.battlefieldCards.push(map, dungeon)

    state.step = 'upkeep'
    expect(activate(seat, state, map.id, undefined, undefined, 1).ok).toBe(false)
    expect(map.rotation).toBe(0)
    expect(seat.manaCounters.colorless).toBe(3)

    state.step = 'precombatMain'
    expect(activate(seat, state, map.id, undefined, undefined, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(dungeon).toMatchObject({ dungeonRoom: 0, dungeonCompleted: true })
  })

  it('limits Fellwar Stone to colors opponents’ lands can produce', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, resumeToken: 'seat-two' }
    const state = createTurnState()
    const stone = createArtifact(
      'Fellwar Stone',
      '{T}: Add one mana of any color that a land an opponent controls could produce.',
    )
    opponent.battlefieldCards.push({
      id: 'opponent-forest',
      name: 'Forest',
      ownerSeatId: 2,
      type_line: 'Basic Land — Forest',
      produced_mana: ['G'],
      oracle_text: '',
      rotation: 0,
    })
    opponent.battlefieldCards.push({
      id: 'opponent-wastes',
      name: 'Wastes',
      ownerSeatId: 2,
      type_line: 'Basic Land — Wastes',
      produced_mana: ['C'],
      oracle_text: '',
      rotation: 0,
    })
    seat.battlefieldCards.push(stone)

    expect(activate(seat, state, stone.id, 'red', undefined, 0, [opponent]))
      .toMatchObject({ ok: false })
    expect(activate(seat, state, stone.id, 'colorless', undefined, 0, [opponent]))
      .toMatchObject({ ok: false })
    expect(activate(seat, state, stone.id, 'green')).toMatchObject({ ok: false })
    expect(activate(seat, state, stone.id, 'green', undefined, 0, [opponent]))
      .toMatchObject({ ok: true })
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
  })

  it('keeps Fire Diamond tapped on entry and produces only red mana', () => {
    const diamond = createArtifact('Fire Diamond', 'This artifact enters tapped.\n{T}: Add {R}.')
    expect(getCardSpellDefinition(diamond)?.entersTapped).toBe(true)
    expect(getCardActivatedAbilityDefinition(diamond)?.activatedAbilities?.[0]?.instructions)
      .toEqual([legacy({ type: 'addMana', seatId: 'controller', color: 'red', amount: 1 })])
    const seat = createSeat()
    const state = createTurnState()
    diamond.rotation = 0
    seat.battlefieldCards.push(diamond)
    expect(activate(seat, state, diamond.id).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(1)
  })

  it('gates Glistening Sphere’s corrupted bundle at three opponent poison counters', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, resumeToken: 'seat-two', poisonCounters: 2 }
    const state = createTurnState()
    const sphere = createArtifact(
      'Glistening Sphere',
      'This artifact enters tapped.\nWhen this artifact enters, proliferate.\n{T}: Add one mana of any color.\nCorrupted — {T}: Add three mana of any one color. Activate only if an opponent has three or more poison counters.',
    )
    sphere.rotation = 0
    seat.battlefieldCards.push(sphere)

    expect(activate(seat, state, sphere.id, 'red', undefined, 1, [opponent]).ok).toBe(false)
    expect(activate(seat, state, sphere.id, 'red').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(1)
    sphere.rotation = 0
    opponent.poisonCounters = 3
    expect(activate(seat, state, sphere.id, 'blue', undefined, 1, [opponent]).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(3)
  })

  it('rejects invalid color choices and unavailable activation mana', () => {
    const seat = createSeat()
    const state = createTurnState()
    const cameo = createArtifact('Drake-Skull Cameo', '{T}: Add {U} or {B}.')
    seat.battlefieldCards.push(cameo)
    expect(activate(seat, state, cameo.id, 'red').ok).toBe(false)
    expect(activate(seat, state, cameo.id, 'black').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.black).toBe(1)
    expect(activate(seat, state, cameo.id, 'blue').ok).toBe(false)

    const signet = createArtifact('Dimir Signet', '{1}, {T}: Add {U}{B}.')
    const poorSeat = createSeat()
    const poorState = createTurnState()
    poorSeat.battlefieldCards.push(signet)
    expect(activate(poorSeat, poorState, signet.id).ok).toBe(false)
  })
})
