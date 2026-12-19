import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition,
  getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { shouldRevealLibraryTopCards } from '../server/table-view.mjs'

const sliceNames = ['Goblin Boom Keg', 'Goblin Cannon', 'Goblin Firebomb', 'Goblin Lyre',
  'Gremlin Mine', 'Grim Bauble', 'Grinding Station', 'Grinning Totem', 'Heart-Shaped Herb',
  'Heliophial', 'Helm of Obedience', 'Helm of Possession', 'Hemlock Vial', 'Herbal Poultice',
  'Implement of Combustion', 'Implement of Examination', 'Implement of Ferocity',
  'Ingenuity Engine', 'Inscribed Tablet', "Investigator's Journal", "Jester's Cap",
  "Jester's Mask", 'Jinxed Idol', 'Jinxed Ring', 'Lantern of Insight', 'Leonin Bladetrap',
  'Lifespark Spellbomb', 'Living Armor', 'Lodestone Bauble', 'Magma Mine']
const activatedAbilityCounts: Record<string, number> = {
  'Goblin Boom Keg': 0, 'Goblin Cannon': 1, 'Goblin Firebomb': 1, 'Goblin Lyre': 1,
  'Gremlin Mine': 2, 'Grim Bauble': 1, 'Grinding Station': 1, 'Grinning Totem': 1,
  'Heart-Shaped Herb': 1, Heliophial: 1, 'Helm of Obedience': 1, 'Helm of Possession': 1,
  'Hemlock Vial': 1, 'Herbal Poultice': 1, 'Implement of Combustion': 1,
  'Implement of Examination': 1, 'Implement of Ferocity': 1, 'Ingenuity Engine': 1,
  'Inscribed Tablet': 1, "Investigator's Journal": 2, "Jester's Cap": 1, "Jester's Mask": 1,
  'Jinxed Idol': 1, 'Jinxed Ring': 1, 'Lantern of Insight': 1, 'Leonin Bladetrap': 1,
  'Lifespark Spellbomb': 2, 'Living Armor': 1, 'Lodestone Bauble': 1, 'Magma Mine': 2,
}
const game = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
  step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
  continuousEffects: [], replacementEffects: [] })
const seat = (id = 1): any => ({ id, resumeToken: `seat-${id}`, lifeTotal: 30,
  manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 40 },
  battlefieldCards: [] as any[], graveyardCards: [] as any[], handCards: [] as any[],
  exileCards: [] as any[], mainDeck: [] as any[] })
const permanent = (id: string, name: string, type_line = 'Artifact', extra = {}): any => ({
  id, name, type_line, ownerSeatId: 1, mana_cost: '{0}', cmc: 0, rotation: 0,
  oracle_text: '', tokens: [], ...extra,
})
const activate = (seats: any[], turnState: any, seatId: number, cardId: string,
  abilityIndex = 0, options: Record<string, any> = {}) => activateLandAbility(seats, turnState,
  seatId, cardId, abilityIndex, options.targetCardId, options.xValue, options.targetSeatId,
  undefined, undefined, options.sacrificeCreatureCardId, undefined, undefined,
  options.additionalPermanentCostCardIds)

