import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { destroyPermanentForRules, performDrawEvent } from '../server/rules-state.mjs'
import { castSpell } from '../server/rules-engine.mjs'

const artifact = (name: string, oracle_text: string): any => ({ id: name, name,
  type_line: 'Artifact', mana_cost: '', cmc: 0, colors: [], keywords: [], keywordValues: {},
  keywordCosts: {}, produced_mana: [], oracle_text, card_faces: [], tokens: [], rotation: 0 })

describe('Artifact search and tutoring slice 1', () => {
  it.each([
    ['Planar Portal', '{6}, {T}: Search your library for a card, put it into your hand, then shuffle.', undefined],
    ['Ring of Three Wishes', '{5}, {T}, Remove a wish counter from this artifact: Search your library for a card, put that card into your hand, then shuffle.', 'wish'],
    ['Wishclaw Talisman', '{1}, {T}, Remove a wish counter from this artifact: Search your library for a card, put it into your hand, then shuffle. Activate only during your turn.', 'wish'],
  ])('compiles %s any-card tutor activation', (name, oracle, counterType) => {
    const ability = getCardActivatedAbilityDefinition(artifact(name, oracle))?.activatedAbilities?.[0]
    expect(ability?.instructions).toContainEqual(legacy({
      type: 'searchLibraryForCard', searchKind: 'any-card', searchDestinations: ['hand'],
    }))
    if (counterType) expect(ability?.removeCounterCost).toEqual({ counterType, amount: 1 })
    for (const instruction of ability?.instructions ?? []) expect(isValidRuleInstruction(instruction)).toBe(true)
  })

  it.each([
    ["Archaeomancer's Map", 'When this artifact enters, search your library for up to two basic Plains cards, reveal them, put them into your hand, then shuffle.', 'trigger'],
    ['Birthing Pod', '{1}{G/P}, {T}, Sacrifice a creature: Search your library for a creature card with mana value equal to 1 plus the sacrificed creature\'s mana value, put that card onto the battlefield, then shuffle. Activate only as a sorcery.', 'activated'],
    ['Pyre of Heroes', '{2}, {T}, Sacrifice a creature: Search your library for a creature card that shares a creature type with the sacrificed creature and has mana value equal to 1 plus that creature\'s mana value. Put that card onto the battlefield, then shuffle. Activate only as a sorcery.', 'activated'],
    ['Evolving Door', '{1}, {T}, Sacrifice a creature: Count the colors of the sacrificed creature, then search your library for a creature card that\'s exactly that many colors plus one. Exile that card, then shuffle. You may cast the exiled card. Activate only as a sorcery.', 'activated'],
    ['Citanul Flute', '{X}, {T}: Search your library for a creature card with mana value X or less, reveal it, put it into your hand, then shuffle.', 'activated'],
    ['Planar Bridge', '{8}, {T}: Search your library for a permanent card, put it onto the battlefield, then shuffle.', 'activated'],
    ['The Seriema', 'When The Seriema enters, search your library for a legendary creature card, reveal it, put it into your hand, then shuffle.', 'trigger'],
    ['Monument to Perfection', '{3}, {T}: Search your library for a basic, Sphere, or Locus land card, reveal it, put it into your hand, then shuffle.', 'activated'],
    ['Realmbreaker, the Invasion Tree', '{10}, {T}, Sacrifice Realmbreaker: Search your library for any number of Praetor cards, put them onto the battlefield, then shuffle.', 'activated'],
    ['Skyship Weatherlight', 'When Skyship Weatherlight enters, search your library for any number of artifact and/or creature cards, exile them, then shuffle.', 'trigger'],
    ["Surveyor's Scope", '{T}, Exile this artifact: Search your library for up to X basic land cards, where X is the number of players who control at least two more lands than you. Put those cards onto the battlefield, then shuffle.', 'activated'],
    ['Ring of Three Wishes', 'This artifact enters with three wish counters on it.\n{5}, {T}, Remove a wish counter from this artifact: Search your library for a card, put that card into your hand, then shuffle.', 'activated'],
    ['Wishclaw Talisman', 'This artifact enters with three wish counters on it.\n{1}, {T}, Remove a wish counter from this artifact: Search your library for a card, put that card into your hand, then shuffle. An opponent gains control of this artifact. Activate only during your turn.', 'activated'],
    ["Mangara's Tome", 'When this artifact enters, search your library for five cards, exile them in a face-down pile, and shuffle that pile. Then shuffle your library.\n{2}: The next time you would draw a card this turn, instead put the top card of the exiled pile into its owner\'s hand.', 'activated'],
  ])('defines the supported search behavior for %s', (name, oracle, kind) => {
    const card = artifact(name, oracle)
    const definition = getCardRuleDefinition(card)
    const abilities = kind === 'trigger' ? definition?.triggeredAbilities : definition?.activatedAbilities
    expect(abilities?.length).toBeGreaterThan(0)
    for (const ability of abilities ?? []) {
      for (const instruction of ability.instructions ?? []) {
        if (instruction.targetSeatId === 'targetSeat') continue
        expect(isValidRuleInstruction(instruction)).toBe(true)
      }
    }
    if (name === 'Ring of Three Wishes' || name === 'Wishclaw Talisman') {
      expect(definition?.triggeredAbilities?.[0]?.instructions).toContainEqual(
        legacy({ type: 'addCounter', counterType: 'wish', amount: 3 }))
    }
    if (name === 'Wishclaw Talisman') expect(abilities?.[0]?.instructions).toContainEqual(
      { type: 'effectProgram', targetSeatId: 'targetSeat', program: [{ op: 'giveControl', objects: { source: true },
        to: { seat: { slot: 'targetSeatId' } } }] })
    if (name === 'Evolving Door') {
      expect(abilities?.[0]?.additionalPermanentCost).toEqual({ action: 'sacrifice', filter: 'creature', count: 1 })
      expect(abilities?.[0]?.instructions).toContainEqual(expect.objectContaining({
        searchKind: 'creature-color-count', searchValue: 'sacrificedCreatureColorCountPlusOne',
        destination: 'exileLinked',
      }))
    }
  })

  it('uses Citanul Flute X as an upper mana-value bound and reveals the found creature', () => {
    const flute = { ...artifact('Citanul Flute', '{X}, {T}: Search your library for a creature card with mana value X or less, reveal it, put it into your hand, then shuffle.'),
      id: 'flute', cmc: 5, rotation: 0 }
    const cheapCreature = { id: 'cheap', name: 'Cheap Creature', type_line: 'Creature — Bear', cmc: 2 }
    const expensiveCreature = { id: 'expensive', name: 'Expensive Creature', type_line: 'Creature — Bear', cmc: 3 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [cheapCreature, expensiveCreature],
      graveyardCards: [], battlefieldCards: [flute],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([player], turn, 1, flute.id, 0, undefined, 2)
    expect(activation.error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([cheapCreature.id])
    expect(resolveLandcycling(player, cheapCreature.id).ok).toBe(true)
    expect(player.handCards.map((card) => card.id)).toEqual([cheapCreature.id])
  })

  it('Birthing Pod sacrifices a creature and searches for one with mana value one higher', () => {
    const pod = { ...artifact('Birthing Pod', '{1}{G/P}, {T}, Sacrifice a creature: Search your library for a creature card with mana value equal to 1 plus the sacrificed creature\'s mana value, put that card onto the battlefield, then shuffle. Activate only as a sorcery.'),
      id: 'pod', cmc: 3, rotation: 0 }
    const fodder = { id: 'fodder', name: 'Fodder', type_line: 'Creature — Bear', cmc: 2 }
    const target = { id: 'target', name: 'Target', type_line: 'Creature — Beast', cmc: 3 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [target],
      graveyardCards: [], battlefieldCards: [pod, fodder],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([player], turn, 1, pod.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [fodder.id], undefined, undefined, undefined, undefined, ['green'])
    expect(activation.error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([target.id])
    expect(resolveLandcycling(player, target.id, Math.random, false, turn).ok).toBe(true)
    expect(player.battlefieldCards.map((card) => card.id)).toContain(target.id)
    expect(player.graveyardCards.map((card) => card.id)).toContain(fodder.id)
  })

  it('Pyre of Heroes requires both the shared creature type and the next mana value', () => {
    const pyre = { ...artifact('Pyre of Heroes', '{2}, {T}, Sacrifice a creature: Search your library for a creature card that shares a creature type with the sacrificed creature and has mana value equal to 1 plus that creature\'s mana value. Put that card onto the battlefield, then shuffle. Activate only as a sorcery.'),
      id: 'pyre', cmc: 2, rotation: 0 }
    const fodder = { id: 'fodder-human', name: 'Fodder Human', type_line: 'Creature — Human Warrior', cmc: 2 }
    const correct = { id: 'human-3', name: 'Human Three', type_line: 'Creature — Human Soldier', cmc: 3 }
    const wrongType = { id: 'bear-3', name: 'Bear Three', type_line: 'Creature — Bear', cmc: 3 }
    const wrongCost = { id: 'human-4', name: 'Human Four', type_line: 'Creature — Human Soldier', cmc: 4 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [correct, wrongType, wrongCost],
      graveyardCards: [], battlefieldCards: [pyre, fodder],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([player], turn, 1, pyre.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [fodder.id])
    expect(activation.error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([correct.id])
  })

  it('Surveyor’s Scope counts opponents two lands ahead and puts up to that many basics onto the battlefield', () => {
    const scope = { ...artifact("Surveyor's Scope", '{T}, Exile this artifact: Search your library for up to X basic land cards, where X is the number of players who control at least two more lands than you. Put those cards onto the battlefield, then shuffle.'),
      id: 'scope', cmc: 2, rotation: 0 }
    const basics = [1, 2, 3].map((index) => ({ id: `basic-${index}`, name: `Basic ${index}`,
      type_line: 'Basic Land — Forest', cmc: 0, tags: ['Basic Land'] }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: basics,
      graveyardCards: [], exileCards: [], battlefieldCards: [scope],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [1, 2].map((n) => ({ id: `land-${n}`,
        name: `Land ${n}`, type_line: 'Land — Forest' })) }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player, opponent], turn, 1, scope.id).error).toBeUndefined()
    expect(resolveTopOfStack([player, opponent], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual(basics.map((card) => card.id))
    expect(resolveLandcycling(player, basics[0].id, Math.random, false, turn, [player, opponent]).ok).toBe(true)
    expect(player.battlefieldCards.filter((card) => card.id.startsWith('basic-')).map((card) => card.id))
      .toHaveLength(1)
    expect(player.mainDeck).toHaveLength(2)
  })

  it('Archaeomancer’s Map may put a land from hand onto the battlefield untapped after an opponent gets ahead', () => {
    const map = { ...artifact("Archaeomancer's Map", 'When this artifact enters, search your library for up to two basic Plains cards, reveal them, put them into your hand, then shuffle.\nWhenever a land an opponent controls enters, if that player controls more lands than you, you may put a land card from your hand onto the battlefield.'), id: 'map' }
    const handLand: any = { id: 'hand-land', name: 'Hand Forest', type_line: 'Land — Forest' }
    const opponentLands = [1, 2].map((index) => ({ id: `opp-land-${index}`, name: `Opponent Land ${index}`, type_line: 'Land — Island' }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [handLand], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [map],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: opponentLands }
    const turn: any = { turnNumber: 1, activeSeatId: 2, prioritySeatId: 2, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(queueTriggeredAbilities([player, opponent], turn, [{ type: 'permanent-entered',
      cardId: opponentLands[1].id, seatId: 2, typeLine: opponentLands[1].type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack([player, opponent], turn, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([player, opponent], turn, 1, { value: handLand.id },
      getBattlefieldTriggeredAbilities).error).toBeUndefined()
    expect(turn.stack).toHaveLength(0)
    expect(player.battlefieldCards.map((card) => card.id)).toContain(handLand.id)
    expect(handLand.rotation).toBe(0)
  })

  it('Mangara’s Tome exiles a shuffled face-down pile and replaces the next draw with its top card', () => {
    const tome = { ...artifact("Mangara's Tome", 'When this artifact enters, search your library for five cards, exile them in a face-down pile, and shuffle that pile. Then shuffle your library.\n{2}: The next time you would draw a card this turn, instead put the top card of the exiled pile into its owner\'s hand.'),
      id: 'tome', rotation: 0 }
    const library = [1, 2, 3, 4, 5].map((index) => ({ id: `tome-card-${index}`,
      name: `Exiled ${index}`, type_line: 'Sorcery', cmc: index }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: library,
      graveyardCards: [], exileCards: [], battlefieldCards: [tome],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    queueTriggeredAbilities([player], turn, [{ type: 'permanent-entered', cardId: tome.id, seatId: 1,
      typeLine: 'Artifact — Book' }], getBattlefieldTriggeredAbilities)
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities).error).toBeUndefined()
    for (let index = 0; index < 5 && player.pendingLandcycling; index += 1) {
      const cardId = player.pendingLandcycling.candidateCardIds[0]
      expect(typeof cardId).toBe('string')
      const result = resolveLandcycling(player, cardId, Math.random, false, turn, [player])
      expect(result.error, `search iteration ${index}: ${JSON.stringify(player.pendingLandcycling)}`).toBeUndefined()
    }
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities).error).toBeUndefined()
    expect(player.exileCards).toHaveLength(5)
    expect(player.exileCards.every((card) => card.faceDown === true && card.exiledWithCardId === tome.id)).toBe(true)
    expect(player.mainDeck).toHaveLength(0)
    expect(activateLandAbility([player], turn, 1, tome.id, 0).error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    const draw = performDrawEvent([player], turn, 1, 1)
    expect(draw.ok).toBe(true)
    expect(draw.drawnCount).toBe(0)
    expect(player.handCards).toHaveLength(1)
    expect(player.exileCards).toHaveLength(4)
    expect(turn.replacementEffects[0].remainingUses).toBe(0)
  })

  it('Skyship Weatherlight returns one random linked exiled card to its owner’s hand', () => {
    const skyship = { ...artifact('Skyship Weatherlight', 'When Skyship Weatherlight enters, search your library for any number of artifact and/or creature cards, exile them, then shuffle.\n{4}, {T}: Choose a card at random that was exiled with Skyship Weatherlight. Put that card into its owner’s hand.'), id: 'skyship', rotation: 0 }
    const linked = [1, 2, 3].map((index) => ({ id: `linked-${index}`, name: `Linked ${index}`,
      type_line: 'Sorcery', ownerSeatId: 1, exiledWithCardId: skyship.id }))
    const linkedIds = linked.map((card) => card.id)
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: linked, battlefieldCards: [skyship],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, skyship.id).error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.handCards).toHaveLength(1)
    expect(linkedIds).toContain(player.handCards[0].id)
    expect(player.exileCards).toHaveLength(2)
    expect(player.handCards[0].exiledWithCardId).toBeUndefined()
  })

  it('Assembly Hall reveals a creature and finds a card with its name', () => {
    const hall = { ...artifact('Assembly Hall', '{4}, {T}: Reveal a creature card in your hand. Search your library for a card with the same name as that card, reveal it, put it into your hand, then shuffle.'), id: 'hall', rotation: 0 }
    const revealed = { id: 'hand-creature', name: 'Named Creature', type_line: 'Creature — Human', cmc: 2 }
    const match = { id: 'library-creature', name: 'Named Creature', type_line: 'Creature — Human', cmc: 2 }
    const wrongName = { id: 'wrong-name', name: 'Other Creature', type_line: 'Creature — Human', cmc: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [revealed], mainDeck: [match, wrongName],
      graveyardCards: [], battlefieldCards: [hall],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 4 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, hall.id).error).toBeUndefined()
    // The only creature card in hand is revealed without a prompt.
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([match.id])
    expect(resolveLandcycling(player, match.id, Math.random, false, turn, [player]).error).toBeUndefined()
    expect(player.handCards.map((card) => card.id)).toContain(match.id)
    expect(player.mainDeck.map((card) => card.id)).toEqual([wrongName.id])
  })

  it('Larval Scoutlander lets its controller sacrifice a land to find up to two tapped basics', () => {
    const scoutlander = { ...artifact('Larval Scoutlander', 'When this Spacecraft enters, you may sacrifice a land or Lander. If you do, search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.'),
      id: 'scoutlander', type_line: 'Artifact — Spacecraft', rotation: 0, chargeCounters: 0 }
    const land = { id: 'sac-land', name: 'Sacrificed Land', type_line: 'Land — Forest', rotation: 0 }
    const basics = [1, 2, 3].map((index) => ({ id: `scout-basic-${index}`, name: `Basic ${index}`,
      type_line: 'Basic Land — Forest', cmc: 0, tags: ['Basic Land'] }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: basics,
      graveyardCards: [], battlefieldCards: [scoutlander, land],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    queueTriggeredAbilities([player], turn, [{ type: 'permanent-entered', cardId: scoutlander.id,
      seatId: 1, typeLine: scoutlander.type_line }], getBattlefieldTriggeredAbilities)
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: land.id },
      getBattlefieldTriggeredAbilities).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual(basics.map((card) => card.id))
    for (const card of basics.slice(0, 2)) {
      expect(resolveLandcycling(player, card.id, Math.random, false, turn, [player]).error).toBeUndefined()
    }
    expect(player.battlefieldCards.filter((card) => card.id.startsWith('scout-basic-'))).toHaveLength(2)
    expect(player.battlefieldCards.filter((card) => card.id.startsWith('scout-basic-'))
      .every((card) => card.rotation === 90)).toBe(true)
    expect(player.graveyardCards.map((card) => card.id)).toContain(land.id)
  })

  it('The Seriema grants indestructible to other tapped legendary creatures you control', () => {
    const seriema = { ...artifact('The Seriema', 'When The Seriema enters, search your library for a legendary creature card, reveal it, put it into your hand, then shuffle. Other tapped legendary creatures you control have indestructible.'),
      id: 'seriema', type_line: 'Legendary Artifact — Spacecraft', rotation: 0 }
    const tapped = { id: 'tapped', name: 'Tapped Legend', type_line: 'Legendary Creature — Human',
      colors: ['W'], rotation: 90 }
    const untapped = { id: 'untapped', name: 'Untapped Legend', type_line: 'Legendary Creature — Human',
      colors: ['W'], rotation: 0 }
    const player: any = { id: 1, battlefieldCards: [seriema, tapped, untapped] }
    const effects = getBattlefieldContinuousEffects([player])
    expect(deriveCardCharacteristics(tapped, effects, [player]).keywords).toContain('Indestructible')
    expect(deriveCardCharacteristics(untapped, effects, [player]).keywords).not.toContain('Indestructible')
  })

  it('Monument to Perfection requires nine differently named qualifying lands and becomes an indestructible Toxic 9/9', () => {
    const monument = { ...artifact('Monument to Perfection', '{3}, {T}: Search your library for a basic, Sphere, or Locus land card, reveal it, put it into your hand, then shuffle.\n{3}: This artifact becomes a 9/9 Phyrexian Construct artifact creature, loses all abilities, and gains indestructible and toxic 9. Activate only if there are nine or more lands with different names among the basic, Sphere, and Locus lands you control.'),
      id: 'monument', rotation: 0 }
    const lands = Array.from({ length: 9 }, (_, index) => ({ id: `qualifying-land-${index}`,
      name: `Sphere ${index}`, type_line: `Land — Sphere ${index}`, cmc: 0 }))
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], battlefieldCards: [monument, ...lands],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, monument.id, 1).error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    const characteristics = deriveCardCharacteristics(monument, [], [player])
    expect(characteristics.typeLine).toContain('Artifact Creature — Phyrexian Construct')
    expect(characteristics.power).toBe(9)
    expect(characteristics.toughness).toBe(9)
    expect(characteristics.keywords).toEqual(expect.arrayContaining(['Indestructible', 'Toxic']))
    expect(deriveCardCharacteristics(monument, [], [player]).keywords).toContain('Indestructible')
  })

  it('Realmbreaker mills a target opponent and returns a land from their graveyard tapped under your control', () => {
    const realmbreaker = { ...artifact('Realmbreaker, the Invasion Tree', '{2}, {T}: Target opponent mills three cards. Put a land card from their graveyard onto the battlefield tapped under your control. It gains "If this land would leave the battlefield, exile it instead of putting it anywhere else."\n{10}, {T}, Sacrifice Realmbreaker: Search your library for any number of Praetor cards, put them onto the battlefield, then shuffle.'),
      id: 'realmbreaker', type_line: 'Legendary Artifact', rotation: 0 }
    const controller: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [realmbreaker],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const land = { id: 'opponent-land', name: 'Milled Land', type_line: 'Land — Forest', ownerSeatId: 2 }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [
      { id: 'mill-1', name: 'One', type_line: 'Sorcery' }, { id: 'mill-2', name: 'Two', type_line: 'Sorcery' },
      { id: 'mill-3', name: 'Three', type_line: 'Sorcery' }], graveyardCards: [land,
      { id: 'other-land', name: 'Other Land', type_line: 'Land', ownerSeatId: 2 }], battlefieldCards: [] }
    const seats = [controller, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility(seats, turn, 1, realmbreaker.id, 0,
      undefined, undefined, opponent.id)
    expect(activation.error, JSON.stringify(activation.stackObject)).toBeUndefined()
    expect(turn.stack[0]?.instructions).toHaveLength(2)
    expect(turn.stack[0]?.targets?.[0]?.seatId).toBe(opponent.id)
    const resolution = resolveTopOfStack(seats, turn)
    expect(resolution, JSON.stringify({ error: resolution.error, pending: turn.pendingKeywordChoice,
      stack: turn.stack.map((item) => ({ targetSeatId: item.targetSeatId,
        instructions: item.instructions })) })).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(opponent.mainDeck).toHaveLength(0)
    const choiceResolution = resolvePendingKeywordChoice(seats, turn, 1, { value: land.id })
    expect(choiceResolution.error, JSON.stringify({ pending: turn.pendingKeywordChoice,
      stack: turn.stack.map((item) => item.instructions) })).toBeUndefined()
    const enteredLand = controller.battlefieldCards.find((card) => card.id === land.id)
    expect(enteredLand).toMatchObject({
      rotation: 90,
      realmbreakerLeaveExile: true,
    })
    expect(controller.battlefieldCount).toBe(2)
    expect(destroyPermanentForRules(seats, turn, land.id).destination).toBe('exile')
    expect(opponent.exileCards.map((card) => card.id)).toContain(land.id)
  })

  it('Urza’s Sylex exiles itself, lets every player keep up to six lands, and destroys other permanents', () => {
    const sylex = { ...artifact("Urza's Sylex", "{2}{W}{W}, {T}, Exile Urza's Sylex: Each player chooses six lands they control. Destroy all other permanents. Activate only as a sorcery.\nWhen Urza's Sylex is put into exile from the battlefield, you may pay {2}. If you do, search your library for a planeswalker card, reveal it, put it into your hand, then shuffle."),
      id: 'sylex', type_line: 'Legendary Artifact', rotation: 0 }
    const controllerLands = Array.from({ length: 7 }, (_, index) => ({ id: `sylex-land-a-${index}`,
      name: `Land A${index}`, type_line: 'Land — Plains', rotation: 0 }))
    const opponentLands = Array.from({ length: 2 }, (_, index) => ({ id: `sylex-land-b-${index}`,
      name: `Land B${index}`, type_line: 'Land — Island', rotation: 0 }))
    const controller: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [sylex, ...controllerLands,
        { id: 'creature-a', name: 'Creature A', type_line: 'Creature — Human' }],
      manaCounters: { white: 2, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], exileCards: [], battlefieldCards: [...opponentLands,
        { id: 'artifact-b', name: 'Artifact B', type_line: 'Artifact' }] }
    const seats = [controller, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility(seats, turn, 1, sylex.id).error).toBeUndefined()
    expect(controller.exileCards.map((card) => card.id)).toContain(sylex.id)
    for (let count = 0; count < 20 && turn.stack.length > 0; count += 1) {
      if (turn.pendingKeywordChoice?.decision?.type === 'payCost') {
        expect(resolvePendingKeywordChoice(seats, turn, turn.pendingKeywordChoice.chooserSeatId,
          { value: 'decline' }, getBattlefieldTriggeredAbilities).error).toBeUndefined()
      } else if (turn.pendingKeywordChoice?.decision?.type === 'chooseObjects') {
        // Each player keeps the first lands offered.
        const choice = turn.pendingKeywordChoice
        const keep = choice.decision.options.slice(0, choice.decision.max).map((option: { id: string }) => option.id)
        expect(resolvePendingKeywordChoice(seats, turn, choice.chooserSeatId,
          { values: keep }, getBattlefieldTriggeredAbilities).error).toBeUndefined()
      } else {
        const result = resolveTopOfStack(seats, turn, getBattlefieldTriggeredAbilities)
        expect(result.error).toBeUndefined()
      }
    }
    expect(controller.battlefieldCards.filter((card) => /\bLand\b/.test(card.type_line))).toHaveLength(6)
    expect(opponent.battlefieldCards.filter((card) => /\bLand\b/.test(card.type_line))).toHaveLength(2)
    expect(controller.battlefieldCards.some((card) => card.id === 'creature-a')).toBe(false)
    expect(opponent.battlefieldCards.some((card) => card.id === 'artifact-b')).toBe(false)
    expect(controller.graveyardCards.map((card) => card.id)).toContain('creature-a')
    expect(opponent.graveyardCards.map((card) => card.id)).toContain('artifact-b')
  })

  it('Urza’s Sylex may pay two after exile to find and reveal a planeswalker', () => {
    const sylex = { ...artifact("Urza's Sylex", "{2}{W}{W}, {T}, Exile Urza's Sylex: Each player chooses six lands they control. Destroy all other permanents. Activate only as a sorcery.\nWhen Urza's Sylex is put into exile from the battlefield, you may pay {2}. If you do, search your library for a planeswalker card, reveal it, put it into your hand, then shuffle."),
      id: 'exiled-sylex', ownerSeatId: 1 }
    const planeswalker = { id: 'jace', name: 'Jace', type_line: 'Planeswalker — Jace', cmc: 3 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [planeswalker],
      graveyardCards: [], exileCards: [sylex], battlefieldCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const events = [{ type: 'permanent-exiled', cardId: sylex.id, seatId: 1,
      name: sylex.name, typeLine: sylex.type_line, sourceZone: 'battlefield' }]
    expect(queueTriggeredAbilities([player], turn, events,
      getBattlefieldTriggeredAbilities([player], events, turn))).toBe(1)
    expect(resolveTopOfStack([player], turn, getBattlefieldTriggeredAbilities)).toMatchObject({
      ok: true, pendingKeywordChoice: true,
    })
    expect(turn.pendingKeywordChoice.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice([player], turn, 1, { value: 'pay' },
      getBattlefieldTriggeredAbilities).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([planeswalker.id])
    expect(resolveLandcycling(player, planeswalker.id, Math.random, false, turn, [player]).error).toBeUndefined()
    expect(player.handCards.map((card) => card.id)).toContain(planeswalker.id)
    expect(player.mainDeck).toHaveLength(0)
    expect(player.manaCounters.colorless).toBe(0)
  })

  it.each([
    ['Planar Portal', '{6}, {T}: Search your library for a card, put it into your hand, then shuffle.', 6, 'hand', undefined],
    ['Planar Bridge', '{8}, {T}: Search your library for a permanent card, put it onto the battlefield, then shuffle.', 8, 'battlefield', undefined],
    ['Ring of Three Wishes', '{5}, {T}, Remove a wish counter from this artifact: Search your library for a card, put that card into your hand, then shuffle.', 5, 'hand', 'wishCounters'],
  ])('%s performs its tutor and puts the chosen card in the specified zone', (name, oracle, mana, destination, counterProperty) => {
    const tutor = { ...artifact(name, oracle), id: 'generic-tutor', rotation: 0,
      ...(counterProperty ? { [counterProperty]: 1 } : {}) }
    const searched = { id: 'searched-card', name: 'Search Result', type_line: destination === 'battlefield'
      ? 'Artifact' : 'Sorcery', cmc: 2 }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [searched],
      graveyardCards: [], battlefieldCards: [tutor],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: mana } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility([player], turn, 1, tutor.id).error).toBeUndefined()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([searched.id])
    expect(resolveLandcycling(player, searched.id, Math.random, false, turn, [player]).error).toBeUndefined()
    const destinationCards = destination === 'battlefield' ? player.battlefieldCards : player.handCards
    expect(destinationCards.map((card) => card.id)).toContain(searched.id)
    if (counterProperty) expect(tutor[counterProperty] ?? 0).toBe(0)
  })

  it('Wishclaw Talisman searches, spends a wish counter, then gives control to its chosen opponent', () => {
    const talisman = { ...artifact('Wishclaw Talisman', '{1}, {T}, Remove a wish counter from this artifact: Search your library for a card, put it into your hand, then shuffle. An opponent gains control of this artifact. Activate only during your turn.'),
      id: 'wishclaw', rotation: 0, wishCounters: 1 }
    const searched = { id: 'wishclaw-result', name: 'Wish', type_line: 'Sorcery' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [searched],
      graveyardCards: [], battlefieldCards: [talisman],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const opponent: any = { id: 2, resumeToken: 'seat-2', lifeTotal: 40, handCards: [], mainDeck: [],
      graveyardCards: [], battlefieldCards: [] }
    const seats = [player, opponent]
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    expect(activateLandAbility(seats, turn, 1, talisman.id, 0,
      undefined, undefined, opponent.id).error).toBeUndefined()
    expect(resolveTopOfStack(seats, turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([searched.id])
    expect(resolveLandcycling(player, searched.id, Math.random, false, turn, seats).error).toBeUndefined()
    expect(resolveTopOfStack(seats, turn).error).toBeUndefined()
    expect(player.handCards.map((card) => card.id)).toContain(searched.id)
    expect(player.battlefieldCards.map((card) => card.id)).not.toContain(talisman.id)
    expect(opponent.battlefieldCards.map((card) => card.id)).toContain(talisman.id)
    expect(talisman.wishCounters ?? 0).toBe(0)
  })

  it('Evolving Door sacrifices a creature, exiles the color-count match, and allows it to be cast', () => {
    const door = { ...artifact('Evolving Door', '{1}, {T}, Sacrifice a creature: Count the colors of the sacrificed creature, then search your library for a creature card that’s exactly that many colors plus one. Exile that card, then shuffle. You may cast the exiled card. Activate only as a sorcery.'),
      id: 'evolving-door', rotation: 0 }
    const fodder = { id: 'fodder', name: 'One Color', type_line: 'Creature — Human', cmc: 2,
      colors: ['W'], rotation: 0 }
    const found = { id: 'two-color-creature', name: 'Two Colors', type_line: 'Creature — Human Wizard',
      cmc: 3, colors: ['W', 'U'], mana_cost: '{1}{W}{U}', power: '2', toughness: '2',
      keywords: ['Flying'], oracle_text: 'Flying.' }
    const player: any = { id: 1, resumeToken: 'seat-1', lifeTotal: 40, handCards: [], mainDeck: [found],
      graveyardCards: [], exileCards: [], battlefieldCards: [door, fodder],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } }
    const turn: any = { turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
      step: 'precombatMain', passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] }
    const activation = activateLandAbility([player], turn, 1, door.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [fodder.id])
    expect(activation.error).toBeUndefined()
    expect(getCardSpellDefinition(found)).toBeTruthy()
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.pendingLandcycling.candidateCardIds).toEqual([found.id])
    expect(resolveLandcycling(player, found.id, Math.random, false, turn, [player]).error).toBeUndefined()
    expect(player.exileCards).toContainEqual(expect.objectContaining({ id: found.id,
      exiledWithCardId: door.id }))
    expect(resolveTopOfStack([player], turn)).toMatchObject({ ok: true })
    expect(turn.pendingKeywordChoice.decision.options.map((option) => option.id)).toEqual([found.id])
    const cast = castSpell([player], turn, 1, found.id, getCardSpellDefinition(found), {},
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.error).toBeUndefined()
    expect(cast.stackObject?.kind).toBe('spell')
    expect(cast.stackObject?.cardSnapshot?.id).toBe(found.id)
    // Nothing else is exiled with it, so the ability has finished.
    expect(turn.stack).toHaveLength(1)
    expect(resolveTopOfStack([player], turn).error).toBeUndefined()
    expect(player.battlefieldCards.map((card) => card.id)).toContain(found.id)
    expect(player.exileCards.map((card) => card.id)).not.toContain(found.id)
    expect(player.graveyardCards.map((card) => card.id)).toContain(fodder.id)
  })
})
