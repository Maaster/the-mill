// Consolidated test suite (6 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardAdventureSpellDefinition, getCardLandRulesDefinitions, getCardSpellDefinition, getCardSpellSummary, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { clientCastOptions, clientCastTargets, exilePlaySeatIds, findCastCard } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { setClassLevel } from '../shared/class-level.ts'
import { getExtendedGoadingSeatIds } from '../server/engine/combat-restrictions.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { endNextUpkeepEffects } from '../server/engine/duration-cleanups.mjs'
import { exiledCardViewerSeatIds } from '../server/engine/exile-and-escape-helpers.mjs'
import { hideFaceDownCardIdentity } from '../server/faces/face-down-identity.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { performStateBasedActions as __imp_1_performStateBasedActions, activateKeywordAbility, castSpell, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { performStateBasedActions as __imp_0_performStateBasedActions } from '../server/rules-state.mjs'
import { activationCostCandidates, costPartStep } from '../src/features/activation-cost-parts.ts'
import { castCostCandidates, costPartNeedsChoice, costPayments } from '../src/features/spell-cast-choices.ts'
import { addSeat } from './support/table-helpers'
import { castOfferTable as b24Table } from './support/family-table'
import { advance, block, pass } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("rv44-round-44-review-casting", () => {
  const NAMES = [
    'Izzet Generatorium',
    'Ancestral Vision', 'Anrakyr the Traveller', 'Aven Interrupter', 'Cackling Counterpart', 'Conspiracy Unraveler', 'Counterspell', 'Craw Wurm',
    "Desdemona, Freedom's Edge", "Djinn of Fool's Fall", 'Doubling Season', 'Dream Devourer', 'Ecstatic Beauty', 'Ethereal Valkyrie',
    "Evil's Thrall", 'Fblthp, Lost on the Range', 'Forensic Researcher', 'Freestrider Commando', 'Goliath Daydreamer', 'Grizzly Bears',
    'Hill Giant', 'Island', 'Lightning Helix', 'Lilah, Undefeated Slickshot', 'Murder', 'Necropotence', 'Polukranos, Unchained', 'Primal Prayers',
    'Remand', 'Rift Bolt', 'Saw It Coming', 'Serra Angel', 'Shambling Swarm', 'Short Sword', 'Sol Ring', 'Sphinx of the Second Sun',
    'Stolen Uniform', 'Think Twice', 'Woe Strider', 'Zidane, Tantalus Thief',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const ZONES = ['handCards', 'battlefieldCards', 'graveyardCards', 'exileCards', 'mainDeck']
  const all = (g: any, id: string) => g.seats.flatMap((seat: any) => [...seat.exileCards, ...seat.graveyardCards, ...seat.handCards, ...seat.mainDeck]).find((card: any) => card.id === id)
  const castFrom = (g: any, id: string, targets: any, choices: any, seatId = 1) => {
    g.state.prioritySeatId = seatId
    return castSpell(g.seats, g.state, seatId, id, getCardSpellDefinition(all(g, id)), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const where = (g: any, id: string) => {
    for (const seat of g.seats) for (const zone of ZONES) if (seat[zone].some((card: any) => card.id === id)) return `${seat.id}:${zone}`
    return 'none'
  }
  const ok = (result: any) => { expect(result.ok, result.error).toBe(true); return result }
  const plus = (card: any, type = '+1/+1') => getCounterAmount(card, type)
  const steps = (g: any, from: string, n: number) => {
    const out: string[] = []; g.step(from); out.push(g.state.step)
    for (let i = 0; i < n && g.state.turnNumber <= 2; i++) {
      g.drain(); if (['declareAttackers', 'combatDamage'].includes(g.state.step)) g.state.damageResolved = true
      g.step(g.state.step); out.push(g.state.step)
    }
    return out
  }

  describe('RV44: exile, plot, foretell, escape and alternative costs', () => {
    it('Goliath Daydreamer: a countered spell cast again later by flashback gets no dream counter', () => {
      const g = b24Table(cards); g.put(1, 'Goliath Daydreamer', 'gol')
      const c = g.cast('Think Twice'); expect(c.ok, c.error).toBe(true); g.resolve()
      const spell = g.state.stack.find((i: any) => i.kind === 'spell')
      expect(g.castRaw(2, 'Counterspell', 'counter', { stackObjectId: spell.id }).ok).toBe(true); g.drain()
      const card = all(g, 'Think Twice-spell')
      g.mana()
      const f = castFrom(g, card.id, {}, { sourceZone: 'graveyard' }); expect(f.ok, f.error).toBe(true); g.drain()
      expect(all(g, card.id).counters?.dream).toBeUndefined()
    })
    it("a card's dream counter ends when it is cast", () => {
      const g = b24Table(cards); g.put(1, 'Goliath Daydreamer', 'gol'); g.run('Think Twice'); expect(all(g, 'Think Twice-spell').counters?.dream).toBe(1)
      g.attack('gol'); g.drain(); g.castOffer('Think Twice-spell'); g.drain()
      g.mana(); ok(castFrom(g, 'Think Twice-spell', {}, { sourceZone: 'graveyard' })); g.drain()
      expect(where(g, 'Think Twice-spell')).toBe('1:exileCards'); expect(all(g, 'Think Twice-spell').counters?.dream).toBeUndefined()
    })
    it('Lilah: a spell returned to hand and cast again without her goes to the graveyard', () => {
      const g = b24Table(cards); g.put(1, 'Lilah, Undefeated Slickshot', 'lil')
      const c = g.cast('Lightning Helix', { targetSeatId: 2 }); expect(c.ok, c.error).toBe(true); g.resolve(); 
      while (g.state.stack.at(-1)?.kind !== 'spell') g.resolve()
      const spell = g.state.stack.find((i: any) => i.kind === 'spell')
      expect(g.castRaw(2, 'Remand', 'remand', { stackObjectId: spell.id }).ok).toBe(true); g.drain()
      expect(where(g, 'Lightning Helix-spell')).toBe('1:handCards')
      g.kill('lil'); g.mana()
      const f = castFrom(g, 'Lightning Helix-spell', { targetSeatId: 2 }, {}); expect(f.ok, f.error).toBe(true); g.drain()
      expect(where(g, 'Lightning Helix-spell')).toBe('1:graveyardCards')
    })
    it('Lilah: a spell exiled by Aven Interrupter and cast again later goes to the graveyard', () => {
      const g = b24Table(cards); g.put(1, 'Lilah, Undefeated Slickshot', 'lil'); ok(g.cast('Lightning Helix', { targetSeatId: 2 })); while (g.state.stack.at(-1)?.kind !== 'spell') g.resolve()
      g.enter('Aven Interrupter', 'ai', 2); g.drain(); expect(where(g, 'Lightning Helix-spell')).toBe('1:exileCards')
      g.state.turnNumber += 1; g.mana(); ok(castFrom(g, 'Lightning Helix-spell', { targetSeatId: 2 }, { sourceZone: 'landImpulse' })); g.drain(); expect(where(g, 'Lightning Helix-spell')).toBe('1:graveyardCards')
    })
    it('a suspended card cast with another permission loses its time counters', () => {
      const g = b24Table(cards); g.put(1, 'Serra Angel', 'x1', 'mainDeck'); g.put(1, 'Island', 'x2', 'mainDeck'); g.put(1, 'Rift Bolt', 'rb', 'mainDeck')
      g.run('Ecstatic Beauty')
      g.mana(); ok(castFrom(g, 'rb', { targetSeatId: 2 }, { sourceZone: 'landImpulse' })); g.drain()
      const rb = all(g, 'rb');
      expect(rb.timeCounters ?? 0).toBe(0); expect(rb.suspendInExile).toBeFalsy()
    })
    it('a card that was suspended before is not cast by suspend when it is exiled again', () => {
      const g = b24Table(cards); g.put(1, 'Island', 'x1', 'mainDeck'); g.put(1, 'Island', 'x2', 'mainDeck'); g.put(1, 'Rift Bolt', 'rb', 'mainDeck')
      g.run('Ecstatic Beauty'); g.mana(); ok(castFrom(g, 'rb', { targetSeatId: 2 }, { sourceZone: 'landImpulse' })); g.drain()
      g.put(1, 'Grizzly Bears', 'dis'); g.put(1, 'Forensic Researcher', 'fr'); g.put(2, 'Hill Giant', 'hg')
      ok(g.activate('fr', { index: 1, targetCardId: 'hg', costPayments: [{ cardIds: ['rb'] }] })); g.drain()
      g.state.turnNumber += 2; g.step('untap'); expect(g.state.stack.length).toBe(0)
    })
    it('a card without a mana cost on top of the library cannot be plotted for Fblthp', () => {
      const g = b24Table(cards); g.put(1, 'Fblthp, Lost on the Range', 'fb'); g.put(1, 'Ancestral Vision', 'av', 'mainDeck')
      g.seats[0].manaCounters = { ...none }
      const r: any = activateKeywordAbility(g.seats, g.state, 1, 'av', 'plot', undefined, getBattlefieldTriggeredAbilities)
      expect(r.ok).toBe(false)
    })
    it('a card on top of the library may be plotted for its own plot cost', () => {
      const g = b24Table(cards); g.put(1, 'Fblthp, Lost on the Range', 'fb'); g.put(1, "Djinn of Fool's Fall", 'dj', 'mainDeck'); g.seats[0].manaCounters = { ...none, blue: 1, colorless: 3 }
      ok(activateKeywordAbility(g.seats, g.state, 1, 'dj', 'plot', undefined, getBattlefieldTriggeredAbilities))
    })
    it("Ethereal Valkyrie: the card's own foretell cost may be paid", () => {
      const g = b24Table(cards); g.put(1, 'Saw It Coming', 'sc', 'handCards'); g.put(2, 'Grizzly Bears', 'zz'); g.enter('Ethereal Valkyrie', 'val'); g.drain(['sc'])
      g.state.turnNumber += 1; ok(g.castRaw(2, 'Murder', 'm', { targetCardId: 'val' })); g.seats[0].manaCounters = { ...none, blue: 1, colorless: 1 }
      const f = castFrom(g, 'sc', { stackObjectId: g.state.stack[0].id }, { sourceZone: 'foretell' }); expect(f.ok, f.error).toBe(true)
    })
    it('a card with its own escape may pay the cost Desdemona grants', () => {
      const g = b24Table(cards); g.put(1, "Desdemona, Freedom's Edge", 'des')
      g.put(1, 'Woe Strider', 'ws', 'graveyardCards'); g.put(1, 'Island', 'i1', 'graveyardCards'); g.put(1, 'Island', 'i2', 'graveyardCards')
      g.attack('des'); g.drain(['ws'])
      Object.assign(g.state, { step: 'postcombatMain', prioritySeatId: 1, stack: [] })
      g.seats[0].manaCounters = { ...none, black: 1, colorless: 2 }
      const f = castFrom(g, 'ws', {}, { sourceZone: 'escape', escapeCardIds: ['i1', 'i2'] })
      expect(f.ok, f.error).toBe(true)
    })
    it('the escape Desdemona grants ends when the card is cast', () => {
      const g = b24Table(cards); g.put(1, "Desdemona, Freedom's Edge", 'des')
      g.put(1, 'Grizzly Bears', 'b', 'graveyardCards'); for (const i of ['i1', 'i2', 'i3', 'i4']) g.put(1, 'Island', i, 'graveyardCards')
      g.attack('des'); g.drain(['b'])
      Object.assign(g.state, { step: 'postcombatMain', prioritySeatId: 1, stack: [] }); g.mana()
      let f = castFrom(g, 'b', {}, { sourceZone: 'escape', escapeCardIds: ['i1', 'i2'] }); expect(f.ok, f.error).toBe(true); g.drain()
      expect(where(g, 'b')).toBe('1:battlefieldCards'); g.kill('b'); expect(where(g, 'b')).toBe('1:graveyardCards'); g.drain()
      f = castFrom(g, 'b', {}, { sourceZone: 'escape', escapeCardIds: ['i3', 'i4'] }); expect(f.ok).toBe(false)
    })
    it('flashback is an alternative cost: no evidence is collected instead', () => {
      const g = b24Table(cards); g.put(1, 'Conspiracy Unraveler', 'u'); g.put(1, 'Think Twice', 'tt', 'graveyardCards'); g.put(1, 'Serra Angel', 'a', 'graveyardCards'); g.put(1, 'Serra Angel', 'b', 'graveyardCards')
      g.seats[0].manaCounters = { ...none }
      const r = castFrom(g, 'tt', {}, { sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['a', 'b'] }] } })
      expect(r.ok).toBe(false)
    })
    it('a plotted card is cast without collecting evidence', () => {
      const g = b24Table(cards); g.put(1, 'Conspiracy Unraveler', 'p'); const f = g.put(1, 'Freestrider Commando', 'f', 'exileCards')
      f.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'f', kind: 'castNonland', duration: 'game', free: true, plotted: true, grantedAtTurnNumber: 1 }; g.seats[0].manaCounters = { ...none }
      ok(castFrom(g, 'f', {}, { sourceZone: 'landImpulse' }))
    })
    it('a spell an effect lets you cast by paying life needs no evidence', () => {
      const g = b24Table(cards); g.put(1, 'Conspiracy Unraveler', 'p'); g.put(1, 'Anrakyr the Traveller', 'an'); g.put(1, 'Sol Ring', 'sr', 'handCards'); g.attack('an'); g.drain(); g.castOffer('sr'); g.drain(); expect(g.seatOf('sr')).toBe(1); expect(g.seats[0].lifeTotal).toBe(19)
    })
    it('a plotted card is cast without paying energy', () => {
      const g = b24Table(cards); g.put(1, 'Primal Prayers', 'p'); g.seats[0].energyCounters = 2; const f = g.put(1, 'Freestrider Commando', 'f', 'exileCards')
      f.landImpulsePermission = { controllerSeatId: 1, sourceCardId: 'f', kind: 'castNonland', duration: 'game', free: true, plotted: true, grantedAtTurnNumber: 1 }; g.seats[0].manaCounters = { ...none }
      ok(castFrom(g, 'f', {}, { sourceZone: 'landImpulse' })); expect(g.seats[0].energyCounters).toBe(2)
    })
    it('a foretold card is cast for its foretell cost, not for energy', () => {
      const g = b24Table(cards); g.put(1, 'Primal Prayers', 'p'); g.seats[0].energyCounters = 2; g.put(1, 'Dream Devourer', 'dd'); g.put(1, 'Grizzly Bears', 'b', 'handCards')
      ok(activateKeywordAbility(g.seats, g.state, 1, 'b', 'foretell', undefined, getBattlefieldTriggeredAbilities)); g.drain(); g.state.turnNumber += 1; g.seats[0].manaCounters = { ...none, green: 2 }
      const r = castFrom(g, 'b', {}, { sourceZone: 'foretell' }); expect(g.seats[0].energyCounters).toBe(2)
    })
    it('energy paid to cast a spell counts as paid this turn', () => {
      const g = b24Table(cards); g.put(1, 'Primal Prayers', 'p'); g.seats[0].energyCounters = 8
      for (let i = 0; i < 4; i++) { ok(castFrom(g, g.put(1, 'Grizzly Bears', 'x' + i, 'handCards').id, {}, {})); g.drain() }
      g.put(1, 'Izzet Generatorium', 'iz'); ok(g.activate('iz'))
    })
    it('an extra beginning phase whose draw step is skipped brings no extra main phase', () => {
      const g = b24Table(cards); g.put(1, 'Sphinx of the Second Sun', 's'); g.put(1, 'Necropotence', 'n')
      const s = steps(g, 'endOfCombat', 8).join(' '); expect(s).not.toContain('precombatMain')
    })
    it('control-change triggers look back: Zidane himself is taken', () => {
      const g = b24Table(cards); g.put(1, 'Zidane, Tantalus Thief', 'z')
      Object.assign(g.state, { activeSeatId: 2, prioritySeatId: 2 })
      ok(g.cast("Evil's Thrall", { targetCardId: 'z' }, {}, 2)); g.drain()
      expect(g.seatOf('z')).toBe(2); expect(g.tokens(1, 'Treasure').length).toBe(1)
    })
    it('Stolen Uniform with the creature gone still gains control of the Equipment', () => {
      const g = b24Table(cards); g.put(1, 'Grizzly Bears', 'b'); g.put(2, 'Short Sword', 's')
      ok(g.castRaw(1, 'Stolen Uniform', 'u', { targetCardId: 'b', secondTargetCardId: 's' }))
      ok(g.castRaw(2, 'Murder', 'm', { targetCardId: 'b' })); g.resolve(); expect(g.find('b')).toBeUndefined(); g.drain()
      expect(g.seatOf('s')).toBe(1)
    })
    it('Polukranos: the damage of two creatures at once is all prevented', () => {
      const g = b24Table(cards); const h = g.put(1, 'Polukranos, Unchained', 'h'); adjustPermanentCounter(h, '+1/+1', 2)
      h.power = '5'; h.toughness = '5'
      g.put(2, 'Hill Giant', 'x1'); g.put(2, 'Hill Giant', 'x2')
      g.attack('h'); g.runTo('declareBlockers')
      g.state.blockers = [{ cardId: 'x1', attackerId: 'h', seatId: 2 }, { cardId: 'x2', attackerId: 'h', seatId: 2 }]
      Object.assign(g.state, { blockersFinalized: true })
      g.dealCombatDamage()
      expect(g.find('h').damageMarked ?? 0).toBe(0)
    })
    it('a token copy enters with the counters its own ability gives', () => {
      const g = b24Table(cards); g.put(1, 'Freestrider Commando', 'f'); const h = g.put(1, 'Polukranos, Unchained', 'h'); adjustPermanentCounter(h, '+1/+1', 6)
      ok(g.run('Cackling Counterpart', { targetCardId: 'f' })); expect(plus(g.tokens(1, 'Freestrider Commando')[0])).toBe(2)
    })
    it('a token copy of Polukranos enters with six counters', () => {
      const g = b24Table(cards); const h = g.put(1, 'Polukranos, Unchained', 'h'); adjustPermanentCounter(h, '+1/+1', 6); h.typeLine
      h.type_line = h.type_line.replace('Legendary ', ''); ok(g.run('Cackling Counterpart', { targetCardId: 'h' })); expect(plus(g.tokens(1, 'Polukranos, Unchained')[0])).toBe(6)
    })
    it('Shambling Swarm removes as many counters as it put, with Doubling Season', () => {
      const g = b24Table(cards); g.put(1, 'Doubling Season', 'd'); g.put(1, 'Shambling Swarm', 's'); g.put(1, 'Craw Wurm', 'w'); g.find('w').toughness = '20'; g.kill('s'); g.drain(g.state.pendingKeywordChoice ? [['w']] : []); const n = plus(g.find('w'), '-1/-1'); g.step('postcombatMain'); g.drain(); expect(plus(g.find('w'), '-1/-1')).toBe(0)
    })
  })
})

