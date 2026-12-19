import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { compiled, legacy, entryChoice } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition,
  getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'

const state = (): any => ({ turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
  prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
  stack: [], rulesEnabled: true })
const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 30,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 30 },
  battlefieldCards: [], graveyardCards: [], handCards: [], exileCards: [], mainDeck: [] })
const artifact = (name: string, oracle_text = ''): any => ({ id: name, name, type_line: 'Artifact', ownerSeatId: 1,
  rotation: 0, oracle_text, tokens: [] })
const activateAbility = (seats: any[], game: any, cardId: string, abilityIndex = 0,
  options: Record<string, any> = {}) => activateLandAbility(seats, game, 1, cardId, abilityIndex,
  options.targetCardId, options.xValue, options.targetSeatId, options.discardCardId,
  options.graveyardCardId, options.sacrificeCreatureCardId, options.sacrificeLandCardId,
  options.graveyardCostCardIds, options.additionalPermanentCostCardIds,
  options.secondTargetCardId, options.targetStackObjectId, options.chosenManaColor,
  options.chosenManaColors, options.hybridManaPayments, options.targetCardIds,
  options.selectedTargetSeatIdsInput, options.damageTargetSeatId)
const sliceNames = ['Acidic Dagger', 'Aeolipile', 'Aether Spellbomb', "Agent's Toolkit",
  "Alchemist's Vial", 'Apocalypse Chime', 'Arcane Spyglass', 'Ark of Blight',
  'Armillary Sphere', "Ashnod's Transmogrant", 'Bag of Devouring', "Barrin's Codex",
  'Basilica Skullbomb', 'Bear Trap', 'Blasting Station', 'Bloodtallow Candle',
  'Booby Trap', 'Boom Box', 'Brainstone', 'Codex Shredder', 'Coercive Portal',
  'Coin of Fate', 'Cold Storage', 'Conch Horn', "Conjurer's Bauble", "Courier's Capsule",
  'Credit Voucher', 'Cryogen Relic', 'Crystal Chimes', 'Culling Dais']
const activatedAbilityCounts: Record<string, number> = {
  'Acidic Dagger': 1, Aeolipile: 1, 'Aether Spellbomb': 2, "Agent's Toolkit": 1,
  "Alchemist's Vial": 1, 'Apocalypse Chime': 1, 'Arcane Spyglass': 2,
  'Ark of Blight': 1, 'Armillary Sphere': 1, "Ashnod's Transmogrant": 1,
  'Bag of Devouring': 2, "Barrin's Codex": 1, 'Basilica Skullbomb': 2,
  'Bear Trap': 1, 'Blasting Station': 1, 'Bloodtallow Candle': 1,
  'Booby Trap': 0, 'Boom Box': 1, Brainstone: 1, 'Codex Shredder': 2,
  'Coercive Portal': 0, 'Coin of Fate': 1, 'Cold Storage': 2, 'Conch Horn': 1,
  "Conjurer's Bauble": 1, "Courier's Capsule": 1, 'Credit Voucher': 1,
  'Cryogen Relic': 1, 'Crystal Chimes': 1, 'Culling Dais': 2,
}

