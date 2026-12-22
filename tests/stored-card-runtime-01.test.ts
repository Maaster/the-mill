import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { allStoredCardSurfaces, getStoredCardDefinition, getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { performStateBasedActions, validContinuousEffect } from '../server/rules-state.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker, passPriority } from '../server/combat-rules.mjs'
import { answerProliferate } from './support/table-helpers'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'

const beeSting = {
  name: 'Bee Sting',
  type_line: 'Sorcery',
  mana_cost: '{3}{G}',
  oracle_text: 'Bee Sting deals 2 damage to any target.',
  card_faces: [],
}

const shock = {
  name: 'Shock',
  type_line: 'Instant',
  mana_cost: '{R}',
  oracle_text: 'Shock deals 2 damage to any target.',
  card_faces: [],
}

const midnightHaunting = {
  name: 'Midnight Haunting',
  type_line: 'Instant',
  mana_cost: '{2}{W}',
  oracle_text: 'Create two 1/1 white Spirit creature tokens with flying.',
  card_faces: [],
}

const bestialMenace = {
  name: 'Bestial Menace',
  type_line: 'Sorcery',
  mana_cost: '{3}{G}{G}',
  oracle_text: 'Create a 1/1 green Snake creature token, a 2/2 green Wolf creature token, and a 3/3 green Elephant creature token.',
  card_faces: [],
}

const fugue = {
  name: 'Fugue',
  type_line: 'Sorcery',
  mana_cost: '{3}{B}{B}',
  oracle_text: 'Target player discards three cards.',
  card_faces: [],
}

const goblinLore = {
  name: 'Goblin Lore',
  type_line: 'Sorcery',
  mana_cost: '{1}{R}',
  oracle_text: 'Draw four cards, then discard three cards at random.',
  card_faces: [],
}

const courageInCrisis = {
  name: 'Courage in Crisis',
  type_line: 'Sorcery',
  mana_cost: '{1}{G}',
  oracle_text: 'Put a +1/+1 counter on target creature, then proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)',
  card_faces: [],
}

const witsEnd = {
  name: "Wit's End",
  type_line: 'Sorcery',
  mana_cost: '{2}{B}{B}',
  oracle_text: 'Target player discards their hand.',
  card_faces: [],
}

const heroesReunion = {
  name: "Heroes' Reunion",
  type_line: 'Instant',
  mana_cost: '{G}{W}',
  oracle_text: 'Target player gains 7 life.',
  card_faces: [],
}

const ancestralRecall = {
  name: 'Ancestral Recall',
  type_line: 'Instant',
  mana_cost: '{U}',
  oracle_text: 'Target player draws three cards.',
  card_faces: [],
}

const glimpseTheUnthinkable = {
  name: 'Glimpse the Unthinkable',
  type_line: 'Sorcery',
  mana_cost: '{U}{B}',
  oracle_text: 'Target player mills ten cards.',
  card_faces: [],
}

const timeStretch = {
  name: 'Time Stretch',
  type_line: 'Sorcery',
  mana_cost: '{8}{U}{U}',
  oracle_text: 'Target player takes two extra turns after this one.',
  card_faces: [],
}

const aetherize = {
  name: 'Aetherize', type_line: 'Instant', mana_cost: '{3}{U}',
  oracle_text: "Return all attacking creatures to their owner's hand.", card_faces: [],
}

const evacuation = {
  name: 'Evacuation', type_line: 'Instant', mana_cost: '{3}{U}{U}',
  oracle_text: "Return all creatures to their owners' hands.", card_faces: [],
}

const strengthOfThePack = {
  name: 'Strength of the Pack',
  type_line: 'Sorcery',
  mana_cost: '{4}{G}{G}',
  oracle_text: 'Put two +1/+1 counters on each creature you control.',
  card_faces: [],
}

const aimHigh = {
  name: 'Aim High',
  type_line: 'Instant',
  mana_cost: '{1}{G}',
  oracle_text: 'Untap target creature. It gets +2/+2 and gains reach until end of turn.',
  card_faces: [],
}

const actOfTreason = {
  name: 'Act of Treason',
  type_line: 'Sorcery',
  mana_cost: '{2}{R}',
  oracle_text: 'Gain control of target creature until end of turn. Untap that creature. It gains haste until end of turn. (It can attack and {T} this turn.)',
  card_faces: [],
}

const jukaiNaturalist = {
  name: 'Jukai Naturalist',
  type_line: 'Enchantment Creature — Human Monk',
  mana_cost: '{G}{W}',
  oracle_text: 'Lifelink\nEnchantment spells you cast cost {1} less to cast.',
  card_faces: [],
}

describe('Stored card spell runtime behavior (part 1)', () => {
  it('keys stored definitions by display name plus Oracle profile', () => {
    expect(getStoredCardDefinition(beeSting)).not.toBeNull()
    expect(getStoredCardDefinition({ ...beeSting, oracle_text: 'Different Oracle profile.' })).toBeNull()
  })

  it('uses the stored effect program for Bee Sting', () => {
    const runtime = getCardSpellDefinition(beeSting)
    expect(runtime).toMatchObject({ speed: 'sorcery', manaCost: { generic: 3, green: 1 } })
    expect(runtime?.instructions[0]).toMatchObject({
      type: 'effectProgram',
      program: [{ op: 'dealDamage', amount: 2, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }],
    })
  })

  it('resumes an imported Scry spell after its library choice and resolves the draw follow-up', async () => {
    // The catalog card as a game has it.
    const preordain: any = { ...(await loadCommanderCardMap(['Preordain'])).get('Preordain'), id: 'preordain', ownerSeatId: 1 }
    const inspected = [
      { id: 'bottom-card', name: 'Bottom Card', type_line: 'Sorcery' },
      { id: 'top-card', name: 'Top Card', type_line: 'Instant' },
    ]
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(preordain)
    seats[0].mainDeck.push(...inspected)
    seats[0].manaCounters = { ...seats[0].manaCounters, blue: 1 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(preordain)).not.toBeNull()
    const definition = getCardSpellDefinition(preordain)
    expect(definition?.instructions).toMatchObject([
      { type: 'effectProgram', program: [{ op: 'inspectLibrary', mode: 'scry', count: 2 }] },
      { type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] },
    ])
    const cast = castSpell(seats, state, 1, preordain.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(seats[0].pendingInspection).toBe('scry')
    expect(resolveInspection(seats[0], ['top', 'bottom'], [0, 1]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['top-card'])
  })

  it('resolves an imported Surveil spell through its library choice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`, ['Otherworldly Gaze'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Otherworldly Gaze')
    const spell: any = { id: 'otherworldly-gaze', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: ['U'] }
    database.close()
    const inspected = [1, 2, 3].map((number) =>
      ({ id: `surveil-card-${number}`, name: `Card ${number}`, type_line: 'Sorcery', ownerSeatId: 1 }))
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: id === 1 ? [...inspected] : [],
      manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    expect(definition?.instructions).toMatchObject([
      { type: 'effectProgram', program: [{ op: 'inspectLibrary', player: 'you', mode: 'surveil', count: 3 }] },
    ])
    const cast = castSpell(seats, state, 1, spell.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(seats[0].pendingInspection).toBe('surveil')
    expect(resolveInspection(seats[0], ['graveyard', 'top', 'top'], [0, 1, 2]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].graveyardCards.filter((card: any) => card.id.startsWith('surveil-card-'))).toHaveLength(1)
    expect(seats[0].mainDeck.filter((card: any) => card.id.startsWith('surveil-card-'))).toHaveLength(2)
  })

  it('resolves an imported Vision Skeins draw for every player', () => {
    const spell: any = { id: 'vision-skeins', name: 'Vision Skeins', type_line: 'Instant',
      mana_cost: '{1}{U}', cmc: 2, oracle_text: 'Each player draws two cards.', card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [1, 2].map((n) => ({ id: `draw-${id}-${n}`, name: `Card ${n}`, type_line: 'Sorcery',
        ownerSeatId: id })),
      manaCounters: { white: 0, blue: id === 1 ? 2 : 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    expect(definition?.instructions).toMatchObject([
      { type: 'effectProgram', program: [{ op: 'draw', players: 'all', amount: 2 }] },
    ])
    const cast = castSpell(seats, state, 1, spell.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    for (const seat of seats) {
      expect(seat.handCards.map((card: any) => card.id)).toEqual(
        expect.arrayContaining([`draw-${seat.id}-1`, `draw-${seat.id}-2`]))
      expect(seat.mainDeck).toHaveLength(0)
    }
  })

  it('executes an imported Equipment Attach program against its creature target', () => {
    const equipment: any = { id: 'equipment', name: 'Test Equipment', type_line: 'Artifact — Equipment',
      ownerSeatId: 1, colors: [], keywords: [] }
    const creature = { id: 'target', name: 'Bear', type_line: 'Creature — Bear',
      ownerSeatId: 1, power: '2', toughness: '2', rotation: 0, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(equipment, creature)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const instruction = { type: 'effectProgram', targetCardId: creature.id,
      targets: [{ cardId: 'targetCard', requireCreature: true, requireController: true }],
      program: [{ op: 'attach', equipment: { source: true }, to: { card: { slot: 'targetCardId' } } }] }
    const stackObject = { id: 'attach-trigger', kind: 'triggered', controllerSeatId: 1,
      sourceCardId: equipment.id, instructions: [instruction], targets: [{ cardId: creature.id }] }
    const events: any[] = []

    expect(executeRuleInstruction(seats, state, stackObject, instruction, events)).toBeNull()
    expect(equipment.attachedToCardId).toBe(creature.id)
  })

  it('resolves multi-step spell chains in order with the shared target', () => {
    const stored = allStoredCardSurfaces()
    const effectOf = (name: string) => [...stored.entries()]
      .find(([key]) => key.startsWith(`${name}\0`))![1].spell.instructions[0]
    const board = () => {
      const seats: any[] = [1, 2].map((id) => ({ id, lifeTotal: 20, handCards: [], battlefieldCards: [],
        graveyardCards: [], exileCards: [], mainDeck: [] }))
      seats[1].battlefieldCards.push({ id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2,
        power: '2', toughness: '2', rotation: 90, colors: [], keywords: [] })
      return { seats, turnState: { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [] } }
    }
    const run = (table: ReturnType<typeof board>, name: string, targets: Record<string, any>) => {
      const instruction = { ...structuredClone(effectOf(name)), ...targets }
      const stackObject = { id: `${name}-spell`, kind: 'spell', controllerSeatId: 1, sourceCardId: 'spell',
        instructions: [instruction], targets: [targets.targetCardId ? { cardId: targets.targetCardId } : { seatId: targets.targetSeatId }],
        cardSnapshot: { name, type_line: 'Instant', colors: [], keywords: [] } }
      return executeRuleInstruction(table.seats, table.turnState, stackObject, instruction, [])
    }

    // Agonizing Syphon: 3 damage to the target player, then you gain 3 life.
    const syphon = board()
    expect(run(syphon, 'Agonizing Syphon', { targetSeatId: 2 })).toBeNull()
    expect(syphon.seats[1].lifeTotal).toBe(17)
    expect(syphon.seats[0].lifeTotal).toBe(23)

    // Acrobatic Leap: the targeted creature gets +1/+3 and flying, then untaps.
    const leap = board()
    expect(run(leap, 'Acrobatic Leap', { targetCardId: 'bear' })).toBeNull()
    const bear = leap.seats[1].battlefieldCards[0]
    expect(bear.rotation).toBe(0)
    const characteristics = deriveCardCharacteristics(bear, leap.turnState.continuousEffects, leap.seats, leap.turnState)
    expect(characteristics).toMatchObject({ power: 3, toughness: 5 })
    expect(characteristics.keywords).toContain('Flying')
  })

  it('casts and resolves imported Aim High with untap and its temporary bonus', () => {
    const spell = { ...aimHigh, id: 'aim-high', ownerSeatId: 1, colors: ['G'], keywords: [] }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1, power: '2', toughness: '2',
      rotation: 90, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: id === 1 ? 1 : 0 } }))
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: bear.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(bear.rotation).toBe(0)
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4, keywords: ['Reach'] })
  })

  it('resolves imported Vampire\'s Zeal conditions against its targeted creature', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) {
        statement.free()
        throw new Error(`Missing catalog card: ${name}`)
      }
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')),
        power: row[6] ? String(row[6]) : undefined, toughness: row[7] ? String(row[7]) : undefined,
        colors: JSON.parse(String(row[8] ?? '[]')), card_faces: [], tokens: [], ownerSeatId, rotation: 0 }
    }
    const spellCard = catalogCard("Vampire's Zeal", 'vampires-zeal', 1)
    const vampireCard = catalogCard('Vampire Nighthawk', 'vampire-nighthawk', 2)
    const humanCard = catalogCard('Elite Vanguard', 'elite-vanguard', 2)
    database.close()

    const resolveFor = (catalogTarget: any) => {
      const spell = structuredClone(spellCard)
      const target: any = structuredClone(catalogTarget)
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: id === 1 ? 1 : 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].handCards.push(spell)
      seats[1].battlefieldCards.push(target)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

      expect(getStoredCardDefinition(spell)).not.toBeNull()
      const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: target.id })
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      return deriveCardCharacteristics(target, state.continuousEffects, seats, state)
    }

    expect(resolveFor(vampireCard))
      .toMatchObject({ power: 4, toughness: 5, keywords: expect.arrayContaining(['First Strike']) })
    const human = resolveFor(humanCard)
    expect(human).toMatchObject({ power: 4, toughness: 3 })
    expect(human.keywords).not.toContain('First Strike')
  })

  it('casts and resolves imported Hydroform against a land', () => {
    const spell = { id: 'hydroform', name: 'Hydroform', type_line: 'Instant', mana_cost: '{G}{U}', cmc: 2,
      oracle_text: "Target land becomes a 3/3 Elemental creature with flying until end of turn. It's still a land.",
      card_faces: [], ownerSeatId: 1, colors: ['G', 'U'], keywords: [] }
    const forest = { id: 'forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1,
      colors: ['G'], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(forest)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(spell)
    expect(getStoredCardDefinition(spell)).not.toBeNull()
    if (!definition) throw new Error('Hydroform should have an imported spell definition')

    const cast = castSpell(seats, state, 1, spell.id, definition, { targetCardId: forest.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(forest, state.continuousEffects, seats, state)
    expect(characteristics).toMatchObject({ power: 3, toughness: 3 })
    expect(characteristics.typeLine).toContain('Land')
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.typeLine).toContain('Elemental')
    expect(characteristics.keywords).toContain('Flying')
  })

  it('casts imported Last Caress and resolves target-player life loss before life gain', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Last Caress'])[0].values[0]
    const spell = { id: 'last-caress', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['B'], keywords: [] }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0,
        colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(spell)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    if (!getCardSpellDefinition(spell)) throw new Error('Last Caress should have an imported spell profile')
    const definition = getCardSpellDefinition(spell)
    if (!definition) throw new Error('Last Caress should have an imported spell definition')

    const cast = castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat) => seat.lifeTotal)).toEqual([21, 19])
  })

  it('casts imported Bump in the Night only at an opponent', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Bump in the Night'])[0].values[0]
    database.close()

    const scenario = () => {
      const spell = { id: 'bump-in-the-night', name: String(row[0]), type_line: String(row[1]),
        mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
        ownerSeatId: 1, colors: ['B'], keywords: [] }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].handCards.push(spell)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      if (!getCardSpellDefinition(spell)) throw new Error('Bump in the Night should have an imported spell profile')
      const definition = getCardSpellDefinition(spell)
      if (!definition) throw new Error('Bump in the Night should have an imported spell definition')
      return { seats, state, spell, definition }
    }

    const invalidTarget = scenario()
    expect(castSpell(invalidTarget.seats, invalidTarget.state, 1, invalidTarget.spell.id,
      invalidTarget.definition, { targetSeatId: 1 }).ok).toBe(false)

    const { seats, state, spell, definition } = scenario()
    const cast = castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat) => seat.lifeTotal)).toEqual([20, 17])
  })

  it('resolves a public hand reveal for a selected opponent', () => {
    const spell = { id: 'public-reveal', name: 'Public Reveal', type_line: 'Sorcery',
      mana_cost: '1B', cmc: 2, oracle_text: 'Target opponent reveals their hand.', card_faces: [],
      ownerSeatId: 1, colors: ['B'], keywords: [] }
    const revealedCard = { id: 'revealed-card', name: 'Revealed Card', type_line: 'Creature — Human',
      mana_cost: '1W', cmc: 2, oracle_text: '', card_faces: [], ownerSeatId: 2, colors: ['W'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0, colorless: 1 } }))
    seats[0].handCards.push(spell)
    seats[1].handCards.push(revealedCard)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const target: any = { seatId: 'targetSeat', requirePlayer: true, requireOpponent: true }
    const definition: any = { speed: 'sorcery', manaCost: { generic: 1, black: 1 },
      instructions: [{ type: 'effectProgram', targets: [target], targetSeatId: 'targetSeat',
        program: [{ op: 'mark', mark: 'handRevealed', player: { seat: { slot: 'targetSeatId' } } }] }] }

    const cast = castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.publicHandRevealEvents).toEqual([{
      seatId: 2, cardIds: ['revealed-card'], cardNames: ['Revealed Card'],
    }])
  })

  it('casts imported Thoughtseize and discards a chosen nonland card from a revealed hand', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Thoughtseize'])[0].values[0]
    const spell = { id: 'thoughtseize', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['B'], keywords: [] }
    database.close()

    const land = { id: 'revealed-island', name: 'Island', type_line: 'Basic Land — Island', cmc: 0, ownerSeatId: 2 }
    const creature = { id: 'revealed-bear', name: 'Bear', type_line: 'Creature — Bear', cmc: 2, ownerSeatId: 2 }
    const instant = { id: 'revealed-cancel', name: 'Cancel', type_line: 'Instant', cmc: 3, ownerSeatId: 2 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[1].handCards.push(land, creature, instant)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    expect(getCardSpellDefinition(spell)).not.toBeNull()
    const definition = getCardSpellDefinition(spell)
    if (!definition) throw new Error('Thoughtseize should have an imported spell definition')

    const cast = castSpell(seats, state, 1, spell.id, definition, { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.publicHandRevealEvents).toContainEqual({
      seatId: 2, cardIds: [land.id, creature.id, instant.id], cardNames: ['Island', 'Bear', 'Cancel'],
    })
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.id))
      .toEqual(expect.arrayContaining([creature.id, instant.id]))
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).not.toContain(land.id)

    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: [instant.id] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[1].handCards.map((card: any) => card.id)).toEqual([land.id, creature.id])
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain(instant.id)
    expect(seats[0].lifeTotal).toBe(18)
  })

  it('casts imported Stave Off and grants the chosen protection to its target', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords,
        power, toughness FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) {
        statement.free()
        throw new Error(`Missing catalog card: ${name}`)
      }
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), colors: JSON.parse(String(row[5] ?? '[]')),
        keywords: JSON.parse(String(row[6] ?? '[]')), power: row[7] ? String(row[7]) : undefined,
        toughness: row[8] ? String(row[8]) : undefined, card_faces: [], ownerSeatId, rotation: 0 }
    }
    const spell = catalogCard('Stave Off', 'stave-off', 1)
    const target: any = catalogCard('Grizzly Bears', 'protection-target', 2)
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: id === 1 ? 1 : 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[1].battlefieldCards.push(target)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const definition = getCardSpellDefinition(spell)
    if (!definition) throw new Error('Stave Off should have an imported spell definition')
    const cast = castSpell(seats, state, 1, spell.id, definition, { targetCardId: target.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice.decision).toMatchObject({
      type: 'chooseOption', prompt: 'Choose a color for protection.',
    })

    const choice = resolvePendingKeywordChoice(seats, state, 1, { value: 'red' })
    expect(choice.ok, choice.error).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toContain('Protection from red')
  })

  it('casts and resolves imported Act of Treason with temporary control, untap, and haste', () => {
    const spell = { ...actOfTreason, id: 'act-of-treason', ownerSeatId: 1, colors: ['R'], keywords: [] }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2, power: '2', toughness: '2',
      rotation: 90, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: id === 1 ? 1 : 0, green: 0, colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(spell)
    seats[1].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: bear.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContain(bear)
    expect(seats[1].battlefieldCards).not.toContain(bear)
    expect(bear.rotation).toBe(0)
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state).keywords).toContain('Haste')
  })

  it('enforces an imported static MustAttack requirement on opponents creatures', () => {
    const turtle = { id: 'angler-turtle', name: 'Angler Turtle', type_line: 'Creature — Turtle',
      oracle_text: 'Hexproof\nCreatures your opponents control attack each combat if able.',
      power: '1', toughness: '4', ownerSeatId: 1, colors: ['U'], keywords: ['Hexproof'], rotation: 0 }
    const bear = { id: 'forced-bear', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2, colors: [], keywords: [], rotation: 0, enteredTurnNumber: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(turtle)
    seats[1].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      step: 'declareAttackers', activeSeatId: 2, prioritySeatId: 2, attackers: [],
      passedPrioritySeatIds: [], stack: [] }
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state).mustAttack).toBe(true)
    expect(advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: false,
      error: expect.stringContaining('must attack this combat'),
    })

    bear.rotation = 90
    expect(advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  })

  it('enforces imported self and attached CantAttack statics, including their conditions', () => {
    const terror = { id: 'deep-sea-terror', name: 'Deep-Sea Terror', type_line: 'Creature — Serpent',
      oracle_text: "This creature can't attack unless there are seven or more cards in your graveyard.",
      power: '5', toughness: '6', ownerSeatId: 1, colors: ['U'], keywords: [], rotation: 0,
      enteredTurnNumber: 1 }
    const aura = { id: 'cagemail', name: 'Cagemail', type_line: 'Enchantment — Aura',
      oracle_text: "Enchant creature\nEnchanted creature gets +2/+2 and can't attack.",
      ownerSeatId: 1, colors: ['W'], keywords: ['Enchant creature'], attachedToCardId: 'enchanted-bear' }
    const bear = { id: 'enchanted-bear', name: 'Bear', type_line: 'Creature — Bear',
      oracle_text: 'Bear.', power: '2', toughness: '2', ownerSeatId: 1, colors: [], keywords: [], rotation: 0,
      enteredTurnNumber: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(terror, aura, bear)
    seats[0].graveyardCards = Array.from({ length: 6 }, (_, index) => ({ id: `grave-${index}` }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      step: 'declareAttackers', activeSeatId: 1, prioritySeatId: 1, attackers: [],
      passedPrioritySeatIds: [], stack: [] }
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(terror, state.continuousEffects, seats, state).cantAttack).toBe(true)
    expect(declareAttacker(seats, state, 1, terror.id, 2)).toMatchObject({
      ok: false, error: 'This creature cannot attack.',
    })
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state).cantAttack).toBe(true)
    expect(declareAttacker(seats, state, 1, bear.id, 2)).toMatchObject({
      ok: false, error: 'This creature cannot attack.',
    })

    seats[0].graveyardCards.push({ id: 'grave-six' })
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(terror, state.continuousEffects, seats, state).cantAttack).not.toBe(true)
    expect(declareAttacker(seats, state, 1, terror.id, 2).ok).toBe(true)
  })

  it('limits imported MustAttack subtype statics to matching creatures', () => {
    const rabblemaster = { id: 'goblin-rabblemaster', name: 'Goblin Rabblemaster',
      type_line: 'Creature — Goblin Warrior', power: '2', toughness: '2',
      oracle_text: 'Other Goblin creatures you control attack each combat if able.\n'
        + 'At the beginning of combat on your turn, create a 1/1 red Goblin creature token with haste.\n'
        + 'Whenever this creature attacks, it gets +1/+0 until end of turn for each other attacking Goblin.',
      ownerSeatId: 1, colors: ['R'], keywords: [], rotation: 0 }
    const goblin = { id: 'attacking-goblin', name: 'Goblin', type_line: 'Creature — Goblin',
      power: '1', toughness: '1', ownerSeatId: 1, colors: ['R'], keywords: [], rotation: 0 }
    const bear = { id: 'not-attacking-bear', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 1, colors: ['G'], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(rabblemaster, goblin, bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      activeSeatId: 1, step: 'declareAttackers', continuousEffects: [] }
    refreshBattlefieldRuleEffects(seats, state)

    expect(deriveCardCharacteristics(goblin, state.continuousEffects, seats, state).mustAttack).toBe(true)
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state).mustAttack).not.toBe(true)
  })

  it('disables an imported conditional MustAttack requirement when its named creature is controlled', () => {
    const maulhorn = { id: 'marauding-maulhorn', name: 'Marauding Maulhorn',
      type_line: 'Creature — Beast', power: '5', toughness: '3',
      oracle_text: 'This creature attacks each combat if able unless you control a creature named Advocate of the Beast.',
      ownerSeatId: 1, colors: ['G'], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(maulhorn)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2,
      activeSeatId: 1, step: 'declareAttackers', continuousEffects: [] }
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(maulhorn, state.continuousEffects, seats, state).mustAttack).toBe(true)

    seats[0].battlefieldCards.push({ id: 'advocate-of-the-beast', name: 'Advocate of the Beast',
      type_line: 'Creature — Elf Druid', power: '2', toughness: '3', ownerSeatId: 1,
      colors: ['G'], keywords: [], rotation: 0 })
    refreshBattlefieldRuleEffects(seats, state)
    expect(deriveCardCharacteristics(maulhorn, state.continuousEffects, seats, state).mustAttack).not.toBe(true)
  })

  it('applies an imported static enchantment-spell cost reduction when casting', () => {
    const naturalist = { ...jukaiNaturalist, id: 'jukai-naturalist', ownerSeatId: 1, colors: ['G', 'W'], keywords: ['Lifelink'] }
    const enchantment = { id: 'test-enchantment', name: 'Test Enchantment', type_line: 'Enchantment',
      mana_cost: '{1}', oracle_text: 'Test Enchantment.', card_faces: [], ownerSeatId: 1, colors: [], keywords: [] }
    const instant = { id: 'test-instant', name: 'Test Instant', type_line: 'Instant', mana_cost: '{1}',
      oracle_text: 'Test Instant.', card_faces: [], ownerSeatId: 1, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(naturalist)
    seats[0].handCards.push(enchantment, instant)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const reduction = { spellType: 'enchantment', generic: 1 }
    expect(getStoredCardSurfaces(naturalist)?.rule?.spellCostReductions).toContainEqual(reduction)
    expect(getCardRuleDefinition(naturalist)?.spellCostReductions).toContainEqual(reduction)

    const castEnchantment = castSpell(seats, state, 1, enchantment.id, {
      speed: 'sorcery', permanentType: 'enchantment', manaCost: { generic: 1 }, instructions: [],
    })
    expect(castEnchantment.ok, castEnchantment.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(enchantment.id)

    const castInstant = castSpell(seats, state, 1, instant.id, {
      speed: 'instant', manaCost: { generic: 1 }, instructions: [],
    })
    expect(castInstant.ok).toBe(false)
  })

  it('applies an imported creature-spell cost increase through the existing cost path', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), colors: JSON.parse(String(row[5] ?? '[]')),
        keywords: JSON.parse(String(row[6] ?? '[]')), power: String(row[7]), toughness: String(row[8]),
        card_faces: [], ownerSeatId: 1, rotation: 0 }
    }
    const scarecrow = catalogCard('Geist-Fueled Scarecrow', 'geist-fueled-scarecrow')
    const bears = catalogCard('Grizzly Bears', 'cost-increase-bears')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(scarecrow)
    seats[0].handCards.push(bears)
    seats[0].manaCounters = { ...seats[0].manaCounters, green: 1, colorless: 1 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const increase = { spellType: 'creature', generic: 1, scope: 'caster' }
    expect(getStoredCardDefinition(scarecrow)).not.toBeNull()
    expect(getStoredCardSurfaces(scarecrow)?.rule?.spellCostIncreases).toContainEqual(increase)
    expect(getCardRuleDefinition(scarecrow)?.spellCostIncreases).toContainEqual(increase)

    const definition = { speed: 'sorcery', permanentType: 'creature',
      manaCost: { generic: 1, green: 1 }, instructions: [] }
    expect(castSpell(seats, state, 1, bears.id, definition).ok).toBe(false)
    expect(seats[0].manaCounters).toMatchObject({ green: 1, colorless: 1 })
    seats[0].manaCounters.colorless = 2
    const cast = castSpell(seats, state, 1, bears.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
  })

  it('resolves an imported DamageAll follow-up against opponents and their creatures', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = 'Dagger Caster' LIMIT 1`)[0].values[0]
    database.close()
    const dagger = { id: 'dagger-caster', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['R'] }
    const creature = (id: string, ownerSeatId: number): any => ({ id, name: 'Bear', type_line: 'Creature — Bear',
      ownerSeatId, power: '2', toughness: '2', rotation: 0, colors: ['G'], keywords: [] })
    const ownBear = creature('own-bear', 1)
    const opponentBear = creature('opponent-bear', 2)
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(dagger)
    seats[0].manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
    seats[0].battlefieldCards.push(ownBear)
    seats[1].battlefieldCards.push(opponentBear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(dagger)).not.toBeNull()
    const cast = castSpell(seats, state, 1, dagger.id, getCardSpellDefinition(dagger), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(19)
    expect(opponentBear.damageMarked).toBe(1)
    expect(ownBear.damageMarked).toBeUndefined()
  })

  it('resolves Frost Lynx with its imported next-untap prevention', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = 'Frost Lynx' LIMIT 1`)[0]?.values[0]
    if (!row) throw new Error('Missing catalog card: Frost Lynx')
    const lynx = { id: 'frost-lynx', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['U'], rotation: 0 }
    database.close()

    const target: any = { id: 'opponent-creature', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2,
      power: '2', toughness: '2', colors: ['G'], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0,
        colorless: id === 1 ? 2 : 0 } }))
    seats[0].handCards.push(lynx)
    seats[1].battlefieldCards.push(target)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(lynx)).not.toBeNull()
    const cast = castSpell(seats, state, 1, lynx.id, getCardSpellDefinition(lynx), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(triggerTargetView(state)).toMatchObject({
      targetKind: 'creature', candidateCards: [{ id: target.id, seatId: 2 }],
    })
    const selected = resolvePendingKeywordChoice(seats, state, 1, { value: target.id })
    expect(selected.ok, selected.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target.rotation).toBe(90)
    expect(target.doesNotUntapNextTurn).toBe(true)
  })

  it('resolves an imported Aura trigger on its enchanted creature', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
      FROM cards WHERE name = ? LIMIT 1`, ['Aspect of Manticore'])[0]?.values[0]
    if (!row) throw new Error('Missing catalog card: Aspect of Manticore')
    const creature: any = { id: 'enchanted-creature', name: 'Bear', type_line: 'Creature — Bear',
      ownerSeatId: 1, power: '2', toughness: '2', colors: ['G'], keywords: [], rotation: 0 }
    const aspect = { id: 'aspect-of-manticore', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      colors: JSON.parse(String(row[8] ?? '[]')), card_faces: [], ownerSeatId: 1, rotation: 0,
      attachedToCardId: creature.id }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(creature, aspect)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(aspect)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: aspect.id, seatId: 1, typeLine: aspect.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects ?? [], seats, state))
      .toMatchObject({ keywords: expect.arrayContaining(['First Strike']) })
  })

  it('enforces an imported target filter when casting (Erase exiles only an enchantment)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = 'Erase' LIMIT 1`)[0]
      .values[0]
    database.close()
    const erase = { id: 'erase-card', name: String(row[1]), type_line: String(row[2]), mana_cost: String(row[3]),
      cmc: Number(row[4]), oracle_text: String(row[5]), card_faces: [], ownerSeatId: 1, colors: ['W'], keywords: [] }
    const definition = getCardSpellDefinition(erase)
    expect(definition?.instructions[0]).toMatchObject({ type: 'effectProgram',
      targets: [{ cardId: 'targetCard', requirePermanent: true, requireEnchantment: true }] })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(erase)
    seats[0].manaCounters.white = 1
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2, power: '2', toughness: '2',
      rotation: 0, colors: ['G'], keywords: [] }
    const aura = { id: 'aura', name: 'Pacifism', type_line: 'Enchantment — Aura', ownerSeatId: 2, rotation: 0,
      colors: ['W'], keywords: [] }
    seats[1].battlefieldCards.push(bear, aura)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(castSpell(seats, state, 1, erase.id, definition, { targetCardId: bear.id }).ok).toBe(false)
    const cast = castSpell(seats, state, 1, erase.id, definition, { targetCardId: aura.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(seats[1].exileCards.map((card: any) => card.id)).toEqual(['aura'])
  })

  it('enforces the imported noncreature-spell target when casting Negate', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Negate'])[0].values[0]
    database.close()
    const negate: any = { id: 'negate-card', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const definition = getCardSpellDefinition(negate)
    expect(getStoredCardDefinition(negate)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireNoncreatureSpell: true }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(negate)
    seats[0].manaCounters.blue = 2
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Creature — Bear', ownerSeatId: 2, colors: ['G'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, negate.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    targetSpell.cardSnapshot.type_line = 'Instant'
    const cast = castSpell(seats, state, 1, negate.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported creature-spell target when casting Essence Scatter', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Essence Scatter'])[0].values[0]
    database.close()
    const essenceScatter: any = { id: 'essence-scatter-card', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const definition = getCardSpellDefinition(essenceScatter)
    expect(getStoredCardDefinition(essenceScatter)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireCreatureSpell: true }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(essenceScatter)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Instant', ownerSeatId: 2, colors: ['U'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, essenceScatter.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    targetSpell.cardSnapshot.type_line = 'Creature — Bear'
    const cast = castSpell(seats, state, 1, essenceScatter.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported artifact-spell target when casting Artifact Blast', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Artifact Blast'])[0].values[0]
    database.close()
    const artifactBlast: any = { id: 'artifact-blast-card', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['R'], keywords: [] }
    const definition = getCardSpellDefinition(artifactBlast)
    expect(getStoredCardDefinition(artifactBlast)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireAnySpellType: ['Artifact'] }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: id === 1 ? 1 : 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(artifactBlast)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Creature — Bear', ownerSeatId: 2, colors: ['G'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, artifactBlast.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    targetSpell.cardSnapshot.type_line = 'Artifact Creature — Golem'
    const cast = castSpell(seats, state, 1, artifactBlast.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported blue-spell target when casting Gainsay', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Gainsay'])[0].values[0]
    database.close()
    const gainsay: any = { id: 'gainsay-card', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const definition = getCardSpellDefinition(gainsay)
    expect(getStoredCardDefinition(gainsay)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack', requireSpellColor: 'U' }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: id === 1 ? 2 : 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(gainsay)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Instant', ownerSeatId: 2, colors: ['R'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, gainsay.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(gainsay.id)
    expect(seats[0].manaCounters.blue).toBe(2)
    targetSpell.cardSnapshot.colors = ['U']
    const cast = castSpell(seats, state, 1, gainsay.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces both type and color for imported Unyaro Griffin targets', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Unyaro Griffin'])[0].values[0]
    database.close()
    const unyaroGriffin: any = { id: 'unyaro-griffin', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['W'], keywords: [] }
    const abilityDefinition = getCardActivatedAbilityDefinition(unyaroGriffin)
    expect(getStoredCardDefinition(unyaroGriffin)).not.toBeNull()
    expect(abilityDefinition?.activatedAbilities?.[0]).toMatchObject({
      instructions: [{ type: 'effectProgram', targets: [{
        stackObjectId: 'targetStackObjectId', zone: 'stack',
        requireAnySpellType: ['Instant', 'Sorcery'], requireSpellColor: 'R',
      }] }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(unyaroGriffin)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Creature — Wizard', ownerSeatId: 2, colors: ['R'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }
    const activate = () => activateLandAbility(seats, state, 1, unyaroGriffin.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, targetSpell.id)

    expect(activate().ok).toBe(false)
    targetSpell.cardSnapshot.type_line = 'Sorcery'
    targetSpell.cardSnapshot.colors = ['U']
    expect(activate().ok).toBe(false)
    targetSpell.cardSnapshot.colors = ['R']
    const activation = activate()
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('counters an imported Avoid Fate target only when it targets a permanent you control', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Avoid Fate'])[0].values[0]
    database.close()
    const avoidFate: any = { id: 'avoid-fate', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['G'], keywords: [] }
    const definition = getCardSpellDefinition(avoidFate)
    expect(getStoredCardDefinition(avoidFate)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ stackObjectId: 'targetStackObjectId', zone: 'stack',
        requireInstantOrAuraTargetingControllerPermanent: true }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 5, blue: 5, black: 5, red: 5, green: id === 1 ? 5 : 0, colorless: 5 } }))
    const friendlyPermanent = { id: 'friendly-permanent', name: 'Friendly Bear',
      type_line: 'Creature — Bear', ownerSeatId: 1, colors: ['G'], keywords: [] }
    const opponentPermanent = { id: 'opponent-permanent', name: 'Opponent Bear',
      type_line: 'Creature — Bear', ownerSeatId: 2, colors: ['G'], keywords: [] }
    seats[0].handCards.push(avoidFate)
    seats[0].battlefieldCards.push(friendlyPermanent)
    seats[1].battlefieldCards.push(opponentPermanent)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Instant',
        type_line: 'Instant', ownerSeatId: 2, colors: ['R'], keywords: [] }, instructions: [],
      targets: [{ cardId: opponentPermanent.id, zone: 'battlefield' }] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, avoidFate.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    targetSpell.targets = [{ cardId: friendlyPermanent.id, zone: 'battlefield' }]
    const cast = castSpell(seats, state, 1, avoidFate.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported red-spell target when activating Douse', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Douse'])[0].values[0]
    database.close()
    const douse: any = { id: 'douse', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0, colorless: id === 1 ? 1 : 0 } }))
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Instant', ownerSeatId: 2, colors: ['G'], keywords: [] }, instructions: [], targets: [] }
    seats[0].battlefieldCards.push(douse)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(getStoredCardDefinition(douse)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(douse)?.activatedAbilities?.[0]).toMatchObject({
      instructions: [{ type: 'effectProgram', targets: [{
        stackObjectId: 'targetStackObjectId', zone: 'stack', requireSpellColor: 'R',
      }] }],
    })
    const activate = (stackObjectId: string) => activateLandAbility(seats, state, 1, douse.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, stackObjectId)
    expect(activate(targetSpell.id).ok).toBe(false)
    targetSpell.cardSnapshot.colors = ['R']
    const activation = activate(targetSpell.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported green-spell target when activating Deathgrip', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Deathgrip'])[0].values[0]
    database.close()
    const deathgrip: any = { id: 'deathgrip', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['B'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 2 : 0, red: 0, green: 0, colorless: 0 } }))
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Instant', ownerSeatId: 2, colors: ['U'], keywords: [] }, instructions: [], targets: [] }
    seats[0].battlefieldCards.push(deathgrip)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(getStoredCardDefinition(deathgrip)).not.toBeNull()
    const activate = (stackObjectId: string) => activateLandAbility(seats, state, 1, deathgrip.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, stackObjectId)
    expect(activate(targetSpell.id).ok).toBe(false)
    targetSpell.cardSnapshot.colors = ['G']
    const activation = activate(targetSpell.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('enforces the imported creature-or-planeswalker target when casting Launch Mishap', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1`,
      ['Launch Mishap'])[0].values[0]
    database.close()
    const launchMishap: any = { id: 'launch-mishap-card', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const definition = getCardSpellDefinition(launchMishap)
    expect(getStoredCardDefinition(launchMishap)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{
        stackObjectId: 'targetStackObjectId', zone: 'stack', requireCreatureOrPlaneswalkerSpell: true,
      }],
    })

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 } }))
    seats[0].handCards.push(launchMishap)
    const targetSpell: any = { id: 'target-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Instant', ownerSeatId: 2, colors: ['U'], keywords: [] }, instructions: [], targets: [] }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [targetSpell] }

    expect(castSpell(seats, state, 1, launchMishap.id, definition, { stackObjectId: targetSpell.id }).ok).toBe(false)
    targetSpell.cardSnapshot.type_line = 'Planeswalker — Jace'
    const cast = castSpell(seats, state, 1, launchMishap.id, definition, { stackObjectId: targetSpell.id })
    expect(cast.ok, cast.error).toBe(true)
  })

  it('lets the controller of a targeted spell pay an imported counter tax', () => {
    const censor = { id: 'censor', name: 'Censor', type_line: 'Instant', mana_cost: '{1}{U}',
      oracle_text: 'Counter target spell unless its controller pays {1}.\nCycling {U} ({U}, Discard this card: Draw a card.)',
      card_faces: [], ownerSeatId: 1, colors: ['U'], keywords: ['Cycling'] }
    const targetSpell = { id: 'tax-target', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
      sourceCardId: 'target-card', cardSnapshot: { id: 'target-card', name: 'Target Spell',
        type_line: 'Sorcery', ownerSeatId: 2, colors: [], keywords: [] }, instructions: [], targets: [] }
    const game = (opponentMana: number): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0,
          colorless: id === 1 ? 1 : opponentMana } }))
      seats[0].handCards.push(censor)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [],
        stack: [structuredClone(targetSpell)] }
      const cast = castSpell(seats, state, 1, censor.id, getCardSpellDefinition(censor),
        { stackObjectId: targetSpell.id })
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 2,
        decision: { type: 'payCost', mana: { generic: 1 } } })
      return { seats, state }
    }

    const paid = game(1)
    expect(resolvePendingKeywordChoice(paid.seats, paid.state, 2, { value: 'pay' }).ok).toBe(true)
    expect(paid.state.stack.map((item: any) => item.id)).toEqual(['tax-target'])
    expect(paid.seats[0].graveyardCards.map((card: any) => card.id)).toContain('censor')
    expect(paid.seats[1].manaCounters.colorless).toBe(0)

    const declined = game(0)
    expect(resolvePendingKeywordChoice(declined.seats, declined.state, 2, { value: 'decline' }).ok).toBe(true)
    expect(declined.state.stack).toHaveLength(0)
    expect(declined.seats[1].graveyardCards.map((card: any) => card.id)).toContain('target-card')
  })

  it('activates Akroan Jailer to tap a catalog creature', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords,
        keyword_costs, card_faces, power, toughness FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), colors: JSON.parse(String(row[5] ?? '[]')), keywords: JSON.parse(String(row[6] ?? '[]')),
        keywordCosts: JSON.parse(String(row[7] ?? '{}')), card_faces: JSON.parse(String(row[8] ?? '[]')),
        power: String(row[9] ?? ''), toughness: String(row[10] ?? ''), tokens: [], ownerSeatId }
    }
    const jailer = catalogCard('Akroan Jailer', 'akroan-jailer', 1)
    const bear = catalogCard('Grizzly Bears', 'grizzly-bears', 2)
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }))
    seats[0].battlefieldCards.push({ ...jailer, rotation: 0, enteredTurnNumber: 0 })
    seats[1].battlefieldCards.push({ ...bear, rotation: 0 })
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    const activation = activateLandAbility(seats, state, 1, jailer.id, 0, bear.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards[0].rotation).toBe(90)
    expect(seats[0].battlefieldCards[0].rotation).toBe(90)
    expect(seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
  })

  it('resolves both choices of an imported TapOrUntap ability on catalog cards', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, colors, keywords,
        keyword_costs, card_faces, power, toughness FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), colors: JSON.parse(String(row[5] ?? '[]')), keywords: JSON.parse(String(row[6] ?? '[]')),
        keywordCosts: JSON.parse(String(row[7] ?? '{}')), card_faces: JSON.parse(String(row[8] ?? '[]')),
        power: String(row[9] ?? ''), toughness: String(row[10] ?? ''), tokens: [], ownerSeatId }
    }
    const niblis = catalogCard('Niblis of the Breath', 'niblis-of-the-breath', 1)
    const bear = catalogCard('Grizzly Bears', 'grizzly-bears', 2)
    const target = (rotation: number) => ({ ...structuredClone(bear), id: `bear-${rotation}`, rotation })
    database.close()

    const game = (rotation: number): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: id === 1 ? 1 : 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      const source = { ...structuredClone(niblis), rotation: 0 }
      seats[0].battlefieldCards.push(source)
      const creature = target(rotation)
      seats[1].battlefieldCards.push(creature)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state, source, creature }
    }
    expect(getStoredCardDefinition(niblis)).not.toBeNull()

    // "You may tap or untap": doing neither is the third choice.
    for (const [startingRotation, mode, expectedRotation] of [[0, '0', 90], [90, '1', 0], [0, '2', 0], [90, '2', 90]] as const) {
      const table = game(startingRotation)
      const activation = activateLandAbility(table.seats, table.state, 1, table.source.id, 0, table.creature.id)
      expect(activation.ok, activation.error).toBe(true)
      expect(resolveTopOfStack(table.seats, table.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      expect(table.state.pendingKeywordChoice?.decision).toMatchObject({
        type: 'chooseMode', options: [{ label: 'Tap' }, { label: 'Untap' }, { label: 'Neither' }],
      })
      const choice = resolvePendingKeywordChoice(table.seats, table.state, 1, { value: mode })
      expect(choice.ok, choice.error).toBe(true)
      expect(table.creature.rotation).toBe(expectedRotation)
    }
  })

  it('casts an imported any-target spell at a player or a planeswalker, but not a land', () => {
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 4, colorless: 0 } }))
      seats[0].handCards.push({ ...beeSting, id: 'bee', ownerSeatId: 1, colors: ['G'], keywords: [] })
      seats[1].battlefieldCards.push(
        { id: 'walker', name: 'Walker', type_line: 'Legendary Planeswalker — Test', ownerSeatId: 2, loyalty: '4',
          loyaltyCounters: 4, rotation: 0, colors: [], keywords: [] },
        { id: 'land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
      )
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const definition = getCardSpellDefinition(beeSting)

    const atPlayer = table()
    expect(castSpell(atPlayer.seats, atPlayer.state, 1, 'bee', definition, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(atPlayer.seats, atPlayer.state).ok).toBe(true)
    expect(atPlayer.seats[1].lifeTotal).toBe(18)

    const atLand = table()
    expect(castSpell(atLand.seats, atLand.state, 1, 'bee', definition, { targetCardId: 'land' }))
      .toMatchObject({ ok: false, error: 'That is not a legal target for this spell.' })

    const atWalker = table()
    const cast = castSpell(atWalker.seats, atWalker.state, 1, 'bee', definition, { targetCardId: 'walker' })
    expect(cast.ok, cast.error).toBe(true)
    expect(atWalker.state.stack[0].targets).toEqual([expect.objectContaining({ cardId: 'walker', requireAnyDamageTarget: true })])
  })

  it('casts an imported player-or-planeswalker damage spell at either target', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Lava Spike'])[0].values[0]
    database.close()
    const spell: any = { id: 'lava-spike', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['R'], keywords: [] }
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: id === 1 ? 1 : 0, green: 0, colorless: 0 } }))
      seats[0].handCards.push(structuredClone(spell))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
        step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const definition = getCardSpellDefinition(spell)
    expect(getStoredCardDefinition(spell)).not.toBeNull()
    expect(definition?.instructions[0]).toMatchObject({
      targets: [{ cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requirePlaneswalker: true }],
    })

    const atPlayer = table()
    const playerCast = castSpell(atPlayer.seats, atPlayer.state, 1, spell.id, definition, { targetSeatId: 2 })
    expect(playerCast.ok, playerCast.error).toBe(true)
    expect(resolveTopOfStack(atPlayer.seats, atPlayer.state).ok).toBe(true)
    expect(atPlayer.seats[1].lifeTotal).toBe(17)

    const atPlaneswalker = table()
    const planeswalker = { id: 'walker', name: 'Chandra', type_line: 'Planeswalker — Chandra',
      numberCounter: 4, ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    atPlaneswalker.seats[1].battlefieldCards.push(planeswalker)
    const walkerCast = castSpell(atPlaneswalker.seats, atPlaneswalker.state, 1, spell.id, definition,
      { targetCardId: planeswalker.id })
    expect(walkerCast.ok, walkerCast.error).toBe(true)
    expect(resolveTopOfStack(atPlaneswalker.seats, atPlaneswalker.state).ok).toBe(true)
    expect(planeswalker.numberCounter).toBe(1)
  })

  it('resolves imported Mending Hands prevention against the next damage event', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId: number) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, colors: [], rotation: 0 }
    }
    const prevention = catalogCard('Mending Hands', 'mending-hands', 1)
    const target: any = catalogCard('Grizzly Bears', 'prevention-target', 2)
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: id === 1 ? 1 : 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const damageSource = { id: 'damage-source', name: 'Damage Source', type_line: 'Creature',
      ownerSeatId: 2, power: '5', toughness: '5', rotation: 0, colors: [], keywords: [] }
    seats[0].handCards.push(prevention)
    seats[1].battlefieldCards.push(damageSource, target)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const definition = getCardSpellDefinition(prevention)
    expect(definition).not.toBeNull()
    const cast = castSpell(seats, state, 1, prevention.id, definition, { targetCardId: target.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const events: any[] = []
    expect(executeRuleInstruction(seats, state, { id: 'damage', kind: 'spell', controllerSeatId: 2,
      sourceCardId: damageSource.id, instructions: [], targets: [] },
    { type: 'effectProgram', program: [{ op: 'dealDamage', targetCardId: target.id, amount: 5 }] }, events)).toBeNull()
    expect(target.damageMarked).toBe(1)
  })

  it('casts imported Flashback and Buyback spells through the keyword paths', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, keyword_costs
        FROM cards WHERE name = '${name}' LIMIT 1`)[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')),
        keywordCosts: JSON.parse(String(row[6] ?? '{}')), card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const grudge = catalogCard('Ancient Grudge', 'grudge')
    const allay = catalogCard('Allay', 'allay')
    database.close()
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 5, blue: 0, black: 0, red: 0, green: 2, colorless: 0 } }))
      seats[1].battlefieldCards.push(
        { id: 'relic', name: 'Relic', type_line: 'Artifact', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
        { id: 'aura', name: 'Aura', type_line: 'Enchantment', ownerSeatId: 2, rotation: 0, colors: [], keywords: [] },
      )
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }

    // Ancient Grudge: Flashback {G} from the graveyard, then exiled.
    const flashback = table()
    const grudgeDefinition = getCardSpellDefinition(grudge)
    expect(grudgeDefinition).toMatchObject({ flashbackCost: { green: 1 } })
    flashback.seats[0].graveyardCards.push(grudge)
    const cast = castSpell(flashback.seats, flashback.state, 1, grudge.id, grudgeDefinition,
      { targetCardId: 'relic' }, [], { sourceZone: 'graveyard' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(flashback.seats, flashback.state).ok).toBe(true)
    expect(flashback.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['aura'])
    expect(flashback.seats[0].exileCards.map((card: any) => card.id)).toEqual(['grudge'])
    expect(flashback.seats[0].manaCounters.green).toBe(1)

    // Allay: Buyback {3} returns the spell to its owner's hand.
    const buyback = table()
    const allayDefinition = getCardSpellDefinition(allay)
    expect(allayDefinition).toMatchObject({ buybackCost: { generic: 3 } })
    buyback.seats[0].handCards.push(allay)
    const bought = castSpell(buyback.seats, buyback.state, 1, allay.id, allayDefinition,
      { targetCardId: 'aura' }, [], { buyback: true })
    expect(bought.ok, bought.error).toBe(true)
    expect(resolveTopOfStack(buyback.seats, buyback.state).ok).toBe(true)
    expect(buyback.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['relic'])
    expect(buyback.seats[0].handCards.map((card: any) => card.id)).toEqual(['allay'])
  })

  it('casts imported X spells and counted amounts (Blaze, Collective Unconscious)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const statement = database.prepare('SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards WHERE name = ? LIMIT 1')
      statement.bind([name])
      statement.step()
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: [], card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const blaze = catalogCard('Blaze', 'blaze')
    const unconscious = catalogCard('Collective Unconscious', 'unconscious')
    database.close()
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [],
        mainDeck: Array.from({ length: 6 }, (_, index) => ({ id: `deck-${id}-${index}`, name: 'Filler', type_line: 'Land', ownerSeatId: id })),
        manaCounters: { white: 0, blue: 0, black: 0, red: 5, green: 6, colorless: 0 } }))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }

    // Blaze: {X}{R}, X = 4 deals 4 damage and spends five red.
    const x = table()
    x.seats[0].handCards.push(blaze)
    const blazeDefinition = getCardSpellDefinition(blaze)
    expect(blazeDefinition).toMatchObject({ variableManaCost: true })
    const cast = castSpell(x.seats, x.state, 1, 'blaze', blazeDefinition, { targetSeatId: 2 }, [], { xValue: 4 })
    expect(cast.ok, cast.error).toBe(true)
    expect(x.seats[0].manaCounters.red).toBe(0)
    expect(resolveTopOfStack(x.seats, x.state).ok).toBe(true)
    expect(x.seats[1].lifeTotal).toBe(16)

    // Collective Unconscious counts your creatures on resolution, not an opponent's.
    const counted = table()
    counted.seats[0].handCards.push(unconscious)
    const creature = (id: string, ownerSeatId: number): any => ({ id, name: 'Test Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId, rotation: 0, colors: [], keywords: [] })
    counted.seats[0].battlefieldCards.push(creature('a', 1), creature('b', 1), creature('c', 1))
    counted.seats[1].battlefieldCards.push(creature('d', 2))
    const counting = castSpell(counted.seats, counted.state, 1, 'unconscious', getCardSpellDefinition(unconscious))
    expect(counting.ok, counting.error).toBe(true)
    expect(resolveTopOfStack(counted.seats, counted.state).ok).toBe(true)
    expect(counted.seats[0].handCards).toHaveLength(3)
    expect(counted.seats[1].handCards).toHaveLength(0)
  })

  it('triggers an imported Heroic ability when a spell targets its source', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: row[6] ? String(row[6]) : undefined,
        toughness: row[7] ? String(row[7]) : undefined, colors: JSON.parse(String(row[8] ?? '[]')),
        card_faces: [], tokens: [], ownerSeatId: 1, rotation: 0 }
    }
    const crusader = catalogCard('Akroan Crusader', 'akroan-crusader')
    const giantGrowth = catalogCard('Giant Growth', 'giant-growth')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(crusader)
    seats[0].handCards.push(giantGrowth)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(crusader)).not.toBeNull()
    const cast = castSpell(seats, state, 1, giantGrowth.id, getCardSpellDefinition(giantGrowth),
      { targetCardId: crusader.id }, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const soldier = seats[0].battlefieldCards.find((card: any) => card.name === 'Soldier')
    expect(soldier).toBeDefined()
    expect(deriveCardCharacteristics(soldier, state.continuousEffects, seats, state).keywords).toContain('Haste')
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(crusader, state.continuousEffects, seats, state))
      .toMatchObject({ power: 4, toughness: 4 })
  })

  it('resolves a Heroic PutCounterAll follow-up on each creature you control', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
        FROM cards WHERE name = ? LIMIT 1`)
      statement.bind([name])
      if (!statement.step()) throw new Error(`Missing catalog card: ${name}`)
      const row = statement.get()
      statement.free()
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: row[6] ? String(row[6]) : undefined,
        toughness: row[7] ? String(row[7]) : undefined, colors: JSON.parse(String(row[8] ?? '[]')),
        card_faces: [], tokens: [], ownerSeatId: 1, rotation: 0 }
    }
    const leader = catalogCard('Phalanx Leader', 'phalanx-leader')
    const giantGrowth = catalogCard('Giant Growth', 'giant-growth')
    database.close()
    const bear = { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '2', toughness: '2',
      ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(leader, bear)
    seats[0].handCards.push(giantGrowth)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(leader)).not.toBeNull()
    const cast = castSpell(seats, state, 1, giantGrowth.id, getCardSpellDefinition(giantGrowth),
      { targetCardId: leader.id }, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(leader, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })
    expect(deriveCardCharacteristics(bear, state.continuousEffects, seats, state))
      .toMatchObject({ power: 3, toughness: 3 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(leader, state.continuousEffects, seats, state))
      .toMatchObject({ power: 5, toughness: 5 })
  })

  it('resolves an imported pump with a long Oracle label', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
      FROM cards WHERE name = ? LIMIT 1`)
    statement.bind(['Rush of Vitality'])
    if (!statement.step()) throw new Error('Missing catalog card: Rush of Vitality')
    const row = statement.get()
    statement.free()
    const rush = { id: 'rush-of-vitality', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: row[6] ? String(row[6]) : undefined,
      toughness: row[7] ? String(row[7]) : undefined, colors: JSON.parse(String(row[8] ?? '[]')),
      card_faces: [], tokens: [], ownerSeatId: 1, rotation: 0 }
    database.close()
    const target: any = { id: 'bear', name: 'Test Bear', type_line: 'Creature — Bear', power: '1', toughness: '2',
      ownerSeatId: 2, rotation: 0, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 2 : 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(rush)
    seats[1].battlefieldCards.push(target)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(rush)).not.toBeNull()
    const cast = castSpell(seats, state, 1, rush.id, getCardSpellDefinition(rush), { targetCardId: target.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2, keywords: expect.arrayContaining(['Lifelink', 'Indestructible']) })
  })

  it('resolves a group pump follow-up on Heroic Reinforcements', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = ? LIMIT 1`, ['Heroic Reinforcements'])[0].values[0]
    const reinforcements = { id: 'reinforcements', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: [], keywords: [] }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [], battlefieldCards: [],
      graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 1, blue: 0, black: 0, red: 1, green: 0, colorless: 2 } }))
    const bear = (id: string, ownerSeatId: number) => ({ id, name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId, rotation: 0, colors: [], keywords: [] })
    seats[0].handCards.push(reinforcements)
    seats[0].battlefieldCards.push(bear('friendly-bear', 1))
    seats[1].battlefieldCards.push(bear('opposing-bear', 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    const definition = getCardSpellDefinition(reinforcements)
    expect(getStoredCardDefinition(reinforcements)).not.toBeNull()
    const cast = castSpell(seats, state, 1, reinforcements.id, definition)
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const soldiers = seats[0].battlefieldCards.filter((card: any) => card.name === 'Soldier')
    expect(soldiers).toHaveLength(2)
    const friendly = seats[0].battlefieldCards.find((card: any) => card.id === 'friendly-bear')
    expect(deriveCardCharacteristics(friendly, state.continuousEffects, seats, state)).toMatchObject({
      power: 3, toughness: 3,
    })
    for (const card of soldiers) {
      expect(deriveCardCharacteristics(card, state.continuousEffects, seats, state)).toMatchObject({
        power: 2, toughness: 2,
      })
      expect(deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords).toContain('Haste')
    }
    const opposing = seats[1].battlefieldCards[0]
    expect(deriveCardCharacteristics(opposing, state.continuousEffects, seats, state)).toMatchObject({
      power: 2, toughness: 2,
    })
    expect(deriveCardCharacteristics(opposing, state.continuousEffects, seats, state).keywords).not.toContain('Haste')
  })

  it('pays imported discard costs for activated and mana abilities', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const avenTrooper = catalogCard('Aven Trooper', 'aven-trooper')
    const bogWitch = catalogCard('Bog Witch', 'bog-witch')
    const peaceOfMind = catalogCard('Peace of Mind', 'peace-of-mind')
    database.close()
    const game = (card: any, manaCounters: Record<string, number>): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].battlefieldCards.push({ ...card, enteredTurnNumber: 0 })
      seats[0].manaCounters = { ...seats[0].manaCounters, ...manaCounters }
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const fodder = (id: string) => ({ id, name: 'Discard Fodder', type_line: 'Sorcery', ownerSeatId: 1,
      colors: [], keywords: [] })

    expect(getStoredCardDefinition(avenTrooper)).not.toBeNull()
    const avenGame = game(avenTrooper, { white: 1, colorless: 2 })
    avenGame.seats[0].handCards.push(fodder('aven-fodder'))
    const avenAbility = getCardActivatedAbilityDefinition(avenTrooper)?.activatedAbilities?.[0]
    expect(avenAbility).toMatchObject({ manaCost: { generic: 2, white: 1 }, discardCostCount: 1 })
    expect(activateLandAbility(avenGame.seats, avenGame.state, 1, avenTrooper.id, 0).ok).toBe(false)
    const avenActivation = activateLandAbility(avenGame.seats, avenGame.state, 1, avenTrooper.id, 0,
      undefined, undefined, undefined, 'aven-fodder')
    expect(avenActivation.ok, avenActivation.error).toBe(true)
    expect(avenGame.seats[0].handCards).toHaveLength(0)
    expect(avenGame.seats[0].graveyardCards[0].id).toBe('aven-fodder')
    expect(resolveTopOfStack(avenGame.seats, avenGame.state).ok).toBe(true)
    expect(deriveCardCharacteristics(avenGame.seats[0].battlefieldCards[0], avenGame.state.continuousEffects,
      avenGame.seats, avenGame.state)).toMatchObject({ power: 2, toughness: 3 })

    expect(getStoredCardDefinition(bogWitch)).not.toBeNull()
    const bogGame = game(bogWitch, { black: 1 })
    bogGame.seats[0].handCards.push(fodder('bog-fodder'))
    const bogAbility = getCardActivatedAbilityDefinition(bogWitch)?.activatedAbilities?.[0]
    expect(bogAbility).toMatchObject({ tapCost: true, manaAbility: true, discardCostCount: 1 })
    const bogActivation = activateLandAbility(bogGame.seats, bogGame.state, 1, bogWitch.id, 0,
      undefined, undefined, undefined, 'bog-fodder')
    expect(bogActivation.ok, bogActivation.error).toBe(true)
    expect(bogGame.state.stack).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(bogGame.seats[0].manaCounters.black).toBe(3)
    expect(bogGame.seats[0].graveyardCards[0].id).toBe('bog-fodder')

    expect(getStoredCardDefinition(peaceOfMind)).not.toBeNull()
    const peaceGame = game(peaceOfMind, { white: 1 })
    peaceGame.seats[0].handCards.push(fodder('peace-fodder'))
    const peaceActivation = activateLandAbility(peaceGame.seats, peaceGame.state, 1, peaceOfMind.id, 0,
      undefined, undefined, undefined, 'peace-fodder')
    expect(peaceActivation.ok, peaceActivation.error).toBe(true)
    expect(resolveTopOfStack(peaceGame.seats, peaceGame.state).ok).toBe(true)
    expect(peaceGame.seats[0].graveyardCards[0].id).toBe('peace-fodder')
    expect(peaceGame.seats[0].lifeTotal).toBe(23)
  })

})
