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

describe('Stored card spell runtime behavior (part 2)', () => {
  it('pays life costs for imported non-mana and mana abilities', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness, colors
        FROM cards WHERE name = ? LIMIT 1`, [name])[0]?.values?.[0]
      if (!row) throw new Error(`Missing catalog card: ${name}`)
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), colors: JSON.parse(String(row[8] ?? '[]')), card_faces: [], tokens: [],
        ownerSeatId: 1, rotation: 0, enteredTurnNumber: 0 }
    }
    const druid = catalogCard('Blightsoil Druid', 'blightsoil-druid')
    const howler = catalogCard('Carrion Howler', 'carrion-howler')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(druid, howler)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(druid)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(druid)?.activatedAbilities?.[0])
      .toMatchObject({ tapCost: true, lifeCost: 1, manaAbility: true })
    const manaActivation = activateLandAbility(seats, state, 1, druid.id, 0)
    expect(manaActivation.ok, manaActivation.error).toBe(true)
    expect(seats[0].lifeTotal).toBe(19)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.green).toBe(1)

    expect(getStoredCardDefinition(howler)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(howler)?.activatedAbilities?.[0]).toMatchObject({ lifeCost: 1 })
    const pumpActivation = activateLandAbility(seats, state, 1, howler.id, 0)
    expect(pumpActivation.ok, pumpActivation.error).toBe(true)
    expect(seats[0].lifeTotal).toBe(18)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(howler, state.continuousEffects ?? [], seats, state))
      .toMatchObject({ power: 4, toughness: 1 })

    seats[0].lifeTotal = 0
    const cannotPay = activateLandAbility(seats, state, 1, howler.id, 0)
    expect(cannotPay.ok).toBe(false)
    expect(state.stack).toHaveLength(0)
  })

  it('pays imported creature-sacrifice costs using another creature or its own source', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    }
    const rotwurm = catalogCard('Golgari Rotwurm', 'golgari-rotwurm')
    const bloodBairn = catalogCard('Blood Bairn', 'blood-bairn')
    database.close()
    const game = (source: any, manaCounters: Record<string, number>, otherPermanents: any[] = []): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].battlefieldCards.push({ ...source, enteredTurnNumber: 0 })
      seats[0].battlefieldCards.push(...otherPermanents.map((permanent) => ({ ...permanent, enteredTurnNumber: 0 })))
      seats[0].manaCounters = { ...seats[0].manaCounters, ...manaCounters }
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }
    const additionalCost = { action: 'sacrifice', filter: 'creature', count: 1 }

    expect(getStoredCardDefinition(rotwurm)).not.toBeNull()
    const rotwurmGame = game(rotwurm, { black: 1 })
    expect(getCardActivatedAbilityDefinition(rotwurm)?.activatedAbilities?.[0]).toMatchObject({
      additionalPermanentCost: additionalCost, allowSourceAdditionalCost: true,
      manaCost: { black: 1 },
    })
    const rotwurmActivation = activateLandAbility(rotwurmGame.seats, rotwurmGame.state, 1, rotwurm.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined, undefined, [rotwurm.id])
    expect(rotwurmActivation.ok, rotwurmActivation.error).toBe(true)
    expect(rotwurmGame.seats[0].battlefieldCards).toHaveLength(0)
    expect(rotwurmGame.seats[0].graveyardCards.map((card: any) => card.id)).toContain(rotwurm.id)
    expect(resolveTopOfStack(rotwurmGame.seats, rotwurmGame.state).ok).toBe(true)
    expect(rotwurmGame.seats[1].lifeTotal).toBe(19)

    expect(getStoredCardDefinition(bloodBairn)).not.toBeNull()
    const bloodBairnGame = game(bloodBairn, {}, [rotwurm])
    expect(getCardActivatedAbilityDefinition(bloodBairn)?.activatedAbilities?.[0])
      .toMatchObject({ additionalPermanentCost: additionalCost })
    const activateBloodBairn = (costCardId: string) => activateLandAbility(
      bloodBairnGame.seats, bloodBairnGame.state, 1, bloodBairn.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [costCardId])
    expect(activateBloodBairn(bloodBairn.id).ok).toBe(false)
    const bloodBairnActivation = activateBloodBairn(rotwurm.id)
    expect(bloodBairnActivation.ok, bloodBairnActivation.error).toBe(true)
    expect(bloodBairnGame.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual([bloodBairn.id])
    expect(bloodBairnGame.seats[0].graveyardCards.map((card: any) => card.id)).toEqual([rotwurm.id])
    expect(resolveTopOfStack(bloodBairnGame.seats, bloodBairnGame.state).ok).toBe(true)
  })

  it('pays an imported creature-tap cost with the source creature', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Bramblesnap'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Bramblesnap')
    const source: any = { id: 'bramblesnap-source', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), oracle_text: String(row[3]), keywords: JSON.parse(String(row[4] ?? '[]')),
      power: String(row[5]), toughness: String(row[6]), card_faces: [], ownerSeatId: 1, rotation: 0,
      enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(source)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(source)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(source)?.activatedAbilities?.[0]).toMatchObject({
      additionalPermanentCost: { action: 'tap', filter: 'creature', count: 1 },
    })
    const activation = activateLandAbility(seats, state, 1, source.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [source.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(source.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(source, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })
  })

  it('pays imported artifact-sacrifice costs with only an artifact', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Ferrovore'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Ferrovore')
    const ferrovore: any = { id: 'ferrovore', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const artifact = { id: 'artifact-fodder', name: 'Artifact Fodder', type_line: 'Artifact',
      ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    const creature = { id: 'creature-fodder', name: 'Creature Fodder', type_line: 'Creature — Beast',
      power: '2', toughness: '2', ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    seats[0].battlefieldCards.push({ ...ferrovore, enteredTurnNumber: 0 },
      { ...artifact, enteredTurnNumber: 0 }, { ...creature, enteredTurnNumber: 0 })
    seats[0].manaCounters.red = 1
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(ferrovore)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(ferrovore)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { red: 1 },
      additionalPermanentCost: { action: 'sacrifice', filter: 'artifact', count: 1 },
    })
    const activate = (costCardId: string) => activateLandAbility(seats, state, 1, ferrovore.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [costCardId])
    expect(activate(creature.id).ok).toBe(false)
    const activation = activate(artifact.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain(artifact.id)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(ferrovore, state.continuousEffects, seats, state)).toMatchObject({
      power: Number(ferrovore.power) + 3, toughness: Number(ferrovore.toughness),
    })
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(creature.id)
  })

  it('pays imported land-sacrifice costs to create tokens', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`, ['Goblin Trenches'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Goblin Trenches')
    const trenches: any = { id: 'goblin-trenches', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const land = { id: 'land-fodder', name: 'Forest', type_line: 'Basic Land — Forest',
      ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    const creature = { id: 'creature-fodder', name: 'Creature Fodder', type_line: 'Creature — Beast',
      power: '2', toughness: '2', ownerSeatId: 1, rotation: 0, colors: [], keywords: [] }
    seats[0].battlefieldCards.push({ ...trenches, enteredTurnNumber: 0 },
      { ...land, enteredTurnNumber: 0 }, { ...creature, enteredTurnNumber: 0 })
    seats[0].manaCounters.colorless = 2
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(trenches)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(trenches)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 2 },
      additionalPermanentCost: { action: 'sacrifice', filter: 'land', count: 1 },
    })
    const activate = (costCardId: string) => activateLandAbility(seats, state, 1, trenches.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [costCardId])
    expect(activate(creature.id).ok).toBe(false)
    const activation = activate(land.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain(land.id)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(2)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(creature.id)
  })

  it('activates an imported graveyard ability and exiles its source as a cost', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Bramble Wurm'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Bramble Wurm')
    const wurm: any = { id: 'bramble-wurm', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].graveyardCards.push(wurm)
    seats[0].manaCounters = { ...seats[0].manaCounters, green: 1, colorless: 2 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(wurm)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(wurm)?.activatedAbilities?.[0]).toMatchObject({
      activationZone: 'graveyard', exileSource: true, manaCost: { generic: 2, green: 1 },
    })
    const activation = activateLandAbility(seats, state, 1, wurm.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards.map((card: any) => card.id)).toEqual([wurm.id])
    expect(seats[0].manaCounters).toMatchObject({ green: 0, colorless: 0 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(25)
  })

  it('exiles an imported permanent source to pay its battlefield activation cost', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`, ['Inquisitive Puppet'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Inquisitive Puppet')
    const puppet: any = { id: 'inquisitive-puppet', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0,
      enteredTurnNumber: 0 }
    database.close()

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(puppet)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(puppet)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(puppet)?.activatedAbilities?.[0]).toMatchObject({
      exileSource: true,
      instructions: [{ type: 'effectProgram', program: [{ op: 'createTokens', amount: 1 }] }],
    })
    const activation = activateLandAbility(seats, state, 1, puppet.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].battlefieldCards).not.toContain(puppet)
    expect(seats[0].exileCards).toContain(puppet)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((card: any) => card.name === 'Human')).toBe(true)
  })

  it('activates an imported graveyard ability that returns its source to hand', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Bestial Bloodline'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Bestial Bloodline')
    const bloodline: any = { id: 'bestial-bloodline', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].graveyardCards.push(bloodline)
    seats[0].manaCounters = { ...seats[0].manaCounters, green: 1, colorless: 4 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(bloodline)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(bloodline)?.activatedAbilities?.[0]).toMatchObject({
      activationZone: 'graveyard', manaCost: { generic: 4, green: 1 },
    })
    const activation = activateLandAbility(seats, state, 1, bloodline.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual([bloodline.id])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual([bloodline.id])
  })

  it('activates an imported battlefield ability that returns its source to hand', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Lantern Spirit'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Lantern Spirit')
    const spirit: any = { id: 'lantern-spirit', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(spirit)
    seats[0].manaCounters = { ...seats[0].manaCounters, blue: 1 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spirit)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(spirit)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { blue: 1 },
    })
    const activation = activateLandAbility(seats, state, 1, spirit.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual([spirit.id])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual([spirit.id])
  })

  it('creates an imported token for its controller when TokenOwner is omitted', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Glittermonger'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Glittermonger')
    const glittermonger: any = { id: 'glittermonger', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(glittermonger)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(glittermonger)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(glittermonger)?.activatedAbilities?.[0]).toMatchObject({
      tapCost: true,
    })
    const activation = activateLandAbility(seats, state, 1, glittermonger.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(glittermonger.id)
    const treasure = seats[0].battlefieldCards.find((card: any) => card.isToken === true)
    expect(treasure).toMatchObject({ name: 'Treasure', ownerSeatId: 1 })
  })

  it('activates an imported hand ability and discards its source as a cost', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Ghost-Lit Redeemer'])[0]?.values?.[0]
    if (!row) throw new Error('Missing catalog card: Ghost-Lit Redeemer')
    const ghostLitRedeemer: any = { id: 'ghost-lit-redeemer', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(ghostLitRedeemer)
    seats[0].manaCounters = { ...seats[0].manaCounters, white: 1, colorless: 1 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(ghostLitRedeemer)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(ghostLitRedeemer)?.activatedAbilities?.[1]).toMatchObject({
      activationZone: 'hand', discardSource: true, manaCost: { generic: 1, white: 1 },
    })
    const activation = activateLandAbility(seats, state, 1, ghostLitRedeemer.id, 1)
    expect(activation.ok, activation.error).toBe(true)
    expect(seats[0].handCards).toHaveLength(0)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual([ghostLitRedeemer.id])
    expect(seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(24)
  })

  it('creates an imported Treasure token with its activatable mana ability', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Sudden Breakthrough'])[0].values[0]
    const spell: any = { id: 'sudden-breakthrough', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const bear: any = { id: 'target-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1,
      colors: [], keywords: [], power: '2', toughness: '2', rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(bear)
    seats[0].manaCounters = { ...seats[0].manaCounters, red: 2, colorless: 1 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: bear.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)

    const treasure = seats[0].battlefieldCards.find((card: any) => card.name === 'Treasure')
    expect(treasure).toMatchObject({ isToken: true, type_line: 'Token Artifact — Treasure',
      oracle_text: '{T}, Sacrifice this token: Add one mana of any color.' })
    expect(getCardActivatedAbilityDefinition(treasure)?.activatedAbilities?.[0]).toMatchObject({
      tapCost: true, sacrificeSource: true, manaAbility: true, manaChoice: 'color',
    })
    const activation = activateLandAbility(seats, state, 1, treasure.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, 'red')
    expect(activation.ok, activation.error).toBe(true)
    expect(state.stack ?? []).toEqual([]) // a mana ability doesn't use the stack (605.3b)
    expect(seats[0].manaCounters.red).toBe(2)
    expect(seats[0].battlefieldCards).not.toContain(treasure)
  })

  it('creates and activates a Food token from an imported spell', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Savor'])[0].values[0]
    const spell = { id: 'savor', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()

    const target = { id: 'target-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2,
      colors: [], keywords: [], power: '4', toughness: '4', rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters = { ...seats[0].manaCounters, black: 1, colorless: 3 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: target.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ power: 2, toughness: 2 })

    const food = seats[0].battlefieldCards.find((card: any) => card.name === 'Food')
    expect(food).toMatchObject({ isToken: true, type_line: 'Token Artifact — Food',
      oracle_text: '{2}, {T}, Sacrifice this token: You gain 3 life.' })
    expect(getCardActivatedAbilityDefinition(food)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 2 }, tapCost: true, sacrificeSource: true,
    })
    const activation = activateLandAbility(seats, state, 1, food.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
    expect(seats[0].battlefieldCards).not.toContain(food)
  })

  it('fires imported self-target triggers for both targeted spells and abilities', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Phantasmal Bear'])[0].values[0]
    const bear: any = { id: 'phantasmal-bear', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()

    for (const type of ['spell-targeted', 'ability-targeted']) {
      const source = { ...bear }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].battlefieldCards.push(source)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const event = type === 'spell-targeted'
        ? { type, cardId: source.id, targetCardId: source.id, seatId: 2, spellCardId: 'target-spell',
          spellType: 'Instant', stackObjectId: 'target-spell-stack' }
        : { type, cardId: 'target-ability-source', targetCardId: source.id, seatId: 2,
          stackObjectId: 'target-ability-stack' }

      expect(getStoredCardDefinition(source)).not.toBeNull()
      const definitions = flatBattlefieldTriggers(seats, [event], state)
      expect(queueTriggeredAbilities(seats, state, [event], definitions)).toBe(1)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[0].battlefieldCards).not.toContain(source)
      expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain(source.id)
    }
  })

  it('fires batched damage triggers only for matching damaged permanents', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const loadCard = (name: string, id: string, ownerSeatId: number): any => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = ? LIMIT 1`, [name])[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]),
        cmc: Number(row[3]), oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')),
        power: String(row[6]), toughness: String(row[7]), card_faces: [], ownerSeatId,
        colors: [], rotation: 0 }
    }
    const dromad = loadCard('Dromad Purebred', 'dromad', 1)
    const kazarov = loadCard('Kazarov, Sengir Pureblood', 'kazarov', 1)
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const opponentCreature = { id: 'opponent-creature', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', keywords: [], colors: [], ownerSeatId: 2 }
    const controllerCreature = { ...opponentCreature, id: 'controller-creature', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(dromad)
    seats[0].battlefieldCards.push(kazarov, controllerCreature)
    seats[1].battlefieldCards.push(opponentCreature)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(dromad)).not.toBeNull()
    const damageToAnotherCreature = { type: 'damage-dealt', sourceCardId: 'damage-source',
      targetCardId: controllerCreature.id, targetControllerSeatId: 1, targetIsCreature: true, amount: 1 }
    expect(queueTriggeredAbilities(seats, state, [damageToAnotherCreature], getBattlefieldTriggeredAbilities)).toBe(0)
    const damageToDromad = { ...damageToAnotherCreature, targetCardId: dromad.id }
    expect(queueTriggeredAbilities(seats, state, [damageToDromad], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)

    expect(getStoredCardDefinition(kazarov)).not.toBeNull()
    const damageToOpponentCreature = { ...damageToAnotherCreature, targetCardId: opponentCreature.id,
      targetControllerSeatId: 2 }
    expect(queueTriggeredAbilities(seats, state, [damageToOpponentCreature], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(kazarov.plusOneCounters).toBe(1)
    const kazarovAbility = flatBattlefieldTriggers(seats, [damageToAnotherCreature], state)
      .find((ability: any) => ability.sourceCardId === kazarov.id)
    expect(queueTriggeredAbilities(seats, state, [damageToAnotherCreature], [
      { ...kazarovAbility, filterDamageTargetController: 'controller' },
    ])).toBe(1)
  })

  it('fires imported life-gain triggers only when their controller gains life', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Bloodbond Vampire'])[0].values[0]
    database.close()
    const vampire: any = { id: 'bloodbond-vampire', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(vampire)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(vampire)).not.toBeNull()
    const controllerGain = { type: 'life-changed', seatId: 1, delta: 1 }
    expect(queueTriggeredAbilities(seats, state, [controllerGain],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(vampire.plusOneCounters).toBe(1)

    const opponentGain = { type: 'life-changed', seatId: 2, delta: 1 }
    expect(queueTriggeredAbilities(seats, state, [opponentGain],
      getBattlefieldTriggeredAbilities)).toBe(0)
    const controllerLoss = { type: 'life-changed', seatId: 1, delta: -1 }
    expect(queueTriggeredAbilities(seats, state, [controllerLoss],
      getBattlefieldTriggeredAbilities)).toBe(0)
    expect(vampire.plusOneCounters).toBe(1)
  })

  it('lets Dawn of Hope pay its fixed-mana triggered Draw cost', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
      FROM cards WHERE name = ? LIMIT 1`, ['Dawn of Hope'])[0].values[0]
    database.close()
    const dawn: any = { id: 'dawn-of-hope', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    seats[0].mainDeck.push({ id: 'dawn-draw', name: 'Drawn Card', type_line: 'Sorcery', ownerSeatId: 1 })
    seats[0].battlefieldCards.push(dawn)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(dawn)).not.toBeNull()
    const lifeGain = { type: 'life-changed', seatId: 1, delta: 1 }
    expect(queueTriggeredAbilities(seats, state, [lifeGain], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'payCost', mana: { generic: 2 } },
    })
    const paid = resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' })
    expect(paid.ok, paid.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('dawn-draw')
  })

  it('fires imported triggers for Spirit or Arcane spells cast by their controller', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Innocence Kami'])[0].values[0]
    database.close()
    const kami: any = { id: 'innocence-kami', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 90 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(kami)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const fire = (seatId: number, typeLine: string) => queueTriggeredAbilities(seats, state,
      [{ type: 'spell-cast', cardId: `spell-${seatId}`, seatId, typeLine }], getBattlefieldTriggeredAbilities)

    expect(getStoredCardDefinition(kami)).not.toBeNull()
    expect(fire(1, 'Creature — Spirit')).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(kami.rotation).toBe(0)

    kami.rotation = 90
    expect(fire(1, 'Sorcery — Arcane')).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(kami.rotation).toBe(0)
    expect(fire(1, 'Creature — Human')).toBe(0)
    expect(fire(2, 'Sorcery — Arcane')).toBe(0)
  })

  it('resolves an imported fixed-color Mana follow-up', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Priest of Gix'])[0].values[0]
    database.close()
    const priest: any = { id: 'priest-of-gix', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(priest)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(priest)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: priest.id,
      seatId: 1, typeLine: priest.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].manaCounters.black).toBe(3)
  })

  it('resolves an imported Amass follow-up into a Zombie Army', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Aven Eternal'])[0].values[0]
    database.close()
    const aven = { id: 'aven-eternal', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(aven)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(aven)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: aven.id,
      seatId: 1, typeLine: aven.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.name === 'Zombie Army')).toMatchObject({
      type_line: 'Token Creature — Zombie Army',
      isToken: true,
      plusOneCounters: 1,
    })
  })

  it('fires an imported trigger only for creature spells cast by its controller', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Beast Whisperer'])[0].values[0]
    database.close()
    const whisperer: any = { id: 'beast-whisperer', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: [{ id: `deck-${id}`, name: 'Filler', type_line: 'Land', ownerSeatId: id }] }))
    seats[0].battlefieldCards.push(whisperer)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const fire = (seatId: number, typeLine: string) => queueTriggeredAbilities(seats, state,
      [{ type: 'spell-cast', cardId: `spell-${seatId}`, seatId, typeLine }], getBattlefieldTriggeredAbilities)

    expect(getStoredCardDefinition(whisperer)).not.toBeNull()
    expect(fire(1, 'Creature — Bear')).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(1)
    expect(fire(1, 'Sorcery')).toBe(0)
    expect(fire(2, 'Creature — Human')).toBe(0)
  })

  it('fires a damage trigger when a source damages its own creature', () => {
    const ghoul = { id: 'nested-ghoul', name: 'Nested Ghoul',
      type_line: 'Creature — Phyrexian Zombie Warrior', mana_cost: '{3}{B}{B}',
      oracle_text: 'Whenever a source deals damage to this creature, create a 2/2 black Phyrexian Zombie creature token.',
      power: '4', toughness: '2', ownerSeatId: 1, colors: ['B'], keywords: [], rotation: 0 }
    const bear: any = { id: 'damage-source', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(ghoul)
    seats[1].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: bear.id, targetCardId: ghoul.id,
      targetControllerSeatId: 1, targetIsCreature: true, amount: 1 }

    expect(getStoredCardDefinition(ghoul)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [damage], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Phyrexian Zombie')).toHaveLength(1)
  })

  it('matches self-damage triggers on noncreature source permanents', () => {
    const artifact = { id: 'damaged-artifact', name: 'Damaged Artifact', type_line: 'Artifact',
      ownerSeatId: 1, rotation: 0 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(artifact)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const damage = { type: 'damage-dealt', sourceCardId: 'damage-source',
      targetCardId: artifact.id, targetControllerSeatId: 1, amount: 1 }
    const trigger = { eventType: 'damage-dealt', requiresDamageToSourceCard: true,
      sourceCardId: artifact.id, controllerSeatId: 1, instructions: [{
        type: 'effectProgram', program: [{ op: 'gainLife', players: 'you', amount: 1 }],
      }] }

    expect(queueTriggeredAbilities(seats, state, [damage], [trigger])).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(21)
  })

  it('resolves an imported self-Regenerate ability and uses its shield', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Ancient Silverback'])[0].values[0]
    const troll: any = { id: 'ancient-silverback', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(troll)
    seats[0].manaCounters = { ...seats[0].manaCounters, green: 1 }

    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(troll)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(troll)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 0, green: 1 },
      instructions: [{ type: 'effectProgram', program: [{ op: 'regenerate', objects: { source: true } }] }],
    })
    const activation = activateLandAbility(seats, state, 1, troll.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(troll.regenerationShields).toBe(1)

    troll.damageMarked = Number(troll.toughness)
    performStateBasedActions(seats, state)
    expect(seats[0].battlefieldCards).toContain(troll)
    expect(troll.rotation).toBe(90)
    expect(troll.damageMarked).toBe(0)
    expect(troll.regenerationShields).toBeUndefined()
  })

  it('resolves Boon of Erebos and regenerates its targeted creature', async () => {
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
    const spell = catalogCard('Boon of Erebos', 'boon-of-erebos', 1)
    const bear: any = catalogCard('Grizzly Bears', 'grizzly-bears', 2)
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: id === 1 ? 1 : 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(spell)
    seats[1].battlefieldCards.push(bear)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: bear.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(18)
    expect(bear.regenerationShields).toBe(1)

    bear.damageMarked = Number(bear.toughness)
    performStateBasedActions(seats, state)
    expect(seats[1].battlefieldCards).toContain(bear)
    expect(bear.rotation).toBe(90)
    expect(bear.damageMarked).toBe(0)
    expect(bear.regenerationShields).toBeUndefined()
  })

  it('resolves an imported self-Pump ability without a target picker', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Ridgeline Rager'])[0].values[0]
    const rager: any = { id: 'ridgeline-rager', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(rager)
    seats[0].manaCounters.red = 1
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(rager)).not.toBeNull()
    const ability = getCardActivatedAbilityDefinition(rager)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      manaCost: { generic: 0, red: 1 },
      instructions: [{ type: 'effectProgram', program: [{
        op: 'modify', objects: { source: true }, power: 1, duration: 'untilEndOfTurn',
      }] }],
    })
    expect(ability?.targets).toBeUndefined()
    const activation = activateLandAbility(seats, state, 1, rager.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(rager, state.continuousEffects, seats, state)).toMatchObject({
      power: Number(row[6]) + 1, toughness: Number(row[7]),
    })
  })

  it('enforces an imported activated ability limit once per turn', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Darkthicket Wolf'])[0].values[0]
    const wolf: any = { id: 'darkthicket-wolf', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['G'], rotation: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 4 } }))
    seats[0].battlefieldCards.push(wolf)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(wolf)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(wolf)?.activatedAbilities?.[0]).toMatchObject({ oncePerTurn: true })
    const firstActivation = activateLandAbility(seats, state, 1, wolf.id, 0)
    expect(firstActivation.ok, firstActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(wolf, state.continuousEffects, seats, state)).toMatchObject({
      power: Number(row[6]) + 2, toughness: Number(row[7]) + 2,
    })

    expect(activateLandAbility(seats, state, 1, wolf.id, 0)).toMatchObject({
      ok: false, error: 'That ability can be activated only once each turn.',
    })
  })

  it('prevents a targeted creature from blocking after an imported ability resolves', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const statement = database.prepare(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`)
    statement.bind(['Chainwhip Cyclops'])
    if (!statement.step()) throw new Error('Missing catalog card: Chainwhip Cyclops')
    const row = statement.get()
    statement.free()
    database.close()
    const cyclops: any = { id: 'chainwhip-cyclops', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const target = { id: 'target-creature', name: 'Target Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    const attacker = { id: 'attacker', name: 'Attacker', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 1, colors: [], keywords: [], rotation: 90 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(cyclops, attacker)
    seats[1].battlefieldCards.push(target)
    seats[0].manaCounters.red = 1
    seats[0].manaCounters.colorless = 3
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(cyclops)).not.toBeNull()
    const activation = activateLandAbility(seats, state, 1, cyclops.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords).toContain("Can't block")

    state.step = 'declareBlockers'
    state.attackers = [{ cardId: attacker.id, defenderSeatId: 2 }]
    expect(declareBlocker(seats, state, 2, target.id, attacker.id)).toMatchObject({
      ok: false, error: 'This creature cannot block this turn.',
    })
  })

  it('resolves Gift of the Viper with each fixed counter type and its untap follow-up', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Gift of the Viper'])[0].values[0]
    const spell: any = { id: 'gift-of-the-viper', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    database.close()
    const target: any = { id: 'gift-target', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 1, colors: [], keywords: [], card_faces: [], rotation: 90 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].handCards.push(spell)
    seats[0].battlefieldCards.push(target)
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const definition = getCardSpellDefinition(spell)
    if (!definition) throw new Error('Gift of the Viper should have an imported spell definition')
    const cast = castSpell(seats, state, 1, spell.id, definition, { targetCardId: target.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target).toMatchObject({ plusOneCounters: 1, reachCounters: 1, deathtouchCounters: 1, rotation: 0 })
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state).keywords)
      .toEqual(expect.arrayContaining(['Reach', 'Deathtouch']))
  })

  it('resolves an imported self-targeted counter ability without a target picker', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Jungle Delver'])[0].values[0]
    const delver: any = { id: 'jungle-delver', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(delver)
    seats[0].manaCounters.colorless = 3
    seats[0].manaCounters.green = 1
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(delver)).not.toBeNull()
    const ability = getCardActivatedAbilityDefinition(delver)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({
      manaCost: { generic: 3, green: 1 },
      instructions: [{ type: 'effectProgram', program: [{
        op: 'addCounters', objects: { source: true }, counterType: '+1/+1', amount: 1,
      }] }],
    })
    expect(ability?.targets).toBeUndefined()
    const activation = activateLandAbility(seats, state, 1, delver.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(delver.plusOneCounters).toBe(1)
  })

  it('resolves an imported player-or-planeswalker damage ability against a player', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Flamewave Invoker'])[0].values[0]
    const invoker: any = { id: 'flamewave-invoker', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    const opposingCreature = { id: 'opposing-creature', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    seats[0].battlefieldCards.push(invoker)
    seats[1].battlefieldCards.push(opposingCreature)
    seats[0].manaCounters.colorless = 7
    seats[0].manaCounters.red = 1
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(invoker)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(invoker)?.activatedAbilities?.[0]).toMatchObject({
      instructions: [{ type: 'effectProgram', targets: [{
        cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requirePlaneswalker: true,
      }], targetSeatId: 'targetSeat', program: [{
        op: 'dealDamage', amount: 5, targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' },
      }] }],
    })
    expect(activateLandAbility(seats, state, 1, invoker.id, 0, opposingCreature.id).ok).toBe(false)
    const activation = activateLandAbility(seats, state, 1, invoker.id, 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(15)

    const planeswalker = { id: 'opposing-planeswalker', name: 'Chandra', type_line: 'Planeswalker — Chandra',
      numberCounter: 8, ownerSeatId: 2, colors: [], keywords: [], rotation: 0 }
    seats[1].battlefieldCards.push(planeswalker)
    invoker.tapped = false
    seats[0].manaCounters.colorless = 7
    seats[0].manaCounters.red = 1
    state.prioritySeatId = 1
    const planeswalkerActivation = activateLandAbility(seats, state, 1, invoker.id, 0, planeswalker.id)
    expect(planeswalkerActivation.ok, planeswalkerActivation.error).toBe(true)
    const planeswalkerResolution = resolveTopOfStack(seats, state)
    expect(planeswalkerResolution.ok, planeswalkerResolution.error).toBe(true)
    expect(planeswalker.numberCounter).toBe(3)
  })

  it('lets imported opponent-or-planeswalker damage abilities target opponents and any planeswalker', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Zealot of the God-Pharaoh'])[0].values[0]
    const zealot: any = { id: 'zealot-of-the-god-pharaoh', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0, enteredTurnNumber: 0 }
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 10, green: 0, colorless: 10 } }))
    const ownPlaneswalker = { id: 'own-planeswalker', name: 'Jace', type_line: 'Planeswalker — Jace',
      numberCounter: 5, ownerSeatId: 1, colors: [], keywords: [], rotation: 0 }
    const opposingPlaneswalker = { ...ownPlaneswalker, id: 'opposing-planeswalker', ownerSeatId: 2 }
    seats[0].battlefieldCards.push(zealot, ownPlaneswalker)
    seats[1].battlefieldCards.push(opposingPlaneswalker)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(zealot)).not.toBeNull()
    expect(getCardActivatedAbilityDefinition(zealot)?.activatedAbilities?.[0]).toMatchObject({
      instructions: [{ type: 'effectProgram', targets: [{
        cardId: 'targetCard', seatId: 'targetSeat', requirePermanent: true, requirePlaneswalker: true,
        requireOpponent: true,
      }] }],
    })
    expect(activateLandAbility(seats, state, 1, zealot.id, 0, undefined, undefined, 1).ok).toBe(false)

    const activation = activateLandAbility(seats, state, 1, zealot.id, 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(18)

    state.prioritySeatId = 1
    const planeswalkerActivation = activateLandAbility(seats, state, 1, zealot.id, 0, opposingPlaneswalker.id)
    expect(planeswalkerActivation.ok, planeswalkerActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(opposingPlaneswalker.numberCounter).toBe(3)

    // BF2: "target opponent or planeswalker" is any planeswalker, your own too.
    state.prioritySeatId = 1
    const ownActivation = activateLandAbility(seats, state, 1, zealot.id, 0, ownPlaneswalker.id)
    expect(ownActivation.ok, ownActivation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(ownPlaneswalker.numberCounter).toBe(3)
  })

  it('casts imported graveyard-target spells (Raise Dead, Miraculous Recovery)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords
        FROM cards WHERE name = '${name}' LIMIT 1`)[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const raiseDead = catalogCard('Raise Dead', 'raise-dead')
    const recovery = catalogCard('Miraculous Recovery', 'recovery')
    const helpingHand = catalogCard('Helping Hand', 'helping-hand')
    database.close()
    const table = (): any => {
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 5, blue: 0, black: 1, red: 0, green: 0, colorless: 0 } }))
      seats[0].graveyardCards.push({ id: 'dead-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1,
        power: '2', toughness: '2', colors: ['G'], keywords: [] },
      { id: 'dead-spell', name: 'Spell', type_line: 'Sorcery', ownerSeatId: 1, colors: [], keywords: [] })
      seats[1].graveyardCards.push({ id: 'their-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2,
        power: '2', toughness: '2', colors: ['G'], keywords: [] })
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      return { seats, state }
    }

    // Raise Dead: only a creature card in your own graveyard is a legal target.
    const raise = table()
    raise.seats[0].handCards.push(raiseDead)
    const raiseDefinition = getCardSpellDefinition(raiseDead)
    for (const illegal of ['dead-spell', 'their-bear']) {
      expect(castSpell(raise.seats, raise.state, 1, raiseDead.id, raiseDefinition, { targetCardId: illegal }).ok).toBe(false)
    }
    const cast = castSpell(raise.seats, raise.state, 1, raiseDead.id, raiseDefinition, { targetCardId: 'dead-bear' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(raise.seats, raise.state).ok).toBe(true)
    expect(raise.seats[0].handCards.map((card: any) => card.id)).toEqual(['dead-bear'])

    // Miraculous Recovery: the creature returns, then gets the +1/+1 counter.
    const recover = table()
    recover.seats[0].handCards.push(recovery)
    const recovered = castSpell(recover.seats, recover.state, 1, recovery.id, getCardSpellDefinition(recovery),
      { targetCardId: 'dead-bear' })
    expect(recovered.ok, recovered.error).toBe(true)
    expect(resolveTopOfStack(recover.seats, recover.state).ok).toBe(true)
    const bear: any = recover.seats[0].battlefieldCards.find((card: any) => card.name === 'Bear')
    expect(bear).toBeDefined()
    expect(bear.plusOneCounters).toBe(1)

    const help = table()
    const smallCreature = { id: 'small-creature', name: 'Small Creature', type_line: 'Creature — Bear',
      cmc: 3, ownerSeatId: 1, power: '2', toughness: '2', colors: ['G'], keywords: [] }
    const largeCreature = { ...smallCreature, id: 'large-creature', cmc: 4 }
    help.seats[0].graveyardCards.push(smallCreature, largeCreature)
    help.seats[0].handCards.push(helpingHand)
    const helpingHandDefinition = getCardSpellDefinition(helpingHand)
    expect(castSpell(help.seats, help.state, 1, helpingHand.id, helpingHandDefinition,
      { targetCardId: largeCreature.id }).ok).toBe(false)
    const helpingHandCast = castSpell(help.seats, help.state, 1, helpingHand.id, helpingHandDefinition,
      { targetCardId: smallCreature.id })
    expect(helpingHandCast.ok, helpingHandCast.error).toBe(true)
    expect(resolveTopOfStack(help.seats, help.state).ok).toBe(true)
    expect(help.seats[0].battlefieldCards.find((card: any) => card.id === smallCreature.id)?.rotation).toBe(90)
  })

  it('runs an imported library search, then the steps after it (Environmental Sciences)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards
      WHERE name = 'Environmental Sciences' LIMIT 1`)[0].values[0]
    database.close()
    const sciences = { id: 'sciences', name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]),
      cmc: Number(row[3]), oracle_text: String(row[4]), keywords: [], card_faces: [], ownerSeatId: 1, colors: [] }
    const definition = getCardSpellDefinition(sciences)
    expect(definition?.instructions.map((instruction: any) => instruction.program.map((step: any) => step.op)))
      .toEqual([['searchLibrary'], ['gainLife']])

    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }))
    seats[0].handCards.push(sciences)
    seats[0].mainDeck.push(
      { id: 'library-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 },
      { id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 },
    )
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const cast = castSpell(seats, state, 1, sciences.id, definition, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingLibrarySearch: true })
    expect(seats[0].pendingLandcycling).toMatchObject({ keyword: 'Environmental Sciences', searchKind: 'basic-land',
      destination: 'hand', reveal: true })
    // Only the basic land is a legal choice.
    expect(resolveLandcycling(seats[0], 'library-bear', Math.random, false, state, seats).ok).toBe(false)
    expect(resolveLandcycling(seats[0], 'library-forest', Math.random, false, state, seats).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['library-forest'])
    expect(seats[0].lifeTotal).toBe(20)
    // The spell continues with its next instruction.
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(22)
    expect(state.stack).toHaveLength(0)
  })

  it('resolves an imported optional library search and shuffles afterward (Farhaven Elf)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = 'Farhaven Elf' LIMIT 1`)[0]?.values[0]
    if (!row) throw new Error('Missing catalog card: Farhaven Elf')
    const elf = { id: 'farhaven-elf', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['G'] }
    database.close()

    const forest: any = { id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const mountain = { id: 'library-mountain', name: 'Mountain', type_line: 'Basic Land — Mountain', ownerSeatId: 1 }
    const bear: any = { id: 'library-bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
      mainDeck: id === 1 ? [forest, mountain, bear] : [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(elf)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(elf)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: elf.id, seatId: 1, typeLine: elf.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }))
      .toMatchObject({ ok: true, pendingLibrarySearch: true })
    expect(seats[0].pendingLandcycling).toMatchObject({
      searchKind: 'basic-land', destination: 'battlefieldTapped', optionalSearch: true,
    })

    const found = resolveLandcycling(seats[0], forest.id, () => 0, false, state, seats)
    expect(found.ok, found.error).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual([elf.id, forest.id])
    expect(forest.rotation).toBe(90)
    expect(seats[0].mainDeck.map((card: any) => card.id)).toEqual([bear.id, mountain.id])
    expect(seats[0].pendingLandcycling).toBeNull()
  })

  it('lets Broken Bond put a land from its controller hand onto the battlefield', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards
      WHERE name = 'Broken Bond' LIMIT 1`)[0].values[0]
    database.close()
    const spell = { id: 'broken-bond', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['G'], keywords: [] }
    const artifact = { id: 'target-artifact', name: 'Target Artifact', type_line: 'Artifact',
      ownerSeatId: 2, colors: [], keywords: [] }
    const land = { id: 'hand-forest', name: 'Forest', type_line: 'Basic Land — Forest',
      ownerSeatId: 1, colors: [], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 } }))
    seats[0].handCards.push(spell, land)
    seats[1].battlefieldCards.push(artifact)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: artifact.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1,
      decision: { type: 'chooseOption', options: expect.arrayContaining([
        expect.objectContaining({ value: land.id }), expect.objectContaining({ value: 'decline' }),
      ]) } })
    const choice = resolvePendingKeywordChoice(seats, state, 1, { value: land.id })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(land.id)
    expect(seats[0].handCards.map((card: any) => card.id)).not.toContain(land.id)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toContain(artifact.id)
    expect(state.stack).toHaveLength(0)
  })

  it('lets imported Dramatic Entrance choose a green creature from hand', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = 'Dramatic Entrance' LIMIT 1`)[0].values[0]
    database.close()
    const spell = { id: 'dramatic-entrance', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['G'], keywords: [] }
    const greenCreature = { id: 'green-creature', name: 'Green Creature', type_line: 'Creature — Elf',
      ownerSeatId: 1, colors: ['G'], keywords: [] }
    const blueCreature = { id: 'blue-creature', name: 'Blue Creature', type_line: 'Creature — Wizard',
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 3 } }))
    seats[0].handCards.push(spell, greenCreature, blueCreature)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value))
      .toEqual(expect.arrayContaining([greenCreature.id, 'decline']))
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.value))
      .not.toContain(blueCreature.id)

    const choice = resolvePendingKeywordChoice(seats, state, 1, { value: greenCreature.id })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(greenCreature.id)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(blueCreature.id)
    expect(state.stack).toHaveLength(0)
  })

  it('lets Survivor of the Unseen put a chosen hand card on top after drawing', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = 'Survivor of the Unseen' LIMIT 1`)[0].values[0]
    database.close()
    const survivor = { id: 'survivor', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['U'], rotation: 0 }
    const selected = { id: 'from-hand', name: 'Selected Card', type_line: 'Artifact', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(survivor)
    seats[0].handCards.push(selected)
    seats[0].mainDeck.push(
      { id: 'draw-one', name: 'Draw One', type_line: 'Instant', ownerSeatId: 1 },
      { id: 'draw-two', name: 'Draw Two', type_line: 'Sorcery', ownerSeatId: 1 },
    )
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(survivor)).not.toBeNull()
    const activation = activateLandAbility(seats, state, 1, survivor.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1,
      decision: { type: 'chooseObjects', min: 1, max: 1 } })
    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: [selected.id] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].mainDeck.at(-1)).toEqual(selected)
    expect(seats[0].handCards.map((card: any) => card.id)).not.toContain(selected.id)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['draw-one', 'draw-two']),
    )
    expect(state.stack).toHaveLength(0)
  })

  it('reveals a searched tutor target and puts it on top after shuffling (Mystical Tutor)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text FROM cards
      WHERE name = 'Mystical Tutor' LIMIT 1`)[0].values[0]
    database.close()
    const tutor = { id: 'mystical-tutor', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: ['U'], keywords: [] }
    const target = { id: 'library-sorcery', name: 'Target Sorcery', type_line: 'Sorcery', ownerSeatId: 1 }
    const filler = { id: 'library-artifact', name: 'Filler Artifact', type_line: 'Artifact', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].handCards.push(tutor)
    seats[0].mainDeck.push(target, filler)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(tutor)).not.toBeNull()
    const cast = castSpell(seats, state, 1, tutor.id, getCardSpellDefinition(tutor), {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingLibrarySearch: true })
    expect(seats[0].pendingLandcycling).toMatchObject({ destination: 'libraryTop',
      searchKind: 'card-types', searchValue: 'Instant|Sorcery', reveal: true })
    expect(resolveLandcycling(seats[0], target.id, Math.random, false, state, seats))
      .toMatchObject({ ok: true, found: true, revealedCardName: target.name, destination: 'libraryTop' })
    expect(seats[0].mainDeck.at(-1)).toEqual(target)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
  })

  it('runs a mandatory library search from a triggered search effect', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text
      FROM cards WHERE name = 'Rune-Scarred Demon' LIMIT 1`)[0].values[0]
    database.close()
    const demon = { id: 'rune-scarred-demon', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]), card_faces: [],
      ownerSeatId: 1, colors: [], keywords: [] }
    const libraryCard = { id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(demon)
    seats[0].mainDeck.push(libraryCard)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: demon.id, seatId: 1, typeLine: demon.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingLibrarySearch: true })
    expect(seats[0].pendingLandcycling).toMatchObject({
      keyword: 'Rune-Scarred Demon', searchKind: 'any-card', destination: 'hand',
    })
    expect(seats[0].pendingLandcycling.optionalSearch).toBeUndefined()
    expect(resolveLandcycling(seats[0], null, Math.random, true, state, seats).ok).toBe(false)
    expect(resolveLandcycling(seats[0], libraryCard.id, Math.random, false, state, seats).ok).toBe(true)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: libraryCard.id }))
  })

  it('lets a triggered optional library search be declined (Wild Wanderer)', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Wild Wanderer'])[0].values[0]
    database.close()
    const wanderer = { id: 'wild-wanderer', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: [], rotation: 0 }
    const forest: any = { id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }))
    seats[0].battlefieldCards.push(wanderer)
    seats[0].mainDeck.push(forest)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1,
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(wanderer)).not.toBeNull()
    const entered = { type: 'permanent-entered', cardId: wanderer.id, seatId: 1, typeLine: wanderer.type_line }
    expect(queueTriggeredAbilities(seats, state, [entered],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].pendingLandcycling).toMatchObject({
      keyword: 'Wild Wanderer', searchKind: 'basic-land', destination: 'battlefieldTapped',
      optionalSearch: true, candidateCardIds: [forest.id],
    })
    expect(resolveLandcycling(seats[0], null, Math.random, true, state, seats))
      .toMatchObject({ ok: true, found: false, declined: true })
    expect(seats[0].mainDeck).toContain(forest)
    expect(seats[0].handCards).not.toContain(forest)
  })

  it('puts imported target permanents on the top or bottom of their owners library', async () => {
    // The catalog cards as a game has them.
    const catalog = await loadCommanderCardMap(['Disempower', 'Eternal Isolation'])
    const cases = [
      { name: 'Disempower', oracle: "Put target artifact or enchantment on top of its owner's library.",
        position: 'top', manaCost: '{1}{W}', typeLine: 'Artifact' },
      { name: 'Eternal Isolation', oracle: "Put target creature with power 4 or greater on the bottom of its owner's library.",
        position: 'bottom', manaCost: '{1}{W}', typeLine: 'Creature — Bear', power: '4' },
    ]
    for (const [index, item] of cases.entries()) {
      const spell = { ...catalog.get(item.name), id: `library-spell-${index}`, ownerSeatId: 1 }
      const target = { id: `library-target-${index}`, name: 'Target Permanent', type_line: item.typeLine,
        ownerSeatId: 2, power: item.power, toughness: '4', colors: [], keywords: [] }
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
        battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 10, blue: 0, black: 0, red: 0, green: 0, colorless: 10 } }))
      seats[0].handCards.push(spell)
      seats[0].battlefieldCards.push(target)
      seats[1].mainDeck.push({ id: `existing-${index}`, name: 'Existing card', type_line: 'Sorcery', ownerSeatId: 2 })
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const definition = getCardSpellDefinition(spell)

      expect(getStoredCardDefinition(spell)).not.toBeNull()
      expect(getCardSpellDefinition(spell)?.instructions[0]).toMatchObject({
        type: 'effectProgram', program: [{ op: 'move', to: 'library', libraryPosition: item.position }],
      })
      const cast = castSpell(seats, state, 1, spell.id, definition, { targetCardId: target.id })
      expect(cast.ok, cast.error).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(seats[1].mainDeck.map((card: any) => card.id)).toEqual(item.position === 'top'
        ? [`existing-${index}`, target.id]
        : [target.id, `existing-${index}`])
      expect(seats[0].battlefieldCards).not.toContain(target)
    }
  })

  it('puts unselected imported Dig cards at the bottom of the library', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Floriferous Vinewall'])[0].values[0]
    database.close()
    const vinewall = { id: 'floriferous-vinewall', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['G'] }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: id === 1 ? 1 : 0 } }))
    seats[0].handCards.push(vinewall)
    const inspected = [
      ...['second', 'third', 'fourth', 'fifth', 'sixth'].map((id) => ({ id: `looked-${id}`, type_line: 'Instant' })),
      { id: 'selected-land', type_line: 'Basic Land — Forest' },
    ].map((card) => ({ ...card, name: card.id, ownerSeatId: 1 }))
    seats[0].mainDeck.push({ id: 'existing-bottom', name: 'Existing Bottom', type_line: 'Sorcery', ownerSeatId: 1 },
      ...inspected)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(vinewall)).not.toBeNull()
    const cast = castSpell(seats, state, 1, vinewall.id, getCardSpellDefinition(vinewall))
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'chooseObjects', min: 0, max: 1 } })

    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: ['selected-land'] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain('selected-land')
    expect(seats[0].mainDeck).toHaveLength(6)
    expect(new Set(seats[0].mainDeck.slice(0, 5).map((card: any) => card.id)))
      .toEqual(new Set(inspected.slice(0, 5).map((card) => card.id)))
    expect(seats[0].mainDeck[5].id).toBe('existing-bottom')
    expect(state.stack).toHaveLength(0)
  })

  it('lets Acolyte of Affliction return an optional permanent from its controller graveyard', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Acolyte of Affliction'])[0].values[0]
    database.close()
    const acolyte = { id: 'acolyte', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['B', 'G'] }
    const artifact = { id: 'graveyard-artifact', name: 'Artifact', type_line: 'Artifact', ownerSeatId: 1 }
    const instant = { id: 'graveyard-instant', name: 'Instant', type_line: 'Instant', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
    seats[0].battlefieldCards.push(acolyte)
    seats[0].graveyardCards.push(artifact, instant)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(acolyte)).not.toBeNull()
    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-entered', cardId: acolyte.id, seatId: 1, typeLine: acolyte.type_line,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 0, max: 1 },
    })
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.id)).toEqual([artifact.id])

    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: [artifact.id] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(artifact.id)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain(instant.id)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).not.toContain(artifact.id)
  })

  it('resolves Sudden Reclamation creature and land choices in sequence', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Sudden Reclamation'])[0].values[0]
    database.close()
    const spell = { id: 'sudden-reclamation', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['G'] }
    const creature = { id: 'graveyard-creature', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const otherCreature = { id: 'other-graveyard-creature', name: 'Wolf', type_line: 'Creature — Wolf', ownerSeatId: 1 }
    const land = { id: 'graveyard-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const otherLand = { id: 'other-graveyard-land', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 1 }
    const milled = Array.from({ length: 4 }, (_, index) => ({
      id: `milled-${index}`, name: `Milled ${index}`, type_line: 'Instant', ownerSeatId: 1,
    }))
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0,
        colorless: id === 1 ? 3 : 0 } }))
    seats[0].handCards.push(spell)
    seats[0].graveyardCards.push(creature, otherCreature, land, otherLand)
    seats[0].mainDeck.push(...milled)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(spell)).not.toBeNull()
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
    const creatureChoice = resolvePendingKeywordChoice(seats, state, 1, { values: [creature.id] })
    expect(creatureChoice.ok, creatureChoice.error).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
    const landChoice = resolvePendingKeywordChoice(seats, state, 1, { values: [land.id] })
    expect(landChoice.ok, landChoice.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(expect.arrayContaining([creature.id, land.id]))
    expect(seats[0].graveyardCards.map((card: any) => card.id)).not.toEqual(expect.arrayContaining([creature.id, land.id]))
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining([otherCreature.id, otherLand.id]),
    )
    expect(state.stack).toHaveLength(0)
  })

  it('resolves an imported mandatory single-creature return choice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
      FROM cards WHERE name = ? LIMIT 1`, ['Ambush Krotiq'])[0].values[0]
    database.close()
    const krotiq = { id: 'ambush-krotiq', name: String(row[0]), type_line: String(row[1]),
      mana_cost: String(row[2]), cmc: Number(row[3]), oracle_text: String(row[4]),
      keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]), toughness: String(row[7]),
      card_faces: [], ownerSeatId: 1, colors: ['G'] }
    const bear: any = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1 }
    const wolf = { id: 'wolf', name: 'Wolf', type_line: 'Creature — Wolf', ownerSeatId: 1 }
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0,
        colorless: id === 1 ? 5 : 0 } }))
    seats[0].handCards.push(krotiq)
    seats[0].battlefieldCards.push(bear, wolf)
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    expect(getStoredCardDefinition(krotiq)).not.toBeNull()
    const cast = castSpell(seats, state, 1, krotiq.id, getCardSpellDefinition(krotiq), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'chooseObjects', min: 1, max: 1 },
    })

    const choice = resolvePendingKeywordChoice(seats, state, 1, { values: [bear.id] })
    expect(choice.ok, choice.error).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toContain(bear.id)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(krotiq.id)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain(bear.id)
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain(wolf.id)
  })

  it('casts imported permanents and runs their activated and enters abilities', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = '${name}' LIMIT 1`)[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId: 1, colors: [] }
    }
    const archivist = catalogCard('Archivist', 'archivist')
    const guardmage = catalogCard('Elite Guardmage', 'guardmage')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 1, blue: 3, black: 0, red: 0, green: 0, colorless: 4 } }))
    seats[0].handCards.push(archivist, guardmage)
    seats[0].mainDeck.push(...['a', 'b', 'c'].map((id) => ({ id: `library-${id}`, name: 'Card', type_line: 'Sorcery', ownerSeatId: 1 })))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }

    // Archivist ({2}{U}{U}): the imported definition supplies the creature spell.
    const archivistCast = castSpell(seats, state, 1, archivist.id, getCardSpellDefinition(archivist), {})
    expect(archivistCast.ok, archivistCast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const onBattlefield = seats[0].battlefieldCards.find((card: any) => card.id === archivist.id)
    expect(onBattlefield).toBeDefined()
    // Its imported {T}: Draw a card. (A creature that just entered can't use {T}.)
    expect(activateLandAbility(seats, state, 1, archivist.id, 0).ok).toBe(false)
    onBattlefield.enteredTurnNumber = 0
    state.cardsEnteredOrChangedControlThisTurn = []
    const activation = activateLandAbility(seats, state, 1, archivist.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['guardmage', 'library-c'])

    // Elite Guardmage: its imported enters trigger gains 3 life and draws.
    const guardmageCast = castSpell(seats, state, 1, guardmage.id, getCardSpellDefinition(guardmage), {})
    expect(guardmageCast.ok, guardmageCast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    // The server queues triggers from the resolution's events.
    expect(queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(state.stack.map((item: any) => item.sourceCardId)).toEqual([guardmage.id])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['library-c', 'library-b'])
  })

  it('targets with imported activated abilities and enters triggers', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const catalogCard = (name: string, id: string, ownerSeatId = 1) => {
      const row = database.exec(`SELECT name, type_line, mana_cost, cmc, oracle_text, keywords, power, toughness
        FROM cards WHERE name = '${name}' LIMIT 1`)[0].values[0]
      return { id, name: String(row[0]), type_line: String(row[1]), mana_cost: String(row[2]), cmc: Number(row[3]),
        oracle_text: String(row[4]), keywords: JSON.parse(String(row[5] ?? '[]')), power: String(row[6]),
        toughness: String(row[7]), card_faces: [], ownerSeatId, colors: [], rotation: 0 }
    }
    const shielddare = catalogCard('Kithkin Shielddare', 'shielddare')
    const witsniper = catalogCard('Merrow Witsniper', 'witsniper')
    database.close()
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, handCards: [],
      battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 0 } }))
    const blocker = { id: 'blocker', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2, power: '2', toughness: '2',
      rotation: 0, colors: [], keywords: [] }
    const idle = { ...blocker, id: 'idle' }
    seats[0].battlefieldCards.push({ ...shielddare, enteredTurnNumber: 0 })
    seats[1].battlefieldCards.push(blocker, idle)
    seats[1].mainDeck.push({ id: 'their-top', name: 'Card', type_line: 'Sorcery', ownerSeatId: 2 })
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
      activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
      attackers: [], blockers: [{ cardId: 'blocker', attackerCardId: 'someone' }] }

    // Kithkin Shielddare: {W}, {T}: target blocking creature gets +2/+2.
    expect(activateLandAbility(seats, state, 1, shielddare.id, 0, 'idle'))
      .toMatchObject({ ok: false, error: 'That is not a legal target for this ability.' })
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
    const activation = activateLandAbility(seats, state, 1, shielddare.id, 0, 'blocker')
    expect(activation.ok, activation.error).toBe(true)
    expect(state.stack[0].targets).toEqual([expect.objectContaining({ cardId: 'blocker', requireBlocking: true })])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(deriveCardCharacteristics(blocker, state.continuousEffects, seats, state)).toMatchObject({ power: 4, toughness: 4 })

    // Merrow Witsniper: its enters trigger asks for a target player.
    state.step = 'precombatMain'
    state.activeSeatId = 1
    state.prioritySeatId = 1
    seats[0].handCards.push(witsniper)
    const cast = castSpell(seats, state, 1, witsniper.id, getCardSpellDefinition(witsniper), {})
    expect(cast.ok, cast.error).toBe(true)
    const entered = resolveTopOfStack(seats, state)
    expect(entered.ok).toBe(true)
    queueTriggeredAbilities(seats, state, entered.events ?? [], getBattlefieldTriggeredAbilities)
    expect(triggerTargetView(state)).toMatchObject({ targetKind: 'player', candidateSeatIds: [1, 2] })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-top'])
  })

})
