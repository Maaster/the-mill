import { describe, expect, it } from 'vitest'
import { isCreateTokensInstruction, programHasOp } from '../shared/program-inspect.ts'
import { getCardActivatedAbilityDefinition, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics, getLandManaAbilityOptions, getLandManaOptions } from '../server/rules-characteristics.mjs'
import { getManaPayment, tapBasicLandForMana, playBasicLand } from '../server/rules-mana.mjs'
import {
  createCardFixture as createCard,
  createSeatFixture as createSeat,
  createTurnStateFixture as createTurnState,
  loadCommanderCardProfiles,
} from './support/game-fixtures.ts'

const landNames = [
  'Deserted Temple',
  'Hall of Tagsin',
  'Heap Gate',
  'Hexhaven Dueling Arena',
  'Junktown',
  'Mech Hangar',
  'Secluded Starforge',
  'Skycoach Waypoint',
  'The Shire',
  'Treasure Vault',
  'Unstable Frontier',
]

type Card = ReturnType<typeof createCard>

async function loadLandProfiles() {
  return loadCommanderCardProfiles(landNames, [
    'Hall of Tagsin',
    'Heap Gate',
    'Secluded Starforge',
    'The Shire',
    'Treasure Vault',
  ])
}

function supportedLand(card: Card): Card {
  const definition = getCardLandRulesDefinition(card)
  return { ...card, ...(definition ? { landRulesDefinition: definition } : {}) }
}

