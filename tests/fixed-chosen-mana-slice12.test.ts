import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Phyrexian Lens', 'Pillar of Origins', "Potioner's Trove", 'Prismatic Lens',
  'Pristine Talisman', "Progenitor's Icon", 'Prophetic Prism',
  'Pyramid of the Pantheon', "Pyromancer's Goggles", 'Rakdos Keyrune',
  'Rakdos Signet', 'Raugrin Crystal', 'Relic of Legends', 'Relic of Sauron',
  'Replicating Ring', 'Resonating Lute', 'Ring of the Lucii', "Sarevok's Tome",
  'Savai Crystal', 'Sceptre of Eternal Glory', 'Seashell Cameo',
  "Seer's Lantern", 'Selesnya Keyrune', 'Selesnya Signet', 'Serum Powder',
  "Shuri's Fabricator", 'Silumgar Monument', 'Simic Keyrune', 'Simic Signet',
  "Sisay's Ring",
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

function createState(): any {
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

async function readProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords, card_faces, legalities
    FROM cards WHERE name IN (${names})
  `)
  const profiles = new Map<string, any>()
  const legalOracleProfiles = new Map<string, Set<string>>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, cardFaces, legalities] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const oracleProfile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      legalOracleProfiles.set(cardName, legalOracleProfiles.get(cardName) ?? new Set())
      legalOracleProfiles.get(cardName)?.add(oracleProfile)
      profiles.set(cardName, profiles.get(cardName) ?? {
        id,
        name: cardName,
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        oracle_text: oracleText,
        keywords: JSON.parse(String(keywords || '[]')),
        card_faces: faces,
      })
    }
  } finally {
    database.close()
  }
  return { profiles, legalOracleProfiles }
}

function activate(seat: ReturnType<typeof createSeat>, state: ReturnType<typeof createState>,
  card: Record<string, any>, abilityIndex: number, chosenManaColor?: string,
  chosenManaColors?: string[]) {
  return activateLandAbility(
    [seat],
    state,
    seat.id,
    card.id,
    abilityIndex,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    chosenManaColor,
    chosenManaColors,
  )
}

function makeArtifact(profile: Record<string, any>): any {
  return {
    ...profile,
    ownerSeatId: 1,
    rotation: 0,
    ...(getCardActivatedAbilityDefinition(profile) ?? {}),
  }
}

describe('fixed and chosen artifact mana slice 12', () => {
  it('audits all Commander-legal Oracle profiles from the local catalog', async () => {
    const { profiles, legalOracleProfiles } = await readProfiles()
    expect([...legalOracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalOracleProfiles.get(name), name).toHaveProperty('size', 1)
      expect(profiles.get(name), name).toBeDefined()
    }
  })

  it('compiles the ordinary mana abilities without relying on remote card data', async () => {
    const { profiles } = await readProfiles()
    const names = [
      'Phyrexian Lens', 'Prismatic Lens', 'Pristine Talisman', 'Prophetic Prism',
      'Pyramid of the Pantheon', "Pyromancer's Goggles", 'Rakdos Keyrune',
      'Rakdos Signet', 'Raugrin Crystal', 'Replicating Ring', 'Ring of the Lucii',
      'Relic of Sauron', 'Savai Crystal', 'Sceptre of Eternal Glory', 'Seashell Cameo', "Seer's Lantern",
      'Selesnya Keyrune', 'Selesnya Signet', 'Silumgar Monument', 'Simic Keyrune',
      'Simic Signet', "Sisay's Ring",
    ]
    for (const name of names) {
      const abilities = getCardActivatedAbilityDefinition(profiles.get(name))
        ?.activatedAbilities ?? []
      expect(abilities.some((ability: Record<string, any>) => ability.manaAbility === true), name)
        .toBe(true)
    }
    expect(getCardActivatedAbilityDefinition(profiles.get('Pyramid of the Pantheon'))
      ?.activatedAbilities).toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(profiles.get('Sceptre of Eternal Glory'))
      ?.activatedAbilities).toHaveLength(2)
  })

  it("supports Sarevok's Tome initiative entry, conditional mana, and completed-Dungeon exile", async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const tome = {
      ...makeArtifact(profiles.get("Sarevok's Tome")!),
      scryfall_uri: 'local:sarevok-tome',
    }
    const abilities = tome.activatedAbilities
    expect(abilities).toHaveLength(2)
    seat.handCards.push(tome)
    seat.manaCounters.colorless = 4
    expect(getCardSpellDefinition(tome)).not.toBeNull()
    expect(castSpell(
      [seat], state, seat.id, tome.id, getCardSpellDefinition(tome)!,
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.initiativeSeatId).toBe(seat.id)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seat.battlefieldCards.some((card) =>
      card.isSystemDungeon === true && card.name === 'Undercity')).toBe(true)

    const battlefieldTome = seat.battlefieldCards.find((card) => card.id === tome.id)!
    battlefieldTome.rotation = 0
    const conditionalMana = activate(seat, state, tome, 0)
    expect(conditionalMana.ok, conditionalMana.error).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(2)
    battlefieldTome.rotation = 0
    seat.manaCounters.colorless = 3
    expect(activate(seat, state, tome, 1).ok).toBe(false)
    expect(seat.manaCounters.colorless).toBe(3)

    seat.mainDeck = [
      { id: 'exiled-spell', name: 'Exiled spell', type_line: 'Sorcery', mana_cost: '{1}', cmc: 1,
        oracle_text: 'Draw a card.' },
      { id: 'exiled-land', name: 'Forest', type_line: 'Basic Land — Forest' },
    ]
    state.completedDungeonSeatIds = [seat.id]
    const exileActivation = activate(seat, state, tome, 1)
    expect(exileActivation.ok, exileActivation.error).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer',
      options: [expect.objectContaining({ id: 'exiled-spell', zone: 'exile', free: true })] })
    expect(resolvePendingKeywordChoice(
      [seat], state, seat.id, { value: 'decline' },
    ).ok).toBe(true)
    expect(seat.exileCards.map((card) => card.id)).toEqual(['exiled-land', 'exiled-spell'])
    expect(seat.deckCount).toBe(seat.mainDeck.length)
    expect(seat.exileCount).toBe(seat.exileCards.length)

    battlefieldTome.rotation = 0
    seat.manaCounters.colorless = 3
    seat.mainDeck = [{ ...profiles.get("Sarevok's Tome")!, id: 'exiled-tome' }]
    expect(activate(seat, state, tome, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    const exiledTome = seat.exileCards.find((card) => card.id === 'exiled-tome')!
    const freeCast = castSpell([seat], state, seat.id, exiledTome.id, getCardSpellDefinition(exiledTome)!, {},
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    expect(state.stack.some((item) => item.cardSnapshot?.id === 'exiled-tome')).toBe(true)
  })

  it('pays Phyrexian Lens life and produces the selected color', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const card = makeArtifact(profiles.get('Phyrexian Lens')!)
    seat.battlefieldCards.push(card)
    expect(activate(seat, state, card, 0, 'blue').ok).toBe(true)
    expect(seat.lifeTotal).toBe(39)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)
  })

  it('adds Pyramid brick counters and gates its larger mana output', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const card = makeArtifact(profiles.get('Pyramid of the Pantheon')!)
    seat.manaCounters.colorless = 2
    seat.battlefieldCards.push(card)
    expect(activate(seat, state, card, 0, 'green').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(card.brickCounters).toBe(1)
    card.rotation = 0
    card.brickCounters = 2
    expect(activate(seat, state, card, 1, 'red').ok).toBe(false)
    card.brickCounters = 3
    expect(activate(seat, state, card, 1, 'red').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(3)
  })

  it('gains life from Pristine Talisman and enforces Sceptre land-name conditions', async () => {
    const { profiles } = await readProfiles()
    const talismanSeat = createSeat()
    const talismanState = createState()
    const talisman = makeArtifact(profiles.get('Pristine Talisman')!)
    talismanSeat.lifeTotal = 30
    talismanSeat.battlefieldCards.push(talisman)
    expect(activate(talismanSeat, talismanState, talisman, 0).ok).toBe(true)
    expect(talismanState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(talismanSeat.lifeTotal).toBe(31)
    expect(talismanSeat.manaCounters.colorless).toBe(1)

    const sceptreSeat = createSeat()
    const sceptreState = createState()
    const sceptre = makeArtifact(profiles.get('Sceptre of Eternal Glory')!)
    sceptreSeat.battlefieldCards.push(sceptre)
    expect(activate(sceptreSeat, sceptreState, sceptre, 1, 'white').ok).toBe(false)
    sceptreSeat.battlefieldCards.push(
      { id: 'land-1', name: 'Forest', type_line: 'Basic Land — Forest' },
      { id: 'land-2', name: 'Forest', type_line: 'Basic Land — Forest' },
    )
    expect(activate(sceptreSeat, sceptreState, sceptre, 1, 'white').ok).toBe(false)
    sceptreSeat.battlefieldCards.push(
      { id: 'land-3', name: 'Forest', type_line: 'Basic Land — Forest' },
    )
    expect(activate(sceptreSeat, sceptreState, sceptre, 1, 'white').ok).toBe(true)
    expect(sceptreState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(sceptreSeat.manaCounters.white).toBe(3)
  })

  it('gates Potioner’s Trove life gain and compiles Seer’s Lantern Scry', async () => {
    const { profiles } = await readProfiles()
    const troveSeat = createSeat()
    const troveState = createState()
    const trove = makeArtifact(profiles.get("Potioner's Trove")!)
    troveSeat.battlefieldCards.push(trove)
    expect(getCardActivatedAbilityDefinition(trove)?.activatedAbilities).toHaveLength(2)
    expect(activate(troveSeat, troveState, trove, 1).ok).toBe(false)
    troveState.instantSorceryCastSeatIdsThisTurn = [troveSeat.id]
    expect(activate(troveSeat, troveState, trove, 1).ok).toBe(true)
    expect(resolveTopOfStack([troveSeat], troveState).ok).toBe(true)
    expect(troveSeat.lifeTotal).toBe(42)

    const lantern = makeArtifact(profiles.get("Seer's Lantern")!)
    const lanternAbility = getCardActivatedAbilityDefinition(lantern)?.activatedAbilities?.[1]
    expect(lanternAbility?.manaCost.generic).toBe(2)
    expect(lanternAbility?.instructions).toEqual([
      legacy({ type: 'scry', seatId: 'controller', count: 1 }),
    ])
  })

  it('restricts Relic of Sauron to its three colors and supports its draw-discard ability', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const relic = makeArtifact(profiles.get('Relic of Sauron')!)
    seat.mainDeck = [
      { id: 'draw-one', name: 'Draw one', type_line: 'Sorcery' },
      { id: 'draw-two', name: 'Draw two', type_line: 'Sorcery' },
    ]
    seat.handCards.push({ id: 'discard', name: 'Discard', type_line: 'Sorcery' })
    seat.manaCounters.colorless = 3
    seat.battlefieldCards.push(relic)
    expect(activate(seat, state, relic, 0, undefined, ['green', 'blue']).ok).toBe(false)
    expect(activate(seat, state, relic, 0, undefined, ['blue', 'red']).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters).toMatchObject({ blue: 1, red: 1 })
    relic.rotation = 0
    expect(activate(seat, state, relic, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'draw-one' }).ok).toBe(true)
    expect(seat.mainDeck).toHaveLength(0)
    expect(seat.handCards.map((card) => card.id)).toEqual(['discard', 'draw-two'])
    expect(seat.graveyardCards.map((card) => card.id)).toContain('draw-one')
  })
})
