import { describe, expect, it } from 'vitest'
import { compiled, legacy, entryChoice, animated } from './support/compiled'
import { getCardActivatedAbilityDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateLandAbility, castSpell, queueTriggeredAbilities, resolvePendingKeywordChoice,
  resolveTopOfStack, playBasicLand } from '../server/rules-engine.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { shouldRevealFaceDownCreatureIdentityToSeat } from '../server/table-view.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'
import { performDrawEvent } from '../server/rules-state.mjs'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact scry, surveil, and top-card selection slice 1', () => {
  it.each([
    ['Crystal Ball', '{1}, {T}: Scry 2.'],
    ['Darksteel Pendant', '{1}, {T}: Scry 1.'],
  ])('compiles %s fixed scry activation', (name, oracle) => {
    expect(getCardActivatedAbilityDefinition(artifact(name, oracle))?.activatedAbilities?.[0])
      .toMatchObject({ instructions: [legacy({ type: 'scry', seatId: 'controller' })] })
  })

  it('lets Lens of Clarity expose only opponents’ face-down creature identities to its controller', () => {
    const lens = artifact('Lens of Clarity', "You may look at the top card of your library and at face-down creatures you don't control any time.")
    const viewer = { id: 1, battlefieldCards: [lens] }
    const opponent = { id: 2, battlefieldCards: [] }
    const faceDown = { isMorphedFaceDown: true }
    expect(getCardRuleDefinition(lens)).toMatchObject({ topOfLibraryLook: true,
      lookAtOpponentsFaceDownCreatures: true })
    expect(shouldRevealFaceDownCreatureIdentityToSeat(viewer, opponent, faceDown)).toBe(true)
    expect(shouldRevealFaceDownCreatureIdentityToSeat(opponent, viewer, faceDown)).toBe(false)
    expect(shouldRevealFaceDownCreatureIdentityToSeat(viewer, opponent, {})).toBe(false)
  })

  it("exiles the top card with Kayla's Music Box and grants a normal play permission until end of turn", () => {
    const oracle = "{W}, {T}: Look at the top card of your library, then exile it face down. (You may look at it any time.)\n{T}: Until end of turn, you may play cards you own exiled with Kayla's Music Box."
    const box = artifact("Kayla's Music Box", oracle)
    const card = { id: 'kayla-exile', name: 'Exiled Spell', type_line: 'Sorcery',
      mana_cost: '{U}', cmc: 1, colors: ['U'], keywords: [], oracle_text: 'Draw a card.' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [card], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [box],
      manaCounters: { white: 1, blue: 1, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardRuleDefinition(box)?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility([player], turn, 1, box.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.exileCards[0]).toMatchObject({ id: card.id, faceDown: true, exiledWithCardId: box.id })
    box.rotation = 0
    const grantPlayPermission = activateLandAbility([player], turn, 1, box.id, 1)
    expect(grantPlayPermission.error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.exileCards[0].landImpulsePermission).toMatchObject({
      controllerSeatId: 1, sourceCardId: box.id, kind: 'play',
      duration: 'endOfCurrentTurn', grantedAtTurnNumber: 1,
    })
    expect(castSpell([player], turn, 1, card.id, getCardSpellDefinition(card), {}, [],
      { sourceZone: 'landImpulse' }).ok).toBe(true)
    expect(player.manaCounters.blue).toBe(0)
    expect(player.exileCards).toHaveLength(0)
    expect(turn.stack).toHaveLength(1)
  })

  it('lets Bison Whistle choose a Bison battlefield entry or a creature-to-hand reveal', () => {
    const whistle = artifact('Bison Whistle', '{1}, {T}: Look at the top card of your library. If it\'s a Bison card, you may put it onto the battlefield. If it\'s a creature card, you may reveal it and put it into your hand. Otherwise, you may put it into your graveyard.')
    const runChoice = (topCard: Record<string, unknown>, choice: string) => {
      const source = { ...whistle, id: `whistle-${topCard.id}` }
      const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30,
        mainDeck: [topCard], handCards: [], graveyardCards: [], exileCards: [],
        battlefieldCards: [source],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
      const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
        step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
      expect(activateLandAbility([player], turn, 1, source.id, 0).ok).toBe(true)
      const prompted = resolveTopOfStack([player], turn)
      expect(prompted).toMatchObject({ ok: true, pendingKeywordChoice: true })
      const choices = turn.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value)
      expect(choices).toContain(choice)
      expect(resolvePendingKeywordChoice([player], turn, 1, { value: choice }).ok).toBe(true)
      expect(turn.stack).toHaveLength(0)
      return { player, turn, choices }
    }

    const bison = runChoice({ id: 'bison', name: 'Bison', type_line: 'Creature — Bison',
      power: '3', toughness: '3' }, 'put-bison-onto-battlefield')
    expect(bison.player.battlefieldCards.some((card) => card.id === 'bison')).toBe(true)
    expect(bison.player.mainDeck).toHaveLength(0)

    const creature = runChoice({ id: 'elf', name: 'Elf', type_line: 'Creature — Elf',
      power: '1', toughness: '1' }, 'reveal-creature-into-hand')
    expect(creature.choices).not.toContain('put-bison-onto-battlefield')
    expect(creature.player.handCards.some((card) => card.id === 'elf')).toBe(true)

    const noncreature = runChoice({ id: 'sorcery', name: 'Sorcery', type_line: 'Sorcery' },
      'put-card-into-graveyard')
    expect(noncreature.player.graveyardCards.some((card) => card.id === 'sorcery')).toBe(true)
  })

  it.each([
    ['Iron Suitcase', 'When this artifact enters, scry 2. (Look at the top two cards of your library, then put any number of them on the bottom and the rest on top in any order.)'],
    ['Eye of Malcator', 'When this artifact enters, scry 2. (Look at the top two cards of your library, then put any number of them on the bottom and the rest on top in any order.)'],
    ['Confession Dial', 'When this artifact enters, surveil 3. (Look at the top three cards of your library, then put any number of them into your graveyard and the rest on top of your library in any order.)'],
  ])('compiles %s entry selection trigger', (name, oracle) => {
    const instructionType = oracle.includes('surveil') ? 'surveil' : 'scry'
    const definition = getCardRuleDefinition(artifact(name, oracle))
    const trigger = definition?.triggeredAbilities?.find((ability) =>
      ability.eventType === 'permanent-entered' && ability.filterCardId === 'sourceCard')
    expect(trigger?.instructions).toContainEqual(legacy({
      type: instructionType, seatId: 'controller', count: instructionType === 'scry' ? 2 : 3,
    }))
    for (const instruction of trigger?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
  })

  it('compiles Lifecrafter\'s Bestiary upkeep scry', () => {
    const definition = getCardRuleDefinition(artifact("Lifecrafter's Bestiary",
      'At the beginning of your upkeep, scry 1. (Look at the top card of your library. You may put that card on the bottom.)\nWhenever you cast a creature spell, you may pay {G}. If you do, draw a card.'))
    expect(definition
      ?.triggeredAbilities).toContainEqual(expect.objectContaining({ eventType: 'upkeep-begins',
        filterEventController: 'controller',
        instructions: [legacy({ type: 'scry', seatId: 'controller', count: 1 })] }))
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast', filterSpellController: 'controller', filterEventSpellCardType: 'Creature',
      instructions: [{"type":"effectProgram","program":[{"do":"require","condition":{"playerExists":"you"},"error":"The player who may pay is no longer in the game."},{"do":"payCost","payer":"you","mana":{"green":1},"prompt":"{source}: you may pay {G}.","then":[{"op":"draw","players":"you","amount":1}]}]}],
    }))
  })

  it('compiles Gathering Stone chosen-type cost reduction and top-card triggers', () => {
    const stone = artifact('Gathering Stone', "As this artifact enters, choose a creature type.\nSpells you cast of the chosen type cost {1} less to cast.\nWhen this artifact enters and at the beginning of your upkeep, look at the top card of your library. If it's a card of the chosen type, you may reveal it and put it into your hand. If you don't put the card into your hand, you may put it into your graveyard.")
    const definition = getCardRuleDefinition(stone)
    expect(getCardSpellDefinition(stone)?.instructions)
      .toContainEqual(entryChoice('chosenCreatureType'))
    expect(definition?.spellCostReductions).toContainEqual({ spellType: 'any', generic: 1,
      requiredSourceChosenCreatureType: true })
    expect(definition?.triggeredAbilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: 'permanent-entered', filterCardId: 'sourceCard',
        instructions: [expect.objectContaining({ type: 'effectProgram' })] }),
      expect.objectContaining({ eventType: 'upkeep-begins', filterEventController: 'controller',
        instructions: [expect.objectContaining({ type: 'effectProgram' })] }),
    ]))
  })

  it('lets Gathering Stone reveal a matching top card or put any top card into the graveyard', () => {
    const stone = artifact('Gathering Stone', "As this artifact enters, choose a creature type.\nSpells you cast of the chosen type cost {1} less to cast.\nWhen this artifact enters and at the beginning of your upkeep, look at the top card of your library. If it's a card of the chosen type, you may reveal it and put it into your hand. If you don't put the card into your hand, you may put it into your graveyard.")
    stone.chosenCreatureType = 'Elf'
    const runTrigger = (top: Record<string, unknown>, choice: string,
      eventType: 'permanent-entered' | 'upkeep-begins' = 'permanent-entered') => {
      const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [top], handCards: [],
        graveyardCards: [], exileCards: [], battlefieldCards: [stone],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
      const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
        step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
      const abilities = getBattlefieldTriggeredAbilities([player])
      expect(queueTriggeredAbilities([player], turn, [eventType === 'permanent-entered'
        ? { type: eventType, cardId: stone.id, seatId: 1, typeLine: 'Artifact' }
        : { type: eventType, seatId: 1 }], abilities)).toBe(1)
      expect(resolveTopOfStack([player], turn, abilities)).toMatchObject({ ok: true,
        pendingKeywordChoice: true })
      expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
      expect(resolvePendingKeywordChoice([player], turn, 1, { value: choice })).toMatchObject({ ok: true })
      return player
    }
    const matching: any = runTrigger({ id: 'gathering-elf', name: 'Forest Elf',
      type_line: 'Creature — Elf' }, 'hand')
    expect(matching.handCards.map((card) => card.id)).toEqual(['gathering-elf'])
    expect(matching.handCount).toBe(1)
    expect(matching.deckCount).toBe(0)
    const nonmatching = runTrigger({ id: 'gathering-sorcery', name: 'Spell',
      type_line: 'Sorcery' }, 'graveyard')
    expect(nonmatching.graveyardCards.map((card) => card.id)).toEqual(['gathering-sorcery'])
    const upkeep: any = runTrigger({ id: 'gathering-upkeep-elf', name: 'Upkeep Elf',
      type_line: 'Creature — Elf' }, 'hand', 'upkeep-begins')
    expect(upkeep.handCards.map((card) => card.id)).toEqual(['gathering-upkeep-elf'])
    expect(upkeep.handCount).toBe(1)
    expect(upkeep.deckCount).toBe(0)
    const topRemains = runTrigger({ id: 'gathering-leave-top', name: 'Spell',
      type_line: 'Sorcery' }, 'leave')
    expect(topRemains.mainDeck.map((card) => card.id)).toEqual(['gathering-leave-top'])

    const stoneForCost = { ...stone, id: 'stone-for-cost', chosenCreatureType: 'Elf' }
    const elfSpell = { id: 'gathering-elf-spell', name: 'Elvish Initiate',
      type_line: 'Creature — Elf', mana_cost: '{1}{G}', cmc: 2, colors: ['G'],
      keywords: [], oracle_text: '' }
    const castingPlayer = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [],
      handCards: [elfSpell], graveyardCards: [], exileCards: [], battlefieldCards: [stoneForCost],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 } }
    const castTurn = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(castSpell([castingPlayer], castTurn, 1, elfSpell.id,
      { speed: 'sorcery', permanentType: 'creature', manaCost: { generic: 1, green: 1 },
        instructions: [] }, {}, []).ok).toBe(true)
    expect(castingPlayer.manaCounters.green).toBe(0)
    expect(castingPlayer.manaCounters.colorless).toBe(0)
  })

  it("uses Aladdin's Lamp as a one-shot X-card draw replacement", () => {
    const oracle = "{X}, {T}: The next time you would draw a card this turn, instead look at the top X cards of your library, put all but one of them on the bottom of your library in a random order, then draw a card. X can't be 0."
    const lamp = artifact("Aladdin's Lamp", oracle)
    expect(getCardRuleDefinition(lamp)?.activatedAbilities?.[0]).toMatchObject({
      manaCostX: true, minimumX: 1, tapCost: true,
      instructions: [{ type: 'effectProgram', program: [{ op: 'mark', mark: 'aladdinsLampDrawReplacement',
        player: 'you', amount: { stackX: { max: 1000 } },
        error: 'Aladdin’s Lamp requires a positive X value to create its draw replacement.' }] }],
    })
    const cards = ['old', 'bottom', 'middle', 'top'].map((id) => ({ id, name: id,
      type_line: 'Sorcery', mana_cost: '{1}', cmc: 1, colors: [], keywords: [], oracle_text: '' }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: cards,
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [lamp],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, lamp.id, 0, undefined, 2).ok).toBe(true)
    const resolvedLamp = resolveTopOfStack([player], turn)
    expect(resolvedLamp, JSON.stringify(resolvedLamp)).toMatchObject({ ok: true })
    expect(activateLandAbility([player], turn, 1, lamp.id, 0, undefined, 0).ok).toBe(false)
    turn.stack.push({ id: 'lamp-replaced-draw', kind: 'activatedAbility',
      controllerSeatId: 1, sourceCardId: 'draw-source', label: 'Draw a card',
      instructions: [compiled({ type: 'drawCards', seatId: 1, count: 1 })] })
    const draw = resolveTopOfStack([player], turn)
    expect(draw).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(turn.pendingInspectionSeatId).toBe(1)
    expect(player.pendingInspection).toBe('aladdinsLamp')
    expect(resolveInspection(player, ['top', 'bottom'], [0, 1])).toMatchObject({ ok: true,
      drawEvents: [{ type: 'card-drawn', cardId: 'top' }] })
    expect(player.handCards.map((card) => card.id)).toEqual(['top'])
    expect(player.mainDeck.map((card) => card.id)).toEqual(expect.arrayContaining(['middle', 'old', 'bottom']))
    expect(player.mainDeck).toHaveLength(3)
    expect(player.pendingInspection).toBeNull()
    expect(player.pendingAladdinsLampDraw).toBeUndefined()
    delete turn.pendingInspectionSeatId
    delete turn.pendingInspectionStackObjectId
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    const ordinaryDraw = performDrawEvent([player], turn, 1, 1)
    expect(ordinaryDraw.pendingInspectionChoice).toBeUndefined()
    expect(player.handCards).toHaveLength(2)
  })

  it('grants a legendary creature a temporary Confession Dial Escape cost and exiles three other cards', () => {
    const dial = artifact('Confession Dial', 'When this artifact enters, surveil 3.\n{T}: Target legendary creature card in your graveyard gains escape until end of turn. The escape cost is equal to its mana cost plus exile three other cards from your graveyard.')
    const creature = { id: 'dial-legend', name: 'Legendary Bear', type_line: 'Legendary Creature — Bear',
      mana_cost: '{1}{G}', cmc: 2, colors: ['G'], keywords: [], power: '2', toughness: '2',
      oracle_text: '' }
    const otherGraveyardCards = [1, 2, 3].map((n) => ({ id: `dial-cost-${n}`,
      name: `Cost ${n}`, type_line: 'Sorcery', mana_cost: '{1}', cmc: 1, oracle_text: '' }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], handCards: [],
      graveyardCards: [creature, ...otherGraveyardCards], exileCards: [], battlefieldCards: [dial],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 } }
    const turn: any = { turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, dial.id, 0, undefined, undefined, undefined,
      undefined, creature.id).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(creature).toMatchObject({ confessionDialEscapePermission: true,
      confessionDialEscapeGrantedTurnNumber: 2 })
    expect(getCardSpellDefinition(creature)).toMatchObject({ escapeCost: { generic: 1, green: 1 },
      escapeExileCount: 3 })
    const escapeCast = castSpell([player], turn, 1, creature.id, getCardSpellDefinition(creature),
      {}, [], { sourceZone: 'escape',
        escapeCardIds: otherGraveyardCards.map((card) => card.id) })
    expect(escapeCast.error).toBeUndefined()
    expect(player.exileCards.map((card) => card.id)).toEqual(otherGraveyardCards.map((card) => card.id))
    expect(player.manaCounters).toMatchObject({ green: 0, colorless: 0 })
  })

  it('lets a creature with printed Escape choose between that cost and the granted Confession Dial cost', () => {
    const creature = { id: 'native-escape', name: 'Underworld Rage-Hound',
      type_line: 'Legendary Creature — Hound', mana_cost: '{2}{R}', cmc: 3,
      colors: ['R'], keywords: ['Escape'], keywordValues: {}, keywordCosts: {},
      confessionDialEscapePermission: true, confessionDialEscapeGrantedTurnNumber: 3,
      power: '3', toughness: '1', oracle_text: '' }
    const definition = getCardSpellDefinition(creature)
    expect(definition).toMatchObject({ escapeCost: { red: 1, generic: 3 }, escapeExileCount: 5,
      confessionDialEscapeCost: { red: 1, generic: 2 }, confessionDialEscapeExileCount: 3 })
    const makePlayer = () => {
      const exileCosts = Array.from({ length: 5 }, (_, index) => ({ id: `native-cost-${index}`,
        name: `Cost ${index}`, type_line: 'Sorcery', mana_cost: '{1}', cmc: 1, oracle_text: '' }))
      const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, handCards: [],
        mainDeck: [], graveyardCards: [creature, ...exileCosts], exileCards: [], battlefieldCards: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 5, green: 0, colorless: 5 } }
      const turn: any = { turnNumber: 3, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
        step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
      return { player, turn, exileCosts }
    }
    const printed = makePlayer()
    expect(castSpell([printed.player], printed.turn, 1, creature.id, definition, {}, [], {
      sourceZone: 'escape', escapeCardIds: printed.exileCosts.map((card) => card.id),
      escapeCostChoice: 'printed',
    }).error).toBeUndefined()
    expect(printed.player.exileCards).toHaveLength(5)
    const dial = makePlayer()
    expect(castSpell([dial.player], dial.turn, 1, creature.id, definition, {}, [], {
      sourceZone: 'escape', escapeCardIds: dial.exileCosts.slice(0, 3).map((card) => card.id),
      escapeCostChoice: 'confessionDial',
    }).error).toBeUndefined()
    expect(dial.player.exileCards).toHaveLength(3)
    expect(dial.player.manaCounters).toMatchObject({ red: 4, colorless: 3 })
  })

  it('animates Eye of Malcator when another artifact enters', () => {
    const definition = getCardRuleDefinition(artifact('Eye of Malcator',
      'When this artifact enters, scry 2.\nWhenever another artifact you control enters, this artifact becomes a 4/4 Phyrexian Eye artifact creature until end of turn.'))
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered', filterEventController: 'controller',
      filterEventCardType: 'Artifact', filterOtherThanSource: true,
      instructions: [animated()],
    }))
  })

  it('reduces Mirror of Galadriel by legendary creatures and resolves its scry-draw activation', () => {
    const mirror = artifact('Mirror of Galadriel', '{5}, {T}: Scry 1, then draw a card. This ability costs {1} less to activate for each legendary creature you control.')
    const legends = Array.from({ length: 3 }, (_, index) => ({ id: `legend-${index}`,
      type_line: 'Legendary Creature — Elf', power: 2, toughness: 2 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [{ id: 'mirror-top' }],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [mirror, ...legends],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, mirror.id, 0).ok).toBe(true)
    expect(player.manaCounters.colorless).toBe(0)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(turn.pendingInspectionSeatId).toBe(1)
    expect(getCardActivatedAbilityDefinition(mirror)?.activatedAbilities?.[0])
      .toMatchObject({ genericCostReductionPerLegendary: 1,
        instructions: [legacy({ type: 'scry', count: 1 }), compiled({ type: 'drawCards', count: 1 })] })
  })

  it('animates Iron Suitcase into a 3/3 flying Construct until end of turn', () => {
    const suitcase = artifact('Iron Suitcase', 'When this artifact enters, scry 2.\n{3}: This artifact becomes a 3/3 Construct artifact creature with flying until end of turn.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [suitcase],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, suitcase.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(suitcase, turn.continuousEffects, [player], turn)
    expect(characteristics).toMatchObject({ power: 3, toughness: 3 })
    expect(characteristics.typeLine).toContain('Creature')
    expect(characteristics.keywords).toContain('Flying')
  })

  it('offers Etherwrought Page upkeep life, surveil, and opponent life-loss modes', () => {
    const page = artifact('Etherwrought Page', 'At the beginning of your upkeep, choose one —\n• You gain 2 life.\n• Surveil 1. (Look at the top card of your library. You may put it into your graveyard.)\n• Each opponent loses 1 life.')
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [page] }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 20, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const upkeep: any = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities(seats, turn, [upkeep], getBattlefieldTriggeredAbilities(seats, [upkeep], turn))).toBe(1)
    const choice = resolveTopOfStack(seats, turn)
    expect(choice.turnState.pendingKeywordChoice?.decision?.options.map((option: { value: string }) => option.value))
      .toEqual(['gain-life', 'surveil', 'opponents-lose-life'])
    expect(resolvePendingKeywordChoice(seats, turn, 1, { value: 'gain-life' }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.lifeTotal).toBe(32)
    const abilities = getCardRuleDefinition(page)?.triggeredAbilities
    expect(abilities?.[0]?.instructions?.[0]?.program?.[0]?.from?.values).toHaveLength(3)
  })

  it('lets Lunatic Pandora surveil and sacrifice to destroy a nonland permanent', () => {
    const pandora = artifact('Lunatic Pandora', '{2}, {T}: Surveil 1. (Look at the top card of your library. You may put it into your graveyard.)\n{6}, {T}, Sacrifice Lunatic Pandora: Destroy target nonland permanent.')
    const target = { id: 'pandora-target', type_line: 'Creature — Golem', power: 3, toughness: 3 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [pandora],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 6 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [target] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardActivatedAbilityDefinition(pandora)?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility(seats, turn, 1, pandora.id, 1, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.battlefieldCards).not.toContain(target)
    expect(opponent.graveyardCards).toContain(target)
  })

  it('reveals a matching creature from Herald’s Horn and reduces only matching creature spells', () => {
    const horn = artifact("Herald's Horn", 'As this artifact enters, choose a creature type.\nCreature spells you cast of the chosen type cost {1} less to cast.\nAt the beginning of your upkeep, look at the top card of your library. If it\'s a creature card of the chosen type, you may reveal it and put it into your hand.')
    horn.mana_cost = '{3}'
    horn.cmc = 3
    horn.chosenCreatureType = 'Elf'
    expect(getCardSpellDefinition(horn)?.instructions).toContainEqual(
      entryChoice('chosenCreatureType'))
    const elf = { id: 'horn-elf', name: 'Elf', type_line: 'Creature — Elf', ownerSeatId: 1 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [elf],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [horn],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'upkeep', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const upkeep: any = { type: 'upkeep-begins', seatId: 1 }
    expect(queueTriggeredAbilities([player], turn, [upkeep], getBattlefieldTriggeredAbilities([player], [upkeep], turn))).toBe(1)
    const choice = resolveTopOfStack([player], turn)
    expect(choice.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', decision: { type: 'chooseOption', options: [expect.objectContaining({ value: elf.id }),
        { value: 'decline', label: 'Decline' }] },
    })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: elf.id }).ok).toBe(true)
    expect(turn.stack).toHaveLength(0)
    expect(player.handCards).toContain(elf)
    expect(getCardRuleDefinition(horn)?.spellCostReductions).toContainEqual(expect.objectContaining({
      spellType: 'creature', generic: 1, requiredSourceChosenCreatureType: true,
    }))

    const spell = { id: 'horn-matching-spell', name: 'Elf Spell', type_line: 'Creature — Elf',
      mana_cost: '{2}', cmc: 2, ownerSeatId: 1 }
    player.handCards.push(spell)
    turn.step = 'precombatMain'
    const cast = castSpell([player], turn, 1, spell.id,
      { speed: 'sorcery', permanentType: 'creature', manaCost: { generic: 2 }, instructions: [] })
    expect(cast.ok, cast.error).toBe(true)
    expect(player.manaCounters.green).toBe(0)
  })

  it('puts a duplicate top card into the graveyard with Candles of Leng, otherwise draws it', () => {
    const candles = artifact('Candles of Leng', '{4}, {T}: Reveal the top card of your library. If it has the same name as a card in your graveyard, put it into your graveyard. Otherwise, draw a card.')
    const duplicate = { id: 'duplicate', name: 'Known Card', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [duplicate], handCards: [],
      graveyardCards: [{ id: 'known-copy', name: 'Known Card' }], exileCards: [], battlefieldCards: [candles],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, candles.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.graveyardCards).toContain(duplicate)
    expect(player.mainDeck).toHaveLength(0)

    const otherCard = { id: 'new-card', name: 'New Card', type_line: 'Sorcery' }
    const otherCandles = artifact('Candles of Leng', '{4}, {T}: Reveal the top card of your library. If it has the same name as a card in your graveyard, put it into your graveyard. Otherwise, draw a card.')
    const otherPlayer = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [otherCard], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [otherCandles],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const otherTurn = { ...turn, stack: [] }
    expect(activateLandAbility([otherPlayer], otherTurn, 1, otherCandles.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([otherPlayer], otherTurn).ok).toBe(true)
    expect(otherPlayer.handCards).toContainEqual(expect.objectContaining({ id: otherCard.id }))
  })

  it('grants the chosen creature type a bonus and draws when casting that type', () => {
    const definition = getCardRuleDefinition(artifact("Vanquisher's Banner",
      'As this artifact enters, choose a creature type.\nCreatures you control of the chosen type get +1/+1.\nWhenever you cast a creature spell of the chosen type, draw a card.'))
    expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
      targetSelector: 'creaturesYouControl', requiredSourceChosenCreatureType: true,
      layer: 'powerToughnessModify',
      operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 },
    }))
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'spell-cast', filterEventController: 'controller',
      filterEventSharesSourceChosenCreatureType: true,
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    }))
  })

  it('puts a random revealed creature onto the battlefield for Getaway Barrel and bottoms the rest', () => {
    const oracle = 'When this artifact is put into a graveyard from the battlefield, reveal the top thirteen cards of your library. Put a random creature card from among them onto the battlefield. Put the rest on the bottom of your library in a random order.'
    const barrel = artifact('Getaway Barrel', oracle)
    expect(getCardRuleDefinition(barrel)?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-left-battlefield', filterCardId: 'sourceCard',
      filterDestination: 'graveyard', triggerFromGraveyard: true,
      instructions: [expect.objectContaining({ type: 'effectProgram',
        program: expect.arrayContaining([expect.objectContaining({ mark: 'topCardsRevealedRandomCreatureEnters' })]) })],
    }))
    const creature = { id: 'creature', name: 'Revealed Beast', type_line: 'Creature — Beast' }
    const card = { id: 'other', name: 'Other Spell', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [card, creature],
      handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [], manaCounters: {} }
    const turn: any = { turnNumber: 3 }
    const events: any[] = []
    executeRuleInstruction([player], turn, { controllerSeatId: 1, sourceCardId: barrel.id },
      { type: 'effectProgram', program: [{ do: 'require', condition: { playerExists: 'you' }, error: 'The library is unavailable.' },
        { op: 'mark', mark: 'topCardsRevealedRandomCreatureEnters', data: { count: 13, reason: 'Getaway Barrel' } }] }, events)
    expect(player.battlefieldCards).toContain(creature)
    expect(player.mainDeck).toEqual([card])
    expect(events).toContainEqual(expect.objectContaining({ type: 'permanent-entered', cardId: creature.id }))
  })

  it("sacrifices ten nonland permanents for Bolas's Citadel's life-loss ability", () => {
    const citadel = artifact("Bolas's Citadel", '{T}, Sacrifice ten nonland permanents: Each opponent loses 10 life.')
    const permanents = Array.from({ length: 10 }, (_, index) => ({ id: `sacrifice-${index}`,
      name: `Artifact ${index}`, type_line: 'Artifact', rotation: 0 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [citadel, ...permanents],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, citadel.id, 0, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      permanents.map((permanent) => permanent.id)).ok).toBe(true)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(30)
    expect(player.graveyardCards).toHaveLength(10)
    expect(player.battlefieldCards).toEqual([expect.objectContaining({ id: citadel.id, rotation: 90 })])
  })

  it("casts spells from the library top for life and plays lands from there with Bolas's Citadel", () => {
    const oracle = 'You may look at the top card of your library any time.\nYou may play lands and cast spells from the top of your library. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost.\n{T}, Sacrifice ten nonland permanents: Each opponent loses 10 life.'
    const citadel = artifact("Bolas's Citadel", oracle)
    const spell = { id: 'citadel-spell', name: 'Citadel Spell', type_line: 'Sorcery',
      mana_cost: '{1}{U}', cmc: 2, colors: ['U'], keywords: [], oracle_text: 'Draw a card.' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 8,
      mainDeck: [spell], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [citadel],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(castSpell([player], turn, 1, spell.id, getCardSpellDefinition(spell), {}, [],
      { sourceZone: 'libraryTop' }).ok).toBe(true)
    expect(player.lifeTotal).toBe(6)
    expect(player.manaCounters.blue).toBe(0)
    expect(player.mainDeck).toHaveLength(0)

    const tooExpensive = { ...spell, id: 'citadel-expensive', cmc: 9 }
    const lowLifePlayer = { ...player, lifeTotal: 8, mainDeck: [tooExpensive], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [{ ...citadel, id: 'low-life-citadel' }] }
    expect(castSpell([lowLifePlayer], { ...turn, stack: [] }, 1, tooExpensive.id,
      getCardSpellDefinition(tooExpensive), {}, [], { sourceZone: 'libraryTop' }).ok).toBe(false)
    expect(lowLifePlayer.lifeTotal).toBe(8)
    expect(lowLifePlayer.mainDeck).toHaveLength(1)

    const land = { id: 'citadel-land', name: 'Forest', type_line: 'Basic Land — Forest',
      mana_cost: '', cmc: 0, colors: [], keywords: [], oracle_text: '' }
    const landCitadel = { ...citadel, id: 'land-citadel' }
    const landPlayer = { ...player, lifeTotal: 8, mainDeck: [land], handCards: [], graveyardCards: [],
      exileCards: [], battlefieldCards: [landCitadel], landPlaysThisTurn: 0 }
    const landTurn = { ...turn, stack: [], landPlaysThisTurn: 0 }
    expect(playBasicLand([landPlayer], landTurn, 1, land.id, { sourceZone: 'libraryTop' }).ok).toBe(true)
    expect(landPlayer.battlefieldCards.some((card) => card.id === land.id)).toBe(true)
  })

  it('grants an energy counter when a controlled permanent goes to the graveyard for Aetherworks Marvel', () => {
    const oracle = 'Whenever a permanent you control is put into a graveyard, you get {E} (an energy counter).\n{T}, Pay six {E}: Look at the top six cards of your library. You may cast a spell from among them without paying its mana cost. Put the rest on the bottom of your library in a random order.'
    const marvel = artifact('Aetherworks Marvel', oracle)
    const definition = getCardRuleDefinition(marvel)
    expect(definition?.triggeredAbilities).toContainEqual(expect.objectContaining({
      eventType: 'permanent-left-battlefield', filterEventController: 'controller',
      filterDestination: 'graveyard',
      instructions: [expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ op: 'addEnergy', amount: 1 })] })],
    }))
    expect(definition?.activatedAbilities).toContainEqual(expect.objectContaining({
      tapCost: true, energyCost: 6,
      instructions: [expect.objectContaining({ type: 'effectProgram', program: expect.arrayContaining([
        expect.objectContaining({ do: 'offerCast', cardsFrom: 'castable', cast: { free: true } })]) })],
    }))
    const selectedSpell = { id: 'marvel-spell', name: 'Insight', type_line: 'Instant',
      mana_cost: '{3}{U}', cmc: 4, colors: ['U'], keywords: [], oracle_text: 'Draw a card.' }
    const uncastCards = [1, 2, 3, 4, 5].map((index) => ({ id: `marvel-card-${index}`,
      name: `Land ${index}`, type_line: 'Basic Land — Forest', mana_cost: '', cmc: 0,
      colors: [], keywords: [], oracle_text: '' }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 30, energyCounters: 6,
      mainDeck: [...uncastCards, selectedSpell], handCards: [], graveyardCards: [],
      exileCards: [], battlefieldCards: [marvel],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, marvel.id, 0).ok).toBe(true)
    expect(player.energyCounters).toBe(0)
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true })
    expect(turn.pendingKeywordChoice?.decision?.options?.map((option) => option.id)).toEqual([selectedSpell.id])
    const cast = castSpell([player], turn, 1, selectedSpell.id,
      getCardSpellDefinition(selectedSpell), {}, [], { sourceZone: 'effect' })
    expect(cast.error).toBeUndefined()
    expect(player.manaCounters).toEqual({ white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 })
    expect(player.mainDeck.map((card) => card.id)).toEqual(expect.arrayContaining(
      uncastCards.map((card) => card.id)))
    expect(player.mainDeck).not.toContainEqual(expect.objectContaining({ id: selectedSpell.id }))
    expect(turn.pendingKeywordChoice).toBeNull()
  })

  it("buffs other legendary creatures and orders the remainder for Heroes' Podium", () => {
    const oracle = 'Each legendary creature you control gets +1/+1 for each other legendary creature you control.\n{X}, {T}: Look at the top X cards of your library. You may reveal a legendary creature card from among them and put it into your hand. Put the rest on the bottom of your library in any order.'
    const podium = artifact("Heroes' Podium", oracle)
    const definition = getCardRuleDefinition(podium)
    expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
      targetSelector: 'legendaryCreaturesYouControl',
      operation: { type: 'modifyPowerToughnessPerOtherLegendaryCreatureYouControl' },
    }))
    const legends = [0, 1, 2].map((index) => ({ id: `legend-${index}`, name: `Hero ${index}`,
      type_line: 'Legendary Creature — Human', power: '2', toughness: '2' }))
    const player: any = { id: 1, battlefieldCards: [podium, ...legends] }
    const effect = { ...definition!.continuousEffects![0], sourceCardId: podium.id,
      controllerSeatId: 1, layer: 'powerToughnessModify' }
    expect(deriveCardCharacteristics(legends[0], [effect], [player], {})
      .power).toBe(4)

    const bottom = { id: 'bottom', name: 'Old Bottom', type_line: 'Sorcery' }
    const nonlegendary = { id: 'not-legendary', name: 'Ordinary Creature', type_line: 'Creature — Human' }
    const firstLegend = { id: 'first-legend', name: 'First Legend', type_line: 'Legendary Creature — Wizard' }
    const secondLegend = { id: 'second-legend', name: 'Second Legend', type_line: 'Legendary Creature — Knight' }
    const selectionPlayer = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [bottom, nonlegendary, firstLegend, secondLegend], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [podium],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([selectionPlayer], turn, 1, podium.id, 0,
      undefined, 3).ok).toBe(true)
    expect(resolveTopOfStack([selectionPlayer], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(resolvePendingKeywordChoice([selectionPlayer], turn, 1,
      { value: firstLegend.id }).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    expect(resolvePendingKeywordChoice([selectionPlayer], turn, 1,
      { values: [nonlegendary.id, secondLegend.id] }).ok).toBe(true)
    expect(selectionPlayer.handCards).toContain(firstLegend)
    expect(selectionPlayer.mainDeck).toEqual([nonlegendary, secondLegend, bottom])
  })

  it('triggers Horn of the Mark once for a two-creature attack at a player', () => {
    const horn = artifact('Horn of the Mark', 'Whenever two or more creatures you control attack a player, look at the top five cards of your library. You may reveal a creature card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.')
    const attackerOne = { id: 'attacker-1', name: 'Attacker One', type_line: 'Creature — Human', power: '2', toughness: '2' }
    const attackerTwo = { id: 'attacker-2', name: 'Attacker Two', type_line: 'Creature — Soldier', power: '2', toughness: '2' }
    const revealedCreature = { id: 'revealed-creature', name: 'Revealed Creature', type_line: 'Creature — Beast' }
    const noncreature = { id: 'revealed-spell', name: 'Revealed Spell', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [noncreature, revealedCreature], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [horn, attackerOne, attackerTwo],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'declareAttackers', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [],
      attackers: [{ cardId: attackerOne.id, defenderSeatId: 2 }, { cardId: attackerTwo.id, defenderSeatId: 2 }] }
    const events = [
      { type: 'creature-attacks', cardId: attackerOne.id, seatId: 1, attackIndex: 0,
        attackCount: 2, targetSeatId: 2 },
      { type: 'creature-attacks', cardId: attackerTwo.id, seatId: 1, attackIndex: 1,
        attackCount: 2, targetSeatId: 2 },
    ]
    const triggers = getBattlefieldTriggeredAbilities([player, opponent], events, turn)
    expect(queueTriggeredAbilities([player, opponent], turn, events, triggers)).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1,
      { value: revealedCreature.id }).ok).toBe(true)
    expect(player.handCards).toContain(revealedCreature)
    expect(player.mainDeck).toHaveLength(1)
  })

  it('supports Icon of Ancestry chosen-type bonuses and matching creature selection', () => {
    const oracle = 'As this artifact enters, choose a creature type.\nCreatures you control of the chosen type get +1/+1.\n{3}, {T}: Look at the top three cards of your library. You may reveal a creature card of the chosen type from among them and put it into your hand. Put the rest on the bottom of your library in any order.'
    const icon = artifact('Icon of Ancestry', oracle)
    icon.mana_cost = '{3}'
    icon.cmc = 3
    icon.chosenCreatureType = 'Wizard'
    const definition = getCardRuleDefinition(icon)
    expect(getCardSpellDefinition(icon)?.instructions)
      .toContainEqual(entryChoice('chosenCreatureType'))
    expect(definition?.continuousEffects).toContainEqual(expect.objectContaining({
      targetSelector: 'creaturesYouControl', requiredSourceChosenCreatureType: true,
      operation: { type: 'modifyPowerToughness', power: 1, toughness: 1 },
    }))
    const wizard = { id: 'wizard', name: 'Wizard', type_line: 'Creature — Wizard', power: '1', toughness: '1' }
    const rogue = { id: 'rogue', name: 'Rogue', type_line: 'Creature — Rogue', power: '1', toughness: '1' }
    const secondWizard = { id: 'second-wizard', name: 'Second Wizard', type_line: 'Creature — Wizard' }
    const player: any = { id: 1, battlefieldCards: [icon, wizard, rogue] }
    const effect = { ...definition!.continuousEffects![0], sourceCardId: icon.id,
      controllerSeatId: 1, layer: 'powerToughnessModify' }
    expect(deriveCardCharacteristics(wizard, [effect], [player], {}).power).toBe(2)

    const bottom = { id: 'old-bottom', name: 'Old Bottom', type_line: 'Sorcery' }
    const selectionPlayer = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [bottom, rogue, wizard, secondWizard], handCards: [], graveyardCards: [],
      exileCards: [], battlefieldCards: [icon],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([selectionPlayer], turn, 1, icon.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([selectionPlayer], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id))
      .toEqual([secondWizard.id, wizard.id])
    expect(resolvePendingKeywordChoice([selectionPlayer], turn, 1,
      { value: wizard.id }).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    expect(resolvePendingKeywordChoice([selectionPlayer], turn, 1,
      { values: [rogue.id, secondWizard.id] }).ok).toBe(true)
    expect(selectionPlayer.mainDeck.map((card: any) => card.id)).toEqual([rogue.id, secondWizard.id, bottom.id])
    expect(selectionPlayer.handCards).toContain(wizard)
  })

  it('lets Mystic Forge cast artifact or colorless spells from the library top and exile the top card', () => {
    const forge = artifact('Mystic Forge', 'You may look at the top card of your library any time.\nYou may cast artifact spells and colorless spells from the top of your library.\n{T}, Pay 1 life: Exile the top card of your library.')
    const artifactSpell = { id: 'forge-artifact', name: 'Top Artifact', type_line: 'Artifact',
      mana_cost: '', cmc: 0, colors: [], keywords: [] }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 8,
      mainDeck: [artifactSpell], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [forge], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(castSpell([player], turn, 1, artifactSpell.id,
      { speed: 'sorcery', permanentType: 'artifact', manaCost: { generic: 0 }, instructions: [] }, {}, [],
      { sourceZone: 'libraryTop' }).ok).toBe(true)
    expect(player.mainDeck).toHaveLength(0)

    const exileForge = { ...forge, id: 'forge-exile' }
    const top = { id: 'exile-top', name: 'Top Card', type_line: 'Sorcery' }
    player.battlefieldCards = [exileForge]
    player.mainDeck = [top]
    player.lifeTotal = 8
    expect(getCardActivatedAbilityDefinition(exileForge)?.activatedAbilities).toContainEqual(
      expect.objectContaining({ lifeCost: 1, instructions: [{ type: 'effectProgram', program: [{ op: 'exileFromLibrary', player: 'you', reason: 'ingest' }] }] }))
    expect(activateLandAbility([player], turn, 1, exileForge.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([player], turn).ok).toBe(true)
    expect(player.lifeTotal).toBe(7)
    expect(player.exileCards).toContain(top)
  })

  it('adds a charge counter before Brain in a Jar offers an exact-mana-value spell to cast free', () => {
    const brain = artifact('Brain in a Jar', '{1}, {T}: Put a charge counter on this artifact, then you may cast an instant or sorcery spell with mana value equal to the number of charge counters on this artifact from your hand without paying its mana cost.')
    const oneManaInstant = { id: 'one-mana-instant', name: 'One Mana Instant', type_line: 'Instant',
      mana_cost: '{U}', cmc: 1, colors: ['U'], keywords: [], oracle_text: 'Draw a card.' }
    const twoManaSorcery = { ...oneManaInstant, id: 'two-mana-sorcery', name: 'Two Mana Sorcery',
      type_line: 'Sorcery', mana_cost: '{1}{U}', cmc: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [], handCards: [oneManaInstant, twoManaSorcery], graveyardCards: [], exileCards: [],
      battlefieldCards: [brain],
      manaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, brain.id, 0).ok).toBe(true)
    const resolved = resolveTopOfStack([player], turn)
    expect(resolved.ok).toBe(true)
    expect(brain.chargeCounters).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    expect(turn.pendingKeywordChoice?.decision?.options.map((option: any) => option.id))
      .toEqual([oneManaInstant.id])
    expect(castSpell([player], turn, 1, oneManaInstant.id,
      getCardSpellDefinition(oneManaInstant), {}, [], { sourceZone: 'effect' }).ok).toBe(true)
    expect(turn.stack).toContainEqual(expect.objectContaining({
      kind: 'spell', cardSnapshot: expect.objectContaining({ id: oneManaInstant.id }),
    }))
    // Brain in a Jar's ability finished resolving after the cast; only the spell remains.
    expect(turn.stack.map((item: any) => item.kind)).toEqual(['spell'])
    expect(turn.pendingKeywordChoice ?? null).toBeNull()
    expect(player.manaCounters.blue).toBe(1)
    expect(player.manaCounters.colorless).toBe(0)

    const secondBrain = artifact('Brain in a Jar', '{1}, {T}: Put a charge counter on this artifact, then you may cast an instant or sorcery spell with mana value equal to the number of charge counters on this artifact from your hand without paying its mana cost.\n{3}, {T}, Remove X charge counters from this artifact: Scry X.')
    secondBrain.chargeCounters = 2
    const secondPlayer: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [{ id: 'scry-bottom' }, { id: 'scry-top' }], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [secondBrain],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const secondTurn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardActivatedAbilityDefinition(secondBrain)?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility([secondPlayer], secondTurn, 1, secondBrain.id, 1, undefined, 2).ok).toBe(true)
    expect(secondBrain.chargeCounters).toBeUndefined()
    const scry = resolveTopOfStack([secondPlayer], secondTurn)
    expect(scry).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(secondTurn.pendingInspectionSeatId).toBe(1)
    expect(secondPlayer.pendingInspectionCount).toBe(2)
  })

  it('adds page counters to Mazemind Tome and exiles it for four life at four pages', () => {
    const tome = artifact('Mazemind Tome', '{T}, Put a page counter on this artifact: Scry 1. (Look at the top card of your library. You may put that card on the bottom.)\n{2}, {T}, Put a page counter on this artifact: Draw a card.\nWhen there are four or more page counters on this artifact, exile it. If you do, you gain 4 life.')
    tome.pageCounters = 3
    const top = { id: 'tome-draw', name: 'Drawn Card', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 20,
      mainDeck: [top], handCards: [], graveyardCards: [], exileCards: [], battlefieldCards: [tome],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(getCardActivatedAbilityDefinition(tome)?.activatedAbilities).toHaveLength(2)
    expect(activateLandAbility([player, opponent], turn, 1, tome.id, 1).ok).toBe(true)
    expect(tome.pageCounters).toBe(4)
    const pageCounterEvent = { type: 'counter-added', cardId: tome.id,
      seatId: player.id, counterType: 'page' }
    const pageCounterTriggers = getBattlefieldTriggeredAbilities([player, opponent], [pageCounterEvent], turn)
    expect(pageCounterTriggers).toHaveLength(1)
    expect(turn.stack).toHaveLength(2)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.exileCards).toContain(tome)
    expect(player.lifeTotal).toBe(24)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(player.handCards.map((card: any) => card.id)).toContain(top.id)
  })

  it('adds eyeball counters when a creature dies and searches the matching number of cards', () => {
    const jar = artifact('Jar of Eyeballs', 'Whenever a creature you control dies, put two eyeball counters on this artifact.\n{3}, {T}, Remove all eyeball counters from this artifact: Look at the top X cards of your library, where X is the number of eyeball counters removed this way. Put one of them into your hand and the rest on the bottom of your library in any order.')
    jar.eyeballCounters = 2
    const deadCreature = { id: 'dead-elf', name: 'Dead Elf', type_line: 'Creature — Elf', power: '1', toughness: '1' }
    const bottom = { id: 'jar-bottom', name: 'Bottom Card', type_line: 'Sorcery' }
    const selected = { id: 'jar-selected', name: 'Selected Card', type_line: 'Sorcery' }
    const otherTop = { id: 'jar-other', name: 'Other Card', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40,
      mainDeck: [bottom, selected, otherTop], handCards: [], graveyardCards: [], exileCards: [],
      battlefieldCards: [jar], manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const opponent = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, mainDeck: [], handCards: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const deathEvent = { type: 'creature-died', cardId: deadCreature.id, seatId: player.id,
      typeLine: deadCreature.type_line }
    const triggers = getBattlefieldTriggeredAbilities([player, opponent], [deathEvent], turn)
    expect(queueTriggeredAbilities([player, opponent], turn, [deathEvent], triggers)).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(jar.eyeballCounters).toBe(4)

    expect(activateLandAbility([player, opponent], turn, 1, jar.id, 0).ok).toBe(true)
    expect(jar.eyeballCounters).toBeUndefined()
    expect(resolveTopOfStack([player, opponent], turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(turn.pendingKeywordChoice?.decision?.options?.map((card: any) => card.id))
      .toEqual([otherTop.id, selected.id, bottom.id])
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1, { value: selected.id }).ok).toBe(true)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('orderObjects')
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1, { values: [bottom.id, otherTop.id] }).ok).toBe(true)
    expect(player.handCards.map((card: any) => card.id)).toContain(selected.id)
    expect(player.mainDeck.map((card: any) => card.id)).toContain(otherTop.id)
  })
})