describe('token creation, vehicle/prepared actions, and land manipulation lands', () => {
  it('compiles every Commander-legal Oracle profile for all nine lands', async () => {
    const profiles = await loadLandProfiles()
    const supportedNames = new Set<string>()
    const failures: string[] = []
    for (const card of profiles) {
      supportedNames.add(card.name)
      const definition = getCardLandRulesDefinition(card)
      if (!definition) {
        failures.push(`${card.name}: ${card.oracle_text}`)
        continue
      }
      if (card.name === 'Deserted Temple'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) => programHasOp(instruction, 'untap')))) {
        failures.push(`${card.name}: target-land untap ability is missing`)
      }
      if (card.name === 'Hexhaven Dueling Arena'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.sorcerySpeed === true
          && ability.targetAttackedThisTurn === true
          && ability.targetMustHavePreparedKeyword === true
          && ability.instructions?.some((instruction) => JSON.stringify(instruction).includes('"designation":"prepared"')))) {
        failures.push(`${card.name}: attacked-creature prepare ability is missing`)
      }
      if (card.name === 'Junktown'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.tokenName === 'Junk'
              && instruction.count === 3))) {
        failures.push(`${card.name}: Junk creation ability is missing`)
      }
      if (card.name === 'Hall of Tagsin'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.tokenName === 'Powerstone'
            && instruction.tapped === true))) {
        failures.push(`${card.name}: Powerstone creation ability is missing`)
      }
      if (card.name === 'The Shire'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.tokenName === 'Food')
          && ability.additionalPermanentCost?.action === 'tap'
          && ability.additionalPermanentCost.filter === 'creature')) {
        failures.push(`${card.name}: Food creation ability or creature-tap cost is missing`)
      }
      if (card.name === 'Heap Gate'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.tokenName === 'Treasure')
          && ability.additionalPermanentCost?.action === 'tap'
          && ability.additionalPermanentCost.filter === 'gate'
          && ability.additionalPermanentCost.count === 1)) {
        failures.push(`${card.name}: Treasure creation ability or untapped Gate cost is missing`)
      }
      if (card.name === 'Treasure Vault'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.instructions?.some((instruction) =>
            isCreateTokensInstruction(instruction) && instruction.tokenName === 'Treasure'
            && instruction.count === 'x')
          && ability.tokenCountX === true
          && ability.manaCostX === true
          && ability.manaCostXMultiplier === 2
          && ability.sacrificeSource === true)) {
        failures.push(`${card.name}: scalable Treasure creation ability is missing`)
      }
      if (card.name === 'Mech Hangar'
        && (!definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence' && ability.targetFilter === 'vehicle')
          || !definition.manaProductions?.flat().length)) {
        failures.push(`${card.name}: mana or Vehicle animation ability is missing`)
      }
      if (card.name === 'Secluded Starforge'
        && !definition.activatedAbilities?.some((ability) =>
          ability.kind === 'ruleSequence'
          && ability.additionalPermanentCost?.count === 'x'
          && ability.instructions?.some((instruction) =>
            (instruction.type === 'effectProgram' && JSON.stringify(instruction).includes('"stackX"'))
            || (instruction.type === 'targetPowerToughnessEffect' && instruction.power === 'x')))) {
        failures.push(`${card.name}: variable artifact tap ability is missing`)
      }
      if (card.name === 'Skycoach Waypoint'
        && !definition.activatedAbilities?.some((ability) =>
          ability.instructions?.some((instruction) => JSON.stringify(instruction).includes('"designation":"prepared"')))) {
        failures.push(`${card.name}: prepare ability is missing`)
      }
      if (card.name === 'Unstable Frontier'
        && !definition.activatedAbilities?.some((ability) =>
          JSON.stringify(ability.instructions ?? []).includes('"bind":"landType"'))) {
        failures.push(`${card.name}: basic-land-type choice is missing`)
      }
    }
    expect([...supportedNames].sort()).toEqual([...landNames].sort())
    expect(profiles.filter((card) =>
      ['Hall of Tagsin', 'Heap Gate', 'The Shire', 'Treasure Vault'].includes(card.name)))
      .toHaveLength(25)
    for (const card of profiles.filter((profile) =>
      ['Hall of Tagsin', 'Heap Gate', 'The Shire', 'Treasure Vault'].includes(profile.name))) {
      const expectedToken = card.name === 'Hall of Tagsin'
        ? 'Powerstone'
        : card.name === 'The Shire' ? 'Food' : 'Treasure'
      expect(card.tokens.some((token: Record<string, unknown>) =>
        token.name === expectedToken && typeof token.scryfall_uri === 'string')).toBe(true)
    }
    expect(profiles.length).toBeGreaterThan(landNames.length)
    expect(failures).toEqual([])
  })

  it('untaps a targeted land and marks an eligible creature prepared', async () => {
    const profiles = await loadLandProfiles()
    const deserted = supportedLand(profiles.find((card) => card.name === 'Deserted Temple')!)
    const hexhaven = supportedLand(profiles.find((card) => card.name === 'Hexhaven Dueling Arena')!)
    const skycoach = supportedLand(profiles.find((card) => card.name === 'Skycoach Waypoint')!)
    const seat = createSeat()
    const state = createTurnState()
    const targetLand = createCard('target-land', 'Tapped Land', 'Land', '', { rotation: 90 })
    const ineligibleCreature = createCard(
      'ineligible-creature', 'Ineligible Creature', 'Creature — Human',
    )
    const eligibleCreature = createCard('eligible-creature', 'Eligible Creature', 'Creature — Human', '', {
      ownerSeatId: seat.id,
      keywords: ['Prepared'],
    })
    seat.manaCounters.colorless = 6
    seat.battlefieldCards.push(
      deserted, hexhaven, skycoach, targetLand, ineligibleCreature, eligibleCreature,
    )
    state.attackedCardIdsThisTurn.push(ineligibleCreature.id, eligibleCreature.id)

    expect(activateLandAbility([seat], state, seat.id, deserted.id, 0, targetLand.id).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(targetLand.rotation).toBe(0)
    expect(seat.graveyardCards).toHaveLength(0)

    expect(activateLandAbility([seat], state, seat.id, hexhaven.id, 0, ineligibleCreature.id))
      .toMatchObject({ ok: false })
    expect(activateLandAbility([seat], state, seat.id, hexhaven.id, 0, eligibleCreature.id).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(eligibleCreature.prepared).toBe(true)

    expect(activateLandAbility([seat], state, seat.id, skycoach.id, 0, eligibleCreature.id).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
  })

  it('creates three Junk tokens and uses one to play an exiled land this turn', async () => {
    const profiles = await loadLandProfiles()
    const junktown = supportedLand(profiles.find((card) => card.name === 'Junktown')!)
    const seat = createSeat()
    const state = createTurnState()
    const forest = createCard('forest', 'Forest', 'Basic Land — Forest', '', {
      produced_mana: ['G'],
    })
    seat.manaCounters.red = 1
    seat.manaCounters.colorless = 4
    seat.battlefieldCards.push(junktown)
    seat.mainDeck = [forest]
    seat.deckCount = 1

    expect(activateLandAbility([seat], state, seat.id, junktown.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    const junkTokens = seat.battlefieldCards.filter((card) => card.name === 'Junk')
    expect(junkTokens).toHaveLength(3)
    expect(getCardActivatedAbilityDefinition(junkTokens[0])).not.toBeNull()

    expect(activateLandAbility([seat], state, seat.id, junkTokens[0].id).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.some((card) => card.id === junkTokens[0].id)).toBe(false)
    expect(seat.exileCards[0]).toMatchObject({
      id: forest.id,
      landImpulsePermission: {
        kind: 'play',
        duration: 'endOfCurrentTurn',
        controllerSeatId: seat.id,
      },
    })

    expect(playBasicLand(
      [seat], state, seat.id, forest.id, { sourceZone: 'landImpulse' },
    )).toMatchObject({ ok: true })
    expect(seat.battlefieldCards.some((card) => card.id === forest.id)).toBe(true)
  })

  it('creates a tapped Powerstone at Hall of Tagsin and a Food at The Shire', async () => {
    const profiles = await loadLandProfiles()
    const hall = supportedLand(profiles.find((card) => card.name === 'Hall of Tagsin')!)
    const shire = supportedLand(profiles.find((card) => card.name === 'The Shire')!)
    const seat = createSeat()
    const state = createTurnState()
    const creature = createCard('shire-creature', 'Shire Creature', 'Creature — Human')
    seat.manaCounters.colorless = 5
    seat.manaCounters.green = 1
    seat.battlefieldCards.push(hall, shire, creature)

    const powerstoneAbilityIndex = hall.landRulesDefinition?.activatedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        isCreateTokensInstruction(instruction) && instruction.tokenName === 'Powerstone')) ?? -1
    expect(powerstoneAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility([seat], state, seat.id, hall.id, powerstoneAbilityIndex).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.name === 'Powerstone')).toMatchObject({
      isToken: true,
      rotation: 90,
    })

    const foodAbilityIndex = shire.landRulesDefinition?.activatedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        isCreateTokensInstruction(instruction) && instruction.tokenName === 'Food')) ?? -1
    expect(foodAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      [seat],
      state,
      seat.id,
      shire.id,
      foodAbilityIndex,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [creature.id],
    ).ok).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.find((card) => card.name === 'Food')).toMatchObject({
      isToken: true,
    })
  })

  it('requires an untapped Gate to create a Treasure at Heap Gate', async () => {
    const profiles = await loadLandProfiles()
    const heapGate = supportedLand(profiles.find((card) => card.name === 'Heap Gate')!)
    const seat = createSeat()
    const opponent = createSeat()
    opponent.id = 2
    const state = createTurnState()
    const plainLand = createCard('plain-land', 'Plain Land', 'Land')
    const tappedGate = createCard('tapped-gate', 'Tapped Gate', 'Land — Gate', '', { rotation: 90 })
    const opponentGate = createCard('opponent-gate', 'Opponent Gate', 'Land — Gate')
    const gate = createCard('gate', 'Gate', 'Land — Gate')
    const abilityIndex = heapGate.landRulesDefinition?.activatedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        isCreateTokensInstruction(instruction) && instruction.tokenName === 'Treasure')) ?? -1
    seat.manaCounters.colorless = 2
    seat.battlefieldCards.push(heapGate, plainLand, tappedGate, gate)
    opponent.battlefieldCards.push(opponentGate)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      [seat, opponent], state, seat.id, heapGate.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [plainLand.id],
    ).ok).toBe(false)
    expect(activateLandAbility(
      [seat, opponent], state, seat.id, heapGate.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [tappedGate.id],
    ).ok).toBe(false)
    expect(activateLandAbility(
      [seat, opponent], state, seat.id, heapGate.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [opponentGate.id],
    ).ok).toBe(false)
    expect(seat.manaCounters.colorless).toBe(2)
    expect(heapGate.rotation).toBe(0)
    expect(gate.rotation).toBe(0)

    expect(activateLandAbility(
      [seat, opponent], state, seat.id, heapGate.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [gate.id],
    ).ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(1)
    expect(heapGate.rotation).toBe(90)
    expect(gate.rotation).toBe(90)
    expect(resolveTopOfStack([seat, opponent], state).ok).toBe(true)
    expect(seat.battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(1)

    expect(getCardLandRulesDefinition({
      ...heapGate,
      oracle_text: heapGate.oracle_text.replace(
        'Tap an untapped Gate you control',
        'Tap an untapped Gate an opponent controls',
      ),
    })).toBeNull()
  })

  it('pays {X}{X} and creates X catalogued Treasure tokens at Treasure Vault', async () => {
    const profiles = await loadLandProfiles()
    const treasureVault = supportedLand(profiles.find((card) => card.name === 'Treasure Vault')!)
    const seat = createSeat()
    const state = createTurnState()
    const abilityIndex = treasureVault.landRulesDefinition?.activatedAbilities?.findIndex((ability) =>
      ability.instructions?.some((instruction) =>
        isCreateTokensInstruction(instruction) && instruction.tokenName === 'Treasure')) ?? -1
    seat.manaCounters.colorless = 79
    seat.battlefieldCards.push(treasureVault)

    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(
      [seat], state, seat.id, treasureVault.id, abilityIndex, undefined, 40,
    ).ok).toBe(false)
    expect(treasureVault.rotation).toBe(0)
    expect(seat.battlefieldCards).toContain(treasureVault)
    expect(seat.manaCounters.colorless).toBe(79)

    seat.manaCounters.colorless = 80
    expect(activateLandAbility(
      [seat], state, seat.id, treasureVault.id, abilityIndex, undefined, 40,
    ).ok).toBe(true)
    expect(seat.manaCounters.colorless).toBe(0)
    expect(seat.battlefieldCards).not.toContain(treasureVault)
    expect(seat.graveyardCards).toContain(treasureVault)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(40)

    const zeroSeat = createSeat()
    const zeroState = createTurnState()
    const zeroVault = supportedLand(profiles.find((card) => card.name === 'Treasure Vault')!)
    zeroSeat.battlefieldCards.push(zeroVault)
    expect(activateLandAbility(
      [zeroSeat], zeroState, zeroSeat.id, zeroVault.id, abilityIndex, undefined, 0,
    ).ok).toBe(true)
    expect(resolveTopOfStack([zeroSeat], zeroState).ok).toBe(true)
    expect(zeroSeat.battlefieldCards.filter((card) => card.name === 'Treasure')).toHaveLength(0)

    const excessiveSeat = createSeat()
    const excessiveState = createTurnState()
    const excessiveVault = supportedLand(profiles.find((card) => card.name === 'Treasure Vault')!)
    excessiveSeat.battlefieldCards.push(excessiveVault)
    expect(activateLandAbility(
      [excessiveSeat], excessiveState, excessiveSeat.id, excessiveVault.id,
      abilityIndex, undefined, 500,
    ).ok).toBe(false)
    expect(excessiveSeat.battlefieldCards).toContain(excessiveVault)
    expect(getCardLandRulesDefinition({
      ...treasureVault,
      oracle_text: treasureVault.oracle_text.replace('{X}{X}, {T}, Sacrifice this land: ', '{T}: '),
    })).toBeNull()
  })

  it('restricts Mech Hangar mana to Pilot or Vehicle spells', async () => {
    const profiles = await loadLandProfiles()
    const hangar = supportedLand(profiles.find((card) => card.name === 'Mech Hangar')!)
    const seat = createSeat()
    const state = createTurnState()
    seat.battlefieldCards.push(hangar)
    const manaAbilities = getLandManaAbilityOptions(hangar, [seat], state)
    const restrictedOptionIndex = manaAbilities.findIndex((option) =>
      option.spellRestriction === 'pilot-or-vehicle')
    expect(restrictedOptionIndex).toBeGreaterThanOrEqual(0)
    const restrictedManaColor = manaAbilities[restrictedOptionIndex].colors[0]
    expect(tapBasicLandForMana(
      [seat], state, seat.id, hangar.id, restrictedManaColor, restrictedOptionIndex,
    ).ok).toBe(true)
    expect(seat.restrictedManaCounters?.['pilot-or-vehicle']?.[restrictedManaColor]).toBe(1)
    expect(getManaPayment(seat, { generic: 1 })).toBeNull()
    expect(getManaPayment(seat, { generic: 1 }, 'pilot-or-vehicle')).not.toBeNull()
  })

  it('taps X artifacts for X power and creates the Robot token', async () => {
    const profiles = await loadLandProfiles()
    const starforge = supportedLand(profiles.find((card) => card.name === 'Secluded Starforge')!)
    const seat = createSeat()
    const state = createTurnState()
    const target = createCard('target', 'Target Creature', 'Creature — Human', '', {
      power: '1',
      toughness: '1',
    })
    const artifactA = createCard('artifact-a', 'Artifact A', 'Artifact')
    const artifactB = createCard('artifact-b', 'Artifact B', 'Artifact')
    seat.manaCounters.colorless = 7
    seat.battlefieldCards.push(starforge, target, artifactA, artifactB)

    expect(activateLandAbility(
      [seat], state, seat.id, starforge.id, 0, target.id, 2, undefined, undefined,
      undefined, undefined, undefined, undefined, [artifactA.id, artifactB.id],
    ).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(artifactA.rotation).toBe(90)
    expect(artifactB.rotation).toBe(90)
    expect(deriveCardCharacteristics(target, state.continuousEffects, [seat], state).power).toBe(3)

    starforge.rotation = 0
    expect(activateLandAbility([seat], state, seat.id, starforge.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.battlefieldCards).toContainEqual(expect.objectContaining({
      name: 'Robot',
      type_line: 'Token Artifact Creature — Robot',
      // The catalog's Robot token (its stats are strings, as Scryfall writes them).
      power: '2',
      toughness: '2',
    }))
  })

  it('changes a target land subtype and grants its intrinsic mana ability until end of turn', async () => {
    const profiles = await loadLandProfiles()
    const frontier = supportedLand(profiles.find((card) => card.name === 'Unstable Frontier')!)
    const seat = createSeat()
    const state = createTurnState()
    const target = createCard('target-land', 'Target Land', 'Land — Forest Desert')
    seat.battlefieldCards.push(frontier, target)

    expect(activateLandAbility([seat], state, seat.id, frontier.id, 0, target.id))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      turnState: { pendingKeywordChoice: { kind: 'effect-decision', decision: { type: 'chooseOption' } } },
    })
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'Island' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(target, state.continuousEffects, [seat], state).typeLine)
      .toBe('Land — Desert Island')
    expect(getLandManaOptions(target, [seat], state)).toContain('blue')
  })
})
