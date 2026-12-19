import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import {
  activateLandAbility,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'

const cohortNames = [
  'Sky Diamond', 'Skyclave Relic', 'Sol Grail', 'Sol Ring', 'Solar Transformer',
  'Sonic Screwdriver', 'Spectral Searchlight', 'Spinning Wheel', 'Springleaf Drum',
  'Staff of Compleation', 'Standing Stones', 'Star Compass', 'Starnheim Memento',
  'Tablet of Compleation', 'Tablet of Discovery', 'Talisman of Conviction',
  'Talisman of Creativity', 'Talisman of Curiosity', 'Talisman of Dominance',
  'Talisman of Hierarchy', 'Talisman of Impulse', 'Talisman of Indulgence',
  'Talisman of Progress', 'Talisman of Resilience', 'Talisman of Unity',
  'Tangleroot', 'Team Transmitter', 'The Celestus', 'The Great Henge',
  'The Mightstone and Weakstone',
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

let cachedProfilesPromise: Promise<{
  profiles: Map<string, any>
  legalOracleProfiles: Map<string, Set<string>>
}> | null = null

async function readProfiles() {
  if (cachedProfilesPromise) return cachedProfilesPromise
  cachedProfilesPromise = (async () => {
    const database = await openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
    const names = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const profiles = new Map<string, any>()
    const legalOracleProfiles = new Map<string, Set<string>>()
    try {
      const rows = database.prepare(`
        SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords, card_faces, legalities
        FROM cards WHERE name IN (${names})
      `).all() as Array<Record<string, any>>
      for (const row of rows) {
        const {
          id, name, type_line: typeLine, mana_cost: manaCost, cmc,
          oracle_text: oracleText, keywords, card_faces: cardFaces, legalities,
        } = row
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
          oracle_text: oracleText || oracleProfile,
          keywords: JSON.parse(String(keywords || '[]')),
          card_faces: faces,
        })
      }
    } finally {
      database.close()
    }
    return { profiles, legalOracleProfiles }
  })()
  return cachedProfilesPromise
}

function makeArtifact(profile: Record<string, any>): any {
  return {
    ...profile,
    ownerSeatId: 1,
    rotation: 0,
    ...(getCardActivatedAbilityDefinition(profile) ?? {}),
  }
}

function activate(seat: ReturnType<typeof createSeat>, state: ReturnType<typeof createState>,
  card: Record<string, any>, abilityIndex: number, chosenManaColor?: string,
  additionalPermanentCostCardIds?: string[]) {
  return activateLandAbility(
    [seat], state, seat.id, card.id, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, additionalPermanentCostCardIds, undefined, undefined, chosenManaColor,
  )
}