describe('artifact resource conversion rules in issue #223', () => {
  it('audits every Commander-legal catalog profile for all 30 cards in this slice', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const quotedNames = sliceNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`SELECT name,type_line,cmc,mana_cost,colors,keywords,keyword_values,
      keyword_costs,oracle_text,produced_mana,card_faces,legalities FROM cards
      WHERE name IN (${quotedNames})`)[0]?.values ?? []
    const failures: string[] = []
    const foundNames = new Set<string>()
    let profileCount = 0
    try {
      for (const row of rows) {
        const [name, typeLine, cmc, manaCost, colors, keywords, keywordValues, keywordCosts,
          oracleText, producedMana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal') continue
        foundNames.add(name)
        profileCount += 1
        const profile: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        const players = [{ id: 1, battlefieldCards: [profile] }]
        const activatedCount = getCardActivatedAbilityDefinition(profile, players)
          ?.activatedAbilities?.length ?? 0
        if (activatedCount !== activatedAbilityCounts[name]) {
          failures.push(`${name}: expected ${activatedAbilityCounts[name]} activated abilities, found ${activatedCount}`)
        }
        const compiled = activatedCount
          || getCardSpellDefinition(profile)
          || getCardRuleDefinition(profile)?.continuousEffects?.length
          || flatBattlefieldTriggers(players).length
        if (!compiled) failures.push(`${name}: ${oracleText}`)
      }
    } finally { database.close() }
    expect([...foundNames].sort()).toEqual([...sliceNames].sort())
    expect(profileCount).toBeGreaterThanOrEqual(sliceNames.length)
    expect(failures).toEqual([])
  })

  it('converts Alchemist’s Vial and Bloodtallow Candle activations into temporary creature effects', () => {
    const controller = seat()
    const game = state()
    controller.manaCounters.blue = 10
    const vial = artifact("Alchemist's Vial")
    const candle = artifact('Bloodtallow Candle')
    const creature: any = { id: 'test-creature', name: 'Test Creature', type_line: 'Creature — Human',
      ownerSeatId: 1, rotation: 0, power: 3, toughness: 6, keywords: [] }
    controller.battlefieldCards.push(vial, candle, creature)

    expect(activateLandAbility([controller], game, 1, vial.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller], game).keywords)
      .toContain("Can't attack or block")

    expect(activateLandAbility([controller], game, 1, candle.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller], game).toughness).toBe(1)
  })

  it('resolves Aeolipile and both Aether Spellbomb modes', () => {
    const controller = seat()
    controller.manaCounters.blue = 10
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const aeolipile = artifact('Aeolipile', '{1}, {T}, Sacrifice this artifact: It deals 2 damage to any target.')
    const spellbombText = '{U}, Sacrifice this artifact: Return target creature to its owner’s hand.\n{1}, Sacrifice this artifact: Draw a card.'
    const bounceSpellbomb = { ...artifact('Aether Spellbomb', spellbombText), id: 'spellbomb-bounce' }
    const drawSpellbomb = { ...artifact('Aether Spellbomb', spellbombText), id: 'spellbomb-draw' }
    const creature: any = { id: 'spellbomb-creature', name: 'Creature',
      type_line: 'Creature — Human', ownerSeatId: 2 }
    const drawn: any = { id: 'spellbomb-drawn', name: 'Drawn Card', type_line: 'Sorcery' }
    controller.battlefieldCards.push(aeolipile, bounceSpellbomb, drawSpellbomb)
    opponent.battlefieldCards.push(creature)
    controller.mainDeck.push(drawn)

    const aeolipileActivation = activateAbility([controller, opponent], game, aeolipile.id, 0,
      { targetSeatId: opponent.id })
    expect(aeolipileActivation.ok, aeolipileActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(28)
    expect(controller.graveyardCards.map((card: any) => card.id)).toContain(aeolipile.id)

    const bounceActivation = activateAbility([controller, opponent], game, bounceSpellbomb.id, 0,
      { targetCardId: creature.id })
    expect(bounceActivation.ok, bounceActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.handCards.map((card: any) => card.id)).toContain(creature.id)
    expect(activateAbility([controller, opponent], game, drawSpellbomb.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toContain(drawn.id)
  })

  it('sacrifices a land to Arcane Spyglass for a card and charge, then spends three charges', () => {
    const controller = seat()
    const game = state()
    const spyglass = artifact('Arcane Spyglass')
    const land: any = { id: 'spyglass-land', name: 'Forest', type_line: 'Basic Land — Forest',
      ownerSeatId: 1 }
    const firstDraw: any = { id: 'spyglass-first', name: 'First Draw', type_line: 'Sorcery' }
    const secondDraw: any = { id: 'spyglass-second', name: 'Second Draw', type_line: 'Sorcery' }
    controller.battlefieldCards.push(spyglass, land)
    controller.mainDeck.push(secondDraw, firstDraw)
    expect(activateAbility([controller], game, spyglass.id, 0,
      { sacrificeLandCardId: land.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(spyglass.chargeCounters).toBe(1)
    expect(controller.handCards.map((card: any) => card.id)).toContain(firstDraw.id)
    spyglass.chargeCounters = 3
    expect(activateAbility([controller], game, spyglass.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(spyglass.chargeCounters ?? 0).toBe(0)
    expect(controller.handCards.map((card: any) => card.id)).toContain(secondDraw.id)
  })

  it('uses Basilica Skullbomb for its draw and sorcery-speed creature boost modes', () => {
    const controller = seat()
    const game = state()
    const skullbombText = '{1}, {T}, Sacrifice this artifact: Draw a card.\n{W}, {T}, Sacrifice this artifact: Target creature you control gets +2/+2 and gains flying until end of turn.'
    const drawBomb = { ...artifact('Basilica Skullbomb', skullbombText), id: 'skullbomb-draw' }
    const boostBomb = { ...artifact('Basilica Skullbomb', skullbombText), id: 'skullbomb-boost' }
    const creature: any = { id: 'skullbomb-creature', name: 'Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, power: 2, toughness: 2 }
    const drawn = { id: 'skullbomb-card', name: 'Drawn Card', type_line: 'Sorcery' }
    controller.manaCounters.white = 2
    controller.manaCounters.colorless = 20
    controller.battlefieldCards.push(drawBomb, boostBomb, creature)
    controller.mainDeck.push(drawn)
    const drawActivation = activateAbility([controller], game, drawBomb.id, 0)
    expect(drawActivation.ok, drawActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toContain(drawn.id)
    const boostActivation = activateAbility([controller], game, boostBomb.id, 1,
      { targetCardId: creature.id })
    expect(boostActivation.ok, boostActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller], game))
      .toMatchObject({ power: 4, toughness: 4, keywords: expect.arrayContaining(['Flying']) })
  })

  it('uses Bear Trap damage and Blasting Station sacrifice, then untaps on creature entry', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const trap = artifact('Bear Trap', 'Flash\n{3}, {T}, Sacrifice this artifact: It deals 3 damage to target creature.')
    const station = artifact('Blasting Station', '{T}, Sacrifice a creature: This artifact deals 1 damage to any target.\nWhenever a creature enters, you may untap this artifact.')
    const sacrificialCreature: any = { id: 'station-sacrifice', name: 'Creature',
      type_line: 'Creature — Human', ownerSeatId: 1 }
    controller.battlefieldCards.push(trap, station, sacrificialCreature)
    const trapActivation = activateAbility([controller, opponent], game, trap.id, 0,
      { targetCardId: sacrificialCreature.id })
    expect(trapActivation.ok, trapActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(sacrificialCreature.damageMarked).toBe(3)

    const newSacrifice: any = { id: 'station-sacrifice-two', name: 'Creature Two',
      type_line: 'Creature — Human', ownerSeatId: 1 }
    controller.battlefieldCards.push(newSacrifice)
    expect(activateAbility([controller, opponent], game, station.id, 0,
      { targetSeatId: opponent.id, additionalPermanentCostCardIds: [newSacrifice.id] }).ok)
      .toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(29)
    expect(station.rotation).toBe(90)
    const entered: any = { id: 'station-entry', name: 'New Creature',
      type_line: 'Creature — Soldier', ownerSeatId: 1 }
    controller.battlefieldCards.push(entered)
    const event = { type: 'permanent-entered', cardId: entered.id, seatId: 1,
      typeLine: entered.type_line }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(station.rotation).toBe(0)
  })

  it('orders Brainstone and Conch Horn draws before choosing cards for the library top', () => {
    const controller = seat()
    const game = state()
    const brainstone = artifact('Brainstone')
    const horn = { ...artifact('Conch Horn'), id: 'conch-horn' }
    const cards = Array.from({ length: 5 }, (_, index) => ({ id: `draw-${index}`,
      name: `Draw ${index}`, type_line: 'Sorcery' }))
    controller.battlefieldCards.push(brainstone, horn)
    controller.mainDeck.push(...cards)

    const brainstoneActivation = activateAbility([controller], game, brainstone.id)
    expect(brainstoneActivation.ok, brainstoneActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(controller.handCards).toHaveLength(3)
    const brainstoneTop = controller.handCards.slice(0, 2).map((card: any) => card.id)
    const brainstoneChoice = resolvePendingKeywordChoice([controller], game, 1, { values: brainstoneTop })
    expect(brainstoneChoice.ok, brainstoneChoice.error).toBe(true)
    expect(game.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    expect(resolvePendingKeywordChoice([controller], game, 1, { values: brainstoneTop }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards).toHaveLength(1)
    expect(controller.mainDeck.slice(-2).map((card: any) => card.id)).toEqual(brainstoneTop)

    expect(activateAbility([controller], game, horn.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(controller.handCards).toHaveLength(3)
    const hornTop = controller.handCards[0].id
    expect(resolvePendingKeywordChoice([controller], game, 1, { values: [hornTop] }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards).toHaveLength(2)
    expect(controller.mainDeck.at(-1)?.id).toBe(hornTop)
  })

  it('shuffles selected cards and draws the same number with Credit Voucher', () => {
    const controller = seat()
    const game = state()
    const voucher = artifact('Credit Voucher')
    const first: any = { id: 'voucher-first', name: 'First', type_line: 'Sorcery' }
    const second: any = { id: 'voucher-second', name: 'Second', type_line: 'Instant' }
    controller.battlefieldCards.push(voucher)
    controller.handCards.push(first, second)
    controller.mainDeck.push({ id: 'voucher-library-one', name: 'Library One', type_line: 'Sorcery' },
      { id: 'voucher-library-two', name: 'Library Two', type_line: 'Sorcery' })
    expect(activateAbility([controller], game, voucher.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([controller], game, 1, { values: [first.id] }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards).toHaveLength(2)
    expect(controller.handCards.some((card: any) => card.id === second.id)).toBe(true)
    expect(controller.mainDeck).toHaveLength(2)
    expect(controller.graveyardCards.map((card: any) => card.id)).toContain(voucher.id)
  })

  it('uses Codex Shredder to mill an opponent then return a card from its controller’s graveyard', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const shredder = artifact('Codex Shredder')
    const milled: any = { id: 'milled-card', name: 'Milled', type_line: 'Sorcery' }
    const graveyardCard: any = { id: 'shredder-return', name: 'Return Me',
      type_line: 'Artifact', ownerSeatId: 1 }
    controller.battlefieldCards.push(shredder)
    controller.graveyardCards.push(graveyardCard)
    opponent.mainDeck.push(milled)
    expect(activateAbility([controller, opponent], game, shredder.id, 0,
      { targetSeatId: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.graveyardCards.map((card: any) => card.id)).toContain(milled.id)
    shredder.rotation = 0
    controller.manaCounters.colorless = 30
    const returnActivation = activateAbility([controller, opponent], game, shredder.id, 1,
      { graveyardCardId: graveyardCard.id })
    expect(returnActivation.ok, returnActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toContain(graveyardCard.id)
    expect(controller.graveyardCards.map((card: any) => card.id)).toContain(shredder.id)
  })

  it('draws with Courier’s Capsule and stuns a tapped creature with Cryogen Relic', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    controller.manaCounters.blue = 4
    const capsule = artifact("Courier's Capsule", '{1}{U}, {T}, Sacrifice this artifact: Draw two cards.')
    const relic = { ...artifact('Cryogen Relic'), id: 'cryogen-relic' }
    const creature: any = { id: 'cryogen-target', name: 'Tapped Creature',
      type_line: 'Creature — Human', ownerSeatId: 2, rotation: 90 }
    const drawn = [
      { id: 'capsule-draw-one', name: 'One', type_line: 'Sorcery' },
      { id: 'capsule-draw-two', name: 'Two', type_line: 'Sorcery' },
    ]
    controller.battlefieldCards.push(capsule, relic)
    opponent.battlefieldCards.push(creature)
    controller.mainDeck.push(...drawn)
    const capsuleActivation = activateAbility([controller, opponent], game, capsule.id)
    expect(capsuleActivation.ok, capsuleActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.handCards).toHaveLength(2)
    expect(activateAbility([controller, opponent], game, relic.id, 0,
      { targetCardId: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(creature.stunCounters).toBe(1)
    expect(controller.graveyardCards.map((card: any) => card.id)).toContain(relic.id)
  })

  it('destroys a land with Ark of Blight and searches two basic lands with Armillary Sphere', () => {
    const controller = seat()
    const game = state()
    const ark = artifact('Ark of Blight')
    const land: any = { id: 'target-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const sphere = artifact('Armillary Sphere')
    const forest: any = { id: 'library-forest', name: 'Forest', type_line: 'Basic Land — Forest' }
    const island: any = { id: 'library-island', name: 'Island', type_line: 'Basic Land — Island' }
    controller.battlefieldCards.push(ark, land, sphere)
    controller.mainDeck.push(forest, island)

    expect(activateLandAbility([controller], game, 1, ark.id, 0, land.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.some((item: any) => item.id === land.id)).toBe(false)

    const sphereActivation = activateLandAbility([controller], game, 1, sphere.id, 0)
    expect(sphereActivation.ok, sphereActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.pendingLandcycling).toMatchObject({ searchRemaining: 2,
      candidateCardIds: [forest.id, island.id] })
    expect(resolveLandcycling(controller, forest.id).found).toBe(true)
    expect(controller.pendingLandcycling).toMatchObject({ candidateCardIds: [island.id] })
    expect(resolveLandcycling(controller, island.id).found).toBe(true)
    expect(controller.handCards.map((item: any) => item.id)).toEqual(expect.arrayContaining([forest.id, island.id]))
  })

  it('puts a counter and permanent artifact type on Ashnod’s target and returns enchantments with Crystal Chimes', () => {
    const controller = seat()
    const game = state()
    const transmogrant = artifact("Ashnod's Transmogrant")
    const creature: any = { id: 'nonartifact', name: 'Creature', type_line: 'Creature — Human',
      ownerSeatId: 1, rotation: 0, power: 1, toughness: 1 }
    const chimes = artifact('Crystal Chimes')
    const enchantment: any = { id: 'enchantment', name: 'Test Enchantment',
      type_line: 'Enchantment', ownerSeatId: 1 }
    const artifactCard: any = { id: 'grave-artifact', name: 'Graveyard Artifact',
      type_line: 'Artifact', ownerSeatId: 1 }
    controller.battlefieldCards.push(transmogrant, creature, chimes)
    controller.graveyardCards.push(enchantment, artifactCard)

    expect(activateLandAbility([controller], game, 1, transmogrant.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(creature.plusOneCounters).toBe(1)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller], game).typeLine)
      .toMatch(/Artifact/)

    const chimesActivation = activateLandAbility([controller], game, 1, chimes.id, 0)
    expect(chimesActivation.ok, chimesActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards.map((item: any) => item.id)).toContain(enchantment.id)
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(artifactCard.id)
  })

  it('draws based on counters paid by Barrin’s Codex and Culling Dais', () => {
    const controller = seat()
    const game = state()
    const codex: any = { ...artifact("Barrin's Codex"), pageCounters: 2 }
    const dais: any = { ...artifact('Culling Dais'), chargeCounters: 2 }
    controller.battlefieldCards.push(codex, dais)
    controller.mainDeck.push(...Array.from({ length: 6 }, (_, index) => ({ id: `card-${index}`, name: `Card ${index}`, type_line: 'Sorcery' })))

    expect(getCardActivatedAbilityDefinition(codex)?.activatedAbilities).toHaveLength(1)
    const codexActivation = activateLandAbility([controller], game, 1, codex.id, 0)
    expect(codexActivation.ok, codexActivation.error).toBe(true)
    expect(game.stack[0]?.instructions).toMatchObject([compiled({ type: 'drawCards', count: { kind: 'sourceCounterCount', counterType: 'page' } })])
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards).toHaveLength(2)

    expect(activateLandAbility([controller], game, 1, dais.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards).toHaveLength(4)
  })

  it('exiles another sacrificed nontoken permanent with Bag of Devouring and returns a rolled number', () => {
    const controller = seat()
    const owner = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const seats = [controller, owner]
    const game = state()
    const bag = { ...artifact('Bag of Devouring'), oracle_text:
      'Whenever you sacrifice another nontoken artifact or creature, exile it.' }
    const creature: any = { id: 'bag-sacrifice', name: 'Sacrifice Creature',
      type_line: 'Creature — Human', ownerSeatId: 2, rotation: 0, power: 1, toughness: 1 }
    controller.battlefieldCards.push(bag, creature)
    const sacrifice = sacrificePermanentForRules(seats, game, creature.id)
    expect(sacrifice).toBeTruthy()
    const definitions = flatBattlefieldTriggers(seats, [sacrifice!.event], game)
    expect(queueTriggeredAbilities(seats, game, [sacrifice!.event], definitions),
      JSON.stringify({ definitions, event: sacrifice!.event })).toBe(1)
    expect(resolveTopOfStack(seats, game).ok).toBe(true)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({
      id: creature.id, exiledWithCardId: bag.id,
    }))

    const activation = activateLandAbility(seats, game, 1, bag.id, 1)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, game)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    const pending = game.pendingKeywordChoice
    expect(pending).toMatchObject({ sourceCardId: bag.id, decision: { type: 'chooseObjects', min: 0 } })
    expect(pending.decision.max).toBe(1)
    const returned = resolvePendingKeywordChoice(seats, game, 1, { values: [creature.id] })
    expect(returned.ok).toBe(true)
    expect(owner.handCards.map((card: any) => card.id)).toContain(creature.id)
    expect(owner.exileCards).toHaveLength(0)
    expect(owner.exileCount).toBe(0)
    expect(owner.handCount).toBe(1)
    expect((returned as any).events).toContainEqual({
      type: 'card-returned-to-hand',
      cardId: creature.id,
      seatId: owner.id,
      sourceCardId: bag.id,
    })
    expect(((returned as any).events ?? []).filter((event: any) =>
      event.type === 'card-returned-to-hand')).toHaveLength(1)
  })

  it('enters Agent’s Toolkit with four counters and moves its keyword counter to an entering creature', () => {
    const controller = seat()
    const game = state()
    const toolkit: any = { ...artifact("Agent's Toolkit"), ownerSeatId: 1,
      oracle_text: 'This artifact enters with a +1/+1 counter, a flying counter, a deathtouch counter, and a shield counter on it.\nWhenever a creature you control enters, you may move a counter from this artifact onto that creature.\n{2}, Sacrifice this artifact: Draw a card.' }
    controller.handCards.push(toolkit)
    const cast = castSpell([controller], game, 1, toolkit.id, getCardSpellDefinition(toolkit))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    const battlefieldToolkit = controller.battlefieldCards.find((card: any) => card.id === toolkit.id)
    expect(battlefieldToolkit).toMatchObject({ plusOneCounters: 1, flyingCounters: 1,
      deathtouchCounters: 1, shieldCounters: 1 })

    const creature: any = { id: 'toolkit-creature', name: 'Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, power: 1, toughness: 1 }
    controller.battlefieldCards.push(creature)
    const event = { type: 'permanent-entered', cardId: creature.id, seatId: 1,
      typeLine: creature.type_line }
    const definitions = flatBattlefieldTriggers([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'flying' }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(battlefieldToolkit?.flyingCounters).toBeUndefined()
    expect(creature.flyingCounters).toBe(1)
  })

  it('lets Coin of Fate’s chosen opponent select a creature to put on the library bottom', () => {
    const controller = seat()
    controller.manaCounters.white = 1
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const secondOpponent = { ...seat(), id: 3, resumeToken: 'seat-3' }
    const game = state()
    const coin = artifact('Coin of Fate')
    const first: any = { id: 'fate-first', name: 'First Creature', type_line: 'Creature — Human',
      ownerSeatId: 1 }
    const second: any = { id: 'fate-second', name: 'Second Creature', type_line: 'Creature — Soldier',
      ownerSeatId: 1 }
    controller.battlefieldCards.push(coin)
    controller.graveyardCards.push(first, second)
    controller.mainDeck.push({ id: 'library-bottom', name: 'Library Bottom', type_line: 'Sorcery' })
    const activation = activateLandAbility([controller, opponent, secondOpponent], game, 1,
      coin.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [first.id, second.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.exileCards).toHaveLength(2)
    expect(resolveTopOfStack([controller, opponent, secondOpponent], game))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice).toMatchObject({ chooserSeatId: controller.id,
      decision: { type: 'choosePlayer' } })
    expect(resolvePendingKeywordChoice([controller, opponent, secondOpponent], game, 1,
      { seatId: opponent.id }).ok).toBe(true)
    expect(game.pendingKeywordChoice).toMatchObject({ chooserSeatId: opponent.id,
      decision: { type: 'chooseOption' } })
    const fateResult = resolvePendingKeywordChoice([controller, opponent, secondOpponent], game, opponent.id,
      { value: first.id })
    expect(fateResult.ok).toBe(true)
    expect(controller.mainDeck.map((card: any) => card.id)).toEqual(['library-bottom', first.id])
    expect(controller.battlefieldCards.map((card: any) => card.id)).toContain(second.id)
    expect(controller.battlefieldCards.find((card: any) => card.id === second.id)?.rotation).toBe(90)
    expect(controller.handCards).not.toContain(first)
    expect(game.monarchSeatId).toBe(controller.id)
    expect(controller.exileCards).toHaveLength(0)
    expect(controller.deckCount).toBe(controller.mainDeck.length)
    expect(controller.exileCount).toBe(controller.exileCards.length)
    expect(fateResult.events.filter((event: any) =>
      event.type === 'card-put-on-library-bottom')).toEqual([{
      type: 'card-put-on-library-bottom',
      cardId: first.id,
      seatId: controller.id,
      sourceCardId: coin.id,
    }])
    expect(fateResult.events.filter((event: any) =>
      event.type === 'card-returned-to-hand')).toHaveLength(0)
    expect(fateResult.events.filter((event: any) =>
      event.type === 'card-put-on-library-bottom')).toEqual([{
      type: 'card-put-on-library-bottom',
      cardId: first.id,
      seatId: controller.id,
      sourceCardId: coin.id,
    }])
    expect(fateResult.events.filter((event: any) =>
      event.type === 'card-returned-to-hand')).toHaveLength(0)
  })

  it('destroys up to one target artifact, creature, and land with Boom Box', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const box = artifact('Boom Box')
    const targetArtifact: any = { id: 'box-artifact', name: 'Target Artifact',
      type_line: 'Artifact', ownerSeatId: 2 }
    const targetCreature: any = { id: 'box-creature', name: 'Target Creature',
      type_line: 'Creature — Human', ownerSeatId: 2, power: 1, toughness: 1 }
    const targetLand: any = { id: 'box-land', name: 'Forest',
      type_line: 'Basic Land — Forest', ownerSeatId: 2 }
    controller.battlefieldCards.push(box)
    opponent.battlefieldCards.push(targetArtifact, targetCreature, targetLand)
    const activation = activateLandAbility([controller, opponent], game, 1, box.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [targetArtifact.id, targetCreature.id, targetLand.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(opponent.battlefieldCards).toHaveLength(0)
    expect(opponent.graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([targetArtifact.id, targetCreature.id, targetLand.id]))
  })

  it('puts a chosen graveyard card on the library bottom before Conjurer’s Bauble draws', () => {
    const controller = seat()
    const game = state()
    const bauble = artifact("Conjurer's Bauble")
    const graveyardCard: any = { id: 'graveyard-card', name: 'Graveyard Card',
      type_line: 'Sorcery', ownerSeatId: 1 }
    const topCard: any = { id: 'top-card', name: 'Top Card', type_line: 'Sorcery', ownerSeatId: 1 }
    controller.battlefieldCards.push(bauble)
    controller.graveyardCards.push(graveyardCard)
    controller.mainDeck.push(topCard)

    const activation = activateLandAbility([controller], game, 1, bauble.id, 0,
      undefined, undefined, undefined, undefined, graveyardCard.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.graveyardCards.map((item: any) => item.id)).toEqual([bauble.id])
    expect(controller.handCards.map((item: any) => item.id)).toEqual([topCard.id])
    expect(controller.mainDeck.map((item: any) => item.id)).toEqual([graveyardCard.id])
  })

  it('surveils when Coin of Fate enters', () => {
    const controller = seat()
    const game = state()
    const coin = artifact('Coin of Fate')
    controller.battlefieldCards.push(coin)

    expect(flatBattlefieldTriggers([controller], [{ type: 'permanent-entered',
      cardId: coin.id, seatId: controller.id }], game)).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', instructions: [legacy({ type: 'surveil', seatId: 'controller', count: 1 })],
    }))
  })

  it('stores a controlled creature with Cold Storage and returns it when Cold Storage is sacrificed', () => {
    const controller = seat()
    const game = state()
    const storage = artifact('Cold Storage')
    const creature: any = { id: 'stored-creature', name: 'Stored Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, rotation: 0, power: 2, toughness: 2 }
    controller.battlefieldCards.push(storage, creature)

    const storeActivation = activateLandAbility([controller], game, 1, storage.id, 0, creature.id)
    expect(storeActivation.ok, storeActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.map((item: any) => item.id), JSON.stringify(controller))
      .toEqual([storage.id])
    expect(controller.exileCards?.map((item: any) => item.id), JSON.stringify(controller))
      .toEqual([creature.id])

    expect(activateLandAbility([controller], game, 1, storage.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.map((item: any) => item.id)).toEqual([creature.id])
    expect(controller.exileCards).toHaveLength(0)
  })

  it('makes all players vote on Coercive Portal and draws on a tie', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const portal = artifact('Coercive Portal')
    const drawnCard: any = { id: 'drawn-card', name: 'Drawn Card', type_line: 'Sorcery' }
    controller.battlefieldCards.push(portal)
    controller.mainDeck.push(drawnCard)
    const seats = [controller, opponent]
    const upkeep = { type: 'upkeep-begins', cardId: portal.id, seatId: controller.id }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], game)

    expect(queueTriggeredAbilities(seats, game, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, game)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'chooseOption' } })
    for (const [seatId, choice] of [[1, 'Carnage'], [2, 'Homage']] as const) {
      expect(resolvePendingKeywordChoice(seats, game, seatId, { value: choice },
        getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    // A tie: the vote's result applies within the same ability.
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards.map((item: any) => item.id)).toContain(drawnCard.id)
    expect(controller.battlefieldCards.map((item: any) => item.id)).toContain(portal.id)
  })

  it('sacrifices Coercive Portal and destroys nonland permanents when Carnage wins', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const otherOpponent = { ...seat(), id: 3, resumeToken: 'seat-3' }
    const game = state()
    const portal = artifact('Coercive Portal')
    const creature: any = { id: 'creature', name: 'Creature', type_line: 'Creature — Human', ownerSeatId: 2 }
    const land: any = { id: 'land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 3 }
    controller.battlefieldCards.push(portal)
    opponent.battlefieldCards.push(creature)
    otherOpponent.battlefieldCards.push(land)
    const seats = [controller, opponent, otherOpponent]
    const upkeep = { type: 'upkeep-begins', cardId: portal.id, seatId: controller.id }
    const triggers = flatBattlefieldTriggers(seats, [upkeep], game)
    expect(queueTriggeredAbilities(seats, game, [upkeep], triggers)).toBe(1)
    expect(resolveTopOfStack(seats, game).ok).toBe(true)
    for (const [seatId, choice] of [[1, 'Carnage'], [2, 'Carnage'], [3, 'Homage']] as const) {
      expect(resolvePendingKeywordChoice(seats, game, seatId, { value: choice },
        getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(game.stack).toHaveLength(0)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(opponent.battlefieldCards).toHaveLength(0)
    expect(otherOpponent.battlefieldCards.map((item: any) => item.id)).toEqual([land.id])
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(portal.id)
    expect(opponent.graveyardCards.map((item: any) => item.id)).toContain(creature.id)
  })

  it('chooses Booby Trap’s opponent and card name, then sacrifices it to deal 10 damage on a match', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const trap: any = { ...artifact('Booby Trap'), chosenOpponentSeatId: 2,
      chosenCardName: 'Named Card' }
    controller.battlefieldCards.push(trap)
    const cardName = 'Named Card'
    const drawEvent = { type: 'card-drawn', seatId: 2, cardId: 'drawn', cardName }
    const trigger = flatBattlefieldTriggers([controller, opponent], [drawEvent], game)

    expect(getCardSpellDefinition(trap)?.instructions).toEqual([
      entryChoice('chosenOpponentSeatId'), entryChoice('chosenCardName'),
    ])
    expect(trigger).toHaveLength(1)
    expect(queueTriggeredAbilities([controller, opponent], game, [drawEvent], trigger)).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(trap.id)
    expect(opponent.lifeTotal).toBe(20)
  })

  it('destroys nontoken Homelands permanents with Apocalypse Chime', () => {
    const controller = seat()
    const game = state()
    const chime = artifact('Apocalypse Chime')
    const homelandsCard: any = { id: 'homelands-card', name: 'Aether Storm',
      type_line: 'Enchantment', ownerSeatId: 1 }
    const homelandsToken: any = { id: 'homelands-token', name: 'Aether Storm',
      type_line: 'Token Creature — Human', ownerSeatId: 1, isToken: true }
    const survivor: any = { id: 'survivor', name: 'New Card',
      type_line: 'Artifact', ownerSeatId: 1 }
    controller.battlefieldCards.push(chime, homelandsCard, homelandsToken, survivor)

    expect(activateLandAbility([controller], game, 1, chime.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.map((item: any) => item.id)).toEqual([
      homelandsToken.id, survivor.id,
    ])
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(homelandsCard.id)
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(chime.id)
  })

  it('sets Acidic Dagger’s target before blockers, destroys a non-Wall blocker, and sacrifices itself when its target leaves', () => {
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2' }
    const game = state()
    const dagger = artifact('Acidic Dagger')
    const attacker: any = { id: 'attacker', name: 'Attacker', type_line: 'Creature — Human',
      ownerSeatId: 1, rotation: 0, power: 3, toughness: 3 }
    const blocker: any = { id: 'blocker', name: 'Blocker', type_line: 'Creature — Soldier',
      ownerSeatId: 2, rotation: 0, power: 2, toughness: 2 }
    const wall: any = { id: 'wall', name: 'Wall', type_line: 'Creature — Wall',
      ownerSeatId: 2, rotation: 0, power: 0, toughness: 4 }
    controller.battlefieldCards.push(dagger, attacker)
    opponent.battlefieldCards.push(blocker, wall)

    const activation = activateLandAbility([controller, opponent], game, 1, dagger.id, 0, attacker.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(dagger.acidicDaggerTargetCreatureId).toBe(attacker.id)
    const combatDamage = { type: 'damage-dealt', sourceCardId: attacker.id,
      targetCardId: blocker.id, combatDamage: true }
    const damageTriggers = flatBattlefieldTriggers([controller, opponent], [combatDamage], game)
    expect(queueTriggeredAbilities([controller, opponent], game, [combatDamage], damageTriggers)).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.battlefieldCards.map((item: any) => item.id)).toEqual([wall.id])

    opponent.battlefieldCards.splice(opponent.battlefieldCards.indexOf(wall), 1)
    controller.battlefieldCards.splice(controller.battlefieldCards.indexOf(attacker), 1)
    const leftEvent = { type: 'permanent-left-battlefield', cardId: attacker.id, seatId: controller.id }
    const leaveTriggers = flatBattlefieldTriggers([controller, opponent], [leftEvent], game)
    expect(queueTriggeredAbilities([controller, opponent], game, [leftEvent], leaveTriggers)).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(controller.graveyardCards.map((item: any) => item.id)).toContain(dagger.id)

    const lateDagger = artifact('Acidic Dagger')
    controller.battlefieldCards.push(lateDagger)
    game.step = 'declareBlockers'
    const tooLate = activateLandAbility([controller, opponent], game, 1, lateDagger.id, 0, wall.id)
    expect(tooLate.ok).toBe(false)
  })
})
