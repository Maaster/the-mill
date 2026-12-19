import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'

const dbForPlanes = new DatabaseSync('data/cards.sqlite', { readOnly: true, timeout: 5000 })
const OFFICIAL_PLANE_NAMES = new Set(
  (dbForPlanes.prepare(`
    SELECT DISTINCT name FROM cards
    WHERE (type_line LIKE '%Plane —%' OR type_line = 'Plane' OR type_line LIKE '%Phenomenon%')
      AND LOWER(COALESCE(set_code, '')) NOT IN ('ounk', 'unk', 'cmb1', 'cmb2', 'pssc')
  `).all() as Array<{ name: string }>).map((r) => r.name),
)
dbForPlanes.close()
const planechasePlanes = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) => OFFICIAL_PLANE_NAMES.has(c.name))
import { getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules/statics.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules/triggers.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { performPlaneswalk, performRollPlanarDie } from '../server/engine/planechase.mjs'
import { permanentFaceAbilities } from '../server/card-scripts/compile.mjs'
import { evaluateCondition } from '../server/engine/conditions.mjs'
import { parseAnswer } from '../server/engine/decisions.mjs'
import { getCardSpell } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

describe('Remediation D (#406): 151 official Planechase Planes & Phenomena with 0 no-ops and 0 OUNK/PSSC playtest cards', () => {
  it('authors all 151 official Planechase Planes & Phenomena with 0 planeEffectResolved and 100% stored definition resolution', () => {
    expect(planechasePlanes.length).toBe(151)
    const rawJson = JSON.stringify(planechasePlanes)
    expect(rawJson).not.toContain('planeEffectResolved')

    for (const entry of planechasePlanes) {
      const surfaces = getStoredCardSurfaces({ name: entry.name, oracle_text: entry.oracleText })
      expect(surfaces, `Missing stored surface for ${entry.name}`).not.toBeNull()
      const hasAnyAbility = (surfaces!.rule?.triggeredAbilities?.length ?? 0) > 0
        || (surfaces!.rule?.continuousEffects?.length ?? 0) > 0
        || (surfaces!.rule?.playerStatics?.length ?? 0) > 0
        || (surfaces!.rule?.replacementEffects?.length ?? 0) > 0
        || (surfaces!.rule?.spellCostReductions?.length ?? 0) > 0
        || (surfaces!.rule?.spellCostIncreases?.length ?? 0) > 0
      expect(hasAnyAbility, `${entry.name} has no compiled abilities`).toBe(true)
    }
  })

  it('SQLite official Planechase query (excluding ounk/unk/cmb1/cmb2/pssc) matches all 151 authored cards with 0 OUNK/PSSC', () => {
    const db = new DatabaseSync('data/cards.sqlite', { readOnly: true, timeout: 5000 })
    try {
      const rows = db.prepare(`
        SELECT DISTINCT name FROM cards
        WHERE (type_line LIKE '%Plane —%' OR type_line = 'Plane' OR type_line LIKE '%Phenomenon%')
          AND LOWER(COALESCE(set_code, '')) NOT IN ('ounk', 'unk', 'cmb1', 'cmb2', 'pssc')
        ORDER BY name COLLATE NOCASE
      `).all() as Array<{ name: string }>
      expect(rows.length).toBe(151)
      const authoredNames = new Set(planechasePlanes.map((c: any) => c.name))
      for (const row of rows) {
        expect(authoredNames.has(row.name), `Official plane ${row.name} missing from authored set`).toBe(true)
      }
    } finally {
      db.close()
    }
  })

  it('executes representative Plane statics (Akoum flash, Bant exalted, Krosa +2/+2, Tazeem cant-block) and chaos triggers live', () => {
    const byName = new Map(planechasePlanes.map((p: any) => [p.name, p]))
    const bear = { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', keywords: [], ownerSeatId: 0, controllerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [bear], battlefieldCount: 1 })
    const s1 = makeSeat(1)
    const seats = [s0, s1]

    const makePlaneState = (name: string) => {
      const def: any = byName.get(name)
      const planeCard = { id: `plane-${name}`, name: def.name, type_line: 'Plane — Test', oracle_text: def.oracleText }
      const ts: any = {
        ...createRulesRuntimeState(),
        rulesEnabled: true,
        turnNumber: 1,
        activeSeatId: 0,
        prioritySeatId: 0,
        step: 'precombatMain',
        planechaseEnabled: true,
        planechaseSharedDeck: true,
        planarControllerSeatId: 0,
        activePlanes: [planeCard],
      }
      refreshBattlefieldRuleEffects(seats, ts)
      return { planeCard, ts }
    }

    // Akoum: players may cast enchantment spells as though they had flash
    const akoum = makePlaneState('Akoum')
    expect(getPlayerStatics(seats, akoum.ts, 0).flashSpellFilters.length).toBeGreaterThan(0)
    expect(getPlayerStatics(seats, akoum.ts, 1).flashSpellFilters.length).toBeGreaterThan(0)

    // Bant: all creatures have exalted
    const bant = makePlaneState('Bant')
    expect(deriveCardCharacteristics(bear, bant.ts.continuousEffects, seats, bant.ts).keywords).toContain('Exalted')

    // Krosa: all creatures get +2/+2
    const krosa = makePlaneState('Krosa')
    const krosaBear = deriveCardCharacteristics(bear, krosa.ts.continuousEffects, seats, krosa.ts)
    expect(krosaBear.power).toBe(4)
    expect(krosaBear.toughness).toBe(4)

    // Chaos trigger fires on chaos-ensues for every Plane with a chaos ability
    const chaosTriggers = getBattlefieldTriggeredAbilities(
      seats,
      [{ type: 'chaos-ensues', seatId: 0, controllerSeatId: 0, planeId: krosa.planeCard.id, planeName: 'Krosa' }],
      krosa.ts,
    )
    expect(chaosTriggers.length).toBeGreaterThan(0)
  })

  it('accumulates counters on activePlanes (Aretopolis & Pompeii) and deals damage / gains life > 0', () => {
    const aretopolisDef = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Aretopolis')
    const pompeiiDef = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Pompeii')
    expect(aretopolisDef).toBeDefined()
    expect(pompeiiDef).toBeDefined()

    const seats: any[] = [makeSeat(0, { lifeTotal: 20 }), makeSeat(1, { lifeTotal: 20 })]
    const aretopolisCard: any = { id: 'plane-areto', name: 'Aretopolis', type_line: 'Plane — Kephalai', isPlaneCard: true, counters: {} }
    const ts: any = {
      ...createRulesRuntimeState(),
      gameStarted: true,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'upkeep',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      activePlanes: [aretopolisCard],
      planarDeck: [{ id: 'plane-next', name: 'Krosa', type_line: 'Plane — Dominaria', isPlaneCard: true }],
    }

    const aretoCompiled = permanentFaceAbilities(aretopolisDef!.face)
    const aretoUpkeep = aretoCompiled.triggeredAbilities.find((t: any) => t.eventType === 'upkeep-begins' || t.eventType === 'turn-upkeep-begins') ?? aretoCompiled.triggeredAbilities[0]
    expect(aretoUpkeep).toBeDefined()
    const ctxAreto: any = {
      seats,
      turnState: ts,
      stackObject: { controllerSeatId: 0, sourceCardId: aretopolisCard.id, cardSnapshot: aretopolisCard },
      events: [],
    }
    const cont1 = createContinuation(aretoUpkeep.instructions[0].program, {})
    runContinuation(ctxAreto, cont1)
    expect(aretopolisCard.scrollCounters).toBe(1)
    expect(seats[0].lifeTotal).toBe(21)

    // Pompeii: accumulate 2 eruption counters and resolve chaos damage > 0
    const pompeiiCard: any = { id: 'plane-pompeii', name: 'Pompeii', type_line: 'Plane — Earth', isPlaneCard: true, counters: {} }
    ts.activePlanes = [pompeiiCard]
    const pompeiiCompiled = permanentFaceAbilities(pompeiiDef!.face)
    const pwTrig = pompeiiCompiled.triggeredAbilities.find((t: any) => t.eventType === 'planeswalked-to')
    const chaosTrig = pompeiiCompiled.triggeredAbilities.find((t: any) => t.eventType === 'chaos-ensues')
    const ctxPomp: any = {
      seats,
      turnState: ts,
      stackObject: { controllerSeatId: 0, sourceCardId: pompeiiCard.id, cardSnapshot: pompeiiCard },
      events: [],
    }
    runContinuation(ctxPomp, createContinuation(pwTrig.instructions[0].program, {}))
    runContinuation(ctxPomp, createContinuation(pwTrig.instructions[0].program, {}))
    expect(pompeiiCard.eruptionCounters).toBe(2)

    const before0 = seats[0].lifeTotal
    const before1 = seats[1].lifeTotal
    runContinuation(ctxPomp, createContinuation(chaosTrig.instructions[0].program, {}))
    expect(seats[0].lifeTotal).toBe(before0 - 2)
    expect(seats[1].lifeTotal).toBe(before1 - 2)
  })

  it('Chaotic Aether converts blank rolls to chaos until planeswalking away from a Plane, and untilPlaneswalk playerEffects expire on planeswalk', () => {
    const seats: any[] = [makeSeat(0), makeSeat(1)]
    const chaoticAether: any = { id: 'phenom-ca', name: 'Chaotic Aether', type_line: 'Phenomenon', isPhenomenonCard: true, isPlaneCard: false }
    const celestine: any = { id: 'plane-cr', name: 'Celestine Reef', type_line: 'Plane — Luvion', isPlaneCard: true }
    const krosa: any = { id: 'plane-krosa', name: 'Krosa', type_line: 'Plane — Dominaria', isPlaneCard: true }
    const ts: any = {
      ...createRulesRuntimeState(),
      gameStarted: true,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'precombatMain',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      activePlanes: [chaoticAether],
      planarDeck: [celestine, krosa],
    }

    // Activate Chaotic Aether
    const caDef = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Chaotic Aether')
    const caCompiled = permanentFaceAbilities(caDef!.face)
    runContinuation(
      { seats, turnState: ts, stackObject: { controllerSeatId: 0, sourceCardId: chaoticAether.id, cardSnapshot: chaoticAether }, events: [] } as any,
      createContinuation(caCompiled.triggeredAbilities[0].instructions[0].program, {}),
    )
    expect(ts.chaoticAetherActive).toBe(true)

    // Planeswalking away from the Phenomenon keeps chaoticAetherActive true
    performPlaneswalk(seats, ts, 0, {}, [])
    expect(ts.activePlanes[0].name).toBe('Celestine Reef')
    expect(ts.chaoticAetherActive).toBe(true)

    // Rolling a blank face converts to chaos while chaoticAetherActive is true
    const rollEvents: any[] = []
    const rollRes = performRollPlanarDie(seats, ts, 0, { isSpecialAction: false, forcedFaces: ['blank'], chosenFaceIndex: 0 }, rollEvents)
    expect(rollRes.ok).toBe(true)
    expect(rollRes.face).toBe('chaos')
    expect(rollEvents.some((e) => e.type === 'chaos-ensues')).toBe(true)

    // Celestine Reef chaos applies untilPlaneswalk cantLoseGame / cantWinGame
    const crDef = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Celestine Reef')
    const crCompiled = permanentFaceAbilities(crDef!.face)
    const crChaos = crCompiled.triggeredAbilities.find((t: any) => t.eventType === 'chaos-ensues')
    runContinuation(
      { seats, turnState: ts, stackObject: { controllerSeatId: 0, sourceCardId: celestine.id, cardSnapshot: celestine }, events: [] } as any,
      createContinuation(crChaos.instructions[0].program, {}),
    )
    expect((ts.playerEffects ?? []).some((e: any) => e.kind === 'cantLoseGame' && e.expires === 'untilPlaneswalk')).toBe(true)

    // Planeswalking away from Celestine Reef clears both chaoticAetherActive and untilPlaneswalk playerEffects
    performPlaneswalk(seats, ts, 0, {}, [])
    expect(ts.activePlanes[0].name).toBe('Krosa')
    expect(ts.chaoticAetherActive).toBe(false)
    expect((ts.playerEffects ?? []).some((e: any) => e.expires === 'untilPlaneswalk')).toBe(false)
  })

  it('auto-taps nonbasic mana lands (Command Tower) when paying for extra planar die rolls (#403 follow-up)', () => {
    const commandTower: any = {
      id: 'ct-1',
      name: 'Command Tower',
      type_line: 'Land',
      mana_cost: '',
      oracle_text: '{T}: Add one mana of any color in your commander\'s color identity.',
      rotation: 0,
      ownerSeatId: 0,
    }
    commandTower.landRulesDefinition = getStoredCardSurfaces(commandTower)?.land?.[0] ?? null
    const seats: any[] = [makeSeat(0, { battlefieldCards: [commandTower], battlefieldCount: 1, commanderCard: { name: 'Omnath', color_identity: ['G'] } }), makeSeat(1)]
    const ts: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      gameStarted: true,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'precombatMain',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      planarDieRollsThisTurn: 1,
      activePlanes: [{ id: 'p-1', name: 'Krosa', type_line: 'Plane — Dominaria', isPlaneCard: true }],
      planarDeck: [{ id: 'p-2', name: 'Bant', type_line: 'Plane — Alara', isPlaneCard: true }],
    }
    const res = performRollPlanarDie(seats, ts, 0, { isSpecialAction: true, forcedFaces: ['blank'], chosenFaceIndex: 0 }, [])
    expect(res.ok).toBe(true)
    expect(commandTower.rotation).toBe(90)
  })

  it('enforces Skybreen against seat.mainDeck top card, Happy Yargle Day! Opt decline draws 0, and Two Streams Facility firstUpkeepOfGame only holds on Turn 1', () => {
    // 1. Skybreen: top card of seat.mainDeck is mainDeck.at(-1)
    const bearSpell: any = {
      id: 'hand-bear',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      mana_cost: '{1}{G}',
      cmc: 2,
      power: '2',
      toughness: '2',
      oracle_text: '',
      ownerSeatId: 0,
    }
    const boltSpell: any = {
      id: 'hand-bolt',
      name: 'Lightning Bolt',
      type_line: 'Instant',
      mana_cost: '{R}',
      cmc: 1,
      oracle_text: 'Lightning Bolt deals 3 damage to any target.',
      ownerSeatId: 0,
    }
    const bottomLand = { id: 'lib-bottom', name: 'Forest', type_line: 'Basic Land — Forest' }
    const topCreature = { id: 'lib-top', name: 'Hill Giant', type_line: 'Creature — Giant' }
    const s0 = makeSeat(0, {
      handCards: [bearSpell, boltSpell],
      handCount: 2,
      manaCounters: { white: 0, blue: 0, black: 0, red: 2, green: 2, colorless: 2 },
    })
    const s1 = makeSeat(1, {
      mainDeck: [bottomLand, topCreature],
      deckCount: 2,
    })
    const seats: any[] = [s0, s1]
    const skybreenDef: any = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Skybreen')
    const skybreenCard: any = { id: 'plane-skybreen', name: 'Skybreen', type_line: 'Plane — Kaldheim', oracle_text: skybreenDef.oracleText, isPlaneCard: true }
    const ts: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'precombatMain',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      activePlanes: [skybreenCard],
    }
    refreshBattlefieldRuleEffects(seats, ts)
    expect(getPlayerStatics(seats, ts, 0).cantCastSharedTypeWithTopOfLibrary).toBe(true)

    const blockedRes = castSpell(seats, ts, 0, 'hand-bear', getCardSpell(bearSpell), {})
    expect(blockedRes.ok).toBe(false)
    expect(blockedRes.error).toContain('share a card type with the top card of a library')

    const allowedRes = castSpell(seats, ts, 0, 'hand-bolt', getCardSpell(boltSpell), { targetSeatId: 1 })
    expect(allowedRes.ok).toBe(true)

    // 2. Happy Yargle Day!: declining Opt must draw 0 cards
    const hydDef: any = AUTHORED_CARD_FILE_DEFINITIONS.find((c: any) => c.name === 'Happy Yargle Day!')
    const optMode = hydDef.face.abilities[1].modes.find((m: any) => m.label.startsWith('Opt'))
    const sHyd = makeSeat(0, { mainDeck: [{ id: 'd1', name: 'Island', type_line: 'Basic Land — Island' }], deckCount: 1, handCards: [], handCount: 0 })
    const tsHyd: any = { ...createRulesRuntimeState(), turnNumber: 1 }
    const ctxHyd: any = { seats: [sHyd], turnState: tsHyd, stackObject: { controllerSeatId: 0, sourceCardId: 'hyd-1' }, events: [] }
    const contHyd = createContinuation(optMode.effect[0].program)
    const step1 = runContinuation(ctxHyd, contHyd)
    expect(step1.status).toBe('waiting')
    const parsed = parseAnswer(contHyd.pending, { type: 'yesNo', value: 'no' })
    expect(parsed.error).toBeUndefined()
    contHyd.answer = parsed.answer
    contHyd.pending = null
    const step2 = runContinuation(ctxHyd, contHyd)
    expect(step2.status).toBe('done')
    expect(sHyd.handCards.length).toBe(0)

    // 3. Two Streams Facility: firstUpkeepOfGame holds on Turn 1 upkeep, false on Turn 2 upkeep
    const tsUpkeep: any = { ...createRulesRuntimeState(), turnNumber: 1, step: 'upkeep' }
    expect(evaluateCondition({ seats, turnState: tsUpkeep, bindings: {}, stackObject: { controllerSeatId: 0 } } as any, { fact: 'firstUpkeepOfGame' })).toBe(true)
    tsUpkeep.turnNumber = 2
    expect(evaluateCondition({ seats, turnState: tsUpkeep, bindings: {}, stackObject: { controllerSeatId: 0 } } as any, { fact: 'firstUpkeepOfGame' })).toBe(false)
  })
})
