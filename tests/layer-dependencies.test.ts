import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
// Registers the engine's filters for static abilities with `affected`.
import '../server/engine/index.mjs'
import { deriveCardCharacteristics, getLandManaOptions, getStaticAbilityActivationRestriction, hasLostAllAbilities } from '../server/rules-characteristics.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { toStaticEffects } from '../server/engine/abilities.mjs'

const permanent = (id: string, typeLine: string, extra = {}) => ({
  id, name: id, type_line: typeLine, ownerSeatId: 1, keywords: [], colors: [], power: '2', toughness: '2',
  ...extra,
})

const seatWith = (...cards: object[]) => [{ id: 1, battlefieldCards: cards }]

const effect = (timestamp: number, fields: object) => ({
  id: `effect-${timestamp}`, timestamp, duration: 'permanent', controllerSeatId: 1, ...fields,
})

describe('layer system: applicability and dependency (613.6-613.8)', () => {
  it('applies a later-layer effect to an object an earlier layer changed', () => {
    const land = permanent('animated-land', 'Land')
    const seats = seatWith(land)
    const effects = [
      // An anthem for creatures you control (layer 7c), older than the
      // effect that makes the land a creature (layer 4).
      effect(1, { layer: 'powerToughnessModify', targetSelector: 'creaturesYouControl',
        operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } }),
      effect(2, { layer: 'type', targetCardId: land.id, operation: { type: 'addCardType', cardType: 'Creature' } }),
    ]
    const derived = deriveCardCharacteristics(land, effects, seats, { continuousEffects: effects })
    expect(derived.typeLine).toMatch(/Creature/)
    expect(derived.power).toBe(3)
    expect(derived.toughness).toBe(3)
  })

  it('applies an effect after the effect it depends on, regardless of timestamps (613.8a)', () => {
    const creature = permanent('becomes-land', 'Creature — Bear')
    const seats = seatWith(creature)
    // "Each land is a Swamp in addition" is older than the effect that
    // makes the creature a land. Applying the newer effect changes what the
    // older one applies to, so the older one waits.
    const swamps = effect(1, { layer: 'type', targetSelector: 'allLands',
      operation: { type: 'addLandSubtype', subtype: 'Swamp' } })
    const becomesLand = effect(2, { layer: 'type', targetCardId: creature.id,
      operation: { type: 'addCardType', cardType: 'Land' } })
    for (const effects of [[swamps, becomesLand], [becomesLand, swamps]]) {
      const derived = deriveCardCharacteristics(creature, effects, seats, { continuousEffects: effects })
      expect(derived.typeLine).toMatch(/Land/)
      expect(derived.typeLine).toMatch(/Swamp/)
    }
  })

  it('orders engine static abilities by dependency too', () => {
    const creature = permanent('gains-flying', 'Creature — Bird')
    const seats = seatWith(creature)
    // "Creatures with flying have vigilance" is older than the effect that
    // gives this creature flying.
    const vigilance = effect(1, { layer: 'ability', affected: { types: ['Creature'], hasKeyword: 'Flying' },
      sourceCardId: creature.id, operation: { type: 'addKeyword', keyword: 'Vigilance' } })
    const flying = effect(2, { layer: 'ability', targetCardId: creature.id,
      operation: { type: 'addKeyword', keyword: 'Flying' } })
    const derived = deriveCardCharacteristics(creature, [vigilance, flying], seats,
      { continuousEffects: [vigilance, flying] })
    expect(derived.keywords).toEqual(expect.arrayContaining(['Flying', 'Vigilance']))
  })

  it('keeps timestamp order between effects that do not depend on each other (613.7)', () => {
    const land = permanent('retyped-land', 'Land — Forest')
    const seats = seatWith(land)
    const setType = (timestamp: number, typeLine: string) => effect(timestamp, { layer: 'type',
      targetCardId: land.id, operation: { type: 'setTypeLine', typeLine } })
    const effects = [setType(2, 'Land — Island'), setType(1, 'Land — Mountain')]
    const derived = deriveCardCharacteristics(land, effects, seats, { continuousEffects: effects })
    expect(derived.typeLine).toBe('Land — Island')
  })

  it('uses timestamp order inside a dependency loop (613.8b)', () => {
    const artifact = permanent('loop-artifact', 'Artifact')
    const land = permanent('loop-land', 'Land')
    const seats = seatWith(artifact, land)
    // Artifacts become lands; lands become artifacts. Each changes what the
    // other applies to (one through each permanent), so timestamps decide.
    const artifactsBecomeLands = effect(1, { layer: 'type', affected: { types: ['Artifact'] },
      sourceCardId: artifact.id, operation: { type: 'setTypeLine', typeLine: 'Land' } })
    const landsBecomeArtifacts = effect(2, { layer: 'type', affected: { types: ['Land'] },
      sourceCardId: artifact.id, operation: { type: 'setTypeLine', typeLine: 'Artifact' } })
    const effects = [landsBecomeArtifacts, artifactsBecomeLands]
    const derive = (card: object) => deriveCardCharacteristics(card, effects, seats, { continuousEffects: effects })
    // The artifact becomes a land, then (as a land) an artifact.
    expect(derive(artifact).typeLine).toBe('Artifact')
    // The land is not an artifact when the older effect applies; the newer
    // one makes it an artifact.
    expect(derive(land).typeLine).toBe('Artifact')
  })
})

