import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy, manaOf } from './support/compiled'
import { getCardActivatedAbilityDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import {
  activateLandAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'

const cohortNames = [
  'Luck Bobblehead', 'Nyx Lotus', 'Pentad Prism', 'Perception Bobblehead',
  'Planar Atlas', 'Powerstone Shard', 'Prismatic Geoscope', 'Radiant Lotus',
  'Red Mana Battery', 'Rotating Fireplace', 'Séance Board',
  'Shrine of Boundless Growth', 'Solar Array', 'Stonespeaker Crystal',
  'Strength Bobblehead', 'The Eternity Elevator', 'Ventifact Bottle',
  'Vexing Puzzlebox', 'Vulshok Factory', 'White Lotus Tile',
  'White Mana Battery', "Wickersmith's Tools",
]

function createSeat(): any {
  return {
    id: 1,
    resumeToken: 'seat-one',
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [] as Array<Record<string, any>>,
    graveyardCards: [],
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

function createArtifact(name: string, oracleText: string, overrides = {}): any {
  const card = {
    id: name.toLocaleLowerCase('en').replaceAll(/[^a-z0-9]+/g, '-'),
    name,
    ownerSeatId: 1,
    type_line: 'Artifact',
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordValues: {},
    keywordCosts: {},
    produced_mana: [],
    oracle_text: oracleText,
    card_faces: [],
    rotation: 0,
    ...overrides,
  }
  return { ...card, ...getCardActivatedAbilityDefinition(card) }
}

function activate(seat, state, source, manaColor?: string, manaColors?: string[]) {
  return activateLandAbility(
    [seat],
    state,
    1,
    source.id,
    0,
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
    manaColor,
    manaColors,
  )
}

function createLand(id: string, typeLine: string): any {
  return {
    id,
    name: id,
    ownerSeatId: 1,
    type_line: typeLine,
    mana_cost: '',
    colors: [],
    keywords: [],
    rotation: 0,
  }
}

describe('scaled-mana artifact follow-up cohort', () => {
  it('audits every local Commander-legal Oracle profile for all 22 names', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = database.exec(`
      SELECT id, name, oracle_text, card_faces, legalities, type_line, mana_cost, keywords
      FROM cards WHERE name IN (${escapedNames})
    `)
    const legalProfiles = new Map<string, Set<string>>()
    const legalPrintings = new Map<string, number>()
    try {
      for (const [id, name, oracleText, cardFaces, legalities, typeLine, manaCost, keywords] of result[0]?.values ?? []) {
        if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
        const faces = JSON.parse(String(cardFaces || '[]'))
        const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
          face.oracle_text ?? '').join(' // '))
        legalProfiles.set(String(name), legalProfiles.get(String(name)) ?? new Set())
        legalProfiles.get(String(name))?.add(profile)
        legalPrintings.set(String(name), (legalPrintings.get(String(name)) ?? 0) + 1)
        const card = {
          id: String(id),
          name: String(name),
          oracle_text: profile,
          type_line: String(typeLine ?? ''),
          mana_cost: String(manaCost ?? ''),
          keywords: JSON.parse(String(keywords ?? '[]')),
        }
        expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.length)
          .toBeGreaterThan(0)
        if (name === 'Pentad Prism') {
          expect(getCardSpellDefinition(card)?.sunburst).toBe(true)
        }
      }
    } finally {
      database.close()
    }
    expect([...legalProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(legalPrintings.get(name)).toBeGreaterThan(0)
      expect(legalProfiles.get(name)).toHaveProperty('size', 1)
    }
  })

  it('compiles each supported scaled output, rejects unsupported cost/output text, and preserves costs', () => {
    const cases = [
      ['Luck Bobblehead', '{T}: Add one mana of any color.', 'color'],
      ['Nyx Lotus', '{T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color. (Your devotion to a color is the number of mana symbols of that color in the mana costs of permanents you control.)', 'devotion'],
      ['Pentad Prism', 'Remove a charge counter from this artifact: Add one mana of any color.', 'color'],
      ['Planar Atlas', '{T}: Add {C}.', 1],
      ['Powerstone Shard', '{T}: Add {C} for each artifact you control named Powerstone Shard.', 'controlledNamedCardCount'],
      ['Prismatic Geoscope', 'Domain — {T}: Add X mana in any combination of colors, where X is the number of basic land types among lands you control.', 'colorBundle'],
      ['Radiant Lotus', '{T}, Sacrifice one or more artifacts: Choose a color. Target player adds three mana of the chosen color for each artifact sacrificed this way. (Activate only as an instant.)', 'radiantLotusAbility'],
      ['Red Mana Battery', '{T}, Remove any number of charge counters from this artifact: Add {R}, then add an additional {R} for each charge counter removed this way.', 'removedCounterCountPlusOne'],
      ['Rotating Fireplace', '{T}: Add an amount of {C} equal to the number of time counters on this artifact.', 'sourceCounterCount'],
      ['Séance Board', '{T}: Add X mana of any one color, where X is the number of soul counters on this artifact. Spend this mana only to cast instant, sorcery, Demon, and Spirit spells.', 'sourceCounterCount'],
      ['Shrine of Boundless Growth', '{T}, Sacrifice this artifact: Add {C} for each charge counter on this artifact.', 'sourceCounterCount'],
      ['Stonespeaker Crystal', '{T}: Add {C}{C}.', 2],
      ['The Eternity Elevator', '20+ | {T}: Add X mana of any one color, where X is the number of charge counters on The Eternity Elevator.', 'sourceCounterCount'],
      ['Ventifact Bottle', '{X}{1}, {T}: Put X charge counters on this artifact. Activate only as a sorcery.', 'chargeCounterAbility'],
      ['Strength Bobblehead', '{3}, {T}: Put X +1/+1 counters on target creature, where X is the number of Bobbleheads you control. Activate only as a sorcery.', 'bobbleheadAbility'],
      ["Wickersmith's Tools", "{5}, {T}, Sacrifice this artifact: Create X tapped 2/2 colorless Scarecrow artifact creature tokens, where X is the number of charge counters on Wickersmith's Tools. Activate only as a sorcery.", 'scarecrowTokens'],
      ['Vulshok Factory', '{T}: Add {R}. Put a charge counter on this artifact.', 1],
      ['White Lotus Tile', '{T}: Add X mana of any one color, where X is the greatest number of creatures you control that have a creature type in common.', 'largestSharedCreatureTypeCount'],
      ['White Mana Battery', '{T}, Remove any number of charge counters from this artifact: Add {W}, then add an additional {W} for each charge counter removed this way.', 'removedCounterCountPlusOne'],
    ] as const
    for (const [name, text, scale] of cases) {
      const ability = getCardActivatedAbilityDefinition(createArtifact(name, text))
        ?.activatedAbilities?.[0]
      if (scale === 'color') {
        expect(ability?.manaChoice).toBe('color')
      } else if (scale === 'colorBundle') {
        expect(ability?.manaChoice).toBe('colorBundle')
        expect(manaOf(ability?.instructions?.[0])?.amount).toMatchObject({ kind: 'domain' })
      } else if (scale === 'chargeCounterAbility') {
        expect(ability).toMatchObject({
          manaCostX: true,
          sorcerySpeed: true,
          instructions: [{ type: 'effectProgram', program: [{ op: 'addCounters', objects: { source: true }, counterType: 'charge',
            amount: { stackX: { max: 999 } } }] }],
        })
      } else if (scale === 'bobbleheadAbility') {
        expect(ability).toMatchObject({
          targetFilter: 'creature',
          instructions: [legacy({
            type: 'addCounter',
            amount: { kind: 'controlledArtifactSubtypeCount', subtype: 'Bobblehead' },
          })],
        })
      } else if (scale === 'radiantLotusAbility') {
        expect(ability).toMatchObject({
          targetKind: 'player',
          manaChoice: 'color',
          additionalPermanentCost: { action: 'sacrifice', filter: 'artifact', count: 'x' },
          minimumX: 1,
          allowSourceAdditionalCost: true,
        })
      } else if (scale === 'scarecrowTokens') {
        expect(ability).toMatchObject({
          manaCost: { generic: 5 },
          sacrificeSource: true,
          sorcerySpeed: true,
          instructions: [legacy({ type: 'createTokens', tokenName: 'Scarecrow', count: 'sourceChargeCounters', tapped: true })],
        })
      } else {
        expect(manaOf(ability?.instructions?.[0])?.amount).toMatchObject(
          (typeof scale === 'number' ? scale : { kind: scale }) as any,
        )
      }
    }
    for (const [name, text] of [
      ['Unsupported Artifact', '{T}: Add {R}{G} and {U}.'],
      ['Unsupported Cost', '{T}, Discard a card: Add {G}.'],
    ]) {
      expect(getCardActivatedAbilityDefinition(createArtifact(name, text))).toBeNull()
    }
  })

  it('casts Pentad Prism with its locally identified Sunburst profile', () => {
    const seat = createSeat()
    const state = createTurnState()
    const prism = {
      ...createArtifact(
        'Pentad Prism',
        'Sunburst (This artifact enters with a charge counter on it for each color of mana spent to cast it.)\nRemove a charge counter from this artifact: Add one mana of any color.',
        { id: '177dd028-e612-49bd-9ff3-1ad2a5bba8e5' },
      ),
      mana_cost: '{2}',
      keywords: ['Sunburst'],
    }
    seat.handCards.push(prism)
    seat.manaCounters.white = 1
    seat.manaCounters.blue = 1
    const spell = getCardSpellDefinition(prism)
    expect(spell).toMatchObject({ permanentType: 'artifact', sunburst: true })
    expect(castSpell([seat], state, 1, prism.id, spell).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards[0]?.chargeCounters).toBe(2)
  })

  it('resolves chosen-color devotion, Powerstone count, and domain color bundles with near-miss checks', () => {
    const seat = createSeat()
    const state = createTurnState()
    const nyxLotus = createArtifact(
      'Nyx Lotus',
      '{T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color.',
    )
    seat.battlefieldCards.push(
      nyxLotus,
      createArtifact('White Permanent One', '', { mana_cost: '{W}{W}', type_line: 'Enchantment' }),
      createArtifact('White Permanent Two', '', { mana_cost: '{W}', type_line: 'Creature — Human', power: '1', toughness: '1' }),
    )
    expect(activate(seat, state, nyxLotus, 'white').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.white).toBe(3)

    const shardSeat = createSeat()
    const shardState = createTurnState()
    const shards = [1, 2, 3].map((index) => createArtifact(
      'Powerstone Shard',
      '{T}: Add {C} for each artifact you control named Powerstone Shard.',
      { id: `shard-${index}` },
    ))
    shardSeat.battlefieldCards.push(...shards)
    expect(activate(shardSeat, shardState, shards[0]).ok).toBe(true)
    expect(shardState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(shardSeat.manaCounters.colorless).toBe(3)

    const domainSeat = createSeat()
    const domainState = createTurnState()
    const geoscope = createArtifact(
      'Prismatic Geoscope',
      'Domain — {T}: Add X mana in any combination of colors, where X is the number of basic land types among lands you control.',
    )
    domainSeat.battlefieldCards.push(
      geoscope,
      ...['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].map((type) =>
        createLand(`basic-${type}`, `Basic Land — ${type}`)),
    )
    expect(activate(domainSeat, domainState, geoscope, undefined, [
      'white', 'blue', 'black', 'red', 'green',
    ]).ok).toBe(true)
    expect(domainState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(domainSeat.manaCounters).toMatchObject({
      white: 1, blue: 1, black: 1, red: 1, green: 1,
    })

    const nearMissSeat = createSeat()
    const nearMissState = createTurnState()
    const nearMissGeoscope = createArtifact(
      'Prismatic Geoscope',
      'Domain — {T}: Add X mana in any combination of colors, where X is the number of basic land types among lands you control.',
    )
    nearMissSeat.battlefieldCards.push(
      nearMissGeoscope,
      createLand('plains', 'Basic Land — Plains'),
    )
    expect(activate(nearMissSeat, nearMissState, nearMissGeoscope, undefined, []).ok).toBe(false)
    expect(nearMissGeoscope.rotation).toBe(0)
    expect(nearMissState.stack).toHaveLength(0)
  })

  it('uses live time, soul, and shared-creature-type counts and rejects an invalid mana choice', () => {
    const seat = createSeat()
    const state = createTurnState()
    const fireplace = createArtifact(
      'Rotating Fireplace',
      '{T}: Add an amount of {C} equal to the number of time counters on this artifact.',
      { timeCounters: 2 },
    )
    seat.battlefieldCards.push(fireplace)
    fireplace.timeCounters = 4
    expect(activate(seat, state, fireplace).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.colorless).toBe(4)

    const board = createArtifact(
      'Séance Board',
      '{T}: Add X mana of any one color, where X is the number of soul counters on this artifact. Spend this mana only to cast instant, sorcery, Demon, and Spirit spells.',
      { soulCounters: 2 },
    )
    seat.battlefieldCards.push(board)
    expect(activate(seat, state, board, 'purple').ok).toBe(false)
    expect(activate(seat, state, board, 'blue').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(0)
    expect(seat.restrictedManaCounters['instant-sorcery-demon-spirit'].blue).toBe(2)

    const allowedSpell = {
      id: 'seance-allowed-instant',
      name: 'Seance Allowed Instant',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      oracle_text: 'Draw a card.',
      colors: ['U'],
      keywords: [],
      card_faces: [],
    }
    seat.handCards.push(allowedSpell)
    expect(castSpell(
      [seat],
      state,
      1,
      allowedSpell.id,
      getCardSpellDefinition(allowedSpell)!,
    ).ok).toBe(true)
    expect(seat.restrictedManaCounters['instant-sorcery-demon-spirit'].blue).toBe(1)

    const disallowedSpell = {
      ...allowedSpell,
      id: 'seance-disallowed-artifact',
      name: 'Seance Disallowed Artifact',
      type_line: 'Artifact',
      oracle_text: '',
    }
    seat.handCards.push(disallowedSpell)
    expect(castSpell(
      [seat],
      state,
      1,
      disallowedSpell.id,
      getCardSpellDefinition(disallowedSpell)!,
    ).ok).toBe(false)
    expect(seat.restrictedManaCounters['instant-sorcery-demon-spirit'].blue).toBe(1)

    const lotusTile = createArtifact(
      'White Lotus Tile',
      '{T}: Add X mana of any one color, where X is the greatest number of creatures you control that have a creature type in common.',
    )
    seat.battlefieldCards.push(
      lotusTile,
      ...['Elf', 'Elf', 'Elf', 'Goblin'].map((subtype, index) => ({
        ...createArtifact(`creature-${index}`, '', {
          type_line: `Creature — ${subtype}`,
          power: '2',
          toughness: '2',
        }),
        id: `creature-${index}`,
      })),
    )
    expect(activate(seat, state, lotusTile, 'green').ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.manaCounters.green).toBe(3)
  })

  it('casts an eligible Perception Bobblehead spell for free and bottoms the other inspected cards', () => {
    const seat = createSeat()
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    const bobblehead = createArtifact(
      'Perception Bobblehead',
      '{3}, {T}: Look at the top X cards of your library, where X is the number of Bobbleheads you control. You may cast a spell with mana value 3 or less from among them without paying its mana cost. Put the rest on the bottom of your library in a random order.',
      { type_line: 'Artifact — Bobblehead' },
    )
    const filler = { id: 'perception-filler', name: 'Filler', type_line: 'Sorcery', cmc: 4 }
    const eligibleSpell = {
      id: 'perception-eligible',
      name: 'Eligible Instant',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      oracle_text: 'Draw a card.',
      colors: ['U'],
      keywords: [],
      card_faces: [],
    }
    const otherInspectedSpell = {
      ...eligibleSpell,
      id: 'perception-other',
      name: 'Other Instant',
    }
    const otherBobblehead = {
      id: 'perception-second-bobblehead',
      name: 'Other Bobblehead',
      type_line: 'Artifact — Bobblehead',
      rotation: 0,
    }
    seat.battlefieldCards.push(bobblehead)
    seat.battlefieldCards.push(otherBobblehead)
    seat.mainDeck.push(filler, eligibleSpell, otherInspectedSpell)

    expect(activate(seat, state, bobblehead).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options?.map((card) => card.id))
      .toEqual(['perception-other', 'perception-eligible'])

    const cast = castSpell(
      [seat],
      state,
      1,
      eligibleSpell.id,
      getCardSpellDefinition(eligibleSpell)!,
      {},
      [],
      { sourceZone: 'effect' },
    )
    expect(cast.ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['perception-other', 'perception-filler'])
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack.at(-1)?.cardSnapshot.id).toBe(eligibleSpell.id)
    // The ability finished (the rest went to the bottom) before the spell.
    expect(state.stack).toHaveLength(1)
  })

  it('puts Perception Bobblehead inspected cards on the bottom when casting is declined', () => {
    const seat = createSeat()
    const state = createTurnState()
    seat.manaCounters.colorless = 3
    const bobblehead = createArtifact(
      'Perception Bobblehead',
      '{3}, {T}: Look at the top X cards of your library, where X is the number of Bobbleheads you control. You may cast a spell with mana value 3 or less from among them without paying its mana cost. Put the rest on the bottom of your library in a random order.',
      { type_line: 'Artifact — Bobblehead' },
    )
    const nextCard = { id: 'perception-next', name: 'Next', type_line: 'Sorcery', cmc: 5 }
    const inspectedSpell = {
      id: 'perception-declined',
      name: 'Declined Instant',
      type_line: 'Instant',
      mana_cost: '{U}',
      cmc: 1,
      oracle_text: 'Draw a card.',
      colors: ['U'],
      keywords: [],
      card_faces: [],
    }
    seat.battlefieldCards.push(bobblehead)
    seat.mainDeck.push(nextCard, inspectedSpell)

    expect(activate(seat, state, bobblehead).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(resolvePendingKeywordChoice([seat], state, 1, { value: 'decline' }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['perception-declined', 'perception-next'])
    expect(state.stack).toHaveLength(0)
  })

  it('enforces The Eternity Elevator threshold and permits the color choice at 20 counters', () => {
    const seat = createSeat()
    const state = createTurnState()
    const elevator = createArtifact(
      'The Eternity Elevator',
      '{T}: Add {C}{C}{C}.\nStation (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery.)\n20+ | {T}: Add X mana of any one color, where X is the number of charge counters on The Eternity Elevator.',
      { chargeCounters: 19 },
    )
    seat.battlefieldCards.push(elevator)
    expect(activateLandAbility(
      [seat], state, 1, elevator.id, 1, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue',
    ).ok).toBe(false)
    expect(elevator.rotation).toBe(0)
    elevator.chargeCounters = 20
    expect(activateLandAbility(
      [seat], state, 1, elevator.id, 1, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'blue',
    ).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(20)
  })

  it('pays optional counter removal and source-sacrifice mana costs correctly', () => {
    const seat = createSeat()
    const state = createTurnState()
    const battery = createArtifact(
      'Red Mana Battery',
      '{T}, Remove any number of charge counters from this artifact: Add {R}, then add an additional {R} for each charge counter removed this way.',
      { chargeCounters: 3 },
    )
    seat.battlefieldCards.push(battery)
    expect(activate(seat, state, battery, undefined, undefined)).toMatchObject({
      ok: false,
    })
    const activation = activateLandAbility(
      [seat], state, 1, battery.id, 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined,
    )
    expect(activation.ok).toBe(false)
    const withX = activateLandAbility(
      [seat], state, 1, battery.id, 0, undefined, 2, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined,
    )
    expect(withX.ok).toBe(true)
    expect(battery.chargeCounters).toBe(1)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(3)

    const shrineSeat = createSeat()
    const shrineState = createTurnState()
    const shrine = createArtifact(
      'Shrine of Boundless Growth',
      '{T}, Sacrifice this artifact: Add {C} for each charge counter on this artifact.',
      { chargeCounters: 4 },
    )
    shrineSeat.battlefieldCards.push(shrine)
    expect(activate(shrineSeat, shrineState, shrine)).toMatchObject({ ok: true })
    expect(shrineSeat.battlefieldCards).toHaveLength(0)
    expect(shrineState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(shrineSeat.manaCounters.colorless).toBe(4)

    const prismSeat = createSeat()
    const prismState = createTurnState()
    const prism = createArtifact(
      'Pentad Prism',
      'Sunburst (This artifact enters with a charge counter on it for each color of mana spent to cast it.)\nRemove a charge counter from this artifact: Add one mana of any color.',
      { chargeCounters: 1 },
    )
    prismSeat.battlefieldCards.push(prism)
    expect(activate(prismSeat, prismState, prism, 'blue').ok).toBe(true)
    expect(prism.chargeCounters ?? 0).toBe(0)
    expect(prismState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(prismSeat.manaCounters.blue).toBe(1)
  })

  it('handles the bottle X-counter cost and Bobblehead target scaling', () => {
    const bottleSeat = createSeat()
    const bottleState = createTurnState()
    const bottle = createArtifact(
      'Ventifact Bottle',
      '{X}{1}, {T}: Put X charge counters on this artifact. Activate only as a sorcery.',
    )
    bottleSeat.manaCounters.colorless = 4
    bottleSeat.battlefieldCards.push(bottle)
    expect(activateLandAbility(
      [bottleSeat], bottleState, 1, bottle.id, 0, undefined, 2,
    ).ok).toBe(true)
    expect(resolveTopOfStack([bottleSeat], bottleState).ok).toBe(true)
    expect(bottle.chargeCounters).toBe(2)

    const strengthSeat = createSeat()
    const strengthState = createTurnState()
    const strength = createArtifact(
      'Strength Bobblehead',
      '{T}: Add one mana of any color.\n{3}, {T}: Put X +1/+1 counters on target creature, where X is the number of Bobbleheads you control. Activate only as a sorcery.',
      { id: 'strength', type_line: 'Artifact — Bobblehead' },
    )
    const extraBobblehead = createArtifact(
      'Perception Bobblehead',
      '',
      { id: 'another-bobblehead', type_line: 'Artifact — Bobblehead' },
    )
    const target = createArtifact(
      'Target Creature',
      '',
      { id: 'target', type_line: 'Creature — Human', power: '2', toughness: '2' },
    )
    strengthSeat.manaCounters.colorless = 3
    strengthSeat.battlefieldCards.push(strength, extraBobblehead, target)
    expect(activateLandAbility(
      [strengthSeat], strengthState, 1, strength.id, 1, target.id,
    ).ok).toBe(true)
    expect(resolveTopOfStack([strengthSeat], strengthState).ok).toBe(true)
    expect(target.plusOneCounters).toBe(2)

    const manaSeat = createSeat()
    const manaState = createTurnState()
    const manaBobblehead = createArtifact(
      'Strength Bobblehead',
      '{T}: Add one mana of any color.\n{3}, {T}: Put X +1/+1 counters on target creature, where X is the number of Bobbleheads you control. Activate only as a sorcery.',
    )
    manaSeat.battlefieldCards.push(manaBobblehead)
    expect(activate(manaSeat, manaState, manaBobblehead, 'green').ok).toBe(true)
    expect(manaState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(manaSeat.manaCounters.green).toBe(1)
  })

  it('sacrifices the chosen artifacts and gives the chosen mana to the targeted player', () => {
    const seat = createSeat()
    const opponent = { ...createSeat(), id: 2, resumeToken: 'seat-two' }
    const state = createTurnState()
    const lotus = createArtifact(
      'Radiant Lotus',
      '{T}, Sacrifice one or more artifacts: Choose a color. Target player adds three mana of the chosen color for each artifact sacrificed this way. (Activate only as an instant.)',
      { id: 'radiant-lotus' },
    )
    const otherArtifact = createArtifact('Other Artifact', '', { id: 'other-artifact' })
    seat.battlefieldCards.push(lotus, otherArtifact)
    expect(activateLandAbility(
      [seat, opponent], state, 1, lotus.id, 0, undefined, 0, 2,
      undefined, undefined, undefined, undefined, undefined, [],
      undefined, undefined, 'red',
    ).ok).toBe(false)
    expect(lotus.rotation).toBe(0)
    expect(activateLandAbility(
      [seat, opponent],
      state,
      1,
      lotus.id,
      0,
      undefined,
      2,
      2,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [lotus.id, otherArtifact.id],
      undefined,
      undefined,
      'red',
    ).ok).toBe(true)
    expect(seat.battlefieldCards).toHaveLength(0)
    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(opponent.manaCounters.red).toBe(6)
  })

  it('uses last-known charge counters to create tapped Scarecrow tokens after sacrifice', () => {
    const seat = createSeat()
    const state = createTurnState()
    const tools = createArtifact(
      "Wickersmith's Tools",
      "{T}: Add one mana of any color.\n{5}, {T}, Sacrifice this artifact: Create X tapped 2/2 colorless Scarecrow artifact creature tokens, where X is the number of charge counters on Wickersmith's Tools. Activate only as a sorcery.",
      {
        id: 'wickersmith-tools',
        chargeCounters: 2,
        tokens: [{
          name: 'Scarecrow',
          type_line: 'Token Artifact Creature — Scarecrow',
          scryfall_uri: 'catalog:scarecrow',
          power: '2',
          toughness: '2',
          colors: [],
          keywords: [],
        }],
      },
    )
    seat.manaCounters.colorless = 5
    seat.battlefieldCards.push(tools)
    expect(activateLandAbility([seat], state, 1, tools.id, 1).ok).toBe(true)
    expect(seat.battlefieldCards).toHaveLength(0)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    const tokens = seat.battlefieldCards.filter((card) => card.name === 'Scarecrow')
    expect(tokens).toHaveLength(2)
    expect(tokens.every((token) => token.rotation === 90)).toBe(true)
  })
})
