import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { legacy, animated } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { declareAttacker, advanceCombatStep } from '../server/combat-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const names = ['Altar of the Goyf', "Arcum's Sleigh", 'Chimeric Mass', 'Chimeric Sphere',
  'Crawlspace', 'Jade Statue', 'Mirror of the Forebears', 'Swinging Ship', 'Xanthic Statue']
const implemented = names.filter((name) => name !== 'Swinging Ship')

function makeTurn(step = 'precombatMain'): any {
  return { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, step, rulesEnabled: true,
    passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [], continuousEffects: [],
    replacementEffects: [], combatPhaseNumber: 1 }
}
function makeSeat(id = 1, overrides = {}): any {
  return { id, resumeToken: 'seat-' + id, lifeTotal: 40, manaCounters: { white: 0, blue: 0,
    black: 0, red: 0, green: 0, colorless: 0 }, mainDeck: [], deckCount: 0, handCards: [],
    handCount: 0, battlefieldCards: [], graveyardCards: [], graveyardCount: 0, exileCards: [],
    ...overrides }
}
function makeArtifact(id, name, oracle_text, cmc, mana_cost) {
  return { id, name, type_line: 'Artifact', cmc, mana_cost, colors: [], keywords: [],
    keywordValues: {}, keywordCosts: {}, oracle_text, card_faces: [], rotation: 0 }
}

