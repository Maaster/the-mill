import { describe, expect, it } from 'vitest'
import { compiled, legacy } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, deriveCardCharacteristics,
  queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { beginInspection, resolveInspection } from '../server/table/library-actions.mjs'

const artifact = (name: string, oracle_text: string, type_line = 'Artifact'): any => ({ id: name,
  name, type_line, mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact scry, surveil, and top-card selection slice 2', () => {
  it('puts one chosen inspected card into hand and orders the rest on the library bottom', () => {
    const cards = ['bottom-a', 'chosen', 'bottom-b'].map((id) => ({ id, name: id, type_line: 'Instant' }))
    const player: any = { handCards: [], mainDeck: cards, pendingInspection: null, pendingInspectionCount: 0 }
    expect(beginInspection(player, 'chooseToHand', 3)).toMatchObject({ ok: true, mode: 'chooseToHand', count: 3 })
    expect(resolveInspection(player, ['bottom', 'hand', 'bottom'], [2, 1, 0])).toMatchObject({
      ok: true, chosenCardName: 'chosen',
    })
    expect(player.handCards.map((card) => card.id)).toEqual(['chosen'])
    expect(player.mainDeck.map((card) => card.id).sort()).toEqual(['bottom-a', 'bottom-b'])
    expect(player.pendingInspection).toBeNull()
  })

  it("implements Sensei's Divining Top's draw-and-top ability", () => {
    const top = artifact("Sensei's Divining Top", '{1}: Look at the top three cards of your library, then put them back in any order.\n{T}: Draw a card, then put this artifact on top of its owner\'s library.')
    const abilities = getCardActivatedAbilityDefinition(top)?.activatedAbilities ?? []
    expect(abilities).toHaveLength(2)
    expect(abilities[1]?.instructions?.every(isValidRuleInstruction)).toBe(true)
    const drawn = { id: 'top-drawn', name: 'Drawn card', type_line: 'Instant' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [drawn],
      graveyardCards: [], exileCards: [], battlefieldCards: [top],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, top.id, 1).ok).toBe(true)
    expect(turn.stack.at(-1)?.sourceCardId).toBe(top.id)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards.map((card) => card.id)).toContain(drawn.id)
    expect(player.mainDeck.map((card) => card.id)).toContain(top.id)
    expect(player.battlefieldCards).not.toContain(top)
  })

  it("lets Sensei's Divining Top reorder the top three cards", () => {
    const top = artifact("Sensei's Divining Top", '{1}: Look at the top three cards of your library, then put them back in any order.\n{T}: Draw a card, then put this artifact on top of its owner\'s library.')
    const cards = ['a', 'b', 'c'].map((id) => ({ id, name: id, type_line: 'Sorcery' }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: cards,
      graveyardCards: [], exileCards: [], battlefieldCards: [top],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, top.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(player.pendingInspection).toBe('reorder')
    expect(resolveInspection(player, ['top', 'top', 'top'], [0, 1, 2]).ok).toBe(true)
    expect(player.mainDeck.map((card) => card.id)).toEqual(['a', 'b', 'c'])
  })

  it.each([
    ['Planetarium of Wan Shi Tong', '{1}, {T}: Scry 2.'],
    ['Sunset Pyramid', '{2}, {T}: Scry 1.'],
  ])('compiles %s selection activation', (name, oracle) => {
    const ability = getCardActivatedAbilityDefinition(artifact(name, oracle))?.activatedAbilities?.[0]
    expect(ability?.instructions?.[0]).toMatchObject({ clause: oracle.toLowerCase().includes('surveil') ? 'surveil' : 'scry', seatId: 'controller' })
    for (const instruction of ability?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
  })

  it('lets Planetarium trigger after scry and cast the then-top spell for free once this turn', () => {
    const planetarium = artifact('Planetarium of Wan Shi Tong', '{1}, {T}: Scry 2.\nWhenever you scry or surveil, look at the top card of your library. You may cast that card without paying its mana cost. Do this only once each turn.')
    const top = { id: 'planetarium-top', name: 'Free Spell', type_line: 'Instant', mana_cost: '{9}', cmc: 9 }
    const next = { id: 'planetarium-next', name: 'Next Spell', type_line: 'Sorcery', mana_cost: '{1}', cmc: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [next, top],
      graveyardCards: [], exileCards: [], battlefieldCards: [planetarium],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, planetarium.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true, pendingInspectionChoice: true,
    })
    const inspected = resolveInspection(player, ['bottom', 'bottom'], [0, 1])
    expect(inspected.ruleEvents).toEqual([{ type: 'scry-completed', seatId: 1 },
      { type: 'scry-bottomed', seatId: 1, amount: 2 }])
    turn.stack.at(-1).pendingResolutionEvents.push(...inspected.ruleEvents)
    delete turn.pendingInspectionSeatId
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true, queuedTriggerCount: 1,
    })
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(player.planetariumTopCardPermission).toEqual({ cardId: top.id, turnNumber: 1 })
    expect(castSpell([player], turn, 1, top.id, {
      speed: 'instant', manaCost: { generic: 9 }, instructions: [],
    }, {}, [], {
      sourceZone: 'libraryTop',
    }).ok).toBe(true)
    expect(player.manaCounters.colorless).toBe(0)
    expect(player.mainDeck.map((card) => card.id)).toEqual(['planetarium-next'])
    expect(player.planetariumTopCardPermission).toBeUndefined()
  })

  it('Temporal Aperture shuffles, reveals, and grants a top-card play permission through the turn', () => {
    const aperture = artifact('Temporal Aperture', '{5}, {T}: Shuffle your library, then reveal the top card. Until end of turn, for as long as that card remains on top of your library, play with the top card of your library revealed and you may play that card without paying its mana cost. (If it has X in its mana cost, X is 0.)')
    const top = { id: 'aperture-top', name: 'Aperture Spell', type_line: 'Instant', mana_cost: '{9}', cmc: 9 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [top],
      graveyardCards: [], exileCards: [], battlefieldCards: [aperture],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, aperture.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, events: expect.arrayContaining([
      expect.objectContaining({ type: 'card-revealed', cardId: top.id, reason: 'Temporal Aperture' }),
    ]) })
    expect(player.temporalAperturePermission).toEqual({ cardId: top.id, turnNumber: 1 })
    expect(castSpell([player], turn, 1, top.id, {
      speed: 'instant', manaCost: { generic: 9 }, instructions: [],
    }, {}, [], { sourceZone: 'libraryTop' }).ok).toBe(true)
    expect(player.manaCounters.colorless).toBe(0)
    expect(player.temporalAperturePermission).toBeUndefined()
  })

  it.each([
    ['draw', 40, 1],
    ['decline', 37, 0],
  ])('resolves Palantír’s opponent choice to %s', (choice, opponentLife, drawnCount) => {
    const palantir = artifact('Palantír of Orthanc', 'At the beginning of your end step, put an influence counter on Palantír of Orthanc and scry 2. Then target opponent may have you draw a card. If that player doesn\'t, you mill X cards, where X is the number of influence counters on Palantír of Orthanc, and that player loses life equal to the total mana value of those cards.')
    expect(getCardRuleDefinition(palantir)?.triggeredAbilities?.[0]).toMatchObject({
      eventType: 'end-step-begins', targetKind: 'player', targetController: 'opponent',
      instructions: [legacy({ type: 'addCounter', counterType: 'influence', amount: 1 }),
        legacy({ type: 'scry', count: 2 }), expect.objectContaining({ type: 'effectProgram', targetSeatId: 'targetSeat' })],
    })
    const milled = { id: 'palantir-mill', name: 'Three Mana Spell', type_line: 'Sorcery', cmc: 3 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [milled], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [palantir], influenceCounters: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'endStep', passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [{ id: 'palantir-trigger', kind: 'triggeredAbility', controllerSeatId: 1, targetSeatId: 2,
        sourceCardId: palantir.id, cardSnapshot: palantir, instructions: [
          compiled({ type: 'addCounter', targetCardId: palantir.id, counterType: 'influence', amount: 1 }),
          { type: 'effectProgram', program: [{"do":"if","condition":{"all":[{"playerExists":"you"},{"playerExists":{"seat":2}}]},"then":[{"do":"chooseOption","chooser":{"seat":2},"bind":"palantirChoice","prompt":"Palantír’s controller may draw a card. If you decline, they mill cards equal to their influence counters and you lose life equal to their total mana value.","from":{"values":[{"value":"draw","label":"Let them draw a card"},{"value":"decline","label":"Decline"}]}},{"do":"if","condition":{"chosen":"palantirChoice","value":"draw"},"then":[{"op":"draw","players":"you","amount":1}],"else":[{"op":"mark","mark":"influenceMillLifeLoss","player":{"seat":2}}]}]}] },
        ] }] }
    expect(resolveTopOfStack([player, opponent], turn, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice?.chooserSeatId).toBe(opponent.id)
    expect(JSON.stringify(turn.stack.at(-1)?.instructions)).toContain('influenceMillLifeLoss')
    expect(resolvePendingKeywordChoice([player, opponent], turn, opponent.id, { value: choice },
      getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
    expect(palantir.influenceCounters).toBe(1)
    expect(opponent.lifeTotal).toBe(opponentLife)
    expect(player.handCards).toHaveLength(drawnCount)
    expect(player.graveyardCards.map((card) => card.id)).toEqual(choice === 'draw' ? [] : [milled.id])
  })

  it('leaves a land on top of the library for Wand of Denial', () => {
    const wand = artifact('Wand of Denial', "{T}: Look at the top card of target player's library. If it's a nonland card, you may pay 2 life. If you do, put that card into its owner's graveyard.")
    const land = { id: 'wand-land', name: 'Island', type_line: 'Basic Land — Island', ownerSeatId: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [wand],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [land],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, wand.id, 0, undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toBeUndefined()
    expect(opponent.mainDeck.at(-1)).toBe(land)
    expect(opponent.graveyardCards).toHaveLength(0)
  })

  it('lets a targeted opponent choose a card from Thran Tome’s revealed top three', () => {
    const tome = artifact('Thran Tome', '{5}, {T}: Reveal the top three cards of your library. Target opponent chooses one to put into your graveyard, then draw two cards.')
    const library = ['first', 'second', 'third', 'fourth'].map((id) => ({
      id, name: id, type_line: 'Sorcery', mana_cost: '{1}', cmc: 1,
    }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: library,
      graveyardCards: [], exileCards: [], battlefieldCards: [tome],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, tome.id, 0, undefined, undefined, 2).ok).toBe(true)
    const tomeResolution = resolveTopOfStack([player, opponent], turn)
    expect(tomeResolution).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(turn.pendingKeywordChoice?.decision?.options.map((option) => option.value)).toEqual(['fourth', 'third', 'second'])
    expect(resolvePendingKeywordChoice([player, opponent], turn, 2, { value: 'third' })).toMatchObject({ ok: true })
    expect(player.graveyardCards.map((card) => card.id)).toEqual(['third'])
    expect(player.handCards.map((card) => card.id)).toEqual(['fourth', 'second'])
    expect(player.mainDeck.map((card) => card.id)).toEqual(['first'])
  })

  it('uses Vivien’s Arkbow X, discard cost, and creature choice to deploy a qualifying top card', () => {
    const arkbow = artifact("Vivien's Arkbow", '{X}, {T}, Discard a card: Look at the top X cards of your library. You may put a creature card with mana value X or less from among them onto the battlefield. Put the rest on the bottom of your library in a random order.')
    const creature: any = { id: 'arkbow-creature', name: 'Small Creature', type_line: 'Creature — Bear',
      mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', keywords: [] }
    const noncreature = { id: 'arkbow-spell', name: 'Top Spell', type_line: 'Instant', cmc: 1 }
    const left = { id: 'arkbow-left', name: 'Too Large Creature', type_line: 'Creature — Giant', cmc: 4,
      power: '4', toughness: '4', keywords: [] }
    const discard = { id: 'arkbow-discard', name: 'Discarded Card', type_line: 'Instant', cmc: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [left, creature, noncreature],
      handCards: [discard], graveyardCards: [], exileCards: [], battlefieldCards: [arkbow],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const ability = getCardActivatedAbilityDefinition(arkbow)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ manaCostX: true, tapCost: true, discardCostCount: 1 })
    expect(ability?.instructions?.every(isValidRuleInstruction)).toBe(true)
    expect(activateLandAbility([player], turn, 1, arkbow.id, 0, undefined, 3, undefined, discard.id).ok).toBe(true)
    expect(player.graveyardCards).toContain(discard)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.decision?.options.map((option) => option.value)).toContain(creature.id)
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: creature.id }).ok).toBe(true)
    expect(player.battlefieldCards.map((card) => card.id)).toContain(creature.id)
    expect(player.mainDeck.map((card) => card.id).sort()).toEqual(['arkbow-left', 'arkbow-spell'])
  })

  it('has Polygraph Orb put two inspected cards into hand and the rest into the graveyard', () => {
    const orb = artifact('Polygraph Orb', 'When this artifact enters, look at the top four cards of your library. Put two of them into your hand and the rest into your graveyard. You lose 2 life.\n{2}, {T}, Collect evidence 3: Each opponent loses 3 life unless they discard a card or sacrifice a creature.')
    const library = ['one', 'two', 'three', 'four'].map((id) => ({ id, name: id,
      type_line: 'Sorcery', cmc: 1 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: library,
      graveyardCards: [], exileCards: [], battlefieldCards: [orb],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
      stack: [{ id: 'polygraph-entry', kind: 'triggeredAbility', controllerSeatId: 1,
        sourceCardId: orb.id, cardSnapshot: orb,
        instructions: getCardRuleDefinition(orb)?.triggeredAbilities?.[0]?.instructions }] }
    expect(JSON.stringify(turn.stack[0].instructions)).toContain('inspectedCardsToHandRestToGraveyard')
    expect(resolveTopOfStack([player, opponent], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', min: 2, max: 2 })
    const [first, second] = turn.pendingKeywordChoice?.decision?.options.map((option) => option.id)
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1, { values: [first, second] }).ok).toBe(true)
    expect(player.handCards.map((card) => card.id)).toHaveLength(2)
    expect(player.handCount).toBe(player.handCards.length)
    expect(player.graveyardCards.map((card) => card.id)).toHaveLength(2)
    expect(player.graveyardCount).toBe(player.graveyardCards.length)
    expect(player.lifeTotal).toBe(38)
    expect(player.mainDeck).toHaveLength(0)
    expect(player.deckCount).toBe(0)
  })

  it('pays Polygraph Orb’s evidence cost and prompts opponents to discard or sacrifice', () => {
    const orb = artifact('Polygraph Orb', 'When this artifact enters, look at the top four cards of your library. Put two of them into your hand and the rest into your graveyard. You lose 2 life.\n{2}, {T}, Collect evidence 3: Each opponent loses 3 life unless they discard a card or sacrifice a creature.')
    const discarded = { id: 'polygraph-discard', name: 'Discard', type_line: 'Instant' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [
        { id: 'evidence-a', name: 'A', type_line: 'Artifact', cmc: 1 },
        { id: 'evidence-b', name: 'B', type_line: 'Sorcery', cmc: 2 },
      ], exileCards: [], battlefieldCards: [orb],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [discarded], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const emptyOpponent = { id: 3, resumeToken: 'seat-3', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const sacrifice = { id: 'polygraph-sacrifice', name: 'Sacrifice Creature',
      type_line: 'Creature — Rogue', power: '2', toughness: '2' }
    const creatureOpponent: any = { id: 4, resumeToken: 'seat-4', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [sacrifice],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const ability = getCardActivatedAbilityDefinition(orb)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ manaCost: { generic: 2 }, tapCost: true,
      graveyardCostTotalManaValue: 3 })
    expect(activateLandAbility([player, opponent, emptyOpponent, creatureOpponent], turn, 1, orb.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      ['evidence-a', 'evidence-b']).ok).toBe(true)
    expect(player.graveyardCards).toHaveLength(0)
    expect(player.exileCards.map((card) => card.id).sort()).toEqual(['evidence-a', 'evidence-b'])
    // Each opponent has one way to pay (seat 2 its hand card, seat 4 its
    // creature), so it is used without a prompt; seat 3 loses 3 life.
    expect(resolveTopOfStack([player, opponent, emptyOpponent, creatureOpponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice ?? null).toBeNull()
    expect(opponent.handCards).toHaveLength(0)
    expect(opponent.graveyardCards.map((card) => card.id)).toContain(discarded.id)
    expect(creatureOpponent.battlefieldCards).toHaveLength(0)
    expect(creatureOpponent.graveyardCards.map((card) => card.id)).toContain(sacrifice.id)
    expect(emptyOpponent.lifeTotal).toBe(37)
  })

  it('grants this turn’s Escape cost to every creature card in The Grim Captain’s Locker controller’s graveyard', () => {
    const locker = artifact("The Grim Captain's Locker", '{T}: Surveil 1.\n{T}: Until end of turn, each creature card in your graveyard gains "Escape—{3}{B}, Exile four other cards from your graveyard."')
    const creature: any = { id: 'locker-creature', name: 'Escape Creature', type_line: 'Creature — Horror',
      mana_cost: '{4}{G}', cmc: 5, colors: ['G'], power: '4', toughness: '4', keywords: [] }
    const otherCards = ['a', 'b', 'c', 'd'].map((id) => ({ id: `locker-${id}`, name: id,
      type_line: 'Sorcery', cmc: 1 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [creature, ...otherCards], exileCards: [], battlefieldCards: [locker],
      manaCounters: { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const abilities = getCardActivatedAbilityDefinition(locker)?.activatedAbilities ?? []
    expect(abilities).toHaveLength(2)
    expect(abilities[0]?.instructions).toEqual([legacy({ type: 'surveil', seatId: 'controller', count: 1 })])
    expect(abilities[1]?.instructions?.every(isValidRuleInstruction)).toBe(true)
    const surveilCard = { id: 'locker-surveil', name: 'Surveil Card', type_line: 'Sorcery' }
    const surveilPlayer: any = { id: 10, resumeToken: 'seat-10', lifeTotal: 40, mainDeck: [surveilCard],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [structuredClone(locker)],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const surveilTurn = { turnNumber: 1, activeSeatId: 10, prioritySeatId: 10, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([surveilPlayer], surveilTurn, 10, locker.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([surveilPlayer], surveilTurn)).toMatchObject({ ok: true,
      pendingInspectionChoice: true })
    expect(surveilPlayer.pendingInspection).toBe('surveil')
    expect(resolveInspection(surveilPlayer, ['graveyard'], [0]).ok).toBe(true)
    expect(surveilPlayer.graveyardCards.map((card) => card.id)).toContain(surveilCard.id)
    expect(activateLandAbility([player], turn, 1, locker.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(creature).toMatchObject({ grimCaptainEscapePermission: true,
      grimCaptainEscapeGrantedTurnNumber: 1 })
    const definition = getCardSpellDefinition(creature)
    expect(definition).toMatchObject({ escapeCost: { generic: 3, black: 1 }, escapeExileCount: 4,
      grimCaptainEscapeCost: { generic: 3, black: 1 }, grimCaptainEscapeExileCount: 4 })
    expect(castSpell([player], turn, 1, creature.id, definition!, {}, [], {
      sourceZone: 'escape', escapeCostChoice: 'grimCaptain',
      escapeCardIds: otherCards.map((card) => card.id),
    })).toMatchObject({ ok: true, sourceZone: 'escape' })
    expect(player.exileCards.map((card) => card.id).sort()).toEqual(otherCards.map((card) => card.id).sort())
    expect(player.graveyardCards.some((card) => card.id === creature.id)).toBe(false)
  })

  it.each([
    ['Sentinel Totem', 'When this artifact enters, scry 1. (Look at the top card of your library. You may put that card on the bottom.)', 'Artifact'],
    ['Threefold Signal', 'When this artifact enters, scry 3.', 'Artifact'],
    ['Wurmwall Sweeper', 'When this Spacecraft enters, surveil 2.', 'Artifact — Spacecraft'],
  ])('compiles %s entry selection trigger', (name, oracle, typeLine) => {
    const type = oracle.includes('surveil') ? 'surveil' : 'scry'
    const trigger = getCardRuleDefinition(artifact(name, oracle, typeLine))?.triggeredAbilities
      ?.find((ability) => ability.eventType === 'permanent-entered')
    expect(trigger?.instructions).toContainEqual(legacy({
      type, seatId: 'controller', count: type === 'scry' ? Number(oracle.match(/scry (\d+)/i)?.[1]) : 2,
    }))
    for (const instruction of trigger?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
  })

  it('stations Wurmwall Sweeper into a flying artifact creature at four charge counters', () => {
    const sweeper = artifact('Wurmwall Sweeper', "When this Spacecraft enters, surveil 2.\nStation (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 4+.)\n4+ | Flying", 'Artifact — Spacecraft')
    sweeper.keywords = ['Station']
    const stationer = { id: 'wurmwall-stationer', name: 'Stationer', type_line: 'Creature — Pilot',
      power: '4', toughness: '4', rotation: 0 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [sweeper, stationer],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateKeywordAbility([player], turn, 1, sweeper.id, 'station', stationer.id).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(sweeper.chargeCounters).toBe(4)
    const characteristics = deriveCardCharacteristics(sweeper, [], [player], turn)
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.keywords).toContain('Flying')
    expect(stationer.rotation).toBe(90)
  })

  it('turns Weatherlight Compleated into a Phyrexian creature at four phyresis counters', () => {
    const weatherlight = artifact('Weatherlight Compleated', 'Flying\nAs long as Weatherlight Compleated has four or more phyresis counters on it, it\'s a Phyrexian creature in addition to its other types.\nWhenever a creature you control dies, put a phyresis counter on Weatherlight Compleated. Then draw a card if it has seven or more phyresis counters on it. If it doesn\'t, scry 1.', 'Artifact — Vehicle')
    weatherlight.power = '3'
    weatherlight.toughness = '3'
    weatherlight.keywords = ['Flying']
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [weatherlight],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const effects = getBattlefieldContinuousEffects([player])
    expect(deriveCardCharacteristics(weatherlight, effects, [player], turn).typeLine).not.toContain('Creature')
    weatherlight.phyresisCounters = 4
    const creatureCharacteristics = deriveCardCharacteristics(weatherlight,
      getBattlefieldContinuousEffects([player]), [player], turn)
    expect(creatureCharacteristics.typeLine).toContain('Creature')
    expect(creatureCharacteristics.typeLine).toContain('Phyrexian')
    expect(creatureCharacteristics.keywords).toContain('Flying')
  })

  it.each([
    [6, 'draw', 1],
    [3, 'scry', 0],
  ])('Weatherlight Compleated adds a phyresis counter and then %s at %i counters',
    (initialCounters, expected, handCount) => {
      const weatherlight = artifact('Weatherlight Compleated', 'Flying\nAs long as Weatherlight Compleated has four or more phyresis counters on it, it\'s a Phyrexian creature in addition to its other types.\nWhenever a creature you control dies, put a phyresis counter on Weatherlight Compleated. Then draw a card if it has seven or more phyresis counters on it. If it doesn\'t, scry 1.', 'Artifact — Vehicle')
      weatherlight.keywords = ['Flying']
      weatherlight.phyresisCounters = initialCounters
      const libraryCard = { id: `weatherlight-draw-${initialCounters}`, name: 'Draw card', type_line: 'Instant' }
      const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [libraryCard], handCards: [],
        graveyardCards: [], exileCards: [], battlefieldCards: [weatherlight],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
      const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
        step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
      const event = { type: 'creature-died', seatId: 1, cardId: 'weatherlight-dead-creature',
        name: 'Dead Bear', typeLine: 'Creature — Bear', power: 2 }
      const triggers = getBattlefieldTriggeredAbilities([player], [event], turn)
      expect(triggers).toHaveLength(1)
      expect(queueTriggeredAbilities([player], turn, [event], triggers)).toBe(1)
      const resolved = resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities)
      expect(weatherlight.phyresisCounters).toBe(initialCounters + 1)
      expect(player.handCards).toHaveLength(handCount)
      if (expected === 'scry') expect(resolved.error).toBeUndefined()
      if (expected === 'scry') expect(player.pendingInspection).toBe('scry')
    })

  it('compiles The Temporal Anchor upkeep scry clause', () => {
    expect(getCardRuleDefinition(artifact('The Temporal Anchor',
      'At the beginning of your upkeep, scry 2.\nWhenever you choose to put one or more cards on the bottom of your library while scrying, exile that many cards from the bottom of your library.\nDuring your turn, you may play cards exiled with The Temporal Anchor.'))?.triggeredAbilities)
      .toContainEqual(expect.objectContaining({ eventType: 'upkeep-begins',
        filterEventController: 'controller',
        instructions: [legacy({ type: 'scry', seatId: 'controller', count: 2 })] }))
  })

  it('triggers after scry to exile that many cards from the bottom with The Temporal Anchor', () => {
    const anchor = artifact('The Temporal Anchor', 'At the beginning of your upkeep, scry 2.\nWhenever you choose to put one or more cards on the bottom of your library while scrying, exile that many cards from the bottom of your library.\nDuring your turn, you may play cards exiled with The Temporal Anchor.')
    const bottom = { id: 'anchor-bottom', name: 'Bottom card', type_line: 'Instant', mana_cost: '{1}', cmc: 1 }
    const top = { id: 'anchor-top', name: 'Top card', type_line: 'Instant', mana_cost: '{U}', cmc: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [bottom, top], handCards: [], graveyardCards: [],
      exileCards: [], battlefieldCards: [anchor], pendingInspection: 'scry', pendingInspectionCount: 2,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const inspection = resolveInspection(player, ['top', 'bottom'], [0, 1])
    expect(inspection).toMatchObject({ ok: true, ruleEvents: [{ type: 'scry-completed', seatId: 1 },
      { type: 'scry-bottomed', seatId: 1, amount: 1 }] })
    expect(player.mainDeck.map((card) => card.id)).toEqual([bottom.id, top.id])
    expect(queueTriggeredAbilities([player], turn, inspection.ruleEvents,
      getBattlefieldTriggeredAbilities([player], inspection.ruleEvents, turn))).toBe(1)
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(player.mainDeck.map((card) => card.id)).toEqual([top.id])
    expect(player.exileCards).toContain(bottom)
    expect(bottom).toMatchObject({ exiledWithCardId: anchor.id,
      landImpulsePermission: { kind: 'play', free: false, duration: 'game',
        controllerSeatId: 1, allowNormalMana: true } })
    turn.step = 'precombatMain'
    turn.activeSeatId = 2
    turn.prioritySeatId = 1
    player.manaCounters.colorless = 1
    const definition = getCardSpellDefinition(bottom) ?? { manaCost: { generic: 1 }, speed: 'instant', instructions: [] }
    expect(castSpell([player], turn, 1, bottom.id, definition, {}, [], { sourceZone: 'landImpulse' }).ok).toBe(false)
    turn.activeSeatId = 1
    expect(castSpell([player], turn, 1, bottom.id, definition, {}, [], { sourceZone: 'landImpulse' }))
      .toMatchObject({ ok: true, sourceZone: 'landImpulse' })
    expect(player.manaCounters.colorless).toBe(0)
  })

  it.each([
    ['pay', 38, 1],
    ['decline', 40, 0],
  ])('resolves Wand of Denial when its controller chooses to %s', (choice, life, graveyardCount) => {
    const wand = artifact('Wand of Denial', "{T}: Look at the top card of target player's library. If it's a nonland card, you may pay 2 life. If you do, put that card into its owner's graveyard.")
    const revealed = { id: `wand-${choice}`, name: 'Revealed spell', type_line: 'Instant', ownerSeatId: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [wand],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [revealed],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const instructions = getCardActivatedAbilityDefinition(wand)?.activatedAbilities?.[0]?.instructions ?? []
    expect(instructions.every(isValidRuleInstruction)).toBe(true)
    expect(activateLandAbility([player, opponent], turn, 1, wand.id, 0, undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1, { value: choice === 'pay' ? 'yes' : 'no' }).ok).toBe(true)
    expect(player.lifeTotal).toBe(life)
    expect(opponent.graveyardCards).toHaveLength(graveyardCount)
    expect(opponent.mainDeck).toHaveLength(1 - graveyardCount)
  })

  it('exiles Sentinel Totem and each player\'s graveyard when the ability resolves', () => {
    const card = artifact('Sentinel Totem', 'When this artifact enters, scry 1.\n{T}, Exile this artifact: Exile all graveyards.')
    expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities?.[0])
      .toMatchObject({ tapCost: true, exileSource: true,
        instructions: [{ type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'all' }] }] })
    const other = { id: 'Other', name: 'Other', type_line: 'Sorcery' }
    const own = { id: 'Own', name: 'Own', type_line: 'Creature' }
    const players = [
      { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
        graveyardCards: [own], exileCards: [], battlefieldCards: [card],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } },
      { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
        graveyardCards: [other], exileCards: [], battlefieldCards: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } },
    ]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility(players, turn, 1, card.id, 0).ok).toBe(true)
    expect(resolveTopOfStack(players, turn).ok).toBe(true)
    expect(players[0].battlefieldCards).toHaveLength(0)
    expect(players[0].graveyardCards).toHaveLength(0)
    expect(players[1].graveyardCards).toHaveLength(0)
    expect(players[0].exileCards).toContain(own)
    expect(players[1].exileCards).toContain(other)
    for (const player of players as any[]) {
      expect(player.graveyardCount).toBe(player.graveyardCards.length)
      expect(player.exileCount).toBe(player.exileCards.length)
    }
  })

  it("compiles Norn's Wellspring's death selection and oil-for-card abilities", () => {
    const card = artifact("Norn's Wellspring", 'Whenever a creature you control dies, scry 1 and put an oil counter on this artifact.\n{1}, {T}, Remove two oil counters from this artifact: Draw a card.')
    const definition = getCardRuleDefinition(card)
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'creature-died', filterEventController: 'controller',
      instructions: [legacy({ type: 'scry', seatId: 'controller', count: 1 }),
        legacy({ type: 'addCounter', targetCardId: 'sourceCard', counterType: 'oil', amount: 1 })],
    }))
    expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities).toContainEqual(expect.objectContaining({
      manaCost: { generic: 1 }, tapCost: true, removeCounterCost: { counterType: 'oil', amount: 2 },
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    }))
  })

  it('compiles Sunset Pyramid entry counters, counter-cost draw, and scry', () => {
    const card = { ...artifact('Sunset Pyramid', 'This artifact enters with three brick counters on it.\n{2}, {T}, Remove a brick counter from this artifact: Draw a card.\n{2}, {T}: Scry 1.'), mana_cost: '{2}' }
    expect(getCardSpellDefinition(card)?.entryCounters)
      .toContainEqual({ counterType: 'brick', amount: 3 })
    const abilities = getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? []
    expect(abilities).toContainEqual(expect.objectContaining({
      manaCost: { generic: 2 }, tapCost: true,
      removeCounterCost: { counterType: 'brick', amount: 1 },
      instructions: [compiled({ type: 'effectProgram', program: [{ op: 'draw', players: 'you', amount: 1 }] })],
    }))
    expect(abilities).toContainEqual(expect.objectContaining({
      manaCost: { generic: 2 }, tapCost: true,
      instructions: [compiled({ type: 'effectProgram', program: [{ op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 }] })],
    }))
  })

  it('scales Cosmic Cube free-cast selection to the greatest attacking power', () => {
    const cube = artifact('Cosmic Cube', 'Ward {2}\nWhenever you attack, look at the top six cards of your library. You may cast a spell from among them with mana value less than or equal to the greatest power among attacking creatures you control without paying its mana cost. Put the rest on the bottom of your library in a random order.')
    const definition = getCardRuleDefinition(cube)
    const trigger = definition?.triggeredAbilities?.find((ability) => ability.eventType === 'creature-attacks')
    expect(trigger).toMatchObject({ filterEventController: 'controller', filterFirstAttackerDeclared: true,
      instructions: [{ type: 'effectProgram', program: expect.arrayContaining([
        expect.objectContaining({ op: 'bindNumber', bind: 'maxManaValue' }),
        expect.objectContaining({ do: 'offerCast', cardsFrom: 'castable' })]) }] })
    expect(isValidRuleInstruction(trigger!.instructions![0])).toBe(true)
    const attackers = [3, 4].map((power) => ({ id: `cube-attacker-${power}`, name: `Attacker ${power}`,
      type_line: 'Creature — Warrior', power: String(power), toughness: '3', keywords: [] }))
    const cards = [
      { id: 'cube-four', name: 'Four Mana Spell', type_line: 'Instant', cmc: 4, mana_cost: '{3}{U}', oracle_text: 'Draw a card.' },
      { id: 'cube-five', name: 'Five Mana Spell', type_line: 'Instant', cmc: 5, mana_cost: '{4}{U}', oracle_text: 'Draw a card.' },
      ...[1, 2, 3, 4].map((index) => ({ id: `cube-land-${index}`, name: `Land ${index}`,
        type_line: 'Basic Land — Forest', cmc: 0, mana_cost: '', oracle_text: '' })),
    ]
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [...cards].reverse(),
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [cube, ...attackers],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'combat', passedPrioritySeatIds: [], attackers: attackers.map((card) => ({ cardId: card.id,
        defenderSeatId: 2 })), stack: [{ id: 'cube-trigger', kind: 'triggeredAbility',
        controllerSeatId: 1, sourceCardId: cube.id, cardSnapshot: cube,
        instructions: structuredClone(trigger!.instructions) }],
      continuousEffects: [], replacementEffects: [] }
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true })
    // Only the spell within the greatest attacking power (4) is offered.
    expect(turn.pendingKeywordChoice?.decision?.options?.map((option) => option.id)).toEqual(['cube-four'])
    expect(turn.pendingKeywordChoice?.decision?.prompt).toMatch(/mana value 4 or less/)
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'decline' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
  })

  it('lets Doors of Durin put a revealed creature onto the battlefield tapped and attacking', () => {
    const doors = artifact('Doors of Durin', 'Whenever you attack, scry 2, then you may reveal the top card of your library. If a creature card is revealed this way, put it onto the battlefield tapped and attacking. Until your next turn, it gains trample if you control a Dwarf and hexproof if you control an Elf.')
    const creature: any = { id: 'durin-creature', name: 'Elf Scout', type_line: 'Creature — Elf Scout',
      mana_cost: '{2}{G}', cmc: 3, colors: ['G'], power: '2', toughness: '2', keywords: [], oracle_text: '' }
    const dwarf = { id: 'durin-dwarf', name: 'Dwarf', type_line: 'Creature — Dwarf', power: '1', toughness: '1' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [creature], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [doors, dwarf],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'combat', passedPrioritySeatIds: [], attackers: [{ cardId: doors.id, defenderSeatId: 2 }],
      stack: [{ id: 'durin-trigger', kind: 'triggeredAbility', controllerSeatId: 1,
        sourceCardId: doors.id, cardSnapshot: doors, instructions: [{ type: 'effectProgram', program: [{"do":"require","condition":{"playerExists":"you"},"error":"The library is unavailable."},{"do":"chooseObjects","chooser":"you","all":true,"prompt":"The top card of the library.","bind":"top","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1}]}}},{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"]}}},"then":[{"do":"if","condition":{"cardIn":{"cardFrom":"top","zone":"library","where":{"types":["Creature"],"enterableFromLibrary":true}}},"then":[{"do":"chooseOption","chooser":"you","bind":"durinChoice","prompt":"You may put the top creature card onto the battlefield tapped and attacking.","from":{"cards":{"player":"you","zones":[{"zone":"library","top":1,"where":{"types":["Creature"]}}],"decline":"Decline"}}},{"do":"if","condition":{"bound":"durinChoice"},"then":[{"op":"mark","mark":"topCreatureEntersTappedAttacking","cardFrom":"durinChoice"}]}],"else":[{"op":"mark","mark":"topCardsRevealed","player":"you","data":{"count":1,"reason":"Doors of Durin"}}]}]}] }] }],
      continuousEffects: [], replacementEffects: [] }
    const definition = getCardRuleDefinition(doors)
    const trigger = definition?.triggeredAbilities?.[0]
    expect(trigger?.instructions?.every(isValidRuleInstruction)).toBe(true)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.decision?.options.map((option) => option.value)).toEqual([creature.id, 'decline'])
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: creature.id }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.mainDeck).toHaveLength(0)
    expect(player.battlefieldCards).toContain(creature)
    expect(creature.rotation).toBe(90)
    expect(turn.attackers).toContainEqual({ cardId: creature.id, defenderSeatId: 2 })
    expect(turn.continuousEffects).toContainEqual(expect.objectContaining({ targetCardId: creature.id,
      duration: 'untilControllerNextTurn', operation: { type: 'addKeyword', keyword: 'Trample' } }))
  })

  it("uses Collector's Cage counters and post-counter power diversity to offer its hidden card", () => {
    const cage = artifact("Collector's Cage", 'Hideaway 5 (When this artifact enters, look at the top five cards of your library, exile one face down, then put the rest on the bottom in a random order.)\n{1}, {T}: Put a +1/+1 counter on target creature you control. Then if you control three or more creatures with different powers, you may play the exiled card without paying its mana cost.')
    const creatures = [0, 2, 4].map((power) => ({ id: `cage-${power}`, name: `Creature ${power}`,
      type_line: 'Creature — Bear', mana_cost: '{1}', cmc: 2, keywords: [], power: String(power),
      toughness: '2', counters: {} }))
    const exiled = { id: 'cage-exile', name: 'Divination', type_line: 'Sorcery', mana_cost: '{2}{U}', oracle_text: 'Draw two cards.', cmc: 3,
      isHideawayFaceDown: true, hideawaySourceCardId: cage.id }
    cage.hideawayCardId = exiled.id
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [exiled], battlefieldCards: [cage, ...creatures],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const ability = getCardActivatedAbilityDefinition(cage)?.activatedAbilities?.[0]
    expect(ability?.instructions?.every(isValidRuleInstruction)).toBe(true)
    const activation = activateLandAbility([player], turn, 1, cage.id, 0, creatures[0].id)
    expect(activation).toMatchObject({ ok: true })
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    // RV45 (608.2g): the card is cast while the ability resolves; no permission is left.
    expect((turn as any).pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer', options: [{ id: exiled.id, free: true }] })
    expect((exiled as any).landImpulsePermission).toBeUndefined()
  })
})
