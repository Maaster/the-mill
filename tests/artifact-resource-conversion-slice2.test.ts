import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getCardActivatedAbilityDefinition, getCardRuleDefinition,
  getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack, resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { applyReplacementEffects } from '../server/rules-state.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'

const state = (): any => ({ turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
  prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
  stack: [], rulesEnabled: true })
const seat = (id = 1): any => ({ id, resumeToken: `seat-${id}`, lifeTotal: 30,
  manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 40 },
  battlefieldCards: [], graveyardCards: [], handCards: [], exileCards: [], mainDeck: [] })
const artifact = (name: string, oracle_text = ''): any => ({ id: name, name, type_line: 'Artifact',
  ownerSeatId: 1, mana_cost: '{0}', cmc: 0, rotation: 0, oracle_text, tokens: [] })
const activate = (seats: any[], game: any, cardId: string, abilityIndex = 0,
  options: Record<string, any> = {}) => activateLandAbility(seats, game, 1, cardId, abilityIndex,
  options.targetCardId, options.xValue, options.targetSeatId, options.discardCardId,
  options.graveyardCardId, options.sacrificeCreatureCardId, options.sacrificeLandCardId,
  options.graveyardCostCardIds, options.additionalPermanentCostCardIds,
  options.secondTargetCardId, options.targetStackObjectId, options.chosenManaColor,
  options.chosenManaColors, options.hybridManaPayments, options.targetCardIds,
  options.selectedTargetSeatIdsInput, options.damageTargetSeatId)

const sliceNames = ['Dark Sphere', "Dispeller's Capsule", "Diviner's Lockbox", 'Doom Cannon',
  'Door to Nothingness', 'Dragonspark Reactor', 'Dross Skullbomb', 'Dusk Rose Reliquary',
  'Eerie Gravestone', 'Eldrazi Monument', 'Elsewhere Flask', 'Elven Lyre',
  'Engineered Explosives', 'Etherium Astrolabe', "Executioner's Capsule", 'Expert-Level Safe',
  'Explosive Apparatus', 'Eye of Doom', "Fireforger's Puzzleknot", 'Flamecast Wheel',
  'Flight Spellbomb', 'Fodder Cannon', 'Forethought Amulet', 'Found Footage',
  'Furnace Skullbomb', 'Futurist Forge', 'Gem of Becoming', 'Ghost Vacuum',
  'Glaring Spotlight', "Glassblower's Puzzleknot"]
const activatedAbilityCounts: Record<string, number> = {
  'Dark Sphere': 1, "Dispeller's Capsule": 1, "Diviner's Lockbox": 1, 'Doom Cannon': 1,
  'Door to Nothingness': 1, 'Dragonspark Reactor': 1, 'Dross Skullbomb': 2,
  'Dusk Rose Reliquary': 0, 'Eerie Gravestone': 1, 'Eldrazi Monument': 0,
  'Elsewhere Flask': 1, 'Elven Lyre': 1, 'Engineered Explosives': 1,
  'Etherium Astrolabe': 1, "Executioner's Capsule": 1, 'Expert-Level Safe': 1,
  'Explosive Apparatus': 1, 'Eye of Doom': 1, "Fireforger's Puzzleknot": 1,
  'Flamecast Wheel': 1, 'Flight Spellbomb': 1, 'Fodder Cannon': 1,
  'Forethought Amulet': 0, 'Found Footage': 1, 'Furnace Skullbomb': 2,
  'Futurist Forge': 1, 'Gem of Becoming': 1, 'Ghost Vacuum': 2,
  'Glaring Spotlight': 1, "Glassblower's Puzzleknot": 1,
}

