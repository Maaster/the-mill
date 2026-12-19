import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardLandRulesDefinition, getCardLandRulesDefinitions, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { isCompRulesAvailable, lookupGlossary, lookupRule, lookupRuleById, searchRules } from '../server/comp-rules.mjs'
import { probeJudgeAction } from '../server/judge/action-probe.mjs'
import { buildJudgeBoardSnapshot } from '../server/judge/board-snapshot.mjs'
import { inspectCardForJudge, lookupCardOracleForJudge } from '../server/judge/card-inspector.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Mosswort Bridge',
  'Grizzly Bears',
  'Hill Giant',
  'Colossal Dreadmaw',
  'Glorious Anthem',
  'Divination',
  'Shock',
  'Rule of Law',
  'Pithing Needle',
  'Humility',
  "Sheoldred's Edict",
  'Serra Angel',
  'Forest',
]

let cards: Map<string, any>
let mockCatalog: any

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
  mockCatalog = {
    findPlayableCardByName: (name: string) => cards.get(name),
    findCardsByNameFragment: (frag: string) =>
      Array.from(cards.values()).filter((c: any) => c.name.toLowerCase().includes(frag.toLowerCase())),
  }
})

const withLand = (card: any) => Object.assign(
  card,
  card.card_faces?.length
    ? { landRulesDefinitions: getCardLandRulesDefinitions(card) }
    : { landRulesDefinition: getCardLandRulesDefinition(card) },
)

describe('Phase 1 — Offline Comprehensive Rules service (server/comp-rules.mjs)', () => {
  it('loads local MagicCompRules.txt and resolves exact CR rules, searches, and glossary terms', () => {
    expect(isCompRulesAvailable()).toBe(true)
    const hideaway = lookupRuleById('702.75a')
    expect(hideaway).not.toBeNull()
    expect(hideaway?.id).toBe('702.75a')
    expect(hideaway?.text).toMatch(/Hideaway/i)

    const shroud = lookupRuleById('CR 702.18a')
    expect(shroud?.id).toBe('702.18a')
    expect(shroud?.text).toMatch(/Shroud/i)

    const group = lookupRule('702.75')
    expect(group.length).toBeGreaterThanOrEqual(2)

    const searchHits = searchRules('without paying its mana cost', { limit: 5 })
    expect(searchHits.length).toBeGreaterThan(0)

    const glossary = lookupGlossary('Shroud')
    expect(glossary.length).toBeGreaterThan(0)
  })
})

describe('Phase 1 — Redacted board snapshot & anti-cheat isolation (Private vs Public)', () => {
  it('enforces strict Private vs Public visibility across hands, face-down creatures, hideaway exile, and library tops', () => {
    const game = familyTable(cards) as any
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
    game.put(1, "Sheoldred's Edict", 'p1-hand-secret', 'handCards')
    game.put(2, 'Colossal Dreadmaw', 'p2-hand-secret', 'handCards')

    const p1Hidden = game.put(1, 'Serra Angel', 'p1-hideaway-card', 'exileCards')
    Object.assign(p1Hidden, { isHideawayFaceDown: true, hideawaySourceCardId: bridge.id })

    const p2Morph = game.put(2, 'Hill Giant', 'p2-morph')
    Object.assign(p2Morph, { isFlipped: true, isMorphedFaceDown: true })

    const p2HiddenExile = game.put(2, 'Divination', 'p2-foretold', 'exileCards')
    Object.assign(p2HiddenExile, { isForetoldFaceDown: true, exileViewerSeatId: 2 })

    // Private view for seat 1: sees own hand & own hideaway card, NEVER sees seat 2's secrets
    const priv = buildJudgeBoardSnapshot({ seats: game.seats, turnState: game.state, viewerSeatId: 1 })
    const privJson = JSON.stringify(priv)
    expect(priv.scope).toBe('private')
    expect(privJson).toContain("Sheoldred's Edict")
    expect(privJson).toContain('Serra Angel')
    expect(privJson).not.toContain('Colossal Dreadmaw')
    expect(privJson).not.toContain('Hill Giant')
    expect(privJson).not.toContain('Divination')

    // Public view (viewerSeatId: null): hides EVERY seat's hand & face-down cards (even seat 1's!)
    game.state.stack = [
      { id: 's1', kind: 'spell', label: 'Shock', controllerSeatId: 1, sourceCardId: 'src-1', targets: [{ cardId: bridge.id }] },
      { id: 's2', kind: 'spell', label: 'Counterspell', controllerSeatId: 2, sourceCardId: 'src-2', targets: [{ stackObjectId: 's1' }] },
    ]
    const pub = buildJudgeBoardSnapshot({ seats: game.seats, turnState: game.state, viewerSeatId: null })
    const pubJson = JSON.stringify(pub)
    expect(pub.scope).toBe('public')
    expect(pub.stack[0].targets).toEqual([{ cardId: bridge.id, name: 'Mosswort Bridge' }])
    expect(pub.stack[1].targets).toEqual([{ stackObjectId: 's1', label: 'Shock' }])
    expect(pubJson).not.toContain("Sheoldred's Edict")
    expect(pubJson).not.toContain('Serra Angel')
    expect(pubJson).not.toContain('Colossal Dreadmaw')
    expect(pubJson).not.toContain('Hill Giant')
    expect(pubJson).not.toContain('Divination')
    expect(pubJson).toContain('Mosswort Bridge')
  })
})

