import { describe, expect, it } from 'vitest'
import { cardHasRule, getCardRuleDefinition, getCardRuleStatics } from '../server/card-rules.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { flattenActivated, flattenEffect, flattenKeyword, flattenLand, flattenSpell, flattenTrigger, landHasRule, normalizeActivated, normalizeKeyword, normalizeLand, normalizeSpell, normalizeTrigger, storedEffect, surfacesFromDefinition, toUnifiedDefinition, triggersFromZone } from '../server/engine/card-definition.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

describe('unified card definitions', () => {
  it('puts abilities on the card and on faces by kind', () => {
    const definition = toUnifiedDefinition({
      rule: { triggeredAbilities: [{ eventType: 'x' }], someValue: 2 },
      spell: { speed: 'instant' },
      activated: { activatedAbilities: [{ kind: 'ruleSequence' }] },
      land: [null],
    })
    expect(definition).toEqual({
      abilities: [{ kind: 'triggered', event: { type: 'x' } }, { kind: 'activated', body: { kind: 'ruleSequence' } }],
      faces: [{ abilities: [{ kind: 'spell', body: { speed: 'instant' } }] }],
      properties: { someValue: 2 },
    })
  })

  it('gives a trigger an event pattern and requirements, and converts back', () => {
    const flat = { eventType: 'damage-dealt', filterCardId: 'sourceCard', filterCombatDamage: true,
      requiresControllerTurn: true, label: 'Hit', instructions: [], triggerFromGraveyard: true, targetKind: 'creature',
      optionalTarget: true, targetController: 'opponent', interveningIf: { fact: 'yourTurn' } }
    expect(normalizeTrigger(flat)).toEqual({ event: { type: 'damage-dealt', cardId: 'sourceCard', combatDamage: true },
      requires: { controllerTurn: true }, label: 'Hit', effect: [], zones: ['graveyard'],
      target: { kind: 'creature', optional: true, controller: 'opponent' }, condition: { fact: 'yourTurn' } })
    expect(normalizeTrigger(normalizeTrigger(flat))).toEqual(normalizeTrigger(flat))
    expect(flattenTrigger(normalizeTrigger(flat))).toEqual(flat)
    const program = { when: { event: 'x' }, program: [] }
    expect(normalizeTrigger(program)).toBe(program)
  })

  it('gives an activated ability its restrictions, and converts back', () => {
    const flat = { kind: 'ruleSequence', manaCost: { generic: 1 }, sacrificeSource: false, sorcerySpeed: true, activationZone: 'graveyard',
      oncePerTurn: true, anyPlayerMayActivate: true, requiresControllerTurn: true,
      activationCondition: { type: 'emptyHand' }, targetKind: 'creature', multipleTargets: true,
      secondTargetFilter: 'land', manaAbility: true, manaChoice: 'color', instructions: [] }
    const ability = normalizeActivated(flat)
    expect(ability).toEqual({ kind: 'ruleSequence', effect: [], cost: { mana: { generic: 1 }, sacrificeSource: false },
      target: { kind: 'creature', multiple: true, secondFilter: 'land' }, mana: { ability: true, choice: 'color' },
      restrictions: { sorcerySpeed: true, zone: 'graveyard', oncePerTurn: true, anyPlayer: true, controllerTurn: true,
        condition: { type: 'emptyHand' } } })
    expect(normalizeActivated(ability)).toBe(ability)
    expect(flattenActivated(ability)).toEqual(flat)
    const definition = toUnifiedDefinition({ rule: null, spell: null, activated: { activatedAbilities: [flat] }, land: [null] })
    expect(definition.abilities).toEqual([{ kind: 'activated', restrictions: ability.restrictions, cost: ability.cost,
      target: ability.target, mana: ability.mana, effect: [], body: { kind: 'ruleSequence' } }])
    expect(surfacesFromDefinition(definition).activated.activatedAbilities).toEqual([flat])
  })

  it('gives land rules one entry per mana production, and converts back', () => {
    const flat = { manaProductions: [['G'], ['U', 'R']], manaProductionCosts: [null, { generic: 1 }],
      manaProductionTapCosts: [true, false], manaProductionSacrificeSources: [false, true],
      manaProductionChosenColor: true, entry: { kind: 'tapped' } }
    const land = normalizeLand({ ...flat, manaProductionChoices: [null, null] })
    expect(land).toEqual({ rules: [], onEntry: {}, entry: { kind: 'tapped' }, producesChosenColor: true, productions: [{ produces: ['G'] },
      { produces: ['U', 'R'], cost: { generic: 1 }, tapCost: false, sacrificeSource: true }] })
    expect(normalizeLand(land)).toBe(land)
    expect(flattenLand(land)).toMatchObject({ ...flat, manaProductionChoices: [null, null], manaProductionExerts: [false, false] })
    expect(normalizeLand({ manaProductions: [] }).productions).toEqual([])
    expect(normalizeLand({ entry: { kind: 'tapped' } }).productions).toBeUndefined()
    expect(normalizeLand({ manaProductions: [['G']], manaProductionCosts: [] }).invalidProductions).toBe(true)
    const definition = toUnifiedDefinition({ rule: null, spell: null, activated: null, land: [flat] })
    expect(definition.faces[0].abilities).toEqual([{ kind: 'land', entry: { kind: 'tapped' }, productions: land.productions,
      body: { producesChosenColor: true } }])
    expect(surfacesFromDefinition(definition).land).toEqual([flattenLand(land)])
  })

  it('stores the abilities in land rules in their own schema forms', () => {
    const flat = { entry: { kind: 'tapped' },
      activatedAbilities: [{ kind: 'ruleSequence', tapCost: true, sacrificeDesertCost: 1, instructions: [] }],
      triggeredAbilities: [{ eventType: 'upkeep-begins', filterSeatId: 'controller', instructions: [] }],
      triggeredAbility: { eventType: 'permanent-entered', label: 'Enters', instructions: [] } }
    const definition = toUnifiedDefinition({ rule: null, spell: null, activated: null, land: [flat] })
    expect(definition.faces[0].abilities).toEqual([{
      kind: 'land', entry: { kind: 'tapped' }, body: {},
      activated: [{ kind: 'activated', cost: { tap: true, sacrificeDesert: 1 }, effect: [], body: { kind: 'ruleSequence' } }],
      triggers: [{ kind: 'triggered', event: { type: 'upkeep-begins', seatId: 'controller' }, effect: [] }],
      trigger: { kind: 'triggered', event: { type: 'permanent-entered' }, label: 'Enters', effect: [] },
    }])
    expect(surfacesFromDefinition(definition).land).toEqual([flat])
  })

  it('separates a land\'s entry rules and rule flags', () => {
    const flat = { chooseColorOnEntry: true, chooseColorExcluding: 'black', sacrificeSwampOnEntry: true,
      cantBeBlocked: true, gatesEnterUntapped: true, disguiseCost: { generic: 3 } }
    const land = normalizeLand(flat)
    expect(land).toEqual({ rules: ['cantBeBlocked', 'gatesEnterUntapped'], disguiseCost: { generic: 3 },
      onEntry: { chooseColor: true, chooseColorExcluding: 'black', sacrificeSwamp: true } })
    expect(flattenLand(land)).toEqual(flat)
    expect([landHasRule(flat, 'cantBeBlocked'), landHasRule(land, 'cantBeBlocked'), landHasRule(land, 'mayhemLandPlay'),
      landHasRule(null, 'cantBeBlocked')]).toEqual([true, true, false, false])
    const definition = toUnifiedDefinition({ rule: null, spell: null, activated: null, land: [flat] })
    expect(definition.faces[0].abilities).toEqual([{ kind: 'land', rules: land.rules, onEntry: land.onEntry,
      body: { disguiseCost: { generic: 3 } } }])
    expect(surfacesFromDefinition(definition).land).toEqual([flat])
  })

  it('gives a spell its cost and ways to cast it, and converts back', () => {
    const flat = { speed: 'sorcery', manaCost: { generic: 2 }, variableManaCost: true, flashbackCost: { red: 1 },
      blitzCost: { black: 1 }, blitzLifePayment: 2, targetKind: 'creature', kickerInstructions: [{ type: 'x' }], instructions: [] }
    const spell = normalizeSpell(flat)
    expect(spell).toMatchObject({ speed: 'sorcery', cost: { mana: { generic: 2 }, x: true }, effect: [],
      target: { kind: 'creature' }, effects: { kicker: [{ type: 'x' }] },
      castOptions: { flashback: { red: 1 }, blitz: { black: 1 }, blitzLifePayment: 2 } })
    expect(normalizeSpell(spell)).toBe(spell)
    expect(flattenSpell(spell)).toEqual(flat)
    const definition = toUnifiedDefinition({ rule: null, spell: flat, activated: null, land: [null] })
    expect(definition.faces[0].abilities[0]).toMatchObject({ kind: 'spell', cost: spell.cost, castOptions: spell.castOptions })
    expect(definition.faces[0].abilities[0]).toMatchObject({ target: spell.target, effect: [], effects: spell.effects })
    expect(definition.faces[0].abilities[0].body).toEqual({ speed: 'sorcery' })
    expect(surfacesFromDefinition(definition).spell).toEqual(flat)
  })

  it('gives a spell its face, permanent and static groups', () => {
    const flat = { speed: 'sorcery', manaCost: {}, instructions: [], permanentType: 'creature', aura: true, modular: 2,
      roomSpell: true, roomDoorIndex: 1, skipUntapStep: true, additionalLandPlays: 1, rebound: true }
    const spell = normalizeSpell(flat)
    expect(spell).toMatchObject({ face: { room: true, roomDoor: 1 }, permanent: { type: 'creature', aura: true, modular: 2 },
      statics: { skipUntapStep: true, additionalLandPlays: 1 }, traits: { rebound: true } })
    expect(flattenSpell(spell)).toEqual(flat)
    const stored = toUnifiedDefinition({ rule: null, spell: flat, activated: null, land: [null] }).faces[0].abilities[0]
    expect(stored.body).toEqual({ speed: 'sorcery' })
    expect(stored.traits).toEqual({ rebound: true })
  })

  it('gives a keyword ability its groups, and converts back', () => {
    const equip = { keyword: 'Equip', sourceZone: 'battlefield', manaCost: { generic: 2 }, sorcerySpeed: true,
      targetController: 'opponent', powerBonus: 1, grantedKeywords: ['Flying'],
      grantedTriggeredAbilities: [{ eventType: 'creature-attacks', instructions: [] }] }
    const cycling = { keyword: 'Plainscycling', sourceZone: 'hand', manaCost: { generic: 2 }, landType: 'Plains',
      searchKind: 'land-subtype', searchValue: 'Plains', searchLabel: 'Plains' }
    const exhaust = [{ manaCost: { generic: 1 }, instructions: [] }, { manaCost: { red: 1 }, instructions: [] }]
    const normalized = normalizeKeyword('equip', equip)
    expect(normalized).toMatchObject({ name: 'Equip', zone: 'battlefield', cost: { mana: { generic: 2 } },
      restrictions: { sorcerySpeed: true }, target: { controller: 'opponent' },
      attached: { powerBonus: 1, grantedKeywords: ['Flying'] } })
    expect(normalizeKeyword('equip', normalized)).toBe(normalized)
    expect(flattenKeyword(normalized)).toEqual(equip)
    expect(normalizeKeyword('plainscycling', cycling).search).toEqual({ kind: 'land-subtype', value: 'Plains', label: 'Plains', landType: 'Plains' })
    const keywordAbilities = { equip, plainscycling: cycling, exhaust }
    const definition = toUnifiedDefinition({ rule: { keywordAbilities }, spell: null, activated: null, land: [null] })
    expect(definition.abilities[0].attached.grantedTriggeredAbilities).toEqual([{ kind: 'triggered', event: { type: 'creature-attacks' }, effect: [] }])
    expect(definition.abilities[2].variants).toHaveLength(2)
    expect(surfacesFromDefinition(definition).rule.keywordAbilities).toEqual(keywordAbilities)
  })

  it('stores continuous and replacement effects by schema name, and converts back', () => {
    const continuous = { targetSelector: 'creaturesOfSubtypeYouControl', layer: 'ability', requiredSubtype: 'Cleric',
      requiredSourceCounterType: 'charge', requiredSourceCounterAtLeast: 8, operation: { type: 'addKeyword', keyword: 'Flying' },
      counterType: 'divinity' }
    const replacement = { eventType: 'damage', filterEventController: 'opponent', targetSelector: 'sourceController',
      playerDamageOnly: true, requiresCreatureDamageSource: true, addAmount: 2, operation: { type: 'modifyAmount' } }
    expect(storedEffect('static', continuous)).toEqual({ kind: 'static', affects: 'creaturesOfSubtypeYouControl', layer: 'ability',
      operation: continuous.operation, filter: { subtype: 'Cleric' }, source: { counterType: 'charge', counterAtLeast: 8 },
      body: { counterType: 'divinity' } })
    expect(storedEffect('replacement', replacement)).toEqual({ kind: 'replacement', affects: 'sourceController', addAmount: 2,
      operation: replacement.operation, event: { type: 'damage', controller: 'opponent' },
      requires: { playerDamageOnly: true, creatureDamageSource: true } })
    expect(flattenEffect(storedEffect('static', continuous))).toEqual(continuous)
    expect(flattenEffect(storedEffect('replacement', replacement))).toEqual(replacement)
    const rule = { prohibitsCycling: true, continuousEffects: [continuous], replacementEffects: [replacement] }
    const surfaces = surfacesFromDefinition(toUnifiedDefinition({ rule, spell: null, activated: null, land: [null] }))
    expect(surfaces.rule).toEqual({ continuousEffects: [continuous], replacementEffects: [replacement] })
    expect(surfaces.ruleStatics).toEqual(['prohibitsCycling'])
  })

  it('does not store copies of the spell and land rules or name labels', () => {
    const rule = { cardName: 'X', cardId: 'id', spell: { speed: 'sorcery' }, land: { entry: { kind: 'tapped' } },
      faceLandRules: [null], maximumHandSize: 3 }
    const definition = toUnifiedDefinition({ rule, spell: null, activated: null, land: [null] })
    expect(definition.properties).toEqual({ ruleOrigin: 'legacy', maximumHandSize: 3 })
    expect(toUnifiedDefinition({ rule: { spell: {} }, spell: null, activated: null, land: [null] }).properties).toEqual({})
    expect(surfacesFromDefinition(toUnifiedDefinition({ rule: { land: {} }, spell: null, activated: null, land: [null] })).rule).toEqual({})
  })

  it('tells which zones a trigger triggers from', () => {
    const graveyard = normalizeTrigger({ eventType: 'x', triggerFromGraveyard: true })
    const anywhere = normalizeTrigger({ eventType: 'x', triggerFromAnyZone: true })
    expect(triggersFromZone(graveyard, 'graveyard')).toBe(true)
    expect(triggersFromZone(graveyard, 'exile')).toBe(false)
    expect(triggersFromZone(anywhere, 'hand')).toBe(true)
    expect(triggersFromZone({ when: {}, program: [] }, 'hand')).toBe(false)
  })

  it('stores a rule flag as a rule-modifying static and reads it back', () => {
    const definition = toUnifiedDefinition({ rule: { prohibitsCycling: true }, spell: null, activated: null, land: [null] })
    expect(definition.abilities).toEqual([{ kind: 'static', rule: 'prohibitsCycling' }])
    expect(definition.properties).toEqual({})
    const surfaces = surfacesFromDefinition(definition)
    expect(surfaces.ruleStatics).toEqual(['prohibitsCycling'])
    expect(surfaces.rule).toEqual({})
    expect(toUnifiedDefinition(surfaces)).toEqual(definition)
  })

  it('answers rule statics for a stored card, and for a Sculpting Steel copy of it', async () => {
    const name = "Library of Leng"
    const cards = await loadCommanderCardMap([name])
    const card = { ...cards.get(name), id: 'leng' }
    expect(getStoredCardDefinition(card).abilities).toContainEqual({ kind: 'static', rule: 'noMaximumHandSize' })
    expect(getCardRuleDefinition(card)?.noMaximumHandSize).toBeUndefined()
    expect(cardHasRule(card, 'noMaximumHandSize')).toBe(true)
    expect(cardHasRule(card, 'prohibitsCycling')).toBe(false)
    const steel = { name: 'Sculpting Steel', type_line: 'Artifact', oracle_text: '', sculptingSteelCopied: true,
      copiedCardRuleStatics: getCardRuleStatics(card) }
    expect(cardHasRule(steel, 'noMaximumHandSize')).toBe(true)
  })
})
