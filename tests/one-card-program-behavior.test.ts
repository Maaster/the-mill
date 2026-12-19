import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openReadOnlySqlite } from '../server/sqlite-compat.mjs'
import {
  getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition, getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { queueTriggeredAbilities, resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-engine.mjs'

let cachedDb: Awaited<ReturnType<typeof openReadOnlySqlite>> | null = null

afterAll(() => {
  cachedDb?.close()
  cachedDb = null
})

async function loadCard(name: string): Promise<any> {
  cachedDb ??= await openReadOnlySqlite(resolve(process.cwd(), 'data', 'cards.sqlite'))
  const row = cachedDb.prepare(
    'SELECT id, name, type_line, mana_cost, oracle_text FROM cards WHERE name = ? LIMIT 1',
  ).get(name) as Record<string, unknown>
  return {
    id: row.id,
    name: row.name,
    type_line: row.type_line,
    mana_cost: row.mana_cost,
    oracle_text: row.oracle_text,
    keywords: [],
    card_faces: [],
  } as Record<string, unknown>
}

function seat(id: number, extra: Record<string, unknown> = {}) {
  return { id, resumeToken: `seat-${id}`, lifeTotal: 40, battlefieldCards: [], handCards: [], mainDeck: [],
    graveyardCards: [], exileCards: [], ...extra } as any
}

function turnState() {
  return { activeSeatId: 1, turnNumber: 1, continuousEffects: [], replacementEffects: [], stack: [] } as any
}

describe('one-card abilities written as effect programs', () => {
  it('shuffles Lembas into its owner’s library when it is put into a graveyard', async () => {
    const lembas = { ...(await loadCard('Lembas')), id: 'lembas', ownerSeatId: 1 }
    const library = [{ id: 'library-1', name: 'Library Card', type_line: 'Instant', ownerSeatId: 1 }]
    const seats = [seat(1, { graveyardCards: [lembas], mainDeck: [...library] }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'permanent-sacrificed', cardId: lembas.id, seatId: 1, ownerSeatId: 1,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].graveyardCards).toEqual([])
    expect(seats[0].mainDeck.map((card: any) => card.id).sort()).toEqual(['lembas', 'library-1'])
  })

  it('puts charge counters equal to the die result on Vexing Puzzlebox', async () => {
    const puzzlebox = { ...(await loadCard('Vexing Puzzlebox')), id: 'puzzlebox', ownerSeatId: 1 }
    const seats = [seat(1, { battlefieldCards: [puzzlebox] }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{
      type: 'dice-rolled', seatId: 1, dieSides: 20, results: [13], result: 13,
    }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(puzzlebox.chargeCounters).toBe(13)
  })

  it('returns a Vehicle card from the graveyard to hand when Carrion Cruiser enters', async () => {
    const cruiser = { ...(await loadCard('Carrion Cruiser')), id: 'cruiser', ownerSeatId: 1 }
    const vehicle = { id: 'old-vehicle', name: 'Old Vehicle', type_line: 'Artifact — Vehicle', ownerSeatId: 1 }
    const sorcery = { id: 'old-sorcery', name: 'Old Sorcery', type_line: 'Sorcery', ownerSeatId: 1 }
    const library = [1, 2].map((index) => ({ id: `library-${index}`, name: `Land ${index}`,
      type_line: 'Basic Land — Forest', ownerSeatId: 1 }))
    const seats = [seat(1, { battlefieldCards: [cruiser], graveyardCards: [vehicle, sorcery], mainDeck: library }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{ type: 'permanent-entered', cardId: cruiser.id, seatId: 1 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].mainDeck).toEqual([])
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual(['old-vehicle', 'decline'])
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'old-vehicle' }).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['old-vehicle'])
    expect(seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('old-vehicle')
  })

  it('puts the land cards milled from your library onto the battlefield tapped with Hedge Shredder', async () => {
    const shredder = { ...(await loadCard('Hedge Shredder')), id: 'shredder', ownerSeatId: 1 }
    const land = { id: 'milled-land', name: 'Forest', type_line: 'Basic Land — Forest', ownerSeatId: 1 }
    const spell = { id: 'milled-spell', name: 'Spell', type_line: 'Sorcery', ownerSeatId: 1 }
    const seats = [seat(1, { battlefieldCards: [shredder], graveyardCards: [land, spell] }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{ type: 'cards-milled', seatId: 1, cardIds: [land.id, spell.id] }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === land.id)?.rotation).toBe(90)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual([spell.id])
  })

  it('sacrifices Eye of Jace for 2 damage to each opponent and 2 life with seven graveyard cards', async () => {
    const eye = { ...(await loadCard('Eye of Jace')), id: 'eye', ownerSeatId: 1 }
    const threshold = getCardRuleDefinition(eye)?.triggeredAbilities?.[0]?.instructions?.[1]
    const graveyard = (count: number) => Array.from({ length: count }, (_, index) =>
      ({ id: `grave-${index}`, name: 'Card', type_line: 'Instant', ownerSeatId: 1 }))
    const stackObject = { id: 'eye-trigger', kind: 'triggeredAbility', controllerSeatId: 1, sourceCardId: eye.id,
      cardSnapshot: eye, instructions: [threshold] }

    const short = [seat(1, { battlefieldCards: [{ ...eye }], graveyardCards: graveyard(6) }), seat(2)]
    executeRuleInstruction(short, turnState(), stackObject, threshold, [])
    expect(short[0].battlefieldCards.map((card: any) => card.id)).toEqual([eye.id])

    const seats = [seat(1, { battlefieldCards: [{ ...eye }], graveyardCards: graveyard(7) }), seat(2)]
    executeRuleInstruction(seats, turnState(), stackObject, threshold, [])
    expect(seats[0].battlefieldCards).toEqual([])
    expect(seats[1].lifeTotal).toBe(38)
    expect(seats[0].lifeTotal).toBe(42)
  })

  it('pays 2 life to put the revealed nonland card into its owner’s graveyard with Wand of Denial', async () => {
    // The local catalog's wording.
    const wand = { ...(await loadCard('Wand of Denial')), id: 'wand', ownerSeatId: 1 }
    const top = { id: 'their-top', name: 'Their Spell', type_line: 'Sorcery', ownerSeatId: 2 }
    const seats = [seat(1, { battlefieldCards: [wand] }), seat(2, { mainDeck: [top] })]
    const state = turnState()
    const program = getCardRuleDefinition(wand)?.activatedAbilities?.[0]?.instructions?.[0]
    state.stack = [{ id: 'wand-ability', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: wand.id,
      cardSnapshot: wand, targets: [{ seatId: 2 }], instructions: [{ ...program, targetSeatId: 2 }] }]

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-top'])
    expect(seats[0].lifeTotal).toBe(38)
  })

  it.each([
    ['2', '2', true],
    ['1', '3', false],
  ])('resolves Expert-Level Safe when the players choose %s and %s', async (mine, theirs, matched) => {
    const safe = { ...(await loadCard('Expert-Level Safe')), id: 'safe', ownerSeatId: 1 }
    const linked = { id: 'linked', name: 'Linked', type_line: 'Instant', ownerSeatId: 1, exiledWithCardId: 'safe', faceDown: true }
    const top = { id: 'top', name: 'Top', type_line: 'Instant', ownerSeatId: 1 }
    const seats = [seat(1, { battlefieldCards: [safe], exileCards: [linked], mainDeck: [top] }), seat(2)]
    const state = turnState()
    const program = getCardActivatedAbilityDefinition(safe)?.activatedAbilities?.[0]?.instructions?.[0]
    state.stack = [{ id: 'safe-ability', kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: safe.id,
      cardSnapshot: safe, targets: [{ seatId: 2 }], instructions: [{ ...program, targetSeatId: 2 }] }]

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const first = resolvePendingKeywordChoice(seats, state, 1, { value: mine })
    expect(first.ok, JSON.stringify({ first, pending: state.pendingKeywordChoice })).toBe(true)
    const second = resolvePendingKeywordChoice(seats, state, 2, { value: theirs })
    expect(second.ok, JSON.stringify({ second, pending: state.pendingKeywordChoice })).toBe(true)
    if (matched) {
      expect(seats[0].battlefieldCards).toEqual([])
      expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['linked'])
    } else {
      expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['safe'])
      expect(seats[0].exileCards.find((card: any) => card.id === 'top')).toMatchObject({ exiledWithCardId: 'safe' })
    }
  })

  it('returns up to two target non-Spacecraft creatures when Specimen Freighter enters', async () => {
    const freighter = { ...(await loadCard('Specimen Freighter')), id: 'freighter', ownerSeatId: 1 }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 2, power: '2', toughness: '2' }
    const elf = { id: 'elf', name: 'Elf', type_line: 'Creature — Elf', ownerSeatId: 2, power: '1', toughness: '1' }
    const seats = [seat(1, { battlefieldCards: [freighter] }), seat(2, { battlefieldCards: [bear, elf] })]
    const state = turnState()
    const entered = { type: 'permanent-entered', cardId: freighter.id, seatId: 1 }

    expect(queueTriggeredAbilities(seats, state, [entered], getBattlefieldTriggeredAbilities(seats, [entered], state))).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { cardIds: ['bear', 'elf'] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].handCards.map((card: any) => card.id).sort()).toEqual(['bear', 'elf'])
  })

  it('distributes two +1/+1 counters among one or two targets when Cloudspire Skycycle enters', async () => {
    for (const [chosen, expected] of [[['bear'], [2, 0]], [['bear', 'elf'], [1, 1]]] as const) {
      const skycycle = { ...(await loadCard('Cloudspire Skycycle')), id: 'skycycle', ownerSeatId: 1 }
      const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', ownerSeatId: 1, power: '2', toughness: '2' }
      const elf = { id: 'elf', name: 'Elf', type_line: 'Creature — Elf', ownerSeatId: 1, power: '1', toughness: '1' }
      const seats = [seat(1, { battlefieldCards: [skycycle, bear, elf] }), seat(2)]
      const state = turnState()
      const entered = { type: 'permanent-entered', cardId: skycycle.id, seatId: 1 }

      expect(queueTriggeredAbilities(seats, state, [entered], getBattlefieldTriggeredAbilities(seats, [entered], state))).toBe(1)
      expect(resolvePendingKeywordChoice(seats, state, 1, { cardIds: [...chosen] }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect([bear, elf].map((card: any) => card.plusOneCounters ?? 0)).toEqual(expected)
      expect((skycycle as any).plusOneCounters ?? 0).toBe(0)
    }
  })

  it('puts an enchantment creature from hand onto the battlefield attacking with Summoner’s Grimoire', async () => {
    const grimoire = { ...(await loadCard("Summoner's Grimoire")), id: 'grimoire', ownerSeatId: 1,
      attachedToCardId: 'bear' }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }
    const spirit = { id: 'spirit', name: 'Spirit', type_line: 'Enchantment Creature — Spirit', power: '1',
      toughness: '1', ownerSeatId: 1 }
    const seats = [seat(1, { battlefieldCards: [grimoire, bear], handCards: [spirit] }), seat(2)]
    const state = { ...turnState(), attackers: [{ cardId: 'bear', defenderSeatId: 2 }] }

    expect(queueTriggeredAbilities(seats, state, [{ type: 'creature-attacks', cardId: 'bear', seatId: 1,
      defenderSeatId: 2 }], getBattlefieldTriggeredAbilities)).toBe(1)
    const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok).toBe(true)
    if (state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'spirit' }).ok).toBe(true)
    }
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('spirit')
    expect(spirit).toMatchObject({ rotation: 90 })
    expect(state.attackers).toContainEqual({ cardId: 'spirit', defenderSeatId: 2 })
    expect(grimoire.attachedToCardId).toBe('bear')
  })

  it('gives the creature equipped by Field-Tested Frying Pan +X/+X for the life gained', async () => {
    const pan = { ...(await loadCard('Field-Tested Frying Pan')), id: 'pan', ownerSeatId: 1, attachedToCardId: 'bear' }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }
    const seats = [seat(1, { battlefieldCards: [pan, bear] }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{ type: 'life-changed', seatId: 1, delta: 3 }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const { power, toughness } = deriveCardCharacteristics(bear, state.continuousEffects, seats, state)
    expect([power, toughness]).toEqual([5, 5])
  })

  it('names a card from the chosen opponent’s hand as Sorcerous Spyglass enters', async () => {
    const spyglass = { ...(await loadCard('Sorcerous Spyglass')), id: 'spyglass', ownerSeatId: 1 }
    const seats = [seat(1), seat(2, { handCards: [{ id: 'bolt', name: 'Lightning Bolt', type_line: 'Instant', ownerSeatId: 2 }] }),
      seat(3, { handCards: [{ id: 'growth', name: 'Giant Growth', type_line: 'Instant', ownerSeatId: 3 }] })]
    const state = turnState()
    state.stack = [{ id: 'spell-1', kind: 'spell', permanentType: 'artifact', controllerSeatId: 1, ownerSeatId: 1,
      sourceCardId: 'spyglass', cardSnapshot: spyglass, instructions: getCardSpellDefinition(spyglass)?.instructions,
      targets: [] }]

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'choosePlayer',
      prompt: 'Choose an opponent for Sorcerous Spyglass.' })
    expect(resolvePendingKeywordChoice(seats, state, 1, { seatId: 3 }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseName', suggestions: ['Giant Growth'] })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'Giant Growth' }).ok).toBe(true)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === 'spyglass'))
      .toMatchObject({ chosenOpponentSeatId: 3, chosenCardName: 'Giant Growth' })
  })

  it('sacrifices the creature equipped by Foot Chopper to draw cards equal to its power', async () => {
    const chopper = { ...(await loadCard('Foot Chopper')), id: 'chopper', ownerSeatId: 1, attachedToCardId: 'bear' }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '3', toughness: '3', ownerSeatId: 1 }
    const library = [1, 2, 3, 4].map((index) => ({ id: `library-${index}`, name: 'Card', type_line: 'Instant', ownerSeatId: 1 }))
    const seats = [seat(1, { battlefieldCards: [chopper, bear], mainDeck: library }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{ type: 'damage-dealt', sourceCardId: 'bear', sourceControllerSeatId: 1,
      sourceIsCreature: true, targetSeatId: 2, amount: 3, combatDamage: true }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('yesNo')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(seats[0].handCards).toHaveLength(3)
  })

  it('gives the creature equipped by Hand of Vecna +X/+X for the cards in hand, or else Vecna', async () => {
    const hand = { ...(await loadCard('Hand of Vecna')), id: 'hand', ownerSeatId: 1, attachedToCardId: 'bear' }
    const bear = { id: 'bear', name: 'Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1 }
    const vecna = { id: 'vecna', name: 'Vecna', type_line: 'Legendary Creature — Zombie God', power: '8',
      toughness: '8', ownerSeatId: 1 }
    const cards = [1, 2, 3].map((index) => ({ id: `hand-${index}`, name: 'Card', type_line: 'Instant', ownerSeatId: 1 }))
    const seats = [seat(1, { battlefieldCards: [hand, bear, vecna], handCards: cards }), seat(2)]
    const state = turnState()
    const combat = () => {
      expect(queueTriggeredAbilities(seats, state, [{ type: 'beginning-of-combat', seatId: 1 }],
        getBattlefieldTriggeredAbilities)).toBe(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    const stats = (card: any) => {
      const { power, toughness } = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
      return [power, toughness]
    }

    combat()
    expect(stats(bear)).toEqual([5, 5])
    expect(stats(vecna)).toEqual([8, 8])

    delete hand.attachedToCardId
    seats[0].handCards.pop()
    combat()
    expect(stats(vecna)).toEqual([10, 10])
  })
  it('creates a Treasure for each creature sharing a creature type with Orcrist’s equipped creature', async () => {
    const orcrist = { ...(await loadCard('Orcrist, Goblin-cleaver')), id: 'orcrist', ownerSeatId: 1, attachedToCardId: 'elf' }
    const creature = (id: string, typeLine: string) => ({ id, name: id, type_line: typeLine, power: '2', toughness: '2', ownerSeatId: 1 })
    const seats = [seat(1, { battlefieldCards: [orcrist, creature('elf', 'Creature — Elf Warrior'),
      creature('elf2', 'Creature — Elf'), creature('warrior', 'Creature — Human Warrior'), creature('goblin', 'Creature — Goblin')] }), seat(2)]
    const state = turnState()

    expect(queueTriggeredAbilities(seats, state, [{ type: 'damage-dealt', sourceCardId: 'elf', sourceControllerSeatId: 1,
      sourceIsCreature: true, targetSeatId: 2, amount: 2, combatDamage: true }], getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')).toHaveLength(3)
  })
  it('flips a coin with Bottle of Suleiman: a 5/5 Djinn on a win, 5 damage to you on a loss', async () => {
    const bottle = { ...(await loadCard('Bottle of Suleiman')), id: 'bottle', ownerSeatId: 1 }
    const [instruction] = getCardActivatedAbilityDefinition(bottle as any)?.activatedAbilities?.[0]?.instructions ?? []
    // The flip is random: over forty flips both outcomes occur, and nothing else.
    const outcomes = new Set(Array.from({ length: 40 }, () => {
      const seats = [seat(1), seat(2)]
      executeRuleInstruction(seats, turnState(), { sourceCardId: 'bottle', controllerSeatId: 1 }, instruction, [])
      const djinn = seats[0].battlefieldCards.find((card: any) => card.name === 'Djinn')
      return djinn ? `djinn ${djinn.power}/${djinn.toughness}` : `life ${seats[0].lifeTotal}`
    }))
    expect([...outcomes].sort()).toEqual(['djinn 5/5', 'life 35'])
  })
})