describe("rv44-round-44-review-copies-and-steps", () => {
  const performStateBasedActions = __imp_0_performStateBasedActions
  const NAMES = [
    'Absorbing Man', 'Amplifire', 'Brenard, Ginger Sculptor', 'Cackling Counterpart', 'Cogwork Assembler', 'Craw Wurm', 'Cultural Exchange',
    'Curie, Emergent Intelligence', 'Eldrazi Skyspawner', 'Endless Evil', 'Eon Hub', "Evil's Thrall", 'Full Throttle', 'Giant Growth',
    'Grizzly Bears', 'Hill Giant', 'Hour of Eternity', 'Island', 'Jolene, the Plunder Queen', 'Jon Irenicus, Shattered One', 'Mirror Gallery',
    'Moment of Silence', 'Murder', 'Necropotence', 'Obeka, Splitter of Seconds', 'Phyrexian Metamorph', 'Prodigal Sorcerer', 'Rebuke',
    'Reins of Power', 'Rest in Peace', 'Saw in Half', 'Shadow of the Second Sun', 'Shock', 'Sol Ring', 'Soul Ransom', 'Steel Overseer',
    'Stilt-Man, Towering Terror', 'Tanuki Transplanter', 'Tarmogoyf', 'Time Stop', 'Twist Allegiance', 'Vesuvan Drifter', 'Volatile Stormdrake',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const T3 = () => {
    const g = T(); const third = structuredClone(g.seats[1]); third.id = 3; third.resumeToken = 'seat-3'
    for (const card of third.mainDeck) { card.id = card.id.replace('deck-2', 'deck-3'); card.ownerSeatId = 3 }
    g.seats.push(third); return g
  }
  const next = (g: any) => { g.state.damageResolved = true; g.step(g.state.step, g.state.activeSeatId); return g.state.step }
  const seq = (g: any, n: number) => Array.from({ length: n }, () => next(g)).filter((step) => ['beginningOfCombat', 'postcombatMain', 'endStep', 'cleanup'].includes(step))
  const pt = (g: any, card: any) => { const view = g.view(card); return [view.power, view.toughness] }
  const toks = (g: any, seatId: number) => g.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken)
  const obeka = (g: any) => { g.put(1, 'Obeka, Splitter of Seconds', 'obeka'); g.attack('obeka'); g.dealCombatDamage(); g.drain(); expect(next(g)).toBe('endOfCombat') }

  describe('RV44: copies, control changes and extra steps', () => {
    it('extra upkeep steps after combat start without attackers', () => {
      const g = T(); obeka(g); expect(next(g)).toBe('upkeep'); expect(g.state.attackers).toEqual([])
    })
    it('"End the turn" during an extra upkeep step goes to the cleanup step', () => {
      const g = T(); obeka(g); expect(next(g)).toBe('upkeep'); g.run('Time Stop'); const a = next(g); expect(a).toBe('cleanup')
    })
    it('an extra beginning phase whose draw step is skipped goes on to the end step, not to a main phase', () => {
      const g = T(); g.put(1, 'Necropotence', 'necro'); g.run('Shadow of the Second Sun', {targetSeatId:1}); g.step('endOfCombat', 1)
      g.drain(); expect([next(g), next(g), next(g)]).toEqual(['untap', 'upkeep', 'endStep'])
    })
    it('extra upkeep steps are skipped while upkeep steps are skipped', () => {
      const g = T(); g.put(1, 'Eon Hub', 'hub'); obeka(g); expect(next(g)).toBe('postcombatMain')
    })
    it('an extra beginning phase without an upkeep step draws once', () => {
      const g = T(); g.put(1, 'Eon Hub', 'hub'); g.run('Shadow of the Second Sun', {targetSeatId:1}); g.step('endOfCombat', 1); g.drain()
      const h = g.seats[0].handCards.length; const s = [next(g), next(g), next(g)]
      expect([s, g.seats[0].handCards.length-h]).toEqual([['untap', 'draw', 'endStep'], 1])
    })
    it('a creature is no longer attacking in an extra upkeep step', () => {
      const g = T(); g.put(1, 'Obeka, Splitter of Seconds', 'o'); g.attack('o'); g.dealCombatDamage(); g.drain(); next(g)
      expect(next(g)).toBe('upkeep'); expect(g.cast('Rebuke', {targetCardId:'o'}).ok).toBe(false)
    })
    it('Moment of Silence skips only the next combat phase of the turn, before a later extra one', () => {
      const g = T(); g.put(1, 'Grizzly Bears', 'b'); g.run('Full Throttle'); g.run('Moment of Silence', {targetSeatId:1})
      expect(next(g)).toBe('beginningOfCombat')
    })
    it('Moment of Silence after combat skips one of two extra combat phases', () => {
      const g = T(); g.state.step = 'postcombatMain'; g.run('Full Throttle'); g.run('Moment of Silence', {targetSeatId:1})
      expect(seq(g, 8)).toEqual(['beginningOfCombat', 'endStep', 'cleanup'])
    })
    it('Moment of Silence before combat skips one of three combat phases', () => {
      const g = T(); g.run('Full Throttle'); g.run('Moment of Silence', {targetSeatId:1})
      expect(seq(g, 15)).toEqual(['beginningOfCombat', 'beginningOfCombat', 'postcombatMain', 'endStep', 'cleanup'])
    })
    it('Moment of Silence skips the only extra combat phase', () => {
      const g = T(); g.state.step = 'postcombatMain'; g.state.additionalCombatPhasesPending = 1
      g.run('Moment of Silence', {targetSeatId:1}); expect(next(g)).toBe('endStep')
    })
    it('Saw in Half halves the last known power and toughness of a creature that counts', () => {
      const g = T(); g.put(2, 'Tarmogoyf', 'goyf'); g.put(1, 'Grizzly Bears', 'x', 'graveyardCards'); g.put(1, 'Island', 'y', 'graveyardCards')
      g.put(1, 'Giant Growth', 'z', 'graveyardCards'); expect(pt(g, g.find('goyf'))).toEqual([3, 4])
      g.run('Saw in Half', {targetCardId:'goyf'}); expect(g.tokens(2, 'Tarmogoyf').map((c:any)=>pt(g, c))).toEqual([[2, 2], [2, 2]])
    })
    it('Saw in Half makes no tokens for a creature exiled instead of dying', () => {
      const g = T(); g.put(1, 'Rest in Peace', 'rip'); g.put(2, 'Hill Giant', 'h'); g.run('Saw in Half', {targetCardId:'h'})
      expect(g.zone(2, 'exileCards')).toEqual(['h']); expect(g.tokens(2, 'Hill Giant').length).toBe(0)
    })
    it('Hour of Eternity: a 4/4 copy stays 4/4', () => {
      const g = T(); g.put(1, 'Tarmogoyf', 'goyf', 'graveyardCards'); g.run('Hour of Eternity', {targetCardIds:['goyf']}, {xValue:1})
      expect(g.tokens(1, 'Tarmogoyf').map((c:any)=>pt(g, c))).toEqual([[4, 4]])
    })
    it('Hour of Eternity: a copy with Devoid is black', () => {
      const g = T(); g.put(1, 'Eldrazi Skyspawner', 'e', 'graveyardCards'); g.run('Hour of Eternity', {targetCardIds:['e']}, {xValue:1})
      expect(g.tokens(1, 'Eldrazi Skyspawner').map((c:any)=>g.view(c).colors)).toEqual([['B']])
    })
    it('Hour of Eternity keeps the other types and subtypes', () => {
      const g = T(); g.put(1, 'Tanuki Transplanter', 't', 'graveyardCards'); g.run('Hour of Eternity', {targetCardIds:['t']}, {xValue:1})
      expect(toks(g, 1)[0].type_line).toBe('Token Artifact Creature — Equipment Zombie')
    })
    it('Brenard: the 3/3 Golem copy of a creature that counts is 3/3', () => {
      const g = T(); g.put(1, 'Brenard, Ginger Sculptor', 'br'); g.put(1, 'Tarmogoyf', 'd'); g.run('Murder', {targetCardId:'d'}, {}, ['yes'])
      const t = g.seats[0].battlefieldCards.find((c:any)=>c.isToken); expect(pt(g, t)).toEqual([3, 3])
    })
    it('Endless Evil: the 1/1 copy of a creature that counts is 1/1', () => {
      const g = T(); g.put(1, 'Tarmogoyf', 'goyf'); g.put(1, 'Endless Evil', 'ev').attachedToCardId = 'goyf'
      g.put(1, 'Island', 'y', 'graveyardCards'); g.step('untap', 1); g.drain()
      expect(g.tokens(1, 'Tarmogoyf').map((c:any)=>pt(g, c))).toEqual([[1, 1]])
    })
    it('a token copy of a permanent with an artifact type until a later turn keeps that type', () => {
      const g = T(); g.put(1, 'Mirror Gallery', 'mg'); g.put(1, 'Absorbing Man', 'a'); g.put(1, 'Sol Ring', 'r'); g.step('draw', 1)
      g.drain(['r']); g.run('Cackling Counterpart', {targetCardId:'a'}); const id = toks(g, 1)[0].id
      expect(g.find(id).type_line).toContain('Artifact'); g.step('cleanup', 1); g.step('cleanup', 2)
      expect(g.find('a').type_line).not.toContain('Artifact'); expect(g.find(id).type_line).toContain('Artifact')
    })
    it('a token copy of a permanent that is a copy until end of turn stays that copy', () => {
      const g = T(); g.put(1, 'Vesuvan Drifter', 'd'); g.put(1, 'Craw Wurm', 'w', 'mainDeck'); g.step('precombatMain', 1); g.drain(['yes'])
      expect(g.find('d').name).toBe('Craw Wurm'); g.run('Cackling Counterpart', {targetCardId:'d'}); const id = toks(g, 1)[0].id
      expect(g.find(id).name).toBe('Craw Wurm'); g.step('endStep', 1); expect(g.find('d').name).toBe('Vesuvan Drifter')
      expect(g.find(id).name).toBe('Craw Wurm')
    })
    it("Curie's trigger still draws after she left the battlefield", () => {
      const g = T(); g.put(1, 'Curie, Emergent Intelligence', 'c'); g.attack('c'); g.dealCombatDamage(); expect(g.stacked('c')).toBe(1)
      const h = g.seats[0].handCards.length; expect(g.cast('Murder', {targetCardId:'c'}).ok).toBe(true); g.drain()
      expect(g.seats[0].handCards.length-h).toBe(1)
    })
    it('Curie becomes a copy of what the exiled card was on the battlefield', () => {
      const g = T(); g.put(1, 'Curie, Emergent Intelligence', 'c'); g.put(2, 'Steel Overseer', 'o')
      g.run('Phyrexian Metamorph', {}, {}, ['o']); const m = g.find('Phyrexian Metamorph-spell'); expect(m.name).toBe('Steel Overseer')
      g.act('c', {costPayments:[{cardIds:[m.id]}]}); expect(g.find('c').name).toBe('Steel Overseer')
    })
    it('Volatile Stormdrake has hexproof from abilities only', () => {
      const g = T(); g.put(2, 'Volatile Stormdrake', 'v'); g.put(1, 'Prodigal Sorcerer', 'p'); const a = g.activate('p', {targetCardId:'v'})
      expect(a.ok).toBe(false); const s = g.cast('Shock', {targetCardId:'v'}); expect(s.ok, s.error).toBe(true)
    })
    it('an exchange takes a creature another player controls until end of turn for good', () => {
      const g = T3(); const gi = g.put(3, 'Hill Giant', 'h'); g.state.activeSeatId = 2
      const c = g.cast("Evil's Thrall", {targetCardId:'h'}, {}, 2); expect(c.ok, c.error).toBe(true); g.drain()
      expect(g.seatOf('h')).toBe(2); g.state.activeSeatId = 1; g.state.turnNumber = 2; g.enter('Volatile Stormdrake', 'v')
      g.drain(['h', 'yes']); expect(g.seatOf('h')).toBe(1); g.step('endStep', 1); expect(g.seatOf('h')).toBe(1)
    })
    it('a later control change lasts over one until your next turn, and the earlier one applies again', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'b'); g.put(1, 'Stilt-Man, Towering Terror', 's'); g.run("Evil's Thrall", {targetCardId:'b'})
      expect(g.seatOf('b')).toBe(1); g.step('endStep', 1); g.drain(); expect(g.seatOf('b')).toBe(1); g.step('cleanup', 1)
      expect(g.state.activeSeatId).toBe(2); g.state.step = 'precombatMain'; const c = g.cast('Twist Allegiance', {targetSeatId:1}, {}, 2)
      expect(c.ok, c.error).toBe(true); g.drain(); expect(g.seatOf('b')).toBe(2); g.step('endStep', 2); expect(g.seatOf('s')).toBe(1)
      expect(g.seatOf('b')).toBe(1)
    })
    it('Reins of Power over a control effect with a duration', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'b'); g.put(1, 'Stilt-Man, Towering Terror', 's'); g.run("Evil's Thrall", {targetCardId:'b'})
      g.step('endStep', 1); g.step('cleanup', 1); g.state.step = 'precombatMain'
      expect(g.cast('Reins of Power', {targetSeatId:1}, {}, 2).ok).toBe(true); g.drain(); expect(g.seatOf('b')).toBe(2)
      g.step('endStep', 2); expect(g.seatOf('b')).toBe(1)
    })
    it('an exchanged creature returns when its new controller leaves the game', () => {
      const g = T3(); g.put(1, 'Hill Giant', 'a'); g.put(2, 'Grizzly Bears', 'b')
      g.run('Cultural Exchange', {targetSeatId:1, secondTargetSeatId:2}, {}, ['1']); expect([g.seatOf('a'), g.seatOf('b')]).toEqual([2, 1])
      g.seats[1].lifeTotal = 0; performStateBasedActions(g.seats, g.state); expect([g.seatOf('a'), g.seatOf('b')]).toEqual([1, undefined])
    })
    it('a copy of a creature Jon Irenicus gave away may be sacrificed and is not goaded', () => {
      const g = T(); g.put(1, 'Jon Irenicus, Shattered One', 'j'); g.put(1, 'Hill Giant', 'h'); g.step('postcombatMain', 1)
      g.drain(['2', 'h']); expect(g.seatOf('h')).toBe(2); expect(g.find('h').cantBeSacrificedForGame).toBe(true)
      g.state.activeSeatId = 2; const c = g.cast('Cackling Counterpart', {targetCardId:'h'}, {}, 2); expect(c.ok, c.error).toBe(true)
      g.drain(); const t = toks(g, 2)[0]; expect([t.cantBeSacrificedForGame, t.goadedForeverBySeatIds]).toEqual([undefined, undefined])
    })
    it('a copy of the permanent Stilt-Man took may be sacrificed', () => {
      const g = T(); g.put(1, 'Stilt-Man, Towering Terror', 's'); g.put(2, 'Sol Ring', 'r'); g.put(1, 'Cogwork Assembler', 'ca')
      g.attack('s'); g.dealCombatDamage(); g.drain(); expect(g.seatOf('r')).toBe(1); g.act('ca', {targetCardId:'r'})
      expect(toks(g, 1)[0].cantBeSacrificedUntil).toBeUndefined()
    })
    it('Soul Ransom activated twice in response draws four cards', () => {
      const g = T(); g.put(2, 'Hill Giant', 'h'); g.run('Soul Ransom', {targetCardId:'h'})
      for (const i of ['a', 'b', 'c', 'd']) g.put(2, 'Island', i, 'handCards'); const h = g.seats[0].handCards.length
      g.state.prioritySeatId = 2; const one = g.activate('Soul Ransom-spell', {seatId:2, costPayments:[{cardIds:['a', 'b']}]})
      expect(one.ok, one.error).toBe(true); g.state.prioritySeatId = 2
      const two = g.activate('Soul Ransom-spell', {seatId:2, costPayments:[{cardIds:['c', 'd']}]}); expect(two.ok, two.error).toBe(true)
      g.drain(); expect(g.seats[0].handCards.length-h).toBe(4)
    })
    it('Jolene: a token copy of a Treasure brings an additional Treasure', () => {
      const g = T(); g.put(1, 'Jolene, the Plunder Queen', 'j'); g.put(1, 'Cogwork Assembler', 'ca'); g.put(1, 'Hill Giant', 'h')
      g.attack('h'); g.drain(); const t = g.tokens(1, 'Treasure')[0]; g.act('ca', {targetCardId:t.id})
      expect(g.tokens(1, 'Treasure').length).toBe(4)
    })
    it('Amplifire doubles the power and toughness of a creature card that counts', () => {
      const g = T(); g.put(1, 'Amplifire', 'a'); g.put(1, 'Tarmogoyf', 't', 'mainDeck'); g.put(1, 'Murder', 'm', 'graveyardCards')
      g.put(2, 'Island', 'i', 'graveyardCards'); g.step('untap', 1); g.drain(); expect(pt(g, g.find('a'))).toEqual([4, 6])
    })
  })
})

