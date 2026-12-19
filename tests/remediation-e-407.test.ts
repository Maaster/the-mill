import { describe, expect, it } from 'vitest'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { augmentHost } from '../server/engine/ops/augment.mjs'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'

const byName = new Map<string, any>(AUTHORED_CARD_FILE_DEFINITIONS.map((c: any) => [c.name, c]))
const unContraptions = ['Auto-Key', 'Bee-Bee Gun', 'Boomflinger', 'Deadly Poison Sampler', 'Dictation Quillograph', 'Faerie Aerie', 'Neural Network', 'Optical Optimizer', 'Cogmentor', 'Garbage Elemental', 'Kindly Cognician', 'Midlife Upgrade', 'Suspicious Nanny', 'Very Cryptic Command'].map((n) => byName.get(n)).filter(Boolean)
const unAcorn = ['An Incident Has Occurred', 'Angelic Harold', 'Centrifuge', 'Gallery of Legends', 'Gift Shop', 'Goblin Blastronauts', 'Knight in _____ Armor', 'Log Flume', 'Memory Test', 'Push Your Luck', 'Solaflora, Intergalactic Icon'].map((n) => byName.get(n)).filter(Boolean)
const unHostAugment = ['Voracious Vacuum', 'Bat-', 'Steam-Powered', 'Surgeon General Commander', 'Strutting Turkey'].map((n) => byName.get(n)).filter(Boolean)

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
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

