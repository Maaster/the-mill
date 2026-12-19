import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { asExecuted, compiled, legacy, entryChoice, manaOf } from './support/compiled'
import {
  getBattlefieldContinuousEffects,
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import {
  deriveCardCharacteristics,
} from '../server/rules-characteristics.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  putObjectOnStack,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import {
  getCardActivatedAbilityDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'

const cohortNames = [
  'Ancient Cornucopia', "Arcum's Astrolabe", 'Blinkmoth Urn', 'Brass Infiniscope',
  'Caged Sun', 'Coldsteel Heart', 'Coveted Jewel', 'Ebony Fly', 'Extraplanar Lens',
  'Five Hundred Year Diary', 'Forsaken Monument', 'Gauntlet of Might', 'Gauntlet of Power',
  'Guardian Idol', 'Heraldic Banner', 'Herd Heirloom', "Hierophant's Chalice",
  'Interdimensional Web Watch', 'Izzet Keyrune', 'Khalni Gem', 'Lapis Orb of Dragonkind',
  "Loki's Scepter", 'Lotus Bloom', "Machine God's Effigy", 'Mana Geode', 'Mana Vault',
  'Meteorite', 'Misleading Signpost', 'Mistvein Borderpost', 'Model of Unity',
]

async function loadCommanderCards() {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const escapedNames = cohortNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const result = database.exec(`
    SELECT id, name, type_line, mana_cost, oracle_text, colors, keywords,
      keyword_values, keyword_costs, legalities, card_faces, power, toughness
    FROM cards WHERE name IN (${escapedNames})
  `)
  const cards = new Map<string, any>()
  const profiles = new Map<string, Set<string>>()
  const printings = new Map<string, number>()
  try {
    for (const row of result[0]?.values ?? []) {
      const [id, name, typeLine, manaCost, oracleText, colors, keywords, keywordValues,
        keywordCosts, legalities, cardFaces, power, toughness] = row
      if (JSON.parse(String(legalities || '{}')).commander !== 'legal') continue
      const faces = JSON.parse(String(cardFaces || '[]'))
      const profile = String(oracleText || faces.map((face: { oracle_text?: string }) =>
        face.oracle_text ?? '').join(' // '))
      profiles.set(String(name), profiles.get(String(name)) ?? new Set())
      profiles.get(String(name))?.add(profile)
      printings.set(String(name), (printings.get(String(name)) ?? 0) + 1)
      cards.set(String(name), cards.get(String(name)) ?? {
        id,
        name,
        type_line: typeLine,
        mana_cost: manaCost,
        oracle_text: oracleText,
        colors: JSON.parse(String(colors || '[]')),
        keywords: JSON.parse(String(keywords || '[]')),
        keywordValues: JSON.parse(String(keywordValues || '{}')),
        keywordCosts: JSON.parse(String(keywordCosts || '{}')),
        card_faces: faces,
        power,
        toughness,
      })
    }
  } finally {
    database.close()
  }
  return { cards, profiles, printings }
}

describe('residual artifact triggered timing issue 62', () => {
  it('audits Commander-legal local Oracle profiles across all 30 names', async () => {
    const { cards, profiles, printings } = await loadCommanderCards()
    expect([...profiles.keys()].sort()).toEqual([...cohortNames].sort())
    for (const name of cohortNames) {
      expect(printings.get(name), `${name} has a Commander-legal printing`).toBeGreaterThan(0)
      expect(profiles.get(name), `${name} has one Oracle profile`).toHaveProperty('size', 1)
      expect(getCardSpellDefinition(cards.get(name)), `${name} has a supported spell definition`)
        .not.toBeNull()
    }
  })

  it('compiles snow payment, artifact entry choices, and entry-tapped characteristics', async () => {
    const { cards } = await loadCommanderCards()
    const astrolabe = getCardSpellDefinition(cards.get("Arcum's Astrolabe"))
    expect(astrolabe?.manaCost).toEqual({ generic: 0, snow: 1 })
    const astrolabePermanent = { ...cards.get("Arcum's Astrolabe"), ownerSeatId: 1 }
    const astrolabeSeat = { id: 1, battlefieldCards: [astrolabePermanent] }
    expect(flatBattlefieldTriggers([astrolabeSeat], [{
      type: 'permanent-entered',
      cardId: astrolabePermanent.id,
      seatId: 1,
      scryfallUri: 'local:astrolabe',
    }], { turnNumber: 1 })).toContainEqual(expect.objectContaining({
      eventType: 'permanent-entered',
      instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
    }))

    for (const name of ['Caged Sun', 'Coldsteel Heart', 'Gauntlet of Power', 'Heraldic Banner']) {
      expect(getCardSpellDefinition(cards.get(name))?.instructions, name)
        .toContainEqual(entryChoice('chosenManaColor'))
    }
    for (const name of [
      'Coldsteel Heart', 'Ebony Fly', 'Five Hundred Year Diary', 'Guardian Idol',
    ]) {
      expect(getCardSpellDefinition(cards.get(name))?.entersTapped, name).toBe(true)
    }
  })

  it('detects the implemented artifact entry triggers with their correct choices', async () => {
    const { cards } = await loadCommanderCards()
    const cases = [
      {
        name: "Arcum's Astrolabe",
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 1 })],
      },
      {
        name: 'Coveted Jewel',
        instructions: [compiled({ type: 'drawCards', seatId: 'controller', count: 3 })],
      },
      {
        name: "Hierophant's Chalice",
        targetKind: 'player',
        instructions: [
          compiled({ type: 'loseLife', targetSeatId: 'targetSeat', amount: 1 }),
          compiled({ type: 'gainLife', seatId: 'controller', amount: 1 }),
        ],
      },
      {
        name: 'Khalni Gem',
        instructions: [{ type: 'effectProgram', program: [
          { do: 'chooseObjects', chooser: 'you', from: { controller: 'you', typeLineHas: 'Land', flipped: false },
            min: 2, max: 2, bind: 'lands', prompt: "Choose 2 lands you control to return to their owners' hands." },
          { op: 'move', objects: { binding: 'lands' }, to: 'hand' }] }],
      },
      {
        name: 'Mana Geode',
        instructions: [compiled({ type: 'scry', seatId: 'controller', count: 1 })],
      },
      {
        name: 'Meteorite',
        targetKind: 'anyDamageTarget',
        instructions: [legacy({ type: 'dealDamage', amount: 2, targetMode: 'anyDamageTarget' })],
      },
    ]

    for (const { name, targetKind, instructions } of cases) {
      const permanent = { ...cards.get(name), ownerSeatId: 1 }
      const abilities = flatBattlefieldTriggers([{
        id: 1,
        battlefieldCards: [permanent],
      }], [{
        type: 'permanent-entered',
        cardId: permanent.id,
        seatId: 1,
        scryfallUri: `local:${name}`,
      }], { turnNumber: 1 })
      expect(abilities, `${name} entry trigger`).toContainEqual(expect.objectContaining({
        eventType: 'permanent-entered',
        instructions,
        ...(targetKind ? { targetKind } : {}),
      }))
    }
  })

  it('chooses a mana type produced by an imprinted land for Extraplanar Lens', async () => {
    const { cards } = await loadCommanderCards()
    const lens = {
      ...cards.get('Extraplanar Lens'),
      ownerSeatId: 1,
      extraplanarLensImprintedLandName: 'Dual Source',
    }
    const land = {
      id: 'dual-source',
      name: 'Dual Source',
      type_line: 'Land',
      ownerSeatId: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards: [lens, land],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      restrictedManaCounters: {},
    }
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const event = {
      type: 'mana-produced',
      sourceCardId: land.id,
      seatId: seat.id,
      manaColors: ['white', 'blue'],
      typeLine: land.type_line,
      isLandAbility: true,
      isPermanentTappedForMana: true,
    }
    const abilities = flatBattlefieldTriggers([seat], [event], state)
    expect(queueTriggeredAbilities([seat], state, [event], abilities)).toBe(1)
    expect(resolveTopOfStack([seat], state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: seat.id,
      decision: { type: 'chooseOption', options: [{ value: 'white', label: 'White' }, { value: 'blue', label: 'Blue' }] },
    })
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'green' }).ok)
      .toBe(false)
    expect(resolvePendingKeywordChoice([seat], state, seat.id, { value: 'blue' }).ok)
      .toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seat.manaCounters.blue).toBe(1)
    expect(seat.manaCounters.white).toBe(0)
  })

  it('imprints a controlled land and doubles mana from another land with that name', async () => {
    const { cards } = await loadCommanderCards()
    const lens = { ...cards.get('Extraplanar Lens'), ownerSeatId: 1 }
    const imprintedLand = {
      id: 'imprinted-island',
      name: 'Island',
      type_line: 'Basic Land — Island',
      ownerSeatId: 1,
    }
    const matchingLand = {
      id: 'matching-island',
      name: 'Island',
      type_line: 'Basic Land — Island',
      ownerSeatId: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards: [lens, imprintedLand, matchingLand],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      restrictedManaCounters: {},
    }
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const entryEvent = {
      type: 'permanent-entered',
      cardId: lens.id,
      seatId: seat.id,
    }
    const entryAbilities = flatBattlefieldTriggers([seat], [entryEvent], state)
    expect(queueTriggeredAbilities([seat], state, [entryEvent], entryAbilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice([seat], state, seat.id, {
      value: imprintedLand.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.exileCards).toContain(imprintedLand)
    expect(lens.extraplanarLensImprintedLandName).toBe('Island')

    const manaEvent = {
      type: 'mana-produced',
      sourceCardId: matchingLand.id,
      seatId: seat.id,
      manaColors: ['blue'],
      typeLine: matchingLand.type_line,
      isLandAbility: true,
      isPermanentTappedForMana: true,
    }
    const manaAbilities = flatBattlefieldTriggers([seat], [manaEvent], state)
    expect(queueTriggeredAbilities([seat], state, [manaEvent], manaAbilities)).toBe(1)
    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.manaCounters.blue).toBe(1)
  })

  it('compiles the remaining issue 62 artifact triggers from local Oracle text', async () => {
    const { cards } = await loadCommanderCards()
    const cases = [
      {
        name: 'Ebony Fly',
        event: { type: 'creature-attacks', sourceCardId: 'source', cardId: 'source' },
        instructionType: 'effectProgram',
      },
      {
        name: 'Izzet Keyrune',
        event: {
          type: 'damage-dealt',
          sourceCardId: 'source',
          targetSeatId: 2,
          combatDamage: true,
        },
        // Its optional draw-then-discard is an effect program at the source.
        instructionType: 'effectProgram',
      },
      {
        name: "Loki's Scepter",
        event: { type: 'permanent-entered', cardId: 'source', seatId: 1 },
        // Gaining control is an effect program at the source.
        instructionType: 'effectProgram',
      },
      {
        name: 'Misleading Signpost',
        event: { type: 'permanent-entered', cardId: 'source', seatId: 1 },
        instructionType: 'effectProgram',
        step: 'declareAttackers',
      },
      {
        name: 'Model of Unity',
        event: {
          type: 'vote-finished',
          votes: [
            { seatId: 1, choice: 'left' },
            { seatId: 2, choice: 'left' },
            { seatId: 3, choice: 'right' },
          ],
        },
        instructionType: 'effectProgram',
      },
    ]
    for (const testCase of cases) {
      const source = { ...cards.get(testCase.name), ownerSeatId: 1 }
      const event = { ...testCase.event, cardId: testCase.event.cardId ?? source.id,
        sourceCardId: testCase.event.sourceCardId ?? source.id,
        ...(testCase.event.type === 'permanent-entered' ? { scryfallUri: `local:${source.name}` } : {}) }
      const seat = { id: 1, battlefieldCards: [source] }
      const definitions = flatBattlefieldTriggers(
        [seat],
        [event],
        { turnNumber: 1, step: testCase.step ?? 'precombatMain' },
      )
      expect(definitions, testCase.name).toContainEqual(expect.objectContaining({
        eventType: event.type,
        instructions: expect.arrayContaining([
          expect.objectContaining({ type: testCase.instructionType }),
        ]),
      }))
    }
  })

  it('finishes a shared vote and prompts matching voters through Model of Unity', async () => {
    const { cards } = await loadCommanderCards()
    const model = { ...cards.get('Model of Unity'), ownerSeatId: 1 }
    const makeSeat = (id: number, battlefieldCards: any[] = []): any => ({
      id,
      resumeToken: `seat-${id}`,
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards,
      graveyardCards: [],
      exileCards: [],
    })
    const seats = [makeSeat(1, [model]), makeSeat(2), makeSeat(3)]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    expect(putObjectOnStack(seats, state, 1, {
      kind: 'activatedAbility',
      controllerSeatId: 1,
      sourceCardId: model.id,
      cardSnapshot: model,
      instructions: [{ type: 'effectProgram', program: [
        { do: 'vote', prompt: 'Vote: left or right.', choices: [{ value: 'left', label: 'left' }, { value: 'right', label: 'right' }],
          bind: 'vote' },
        { op: 'mark', mark: 'votesFinished', data: { binding: 'vote' } }] }],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      chooserSeatId: 1,
      decision: { type: 'chooseOption', options: [{ value: 'left' }, { value: 'right' }] },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, {
      value: 'left',
    }, getBattlefieldTriggeredAbilities).ok).toBe(false)
    expect(resolvePendingKeywordChoice(seats, state, 1, {
      value: 'not-an-option',
    }, getBattlefieldTriggeredAbilities).ok).toBe(false)
    for (const [seatId, choice] of [[1, 'left'], [2, 'left'], [3, 'right']] as const) {
      const result = resolvePendingKeywordChoice(
        seats,
        state,
        seatId,
        { value: choice },
        getBattlefieldTriggeredAbilities,
      )
      expect(result.ok).toBe(true)
      if (seatId < 3) {
        expect(state.pendingKeywordChoice).toMatchObject({
          decision: { type: 'chooseOption' },
          chooserSeatId: seatId + 1,
        })
      }
    }
    expect(state.stack.at(-1)?.sourceCardId).toBe(model.id)
    expect(state.stack.at(-1)?.controllerSeatId).toBe(1)
    expect(state.stack.at(-1)?.instructions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'effectProgram',
        bindings: { vote: { votes: [
          { seatId: 1, choice: 'left' },
          { seatId: 2, choice: 'left' },
          { seatId: 3, choice: 'right' },
        ] } },
      }),
    ]))
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice, JSON.stringify({
      pending: state.pendingKeywordChoice,
      stack: state.stack.map((item) => ({ kind: item.kind, instructions: item.instructions })),
    })).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'yesNo' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'no' }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 2,
      decision: { type: 'yesNo' },
    })
    expect(resolvePendingKeywordChoice(seats, state, 2, { value: 'no' }).ok).toBe(true)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
  })

  it("temporarily steals and returns Loki's Scepter's target creature", async () => {
    const { cards } = await loadCommanderCards()
    const scepter = { ...cards.get("Loki's Scepter"), ownerSeatId: 1 }
    const creature: any = {
      id: 'scepter-target',
      name: 'Opponent Creature',
      type_line: 'Creature — Human',
      power: 2,
      toughness: 2,
      colors: [],
      keywords: [],
      ownerSeatId: 2,
      rotation: 90,
    }
    const controller = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [scepter],
      graveyardCards: [],
    }
    const opponent = {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      battlefieldCards: [creature],
      graveyardCards: [],
    }
    const seats = [controller, opponent]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const event = {
      type: 'permanent-entered',
      cardId: scepter.id,
      seatId: controller.id,
      scryfallUri: `local:${scepter.name}`,
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      value: creature.id,
    }).ok).toBe(true)
    expect(state.stack.at(-1)?.instructions).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'effectProgram', targetCardId: creature.id,
        program: [expect.objectContaining({ op: 'gainControlUntilEndOfTurn' })] }),
      legacy({ type: 'untapPermanent', targetCardId: creature.id }),
      legacy({ type: 'addContinuousEffect' }),
    ]))
    const triggerResolution = resolveTopOfStack(seats, state)
    expect(triggerResolution, JSON.stringify(triggerResolution)).toMatchObject({ ok: true })
    expect(controller.battlefieldCards).toContain(creature)
    expect(opponent.battlefieldCards).not.toContain(creature)
    expect(creature.rotation).toBe(0)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).typeLine)
      .toContain('Villain')
    expect(deriveCardCharacteristics(creature, state.continuousEffects, seats, state).keywords)
      .toContain('Haste')

    expireEndOfTurnEffects(state, seats)
    expect(opponent.battlefieldCards).toContain(creature)
    expect(controller.battlefieldCards).not.toContain(creature)
  })

  it('redirects an attacker from a player to that player’s planeswalker', async () => {
    const { cards } = await loadCommanderCards()
    const signpost = { ...cards.get('Misleading Signpost'), ownerSeatId: 1 }
    const attacker = {
      id: 'redirected-attacker',
      name: 'Attacker',
      type_line: 'Creature — Soldier',
      power: 2,
      toughness: 2,
      colors: [],
      keywords: [],
      ownerSeatId: 1,
    }
    const planeswalker = {
      id: 'redirect-target',
      name: 'Jace',
      type_line: 'Planeswalker — Jace',
      loyalty: '5',
      numberCounter: 5,
      ownerSeatId: 2,
    }
    const controller = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [signpost, attacker],
    }
    const opponent = {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      battlefieldCards: [planeswalker],
    }
    const seats = [controller, opponent]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareAttackers',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: opponent.id }],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const event = {
      type: 'permanent-entered',
      cardId: signpost.id,
      seatId: controller.id,
      scryfallUri: `local:${signpost.name}`,
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      value: attacker.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(expect.objectContaining({ value: planeswalker.id }))
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      value: planeswalker.id,
    }).ok).toBe(true)
    expect(state.attackers[0]).toMatchObject({
      cardId: attacker.id,
      defenderSeatId: opponent.id,
      defenderCardId: planeswalker.id,
    })
  })

  it('redirects an attacker to a Battle protected by an opponent', async () => {
    const { cards } = await loadCommanderCards()
    const signpost = { ...cards.get('Misleading Signpost'), ownerSeatId: 1 }
    const attacker = {
      id: 'battle-redirected-attacker',
      name: 'Attacker',
      type_line: 'Creature — Soldier',
      power: 2,
      toughness: 2,
      colors: [],
      keywords: [],
      ownerSeatId: 1,
    }
    const battle = {
      id: 'redirect-target-battle',
      name: 'Invasion of Test',
      type_line: 'Battle — Siege',
      defense: '4',
      defenseCounters: 4,
      battleProtectorSeatId: 2,
      ownerSeatId: 3,
    }
    const controller = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      battlefieldCards: [signpost, attacker],
    }
    const protector = {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      battlefieldCards: [],
    }
    const battleController = {
      id: 3,
      resumeToken: 'three',
      lifeTotal: 40,
      battlefieldCards: [battle],
    }
    const seats = [controller, protector, battleController]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'declareAttackers',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      attackers: [{ cardId: attacker.id, defenderSeatId: protector.id }],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const event = {
      type: 'permanent-entered',
      cardId: signpost.id,
      seatId: controller.id,
      scryfallUri: `local:${signpost.name}`,
    }
    const abilities = flatBattlefieldTriggers(seats, [event], state)
    expect(queueTriggeredAbilities(seats, state, [event], abilities)).toBe(1)
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      value: attacker.id,
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(state.pendingKeywordChoice?.decision?.options).toContainEqual(expect.objectContaining({ value: battle.id }))
    expect(resolvePendingKeywordChoice(seats, state, controller.id, {
      value: battle.id,
    }).ok).toBe(true)
    expect(state.attackers[0]).toMatchObject({
      cardId: attacker.id,
      defenderSeatId: protector.id,
      defenderCardId: battle.id,
    })
  })

  it('limits Herd Heirloom to a controlled 4-power creature and grants its abilities', async () => {
    const { cards } = await loadCommanderCards()
    const heirloom = { ...cards.get('Herd Heirloom'), ownerSeatId: 1, rotation: 0 }
    const creature: any = {
      id: 'heirloom-target',
      name: 'Large Creature',
      type_line: 'Creature — Bear',
      power: 4,
      toughness: 4,
      colors: [],
      keywords: [],
      ownerSeatId: 1,
    }
    const smallerCreature = { ...creature, id: 'smaller-creature', power: 3, toughness: 3 }
    const seat: any = {
      id: 1,
      resumeToken: 'one',
      lifeTotal: 40,
      mainDeck: [{ id: 'heirloom-draw' }],
      handCards: [],
      battlefieldCards: [heirloom, creature, smallerCreature],
      graveyardCards: [],
      exileCards: [],
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      restrictedManaCounters: {},
    }
    const opponent = {
      id: 2,
      resumeToken: 'two',
      lifeTotal: 40,
      mainDeck: [],
      handCards: [],
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
    }
    const seats = [seat, opponent]
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const abilityIndex = getCardActivatedAbilityDefinition(heirloom)?.activatedAbilities
      ?.findIndex((ability) => ability.instructions?.some((item) =>
        item.program?.[0]?.mark === 'combatDamageDraw')) ?? -1
    expect(abilityIndex).toBeGreaterThanOrEqual(0)
    expect(activateLandAbility(seats, state, 1, heirloom.id, abilityIndex, smallerCreature.id).ok)
      .toBe(false)
    expect(activateLandAbility(seats, state, 1, heirloom.id, abilityIndex, creature.id).ok)
      .toBe(true)
    const abilityResolution = resolveTopOfStack(seats, state)
    expect(abilityResolution, JSON.stringify(abilityResolution)).toMatchObject({ ok: true })
    expect(abilityResolution.stackObject?.instructions).toEqual(expect.arrayContaining([
      legacy({ type: 'addContinuousEffect' }),
      expect.objectContaining({ type: 'effectProgram', program: [expect.objectContaining({ mark: 'combatDamageDraw' })] }),
    ]))
    expect(state.continuousEffects, JSON.stringify(abilityResolution)).not.toHaveLength(0)
    expect(deriveCardCharacteristics(
      creature,
      [...getBattlefieldContinuousEffects(seats), ...state.continuousEffects],
      seats,
      state,
    ).keywords)
      .toContain('Trample')
    expect(creature.herdHeirloomCombatDrawUntilTurnNumber).toBe(1)
    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: creature.id,
      targetSeatId: 2,
      combatDamage: true,
      sourceIsCreature: true,
    }
    const damageTriggers = flatBattlefieldTriggers(seats, [damageEvent], state)
    expect(damageTriggers).toContainEqual(expect.objectContaining({
      eventType: 'damage-dealt',
      instructions: [compiled({ type: 'drawCards', count: 1 })],
    }))
    expect(queueTriggeredAbilities(seats, state, [damageEvent], damageTriggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seat.handCards.map((card) => card.id)).toContain('heirloom-draw')
    expireEndOfTurnEffects(state, seats)
    expect(creature.herdHeirloomCombatDrawUntilTurnNumber).toBeUndefined()
  })

  it('exiles up to two cards for Web Watch and grants play permission through the next turn', async () => {
    const { cards } = await loadCommanderCards()
    const source = { ...cards.get('Interdimensional Web Watch'), ownerSeatId: 1 }
    const topCards = [
      { id: 'library-bottom', name: 'Library bottom', ownerSeatId: 1 },
      { id: 'library-middle', name: 'Library middle', ownerSeatId: 1 },
      { id: 'library-top', name: 'Library top', ownerSeatId: 1 },
    ]
    const seat: any = {
      id: 1,
      resumeToken: 'seat-one',
      lifeTotal: 40,
      handCards: [],
      mainDeck: topCards,
      battlefieldCards: [source],
      graveyardCards: [],
      exileCards: [],
      deckCount: topCards.length,
      exileCount: 0,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
    const state: any = {
      turnNumber: 1,
      activeSeatId: 1,
      rulesEnabled: true,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      stack: [],
      continuousEffects: [],
      replacementEffects: [],
    }
    const enterTrigger = flatBattlefieldTriggers([seat], [{
      type: 'permanent-entered',
      cardId: source.id,
      seatId: 1,
      scryfallUri: 'local:web-watch',
    }], state)[0]
    expect(enterTrigger?.instructions).toEqual([{ type: 'effectProgram', program: [
      { op: 'exileTopForPlay', library: 'you', permission: 'play', duration: 'endOfNextTurn', amount: 2 }] }])
    expect(putObjectOnStack([seat], state, 1, {
      kind: 'triggeredAbility',
      controllerSeatId: 1,
      ownerSeatId: 1,
      sourceCardId: source.id,
      cardSnapshot: source,
      instructions: enterTrigger!.instructions,
    }).ok).toBe(true)

    expect(resolveTopOfStack([seat], state).ok).toBe(true)
    expect(seat.mainDeck.map((card) => card.id)).toEqual(['library-bottom'])
    expect(seat.exileCards.map((card) => card.id)).toEqual(['library-top', 'library-middle'])
    expect(seat.deckCount).toBe(seat.mainDeck.length)
    expect(seat.exileCount).toBe(seat.exileCards.length)
    for (const card of seat.exileCards) {
      expect(card.landImpulsePermission).toMatchObject({
        controllerSeatId: 1,
        sourceCardId: source.id,
        kind: 'play',
        duration: 'endOfNextTurn',
        grantedAtTurnNumber: 1,
      })
    }
  })

  it('queues Blinkmoth Urn for each player first main phase and Mana Vault only while tapped', async () => {
    const { cards } = await loadCommanderCards()
    const urn = { ...cards.get('Blinkmoth Urn'), ownerSeatId: 1, rotation: 0 }
    const artifact = {
      id: 'artifact-token',
      name: 'Artifact token',
      type_line: 'Token Artifact',
      ownerSeatId: 2,
    }
    const activePlayer = {
      id: 2,
      resumeToken: 'seat-two',
      battlefieldCards: [artifact],
    }
    const urnController = {
      id: 1,
      resumeToken: 'seat-one',
      battlefieldCards: [urn],
    }
    const urnTriggers = flatBattlefieldTriggers([urnController, activePlayer], [{
      type: 'first-main-phase-begins',
      seatId: 2,
    }], { turnNumber: 1, activeSeatId: 2 })
    expect(urnTriggers).toContainEqual(expect.objectContaining({
      sourceCardId: urn.id,
      controllerSeatId: 1,
      instructions: [legacy({
        type: 'addMana',
        seatId: 'eventSeat',
        color: 'colorless',
        amount: { kind: 'controlledArtifactCount' },
      })],
    }))
    const manaSeat = {
      ...activePlayer,
      resumeToken: 'seat-two',
      lifeTotal: 40,
      manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    }
    const urnState: any = {
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 2,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    expect(queueTriggeredAbilities(
      [urnController, manaSeat],
      urnState,
      [{ type: 'first-main-phase-begins', seatId: 2 }],
      urnTriggers,
    )).toBe(1)
    expect(urnState.stack[0]?.instructions[0]?.seatId).toBe(2)
    expect(resolveTopOfStack([urnController, manaSeat], urnState).ok).toBe(true)
    expect(manaSeat.manaCounters.colorless).toBe(1)

    const vault = { ...cards.get('Mana Vault'), ownerSeatId: 1 }
    const vaultSeat = { id: 1, battlefieldCards: [vault] }
    expect(flatBattlefieldTriggers([vaultSeat], [{
      type: 'draw-step-begins',
      seatId: 1,
    }], { turnNumber: 1 })).not.toContainEqual(expect.objectContaining({
      eventType: 'draw-step-begins',
    }))
    vault.rotation = 90
    expect(flatBattlefieldTriggers([vaultSeat], [{
      type: 'draw-step-begins',
      seatId: 1,
    }], { turnNumber: 1 })).toContainEqual(expect.objectContaining({
      eventType: 'draw-step-begins',
      instructions: [legacy({
        type: 'dealDamage',
        sourceCardId: vault.id,
        targetSeatId: 'controller',
        amount: 1,
      })],
    }))
  })

  it('lets Mana Vault controllers pay four during upkeep to untap it', async () => {
    const { cards } = await loadCommanderCards()
    for (const choice of ['pay', 'decline'] as const) {
      const vault = { ...cards.get('Mana Vault'), ownerSeatId: 1, rotation: 90 }
      const seat = {
        id: 1,
        resumeToken: 'seat-one',
        lifeTotal: 40,
        handCards: [],
        mainDeck: [],
        battlefieldCards: [vault],
        graveyardCards: [],
        exileCards: [],
        deckCount: 0,
        exileCount: 0,
        manaCounters: {
          white: 1, blue: 1, black: 1, red: 1, green: 0, colorless: 0,
        },
      }
      const state: any = {
        turnNumber: 1,
        activeSeatId: 1,
        rulesEnabled: true,
        step: 'upkeep',
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        stack: [],
        continuousEffects: [],
        replacementEffects: [],
      }
      const event = { type: 'upkeep-begins', cardId: vault.id, seatId: 1 }
      const definitions = flatBattlefieldTriggers([seat], [event], state)
      expect(queueTriggeredAbilities([seat], state, [event], definitions)).toBe(1)
      expect(resolveTopOfStack([seat], state)).toMatchObject({
        ok: true,
        pendingKeywordChoice: true,
      })
      expect(state.pendingKeywordChoice).toMatchObject({
        kind: 'effect-decision',
        decision: { type: 'payCost', mana: { generic: 4 }, canPay: true },
      })
      expect(resolvePendingKeywordChoice(
        [seat],
        state,
        1,
        { value: choice },
      ).ok).toBe(true)
      expect(state.stack).toHaveLength(0)
      expect(vault.rotation).toBe(choice === 'pay' ? 0 : 90)
      expect(Object.values(seat.manaCounters).reduce((total, amount) => total + amount, 0))
        .toBe(choice === 'pay' ? 0 : 4)
    }
  })

  it('matches artifact mana and colorless-spell triggers to the producing event', async () => {
    const { cards } = await loadCommanderCards()
    const cases = [
      {
        name: 'Caged Sun',
        chosenManaColor: 'green',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['green'],
          isLandAbility: true,
          isPermanentTappedForMana: true,
          typeLine: 'Land — Forest',
        },
        shouldTrigger: true,
      },
      {
        name: 'Caged Sun',
        chosenManaColor: 'green',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['green'],
          isLandAbility: false,
          isPermanentTappedForMana: true,
          typeLine: 'Artifact',
        },
        shouldTrigger: false,
      },
      {
        name: 'Gauntlet of Power',
        chosenManaColor: 'green',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['green'],
          isPermanentTappedForMana: true,
          isBasicLand: true,
          typeLine: 'Basic Land — Forest',
        },
        shouldTrigger: true,
      },
      {
        name: 'Gauntlet of Might',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['green'],
          isPermanentTappedForMana: true,
          typeLine: 'Basic Land — Forest',
        },
        shouldTrigger: false,
      },
      {
        name: 'Gauntlet of Might',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['red'],
          isPermanentTappedForMana: true,
          typeLine: 'Basic Land — Mountain',
        },
        shouldTrigger: true,
      },
      {
        name: 'Forsaken Monument',
        event: {
          type: 'mana-produced',
          seatId: 1,
          manaColors: ['colorless'],
          isPermanentTappedForMana: true,
          typeLine: 'Artifact',
        },
        shouldTrigger: true,
      },
    ]
    for (const { name, chosenManaColor, event, shouldTrigger } of cases) {
      const permanent = {
        ...cards.get(name),
        ownerSeatId: 1,
        ...(chosenManaColor ? { chosenManaColor } : {}),
      }
      const seat = {
        id: 1,
        resumeToken: 'seat-one',
        battlefieldCards: [permanent],
      }
      const state: any = {
        rulesEnabled: true,
        turnNumber: 1,
        activeSeatId: 1,
        prioritySeatId: 1,
        stack: [],
        continuousEffects: [],
      }
      const events = [event]
      const queued = queueTriggeredAbilities(
        [seat],
        state,
        events,
        flatBattlefieldTriggers([seat], events, state),
      )
      expect(queued > 0, name).toBe(shouldTrigger)
    }

    const monument = {
      ...cards.get('Forsaken Monument'),
      ownerSeatId: 1,
    }
    const seat = {
      id: 1,
      resumeToken: 'seat-one',
      battlefieldCards: [monument],
    }
    const state: any = {
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      stack: [],
      continuousEffects: [],
    }
    const colorlessEvent = {
      type: 'spell-cast',
      seatId: 1,
      spellColors: [],
      spellType: 'Artifact',
    }
    expect(queueTriggeredAbilities(
      [seat],
      state,
      [colorlessEvent],
      flatBattlefieldTriggers([seat], [colorlessEvent], state),
    )).toBe(1)
    const coloredEvent = {
      type: 'spell-cast',
      seatId: 1,
      spellColors: ['green'],
      spellType: 'Sorcery',
    }
    expect(queueTriggeredAbilities(
      [seat],
      state,
      [coloredEvent],
      flatBattlefieldTriggers([seat], [coloredEvent], state),
    )).toBe(0)
  })
})
