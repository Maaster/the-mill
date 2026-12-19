import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, isDraw, legacy, entryChoice } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldReplacementEffects, getBattlefieldTriggeredAbilities,
  getCardSpellDefinition,
  getCardRuleDefinition } from '../server/card-rules.mjs'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, performDrawEvent, queueTriggeredAbilities,
  resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures.ts'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact draw and extra-card access slice 1', () => {
  it('compiles Ichor Wellspring draw triggers on entry and when it leaves the battlefield', () => {
    const definition = getCardRuleDefinition(artifact('Ichor Wellspring',
      'When this artifact enters or is put into a graveyard from the battlefield, draw a card.'))
    expect(definition?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', filterCardId: 'sourceCard' }),
      expect.objectContaining({ eventType: 'permanent-left-battlefield', filterCardId: 'sourceCard',
        triggerFromGraveyard: true }),
    ]))
  })

  it('compiles Eye of Vecna\'s enter draw and life loss together', () => {
    const definition = getCardRuleDefinition(artifact('Eye of Vecna',
      'When Eye of Vecna enters, you draw a card and you lose 2 life.'))
    expect(definition?.triggeredAbilities?.find((ability) => ability.eventType === 'permanent-entered')?.instructions).toEqual([
      compiled({ type: 'drawCards', seatId: 'controller', count: 1 }),
      legacy({ type: 'loseLife', seatId: 'controller', amount: 2 }),
    ])
  })

  it('keeps Bident of Thassa\'s optional combat-damage draw as a controller choice', () => {
    const definition = getCardRuleDefinition(artifact('Bident of Thassa',
      'Whenever a creature you control deals combat damage to a player, you may draw a card.'))
    const trigger = definition?.triggeredAbilities?.find((ability) => ability.eventType === 'damage-dealt')
    expect(trigger).toMatchObject({ filterEventController: 'controller', filterPlayerDamage: true,
      filterCombatDamage: true })
    expect(trigger?.instructions?.[0]?.program?.[0]?.from?.values?.map((option: any) => option.value)).toEqual(['draw', 'decline'])
    for (const instruction of trigger?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
  })

  it.each([
    ['Endless Atlas', '{2}, {T}: Draw a card. Activate only if you control three or more lands with the same name.',
      { type: 'controlledSameNameLandCountAtLeast', minimum: 3 }],
    ["Fool's Tome", '{2}, {T}: Draw a card. Activate only if you have no cards in hand.',
      { type: 'emptyHand' }],
  ])('compiles %s activation condition', (name, oracle, condition) => {
    expect(getCardActivatedAbilityDefinition(artifact(name, oracle))?.activatedAbilities?.[0])
      .toMatchObject({ activationCondition: condition,
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] })
  })

  it('resolves Endless Atlas after checking three lands share a name', () => {
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'top', name: 'Top card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact('Endless Atlas',
        '{2}, {T}: Draw a card. Activate only if you control three or more lands with the same name.'),
      ...['Plains', 'Plains', 'Plains'].map((name, index) => ({ id: `land-${index}`, name,
        type_line: 'Basic Land â€” Plains' }))],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, 'Endless Atlas').ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'top' }))
  })

  it.each([
    ['Arcane Encyclopedia', '{3}, {T}: Draw a card.', { colorless: 3 }, 40],
    ['Book of Rass', '{2}, Pay 2 life: Draw a card.', { colorless: 2 }, 38],
  ])('%s resolves its paid draw activation', (name, oracle, payment, lifeAfter) => {
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'drawn', name: 'Drawn card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact(name, oracle)],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, ...payment } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(getCardActivatedAbilityDefinition(player.battlefieldCards[0])?.activatedAbilities?.[0])
      .toMatchObject({ instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] })
    expect(activateLandAbility([player], turn, 1, name).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'drawn' }))
    expect(player.lifeTotal).toBe(lifeAfter)
  })

  it('sacrifices a creature to Carnage Altar before drawing', () => {
    const creature: any = { id: 'creature', name: 'Creature', type_line: 'Creature' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'drawn', name: 'Drawn card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact('Carnage Altar', '{3}, Sacrifice a creature: Draw a card.'), creature],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, 'Carnage Altar', 0,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, [creature.id]).ok).toBe(true)
    expect(player.graveyardCards).toContainEqual(creature)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'drawn' }))
  })

  it('implements Cosmos Elixir end-step life choice and Font of Mythos draw-step extra cards', () => {
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 42, startingLifeTotal: 40,
      mainDeck: [{ id: 'font-two' }, { id: 'font-one' }, { id: 'elixir-draw' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [
        artifact('Cosmos Elixir', 'At the beginning of your end step, draw a card if your life total is greater than your starting life total. Otherwise, you gain 2 life.'),
        artifact('Font of Mythos', "At the beginning of each player's draw step, that player draws two additional cards."),
      ] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'endStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const elixirEvents = [{ type: 'turn-end-step-begins', seatId: player.id }]
    expect(queueTriggeredAbilities([player], turn, elixirEvents,
      flatBattlefieldTriggers([player], elixirEvents, turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards.map((card) => card.id)).toEqual(['elixir-draw'])

    turn.stack = []
    turn.step = 'draw'
    const drawEvents = [{ type: 'draw-step-begins', seatId: player.id }]
    expect(queueTriggeredAbilities([player], turn, drawEvents,
      flatBattlefieldTriggers([player], drawEvents, turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards.map((card) => card.id).sort()).toEqual(['elixir-draw', 'font-one', 'font-two'])
  })

  it('implements Cranial Archive graveyard shuffle and draw', () => {
    const archive = artifact('Cranial Archive', '{2}, Exile this artifact: Target player shuffles their graveyard into their library. Draw a card.')
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'archive-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [archive], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const target = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [{ id: 'archive-grave', name: 'Grave Card' }],
      exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([controller, target], turn, controller.id, archive.id,
      0, undefined, undefined, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, target], turn).ok).toBe(true)
    expect(controller.exileCards).toContainEqual(archive)
    expect(target.graveyardCards).toHaveLength(0)
    expect(target.mainDeck).toContainEqual(expect.objectContaining({ id: 'archive-grave' }))
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'archive-draw' }))
  })

  it('implements Chronicle of Victory chosen-type bonuses and cast draw', () => {
    const chronicle = artifact('Chronicle of Victory',
      'As Chronicle of Victory enters, choose a creature type. Creatures you control of the chosen type get +2/+2 and have first strike and trample. Whenever you cast a spell of the chosen type, draw a card.')
    chronicle.chosenCreatureType = 'Human'
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'chronicle-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [chronicle, { id: 'human', name: 'Human', type_line: 'Creature — Human',
        power: 2, toughness: 2 }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const effects = getCardRuleDefinition(chronicle)?.continuousEffects
    expect(effects).toEqual(expect.arrayContaining([
      expect.objectContaining({ requiredSourceChosenCreatureType: true,
        operation: expect.objectContaining({ power: 2, toughness: 2 }) }),
      expect.objectContaining({ requiredSourceChosenCreatureType: true,
        operation: expect.objectContaining({ keywords: ['First strike', 'Trample'] }) }),
    ]))
    const event = { type: 'spell-cast', seatId: player.id, typeLine: 'Creature — Human' }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'chronicle-draw' }))
  })

  it("implements Vanquisher's Banner chosen-type bonus and cast draw", () => {
    const banner = artifact("Vanquisher's Banner",
      'As this artifact enters, choose a creature type. Creatures you control of the chosen type get +1/+1. Whenever you cast a creature spell of the chosen type, draw a card.')
    banner.mana_cost = '{5}'
    banner.chosenCreatureType = 'Human'
    expect(getCardSpellDefinition(banner)?.instructions).toContainEqual(
      entryChoice('chosenCreatureType'),
    )
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'banner-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [banner, { id: 'human', name: 'Human', type_line: 'Creature — Human',
        power: 2, toughness: 2 }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getBattlefieldContinuousEffects([player])).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceCardId: banner.id, targetSelector: 'creaturesYouControl',
        operation: expect.objectContaining({ power: 1, toughness: 1 }) }),
    ]))
    const event = { type: 'spell-cast', seatId: player.id, typeLine: 'Creature — Human' }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'banner-draw' }))
  })

  it("implements Alhammarret's Archive life gain and draw replacements", () => {
    const archive = artifact("Alhammarret's Archive",
      'If you would gain life, you gain twice that much life instead. If you would draw a card except the first one you draw in each of your draw steps, draw two cards instead.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 20,
      mainDeck: [{ id: 'draw-4' }, { id: 'draw-3' }, { id: 'draw-2' }, { id: 'draw-1' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [archive] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'draw', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: getBattlefieldReplacementEffects([player]) }
    expect(performDrawEvent([player], turn, player.id, 1).drawnCount).toBe(1)
    expect(performDrawEvent([player], turn, player.id, 1).drawnCount).toBe(2)
    const events: any[] = []
    expect(executeRuleInstruction([player], turn, { controllerSeatId: player.id },
      compiled({ type: 'gainLife', seatId: player.id, amount: 3 }), events)).toBeNull()
    expect(player.lifeTotal).toBe(26)
  })

  it("limits Alhammarret's Archive to its controller and doubles draws outside the draw step", () => {
    // The printed text (two lines): one life-gain doubler, controller only.
    const archive = artifact("Alhammarret's Archive",
      'If you would gain life, you gain twice that much life instead.\nIf you would draw a card except the first one you draw in each of your draw steps, draw two cards instead.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 20,
      mainDeck: [{ id: 'draw-3' }, { id: 'draw-2' }, { id: 'draw-1' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [archive] }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 20,
      mainDeck: [{ id: 'opponent-draw-2' }, { id: 'opponent-draw-1' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: getBattlefieldReplacementEffects(seats) }
    expect(executeRuleInstruction(seats, turn, { controllerSeatId: 1 },
      compiled({ type: 'gainLife', seatId: 1, amount: 3 }), [])).toBeNull()
    expect(player.lifeTotal).toBe(26)
    expect(executeRuleInstruction(seats, turn, { controllerSeatId: 2 },
      compiled({ type: 'gainLife', seatId: 2, amount: 3 }), [])).toBeNull()
    expect(opponent.lifeTotal).toBe(23)
    // A draw in the main phase is doubled; an opponent's draw is not.
    expect(performDrawEvent(seats, turn, 1, 1).drawnCount).toBe(2)
    expect(performDrawEvent(seats, turn, 2, 1).drawnCount).toBe(1)
  })

  it("implements Bloodletter Quill's counter-cost draw and blood counter removal", async () => {
    const [profile] = await loadCommanderCardProfiles(['Bloodletter Quill'])
    const quill = { ...profile, id: 'bloodletter-quill', rotation: 0 }
    quill.bloodCounters = 1
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'quill-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [quill], manaCounters: { white: 0, blue: 1, black: 1, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const draw = activateLandAbility([player], turn, player.id, quill.id, 0)
    expect(draw.ok, draw.error).toBe(true)
    expect(quill.bloodCounters).toBe(2)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(38)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'quill-draw' }))
    player.battlefieldCards[0].rotation = 0
    const remove = activateLandAbility([player], turn, player.id, quill.id, 1)
    expect(remove.ok, remove.error).toBe(true)
    expect(quill.bloodCounters).toBe(1)
  })

  it('rejects a Bloodletter Quill counter cost above the counter limit without changing state', async () => {
    const [profile] = await loadCommanderCardProfiles(['Bloodletter Quill'])
    const quill = { ...profile, id: 'bloodletter-quill', rotation: 0 }
    quill.bloodCounters = 999
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'quill-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [quill], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const originalPlayer = structuredClone(player)
    const originalTurn = structuredClone(turn)

    const activation = activateLandAbility([player], turn, player.id, quill.id, 0)

    expect(activation.ok).toBe(false)
    expect(player).toEqual(originalPlayer)
    expect(turn).toEqual(originalTurn)
  })

  it('allows Bloodletter Quill to add its last counter up to the supported limit', async () => {
    const [profile] = await loadCommanderCardProfiles(['Bloodletter Quill'])
    const quill = { ...profile, id: 'bloodletter-quill', rotation: 0 }
    quill.bloodCounters = 998
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'quill-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [quill], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }

    const activation = activateLandAbility([player], turn, player.id, quill.id, 0)

    expect(activation.ok, activation.error).toBe(true)
    expect(quill.bloodCounters).toBe(999)
  })

  it("implements Angelheart Vial's optional damage counters and four-counter draw", () => {
    const vial = artifact('Angelheart Vial',
      'Whenever you\'re dealt damage, you may put that many charge counters on this artifact.\n{2}, {T}, Remove four charge counters from this artifact: You gain 2 life and draw a card.')
    vial.chargeCounters = 4
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'vial-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [vial], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const abilityIndex = getCardActivatedAbilityDefinition(vial)?.activatedAbilities?.findIndex(
      (ability) => ability.removeCounterCost?.amount === 4) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility([player], turn, player.id, vial.id, abilityIndex)
    expect(activation.ok, activation.error).toBe(true)
    expect(vial.chargeCounters ?? 0).toBe(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(42)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'vial-draw' }))

    const event = { type: 'damage-dealt', seatId: 2, targetSeatId: player.id,
      sourceCardId: 'opponent-source', amount: 3 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player], turn, player.id, { value: 'yes' }).ok).toBe(true)
    expect(vial.chargeCounters).toBe(3)
  })

  it('implements Aether Syphon max-speed mills for each controller draw', () => {
    const syphon = artifact('Aether Syphon',
      'Start your engines! (If you have no speed, it starts at 1. It increases once on each of your turns when an opponent loses life. Max speed is 4.)\n{2}, {T}: Draw a card.\nMax speed â€” Whenever you draw a card, each opponent mills two cards.')
    const player: any = { id: 1, resumeToken: 'seat-1', speed: 4, lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [syphon] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [{ id: 'stay' }, { id: 'mill-1' }, { id: 'mill-2' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'card-drawn', seatId: player.id, cardId: 'drawn-card' }
    expect(queueTriggeredAbilities([player, opponent], turn, [event],
      flatBattlefieldTriggers([player, opponent], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(opponent.graveyardCards.map((card) => card.id).sort()).toEqual(['mill-1', 'mill-2'])
    expect(opponent.mainDeck.map((card) => card.id)).toEqual(['stay'])
  })

  it('implements Diary of Dreams spell pages and counter-based activation discount', () => {
    const diary = artifact('Diary of Dreams',
      'Whenever you cast an instant or sorcery spell, put a page counter on this artifact.\n{5}, {T}: Draw a card. This ability costs {1} less to activate for each page counter on this artifact.')
    diary.pageCounters = 0
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'diary-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [diary], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'spell-cast', seatId: player.id, typeLine: 'Instant' }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(diary.pageCounters).toBe(1)
    const activation = activateLandAbility([player], turn, player.id, diary.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'diary-draw' }))
  })

  it("implements Bident of Thassa's opponent attack activation", () => {
    const bident = artifact('Bident of Thassa',
      'Whenever a creature you control deals combat damage to a player, you may draw a card.\n{1}{U}, {T}: Creatures your opponents control attack this turn if able.')
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [bident],
      manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 } }
    const opponentCreature: any = { id: 'must-attack', name: 'Opponent Creature', type_line: 'Creature â€” Human',
      power: 2, toughness: 2, enteredTurnNumber: 0 }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [opponentCreature] }
    const turn: any = { turnNumber: 1, activeSeatId: opponent.id, prioritySeatId: controller.id,
      rulesEnabled: true, step: 'beginningOfCombat', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const abilityIndex = getCardActivatedAbilityDefinition(bident)?.activatedAbilities?.findIndex(
      // The ability's program makes opponents' creatures attack this turn.
      (ability) => JSON.stringify(ability.instructions ?? []).includes('"mark":"mustAttackThisTurn"')) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    const activation = activateLandAbility([controller, opponent], turn, controller.id, bident.id, abilityIndex)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], turn).ok).toBe(true)
    expect(opponentCreature.mustAttackThisTurnTurnNumber).toBe(turn.turnNumber)
    turn.step = 'declareAttackers'
    const skippedAttack = advanceCombatStep([controller, opponent], turn)
    expect(skippedAttack.ok).toBe(false)
    expect(skippedAttack.error).toContain('must attack')
  })

  it("implements Eye of Vecna's optional upkeep payment with draw and life loss", () => {
    const eye = artifact('Eye of Vecna',
      'When Eye of Vecna enters, you draw a card and you lose 2 life.\nAt the beginning of your upkeep, you may pay {2}. If you do, you draw a card and you lose 2 life.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'eye-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [eye], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'upkeep-begins', seatId: player.id }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player], turn, player.id, { value: 'pay' }).ok).toBe(true)
    expect(player.lifeTotal).toBe(38)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'eye-draw' }))
  })

  it('implements Farsight Mask optional draws from opponent damage while untapped', () => {
    const mask = artifact('Farsight Mask',
      'Whenever a source an opponent controls deals damage to you, if this artifact is untapped, you may draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'mask-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [mask] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [{ id: 'damage-source', name: 'Opponent Source', type_line: 'Creature' }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'damage-dealt', seatId: opponent.id, targetSeatId: player.id,
      sourceCardId: 'damage-source', sourceControllerSeatId: opponent.id, amount: 1 }
    expect(queueTriggeredAbilities([player, opponent], turn, [event],
      flatBattlefieldTriggers([player, opponent], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(turn.pendingKeywordChoice.decision.type).toBe('yesNo')
    // The effect engine continues resolution as soon as the choice is made.
    const drawChoice = resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'yes' })
    expect(drawChoice.ok, drawChoice.error).toBe(true)
    expect(turn.stack).toEqual([])
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'mask-draw' }))
    mask.rotation = 90
    expect(queueTriggeredAbilities([player, opponent], turn, [event],
      flatBattlefieldTriggers([player, opponent], [event], turn))).toBe(0)
  })

  it('tracks Aetherflux Conduit energy spent on casts and resolves its fifty-energy draw', () => {
    const conduit = artifact('Aetherflux Conduit', 'Whenever you cast a spell, you get an amount of {E} equal to the amount of mana spent to cast that spell. {T}, Pay fifty {E}: Draw seven cards. You may cast any number of spells from your hand without paying their mana costs.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, energyCounters: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      mainDeck: Array.from({ length: 8 }, (_, index) => ({ id: `conduit-draw-${index}` })),
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [conduit] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const cast = { type: 'spell-cast', seatId: player.id, cardId: 'spell', manaSpent: 3 }
    expect(queueTriggeredAbilities([player], turn, [cast],
      flatBattlefieldTriggers([player], [cast], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.energyCounters).toBe(3)
    player.energyCounters = 50
    const ability = getCardActivatedAbilityDefinition(conduit)?.activatedAbilities?.[0]
    expect(ability?.energyCost).toBe(50)
    expect(activateLandAbility([player], turn, player.id, conduit.id, 0).ok).toBe(true)
    expect(player.energyCounters).toBe(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(7)
  })

  it('allows Aetherflux Conduit to cast multiple drawn spells from hand without paying mana', () => {
    const conduit = artifact('Aetherflux Conduit', 'Whenever you cast a spell, you get an amount of {E} equal to the amount of mana spent to cast that spell. {T}, Pay fifty {E}: Draw seven cards. You may cast any number of spells from your hand without paying their mana costs.')
    const spell = { id: 'free-sorcery', name: 'Free Sorcery', type_line: 'Sorcery', mana_cost: '{3}{R}', cmc: 4,
      colors: ['R'], keywords: [], keywordValues: {}, keywordCosts: {}, produced_mana: [],
      oracle_text: 'Draw a card.', card_faces: [], tokens: [] }
    const secondSpell = { ...spell, id: 'second-free-sorcery', name: 'Second Free Sorcery', mana_cost: '{2}{U}',
      cmc: 3, colors: ['U'] }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, energyCounters: 50,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      mainDeck: [{ id: 'filler-0' }, spell, secondSpell,
        ...Array.from({ length: 5 }, (_, i) => ({ id: `filler-${i + 1}` }))],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [conduit] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, player.id, conduit.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).pendingKeywordChoice).toBe(true)
    expect(turn.pendingKeywordChoice.decision.type).toBe('castOffer')
    expect(turn.pendingKeywordChoice.chooserSeatId).toBe(player.id)
    expect(turn.pendingKeywordChoice.decision.options.map((option) => option.id)).toContain(spell.id)
    expect(turn.pendingKeywordChoice.decision.options.map((option) => option.id)).toContain(secondSpell.id)
    const cast = castSpell([player], turn, player.id, spell.id, getCardSpellDefinition(spell), {}, [],
      { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    // The Conduit's ability goes on resolving and offers the remaining spell.
    expect(turn.pendingKeywordChoice.decision.type).toBe('castOffer')
    expect(turn.pendingKeywordChoice.decision.options.map((option) => option.id)).toEqual([secondSpell.id])
    const secondCast = castSpell([player], turn, player.id, secondSpell.id,
      getCardSpellDefinition(secondSpell), {}, [], { sourceZone: 'effect' })
    expect(secondCast.ok, secondCast.error).toBe(true)
    expect(turn.pendingKeywordChoice).toBeNull()
    expect(player.manaCounters.red).toBe(0)
    expect(player.manaCounters.colorless).toBe(0)
    expect(turn.stack.filter((item) => item.kind === 'spell')).toHaveLength(2)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'filler-0' }))
  })

  it('requires Bargaining Table X to match the targeted opponent hand size', () => {
    const table = artifact('Bargaining Table', "{X}, {T}: Draw a card. X is the number of cards in an opponent's hand.")
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
      mainDeck: [{ id: 'table-draw' }], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [table] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      handCards: [{ id: 'opponent-1' }, { id: 'opponent-2' }], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, player.id, table.id, 0,
      undefined, 1, opponent.id).ok).toBe(false)
    expect(activateLandAbility([player, opponent], turn, player.id, table.id, 0,
      undefined, 2, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'table-draw' }))
  })

  it('grants Blitzball Stadium combat-damage draws for each counter kind and unblockability', () => {
    const stadium = artifact('Blitzball Stadium', 'Go for the Goal! â€” {3}, {T}: Until end of turn, target creature gains "Whenever this creature deals combat damage to a player, draw a card for each kind of counter on it" and it can\'t be blocked this turn.')
    const creature: any = { id: 'countered-creature', name: 'Countered Creature', type_line: 'Creature â€” Human',
      chargeCounters: 1, shieldCounters: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
      mainDeck: [{ id: 'stadium-draw-1' }, { id: 'stadium-draw-2' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [stadium, creature] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [],
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, player.id, stadium.id, 0, creature.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(creature.herdHeirloomCombatDrawCount).toBe(2)
    const event = { type: 'damage-dealt', seatId: player.id, targetSeatId: opponent.id,
      sourceCardId: creature.id, sourceControllerSeatId: player.id, amount: 1, combatDamage: true }
    const triggers = flatBattlefieldTriggers([player, opponent], [event], turn)
      .filter((ability) => ability.instructions?.some((instruction) => isDraw(instruction, 2)))
    expect(triggers.length).toBeGreaterThan(0)
  })

  it('supports up to X creature targets when Blitzball Stadium enters', () => {
    const stadium = artifact('Blitzball Stadium', 'When this artifact enters, support X. (Put a +1/+1 counter on each of up to X target creatures.)')
    stadium.mana_cost = '{X}{U}'
    const creatures = [1, 2, 3].map((number) => ({ id: `support-creature-${number}`,
      name: `Support ${number}`, type_line: 'Creature â€” Human', power: 1, toughness: 1 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [stadium, ...creatures],
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const event = { type: 'permanent-entered', cardId: stadium.id, seatId: player.id, xValue: 2 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(turn.pendingKeywordChoice.decision?.type).toBe('chooseObjects')
    expect(triggerTargetView(turn)!.maxTargets).toBe(2)
    expect(resolvePendingKeywordChoice([player], turn, player.id,
      { cardIds: creatures.slice(0, 2).map((creature) => creature.id) }).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(creatures.map((creature) => getCounterAmount(creature, 'plusOne'))).toEqual([1, 1, 0])
  })

  it('exiles the controller hand on opponent upkeep and returns owned cards before drawing', () => {
    const cloister = artifact('Bottled Cloister', "At the beginning of each opponent's upkeep, exile all cards from your hand face down. At the beginning of your upkeep, return all cards you own exiled with this artifact to your hand, then draw a card.")
    const kept = [{ id: 'cloister-card-1', name: 'One' }, { id: 'cloister-card-2', name: 'Two' }]
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: kept,
      mainDeck: [{ id: 'cloister-draw' }], graveyardCards: [], exileCards: [], battlefieldCards: [cloister] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [],
      mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const opponentUpkeep = { type: 'upkeep-begins', seatId: opponent.id }
    expect(queueTriggeredAbilities([player, opponent], turn, [opponentUpkeep],
      flatBattlefieldTriggers([player, opponent], [opponentUpkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(0)
    expect(player.exileCards).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'cloister-card-1', faceDown: true, exiledWithCardId: cloister.id }),
      expect.objectContaining({ id: 'cloister-card-2', faceDown: true, exiledWithCardId: cloister.id }),
    ]))
    expect(player.handCount).toBe(player.handCards.length)
    expect(player.exileCount).toBe(player.exileCards.length)
    const ownUpkeep = { type: 'upkeep-begins', seatId: player.id }
    turn.activeSeatId = player.id
    expect(queueTriggeredAbilities([player, opponent], turn, [ownUpkeep],
      flatBattlefieldTriggers([player, opponent], [ownUpkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards.map((card) => card.id)).toEqual(['cloister-card-1', 'cloister-card-2', 'cloister-draw'])
    expect(player.exileCards).toHaveLength(0)
    expect(player.handCount).toBe(3)
    expect(player.exileCount).toBe(0)
  })

  it('uses canonical movement when returning a randomly selected linked exiled card', () => {
    const source = artifact('Linked Exile Source', '')
    const linked = { id: 'random-linked-card', name: 'Linked Card',
      ownerSeatId: 1, faceDown: true, exiledWithCardId: source.id }
    const owner = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      handCards: [], handCount: 0, graveyardCards: [], exileCards: [linked], exileCount: 1,
      battlefieldCards: [] }
    const controller = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [source] }
    const seats = [owner, controller]
    const turn: any = { turnNumber: 1, activeSeatId: controller.id, prioritySeatId: controller.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const events: Array<Record<string, unknown>> = []

    expect(executeRuleInstruction(seats, turn,
      { sourceCardId: source.id, controllerSeatId: controller.id },
      // The program its producer writes (the source is the stack object's).
      { type: 'effectProgram', program: [
        { do: 'require', condition: { objects: { source: true }, match: {} },
          error: 'The source artifact is no longer on the battlefield.' },
        { op: 'mark', mark: 'randomLinkedExileToHand', objects: { source: true } },
      ] }, events)).toBeNull()
    expect(owner.exileCards).toHaveLength(0)
    expect(owner.exileCount).toBe(0)
    expect(owner.handCards).toEqual([expect.objectContaining({ id: linked.id })])
    expect(owner.handCards[0]).not.toHaveProperty('faceDown')
    expect(owner.handCards[0]).not.toHaveProperty('exiledWithCardId')
    expect(owner.handCount).toBe(1)
    expect(events).toEqual([{
      type: 'card-moved',
      seatId: owner.id,
      cardId: linked.id,
      cardName: linked.name,
      fromZone: 'exile',
      toZone: 'hand',
      sourceCardId: source.id,
    }])
  })

  it('lets the spell caster pay Horn of Plenty and draws at the next end step', () => {
    const horn = artifact('Horn of Plenty', 'Whenever a player casts a spell, they may pay {1}. If the player does, they draw a card at the beginning of the next end step.')
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [horn],
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const caster = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [], handCards: [],
      mainDeck: [{ id: 'horn-delayed-draw' }], graveyardCards: [], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const seats = [controller, caster]
    const turn: any = { turnNumber: 1, activeSeatId: controller.id, prioritySeatId: controller.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const cast = { type: 'spell-cast', seatId: caster.id, cardId: 'opponent-spell', manaSpent: 1 }
    expect(queueTriggeredAbilities(seats, turn, [cast],
      flatBattlefieldTriggers(seats, [cast], turn))).toBe(1)
    expect(resolveTopOfStack(seats, turn).pendingKeywordChoice).toBe(true)
    expect(turn.pendingKeywordChoice.chooserSeatId).toBe(caster.id)
    expect(resolvePendingKeywordChoice(seats, turn, caster.id, { value: 'pay' }).ok).toBe(true)
    expect(caster.manaCounters.colorless).toBe(0)
    const endStep = { type: 'end-step-begins', seatId: controller.id }
    expect(queueTriggeredAbilities(seats, turn, [endStep],
      flatBattlefieldTriggers(seats, [endStep], turn))).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(caster.handCards).toContainEqual(expect.objectContaining({ id: 'horn-delayed-draw' }))
  })

  it('implements Hyldaâ€™s Crown tap discount and draws per tapped opposing creature', () => {
    const crown = artifact("Hylda's Crown of Winter", '{1}, {T}: Tap target creature. This ability costs {1} less to activate during your turn. {3}, Sacrifice this artifact: Draw a card for each tapped creature your opponents control.')
    const target = { id: 'target-creature', name: 'Target', type_line: 'Creature â€” Soldier', rotation: 0 }
    const opponentCreatures = [
      { id: 'tapped-one', name: 'Tap One', type_line: 'Creature â€” Soldier', rotation: 90 },
      { id: 'tapped-two', name: 'Tap Two', type_line: 'Creature â€” Soldier', rotation: 90 },
      { id: 'untapped', name: 'Untapped', type_line: 'Creature â€” Soldier', rotation: 0 },
    ]
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 },
      battlefieldCards: [crown, target], handCards: [],
      mainDeck: [{ id: 'crown-draw-1' }, { id: 'crown-draw-2' }], graveyardCards: [], exileCards: [] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: opponentCreatures,
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility(seats, turn, player.id, crown.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(target.rotation).toBe(90)
    expect(activateLandAbility(seats, turn, player.id, crown.id, 1).ok).toBe(true)
    expect(player.graveyardCards).toContainEqual(expect.objectContaining({ id: crown.id }))
    while (turn.stack.length > 0) expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(2)
  })

  it('lets Heirloom Epic creatures pay generic activation mana by tapping', () => {
    const epic = artifact('Heirloom Epic', '{4}, {T}: Draw a card. For each mana in this ability\'s activation cost, you may tap an untapped creature you control rather than pay that mana. Activate only as a sorcery.')
    const creatures = [1, 2].map((number) => ({ id: `epic-creature-${number}`,
      name: `Creature ${number}`, type_line: 'Creature â€” Human', rotation: 0 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 },
      battlefieldCards: [epic, ...creatures], handCards: [], mainDeck: [{ id: 'epic-draw' }],
      graveyardCards: [], exileCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, player.id, epic.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, creatures.map((creature) => creature.id)).ok).toBe(true)
    expect(creatures.map((creature) => creature.rotation)).toEqual([90, 90])
    expect(player.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'epic-draw' }))
  })

  it('implements Hearthhull station, its threshold abilities, and land-sacrifice trigger', () => {
    const ship = artifact('Hearthhull, the Worldseed', "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 8+.)\n2+ | {1}, {T}, Sacrifice a land: Draw two cards. You may play an additional land this turn.\n8+ | Flying, vigilance, haste\nWhenever you sacrifice a land, each opponent loses 2 life.")
    ship.type_line = 'Artifact â€” Spacecraft'
    ship.keywords = ['Station']
    ship.keywordValues = { Station: 8 }
    ship.chargeCounters = 2
    const stationingCreature = { id: 'stationing-creature', name: 'Stationer', type_line: 'Creature â€” Human', power: 6, toughness: 6, rotation: 0 }
    const land = { id: 'sac-land', name: 'Sac Land', type_line: 'Basic Land â€” Forest', rotation: 0 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 },
      battlefieldCards: [ship, stationingCreature, land], handCards: [],
      mainDeck: [{ id: 'hull-draw-1' }, { id: 'hull-draw-2' }], graveyardCards: [], exileCards: [] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [],
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    expect(activateKeywordAbility(seats, turn, player.id, ship.id, 'station', stationingCreature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(ship.chargeCounters).toBe(8)
    const effects = getBattlefieldContinuousEffects(seats)
    expect(effects.some((effect) => effect.sourceCardId === ship.id
      && effect.operation.keywords?.includes('Flying'))).toBe(true)
    const rule = getCardActivatedAbilityDefinition(ship)?.activatedAbilities ?? []
    const drawAbilityIndex = rule.findIndex((ability) => ability.instructions?.some((instruction) =>
      isDraw(instruction, 2)))
    expect(drawAbilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, turn, player.id, ship.id, drawAbilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [land.id]).ok).toBe(true)
    while (turn.stack.length > 0) expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(2)
    expect(turn.additionalLandPlaysThisTurn).toBe(1)
    expect(opponent.lifeTotal).toBe(38)
  })

  it('implements Uthros Research Craft station thresholds, artifact-cast draw, and power scaling', () => {
    const ship = artifact('Uthros Research Craft', "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 12+.)\n3+ | Whenever you cast an artifact spell, draw a card. Put a charge counter on this Spacecraft.\n12+ | Flying\nThis Spacecraft gets +1/+0 for each artifact you control.")
    ship.type_line = 'Artifact — Spacecraft'
    ship.mana_cost = '{2}{U}'
    ship.power = 0
    ship.toughness = 8
    ship.keywords = ['Station']
    ship.keywordValues = { Station: 12 }
    expect(getCardSpellDefinition(ship)).toMatchObject({ permanentType: 'artifact' })
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'uthros-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [ship, { id: 'artifact-friend', name: 'Artifact Friend', type_line: 'Artifact' },
        { id: 'stationer-3', name: 'Stationer 3', type_line: 'Creature — Human', power: 3, toughness: 3 },
        { id: 'stationer-9', name: 'Stationer 9', type_line: 'Creature — Human', power: 9, toughness: 9 }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateKeywordAbility([player], turn, 1, ship.id, 'station', 'stationer-3').ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(ship.chargeCounters).toBe(3)
    expect(deriveCardCharacteristics(ship, getBattlefieldContinuousEffects([player]), [player], turn))
      .toMatchObject({ power: 2, toughness: 8 })
    expect(activateKeywordAbility([player], turn, 1, ship.id, 'station', 'stationer-9').ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(ship.chargeCounters).toBe(12)
    expect(deriveCardCharacteristics(ship, getBattlefieldContinuousEffects([player]), [player], turn)).toMatchObject({
      typeLine: expect.stringMatching(/Artifact Creature — Spacecraft/), keywords: expect.arrayContaining(['Flying']),
      power: 2, toughness: 8,
    })
    const event = { type: 'spell-cast', seatId: 1, typeLine: 'Artifact' }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'uthros-draw' }))
    expect(ship.chargeCounters).toBe(13)
  })

  it('reveals two same-color cards as Illuminated Folio cost without discarding them', () => {
    const folio = artifact('Illuminated Folio', '{1}, {T}, Reveal two cards from your hand that share a color: Draw a card.')
    const revealed = [{ id: 'folio-white-1', name: 'White One', colors: ['W'] },
      { id: 'folio-white-2', name: 'White Two', colors: ['W', 'U'] }]
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 },
      battlefieldCards: [folio], handCards: revealed, mainDeck: [{ id: 'folio-draw' }],
      graveyardCards: [], exileCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const result = activateLandAbility([player], turn, player.id, folio.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, revealed.map((card) => card.id))
    expect(result.ok).toBe(true)
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'cards-revealed',
      cardIds: revealed.map((card) => card.id) }))
    expect(player.handCards).toEqual(revealed)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'folio-draw' }))
  })

  it('exiles one graveyard card per damage prevented by Immortal Coil and draws for its activation', () => {
    const coil = artifact('Immortal Coil', '{T}, Exile two cards from your graveyard: Draw a card. If damage would be dealt to you, prevent that damage. Exile a card from your graveyard for each 1 damage prevented this way. When there are no cards in your graveyard, you lose the game.')
    expect(getCardRuleDefinition(coil)?.replacementEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'damage', operation: { type: 'immortalCoilDamagePrevention' } }),
    ]))
    const graveyard = [1, 2, 3, 4, 5].map((number) => ({ id: `coil-grave-${number}`, name: `Grave ${number}` }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [coil],
      handCards: [], mainDeck: [{ id: 'coil-draw' }], graveyardCards: [...graveyard], exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const source = { id: 'damage-source', name: 'Damage', type_line: 'Sorcery' }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, battlefieldCards: [],
      handCards: [], mainDeck: [], graveyardCards: [], exileCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: getBattlefieldReplacementEffects(seats) }
    const events = []
    expect(executeRuleInstruction(seats, turn, { controllerSeatId: opponent.id, sourceCardId: source.id },
      compiled({ type: 'dealDamage', sourceCardId: source.id, targetSeatId: player.id, amount: 2 }), events)).toBeNull()
    expect(player.lifeTotal).toBe(40)
    expect(player.graveyardCards).toHaveLength(3)
    expect(player.exileCards).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({ type: 'cards-left-graveyard', cardIds: expect.any(Array) }))
    const abilityIndex = getCardActivatedAbilityDefinition(coil)?.activatedAbilities?.findIndex((ability) =>
      ability.graveyardCostCount === 2) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, turn, player.id, coil.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [player.graveyardCards[0].id, player.graveyardCards[1].id]).ok).toBe(true)
    expect(player.graveyardCards).toHaveLength(1)
    expect(player.exileCards).toHaveLength(4)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'coil-draw' }))
    player.graveyardCards = []
    const emptyingEvent = { type: 'cards-left-graveyard', seatId: player.id, cardIds: ['last-card'] }
    expect(queueTriggeredAbilities(seats, turn, [emptyingEvent],
      flatBattlefieldTriggers(seats, [emptyingEvent], turn))).toBe(1)
    expect(turn.stack.at(-1).instructions).toContainEqual(legacy({ type: 'effectProgram', program: [{ do: 'if', condition: { all: [{ playerExists: 'you' }, { compare: { graveyardSize: 'you' }, is: 'eq', to: 0 }] }, then: [{ op: 'endGame', result: 'lose', player: 'you' }] }] }))
    expect(turn.stack.at(-1).controllerSeatId).toBe(player.id)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(player.isEliminated).toBe(true)
  })

  it('adds an Insight Engine charge counter before drawing cards equal to its new total', () => {
    const engine = artifact('Insight Engine', '{2}, {T}: Put a charge counter on this artifact, then draw cards equal to the number of charge counters on it.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [],
      mainDeck: [{ id: 'insight-1' }, { id: 'insight-2' }, { id: 'insight-3' }],
      graveyardCards: [], exileCards: [], battlefieldCards: [engine] }
    engine.counters = { charge: 2 }
    player.manaCounters = { colorless: 2 }
    const turn: any = { turnNumber: 1, activeSeatId: player.id, prioritySeatId: player.id,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([player], turn, player.id, engine.id, 0)
    expect(activation).toMatchObject({ ok: true })
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(getCounterAmount(engine, 'charge')).toBe(3)
    expect(player.handCards).toHaveLength(3)
  })
})
