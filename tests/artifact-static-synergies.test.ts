import { manaOf } from './support/compiled'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { getBattlefieldContinuousEffects, getCardActivatedAbilityDefinition,
  getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics, getStaticAbilityActivationRestriction } from '../server/rules-characteristics.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'

const names = ['Cursed Totem', 'Damping Matrix', 'Excavator', 'Horizon Stone', 'Kill Switch',
  "Krark's Thumb", 'Mirran Safehouse', 'Null Rod', 'Pithing Needle', 'Rusted Relic',
  'Sorcerous Spyglass', 'Static Orb', 'Storage Matrix', 'The Blackstaff of Waterdeep',
  'Twinning Staff', 'Unwinding Clock', 'Winter Orb']

function makeTurn(step = 'precombatMain', activeSeatId = 1): any {
  return { turnNumber: 1, activeSeatId, prioritySeatId: activeSeatId, step, rulesEnabled: true,
    passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [], continuousEffects: [],
    replacementEffects: [], combatPhaseNumber: 1 }
}
function makeSeat(id = 1, overrides = {}): any {
  return { id, resumeToken: `seat-${id}`, lifeTotal: 40, manaCounters: { white: 0, blue: 0,
    black: 0, red: 0, green: 0, colorless: 0 }, mainDeck: [], deckCount: 0, handCards: [],
    handCount: 0, battlefieldCards: [], graveyardCards: [], graveyardCount: 0, exileCards: [],
    ...overrides }
}
function card(id, name, type_line, oracle_text = '', mana_cost = '{0}', cmc = 0, extra = {}): any {
  return { id, name, type_line, oracle_text, mana_cost, cmc, colors: [], keywords: [],
    keywordValues: {}, keywordCosts: {}, card_faces: [], produced_mana: [], rotation: 0, ...extra }
}
function activate(seats, turnState, sourceId, abilityIndex = 0, options: any = {}) {
  return activateLandAbility(seats, turnState, options.actorSeatId ?? 1, sourceId, abilityIndex,
    options.targetCardId, options.xValue, options.targetSeatId, options.discardCardId,
    options.graveyardCardId, options.sacrificeCreatureCardId, options.sacrificeLandCardId,
    options.graveyardCostCardIds, options.additionalPermanentCostCardIds,
    options.secondTargetCardId, options.targetStackObjectId)
}