describe('Remediation E (#407): CR 702.128 Host/Augment & Wave 1 Contraptions/Acorn', () => {
  it('combines an Augment card physically onto a Host permanent, applies P/T+keywords, grants the combined trigger, and moves both on zone leave', () => {
    const hostMeta = unHostAugment.find((c: any) => c.name === 'Voracious Vacuum')!
    const host: any = {
      id: 'host-1',
      name: hostMeta.name,
      type_line: 'Host Artifact Creature — Construct',
      oracle_text: hostMeta.oracleText,
      power: '2',
      toughness: '2',
      keywords: [],
      ownerSeatId: 0,
      controllerSeatId: 0,
    }
    const batMeta = unHostAugment.find((c: any) => c.name === 'Bat-')!
    const bat: any = {
      id: 'aug-bat',
      name: batMeta.name,
      type_line: 'Creature — Bat',
      oracle_text: batMeta.oracleText,
      ownerSeatId: 0,
      controllerSeatId: 0,
    }
    const s0 = makeSeat(0, { battlefieldCards: [host], battlefieldCount: 1, handCards: [bat], handCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 0 }
    const events: any[] = []

    augmentHost.execute(
      { seats: [s0], turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'aug-bat', cardSnapshot: bat } },
      {
        op: 'augmentHost',
        host: { card: 'host-1' },
        powerBonus: 1,
        toughnessBonus: 1,
        addKeywords: ['Flying'],
        fromZone: 'hand',
        augmentTrigger: { trigger: 'eachEndStep', condition: { opponentLostLifeAtLeast: 3 } },
      },
      {},
    )

    // Physical Augment card moved out of hand onto host.augmentedCards (NOT graveyard!)
    expect(s0.handCards.length).toBe(0)
    expect(s0.graveyardCards.length).toBe(0)
    expect(host.augmentedCards.map((c: any) => c.id)).toEqual(['aug-bat'])

    // Combined creature has +1/+1 and Flying
    const derived = deriveCardCharacteristics(host, turnState.continuousEffects, [s0], turnState)
    expect(derived.power).toBe(3)
    expect(derived.toughness).toBe(3)
    expect(derived.keywords).toContain('Flying')

    // Host's ETB effect is now wired to the Augment's end-step trigger
    expect(host.copiedTriggeredAbilities?.length).toBe(1)
    expect(host.copiedTriggeredAbilities[0].fromAugment).toBe('Bat-')

    // When combined Host goes to graveyard, SBA moves attached Augment card to graveyard too
    s0.battlefieldCards = []
    s0.battlefieldCount = 0
    s0.graveyardCards.push(host)
    s0.graveyardCount = 1
    performStateBasedActions([s0], turnState)
    expect(s0.graveyardCards.map((c: any) => c.id).sort()).toEqual(['aug-bat', 'host-1'])
  })

  it('CR 704.5r SBA moves an uncombined Augment permanent on the battlefield to its owner graveyard', () => {
    const batMeta = unHostAugment.find((c: any) => c.name === 'Bat-')!
    const strayAug = {
      id: 'stray-aug',
      name: batMeta.name,
      type_line: 'Creature — Bat',
      oracle_text: batMeta.oracleText,
      ownerSeatId: 0,
      controllerSeatId: 0,
    }
    const s0 = makeSeat(0, { battlefieldCards: [strayAug], battlefieldCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 0 }
    performStateBasedActions([s0], turnState)
    expect(s0.battlefieldCards.length).toBe(0)
    expect(s0.graveyardCards.map((c: any) => c.id)).toEqual(['stray-aug'])
  })

  it('Steam-Powered combines Host ETB into a permanent {5}: activated ability on the Host', () => {
    const hostMeta = unHostAugment.find((c: any) => c.name === 'Voracious Vacuum')!
    const host: any = {
      id: 'host-sp',
      name: hostMeta.name,
      type_line: 'Host Artifact Creature — Construct',
      oracle_text: hostMeta.oracleText,
      power: '2',
      toughness: '2',
      ownerSeatId: 0,
      controllerSeatId: 0,
    }
    const spMeta = unHostAugment.find((c: any) => c.name === 'Steam-Powered')!
    const sp: any = { id: 'aug-sp', name: spMeta.name, type_line: 'Artifact Creature — Construct', oracle_text: spMeta.oracleText, ownerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [host], battlefieldCount: 1, handCards: [sp], handCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, activeSeatId: 0 }

    augmentHost.execute(
      { seats: [s0], turnState, events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'aug-sp', cardSnapshot: sp } },
      { op: 'augmentHost', host: { card: 'host-sp' }, powerBonus: 0, toughnessBonus: 4, fromZone: 'hand', augmentActivatedCost: { manaCost: { generic: 5 } } },
      {},
    )
    expect(host.temporaryActivatedAbilities?.length).toBe(1)
    expect(host.temporaryActivatedAbilities[0].permanentFromAugment).toBe(true)
  })

  it('retained Contraption, Acorn, and Host/Augment cards resolve stored definitions and Haberthrasher is removed', () => {
    expect(byName.has('Haberthrasher')).toBe(false)
    expect(unAcorn.length).toBe(11)
    expect(unContraptions.length).toBe(14)

    for (const c of [...unContraptions, ...unAcorn, ...unHostAugment]) {
      const surfaces = getStoredCardSurfaces({ name: c.name, oracle_text: c.oracleText })
      expect(surfaces, `Missing stored definition for ${c.name}`).not.toBeNull()
    }

    // Spot-check fixed Contraptions & Acorn cards
    const autoKey = unContraptions.find((c: any) => c.name === 'Auto-Key')!
    expect(JSON.stringify(autoKey)).toContain('grantActivated')
    const beeBee = unContraptions.find((c: any) => c.name === 'Bee-Bee Gun')!
    expect(JSON.stringify(beeBee)).toContain('fight')
    const sampler = unContraptions.find((c: any) => c.name === 'Deadly Poison Sampler')!
    expect(JSON.stringify(sampler)).toContain('grantTriggers')
    const neural = unContraptions.find((c: any) => c.name === 'Neural Network')!
    expect(JSON.stringify(neural)).toContain('cardController')
    const solaflora = unAcorn.find((c: any) => c.name === 'Solaflora, Intergalactic Icon')!
    expect(JSON.stringify(solaflora)).toContain('shareAttachmentsCountersStickers')
    const giftShop = unAcorn.find((c: any) => c.name === 'Gift Shop')!
    expect(JSON.stringify(giftShop)).toContain('modesNotChosen')
  })

  it('Log Flume expands controller targeting to all creatures in the same logGroup (#407 follow-up)', async () => {
    const { resolveObjects } = await import('../server/engine/refs.mjs')
    const { modify } = await import('../server/engine/ops/effects.mjs')
    const c1 = { id: 'c1', name: 'Bear A', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 0, controllerSeatId: 0 }
    const c2 = { id: 'c2', name: 'Bear B', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 0, controllerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [c1, c2], battlefieldCount: 2 })
    const turnState: any = createRulesRuntimeState()
    const ctx: any = { seats: [s0], turnState, events: [], bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'log-flume-1' } }
    modify.execute(ctx, { op: 'modify', objects: { all: { types: ['Creature'], controller: 'you' } }, logGroup: true, duration: 'untilEndOfTurn' })
    const resolved = resolveObjects(
      { seats: [s0], turnState, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'spell-1' } },
      { card: 'c1' },
    )
    expect(resolved.map((r: any) => r.card.id).sort()).toEqual(['c1', 'c2'])
  })

  it('Gallery of Legends lets you choose a legendary creature with matching MV and creates a hasty token exiled at end step (#407 follow-up)', async () => {
    const { galleryOfLegendsToken } = await import('../server/engine/ops/attractions.mjs')
    const exiledInstant = { id: 'ex-1', name: 'Counterspell', type_line: 'Instant', cmc: 2 }
    const s0 = makeSeat(0, { exileCards: [exiledInstant], exileCount: 1 })
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 3 }
    const ctx: any = {
      seats: [s0],
      turnState,
      events: [],
      bindings: { galleryCard: [{ cardId: 'ex-1', seatId: 0 }] },
      stackObject: { controllerSeatId: 0, sourceCardId: 'gol-1' },
    }
    const prompt = galleryOfLegendsToken.execute(ctx, { op: 'galleryOfLegendsToken', cardFrom: 'galleryCard' }, {})
    expect(prompt?.decision?.type).toBe('chooseOption')
    expect(prompt?.decision?.options.length).toBeGreaterThan(0)
    galleryOfLegendsToken.execute(ctx, { op: 'galleryOfLegendsToken', cardFrom: 'galleryCard' }, { state: prompt.state, answer: { value: '0' } })
    expect(s0.battlefieldCards.length).toBe(1)
    expect(s0.battlefieldCards[0].type_line).toContain('Legendary Creature')
    expect(s0.battlefieldCards[0].keywords).toContain('Haste')
    expect(turnState.delayedTriggers.length).toBe(1)
  })
})
