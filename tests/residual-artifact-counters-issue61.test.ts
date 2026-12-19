import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy, compiled } from './support/compiled'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getManaPayment } from '../server/rules-mana.mjs'

const cohortNames = [
  'Aetheric Amplifier', 'Agility Bobblehead', 'Altar of Shadows', 'Altar of the Pantheon',
  'Astral Cornucopia', 'Black Mana Battery', 'Blue Mana Battery', 'Bounty Board',
  'Charisma Bobblehead', 'Coalition Relic', 'Coin of Mastery', 'Conversion Apparatus',
  'Crowded Crypt', 'Dragonstorm Globe', "Ecologist's Terrarium", "Elementalist's Palette",
  'Empowered Autogenerator', 'Endurance Bobblehead', 'Everflowing Chalice', 'Exploding Barrel',
  'Gatewatch Beacon', 'Glistening Sphere', 'Glittering Stockpile', 'Green Mana Battery',
  'Haunted Screen', 'Hourglass of the Lost', 'Ice Cauldron', 'Idol of False Gods',
  'Intelligence Bobblehead', 'Jade Orb of Dragonkind',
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
    energyCounters: 0,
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

function activateBobbleheadAbility(seats: RulesCard[], state: RulesCard, source: RulesCard,
  abilityIndex: number, targetCardIds?: string[]) {
  return activateLandAbility(
    seats, state, 1, source.id, abilityIndex,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    targetCardIds,
  )
}

function activateAbility(seats: RulesCard[], state: RulesCard, source: RulesCard,
  abilityIndex: number, options: RulesCard = {}) {
  return activateLandAbility(
    seats, state, 1, source.id, abilityIndex,
    options.targetCardId, options.xValue, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, options.secondTargetCardId, undefined,
    options.chosenManaColor, options.chosenManaColors, undefined, options.targetCardIds,
  )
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

describe('residual artifact counters and scaling issue 61', () => {
  it('audits all profiles and compiles every nondeferred card', async () => {
    const { profiles, oracleProfiles, printings } = await readProfiles()
    expect([...oracleProfiles.keys()].sort()).toEqual([...cohortNames].sort())
    const missingSpells: string[] = []
    const missingActivations: string[] = []
    for (const name of cohortNames) {
      expect(printings.get(name), `${name} has a Commander-legal printing`).toBeGreaterThan(0)
      expect(oracleProfiles.get(name), `${name} has one local Oracle profile`).toHaveProperty('size', 1)
      const profile = profiles.get(name)!
      const spell = getCardSpellDefinition(profile)
      const activation = getCardActivatedAbilityDefinition(profile)
      if (name === 'Ice Cauldron') {
        expect(spell).toMatchObject({ speed: 'sorcery', permanentType: 'artifact', instructions: [] })
        expect(activation).not.toBeNull()
      } else if (name === 'Idol of False Gods') {
        expect(spell).toMatchObject({ speed: 'sorcery', permanentType: 'artifact', instructions: [] })
        expect(activation).not.toBeNull()
      } else {
        if (!spell) missingSpells.push(name)
        if (!activation) missingActivations.push(name)
      }
    }
    expect({ missingActivations, missingSpells }).toEqual({
      missingActivations: [],
      missingSpells: [],
    })
  })

  it('doubles every counter on a permanent and every counter the controller has', () => {
    const seat = createSeat()
    const target: any = {
      id: 'target-permanent',
      name: 'Countered Permanent',
      type_line: 'Artifact',
      plusOneCounters: 2,
      chargeCounters: 3,
      rotation: 0,
    }
    seat.battlefieldCards.push(target)
    seat.energyCounters = 2
    seat.poisonCounters = 1
    const events: RulesCard[] = []
    const stackObject = {
      controllerSeatId: seat.id,
      targetCardId: target.id,
    }

    executeRuleInstruction([seat], createState(), stackObject, {
      type: 'effectProgram', program: [{ op: 'doubleCounters', objects: { card: target.id } }],
    }, events)
    // Aetheric Amplifier's second mode, from its authored definition.
    const amplifier = AUTHORED_CARD_DEFINITIONS.find((definition) => definition.name === 'Aetheric Amplifier')!
    executeRuleInstruction([seat], createState(), stackObject,
      amplifier.activatedAbilities![2].instructions[0], events)

    expect(target).toMatchObject({
      plusOneCounters: 4,
      chargeCounters: 6,
    })
    expect(seat).toMatchObject({
      energyCounters: 4,
      poisonCounters: 2,
    })
    expect(events).toHaveLength(2)
    expect(events.map((event) => event.counterType)).toEqual(['+1/+1', 'charge'])
  })

  it('limits Bobblehead targets to the controlled subtype count and applies Agility effects', () => {
    const seat = createSeat()
    const source = {
      id: 'agility-bobblehead',
      name: 'Agility Bobblehead',
      type_line: 'Artifact Creature — Bobblehead',
      oracle_text: '{T}: Add one mana of any color.\n{3}, {T}: Up to X target creatures you control each gain haste until end of turn and can\'t be blocked this turn except by creatures with haste, where X is the number of Bobbleheads you control as you activate this ability.',
      rotation: 0,
    }
    const target: any = {
      id: 'target-creature',
      name: 'Target Creature',
      type_line: 'Creature — Human',
      rotation: 0,
    }
    const secondTarget = {
      id: 'second-target',
      name: 'Second Creature',
      type_line: 'Creature — Human',
      rotation: 0,
    }
    seat.battlefieldCards.push(source, target, secondTarget)
    seat.manaCounters.colorless = 3
    const state = createState()

    expect(activateBobbleheadAbility([seat], state, source, 1,
      [target.id, secondTarget.id]).ok).toBe(false)
    const activation = activateBobbleheadAbility([seat], state, source, 1, [target.id])
    expect(activation.ok).toBe(true)
    if (!activation.ok || !activation.stackObject) return
    expect(activation.stackObject.targets).toHaveLength(1)
    expect(activation.stackObject.instructions).toEqual([expect.objectContaining({
      type: 'effectProgram', targetCardIds: [target.id],
    })])

    const events: RulesCard[] = []
    executeRuleInstruction([seat], state, activation.stackObject,
      activation.stackObject.instructions[0], events)
    expect(deriveCardCharacteristics(target, state.continuousEffects, [seat], state)
      .keywords).toContain('Haste')
    const blocker = {
      id: 'ordinary-blocker',
      name: 'Ordinary Blocker',
      type_line: 'Creature — Human',
      rotation: 0,
    }
    const hastyBlocker = {
      ...blocker,
      id: 'hasty-blocker',
      keywords: ['Haste'],
    }
    expect(canBlockAttacker([seat], state, blocker, target, seat)).toBe(false)
    expect(canBlockAttacker([seat], state, hastyBlocker, target, seat)).toBe(true)

    const twoBobbleheadSeat = createSeat()
    const twoBobbleheads = [
      { ...source, id: 'agility-one' },
      { ...source, id: 'agility-two', rotation: 0 },
    ]
    const twoTargets = [
      { ...target, id: 'agility-target-one' },
      { ...target, id: 'agility-target-two' },
    ]
    twoBobbleheadSeat.battlefieldCards.push(...twoBobbleheads, ...twoTargets)
    twoBobbleheadSeat.manaCounters.colorless = 3
    const twoBobbleheadState = createState()
    const multipleTargets = activateBobbleheadAbility(
      [twoBobbleheadSeat],
      twoBobbleheadState,
      twoBobbleheads[0],
      1,
      twoTargets.map((creature) => creature.id),
    )
    expect(multipleTargets.ok).toBe(true)
    expect(multipleTargets.stackObject?.targets).toHaveLength(2)
  })

  it('gives Endurance targets +1/+0 and indestructible through end of turn', () => {
    const seat = createSeat()
    const source = {
      id: 'endurance-bobblehead',
      name: 'Endurance Bobblehead',
      type_line: 'Artifact Creature — Bobblehead',
      oracle_text: '{T}: Add one mana of any color.\n{3}, {T}: Up to X target creatures you control get +1/+0 and gain indestructible until end of turn, where X is the number of Bobbleheads you control as you activate this ability. Activate only as a sorcery.',
      rotation: 0,
    }
    const target: any = {
      id: 'endurance-target',
      name: 'Target Creature',
      type_line: 'Creature — Human',
      power: 2,
      toughness: 2,
      rotation: 0,
    }
    seat.battlefieldCards.push(source, target)
    seat.manaCounters.colorless = 3
    const state = createState()
    const activation = activateBobbleheadAbility([seat], state, source, 1, [target.id])
    expect(activation.ok).toBe(true)
    if (!activation.ok || !activation.stackObject) return

    const events: RulesCard[] = []
    for (const instruction of activation.stackObject.instructions) {
      executeRuleInstruction([seat], state, activation.stackObject, instruction, events)
    }
    const characteristics = deriveCardCharacteristics(
      target,
      state.continuousEffects,
      [seat],
      state,
    )
    expect(characteristics.power).toBe(3)
    expect(characteristics.keywords).toContain('Indestructible')
  })

  it('exiles Hourglass as a cost and returns matching nonland permanents', () => {
    const seat = createSeat()
    const source = {
      id: 'hourglass',
      name: 'Hourglass of the Lost',
      type_line: 'Artifact',
      oracle_text: '{T}: Add {W}. Put a time counter on this artifact.\n{T}, Remove X time counters from this artifact and exile it: Return each nonland permanent card with mana value X from your graveyard to the battlefield. Activate only as a sorcery.',
      timeCounters: 2,
      rotation: 0,
    }
    const returningArtifact = {
      id: 'graveyard-artifact',
      name: 'Artifact',
      type_line: 'Artifact',
      cmc: 2,
      rotation: 0,
    }
    const returningCreature = {
      id: 'graveyard-creature',
      name: 'Creature',
      type_line: 'Creature — Human',
      cmc: 2,
      rotation: 0,
    }
    const nonmatchingLand = {
      id: 'graveyard-land',
      name: 'Land',
      type_line: 'Land',
      cmc: 2,
      rotation: 0,
    }
    seat.battlefieldCards.push(source)
    seat.graveyardCards.push(returningArtifact, returningCreature, nonmatchingLand)
    const state = createState()
    const activation = activateLandAbility([seat], state, seat.id, source.id, 1, undefined, 2)

    expect(activation.ok).toBe(true)
    expect(activation.events).toContainEqual(expect.objectContaining({
      type: 'counter-removed',
      cardId: source.id,
      counterType: 'time',
      amount: 2,
    }))
    expect(seat.exileCards.some((card) => card.id === source.id)).toBe(true)
    if (!activation.ok || !activation.stackObject) return
    expect(activation.stackObject.xValue).toBe(2)
    expect(activation.stackObject.instructions).toEqual([{ type: 'effectProgram', program: [{ op: 'mark',
      mark: 'graveyardPermanentsWithManaValueReturn', amount: { stackX: { max: 1000 } } }] }])

    const events: RulesCard[] = []
    executeRuleInstruction([seat], state, activation.stackObject,
      activation.stackObject.instructions[0], events)
    expect(seat.battlefieldCards.map((card) => card.id)).toContain(returningArtifact.id)
    expect(seat.battlefieldCards.map((card) => card.id)).toContain(returningCreature.id)
    expect(seat.graveyardCards).toEqual([nonmatchingLand])
    expect(events.filter((event) => event.type === 'permanent-entered')).toHaveLength(2)
  })

  it('produces Altar of Shadows mana and resolves Coalition Relic color choices', async () => {
    const { profiles } = await readProfiles()
    const altar = profiles.get('Altar of Shadows')!
    altar.chargeCounters = 2
    altar.rotation = 0
    const altarSeat = createSeat()
    altarSeat.battlefieldCards.push(altar)
    const altarState = createState()
    expect(queueTriggeredAbilities(
      [altarSeat], altarState, [{ type: 'first-main-phase-begins', seatId: altarSeat.id }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack([altarSeat], altarState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(altarSeat.manaCounters.black).toBe(2)

    const relic = profiles.get('Coalition Relic')!
    relic.chargeCounters = 2
    relic.rotation = 0
    const relicSeat = createSeat()
    relicSeat.battlefieldCards.push(relic)
    const relicState = createState()
    expect(queueTriggeredAbilities(
      [relicSeat], relicState, [{ type: 'first-main-phase-begins', seatId: relicSeat.id }],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack([relicSeat], relicState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(relic.chargeCounters).toBe(0)

    expect(resolvePendingKeywordChoice(
      [relicSeat], relicState, relicSeat.id, { value: 'white' }, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    // The second color choice opens as soon as the first is answered.
    expect(relicState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(relicSeat.manaCounters.white).toBe(1)
    expect(resolvePendingKeywordChoice(
      [relicSeat], relicState, relicSeat.id, { value: 'red' }, getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(relicState.stack).toHaveLength(0)
    expect(relicSeat.manaCounters).toMatchObject({ white: 1, red: 1 })
  })

  it('tracks mana from artifacts for Coin of Mastery and Jade Orb of Dragonkind', async () => {
    const { profiles } = await readProfiles()
    const jade = profiles.get('Jade Orb of Dragonkind')!
    jade.rotation = 0
    const coin = profiles.get('Coin of Mastery')!
    coin.rotation = 0
    const bear = {
      id: 'artifact-mana-bear',
      name: 'Test Bear',
      type_line: 'Creature — Bear',
      mana_cost: '{G}',
      cmc: 1,
      colors: ['G'],
      rotation: 0,
    }
    const seat = createSeat()
    seat.battlefieldCards.push(jade, coin)
    seat.handCards.push(bear)
    const state = createState()
    expect(activateAbility([seat], state, jade, 0).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.landManaProvenance).toContainEqual(expect.objectContaining({
      sourceCardId: jade.id,
      manaSourceType: 'artifact',
      artifactManaEffect: 'jadeOrbDragon',
    }))
    const cast = castSpell([seat], state, seat.id, bear.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { green: 1 },
      instructions: [],
    })
    expect(cast.ok).toBe(true)
    expect(cast.stackObject?.cardSnapshot.artifactManaSpent).toBe(1)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.id === bear.id)?.plusOneCounters).toBe(1)

    const dragonJade = profiles.get('Jade Orb of Dragonkind')!
    dragonJade.id = 'jade-dragon-source'
    dragonJade.rotation = 0
    const dragon = {
      id: 'jade-dragon',
      name: 'Test Dragon',
      type_line: 'Creature — Dragon',
      mana_cost: '{G}',
      cmc: 1,
      colors: ['G'],
      rotation: 0,
    }
    const dragonSeat = createSeat()
    dragonSeat.battlefieldCards.push(dragonJade)
    dragonSeat.handCards.push(dragon)
    const dragonState = createState()
    expect(activateAbility([dragonSeat], dragonState, dragonJade, 0).ok).toBe(true)
    expect(dragonState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    const dragonCast = castSpell([dragonSeat], dragonState, dragonSeat.id, dragon.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { green: 1 },
      instructions: [],
    })
    expect(dragonCast.ok).toBe(true)
    expect(dragonCast.stackObject?.cardSnapshot.jadeOrbDragonManaSpent).toBe(true)
    expect(resolveTopOfStack([dragonSeat], dragonState).ok).toBe(true)
    const enteredDragon = dragonSeat.battlefieldCards.find((card) => card.id === dragon.id)!
    expect(enteredDragon.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(
      enteredDragon, dragonState.continuousEffects, [dragonSeat], dragonState,
    ).keywords).toContain('Hexproof')
  })

  it('limits Elementalist Palette mana to X costs and scales Mana Batteries by removed counters', async () => {
    const { profiles } = await readProfiles()
    const palette = profiles.get("Elementalist's Palette")!
    palette.chargeCounters = 2
    palette.rotation = 0
    const paletteSeat = createSeat()
    paletteSeat.battlefieldCards.push(palette)
    const paletteState = createState()
    expect(activateAbility([paletteSeat], paletteState, palette, 1).ok).toBe(true)
    expect(paletteState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(paletteSeat.restrictedManaCounters['x-cost'].colorless).toBe(2)
    expect(getManaPayment(paletteSeat, { generic: 2 })).toBeNull()
    expect(getManaPayment(paletteSeat, { generic: 2 }, 'x-cost')).not.toBeNull()
    paletteSeat.handCards.push({
      id: 'non-x-spell',
      name: 'Non-X Artifact',
      type_line: 'Artifact',
      mana_cost: '{2}',
      cmc: 2,
    })
    expect(castSpell([paletteSeat], paletteState, paletteSeat.id, 'non-x-spell', {
      speed: 'sorcery',
      permanentType: 'artifact',
      manaCost: { generic: 2 },
      instructions: [],
    }).ok).toBe(false)
    const xSpell = profiles.get('Astral Cornucopia')!
    xSpell.id = 'palette-x-spell'
    paletteSeat.handCards.push(xSpell)
    paletteSeat.manaCounters.colorless = 1
    expect(castSpell(
      [paletteSeat], paletteState, paletteSeat.id, xSpell.id,
      getCardSpellDefinition(xSpell)!, {}, [], { xValue: 1 },
    ).ok).toBe(true)
    expect(paletteSeat.restrictedManaCounters['x-cost'].colorless).toBe(0)
    expect(paletteSeat.manaCounters.colorless).toBe(0)

    for (const [name, color] of [
      ['Black Mana Battery', 'black'],
      ['Blue Mana Battery', 'blue'],
      ['Green Mana Battery', 'green'],
    ]) {
      const battery = profiles.get(name)!
      battery.chargeCounters = 2
      battery.rotation = 0
      const batterySeat = createSeat()
      batterySeat.battlefieldCards.push(battery)
      const batteryState = createState()
      const response = activateAbility(
        [batterySeat], batteryState, battery, 0, { xValue: 2 },
      )
      expect(response.ok, name).toBe(true)
      expect(batteryState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(battery.chargeCounters ?? 0, name).toBe(0)
      expect(batterySeat.manaCounters[color], name).toBe(3)
    }
  })

  it('counts Altar of the Pantheon as one devotion to each color', () => {
    const seat = createSeat()
    const altar = {
      id: 'pantheon',
      name: 'Altar of the Pantheon',
      type_line: 'Artifact',
      mana_cost: '{3}',
      oracle_text: 'Your devotion to each color and each combination of colors is increased by one.\n{T}: Add one mana of any color. If you control a God, a Demigod, or a legendary enchantment, you gain 1 life.',
      rotation: 0,
    }
    const bluePermanent = {
      id: 'blue-permanent',
      name: 'Blue Permanent',
      type_line: 'Enchantment',
      mana_cost: '{U}{U}',
      rotation: 0,
    }
    seat.battlefieldCards.push(altar, bluePermanent)
    const events: RulesCard[] = []
    executeRuleInstruction([seat], createState(), {
      controllerSeatId: seat.id,
      sourceCardId: altar.id,
      cardSnapshot: altar,
    }, compiled({
      type: 'addMana',
      seatId: seat.id,
      color: 'blue',
      amount: { kind: 'devotion' },
    }), events)
    expect(seat.manaCounters.blue).toBe(3)
  })

  it('applies X and multikicker counters and grows Empowered Autogenerator mana', async () => {
    const { profiles } = await readProfiles()
    const astral = profiles.get('Astral Cornucopia')!
    const astralSeat = createSeat()
    astralSeat.manaCounters.colorless = 6
    astralSeat.handCards.push(astral)
    const astralState = createState()
    const astralCast = castSpell(
      [astralSeat], astralState, astralSeat.id, astral.id,
      getCardSpellDefinition(astral)!, {}, [], { xValue: 2 },
    )
    expect(astralCast.ok).toBe(true)
    expect(resolveTopOfStack([astralSeat], astralState).ok).toBe(true)
    expect(astralSeat.battlefieldCards.find((card) => card.id === astral.id)?.chargeCounters)
      .toBe(2)
    expect(activateAbility([astralSeat], astralState, astral, 0, {
      chosenManaColor: 'green',
    }).ok).toBe(true)
    expect(astralState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(astralSeat.manaCounters.green).toBe(2)

    const chalice = profiles.get('Everflowing Chalice')!
    const chaliceSeat = createSeat()
    chaliceSeat.manaCounters.colorless = 6
    chaliceSeat.handCards.push(chalice)
    const chaliceState = createState()
    const chaliceCast = castSpell(
      [chaliceSeat], chaliceState, chaliceSeat.id, chalice.id,
      getCardSpellDefinition(chalice)!, {}, [], { multikickerCount: 3 },
    )
    expect(chaliceCast.ok).toBe(true)
    expect(resolveTopOfStack([chaliceSeat], chaliceState).ok).toBe(true)
    expect(chaliceSeat.battlefieldCards.find((card) => card.id === chalice.id)?.chargeCounters)
      .toBe(3)
    expect(activateAbility([chaliceSeat], chaliceState, chalice, 0).ok).toBe(true)
    expect(chaliceState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(chaliceSeat.manaCounters.colorless).toBe(3)

    const generator = profiles.get('Empowered Autogenerator')!
    const generatorSeat = createSeat()
    generatorSeat.manaCounters.colorless = 4
    generatorSeat.handCards.push(generator)
    const generatorState = createState()
    const generatorCast = castSpell(
      [generatorSeat], generatorState, generatorSeat.id, generator.id,
      getCardSpellDefinition(generator)!,
    )
    expect(generatorCast.ok).toBe(true)
    expect(resolveTopOfStack([generatorSeat], generatorState).ok).toBe(true)
    const enteredGenerator = generatorSeat.battlefieldCards.find((card) =>
      card.id === generator.id)!
    expect(enteredGenerator.rotation).toBe(90)
    enteredGenerator.rotation = 0
    for (const expectedAmount of [1, 2]) {
      enteredGenerator.rotation = 0
      expect(activateAbility(
        [generatorSeat], generatorState, enteredGenerator, 0, { chosenManaColor: 'blue' },
      ).ok).toBe(true)
      expect(generatorState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
      expect(enteredGenerator.chargeCounters).toBe(expectedAmount)
    }
    expect(generatorSeat.manaCounters.blue).toBe(3)
  })

  it('lets Altar of the Pantheon gain life only with the required permanent', async () => {
    const { profiles } = await readProfiles()
    const altar = profiles.get('Altar of the Pantheon')!
    altar.rotation = 0
    const seat = createSeat()
    seat.battlefieldCards.push(altar, {
      id: 'legendary-enchantment',
      name: 'Legendary Enchantment',
      type_line: 'Legendary Enchantment',
      rotation: 0,
    })
    const state = createState()
    expect(activateAbility([seat], state, altar, 0, { chosenManaColor: 'blue' }).ok).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seat.manaCounters.blue).toBe(1)
    expect(seat.lifeTotal).toBe(41)
  })

  it('uses Ecologist Terrarium and Glistening Sphere entry triggers', async () => {
    const { profiles } = await readProfiles()
    const terrarium = profiles.get("Ecologist's Terrarium")!
    terrarium.scryfall_uri = 'catalog:ecologists-terrarium'
    const terrariumSeat = createSeat()
    terrariumSeat.battlefieldCards.push(terrarium)
    terrariumSeat.mainDeck.push({
      id: 'forest',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      mana_cost: '',
      cmc: 0,
    })
    const terrariumState = createState()
    expect(queueTriggeredAbilities([terrariumSeat], terrariumState, [{
      type: 'permanent-entered',
      cardId: terrarium.id,
      seatId: terrariumSeat.id,
      scryfallUri: terrarium.scryfall_uri,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([terrariumSeat], terrariumState).ok).toBe(true)
    expect(terrariumSeat.pendingLandcycling).toMatchObject({
      searchKind: 'basic-land',
      destination: 'hand',
      optionalSearch: true,
    })

    const sphere = profiles.get('Glistening Sphere')!
    sphere.scryfall_uri = 'catalog:glistening-sphere'
    const sphereSeat = createSeat()
    sphereSeat.battlefieldCards.push(sphere)
    sphereSeat.energyCounters = 1
    const sphereState = createState()
    expect(queueTriggeredAbilities([sphereSeat], sphereState, [{
      type: 'permanent-entered',
      cardId: sphere.id,
      seatId: sphereSeat.id,
      scryfallUri: sphere.scryfall_uri,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([sphereSeat], sphereState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(sphereState.pendingKeywordChoice?.kind).toBe('effect-decision')
  })

  it('resolves the remaining token, draw, energy, and Treasure activations', async () => {
    const { profiles } = await readProfiles()

    const charisma = profiles.get('Charisma Bobblehead')!
    const charismaSeat = createSeat()
    charismaSeat.battlefieldCards.push(charisma, {
      id: 'second-bobblehead',
      name: 'Another Bobblehead',
      type_line: 'Artifact Creature — Bobblehead',
      rotation: 0,
    })
    charismaSeat.manaCounters.colorless = 4
    const charismaState = createState()
    expect(activateAbility([charismaSeat], charismaState, charisma, 1).ok).toBe(true)
    expect(resolveTopOfStack([charismaSeat], charismaState).ok).toBe(true)
    expect(charismaSeat.battlefieldCards.filter((card) =>
      card.name === 'Soldier' && card.isToken === true)).toHaveLength(2)

    const intelligence = profiles.get('Intelligence Bobblehead')!
    const intelligenceSeat = createSeat()
    intelligenceSeat.battlefieldCards.push(intelligence, {
      id: 'intelligence-bobblehead-two',
      name: 'Another Bobblehead',
      type_line: 'Artifact Creature — Bobblehead',
      rotation: 0,
    })
    intelligenceSeat.mainDeck.push(
      { id: 'draw-one', name: 'One', type_line: 'Sorcery' },
      { id: 'draw-two', name: 'Two', type_line: 'Sorcery' },
    )
    intelligenceSeat.manaCounters.colorless = 5
    const intelligenceState = createState()
    expect(activateAbility([intelligenceSeat], intelligenceState, intelligence, 1).ok).toBe(true)
    expect(resolveTopOfStack([intelligenceSeat], intelligenceState).ok).toBe(true)
    expect(intelligenceSeat.handCards.map((card) => card.id)).toEqual(['draw-two', 'draw-one'])

    const apparatus = profiles.get('Conversion Apparatus')!
    const apparatusSeat = createSeat()
    apparatusSeat.battlefieldCards.push(apparatus)
    apparatusSeat.manaCounters.colorless = 3
    const apparatusState = createState()
    expect(activateAbility([apparatusSeat], apparatusState, apparatus, 1).ok).toBe(true)
    expect(resolveTopOfStack([apparatusSeat], apparatusState).ok).toBe(true)
    expect(apparatusSeat.energyCounters).toBe(3)
    apparatus.rotation = 0
    expect(activateAbility([apparatusSeat], apparatusState, apparatus, 2, {
      chosenManaColors: ['red', 'green', 'blue'],
    }).ok).toBe(true)
    expect(apparatusState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(apparatusSeat.energyCounters).toBe(0)
    expect(apparatusSeat.manaCounters).toMatchObject({ red: 1, green: 1, blue: 1 })

    const coin = profiles.get('Coin of Mastery')!
    const coinSeat = createSeat()
    coinSeat.battlefieldCards.push(coin)
    const coinState = createState()
    expect(activateAbility([coinSeat], coinState, coin, 0).ok).toBe(true)
    expect(resolveTopOfStack([coinSeat], coinState).ok).toBe(true)
    expect(coinSeat.battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Treasure',
      isToken: true,
    }))
  })

  it('resolves Terrarium counters, Haunted Screen animation, and Exploding Barrel damage', async () => {
    const { profiles } = await readProfiles()

    const terrarium = profiles.get("Ecologist's Terrarium")!
    terrarium.rotation = 0
    const target: any = {
      id: 'terrarium-target',
      name: 'Target Creature',
      type_line: 'Creature — Human',
      rotation: 0,
    }
    const terrariumSeat = createSeat()
    terrariumSeat.battlefieldCards.push(terrarium, target)
    terrariumSeat.manaCounters.colorless = 2
    const terrariumState = createState()
    expect(activateAbility([terrariumSeat], terrariumState, terrarium, 0, {
      targetCardId: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([terrariumSeat], terrariumState).ok).toBe(true)
    expect(target.plusOneCounters).toBe(1)
    expect(terrariumSeat.graveyardCards.map((card) => card.id)).toContain(terrarium.id)

    const screen = profiles.get('Haunted Screen')!
    screen.rotation = 0
    const screenSeat = createSeat()
    screenSeat.battlefieldCards.push(screen)
    screenSeat.manaCounters.colorless = 7
    const screenState = createState()
    expect(activateAbility([screenSeat], screenState, screen, 2).ok).toBe(true)
    expect(resolveTopOfStack([screenSeat], screenState).ok).toBe(true)
    expect(deriveCardCharacteristics(
      screen, screenState.continuousEffects, [screenSeat], screenState,
    )).toMatchObject({
      power: 7,
      toughness: 7,
      typeLine: expect.stringContaining('Spirit'),
    })
    expect(activateAbility([screenSeat], screenState, screen, 2).ok).toBe(false)

    const barrel = profiles.get('Exploding Barrel')!
    barrel.rotation = 0
    const barrelTarget = {
      id: 'barrel-target',
      name: 'Barrel Target',
      type_line: 'Creature — Bear',
      toughness: 20,
      damage: 0,
      rotation: 0,
    }
    const barrelSeat = createSeat()
    barrelSeat.battlefieldCards.push(barrel, barrelTarget)
    const barrelState = createState()
    barrelSeat.manaCounters.colorless = 8
    expect(activateAbility([barrelSeat], barrelState, barrel, 0, {
      chosenManaColor: 'red',
    }).ok).toBe(true)
    expect(barrelState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(barrel.pressureCounters).toBe(1)
    barrel.rotation = 0
    barrelSeat.manaCounters.colorless = 7
    const blast = activateAbility([barrelSeat], barrelState, barrel, 1, {
      targetCardId: barrelTarget.id,
    })
    expect(blast.ok).toBe(true)
    expect(resolveTopOfStack([barrelSeat], barrelState).ok).toBe(true)
    expect(barrelSeat.battlefieldCards.map((card) => card.id)).not.toContain(barrel.id)
    expect(barrelSeat.graveyardCards.map((card) => card.id)).toContain(barrelTarget.id)
  })

  it('resolves artifact death triggers, counter thresholds, and stored mana counters', async () => {
    const { profiles } = await readProfiles()

    const bountyBoard = profiles.get('Bounty Board')!
    const bountySeat = createSeat(1)
    const creatureSeat = createSeat(2)
    const otherOpponent = createSeat(3)
    bountySeat.mainDeck.push({ id: 'bounty-draw-one', name: 'Card', type_line: 'Sorcery' })
    otherOpponent.mainDeck.push({ id: 'bounty-draw-two', name: 'Card', type_line: 'Sorcery' })
    const target: any = {
      id: 'bounty-creature',
      name: 'Bounty Creature',
      type_line: 'Creature — Bear',
      rotation: 0,
    }
    bountySeat.battlefieldCards.push(bountyBoard)
    creatureSeat.battlefieldCards.push(target)
    bountySeat.manaCounters.colorless = 1
    const bountyState = createState()
    expect(activateAbility([bountySeat, creatureSeat, otherOpponent], bountyState,
      bountyBoard, 1, { targetCardId: target.id }).ok).toBe(true)
    expect(resolveTopOfStack([bountySeat, creatureSeat, otherOpponent], bountyState).ok)
      .toBe(true)
    expect(target.bountyCounters).toBe(1)
    const deadCreature = {
      type: 'creature-died',
      cardId: target.id,
      seatId: creatureSeat.id,
      name: target.name,
      typeLine: target.type_line,
      bountyCounters: target.bountyCounters,
    }
    expect(queueTriggeredAbilities(
      [bountySeat, creatureSeat, otherOpponent],
      bountyState,
      [deadCreature],
      getBattlefieldTriggeredAbilities,
    )).toBe(1)
    expect(resolveTopOfStack(
      [bountySeat, creatureSeat, otherOpponent],
      bountyState,
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(bountySeat.lifeTotal).toBe(42)
    expect(otherOpponent.lifeTotal).toBe(42)
    expect(bountySeat.handCards).toHaveLength(1)
    expect(otherOpponent.handCards).toHaveLength(1)

    const crypt = profiles.get('Crowded Crypt')!
    const cryptSeat = createSeat()
    cryptSeat.battlefieldCards.push(crypt)
    const cryptState = createState()
    expect(queueTriggeredAbilities([cryptSeat], cryptState, [{
      type: 'creature-died',
      cardId: 'crypt-dead-creature',
      seatId: cryptSeat.id,
      typeLine: 'Creature — Soldier',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([cryptSeat], cryptState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(crypt.corpseCounters).toBe(1)
    cryptSeat.manaCounters.colorless = 4
    cryptSeat.manaCounters.black = 2
    expect(activateAbility([cryptSeat], cryptState, crypt, 1).ok).toBe(true)
    expect(resolveTopOfStack([cryptSeat], cryptState).ok).toBe(true)
    expect(cryptSeat.battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Zombie',
      isToken: true,
      keywords: expect.arrayContaining(['Decayed']),
    }))

    const stockpile = profiles.get('Glittering Stockpile')!
    stockpile.rotation = 0
    const stockpileSeat = createSeat()
    stockpileSeat.battlefieldCards.push(stockpile)
    const stockpileState = createState()
    expect(activateAbility([stockpileSeat], stockpileState, stockpile, 0).ok).toBe(true)
    expect(stockpileState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(stockpile.stashCounters).toBe(1)
    stockpile.rotation = 0
    expect(activateAbility([stockpileSeat], stockpileState, stockpile, 1, {
      chosenManaColor: 'green',
    }).ok).toBe(true)
    expect(stockpileState.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(stockpileSeat.manaCounters.green).toBe(1)
    expect(stockpileSeat.graveyardCards.map((card) => card.id)).toContain(stockpile.id)
  })

  it('transfers Gatewatch Beacon loyalty and adds Altar of Shadows counters after destruction', async () => {
    const { profiles } = await readProfiles()

    const beacon = profiles.get('Gatewatch Beacon')!
    const beaconSeat = createSeat()
    beaconSeat.handCards.push(beacon)
    beaconSeat.manaCounters.colorless = 2
    beaconSeat.manaCounters.white = 1
    const beaconState = createState()
    const beaconCast = castSpell(
      [beaconSeat], beaconState, beaconSeat.id, beacon.id,
      getCardSpellDefinition(beacon)!,
    )
    expect(beaconCast.ok).toBe(true)
    expect(resolveTopOfStack([beaconSeat], beaconState).ok).toBe(true)
    const enteredBeacon = beaconSeat.battlefieldCards.find((card) => card.id === beacon.id)!
    expect(enteredBeacon.loyaltyCounters).toBe(3)
    const walker: any = {
      id: 'entering-walker',
      name: 'Test Planeswalker',
      type_line: 'Legendary Planeswalker — Test',
      loyaltyCounters: 0,
      rotation: 0,
    }
    beaconSeat.battlefieldCards.push(walker)
    expect(queueTriggeredAbilities([beaconSeat], beaconState, [{
      type: 'permanent-entered',
      cardId: walker.id,
      seatId: beaconSeat.id,
      name: walker.name,
      typeLine: walker.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([beaconSeat], beaconState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(beaconState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice(
      [beaconSeat], beaconState, beaconSeat.id, { value: 'loyalty' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(beaconState.stack).toHaveLength(0)
    expect(enteredBeacon.loyaltyCounters).toBe(2)
    // A planeswalker's loyalty is its number counter.
    expect(walker.numberCounter).toBe(1)

    const declinedWalker = {
      ...walker,
      id: 'declined-walker',
      loyaltyCounters: 0,
    }
    beaconSeat.battlefieldCards.push(declinedWalker)
    expect(queueTriggeredAbilities([beaconSeat], beaconState, [{
      type: 'permanent-entered',
      cardId: declinedWalker.id,
      seatId: beaconSeat.id,
      name: declinedWalker.name,
      typeLine: declinedWalker.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([beaconSeat], beaconState, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(beaconState.pendingKeywordChoice?.decision?.options).toContainEqual({ value: 'decline', label: 'Decline' })
    expect(resolvePendingKeywordChoice(
      [beaconSeat], beaconState, beaconSeat.id, { value: 'decline' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(beaconState.stack).toHaveLength(0)
    expect(enteredBeacon.loyaltyCounters).toBe(2)
    expect(declinedWalker.loyaltyCounters).toBe(0)

    const altar = profiles.get('Altar of Shadows')!
    altar.rotation = 0
    const creature = {
      id: 'shadows-target',
      name: 'Target Creature',
      type_line: 'Creature — Bear',
      rotation: 0,
    }
    const altarSeat = createSeat()
    altarSeat.battlefieldCards.push(altar, creature)
    altarSeat.manaCounters.colorless = 7
    const altarState = createState()
    expect(activateAbility([altarSeat], altarState, altar, 0, {
      targetCardId: creature.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([altarSeat], altarState).ok).toBe(true)
    expect(altar.chargeCounters).toBe(1)
    expect(altarSeat.graveyardCards.map((card) => card.id)).toContain(creature.id)
  })

  it('applies counter doubling, X-spell triggers, and Dragon entry bonuses', async () => {
    const { profiles } = await readProfiles()

    const amplifier = profiles.get('Aetheric Amplifier')!
    const target: any = {
      id: 'amplifier-target',
      name: 'Countered Permanent',
      type_line: 'Artifact',
      chargeCounters: 2,
      rotation: 0,
    }
    const amplifierSeat = createSeat()
    amplifierSeat.battlefieldCards.push(amplifier, target)
    amplifierSeat.manaCounters.colorless = 4
    const amplifierState = createState()
    expect(activateAbility([amplifierSeat], amplifierState, amplifier, 1, {
      targetCardId: target.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([amplifierSeat], amplifierState).ok).toBe(true)
    expect(target.chargeCounters).toBe(4)
    amplifier.rotation = 0
    amplifierSeat.manaCounters.colorless = 4
    amplifierSeat.energyCounters = 2
    expect(activateAbility([amplifierSeat], amplifierState, amplifier, 2).ok).toBe(true)
    expect(resolveTopOfStack([amplifierSeat], amplifierState).ok).toBe(true)
    expect(amplifierSeat.energyCounters).toBe(4)

    const palette = profiles.get("Elementalist's Palette")!
    const paletteSeat = createSeat()
    paletteSeat.battlefieldCards.push(palette)
    const paletteState = createState()
    expect(queueTriggeredAbilities([paletteSeat], paletteState, [{
      type: 'spell-cast',
      seatId: paletteSeat.id,
      spellHasXCost: true,
      spellType: 'artifact',
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([paletteSeat], paletteState, getBattlefieldTriggeredAbilities).ok)
      .toBe(true)
    expect(palette.chargeCounters).toBe(2)

    const globe = profiles.get('Dragonstorm Globe')!
    const dragon = {
      id: 'globe-dragon',
      name: 'Test Dragon',
      type_line: 'Creature — Dragon',
      mana_cost: '{G}',
      cmc: 1,
      colors: ['G'],
      rotation: 0,
    }
    const globeSeat = createSeat()
    globeSeat.battlefieldCards.push(globe)
    globeSeat.handCards.push(dragon)
    globeSeat.manaCounters.green = 1
    const globeState = createState()
    const cast = castSpell([globeSeat], globeState, globeSeat.id, dragon.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { green: 1 },
      instructions: [],
    })
    expect(cast.ok).toBe(true)
    expect(resolveTopOfStack([globeSeat], globeState).ok).toBe(true)
    expect(globeSeat.battlefieldCards.find((card) => card.id === dragon.id)?.plusOneCounters)
      .toBe(1)
  })
})