describe('Artifact static synergies and rule modifiers cohort', () => {
  it('audits every Commander-legal card and validates its structured rules', async () => {
    const SQL = await initSqlJs()
    const db = new SQL.Database()
    const escaped = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const result = db.exec('SELECT id,name,type_line,cmc,mana_cost,colors,keywords,keyword_values,keyword_costs,oracle_text,produced_mana,card_faces,legalities FROM cards WHERE name IN (' + escaped + ')')
    const cards = new Map()
    try {
      for (const row of result[0]?.values ?? []) {
        const [id, name, type_line, cmc, mana_cost, colors, keywords, keywordValues,
          keywordCosts, oracle_text, produced_mana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal' || cards.has(name)) continue
        cards.set(name, { id, name, type_line, cmc: Number(cmc), mana_cost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text, produced_mana: JSON.parse(produced_mana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]') })
      }
    } finally { db.close() }
    expect([...cards.keys()].sort()).toEqual([...names].sort())
    for (const name of names) {
      expect(getCardSpellDefinition(cards.get(name)), name).toBeTruthy()
      expect(getCardRuleDefinition(cards.get(name)), name).toBeTruthy()
      for (const ability of getCardRuleDefinition(cards.get(name))?.activatedAbilities ?? []) {
        for (const instruction of ability.instructions ?? []) {
          expect(isValidRuleInstruction(instruction), `${name}: ${instruction.type}`).toBe(true)
        }
      }
    }
  })

  it('enforces Cursed Totem, Damping Matrix, Null Rod, and chosen-name restrictions', () => {
    const creatureLand = card('dryad', 'Dryad Arbor', 'Creature Land — Forest Dryad', '', '{0}', 0,
      { produced_mana: ['G'] })
    const sphere = card('sphere', 'Chimeric Sphere', 'Artifact', 'Animate', '{3}', 3)
    const damping = card('damping', 'Damping Matrix', 'Artifact',
      "Activated abilities of artifacts and creatures can't be activated unless they're mana abilities.")
    const seats = [makeSeat(1, { battlefieldCards: [damping, sphere], manaCounters: {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })]
    const state = makeTurn()
    expect(activate(seats, state, sphere.id).error).toMatch(/Damping Matrix/)
    expect(getStaticAbilityActivationRestriction(seats, creatureLand, true, state)).toBeNull()
    seats[0].battlefieldCards.push(card('totem', 'Cursed Totem', 'Artifact',
      "Activated abilities of creatures can't be activated."))
    expect(getStaticAbilityActivationRestriction(seats, creatureLand, true, state)).toMatch(/Cursed Totem/)
    const needle = card('needle', 'Pithing Needle', 'Artifact',
      "As this artifact enters, choose a card name.\nActivated abilities of sources with the chosen name can't be activated unless they're mana abilities.", '{1}', 1,
      { chosenCardName: 'Chimeric Sphere' })
    seats[0].battlefieldCards.push(needle)
    expect(activate(seats, state, sphere.id).error).toMatch(/Damping Matrix/)
    seats[0].battlefieldCards = [sphere, card('rod', 'Null Rod', 'Artifact',
      "Activated abilities of artifacts can't be activated.")]
    expect(getStaticAbilityActivationRestriction(seats, sphere, true, state)).toMatch(/Null Rod/)
    seats[0].battlefieldCards = [sphere, needle]
    expect(getStaticAbilityActivationRestriction(seats, sphere, false, state)).toMatch(/chosen name/)
  })

  it('sacrifices a basic land to grant its landwalk type until end of turn', () => {
    const excavator = card('excavator', 'Excavator', 'Artifact', '', '{3}', 3)
    const forest = card('forest', 'Forest', 'Basic Land — Forest', '', '{0}', 0)
    const creature = card('creature', 'Bear', 'Creature — Bear', '', '{2}', 2,
      { power: '2', toughness: '2' })
    const player = makeSeat(1, { battlefieldCards: [excavator, forest, creature] })
    const seats = [player]
    const state = makeTurn()
    expect(activate(seats, state, excavator.id, 0,
      { targetCardId: creature.id, sacrificeLandCardId: forest.id }).error).toBeUndefined()
    expect(player.battlefieldCards.some((permanent) => permanent.id === forest.id)).toBe(false)
    expect(resolveTopOfStack(seats, state).error).toBeUndefined()
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('forestwalk')
  })

  it('keeps unspent mana as colorless with Horizon Stone', () => {
    const player = makeSeat(1, { battlefieldCards: [card('horizon', 'Horizon Stone', 'Artifact',
      'If you would lose unspent mana, that mana becomes colorless instead.')],
      manaCounters: { white: 2, blue: 1, black: 0, red: 0, green: 0, colorless: 1 } })
    const state = makeTurn()
    const result = advanceCombatStep([player], state)
    expect(result.error).toBeUndefined()
    expect(player.manaCounters).toEqual({ white: 0, blue: 0, black: 0, red: 0,
      green: 0, colorless: 4 })
  })

  it('taps and freezes other artifacts with Kill Switch until it untaps', () => {
    const switchCard = card('switch', 'Kill Switch', 'Artifact', '', '{3}', 3)
    const target = card('target', 'Mana Rock', 'Artifact')
    const player = makeSeat(1, { battlefieldCards: [switchCard, target], manaCounters: {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    const seats = [player, makeSeat(2)]
    const state = makeTurn()
    expect(activate(seats, state, switchCard.id).error).toBeUndefined()
    expect(resolveTopOfStack(seats, state).error).toBeUndefined()
    expect(switchCard.rotation).toBe(90)
    expect(target.rotation).toBe(90)
    expect(target.doesNotUntapWhileSourceTappedCardIds).toContain(switchCard.id)
    const opponentTurn = advanceTurnWithCombat(seats, { ...state, step: 'postcombatMain', activeSeatId: 1 })
    advanceTurnWithCombat(seats, { ...opponentTurn, step: 'postcombatMain', activeSeatId: 2 })
    expect(target.rotation).toBe(90)
  })

  it('applies Rusted Relic metalcraft and removes it when artifact count falls', () => {
    const relic = card('relic', 'Rusted Relic', 'Artifact')
    const player = makeSeat(1, { battlefieldCards: [relic, card('a', 'A', 'Artifact'),
      card('b', 'B', 'Artifact')] })
    const seats = [player]
    const effects = getBattlefieldContinuousEffects(seats)
    expect(deriveCardCharacteristics(relic, effects, seats, makeTurn()))
      .toMatchObject({ typeLine: expect.stringContaining('Creature'), power: 5, toughness: 5 })
    player.battlefieldCards.splice(1, 1)
    expect(deriveCardCharacteristics(relic, getBattlefieldContinuousEffects(seats), seats, makeTurn())
      .typeLine).not.toContain('Creature')
  })

  it('copies the chosen opponent hand name with Sorcerous Spyglass and blocks that ability', () => {
    const spyglass = card('spyglass', 'Sorcerous Spyglass', 'Artifact',
      "As this artifact enters, look at an opponent's hand, then choose any card name.\nActivated abilities of sources with the chosen name can't be activated unless they're mana abilities.", '{2}', 2)
    const disabled = card('sphere', 'Chimeric Sphere', 'Artifact', 'Animate', '{3}', 3)
    const opponent = makeSeat(2, { handCards: [card('hidden', 'Chimeric Sphere', 'Artifact')] })
    const controller = makeSeat(1, { handCards: [spyglass], battlefieldCards: [disabled],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } })
    const seats = [controller, opponent]
    const state = makeTurn()
    expect(castSpell(seats, state, 1, spyglass.id, getCardSpellDefinition(spyglass)).error).toBeUndefined()
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.suggestions).toContain('Chimeric Sphere')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'Chimeric Sphere' }).ok).toBe(true)
    const permanent = controller.battlefieldCards.find((item) => item.id === spyglass.id)
    expect(permanent?.chosenCardName).toBe('Chimeric Sphere')
    state.prioritySeatId = 1
    expect(activate(seats, state, disabled.id).error).toMatch(/chosen name/)
  })

  it('grants Mirran Safehouse land abilities from graveyards, including mana abilities', () => {
    const safehouse = card('safehouse', 'Mirran Safehouse', 'Artifact',
      'As long as this artifact is on the battlefield, it has all activated abilities of all land cards in all graveyards.')
    const port = card('port', 'Rishadan Port', 'Land', '{T}: Add {C}.\n{1}, {T}: Tap target land.',
      '', 0, { produced_mana: ['C'] })
    const targetLand = card('target-land', 'Island', 'Basic Land — Island')
    const player = makeSeat(1, { battlefieldCards: [safehouse, targetLand], graveyardCards: [port],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 } })
    const seats = [player]
    const abilities = getCardActivatedAbilityDefinition(safehouse, seats)?.activatedAbilities ?? []
    const isTapTargetLand = (ability: { targetFilter?: string; instructions?: { program?: { op?: string }[] }[] }) =>
      ability.targetFilter === 'land'
      && ability.instructions?.some((instruction) => instruction.program?.some((step) => step.op === 'tap')) === true
    expect(abilities.some(isTapTargetLand)).toBe(true)
    expect(abilities.some((ability) => ability.manaAbility === true
      && ability.instructions?.some((instruction) => manaOf(instruction)?.color === 'colorless'))).toBe(true)
    const tapIndex = abilities.findIndex(isTapTargetLand)
    const state = makeTurn()
    expect(activate(seats, state, safehouse.id, tapIndex,
      { targetCardId: targetLand.id }).error).toBeUndefined()
    expect(resolveTopOfStack(seats, state).error).toBeUndefined()
    expect(targetLand.rotation).toBe(90)
  })

  it('uses Blackstaff animation while it remains tapped', () => {
    const staff = card('staff', 'The Blackstaff of Waterdeep', 'Artifact', '', '{1}{U}', 2)
    const target = card('target', 'Relic', 'Artifact')
    const player = makeSeat(1, { battlefieldCards: [staff, target], manaCounters: {
      white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 } })
    const other = makeSeat(2)
    const seats = [player, other]
    const state = makeTurn()
    expect(activate(seats, state, staff.id, 0, { targetCardId: target.id }).error).toBeUndefined()
    expect(resolveTopOfStack(seats, state).error).toBeUndefined()
    expect(deriveCardCharacteristics(target, state.continuousEffects, seats, state))
      .toMatchObject({ typeLine: expect.stringContaining('Creature'), power: 4, toughness: 4 })
    const otherTurn = advanceTurnWithCombat(seats, { ...state, step: 'postcombatMain' })
    expect(deriveCardCharacteristics(target, otherTurn.continuousEffects, seats, otherTurn).power).toBe(4)
    const ownerTurn = advanceTurnWithCombat(seats, { ...otherTurn, step: 'postcombatMain' })
    expect(staff.rotation).toBe(0)
    expect(deriveCardCharacteristics(target, ownerTurn.continuousEffects, seats, ownerTurn)
      .typeLine).not.toContain('Creature')
  })

  it('applies Static Orb and Winter Orb untap limits, Storage Matrix type choice, and Clock untaps', () => {
    const makeTapped = (name: string, type_line: string, id: string) =>
      card(id, name, type_line, '', '{0}', 0, { rotation: 90 })
    const orb = card('orb', 'Static Orb', 'Artifact')
    const lands = [makeTapped('Forest', 'Basic Land — Forest', 'l1'),
      makeTapped('Island', 'Basic Land — Island', 'l2'),
      makeTapped('Mountain', 'Basic Land — Mountain', 'l3')]
    const active = makeSeat(2, { battlefieldCards: lands })
    const controller = makeSeat(1, { battlefieldCards: [orb] })
    const seats = [controller, active]
    const next = advanceTurnWithCombat(seats, makeTurn('postcombatMain', 1))
    expect(next.optionalUntapCardIds).toEqual(expect.arrayContaining(['l1', 'l2', 'l3']))
    expect(advanceCombatStep(seats, next).error).toMatch(/no more than 2/)
    expect(advanceCombatStep(seats, next, [], ['l3']).error).toBeUndefined()

    const winter = card('winter', 'Winter Orb', 'Artifact')
    const winterLands = [makeTapped('Forest', 'Basic Land — Forest', 'w1'),
      makeTapped('Island', 'Basic Land — Island', 'w2')]
    const winterSeats = [makeSeat(1, { battlefieldCards: [winter] }),
      makeSeat(2, { battlefieldCards: winterLands })]
    const winterNext = advanceTurnWithCombat(winterSeats, makeTurn('postcombatMain', 1))
    expect(advanceCombatStep(winterSeats, winterNext).error).toMatch(/no more than 1 land/)
    expect(advanceCombatStep(winterSeats, winterNext, [], ['w2']).error).toBeUndefined()

    const matrix = card('matrix', 'Storage Matrix', 'Artifact')
    const matrixSeats = [makeSeat(1, { battlefieldCards: [matrix] }), makeSeat(2, {
      battlefieldCards: [makeTapped('Relic', 'Artifact', 'm1'),
        makeTapped('Bear', 'Creature — Bear', 'm2'), makeTapped('Forest', 'Land — Forest', 'm3')],
    })]
    const matrixNext = advanceTurnWithCombat(matrixSeats, makeTurn('postcombatMain', 1))
    expect(advanceCombatStep(matrixSeats, matrixNext).error).toMatch(/only one chosen type/)
    expect(advanceCombatStep(matrixSeats, matrixNext, [], ['m2', 'm3']).error).toBeUndefined()

    const clock = card('clock', 'Unwinding Clock', 'Artifact')
    const otherArtifact = makeTapped('Mana Rock', 'Artifact', 'clock-target')
    const clockSeats = [makeSeat(1, { battlefieldCards: [clock, otherArtifact] }), makeSeat(2)]
    advanceTurnWithCombat(clockSeats, makeTurn('postcombatMain', 2))
    expect(otherArtifact.rotation).toBe(0)
  })

  it('lets Twinning Staff make an additional spell copy and Krark’s Thumb flip twice', () => {
    const staff = card('staff', 'Twinning Staff', 'Artifact',
      'If you would copy a spell one or more times, instead copy it that many times plus an additional time. You may choose new targets for the additional copy.\n{7}, {T}: Copy target instant or sorcery spell you control. You may choose new targets for the copy.', '{3}', 3)
    const instant = card('instant', 'Test Bolt', 'Instant', '', '{0}', 0)
    const player = makeSeat(1, { handCards: [instant], battlefieldCards: [staff], manaCounters: {
      white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 7 } })
    const seats = [player]
    const state = makeTurn()
    expect(castSpell(seats, state, 1, instant.id, { speed: 'instant', manaCost: { generic: 0 },
      instructions: [] }).error).toBeUndefined()
    const targetStackObjectId = state.stack.at(-1)?.id
    expect(activate(seats, state, staff.id, 0, { targetStackObjectId }).error).toBeUndefined()
    expect(resolveTopOfStack(seats, state).error).toBeUndefined()
    expect(state.stack.filter((item) => item.spellCopy === true)).toHaveLength(2)

    const thumb = card('thumb', "Krark's Thumb", 'Artifact',
      'If you would flip a coin, instead flip two coins and ignore one.')
    const coinSeat = makeSeat(1, { battlefieldCards: [thumb] })
    const coinState = makeTurn()
    coinState.stack.push({ id: 'flip', kind: 'activatedAbility', controllerSeatId: 1,
      sourceCardId: thumb.id, ownerSeatId: 1, cardSnapshot: thumb,
      instructions: [{ type: 'effectProgram', program: [{"op":"flipCoin","bind":"coin"},{"do":"if","condition":{"chosen":"coin","value":"won"},"then":[{"op":"createTokens","amount":1,"token":{"name":"Wirefly","typeLine":"Token Artifact Creature — Wirefly","colors":[],"power":2,"toughness":2,"keywords":[]}}]}] }] })
    const flipEvent = resolveTopOfStack([coinSeat], coinState)
    expect(flipEvent.error).toBeUndefined()
    expect(flipEvent.events?.find((event) => event.type === 'coin-flipped')?.flips).toHaveLength(2)
  })
})