describe('Artifact combat and transformation cohort', () => {
  it('audits every Commander-legal card and records the Attraction exclusion', async () => {
    const SQL = await initSqlJs()
    const db = new SQL.Database()
    const escaped = names.map((name) => "'" + name.replaceAll("'", "''") + "'").join(', ')
    const result = db.exec('SELECT id,name,type_line,cmc,mana_cost,colors,keywords,keyword_values,keyword_costs,oracle_text,produced_mana,card_faces,legalities FROM cards WHERE name IN (' + escaped + ')')
    const cards = new Map()
    try {
      for (const row of result[0]?.values ?? []) {
        const [id, name, type_line, cmc, mana_cost, colors, keywords, keywordValues,
          keywordCosts, oracle_text, produced_mana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal' || cards.has(name)) continue
        cards.set(name, { id, name, type_line, cmc: Number(cmc), mana_cost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text, produced_mana: JSON.parse(produced_mana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]') })
      }
    } finally { db.close() }
    expect([...cards.keys()].sort()).toEqual([...names].sort())
    for (const name of implemented) {
      const definition = getCardRuleDefinition(cards.get(name))
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
      expect(definition, name).toBeTruthy()
      for (const ability of [...(definition?.activatedAbilities ?? []), ...(definition?.triggeredAbilities ?? [])]) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), name + ': ' + instruction.type).toBe(true)
        }
      }
    }
    expect(getCardRuleDefinition(cards.get('Swinging Ship'))).toBeTruthy()
    expect(cards.get('Swinging Ship').type_line).toContain('Attraction')
  })

  it('puts X charge counters on Chimeric Mass and animates it with matching power and toughness', () => {
    const mass = makeArtifact('mass', 'Chimeric Mass', 'This artifact enters with X charge counters on it.', 0, '{X}')
    const player = makeSeat(1, { handCards: [mass], manaCounters: { white: 0, blue: 0, black: 0,
      red: 0, green: 0, colorless: 3 } })
    const state = makeTurn()
    expect(castSpell([player], state, 1, mass.id, getCardSpellDefinition(mass),
      {}, [], { xValue: 3 }).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    const permanent = player.battlefieldCards.find((card) => card.id === mass.id)
    expect(permanent?.chargeCounters).toBe(3)
    player.manaCounters.colorless = 1
    expect(activateLandAbility([player], state, 1, mass.id, 0).error).toBeUndefined()
    expect(state.stack[0]?.instructions).toContainEqual(animated())
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    expect(state.continuousEffects.map((effect) => effect.operation?.type))
      .toEqual(expect.arrayContaining(['setTypeLine', 'setPowerToughness']))
    expect(deriveCardCharacteristics(permanent, state.continuousEffects, [player], state))
      .toMatchObject({ typeLine: expect.stringContaining('Creature'), power: 3, toughness: 3 })
  })

  it('supports both Chimeric Sphere animation modes', () => {
    const sphere = makeArtifact('sphere', 'Chimeric Sphere', 'Animate modes', 3, '{3}')
    const player = makeSeat(1, { battlefieldCards: [sphere], manaCounters: { white: 0, blue: 0,
      black: 0, red: 0, green: 0, colorless: 4 } })
    const state = makeTurn()
    expect(activateLandAbility([player], state, 1, sphere.id, 0).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    let characteristics = deriveCardCharacteristics(sphere, state.continuousEffects, [player], state)
    expect(characteristics).toMatchObject({ power: 2, toughness: 1 })
    expect(characteristics.keywords).toContain('Flying')
    player.manaCounters.colorless = 2
    expect(activateLandAbility([player], state, 1, sphere.id, 1).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    characteristics = deriveCardCharacteristics(sphere, state.continuousEffects, [player], state)
    expect(characteristics).toMatchObject({ power: 3, toughness: 2 })
    expect(characteristics.keywords).not.toContain('Flying')
  })

  it('animates Jade Statue for combat and expires that effect at end of combat', () => {
    const statue = makeArtifact('jade', 'Jade Statue', 'Animate until end of combat', 4, '{4}')
    const player = makeSeat(1, { battlefieldCards: [statue], manaCounters: { white: 0, blue: 0,
      black: 0, red: 0, green: 0, colorless: 2 } })
    const state = makeTurn('declareBlockers')
    expect(activateLandAbility([player], state, 1, statue.id, 0).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    expect(deriveCardCharacteristics(statue, state.continuousEffects, [player], state))
      .toMatchObject({ power: 3, toughness: 6 })
    const after = advanceCombatStep([player], { ...state, step: 'endOfCombat', attackers: [],
      blockers: [], prioritySeatId: 1 })
    expect(after.turnState.continuousEffects).toHaveLength(0)
    expect(deriveCardCharacteristics(statue, after.turnState.continuousEffects, [player],
      after.turnState).typeLine).not.toContain('Creature')
  })

  it('enforces Crawlspace and animates Xanthic Statue with trample', () => {
    const crawlspace = makeArtifact('crawlspace', 'Crawlspace', 'No more than two creatures can attack you each combat.', 3, '{3}')
    const defending = makeSeat(2, { battlefieldCards: [crawlspace] })
    const attackers = [1, 2, 3].map((n) => ({ id: 'attacker-' + n, type_line: 'Creature — Bear',
      power: '2', toughness: '2', enteredTurnNumber: 0 }))
    const attacking = makeSeat(1, { battlefieldCards: attackers })
    const state = makeTurn('declareAttackers')
    expect(declareAttacker([attacking, defending], state, 1, attackers[0].id, 2).ok).toBe(true)
    expect(declareAttacker([attacking, defending], state, 1, attackers[1].id, 2).ok).toBe(true)
    expect(declareAttacker([attacking, defending], state, 1, attackers[2].id, 2).error)
      .toContain('No more than two creatures')
    const xanthic = makeArtifact('xanthic', 'Xanthic Statue', 'Animate 8/8 with trample', 8, '{8}')
    const player = makeSeat(1, { battlefieldCards: [xanthic], manaCounters: { white: 0,
      blue: 0, black: 0, red: 0, green: 0, colorless: 5 } })
    const turnState = makeTurn()
    expect(activateLandAbility([player], turnState, 1, xanthic.id, 0).error).toBeUndefined()
    expect(resolveTopOfStack([player], turnState).error).toBeUndefined()
    const stats = deriveCardCharacteristics(xanthic, turnState.continuousEffects, [player], turnState)
    expect(stats).toMatchObject({ power: 8, toughness: 8 })
    expect(stats.keywords).toContain('Trample')
  })

  it('applies Altar of the Goyf combat trigger and Lhurgoyf trample', () => {
    const altar = makeArtifact('altar', 'Altar of the Goyf', 'Attack alone bonus', 5, '{5}')
    const attacker = { id: 'attacker', type_line: 'Creature — Lhurgoyf', power: '2',
      toughness: '3', ownerSeatId: 1 }
    const graveyardCards = [{ type_line: 'Artifact' }, { type_line: 'Creature — Elf' },
      { type_line: 'Sorcery' }, { type_line: 'Instant' }]
    const player = makeSeat(1, { battlefieldCards: [altar, attacker], graveyardCards,
      graveyardCount: graveyardCards.length })
    const state = makeTurn()
    expect(deriveCardCharacteristics(attacker, [...state.continuousEffects,
      ...getBattlefieldContinuousEffects([player])], [player], state)
      .keywords).toContain('Trample')
    expect(queueTriggeredAbilities([player], state,
      [{ type: 'creature-attacks-alone', cardId: attacker.id, seatId: 1 }],
      getBattlefieldTriggeredAbilities([player]))).toBe(1)
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    expect(deriveCardCharacteristics(attacker, state.continuousEffects, [player], state))
      .toMatchObject({ power: 6, toughness: 7 })
  })

  it('chooses Mirror of the Forebears creature type on entry', () => {
    const mirror = makeArtifact('mirror', 'Mirror of the Forebears', 'As this artifact enters, choose a creature type.', 2, '{2}')
    const player = makeSeat(1, { handCards: [mirror], manaCounters: { white: 0, blue: 0,
      black: 0, red: 0, green: 0, colorless: 2 } })
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '4',
      toughness: '4', ownerSeatId: 1 }
    player.battlefieldCards.push(bear)
    const state = makeTurn()
    expect(castSpell([player], state, 1, mirror.id, getCardSpellDefinition(mirror)).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([player], state, 1, { value: 'Bear' }).ok).toBe(true)
    expect(player.battlefieldCards.find((card) => card.id === mirror.id)?.chosenCreatureType).toBe('Bear')
    player.manaCounters.colorless = 1
    expect(activateLandAbility([player], state, 1, mirror.id, 0, bear.id).error).toBeUndefined()
    expect(resolveTopOfStack([player], state).error).toBeUndefined()
    expect(deriveCardCharacteristics(mirror, state.continuousEffects, [player], state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(deriveCardCharacteristics(mirror, state.continuousEffects, [player], state)
      .typeLine).toMatch(/(?:Creature Artifact|Artifact Creature).*Bear/)
  })

  it('gives a creature vigilance with Arcum\'s Sleigh when used during combat with a snow defender', () => {
    const sleigh = makeArtifact('sleigh', "Arcum's Sleigh", '{2}, {T}: Target creature gains vigilance.', 1, '{1}')
    const target = { id: 'target', type_line: 'Creature — Bear', power: '2', toughness: '2' }
    const player = makeSeat(1, { battlefieldCards: [sleigh, target],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    const snowDefender = makeSeat(2, { battlefieldCards: [
      { id: 'snow', type_line: 'Snow Land — Island' },
    ] })
    const state = makeTurn('combatDamage')
    state.attackers = [{ cardId: 'attacker', defenderSeatId: 2 }]
    expect(activateLandAbility([player, snowDefender], state, 1, sleigh.id, 0, target.id).error)
      .toBeUndefined()
    expect(resolveTopOfStack([player, snowDefender], state).error).toBeUndefined()
    expect(deriveCardCharacteristics(target, state.continuousEffects,
      [player, snowDefender], state).keywords).toContain('Vigilance')
  })
})