describe('losing all abilities (layer 6)', () => {
  const lose = (timestamp: number, targetCardId: string) => effect(timestamp, { layer: 'ability', targetCardId,
    operation: { type: 'removeAllAbilities' } })
  const staticOf = (source: { id: string }, timestamp: number, fields: object) => effect(timestamp, {
    sourceCardId: source.id, isCardRuleEffect: true, duration: 'whileSourceOnBattlefield', ...fields })

  it('removes keywords and the permanent’s own static abilities; later grants still apply', () => {
    const lord = permanent('lord', 'Creature — Elf', { keywords: ['Flying'] })
    const elf = permanent('elf', 'Creature — Elf')
    const seats = seatWith(lord, elf)
    const effects = [
      staticOf(lord, 0, { layer: 'powerToughnessModify', targetSelector: 'otherCreaturesYouControl',
        operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } }),
      effect(1, { layer: 'ability', targetCardId: lord.id, operation: { type: 'addKeyword', keyword: 'Trample' } }),
      lose(2, lord.id),
      effect(3, { layer: 'ability', targetCardId: lord.id, operation: { type: 'addKeyword', keyword: 'Haste' } }),
    ]
    const turnState = { continuousEffects: effects }
    expect(deriveCardCharacteristics(lord, effects, seats, turnState).keywords).toEqual(['Haste'])
    expect(deriveCardCharacteristics(elf, effects, seats, turnState).power).toBe(2)
    expect(hasLostAllAbilities(lord, seats, turnState)).toBe(true)
    expect(hasLostAllAbilities(elf, seats, turnState)).toBe(false)
  })

  it('waits for an effect that removes the abilities of its source (613.8a existence)', () => {
    const source = permanent('granter', 'Creature — Bird')
    const other = permanent('other', 'Creature — Bear')
    const seats = seatWith(source, other)
    // The granter's static ability is older than the effect that removes
    // its abilities; it still does not apply.
    const effects = [
      staticOf(source, 1, { layer: 'ability', targetSelector: 'otherCreaturesYouControl',
        operation: { type: 'addKeyword', keyword: 'Flying' } }),
      lose(2, source.id),
    ]
    const derived = deriveCardCharacteristics(other, effects, seats, { continuousEffects: effects })
    expect(derived.keywords).not.toContain('Flying')
  })

  it('resolves Humility and Opalescence by timestamp, with 613.6 continuation', () => {
    const humility = permanent('humility', 'Enchantment', { power: undefined, toughness: undefined })
    const opalescence = permanent('opalescence', 'Enchantment', { power: undefined, toughness: undefined })
    const bear = permanent('bear', 'Creature — Bear', { keywords: ['Trample'] })
    const seats = seatWith(humility, opalescence, bear)
    // Opalescence-like: other non-Aura enchantments are creatures with base
    // 4/4 (the real card uses mana value). Humility-like: creatures lose all
    // abilities and are 1/1.
    const opal = (timestamp: number) => toStaticEffects({ affected: { types: ['Enchantment'], another: true },
      setPowerToughness: { power: 4, toughness: 4 } }, 'opalescence')
      .map((entry: object) => staticOf(opalescence, timestamp, entry))
      .concat(staticOf(opalescence, timestamp, { ability: 'opalescence', layer: 'type',
        affected: { types: ['Enchantment'], another: true }, operation: { type: 'addCardType', cardType: 'Creature' } }))
    const humble = (timestamp: number) => toStaticEffects({ affected: { types: ['Creature'] }, loseAllAbilities: true,
      setPowerToughness: { power: 1, toughness: 1 } }, 'humility')
      .map((entry: object) => staticOf(humility, timestamp, entry))
    const derive = (effects: object[]) => (card: object) =>
      deriveCardCharacteristics(card, effects, seats, { continuousEffects: effects })

    // Opalescence first: Humility (a creature now) applies to everything,
    // itself included, and its 1/1 comes last.
    const opalFirst = derive([...opal(1), ...humble(2)])
    expect(opalFirst(humility)).toMatchObject({ power: 1, toughness: 1, keywords: [] })
    expect(opalFirst(bear)).toMatchObject({ power: 1, toughness: 1, keywords: [] })
    // Opalescence affects only other enchantments: not a creature.
    expect(opalFirst(opalescence).power).toBeNull()

    // Humility first: Opalescence's 4/4 (begun in the type layer, so it
    // continues although Opalescence lost its abilities) comes last.
    const humilityFirst = derive([...humble(1), ...opal(2)])
    expect(humilityFirst(humility)).toMatchObject({ power: 4, toughness: 4 })
    expect(humilityFirst(bear)).toMatchObject({ power: 1, toughness: 1, keywords: [] })
  })

  it('turns off the triggered abilities of a permanent that lost them', () => {
    const frenzied = permanent('frenzied', 'Creature — Berserker', { keywords: ['Frenzy'],
      keywordValues: { Frenzy: 2 }, oracle_text: 'Frenzy 2' })
    const seats = [{ id: 1, battlefieldCards: [frenzied], graveyardCards: [], exileCards: [], handCards: [] }]
    const events = [{ type: 'attacker-unblocked', cardId: frenzied.id, seatId: 1 }]
    const triggersWith = (continuousEffects: object[]) =>
      flatBattlefieldTriggers(seats, events, { continuousEffects })
        .filter((ability: { sourceCardId?: string, eventType?: string }) =>
          ability.sourceCardId === frenzied.id && ability.eventType === 'attacker-unblocked')
    expect(triggersWith([])).toHaveLength(1)
    expect(triggersWith([lose(1, frenzied.id)])).toHaveLength(0)
  })

  it('leaves a permanent that lost its abilities nothing to activate, mana abilities included', () => {
    const land = permanent('frog-land', 'Basic Land — Forest')
    const seats = seatWith(land)
    expect(getStaticAbilityActivationRestriction(seats, land, true, { continuousEffects: [] })).toBeNull()
    expect(getStaticAbilityActivationRestriction(seats, land, true, { continuousEffects: [lose(1, land.id)] }))
      .toMatch(/lost all its abilities/)
  })

  it('applies Blood Moon before Urborg whatever their timestamps (305.7 and 613.8a)', () => {
    const urborg = permanent('urborg', 'Legendary Land')
    const forest = permanent('forest', 'Basic Land — Forest')
    const seats = seatWith(urborg, forest)
    const bloodMoon = (timestamp: number) => effect(timestamp, { layer: 'type', sourceCardId: 'blood-moon',
      affected: { types: ['Land'], not: { supertypes: ['Basic'] } },
      operation: { type: 'setBasicLandSubtype', subtype: 'Mountain' } })
    const urborgSwamps = (timestamp: number) => staticOf(urborg, timestamp, { layer: 'type', targetSelector: 'allLands',
      operation: { type: 'addLandSubtype', subtype: 'Swamp' } })
    for (const effects of [[urborgSwamps(1), bloodMoon(2)], [bloodMoon(1), urborgSwamps(2)]]) {
      const turnState = { continuousEffects: effects }
      expect(deriveCardCharacteristics(urborg, effects, seats, turnState).typeLine).toBe('Legendary Land — Mountain')
      expect(deriveCardCharacteristics(forest, effects, seats, turnState).typeLine).toBe('Basic Land — Forest')
      expect(hasLostAllAbilities(urborg, seats, turnState)).toBe(true)
      expect(hasLostAllAbilities(forest, seats, turnState)).toBe(false)
    }
  })

  it('leaves a land whose basic type was set only that type’s mana ability (305.7)', () => {
    const land = permanent('wastes-like', 'Land', { produced_mana: ['C'] })
    const seats = seatWith(land)
    const island = effect(1, { layer: 'type', targetCardId: land.id,
      operation: { type: 'setBasicLandSubtype', subtype: 'Island' } })
    expect(getLandManaOptions(land, seats, { continuousEffects: [] })).toEqual(['colorless'])
    expect(getLandManaOptions(land, seats, { continuousEffects: [island] })).toEqual(['blue'])
    expect(getStaticAbilityActivationRestriction(seats, land, true, { continuousEffects: [island] })).toBeNull()
    expect(getStaticAbilityActivationRestriction(seats, land, false, { continuousEffects: [island] }))
      .toMatch(/lost all its abilities/)
  })
})