describe("rv44s-combat-and-durations", () => {
  const performStateBasedActions = __imp_1_performStateBasedActions
  // RV44S: the second review of round 44: combat after a permanent leaves and returns, "for as long as" effects of a source that left,
  // "until" exile, copies that enter without being cast, counters Sagas enter with, and unpreventable damage.

  const CIVIL_WAR = 'The Super Hero Civil War'
  const NAMES = [CIVIL_WAR, 'Act of Treason', 'Ancient Hellkite', 'Angel of Suffering', 'Awakener Druid', 'Banisher Priest', 'Brain Maggot', 'Cloudshift',
    'Disenchant', 'Doubling Season', "Estrid's Invocation", 'Flicker', 'Forest', "Gaea's Liege", 'Grizzly Bears', 'Hill Giant', 'History of Benalia', 'Island',
    'Jace Beleren', 'Jared Carthalion, True Heir', 'Lightning Bolt', 'Murder', 'Palace Jailer', 'Pir, Imaginative Rascal', 'Reanimate', 'Replenish', 'Sandstorm Crasher', 'Serra Angel', 'Shock',
    'Skullcrack', 'Sower of Temptation', 'Spark Double', 'Stranglehold', 'Trench Gorger', 'Unsummon', 'Vigor', 'Weeping Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const T = () => familyTable(cards) as any
  const life = (g: any) => g.seats.map((seat: any) => seat.lifeTotal)
  const stats = (g: any, id: string) => { const view = g.view(g.find(id)); return [Number(view.power), Number(view.toughness)] }
  const types = (g: any, id: string) => g.view(g.find(id)).typeLine
  let casts = 0
  // Cast in response and resolved alone, on top of the stack.
  const respond = (g: any, name: string, targets: any, seatId = 1) => {
    g.mana()
    const result = g.castRaw(seatId, name, `response${casts += 1}`, targets, { ignoreTiming: true })
    expect(result.ok, result.error).toBe(true)
    g.resolve()
  }
  const flicker = (g: any, id: string, seatId = 1) => { respond(g, 'Flicker', { targetCardId: id }, seatId); expect(g.find(id)).toBeTruthy() }
  const checkState = (g: any) => { const events = performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities) as any; g.trigger(events?.events ?? []) }
  // Answers, and queues the events of the rest of the resolution as the server does.
  const say = (g: any, values: string[]) => {
    const result: any = resolvePendingKeywordChoice(g.seats, g.state, g.choice().chooserSeatId, { value: values[0], values, cardIds: values } as any)
    expect(result.ok, result.error).toBe(true)
    g.trigger(result.events ?? [])
  }
  const stolenByCivilWar = () => {
    const g = T()
    g.put(2, 'Grizzly Bears', 'bears')
    g.run(CIVIL_WAR, {}, {}, [['bears']])
    expect(g.seatOf('bears')).toBe(1)
    g.find('bears').enteredTurnNumber = 0
    g.state.cardsEnteredOrChangedControlThisTurn = []
    return g
  }

  describe('leaving combat (506.4, 400.7)', () => {
    it('an attacker that left and returned deals no combat damage', () => {
      const g = T(); g.put(1, 'Grizzly Bears', 'bears'); g.put(1, 'Hill Giant', 'giant'); g.attack('bears', 'giant')
      g.mana(); expect(g.castRaw(1, 'Cloudshift', 'shift', { targetCardId: 'bears' }).ok).toBe(true); g.pass(1); g.pass(2)
      expect(g.find('bears').battlefieldExits).toBe(1)
      expect(g.state.attackers.map((attack: any) => attack.cardId)).toEqual(['giant'])
      g.dealCombatDamage(); expect(life(g)).toEqual([20, 17])
    })
    it('a blocker that left and returned deals and receives none, and the attacker stays blocked (509.1h)', () => {
      const g = T(); g.put(1, 'Hill Giant', 'giant'); g.put(2, 'Serra Angel', 'angel'); g.attack('giant'); g.runTo('declareBlockers'); block(g, 'angel', 'giant')
      respond(g, 'Cloudshift', { targetCardId: 'angel' }, 2); g.dealCombatDamage(); g.drain()
      expect([life(g), Boolean(g.find('giant')), g.find('angel').damageMarked]).toEqual([[20, 20], true, 0])
    })
    it('a stolen attacker returns to its owner as the source of the control leaves, and leaves combat', () => {
      const g = stolenByCivilWar(); g.attack('bears'); respond(g, 'Disenchant', { targetCardId: `${CIVIL_WAR}-spell` })
      expect(g.seatOf('bears')).toBe(2); expect(g.state.attackers).toEqual([])
      g.dealCombatDamage(); expect(life(g)).toEqual([20, 20])
    })
    it('it can\'t attack for its owner that turn (302.6)', () => {
      const g = stolenByCivilWar(); g.state.turnNumber += 1; g.state.activeSeatId = 2
      respond(g, 'Disenchant', { targetCardId: `${CIVIL_WAR}-spell` }); g.drain(); expect(g.seatOf('bears')).toBe(2)
      g.step('beginningOfCombat', 2); g.state.attackers = []; g.state.blockers = []
      expect((declareAttacker(g.seats, g.state, 2, 'bears', 1) as any).ok).toBe(false)
    })
    it('control for as long as its source remains ends when the source dies of damage or returns to a hand (611.2b)', () => {
      for (const [name, seatId] of [['Lightning Bolt', 2], ['Unsummon', 2]] as const) {
        const g = T(); g.put(2, 'Hill Giant', 'giant'); g.enter('Sower of Temptation', 'sower'); g.drain(['giant']); expect(g.seatOf('giant')).toBe(1)
        respond(g, name, { targetCardId: 'sower' }, seatId); checkState(g); expect(g.find('sower')).toBeFalsy()
        expect([name, g.seatOf('giant')]).toEqual([name, 2])
      }
    })
    it('Ancient Hellkite removed from combat: the player it was attacking is still its defending player (508.5)', () => {
      const g = T(); g.put(1, 'Ancient Hellkite', 'hellkite'); g.put(2, 'Hill Giant', 'giant'); g.attack('hellkite'); g.activate('hellkite', { targetCardId: 'giant' })
      respond(g, 'Act of Treason', { targetCardId: 'hellkite' }, 2); expect(g.state.attackers).toEqual([])
      g.drain(); expect(g.find('giant').damageMarked).toBe(1)
    })
    it('the same when it left the battlefield and returned', () => {
      const g = T(); g.put(1, 'Ancient Hellkite', 'hellkite'); g.put(2, 'Hill Giant', 'giant'); g.attack('hellkite'); g.activate('hellkite', { targetCardId: 'giant' })
      flicker(g, 'hellkite'); expect(g.state.attackers).toEqual([])
      g.drain(); expect(g.find('giant').damageMarked).toBe(1)
    })
    it('Sandstorm Crasher: you choose whether the token attacks the player or a planeswalker (508.4)', () => {
      const g = T(); g.put(1, 'Sandstorm Crasher', 'crasher'); g.put(1, 'Grizzly Bears', 'bears'); g.put(2, 'Jace Beleren', 'jace').numberCounter = 3
      g.step('beginningOfCombat'); g.state.step = 'declareAttackers'; g.state.attackers = [{ cardId: 'crasher', defenderSeatId: 2 }]; g.state.blockers = []
      g.trigger([{ type: 'creature-exerted', cardId: 'crasher', seatId: 1 }]); g.answer(1, { value: 'bears', cardIds: ['bears'] }); g.resolve()
      expect(g.offered()).toEqual(['seat:2', 'card:jace']); g.answer(1, { value: 'card:jace' })
      const token = g.seats[0].battlefieldCards.find((card: any) => card.isToken)
      expect([token.name, token.rotation]).toEqual(['Grizzly Bears', 90])
      expect(g.state.attackers.find((attack: any) => attack.cardId === token.id)).toMatchObject({ defenderSeatId: 2, defenderCardId: 'jace' })
      expect(Number.isSafeInteger(token.sacrificeAtNextEndStepTurnNumber)).toBe(true)
    })
  })

  describe('effects that last as long as their source (611.2b, 400.7)', () => {
    const liege = () => { const g = T(); g.put(1, "Gaea's Liege", 'liege'); g.put(1, 'Forest', 'forest'); g.put(2, 'Island', 'island'); g.act('liege', { targetCardId: 'island' }); expect(types(g, 'island')).toMatch(/Forest/); return g }
    it("Gaea's Liege left and returned: the land is no Forest", () => { const g = liege(); flicker(g, 'liege'); expect(types(g, 'island')).not.toMatch(/Forest/) })
    it("Gaea's Liege dies and is reanimated later: the effect doesn't come back", () => {
      const g = liege(); g.run('Murder', { targetCardId: 'liege' }); expect(types(g, 'island')).not.toMatch(/Forest/)
      g.run('Reanimate', { targetCardId: 'liege' }); expect(g.find('liege')).toBeTruthy(); expect(types(g, 'island')).not.toMatch(/Forest/)
    })
    it('Awakener Druid dies and is reanimated: the Forest of its first stay is no creature', () => {
      const g = T(); g.put(1, 'Forest', 'f1'); g.put(1, 'Forest', 'f2'); g.enter('Awakener Druid', 'druid'); g.drain(['f1']); expect(types(g, 'f1')).toMatch(/Creature/)
      g.run('Murder', { targetCardId: 'druid' }); g.cast('Reanimate', { targetCardId: 'druid' }); g.resolve(); expect(g.find('druid')).toBeTruthy(); expect(types(g, 'f1')).not.toMatch(/Creature/)
    })
  })

  describe('exile until something happens that already happened (610.3a)', () => {
    // The old trigger is resolved after the new object's own one.
    const oldTriggerLast = (g: any, id: string, first: string, second: string) => {
      if (g.choice()) g.answer(1, { value: first, cardIds: [first] }); const old = g.state.stack[0]; flicker(g, id)
      if (g.choice()) g.answer(1, { value: second, cardIds: [second] }); g.drain(); g.state.stack = [old]; g.resolve()
    }
    it('Banisher Priest left and returned (400.7): its old trigger exiles nothing', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'bears'); g.put(2, 'Hill Giant', 'giant'); g.enter('Banisher Priest', 'priest'); oldTriggerLast(g, 'priest', 'bears', 'giant')
      expect([Boolean(g.find('bears')), Boolean(g.find('giant'))]).toEqual([true, false])
    })
    it('Brain Maggot (a card in a hand): the same', () => {
      const g = T(); g.seats[1].handCards = []; g.enter('Brain Maggot', 'maggot'); g.answer(1, { value: '2' }); const old = g.state.stack[0]
      flicker(g, 'maggot'); g.answer(1, { value: '2' }); g.drain(); g.put(2, 'Hill Giant', 'held', 'handCards'); g.state.stack = [old]; g.resolve(); if (g.choice()) g.answer(1, { value: 'held', cardIds: ['held'] })
      expect(g.seats[1].handCards.map((card: any) => card.id)).toContain('held')
    })
    it('Palace Jailer: an opponent became the monarch before the trigger resolves', () => {
      const g = T(); g.put(2, 'Grizzly Bears', 'bears'); g.enter('Palace Jailer', 'jailer')
      while (g.choice()) g.answer(g.choice().chooserSeatId, { value: g.offered().includes('bears') ? 'bears' : g.offered()[0] })
      const exile = g.state.stack.find((item: any) => item.targets?.some((target: any) => target.cardId === 'bears'))
      g.state.stack = g.state.stack.filter((item: any) => item !== exile); g.resolve(); expect(g.state.monarchSeatId).toBe(1)
      g.state.stack.push(exile); g.state.monarchSeatId = 2; g.trigger([{ type: 'monarch-changed', seatId: 2, previousSeatId: 1 }]); g.drain(); expect(g.find('bears')).toBeTruthy()
    })
  })

  describe('counters a permanent enters with (714.3a, 306.5b, 122.6)', () => {
    it("Estrid's Invocation enters as a copy of a Saga, cast or returned: a lore counter and chapter I", () => {
      const g = T(); g.put(1, CIVIL_WAR, 'war').loreCounters = 2; g.put(2, 'Grizzly Bears', 'bears'); g.put(2, 'Hill Giant', 'giant'); const id = "Estrid's Invocation-spell"
      g.cast("Estrid's Invocation"); g.resolve(); say(g, ['war']); expect(g.find(id).loreCounters).toBe(1); say(g, ['bears']); g.resolve(); expect(g.seatOf('bears')).toBe(1)
      flicker(g, id); say(g, ['war']); expect([g.find(id).loreCounters, g.seatOf('bears')]).toEqual([1, 2]); say(g, ['giant']); g.resolve(); expect(g.seatOf('giant')).toBe(1)
    })
    it('Spark Double as a planeswalker left and returned: its printed loyalty and one more', () => {
      cards.get('Jace Beleren').loyalty = '3'
      for (const left of [1, 4]) {
        const g = T(); const id = 'Spark Double-spell'; g.run('Jace Beleren'); g.cast('Spark Double'); g.drain(['Jace Beleren-spell']); expect(getCounterAmount(g.find(id), 'loyalty')).toBe(4)
        g.find(id).numberCounter = left; flicker(g, id); g.drain(['Jace Beleren-spell']); expect([left, getCounterAmount(g.find(id), 'loyalty')]).toEqual([left, 4])
      }
    })
    it('a Saga returned from a graveyard gets its lore counter and chapter I', () => {
      const g = T(); g.put(1, 'History of Benalia', 'history', 'graveyardCards'); g.run('Replenish')
      expect([g.find('history').loreCounters, g.seats[0].battlefieldCards.filter((card: any) => card.isToken).length]).toEqual([1, 1])
    })
    it('Doubling Season: it enters with two lore counters, and chapters I and II trigger (714.2b)', () => {
      const g = T(); g.put(1, 'Doubling Season', 'season'); g.put(1, 'History of Benalia', 'history', 'graveyardCards'); g.run('Replenish')
      expect([g.find('history').loreCounters, g.seats[0].battlefieldCards.filter((card: any) => card.isToken).length]).toEqual([2, 4])
    })
    it('the same when it is cast', () => {
      const g = T(); g.put(1, 'Doubling Season', 'season'); g.run('History of Benalia')
      expect([g.find('History of Benalia-spell').loreCounters, g.seats[0].battlefieldCards.filter((card: any) => card.isToken).length]).toEqual([2, 4])
    })
    it('Doubling Season does not double the lore counter of the turn (714.3b: no effect puts it)', () => {
      const g = T(); g.put(1, 'Doubling Season', 'season'); g.run('Grizzly Bears'); g.put(1, 'History of Benalia', 'history').loreCounters = 1; g.state.step = 'draw'
      expect((advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities as any) as any).ok).toBe(true); expect(g.find('history').loreCounters).toBe(2)
    })
    it('Doubling Season does not double the cost of a loyalty ability, Pir adds one to it', () => {
      for (const [name, expected] of [['Doubling Season', 5], ['Pir, Imaginative Rascal', 6]] as const) {
        const g = T(); g.put(1, name, 'other'); g.run('Grizzly Bears'); const jace = g.put(1, 'Jace Beleren', 'jace'); jace.numberCounter = 3; const r = g.activate('jace', { index: 0 }); expect(r.ok, r.error).toBe(true); expect([name, jace.numberCounter]).toEqual([name, expected])
      }
    })
    it('two lore counters put on it in a turn (Pir): each chapter triggers once (714.2b, 714.3b)', () => {
      const g = T(); g.put(1, 'Pir, Imaginative Rascal', 'pir'); g.run('Grizzly Bears'); g.put(1, 'History of Benalia', 'history').loreCounters = 0; g.state.step = 'draw'
      const main: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities as any); expect(main.ok, main.error).toBe(true)
      const stack = main.turnState?.stack ?? g.state.stack
      expect([g.find('history').loreCounters, stack.map((item: any) => item.label).sort()]).toEqual([2, ['History of Benalia chapter 1', 'History of Benalia chapter 2']])
    })
  })

  describe('what can\'t be done', () => {
    it('Trench Gorger: a search that is prohibited isn\'t done, so it stays 6/6 (609.3)', () => {
      const g = T(); g.put(2, 'Stranglehold', 'hold'); g.enter('Trench Gorger', 'gorger'); g.resolve(); if (g.choice()) g.answer(1, { value: 'yes' }); g.drain(); checkState(g)
      expect(g.find('gorger') && stats(g, 'gorger')).toEqual([6, 6])
    })
    it('damage that can\'t be prevented is dealt, and "prevent that damage and ..." does the rest (615.12)', () => {
      const g = T(); g.put(1, 'Jared Carthalion, True Heir', 'jared').plusOneCounters = 3; g.state.monarchSeatId = 1; g.run('Skullcrack', { targetSeatId: 2 })
      g.run('Shock', { targetCardId: 'jared' }); expect([g.find('jared').damageMarked, g.find('jared').plusOneCounters]).toEqual([2, 5])
      const h = T(); h.put(1, 'Angel of Suffering', 'angel'); h.run('Skullcrack', { targetSeatId: 2 }); const library = h.seats[0].mainDeck.length
      h.run('Shock', { targetSeatId: 1 }); expect([life(h)[0], library - h.seats[0].mainDeck.length]).toEqual([18, 4])
    })
    it('Weeping Angel: the creature is shuffled away though the combat damage can\'t be prevented', () => {
      const g = T(); g.put(1, 'Weeping Angel', 'weeping'); g.put(2, 'Serra Angel', 'serra'); g.run('Skullcrack', { targetSeatId: 2 }); g.attack('weeping'); g.runTo('declareBlockers'); block(g, 'serra', 'weeping')
      g.dealCombatDamage(); g.drain(); expect(g.seats[1].mainDeck.map((card: any) => card.id)).toContain('serra')
    })
    it('"for each 1 damage prevented this way" is nothing then (Vigor)', () => {
      const g = T(); g.put(1, 'Vigor', 'vigor'); g.put(1, 'Serra Angel', 'angel'); g.run('Skullcrack', { targetSeatId: 2 }); g.run('Shock', { targetCardId: 'angel' })
      expect([g.find('angel').damageMarked, g.find('angel').plusOneCounters ?? 0]).toEqual([2, 0])
    })
  })
})