describe('fixed and chosen artifact mana slice 13', () => {
  it('audits every Commander-legal local Oracle profile for the cohort', async () => {
    const { profiles, legalOracleProfiles } = await readProfiles()
    expect([...legalOracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalOracleProfiles.get(name), name).toHaveProperty('size', 1)
      expect(profiles.get(name), name).toBeDefined()
    }
  })

  it('compiles each currently supported mana text and leaves unsupported choice patterns visible', async () => {
    const { profiles } = await readProfiles()
    const unsupportedManaPatterns = new Set([
      'Tangleroot',
    ])
    for (const name of cohortNames) {
      const abilities = getCardActivatedAbilityDefinition(profiles.get(name)!)
        ?.activatedAbilities ?? []
      if (unsupportedManaPatterns.has(name)) {
        expect(abilities.some((ability: Record<string, any>) => ability.manaAbility === true), name)
          .toBe(false)
      } else {
        expect(abilities.some((ability: Record<string, any>) => ability.manaAbility === true), name)
          .toBe(true)
      }
    }
  })

  it('lets Spectral Searchlight choose a player and mana color', async () => {
    const { profiles } = await readProfiles()
    const sourceSeat = createSeat()
    const recipientSeat = { ...createSeat(), id: 2, resumeToken: 'seat-two' }
    const state = createState()
    const source = makeArtifact(profiles.get('Spectral Searchlight')!)
    const ability = source.activatedAbilities[0]
    sourceSeat.battlefieldCards.push(source)

    expect(ability.targetKind).toBe('playerChoice')
    expect(ability.manaChoice).toBe('targetPlayerColor')
    expect(activateLandAbility(
      [sourceSeat, recipientSeat],
      state,
      sourceSeat.id,
      source.id,
      0,
      undefined,
      undefined,
      recipientSeat.id,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'blue',
    ).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(recipientSeat.manaCounters.blue).toBe(1)
    expect(sourceSeat.manaCounters.blue).toBe(0)
  })

  it('initializes day on entry, toggles it at sorcery speed, and triggers Celestus life gain', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const celestus = makeArtifact(profiles.get('The Celestus')!)
    const spell = getCardSpellDefinition(celestus)
    expect(spell).not.toBeNull()
    seat.handCards.push(celestus)
    seat.manaCounters.colorless = 6
    expect(castSpell([seat], state, seat.id, celestus.id, spell!).ok).toBe(true)
    const triggered = resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)
    expect(triggered.ok, triggered.error).toBe(true)
    expect(state.dayNight).toBe('day')

    state.step = 'upkeep'
    expect(activate(seat, state, celestus, 1).ok).toBe(false)
    expect(celestus.rotation).toBe(0)
    state.step = 'precombatMain'
    expect(activate(seat, state, celestus, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.dayNight).toBe('night')
    const triggerResolution = resolveTopOfStack([seat], state)
    expect(triggerResolution.ok, triggerResolution.error).toBe(true)
    expect(seat.lifeTotal).toBe(41)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: seat.id,
      decision: { type: 'yesNo' },
    })
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'no' }).ok).toBe(true)
  })

  it('compiles and resolves the fixed output and life-payment artifacts', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const ring = makeArtifact(profiles.get('Sol Ring')!)
    const diamond = makeArtifact(profiles.get('Sky Diamond')!)
    const standingStones = makeArtifact(profiles.get('Standing Stones')!)
    seat.manaCounters.colorless = 1
    seat.battlefieldCards.push(ring, diamond, standingStones)

    expect(activate(seat, state, ring, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.colorless).toBe(3)
    expect(activate(seat, state, diamond, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)

    expect(activate(seat, state, standingStones, 0, 'green').ok).toBe(true)
    expect(seat.lifeTotal).toBe(39)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
  })

  it('restricts each Talisman choice to its printed colors and deals damage only for colored mana', async () => {
    const { profiles } = await readProfiles()
    const pairs = [
      ['Talisman of Conviction', 'red', 'white'],
      ['Talisman of Creativity', 'blue', 'red'],
      ['Talisman of Curiosity', 'green', 'blue'],
      ['Talisman of Dominance', 'blue', 'black'],
      ['Talisman of Hierarchy', 'white', 'black'],
      ['Talisman of Impulse', 'red', 'green'],
      ['Talisman of Indulgence', 'black', 'red'],
      ['Talisman of Progress', 'white', 'blue'],
      ['Talisman of Resilience', 'black', 'green'],
      ['Talisman of Unity', 'green', 'white'],
    ] as const

    for (const [name, firstColor, secondColor] of pairs) {
      const seat = createSeat()
      const state = createState()
      const talisman = makeArtifact(profiles.get(name)!)
      seat.battlefieldCards.push(talisman)
      const abilities = talisman.activatedAbilities
      expect(abilities, name).toHaveLength(2)
      expect(activate(seat, state, talisman, 0).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seat.manaCounters.colorless).toBe(1)
      talisman.rotation = 0
      expect(activate(seat, state, talisman, 1, 'colorless').ok, name).toBe(false)
      expect(activate(seat, state, talisman, 1, firstColor).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seat.manaCounters[firstColor]).toBe(1)
      expect(seat.lifeTotal).toBe(39)
      talisman.rotation = 0
      expect(activate(seat, state, talisman, 1, secondColor).ok, name).toBe(true)
      expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(seat.manaCounters[secondColor]).toBe(1)
      expect(seat.lifeTotal).toBe(38)
    }
  })

  it('charges Solar Transformer energy only when activating its chosen-color ability', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const transformer = makeArtifact(profiles.get('Solar Transformer')!)
    seat.energyCounters = 0
    seat.battlefieldCards.push(transformer)
    expect(transformer.activatedAbilities).toHaveLength(2)
    expect(activate(seat, state, transformer, 1, 'blue').ok).toBe(false)
    expect(seat.energyCounters).toBe(0)

    seat.energyCounters = 1
    expect(activate(seat, state, transformer, 1, 'blue').ok).toBe(true)
    expect(seat.energyCounters).toBe(0)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)
    transformer.rotation = 0
    expect(activate(seat, state, transformer, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.colorless).toBe(1)
  })

  it('taps a separate untapped creature to pay Springleaf Drum’s cost', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const drum = makeArtifact(profiles.get('Springleaf Drum')!)
    const creature = { id: 'creature', name: 'Creature', type_line: 'Creature', rotation: 0 }
    seat.battlefieldCards.push(drum, creature)
    expect(activate(seat, state, drum, 0, 'green').ok).toBe(false)
    expect(activate(seat, state, drum, 0, 'green', [creature.id]).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.green).toBe(1)
    expect(drum.rotation).toBe(90)
  })

  it('restricts The Mightstone and Weakstone mana to artifact spells', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const stone = makeArtifact(profiles.get('The Mightstone and Weakstone')!)
    seat.battlefieldCards.push(stone)

    expect(activate(seat, state, stone, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.restrictedManaCounters?.powerstone?.colorless).toBe(2)

    const nonartifact = {
      id: 'powerstone-nonartifact',
      name: 'Powerstone nonartifact test',
      type_line: 'Sorcery',
      mana_cost: '{1}',
      ownerSeatId: seat.id,
    }
    seat.handCards.push(nonartifact)
    expect(castSpell([seat], state, seat.id, nonartifact.id, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(false)

    const artifact = {
      ...nonartifact,
      id: 'powerstone-artifact',
      name: 'Powerstone artifact test',
      type_line: 'Artifact',
    }
    seat.handCards.push(artifact)
    expect(castSpell([seat], state, seat.id, artifact.id, {
      speed: 'sorcery',
      permanentType: 'artifact',
      manaCost: { generic: 1 },
      instructions: [],
    }).ok).toBe(true)
  })

  it('offers both entry modes and resolves the selected draw or creature debuff', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const stone = makeArtifact(profiles.get('The Mightstone and Weakstone')!)
    stone.id = 'weakstone-draw-mode'
    const entryEvent = { type: 'permanent-entered', cardId: stone.id, seatId: seat.id }
    seat.battlefieldCards.push(stone, {
      id: 'draw-mode-target',
      name: 'Available target',
      type_line: 'Creature',
      power: 3,
      toughness: 3,
    })
    seat.mainDeck.push({ id: 'draw-one', name: 'Draw one' }, { id: 'draw-two', name: 'Draw two' })

    const entryTriggers = getBattlefieldTriggeredAbilities([seat], [entryEvent], state)
    expect(queueTriggeredAbilities([seat], state, [entryEvent], entryTriggers)).toBe(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual(['draw-two', 'shrink-creature'])
    expect(resolvePendingKeywordChoice(
      [seat],
      state,
      seat.id,
      { value: 'draw-two' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.handCards.map((card) => card.name)).toEqual(['Draw two', 'Draw one'])

    const targetSeat = createSeat()
    targetSeat.id = 2
    const targetState = createState()
    const targetStone = makeArtifact(profiles.get('The Mightstone and Weakstone')!)
    targetStone.id = 'weakstone-shrink-mode'
    const creature = {
      id: 'target-creature',
      name: 'Target creature',
      type_line: 'Creature',
      power: 6,
      toughness: 6,
    }
    targetSeat.battlefieldCards.push(targetStone)
    seat.battlefieldCards.push(creature)
    const targetEvent = {
      type: 'permanent-entered',
      cardId: targetStone.id,
      seatId: targetSeat.id,
    }
    const targetTriggers = getBattlefieldTriggeredAbilities(
      [seat, targetSeat],
      [targetEvent],
      targetState,
    )
    expect(queueTriggeredAbilities([seat, targetSeat], targetState, [targetEvent], targetTriggers)).toBe(1)
    expect(resolveTopOfStack([seat, targetSeat], targetState, getBattlefieldTriggeredAbilities)
      .pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice(
      [seat, targetSeat],
      targetState,
      targetSeat.id,
      { value: 'shrink-creature' },
      getBattlefieldTriggeredAbilities,
    )).toMatchObject({ ok: true })
    // The target is chosen after the mode.
    expect(targetState.pendingKeywordChoice?.decision?.options)
      .toEqual(expect.arrayContaining([expect.objectContaining({ value: creature.id })]))
    expect(resolvePendingKeywordChoice(
      [seat, targetSeat],
      targetState,
      targetSeat.id,
      { value: creature.id },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(targetState.stack).toHaveLength(0)
    expect(targetState.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: creature.id,
      duration: 'untilEndOfTurn',
      operation: { type: 'modifyPowerToughness', power: -5, toughness: -5 },
    }))
  })

  it('only offers the draw mode when no creature can be targeted', async () => {
    const { profiles } = await readProfiles()
    const seat = createSeat()
    const state = createState()
    const stone = makeArtifact(profiles.get('The Mightstone and Weakstone')!)
    stone.id = 'weakstone-no-creature'
    seat.battlefieldCards.push(stone)
    seat.mainDeck.push({ id: 'draw-one', name: 'Draw one' }, { id: 'draw-two', name: 'Draw two' })

    const entryEvent = { type: 'permanent-entered', cardId: stone.id, seatId: seat.id }
    const entryTriggers = getBattlefieldTriggeredAbilities([seat], [entryEvent], state)
    expect(queueTriggeredAbilities([seat], state, [entryEvent], entryTriggers)).toBe(1)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    // Only the draw mode is available, so it is chosen without a prompt.
    expect(state.stack).toHaveLength(0)
    expect(seat.handCards).toHaveLength(2)
  })

  it('recognizes tapped-entry and artifact mana spells without inventing unsupported behavior', async () => {
    const { profiles } = await readProfiles()
    const diamondDefinition = getCardSpellDefinition(profiles.get('Sky Diamond')!)
    expect(diamondDefinition?.entersTapped).toBe(true)
    expect(getCardSpellDefinition(profiles.get('Sol Ring')!)?.manaCost).toEqual({ generic: 1 })

    const seat = createSeat()
    const state = createState()
    seat.manaCounters.colorless = 3
    const diamond = {
      ...profiles.get('Sky Diamond')!,
      id: 'cast-sky-diamond',
      ownerSeatId: seat.id,
    }
    seat.handCards.push(diamond)
    expect(castSpell([seat], state, seat.id, diamond.id, diamondDefinition).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.id === diamond.id)?.rotation).toBe(90)

    const ring = {
      ...profiles.get('Sol Ring')!,
      id: 'cast-sol-ring',
      ownerSeatId: seat.id,
    }
    seat.handCards.push(ring)
    expect(castSpell(
      [seat],
      state,
      seat.id,
      ring.id,
      getCardSpellDefinition(ring),
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.id === ring.id)).toBeDefined()

    expect(getCardSpellDefinition({
      id: 'near-miss',
      name: 'Near miss',
      type_line: 'Artifact',
      mana_cost: '{2}',
      oracle_text: '{T}: Add one mana of any color. Draw a card.',
      keywords: [],
    })).toMatchObject({ speed: 'sorcery', permanentType: 'artifact', instructions: [] })
  })
})