describe('keyword triggers follow current keywords', () => {
  const prowessTriggers = (card: { id: string }, continuousEffects: object[]) => {
    const seats = [{ id: 1, battlefieldCards: [card], graveyardCards: [], exileCards: [], handCards: [] }]
    const events = [{ type: 'noncreature-spell-cast', seatId: 1, cardId: 'some-spell' }]
    return flatBattlefieldTriggers(seats, events, { continuousEffects })
      .filter((ability: { label?: string }) => ability.label?.endsWith('prowess'))
  }

  it('gives a granted keyword its trigger', () => {
    const monk = permanent('granted-monk', 'Creature — Human Monk')
    expect(prowessTriggers(monk, [])).toHaveLength(0)
    expect(prowessTriggers(monk, [effect(1, { layer: 'ability', targetCardId: monk.id,
      operation: { type: 'addKeyword', keyword: 'Prowess' } })])).toHaveLength(1)
  })

  it('drops the trigger of a removed keyword', () => {
    const monk = permanent('printed-monk', 'Creature — Human Monk', { keywords: ['Prowess'] })
    expect(prowessTriggers(monk, [])).toHaveLength(1)
    expect(prowessTriggers(monk, [effect(1, { layer: 'ability', targetCardId: monk.id,
      operation: { type: 'removeKeyword', keyword: 'Prowess' } })])).toHaveLength(0)
  })
})