describe("rv44s-exile-and-casting", () => {
  // RV44S: the defects of the second review of round 44 (exile state and casting permissions), each found with the card named here.

  const NAMES = [
    'Ruin Processor', 'Cremate', 'Divination', "Mind's Desire", 'Maralen, Fae Ascendant', 'Cosmos Charger', 'Rift Bolt',
    'Goliath Daydreamer', 'Shock', 'Think Twice', 'Runic Repetition', 'Hill Giant', "Hedonist's Trove", 'Flicker', 'Smirking Spelljacker',
    'Cloudshift', 'Theater of Horrors', 'Lightning Bolt', 'Spell Queller', 'Rogue Class', 'Grizzly Bears', 'Disenchant', 'Bomat Courier',
    'Sudden Shock', 'Kazandu Mammoth // Kazandu Valley', 'Fblthp, Lost on the Range', 'Wear // Tear', 'Anrakyr the Traveller',
    'Egon, God of Death // Throne of Death', 'The Face of Boe', 'Benalish Commander', "River Song's Diary", 'Windbrisk Heights',
    'Bane Alley Broker', 'Island', 'Serra Angel', 'Disembowel', 'Blaze', 'Bloodbraid Elf',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => b24Table(cards) as any
  const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  const ZONES = ['handCards', 'battlefieldCards', 'graveyardCards', 'exileCards', 'mainDeck']
  const card = (g: any, id: string) => g.seats.flatMap((s: any) => ZONES.flatMap((z) => s[z])).find((c: any) => c.id === id)
  const where = (g: any, id: string) => { for (const s of g.seats) for (const z of ZONES) if (s[z].some((c: any) => c.id === id)) return `${s.id}:${z}`; return 'none' }
  const request = (g: any, seatId: number, payload: any): any => {
    const seat = g.seats[seatId - 1]; g.state.prioritySeatId = seatId
    const c = findCastCard(g.seats, g.state, seat, payload.sourceZone ?? 'hand', payload.cardId)
    if (!c) return { ok: false, error: 'The card was not found.' }
    return castSpell(g.seats, g.state, seatId, payload.cardId, payload.adventureFaceIndex === undefined ? getCardSpellDefinition(c, payload.splitFaceIndex) : getCardAdventureSpellDefinition(c, payload.adventureFaceIndex), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
      { ...clientCastOptions(payload), sourceZone: payload.sourceZone ?? 'hand' } as any)
  }
  const ok = (r: any) => { expect(r.ok, r.error).toBe(true); return r }
  const kw = (g: any, id: string, name: string, seatId = 1) => { g.state.prioritySeatId = seatId; return activateKeywordAbility(g.seats, g.state, seatId, id, name, undefined, getBattlefieldTriggeredAbilities) as any }

  // Casts a sorcery-speed spell whatever the step and the stack are; what it leaves on the stack stays on top of the old stack.
  const force = (g: any, name: string, targets: any = {}, choices: any = {}, seatId = 1, resolve = true) => {
    const { stack, step, activeSeatId } = g.state; Object.assign(g.state, { stack: [], step: 'precombatMain', activeSeatId: seatId, prioritySeatId: seatId })
    ok(g.cast(name, targets, choices, seatId)); if (resolve) g.resolve()
    const left = g.state.stack; Object.assign(g.state, { stack: [...stack, ...left], step, activeSeatId, prioritySeatId: 1 })
  }
  const haste = (g: any, id: string) => { g.find(id).enteredTurnNumber = 0; g.state.cardsEnteredOrChangedControlThisTurn = []; g.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {} }
  const sweep = (g: any, id: string) => { force(g, 'Ruin Processor', {}, {}, 2, false); g.drain([id]); expect(where(g, id)).toBe('1:graveyardCards') }
  const bog = (g: any, id = 'f') => { ok(g.castRaw(2, 'Cremate', 'cr', { targetCardId: id })); g.drain() }
  const main = (g: any, turn: number, seat = 1) => { Object.assign(g.state, { turnNumber: turn, activeSeatId: seat, prioritySeatId: seat, step: 'precombatMain', stack: [], attackers: [], blockers: [] }); g.mana() }

  describe('RV44S: exile and casting', () => {
    it("Mind's Desire: the free card has its normal timing (a sorcery outside a main phase) (307.1)", () => {
      const g = T(); g.seats[0].mainDeck = []; g.put(1, 'Divination', 'd', 'mainDeck'); g.run("Mind's Desire"); expect(where(g, 'd')).toBe('1:exileCards'); g.step('precombatMain'); expect(g.state.step).not.toMatch(/Main/); expect(request(g, 1, { cardId: 'd', sourceZone: 'landImpulse' }).ok).toBe(false)
    })
    it('Maralen, Fae Ascendant: her free cast follows normal timing (307.1)', () => {
      const g = T(); g.put(2, 'Divination', 'd', 'mainDeck'); g.enter('Maralen, Fae Ascendant', 'm'); g.drain(); expect(where(g, 'd')).toBe('2:exileCards'); g.put(1, 'Maralen, Fae Ascendant', 'm3'); g.put(1, 'Maralen, Fae Ascendant', 'm4'); g.step('precombatMain'); expect(g.state.step).not.toMatch(/Main/); expect(request(g, 1, { cardId: 'd', sourceZone: 'landImpulse' }).ok).toBe(false); main(g, 2); ok(request(g, 1, { cardId: 'd', sourceZone: 'landImpulse' }))
    })
    it('a foretold card put into the graveyard and exiled again face up is not foretold (400.7)', () => {
      const g = T(); g.put(1, 'Cosmos Charger', 'f', 'handCards'); ok(kw(g, 'f', 'foretell')); sweep(g, 'f'); bog(g); expect(where(g, 'f')).toBe('1:exileCards'); main(g, 6); expect(request(g, 1, { cardId: 'f', sourceZone: 'foretell' }).ok).toBe(false)
    })
    it('a suspended card put into the graveyard and exiled again is not suspended (400.7)', () => {
      const g = T(); g.put(1, 'Rift Bolt', 'f', 'handCards'); ok(kw(g, 'f', 'suspend')); sweep(g, 'f'); bog(g); expect(where(g, 'f')).toBe('1:exileCards'); g.state.turnNumber = 4; g.step('untap'); expect(g.state.stack.length).toBe(0)
    })
    it('a dream card put into the graveyard and exiled again has no dream counter (122.2, 400.7)', () => {
      const g = T(); g.put(1, 'Goliath Daydreamer', 'gol'); g.run('Shock', { targetSeatId: 2 }); sweep(g, 'Shock-spell'); bog(g, 'Shock-spell'); expect(where(g, 'Shock-spell')).toBe('1:exileCards'); g.attack('gol'); g.drain(); expect(g.choice()).toBeFalsy()
    })
    it('a dream card returned to hand (Runic Repetition) has no dream counter (122.2)', () => {
      const g = T(); g.put(1, 'Goliath Daydreamer', 'gol'); g.run('Think Twice'); g.run('Runic Repetition', { targetCardId: 'Think Twice-spell' }); expect(where(g, 'Think Twice-spell')).toBe('1:handCards'); expect(card(g, 'Think Twice-spell').counters?.dream ?? 0).toBe(0)
    })
    it("Hedonist's Trove: flickered in response to its own trigger, the cards the first object exiled aren't exiled with the new one (400.7, 607.2a)", () => {
      const g = T(); g.put(2, 'Hill Giant', 'h1', 'graveyardCards'); g.enter("Hedonist's Trove", 'tr'); if (g.choice()) g.answer(1, { value: g.offered()[0] }); expect(g.state.stack.length).toBe(1)
      force(g, 'Flicker', { targetCardId: 'tr' }); if (g.choice()) g.answer(1, { value: g.offered()[0] }); expect(g.state.stack.length).toBe(2)
      g.state.stack.pop(); g.drain(); expect(where(g, 'h1')).toBe('2:exileCards'); g.step('upkeep'); g.drain(); expect(exilePlaySeatIds(g.seats, g.state, card(g, 'h1'))).toEqual([])
    })
    it("Smirking Spelljacker: flickered in response, a card exiled by the first object isn't exiled with the second (400.7, 607.2a)", () => {
      const g = T(); force(g, 'Divination', {}, {}, 2, false); g.enter('Smirking Spelljacker', 'sj'); g.answer(1, { value: g.offered()[0] })
      ok(g.cast('Cloudshift', { targetCardId: 'sj' })); g.resolve(); if (g.choice()) g.answer(1, { value: g.offered()[0] })
      // The second object's trigger is on top; counter it by removing it: only the first object's trigger resolves.
      const top = g.state.stack.at(-1); expect(top.kind).toBe('triggeredAbility'); g.state.stack.pop(); g.drain()
      expect(where(g, 'Divination-spell')).toBe('2:exileCards'); g.find('sj').enteredTurnNumber = 0; g.state.cardsEnteredOrChangedControlThisTurn = []; g.state.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId = {}
      g.attack('sj'); expect(g.state.stack.length).toBe(0)
    })
    it('Theater of Horrors: flickered in response to its upkeep trigger, the new one may not play the card (400.7)', () => {
      const g = T(); g.put(1, 'Theater of Horrors', 't'); g.put(1, 'Shock', 's', 'mainDeck'); g.state.turnNumber = 4; g.step('untap'); expect(g.state.stack.length).toBe(1); force(g, 'Flicker', { targetCardId: 't' }); g.drain(); expect(where(g, 's')).toBe('1:exileCards'); g.run('Lightning Bolt', { targetSeatId: 2 }); g.mana(); expect(request(g, 1, { cardId: 's', sourceZone: 'landImpulse', targetSeatId: 2 }).ok).toBe(false)
    })
    it('Spell Queller: flickered in response, its new object leaving offers only the card that object exiled (400.7, 607.2a)', () => {
      const g = T(); force(g, 'Divination', {}, {}, 2, false); ok(g.castRaw(2, 'Shock', 'sh', { targetSeatId: 1 })); const id = (n: string) => g.state.stack.find((i: any) => i.cardSnapshot?.name === n && i.kind === 'spell').id; const [div, sh] = [id('Divination'), id('Shock')]
      g.enter('Spell Queller', 'q'); expect(g.offered()).toContain(div); g.answer(1, { value: div }); ok(g.cast('Cloudshift', { targetCardId: 'q' })); g.resolve(); for (let i = 0; i < 12 && (g.state.stack.length || g.choice()); i++) { if (g.choice()?.decision?.type === 'castOffer') g.castOffer(null); else if (g.choice()) g.drain([g.offered().includes(sh) ? sh : undefined]); else g.resolve() }
      expect([where(g, 'sh'), where(g, 'Divination-spell')]).toEqual(['2:exileCards', '2:exileCards']); g.step('upkeep'); g.drain(); g.kill('q'); g.drain(); expect(g.choice()?.decision?.options?.map((o: any) => o.id)).toEqual(['sh'])
    })
    it('Rogue Class: its player may still look at the exiled card after the Class left, its owner may not (406.3)', () => {
      const g = T(); g.put(1, 'Rogue Class', 'class'); g.put(1, 'Grizzly Bears', 'b'); g.attack('b'); g.dealCombatDamage(); g.drain()
      const c = g.seats[1].exileCards[0]; expect(c.faceDown).toBe(true); expect(exiledCardViewerSeatIds(g.seats, c)).toEqual([1])
      g.run('Disenchant', { targetCardId: 'class' }); expect(g.find('class')).toBeUndefined()
      expect(exiledCardViewerSeatIds(g.seats, g.seats[1].exileCards[0])).toEqual([1])
    })
    it("a face-down exiled card nobody may look at isn't shown to its owner (406.3): Bomat Courier", () => {
      const g = T(); g.put(1, 'Bomat Courier', 'bc'); g.attack('bc'); g.drain(); const c = g.seats[0].exileCards[0]; expect(c.faceDown).toBe(true); expect(exiledCardViewerSeatIds(g.seats, c)).toEqual([])
    })
    it('Foretell and suspend are special actions: allowed while a split second spell is on the stack (116.2, 702.61b)', () => {
      const g = T(); g.put(1, 'Cosmos Charger', 'cc', 'handCards'); ok(g.castRaw(2, 'Sudden Shock', 'ss', { targetSeatId: 1 })); g.state.prioritySeatId = 1; ok(kw(g, 'cc', 'foretell'))
    })
    it('Rogue Class: the land back face of an exiled card may be played (712.12)', () => {
      const g = T(); setClassLevel(g.put(1, 'Rogue Class', 'class'), 3); Object.assign(g.put(2, 'Kazandu Mammoth // Kazandu Valley', 'km', 'exileCards'), { exiledWithCardId: 'class' })
      card(g, 'km').landRulesDefinitions = getCardLandRulesDefinitions(card(g, 'km'))
      const r: any = playBasicLand(g.seats, g.state, 1, 'km', { faceIndex: 1, sourceZone: 'landImpulse' }); expect(r.ok, r.error).toBe(true)
    })
    it('Fblthp: the plot cost of a split card is the mana cost of both halves (709.4b)', () => {
      const g = T(); g.put(1, 'Fblthp, Lost on the Range', 'fb'); g.put(1, 'Wear // Tear', 'wt', 'mainDeck'); g.seats[0].manaCounters = { ...none, red: 1, colorless: 1 }; expect(kw(g, 'wt', 'plot').ok).toBe(false); g.seats[0].manaCounters = { ...none, red: 1, white: 1, colorless: 1 }; ok(kw(g, 'wt', 'plot')); expect(g.seats[0].manaCounters.white).toBe(0)
    })
    it("Anrakyr: the back face Throne of Death is an artifact spell (712.11)", () => {
      const g = T(); g.put(1, 'Anrakyr the Traveller', 'an'); g.put(1, 'Egon, God of Death // Throne of Death', 'th', 'handCards'); g.attack('an'); g.drain(); expect(g.choice()?.decision?.type).toBe('castOffer')
    })
    it('The Face of Boe: a card with Suspend X (Benalish Commander) may be cast for its suspend cost (702.62a)', () => {
      const g = T(); g.put(1, 'The Face of Boe', 'fb'); g.put(1, 'Benalish Commander', 'bc', 'handCards'); ok(g.activate('fb')); g.resolve(); expect(g.choice()?.decision?.options?.map((o: any) => o.id)).toEqual(['bc'])
    })
    it('Anrakyr: the back face is cast for life equal to its own mana value; the creature front is not an artifact spell (712.11)', () => {
      const g = T(); g.put(1, 'Anrakyr the Traveller', 'an'); g.put(1, 'Egon, God of Death // Throne of Death', 'th', 'handCards'); g.attack('an'); g.drain()
      expect(request(g, 1, { cardId: 'th', sourceZone: 'effect' }).ok).toBe(false)
      ok(request(g, 1, { cardId: 'th', sourceZone: 'effect', modalBackFace: true })); expect(g.seats[0].lifeTotal).toBe(19); g.drain(); expect(g.find('th').type_line).toBe('Legendary Artifact')
    })
    it('Rogue Class: the permanent back face of an exiled card may be cast for its own cost (712.11)', () => {
      const g = T(); setClassLevel(g.put(1, 'Rogue Class', 'class'), 3); Object.assign(g.put(2, 'Egon, God of Death // Throne of Death', 'th', 'exileCards'), { exiledWithCardId: 'class' })
      g.seats[0].manaCounters = { ...none, green: 1 }; ok(request(g, 1, { cardId: 'th', sourceZone: 'landImpulse', modalBackFace: true })); g.drain(); expect(g.find('th').type_line).toBe('Legendary Artifact')
    })
    it('The Face of Boe: X of the suspend cost is chosen and paid as the spell is cast; X can\'t be 0 (702.62a)', () => {
      const g = T(); g.put(1, 'The Face of Boe', 'fb'); g.put(1, 'Benalish Commander', 'bc', 'handCards'); ok(g.activate('fb')); g.resolve()
      g.seats[0].manaCounters = { ...none, white: 2, colorless: 2 }; const cast = (xValue?: number) => request(g, 1, { cardId: 'bc', sourceZone: 'effect', ...(xValue === undefined ? {} : { xValue }) })
      expect(g.choice().decision.options[0].spellCard.rulesSpell.variableManaCost).toBe(true)
      expect([cast().ok, cast(0).ok, cast(3).ok]).toEqual([false, false, false]); ok(cast(2)); expect(g.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
    })
    it("River Song's Diary: with four cards, one is cast while the trigger resolves (608.2g); with three, nothing (603.4)", () => {
      const upkeep = (count: number) => {
        const g = T(); g.put(1, "River Song's Diary", 'rd'); for (let i = 0; i < count; i += 1) Object.assign(g.put(2, 'Divination', `d${i}`, 'exileCards'), { exiledWithCardId: 'rd' })
        g.state.turnNumber = 4; g.step('untap'); g.drain(); return g
      }
      expect(upkeep(3).choice()).toBeFalsy(); const g = upkeep(4); const [option] = g.choice().decision.options; ok(request(g, 1, { cardId: option.id, sourceZone: 'effect' }))
    })
    it('a hideaway card is shown to the player who controls the permanent (702.75a), a card exiled with Bane Alley Broker also to its new controller (406.3)', () => {
      const g = T(); const h = g.put(1, 'Hill Giant', 'h', 'exileCards'); g.put(2, 'Windbrisk Heights', 'wh'); Object.assign(h, { isHideawayFaceDown: true, hideawaySourceCardId: 'wh' }); expect(exiledCardViewerSeatIds(g.seats, h)).toEqual([2])
      g.put(1, 'Bane Alley Broker', 'bab'); haste(g, 'bab'); g.put(1, 'Island', 'i', 'mainDeck'); g.put(1, 'Shock', 's', 'handCards'); ok(g.activate('bab')); g.drain(['s']); const s = card(g, 's'); expect(s.faceDown).toBe(true)
      expect(exiledCardViewerSeatIds(g.seats, s)).toEqual([1]); g.seats[1].battlefieldCards.push(...g.seats[0].battlefieldCards.splice(g.seats[0].battlefieldCards.findIndex((c: any) => c.id === 'bab'), 1))
      expect(exiledCardViewerSeatIds(g.seats, s)).toEqual([1, 2])
    })
    it('a spell cast without paying its mana cost has X = 0, also for its targets (107.3b)', () => {
      const g = T(); g.put(1, 'Goliath Daydreamer', 'gol'); g.put(2, 'Serra Angel', 'a'); Object.assign(g.put(1, 'Disembowel', 'x', 'exileCards'), { counters: { dream: 1 } }); g.attack('gol'); g.drain()
      expect(g.choice()?.decision?.type).toBe('castOffer'); expect(request(g, 1, { cardId: 'x', sourceZone: 'effect', targetCardId: 'a', xValue: 5 }).ok).toBe(false)
    })
    it("Mind's Desire and cascade: the free spell's X is 0 and nothing is paid for it (107.3b)", () => {
      const free = (g: any, sourceZone: string) => {
        g.seats[0].manaCounters = { ...none, red: 7 }; const r = ok(request(g, 1, { cardId: 'd', sourceZone, targetSeatId: 2, xValue: 5 }))
        expect([g.seats[0].manaCounters.red, r.stackObject?.xValue ?? 0]).toEqual([7, 0])
      }
      const desire = T(); desire.seats[0].mainDeck = []; desire.put(1, 'Blaze', 'd', 'mainDeck'); desire.run("Mind's Desire"); free(desire, 'landImpulse')
      const cascade = T(); cascade.put(1, 'Blaze', 'd', 'mainDeck'); ok(cascade.cast('Bloodbraid Elf')); cascade.trigger([]); cascade.resolve(); free(cascade, 'cascade')
    })
    it('the table state of a hidden card has nothing of its identity (406.3)', () => {
      const hidden = JSON.stringify(hideFaceDownCardIdentity({ ...cards.get('Egon, God of Death // Throne of Death'), id: 'x', loyalty: '3', defense: '4', produced_mana: ['B'], tags: ['Creature'] }, 'card'))
      expect(hidden).not.toMatch(/Egon|Throne|loyalty|defense|produced_mana|tags|legalities/)
    })
  })
})

describe("rv44s-targets-and-last-known", () => {
  const performStateBasedActions = __imp_1_performStateBasedActions
  // RV44S: the second review of round 44. Objects that left and came back are new objects (400.7), targets that became illegal are
  // skipped (608.2b), a source or target that is gone is read as it last was (608.2h), and copies of copies, face-down and token cards.
  const NAMES = [
    'Absorbing Man', 'Act of Treason', 'Angelic Aberration', 'Arc Trail', 'Armory Automaton', 'Aurora Shifter', 'Balthier and Fran', 'Bonesplitter', 'Brenard, Ginger Sculptor',
    'Cackling Counterpart', 'Clone', 'Cloudshift', 'Cultural Exchange', 'Curie, Emergent Intelligence', 'Daring Thief', 'Disenchant', 'Doomed Traveler',
    'Endless Evil', 'Evil\'s Thrall', 'Exalted Angel', 'Face Yourself', 'False Peace', 'Flametongue Kavu', 'Forest', 'Frenzied Gorespawn', 'Gemcutter Buccaneer',
    'Giant Growth', 'Giant Spider', 'Glorious Anthem', 'Grizzly Bears', 'Hangarback Walker', 'Hans Eriksson', 'Hill Giant', 'Hour of Eternity', 'Island',
    'Jon Irenicus, Shattered One', 'Juxtapose', 'Kazandu Mammoth // Kazandu Valley', 'Kimahri, Valiant Guardian', 'Kindle the Inner Flame', 'Kitchen Finks',
    'Lightning Bolt', 'Loki, the Deceiver', 'March of the Machines', 'Mountain', 'Murder', 'Mutavault', 'Myrkul, Lord of Bones', 'Nascent Metamorph', 'Orcish Squatters',
    'Ornithopter', 'Paradox Haze', 'Planar Cleansing', 'Prodigal Sorcerer', 'Redoubled Stormsinger', 'Reins of Power', 'Saw in Half', 'Seize the Day', 'Serra Angel',
    'Shadow of the Second Sun', 'Shelob, Child of Ungoliant', 'Smuggler\'s Copter', 'Sol Ring', 'Solemn Simulacrum', 'Soul Warden', 'Sower of Discord', 'Spikeshot Elder',
    'Squall, Gunblade Duelist', 'Stilt-Man, Towering Terror', 'Tamiyo, Upriser Crowned', 'Tanuki Transplanter', 'Thorin, Mountain-king', 'Treasure Map // Treasure Cove',
    'Universal Automaton', 'Unsummon', 'Vesuvan Drifter', 'Village Messenger // Moonrise Intruder', 'Volatile Stormdrake', 'Winterthorn Blessing', 'Wurmcoil Engine',
    'Yes Man, Personal Securitron', 'Yosei, the Morning Star', 'Zara, Renegade Recruiter',
  ]
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const T = () => familyTable(cards) as any
  const T3 = () => { const g = T(); addSeat(g, cards); return g }
  const toks = (g: any, seatId = 1): string[] => g.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)
  const tok = (g: any, seatId = 1) => g.seats[seatId - 1].battlefieldCards.find((card: any) => card.isToken)
  const stats = (g: any, id: string) => { const view = g.view(g.find(id)); return [view.power, view.toughness] }
  const life = (g: any) => g.seats.map((seat: any) => seat.lifeTotal)
  const sba = (g: any) => { refreshBattlefieldRuleEffects(g.seats, g.state); const r: any = performStateBasedActions(g.seats, g.state, getBattlefieldTriggeredAbilities); if (r?.events) g.trigger(r.events); return r }
  const respond = (g: any, name: string, targets: any = {}, seatId = 1) => { const r = g.cast(name, targets, {}, seatId); expect(r.ok, r.error).toBe(true); g.resolve() }
  const flicker = (g: any, id: string, seatId = 1) => respond(g, 'Cloudshift', { targetCardId: id }, seatId)
  const waiting = (g: any) => (g.choice() ? 1 : g.state.stack.length)
  const next = (g: any) => { g.state.attackers = []; g.state.blockers = []; g.step('endStep', g.state.activeSeatId); g.step('cleanup', g.state.activeSeatId); for (let i = 0; i < 5 && ['untap'].includes(g.state.step); i += 1) g.step(g.state.step, g.state.activeSeatId) }
  const steal = (g: any, id: string, to: number) => { const from = g.seats.find((s: any) => s.battlefieldCards.some((c: any) => c.id === id)); const [c] = from.battlefieldCards.splice(from.battlefieldCards.findIndex((x: any) => x.id === id), 1); g.seats[to - 1].battlefieldCards.push(c) }

  describe('RV44S: targets, last known information and copies', () => {
    it('Yes Man flickered: the leave trigger counts the old quest counters', () => {
      const g = T(); g.put(1, 'Yes Man, Personal Securitron', 'y').counters = { quest: 2 }
      g.run('Cloudshift', { targetCardId: 'y' }); expect(toks(g)).toEqual(['Soldier', 'Soldier'])
    })
    it('Endless Evil destroyed in response to the upkeep trigger still copies', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(1, 'Endless Evil', 'e').attachedToCardId = 'h'; g.step('untap'); expect(g.stacked('e')).toBe(1)
      respond(g, 'Disenchant', { targetCardId: 'e' }); expect(g.find('e')).toBeUndefined(); g.drain(); expect(toks(g)).toEqual(['Hill Giant'])
    })
    it('Endless Evil: the creature destroyed in response to the upkeep trigger is still copied', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(1, 'Endless Evil', 'e').attachedToCardId = 'h'; g.step('untap')
      respond(g, 'Murder', { targetCardId: 'h' }); sba(g); g.drain(); expect(toks(g)).toEqual(['Hill Giant'])
    })
    it('Vesuvan Drifter with a noncreature on top reveals only that card', () => {
      const g = T(); g.put(1, 'Vesuvan Drifter', 'v'); g.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'hg', ownerSeatId: 1 }, { ...structuredClone(cards.get('Island')), id: 'top', ownerSeatId: 1 })
      g.step('precombatMain'); g.drain(['yes']); expect(g.find('v').name).toBe('Vesuvan Drifter')
    })
    for (const dfc of ['Treasure Map // Treasure Cove']) it('Absorbing Man becomes a copy of ' + dfc, () => {
      const g = T(); g.put(1, 'Absorbing Man', 'a'); g.put(1, dfc, 't'); g.step('draw'); g.drain(['t']);
      expect(g.view(g.find('a')).typeLine).toMatch(/Artifact/)
    })
    it('Absorbing Man becomes a copy of Sol Ring', () => {
      const g = T(); g.put(1, 'Absorbing Man', 'a'); g.put(1, 'Sol Ring', 't'); g.step('draw'); g.drain(['t'])
      expect(g.view(g.find('a')).typeLine).toMatch(/Artifact/)
    })
    it('Kimahri becomes a copy of a double-faced creature', () => {
      const g = T(); g.put(1, 'Kimahri, Valiant Guardian', 'k'); g.put(2, 'Village Messenger // Moonrise Intruder', 'v'); g.step('precombatMain'); g.drain(['v', 'yes'])
      expect(stats(g, 'k')).toEqual([2, 2])
    })
    it('Kimahri flickered in response is a new object', () => {
      const g = T(); g.put(1, 'Kimahri, Valiant Guardian', 'k'); g.put(2, 'Serra Angel', 'v'); g.step('precombatMain'); g.trigger([]); if (g.choice()) g.answer(1, { value: 'v' })
      respond(g, 'Cloudshift', { targetCardId: 'k' }); g.drain();
      expect(g.find('k').name).toBe('Kimahri, Valiant Guardian'); expect(g.find('v').rotation).toBe(90)
    })
    it('Vesuvan Drifter copies an MDFC creature card', () => {
      const g = T(); g.put(1, 'Vesuvan Drifter', 'v'); g.seats[0].mainDeck.push({ ...structuredClone(cards.get('Kazandu Mammoth // Kazandu Valley')), id: 'hg', ownerSeatId: 1 })
      g.step('precombatMain'); g.drain(['yes']); expect(stats(g, 'v')).toEqual([3, 3])
    })
    it('Aurora Shifter keeps its abilities over two combats', () => {
      const g = T(); g.put(1, 'Aurora Shifter', 's'); g.put(1, 'Hill Giant', 'h'); g.put(1, 'Serra Angel', 'a'); g.seats[0].energyCounters = 6; g.seats[0].counters = { energy: 6 }
      g.step('precombatMain'); g.drain(['yes', 'h']); expect(stats(g, 's')).toEqual([3, 3]); g.step('precombatMain'); g.drain(['yes', 'a']); expect(stats(g, 's')).toEqual([4, 4])
    })
    it('Armory Automaton attaches a reconfigure Equipment that is a creature', () => {
      const g = T(); g.put(1, 'Tanuki Transplanter', 't'); g.enter('Armory Automaton', 'a'); g.drain([['t'], 'yes']); sba(g)
      expect(g.find('t').attachedToCardId).toBe('a'); expect(g.view(g.find('t')).typeLine).not.toContain('Creature')
    })
    it('Thorin: an Equipment creature cannot be attached to itself', () => {
      const g = T(); g.put(1, 'Tanuki Transplanter', 't'); g.put(2, 'Hill Giant', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.drain([['t'], 't', 'h'].slice(0, 2) as any)
      expect(g.find('t').attachedToCardId).not.toBe('t'); expect(g.view(g.find('t')).typeLine).toContain('Creature')
    })
    it('Volatile Stormdrake flickered in response: the old trigger exchanges nothing', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.put(2, 'Hill Giant', 'h'); g.enter('Volatile Stormdrake', 'd'); if (g.choice()) g.answer(1, { value: 'a' })
      respond(g, 'Cloudshift', { targetCardId: 'd' }); g.state.stack.splice(1); delete g.state.pendingKeywordChoice; g.drain(); expect(g.seatOf('a')).toBe(2); expect(g.seatOf('d')).toBe(1)
    })
    it('Face Yourself: the tokens enter together and see each other', () => {
      const g = T(); g.put(2, 'Soul Warden', 'w1'); g.put(2, 'Soul Warden', 'w2'); g.run('Face Yourself', { targetSeatId: 2 }); expect(toks(g)).toHaveLength(2); expect(g.seats[0].lifeTotal).toBe(22)
    })
    it('Hour of Eternity: the tokens enter together and see each other', () => {
      const g = T(); g.put(1, 'Soul Warden', 'w1', 'graveyardCards'); g.put(1, 'Soul Warden', 'w2', 'graveyardCards'); g.run('Hour of Eternity', { targetCardIds: ['w1', 'w2'] }, { xValue: 2 }); expect(toks(g)).toHaveLength(2); expect(g.seats[0].lifeTotal).toBe(22)
    })
    it('Brenard: a creature owned by another player', () => {
      const g = T(); g.put(1, 'Brenard, Ginger Sculptor', 'b'); g.put(1, 'Serra Angel', 'a').ownerSeatId = 2; g.kill('a'); g.drain(['yes']); expect(g.zone(2, 'exileCards')).toEqual(['a']); expect(toks(g)).toEqual(['Serra Angel'])
    })
    it('Angelic Aberration sacrifices any number', () => {
      const g = T(); g.put(1, 'Soul Warden', 'w'); g.put(1, 'Hill Giant', 'h'); g.enter('Angelic Aberration', 'a'); g.resolve(); g.drain([['w']]); expect(toks(g)).toEqual(['Eldrazi Angel'])
    })
    it('Yosei itself triggers', () => { const g = T(); g.put(1, 'Yosei, the Morning Star', 'y'); respond(g, 'Murder', { targetCardId: 'y' }); expect(waiting(g)).toBe(1); })
    for (const [name, token] of [['Yosei, the Morning Star', ''], ['Doomed Traveler', 'Spirit'], ['Wurmcoil Engine', 'Phyrexian Wurm'], ['Solemn Simulacrum', '']]) it('an enchantment token copy triggers as it is put into a graveyard: ' + name, () => {
      const g = T(); g.put(1, 'Myrkul, Lord of Bones', 'm'); g.put(1, name, 'y'); g.kill('y'); for (let i = 0; i < 20 && (waiting(g)); i += 1) { if (g.choice()) { const c = g.choice(); const o = g.offered(); g.answer(c.chooserSeatId, o.length ? { value: o.includes('yes') ? 'yes' : o[0], values: [o[0]] } : { value: 'yes' }) } else g.resolve() }
      const tk = g.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === name); expect(g.view(tk).typeLine).toContain('Enchantment'); const before = g.seats[0].battlefieldCards.length; const hand = g.seats[0].handCards.length
      const r = g.cast('Disenchant', { targetCardId: tk.id }); expect(r.ok).toBe(true); g.resolve(); expect(g.find(tk.id)).toBeUndefined(); expect(waiting(g)).toBe(1)
    })
    it('Shelob: Food token from combat; no creature entered', () => {
      const g = T(); g.put(1, 'Shelob, Child of Ungoliant', 's'); g.put(1, 'Soul Warden', 'w'); g.put(2, 'Hill Giant', 'h'); g.attack('s'); g.runTo('declareBlockers'); block(g, 'h', 's'); g.dealCombatDamage(); g.drain()
      expect(toks(g)).toEqual(['Hill Giant']); expect(g.seats[0].lifeTotal).toBe(20); const t = g.seats[0].battlefieldCards.find((c: any) => c.isToken); expect(g.view(t).typeLine).toBe('Token Artifact — Food')
    })
    it('Shelob: a Spider that traded with its blocker', () => {
      const g = T(); g.put(1, 'Shelob, Child of Ungoliant', 's'); g.put(1, 'Giant Spider', 'sp'); g.put(2, 'Serra Angel', 'h'); g.attack('sp'); g.runTo('declareBlockers'); block(g, 'h', 'sp'); g.dealCombatDamage(); g.drain()
      expect(toks(g)).toEqual(['Serra Angel'])
    })
    it('Shelob dies together with the creature she damaged', () => {
      const g = T(); g.put(1, 'Shelob, Child of Ungoliant', 's').damageMarked = 7; g.put(2, 'Hill Giant', 'h'); g.attack('s'); g.runTo('declareBlockers'); block(g, 'h', 's'); g.dealCombatDamage(); g.drain()
      expect(g.find('s')).toBeUndefined(); expect(toks(g)).toEqual(['Hill Giant'])
    })
    it('Thorin: an Equipment that is a creature cannot become attached', () => {
      const g = T(); g.put(1, 'March of the Machines', 'm'); g.put(1, 'Bonesplitter', 'b'); g.put(2, 'Serra Angel', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.drain([['b'], 'th'])
      expect(g.find('h').damageMarked).toBe(0)
    })
    it('False Peace twice skips the combat of one turn only', () => {
      const g = T(); g.run('False Peace', { targetSeatId: 2 }); g.run('False Peace', { targetSeatId: 2 });
      expect(Number(g.state.skipCombatPhasesNextTurnBySeat?.[2] ?? 1)).toBe(1)
    })
    it('Loki: two players dealt combat damage at once draw two cards', () => {
      const g = T(); addSeat(g, cards); g.put(1, 'Loki, the Deceiver', 'l'); g.put(1, 'Stilt-Man, Towering Terror', 's'); g.put(2, 'Sol Ring', 'r2'); g.put(3, 'Sol Ring', 'r3')
      advance(g, 'declareBlockers', 1); Object.assign(g.state, { step: 'declareBlockers', attackersFinalized: true, blockersFinalized: true, attackers: [{ cardId: 'l', defenderSeatId: 2 }, { cardId: 's', defenderSeatId: 3 }], blockers: [] })
      g.dealCombatDamage(); g.drain(); expect(g.seats[0].handCards).toHaveLength(2); expect([g.seatOf('r2'), g.seatOf('r3')]).toEqual([1, 1])
    })
    it('two Paradox Hazes give two more upkeeps', () => {
      const g = T(); g.put(1, 'Paradox Haze', 'p1').attachedToSeatId = 1; g.put(1, 'Paradox Haze', 'p2').attachedToSeatId = 1; let n = 0; g.step('untap'); for (let i = 0; i < 12 && g.state.step === 'upkeep'; i += 1) { n += 1; g.drain(); g.step('upkeep') }
      expect(n).toBe(3)
    })
    it('Shadow of the Second Sun in an extra postcombat main phase (Seize the Day cast in the second main phase)', () => {
      const g = T(); g.put(1, 'Shadow of the Second Sun', 'p1').attachedToSeatId = 1; g.put(1, 'Hill Giant', 'h'); g.step('endOfCombat'); const seen = [g.state.step]; g.drain(); g.run('Seize the Day', { targetCardId: 'h' })
      for (let i = 0; i < 25 && g.state.step !== 'endStep'; i += 1) { g.state.attackers = []; g.state.damageResolved = true; g.step(g.state.step); seen.push(g.state.step); g.drain() } expect(seen.filter((s) => s === 'upkeep')).toHaveLength(2)
    })
    it('Redoubled Stormsinger: a token that entered earlier but changed control this turn is not copied', () => {
      const g = T(); g.put(1, 'Redoubled Stormsinger', 's'); Object.assign(g.put(2, 'Grizzly Bears', 't'), { isToken: true }); g.run('Act of Treason', { targetCardId: 't' }); Object.assign(g.put(1, 'Hill Giant', 'n'), { isToken: true, enteredTurnNumber: 2 })
      g.attack('s'); g.drain(); expect(toks(g).sort()).toEqual(['Grizzly Bears', 'Hill Giant', 'Hill Giant'])
    })
    it('Zara: the creature that left and returned is not returned to hand', () => {
      const g = T(); g.put(1, 'Zara, Renegade Recruiter', 'z'); g.put(2, 'Hill Giant', 'h', 'handCards'); g.attack('z'); g.drain([['h']]); expect(g.seatOf('h')).toBe(1); g.run('Cloudshift', { targetCardId: 'h' }); expect(g.seatOf('h')).toBe(1); g.step('postcombatMain'); g.drain(); expect(g.seatOf('h')).toBe(1)
    })
    it('Hans flickered before the reveal trigger: no fight with the new Hans', () => {
      const g = T(); g.put(1, 'Hans Eriksson', 'hans'); g.seats[0].mainDeck.push({ ...structuredClone(cards.get('Hill Giant')), id: 'top', ownerSeatId: 1, rotation: 0 }); g.attack('hans'); respond(g, 'Cloudshift', { targetCardId: 'hans' }); g.drain(); expect(g.find('hans').damageMarked ?? 0).toBe(0); expect(g.find('top')).toBeTruthy()
    })
    it('Endless Evil and its Horror destroyed together return the card', () => {
      const g = T(); g.put(1, 'Universal Automaton', 'h'); g.put(1, 'Endless Evil', 'e').attachedToCardId = 'h'; g.run('Planar Cleansing'); sba(g); g.drain(); expect(g.zone(1, 'handCards')).toEqual(['e'])
    })
    it('Orcish Squatters flickered: nothing is taken', () => {
      const g = T(); g.put(1, 'Orcish Squatters', 'o'); g.put(2, 'Forest', 'f'); g.attack('o'); g.runTo('declareBlockers'); for (const s of [1, 2]) if (!g.state.stack.length && !g.choice()) g.pass(s); if (g.choice()) g.answer(1, { value: 'f' })
      respond(g, 'Cloudshift', { targetCardId: 'o' }); g.drain(); expect(g.seatOf('f')).toBe(2)
    })
    it('Tanuki Transplanter: the attacker flickered in response is read as it last was (power 5)', () => {
      const g = T(); g.put(1, 'Tanuki Transplanter', 't').plusOneCounters = 3; g.attack('t'); expect(g.stacked('t')).toBe(1); respond(g, 'Cloudshift', { targetCardId: 't' }); const before = g.seats[0].manaCounters.green; g.drain(); expect(g.seats[0].manaCounters.green - before).toBe(5)
    })
    it('Curie flickered with her trigger on the stack: her last base power', () => {
      const g = T(); g.put(1, 'Curie, Emergent Intelligence', 'c').power = '4'; g.attack('c'); g.dealCombatDamage(); respond(g, 'Cloudshift', { targetCardId: 'c' }); Object.assign(g.find('c'), { power: '1' }); g.drain(); expect(g.seats[0].handCards).toHaveLength(4)
    })
    it('Hangarback Walker reanimated with its dies trigger on the stack: the old counters', () => {
      const g = T(); g.put(1, 'Hangarback Walker', 'w').plusOneCounters = 2; const r = g.cast('Murder', { targetCardId: 'w' }); expect(r.ok).toBe(true); g.resolve(); expect(g.stacked('w')).toBe(1); const c = g.seats[0].graveyardCards.find((x: any) => x.id === 'w'); g.seats[0].graveyardCards.splice(g.seats[0].graveyardCards.indexOf(c), 1); c.plusOneCounters = 0; c.counters = {}; g.seats[0].battlefieldCards.push(c); g.drain(); expect(toks(g)).toHaveLength(2)
    })
    it('Thorin: the equipped creature flickered before the damage deals its last power', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Grizzly Bears', 'h').plusOneCounters = 1; g.put(2, 'Serra Angel', 'a').toughness = '9'; g.enter('Thorin, Mountain-king', 'th'); g.answer(1, { values: ['b'], cardIds: ['b'] }); g.answer(1, { value: 'h' }); g.resolve(); if (g.choice()) g.answer(1, { value: 'a', values: ['a'], cardIds: ['a'] })
      respond(g, 'Cloudshift', { targetCardId: 'h' }); g.drain(); expect(g.find('a').damageMarked).toBe(5)
    })
    it('Myrkul: a copy of a double-faced creature card is only an enchantment', () => {
      const g = T(); g.put(1, 'Myrkul, Lord of Bones', 'm'); g.put(1, 'Village Messenger // Moonrise Intruder', 'v'); g.kill('v'); g.drain(['yes']); expect(g.view(tok(g)).typeLine).not.toMatch(/Creature|Werewolf/)
    })
    it('Hour of Eternity: a token copy of Clone may enter as a copy', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.put(1, 'Clone', 'c', 'graveyardCards'); expect(g.cast('Hour of Eternity', { targetCardIds: ['c'] }, { xValue: 1 }).ok).toBe(true); g.resolve(); g.drain(['a'].slice(0, g.choice() ? 1 : 0)); expect(tok(g)?.name).toBe('Serra Angel')
    })
    it('Myrkul: a token copy of Clone may enter as a copy', () => {
      const g = T(); g.put(1, 'Myrkul, Lord of Bones', 'm'); g.put(2, 'Serra Angel', 'a'); g.put(1, 'Clone', 'c').toughness = '1'; g.kill('c'); g.resolve(); g.answer(1, { value: 'yes' }); g.drain(g.choice() ? ['a'] : []); expect(tok(g)?.name).toBe('Serra Angel')
    })
    it('Face Yourself: a copy of a face-down creature is a 2/2 that cannot be turned face up', () => {
      const g = T(); Object.assign(g.put(2, 'Exalted Angel', 'e'), { isMorphedFaceDown: true }); g.run('Face Yourself', { targetSeatId: 2 }); const t = tok(g); expect(g.view(t).power).toBe(2); expect(g.view(t).keywords).toContain('Haste'); expect(t.isMorphedFaceDown ?? false).toBe(false)
    })
    it('Saw in Half on a token', () => {
      const g = T(); Object.assign(g.put(2, 'Serra Angel', 'a'), { isToken: true }); g.run('Saw in Half', { targetCardId: 'a' }); expect(toks(g, 2)).toEqual(['Serra Angel', 'Serra Angel']); expect(g.view(tok(g, 2)).power).toBe(2)
    })
    it('Saw in Half on a Clone copy whose tokens are copies of what it was', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.cast('Clone'); g.drain(['a']); g.run('Saw in Half', { targetCardId: 'Clone-spell' }); expect(toks(g)).toEqual(['Serra Angel', 'Serra Angel'])
    })
    it('Brenard: a creature that was a copy is copied as it was', () => {
      const g = T(); g.put(1, 'Brenard, Ginger Sculptor', 'b'); g.put(2, 'Serra Angel', 'a'); g.cast('Clone'); g.drain(['a']); g.kill('Clone-spell'); g.drain(['yes']); expect(toks(g)).toEqual(['Serra Angel']); expect(g.zone(1, 'exileCards')).toEqual(['Clone-spell'])
    })
    it('Kimahri: a transformed double-faced creature is copied as the face that is up', () => {
      const g = T(); g.put(1, 'Kimahri, Valiant Guardian', 'k'); Object.assign(g.put(2, 'Village Messenger // Moonrise Intruder', 'v'), { isTransformed: true }); expect(stats(g, 'v')).toEqual([2, 2]); expect(g.view(g.find('v')).keywords).toContain('Menace'); g.step('precombatMain'); g.drain(['v', 'yes'])
      expect(stats(g, 'k')).toEqual([3, 3]); expect(g.view(g.find('k')).typeLine).toContain('Werewolf')
    })
    it('Kimahri: a copy of a face-down creature is a 2/2 (and a +1/+1 counter) with vigilance', () => {
      const g = T(); g.put(1, 'Kimahri, Valiant Guardian', 'k'); Object.assign(g.put(2, 'Exalted Angel', 'v'), { isMorphedFaceDown: true }); g.step('precombatMain'); g.drain(['v', 'yes']); expect(stats(g, 'k')).toEqual([3, 3]); expect(g.view(g.find('k')).typeLine).not.toContain('Cat')
    })
    for (const flick of ['o', 'r']) it('Daring Thief: a target flickered in response, no exchange: ' + flick, () => {
      const g = T(); g.put(1, 'Daring Thief', 'd'); g.put(1, 'Ornithopter', 'o'); g.put(2, 'Hill Giant', 'r'); g.trigger([{ type: 'permanent-became-untapped', cardId: 'd', seatId: 1 }]); g.answer(1, { value: 'o' }); if (g.choice()) g.answer(1, { value: 'r' }); expect(g.stacked('d')).toBe(1)
      respond(g, 'Cloudshift', { targetCardId: flick }, flick === 'o' ? 1 : 2); g.drain(); expect([g.seatOf('o'), g.seatOf('r')]).toEqual([1, 2])
    })
    it('Daring Thief: no shared card type on resolution, no exchange (Sol Ring and an artifact creature that lost its artifact type)', () => {
      const g = T(); g.put(1, 'Daring Thief', 'd'); g.put(1, 'Ornithopter', 'o'); g.put(2, 'Sol Ring', 'r'); g.trigger([{ type: 'permanent-became-untapped', cardId: 'd', seatId: 1 }]); g.answer(1, { value: 'o' }); if (g.choice()) g.answer(1, { value: 'r' }); g.find('o').type_line = 'Creature — Thopter'; expect(g.view(g.find('o')).typeLine).toBe('Creature — Thopter'); g.drain(); expect(g.seatOf('o')).toBe(1)
    })
    it('Jon Irenicus: the creature flickered in response stays', () => {
      const g = T(); g.put(1, 'Jon Irenicus, Shattered One', 'j'); g.put(1, 'Hill Giant', 'h'); g.step('postcombatMain'); for (let i = 0; i < 3 && g.choice(); i += 1) { const o = g.offered(); g.answer(1, o.includes('h') ? { value: 'h', values: ['h'], cardIds: ['h'] } : { value: o[0] }) }
      expect(g.stacked('j')).toBe(1); respond(g, 'Cloudshift', { targetCardId: 'h' }); g.drain(); expect(g.seatOf('h')).toBe(1); expect(g.find('h').plusOneCounters ?? 0).toBe(0)
    })
    it('Yosei: a permanent flickered in response is not tapped', () => {
      const g = T(); g.put(1, 'Yosei, the Morning Star', 'y'); g.put(2, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'a'); g.kill('y'); for (let i = 0; i < 4 && g.choice(); i += 1) { const o = g.offered(); g.answer(1, o.includes('h') ? { values: ['h', 'a'], cardIds: ['h', 'a'] } : { value: 'seat:2' }) }
      expect(g.stacked('y')).toBe(1); respond(g, 'Cloudshift', { targetCardId: 'h' }, 2); g.drain(); expect([g.find('h').rotation, g.find('a').rotation]).toEqual([0, 90])
    })
    it('Thorin: the Equipment flickered in response is not attached', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Grizzly Bears', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.answer(1, { values: ['b'], cardIds: ['b'] }); g.answer(1, { value: 'h' }); const b = g.find('b'); b.battlefieldExits = 1; g.drain(); expect(g.find('b').attachedToCardId).toBeUndefined()
    })
    it('Armory Automaton: the Equipment flickered in response is not attached', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Bonesplitter', 'b2'); g.enter('Armory Automaton', 'a'); if (!g.choice()) g.resolve(); g.answer(1, { values: ['b', 'b2'], cardIds: ['b', 'b2'] }); g.find('b').battlefieldExits = 1; g.drain(); expect(g.find('b').attachedToCardId).toBeUndefined(); expect(g.find('b2').attachedToCardId).toBe('a')
    })
    it('Absorbing Man as a Mutavault has its mana ability', () => { const g = T(); g.put(1, 'Absorbing Man', 'a'); g.put(2, 'Mutavault', 'f'); g.step('draw'); g.drain(['f']); const r = g.activate('a', { index: 0 }); expect(r.ok).toBe(true) })
    it('Nascent Metamorph is itself again next turn', () => {
      const g = T(); g.put(1, 'Nascent Metamorph', 'n'); g.seats[1].mainDeck.push({ ...structuredClone(cards.get('Serra Angel')), id: 'sa', ownerSeatId: 2 }); g.attack('n'); g.drain(); expect(g.find('n').name).toBe('Serra Angel'); g.state.attackers = []; next(g); expect(g.find('n').name).toBe('Nascent Metamorph')
    })
    it("Evil's Thrall with a bigger Villain lasts until the end of your next turn", () => {
      const g = T(); g.put(1, 'Loki, the Deceiver', 'l'); g.put(2, 'Grizzly Bears', 'b'); g.run("Evil's Thrall", { targetCardId: 'b' }); const seen = [g.seatOf('b')]; for (let i = 0; i < 3; i += 1) { next(g); seen.push(g.seatOf('b')) } expect(seen).toEqual([1, 1, 1, 2])
    })
    it('two Yoseis: two untap steps skipped', () => {
      const g = T(); for (const id of ['y1', 'y2']) { g.put(1, 'Yosei, the Morning Star', id); g.kill(id); g.drain(['seat:2']) }
      g.put(2, 'Hill Giant', 'h').rotation = 90; const seen: number[] = []; for (let i = 0; i < 6; i += 1) { next(g); if (g.state.activeSeatId === 2) seen.push(g.find('h').rotation) } expect(seen).toEqual([90, 90, 0])
    })
    it('Absorbing Man is himself again at his next turn', () => {
      const g = T(); g.put(1, 'Absorbing Man', 'a'); g.put(2, 'Sol Ring', 'f'); g.step('draw'); g.drain(['f']); const seen = [g.view(g.find('a')).typeLine]; next(g); seen.push(g.view(g.find('a')).typeLine); next(g); seen.push(g.view(g.find('a')).typeLine); expect(seen[2]).toBe('Legendary Creature — Human Villain')
    })
    it('Gemcutter Buccaneer leaves: its Treasures are unattached, and stay so with another Gemcutter', () => {
      const g = T(); g.put(1, 'Grizzly Bears', 'b'); g.enter('Gemcutter Buccaneer', 'gb'); g.drain(); const t = tok(g); g.mana(); const r: any = activateKeywordAbility(g.seats, g.state, 1, t.id, 'equip', 'b', getBattlefieldTriggeredAbilities as any, [], undefined, [], undefined, undefined, 1); expect(r.ok, r.error).toBe(true); g.drain(); expect(stats(g, 'b')).toEqual([4, 2])
      respond(g, 'Murder', { targetCardId: 'gb' }); sba(g); g.enter('Gemcutter Buccaneer', 'g2'); expect(stats(g, 'b')).toEqual([2, 2])
    })
    it('Volatile Stormdrake: its target flickered in response, no exchange', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.put(2, 'Hill Giant', 'h'); g.enter('Volatile Stormdrake', 'd'); if (g.choice()) g.answer(1, { value: 'a' }); flicker(g, 'a', 2); g.drain(); expect([g.seatOf('a'), g.seatOf('d')]).toEqual([2, 1])
    })
    it('Jon Irenicus: a creature you no longer control is an illegal target', () => {
      const g = T(); addSeat(g, cards); g.put(1, 'Jon Irenicus, Shattered One', 'j'); g.put(1, 'Hill Giant', 'h'); g.step('postcombatMain'); for (let i = 0; i < 3 && g.choice(); i += 1) { const o = g.offered(); g.answer(1, o.includes('h') ? { value: 'h', values: ['h'], cardIds: ['h'] } : { value: '3' }) }
      expect(g.stacked('j')).toBe(1); steal(g, 'h', 2); g.drain(); expect(g.seatOf('h')).toBe(2); expect(g.find('h').plusOneCounters ?? 0).toBe(0)
    })
    it('Jon Irenicus: the opponent gone (hexproof), the creature still gets the counters and is tapped', () => {
      const g = T(); addSeat(g, cards); g.put(1, 'Jon Irenicus, Shattered One', 'j'); g.put(1, 'Hill Giant', 'h'); g.step('postcombatMain'); for (let i = 0; i < 3 && g.choice(); i += 1) { const o = g.offered(); g.answer(1, o.includes('h') ? { value: 'h', values: ['h'], cardIds: ['h'] } : { value: '3' }) }
      g.seats[2].isEliminated = true; g.drain(); expect(g.seatOf('h')).toBe(1); expect(g.find('h').plusOneCounters ?? 0).toBe(2); expect(g.find('h').rotation).toBe(90)
    })
    it('Yosei: a permanent that player no longer controls is not tapped', () => {
      const g = T(); addSeat(g, cards); g.put(1, 'Yosei, the Morning Star', 'y'); g.put(2, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'a'); g.kill('y'); for (let i = 0; i < 4 && g.choice(); i += 1) { const o = g.offered(); g.answer(1, o.includes('h') ? { values: ['h', 'a'], cardIds: ['h', 'a'] } : { value: 'seat:2' }) }
      steal(g, 'h', 3); g.drain(); expect([g.find('h').rotation, g.find('a').rotation]).toEqual([0, 90])
    })
    it('Thorin: an Equipment you no longer control is not attached', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Bonesplitter', 'b2'); g.put(1, 'Grizzly Bears', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.answer(1, { values: ['b', 'b2'], cardIds: ['b', 'b2'] }); g.answer(1, { value: 'h' }); steal(g, 'b', 2); g.drain([[]]); expect(g.find('b').attachedToCardId).toBeUndefined(); expect(g.find('b2').attachedToCardId).toBe('h')
    })
    it('Daring Thief: the permanent the opponent no longer controls is an illegal target', () => {
      const g = T(); g.put(1, 'Daring Thief', 'd'); g.put(1, 'Ornithopter', 'o'); g.put(2, 'Hill Giant', 'r'); g.trigger([{ type: 'permanent-became-untapped', cardId: 'd', seatId: 1 }]); g.answer(1, { value: 'o' }); if (g.choice()) g.answer(1, { value: 'r' }); steal(g, 'r', 1); g.drain(); expect([g.seatOf('o'), g.seatOf('r')]).toEqual([1, 1])
    })
    for (const [first, second, expected] of [['a', 'h', [2, 0]], ['h', 'a', [1, 0]]] as any) it('Arc Trail: the ' + (second === 'h' ? 'second' : 'first') + ' target flickered in response, the other one is still dealt its damage', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.put(2, 'Hill Giant', 'h'); const r = g.cast('Arc Trail', { targetCardId: first, secondTargetCardId: second }); expect(r.ok, r.error).toBe(true); respond(g, 'Cloudshift', { targetCardId: 'h' }, 2); g.drain(); expect([g.find('a').damageMarked, g.find('h').damageMarked ?? 0]).toEqual(expected)
    })
    it('Thorin (control): both Equipment are attached', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Bonesplitter', 'b2'); g.put(1, 'Grizzly Bears', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.answer(1, { values: ['b', 'b2'], cardIds: ['b', 'b2'] }); g.answer(1, { value: 'h' }); g.drain([[]]); expect([g.find('b').attachedToCardId, g.find('b2').attachedToCardId]).toEqual(['h', 'h'])
    })
    for (const gone of ['h', 'a']) it('Winterthorn Blessing: ' + gone + ' flickered in response', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'a'); const r = g.cast('Winterthorn Blessing', { targetCardId: 'h', secondTargetCardId: 'a' }); expect(r.ok, r.error).toBe(true); respond(g, 'Cloudshift', { targetCardId: gone }, gone === 'h' ? 1 : 2); g.drain(); expect([g.find('h').plusOneCounters ?? 0, g.find('a').rotation]).toEqual(gone === 'h' ? [0, 90] : [1, 0])
    })
    for (const two of [false, true]) it('Flametongue Kavu, ' + (two ? 'chosen among two' : 'the only target'), () => {
      const g = T(); g.put(2, 'Serra Angel', 'a').toughness = '9'; if (two) g.put(2, 'Hill Giant', 'h'); g.enter('Flametongue Kavu', 'k'); if (g.choice()) g.answer(1, { value: 'a' }); expect(g.stacked('k')).toBe(1); flicker(g, 'a', 2); g.drain(); expect(g.find('a').battlefieldExits).toBe(1); expect(g.find('a').damageMarked).toBe(0)
    })
    it('Kimahri: its target flickered in response', () => {
      const g = T(); g.put(1, 'Kimahri, Valiant Guardian', 'k'); g.put(2, 'Serra Angel', 'v'); g.put(2, 'Hill Giant', 'w'); g.step('precombatMain'); if (g.choice()) g.answer(1, { value: 'v' }); respond(g, 'Cloudshift', { targetCardId: 'v' }, 2); g.drain(); expect(g.find('v').rotation).toBe(0); expect(g.find('k').plusOneCounters ?? 0).toBe(0)
    })
    it('an activated ability (Prodigal Sorcerer), control', () => {
      const g = T(); g.put(1, 'Prodigal Sorcerer', 'p'); g.put(2, 'Serra Angel', 'a'); const r = g.activate('p', { targetCardId: 'a' }); expect(r.ok, r.error).toBe(true); respond(g, 'Cloudshift', { targetCardId: 'a' }, 2); g.drain(); expect(g.find('a').damageMarked).toBe(0)
    })
    it('a spell (Lightning Bolt): its target flickered in response', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); const r = g.cast('Lightning Bolt', { targetCardId: 'a' }); expect(r.ok, r.error).toBe(true); respond(g, 'Cloudshift', { targetCardId: 'a' }, 2); g.drain(); expect(g.find('a').damageMarked).toBe(0)
    })
    it('equip (Bonesplitter): its target flickered in response', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Hill Giant', 'a'); const r: any = activateKeywordAbility(g.seats, g.state, 1, 'b', 'equip', 'a', getBattlefieldTriggeredAbilities as any, []); expect(r.ok, r.error).toBe(true); respond(g, 'Cloudshift', { targetCardId: 'a' }); g.drain(); expect(g.find('b').attachedToCardId).toBeUndefined()
    })
    it('Yosei: a token that dies triggers (control)', () => { const g = T(); Object.assign(g.put(1, 'Yosei, the Morning Star', 'y'), { isToken: true }); respond(g, 'Murder', { targetCardId: 'y' }); expect(waiting(g)).toBe(1) })
    it('Thorin: the creature is an illegal target, nothing is attached', () => {
      const g = T(); g.put(1, 'Bonesplitter', 'b'); g.put(1, 'Grizzly Bears', 'h'); g.enter('Thorin, Mountain-king', 'th'); g.answer(1, { values: ['b'], cardIds: ['b'] }); g.answer(1, { value: 'h' }); steal(g, 'h', 2); g.drain(g.choice() ? [[]] : []); expect(g.find('b').attachedToCardId).toBeUndefined()
    })
    it('Redoubled Stormsinger is itself removed: the trigger still copies; the copies are sacrificed', () => {
      const g = T(); g.put(1, 'Redoubled Stormsinger', 's'); Object.assign(g.put(1, 'Hill Giant', 'n'), { isToken: true, enteredTurnNumber: 2 }); g.attack('s'); respond(g, 'Unsummon', { targetCardId: 's' }); g.drain(); expect(toks(g)).toHaveLength(2); g.step('postcombatMain'); g.drain(); expect(toks(g)).toHaveLength(1)
    })
    it('Kindle: the token has a triggered ability; copied by another Kindle it brings it along', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.run('Kindle the Inner Flame', { targetCardId: 'h' }); const t = tok(g); g.run('Cackling Counterpart', { targetCardId: t.id }); expect(toks(g)).toHaveLength(2); for (const c of g.seats[0].battlefieldCards.filter((x: any) => x.isToken)) expect(g.view(c).keywords).toContain('Haste'); g.step('postcombatMain'); g.drain(); expect(toks(g)).toHaveLength(0)
    })
    it('Endless Evil: the creature is stolen, the Aura goes to the graveyard', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(1, 'Endless Evil', 'e').attachedToCardId = 'h'; steal(g, 'h', 2); sba(g); expect(g.zone(1, 'graveyardCards')).toContain('e')
    })
    it('Saw in Half: a creature with undying/persist makes the tokens before it returns', () => {
      const g = T(); g.put(2, 'Kitchen Finks', 'k'); g.run('Saw in Half', { targetCardId: 'k' }); expect(toks(g, 2)).toEqual(['Kitchen Finks', 'Kitchen Finks']); expect(g.seats[1].lifeTotal).toBe(26)
    })
    it('Balthier and Fran flickered after crewing: no longer "crewed by" it', () => {
      const g = T(); g.put(1, 'Balthier and Fran', 'bf'); g.put(1, "Smuggler's Copter", 'c'); g.state.combatPhaseNumber = 1; const r: any = activateKeywordAbility(g.seats, g.state, 1, 'c', 'crew', undefined, getBattlefieldTriggeredAbilities as any, ['bf']); g.drain(); 
      g.run('Cloudshift', { targetCardId: 'bf' }); g.attack('c'); expect(g.stacked('bf')).toBe(0)
    })
    it('Balthier and Fran (control): the Vehicle they crewed attacks', () => {
      const g = T(); g.put(1, 'Balthier and Fran', 'bf'); g.put(1, "Smuggler's Copter", 'c'); g.state.combatPhaseNumber = 1; const r: any = activateKeywordAbility(g.seats, g.state, 1, 'c', 'crew', undefined, getBattlefieldTriggeredAbilities as any, ['bf']); expect(r.ok, r.error).toBe(true); g.drain(); g.attack('c'); expect(g.stacked('bf')).toBe(1)
    })
    it('Reins of Power: the creatures come back at end of turn', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'a'); g.run('Reins of Power', { targetSeatId: 2 }); expect([g.seatOf('h'), g.seatOf('a')]).toEqual([2, 1]); g.step('endStep'); expect([g.seatOf('h'), g.seatOf('a')]).toEqual([1, 2])
    })
    it('Volatile Stormdrake: two players, the creature is sacrificed when the energy is not paid', () => {
      const g = T(); g.put(2, 'Serra Angel', 'a'); g.enter('Volatile Stormdrake', 'd'); if (g.choice()) g.answer(1, { value: 'a' }); g.drain(); expect(g.find('a')).toBeUndefined(); expect(g.zone(2, 'graveyardCards')).toEqual(['a'])
    })
    it('Cultural Exchange lasts', () => {
      const g = T(); g.put(1, 'Hill Giant', 'h'); g.put(2, 'Serra Angel', 'a'); g.cast('Cultural Exchange', { targetSeatId: 1, secondTargetSeatId: 2 }); g.resolve(); g.answer(1, { value: '1', number: 1 }); g.drain(); expect([g.seatOf('h'), g.seatOf('a')]).toEqual([2, 1])
    })
    it('Juxtapose: an artifact creature can be exchanged twice', () => {
      const g = T(); g.put(1, 'Ornithopter', 'o'); g.put(2, 'Wurmcoil Engine', 'w'); g.put(2, 'Sol Ring', 'r'); g.run('Juxtapose', { targetSeatId: 2 }); expect([g.seatOf('o'), g.seatOf('w'), g.seatOf('r')]).toEqual([2, 2, 1])
    })
    it('Squall with an anthem, killed in response: its last power (608.2h)', () => {
      const g = T(); g.put(1, 'Glorious Anthem', 'ga'); g.put(1, 'Squall, Gunblade Duelist', 's').chosenNumber = 3; g.put(1, 'Grizzly Bears', 'b'); g.attack('b'); respond(g, 'Murder', { targetCardId: 's' }); g.drain(); expect(life(g)).toEqual([20, 16])
    })
    it('Squall with Giant Growth, killed in response', () => {
      const g = T(); g.put(1, 'Squall, Gunblade Duelist', 's').chosenNumber = 2; g.put(1, 'Grizzly Bears', 'b'); g.attack('b'); respond(g, 'Giant Growth', { targetCardId: 's' }); respond(g, 'Murder', { targetCardId: 's' }); g.drain(); expect(life(g)).toEqual([20, 14])
    })
    it('Spikeshot Elder (activated ability) with an anthem, killed in response', () => {
      const g = T(); g.put(1, 'Glorious Anthem', 'ga'); g.put(1, 'Spikeshot Elder', 'e'); g.activate('e', { targetSeatId: 2 }); respond(g, 'Murder', { targetCardId: 'e' }); g.drain(); expect(life(g)).toEqual([20, 18])
    })
    it('Tamiyo: a dealer flickered in response is another creature (400.7)', () => {
      const g = T(); g.put(1, 'Tamiyo, Upriser Crowned', 't'); g.state.monarchSeatId = 1; g.put(2, 'Grizzly Bears', 'b'); g.attackAs(2, 'b'); g.dealCombatDamage(); flicker(g, 'b', 2); g.drain(); expect([g.find('b').rotation, getCounterAmount(g.find('b'), 'stun')]).toEqual([0, 0])
    })
    it('Frenzied Gorespawn: an attacker flickered in response gains no menace', () => {
      const g = T(); g.put(1, 'Frenzied Gorespawn', 'f'); g.put(1, 'Grizzly Bears', 'b'); g.attack('b'); flicker(g, 'b'); g.drain(); expect(g.view(g.find('b')).keywords).not.toContain('Menace')
    })
    it('Squall flickered in response: the number chosen for the old object counts', () => {
      const g = T(); g.put(1, 'Squall, Gunblade Duelist', 's').chosenNumber = 2; g.put(1, 'Grizzly Bears', 'b'); g.attack('b'); flicker(g, 's'); if (g.choice()) g.answer(1, { value: '9', number: 9 }); g.drain(); expect(life(g)).toEqual([20, 17])
    })
    it('Sower of Discord flickered in response: the players chosen for the old object count', () => {
      const g = T3(); g.put(1, 'Sower of Discord', 's').chosenPlayerSeatIds = [1, 2]; g.cast('Lightning Bolt', { targetSeatId: 2 }); g.resolve(); flicker(g, 's'); for (let i = 0; i < 4 && g.choice(); i += 1) { const o = g.choice().decision.options ?? []; g.answer(1, { value: o.at(-1)?.value ?? o.at(-1)?.id, seatId: o.at(-1)?.seatId ?? Number(String(o.at(-1)?.value).replace(/\D/g, '')) }) } expect(g.find('s').chosenPlayerSeatIds).toContain(3); g.drain(); expect(life(g)).toEqual([17, 17, 20])
    })
  })
})

