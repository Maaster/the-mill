import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { optionalGainLifeProgram } from '../server/engine/common-programs.mjs'
import { compiled, legacy, entryChoice, animated, manaOf } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
} from '../server/rules-characteristics.mjs'
import {
  activateLandAbility,
  castSpell,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'

const cohortNames = [
  'Paradise Plume', 'Patchwork Banner', 'Phyrexian Atlas', 'Pillar of Origins',
  "Progenitor's Icon", 'Prophetic Prism', "Pyromancer's Goggles", 'Skyclave Relic',
  'Sol Grail', 'Star Compass', 'Tablet of Discovery', 'Tangleroot', 'Team Transmitter',
  'The Mind Stone', 'Thran Turbine', 'Throne of Eldraine', 'Timeless Lotus',
  'Tome of the Guildpact', 'Veinfire Borderpost', 'Weatherseed Totem', 'Wildfield Borderpost',
]

type RulesCard = Record<string, any>

function createSeat(id = 1): any {
  return {
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [] as RulesCard[],
    handCards: [] as RulesCard[],
    battlefieldCards: [] as RulesCard[],
    graveyardCards: [] as RulesCard[],
    exileCards: [] as RulesCard[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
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
    stack: [] as RulesCard[],
    continuousEffects: [] as RulesCard[],
    replacementEffects: [] as RulesCard[],
  }
}

async function readProfiles() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, cmc, oracle_text, colors, keywords,
      keyword_values, keyword_costs, produced_mana, card_faces, legalities
    FROM cards WHERE name IN (${escapedNames})
  `)
  const profiles = new Map<string, RulesCard>()
  const oracleProfiles = new Map<string, Set<string>>()
  const printings = new Map<string, number>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, cmc, oracleText, colors, keywords,
        keywordValues, keywordCosts, producedMana, cardFaces, legalities] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      const cardName = String(name)
      oracleProfiles.set(cardName, oracleProfiles.get(cardName) ?? new Set())
      oracleProfiles.get(cardName)?.add(profile)
      printings.set(cardName, (printings.get(cardName) ?? 0) + 1)
      profiles.set(cardName, profiles.get(cardName) ?? {
        id,
        name: cardName,
        type_line: typeLine,
        mana_cost: manaCost,
        cmc,
        oracle_text: oracleText || profile,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        produced_mana: JSON.parse(String(producedMana || '[]')),
        card_faces: faces,
      })
    }
  } finally {
    database.close()
  }
  return { profiles, oracleProfiles, printings }
}

function activate(seat: ReturnType<typeof createSeat>, state: ReturnType<typeof createState>,
  card: RulesCard, abilityIndex: number, chosenManaColor?: string) {
  return activateLandAbility(
    [seat], state, seat.id, card.id, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, chosenManaColor,
  )
}

describe('residual artifact triggered timing issue 59', () => {
  it('audits each Commander-legal local Oracle profile and compiles its artifact spell', async () => {
    const { profiles, oracleProfiles, printings } = await readProfiles()
    expect([...oracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(printings.get(name), `${name} has a Commander-legal printing`).toBeGreaterThan(0)
      expect(oracleProfiles.get(name), `${name} has one local Oracle profile`).toHaveProperty('size', 1)
      expect(getCardSpellDefinition(profiles.get(name)!), `${name} has a spell definition`).not.toBeNull()
    }
  })

  it('compiles the printed entry choices, tapped entries, kicker, and Borderpost alternative costs', async () => {
    const { profiles } = await readProfiles()
    for (const name of ['Paradise Plume', 'Sol Grail', 'Throne of Eldraine']) {
      expect(getCardSpellDefinition(profiles.get(name)!)?.instructions, name)
        .toContainEqual(entryChoice('chosenManaColor'))
    }
    for (const name of ['Patchwork Banner', 'Pillar of Origins', "Progenitor's Icon"]) {
      expect(getCardSpellDefinition(profiles.get(name)!)?.instructions, name)
        .toContainEqual(entryChoice('chosenCreatureType'))
    }
    for (const name of ['Timeless Lotus', 'Veinfire Borderpost', 'Wildfield Borderpost']) {
      expect(getCardSpellDefinition(profiles.get(name)!)?.entersTapped, name).toBe(true)
    }
    expect(getCardSpellDefinition(profiles.get('Skyclave Relic')!)?.kickerCost)
      .toEqual({ generic: 3 })
    for (const name of ['Veinfire Borderpost', 'Wildfield Borderpost']) {
      const definition = getCardSpellDefinition(profiles.get(name)!)
      expect(definition?.borderpostAlternateCost, name).toEqual({ generic: 1 })
      expect(definition?.borderpostReturnBasicLand, name).toBe(true)
    }
  })

  it('detects entry, cast, and tap triggers with their correct event filters', async () => {
    const { profiles } = await readProfiles()
    const cases = [
      {
        name: 'Paradise Plume',
        card: { chosenManaColor: 'green' },
        event: { type: 'spell-cast', cardId: 'spell', seatId: 1, spellColors: ['G'] },
        instructions: [optionalGainLifeProgram(1)],
      },
      {
        name: 'Phyrexian Atlas',
        event: { type: 'permanent-became-tapped', cardId: 'atlas', seatId: 1 },
        instructions: [{ type: 'effectProgram', program: [{ op: 'loseLife', players: { set: 'opponents', where: { poisonCounters: { gte: 3 } } }, amount: 1, error: 'An opponent cannot lose that much life.' }] }],
      },
      {
        name: 'Prophetic Prism',
        event: { type: 'permanent-entered', cardId: 'prism', seatId: 1 },
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
      },
      {
        name: 'Tablet of Discovery',
        event: { type: 'permanent-entered', cardId: 'tablet', seatId: 1 },
        instructions: [{ type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] }],
      },
      {
        name: 'Tangleroot',
        event: { type: 'spell-cast', cardId: 'creature', seatId: 1, spellType: 'Creature' },
        instructions: [compiled({ type: 'addMana', seatId: 'eventSeat', color: 'green', amount: 1 })],
      },
      {
        name: 'Team Transmitter',
        event: {
          type: 'permanent-entered', cardId: 'hero', seatId: 1,
          typeLine: 'Creature — Human Hero',
        },
        instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })],
      },
      {
        name: 'Tome of the Guildpact',
        event: { type: 'spell-cast', cardId: 'spell', seatId: 1, spellColors: ['W', 'U'] },
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
      },
    ] as const

    for (const { name, card: cardChanges = {}, event, instructions } of cases as readonly any[]) {
      const seat: any = createSeat()
      const state = createState()
      const source = {
        ...profiles.get(name)!,
        ownerSeatId: seat.id,
        ...('chosenManaColor' in cardChanges ? cardChanges : {}),
      }
      source.id = name === 'Phyrexian Atlas' ? 'atlas'
        : name === 'Prophetic Prism' ? 'prism'
          : name === 'Tablet of Discovery' ? 'tablet'
            : 'source'
      seat.battlefieldCards.push(source)
      const abilities = flatBattlefieldTriggers([seat], [event], state)
      expect(abilities, name).toContainEqual(expect.objectContaining({ instructions }))
    }
  })

  it('copies only a red instant or sorcery after Pyromancer’s Goggles mana is spent', async () => {
    const { profiles } = await readProfiles()
    const gogglesProfile = profiles.get("Pyromancer's Goggles")!
    const definition = getCardActivatedAbilityDefinition(gogglesProfile)
    const abilityIndex = definition?.activatedAbilities?.findIndex(
      (ability: RulesCard) => ability.manaAbility === true,
    ) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(definition?.activatedAbilities[abilityIndex].instructions)
      .toContainEqual(legacy({
        type: 'addMana',
        spendEffect: { type: 'copyRedInstantSorcery' },
      }))

    const seat: any = createSeat()
    const state = createState()
    const goggles = { ...gogglesProfile, ...definition, ownerSeatId: seat.id, rotation: 0 }
    seat.battlefieldCards.push(goggles)
    expect(activate(seat, state, goggles, abilityIndex).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)

    const redSpell = {
      id: 'red-instant',
      name: 'Red Instant',
      type_line: 'Instant',
      mana_cost: '{R}',
      colors: ['R'],
      ownerSeatId: seat.id,
    }
    seat.handCards.push(redSpell)
    seat.manaCounters.red = 1
    const cast = castSpell([seat], state, seat.id, redSpell.id, {
      speed: 'instant',
      manaCost: { red: 1 },
      instructions: [{ type: 'effectProgram', program: [] }],
    })
    expect(cast.ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(state.stack.at(-1)?.kind).toBe('triggeredAbility')
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(state.stack.at(-1)?.spellCopy).toBe(true)
  })

  it('creates two tapped, usable Skyclave Relic copies only after paying Kicker', async () => {
    const { profiles } = await readProfiles()
    const profile = profiles.get('Skyclave Relic')!
    const seat: any = createSeat()
    const state = createState()
    const relic: any = { ...profile, ownerSeatId: seat.id }
    seat.handCards.push(relic)
    seat.manaCounters.colorless = 6
    const cast = castSpell(
      [seat],
      state,
      seat.id,
      relic.id,
      getCardSpellDefinition(relic)!,
      {},
      getBattlefieldTriggeredAbilities,
      { kicker: true },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([seat], state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack.at(-1)?.kind).toBe('triggeredAbility')
    expect(resolveTopOfStack([seat], state).ok).toBe(true)

    const copies = seat.battlefieldCards.filter((card) => card.name === relic.name && card.id !== relic.id)
    expect(copies).toHaveLength(2)
    for (const copy of copies) {
      expect(copy.rotation).toBe(90)
      expect(copy.isToken).toBe(true)
      expect(copy.keywords).toContain('Indestructible')
      expect(getCardActivatedAbilityDefinition(copy)?.activatedAbilities
        ?.some((ability: RulesCard) => ability.manaAbility === true)).toBe(true)
    }
  })

  it('casts both Borderposts for their alternate cost and returns a basic land', async () => {
    const { profiles } = await readProfiles()
    for (const name of ['Veinfire Borderpost', 'Wildfield Borderpost']) {
      const seat: any = createSeat()
      const state = createState()
      const borderpost: any = { ...profiles.get(name)!, ownerSeatId: seat.id }
      const basicLand = {
        id: `basic-${name}`,
        name: 'Forest',
        type_line: 'Basic Land — Forest',
        ownerSeatId: seat.id,
        rotation: 0,
      }
      seat.handCards.push(borderpost)
      seat.battlefieldCards.push(basicLand)
      seat.manaCounters.colorless = 1
      const result = castSpell(
        [seat],
        state,
        seat.id,
        borderpost.id,
        getCardSpellDefinition(borderpost)!,
        {},
        [],
        { borderpostAlternate: true, returnLandCardId: basicLand.id },
      )
      expect(result.ok, name).toBe(true)
      expect(seat.battlefieldCards.some((card) => card.id === basicLand.id), name).toBe(false)
      expect(seat.handCards.some((card) => card.id === basicLand.id), name).toBe(true)
      expect(resolveTopOfStack([seat], state).ok, name).toBe(true)
      expect(seat.battlefieldCards.find((card) => card.id === borderpost.id)?.rotation, name)
        .toBe(90)
    }
  })

  it('grants Tablet of Discovery permission only for its milled card and current turn', async () => {
    const { profiles } = await readProfiles()
    const tablet = profiles.get('Tablet of Discovery')!
    const trigger = flatBattlefieldTriggers([{
      ...createSeat(),
      battlefieldCards: [{ ...tablet, ownerSeatId: 1 }],
    }], [{ type: 'permanent-entered', cardId: tablet.id, seatId: 1 }], createState())
      .find((ability) => ability.sourceCardId === tablet.id)
    expect(trigger?.instructions).toEqual([
      legacy({ type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] }),
    ])

    const seat: any = createSeat()
    const state = createState()
    const milledLand = {
      id: 'milled-land',
      name: 'Milled Land',
      type_line: 'Basic Land — Forest',
      basicLandManaColor: 'green',
      landManaOptions: ['green'],
      ownerSeatId: seat.id,
    }
    seat.mainDeck.push(milledLand)
    expect(putObjectOnStack([seat], state, seat.id, {
      kind: 'triggeredAbility',
      controllerSeatId: seat.id,
      sourceCardId: tablet.id,
      label: 'Tablet of Discovery',
      instructions: [{ type: 'effectProgram', program: [{ op: 'millWithPlayPermission', player: 'you' }] }],
    }).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.graveyardCards[0]?.tabletPlayPermission).toEqual({
      controllerSeatId: seat.id,
      grantedAtTurnNumber: state.turnNumber,
    })
    expect(seat.deckCount).toBe(seat.mainDeck.length)
    expect(seat.graveyardCount).toBe(seat.graveyardCards.length)
    const landPlay = playBasicLand([seat], state, seat.id, milledLand.id, {
      sourceZone: 'tabletDiscovery',
    })
    expect(landPlay.ok, landPlay.error).toBe(true)

    const expiredCard = {
      ...milledLand,
      id: 'expired-land',
      tabletPlayPermission: { controllerSeatId: seat.id, grantedAtTurnNumber: state.turnNumber - 1 },
    }
    seat.graveyardCards.push(expiredCard)
    expect(playBasicLand([seat], state, seat.id, expiredCard.id, {
      sourceZone: 'tabletDiscovery',
    }).ok).toBe(false)

    const spellSeat = createSeat()
    const spellState = createState()
    const milledSpell = {
      ...profiles.get('Prophetic Prism')!,
      id: 'milled-spell',
      ownerSeatId: spellSeat.id,
      tabletPlayPermission: {
        controllerSeatId: spellSeat.id,
        grantedAtTurnNumber: spellState.turnNumber,
      },
    }
    spellSeat.graveyardCards.push(milledSpell)
    spellSeat.manaCounters.colorless = 2
    const cast = castSpell(
      [spellSeat],
      spellState,
      spellSeat.id,
      milledSpell.id,
      getCardSpellDefinition(milledSpell)!,
      {},
      [],
      { sourceZone: 'tabletDiscovery' },
    )
    expect(cast.ok, cast.error).toBe(true)
    expect(spellSeat.graveyardCards).toHaveLength(0)
  })

  it('enforces chosen-type and chosen-color mana restrictions, and resolves Star Compass colors', async () => {
    const { profiles } = await readProfiles()
    const pillarProfile = { ...profiles.get('Pillar of Origins')!, chosenCreatureType: 'Elf' }
    const pillarDefinition = getCardActivatedAbilityDefinition(pillarProfile)
    const pillarAbility = pillarDefinition?.activatedAbilities?.find(
      (ability: RulesCard) => ability.manaAbility === true,
    )
    expect(pillarAbility?.instructions).toContainEqual(expect.objectContaining({ mana: expect.objectContaining({
      spellRestriction: 'creature-spell-type:elf',
    }) }))

    const compassProfile = profiles.get('Star Compass')!
    const compassDefinition = getCardActivatedAbilityDefinition(compassProfile)
    const compassAbility = compassDefinition?.activatedAbilities?.find(
      (ability: RulesCard) => ability.manaAbility === true,
    )
    expect(compassAbility?.manaChoice).toBe('basicLandColor')
    const seat: any = createSeat()
    const state = createState()
    const compass = { ...compassProfile, ...compassDefinition, ownerSeatId: seat.id, rotation: 0 }
    seat.battlefieldCards.push(compass, {
      id: 'basic-mountain',
      name: 'Mountain',
      type_line: 'Basic Land — Mountain',
      ownerSeatId: seat.id,
      rotation: 0,
    })
    expect(activate(seat, state, compass, compassDefinition.activatedAbilities.indexOf(compassAbility),
      'red').ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.red).toBe(1)

    const throne = {
      ...profiles.get('Throne of Eldraine')!,
      ownerSeatId: seat.id,
      chosenManaColor: 'blue',
    }
    const throneAbilities = getCardActivatedAbilityDefinition(throne)?.activatedAbilities ?? []
    expect(throneAbilities).toContainEqual(expect.objectContaining({
      activationManaColor: 'sourceChosenColor',
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 2 })],
    }))
    expect(throneAbilities).toContainEqual(expect.objectContaining({
      manaAbility: true,
      instructions: expect.arrayContaining([
        expect.objectContaining({ mana: expect.objectContaining({ spellRestriction: 'monocolored-chosen-color:blue' }) }),
      ]),
    }))

    const turbine = profiles.get('Thran Turbine')!
    const turbineTrigger = flatBattlefieldTriggers([{
      ...createSeat(),
      battlefieldCards: [{ ...turbine, ownerSeatId: 1 }],
    }], [{ type: 'upkeep-begins', seatId: 1 }], createState())
    expect(turbineTrigger).toContainEqual(expect.objectContaining({
      instructions: [{ type: 'effectProgram', program: [{ do: 'may', chooser: 'you', prompt: 'Add the mana?', yesLabel: 'Add mana',
        noLabel: 'Decline', then: [{ op: 'addMana', player: 'you', color: 'colorless', amount: 2,
          spellRestriction: 'activated-abilities-only' }] }] }],
    }))
  })

  it('gates The Mind Stone end-step trigger behind harnessing and compiles chosen-type flash', async () => {
    const { profiles } = await readProfiles()
    const mindStoneProfile = profiles.get('The Mind Stone')!
    const mindStoneDefinition = getCardActivatedAbilityDefinition(mindStoneProfile)
    const harnessAbilityIndex = mindStoneDefinition?.activatedAbilities?.findIndex(
      (ability: RulesCard) => ability.instructions?.some(
        // The harness program marks the Mind Stone harnessed.
        (instruction: RulesCard) => JSON.stringify(instruction).includes('"mindStoneHarnessed"'),
      ),
    ) ?? -1
    expect(harnessAbilityIndex).toBeGreaterThanOrEqual(0)

    const seat: any = createSeat()
    const state = createState()
    const mindStone = {
      ...mindStoneProfile,
      ...mindStoneDefinition,
      ownerSeatId: seat.id,
      rotation: 0,
    }
    seat.battlefieldCards.push(mindStone)
    const endStepEvent = [{ type: 'end-step-begins', seatId: seat.id }]
    expect(queueTriggeredAbilities(
      [seat], state, endStepEvent, getBattlefieldTriggeredAbilities,
    )).toBe(0)

    seat.manaCounters.colorless = 5
    seat.manaCounters.white = 1
    expect(activate(seat, state, mindStone, harnessAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(mindStone.mindStoneHarnessed).toBe(true)
    expect(queueTriggeredAbilities(
      [seat], state, endStepEvent, getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(state.stack.at(-1)).toMatchObject({
      sourceCardId: mindStone.id,
      kind: 'triggeredAbility',
      targetKind: 'nonlandPermanent',
    })

    const icon = {
      ...profiles.get("Progenitor's Icon")!,
      chosenCreatureType: 'Wizard',
    }
    const iconAbilities = getCardActivatedAbilityDefinition(icon)?.activatedAbilities ?? []
    expect(iconAbilities).toContainEqual(expect.objectContaining({
      instructions: [expect.objectContaining({ type: 'effectProgram',
        program: [expect.objectContaining({ op: 'mark', mark: 'nextSpellFlash', value: 'Wizard' })] })],
    }))
  })

  it('animates Weatherseed Totem while preserving its artifact type and ending the effect', async () => {
    const { profiles } = await readProfiles()
    const profile = profiles.get('Weatherseed Totem')!
    const definition = getCardActivatedAbilityDefinition(profile)
    const abilityIndex = definition?.activatedAbilities?.findIndex(
      (ability: RulesCard) => ability.instructions?.some(
        (instruction: RulesCard) => instruction.program?.some((step: RulesCard) => step.op === 'animate'),
      ),
    ) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const seat: any = createSeat()
    const state = createState()
    const totem = { ...profile, ...definition, ownerSeatId: seat.id, rotation: 0 }
    seat.battlefieldCards.push(totem)
    seat.manaCounters.green = 3
    seat.manaCounters.colorless = 2
    expect(activate(seat, state, totem, abilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(totem, state.continuousEffects, [seat], state)
    expect(characteristics.typeLine).toContain('Artifact Creature')
    expect(characteristics.typeLine).toContain('Treefolk')
    expect(characteristics.colors).toContain('green')
    expect(characteristics.power).toBe(5)
    expect(characteristics.toughness).toBe(3)
    expect(characteristics.keywords).toContain('Trample')
    expireEndOfTurnEffects(state)
    expect(deriveCardCharacteristics(totem, state.continuousEffects, [seat], state).typeLine)
      .toBe('Artifact')

    const deadTotem = { ...totem, type_line: 'Artifact Creature — Treefolk' }
    seat.graveyardCards.push(deadTotem)
    expect(flatBattlefieldTriggers([seat], [{
      type: 'creature-died',
      cardId: totem.id,
      seatId: seat.id,
    }], state)).toContainEqual(expect.objectContaining({
      eventType: 'creature-died',
      sourceCardId: totem.id,
      instructions: [legacy({ type: 'returnCardFromGraveyardToHand', targetCardId: totem.id })],
    }))
  })
})