describe('Phase 1 — Card inspector & Oracle lookup', () => {
  it('inspects public cards with derived stats & linked hideaway visibility and refuses hidden zones', () => {
    const game = familyTable(cards) as any
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Glorious Anthem', 'anthem')
    game.put(1, "Sheoldred's Edict", 'p1-hand', 'handCards')
    game.put(2, 'Shock', 'p2-hand', 'handCards')

    const hidden = game.put(1, 'Colossal Dreadmaw', 'hidden-exile', 'exileCards')
    Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: bridge.id })
    refreshBattlefieldRuleEffects(game.seats, game.state)

    // Derived stats on Grizzly Bears with Glorious Anthem -> 3/3
    const bearsInfo = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardCatalog: mockCatalog, cardId: bears.id })
    expect(bearsInfo.visible).toBe(true)
    expect(bearsInfo.derived?.pt).toBe('3/3')

    // Bridge linked hideaway card is visible in Private mode (seat 1 controls Bridge), hidden in Public mode
    const bridgePriv = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardCatalog: mockCatalog, cardId: bridge.id })
    expect(bridgePriv.linkedCards?.[0]?.name).toBe('Colossal Dreadmaw')
    expect(bridgePriv.linkedCards?.[0]?.hidden).toBe(false)

    const bridgePub = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: null, cardCatalog: mockCatalog, cardId: bridge.id })
    expect(bridgePub.linkedCards?.[0]?.name).toBe('Face-down exiled card')
    expect(bridgePub.linkedCards?.[0]?.hidden).toBe(true)

    // Seat 1's hand card: allowed in Private mode, refused in Public mode
    const handPriv = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardCatalog: mockCatalog, cardId: 'p1-hand' })
    expect(handPriv.visible).toBe(true)
    expect(handPriv.name).toBe("Sheoldred's Edict")

    const handPub = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: null, cardCatalog: mockCatalog, cardId: 'p1-hand' })
    expect(handPub.visible).toBe(false)
    expect(JSON.stringify(handPub)).not.toContain("Sheoldred's Edict")

    // Seat 2's hand card: refused in Private mode for seat 1
    const oppHand = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardCatalog: mockCatalog, cardId: 'p2-hand' })
    expect(oppHand.visible).toBe(false)
    expect(JSON.stringify(oppHand)).not.toContain('Shock')

    // Oracle lookup by name works regardless of zone ownership
    const edictOracle = lookupCardOracleForJudge(mockCatalog, "Sheoldred's Edict")
    expect(edictOracle.found).toBe(true)
    expect(edictOracle.card?.oracleText).toMatch(/sacrifice/i)
  })
})

describe('Phase 1 — Dry-run action prober (non-mutating)', () => {
  it('diagnoses Mosswort Bridge Hideaway power shortfall with exact derived power counts and does not mutate live state', () => {
    const game = familyTable(cards) as any
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
    game.put(1, 'Grizzly Bears', 'bears') // 2 power
    game.put(1, 'Hill Giant', 'giant') // 3 power
    game.put(1, 'Glorious Anthem', 'anthem') // +1/+1 -> total power 3 + 4 = 7
    const hidden = game.put(1, 'Divination', 'hidden', 'exileCards')
    Object.assign(hidden, { isHideawayFaceDown: true, hideawaySourceCardId: bridge.id })
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const seatsBefore = JSON.stringify(game.seats)
    const stateBefore = JSON.stringify(game.state)

    const result = probeJudgeAction({
      seats: game.seats,
      turnState: game.state,
      viewerSeatId: 1,
      cardId: bridge.id,
      actionType: 'activate',
    })

    // Zero side effects on live game state
    expect(JSON.stringify(game.seats)).toBe(seatsBefore)
    expect(JSON.stringify(game.state)).toBe(stateBefore)

    expect(result.ok).toBe(true)
    const hideawayBlocker = result.blockers.find((b: any) => b.code === 'activation_condition_unmet')
    expect(hideawayBlocker).toBeDefined()
    expect(hideawayBlocker?.details?.currentTotalPower).toBe(7)
    expect(hideawayBlocker?.details?.requiredTotalPower).toBe(10)
    expect(hideawayBlocker?.crHint).toBe('702.75a')
  })

  it('detects priority, Rule of Law spell limit, Pithing Needle lock, and Humility lost abilities', () => {
    const game = familyTable(cards) as any
    const bridge = withLand(game.put(1, 'Mosswort Bridge', 'bridge'))
    game.put(2, 'Rule of Law', 'rol')
    const needle = game.put(2, 'Pithing Needle', 'needle')
    needle.namedCard = 'Mosswort Bridge'
    game.put(2, 'Humility', 'humility')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.state.prioritySeatId = 2
    game.state.spellCastCountsBySeatThisTurn = { 1: 1 }
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const res = probeJudgeAction({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardId: bridge.id })
    expect(res.blockers.some((b: any) => b.code === 'no_priority')).toBe(true)
    expect(res.blockers.some((b: any) => b.code === 'spell_limit_reached' && b.sourceName === 'Rule of Law')).toBe(true)
    expect(res.blockers.some((b: any) => b.code === 'named_card_activation_lock' && b.sourceName === 'Pithing Needle')).toBe(true)

    // Humility removes abilities on Grizzly Bears (inspect check)
    const bearsInspect = inspectCardForJudge({ seats: game.seats, turnState: game.state, viewerSeatId: 1, cardCatalog: mockCatalog, cardId: bears.id })
    expect(bearsInspect.derived?.abilitiesRemoved).toBe(true)
    expect(bearsInspect.derived?.pt).toBe('1/1')
  })

  it('refuses probing a hand card in Public mode', () => {
    const game = familyTable(cards) as any
    game.put(1, 'Shock', 'p1-shock', 'handCards')

    const pubProbe = probeJudgeAction({ seats: game.seats, turnState: game.state, viewerSeatId: null, cardId: 'p1-shock' })
    expect(pubProbe.ok).toBe(false)
    expect(JSON.stringify(pubProbe)).not.toContain('Shock')
  })
})
