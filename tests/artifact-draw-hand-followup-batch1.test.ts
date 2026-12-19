import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { compiled, isDraw, legacy } from './support/compiled'
import { getCardActivatedAbilityDefinition, getBattlefieldTriggeredAbilities, hasNoMaximumHandSize, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { activateLandAbility, cycleCard, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { performDrawEvent, performStateBasedActions } from '../server/rules-state.mjs'
import { moveResolvedCreatureToBattlefield } from '../server/rules-instructions.mjs'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact draw/hand follow-up batch 1', () => {
  it('implements Possessed Portal draw prevention and end-step choices for every player', () => {
    const portal = { ...artifact('Possessed Portal',
      'If a player would draw a card, that player skips that draw instead.\n'
      + 'At the beginning of each end step, each player sacrifices a permanent of their choice unless they discard a card.'),
    id: 'portal' }
    const controllerPermanent = { id: 'controller-permanent', name: 'Controller Bear',
      type_line: 'Creature — Bear', power: 2, toughness: 2 }
    const opponentPermanent = { id: 'opponent-permanent', name: 'Opponent Elf',
      type_line: 'Creature — Elf', power: 1, toughness: 1 }
    const controllerDiscard = { id: 'controller-discard', name: 'Controller card', type_line: 'Sorcery' }
    const opponentDiscard = { id: 'opponent-discard', name: 'Opponent card', type_line: 'Sorcery' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [{ id: 'top-card' }], handCards: [controllerDiscard], graveyardCards: [],
      exileCards: [], battlefieldCards: [portal, controllerPermanent] }
    const opponent = { id: 2, resumeToken: 'two', lifeTotal: 40,
      mainDeck: [{ id: 'opponent-top' }], handCards: [opponentDiscard], graveyardCards: [],
      exileCards: [], battlefieldCards: [opponentPermanent] }
    const seats = [controller, opponent]
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'endStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    refreshBattlefieldRuleEffects(seats, state)
    expect(state.replacementEffects).toContainEqual(expect.objectContaining({
      sourceCardId: portal.id, eventType: 'draw', operation: { type: 'prevent' },
    }))
    expect(performDrawEvent(seats, state, controller.id, 1).drawnCount).toBe(0)
    expect(controller.mainDeck).toHaveLength(1)
    expect(controller.handCards).toEqual([controllerDiscard])

    const abilities = flatBattlefieldTriggers(seats,
      [{ type: 'turn-end-step-begins', seatId: controller.id }], state)
    expect(abilities).toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state,
      [{ type: 'turn-end-step-begins', seatId: controller.id }], abilities)).toBe(1)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice.chooserSeatId).toBe(controller.id)
    expect(resolvePendingKeywordChoice(seats, state, controller.id,
      { value: controllerDiscard.id }).ok).toBe(true)
    expect(controller.graveyardCards).toContainEqual(controllerDiscard)
    expect(controller.handCount).toBe(0)
    expect(controller.graveyardCount).toBe(1)
    expect(state.pendingKeywordChoice.chooserSeatId).toBe(opponent.id)
    expect(resolvePendingKeywordChoice(seats, state, opponent.id,
      { value: opponentPermanent.id }).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContain(opponentPermanent)
    expect(opponent.graveyardCards).toContainEqual(opponentPermanent)
  })

  it("implements all five Obelisk of Alara modes", () => {
    const abilities = getCardActivatedAbilityDefinition(artifact('Obelisk of Alara',
      '{1}{W}, {T}: You gain 5 life.\n{1}{U}, {T}: Draw a card, then discard a card.\n{1}{B}, {T}: Target creature gets -2/-2 until end of turn.\n{1}{R}, {T}: Obelisk of Alara deals 3 damage to target player or planeswalker.\n{1}{G}, {T}: Target creature gets +4/+4 until end of turn.'))?.activatedAbilities
    expect(abilities).toHaveLength(5)
    expect(abilities?.map((ability) => ability.manaCost)).toEqual([
      { generic: 1, white: 1 }, { generic: 1, blue: 1 }, { generic: 1, black: 1 },
      { generic: 1, red: 1 }, { generic: 1, green: 1 },
    ])
    for (const ability of abilities ?? []) {
      for (const instruction of ability.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
    }
  })

  it("implements Grimoire of the Dead's study counter and mass black Zombie return", () => {
    const grimoire = { ...artifact('Grimoire of the Dead',
      '{1}, {T}, Discard a card: Put a study counter on Grimoire of the Dead.\n'
      + '{T}, Remove three study counters from Grimoire of the Dead and sacrifice it: '
      + "Put all creature cards from all graveyards onto the battlefield under your control. They're black Zombies in addition to their other colors and types."),
    id: 'grimoire', studyCounters: 3 }
    const abilities = getCardActivatedAbilityDefinition(grimoire)?.activatedAbilities
    expect(abilities).toHaveLength(2)
    expect(abilities?.[0]).toMatchObject({ manaCost: { generic: 1 }, tapCost: true,
      discardCostCount: 1, instructions: [legacy({ type: 'addCounter', counterType: 'study', amount: 1 })] })
    expect(isValidRuleInstruction(abilities![1].instructions[0])).toBe(true)
    const handCard = { id: 'discard-for-study', name: 'Discard for Study', type_line: 'Sorcery' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [], handCards: [handCard], graveyardCards: [], exileCards: [],
      battlefieldCards: [grimoire], manaCounters: { white: 0, blue: 0, black: 0,
        red: 0, green: 0, colorless: 1 } }
    const opponent = { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [{ id: 'opponent-creature', name: 'Opponent Bear',
        type_line: 'Creature — Bear', colors: ['G'], power: 2, toughness: 2 }],
      exileCards: [], battlefieldCards: [], manaCounters: {} }
    const controllerCreature = { id: 'controller-creature', name: 'Controller Elf',
      type_line: 'Creature — Elf', colors: ['G'], power: 1, toughness: 1 }
    controller.graveyardCards.push(controllerCreature)
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const studyActivation = activateLandAbility([controller, opponent], state, 1,
      grimoire.id, 0, undefined, undefined, undefined, handCard.id)
    expect(studyActivation.ok, studyActivation.error).toBe(true)
    expect(controller.graveyardCards).toContainEqual(handCard)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(grimoire.studyCounters).toBe(4)
    grimoire.studyCounters = 3
    grimoire.rotation = 0
    const returnActivation = activateLandAbility([controller, opponent], state, 1, grimoire.id, 1)
    expect(returnActivation.ok, returnActivation.error).toBe(true)
    expect(getCounterAmount(grimoire, 'study')).toBe(0)
    expect(controller.battlefieldCards).toHaveLength(0)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    const returned = controller.battlefieldCards.filter((card) => card.id !== grimoire.id)
    expect(returned.map((card) => card.id)).toEqual(expect.arrayContaining(
      ['controller-creature', 'opponent-creature']))
    for (const creature of returned) {
      expect(creature.type_line).toMatch(/Zombie/)
      expect(creature.colors).toContain('B')
    }
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: grimoire.id }))
  })

  it("implements Racers' Scoreboard entry draw, speed advancement, and max-speed discount", () => {
    const scoreboard = { ...artifact("Racers' Scoreboard",
      'Start your engines! (If you have no speed, it starts at 1. It increases once on each of your turns when an opponent loses life. Max speed is 4.)\n'
      + 'When this artifact enters, draw two cards, then discard a card.\n'
      + 'Max speed — Spells you cast cost {1} less to cast.'), id: 'scoreboard',
    keywords: ['Start your engines!'] }
    const definition = getCardRuleDefinition(scoreboard)
    expect(definition?.spellCostReductions).toEqual([{ spellType: 'any', minimumSpeed: 4, generic: 1 }])
    expect(definition?.triggeredAbilities).toContainEqual({ eventType: 'permanent-entered',
      filterCardId: 'sourceCard', instructions: [legacy({ type: 'effectProgram', program: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The player starting their engines is no longer in the game.' }, { op: 'speed', players: 'you', change: 'start' }] })] })
    expect(definition?.triggeredAbilities).toContainEqual({ eventType: 'life-changed',
      filterEventController: 'opponent', requiresControllerTurn: true, requiresEventLifeLoss: true,
      requiresSpeedAdvanceAvailable: true,
      instructions: [legacy({ type: 'effectProgram', program: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The player advancing speed is no longer in the game.' }, { op: 'speed', players: 'you', change: 'advance' }] })] })
    expect(definition?.triggeredAbilities).toContainEqual({ eventType: 'permanent-entered',
      filterCardId: 'sourceCard', instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 2 }), expect.objectContaining({ op: 'discard', count: 1 })]) })] })
    for (const ability of definition?.triggeredAbilities ?? []) {
      for (const instruction of ability.instructions) expect(isValidRuleInstruction(instruction)).toBe(true)
    }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, speed: 0,
      mainDeck: [{ id: 'draw-a' }, { id: 'draw-b' }], handCards: [{ id: 'old-card' }],
      graveyardCards: [], exileCards: [], battlefieldCards: [scoreboard], manaCounters: {} }
    const opponent = { id: 2, resumeToken: 'two', lifeTotal: 40, speed: 0,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} }
    const seats = [controller, opponent]
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [], speedAdvancedSeatIdsThisTurn: [] }
    const entered = { type: 'permanent-entered', cardId: scoreboard.id, seatId: 1 }
    const entryDefinitions = flatBattlefieldTriggers(seats, [entered], state)
    // Start your engines! is an effect program that sets the player's speed.
    expect(entryDefinitions.filter((ability) => JSON.stringify(ability.instructions[0] ?? {})
      .includes('The player starting their engines is no longer in the game.')))
      .toHaveLength(1)
    expect(queueTriggeredAbilities(seats, state, [entered], entryDefinitions)).toBe(2)
    expect(state.stack.map((item) => item.instructions), JSON.stringify(state.stack)).toEqual(
      expect.arrayContaining([[legacy({ type: 'effectProgram', program: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The player starting their engines is no longer in the game.' }, { op: 'speed', players: 'you', change: 'start' }] })],
        [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'discard' })]) })]]))
    const resolvedInstructions: string[] = []
    while (state.stack.length > 0) {
      const instructionType = state.stack.at(-1).instructions[0]?.type
      if (instructionType) resolvedInstructions.push(instructionType)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      if (state.pendingKeywordChoice?.kind === 'effect-decision') {
        const discardChoice = resolvePendingKeywordChoice(seats, state, 1,
          { value: state.pendingKeywordChoice.decision.options[0].value })
        expect(discardChoice.ok, discardChoice.error).toBe(true)
      }
    }
    // Start your engines! resolves as an effect program at the source.
    expect(resolvedInstructions).toContain('effectProgram')
    expect(controller.speed, JSON.stringify({ stack: state.stack, triggers: definition?.triggeredAbilities }))
      .toBe(1)
    expect(controller.handCards.map((card) => card.id)).toEqual(expect.arrayContaining(['draw-a', 'draw-b']))
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: 'old-card' }))

    for (const nextSpeed of [2, 3, 4]) {
      if (nextSpeed > 2) {
        state.turnNumber += 1
        state.speedAdvancedSeatIdsThisTurn = []
      }
      const lifeLoss = { type: 'life-changed', seatId: 2, delta: -1 }
      const lifeLossDefinitions = flatBattlefieldTriggers(seats, [lifeLoss], state)
      expect(queueTriggeredAbilities(seats, state, [lifeLoss], lifeLossDefinitions)).toBe(1)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(controller.speed).toBe(nextSpeed)
      if (nextSpeed < 4) {
        const duplicateLifeLoss = { ...lifeLoss, delta: -2 }
        const duplicateDefinitions = flatBattlefieldTriggers(seats, [duplicateLifeLoss], state)
        expect(queueTriggeredAbilities(seats, state, [duplicateLifeLoss], duplicateDefinitions)).toBe(0)
      }
    }
    const spell = { ...artifact('Test Artifact', ''), id: 'max-speed-spell', ownerSeatId: 1,
      mana_cost: '{1}', cmc: 1 }
    controller.handCards.push(spell)
    expect(castSpell(seats, state, 1, spell.id,
      { speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 1 }, instructions: [] }).ok).toBe(true)
  })

  it("implements Marina Vendrell's Grimoire life triggers, draw-on-cast, and loss protection", () => {
    const grimoire = { ...artifact("Marina Vendrell's Grimoire",
      "When this artifact enters, if you cast it, draw five cards.\n"
      + "You have no maximum hand size and you don't lose the game for having 0 or less life.\n"
      + 'Whenever you gain life, draw that many cards.\n'
      + 'Whenever you lose life, discard that many cards. Then if you have no cards in hand, you lose the game.'),
    id: 'marina-grimoire' }
    const definition = getCardRuleDefinition(grimoire)
    expect(hasNoMaximumHandSize([{
      id: 1, battlefieldCards: [grimoire],
    }], 1)).toBe(true)
    expect(definition?.ignoresLifeTotalLoss).toBe(true)
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', filterCardId: 'sourceCard', requiresEventWasCast: true,
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 5 })],
    }))
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: Array.from({ length: 13 }, (_, index) => ({ id: `draw-${index}` })),
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [grimoire] }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const noncastEntry = { type: 'permanent-entered', cardId: grimoire.id, seatId: 1 }
    expect(queueTriggeredAbilities([controller], state, [noncastEntry],
      flatBattlefieldTriggers([controller], [noncastEntry], state))).toBe(0)
    const castEntry = { ...noncastEntry, wasCast: true }
    expect(queueTriggeredAbilities([controller], state, [castEntry],
      flatBattlefieldTriggers([controller], [castEntry], state))).toBe(1)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.handCards).toHaveLength(5)

    const gain = { type: 'life-changed', seatId: 1, delta: 2 }
    const gainTriggers = flatBattlefieldTriggers([controller], [gain], state)
    expect(queueTriggeredAbilities([controller], state, [gain], gainTriggers)).toBe(1)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.handCards).toHaveLength(7)

    const loss = { type: 'life-changed', seatId: 1, delta: -7 }
    const lossTriggers = flatBattlefieldTriggers([controller], [loss], state)
    expect(queueTriggeredAbilities([controller], state, [loss], lossTriggers)).toBe(1)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    for (let index = 0; index < 7; index += 1) {
      expect(resolvePendingKeywordChoice([controller], state, 1,
        { value: state.pendingKeywordChoice.decision.options[0].value }).ok).toBe(true)
    }
    expect(controller.handCards).toHaveLength(0)
    // The empty-hand loss applies as the trigger resolves.
    expect(controller.isEliminated).toBe(true)
    // The Grimoire's controller doesn't lose for having 0 or less life.
    const survivor: any = { id: 1, resumeToken: 'one', lifeTotal: -1, mainDeck: [], handCards: [], graveyardCards: [],
      exileCards: [], battlefieldCards: [{ ...grimoire, id: 'grimoire-survivor' }] }
    performStateBasedActions([survivor], state)
    expect(survivor.isEliminated).not.toBe(true)
  })

  it("implements Ozolith, the Shattered Spire's counter replacement and activated counter ability", () => {
    const ozolith = { ...artifact('Ozolith, the Shattered Spire',
      'If one or more +1/+1 counters would be put on an artifact or creature you control, '
      + 'that many plus one +1/+1 counters are put on that permanent instead.\n'
      + '{1}{G}, {T}: Put a +1/+1 counter on target creature.\nCycling {2}'),
    id: 'ozolith', keywords: ['Cycling'], keywordCosts: { Cycling: { generic: 2 } } }
    const definition = getCardRuleDefinition(ozolith)
    expect(definition?.replacesPlusOneCounterPlacement).toBe(true)
    expect(getCardActivatedAbilityDefinition(ozolith)?.activatedAbilities).toContainEqual(
      expect.objectContaining({ instructions: [legacy({
        type: 'addCounter', counterType: '+1/+1', amount: 1,
      })] }))
    const artifactTarget = { id: 'artifact-target', name: 'Artifact Target', type_line: 'Artifact',
      plusOneCounters: 0 }
    const creatureTarget = { id: 'creature-target', name: 'Creature Target', type_line: 'Creature — Human',
      plusOneCounters: 0 }
    const opponentTarget = { id: 'opponent-target', name: 'Opponent Target', type_line: 'Creature — Human',
      plusOneCounters: 0 }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [ozolith, artifactTarget, creatureTarget] }
    const opponent = { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [opponentTarget] }
    const stackObject = { id: 'counter-effect', controllerSeatId: 1, sourceCardId: 'source',
      pendingResolutionEvents: [] }
    const state: any = { turnNumber: 1, rulesEnabled: true, activeSeatId: 1, prioritySeatId: 1,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    for (const [target, amount] of [[artifactTarget, 1], [creatureTarget, 3], [opponentTarget, 1]] as const) {
      executeRuleInstruction([controller, opponent], state, stackObject, compiled({
        type: 'addCounter', targetCardId: target.id, counterType: '+1/+1', amount,
      }), [])
    }
    expect(artifactTarget.plusOneCounters).toBe(2)
    expect(creatureTarget.plusOneCounters).toBe(4)
    expect(opponentTarget.plusOneCounters).toBe(1)
    const duplicateOzolith = { ...ozolith, id: 'ozolith-copy' }
    controller.battlefieldCards.push(duplicateOzolith)
    controller.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
    const activation = activateLandAbility([controller, opponent], state, 1, ozolith.id, 0,
      creatureTarget.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(creatureTarget.plusOneCounters).toBe(7)

    const cyclingCard = { ...ozolith, id: 'ozolith-cycle', keywordValues: { Cycling: 2 } }
    const cyclingSeat = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [{ id: 'cycle-draw' }],
      handCards: [cyclingCard], handCount: 1, graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const cyclingState = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(cycleCard([cyclingSeat], cyclingState, 1, cyclingCard.id,
      getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(cyclingSeat.graveyardCards).toContainEqual(expect.objectContaining({ id: cyclingCard.id }))

    const enteringCard = { id: 'ozolith-entry-creature', name: 'Entry Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, plusOneCounters: 0, keywords: [],
      mana_cost: '{1}{G}', cmc: 2 }
    const entryStackObject = { id: 'entry-spell', kind: 'spell', controllerSeatId: 1,
      sourceCardId: enteringCard.id, permanentType: 'creature', entryPlusOneCounters: 2,
      cardSnapshot: enteringCard }
    const entry = moveResolvedCreatureToBattlefield([controller], entryStackObject,
      { turnNumber: 2, continuousEffects: [] }, [])
    expect(entry.ok).toBe(true)
    expect(entry.card.plusOneCounters).toBe(4)
    const ordinaryEntryCard = { id: 'ozolith-entry-no-counter', name: 'Ordinary Entry Creature',
      type_line: 'Creature — Human', ownerSeatId: 1, keywords: [], mana_cost: '{1}{G}', cmc: 2 }
    const ordinaryEntry = moveResolvedCreatureToBattlefield([controller], {
      id: 'entry-without-counter', kind: 'spell', controllerSeatId: 1,
      sourceCardId: ordinaryEntryCard.id, permanentType: 'creature', cardSnapshot: ordinaryEntryCard,
    }, { turnNumber: 2, continuousEffects: [] }, [])
    expect(ordinaryEntry.ok).toBe(true)
    expect(ordinaryEntry.card.plusOneCounters ?? 0).toBe(0)
  })

  it("implements Elaborate Firecannon's damage, skip-untap, and upkeep discard-to-untap rules", () => {
    const firecannon = { ...artifact('Elaborate Firecannon',
      "This artifact doesn't untap during your untap step.\n"
      + '{4}, {T}: This artifact deals 2 damage to any target.\n'
      + 'At the beginning of your upkeep, you may discard a card. If you do, untap this artifact.'),
    id: 'firecannon', rotation: 90 }
    expect(getCardRuleDefinition(firecannon)?.triggeredAbilities).toContainEqual({
      eventType: 'upkeep-begins', filterEventController: 'controller',
      instructions: [legacy({ type: 'effectProgram', program: [{ op: 'discard', player: 'you', count: 1, bind: 'discarded', optional: true }, { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'untap', objects: { source: true }, event: true }] }] })],
    })
    expect(isValidRuleInstruction(getCardRuleDefinition(firecannon)!.triggeredAbilities![0].instructions[0]))
      .toBe(true)
    expect(getCardActivatedAbilityDefinition(firecannon)?.activatedAbilities).toContainEqual(
      expect.objectContaining({
        kind: 'ruleSequence',
        manaCost: { generic: 4 },
        tapCost: true,
        instructions: [expect.objectContaining({
          type: 'effectProgram',
          amount: 2,
          program: expect.arrayContaining([expect.objectContaining({ op: 'dealDamage' })]),
        })],
      }))
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [],
      handCards: [{ id: 'discard-me', name: 'Discard Me', type_line: 'Sorcery' }],
      graveyardCards: [], exileCards: [], battlefieldCards: [firecannon], manaCounters: {} }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    // The trigger resolves through the stack, where the effect can ask its question.
    const instruction = { type: 'effectProgram', program: [{ op: 'discard', player: 'you', count: 1, bind: 'discarded', optional: true }, { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'untap', objects: { source: true }, event: true }] }] }
    const trigger = { id: 'upkeep-trigger', kind: 'triggeredAbility', controllerSeatId: 1,
      sourceCardId: firecannon.id, cardSnapshot: firecannon, targets: [], instructions: [instruction] }
    state.stack.push(structuredClone(trigger))
    expect(resolveTopOfStack([controller], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([controller], state, 1, { value: 'discard-me' }).ok).toBe(true)
    expect(firecannon.rotation).toBe(0)
    expect(controller.graveyardCards).toContainEqual(expect.objectContaining({ id: 'discard-me' }))

    firecannon.rotation = 90
    controller.handCards.push({ id: 'keep-me', name: 'Keep Me', type_line: 'Sorcery' })
    state.stack.push({ ...structuredClone(trigger), id: 'declined-trigger' })
    expect(resolveTopOfStack([controller], state).pendingKeywordChoice).toBe(true)
    expect(resolvePendingKeywordChoice([controller], state, 1, { value: 'decline' }).ok).toBe(true)
    expect(firecannon.rotation).toBe(90)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'keep-me' }))
  })

  it("makes Jandor's Ring discard only the card most recently drawn this turn", () => {
    const ring = { ...artifact("Jandor's Ring",
      '{2}, {T}, Discard the last card you drew this turn: Draw a card.'), id: 'jandor-ring' }
    expect(getCardActivatedAbilityDefinition(ring)?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 2 }, tapCost: true, discardLastDrawnCardCost: true,
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    })
    const lastDrawn = { id: 'last-drawn', name: 'Last Drawn', type_line: 'Sorcery' }
    const otherCard = { id: 'other-card', name: 'Other', type_line: 'Sorcery' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [{ id: 'next-draw', name: 'Next Draw' }], handCards: [lastDrawn, otherCard],
      graveyardCards: [], exileCards: [], battlefieldCards: [ring],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    queueTriggeredAbilities([controller], state,
      [{ type: 'card-drawn', seatId: 1, cardId: lastDrawn.id }])
    const invalid = activateLandAbility([controller], state, 1, ring.id, 0,
      undefined, undefined, undefined, otherCard.id)
    expect(invalid.ok).toBe(false)
    const activation = activateLandAbility([controller], state, 1, ring.id, 0,
      undefined, undefined, undefined, lastDrawn.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.graveyardCards).toContainEqual(lastDrawn)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.handCards.map((card) => card.id)).toEqual(expect.arrayContaining(['other-card', 'next-draw']))
  })

  it("lets Null Brooch counter a noncreature spell by discarding its controller's hand", () => {
    const brooch = { ...artifact('Null Brooch',
      '{2}, {T}, Discard your hand: Counter target noncreature spell.'), id: 'null-brooch' }
    expect(getCardActivatedAbilityDefinition(brooch)?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence',
      manaCost: { generic: 2 },
      tapCost: true,
      discardHandCost: true,
      instructions: [expect.objectContaining({
        type: 'effectProgram',
        program: expect.arrayContaining([expect.objectContaining({ op: 'counter' })]),
      })],
    })
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [],
      handCards: [{ id: 'hand-a' }, { id: 'hand-b' }], graveyardCards: [], exileCards: [],
      battlefieldCards: [brooch], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent = { id: 2, resumeToken: 'two', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} }
    const noncreatureSpell = { id: 'instant-spell', kind: 'spell', controllerSeatId: 2,
      ownerSeatId: 2, cardSnapshot: { id: 'instant-spell-card', name: 'Instant Spell', type_line: 'Instant' },
      instructions: [] }
    const creatureSpell = { id: 'creature-spell', kind: 'spell', controllerSeatId: 2,
      ownerSeatId: 2, cardSnapshot: { id: 'creature-spell-card', name: 'Creature Spell', type_line: 'Creature' },
      instructions: [] }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [creatureSpell, noncreatureSpell],
      continuousEffects: [], replacementEffects: [] }
    const invalid = activateLandAbility([controller, opponent], state, 1, brooch.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, creatureSpell.id)
    expect(invalid.ok).toBe(false)
    expect(controller.handCards).toHaveLength(2)
    const activation = activateLandAbility([controller, opponent], state, 1, brooch.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, noncreatureSpell.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.graveyardCards).toHaveLength(2)
    expect(resolveTopOfStack([controller, opponent], state).ok).toBe(true)
    expect(state.stack.some((item) => item.id === noncreatureSpell.id)).toBe(false)
    expect(state.stack.some((item) => item.id === creatureSpell.id)).toBe(true)
  })

  it("copies only Chandra planeswalker loyalty activations with Chandra's Regulator", () => {
    const regulator = artifact("Chandra's Regulator",
      'Whenever you activate a loyalty ability of a Chandra planeswalker, you may pay {1}. '
      + 'If you do, copy that ability. You may choose new targets for the copy.\n'
      + '{1}, {T}, Discard a Mountain card or a red card: Draw a card.')
    expect(getCardActivatedAbilityDefinition(regulator)?.activatedAbilities).toContainEqual(
      expect.objectContaining({ manaCost: expect.objectContaining({ generic: 1 }),
        tapCost: true, discardCostCount: 1, discardCostFilter: 'mountainOrRed',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] }))
    const mountain = { id: 'mountain-card', name: 'Mountain card', type_line: 'Basic Land — Mountain' }
    const costController = { id: 3, resumeToken: 'three', lifeTotal: 40,
      mainDeck: [{ id: 'regulator-draw' }], handCards: [mountain], graveyardCards: [],
      exileCards: [], battlefieldCards: [{ ...regulator, id: 'regulator-cost', rotation: 0 }],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const costState = { turnNumber: 1, activeSeatId: 3, prioritySeatId: 3,
      rulesEnabled: true, step: 'precombatMain', passedPrioritySeatIds: [], stack: [],
      continuousEffects: [], replacementEffects: [] }
    const cost = activateLandAbility([costController], costState, 3, 'regulator-cost', 0,
      undefined, undefined, undefined, mountain.id)
    expect(cost.ok, cost.error).toBe(true)
    expect(costController.graveyardCards).toContainEqual(mountain)
    expect(resolveTopOfStack([costController], costState).ok).toBe(true)
    expect(costController.handCards.map((card) => card.id)).toContain('regulator-draw')
    const chandra = { id: 'chandra', name: 'Chandra, Test Planeswalker',
      type_line: 'Legendary Planeswalker — Chandra' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [regulator, chandra],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const original = { id: 'loyalty-ability', kind: 'activatedAbility', controllerSeatId: 1,
      sourceCardId: chandra.id, label: 'Chandra +1', instructions: [compiled({ type: 'drawCards', seatId: 1, count: 1 })] }
    const loyaltyEvent = { type: 'activated-ability-activated', cardId: chandra.id,
      sourceCardId: chandra.id, seatId: 1, sourceControllerSeatId: 1,
      isManaAbility: false, isLoyaltyAbility: true, stackObjectId: original.id,
      stackObjectSnapshot: structuredClone(original) }
    const nonLoyaltyEvent = { ...loyaltyEvent, isLoyaltyAbility: false, stackObjectId: 'regular-ability' }
    const definitions = flatBattlefieldTriggers([controller], [loyaltyEvent, nonLoyaltyEvent], state)
    expect(definitions).toHaveLength(1)
    expect(queueTriggeredAbilities([controller], state, [loyaltyEvent, nonLoyaltyEvent], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'payCost', mana: { generic: 1 } } })
    expect(resolvePendingKeywordChoice([controller], state, 1, { value: 'pay' }).ok).toBe(true)
    expect(state.stack.some((item) => item.sourceCardId === chandra.id
      && item.id !== original.id && item.instructions?.some((instruction) => isDraw(instruction))))
      .toBe(true)
  })

  it("pays Key to the Side-Door's matching legendary discard cost", () => {
    const door = { ...artifact('Key to the Side-Door',
      '{2}, {T}: Target creature can\'t be blocked this turn.\n'
      + '{1}, {T}, Discard a legendary card with the same name as a legendary permanent you control: Draw two cards.'),
    id: 'side-door' }
    const matchingCard = { id: 'legend-in-hand', name: 'A Legendary', type_line: 'Legendary Creature — Human' }
    const wrongCard = { id: 'wrong-in-hand', name: 'Wrong', type_line: 'Legendary Creature — Elf' }
    const permanent = { id: 'legend-on-board', name: 'A Legendary', type_line: 'Legendary Creature — Human' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [{ id: 'draw-1' }, { id: 'draw-2' }], handCards: [matchingCard, wrongCard],
      graveyardCards: [], exileCards: [], battlefieldCards: [door, permanent],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const invalid = activateLandAbility([controller], state, 1, door.id, 1, undefined, undefined,
      undefined, 'wrong-in-hand')
    expect(invalid.ok).toBe(false)
    const activation = activateLandAbility([controller], state, 1, door.id, 1, undefined, undefined,
      undefined, 'legend-in-hand')
    expect(activation.ok, activation.error).toBe(true)
    expect(controller.graveyardCards).toContainEqual(matchingCard)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.handCards.map((card) => card.id)).toEqual(expect.arrayContaining(
      ['wrong-in-hand', 'draw-1', 'draw-2']))
  })

  it("lets Library of Leng put a card discarded by an effect on top of its controller's library", () => {
    const tome = { ...artifact('Jalum Tome', '{2}, {T}: Draw a card, then discard a card.'), id: 'tome' }
    const leng = { ...artifact('Library of Leng',
      'You have no maximum hand size.\nIf an effect causes you to discard a card, discard it, but you may put it on top of your library instead of into your graveyard.'),
    id: 'leng' }
    expect(getCardRuleDefinition(leng)).toMatchObject({
      noMaximumHandSize: true, mayPutDiscardedCardsOnLibraryTop: true,
    })
    const discarded = { id: 'discarded', name: 'Discarded', type_line: 'Sorcery' }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [{ id: 'drawn', name: 'Drawn', type_line: 'Creature' }], handCards: [discarded],
      graveyardCards: [], exileCards: [], battlefieldCards: [tome, leng],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([controller], state, 1, tome.id).ok).toBe(true)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.options.some((option: { value: string }) =>
      option.value.startsWith('library-top:'))).toBe(true)
    expect(resolvePendingKeywordChoice([controller], state, 1,
      { value: 'library-top:discarded' }).ok).toBe(true)
    expect(controller.mainDeck.at(-1)).toEqual(discarded)
    expect(controller.graveyardCards).toHaveLength(0)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'drawn' }))

    const discardController = { ...controller, mainDeck: [], handCards: [
      { id: 'top-choice', name: 'Top choice' }, { id: 'graveyard-choice', name: 'Graveyard choice' },
    ], graveyardCards: [], battlefieldCards: [leng] }
    const discardEffect = { id: 'discard-effect', sourceCardId: 'source', controllerSeatId: 1,
      cardSnapshot: { name: 'Discard Effect' }, instructions: [], pendingResolutionEvents: [] }
    const discardState = { ...state, stack: [discardEffect], pendingKeywordChoice: null }
    expect(executeRuleInstruction([discardController], discardState, discardEffect,
      { type: 'effectProgram', program: [{ op: 'discardHand', player: 'you' }] }, [])).toBeFalsy()
    expect(discardState.pendingKeywordChoice?.decision?.prompt).toContain('2 left')
    const topChoice = resolvePendingKeywordChoice([discardController], discardState, 1,
      { value: 'library-top:top-choice' })
    expect(topChoice.ok).toBe(true)
    expect(resolvePendingKeywordChoice([discardController], discardState, 1,
      { value: 'graveyard-choice' }).ok).toBe(true)
    expect(discardController.mainDeck.at(-1)).toMatchObject({ id: 'top-choice' })
    expect(discardController.graveyardCards).toContainEqual(expect.objectContaining({ id: 'graveyard-choice' }))
    // The rest of the discard runs as a procedure; its events come with the answer.
    expect(topChoice.events).not.toContainEqual(expect.objectContaining({
      type: 'card-revealed', cardId: 'top-choice',
    }))
    expect(topChoice.events).toContainEqual(expect.objectContaining({
      type: 'card-discarded', cardId: 'top-choice',
    }))

    const randomCard = { id: 'randomly-discarded', name: 'Randomly discarded', type_line: 'Instant' }
    const randomController = { id: 1, resumeToken: 'one', lifeTotal: 40, mainDeck: [],
      handCards: [randomCard], graveyardCards: [], exileCards: [], battlefieldCards: [leng] }
    // The effect resolves through the stack, where it can ask its question.
    const randomEffect = { id: 'random-discard-effect', kind: 'triggeredAbility', sourceCardId: 'source',
      controllerSeatId: 2, cardSnapshot: { name: 'Random Discard Effect' }, targets: [],
      instructions: [{ type: 'effectProgram', program: [{ op: 'discard', player: { seat: 1 }, count: 1, random: true }] }] }
    const randomState = { ...state, stack: [randomEffect], pendingKeywordChoice: null }
    expect(resolveTopOfStack([randomController], randomState).pendingKeywordChoice).toBe(true)
    expect(randomState.pendingKeywordChoice?.decision?.options?.map((option: { value: string }) => option.value))
      .toEqual([randomCard.id, `library-top:${randomCard.id}`])
    const randomResult = resolvePendingKeywordChoice([randomController], randomState, 1, { value: `library-top:${randomCard.id}` })
    expect(randomResult.ok).toBe(true)
    expect(randomController.mainDeck.at(-1)).toEqual(randomCard)
    expect(randomResult.events).toContainEqual(expect.objectContaining({
      type: 'card-discarded', cardId: randomCard.id,
    }))
  })

  it("implements Grafted Skullcap's draw-step and end-step triggers", () => {
    const definition = getCardRuleDefinition(artifact('Grafted Skullcap',
      'At the beginning of your draw step, draw an additional card.\nAt the beginning of your end step, discard your hand.'))
    expect(definition?.triggeredAbilities).toEqual([
      { eventType: 'draw-step-begins', filterEventController: 'controller',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] },
      { eventType: 'end-step-begins', filterEventController: 'controller',
        instructions: [{ type: 'effectProgram', program: [{ op: 'discardHand', player: 'you' }] }] },
    ])
    for (const ability of definition?.triggeredAbilities ?? []) {
      for (const instruction of ability.instructions) expect(isValidRuleInstruction(instruction)).toBe(true)
    }
  })

  it("implements Geth's Grimoire's optional draw trigger", () => {
    const definition = getCardRuleDefinition(artifact("Geth's Grimoire",
      'Whenever an opponent discards a card, you may draw a card.'))
    expect(definition?.triggeredAbilities).toEqual([{
      eventType: 'card-discarded', filterEventController: 'opponent',
      instructions: [legacy({ type: 'effectProgram', program: [{ do: 'may', chooser: 'you', prompt: 'You may draw a card.', yesLabel: 'Draw a card', noLabel: 'Decline', then: [{ op: 'draw', players: 'you', amount: 1 }] }] })],
    }])
    expect(isValidRuleInstruction(definition!.triggeredAbilities![0].instructions[0])).toBe(true)
  })

  it("supports both Skullmead Cauldron life activations and its discard cost", () => {
    const abilities = getCardActivatedAbilityDefinition(artifact('Skullmead Cauldron',
      '{T}: You gain 1 life.\n{T}, Discard a card: You gain 3 life.'))?.activatedAbilities
    expect(abilities).toHaveLength(2)
    expect(abilities?.[0]).toMatchObject({ tapCost: true,
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })] })
    expect(abilities?.[1]).toMatchObject({ tapCost: true, discardCostCount: 1,
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })] })
  })

  it('supports discard-cost damage and regeneration activations', () => {
    const fodder = getCardActivatedAbilityDefinition(artifact('Fodder Tosser',
      '{T}, Discard a card: This artifact deals 2 damage to target player or planeswalker.'))
      ?.activatedAbilities?.[0]
    expect(fodder).toMatchObject({ tapCost: true, discardCostCount: 1,
      targetKind: 'playerOrPlaneswalker', targetController: 'any',
      instructions: [legacy({ type: 'dealDamage', targetMode: 'playerOrPlaneswalker',
        targetSeatId: 'targetSeat', amount: 2 })] })

    const medicine = getCardActivatedAbilityDefinition(artifact('Medicine Bag',
      '{1}, {T}, Discard a card: Regenerate target creature.'))?.activatedAbilities?.[0]
    expect(medicine).toMatchObject({ tapCost: true, discardCostCount: 1,
      targetKind: 'creature', targetController: 'any',
      instructions: [{ type: 'effectProgram', targetCardId: 'targetCard', program: [{ op: 'regenerate', objects: { card: { slot: 'targetCardId' } } }] }] })
  })

  it("implements Anvil of Bogardan's global hand-size and draw-step rules", () => {
    const anvil = artifact('Anvil of Bogardan',
      "Players have no maximum hand size.\nAt the beginning of each player's draw step, that player draws an additional card, then discards a card.")
    const definition = getCardRuleDefinition(anvil)
    expect(definition?.noMaximumHandSizeForAllPlayers).toBe(true)
    expect(definition?.triggeredAbilities).toEqual([{
      eventType: 'draw-step-begins',
      instructions: [expect.objectContaining({ type: 'effectProgram', eventSeatId: 'eventSeat',
        program: expect.arrayContaining([expect.objectContaining({ op: 'draw', players: { seat: { slot: 'eventSeatId' } }, amount: 1 })]) })],
    }])
    expect(isValidRuleInstruction(definition!.triggeredAbilities![0].instructions[0])).toBe(true)
    const opponent = { id: 2, battlefieldCards: [] }
    expect(hasNoMaximumHandSize([opponent, { id: 1, battlefieldCards: [anvil] }], 2)).toBe(true)
  })

  it("implements Key to the City's discard-to-evasion and untap-draw abilities", () => {
    const key = artifact('Key to the City',
      "{T}, Discard a card: Up to one target creature can't be blocked this turn.\n"
      + 'Whenever this artifact becomes untapped, you may pay {2}. If you do, draw a card.')
    expect(getCardActivatedAbilityDefinition(key)?.activatedAbilities?.[0]).toMatchObject({
      tapCost: true, discardCostCount: 1, targetKind: 'creature', optionalTarget: true,
      instructions: [legacy({ type: 'addContinuousEffect', effect: { targetCardId: 'targetCard',
        duration: 'untilEndOfTurn', layer: 'ability',
        operation: { type: 'addKeyword', keyword: "Can't be blocked" } } })],
    })
    expect(getCardRuleDefinition(key)?.triggeredAbilities).toContainEqual({
      eventType: 'permanent-became-untapped', filterCardId: 'sourceCard',
      instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"generic":2},"prompt":"{source}: you may pay {2}.","then":[{"op":"draw","players":"you","amount":1}]}]}],
    })
  })

  it('implements random discard effects and activation costs', () => {
    const renewal = getCardActivatedAbilityDefinition(artifact('Ring of Renewal',
      '{5}, {T}: Discard a card at random, then draw two cards.'))?.activatedAbilities?.[0]
    expect(renewal?.instructions).toEqual([
      { type: 'effectProgram', program: [{ op: 'discard', player: 'you', count: 1, random: true }] },
      compiled({ type: 'drawCards', seatId: 'controller', count: 2 }),
    ])
    for (const instruction of renewal?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)

    expect(getCardActivatedAbilityDefinition(artifact('Coral Helm',
      '{3}, Discard a card at random: Target creature gets +2/+2 until end of turn.'))
      ?.activatedAbilities?.[0]).toMatchObject({ manaCost: { generic: 3 },
        randomDiscardCostCount: 1, targetKind: 'creature', targetController: 'any',
        instructions: [legacy({ type: 'addContinuousEffect', effect: { targetCardId: 'targetCard',
          duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
          operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } } })] })

    expect(getCardActivatedAbilityDefinition(artifact('Draconian Cylix',
      '{2}, {T}, Discard a card at random: Regenerate target creature.'))
      ?.activatedAbilities?.[0]).toMatchObject({ tapCost: true, manaCost: { generic: 2 },
        randomDiscardCostCount: 1, targetKind: 'creature',
        instructions: [{ type: 'effectProgram', targetCardId: 'targetCard', program: [{ op: 'regenerate', objects: { card: { slot: 'targetCardId' } } }] }] })
  })

  it('pays random discard costs and resolves Ring of Renewal', () => {
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40,
      mainDeck: [{ id: 'draw-a', name: 'Draw A', type_line: 'Sorcery' },
        { id: 'draw-b', name: 'Draw B', type_line: 'Sorcery' }],
      handCards: [{ id: 'random-a', name: 'A', type_line: 'Sorcery' },
        { id: 'random-b', name: 'B', type_line: 'Sorcery' }], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact('Ring of Renewal', '{5}, {T}: Discard a card at random, then draw two cards.')],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const activation = activateLandAbility([controller], state, 1, 'Ring of Renewal', 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], state).ok).toBe(true)
    expect(controller.handCards.map((card) => card.id)).toEqual(expect.arrayContaining(['draw-a', 'draw-b']))
    expect(controller.graveyardCards).toHaveLength(1)

    const coral = { ...artifact('Coral Helm',
      '{3}, Discard a card at random: Target creature gets +2/+2 until end of turn.'), id: 'coral' }
    const target = { id: 'target', name: 'Target', type_line: 'Creature — Bear', power: 2, toughness: 2 }
    const costSeat = { ...controller, id: 1, mainDeck: [], handCards: [
      { id: 'cost-a', name: 'Cost A', type_line: 'Sorcery' },
      { id: 'cost-b', name: 'Cost B', type_line: 'Sorcery' }], graveyardCards: [],
      battlefieldCards: [coral, target], manaCounters: { white: 0, blue: 0, black: 0,
        red: 0, green: 0, colorless: 3 } }
    const costState = { ...state, stack: [], continuousEffects: [], replacementEffects: [] }
    const coralActivation = activateLandAbility([costSeat], costState, 1, coral.id, 0, target.id)
    expect(coralActivation.ok, coralActivation.error).toBe(true)
    expect(costSeat.handCards).toHaveLength(1)
    expect(costSeat.graveyardCards).toHaveLength(1)
    expect(resolveTopOfStack([costSeat], costState).ok).toBe(true)
    expect(costState.continuousEffects).toContainEqual(expect.objectContaining({ targetCardId: target.id,
      layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughness', power: 2, toughness: 2 } }))
  })

  it("implements Hazoret's Monument creature discount and discard trigger", () => {
    const monument = artifact("Hazoret's Monument",
      'Red creature spells you cast cost {1} less to cast.\n'
      + 'Whenever you cast a creature spell, you may discard a card. If you do, draw a card.')
    const definition = getCardRuleDefinition(monument)
    expect(definition?.spellCostReductions).toEqual([{ spellType: 'creature', color: 'red', generic: 1 }])
    expect(definition?.triggeredAbilities).toEqual([{
      eventType: 'spell-cast', filterSpellController: 'controller', filterEventSpellCardType: 'Creature',
      instructions: [legacy({ type: 'effectProgram', program: [{ op: 'discard', player: 'you', count: 1, bind: 'discarded', optional: true }, { do: 'if', condition: { bound: 'discarded' }, then: [{ op: 'draw', players: 'you', amount: 1 }] }] })],
    }])
    const creature = { ...artifact('Red Creature', ''), id: 'red-creature', ownerSeatId: 1,
      type_line: 'Creature — Goblin', mana_cost: '{1}{R}', cmc: 2, colors: ['R'] }
    const controller: any = { id: 1, resumeToken: 'one', lifeTotal: 40, handCards: [creature],
      mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [monument],
      manaCounters: { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 1 } }
    const state: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(castSpell([controller], state, 1, creature.id, { speed: 'sorcery',
      permanentType: 'creature', manaCost: { generic: 1, red: 1 }, instructions: [] }).ok).toBe(true)
  })
})