describe('artifact resource conversion rules in issue #224', () => {
  it('audits every Commander-legal catalog profile and activated mode in the 30-card slice', async () => {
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

  it('destroys artifact and nonblack creature targets with the matching Capsules', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const dispeller = artifact("Dispeller's Capsule")
    const executioner = artifact("Executioner's Capsule",
      '{1}{B}, {T}, Sacrifice this artifact: Destroy target nonblack creature.')
    const artifactTarget: any = { id: 'artifact-target', name: 'Target Artifact',
      type_line: 'Artifact', ownerSeatId: 2, rotation: 0 }
    const creatureTarget: any = { id: 'creature-target', name: 'Target Creature',
      type_line: 'Creature — Human', colors: ['white'], ownerSeatId: 2, rotation: 0,
      power: 2, toughness: 2 }
    controller.battlefieldCards.push(dispeller, executioner)
    opponent.battlefieldCards.push(artifactTarget, creatureTarget)
    expect(getCardActivatedAbilityDefinition(executioner, [controller, opponent])?.activatedAbilities[0].instructions[0])
      .toMatchObject({ type: 'effectProgram', program: [{ op: 'destroy' }] })
    expect(activate([controller, opponent], game, dispeller.id, 0,
      { targetCardId: artifactTarget.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContain(artifactTarget)
    const execution = activate([controller, opponent], game, executioner.id, 0,
      { targetCardId: creatureTarget.id })
    expect(execution.ok, execution.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContain(creatureTarget)
  })

  it('halves the chosen source’s next damage to its controller with Dark Sphere', () => {
    const controller = seat()
    const game = state()
    const sphere = artifact('Dark Sphere')
    const source: any = { id: 'damage-source', name: 'Damage source',
      type_line: 'Creature — Wizard', ownerSeatId: 1 }
    controller.battlefieldCards.push(sphere, source)
    expect(activate([controller], game, sphere.id, 0).ok).toBe(true)
    controller.mainDeck.push({ id: 'hidden-library-card', name: 'Hidden', type_line: 'Sorcery' })
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true })
    const offered = game.pendingKeywordChoice.decision.options.map((option: any) => option.value)
    expect(offered).toContain(source.id)
    // Hidden cards are not offered as sources.
    expect(offered).not.toContain('hidden-library-card')
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: source.id }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(applyReplacementEffects([controller], game, { type: 'damage',
      sourceCardId: source.id, targetSeatId: controller.id, amount: 5 }).event.amount).toBe(2)
    expect(applyReplacementEffects([controller], game, { type: 'damage',
      sourceCardId: source.id, targetSeatId: controller.id, amount: 5 }).event.amount).toBe(5)
  })

  it('resolves Elven Lyre, Door to Nothingness, and Engineered Explosives', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const lyre = artifact('Elven Lyre')
    const door: any = { ...artifact('Door to Nothingness'), rotation: 0 }
    const explosives: any = { ...artifact('Engineered Explosives'), chargeCounters: 2 }
    const creature: any = { id: 'lyre-creature', name: 'Lyre Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, power: 1, toughness: 2 }
    const oneDrop: any = { id: 'one-drop', name: 'One Drop', type_line: 'Artifact',
      ownerSeatId: 2, cmc: 1 }
    const twoDrop: any = { id: 'two-drop', name: 'Two Drop', type_line: 'Enchantment',
      ownerSeatId: 2, cmc: 2 }
    controller.battlefieldCards.push(lyre, door, explosives, creature)
    opponent.battlefieldCards.push(oneDrop, twoDrop)
    expect(activate([controller, opponent], game, lyre.id, 0,
      { targetCardId: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller, opponent], game))
      .toMatchObject({ power: 3, toughness: 4 })
    const detonate = activate([controller, opponent], game, explosives.id)
    expect(detonate.ok, detonate.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.battlefieldCards).toEqual([oneDrop])
    const doorActivation = activate([controller, opponent], game, door.id, 0,
      { targetSeatId: opponent.id })
    expect(doorActivation.ok, doorActivation.error).toBe(true)
    expect(game.stack[0]?.instructions).toMatchObject([{ type: 'effectProgram', targetSeatId: opponent.id,
          program: [{ op: 'endGame', result: 'lose', player: { seat: { slot: 'targetSeatId' } } }] }])
    expect(resolveTopOfStack([controller, opponent], game)).toMatchObject({ ok: true })
    expect(opponent.isEliminated).toBe(true)
  })

  it('chooses Doom Cannon’s creature type and sacrifices that type to deal damage', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const cannon = artifact('Doom Cannon', 'As this artifact enters, choose a creature type.\n'
      + '{3}, {T}, Sacrifice a creature of the chosen type: Doom Cannon deals 3 damage to any target.')
    const bear = { id: 'cannon-bear', name: 'Bear', type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 1 }
    controller.handCards.push(cannon)
    controller.battlefieldCards.push(bear)
    expect(castSpell([controller, opponent], game, 1, cannon.id,
      getCardSpellDefinition(cannon)).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1,
      { value: 'Bear' }).ok).toBe(true)
    const cannonPermanent = controller.battlefieldCards.find((card: any) => card.id === cannon.id)
    expect(cannonPermanent?.chosenCreatureType).toBe('Bear')
    const activation = activate([controller, opponent], game, cannon.id, 0,
      { targetSeatId: 2, additionalPermanentCostCardIds: [bear.id] })
    expect(activation.ok, JSON.stringify(activation)).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(27)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: bear.id }))
  })

  it('casts Futurist Forge and resolves its entry draw and sacrifice draw mode', () => {
    const controller = seat()
    const game = state()
    const forge: any = { ...artifact('Futurist Forge'), mana_cost: '{1}{U}', cmc: 2,
      oracle_text: 'When this artifact enters, draw a card.\n{3}{U}, Sacrifice this artifact: Draw two cards.' }
    const cards = ['entry', 'first', 'second'].map((id) => ({ id, name: id, type_line: 'Sorcery' }))
    controller.handCards.push(forge)
    controller.mainDeck.push(...[cards[2], cards[1], cards[0]])
    const spell = getCardSpellDefinition(forge)
    expect(spell).toBeTruthy()
    expect(castSpell([controller], game, controller.id, forge.id, spell).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    const event = { type: 'permanent-entered', cardId: forge.id, seatId: controller.id,
      typeLine: 'Artifact' }
    const triggers = getBattlefieldTriggeredAbilities([controller], [event], game)
    expect(queueTriggeredAbilities([controller], game, [event], triggers)).toBe(1)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toContain('entry')
    expect(activate([controller], game, forge.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toEqual(expect.arrayContaining(['first', 'second']))
  })

  it('resolves both card and oil resource modes of Dross and Furnace Skullbombs', () => {
    const controller = seat()
    const game = state()
    const dross = artifact('Dross Skullbomb', '{1}, Sacrifice this artifact: Draw a card.\n'
      + '{2}{B}, Sacrifice this artifact: Return target creature card from your graveyard to your hand. Draw a card. Activate only as a sorcery.')
    const drossReturn = { ...dross, id: 'Dross-return' }
    const furnace = artifact('Furnace Skullbomb', '{1}, Sacrifice this artifact: Draw a card.\n'
      + '{1}{R}, Sacrifice this artifact: Put two oil counters on target artifact or creature you control. Draw a card. Activate only as a sorcery.')
    const furnaceOil = { ...furnace, id: 'Furnace-oil' }
    const creature: any = { id: 'skullbomb-creature', name: 'Returned creature',
      type_line: 'Creature — Bear', ownerSeatId: 1 }
    const artifactTarget: any = { id: 'oil-target', name: 'Oil target', type_line: 'Artifact',
      ownerSeatId: 1 }
    controller.battlefieldCards.push(dross, drossReturn, furnace, furnaceOil, artifactTarget)
    controller.graveyardCards.push(creature)
    controller.mainDeck.push(
      { id: 'furnace-second', name: 'Fourth draw', type_line: 'Sorcery' },
      { id: 'furnace-first', name: 'Third draw', type_line: 'Sorcery' },
      { id: 'skullbomb-second', name: 'Second draw', type_line: 'Sorcery' },
      { id: 'skullbomb-first', name: 'First draw', type_line: 'Sorcery' },
    )

    expect(activate([controller], game, dross.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards.map((card: any) => card.id)).toContain('skullbomb-first')
    expect(controller.battlefieldCards).not.toContain(dross)
    const drossActivation = activate([controller], game, drossReturn.id, 1,
      { graveyardCardId: creature.id })
    expect(drossActivation.ok, drossActivation.error).toBe(true)
    expect(game.stack[0]?.instructions).toMatchObject([
      expect.objectContaining({
        targetCardId: creature.id,
        program: [expect.objectContaining({ op: 'returnGraveyardCardToHand' })],
      }),
      compiled({ type: 'drawCards', seatId: 'controller', count: 1 }),
    ])
    const drossResolution = resolveTopOfStack([controller], game)
    expect(drossResolution.ok, JSON.stringify({ drossResolution, graveyard: controller.graveyardCards,
      hand: controller.handCards })).toBe(true)
    expect(controller.handCards.map((card: any) => card.id), JSON.stringify({ drossResolution,
      graveyard: controller.graveyardCards, hand: controller.handCards })).toContain(creature.id)
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(controller.handCards.map((card: any) => card.id)).toContain('skullbomb-second')
    expect(controller.battlefieldCards).not.toContain(drossReturn)

    expect(activate([controller], game, furnace.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards).not.toContain(furnace)
    expect(activate([controller], game, furnaceOil.id, 1, { targetCardId: artifactTarget.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(artifactTarget.oilCounters).toBe(2)
    expect(controller.battlefieldCards).not.toContain(furnaceOil)
  })

  it('returns graveyard enchantments and artifact cards through shared movement', () => {
    const controller = seat()
    const owner = seat(2)
    const enchantment = { id: 'returned-enchantment', type_line: 'Enchantment', ownerSeatId: 1 }
    const nonEnchantment = { id: 'stays-in-graveyard', type_line: 'Sorcery', ownerSeatId: 1 }
    const artifact = { id: 'returned-artifact', type_line: 'Artifact', ownerSeatId: 2 }
    controller.graveyardCards.push(enchantment, nonEnchantment, artifact)
    controller.graveyardCount = controller.graveyardCards.length
    const turn = state()
    const stackObject = { controllerSeatId: 1, sourceCardId: 'return-source' }
    const events: any[] = []

    expect(executeRuleInstruction([controller, owner], turn, stackObject, {
      type: 'effectProgram', program: [
        { do: 'chooseObjects', chooser: 'you', prompt: 'The enchantment cards in your graveyard.', min: 0, max: 100,
          all: true, bind: 'enchantments', from: { cards: { player: 'you',
            zones: [{ zone: 'graveyard', where: { token: false, typeLineHas: 'Enchantment' } }] } } },
        { do: 'forEach', entries: 'enchantments', bind: 'enchantment',
          body: [{ op: 'moveGraveyardCard', cardFrom: 'enchantment', to: 'hand' }] },
      ],
    }, events)).toBeNull()
    expect(controller.handCards).toContain(enchantment)
    expect(controller.graveyardCards).toEqual([nonEnchantment, artifact])
    expect(controller.handCount).toBe(controller.handCards.length)
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)

    expect(executeRuleInstruction([controller, owner], turn, stackObject, {
      type: 'effectProgram', targetCardId: artifact.id, program: [{ do: 'if',
        condition: { cardIn: { card: { slot: 'targetCardId' }, zone: 'graveyard', player: 'you',
          where: { token: false, typeLineHas: 'Artifact' } } },
        then: [{ op: 'returnGraveyardCardToHand', card: { slot: 'targetCardId' } }] }],
    }, events)).toBeNull()
    expect(controller.graveyardCards).toEqual([nonEnchantment])
    expect(owner.handCards).toContain(artifact)
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(owner.handCount).toBe(owner.handCards.length)
  })

  it('resolves the damage and sacrifice costs of Apparatus, Puzzleknot, Wheel, and Cannon', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const apparatus = artifact('Explosive Apparatus', '{3}, {T}, Sacrifice this artifact: It deals 2 damage to any target.')
    const puzzleknot = artifact("Fireforger's Puzzleknot",
      'When this artifact enters, it deals 1 damage to any target.\n'
      + '{2}{R}, Sacrifice this artifact: It deals 1 damage to any target.')
    const wheel = artifact('Flamecast Wheel', '{5}, {T}, Sacrifice this artifact: It deals 3 damage to target creature.')
    const cannon = artifact('Fodder Cannon', '{4}, {T}, Sacrifice a creature: This artifact deals 4 damage to target creature.')
    const ownCreature: any = { id: 'fodder', name: 'Fodder', type_line: 'Creature — Bear',
      ownerSeatId: 1, power: 2, toughness: 2 }
    const opposingCreature: any = { id: 'damage-target', name: 'Target',
      type_line: 'Creature — Bear', ownerSeatId: 2, power: 2, toughness: 2 }
    const cannonTarget: any = { id: 'cannon-target', name: 'Cannon target',
      type_line: 'Creature — Bear', ownerSeatId: 2, power: 3, toughness: 3 }
    controller.battlefieldCards.push(apparatus, puzzleknot, wheel, cannon, ownCreature)
    opponent.battlefieldCards.push(opposingCreature, cannonTarget)

    const puzzleknotEntry = [{ type: 'permanent-entered', cardId: puzzleknot.id,
      seatId: controller.id, cardName: puzzleknot.name, typeLine: puzzleknot.type_line }]
    expect(queueTriggeredAbilities([controller, opponent], game, puzzleknotEntry,
      getBattlefieldTriggeredAbilities([controller, opponent], puzzleknotEntry, game))).toBe(1)
    expect(game.pendingKeywordChoice.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1,
      { value: opponent.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(29)

    expect(activate([controller, opponent], game, apparatus.id, 0, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(27)
    expect(activate([controller, opponent], game, puzzleknot.id, 0, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(26)
    expect(activate([controller, opponent], game, wheel.id, 0, { targetCardId: opposingCreature.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: opposingCreature.id }))
    const cannonActivation = activate([controller, opponent], game, cannon.id, 0, {
      targetCardId: cannonTarget.id, additionalPermanentCostCardIds: [ownCreature.id],
    })
    expect(cannonActivation.ok, cannonActivation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: ownCreature.id }))
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: cannonTarget.id }))
    expect(controller.battlefieldCards).not.toContain(apparatus)
    expect(controller.battlefieldCards).not.toContain(puzzleknot)
    expect(controller.battlefieldCards).not.toContain(wheel)
  })

  it('offers Flight Spellbomb’s optional blue payment when it leaves the battlefield', () => {
    const controller = seat()
    const game = state()
    const spellbomb = artifact('Flight Spellbomb', '{T}, Sacrifice this artifact: Target creature gains flying until end of turn.\n'
      + 'When this artifact is put into a graveyard from the battlefield, you may pay {U}. If you do, draw a card.')
    spellbomb.ownerSeatId = controller.id
    const flyingSpellbomb: any = { ...spellbomb, id: 'flight-mode' }
    const creature: any = { id: 'flight-target', name: 'Target creature', type_line: 'Creature — Bear',
      ownerSeatId: controller.id }
    controller.battlefieldCards.push(flyingSpellbomb, creature)
    const flightActivation = activate([controller], game, flyingSpellbomb.id, 0,
      { targetCardId: creature.id })
    expect(flightActivation.ok, flightActivation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, game.continuousEffects, [controller], game)
      .keywords).toContain('Flying')
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: flyingSpellbomb.id }))
    controller.battlefieldCards = controller.battlefieldCards.filter((card: any) =>
      card.id !== flyingSpellbomb.id && card.id !== creature.id)
    controller.graveyardCards = controller.graveyardCards.filter((card: any) =>
      card.id !== flyingSpellbomb.id)
    controller.battlefieldCards.push(spellbomb)
    controller.mainDeck.push({ id: 'spellbomb-draw', name: 'Drawn', type_line: 'Sorcery' })
    controller.battlefieldCards = []
    controller.graveyardCards.push(spellbomb)
    const leave = [{ type: 'permanent-left-battlefield', cardId: spellbomb.id,
      name: spellbomb.name, typeLine: spellbomb.type_line, seatId: controller.id,
      fromZone: 'battlefield', toZone: 'graveyard' }]
    const triggers = getBattlefieldTriggeredAbilities([controller], leave, game)
    expect(triggers).toHaveLength(1)
    expect(queueTriggeredAbilities([controller], game, leave, triggers)).toBe(1)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'pay' }).ok).toBe(true)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'spellbomb-draw' }))
  })

  it('sacrifices another artifact to draw with Etherium Astrolabe', () => {
    const controller = seat()
    const game = state()
    const astrolabe = artifact('Etherium Astrolabe', 'Flash\n{B}, {T}, Sacrifice an artifact: Draw a card.')
    const sacrificed = artifact('Sacrificed artifact')
    controller.battlefieldCards.push(astrolabe, sacrificed)
    controller.mainDeck.push({ id: 'astrolabe-draw', name: 'Drawn', type_line: 'Sorcery' })
    const activation = activate([controller], game, astrolabe.id, 0,
      { additionalPermanentCostCardIds: [sacrificed.id] })
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: sacrificed.id }))
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'astrolabe-draw' }))
    expect(controller.battlefieldCards).toContain(astrolabe)
  })

  it('exiles an opponent artifact or creature with Dusk Rose Reliquary', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const reliquary = artifact('Dusk Rose Reliquary')
    const sacrifice: any = { id: 'reliquary-cost', name: 'Cost artifact', type_line: 'Artifact', ownerSeatId: 1 }
    const target: any = { id: 'reliquary-target', name: 'Target artifact', type_line: 'Artifact', ownerSeatId: 2 }
    controller.battlefieldCards.push(sacrifice)
    controller.handCards.push(reliquary)
    opponent.battlefieldCards.push(target)
    const spell = getCardSpellDefinition(reliquary)
    expect(spell?.additionalSacrificeCost).toEqual({ filter: 'artifactOrCreature' })
    const cast = castSpell([controller, opponent], game, 1, reliquary.id, spell,
      {}, [], { additionalSacrificeCardId: sacrifice.id })
    expect(cast.ok, cast.error).toBe(true)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: sacrifice.id }))
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: reliquary.id }))
    const entry = [{ type: 'permanent-entered', cardId: reliquary.id, seatId: 1,
      cardName: reliquary.name, typeLine: reliquary.type_line }]
    const triggers = getBattlefieldTriggeredAbilities([controller, opponent], entry, game)
    expect(triggers).toHaveLength(1)
    expect(queueTriggeredAbilities([controller, opponent], game, entry, triggers)).toBe(1)
    expect(game.pendingKeywordChoice.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(game)!.candidateCards).toContainEqual(expect.objectContaining({ id: target.id }))
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1, { value: target.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContain(target)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({
      id: target.id, exiledWithCardId: reliquary.id,
    }))
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: reliquary.id }))
  })

  it('searches for an Island, Swamp, and Mountain with Gem of Becoming', () => {
    const controller = seat()
    const game = state()
    const gem = artifact('Gem of Becoming')
    controller.battlefieldCards.push(gem)
    controller.mainDeck.push(
      { id: 'gem-mountain', name: 'Mountain', type_line: 'Basic Land — Mountain', ownerSeatId: 1 },
      { id: 'gem-swamp', name: 'Swamp', type_line: 'Basic Land — Swamp', ownerSeatId: 1 },
      { id: 'gem-island', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 1 },
      { id: 'gem-extra', name: 'Wastes', type_line: 'Basic Land — Wastes', ownerSeatId: 1 },
    )
    const gemActivation = activate([controller], game, gem.id)
    expect(gemActivation.ok, gemActivation.error).toBe(true)
    const result = resolveTopOfStack([controller], game)
    expect(result.ok, JSON.stringify(result)).toBe(true)
    for (const landName of ['Island', 'Swamp', 'Mountain']) {
      expect(controller.pendingLandcycling, JSON.stringify({ result, pending: controller.pendingLandcycling }))
        .toBeTruthy()
      const candidate = controller.mainDeck.find((card: any) => card.name === landName)
      expect(candidate).toBeTruthy()
      const search = resolveLandcycling(controller, candidate.id, Math.random, false, game,
        [controller])
      expect(search.ok, JSON.stringify({ error: search.error, pending: controller.pendingLandcycling,
        candidate, library: controller.mainDeck.map((card: any) => card.id) })).toBe(true)
    }
    expect(controller.handCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['gem-island', 'gem-swamp', 'gem-mountain']))
    expect(controller.battlefieldCards).not.toContain(gem)
  })

  it('surveils two and draws with Found Footage', () => {
    const controller = seat()
    const game = state()
    const footage = artifact('Found Footage', '{2}, Sacrifice this artifact: Surveil 2, then draw a card.')
    controller.battlefieldCards.push(footage)
    controller.mainDeck.push(
      { id: 'footage-draw', name: 'Drawn', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'footage-bottom', name: 'Surveilled card', type_line: 'Creature — Bear', ownerSeatId: 1 },
    )
    expect(activate([controller], game, footage.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(resolveInspection(controller, ['graveyard', 'top'], [0, 1]).ok).toBe(true)
    delete game.pendingInspectionSeatId
    delete game.pendingInspectionStackObjectId
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: 'footage-bottom' }))
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'footage-draw' }))
    expect(controller.battlefieldCards).not.toContain(footage)
  })

  it('sacrifices Dragonspark Reactor to damage a player and optional creature for its charge count', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const reactor: any = { ...artifact('Dragonspark Reactor'), chargeCounters: 2 }
    const entrant: any = { ...artifact('Entered artifact'), id: 'reactor-trigger-entrant' }
    const creature: any = { ...artifact('Target creature'), type_line: 'Creature — Bear',
      power: '2', toughness: '2', ownerSeatId: 2 }
    controller.battlefieldCards.push(reactor, entrant)
    opponent.battlefieldCards.push(creature)
    const entry = [{ type: 'permanent-entered', cardId: entrant.id, seatId: controller.id,
      cardName: entrant.name, typeLine: entrant.type_line }]
    expect(queueTriggeredAbilities([controller, opponent], game, entry,
      getBattlefieldTriggeredAbilities([controller, opponent], entry, game))).toBe(1)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(reactor.chargeCounters).toBe(3)
    expect(activate([controller, opponent], game, reactor.id, 0,
      { targetSeatId: 2, secondTargetCardId: creature.id }).ok).toBe(true)
    const resolution = resolveTopOfStack([controller, opponent], game)
    expect(resolution.ok, JSON.stringify({ resolution, controller, opponent })).toBe(true)
    expect(resolution.events, JSON.stringify({ resolution, creature })).toContainEqual(
      expect.objectContaining({ type: 'damage-dealt', targetCardId: creature.id, amount: 3 }))
    expect(opponent.lifeTotal).toBe(27)
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })

  it("sacrifices Diviner's Lockbox and draws three when the named card matches the top card", () => {
    const controller = seat()
    const game = state()
    const lockbox = artifact("Diviner's Lockbox")
    controller.battlefieldCards.push(lockbox)
    controller.mainDeck.push(
      { id: 'bottom', name: 'Bottom card', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'next', name: 'Next card', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'last', name: 'Last card', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'match', name: 'Named card', type_line: 'Sorcery', ownerSeatId: 1 },
    )
    expect(activate([controller], game, lockbox.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseName' } })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'Named card' }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards.map((card: any) => card.id)).toEqual(['match', 'last', 'next'])
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: lockbox.id }))
  })

  it('mills four and offers a milled creature card with Eerie Gravestone', () => {
    const controller = seat()
    const game = state()
    const gravestone = artifact('Eerie Gravestone')
    controller.battlefieldCards.push(gravestone)
    controller.mainDeck.push(
      { id: 'creature', name: 'Milled creature', type_line: 'Creature — Bear', ownerSeatId: 1 },
      { id: 'instant', name: 'Milled instant', type_line: 'Instant', ownerSeatId: 1 },
      { id: 'land', name: 'Milled land', type_line: 'Land', ownerSeatId: 1 },
      { id: 'artifact', name: 'Milled artifact', type_line: 'Artifact', ownerSeatId: 1 },
    )
    expect(activate([controller], game, gravestone.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(game.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(game.pendingKeywordChoice.decision.options).toContainEqual(
      expect.objectContaining({ value: 'creature' }))
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'creature' }).ok).toBe(true)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'creature' }))
    expect(controller.graveyardCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['instant', 'land', 'artifact']))
    expect(controller.graveyardCount).toBe(controller.graveyardCards.length)
    expect(controller.handCount).toBe(1)
  })

  it('returns linked creature cards with Spirit, flying, and 1/1 stats for Ghost Vacuum', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const vacuum = artifact('Ghost Vacuum')
    const creature: any = { id: 'vacuum-creature', name: 'Exiled creature',
      type_line: 'Creature — Zombie', power: '4', toughness: '4', ownerSeatId: 2 }
    controller.battlefieldCards.push(vacuum)
    opponent.graveyardCards.push(creature)
    expect(activate([controller, opponent], game, vacuum.id, 0,
      { graveyardCardId: creature.id }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(0)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({
      id: creature.id, exiledWithCardId: vacuum.id,
    }))
    vacuum.rotation = 0
    expect(activate([controller, opponent], game, vacuum.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    const returned = controller.battlefieldCards.find((card: any) => card.id === creature.id)
    expect(returned).toMatchObject({
      type_line: 'Creature — Zombie Spirit', power: '1', toughness: '1', flyingCounters: 1,
    })
    expect(returned.keywords).toContain('Flying')
  })

  it('handles Eldrazi Monument sacrifice and Forethought Amulet upkeep payment', () => {
    const controller = seat()
    const monumentGame = state()
    const monument = artifact('Eldrazi Monument')
    const creature = { id: 'upkeep-creature', name: 'Upkeep creature',
      type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }
    controller.battlefieldCards.push(monument, creature)
    refreshBattlefieldRuleEffects([controller], monumentGame)
    const monumentCharacteristics = deriveCardCharacteristics(creature,
      monumentGame.continuousEffects, [controller], monumentGame)
    expect(monumentCharacteristics).toMatchObject({ power: 3, toughness: 3 })
    expect(monumentCharacteristics.keywords).toEqual(expect.arrayContaining(['Flying', 'Indestructible']))
    const upkeep = [{ type: 'upkeep-begins', seatId: 1 }]
    queueTriggeredAbilities([controller], monumentGame, upkeep,
      getBattlefieldTriggeredAbilities([controller], upkeep, monumentGame))
    expect(monumentGame.stack).toHaveLength(1)
    // The only creature is sacrificed without a prompt.
    expect(resolveTopOfStack([controller], monumentGame).ok).toBe(true)
    expect(monumentGame.pendingKeywordChoice ?? null).toBeNull()
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))

    controller.battlefieldCards = controller.battlefieldCards.filter((card: any) =>
      card.id !== monument.id)
    const amulet = artifact('Forethought Amulet')
    const amuletGame = state()
    controller.battlefieldCards.push(amulet)
    queueTriggeredAbilities([controller], amuletGame, upkeep,
      getBattlefieldTriggeredAbilities([controller], upkeep, amuletGame))
    expect(amuletGame.stack).toHaveLength(1)
    expect(resolveTopOfStack([controller], amuletGame)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(amuletGame.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([controller], amuletGame, 1, { value: 'pay' }).ok).toBe(true)
    expect(controller.manaCounters.colorless).toBe(37)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: amulet.id }))
  })

  it('caps instant and sorcery damage to the Forethought Amulet controller at two', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    controller.battlefieldCards.push(artifact(
      'Forethought Amulet',
      'At the beginning of your upkeep, sacrifice this artifact unless you pay {3}.\nIf an instant or sorcery source would deal 3 or more damage to you, it deals 2 damage to you instead.',
    ))
    const instantDamage = applyReplacementEffects([controller, opponent], game, {
      type: 'damage', sourceCardId: 'instant-source', sourceCardTypeLine: 'Instant',
      targetSeatId: 1, amount: 5,
    })
    expect(instantDamage.event.amount).toBe(2)
    const nonSpellDamage = applyReplacementEffects([controller, opponent], game, {
      type: 'damage', sourceCardId: 'creature-source', sourceCardTypeLine: 'Creature',
      targetSeatId: 1, amount: 5,
    })
    expect(nonSpellDamage.event.amount).toBe(5)
    const opponentDamage = applyReplacementEffects([controller, opponent], game, {
      type: 'damage', sourceCardId: 'instant-source', sourceCardTypeLine: 'Sorcery',
      targetSeatId: 2, amount: 5,
    })
    expect(opponentDamage.event.amount).toBe(5)
  })

  it('lets you target opponents with hexproof and grants your creatures hexproof and evasion', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const spotlight = artifact('Glaring Spotlight')
    const orb = artifact('Witchbane Orb')
    const protectedCreature: any = { id: 'protected-creature', name: 'Protected creature',
      type_line: 'Creature — Wizard', keywords: ['Hexproof'], ownerSeatId: 2 }
    const ownCreature: any = { id: 'spotlight-creature', name: 'Spotlight creature',
      type_line: 'Creature — Bear', ownerSeatId: 1 }
    controller.battlefieldCards.push(spotlight, ownCreature)
    opponent.battlefieldCards.push(orb, protectedCreature)
    refreshBattlefieldRuleEffects([controller, opponent], game)
    expect(isLegalTarget([controller, opponent], game, { cardId: protectedCreature.id },
      controller.id, spotlight)).toBe(true)
    expect(isLegalTarget([controller, opponent], game, { seatId: opponent.id },
      controller.id, spotlight)).toBe(true)
    const activation = activate([controller, opponent], game, spotlight.id)
    expect(activation.ok, JSON.stringify(activation)).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(ownCreature, game.continuousEffects,
      [controller, opponent], game)
    expect(characteristics.keywords).toContain('Hexproof')
    expect(characteristics.keywords).toContain("Can't be blocked")
    expect(isLegalTarget([controller, opponent], game, { seatId: opponent.id },
      controller.id, spotlight)).toBe(false)
  })

  it("scries two and gives two energy when Glassblower's Puzzleknot enters", () => {
    const controller = seat()
    const game = state()
    const puzzleknot = artifact("Glassblower's Puzzleknot")
    controller.battlefieldCards.push(puzzleknot)
    controller.mainDeck.push(
      { id: 'scry-one', name: 'Scry one', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'scry-two', name: 'Scry two', type_line: 'Sorcery', ownerSeatId: 1 },
    )
    const entry = [{ type: 'permanent-entered', cardId: puzzleknot.id, seatId: 1,
      cardName: puzzleknot.name, typeLine: puzzleknot.type_line }]
    queueTriggeredAbilities([controller], game, entry,
      getBattlefieldTriggeredAbilities([controller], entry, game))
    expect(resolveTopOfStack([controller], game)).toMatchObject({
      ok: true, pendingInspectionChoice: true,
    })
    expect(resolveInspection(controller, ['top', 'top'], [0, 1]).ok).toBe(true)
    delete game.pendingInspectionSeatId
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.energyCounters).toBe(2)
    expect(activate([controller], game, puzzleknot.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({
      ok: true, pendingInspectionChoice: true,
    })
    expect(resolveInspection(controller, ['top', 'top'], [0, 1]).ok).toBe(true)
    delete game.pendingInspectionSeatId
    delete game.pendingInspectionStackObjectId
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.energyCounters).toBe(4)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: puzzleknot.id }))
  })

  it('lets each player mark a nonland permanent and destroys all doom-marked permanents', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const eye = artifact('Eye of Doom')
    const ownPermanent: any = { ...artifact('Own permanent'), type_line: 'Artifact' }
    const opposingPermanent: any = { ...artifact('Opposing permanent'), type_line: 'Enchantment',
      ownerSeatId: 2 }
    controller.battlefieldCards.push(eye, ownPermanent)
    opponent.battlefieldCards.push(opposingPermanent)
    const entry = [{ type: 'permanent-entered', cardId: eye.id, seatId: 1,
      cardName: eye.name, typeLine: eye.type_line }]
    queueTriggeredAbilities([controller, opponent], game, entry,
      getBattlefieldTriggeredAbilities([controller, opponent], entry, game))
    expect(resolveTopOfStack([controller, opponent], game)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects' } })
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1,
      { value: opposingPermanent.id })).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice.chooserSeatId).toBe(2)
    expect(resolvePendingKeywordChoice([controller, opponent], game, 2,
      { value: ownPermanent.id }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(opposingPermanent.doomCounters).toBe(1)
    expect(ownPermanent.doomCounters).toBe(1)
    expect(opposingPermanent.doomCounters).toBe(1)
    expect(ownPermanent.doomCounters).toBe(1)
    expect(activate([controller, opponent], game, eye.id).ok).toBe(true)
    expect(game.stack[0]?.instructions, JSON.stringify(game.stack)).toEqual([
      { type: 'effectProgram', program: [{ op: 'destroy', objects: { all: { counters: { type: 'doom', count: { gt: 0 } } } } }] },
    ])
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(opponent.graveyardCards).toContainEqual(expect.objectContaining({ id: opposingPermanent.id }))
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: ownPermanent.id }))
  })

  it('matches two secret Expert-Level Safe numbers to sacrifice it and return linked cards', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const safe = artifact('Expert-Level Safe')
    controller.battlefieldCards.push(safe)
    controller.mainDeck.push(
      { id: 'safe-first', name: 'First', type_line: 'Sorcery', ownerSeatId: 1 },
      { id: 'safe-second', name: 'Second', type_line: 'Sorcery', ownerSeatId: 1 },
    )
    const entry = [{ type: 'permanent-entered', cardId: safe.id, seatId: 1,
      cardName: safe.name, typeLine: safe.type_line }]
    queueTriggeredAbilities([controller, opponent], game, entry,
      getBattlefieldTriggeredAbilities([controller, opponent], entry, game))
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(controller.exileCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['safe-first', 'safe-second']))
    expect(controller.exileCards.every((card: any) => card.faceDown === true)).toBe(true)
    expect(activate([controller, opponent], game, safe.id, 0,
      { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game)).toMatchObject({ ok: true })
    expect(game.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1, { value: '2' }).ok).toBe(true)
    // The opponent chooses without seeing the controller's number.
    expect(game.pendingKeywordChoice.chooserSeatId).toBe(2)
    expect(JSON.stringify(game.pendingKeywordChoice)).not.toContain('"mine"')
    expect(resolvePendingKeywordChoice([controller, opponent], game, 2, { value: '2' }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(controller.handCards.map((card: any) => card.id)).toEqual(
      expect.arrayContaining(['safe-first', 'safe-second']))
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: safe.id }))
  })

  it('exiles the top card face down when the Expert-Level Safe numbers differ', () => {
    const controller = seat()
    const opponent = seat(2)
    const game = state()
    const safe = artifact('Expert-Level Safe')
    controller.battlefieldCards.push(safe)
    controller.mainDeck.push({ id: 'safe-next', name: 'Next', type_line: 'Sorcery', ownerSeatId: 1 })
    expect(activate([controller, opponent], game, safe.id, 0, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack([controller, opponent], game).ok).toBe(true)
    expect(resolvePendingKeywordChoice([controller, opponent], game, 1, { value: '1' }).ok).toBe(true)
    expect(resolvePendingKeywordChoice([controller, opponent], game, 2, { value: '3' }).ok).toBe(true)
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: safe.id }))
    expect(controller.exileCards).toContainEqual(expect.objectContaining({ id: 'safe-next', faceDown: true,
      exiledWithCardId: safe.id }))
  })

  it('changes each controlled land to the chosen basic land type with Elsewhere Flask', () => {
    const controller = seat()
    const game = state()
    const flask = artifact('Elsewhere Flask')
    const land: any = { id: 'flask-land', name: 'Forest', type_line: 'Land — Forest',
      ownerSeatId: 1, rotation: 0 }
    controller.battlefieldCards.push(flask, land)
    controller.mainDeck.push({ id: 'flask-entry-draw', name: 'Entry draw', type_line: 'Sorcery' })
    const entry = [{ type: 'permanent-entered', cardId: flask.id, seatId: 1,
      cardName: flask.name, typeLine: flask.type_line }]
    expect(queueTriggeredAbilities([controller], game, entry,
      getBattlefieldTriggeredAbilities([controller], entry, game))).toBe(1)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'flask-entry-draw' }))
    expect(activate([controller], game, flask.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], game)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([controller], game, 1, { value: 'Island' }).ok).toBe(true)
    expect(game.stack).toHaveLength(0)
    expect(deriveCardCharacteristics(land, game.continuousEffects, [controller], game).typeLine,
      JSON.stringify({ effects: game.continuousEffects, stack: game.stack,
        battlefield: controller.battlefieldCards })).toContain('Island')
  })
})