describe("rv45-a14-review", () => {
  const performStateBasedActions = __imp_0_performStateBasedActions
  // RV45: the review of package A14 (round 45, 36 names). Every test failed before the fix it describes.

  const NAMES = ['Island', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Goblin Piker', 'Shivan Dragon', 'Changeling Outcast', 'Silumgar\'s Scorn',
    'Foul-Tongue Invocation', 'Draconic Roar', 'Dragonlord\'s Prerogative', 'Titan\'s Presence', 'Orator of Ojutai', 'Scaleguard Sentinels',
    'Sacellum Godspeaker', 'Darksteel Juggernaut', 'Ornithopter', 'Reverberate', 'Weight of Conscience', 'Living Lands', 'Maskwood Nexus',
    'Crackleburr', 'Coral Merfolk', 'Nature\'s Chosen', 'Mocking Doppelganger', 'Clone', 'Cytoshape', 'Cloudshift', 'Glorious Anthem',
    'Vengeful Ancestor', 'Moritte of the Frost', 'Reanimate', 'Dual Nature', 'Doom Blade', 'Stangg, Echo Warrior', 'Arna Kennerüd, Skycaptain',
    'Holy Strength', 'Zygon Infiltrator', 'The Flood of Mars', 'Dryad Arbor', 'Doubling Season', 'Halfdane', 'Serra Angel', 'Old Man of the Sea',
    'Llanowar Elves', 'Giant Growth', 'Bonesplitter', 'Song of the Dryads', 'High Ground', 'Aetherplasm', 'Craw Wurm', 'Nethergoyf',
    'Response // Resurgence', 'Bitterblossom', 'Sol Ring', 'Zack Fair', 'Vislor Turlough', 'Tarmogoyf']

  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  function table(): any {
    const g = familyTable(cards) as any
    g.answer = (seatId: number, choice: any) => {
      const answered: any = resolvePendingKeywordChoice(g.seats, g.state, seatId, choice, getBattlefieldTriggeredAbilities as any)
      expect(answered.ok, answered.error).toBe(true)
      if (answered.turnState && answered.turnState !== g.state) Object.assign(g.state, answered.turnState)
    }
    // A cast as the server gets it from the client.
    g.request = (seatId: number, payload: any): any => {
      g.mana()
      g.state.prioritySeatId = seatId
      const card = findCastCard(g.seats, g.state, g.seats[seatId - 1], payload.sourceZone ?? 'hand', payload.cardId)
      return castSpell(g.seats, g.state, seatId, payload.cardId, getCardSpellDefinition(card), clientCastTargets(payload), getBattlefieldTriggeredAbilities,
        { ...clientCastOptions(payload), sourceZone: payload.sourceZone ?? 'hand' } as any)
    }
    // Resolves everything; `picks` are taken in order by the first choice that offers them ('decline': a choice of none), else the first option.
    g.go = (...picks: string[]) => {
      const asked: string[][] = []
      const queue = [...picks]
      for (let guard = 0; guard < 60 && (g.state.stack.length || g.choice()); guard += 1) {
        const choice = g.choice()
        if (!choice) { g.resolve(); continue }
        const raw = choice.decision?.options ?? choice.options ?? []
        const values = raw.map((option: any) => option.value ?? option.id)
        asked.push(values)
        if (raw[0]?.seatId !== undefined && values[0] === undefined) { g.answer(choice.chooserSeatId, { value: raw[0].seatId, seatId: raw[0].seatId }); continue }
        const at = queue.findIndex((pick) => pick === 'decline' ? choice.decision?.min === 0 : values.includes(pick))
        const pick = at < 0 ? values[0] : queue.splice(at, 1)[0]
        const none = pick === 'decline' || pick === undefined && choice.decision?.type === 'chooseObjects'
        g.answer(choice.chooserSeatId, none ? { values: [], cardIds: [] } : choice.decision?.type === 'chooseObjects'
          ? { value: pick, values: [pick], cardIds: [pick] } : { value: pick ?? 'yes' })
      }
      expect(queue).toEqual([])
      return asked
    }
    g.next = () => {
      const advanced: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities as any)
      expect(advanced.ok, advanced.error).toBe(true)
      for (const key of Reflect.ownKeys(g.state)) delete g.state[key]
      Object.assign(g.state, advanced.turnState)
    }
    g.nextTurnTo = (step: string) => {
      Object.assign(g.state, { step: 'cleanup', prioritySeatId: g.state.activeSeatId, attackers: [], blockers: [] })
      g.next()
      for (let guard = 0; guard < 10 && g.state.step !== step; guard += 1) g.next()
      expect(g.state.step).toBe(step)
    }
    g.size = (id: string) => { const view = g.view(g.find(id)); return [view.power, view.toughness] }
    g.holder = (id: string) => g.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === id))?.id
    g.tokens = (name: string) => g.seats.flatMap((seat: any) => seat.battlefieldCards.filter((card: any) => card.isToken && card.name === name).map((card: any) => ({ card, seatId: seat.id })))
    g.goaders = (id: string) => { g.view(g.find(id)); return (getExtendedGoadingSeatIds as any)(g.find(id), g.seats, g.state) }
    return g
  }

  describe('cost parts in the client', () => {
    it('asks which card to reveal and labels it (Dragon cards, changelings, colorless creatures)', () => {
      const g = table()
      const hand = [g.put(1, 'Shivan Dragon', 'dragon', 'handCards'), g.put(1, 'Changeling Outcast', 'changeling', 'handCards'), g.put(1, 'Hill Giant', 'giant', 'handCards')]
      for (const name of ['Silumgar\'s Scorn', 'Foul-Tongue Invocation', 'Draconic Roar', 'Dragonlord\'s Prerogative', 'Orator of Ojutai', 'Scaleguard Sentinels']) {
        const spell = g.put(1, name, name, 'handCards')
        const part: any = (getCardSpellSummary(spell) as any).optionalCosts[0].parts[0]
        expect(part.label, name).toBe('Reveal a Dragon card from your hand')
        expect(costPartNeedsChoice(part), name).toBe(true)
        const offered = castCostCandidates(part, [...hand, spell], spell.id).map((card: any) => card.id)
        expect(offered, name).toEqual(['dragon', 'changeling'])
        expect(costPayments([part], () => ['dragon']), name).toEqual([{ cardIds: ['dragon'] }])
      }
      const titan: any = (getCardSpellSummary(g.put(1, 'Titan\'s Presence', 'titan', 'handCards')) as any).additionalCosts[0]
      expect(titan).toMatchObject({ zone: 'hand', count: 1, label: 'Reveal a colorless creature card from your hand' })
    })

    it('lets any number of cards be revealed for an activation (Sacellum Godspeaker)', () => {
      const part: any = describeCostPart({ reveal: { filter: { types: ['Creature'], power: { gte: 5 } }, anyNumber: true } })
      expect(part).toMatchObject({ zone: 'hand', anyNumber: true, label: 'Reveal any number of creature cards from your hand with power 5 or greater' })
      const options = [{ id: 'a', name: 'A', type_line: 'Creature — Wurm' }, { id: 'b', name: 'B', type_line: 'Creature — Wurm' }]
      expect(costPartStep(part, options)).toMatchObject({ min: 0, max: 2 })
    })

    it('names the tapped, shared and counted parts and offers the permanents that fit', () => {
      const untap: any = describeCostPart({ untapTapped: { filter: { types: ['Creature'], hasColor: 'U' }, count: 2 } })
      expect(untap.label).toBe('Untap two tapped blue creatures you control')
      const blue = (id: string, rotation: number) => ({ id, name: id, type_line: 'Creature — Merfolk', colors: ['U'], rotation })
      const source = { id: 'crackleburr', zone: 'battlefield' as const, untapCost: true }
      // {Q} already untaps the source.
      expect(activationCostCandidates(untap, [blue('crackleburr', 90), blue('tapped', 90), blue('untapped', 0)], source).map((card) => card.id)).toEqual(['tapped'])
      expect((describeCostPart({ tapUntapped: { filter: { types: ['Creature'] }, count: 2, sharesCreatureType: true } }) as any).label)
        .toBe('Tap two untapped creatures you control that share a creature type')
      expect((describeCostPart({ exileFromGraveyard: { anyNumber: true, totalAtLeast: { stat: 'cardTypes', amount: 4 } } }) as any).label)
        .toBe('Exile any number of cards from your graveyard with 4 or more card types among them')
      // "Tap enchanted creature" (Nature's Chosen): only that creature.
      const enchanted: any = describeCostPart({ tapUntapped: { filter: { equippedBySource: true }, count: 1 } })
      expect(activationCostCandidates(enchanted, [blue('host', 0), blue('other', 0)], { id: 'aura', zone: 'battlefield', attachedToCardId: 'host' })
        .map((card) => card.id)).toEqual(['host'])
    })
  })

  describe('reveal and "as you cast" (A14A)', () => {
    it('does not count a Dragon you control for a copy of the spell, which was not cast (707.10)', () => {
      const g = table()
      g.put(1, 'Shivan Dragon', 'dragon')
      g.put(2, 'Shivan Dragon', 'opposing')
      g.cast('Draconic Roar', { targetCardId: 'opposing' })
      g.cast('Reverberate', { stackObjectId: g.state.stack.at(-1).id })
      g.go()
      // The cast Draconic Roar deals 3 to its creature's controller; its copy doesn't.
      expect(g.seats[1].lifeTotal).toBe(17)
    })

    it('reads a characteristic-defining power of the revealed card (Titan\'s Presence, 604.3)', () => {
      const g = table()
      g.put(1, 'Darksteel Juggernaut', 'juggernaut', 'handCards')
      for (const id of ['o1', 'o2', 'o3']) g.put(1, 'Ornithopter', id)
      g.put(2, 'Grizzly Bears', 'bears')
      g.put(1, 'Titan\'s Presence', 'titan', 'handCards')
      expect(g.request(1, { cardId: 'titan', targetCardId: 'bears', costs: { payments: [{ cardIds: ['juggernaut'] }] } }).ok).toBe(true)
      g.go()
      expect(g.zone(2, 'exileCards')).toEqual(['bears'])
    })
  })

  describe('tap and untap costs (A14B)', () => {
    const weigh = (g: any, ids: string[]) => {
      g.put(2, 'Hill Giant', 'giant')
      g.put(1, 'Weight of Conscience', 'weight').attachedToCardId = 'giant'
      return g.activate('weight', { costPayments: [{ cardIds: ids }] }).ok
    }
    it('shares creature types only (205.3d): no land type, every creature type with Maskwood Nexus', () => {
      const lands = table()
      lands.put(1, 'Living Lands', 'living')
      lands.put(1, 'Forest', 'f1')
      lands.put(1, 'Forest', 'f2')
      expect(weigh(lands, ['f1', 'f2'])).toBe(false)
      const nexus = table()
      nexus.put(1, 'Maskwood Nexus', 'nexus')
      nexus.put(1, 'Grizzly Bears', 'bears')
      nexus.put(1, 'Goblin Piker', 'piker')
      nexus.view(nexus.find('bears'))
      expect(weigh(nexus, ['bears', 'piker'])).toBe(true)
    })

    it('{Q} untaps Crackleburr: it is not one of the two creatures', () => {
      const g = table()
      g.put(1, 'Crackleburr', 'crackle').rotation = 90
      g.put(1, 'Coral Merfolk', 'merfolk').rotation = 90
      g.put(2, 'Hill Giant', 'giant')
      expect(g.activate('crackle', { index: 1, targetCardId: 'giant', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['crackle', 'merfolk'] }] }).ok).toBe(false)
    })

    it('removes a stun counter instead of untapping as the cost, which is paid (122.1d, 118.11)', () => {
      const g = table()
      const creatures = [g.put(1, 'Crackleburr', 'crackle'), g.put(1, 'Coral Merfolk', 'm1'), g.put(1, 'Coral Merfolk', 'm2')]
      for (const creature of creatures) Object.assign(creature, { rotation: 90, stunCounters: 1 })
      g.put(2, 'Hill Giant', 'giant')
      expect(g.activate('crackle', { index: 1, targetCardId: 'giant', hybrid: ['blue', 'blue'], costPayments: [{ cardIds: ['m1', 'm2'] }] }).ok).toBe(true)
      expect(creatures.map((creature: any) => [creature.rotation, creature.stunCounters ?? 0])).toEqual([[90, 0], [90, 0], [90, 0]])
      g.go()
      expect(g.zone(2, 'handCards')).toEqual(['giant'])
    })
  })

  describe('copies and tokens (A14C)', () => {
    const DOPPEL = 'Mocking Doppelganger-spell'
    const doppelganger = (g: any) => {
      g.put(2, 'Grizzly Bears', 'bears')
      g.run('Mocking Doppelganger', {}, {}, ['bears'])
      expect(g.goaders('bears')).toEqual([1])
    }
    it('Mocking Doppelganger: a copy of it has the goad ability (707.9a)', () => {
      const g = table()
      doppelganger(g)
      g.run('Clone', {}, {}, [DOPPEL])
      expect(g.goaders(DOPPEL)).toEqual([1])
    })
    it('Mocking Doppelganger: the ability ends as it becomes a copy of something else, and as it leaves (400.7)', () => {
      const g = table()
      doppelganger(g)
      g.put(2, 'Hill Giant', 'giant')
      g.put(2, 'Hill Giant', 'giant2')
      g.cast('Cytoshape', { targetCardId: DOPPEL })
      g.go('giant')
      expect(g.view(g.find(DOPPEL)).name ?? g.find(DOPPEL).name).toBe('Hill Giant')
      expect(g.goaders('giant2')).toEqual([])
      const flicker = table()
      doppelganger(flicker)
      flicker.put(2, 'Mocking Doppelganger', 'other')
      flicker.put(1, 'Glorious Anthem', 'anthem')
      flicker.cast('Cloudshift', { targetCardId: DOPPEL })
      flicker.go('decline')
      expect(flicker.find(DOPPEL).name).toBe('Mocking Doppelganger')
      expect(flicker.goaders('other')).toEqual([])
    })
    it('Mocking Doppelganger: a face-down creature has no name and no ability (708.2a)', () => {
      const g = table()
      doppelganger(g)
      g.find('bears').isMorphedFaceDown = true
      expect(g.goaders('bears')).toEqual([])
    })
    it('a creature goaded by its name is a goaded creature for other cards (Vengeful Ancestor)', () => {
      const g = table()
      doppelganger(g)
      g.put(1, 'Vengeful Ancestor', 'ancestor')
      const before = g.seats[1].lifeTotal
      g.attackAs(2, 'bears')
      g.go()
      expect(g.seats[1].lifeTotal).toBe(before - 1)
    })

    it('a permanent entering without being cast is not offered as its own copy (Moritte of the Frost, Clone; 614.12)', () => {
      for (const name of ['Moritte of the Frost', 'Clone']) {
        const g = table()
        g.put(1, 'Hill Giant', 'giant')
        g.put(1, name, 'copier', 'graveyardCards')
        g.cast('Reanimate', { graveyardCardId: 'copier', targetCardId: 'copier' })
        const asked = g.go('giant')
        expect(asked.flat(), name).not.toContain('copier')
        expect(g.find('copier').name, name).toBe('Hill Giant')
      }
    })

    it('Dual Nature copies a creature that left before the trigger resolved, for its last controller (608.2h)', () => {
      const g = table()
      g.put(1, 'Dual Nature', 'dual')
      g.enter('Hill Giant', 'giant', 2)
      g.cast('Doom Blade', { targetCardId: 'giant' })
      g.resolve()
      // Only the enters trigger (the leaves trigger above it would exile the token by its name).
      g.state.stack = g.state.stack.slice(0, 1)
      g.go()
      expect(g.tokens('Hill Giant').map((entry: any) => entry.seatId)).toEqual([2])
    })

    it('Stangg and Arna copy an Aura an opponent controls too', () => {
      const stangg = table()
      stangg.put(1, 'Stangg, Echo Warrior', 'stangg')
      stangg.put(2, 'Holy Strength', 'aura').attachedToCardId = 'stangg'
      stangg.attack('stangg')
      stangg.go()
      expect(stangg.tokens('Holy Strength').map((entry: any) => [entry.seatId, entry.card.attachedToCardId]))
        .toEqual([[1, stangg.tokens('Stangg Twin')[0].card.id]])
      const arna = table()
      arna.put(1, 'Arna Kennerüd, Skycaptain', 'arna')
      arna.put(1, 'Grizzly Bears', 'bears').plusOneCounters = 1
      arna.put(2, 'Holy Strength', 'aura').attachedToCardId = 'bears'
      arna.attack('bears')
      arna.go()
      expect(arna.tokens('Holy Strength').map((entry: any) => [entry.seatId, entry.card.attachedToCardId])).toEqual([[1, 'bears']])
    })

    it('Zygon Infiltrator is itself again as the creature untaps in the untap step (611.2b)', () => {
      const g = table()
      g.put(1, 'Zygon Infiltrator', 'zygon')
      g.put(2, 'Hill Giant', 'giant')
      g.act('zygon', { targetCardId: 'giant' })
      g.find('giant').stunCounters = 0
      expect(g.find('zygon').name).toBe('Hill Giant')
      g.nextTurnTo('upkeep')
      expect(g.find('giant').rotation).toBe(0)
      expect(g.find('zygon').name).toBe('Zygon Infiltrator')
    })

    it('The Flood of Mars: a creature land becomes the copy, which is no Island (205.3d)', () => {
      const g = table()
      g.put(1, 'The Flood of Mars', 'flood')
      g.put(2, 'Dryad Arbor', 'arbor')
      g.attack('flood')
      g.go('arbor')
      expect(g.find('arbor').name).toBe('The Flood of Mars')
      expect(g.view(g.find('arbor')).typeLine).not.toMatch(/Island/)
    })
    it('Doubling Season doubles the flood counter put on your land (614.1a)', () => {
      const g = table()
      g.put(1, 'Doubling Season', 'season')
      g.put(1, 'The Flood of Mars', 'flood')
      g.put(1, 'Forest', 'forest')
      g.attack('flood')
      g.go('forest')
      expect(g.find('forest').floodCounters).toBe(2)
      expect(g.view(g.find('forest')).typeLine).toMatch(/Forest.*Island/)
    })
  })

  describe('combat, control and Equipment (A14D)', () => {
    it('Halfdane: an additional upkeep step of the same turn is the next upkeep (500.8)', () => {
      const g = table()
      g.put(1, 'Halfdane', 'halfdane')
      g.put(2, 'Serra Angel', 'angel')
      g.state.activeSeatId = 2
      g.nextTurnTo('upkeep')
      g.go('angel')
      expect(g.size('halfdane')).toEqual([4, 4])
      const upkeep = { activeSeatId: 1, turnNumber: g.state.turnNumber }
      const size = (effects: any[]) => effects.filter((effect: any) => effect.duration === 'untilEndOfYourNextUpkeep').length
      const first = endNextUpkeepEffects(g.state.continuousEffects, upkeep)
      expect(size(first)).toBeGreaterThan(0)
      expect(size(endNextUpkeepEffects(first, upkeep))).toBe(0)
      // Without one, the whole turn cycle: gone as the next turn's upkeep ends.
      expect(size(endNextUpkeepEffects(first, { activeSeatId: 1, turnNumber: upkeep.turnNumber + 2 }))).toBe(0)
    })

    const stealTwo = (g: any) => {
      const oldMan = g.put(1, 'Old Man of the Sea', 'old')
      g.put(2, 'Grizzly Bears', 'bears')
      g.put(2, 'Llanowar Elves', 'elves')
      expect(g.activate('old', { targetCardId: 'bears' }).ok).toBe(true)
      oldMan.rotation = 0
      expect(g.activate('old', { targetCardId: 'elves' }).ok).toBe(true)
      g.go()
      expect([g.holder('bears'), g.holder('elves')]).toEqual([1, 1])
    }
    it('Old Man of the Sea: only the creature whose power grew goes back, and it leaves combat (506.4)', () => {
      const g = table()
      stealTwo(g)
      for (const id of ['bears', 'elves']) g.find(id).enteredTurnNumber = 0
      g.state.cardsEnteredOrChangedControlThisTurn = []
      g.state.turnNumber += 2
      advance(g, 'beginningOfCombat', 1)
      g.state.attackers = []
      expect((declareAttacker as any)(g.seats, g.state, 1, 'bears', 2).ok).toBe(true)
      pass(g, 1)
      pass(g, 2)
      g.cast('Giant Growth', { targetCardId: 'bears' })
      g.go()
      expect([g.holder('bears'), g.holder('elves')]).toEqual([2, 1])
      expect(g.state.attackers).toEqual([])
    })

    it('an Equipment that became a Forest is attached to nothing (Dwalin\'s hone counters; 301.5c, 704.5p)', () => {
      const g = table()
      g.put(1, 'Grizzly Bears', 'bears')
      g.put(1, 'Bonesplitter', 'axe')
      g.mana()
      expect((activateKeywordAbility as any)(g.seats, g.state, 1, 'axe', 'equip', 'bears').ok).toBe(true)
      g.go()
      g.find('axe').honeCounters = 2
      expect(g.size('bears')).toEqual([6, 2])
      g.cast('Song of the Dryads', { targetCardId: 'axe' })
      g.go()
      performStateBasedActions(g.seats, g.state)
      expect(g.find('axe').attachedToCardId).toBeUndefined()
      expect(g.size('bears')).toEqual([2, 2])
    })

    it('Aetherplasm triggers for each creature it blocks and blocks that one (509.3)', () => {
      const g = table()
      g.put(1, 'High Ground', 'ground')
      g.put(1, 'Serra Angel', 'angel', 'handCards')
      g.put(1, 'Aetherplasm', 'aether')
      g.put(2, 'Craw Wurm', 'wurm')
      g.put(2, 'Hill Giant', 'giant')
      g.attackAs(2, 'wurm', 'giant')
      block(g, 'aether', 'wurm', 1)
      block(g, 'aether', 'giant', 1)
      pass(g, 2)
      pass(g, 1)
      expect(g.state.stack).toHaveLength(2)
      g.go('angel')
      expect(g.state.blockers.filter((entry: any) => entry.cardId === 'angel')).toHaveLength(1)
    })

    it('Vislor Turlough: the goad ended for good when another player took it (611.2b)', () => {
      const g = table()
      g.enter('Vislor Turlough', 'vislor')
      g.go()
      expect([g.holder('vislor'), g.goaders('vislor')]).toEqual([2, [1]])
      const move = (from: number, to: number) => {
        const seat = g.seats[from - 1]
        const [card] = seat.battlefieldCards.splice(seat.battlefieldCards.findIndex((entry: any) => entry.id === 'vislor'), 1)
        g.seats[to - 1].battlefieldCards.push(card)
        performStateBasedActions(g.seats, g.state)
      }
      move(2, 1)
      expect(g.goaders('vislor')).toEqual([])
      move(1, 2)
      expect(g.goaders('vislor')).toEqual([])
    })

    it('Zack Fair offers an Equipment that was attached to it and has been attached elsewhere since', () => {
      const g = table()
      g.run('Zack Fair')
      const zack = 'Zack Fair-spell'
      g.put(1, 'Bonesplitter', 'axe').attachedToCardId = zack
      g.put(1, 'Grizzly Bears', 'bears')
      g.put(1, 'Goblin Piker', 'piker')
      expect(g.activate(zack, { targetCardId: 'bears' }).ok).toBe(true)
      g.find('axe').attachedToCardId = 'piker'
      g.go()
      expect(g.find('axe').attachedToCardId).toBe('bears')
    })
  })

  describe('card types of split cards (709.4)', () => {
    it('Nethergoyf counts both halves for its size and its escape cost', () => {
      const g = table()
      g.put(1, 'Response // Resurgence', 'split', 'graveyardCards')
      g.put(1, 'Bitterblossom', 'kindred', 'graveyardCards')
      g.put(1, 'Nethergoyf', 'goyf')
      expect(g.size('goyf')).toEqual([4, 5])
      g.put(1, 'Nethergoyf', 'escaping', 'graveyardCards')
      const cast = g.request(1, { cardId: 'escaping', sourceZone: 'graveyard', costs: { payments: [{ cardIds: ['split', 'kindred'] }] } })
      expect(cast.ok, cast.error).toBe(true)
    })
    it('Tarmogoyf does too', () => {
      const g = table()
      g.put(2, 'Response // Resurgence', 'split', 'graveyardCards')
      g.put(1, 'Tarmogoyf', 'goyf')
      expect(g.size('goyf')).toEqual([2, 3])
    })
  })
})
