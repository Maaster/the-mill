import { describe, expect, it } from 'vitest'
import { hasPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition,
  getCardRuleDefinition, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { activateLandAbility, castSpell, queueTriggeredAbilities, resolvePendingKeywordChoice,
  resolveTopOfStack } from '../server/rules-engine.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { sanitizeRulesRuntimeState } from '../server/rules-engine.mjs'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact draw and extra-card access slice 2', () => {
  it('compiles Mephitic Draught draw/life-loss triggers on entry and departure', () => {
    const definition = getCardRuleDefinition(artifact('Mephitic Draught',
      'When this artifact enters or is put into a graveyard from the battlefield, you draw a card and you lose 1 life.'))
    expect(definition?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', filterCardId: 'sourceCard',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 }),
          legacy({ type: 'loseLife', seatId: 'controller', amount: 1 })] }),
      expect.objectContaining({ eventType: 'permanent-left-battlefield', filterCardId: 'sourceCard',
        triggerFromGraveyard: true }),
    ]))
  })

  it('compiles Staff of Nin upkeep draw and retains its damage activation', () => {
    const staff = artifact('Staff of Nin',
      'At the beginning of your upkeep, draw a card.\n{T}: This artifact deals 1 damage to any target.')
    expect(getCardRuleDefinition(staff)?.triggeredAbilities)
      .toContainEqual(expect.objectContaining({ eventType: 'upkeep-begins',
        filterEventController: 'controller',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] }))
    expect(getCardActivatedAbilityDefinition(staff)?.activatedAbilities).toHaveLength(1)
  })

  it.each([
    ['Jayemdae Tome', '{4}, {T}: Draw a card.'],
    ['Scepter of Insight', '{3}{U}, {T}: Draw a card.'],
  ])('compiles %s as a fixed draw activation', (name, oracle) => {
    expect(getCardActivatedAbilityDefinition(artifact(name, oracle))?.activatedAbilities?.[0])
      .toMatchObject({ instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] })
  })

  it('sacrifices a creature to Phyrexian Vault before drawing', () => {
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'drawn', name: 'Drawn card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact('Phyrexian Vault', '{2}, {T}, Sacrifice a creature: Draw a card.'),
        { id: 'creature', name: 'Creature', type_line: 'Creature' }],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, 'Phyrexian Vault', 0,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['creature']).ok).toBe(true)
    expect(player.graveyardCards).toContainEqual(expect.objectContaining({ id: 'creature' }))
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'drawn' }))
  })

  it('reduces Jodah’s Codex activation by the number of basic land types controlled', () => {
    const codex = artifact("Jodah's Codex", 'Domain — {5}, {T}: Draw a card. This ability costs {1} less to activate for each basic land type among lands you control.')
    const lands = ['Island', 'Swamp', 'Forest', 'Island'].map((type, index) => ({
      id: `domain-${type}-${index}`, name: `${type} land`,
      type_line: `Basic Land — ${type}`,
    }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [{ id: 'codex-draw' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [codex, ...lands],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, codex.id, 0).ok).toBe(true)
    expect(player.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'codex-draw' }))
  })

  it('scales Loreseeker’s Stone cost by hand size and enforces Scroll of Origins’ seven-card condition', () => {
    const stone = artifact("Loreseeker's Stone", '{3}, {T}: Draw three cards. This ability costs {1} more to activate for each card in your hand.')
    const scroll = artifact('Scroll of Origins', '{2}, {T}: Draw a card if you have seven or more cards in hand.')
    const hand = Array.from({ length: 2 }, (_, index) => ({ id: `stone-hand-${index}` }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [
      { id: 'stone-draw-1' }, { id: 'stone-draw-2' }, { id: 'stone-draw-3' }, { id: 'scroll-draw' },
    ], handCards: hand, graveyardCards: [], exileCards: [], battlefieldCards: [stone, scroll],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, stone.id, 0).ok).toBe(true)
    expect(player.manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(5)
    expect(activateLandAbility([player], turn, 1, scroll.id, 0).ok).toBe(false)
    player.handCards.push({ id: 'scroll-extra-1' }, { id: 'scroll-extra-2' })
    player.manaCounters.colorless = 2
    expect(activateLandAbility([player], turn, 1, scroll.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'scroll-draw' }))
  })

  it('offers Mind’s Eye payment for an opponent draw and Seer’s Sundial payment for landfall', () => {
    const eye = artifact("Mind's Eye", 'Whenever an opponent draws a card, you may pay {1}. If you do, draw a card.')
    const sundial = artifact("Seer's Sundial", 'Landfall — Whenever a land you control enters, you may pay {2}. If you do, draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [
      { id: 'eye-draw' }, { id: 'sundial-draw' },
    ], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [eye, sundial],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const draw = { type: 'card-drawn', seatId: 2, cardId: 'opponent-draw' }
    expect(queueTriggeredAbilities([player, opponent], turn, [draw],
      getBattlefieldTriggeredAbilities([player, opponent], [draw], turn))).toBe(1)
    const afterReveal = resolveTopOfStack([player, opponent], turn)
    expect(afterReveal, JSON.stringify(afterReveal)).toMatchObject({ ok: true })
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'pay' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'sundial-draw' }))
    const landfall = { type: 'permanent-entered', cardId: 'new-land', seatId: player.id,
      typeLine: 'Land — Island' }
    expect(queueTriggeredAbilities([player, opponent], turn, [landfall],
      getBattlefieldTriggeredAbilities([player, opponent], [landfall], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'pay' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'eye-draw' }))
  })

  it('adds Serum Tank charge counters on artifact entry and removes one as the draw activation cost', () => {
    const tank = artifact('Serum Tank', 'Whenever this artifact or another artifact enters, put a charge counter on this artifact. {3}, {T}, Remove a charge counter from this artifact: Draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [{ id: 'tank-draw' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [tank],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const event = { type: 'permanent-entered', cardId: 'new-artifact', seatId: 1,
      typeLine: 'Artifact' }
    expect(queueTriggeredAbilities([player], turn, [event],
      getBattlefieldTriggeredAbilities([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(getCounterAmount(tank, 'charge')).toBe(1)
    const secondEntry = { ...event, cardId: 'another-artifact' }
    expect(queueTriggeredAbilities([player], turn, [secondEntry],
      getBattlefieldTriggeredAbilities([player], [secondEntry], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(getCounterAmount(tank, 'charge')).toBe(2)
    expect(activateLandAbility([player], turn, 1, tank.id, 0).ok).toBe(true)
    expect(getCardActivatedAbilityDefinition(tank)?.activatedAbilities?.[0]).toMatchObject({
      sourceCounterCost: { counterType: 'charge', amount: 1 },
    })
    expect(turn.stack.at(-1)?.pendingResolutionEvents).toEqual([expect.objectContaining({
      type: 'counters-removed',
      cardId: tank.id,
      counterType: 'charge',
      amount: 1,
    })])
    Object.assign(turn, sanitizeRulesRuntimeState(turn))
    expect(turn.stack.at(-1)?.pendingResolutionEvents).toEqual([expect.objectContaining({
      type: 'counters-removed',
      cardId: tank.id,
      counterType: 'charge',
      amount: 1,
    })])
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(getCounterAmount(tank, 'charge')).toBe(1)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'tank-draw' }))
  })

  it('drains each opponent and gains life when a controlled creature dies with a Cleric', () => {
    const vial = artifact('Relic Vial', '{2}, {T}, Sacrifice a creature: Draw a card. As long as you control a Cleric, whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.')
    const cleric = { id: 'vial-cleric', name: 'Cleric', type_line: 'Creature — Cleric' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [],
      mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [vial, cleric] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [],
      mainDeck: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const death = { type: 'creature-died', cardId: 'dead-creature', seatId: 1,
      typeLine: 'Creature — Human' }
    expect(queueTriggeredAbilities([player, opponent], turn, [death],
      getBattlefieldTriggeredAbilities([player, opponent], [death], turn))).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(41)
    expect(opponent.lifeTotal).toBe(39)
  })

  it('replaces game loss with Lich’s Mirror’s shuffle, life reset, and seven-card draw', () => {
    const mirror = artifact("Lich's Mirror", 'If you would lose the game, instead shuffle your hand, your graveyard, and all permanents you own into your library, then draw seven cards and your life total becomes 20.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 0, pendingLossReason: 'effect',
      mainDeck: Array.from({ length: 5 }, (_, index) => ({ id: `mirror-library-${index}` })),
      handCards: [{ id: 'mirror-hand' }], graveyardCards: [{ id: 'mirror-graveyard' }],
      exileCards: [], battlefieldCards: [mirror,
        { id: 'mirror-creature', name: 'Owned permanent', ownerSeatId: 1, type_line: 'Creature' }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, stack: [], continuousEffects: [], replacementEffects: [] }
    const result = performStateBasedActions([player], turn)
    expect(player.isEliminated).not.toBe(true)
    expect(player.lifeTotal).toBe(20)
    expect(player.handCards).toHaveLength(7)
    expect(player.battlefieldCards).toHaveLength(0)
    expect(player.mainDeck).toHaveLength(2)
    expect(result.events).toContainEqual(expect.objectContaining({
      type: 'game-loss-replaced', replacement: 'lichs-mirror',
    }))
  })

  it('checks Mercadian Atlas land plays and Mindstorm Crown’s beginning-of-turn hand size', () => {
    const atlas = artifact('Mercadian Atlas', "At the beginning of your end step, if you didn't play a land this turn, you may draw a card.")
    const crown = artifact('Mindstorm Crown', 'At the beginning of your upkeep, draw a card if you had no cards in hand at the beginning of this turn. If you had a card in hand, this artifact deals 1 damage to you.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'crown-draw' }, { id: 'atlas-draw-2' }, { id: 'atlas-draw-1' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [atlas, crown] }
    const turn: any = beginTurn([player], { turnNumber: 0, activeSeatId: null,
      rulesEnabled: true, stack: [], continuousEffects: [], replacementEffects: [] }, 1)
    expect(turn.handSizeAtTurnStartBySeatId[1]).toBe(0)
    turn.step = 'endStep'
    turn.landPlayedSeatIdsThisTurn = [1]
    const endStep = { type: 'end-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [endStep],
      getBattlefieldTriggeredAbilities([player], [endStep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(0)
    turn.landPlayedSeatIdsThisTurn = []
    expect(queueTriggeredAbilities([player], turn, [endStep],
      getBattlefieldTriggeredAbilities([player], [endStep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(1)
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [upkeep],
      getBattlefieldTriggeredAbilities([player], [upkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(2)
    turn.handSizeAtTurnStartBySeatId[1] = 2
    expect(queueTriggeredAbilities([player], turn, [upkeep],
      getBattlefieldTriggeredAbilities([player], [upkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(39)
  })

  it('adds an extra energy counter and enforces Izzet Generatorium’s energy threshold', () => {
    const generatorium = artifact('Izzet Generatorium', 'If you would get one or more {E} (energy counters), you get that many plus one {E} instead. {T}: Draw a card. Activate only if you’ve paid or lost four or more {E} this turn.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, energyCounters: 0,
      mainDeck: [{ id: 'generatorium-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [generatorium],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [], energyPaidOrLostBySeatIdThisTurn: {} }
    expect(executeRuleInstruction([player], turn, { controllerSeatId: 1 },
      { type: 'effectProgram', program: [{ op: 'addEnergy', players: 'you', amount: 3 }] }, [])).toBeNull()
    expect(player.energyCounters).toBe(4)
    expect(activateLandAbility([player], turn, 1, generatorium.id, 0).ok).toBe(false)
    turn.energyPaidOrLostBySeatIdThisTurn[1] = 4
    expect(activateLandAbility([player], turn, 1, generatorium.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'generatorium-draw' }))
  })

  it('targets a graveyard card on Lantern of the Lost entry and exiles all graveyards before drawing', () => {
    const lantern = artifact('Lantern of the Lost', 'When this artifact enters, exile target card from a graveyard. {1}, {T}, Exile this artifact: Exile all cards from all graveyards, then draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'lantern-draw' }], handCards: [], graveyardCards: [
        { id: 'lantern-own-yard' }, { id: 'lantern-own-yard-2' },
      ], exileCards: [], battlefieldCards: [lantern],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [{ id: 'lantern-opponent-yard' }], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const entry = { type: 'permanent-entered', cardId: lantern.id, seatId: 1 }
    expect(queueTriggeredAbilities([player, opponent], turn, [entry],
      getBattlefieldTriggeredAbilities([player, opponent], [entry], turn))).toBe(1)
    expect(turn.pendingKeywordChoice.decision?.type).toBe('chooseObjects')
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1,
      { cardIds: ['lantern-opponent-yard'] }).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: 'lantern-opponent-yard' }))
    expect(activateLandAbility([player, opponent], turn, 1, lantern.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.graveyardCards).toHaveLength(0)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'lantern-draw' }))
    expect(player.exileCards).toContainEqual(expect.objectContaining({ id: 'lantern-own-yard' }))
  })

  it('prevents graveyard targeting with Silent Gravestone and exiles all graveyards to draw', () => {
    const gravestone = artifact('Silent Gravestone', 'Cards in graveyards can’t be the targets of spells or abilities. {4}, {T}: Exile this artifact and all cards from all graveyards. Draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'gravestone-draw' }], handCards: [],
      graveyardCards: [{ id: 'gravestone-own-yard' }], exileCards: [],
      battlefieldCards: [gravestone],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [],
      handCards: [], graveyardCards: [{ id: 'gravestone-opponent-yard' }], exileCards: [],
      battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(isLegalTarget([player, opponent], turn,
      { cardId: 'gravestone-own-yard', zone: 'graveyard' }, 2, null)).toBe(false)
    expect(activateLandAbility([player, opponent], turn, 1, gravestone.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.battlefieldCards).toHaveLength(0)
    expect(player.graveyardCards).toHaveLength(0)
    expect(opponent.graveyardCards).toHaveLength(0)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'gravestone-draw' }))
  })

  it('targets a player with Relic of Progenitus and lets that player choose a graveyard card', () => {
    const relic = artifact('Relic of Progenitus', '{T}: Target player exiles a card from their graveyard. {1}, Exile this artifact: Exile all graveyards, then draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'relic-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [relic],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [{ id: 'relic-yard-1' }, { id: 'relic-yard-2' }], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, relic.id, 0,
      undefined, undefined, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: opponent.id,
      decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([player, opponent], turn, opponent.id,
      { value: 'relic-yard-1' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: 'relic-yard-1' }))
    expect(opponent.exileCount).toBe(1)
    expect(opponent.graveyardCards).toEqual([expect.objectContaining({ id: 'relic-yard-2' })])
    expect(opponent.graveyardCount).toBe(1)
    expect(activateLandAbility([player, opponent], turn, 1, relic.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'relic-draw' }))
    expect(opponent.graveyardCards).toHaveLength(0)
  })

  it("implements Puca's Eye's entry draw, color choice, and five-color activation gate", () => {
    const eye = artifact("Puca's Eye", 'When this artifact enters, draw a card, then choose a color. This artifact becomes the chosen color. {3}, {T}: Draw a card. Activate only if there are five colors among permanents you control.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'puca-entry-draw' }, { id: 'puca-ability-draw' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [eye],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, eye.id, 0).ok).toBe(false)
    for (const [id, color] of ['W', 'U', 'B', 'R', 'G'].map((color, index) => [index, color])) {
      player.battlefieldCards.push({ id: `puca-color-${id}`, type_line: 'Creature', colors: [color] })
    }
    expect(activateLandAbility([player], turn, 1, eye.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'puca-ability-draw' }))
    const entry = { type: 'permanent-entered', cardId: eye.id, seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [entry],
      getBattlefieldTriggeredAbilities([player], [entry], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption' })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'G' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'puca-entry-draw' }))
    expect(eye.chosenManaColor).toBe('green')
    expect(turn.continuousEffects).toContainEqual(expect.objectContaining({ targetCardId: eye.id,
      duration: 'permanent', layer: 'color', operation: { type: 'setColors', colors: ['green'] } }))
  })

  it("implements Staff of Eden's legendary graveyard return and draw count for borrowed permanents", () => {
    const staff = artifact("Staff of Eden, Vault's Key", "When Staff of Eden enters, put target legendary permanent card not named Staff of Eden, Vault's Key from a graveyard onto the battlefield under your control. {T}: Draw a card for each permanent you control but don't own.")
    const returned = { id: 'eden-legend', name: 'Legendary Artifact', type_line: 'Legendary Artifact', ownerSeatId: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'eden-draw-1' }, { id: 'eden-draw-2' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [staff,
        { id: 'borrowed-permanent', type_line: 'Creature', ownerSeatId: 2 }],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [returned], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const entry = { type: 'permanent-entered', cardId: staff.id, seatId: 1 }
    expect(queueTriggeredAbilities([player, opponent], turn, [entry],
      getBattlefieldTriggeredAbilities([player, opponent], [entry], turn))).toBe(1)
    expect(triggerTargetView(turn)).toMatchObject({ kind: 'triggerTarget',
      candidateCards: [expect.objectContaining({ id: returned.id })] })
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1,
      { value: returned.id }).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.battlefieldCards).toContain(returned)
    expect(opponent.graveyardCards).toHaveLength(0)
    expect(activateLandAbility([player, opponent], turn, 1, staff.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(2)
  })

  it('links Moonring Mirror draw exiles and returns only earlier linked cards after an optional hand exile', () => {
    const mirror = artifact('Moonring Mirror', 'Whenever you draw a card, exile the top card of your library face down. At the beginning of your upkeep, you may exile all cards from your hand face down. If you do, put all other cards you own exiled with this artifact into your hand.')
    const prior = { id: 'moonring-prior', ownerSeatId: 1, exiledWithCardId: mirror.id, faceDown: true }
    const newlyDrawn = { id: 'moonring-new-hand', ownerSeatId: 1 }
    const top = { id: 'moonring-top' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [top], handCards: [newlyDrawn], graveyardCards: [], exileCards: [prior],
      battlefieldCards: [mirror] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [upkeep],
      getBattlefieldTriggeredAbilities([player], [upkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'yes' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.handCards).toContain(prior)
    expect(player.handCards).not.toContain(newlyDrawn)
    expect(player.handCount).toBe(player.handCards.length)
    expect(prior.faceDown).toBeUndefined()
    expect(prior.exiledWithCardId).toBeUndefined()
    expect(player.exileCards).toContainEqual(expect.objectContaining({ id: newlyDrawn.id,
      faceDown: true, exiledWithCardId: mirror.id }))
    expect(player.exileCount).toBe(player.exileCards.length)
  })

  it('offers each unchosen Kimoyo Beads mode and resolves draw, tokens, life, and owner-return blink', () => {
    const beads = artifact('Kimoyo Beads', "At the beginning of your end step, choose one that hasn't been chosen —\n• AV Bead — Draw a card.\n• Communication Bead — Create two 1/1 white Soldier creature tokens.\n• Prime Bead — You gain 3 life. Exile this artifact, then return it to the battlefield under its owner's control.")
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'beads-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [beads] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'end', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const resolveMode = (mode: string) => {
      const event = { type: 'end-step-begins', seatId: 1 }
      expect(queueTriggeredAbilities([player], turn, [event],
        getBattlefieldTriggeredAbilities([player], [event], turn))).toBe(1)
      expect(resolveTopOfStack([player], turn).ok).toBe(true)
      // The last remaining mode is chosen without a prompt.
      if (turn.pendingKeywordChoice) {
        expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
        expect(resolvePendingKeywordChoice([player], turn, 1, { value: mode }).ok).toBe(true)
      }
      expect(turn.stack).toHaveLength(0)
      turn.turnNumber += 1
    }
    resolveMode('AV Bead')
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'beads-draw' }))
    resolveMode('Communication Bead')
    expect(player.battlefieldCards.filter((card) => card.name === 'Soldier')).toHaveLength(2)
    player.lifeTotal = 31
    resolveMode('Prime Bead')
    expect(player.lifeTotal).toBe(34)
    expect(player.battlefieldCards).toContain(beads)
    expect(beads.kimoyoBeadsChosenModes).toBeUndefined()
  })

  it('prevents player draws while Omen Machine is on the battlefield', () => {
    const machine = artifact('Omen Machine', "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able.")
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'omen-top' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [machine] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'draw', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    refreshBattlefieldRuleEffects([player], turn)
    expect(executeRuleInstruction([player], turn, { controllerSeatId: 1 },
      compiled({ type: 'drawCards', seatId: 'controller', count: 1 }), [])).toBeNull()
    expect(player.handCards).toHaveLength(0)
    expect(player.mainDeck).toHaveLength(1)
  })

  it('puts the draw-step player’s revealed top land onto the battlefield and casts a nonland for free', () => {
    const machine = artifact('Omen Machine', "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able.")
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [machine] }
    const drawPlayer: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [{ id: 'omen-land', name: 'Omen Land', type_line: 'Land' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'draw', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const event = { type: 'draw-step-begins', seatId: drawPlayer.id }
    expect(queueTriggeredAbilities([controller, drawPlayer], turn, [event],
      getBattlefieldTriggeredAbilities([controller, drawPlayer], [event], turn))).toBe(1)
    expect(resolveTopOfStack([controller, drawPlayer], turn).ok).toBe(true)
    expect(drawPlayer.battlefieldCards).toContainEqual(expect.objectContaining({ id: 'omen-land',
      rotation: 0 }))

    const freeSpell = { id: 'omen-free-spell', name: 'Omen Spell', type_line: 'Sorcery',
      mana_cost: '{9}', cmc: 9, colors: [], keywords: [], keywordValues: {}, keywordCosts: {},
      produced_mana: [], oracle_text: 'You gain 3 life.', card_faces: [], tokens: [], rotation: 0 }
    drawPlayer.mainDeck.push({ id: 'omen-spell-draw' }, freeSpell)
    const nextDrawStep = { ...event, id: undefined }
    expect(queueTriggeredAbilities([controller, drawPlayer], turn, [nextDrawStep],
      getBattlefieldTriggeredAbilities([controller, drawPlayer], [nextDrawStep], turn))).toBe(1)
    expect(resolveTopOfStack([controller, drawPlayer], turn).ok).toBe(true)
    // The player must cast it (it has no targets) without paying its mana cost.
    expect(turn.pendingKeywordChoice?.decision).toMatchObject({ type: 'castOffer', mustCast: true,
      options: [expect.objectContaining({ id: freeSpell.id, zone: 'exile', free: true })] })
    expect(resolvePendingKeywordChoice([controller, drawPlayer], turn, 2, { value: 'decline' }).ok).toBe(false)
    expect(castSpell([controller, drawPlayer], turn, 2, freeSpell.id, getCardSpellDefinition(freeSpell)!, {}, [],
      { sourceZone: 'effect' }).ok).toBe(true)
    expect(turn.stack.at(-1)).toMatchObject({ kind: 'spell', sourceCardId: freeSpell.id })
    expect(resolveTopOfStack([controller, drawPlayer], turn).ok).toBe(true)
    expect(drawPlayer.lifeTotal).toBe(43)
  })

  it('exiles an unsupported Omen Machine top card through canonical library movement', () => {
    const machine = artifact('Omen Machine', "Players can't draw cards. At the beginning of each player's draw step, that player exiles the top card of their library. If it's a land card, the player puts it onto the battlefield. Otherwise, the player casts it without paying its mana cost if able.")
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [machine] }
    const drawPlayer: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [{ id: 'omen-unsupported', name: 'Unsupported Card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'draw', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const event = { type: 'draw-step-begins', seatId: drawPlayer.id }
    expect(queueTriggeredAbilities([controller, drawPlayer], turn, [event],
      getBattlefieldTriggeredAbilities([controller, drawPlayer], [event], turn))).toBe(1)
    expect(resolveTopOfStack([controller, drawPlayer], turn)).toMatchObject({ ok: true })
    expect(drawPlayer.mainDeck).toHaveLength(0)
    expect(drawPlayer.exileCards.map((card: any) => card.id)).toEqual(['omen-unsupported'])
    expect(drawPlayer.deckCount).toBe(drawPlayer.mainDeck.length)
    expect(drawPlayer.exileCount).toBe(drawPlayer.exileCards.length)
  })

  it('implements Liar’s Pendulum name choice, opponent guess, and optional reveal draw', () => {
    const pendulum = artifact("Liar's Pendulum", '{2}, {T}: Choose a card name. Target opponent guesses whether a card with that name is in your hand. You may reveal your hand. If you do and your opponent guessed wrong, draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'pendulum-draw' }], handCards: [{ id: 'named-card', name: 'Island' }],
      graveyardCards: [], exileCards: [], battlefieldCards: [pendulum],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, pendulum.id, 0,
      undefined, undefined, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: player.id,
      decision: { type: 'chooseName' } })
    expect(resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'Island' }).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: opponent.id,
      decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice([player, opponent], turn, opponent.id, { value: 'no' }).ok).toBe(true)
    const reveal = resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'yes' })
    expect(reveal, JSON.stringify(reveal)).toMatchObject({ ok: true })
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'pendulum-draw' }))
    expect(turn.publicHandRevealEvents).toContainEqual(expect.objectContaining({ seatId: player.id,
      cardNames: ['Island'] }))
  })

  it('implements Scrying Glass number/color choices and reveals the targeted opponent hand', () => {
    const glass = artifact('Scrying Glass', '{3}, {T}: Choose a number greater than 0 and a color. Target opponent reveals their hand. If that opponent reveals exactly the chosen number of cards of the chosen color, you draw a card.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'glass-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [glass],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [
      { id: 'glass-blue-1', name: 'Blue One', colors: ['blue'] },
      { id: 'glass-blue-2', name: 'Blue Two', colors: ['blue'] },
      { id: 'glass-red', name: 'Red', colors: ['red'] },
    ], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, glass.id, 0,
      undefined, undefined, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: player.id,
      decision: { type: 'chooseNumber' } })
    expect(resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 2 }).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption' } })
    expect(resolvePendingKeywordChoice([player, opponent], turn, player.id, { value: 'U' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'glass-draw' }))
    expect(turn.publicHandRevealEvents).toContainEqual(expect.objectContaining({ seatId: opponent.id,
      cardNames: ['Blue One', 'Blue Two', 'Red'] }))
  })

  it('lets the artifact controller and owner each draw and optionally play a land with Pendant of Prosperity', () => {
    const pendant = artifact('Pendant of Prosperity', "This artifact enters under the control of an opponent of your choice. {2}, {T}: Draw a card, then you may put a land card from your hand onto the battlefield. This artifact's owner draws a card, then that player may put a land card from their hand onto the battlefield.")
    pendant.ownerSeatId = 1
    const owner: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'pendant-owner-draw' }], handCards: [
        { id: 'pendant-owner-land', type_line: 'Land' },
      ], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const controller = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [{ id: 'pendant-controller-draw' }], handCards: [
        { id: 'pendant-controller-land', type_line: 'Land' },
      ], graveyardCards: [], exileCards: [], battlefieldCards: [pendant],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const activated = activateLandAbility([owner, controller], turn, 2, pendant.id, 0)
    expect(activated, JSON.stringify(activated)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([owner, controller], turn)).toMatchObject({ ok: true,
      pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ chooserSeatId: 2 })
    expect(resolvePendingKeywordChoice([owner, controller], turn, 2,
      { value: 'pendant-controller-land' }).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1 })
    expect(resolvePendingKeywordChoice([owner, controller], turn, 1,
      { value: 'pendant-owner-land' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(owner.handCards).toContainEqual(expect.objectContaining({ id: 'pendant-owner-draw' }))
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'pendant-controller-draw' }))
    expect(owner.battlefieldCards).toContainEqual(expect.objectContaining({ id: 'pendant-owner-land' }))
    expect(controller.battlefieldCards).toContainEqual(expect.objectContaining({ id: 'pendant-controller-land' }))
    expect(owner.battlefieldCards.find((card) => card.id === 'pendant-owner-land').rotation).toBe(0)
  })

  it('lets Pendant of Prosperity’s controller choose an opponent to gain control on entry', () => {
    const pendant = artifact('Pendant of Prosperity', "This artifact enters under the control of an opponent of your choice. {2}, {T}: Draw a card, then you may put a land card from your hand onto the battlefield. This artifact's owner draws a card, then that player may put a land card from their hand onto the battlefield.")
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [pendant] }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const entry = { type: 'permanent-entered', cardId: pendant.id, seatId: opponent.id }
    expect(queueTriggeredAbilities([player, opponent], turn, [entry],
      getBattlefieldTriggeredAbilities([player, opponent], [entry], turn))).toBe(1)
    // The only opponent is chosen without a prompt.
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice ?? null).toBeNull()
    expect(player.battlefieldCards).toContain(pendant)
    expect(opponent.battlefieldCards).not.toContain(pendant)
  })

  it('grants Requiem Monolith’s damage trigger to a creature and resolves its controller damage choice', () => {
    const monolith = artifact('Requiem Monolith', '{T}: Until end of turn, target creature gains "Whenever this creature is dealt damage, you draw that many cards and lose that much life." That creature\'s controller may have this artifact deal 1 damage to it. Activate only as a sorcery.')
    const creature: any = { id: 'requiem-creature', type_line: 'Creature', rotation: 0 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'requiem-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [monolith, creature],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const activation = activateLandAbility([player], turn, 1, monolith.id, 0, creature.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: player.id,
      decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice([player], turn, player.id, { value: 'yes' }).ok).toBe(true)
    expect(creature.damageMarked).toBe(1)
    const damage = { type: 'damage-dealt', sourceCardId: monolith.id, targetCardId: creature.id,
      targetIsCreature: true, amount: 1, seatId: player.id }
    expect(queueTriggeredAbilities([player], turn, [damage],
      getBattlefieldTriggeredAbilities([player], [damage], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'requiem-draw' }))
    expect(player.lifeTotal).toBe(39)
  })

  it('replaces Ring of Ma’rûf’s next draw with a card owned outside the game', () => {
    const ring = artifact("Ring of Ma'rûf", '{5}, {T}, Exile this artifact: The next time you would draw a card this turn, instead put a card you own from outside the game into your hand.')
    const outside = { id: 'ring-sideboard-card', name: 'Sideboard Card', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'ring-draw-bottom' }, { id: 'ring-draw' }], sideboard: [outside], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [ring],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, ring.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(hasPlayerEffect(turn, 'drawFromOutsideGame', 1)).toBe(true)
    expect(player.exileCards).toContain(ring)
    expect(executeRuleInstruction([player], turn, { controllerSeatId: 1 },
      compiled({ type: 'drawCards', seatId: 'controller', count: 2 }), [])).toBeNull()
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'chooseOption', options: [expect.objectContaining({ value: outside.id })] } })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: outside.id }).ok).toBe(true)
    expect(player.handCards).toContain(outside)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'ring-draw' }))
    expect(player.mainDeck).toContainEqual(expect.objectContaining({ id: 'ring-draw-bottom' }))
    expect(player.sideboard).toHaveLength(0)
    expect(hasPlayerEffect(turn, 'drawFromOutsideGame', 1)).toBe(false)
  })

  it('implements all five Staff of Domination abilities', () => {
    const staff = artifact('Staff of Domination', '{1}: Untap this artifact. {2}, {T}: You gain 1 life. {3}, {T}: Untap target creature. {4}, {T}: Tap target creature. {5}, {T}: Draw a card.')
    const creature: any = { id: 'staff-creature', name: 'Creature', type_line: 'Creature', rotation: 90 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'staff-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [staff, creature],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 18 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    staff.rotation = 90
    for (const [index, targetId] of [[0, undefined], [1, undefined], [0, undefined],
      [2, creature.id], [0, undefined], [3, creature.id], [0, undefined], [4, undefined]]) {
      const activation = activateLandAbility([player], turn, 1, staff.id, index, targetId)
      expect(activation, `ability ${index}: ${activation.error}`).toMatchObject({ ok: true })
      expect(resolveTopOfStack([player], turn).ok).toBe(true)
    }
    expect(player.lifeTotal).toBe(41)
    expect(creature.rotation).toBe(90)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'staff-draw' }))
    expect(player.manaCounters.colorless).toBe(0)
  })
})
