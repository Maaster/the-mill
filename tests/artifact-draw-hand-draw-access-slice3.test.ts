import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { compiled, legacy } from './support/compiled'
import { loadCommanderCardMap } from './support/game-fixtures'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition, getMaximumHandSize, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { activateLandAbility, castSpell, playBasicLand, queueTriggeredAbilities, resolvePendingKeywordChoice,
  resolveTopOfStack } from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { advanceCombatStep, advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { destroyPermanentForRules, performDrawEvent } from '../server/rules-state.mjs'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact draw and extra-card access slice 3', () => {
  it("implements Urza's Blueprints Echo payment and tap-to-draw ability", () => {
    const blueprints = artifact("Urza's Blueprints", 'Echo {6}\n{T}: Draw a card.')
    blueprints.keywords = ['Echo']
    blueprints.keywordCosts = { Echo: { generic: 6 } }
    blueprints.echoDue = true
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'blueprints-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [blueprints], manaCounters: { white: 0, blue: 0, black: 0,
        red: 0, green: 0, colorless: 6 } }
    const turn: any = { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'untap', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const upkeep = advanceCombatStep([player], turn, getBattlefieldTriggeredAbilities)
    expect(upkeep.queuedTriggerCount).toBe(1)
    const paymentChoice = resolveTopOfStack([player], upkeep.turnState, getBattlefieldTriggeredAbilities)
    expect(paymentChoice.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'payCost', mana: { generic: 6 } } })
    player.manaCounters.colorless = 6
    const paid = resolvePendingKeywordChoice([player], paymentChoice.turnState, 1, { value: 'pay' })
    expect(paid.ok, paid.error).toBe(true)
    expect(paid.turnState.stack).toHaveLength(0)
    expect(player.battlefieldCards).toContain(blueprints)
    const ability = getCardActivatedAbilityDefinition(blueprints)?.activatedAbilities?.[0]
    expect(ability?.instructions).toEqual([compiled({ type: 'drawCards', seatId: 'controller', count: 1 })])
    expect(activateLandAbility([player], paid.turnState, 1, blueprints.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], paid.turnState).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'blueprints-draw' }))
  })

  it('compiles Tower of Fortunes\' four-card draw activation', () => {
    expect(getCardActivatedAbilityDefinition(artifact('Tower of Fortunes',
      '{8}, {T}: Draw four cards.'))?.activatedAbilities?.[0])
      .toMatchObject({ instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 4 })] })
  })

  it('compiles The One Ring\'s burden-counter draw sequence', () => {
    expect(getCardActivatedAbilityDefinition(artifact('The One Ring',
      '{T}: Put a burden counter on The One Ring, then draw a card for each burden counter on The One Ring.'))
      ?.activatedAbilities?.[0]?.instructions).toEqual([
      legacy({ type: 'addCounter', targetCardId: 'sourceCard', counterType: 'burden', amount: 1 }),
      compiled({ type: 'drawCards', seatId: 'controller',
        count: { kind: 'sourceCounterCountAtResolution', counterType: 'burden' } }),
    ])
  })

  it('compiles The Magic Mirror upkeep counter and draw sequence', () => {
    expect(getCardRuleDefinition(artifact('The Magic Mirror',
      'At the beginning of your upkeep, put a knowledge counter on The Magic Mirror, then draw a card for each knowledge counter on The Magic Mirror.'))
      ?.triggeredAbilities?.[0]?.instructions).toEqual([
      legacy({ type: 'addCounter', targetCardId: 'sourceCard', counterType: 'knowledge', amount: 1 }),
      // The knowledge counters are counted with last-known information (#335:
      // the Oracle-line trigger; the name branch's second copy is gone).
      compiled({ type: 'drawCards', seatId: 'controller',
        count: { kind: 'sourceCounterCount', counterType: 'knowledge' } }),
    ])
  })

  it('compiles a simple artifact enter draw trigger', () => {
    expect(getCardRuleDefinition(artifact("Tsabo's Web",
      'When this artifact enters, draw a card.'))?.triggeredAbilities)
      .toContainEqual(expect.objectContaining({ eventType: 'permanent-entered',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] }))
  })

  it('lets Urza’s Miter controller pay three to draw when another artifact dies', () => {
    const miter = artifact("Urza's Miter", "Whenever an artifact you control is put into a graveyard from the battlefield, if it wasn't sacrificed, you may pay {3}. If you do, draw a card.")
    expect(getCardRuleDefinition(miter)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-destroyed',
        filterEventController: 'controller', filterDestination: 'graveyard',
        filterTypeLineIncludes: 'Artifact', instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ do: 'payCost', mana: {"generic":3}, then: [expect.objectContaining({"op":"draw"})] })]) })] }),
      expect.objectContaining({ eventType: 'creature-died',
        filterEventController: 'controller', filterDestination: 'graveyard',
        filterTypeLineIncludes: 'Artifact', instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([expect.objectContaining({ do: 'payCost', mana: {"generic":3}, then: [expect.objectContaining({"op":"draw"})] })]) })] }),
    ]))
  })

  it('triggers Urza\'s Miter for a destroyed artifact creature and allows its optional payment', () => {
    const miter = artifact("Urza's Miter", "Whenever an artifact you control is put into a graveyard from the battlefield, if it wasn't sacrificed, you may pay {3}. If you do, draw a card.")
    const artifactCreature = { id: 'artifact-creature', name: 'Artifact Creature',
      type_line: 'Artifact Creature — Golem', power: 2, toughness: 2, ownerSeatId: 1 }
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'miter-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [miter, artifactCreature], manaCounters: { white: 0, blue: 0,
        black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const death = destroyPermanentForRules([player], turn, artifactCreature.id)
    expect(death?.event.type).toBe('creature-died')
    expect(queueTriggeredAbilities([player], turn, [death.event],
      flatBattlefieldTriggers([player], [death.event], turn))).toBe(1)
    const trigger = resolveTopOfStack([player], turn)
    expect(trigger.turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1, decision: { type: 'payCost' } })
    const paid = resolvePendingKeywordChoice([player], trigger.turnState, 1, { value: 'pay' })
    expect(paid.ok, paid.error).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'miter-draw' }))
  })

  it('keeps lands with nonmana abilities tapped under Tsabo’s Web', () => {
    const land = { id: 'utility-land', name: 'Utility Land', type_line: 'Land',
      oracle_text: '{2}, {T}: Draw a card.', rotation: 90 }
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, battlefieldCards: [land],
      handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      battlefieldCards: [artifact("Tsabo's Web", "When this artifact enters, draw a card.\nEach land with an activated ability that isn't a mana ability doesn't untap during its controller's untap step.")],
      handCards: [], graveyardCards: [], exileCards: [], mainDeck: [] }
    advanceTurnWithCombat([player, opponent], { turnNumber: 1, activeSeatId: 2,
      rulesEnabled: true, step: 'endStep', stack: [], continuousEffects: [], replacementEffects: [] })
    expect(land.rotation).toBe(90)
  })

  it('exiles the targeted player’s graveyard and draws for Stone of Erech', () => {
    const stone = artifact('Stone of Erech', 'If a creature an opponent controls would die, exile it instead. {2}, {T}, Sacrifice Stone of Erech: Exile target player’s graveyard. Draw a card.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'stone-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [stone], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [{ id: 'opponent-grave-card' }], exileCards: [], battlefieldCards: [] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, stone.id, 0,
      undefined, undefined, opponent.id).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(opponent.graveyardCards).toHaveLength(0)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: 'opponent-grave-card' }))
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'stone-draw' }))
  })

  it('replaces an opponent creature death with exile while Stone of Erech remains', () => {
    const stone = artifact('Stone of Erech', "If a creature an opponent controls would die, exile it instead.\n{2}, {T}, Sacrifice Stone of Erech: Exile target player's graveyard. Draw a card.")
    const opponentCreature = { id: 'opponent-creature', type_line: 'Creature', ownerSeatId: 2 }
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [stone] }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [opponentCreature] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
      continuousEffects: [], replacementEffects: [] }
    expect(destroyPermanentForRules([controller, opponent], turn, opponentCreature.id)?.destination)
      .toBe('exile')
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: opponentCreature.id }))
    expect(opponent.graveyardCards).toHaveLength(0)
  })

  it('only offers Symmetry Matrix’s paid draw for a creature with equal power and toughness', () => {
    const matrix = artifact('Symmetry Matrix', 'Whenever a creature you control with power equal to its toughness enters, you may pay {1}. If you do, draw a card.')
    const evenCreature = { id: 'matrix-even', type_line: 'Creature', power: 2, toughness: 2 }
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'matrix-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [matrix, evenCreature], manaCounters: { white: 0, blue: 0, black: 0,
        red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'permanent-entered', cardId: evenCreature.id, seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'pay' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'matrix-draw' }))
  })

  it('sacrifices a creature to Witch\'s Cauldron for life and a card', () => {
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'drawn', name: 'Drawn card', type_line: 'Sorcery' }],
      handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [artifact("Witch's Cauldron",
        '{1}{B}, {T}, Sacrifice a creature: You gain 1 life and draw a card.'),
      { id: 'creature', name: 'Creature', type_line: 'Creature' }],
      manaCounters: { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, "Witch's Cauldron", 0,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['creature']).ok).toBe(true)
    expect(player.graveyardCards).toContainEqual(expect.objectContaining({ id: 'creature' }))
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(41)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'drawn' }))
  })

  it('implements Tamiyo’s Logbook artifact discount and Tapestry’s noncreature-spell gate', () => {
    const logbook = artifact("Tamiyo's Logbook", '{5}{U}, {T}: Draw a card. This ability costs {1} less to activate for each other artifact you control.')
    const tapestry = artifact('Tapestry of the Ages', '{2}, {T}: Draw a card. Activate only if you\'ve cast a noncreature spell this turn.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'tapestry-draw' }, { id: 'logbook-draw' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [logbook, tapestry,
        { id: 'other-artifact', type_line: 'Artifact' }],
      manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 5 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [],
      replacementEffects: [] }
    const tapestryAbility = getCardActivatedAbilityDefinition(tapestry)?.activatedAbilities?.[0]
    expect(tapestryAbility).toMatchObject({ requiresNoncreatureSpellCastThisTurn: true })
    expect(activateLandAbility([player], turn, 1, tapestry.id, 0).ok).toBe(false)
    expect(activateLandAbility([player], turn, 1, logbook.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'logbook-draw' }))
    turn.noncreatureSpellCastSeatIdsThisTurn = [1]
    expect(activateLandAbility([player], turn, 1, tapestry.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'tapestry-draw' }))
  })

  it('adds page counters for a commander event and spends one to draw with Tome of Legends', () => {
    const tome = artifact('Tome of Legends', '{1}, {T}, Remove a page counter from this artifact: Draw a card. Whenever your commander enters or attacks, put a page counter on this artifact.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'tome-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [tome], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const commanderEvent = { type: 'commander-entered', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [commanderEvent],
      flatBattlefieldTriggers([player], [commanderEvent], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(tome.pageCounters).toBe(1)
    expect(activateLandAbility([player], turn, 1, tome.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(tome.pageCounters ?? 0).toBe(0)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'tome-draw' }))
  })

  it('uses Trigon of Thought charge counters to draw cards', () => {
    const trigon = artifact('Trigon of Thought', 'Trigon of Thought enters the battlefield with three charge counters on it. {U}{U}, {T}: Put a charge counter on Trigon of Thought. {2}, {T}, Remove a charge counter from Trigon of Thought: Draw a card.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'trigon-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [trigon], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    trigon.chargeCounters = 3
    expect(activateLandAbility([player], turn, 1, trigon.id, 1).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(trigon.chargeCounters).toBe(2)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'trigon-draw' }))
  })

  it('reduces Waterbending Scroll’s activation cost by the Islands controlled', () => {
    const scroll = artifact('Waterbending Scroll', '{6}, {T}: Draw a card. This ability costs {1} less to activate for each Island you control.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'scroll-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [scroll, ...Array.from({ length: 5 }, (_, index) => ({
        id: `island-${index}`, type_line: 'Land — Island',
      }))], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, scroll.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'scroll-draw' }))
  })

  it('implements The One Ring burden growth, scaled draw, and upkeep life loss', () => {
    const ring = artifact('The One Ring', 'Indestructible\nAt the beginning of your upkeep, you lose 1 life for each burden counter on The One Ring.\n{T}: Put a burden counter on The One Ring, then draw a card for each burden counter on The One Ring.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'ring-card-one' }, { id: 'ring-card-two' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [ring],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, ring.id, 0).ok).toBe(true)
    const ringResolution = resolveTopOfStack([player], turn)
    expect(ringResolution.ok).toBe(true)
    expect(ring.counters?.burden ?? ring.burdenCounters).toBe(1)
    expect(player.handCards).toHaveLength(1)
    expect(getCardRuleDefinition(ring)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'upkeep-begins' }),
    ]))
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [upkeep],
      flatBattlefieldTriggers([player], [upkeep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(39)
    expect(getCardActivatedAbilityDefinition(ring)?.activatedAbilities?.[0]?.instructions?.every(isValidRuleInstruction)).toBe(true)
  })

  it('replaces draws with face-up exile under Uba Mask and allows those cards to be cast this turn', () => {
    const mask = artifact('Uba Mask', 'If a player would draw a card, that player exiles that card face up instead.\nEach player may play lands and cast spells from among cards they exiled with this artifact this turn.')
    const exiledArtifact = { id: 'uba-mask-card', name: 'Exiled Artifact', type_line: 'Artifact',
      mana_cost: '', cmc: 0, ownerSeatId: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [exiledArtifact],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [mask],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    refreshBattlefieldRuleEffects([player], turn)
    const draw = performDrawEvent([player], turn, player.id, 1)
    expect(draw.ok).toBe(true)
    expect(player.handCards).toHaveLength(0)
    expect(player.exileCards).toContainEqual(expect.objectContaining({ id: exiledArtifact.id,
      faceUp: true, ubaMaskPermissionTurnNumber: 3 }))
    expect(player.mainDeck).toHaveLength(0)
    const cast = castSpell([player], turn, 1, exiledArtifact.id,
      getCardSpellDefinition(exiledArtifact) ?? { speed: 'sorcery', permanentType: 'artifact',
        manaCost: { generic: 0 }, instructions: [] },
      {}, [], { sourceZone: 'ubaMask' })
    expect(cast.ok, cast.error).toBe(true)
    expect(player.exileCards).toHaveLength(0)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.battlefieldCards).toContainEqual(expect.objectContaining({ id: exiledArtifact.id }))
    const exiledLand = { id: 'uba-mask-land', name: 'Forest', type_line: 'Basic Land — Forest',
      ownerSeatId: 1, ubaMaskPermissionTurnNumber: 3, faceUp: true }
    player.exileCards.push(exiledLand)
    const playedLand = playBasicLand([player], turn, 1, exiledLand.id, { sourceZone: 'ubaMask' })
    expect(playedLand.ok, playedLand.error).toBe(true)
    expect(player.battlefieldCards).toContainEqual(expect.objectContaining({ id: exiledLand.id }))
  })

  it('implements Wedding Ring copy creation and mirrored opponent-turn draw and life gain', () => {
    const ring = artifact('Wedding Ring', 'When this artifact enters, if it was cast, target opponent creates a token that\'s a copy of it.\nWhenever an opponent who controls an artifact named Wedding Ring draws a card during their turn, you draw a card.\nWhenever an opponent who controls an artifact named Wedding Ring gains life during their turn, you gain that much life.')
    const controller = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'mirror-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [ring] }
    const opponentRing = { ...ring, id: 'opponent-ring', ownerSeatId: 2, isToken: true }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 20,
      mainDeck: [{ id: 'opponent-card' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [opponentRing] }
    const seats = [controller, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const entry = { type: 'permanent-entered', cardId: ring.id, seatId: 1, wasCast: true }
    expect(queueTriggeredAbilities(seats, turn, [entry], flatBattlefieldTriggers(seats, [entry], turn))).toBe(1)
    resolveTopOfStack(seats, turn)
    expect(triggerTargetView(turn)).toMatchObject({ kind: 'triggerTarget', candidateSeatIds: [2] })
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).toContainEqual(expect.objectContaining({ name: 'Wedding Ring', isToken: true }))

    turn.activeSeatId = 2
    const draw = { type: 'card-drawn', seatId: 2, cardId: 'opponent-card' }
    expect(queueTriggeredAbilities(seats, turn, [draw], flatBattlefieldTriggers(seats, [draw], turn))).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.handCards).toContainEqual(expect.objectContaining({ id: 'mirror-draw' }))
    const life = { type: 'life-changed', seatId: 2, delta: 4 }
    expect(queueTriggeredAbilities(seats, turn, [life], flatBattlefieldTriggers(seats, [life], turn))).toBe(1)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(controller.lifeTotal).toBe(44)

    turn.activeSeatId = 1
    const ownTurnDraw = { type: 'card-drawn', seatId: 2, cardId: 'not-this-turn' }
    expect(queueTriggeredAbilities(seats, turn, [ownTurnDraw], flatBattlefieldTriggers(seats, [ownTurnDraw], turn))).toBe(0)
  })

  it('lets Well of Lost Dreams pay up to life gained for cards', () => {
    const well = artifact('Well of Lost Dreams', 'Whenever you gain life, you may pay {X}, where X is less than or equal to the amount of life you gained. If you do, draw X cards.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 43,
      mainDeck: [{ id: 'well-one' }, { id: 'well-two' }, { id: 'well-three' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [well],
      manaCounters: { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardRuleDefinition(well)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'life-changed', requiresEventLifeGain: true }),
    ]))
    expect(isValidRuleInstruction(getCardRuleDefinition(well)?.triggeredAbilities?.[0]?.instructions?.[0])).toBe(true)
    const gain = { type: 'life-changed', seatId: 1, delta: 3 }
    const definitions = flatBattlefieldTriggers([player], [gain], turn)
    expect(definitions).toEqual(expect.arrayContaining([expect.objectContaining({ eventType: 'life-changed', requiresEventLifeGain: true })]))
    expect(queueTriggeredAbilities([player], turn, [gain], definitions)).toBe(1)
    const pending = resolveTopOfStack([player], turn)
    // Two mana is available, so X can be 1 or 2.
    expect(pending.turnState.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual(['decline', '1', '2'])
    expect(resolvePendingKeywordChoice([player], pending.turnState, 1, { value: '2' }).ok).toBe(true)
    expect(pending.turnState.stack).toHaveLength(0)
    expect(player.handCards).toHaveLength(2)
  })

  it('makes Eye of Malcator a 4/4 only when another artifact enters', () => {
    const eye = artifact('Eye of Malcator', 'Whenever another artifact enters the battlefield under your control, Eye of Malcator becomes a 4/4 Phyrexian Eye artifact creature until end of turn.')
    const other = artifact('Other Artifact', '')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [eye, other] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const entry = { type: 'permanent-entered', cardId: other.id, seatId: 1, typeLine: 'Artifact' }
    expect(queueTriggeredAbilities([player], turn, [entry], flatBattlefieldTriggers([player], [entry], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(deriveCardCharacteristics(eye, turn.continuousEffects, [player], turn)).toMatchObject({
      typeLine: expect.stringContaining('Phyrexian Eye'), power: 4, toughness: 4,
    })
    expect(turn.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: eye.id, duration: 'untilEndOfTurn',
    }))
  })

  it('lets Lifecrafter’s Bestiary pay green to draw on creature casts', () => {
    const bestiary = artifact('Lifecrafter’s Bestiary', 'At the beginning of your upkeep, scry 1.\nWhenever you cast a creature spell, you may pay {G}. If you do, draw a card.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'bestiary-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [bestiary], manaCounters: { white: 0, blue: 0, black: 0,
        red: 0, green: 1, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const cast = { type: 'spell-cast', seatId: 1, typeLine: 'Creature — Elf', cardId: 'elf-spell' }
    expect(queueTriggeredAbilities([player], turn, [cast], flatBattlefieldTriggers([player], [cast], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).turnState.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'payCost' } })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'pay' }).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'bestiary-draw' }))
  })

  it('grants The One Ring protection only when cast and expires it on its controller next turn', () => {
    const ring = artifact('The One Ring', 'Indestructible\nWhen The One Ring enters, if you cast it, you gain protection from everything until your next turn.\nAt the beginning of your upkeep, you lose 1 life for each burden counter on The One Ring.\n{T}: Put a burden counter on The One Ring, then draw a card for each burden counter on The One Ring.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [ring] }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const ability = getCardRuleDefinition(ring)?.triggeredAbilities?.find((item) =>
      item.eventType === 'permanent-entered')
    expect(ability).toMatchObject({ filterCardId: 'sourceCard', requiresEventWasCast: true })
    const notCast = { type: 'permanent-entered', cardId: ring.id, seatId: 1, wasCast: false }
    expect(queueTriggeredAbilities(seats, turn, [notCast],
      flatBattlefieldTriggers(seats, [notCast], turn))).toBe(0)
    const cast = { type: 'permanent-entered', cardId: ring.id, seatId: 1, wasCast: true }
    expect(queueTriggeredAbilities(seats, turn, [cast],
      flatBattlefieldTriggers(seats, [cast], turn))).toBe(1)
    const resolved = resolveTopOfStack(seats, turn)
    expect(resolved.ok).toBe(true)
    expect(resolved.turnState.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: ring.id, duration: 'untilControllerNextTurn', expiresForSeatId: 1,
      grantedAtTurnNumber: 1,
      operation: { type: 'addKeyword', keyword: 'Protection from everything' },
    }))
    expect(deriveCardCharacteristics(ring, resolved.turnState.continuousEffects, seats, resolved.turnState).keywords)
      .toContain('Protection from everything')
    const opponentTurn = advanceTurnWithCombat(seats, { ...resolved.turnState, step: 'endStep' })
    expect(opponentTurn.continuousEffects).toContainEqual(expect.objectContaining({ targetCardId: ring.id }))
    const controllerNextTurn = advanceTurnWithCombat(seats, { ...opponentTurn, step: 'endStep' })
    expect(controllerNextTurn.continuousEffects).not.toContainEqual(expect.objectContaining({
      targetCardId: ring.id, operation: { type: 'addKeyword', keyword: 'Protection from everything' },
    }))
  })

  it('implements Immortal Sun and Magic Mirror draw-step/upkeep counters and passive rules', async () => {
    // The catalog cards as a game has them (their real, multi-line Oracle text).
    const catalog = await loadCommanderCardMap(['The Immortal Sun', 'The Magic Mirror'])
    const sun = { ...catalog.get('The Immortal Sun')!, id: 'The Immortal Sun', rotation: 0 } as any
    const mirror = { ...catalog.get('The Magic Mirror')!, id: 'The Magic Mirror', rotation: 0 } as any
    expect(getCardRuleDefinition(sun)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'draw-step-begins', instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })] }),
    ]))
    expect(getCardRuleDefinition(sun)?.continuousEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetSelector: 'creaturesYouControl', operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 } }),
    ]))
    expect(getCardRuleDefinition(mirror)).toMatchObject({ noMaximumHandSize: true,
      spellCostReductions: [expect.objectContaining({ spellType: 'instantOrSorcery', genericPerInstantSorceryInGraveyard: 1 })] })
    expect(getCardRuleDefinition(mirror)?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'upkeep-begins' }),
    ]))
    const owner = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'mirror-one' }, { id: 'mirror-two' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [mirror] }
    const turn: any = { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const upkeep = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities([owner], turn, [upkeep],
      flatBattlefieldTriggers([owner], [upkeep], turn))).toBe(1)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect(mirror.knowledgeCounters).toBe(1)
    expect(owner.handCards).toHaveLength(1)
  })

  it('boosts creatures and forbids loyalty activations under The Immortal Sun', () => {
    const sun = artifact('The Immortal Sun', 'Players can\'t activate planeswalkers\' loyalty abilities. At the beginning of your draw step, draw an additional card. Spells you cast cost {1} less to cast. Creatures you control get +1/+1.')
    const creature = { id: 'sun-creature', type_line: 'Creature', power: 2, toughness: 2 }
    const walker = { id: 'sun-walker', name: 'The Aetherspark',
      type_line: 'Legendary Artifact Planeswalker', mana_cost: '{4}', cmc: 4,
      colors: [], keywords: [], keywordValues: {}, oracle_text: '' }
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [sun, creature, walker] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    refreshBattlefieldRuleEffects([player], turn)
    expect(deriveCardCharacteristics(creature, turn.continuousEffects, [player], turn).power).toBe(3)
    expect(activateLandAbility([player], turn, 1, walker.id, 0)).toMatchObject({ ok: false,
      error: expect.stringContaining('loyalty abilities cannot be activated') })
  })

  it('sets The Ten Rings maximum hand size to ten and draws to ten at end step', () => {
    const rings = artifact('The Ten Rings', 'Your maximum hand size is ten.\nAt the beginning of your end step, if you have fewer than ten cards in hand, draw cards equal to the difference.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: Array.from({ length: 3 }, (_, index) => ({ id: `ten-rings-${index}` })),
      handCards: Array.from({ length: 7 }, (_, index) => ({ id: `hand-${index}` })),
      graveyardCards: [], exileCards: [], battlefieldCards: [rings] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'endStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardRuleDefinition(rings)).toMatchObject({ maximumHandSize: 10 })
    expect(getMaximumHandSize([player], 1)).toBe(10)
    const event = { type: 'end-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toHaveLength(10)
  })

  it('draws with Well of Discovery only when its controller has no untapped lands', () => {
    const well = artifact('Well of Discovery', 'At the beginning of your end step, if you control no untapped lands, draw a card.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'well-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [well, { id: 'tapped-land', type_line: 'Land', rotation: 90 }] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'endStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'end-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'well-draw' }))
  })

  it('lets any player pay two to use Well of Knowledge during a draw step', () => {
    const well = artifact('Well of Knowledge', '{2}: Draw a card. Any player may activate this ability but only during their draw step.')
    const owner = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [well] }
    const player = { id: 2, resumeToken: 'seat-2', lifeTotal: 40,
      mainDeck: [{ id: 'knowledge-draw' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 2, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'drawStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([owner, player], turn, 2, well.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([owner, player], turn).ok).toBe(true)
    expect(player.handCards).toContainEqual(expect.objectContaining({ id: 'knowledge-draw' }))
  })

  it('orders the hand onto the bottom of the library for Teferi’s Puzzle Box', () => {
    const puzzleBox = artifact("Teferi's Puzzle Box", 'At the beginning of each player\'s draw step, that player puts the cards in their hand on the bottom of their library in any order, then draws that many cards.')
    const first = { id: 'first', name: 'First' }
    const second = { id: 'second', name: 'Second' }
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'top', name: 'Top card' }], handCards: [first, second],
      graveyardCards: [], exileCards: [], battlefieldCards: [puzzleBox] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'drawStep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const event = { type: 'draw-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [event],
      flatBattlefieldTriggers([player], [event], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    expect(resolvePendingKeywordChoice([player], turn, 1, { values: ['second', 'first'] }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.handCards.map((card) => card.id)).toEqual(['top', 'first'])
    expect(player.mainDeck.map((card) => card.id)).toEqual(['second'])
  })

  it('draws for The Endstone land and spell plays, then sets life to half the starting total', () => {
    const endstone = artifact('The Endstone', 'Whenever you play a land or cast a spell, draw a card.\nAt the beginning of your end step, your life total becomes half your starting life total, rounded up.')
    const player = { id: 1, resumeToken: 'seat-1', lifeTotal: 31, startingLifeTotal: 40,
      mainDeck: [{ id: 'spell-draw' }, { id: 'land-draw' }], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [endstone] }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    for (const event of [{ type: 'spell-cast', seatId: 1 }, { type: 'land-played', seatId: 1 }]) {
      expect(queueTriggeredAbilities([player], turn, [event],
        flatBattlefieldTriggers([player], [event], turn))).toBe(1)
      expect(resolveTopOfStack([player], turn).ok).toBe(true)
    }
    expect(player.handCards).toHaveLength(2)
    turn.step = 'endStep'
    const endStep = { type: 'end-step-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [endStep],
      flatBattlefieldTriggers([player], [endStep], turn))).toBe(1)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(20)
  })
})
