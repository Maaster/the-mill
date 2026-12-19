import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it, vi } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import { getCardActivatedAbilityDefinition, getCardRuleDefinition,
  getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities, resolvePendingKeywordChoice,
  resolveTopOfStack } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'

const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 40,
  mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [],
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } })
const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
  replacementEffects: [] })

describe('Artifact draw/hand discard slice 2', () => {
  it('discards the hand as Slate of Ancestry\'s cost and draws for each creature controlled', () => {
    const players = [seat()]
    const turn = state()
    const slate = artifact('Slate of Ancestry',
      '{4}, {T}, Discard your hand: Draw a card for each creature you control.')
    const tossed = { id: 'tossed', name: 'Tossed card', type_line: 'Sorcery' }
    const draws = [0, 1].map((n) => ({ id: `draw-${n}`, name: `Draw ${n}`, type_line: 'Sorcery' }))
    players[0].handCards.push(tossed)
    players[0].mainDeck.push(...draws)
    players[0].battlefieldCards.push(slate,
      { id: 'creature-1', name: 'Creature 1', type_line: 'Creature' },
      { id: 'creature-2', name: 'Creature 2', type_line: 'Creature' })
    expect(getCardActivatedAbilityDefinition(slate)?.activatedAbilities?.[0])
      .toMatchObject({ discardHandCost: true,
        instructions: [expect.objectContaining(compiled({ type: 'drawCards', count: {
          kind: 'controlledCreatureCount',
        } }))] })
    expect(activateLandAbility(players, turn, 1, slate.id).ok).toBe(true)
    expect(players[0].graveyardCards).toContainEqual(tossed)
    expect(resolveTopOfStack(players, turn).ok).toBe(true)
    expect(players[0].handCards.map((item) => item.id).sort()).toEqual(['draw-0', 'draw-1'])
  })

  it('compiles an artifact enters trigger that draws and then discards', () => {
    const fulcrum = artifact('The Echoverse Fulcrum',
      'When The Echoverse Fulcrum enters, draw a card, then discard a card.\n{5}, {T}, Exile The Echoverse Fulcrum: Destroy all creatures. Activate only as a sorcery.')
    expect(getCardRuleDefinition(fulcrum)?.triggeredAbilities)
      .toContainEqual(expect.objectContaining({ eventType: 'permanent-entered',
        instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 1 }), expect.objectContaining({ op: 'discard', count: 1 })]) })] }))
  })

  it('implements Solitary Cell exile, legendary discard draw, and mana-value limit', () => {
    const cell = artifact('Solitary Cell',
      'When this artifact enters, exile target nonland permanent an opponent controls with mana value 3 or less until this artifact leaves the battlefield.\n'
      + '{1}, {T}, Discard a legendary card: Draw a card.')
    const controller = seat()
    const opponent = { ...seat(), id: 2, resumeToken: 'seat-2',
      battlefieldCards: [
        { id: 'eligible', name: 'Eligible', type_line: 'Creature — Bear', cmc: 3 },
        { id: 'too-expensive', name: 'Too Expensive', type_line: 'Creature — Dragon', cmc: 4 },
      ] }
    controller.mainDeck.push({ id: 'cell-draw' })
    controller.handCards.push({ id: 'legend', name: 'Legend', type_line: 'Legendary Creature — Human' })
    controller.battlefieldCards.push(cell)
    const seats = [controller, opponent]
    const turn = state()
    const enterEvent = { type: 'permanent-entered', cardId: cell.id, seatId: controller.id,
      name: cell.name, typeLine: cell.type_line }
    const triggers = flatBattlefieldTriggers(seats, [enterEvent], turn)
    expect(triggers).toContainEqual(expect.objectContaining({
      targetKind: 'nonlandPermanent',
      instructions: [legacy({ type: 'exilePermanent', targetManaValueAtMost: 3 })],
    }))
    expect(queueTriggeredAbilities(seats, turn, [enterEvent], triggers)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(triggerTargetView(turn)!.candidateCards.map((card: any) => card.id)).toEqual(['eligible'])
    expect(resolvePendingKeywordChoice(seats, turn, controller.id, { value: 'eligible' }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: 'eligible', exiledWithCardId: cell.id }))

    const invalidDiscard = activateLandAbility(seats, turn, controller.id, cell.id, 0,
      undefined, undefined, undefined, undefined)
    expect(invalidDiscard.ok).toBe(false)
    const activation = activateLandAbility(seats, turn, controller.id, cell.id, 0,
      undefined, undefined, undefined, 'legend')
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.handCards.map((card) => card.id)).toContain('cell-draw')
    expect(controller.graveyardCards.map((card) => card.id)).toContain('legend')
  })

  it('animates Slumbering Tora as a Cat with stats equal to the discarded card mana value', () => {
    const tora = artifact('Slumbering Tora',
      "{2}, Discard a Spirit or Arcane card: This artifact becomes an X/X Cat artifact creature until end of turn, where X is the discarded card's mana value.")
    const spirit = { id: 'spirit-card', name: 'Spirit', type_line: 'Creature — Spirit', cmc: 4 }
    const player = seat()
    player.handCards.push(spirit)
    player.battlefieldCards.push(tora)
    const turn = state()
    const ability = getCardActivatedAbilityDefinition(tora)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ manaCost: { generic: 2 }, discardCostFilter: 'spiritOrArcane',
      dynamicPowerToughnessFromDiscardedCardManaValue: true })
    const activation = activateLandAbility([player], turn, player.id, tora.id, 0,
      undefined, undefined, undefined, spirit.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(player.graveyardCards).toContainEqual(spirit)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(tora, turn.continuousEffects, [player], turn)
    expect(characteristics.typeLine).toMatch(/Artifact Creature —\s+Cat/)
    expect(characteristics.power).toBe(4)
    expect(characteristics.toughness).toBe(4)
  })

  it('implements The Echoverse Fulcrum entry filtering and sorcery-speed creature wipe', () => {
    const fulcrum = artifact('The Echoverse Fulcrum',
      'When The Echoverse Fulcrum enters, draw a card, then discard a card.\n'
      + '{5}, {T}, Exile The Echoverse Fulcrum: Destroy all creatures. Activate only as a sorcery.')
    const creature = { id: 'creature', name: 'Bear', type_line: 'Creature — Bear', power: 2, toughness: 2 }
    const player = seat()
    player.battlefieldCards.push(fulcrum, creature)
    player.mainDeck.push({ id: 'draw' })
    player.handCards.push({ id: 'discard', name: 'Discard', type_line: 'Sorcery' })
    const turn = state()
    const ability = getCardActivatedAbilityDefinition(fulcrum)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ manaCost: { generic: 5 }, tapCost: true,
      exileSource: true, sorcerySpeed: true,
      instructions: [legacy({ type: 'destroyAllCreatures' })] })
    const activation = activateLandAbility([player], turn, player.id, fulcrum.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(player.exileCards).toContainEqual(fulcrum)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.battlefieldCards).not.toContain(creature)
  })

  it('compiles Uthros Scanship entry draw-discard text alongside Station', () => {
    const ship = { ...artifact('Uthros Scanship',
      'When this Spacecraft enters, draw two cards, then discard a card.\n'
      + "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 8+.)\n8+ | Flying"),
    type_line: 'Artifact — Spacecraft', keywords: ['Station'], keywordValues: { Station: 8 } }
    const player = seat()
    player.battlefieldCards.push(ship)
    player.mainDeck.push({ id: 'ship-draw-a' }, { id: 'ship-draw-b' })
    player.handCards.push({ id: 'ship-discard', name: 'Ship discard', type_line: 'Sorcery' })
    const event = { type: 'permanent-entered', cardId: ship.id, seatId: player.id,
      name: ship.name, typeLine: ship.type_line }
    const turn = state()
    const triggers = flatBattlefieldTriggers([player], [event], turn)
    expect(triggers).toContainEqual(expect.objectContaining({
      instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ op: 'draw', amount: 2 }), expect.objectContaining({ op: 'discard', count: 1 })]) })],
    }))
    expect(ship.keywords).toContain('Station')
    expect(queueTriggeredAbilities([player], turn, [event], triggers)).toBe(1)
    expect(resolveTopOfStack([player], turn).pendingKeywordChoice).toBe(true)
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player], turn, player.id,
      { value: 'ship-discard' }).ok).toBe(true)
    expect(player.graveyardCards.map((card) => card.id)).toContain('ship-discard')
    expect(player.handCards.map((card) => card.id).sort()).toEqual(['ship-draw-a', 'ship-draw-b'])
  })

  it('compiles Steel Wrecking Ball entry damage and hand discard activation', () => {
    const wreckingBall = artifact('Steel Wrecking Ball',
      'When this artifact enters, it deals 5 damage to target creature.\n'
      + '{1}{R}, Discard this card: Destroy target artifact.')
    const abilities = getCardActivatedAbilityDefinition(wreckingBall)?.activatedAbilities
    expect(abilities).toContainEqual(expect.objectContaining({ activationZone: 'hand',
      discardSource: true, targetKind: 'permanent', targetFilter: 'permanent', targetArtifact: true,
      instructions: [legacy({ type: 'destroyPermanent', targetCardId: 'targetCard' })] }))
    const player = seat()
    const target = { id: 'target-artifact', name: 'Target Relic', type_line: 'Artifact' }
    player.handCards.push(wreckingBall)
    player.battlefieldCards.push(target)
    player.manaCounters.red = 1
    player.manaCounters.colorless = 1
    const turn = state()
    const activation = activateLandAbility([player], turn, player.id, wreckingBall.id, 0, target.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(player.graveyardCards).toContainEqual(wreckingBall)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.battlefieldCards).not.toContain(target)

    const battlefieldBall = { ...wreckingBall, id: 'wrecking-entry' }
    const targetCreature: any = { id: 'entry-target', name: 'Large Creature',
      type_line: 'Creature — Giant', power: 6, toughness: 6, damage: 0 }
    const entrant = { ...seat(), battlefieldCards: [battlefieldBall] }
    const defender = { ...seat(), id: 2, resumeToken: 'seat-2', battlefieldCards: [targetCreature] }
    const entryEvent = { type: 'permanent-entered', cardId: battlefieldBall.id,
      seatId: entrant.id, name: battlefieldBall.name, typeLine: battlefieldBall.type_line }
    const triggers = flatBattlefieldTriggers([entrant, defender], [entryEvent], state())
    expect(triggers).toContainEqual(expect.objectContaining({ targetKind: 'creature',
      instructions: [legacy({ type: 'dealDamage', amount: 5 })] }))
    const entryTurn = state()
    expect(queueTriggeredAbilities([entrant, defender], entryTurn, [entryEvent], triggers)).toBe(1)
    const targetCandidate = triggerTargetView(entryTurn)!.candidateCards[0]
    expect(targetCandidate.id).toBe(targetCreature.id)
    expect(resolvePendingKeywordChoice([entrant, defender], entryTurn, entrant.id,
      { value: targetCreature.id }).ok).toBe(true)
    expect(resolveTopOfStack([entrant, defender], entryTurn).ok).toBe(true)
    expect(targetCreature.damageMarked).toBe(5)
  })

  it("implements Urza's Tome's draw followed by a historic exile or discard", () => {
    const tome = artifact("Urza's Tome",
      '{3}, {T}: Draw a card. Then discard a card unless you exile a historic card from your graveyard. (Artifacts, legendaries, and Sagas are historic.)')
    for (const choiceKind of ['graveyard', 'hand']) {
      const player = seat()
      const source = { ...tome, id: `tome-${choiceKind}` }
      const oldCard = { id: `old-${choiceKind}`, name: 'Old card', type_line: 'Sorcery' }
      const historic = { id: `historic-${choiceKind}`, name: 'Historic artifact', type_line: 'Artifact' }
      player.battlefieldCards.push(source)
      player.handCards.push(oldCard)
      player.mainDeck.push({ id: `draw-${choiceKind}` })
      if (choiceKind === 'graveyard') player.graveyardCards.push(historic)
      const turn = state()
      const activation = activateLandAbility([player], turn, player.id, source.id)
      expect(activation.ok, activation.error).toBe(true)
      const pending = resolveTopOfStack([player], turn)
      expect(pending.ok, pending.error).toBe(true)
      expect(pending.pendingKeywordChoice).toBe(true)
      expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
      const chosen = choiceKind === 'graveyard' ? historic.id : oldCard.id
      const choiceResponse = resolvePendingKeywordChoice([player], turn, player.id, { value: chosen })
      expect(choiceResponse.ok, choiceResponse.error).toBe(true)
      if (choiceKind === 'graveyard') {
        expect(player.exileCards).toContainEqual(historic)
        expect(player.exileCount).toBe(1)
        expect(player.graveyardCount).toBe(0)
        expect(player.handCards.map((card) => card.id)).toEqual(expect.arrayContaining([oldCard.id, `draw-${choiceKind}`]))
      } else {
        expect(player.graveyardCards).toContainEqual(oldCard)
        expect(player.handCount).toBe(1)
        expect(player.graveyardCount).toBe(1)
        expect(player.handCards.map((card) => card.id)).toEqual([`draw-${choiceKind}`])
      }
    }
  })

  it("implements Wand of Ith's random reveal and life-payment choice", () => {
    const wand = artifact('Wand of Ith',
      "{3}, {T}: Target player reveals a card at random from their hand. If it's a land card, that player discards it unless they pay 1 life. If it isn't a land card, the player discards it unless they pay life equal to its mana value. Activate only during your turn.")
    for (const scenario of [
      { revealed: { id: 'revealed-land', name: 'Revealed Land', type_line: 'Land', cmc: 0 }, life: 5, choice: 'pay' },
      { revealed: { id: 'revealed-spell', name: 'Revealed Spell', type_line: 'Sorcery', cmc: 2 }, life: 5, choice: 'pay' },
      { revealed: { id: 'unaffordable-spell', name: 'Unaffordable Spell', type_line: 'Sorcery', cmc: 2 }, life: 1, choice: 'discard' },
    ]) {
      const revealed = scenario.revealed
      const controller = seat()
      const target = { ...seat(), id: 2, resumeToken: 'seat-2', lifeTotal: scenario.life,
        handCards: [revealed] }
      const source = { ...wand, id: `wand-${revealed.id}` }
      controller.battlefieldCards.push(source)
      const turn = state()
      const activation = activateLandAbility([controller, target], turn, controller.id,
        source.id, 0, undefined, undefined, target.id)
      expect(activation.ok, activation.error).toBe(true)
      const pending = resolveTopOfStack([controller, target], turn)
      expect(pending.ok, pending.error).toBe(true)
      // Without enough life, discarding is the only option and needs no prompt.
      if (scenario.choice === 'pay') {
        expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: target.id,
          decision: { type: 'chooseOption', prompt: expect.stringContaining(`Pay ${revealed.type_line === 'Land' ? 1 : 2} life`) } })
        const choice = resolvePendingKeywordChoice([controller, target], turn, target.id, { value: scenario.choice })
        expect(choice.ok, choice.error).toBe(true)
      }
      if (scenario.choice === 'pay') {
        expect(target.lifeTotal).toBe(scenario.life - (revealed.type_line === 'Land' ? 1 : revealed.cmc))
        expect(target.handCards).toContainEqual(revealed)
      } else {
        expect(target.lifeTotal).toBe(scenario.life)
        expect(target.graveyardCards).toContainEqual(revealed)
        expect(target.handCount).toBe(0)
        expect(target.graveyardCount).toBe(target.graveyardCards.length)
      }
    }
  })

  it('implements The Deck of Many Things activation and its nonpositive result', () => {
    const deck = artifact('The Deck of Many Things',
      '{2}, {T}: Roll a d20 and subtract the number of cards in your hand. If the result is 0 or less, discard your hand. If the result is 1–9, return a card at random from your graveyard to your hand. If the result is 10–19, draw two cards. If the result is 20, put a creature card from any graveyard onto the battlefield under your control. When that creature dies, its owner loses the game.')
    const player = seat()
    player.battlefieldCards.push(deck)
    player.handCards.push(...Array.from({ length: 20 }, (_, index) => ({
      id: `deck-hand-${index}`, name: `Hand ${index}`, type_line: 'Sorcery',
    })))
    const turn = state()
    expect(activateLandAbility([player], turn, player.id, deck.id).ok).toBe(true)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(player.handCards).toHaveLength(0)
    expect(player.graveyardCards).toHaveLength(20)
    expect(player.handCount).toBe(0)
    expect(player.graveyardCount).toBe(20)
  })

  it('applies Abandoned Sarcophagus to Cycling cards discarded by The Deck of Many Things', () => {
    const deck = artifact('The Deck of Many Things',
      '{2}, {T}: Roll a d20 and subtract the number of cards in your hand. If the result is 0 or less, discard your hand.')
    const sarcophagus = artifact('Abandoned Sarcophagus',
      "You may cast spells that have a cycling ability from your graveyard.\nIf a card that has a cycling ability would be put into your graveyard from anywhere and it wasn't cycled, exile it instead.")
    const player = seat()
    player.battlefieldCards.push(deck, sarcophagus)
    const cyclingCard = { id: 'cycling-discard', name: 'Cycling Card',
      type_line: 'Sorcery', keywords: ['Cycling'] }
    player.handCards.push(cyclingCard, ...Array.from({ length: 19 }, (_, index) => ({
      id: `deck-hand-replacement-${index}`, name: `Hand ${index}`, type_line: 'Sorcery',
    })))
    const turn = state()
    expect(activateLandAbility([player], turn, player.id, deck.id).ok).toBe(true)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(player.handCards).toHaveLength(0)
    expect(player.graveyardCards).toHaveLength(19)
    expect(player.exileCards).toContainEqual(cyclingCard)
    expect(player.handCount).toBe(0)
    expect(player.graveyardCount).toBe(19)
    expect(player.exileCount).toBe(1)
    expect(resolved.events).toContainEqual(expect.objectContaining({
      type: 'card-discarded', cardId: cyclingCard.id, destination: 'exile',
    }))
  })

  it('returns a random graveyard card to hand through canonical movement', () => {
    const deck = artifact('The Deck of Many Things',
      '{2}, {T}: Roll a d20 and subtract the number of cards in your hand. If the result is 1–9, return a card at random from your graveyard to your hand.')
    const player = seat()
    const returned = { id: 'random-return', name: 'Random Return', type_line: 'Sorcery' }
    player.battlefieldCards.push(deck)
    player.graveyardCards.push(returned)
    player.graveyardCount = 1
    const turn = state()
    // The d20 rolls a 1.
    vi.spyOn(Math, 'random').mockReturnValueOnce(0)
    expect(activateLandAbility([player], turn, player.id, deck.id).ok).toBe(true)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(player.graveyardCards).toHaveLength(0)
    expect(player.handCards).toEqual([returned])
    expect(player.graveyardCount).toBe(0)
    expect(player.handCount).toBe(1)
  })

  it('moves The Deck of Many Things creature choice from its owner graveyard to the chooser battlefield', () => {
    const deck = artifact('The Deck of Many Things',
      '{2}, {T}: Roll a d20 and subtract the number of cards in your hand. If the result is 20, put a creature card from any graveyard onto the battlefield under your control.')
    const chooser = seat()
    const owner = { ...seat(), id: 2, resumeToken: 'seat-2', graveyardCards: [] }
    const creature = { id: 'random-creature', name: 'Random Creature',
      type_line: 'Creature', ownerSeatId: owner.id }
    chooser.battlefieldCards.push(deck)
    // A second creature card keeps the choice open.
    const other = { id: 'other-creature', name: 'Other Creature', type_line: 'Creature', ownerSeatId: owner.id }
    owner.graveyardCards.push(creature, other)
    owner.graveyardCount = 2
    const turn = state()
    // The d20 rolls a 20.
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.99)
    expect(activateLandAbility([chooser, owner], turn, chooser.id, deck.id).ok).toBe(true)
    const pending = resolveTopOfStack([chooser, owner], turn)
    expect(pending.ok, pending.error).toBe(true)
    expect(pending.pendingKeywordChoice).toBe(true)
    const resolved = resolvePendingKeywordChoice([chooser, owner], turn, chooser.id, {
      value: creature.id,
    })
    expect(resolved.ok, resolved.error).toBe(true)
    expect(chooser.battlefieldCards).toContainEqual(expect.objectContaining({
      id: creature.id,
      ownerSeatId: owner.id,
      copiedTriggeredAbilities: [expect.objectContaining({
        eventType: 'creature-died', triggerFromGraveyard: true,
        instructions: [{ type: 'effectProgram', targetSeatId: owner.id,
          program: [{ op: 'endGame', result: 'lose', player: { seat: { slot: 'targetSeatId' } } }] }],
      })],
    }))
    expect(owner.graveyardCards).toEqual([other])
    expect(owner.graveyardCount).toBe(1)
    expect(chooser.battlefieldCount).toBe(2)
    expect(resolved.events).toContainEqual(expect.objectContaining({
      type: 'card-moved', cardId: creature.id, fromSeatId: owner.id,
      seatId: chooser.id, fromZone: 'graveyard', toZone: 'battlefield',
    }))
  })

  it('implements Sundial of the Infinite by ending the turn and exiling the remaining stack', () => {
    const sundial = artifact('Sundial of the Infinite',
      '{1}, {T}: End the turn. Activate only during your turn.')
    const player = seat()
    player.battlefieldCards.push(sundial)
    const turn = state()
    turn.stack.push({ id: 'pending-spell', kind: 'spell', controllerSeatId: player.id,
      ownerSeatId: player.id, cardSnapshot: { id: 'pending-card', name: 'Pending Spell',
        type_line: 'Instant', ownerSeatId: player.id }, instructions: [] })
    turn.continuousEffects.push({ id: 'end-turn-effect', duration: 'untilEndOfTurn' })
    expect(activateLandAbility([player], turn, player.id, sundial.id).ok).toBe(true)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.exileCards.map((card) => card.id)).toContain('pending-card')
    expect(turn.step).toBe('endStep')
    const cleanup = advanceCombatStep([player], turn)
    expect(cleanup.ok, cleanup.error).toBe(true)
    expect(cleanup.turnState.step).toBe('cleanup')
    expect(cleanup.turnState.continuousEffects).toHaveLength(0)
  })
})