describe('artifact resource conversion rules in issue #225', () => {
  it('audits each Commander-legal catalog profile and activated mode in the 30-card slice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const quotedNames = sliceNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`SELECT name,type_line,cmc,mana_cost,colors,keywords,keyword_values,
      keyword_costs,oracle_text,produced_mana,card_faces,legalities FROM cards
      WHERE name IN (${quotedNames})`)[0]?.values ?? []
    const failures: string[] = []
    const foundNames = new Set<string>()
    try {
      for (const row of rows) {
        const [name, typeLine, cmc, manaCost, colors, keywords, keywordValues, keywordCosts,
          oracleText, producedMana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        if (foundNames.has(name)) continue
        foundNames.add(name)
        const profile: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        const players = [{ id: 1, battlefieldCards: [profile] }]
        const count = getCardActivatedAbilityDefinition(profile, players)?.activatedAbilities?.length ?? 0
        if (count !== activatedAbilityCounts[name]) failures.push(`${name}: expected ${activatedAbilityCounts[name]} abilities, found ${count}`)
        const rule = getCardRuleDefinition(profile)
        const compiled = count > 0 || Boolean(getCardSpellDefinition(profile)
          || rule?.continuousEffects?.length || rule?.triggeredAbilities?.length)
        if (!compiled) failures.push(`${name}: ${oracleText}`)
      }
    } finally { database.close() }
    expect([...foundNames].sort()).toEqual([...sliceNames].sort())
    expect(failures).toEqual([])
  })

  it('sacrifices Goblin Cannon as the cost and deals its damage to the target player', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const cannon = permanent('cannon', 'Goblin Cannon')
    players[0].battlefieldCards.push(cannon)
    const activation = activate(players, turnState, 1, cannon.id, 0, { targetSeatId: 2 })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(players[0].graveyardCards).toContain(cannon)
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true })
    expect(players[1].lifeTotal).toBe(29)
  })

  it('pays Goblin Firebomb’s mana, tap, and sacrifice costs to destroy a target permanent', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const bomb = permanent('firebomb', 'Goblin Firebomb', 'Artifact', {
      oracle_text: 'Flash\n{7}, {T}, Sacrifice this artifact: Destroy target permanent.',
    })
    const target = permanent('target', 'Target Artifact', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(bomb)
    players[1].battlefieldCards.push(target)
    const activation = activate(players, turnState, 1, bomb.id, 0, { targetCardId: target.id })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].graveyardCards).toContain(bomb)
    expect(players[1].graveyardCards).toContain(target)
  })

  it('sacrifices Goblin Boom Keg at upkeep and queues its graveyard damage trigger', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const keg = permanent('keg', 'Goblin Boom Keg')
    players[0].battlefieldCards.push(keg)
    const upkeep = [{ type: 'upkeep-begins', seatId: 1 }]
    const triggers = getBattlefieldTriggeredAbilities(players, upkeep, turnState)
    expect(queueTriggeredAbilities(players, turnState, upkeep, triggers), JSON.stringify(triggers))
      .toBe(1)
    const result = resolveTopOfStack(players, turnState)
    expect(result.ok).toBe(true)
    expect(players[0].graveyardCards).toContain(keg)
    expect(queueTriggeredAbilities(players, turnState, result.events,
      getBattlefieldTriggeredAbilities(players, result.events, turnState))).toBe(1)
  })

  it('sacrifices a different artifact to mill a chosen player with Grinding Station', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const station = permanent('station', 'Grinding Station')
    const artifact = permanent('artifact', 'Cost Artifact')
    const milled = permanent('top', 'Top Card', 'Creature')
    players[0].battlefieldCards.push(station, artifact)
    players[1].mainDeck.push(milled)
    expect(activate(players, turnState, 1, station.id, 0, {
      targetSeatId: 2, additionalPermanentCostCardIds: [artifact.id],
    })).toMatchObject({ ok: true })
    expect(players[0].graveyardCards).toContain(artifact)
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true })
    expect(players[1].graveyardCards).toContain(milled)
  })

  it('may untap Grinding Station when another artifact enters', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const station = permanent('station', 'Grinding Station', 'Artifact', { rotation: 90 })
    const artifact = permanent('artifact', 'Artifact Token', 'Artifact')
    players[0].battlefieldCards.push(station)
    players[1].battlefieldCards.push(artifact)
    const events = [{ type: 'permanent-entered', cardId: artifact.id, seatId: 2,
      name: artifact.name, typeLine: artifact.type_line }]
    const triggers = getBattlefieldTriggeredAbilities(players, events, turnState)
    expect(queueTriggeredAbilities(players, turnState, events, triggers)).toBe(1)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(station.rotation).toBe(0)
  })

  it('restricts Gremlin Mine modes to artifact creatures and noncreature artifacts', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const mine = permanent('mine', 'Gremlin Mine')
    const creature = permanent('creature', 'Creature', 'Creature — Bear', { ownerSeatId: 2 })
    const artifactCreature = permanent('artifact-creature', 'Artifact Creature',
      'Artifact Creature — Construct', { ownerSeatId: 2 })
    const artifact = permanent('artifact', 'Artifact', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(mine)
    players[1].battlefieldCards.push(creature, artifactCreature, artifact)
    expect(activate(players, turnState, 1, mine.id, 0, { targetCardId: creature.id }).ok).toBe(false)
    expect(activate(players, turnState, 1, mine.id, 0,
      { targetCardId: artifactCreature.id }).ok).toBe(true)
    const secondPlayers = [seat(), seat(2)]
    const secondTurnState = game()
    const secondMine = permanent('mine-2', 'Gremlin Mine')
    secondPlayers[0].battlefieldCards.push(secondMine)
    secondPlayers[1].battlefieldCards.push(creature, artifactCreature, artifact)
    expect(activate(secondPlayers, secondTurnState, 1, secondMine.id, 1,
      { targetCardId: artifactCreature.id }).ok).toBe(false)
    expect(activate(secondPlayers, secondTurnState, 1, secondMine.id, 1,
      { targetCardId: artifact.id }).ok).toBe(true)
  })

  it('regenerates the chosen creature with Herbal Poultice', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const poultice = permanent('poultice', 'Herbal Poultice')
    const creature = permanent('creature', 'Creature', 'Creature — Bear',
      { ownerSeatId: 2, power: 2, toughness: 2 })
    players[0].battlefieldCards.push(poultice)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, turnState, 1, poultice.id, 0,
      { targetCardId: creature.id })).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack(players, turnState)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(creature.regenerationShields).toBe(1)
    expect(players[0].graveyardCards.some((card: any) => card.id === poultice.id)).toBe(true)
  })

  it('prevents one damage from an opponent-controlled source with Heart-Shaped Herb', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    turnState.activeSeatId = 2
    turnState.prioritySeatId = 2
    const herb = permanent('herb', 'Heart-Shaped Herb', 'Artifact', {
      oracle_text: 'If a source an opponent controls would deal damage to you, prevent 1 of that damage.\n{2}, {T}, Sacrifice this artifact: You may sacrifice a creature. If you do, return that card to the battlefield under its owner\'s control with three +1/+1 counters on it and you become the monarch.',
    })
    const cannon = permanent('opponent-cannon', 'Goblin Cannon', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(herb)
    players[1].battlefieldCards.push(cannon)
    expect(activate(players, turnState, 2, cannon.id, 0, { targetSeatId: 1 }))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(30)
  })

  it('optionally sacrifices and returns a creature with Heart-Shaped Herb, then makes you monarch', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const herb = permanent('herb-reanimate', 'Heart-Shaped Herb')
    const creature = permanent('herb-creature', 'Creature', 'Creature — Bear',
      { power: 2, toughness: 2 })
    players[0].battlefieldCards.push(herb, creature)
    expect(activate(players, turnState, 1, herb.id)).toMatchObject({ ok: true })
    expect(players[0].graveyardCards).toContain(herb)
    expect(resolveTopOfStack(players, turnState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice(players, turnState, 1, { values: [creature.id] }).ok)
      .toBe(true)
    const returned = players[0].battlefieldCards.find((card) => card.id === creature.id)
    expect(returned?.plusOneCounters).toBe(3)
    expect(turnState.monarchSeatId).toBe(1)

    const declinePlayers = [seat(), seat(2)]
    const declineState = game()
    const declineHerb = permanent('herb-decline', 'Heart-Shaped Herb')
    declinePlayers[0].battlefieldCards.push(declineHerb,
      permanent('decline-creature', 'Creature', 'Creature — Bear'))
    expect(activate(declinePlayers, declineState, 1, declineHerb.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(declinePlayers, declineState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice(declinePlayers, declineState, 1, { values: [] }).ok)
      .toBe(true)
    expect(declinePlayers[0].battlefieldCards).toHaveLength(1)
    expect(declineState.monarchSeatId).toBeUndefined()
  })

  it('removes up to four charge counters from Gremlin Mine’s noncreature artifact target', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const mine = permanent('mine', 'Gremlin Mine')
    const artifact = permanent('artifact', 'Charged Artifact', 'Artifact',
      { ownerSeatId: 2, chargeCounters: 7, energyCounters: 2 })
    players[0].battlefieldCards.push(mine)
    players[1].battlefieldCards.push(artifact)
    expect(activate(players, turnState, 1, mine.id, 1,
      { targetCardId: artifact.id })).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(artifact.chargeCounters).toBe(3)
    expect(artifact.energyCounters).toBe(2)
    expect(players[0].graveyardCards).toContain(mine)
  })

  it('adds pressure counters to Magma Mine and deals damage equal to them', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const mine = permanent('mine', 'Magma Mine', 'Artifact', { pressureCounters: 0 })
    players[0].battlefieldCards.push(mine)
    expect(activate(players, turnState, 1, mine.id, 0)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true })
    expect(mine.pressureCounters).toBe(1)
    const activation = activate(players, turnState, 1, mine.id, 1, { targetSeatId: 2 })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    // The amount is the source's counters, counted as the ability resolves.
    expect(turnState.stack[0]?.instructions?.[0]?.amount).toEqual({ damageSourceCounters: 'pressure' })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true })
    expect(players[1].lifeTotal).toBe(29)
  })

  it('uses Heliophial charge counters after sacrificing it to its damage ability', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const heliophial = permanent('heliophial', 'Heliophial', 'Artifact', { chargeCounters: 3 })
    players[0].battlefieldCards.push(heliophial)
    const activation = activate(players, turnState, 1, heliophial.id, 0, { targetSeatId: 2 })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    // The amount is the source's counters, counted as the ability resolves.
    expect(turnState.stack[0]?.instructions?.[0]?.amount).toEqual({ damageSourceCounters: 'charge' })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true })
    expect(players[1].lifeTotal).toBe(27)
  })

  it('damages each attacking creature without flying for Leonin Bladetrap', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const trap = permanent('trap', 'Leonin Bladetrap')
    const ground = permanent('ground', 'Ground Attacker', 'Creature — Bear',
      { ownerSeatId: 2, power: 3, toughness: 3 })
    const flyer = permanent('flyer', 'Flying Attacker', 'Creature — Bird',
      { ownerSeatId: 2, power: 2, toughness: 2, keywords: ['Flying'] })
    players[0].battlefieldCards.push(trap)
    players[1].battlefieldCards.push(ground, flyer)
    turnState.attackers = [{ cardId: ground.id, defenderSeatId: 1 },
      { cardId: flyer.id, defenderSeatId: 1 }]
    expect(activate(players, turnState, 1, trap.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(ground.damageMarked).toBe(2)
    expect(flyer.damageMarked ?? 0).toBe(0)
  })

  it('puts +0/+1 counters equal to the target creature’s mana value with Living Armor', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const armor = permanent('armor', 'Living Armor')
    const creature = permanent('creature', 'Four Mana Creature', 'Creature — Golem',
      { ownerSeatId: 2, cmc: 4, power: 2, toughness: 2 })
    players[0].battlefieldCards.push(armor)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, turnState, 1, armor.id, 0,
      { targetCardId: creature.id })).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    const stats = deriveCardCharacteristics(creature, turnState.continuousEffects, players, turnState)
    expect(creature.plusZeroOneCounters).toBe(4)
    expect(stats.power).toBe(2)
    expect(stats.toughness).toBe(6)
    expect(players[0].graveyardCards).toContain(armor)
  })

  it('grants deathtouch to controlled Equipment and equipped creatures with Hemlock Vial', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const vial = permanent('vial', 'Hemlock Vial')
    const equipment = permanent('equipment', 'Equipment', 'Artifact — Equipment')
    const equipped = permanent('equipped', 'Equipped Creature', 'Creature — Bear',
      { power: 2, toughness: 2 })
    const unequipped = permanent('unequipped', 'Unequipped Creature', 'Creature — Bear',
      { power: 2, toughness: 2 })
    const opponentEquipment = permanent('opponent-equipment', 'Opponent Equipment',
      'Artifact — Equipment', { ownerSeatId: 2 })
    equipment.attachedToCardId = equipped.id
    players[0].battlefieldCards.push(vial, equipment, equipped, unequipped)
    players[1].battlefieldCards.push(opponentEquipment)
    const activation = activate(players, turnState, 1, vial.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(deriveCardCharacteristics(equipment, turnState.continuousEffects, players, turnState)
      .keywords).toContain('Deathtouch')
    expect(deriveCardCharacteristics(equipped, turnState.continuousEffects, players, turnState)
      .keywords).toContain('Deathtouch')
    expect(deriveCardCharacteristics(unequipped, turnState.continuousEffects, players, turnState)
      .keywords).not.toContain('Deathtouch')
    expect(deriveCardCharacteristics(opponentEquipment, turnState.continuousEffects, players, turnState)
      .keywords).not.toContain('Deathtouch')
  })

  it('draws and loses life for Hemlock Vial’s entry trigger', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const vial = permanent('vial', 'Hemlock Vial')
    const top = permanent('top', 'Top Card')
    players[0].battlefieldCards.push(vial)
    players[0].mainDeck.push(top)
    const entry = [{ type: 'permanent-entered', cardId: vial.id, seatId: 1,
      name: vial.name, typeLine: vial.type_line }]
    expect(queueTriggeredAbilities(players, turnState, entry,
      getBattlefieldTriggeredAbilities(players, entry, turnState))).toBe(1)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].handCards.some((card: any) => card.id === top.id)).toBe(true)
    expect(players[0].lifeTotal).toBe(29)
  })

  it('draws when any Implement is put into its owner’s graveyard from the battlefield', () => {
    for (const [index, name] of ['Implement of Combustion', 'Implement of Examination',
      'Implement of Ferocity'].entries()) {
      const players = [seat(), seat(2)]
      const turnState = game()
      const implement = permanent(`implement-${index}`, name, 'Artifact', {
        oracle_text: 'When this artifact is put into a graveyard from the battlefield, draw a card.',
      })
      const top = permanent(`top-${index}`, 'Top Card')
      players[0].graveyardCards.push(implement)
      players[0].mainDeck.push(top)
      const movement = [{ type: 'permanent-sacrificed', cardId: implement.id,
        seatId: 1, ownerSeatId: 1, destination: 'graveyard', cardSnapshot: implement,
        name, typeLine: implement.type_line }]
      expect(queueTriggeredAbilities(players, turnState, movement,
        getBattlefieldTriggeredAbilities(players, movement, turnState))).toBe(1)
      expect(resolveTopOfStack(players, turnState).ok).toBe(true)
      expect(players[0].handCards.some((card: any) => card.id === top.id)).toBe(true)
    }
  })

  it('sacrifices Implement of Ferocity to put a +1/+1 counter on a creature', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const implement = permanent('ferocity', 'Implement of Ferocity', 'Artifact', {
      oracle_text: '{G}, Sacrifice Implement of Ferocity: Put a +1/+1 counter on target creature.\n'
        + 'When this artifact is put into a graveyard from the battlefield, draw a card.',
    })
    const creature = permanent('creature', 'Target Creature', 'Creature — Bear',
      { ownerSeatId: 2, power: 2, toughness: 2 })
    const draw = permanent('draw', 'Draw')
    players[0].battlefieldCards.push(implement)
    players[0].mainDeck.push(draw)
    players[1].battlefieldCards.push(creature)
    expect(activate(players, turnState, 1, implement.id, 0,
      { targetCardId: creature.id })).toMatchObject({ ok: true })
    expect(turnState.stack[0]?.instructions, JSON.stringify(turnState.stack[0]))
      .toMatchObject([legacy({ type: 'addCounter', targetCardId: creature.id })])
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    const resolution = resolveTopOfStack(players, turnState)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(resolution.events, JSON.stringify(resolution)).toContainEqual(
      expect.objectContaining({ type: 'counter-added', cardId: creature.id, counterType: '+1/+1' }),
    )
    const stats = deriveCardCharacteristics(creature, turnState.continuousEffects, players, turnState)
    expect({ creature, stats, resolution }).toMatchObject({
      creature: { plusOneCounters: 1 }, stats: { power: 3, toughness: 3 },
    })
  })

  it('resolves both damage and draw activations for Implement of Combustion and Examination', () => {
    const damagePlayers = [seat(), seat(2)]
    const damageState = game()
    const combustion = permanent('combustion', 'Implement of Combustion', 'Artifact', {
      oracle_text: '{R}, Sacrifice Implement of Combustion: It deals 1 damage to any target.\n'
        + 'When this artifact is put into a graveyard from the battlefield, draw a card.',
    })
    const combustionDraw = permanent('combustion-draw', 'Draw')
    damagePlayers[0].battlefieldCards.push(combustion)
    damagePlayers[0].mainDeck.push(combustionDraw)
    const combustionActivation = activate(damagePlayers, damageState, 1, combustion.id, 0,
      { targetSeatId: 2 })
    expect(combustionActivation, JSON.stringify({ combustionActivation,
      abilities: getCardActivatedAbilityDefinition(combustion, damagePlayers) }))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(damagePlayers, damageState).ok).toBe(true)
    expect(damagePlayers[0].handCards.some((card: any) => card.id === combustionDraw.id)).toBe(true)
    const damageResolution = resolveTopOfStack(damagePlayers, damageState)
    expect(damageResolution, JSON.stringify(damageResolution)).toMatchObject({ ok: true })
    expect(damagePlayers[1].lifeTotal, JSON.stringify(damageResolution)).toBe(29)

    const drawPlayers = [seat(), seat(2)]
    const drawState = game()
    const examination = permanent('examination', 'Implement of Examination', 'Artifact', {
      oracle_text: '{U}, Sacrifice this artifact: Draw a card.\n'
        + 'When this artifact is put into a graveyard from the battlefield, draw a card.',
    })
    const drawCards = [permanent('death-draw', 'Death Draw'), permanent('ability-draw', 'Ability Draw')]
    drawPlayers[0].battlefieldCards.push(examination)
    drawPlayers[0].mainDeck.push(...drawCards)
    expect(activate(drawPlayers, drawState, 1, examination.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(drawPlayers, drawState).ok).toBe(true)
    expect(resolveTopOfStack(drawPlayers, drawState).ok).toBe(true)
    expect(drawPlayers[0].handCards.map((card: any) => card.id).sort())
      .toEqual(drawCards.map((card) => card.id).sort())
  })

  it('offers a land among the top five with Inscribed Tablet and draws if none is found', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const tablet = permanent('tablet', 'Inscribed Tablet')
    const lower = permanent('lower', 'Lower Card')
    const topCards = [permanent('a', 'A'), permanent('b', 'B'),
      permanent('land', 'Basic Land', 'Basic Land — Forest'), permanent('c', 'C'),
      permanent('d', 'D')]
    players[0].battlefieldCards.push(tablet)
    players[0].mainDeck.push(lower, ...topCards)
    expect(activate(players, turnState, 1, tablet.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(players, turnState, 1, { value: 'land' }).ok).toBe(true)
    expect(turnState.stack).toHaveLength(0)
    expect(players[0].handCards.some((card: any) => card.id === 'land')).toBe(true)
    expect(players[0].mainDeck).toHaveLength(5)

    const noLandPlayers = [seat(), seat(2)]
    const noLandState = game()
    const noLandTablet = permanent('tablet-no-land', 'Inscribed Tablet')
    const fallback = permanent('fallback', 'Fallback Draw')
    const fiveNonlands = Array.from({ length: 5 }, (_, index) =>
      permanent(`nonland-${index}`, `Nonland ${index}`))
    noLandPlayers[0].battlefieldCards.push(noLandTablet)
    noLandPlayers[0].mainDeck.push(fallback, ...fiveNonlands)
    expect(activate(noLandPlayers, noLandState, 1, noLandTablet.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(noLandPlayers, noLandState).ok).toBe(true)
    expect(noLandPlayers[0].handCards.some((card: any) => card.id === fallback.id)).toBe(true)
    expect(noLandPlayers[0].mainDeck).toHaveLength(5)
  })

  it('gives Grim Bauble ETB its opponent-creature target and -2/-2 until end of turn', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const bauble = permanent('bauble', 'Grim Bauble')
    const creature = permanent('creature', 'Opponent Creature', 'Creature — Bear',
      { power: 3, toughness: 3 })
    players[0].battlefieldCards.push(bauble)
    players[1].battlefieldCards.push(creature)
    const entry = [{ type: 'permanent-entered', cardId: bauble.id, seatId: 1,
      name: bauble.name, typeLine: bauble.type_line }]
    expect(queueTriggeredAbilities(players, turnState, entry,
      getBattlefieldTriggeredAbilities(players, entry, turnState))).toBe(1)
    expect(resolvePendingKeywordChoice(players, turnState, 1, { value: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    const stats = deriveCardCharacteristics(creature, turnState.continuousEffects, players, turnState)
    expect(stats.power).toBe(1)
    expect(stats.toughness).toBe(1)
  })

  it('searches the chosen player’s library for three cards to exile with Jester’s Cap', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const cap = permanent('cap', "Jester's Cap")
    const cards = [permanent('one', 'One'), permanent('two', 'Two'),
      permanent('three', 'Three'), permanent('four', 'Four')]
    players[0].battlefieldCards.push(cap)
    players[1].mainDeck.push(...cards)
    expect(activate(players, turnState, 1, cap.id, 0, { targetSeatId: 2 }))
      .toMatchObject({ ok: true })
    const search = resolveTopOfStack(players, turnState)
    expect(search, JSON.stringify(search)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const resolution = resolvePendingKeywordChoice(players, turnState, 1,
      { values: ['one', 'three', 'four'] })
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(players[1].exileCards.map((card: any) => card.id).sort())
      .toEqual(['one', 'three', 'four'].sort())
    expect(players[1].mainDeck.map((card: any) => card.id)).toEqual(['two'])
    expect(players[1].deckCount).toBe(players[1].mainDeck.length)
    expect(players[1].exileCount).toBe(players[1].exileCards.length)
  })

  it('exchanges a target opponent’s hand with the same number of chosen library cards using Jester’s Mask', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const mask = permanent('mask', "Jester's Mask")
    const handOne = permanent('hand-one', 'Hand One', 'Instant', { ownerSeatId: 2 })
    const handTwo = permanent('hand-two', 'Hand Two', 'Sorcery', { ownerSeatId: 2 })
    const libraryCards = [permanent('a', 'A', 'Sorcery', { ownerSeatId: 2 }),
      permanent('b', 'B', 'Instant', { ownerSeatId: 2 }),
      permanent('c', 'C', 'Creature — Bear', { ownerSeatId: 2 })]
    players[0].battlefieldCards.push(mask)
    players[1].handCards.push(handOne, handTwo)
    players[1].mainDeck.push(...libraryCards)
    expect(activate(players, turnState, 1, mask.id, 0, { targetSeatId: 2 }))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(turnState.pendingKeywordChoice.decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice(players, turnState, 2, {
      values: ['hand-two', 'hand-one'],
    })).toMatchObject({ ok: true })
    expect(turnState.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', chooserSeatId: 1, min: 2, max: 2 })
    expect(resolvePendingKeywordChoice(players, turnState, 1, { values: ['a', 'c'] }))
      .toMatchObject({ ok: true })
    expect(players[1].handCards.map((card: any) => card.id).sort()).toEqual(['a', 'c'])
    expect(players[1].handCount).toBe(players[1].handCards.length)
    expect(players[1].mainDeck).toHaveLength(3)
    expect(players[1].deckCount).toBe(players[1].mainDeck.length)
    expect(players[0].graveyardCards).toContain(mask)
  })

  it('exiles an opponent card with Grinning Totem and returns it at the controller’s next upkeep', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const totem = permanent('totem', 'Grinning Totem')
    const top = permanent('top', 'Top Card', 'Sorcery', { ownerSeatId: 2 })
    const selected = permanent('selected', 'Selected Card', 'Sorcery', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(totem)
    players[1].mainDeck.push(top, selected)
    expect(activate(players, turnState, 1, totem.id, 0, { targetSeatId: 2 }))
      .toMatchObject({ ok: true })
    expect(players[0].graveyardCards).toContain(totem)
    expect(resolveTopOfStack(players, turnState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    const choiceResult = resolvePendingKeywordChoice(players, turnState, 1, { value: selected.id })
    expect(choiceResult, JSON.stringify(choiceResult)).toMatchObject({ ok: true })
    const exiled = players[0].exileCards.find((card: any) => card.id === selected.id)
    expect(exiled).toMatchObject({
      ownerSeatId: 2, grinningTotemControllerSeatId: 1,
      landImpulsePermission: { controllerSeatId: 1, kind: 'play' },
    })
    expect(players[1].mainDeck.map((card: any) => card.id)).toEqual(['top'])
    expect(players[1].deckCount).toBe(players[1].mainDeck.length)
    expect(players[0].exileCount).toBe(players[0].exileCards.length)

    const upkeep = [{ type: 'upkeep-begins', seatId: 1 }]
    const triggers = getBattlefieldTriggeredAbilities(players, upkeep, turnState)
    expect(queueTriggeredAbilities(players, turnState, upkeep, triggers), JSON.stringify(triggers))
      .toBe(1)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].exileCards.some((card: any) => card.id === selected.id)).toBe(false)
    expect(players[1].graveyardCards.map((card: any) => card.id)).toContain(selected.id)
  })

  it('lets Grinning Totem’s controller cast the exiled card from their exile zone', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const totem = permanent('totem-play', 'Grinning Totem')
    const selected = permanent('totem-spell', 'Selected Spell', 'Sorcery', {
      ownerSeatId: 2, mana_cost: '{0}', cmc: 0, oracle_text: 'Draw two cards.',
    })
    players[0].battlefieldCards.push(totem)
    players[1].mainDeck.push(selected)
    expect(activate(players, turnState, 1, totem.id, 0, { targetSeatId: 2 }))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    const choiceResult = resolvePendingKeywordChoice(players, turnState, 1, { value: selected.id })
    expect(choiceResult, JSON.stringify(choiceResult)).toMatchObject({ ok: true })
    const exiled = players[0].exileCards.find((card: any) => card.id === selected.id)
    const spell = getCardSpellDefinition(exiled)
    expect(spell).toBeTruthy()
    expect(castSpell(players, turnState, 1, selected.id, spell, {}, [], {
      sourceZone: 'landImpulse',
    })).toMatchObject({ ok: true })
    expect(players[0].exileCards.some((card: any) => card.id === selected.id)).toBe(false)
    expect(turnState.stack.some((item: any) => item.sourceCardId === selected.id)).toBe(true)
  })

  it('animates a land or draws with Lifespark Spellbomb and sacrifices it for either mode', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const spellbomb = permanent('spellbomb', 'Lifespark Spellbomb', 'Artifact', {
      oracle_text: '{G}, Sacrifice this artifact: Until end of turn, target land becomes a 3/3 creature that\'s still a land.\n{1}, Sacrifice this artifact: Draw a card.',
    })
    const land = permanent('land', 'Forest', 'Basic Land — Forest', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(spellbomb)
    players[1].battlefieldCards.push(land)
    const animate = activate(players, turnState, 1, spellbomb.id, 0, { targetCardId: land.id })
    expect(animate, JSON.stringify(animate))
      .toMatchObject({ ok: true })
    expect(players[0].graveyardCards).toContain(spellbomb)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(deriveCardCharacteristics(land, turnState.continuousEffects, players, turnState))
      .toMatchObject({ power: 3, toughness: 3 })
    expect(deriveCardCharacteristics(land, turnState.continuousEffects, players, turnState)
      .typeLine).toMatch(/Land.*Creature|Creature.*Land/)

    const drawPlayers = [seat(), seat(2)]
    const drawState = game()
    const drawSpellbomb = permanent('draw-spellbomb', 'Lifespark Spellbomb', 'Artifact', {
      oracle_text: spellbomb.oracle_text,
    })
    const card = permanent('draw-card', 'Draw')
    drawPlayers[0].battlefieldCards.push(drawSpellbomb)
    drawPlayers[0].mainDeck.push(card)
    expect(activate(drawPlayers, drawState, 1, drawSpellbomb.id, 1)).toMatchObject({ ok: true })
    expect(drawPlayers[0].graveyardCards).toContain(drawSpellbomb)
    expect(resolveTopOfStack(drawPlayers, drawState).ok).toBe(true)
    expect(drawPlayers[0].handCards.map((item: any) => item.id)).toContain(card.id)
  })

  it('enters Investigator’s Journal with the greatest creature count and spends suspect counters to draw', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const journal = permanent('journal', "Investigator's Journal", 'Artifact', {
      cmc: 2, mana_cost: '{2}',
      oracle_text: 'This artifact enters with a number of suspect counters on it equal to the greatest number of creatures a player controls.\n{2}, {T}, Remove a suspect counter from this artifact: Draw a card.\n{2}, Sacrifice this artifact: Draw a card.',
    })
    players[0].battlefieldCards.push(permanent('own-1', 'Own 1', 'Creature — Bear'),
      permanent('own-2', 'Own 2', 'Creature — Bear'))
    players[1].battlefieldCards.push(permanent('opp-1', 'Opp 1', 'Creature — Bear'),
      permanent('opp-2', 'Opp 2', 'Creature — Bear'),
      permanent('opp-3', 'Opp 3', 'Creature — Bear'))
    players[0].handCards.push(journal)
    players[0].mainDeck.push(permanent('journal-draw', 'Draw'))
    expect(castSpell(players, turnState, 1, journal.id, getCardSpellDefinition(journal)))
      .toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    const enteredJournal = players[0].battlefieldCards.find((card: any) => card.id === journal.id)
    expect(enteredJournal.suspectCounters).toBe(3)
    const activation = activate(players, turnState, 1, journal.id, 0)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(enteredJournal.suspectCounters).toBe(2)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].handCards.map((card: any) => card.id)).toContain('journal-draw')
  })

  it('mills through a creature and puts it onto the battlefield with Helm of Obedience', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const helm = permanent('helm-mill', 'Helm of Obedience')
    const bottom = permanent('bottom', 'Bottom Card', 'Sorcery', { ownerSeatId: 2 })
    const creature = permanent('milled-creature', 'Milled Creature', 'Creature — Bear',
      { ownerSeatId: 2, power: 2, toughness: 2 })
    const top = permanent('top', 'Top Card', 'Sorcery', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(helm)
    players[1].mainDeck.push(bottom, creature, top)
    const activation = activate(players, turnState, 1, helm.id, 0, {
      targetSeatId: 2, xValue: 3,
    })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack(players, turnState)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    expect(resolution.events, JSON.stringify(resolution)).toContainEqual(
      expect.objectContaining({ type: 'cards-milled', seatId: 2,
        cardIds: ['top', 'milled-creature'] }),
    )
    expect(players[1].graveyardCards.map((card: any) => card.id)).toEqual(['top'])
    expect(players[0].battlefieldCards).toContain(creature)
    expect(players[1].mainDeck.map((card: any) => card.id)).toEqual(['bottom'])
    expect(players[0].graveyardCards).toContain(helm)

    const noCreaturePlayers = [seat(), seat(2)]
    const noCreatureState = game()
    const noCreatureHelm = permanent('no-creature-helm', 'Helm of Obedience')
    const library = [permanent('n1', 'First', 'Sorcery', { ownerSeatId: 2 }),
      permanent('n2', 'Second', 'Sorcery', { ownerSeatId: 2 }),
      permanent('n3', 'Third', 'Sorcery', { ownerSeatId: 2 })]
    noCreaturePlayers[0].battlefieldCards.push(noCreatureHelm)
    noCreaturePlayers[1].mainDeck.push(...library)
    expect(activate(noCreaturePlayers, noCreatureState, 1, noCreatureHelm.id, 0, {
      targetSeatId: 2, xValue: 2,
    })).toMatchObject({ ok: true })
    expect(resolveTopOfStack(noCreaturePlayers, noCreatureState).ok).toBe(true)
    expect(noCreaturePlayers[1].graveyardCards.map((card: any) => card.id))
      .toEqual(['n3', 'n2'])
    expect(noCreaturePlayers[1].mainDeck.map((card: any) => card.id)).toEqual(['n1'])
    expect(noCreaturePlayers[0].battlefieldCards).toContain(noCreatureHelm)
  })

  it('resolves Jinxed Idol upkeep damage and Jinxed Ring nontoken graveyard damage triggers', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const idol = permanent('idol', 'Jinxed Idol')
    const ring = permanent('ring', 'Jinxed Ring')
    const nontoken = permanent('other', 'Other Permanent', 'Enchantment')
    players[0].battlefieldCards.push(idol, ring)
    const upkeep = [{ type: 'upkeep-begins', seatId: 1 }]
    expect(queueTriggeredAbilities(players, turnState, upkeep,
      getBattlefieldTriggeredAbilities(players, upkeep, turnState))).toBe(1)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(28)
    const left = [{ type: 'permanent-sacrificed', cardId: nontoken.id, seatId: 1,
      ownerSeatId: 1, destination: 'graveyard', name: nontoken.name,
      typeLine: nontoken.type_line, isToken: false }]
    expect(queueTriggeredAbilities(players, turnState, left,
      getBattlefieldTriggeredAbilities(players, left, turnState))).toBe(1)
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(27)
  })

  it('sacrifices a creature to transfer Jinxed Idol and Jinxed Ring to an opponent', () => {
    for (const name of ['Jinxed Idol', 'Jinxed Ring']) {
      const players = [seat(), seat(2)]
      const turnState = game()
      const source = permanent(name, name)
      const creature = permanent(`${name}-creature`, 'Creature', 'Creature — Bear')
      players[0].battlefieldCards.push(source, creature)
      expect(activate(players, turnState, 1, source.id, 0, {
        targetSeatId: 2, additionalPermanentCostCardIds: [creature.id],
      })).toMatchObject({ ok: true })
      expect(players[0].graveyardCards.some((card: any) => card.id === creature.id)).toBe(true)
      expect(resolveTopOfStack(players, turnState).ok).toBe(true)
      expect(players[0].battlefieldCards.some((card: any) => card.id === source.id)).toBe(false)
      expect(players[1].battlefieldCards.some((card: any) => card.id === source.id)).toBe(true)
    }
  })

  it('keeps Helm of Possession control only while Helm remains tapped', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const helm = permanent('helm', 'Helm of Possession')
    const sacrifice = permanent('sacrifice', 'Sacrifice Creature', 'Creature — Bear',
      { power: 2, toughness: 2 })
    const target = permanent('target', 'Target Creature', 'Creature — Bear',
      { ownerSeatId: 2, power: 3, toughness: 3 })
    players[0].battlefieldCards.push(helm, sacrifice)
    players[1].battlefieldCards.push(target)
    const activation = activate(players, turnState, 1, helm.id, 0, {
      targetCardId: target.id, additionalPermanentCostCardIds: [sacrifice.id],
    })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, turnState).ok).toBe(true)
    expect(players[0].battlefieldCards).toContain(target)
    expect(target.controlLinkedRequiresSourceTapped).toBe(true)

    beginTurn(players, turnState, 1)
    expect(helm.rotation).toBe(0)
    expect(players[1].battlefieldCards).toContain(target)
    expect(target.controlLinkedRequiresSourceTapped).toBeUndefined()

    const responsePlayers = [seat(), seat(2)]
    const responseState = game()
    const responseHelm = permanent('response-helm', 'Helm of Possession')
    const responseSacrifice = permanent('response-sacrifice', 'Sacrifice Creature',
      'Creature — Bear', { power: 2, toughness: 2 })
    const responseTarget = permanent('response-target', 'Response Target', 'Creature — Bear',
      { ownerSeatId: 2, power: 3, toughness: 3 })
    responsePlayers[0].battlefieldCards.push(responseHelm, responseSacrifice)
    responsePlayers[1].battlefieldCards.push(responseTarget)
    expect(activate(responsePlayers, responseState, 1, responseHelm.id, 0, {
      targetCardId: responseTarget.id,
      additionalPermanentCostCardIds: [responseSacrifice.id],
    })).toMatchObject({ ok: true })
    responseHelm.rotation = 0
    expect(resolveTopOfStack(responsePlayers, responseState).ok).toBe(true)
    expect(responsePlayers[1].battlefieldCards).toContain(responseTarget)
  })

  it('flips a coin for Goblin Lyre and uses the correct controlled-creature count', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const lyre = permanent('lyre', 'Goblin Lyre')
    const ownCreature = permanent('own', 'Own Creature', 'Creature — Bear')
    const target = permanent('target', 'Opponent Creature', 'Creature — Bear', { ownerSeatId: 2 })
    const target2 = permanent('target2', 'Opponent Creature 2', 'Creature — Bear', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(lyre, ownCreature)
    players[1].battlefieldCards.push(target, target2)
    const activation = activate(players, turnState, 1, lyre.id, 0, { targetSeatId: 2 })
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(turnState.stack[0]?.instructions?.[0], JSON.stringify(turnState.stack[0])).toMatchObject({ targetSeatId: 2 })
    const resolution = resolveTopOfStack(players, turnState)
    expect(resolution, JSON.stringify(resolution)).toMatchObject({ ok: true })
    const wonLifeOutcome = players[1].lifeTotal === 29 && players[0].lifeTotal === 30
    const lostLifeOutcome = players[1].lifeTotal === 30 && players[0].lifeTotal === 28
    expect(wonLifeOutcome || lostLifeOutcome, JSON.stringify({ resolution,
      life: players.map((item) => item.lifeTotal), stack: turnState.stack })).toBe(true)
    expect(players[0].graveyardCards).toContain(lyre)
  })

  it('puts selected basic lands on top with Lodestone Bauble and schedules the target player’s draw', () => {
    const players = [seat(), seat(2)]
    const turnState = game()
    const bauble = permanent('bauble', 'Lodestone Bauble')
    const plains = permanent('plains', 'Plains', 'Basic Land — Plains')
    const island = permanent('island', 'Island', 'Basic Land — Island')
    const nonbasic = permanent('nonbasic', 'Dual Land', 'Land — Plains Island')
    players[0].battlefieldCards.push(bauble)
    players[1].graveyardCards.push(plains, island, nonbasic)
    expect(activate(players, turnState, 1, bauble.id, 0, { targetSeatId: 2 })).toMatchObject({ ok: true })
    const paused = resolveTopOfStack(players, turnState)
    expect(paused).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turnState.pendingKeywordChoice.decision.options.map((card: any) => card.id))
      .toEqual(['plains', 'island'])
    const chosen = resolvePendingKeywordChoice(players, turnState, 1, {
      values: ['island', 'plains'],
    })
    expect(chosen.ok).toBe(true)
    expect(players[1].mainDeck.map((card: any) => card.id)).toEqual(['island', 'plains'])
    expect(players[1].graveyardCards).toContain(nonbasic)
    // The target player draws at the next turn's upkeep.
    expect(turnState.delayedTriggers).toMatchObject([{ when: { events: ['turn-upkeep-begins'] },
      program: [{ op: 'draw', players: { seat: 2 } }], createdTurnNumber: 1 }])
  })

  it('exposes every library’s top card while Lantern of Insight is on the battlefield', () => {
    const players = [seat(), seat(2)]
    const lantern = permanent('lantern', 'Lantern of Insight')
    players[0].battlefieldCards.push(lantern)
    const effect = getCardRuleDefinition(lantern)?.continuousEffects?.find((item: any) =>
      item.operation?.type === 'revealTopCardOfEveryLibrary')
    expect(effect).toMatchObject({ targetSelector: 'topCardsOfLibraries', layer: 'reveal' })
    players[0].mainDeck.push(permanent('top-one', 'Top One'))
    players[1].mainDeck.push(permanent('top-two', 'Top Two'))
    expect(shouldRevealLibraryTopCards(players)).toBe(true)
    players[0].battlefieldCards = []
    expect(shouldRevealLibraryTopCards(players)).toBe(false)
  })
})
