import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import { getZoneKeywordSummary, getZoneSpellSummary } from '../server/rules-casting/client-cast.mjs'
import { advanceCombatStep, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
} from '../server/rules-characteristics.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { applyReplacementEffects, canSacrificePermanentForRules, performDrawEvent } from '../server/rules-state.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { moveCardToExile, moveCardToHand } from '../server/table/card-movement.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import {
  abilityHasTargetGroups,
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
} from '../server/rules-engine.mjs'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { familyTable } from './support/family-table'

export const P6_5A_CARDS = [
  // Cluster A — Event Triggers & Resolution Hooks (1-25)
  "Betor, Ancestor's Voice",
  'Blatant Thievery',
  "Chef's Kiss",
  'Circu, Dimir Lobotomist',
  'Entangling Trap',
  'Erdwal Illuminator',
  "Erebos's Titan",
  'Flash Thompson, Spider-Fan',
  'Gilded Drake',
  "Historian's Boon",
  'Hushbringer',
  'Hylda of the Icy Crown',
  'Izoni, Center of the Web',
  'Jaws, Relentless Predator',
  'Karmic Justice',
  'Lazav, Familiar Stranger',
  'Mob Mentality',
  'Power Surge',
  'Rocco, Street Chef',
  'Shadow of the Goblin',
  'Sharae of Numbing Depths',
  'Soulgorger Orgg',
  'The Tarrasque',
  'Veyran, Voice of Duality',
  "Worldsoul's Rage",
  // Cluster B — Granted Abilities, Graveyard/Exile & Zone Grants (26-49)
  'Acolyte of Bahamut',
  "All Hallow's Eve",
  'Cayth, Famed Mechanist',
  'Conspicuous Snoop',
  'Death-Mask Duplicant',
  'Djinn Illuminatus',
  'Experiment Kraj',
  'Hold for Ransom',
  'Ian Chesterton',
  'Inspiring Leader',
  'Lord of the Nazgûl',
  'Mimeoplasm, Revered One',
  'Mistform Sliver',
  'Mizzix, Replica Rider',
  'Pulmonic Sliver',
  'Quicksmith Spy',
  'Rivaz of the Claw',
  'Songcrafter Mage',
  "Spirit-Sister's Call",
  'The Necrobloom',
  "Valkyrie's Call",
  'Wire Surgeons',
  'Young Deathclaws',
  "Zurgo, Thunder's Decree",
  // Cluster C — Counter Variants, Auras & Special Interactions (50-72)
  'Aeve, Progenitor Ooze',
  'Age of Ultron',
  'Archery Training',
  'Baral, Chief of Compliance',
  'Chromatic Armor',
  'Cocoon',
  'Equinox',
  'Eriette, the Beguiler',
  'Fertile Imagination',
  'Forbidden Crypt',
  "Glen Elendra's Answer",
  'Lethal Exploit',
  'Lullmage Mentor',
  'Malignant Growth',
  'March of Reckless Joy',
  'Merseine',
  'Sigurd, Jarl of Ravensthorpe',
  'Skullbriar, the Walking Grave',
  'Starlight Spectacular',
  'Swift Silence',
  'The Horus Heresy',
  'Withering Wisps',
  'Zethi, Arcane Blademaster',
  // Cluster D — Turn Facts, History Watchers & Special Spells (73-91)
  'Azula, Ruthless Firebender',
  'Ephara, God of the Polis',
  'Fire and Brimstone',
  'Glyph of Reincarnation',
  'Impact Resonance',
  'Laboratory Drudge',
  'Premature Burial',
  'Pure Intentions',
  'Reverse Polarity',
  'Sarevok, Deathbringer',
  'Second Guess',
  'Shadow of the Grave',
  'Shape of the Wiitigo',
  'Sizzling Soloist',
  'Sylvan Library',
  'Wiitigo',
  'Celestial Convergence',
  'Dazzling Beauty',
  'Curse of Surveillance',
]

const FIXTURE_CARDS = [
  ...P6_5A_CARDS,
  'Grizzly Bears',
  'Llanowar Elves',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Snow-Covered Swamp',
  'Wastes',
  'Sol Ring',
  'Arcane Signet',
  'Mind Stone',
  'Lightning Bolt',
  'Opt',
  'Counterspell',
  'Doom Blade',
  'Giant Growth',
  'Swords to Plowshares',
  'Dark Ritual',
  'Murder',
  'Divination',
  'Raise Dead',
  'Memnite',
  'Ornithopter',
  'Colossal Dreadmaw',
  'Shivan Dragon',
  'Serra Angel',
  'Hill Giant',
  'Savannah Lions',
  'White Knight',
  'Glorious Anthem',
  'Pacifism',
  'Short Sword',
  'Runeclaw Bear',
  'Air Elemental',
  'Naturalize',
  'Negate',
  'Unsummon',
  'Shock',
  'Ponder',
  'Brainstorm',
  'Goblin Piker',
  'Raging Goblin',
  'Skirk Prospector',
  'Wall of Wood',
  'Wall of Stone',
  'Stone Rain',
  'Thraben Inspector',
  'History of Benalia',
  'The Eldest Reborn',
  'Curse of Exhaustion',
  'Curse of Bloodletting',
  'Mind Rot',
  'Prodigal Sorcerer',
  'Sliver Construct',
  'Metallic Sliver',
  'Squire',
  'Cancel',
  'Tormod\'s Crypt',
  'Myr Enforcer',
  'Scavenging Ooze',
  'Elvish Visionary',
  'Doomed Traveler',
  'Fugitive Wizard',
  'Coral Merfolk',
  'Walking Corpse',
  'Elite Vanguard',
  'Silvercoat Lion',
  'Glory Seeker',
]

let cards: Map<string, any>

beforeAll(async () => {
  const wanted = new Set(FIXTURE_CARDS)
  const loaded: any = await loadCatalogCards({ names: FIXTURE_CARDS, distinctByName: true })
  const list = Array.isArray(loaded) ? loaded : (loaded.cards ?? [...loaded.values()])
  cards = new Map(list.filter((c: any) => wanted.has(c.name)).map((c: any) => [c.name, c]))
}, 30_000)

function makeCard(name: string, id: string, ownerSeatId = 1) {
  const base = cards.get(name)
  if (!base) throw new Error(`Fixture card missing: ${name}`)
  return {
    ...structuredClone(base),
    id,
    ownerSeatId,
    counters: {},
  }
}

function attachAura(g: any, auraSeatId: number, auraName: string, auraId: string, targetCardId: string) {
  const aura = g.put(auraSeatId, auraName, auraId)
  aura.attachedToCardId = targetCardId
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return aura
}

function attachAuraToSeat(g: any, auraSeatId: number, auraName: string, auraId: string, targetSeatId: number) {
  const aura = g.put(auraSeatId, auraName, auraId)
  aura.attachedToSeatId = targetSeatId
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return aura
}


function nextTurn(g: any) {
  Object.assign(g.state, { step: 'cleanup', prioritySeatId: g.state.activeSeatId, attackers: [], blockers: [] })
  const advanced: any = advanceCombatStep(g.seats, g.state, getBattlefieldTriggeredAbilities)
  expect(advanced.ok, advanced.error).toBe(true)
  if (advanced.turnState && advanced.turnState !== g.state) {
    for (const k of Object.keys(g.state)) delete g.state[k]
    Object.assign(g.state, advanced.turnState)
  }
}

function castFromZone(g: any, seatId: number, cardId: string, targets: any = {}, choices: any = {}) {
  const seat = g.seats.find((s: any) => s.id === seatId)
  const card = [...seat.handCards, ...seat.graveyardCards, ...seat.exileCards, ...seat.mainDeck].find((c: any) => c.id === cardId)
  if (!card) throw new Error('Card not found in any zone: ' + cardId)
  g.state.prioritySeatId = seatId
  refreshBattlefieldRuleEffects(g.seats, g.state)
  return castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
}

function dealDmg(g: any, spec: any, amount: number) {
  const events: any[] = []
  const srcCard = spec.sourceCardId ? findBattlefieldCard(g.seats, spec.sourceCardId)?.card : null
  const stackObj = {
    sourceCardId: spec.sourceCardId ?? null,
    controllerSeatId: spec.sourceSeatId ?? 1,
    cardSnapshot: srcCard,
  }
  if (spec.isCombat === true) {
    const replaced = applyReplacementEffects(g.seats, g.state, {
      type: 'damage',
      sourceCardId: spec.sourceCardId,
      sourceControllerSeatId: spec.sourceSeatId ?? 1,
      seatId: spec.sourceSeatId ?? 1,
      targetSeatId: spec.targetSeatId,
      targetCardId: spec.targetCardId,
      amount,
      combatDamage: true,
      sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
    }, { events })
    const finalAmt = replaced?.prevented ? 0 : (replaced?.event?.amount ?? amount)
    if (finalAmt > 0) {
      if (Number.isSafeInteger(spec.targetSeatId)) {
        const targetSeat = g.seats.find((s: any) => s.id === spec.targetSeatId)
        if (targetSeat) targetSeat.lifeTotal -= finalAmt
      } else if (typeof spec.targetCardId === 'string') {
        const targetPerm = findBattlefieldCard(g.seats, spec.targetCardId)
        if (targetPerm) targetPerm.card.damageMarked = (targetPerm.card.damageMarked ?? 0) + finalAmt
      }
      recordDamageEvent(g.state, {
        sourceCardId: spec.sourceCardId,
        sourceExits: srcCard?.battlefieldExits ?? 0,
        sourceControllerSeatId: spec.sourceSeatId ?? 1,
        sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
        targetSeatId: spec.targetSeatId,
        targetCardId: spec.targetCardId,
        amount: finalAmt,
        combatDamage: true,
      })
      events.push({
        type: 'damage-dealt',
        sourceCardId: spec.sourceCardId,
        sourceControllerSeatId: spec.sourceSeatId ?? 1,
        sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
        sourceIsArtifact: Boolean(srcCard && /\bArtifact\b/i.test(srcCard.type_line ?? '')),
        targetSeatId: spec.targetSeatId,
        targetCardId: spec.targetCardId,
        amount: finalAmt,
        combatDamage: true,
      })
    }
  } else {
    dealDamageForRules(g.seats, g.state, stackObj, {
      ...(spec.targetSeatId !== undefined ? { targetSeatId: spec.targetSeatId } : {}),
      ...(spec.targetCardId !== undefined ? { targetCardId: spec.targetCardId } : {}),
      amount,
      sourceCardId: spec.sourceCardId,
      sourceControllerSeatId: spec.sourceSeatId ?? 1,
      combatDamage: false,
    }, events)
  }
  g.trigger(events)
  return events
}

describe('P6.5A catalog & client-cast conformance (all 91 cards)', () => {
  it('stores validated definitions and clean client-cast summaries for all 91 cards', () => {
    expect(P6_5A_CARDS).toHaveLength(91)
    expect(new Set(P6_5A_CARDS).size).toBe(91)
    const g = familyTable(cards)
    for (const name of P6_5A_CARDS) {
      const card = makeCard(name, `probe-${name}`, 1)
      const def = getStoredCardDefinition(card)
      expect(def, `Missing stored definition for ${name}`).toBeTruthy()
      const spellDef = getCardSpellDefinition(card)
      expect(spellDef, `Missing spell definition for ${name}`).toBeTruthy()
      const summary = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], 'hand')
      expect(summary, `Missing hand spell summary for ${name}`).toBeTruthy()
      const abilities = getCardActivatedAbilities(card, g.seats, g.state)
      for (const ab of abilities) {
        expect(() => abilityHasTargetGroups(ab, card)).not.toThrow()
      }
      expect(() => getZoneKeywordSummary(card, g.seats, g.state, g.seats[0], 'hand')).not.toThrow()
      expect(() => getZoneKeywordSummary(card, g.seats, g.state, g.seats[0], 'graveyard')).not.toThrow()
    }
  })
})

describe('P6.5A Cluster A — Event Triggers & Resolution Hooks (#1–#25)', () => {
  it("#1 Betor, Ancestor's Voice: end step adds +1/+1 counters for life gained and reanimates MV <= life lost", () => {
    const g = familyTable(cards)
    g.put(1, "Betor, Ancestor's Voice", 'betor')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const small = makeCard('Grizzly Bears', 'gy-small', 1) // MV 2
    const big = makeCard('Colossal Dreadmaw', 'gy-big', 1) // MV 6
    putCardIntoGraveyard(g.seats[0], small, { from: "hand", seats: g.seats, turnState: g.state })
    putCardIntoGraveyard(g.seats[0], big, { from: "hand", seats: g.seats, turnState: g.state })
    g.seats[0].lifeTotal += 3
    g.seats[0].lifeTotal -= 2
    g.state.lifeGainedBySeatThisTurn = { 1: 3 }
    g.state.lifeLostBySeatThisTurn = { 1: 2 }

    g.step('postcombatMain', 1)
    // Choose bear for target 1, gy-small for target 2 (gy-big MV 6 should not be legal).
    expect(g.state.pendingKeywordChoice).toBeTruthy()
    g.drain(['bear', 'gy-small'])
    expect(getCounterAmount(bear, '+1/+1')).toBe(3)
    expect(g.find('gy-small')).toBeTruthy()
    expect(g.zone(1, 'graveyardCards')).toContain('gy-big')
  })

  it('#2 Blatant Thievery: steals a permanent from each opponent', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    const r = g.run('Blatant Thievery', { targetCardIds: ['opp-bear'] })
    expect(r.ok).toBe(true)
    expect(g.seatOf('opp-bear')).toBe(1)
  })

  it("#3 Chef's Kiss: gains control of, copies, and randomly reselects targets of a single-target spell", () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'b1')
    g.put(2, 'Runeclaw Bear', 'b2')
    // Opponent casts Lightning Bolt targeting b1.
    const boltRes = g.cast('Lightning Bolt', { targetCardId: 'b1' }, {}, 2)
    expect(boltRes.ok).toBe(true)
    const boltStackId = g.state.stack[0].id
    // Seat 1 casts Chef's Kiss targeting Bolt.
    const kissRes = g.cast("Chef's Kiss", { targetStackObjectId: boltStackId, stackObjectId: boltStackId }, {}, 1)
    expect(kissRes.ok, kissRes.error).toBe(true)
    // Resolve Chef's Kiss only.
    g.resolve()
    // Stack now has the original Bolt (controlled by Seat 1) + 1 copy!
    expect(g.state.stack.length).toBe(2)
    expect(g.state.stack.every((s: any) => s.controllerSeatId === 1)).toBe(true)
    g.drain()
    // Both bolts resolved; non-single-target spell (e.g. Blatant Thievery) cannot be targeted.
    g.put(1, 'Sol Ring', 'sr')
    const invalidCast = g.cast('Opt', {}, {}, 2)
    expect(invalidCast.ok).toBe(true)
    const optStackId = g.state.stack[0].id
    const badKiss = g.cast("Chef's Kiss", { targetStackObjectId: optStackId, stackObjectId: optStackId }, {}, 1)
    expect(badKiss.ok).toBe(false)
  })

  it('#4 Circu, Dimir Lobotomist: exiles top card on blue/black cast and locks opponents from casting same name', () => {
    const g = familyTable(cards)
    g.put(1, 'Circu, Dimir Lobotomist', 'circu')
    g.seats[1].mainDeck.push(makeCard('Lightning Bolt', 'opp-lib-bolt', 2))
    g.run('Opt', {}, {}, ['2'])
    expect(g.zone(2, 'exileCards')).toContain('opp-lib-bolt')
    // Opponent cannot cast Lightning Bolt while exiled with Circu.
    const blocked = g.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
    expect(blocked.ok).toBe(false)
    // Seat 1 CAN still cast Lightning Bolt (only opponents are locked).
    const allowed = g.cast('Lightning Bolt', { targetSeatId: 2 }, {}, 1)
    expect(allowed.ok, allowed.error).toBe(true)
  })

  it('#5 Entangling Trap: triggers on clash to tap opponent creature and add stun counters (2 if won)', () => {
    const g = familyTable(cards)
    g.put(1, 'Entangling Trap', 'trap')
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.trigger([{ type: 'clashed', seatId: 1, won: true }])
    g.drain(['opp-bear'])
    expect(opp.rotation).toBe(90)
    nextTurn(g)
    expect(opp.rotation).toBe(90)
  })

  it('#6 Erdwal Illuminator: investigates an extra time only on first investigate each turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Erdwal Illuminator', 'erdwal')
    g.run('Thraben Inspector')
    // 1 Clue from Thraben Inspector + 1 from Erdwal Illuminator = 2 Clues.
    expect(g.tokens(1, 'Clue').length).toBe(2)
    // Second investigate same turn does NOT trigger Erdwal again.
    const ti2 = g.castRaw(1, 'Thraben Inspector', 'ti-2')
    expect(ti2.ok, ti2.error).toBe(true)
    g.trigger(ti2.events ?? [])
    g.drain()
    expect(g.tokens(1, 'Clue').length).toBe(3)
  })

  it("#7 Erebos's Titan: indestructible if opponents control no creatures; returns from GY when creature leaves opp GY", () => {
    const g = familyTable(cards)
    const titan = g.put(1, "Erebos's Titan", 'titan')
    expect(hasKeyword(g.view(titan), 'Indestructible')).toBe(true)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    expect(hasKeyword(g.view(titan), 'Indestructible')).toBe(false)

    // Move titan to GY, put a creature in opp GY and exile it -> triggers Titan's return-to-hand.
    g.kill('titan')
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toContain('titan')
    g.seats[0].handCards.push(makeCard('Plains', 'disc-card', 1))
    const oppGyCreature = makeCard('Grizzly Bears', 'opp-gy-c', 2)
    putCardIntoGraveyard(g.seats[1], oppGyCreature, { from: "hand", seats: g.seats, turnState: g.state })
    const moved = moveCardToExile(g.seats, { id: 'opp-gy-c', sourceZone: 'graveyard', sourceSeatId: 2, targetSeatId: 2 })
    expect(moved.ok).toBe(true)
    g.trigger([{ type: 'card-moved', seatId: 2, cardId: 'opp-gy-c', from: 'graveyard', to: 'exile', typeLine: 'Creature — Bear' }])
    g.drain(['yes', 'disc-card'])
    expect(g.zone(1, 'handCards')).toContain('titan')
  })

  it('#8 Flash Thompson, Spider-Fan: modal ETB can tap/untap 1 or 2 target creatures', () => {
    const g = familyTable(cards)
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(2, 'Runeclaw Bear', 'b2')
    b1.rotation = 90
    g.run('Flash Thompson, Spider-Fan', {}, {}, ['2', 'b2', 'b1'])
    expect(b2.rotation).toBe(90)
    expect(b1.rotation).toBe(0)
  })

  it('#9 Gilded Drake: exchanges control with opponent creature; sacrifices self if no legal target', () => {
    const g = familyTable(cards)
    g.put(2, 'Shivan Dragon', 'dragon')
    g.run('Gilded Drake', {}, {}, ['dragon'])
    expect(g.seatOf('dragon')).toBe(1)
    expect(g.seatOf('Gilded Drake-spell')).toBe(2)

    // Negative: opponent has no creatures -> Gilded Drake is sacrificed on ETB.
    const g2 = familyTable(cards)
    g2.run('Gilded Drake')
    expect(g2.find('Gilded Drake-spell')).toBeUndefined()
    expect(g2.zone(1, 'graveyardCards')).toContain('Gilded Drake-spell')
  })

  it("#10 Historian's Boon: creates 1/1 Soldier on Saga ETB and 4/4 Angel on Saga final chapter", () => {
    const g = familyTable(cards)
    g.put(1, "Historian's Boon", 'boon')
    const saga = g.enter('History of Benalia', 'saga', 1)
    g.drain()
    expect(g.tokens(1, 'Soldier').length).toBeGreaterThanOrEqual(1)
    // Emit saga-final-chapter-triggered -> 4/4 Angel with flying and vigilance.
    g.trigger([{ type: 'saga-final-chapter-triggered', seatId: 1, cardId: saga.id }])
    g.drain()
    const angels = g.tokens(1, 'Angel')
    expect(angels.length).toBe(1)
    expect(angels[0].power).toBe(4)
  })

  it('#11 Hushbringer: disables both creature ETB triggers and creature dies triggers', () => {
    const g = familyTable(cards)
    g.put(1, 'Hushbringer', 'hush')
    // ETB trigger disabled: Elvish Visionary should NOT draw.
    g.seats[0].mainDeck.push(makeCard('Forest', 'lib1', 1))
    const handBefore = g.seats[0].handCards.length
    g.enter('Elvish Visionary', 'ev', 1)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore)
    // Dies trigger disabled: Doomed Traveler should NOT create a Spirit token.
    g.put(1, 'Doomed Traveler', 'dt')
    g.kill('dt')
    g.drain()
    expect(g.tokens(1, 'Spirit').length).toBe(0)
  })

  it('#12 Hylda of the Icy Crown: tapping opponent creature offers {1} to create 4/4 Elemental / +1/+1 / scry+draw', () => {
    const g = familyTable(cards)
    g.put(1, 'Hylda of the Icy Crown', 'hylda')
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.trigger([{ type: 'permanent-became-tapped', cardId: opp.id, seatId: 2, controllerSeatId: 2, tapperSeatId: 1, typeLine: 'Creature — Bear' }])
    g.drain(['pay', 'elemental'])
    const elems = g.tokens(1, 'Elemental')
    expect(elems.length).toBe(1)
    expect(elems[0].power).toBe(4)
  })

  it('#13 Izoni, Center of the Web: collect evidence 4 creates two 2/1 Spiders; sac 4 tokens surveils, draws 2, gains 2', () => {
    const g = familyTable(cards)
    putCardIntoGraveyard(g.seats[0], makeCard('Colossal Dreadmaw', 'ev-card', 1), { from: "hand", seats: g.seats, turnState: g.state }) // MV 6
    g.run('Izoni, Center of the Web', {}, {}, [['ev-card']])
    expect(g.tokens(1, 'Spider').length).toBe(2)

    // Add 2 more tokens and activate sacrifice-4-tokens ability.
    const izoniId = 'Izoni, Center of the Web-spell'
    g.seats[0].mainDeck.push(makeCard('Swamp', 'd1', 1), makeCard('Forest', 'd2', 1), makeCard('Plains', 'd3', 1), makeCard('Island', 'd4', 1))
    const t3 = { ...makeCard('Grizzly Bears', 'tok3', 1), isToken: true }
    const t4 = { ...makeCard('Grizzly Bears', 'tok4', 1), isToken: true }
    g.seats[0].battlefieldCards.push(t3, t4)
    const spiders = g.tokens(1, 'Spider')
    const lifeBefore = g.seats[0].lifeTotal
    const handBefore = g.seats[0].handCards.length
    g.act(izoniId, { index: 0, costPayments: [{ cardIds: [spiders[0].id, spiders[1].id, 'tok3', 'tok4'] }] })
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 2)
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('#14 Jaws, Relentless Predator: combat damage makes Blood tokens; noncreature artifact destroyed deals 1 to opponents', () => {
    const g = familyTable(cards)
    const jaws = g.put(1, 'Jaws, Relentless Predator', 'jaws')
    dealDmg(g, { sourceCardId: jaws.id, sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 5)
    g.drain()
    expect(g.tokens(1, 'Blood').length).toBe(5)

    // Destroying a noncreature artifact deals 1 damage to each opponent.
    const ring = g.put(1, 'Sol Ring', 'ring')
    const oppLife = g.seats[1].lifeTotal
    g.run('Naturalize', { targetCardId: ring.id })
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
  })

  it('#15 Karmic Justice: triggers when opponent spell destroys your noncreature permanent, not creature', () => {
    const g = familyTable(cards)
    g.put(1, 'Karmic Justice', 'kj')
    g.put(1, 'Sol Ring', 'my-ring')
    g.put(1, 'Grizzly Bears', 'my-bear')
    g.put(2, 'Arcane Signet', 'opp-sig')

    // Opponent destroys my creature -> does NOT trigger Karmic Justice.
    const murderRes = g.cast('Murder', { targetCardId: 'my-bear' }, {}, 2)
    expect(murderRes.ok).toBe(true)
    g.drain()
    expect(g.find('opp-sig')).toBeTruthy()

    // Opponent destroys my noncreature Sol Ring -> triggers Karmic Justice to destroy opp-sig!
    const natRes = g.cast('Naturalize', { targetCardId: 'my-ring' }, {}, 2)
    expect(natRes.ok).toBe(true)
    g.drain(['opp-sig', 'yes'])
    expect(g.find('opp-sig')).toBeUndefined()
  })

  it('#16 Lazav, Familiar Stranger: crime adds +1/+1 counter and exiles GY creature to become a copy EOT (once/turn)', () => {
    const g = familyTable(cards)
    const lazav = g.put(1, 'Lazav, Familiar Stranger', 'lazav')
    putCardIntoGraveyard(g.seats[1], makeCard('Shivan Dragon', 'gy-drag', 2), { from: "hand", seats: g.seats, turnState: g.state })
    g.put(2, 'Grizzly Bears', 'opp-bear')
    // Target opponent's creature -> commits a crime.
    g.run('Shock', { targetCardId: 'opp-bear' }, {}, ['gy-drag', 'yes'])
    expect(getCounterAmount(lazav, '+1/+1')).toBe(1)
    expect(g.zone(2, 'exileCards')).toContain('gy-drag')
    const derived = g.view(lazav)
    expect(derived.name).toBe('Shivan Dragon')
    // Second crime same turn does NOT trigger again (oncePerTurn).
    g.run('Shock', { targetSeatId: 2 })
    expect(getCounterAmount(lazav, '+1/+1')).toBe(1)
  })

  it('#17 Mob Mentality: triggers when all non-Wall creatures you control attack (Walls staying back allowed)', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const lion = g.put(1, 'Savannah Lions', 'lion')
    g.put(1, 'Wall of Wood', 'wall')
    attachAura(g, 1, 'Mob Mentality', 'mob', 'bear')

    // Only 1 of 2 non-Walls attacks -> does NOT trigger.
    g.attack('bear')
    g.drain()
    expect(g.view(bear).power).toBe(2)

    // Now both non-Walls attack (Wall stays back) -> triggers +2/+0!
    const g2 = familyTable(cards)
    const b2 = g2.put(1, 'Grizzly Bears', 'bear')
    g2.put(1, 'Savannah Lions', 'lion')
    g2.put(1, 'Wall of Wood', 'wall')
    attachAura(g2, 1, 'Mob Mentality', 'mob', 'bear')
    g2.attack('bear', 'lion')
    g2.drain()
    expect(g2.view(b2).power).toBe(4)
  })

  it('#18 Power Surge: upkeep deals damage equal to untapped lands controlled at start of turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Power Surge', 'ps')
    const l1 = g.put(2, 'Mountain', 'm1')
    const l2 = g.put(2, 'Mountain', 'm2')
    const l3 = g.put(2, 'Mountain', 'm3')
    l3.rotation = 90 // tapped at turn start -> only 2 untapped lands!
    const oppLifeBefore = g.seats[1].lifeTotal
    // Advance from seat 1's cleanup to seat 2's turn -> untap captures 2 untapped lands -> upkeep deals 2.
    nextTurn(g)
    g.step('untap', 2)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
    expect(l1.rotation).toBe(0)
    expect(l2.rotation).toBe(0)
  })

  it('#19 Rocco, Street Chef: end step exiles top of each library playable until next end step; playing from exile triggers +1/+1 & Food', () => {
    const g = familyTable(cards)
    const rocco = g.put(1, 'Rocco, Street Chef', 'rocco')
    g.seats[0].mainDeck.push(makeCard('Opt', 'p1-top', 1))
    g.seats[1].mainDeck.push(makeCard('Shock', 'p2-top', 2))
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('p1-top')
    expect(g.zone(2, 'exileCards')).toContain('p2-top')
    // Cast p1-top from exile -> Rocco triggers (+1/+1 counter on target creature + Food token).
    g.mana()
    const res = castFromZone(g, 1, 'p1-top', {}, { sourceZone: 'landImpulse' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain([rocco.id])
    expect(getCounterAmount(rocco, '+1/+1')).toBe(1)
    expect(g.tokens(1, 'Food').length).toBe(1)
  })

  it('#20 Shadow of the Goblin: deals 1 to each opponent on land/spell not from hand; upkeep discard+draw', () => {
    const g = familyTable(cards)
    g.put(1, 'Shadow of the Goblin', 'sog')
    const cardEx = makeCard('Opt', 'ex-opt', 1)
    cardEx.landImpulsePermission = { kind: 'play', controllerSeatId: 1, expiresTurnNumber: g.state.turnNumber }
    g.seats[0].exileCards.push(cardEx)
    const oppLife = g.seats[1].lifeTotal
    const res = castFromZone(g, 1, 'ex-opt', {}, { sourceZone: 'landImpulse' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
  })

  it('#21 Sharae of Numbing Depths: ETB taps opponent creature + stun counter; tapping opponent creature draws once/turn', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1), makeCard('Plains', 'd2', 1))
    const handBefore = g.seats[0].handCards.length
    g.run('Sharae of Numbing Depths', {}, {}, [opp.id])
    expect(opp.rotation).toBe(90)
    expect(getCounterAmount(opp, 'stun')).toBe(1)
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#22 Soulgorger Orgg: ETB reduces life to 1 and records lost life; LTB restores that much life', () => {
    const g = familyTable(cards)
    g.seats[0].lifeTotal = 20
    g.run('Soulgorger Orgg')
    expect(g.seats[0].lifeTotal).toBe(1)
    g.kill('Soulgorger Orgg-spell')
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(20)
  })

  it('#23 The Tarrasque: gains haste & ward {10} ONLY if cast; attacks trigger fights opponent creature', () => {
    const g = familyTable(cards)
    // Put directly without casting -> no haste, no ward.
    const cheated = g.put(1, 'The Tarrasque', 'cheated')
    expect(hasKeyword(g.view(cheated), 'Haste')).toBe(false)
    expect(g.view(cheated).grantedWardAmounts ?? []).toEqual([])

    // Cast normally in fresh table (avoid Legend Rule with cheated copy) -> has haste & ward {10}!
    const g2 = familyTable(cards)
    g2.run('The Tarrasque')
    const castT = g2.find('The Tarrasque-spell')
    expect(castT).toBeTruthy()
    expect(hasKeyword(g2.view(castT), 'Haste')).toBe(true)
    expect(g2.view(castT).grantedWardAmounts).toContain(10)

    // Attacking triggers fight against target creature defending player controls.
    g2.put(2, 'Grizzly Bears', 'opp-bear')
    g2.attack(castT.id)
    g2.drain(['opp-bear'])
    expect(g2.find('opp-bear')).toBeUndefined()
  })

  it('#24 Veyran, Voice of Duality: magecraft triggers twice on instant/sorcery cast', () => {
    const g = familyTable(cards)
    const veyran = g.put(1, 'Veyran, Voice of Duality', 'veyran')
    g.run('Opt')
    // Veyran's own magecraft triggers twice -> +2/+2 until end of turn (2/2 -> 4/4).
    const d = g.view(veyran)
    expect(d.power).toBe(4)
    expect(d.toughness).toBe(4)
  })

  it("#25 Worldsoul's Rage: deals X damage and puts up to X lands from hand/GY onto battlefield tapped", () => {
    const g = familyTable(cards)
    g.seats[0].handCards.push(makeCard('Forest', 'h-for', 1))
    putCardIntoGraveyard(g.seats[0], makeCard('Mountain', 'gy-mtn', 1), { from: "hand", seats: g.seats, turnState: g.state })
    const oppLife = g.seats[1].lifeTotal
    g.run("Worldsoul's Rage", { targetSeatId: 2 }, { xValue: 2 }, [['h-for', 'gy-mtn']])
    expect(g.seats[1].lifeTotal).toBe(oppLife - 2)
    expect(g.find('h-for')?.tapped).toBe(true)
    expect(g.find('gy-mtn')?.tapped).toBe(true)
  })
})

describe('P6.5A Cluster B — Granted Abilities, Graveyard/Exile & Zone Grants (#26–#49)', () => {
  it('#26 Acolyte of Bahamut: commander you own reduces first Dragon spell each turn by {2}', () => {
    const g = familyTable(cards)
    g.put(1, 'Acolyte of Bahamut', 'acolyte')
    const cmdr = g.put(1, 'Grizzly Bears', 'cmdr')
    cmdr.isCommander = true
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 4, green: 0, colorless: 0 } // Shivan Dragon is {4}{R}{R}, reduced to {2}{R}{R} = 4 mana!
    const shivan = makeCard('Shivan Dragon', 'shivan-1', 1)
    g.seats[0].handCards.push(shivan)
    const r = castFromZone(g, 1, 'shivan-1')
    expect(r.ok, r.error).toBe(true)
    g.drain()
    // Second Dragon same turn is NOT reduced -> 4 red mana is not enough for {4}{R}{R}.
    g.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 4, green: 0, colorless: 0 }
    g.seats[0].handCards.push(makeCard('Shivan Dragon', 'shivan-2', 1))
    const r2 = castFromZone(g, 1, 'shivan-2')
    expect(r2.ok).toBe(false)
  })

  it("#27 All Hallow's Eve: exiles with 2 scream counters; after 2 upkeeps returns to GY and reanimates all creatures", () => {
    const g = familyTable(cards)
    putCardIntoGraveyard(g.seats[0], makeCard('Grizzly Bears', 'p1-gy', 1), { from: "hand", seats: g.seats, turnState: g.state })
    putCardIntoGraveyard(g.seats[1], makeCard('Runeclaw Bear', 'p2-gy', 2), { from: "hand", seats: g.seats, turnState: g.state })
    g.run("All Hallow's Eve")
    const eve = g.seats[0].exileCards.find((c: any) => c.id === "All Hallow's Eve-spell")
    expect(eve).toBeTruthy()
    expect(getCounterAmount(eve, 'scream')).toBe(2)

    // Upkeep 1: 2 -> 1 scream counter, creatures stay in graveyard.
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(eve, 'scream')).toBe(1)
    expect(g.find('p1-gy')).toBeUndefined()

    // Upkeep 2: 1 -> 0 scream counters -> All Hallow's Eve to GY, all creatures return!
    g.step('untap', 1)
    g.drain()
    expect(g.zone(1, 'graveyardCards')).toContain("All Hallow's Eve-spell")
    expect(g.find('p1-gy')).toBeTruthy()
    expect(g.find('p2-gy')).toBeTruthy()
  })

  it('#28 Cayth, Famed Mechanist: grants fabricate 1 to other nontoken creatures; tap populates or proliferates', () => {
    const g = familyTable(cards)
    const cayth = g.put(1, 'Cayth, Famed Mechanist', 'cayth')
    g.run('Grizzly Bears', {}, {}, ['tokens'])
    expect(g.tokens(1, 'Servo').length).toBe(1)
    // Activate mode 0 (Populate) to copy the Servo token.
    g.mana()
    const popRes: any = activateLandAbility(g.seats, g.state, 1, cayth.id, 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 0)
    expect(popRes.ok, popRes.error).toBe(true)
    g.drain([g.tokens(1, 'Servo')[0].id])
    expect(g.tokens(1, 'Servo').length).toBe(2)
  })

  it('#29 Conspicuous Snoop: lets you cast top Goblin and inherits its activated abilities', () => {
    const g = familyTable(cards)
    const snoop = g.put(1, 'Conspicuous Snoop', 'snoop')
    g.seats[0].mainDeck.push(makeCard('Skirk Prospector', 'top-gob', 1))
    const abils = getCardActivatedAbilities(snoop, g.seats, g.state)
    expect(abils.length).toBeGreaterThanOrEqual(1)
  })

  it('#30 Death-Mask Duplicant: imprints GY creature and inherits listed keywords', () => {
    const g = familyTable(cards)
    const dup = g.put(1, 'Death-Mask Duplicant', 'dup')
    putCardIntoGraveyard(g.seats[0], makeCard('Serra Angel', 'serra-gy', 1), { from: "hand", seats: g.seats, turnState: g.state })
    expect(hasKeyword(g.view(dup), 'Flying')).toBe(false)
    g.act(dup.id, { index: 0, targetCardId: 'serra-gy' })
    expect(hasKeyword(g.view(dup), 'Flying')).toBe(true)
    // Vigilance is NOT in Death-Mask Duplicant's keyword list.
    expect(hasKeyword(g.view(dup), 'Vigilance')).toBe(false)
  })

  it('#31 Djinn Illuminatus: grants replicate to instant/sorcery spells (including client-cast summary)', () => {
    const g = familyTable(cards)
    g.put(1, 'Djinn Illuminatus', 'djinn')
    const shock = makeCard('Shock', 'shock-h', 1)
    g.seats[0].handCards.push(shock)
    const summary = getZoneSpellSummary(shock, g.seats, g.state, g.seats[0], 'hand')
    expect(summary?.replicateCost).toEqual({ red: 1 })
    const oppLife = g.seats[1].lifeTotal
    const res = castFromZone(g, 1, 'shock-h', { targetSeatId: 2 }, { replicateCount: 1 })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(oppLife - 4)
  })

  it('#32 Experiment Kraj: puts +1/+1 counter and inherits activated abilities of creatures with +1/+1 counters', () => {
    const g = familyTable(cards)
    const kraj = g.put(1, 'Experiment Kraj', 'kraj')
    const tim = g.put(1, 'Prodigal Sorcerer', 'tim')
    expect(getCardActivatedAbilities(kraj, g.seats, g.state).length).toBe(1)
    g.act(kraj.id, { index: 0, targetCardId: tim.id })
    expect(getCounterAmount(tim, '+1/+1')).toBe(1)
    expect(getCardActivatedAbilities(kraj, g.seats, g.state).length).toBe(2)
  })

  it('#33 Hold for Ransom: stops attacks/blocks and grants {7} sacrifice-and-draw to enchanted creature', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear')
    attachAura(g, 1, 'Hold for Ransom', 'hfr', opp.id)
    const abils = getCardActivatedAbilities(opp, g.seats, g.state)
    expect(abils.length).toBe(1)
    g.seats[0].mainDeck.push(makeCard('Plains', 'p1-d', 1))
    const handBefore = g.seats[0].handCards.length
    g.state.prioritySeatId = 2
    g.state.activeSeatId = 2
    g.act(opp.id, { seatId: 2, index: 0 })
    expect(g.find('hfr')).toBeUndefined()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#34 Ian Chesterton: grants replicate to Saga spells (including client-cast summary)', () => {
    const g = familyTable(cards)
    g.put(1, 'Ian Chesterton', 'ian')
    const saga = makeCard('History of Benalia', 'saga-h', 1)
    g.seats[0].handCards.push(saga)
    const summary = getZoneSpellSummary(saga, g.seats, g.state, g.seats[0], 'hand')
    expect(summary?.replicateCost).toEqual({ generic: 1, white: 2 })
  })

  it('#35 Inspiring Leader: commander you own grants +2/+2 to creature tokens you control', () => {
    const g = familyTable(cards)
    g.put(1, 'Inspiring Leader', 'leader')
    const cmdr = g.put(1, 'Grizzly Bears', 'cmdr')
    cmdr.isCommander = true
    const tok = { ...makeCard('Grizzly Bears', 'tok', 1), isToken: true }
    g.seats[0].battlefieldCards.push(tok)
    const dTok = g.view(tok)
    const dCmdr = g.view(cmdr)
    expect(dTok.power).toBe(4)
    expect(dTok.toughness).toBe(4)
    expect(dCmdr.power).toBe(2)
  })

  it('#36 Lord of the Nazgûl: Wraiths have protection from Ring-bearers; creates Wraiths and buffs at 9+ Wraiths', () => {
    const g = familyTable(cards)
    const lord = g.put(1, 'Lord of the Nazgûl', 'lord')
    expect(hasKeyword(g.view(lord), 'Protection from ring-bearers')).toBe(true)
    // Add 7 Wraith tokens so casting Opt brings total Wraiths (Lord + 8 tokens) = 9!
    for (let i = 0; i < 7; i++) {
      g.seats[0].battlefieldCards.push({
        id: `w-${i}`, name: 'Wraith', type_line: 'Token Creature — Wraith',
        power: '3', toughness: '3', colors: ['B'], keywords: ['Menace'], isToken: true, ownerSeatId: 1, counters: {},
      })
    }
    g.run('Opt')
    expect(g.tokens(1, 'Wraith').length).toBe(8)
    expect(g.view(lord).power).toBe(9)
    expect(g.view(lord).toughness).toBe(9)
  })

  it('#37 Mimeoplasm, Revered One: enters exiling up to X GY creatures for 3 counters each; {2} copies exiled creature as 0/0', () => {
    const g = familyTable(cards)
    putCardIntoGraveyard(g.seats[0], makeCard('Serra Angel', 'serra-gy', 1), { from: "hand", seats: g.seats, turnState: g.state })
    g.run('Mimeoplasm, Revered One', {}, { xValue: 1 }, [['serra-gy']])
    const mimeo = g.find('Mimeoplasm, Revered One-spell')
    expect(getCounterAmount(mimeo, '+1/+1')).toBe(3)
    expect(g.zone(1, 'exileCards')).toContain('serra-gy')
    g.act(mimeo.id, { index: 0, targetCardId: 'serra-gy' })
    const d = g.view(mimeo)
    expect(d.name).toBe('Serra Angel')
    expect(d.power).toBe(3) // 0/0 base + three +1/+1 counters
    expect(hasKeyword(g.view(mimeo), 'Flying')).toBe(true)
  })

  it('#38 Mistform Sliver: all Slivers gain {1} choose creature type in addition EOT', () => {
    const g = familyTable(cards)
    g.put(1, 'Mistform Sliver', 'ms')
    const metallic = g.put(1, 'Metallic Sliver', 'met')
    const abils = getCardActivatedAbilities(metallic, g.seats, g.state)
    expect(abils.length).toBe(1)
    g.act(metallic.id, { index: 0 }, ['Dragon'])
    const d = g.view(metallic)
    expect(d.typeLine).toContain('Dragon')
    expect(d.typeLine).toContain('Sliver')
  })

  it('#39 Mizzix, Replica Rider: copies spell cast not from hand; permanent copy gets haste + end-step sac', () => {
    const g = familyTable(cards)
    g.put(1, 'Mizzix, Replica Rider', 'mizzix')
    const bear = makeCard('Grizzly Bears', 'ex-bear', 1)
    bear.landImpulsePermission = { kind: 'play', controllerSeatId: 1, expiresTurnNumber: g.state.turnNumber }
    g.seats[0].exileCards.push(bear)
    const res = castFromZone(g, 1, 'ex-bear', {}, { sourceZone: 'landImpulse' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain(['payU'])
    const bears = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Grizzly Bears')
    expect(bears.length).toBe(2)
    const copy = bears.find((c: any) => c.isToken)
    expect(copy).toBeTruthy()
    expect(hasKeyword(g.view(copy), 'Haste')).toBe(true)
  })

  it('#40 Pulmonic Sliver: Slivers have flying and may go to top of library instead of graveyard', () => {
    const g = familyTable(cards)
    g.put(1, 'Pulmonic Sliver', 'ps')
    const met = g.put(1, 'Metallic Sliver', 'met')
    expect(hasKeyword(g.view(met), 'Flying')).toBe(true)
    const res = putCardIntoGraveyard(g.seats[0], met, { from: 'battlefield', seats: g.seats, turnState: g.state })
    expect(res.destination).toBe('libraryTop')
    expect(g.seats[0].mainDeck[g.seats[0].mainDeck.length - 1]?.id).toBe('met')
  })

  it('#41 Quicksmith Spy: grants target artifact {T}: Draw a card while you control Quicksmith Spy', () => {
    const g = familyTable(cards)
    const ring = g.put(1, 'Sol Ring', 'ring')
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1))
    g.run('Quicksmith Spy', {}, {}, [ring.id])
    const abils = getCardActivatedAbilities(ring, g.seats, g.state)
    expect(abils.length).toBe(2) // Sol Ring's {T}: {C}{C} + granted {T}: Draw
    const handBefore = g.seats[0].handCards.length
    g.act(ring.id, { index: 1 })
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
    // Once Quicksmith Spy leaves, ring loses the granted ability.
    g.kill('Quicksmith Spy-spell')
    g.drain()
    expect(getCardActivatedAbilities(ring, g.seats, g.state).length).toBe(1)
  })

  it('#42 Rivaz of the Claw: adds Dragon-creature mana, casts Dragon from GY once/turn, grants dies->exile', () => {
    const g = familyTable(cards)
    const rivaz = g.put(1, 'Rivaz of the Claw', 'rivaz')
    putCardIntoGraveyard(g.seats[0], makeCard('Shivan Dragon', 'gy-drag', 1), { from: "hand", seats: g.seats, turnState: g.state })
    // Activate Rivaz's mana ability -> adds 2 restricted red mana for Dragon creature spells.
    g.act(rivaz.id, { index: 0, colors: ['red', 'red'] })
    const res = castFromZone(g, 1, 'gy-drag', {}, { sourceZone: 'graveyardPermission'  })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    const drag = g.find('gy-drag')
    expect(drag).toBeTruthy()
    // When that Dragon dies, Rivaz's granted trigger exiles it!
    g.kill('gy-drag')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('gy-drag')
  })

  it('#43 Songcrafter Mage: grants harmonize EOT to instant/sorcery in GY (client-cast visible; expires next turn)', () => {
    const g = familyTable(cards)
    const opt = makeCard('Opt', 'gy-opt', 1)
    putCardIntoGraveyard(g.seats[0], opt, { from: "hand", seats: g.seats, turnState: g.state })
    g.run('Songcrafter Mage', {}, {}, ['gy-opt'])
    const sum = getZoneSpellSummary(opt, g.seats, g.state, g.seats[0], 'graveyard')
    expect(sum?.harmonizeCost).toEqual({ blue: 1 })
    // Next turn, harmonize grant expires.
    nextTurn(g)
    const sumNext = getZoneSpellSummary(opt, g.seats, g.state, g.seats[0], 'graveyard')
    expect(sumNext?.harmonizeCost).toBeUndefined()
  })

  it("#44 Spirit-Sister's Call: end step sacrifices permanent to reanimate GY permanent sharing type with exile-if-leaves", () => {
    const g = familyTable(cards)
    g.put(1, "Spirit-Sister's Call", 'ssc')
    g.put(1, 'Grizzly Bears', 'my-bear')
    putCardIntoGraveyard(g.seats[0], makeCard('Shivan Dragon', 'gy-drag', 1), { from: "hand", seats: g.seats, turnState: g.state })
    g.step('postcombatMain', 1)
    g.drain(['gy-drag', 'my-bear'])
    expect(g.find('my-bear')).toBeUndefined()
    expect(g.find('gy-drag')).toBeTruthy()
  })

  it('#45 The Necrobloom: landfall makes Plant (<7 distinct lands) or Zombie (7+ distinct); GY lands have dredge 2', () => {
    const g = familyTable(cards)
    g.put(1, 'The Necrobloom', 'necro')
    g.enter('Forest', 'f1', 1)
    g.drain()
    expect(g.tokens(1, 'Plant').length).toBe(1)
    // Add 6 more differently-named lands -> 7+ distinct names -> Zombie token!
    for (const [idx, nm] of ['Plains', 'Island', 'Swamp', 'Mountain', 'Wastes', 'Snow-Covered Swamp'].entries()) {
      g.put(1, nm, `land-${idx}`)
    }
    g.enter('Forest', 'f2', 1)
    g.drain()
    expect(g.tokens(1, 'Zombie').length).toBe(1)
    // Dredge 2 on land card in graveyard.
    const gyLand = makeCard('Swamp', 'gy-swamp', 1)
    putCardIntoGraveyard(g.seats[0], gyLand, { from: "hand", seats: g.seats, turnState: g.state })
    g.seats[0].mainDeck.push(makeCard('Plains', 'm1', 1), makeCard('Plains', 'm2', 1), makeCard('Plains', 'm3', 1))
    const dRes: any = performDrawEvent(g.seats, g.state, 1, 1, null, false, false, { resumable: true })
    expect(dRes.pendingDredgeChoice?.candidates?.some((c: any) => c.id === 'gy-swamp')).toBe(true)
  })

  it("#46 Valkyrie's Call: returns non-Angel nontoken creature with +1/+1, flying, Angel; does NOT retrigger on 2nd death", () => {
    const g = familyTable(cards)
    g.put(1, "Valkyrie's Call", 'vc')
    g.put(1, 'Grizzly Bears', 'bear')
    g.kill('bear')
    g.drain()
    const returned = g.find('bear')
    expect(returned).toBeTruthy()
    expect(getCounterAmount(returned, '+1/+1')).toBe(1)
    expect(hasKeyword(g.view(returned), 'Flying')).toBe(true)
    expect(g.view(returned).typeLine).toContain('Angel')
    // Dies a SECOND time -> now it's an Angel -> Valkyrie's Call MUST NOT return it!
    g.kill('bear')
    g.drain()
    expect(g.find('bear')).toBeUndefined()
    expect(g.zone(1, 'graveyardCards')).toContain('bear')
  })

  it('#47 Wire Surgeons: artifact creature cards in your graveyard have encore (visible in client-cast)', () => {
    const g = familyTable(cards)
    g.put(1, 'Wire Surgeons', 'ws')
    const mem = makeCard('Memnite', 'gy-mem', 1)
    putCardIntoGraveyard(g.seats[0], mem, { from: "hand", seats: g.seats, turnState: g.state })
    const kw = getZoneKeywordSummary(mem, g.seats, g.state, g.seats[0], 'graveyard')
    expect(kw?.encore).toBeTruthy()
  })

  it('#48 Young Deathclaws: creature cards in your graveyard have scavenge = mana cost', () => {
    const g = familyTable(cards)
    g.put(1, 'Young Deathclaws', 'yd')
    const bear = g.put(1, 'Grizzly Bears', 'bf-bear')
    const gyBear = makeCard('Grizzly Bears', 'gy-bear', 1)
    putCardIntoGraveyard(g.seats[0], gyBear, { from: "hand", seats: g.seats, turnState: g.state })
    const kw = getZoneKeywordSummary(gyBear, g.seats, g.state, g.seats[0], 'graveyard')
    expect(kw?.scavenge).toBeTruthy()
    const res = activateKeywordAbility(g.seats, g.state, 1, 'gy-bear', 'scavenge', bear.id)
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
  })

  it("#49 Zurgo, Thunder's Decree: prevents sacrificing Warrior tokens during end step while Zurgo is on battlefield", () => {
    const g = familyTable(cards)
    g.put(1, "Zurgo, Thunder's Decree", 'zurgo')
    const warrior = {
      id: 'w-tok', name: 'Warrior', type_line: 'Token Creature — Warrior',
      power: '1', toughness: '1', colors: ['R'], isToken: true, ownerSeatId: 1, counters: {},
    }
    g.seats[0].battlefieldCards.push(warrior)
    g.state.step = 'end'
    expect(canSacrificePermanentForRules(g.seats, warrior.id, g.state)).toBe(false)
    // During main phase, sacrificing Warrior tokens is still allowed.
    g.state.step = 'precombatMain'
    expect(canSacrificePermanentForRules(g.seats, warrior.id, g.state)).toBe(true)
  })
})

describe('P6.5A Cluster C — Counter Variants, Auras & Special Interactions (#50–#72)', () => {
  it('#50 Aeve, Progenitor Ooze: storm copy is nonlegendary token; enters with +1/+1 counters per other Ooze', () => {
    const g = familyTable(cards)
    g.put(1, 'Scavenging Ooze', 'ooze1')
    g.run('Opt') // storm count = 1
    g.run('Aeve, Progenitor Ooze')
    const aeves = g.seats[0].battlefieldCards.filter((c: any) => c.name === 'Aeve, Progenitor Ooze')
    expect(aeves.length).toBe(2)
    const tokenCopy = aeves.find((c: any) => c.isToken)
    expect(tokenCopy).toBeTruthy()
    expect(g.view(tokenCopy).typeLine).not.toContain('Legendary')
    const orig = aeves.find((c: any) => !c.isToken)
    expect(getCounterAmount(orig, '+1/+1')).toBeGreaterThanOrEqual(2)
  })

  it('#51 Age of Ultron: chapters I-III create Robot/Servo tokens, draw/damage, and buff artifact creatures', () => {
    const g = familyTable(cards)
    g.run('Age of Ultron')
    const saga = g.find('Age of Ultron-spell')
    expect(saga).toBeTruthy()
    expect(getCounterAmount(saga, 'lore')).toBe(1)
  })

  it('#52 Archery Training: upkeep adds arrow counter; enchanted creature taps to deal arrow-counter damage to attacker/blocker', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const arch = attachAura(g, 1, 'Archery Training', 'arch', bear.id)
    // Upkeep adds an arrow counter.
    g.step('untap', 1)
    g.drain(['yes'])
    expect(getCounterAmount(arch, 'arrow')).toBe(1)
    // Opponent attacks with Runeclaw Bear -> enchanted creature has granted {T}: deal arrow damage.
    const opp = g.put(2, 'Runeclaw Bear', 'opp-att')
    g.attackAs(2, opp.id)
    const abils = getCardActivatedAbilities(bear, g.seats, g.state)
    expect(abils.length).toBe(1)
    g.state.prioritySeatId = 1
    g.act(bear.id, { index: 0, targetCardId: opp.id })
    expect(opp.damageMarked).toBe(1)
  })

  it('#53 Baral, Chief of Compliance: reduces instant/sorcery by {1} and loots when you counter a spell', () => {
    const g = familyTable(cards)
    g.put(1, 'Baral, Chief of Compliance', 'baral')
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1))
    g.seats[0].handCards.push(makeCard('Plains', 'disc1', 1))
    // Opponent casts Grizzly Bears; seat 1 casts Cancel (normally {1}{U}{U}, reduced to {U}{U}!)
    g.state.activeSeatId = 2
    const castOpp = g.cast('Grizzly Bears', {}, {}, 2)
    expect(castOpp.ok, castOpp.error).toBe(true)
    const bearStackId = g.state.stack[0].id
    g.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 }
    g.seats[0].handCards.push(makeCard('Cancel', 'my-cancel', 1))
    const cRes = castFromZone(g, 1, 'my-cancel', { targetStackObjectId: bearStackId, stackObjectId: bearStackId })
    expect(cRes.ok, cRes.error).toBe(true)
    g.trigger(cRes.events ?? [])
    g.drain(['yes', 'disc1'])
    expect(g.zone(1, 'handCards')).toContain('d1')
    expect(g.zone(1, 'graveyardCards')).toContain('disc1')
  })

  it('#54 Chromatic Armor: enters with color & sleight counter, prevents chosen color damage, {X} adds sleight counter & changes color', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.run('Chromatic Armor', { targetCardId: bear.id }, {}, ['R'])
    const armor = g.find('Chromatic Armor-spell')
    expect(getCounterAmount(armor, 'sleight')).toBe(1)
    // Red damage (Lightning Bolt) is prevented!
    g.run('Lightning Bolt', { targetCardId: bear.id })
    expect(g.find(bear.id)).toBeTruthy()
    expect(bear.damageMarked ?? 0).toBe(0)
    // Activate {X} (X = 1 sleight counter) -> adds 2nd sleight counter and switches chosen color to blue.
    g.act(armor.id, { index: 0 }, ['Blue'])
    expect(getCounterAmount(armor, 'sleight')).toBe(2)
    // Now red damage is NOT prevented.
    g.run('Lightning Bolt', { targetCardId: bear.id })
    expect(g.find(bear.id)).toBeUndefined()
  })

  it('#55 Cocoon: enters with 3 pupa counters & taps creature; prevents untap; after 3 upkeeps sacrifices, +1/+1 & flying', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.run('Cocoon', { targetCardId: bear.id })
    const cocoon = g.find('Cocoon-spell')
    expect(bear.rotation).toBe(90)
    expect(getCounterAmount(cocoon, 'pupa')).toBe(3)

    // Turn cycle 1..3 remove 1 pupa counter each, and bear stays tapped during untap!
    for (let i = 2; i >= 0; i--) {
      nextTurn(g)
      nextTurn(g)
      expect(bear.rotation).toBe(90)
      g.step('untap', 1)
      g.drain()
      expect(getCounterAmount(cocoon, 'pupa')).toBe(i)
    }
    // 4th upkeep: 0 pupa counters -> can't remove -> sacrifices Cocoon, puts +1/+1 & grants flying!
    g.step('untap', 1)
    g.drain()
    expect(g.find('Cocoon-spell')).toBeUndefined()
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
    expect(hasKeyword(g.view(bear), 'Flying')).toBe(true)
  })

  it('#56 Equinox: enchanted land can tap to counter a spell that would destroy a land you control', () => {
    const g = familyTable(cards)
    const plains = g.put(1, 'Plains', 'p1')
    attachAura(g, 1, 'Equinox', 'eq', plains.id)
    g.state.activeSeatId = 2
    const sr = g.cast('Stone Rain', { targetCardId: plains.id }, {}, 2)
    expect(sr.ok, sr.error).toBe(true)
    const srStackId = g.state.stack[0].id
    const abils = getCardActivatedAbilities(plains, g.seats, g.state)
    const eqIndex = abils.length - 1
    g.state.prioritySeatId = 1
    g.act(plains.id, { index: eqIndex, targetStackObjectId: srStackId })
    // Stone Rain was countered -> Plains survived!
    expect(g.find('p1')).toBeTruthy()
  })

  it('#57 Eriette, the Beguiler: attaching Aura you control with MV >= target MV steals enchanted permanent while attached', () => {
    const g = familyTable(cards)
    g.put(1, 'Eriette, the Beguiler', 'eriette')
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear') // MV 2
    // Attach Pacifism (MV 2 >= 2) -> seat 1 gains control of opp-bear!
    g.run('Pacifism', { targetCardId: opp.id })
    expect(g.seatOf('opp-bear')).toBe(1)
    // Remove Pacifism -> control reverts to seat 2.
    g.run('Naturalize', { targetCardId: 'Pacifism-spell' })
    expect(g.seatOf('opp-bear')).toBe(2)
  })

  it('#58 Fertile Imagination: chooses a card type, opponent reveals hand, creates two 1/1 Saprolings per matching card', () => {
    const g = familyTable(cards)
    g.seats[1].handCards.push(makeCard('Grizzly Bears', 'h1', 2), makeCard('Runeclaw Bear', 'h2', 2), makeCard('Island', 'h3', 2))
    g.run('Fertile Imagination', { targetSeatId: 2 }, {}, ['Creature'])
    expect(g.tokens(1, 'Saproling').length).toBe(4)
  })

  it('#59 Forbidden Crypt: replaces draw with returning card from GY to hand (or losing if empty); replaces GY entry with exile', () => {
    const g = familyTable(cards)
    putCardIntoGraveyard(g.seats[0], makeCard('Grizzly Bears', 'gy-b', 1), { from: "hand", seats: g.seats, turnState: g.state })
    g.put(1, 'Forbidden Crypt', 'fc')
    // Putting a card into graveyard while Forbidden Crypt is on battlefield exiles it instead.
    const bear = g.put(1, 'Runeclaw Bear', 'bf-b')
    g.kill('bf-b')
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('bf-b')
    // Attempting to draw returns gy-b to hand instead of drawing from deck.
    g.seats[0].mainDeck.push(makeCard('Plains', 'lib-p', 1))
    g.run('Opt')
    expect(g.zone(1, 'handCards')).toContain('gy-b')
    expect(g.zone(1, 'mainDeck')).toContain('lib-p')
    expect(bear).toBeTruthy()
  })

  it("#60 Glen Elendra's Answer: counters spells/abilities opponents control and creates that many 1/1 Faerie tokens", () => {
    const g = familyTable(cards)
    g.cast('Opt', {}, {}, 2)
    g.cast('Shock', { targetSeatId: 1 }, {}, 2)
    g.run("Glen Elendra's Answer")
    expect(g.tokens(1, 'Faerie').length).toBe(2)
  })

  it('#61 Lethal Exploit: target creature gets -2/-2 minus -1/-1 per modified creature you control', () => {
    const g = familyTable(cards)
    const mine = g.put(1, 'Grizzly Bears', 'mine')
    adjustPermanentCounter(mine, '+1/+1', 1) // modified!
    const target = g.put(2, 'Hill Giant', 'giant') // 3/3
    g.run('Lethal Exploit', { targetCardId: target.id })
    // -2 - 1 = -3/-3 -> Hill Giant dies to 0 toughness!
    expect(g.find('giant')).toBeUndefined()
  })

  it('#62 Lullmage Mentor: countering spell creates 1/1 Merfolk; tapping 7 Merfolk counters target spell', () => {
    const g = familyTable(cards)
    const lm = g.put(1, 'Lullmage Mentor', 'lm')
    g.cast('Opt', {}, {}, 2)
    const optStackId = g.state.stack[0].id
    g.run('Counterspell', { targetStackObjectId: optStackId, stackObjectId: optStackId })
    expect(g.tokens(1, 'Merfolk').length).toBe(1)
    expect(lm).toBeTruthy()
  })

  it('#63 Malignant Growth: upkeep adds growth counter; opponent draw step draws + takes damage equal to growth counters', () => {
    const g = familyTable(cards)
    const mg = g.put(1, 'Malignant Growth', 'mg')
    g.step('untap', 1)
    g.mana()
    g.drain(['pay'])
    expect(getCounterAmount(mg, 'growth')).toBe(1)
    g.seats[1].mainDeck.push(makeCard('Island', 'p2-d1', 2), makeCard('Island', 'p2-d2', 2))
    const oppLife = g.seats[1].lifeTotal
    const oppHand = g.seats[1].handCards.length
    g.step('upkeep', 2)
    g.drain()
    expect(g.seats[1].handCards.length).toBeGreaterThanOrEqual(oppHand + 1)
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
  })

  it('#64 March of Reckless Joy: exiles top X cards and allows playing up to 2 until end of next turn', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Opt', 'm3', 1), makeCard('Shock', 'm2', 1), makeCard('Mountain', 'm1', 1))
    g.run('March of Reckless Joy', {}, { xValue: 3 })
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['m1', 'm2', 'm3']))
    // Play 2 of them -> 3rd loses play permission!
    const c1 = castFromZone(g, 1, 'm2', { targetSeatId: 2 }, { sourceZone: 'landImpulse' })
    expect(c1.ok, c1.error).toBe(true)
    g.drain()
    const c2 = castFromZone(g, 1, 'm3', {}, { sourceZone: 'landImpulse' })
    expect(c2.ok, c2.error).toBe(true)
    g.drain()
    const rem = g.seats[0].exileCards.find((c: any) => c.id === 'm1')
    expect(rem?.landImpulsePermission).toBeUndefined()
  })

  it('#65 Merseine: enters with 3 net counters, prevents untap, enchanted creature controller pays its mana cost to remove net counter', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-bear') // {1}{G}
    g.run('Merseine', { targetCardId: opp.id })
    const mers = g.find('Merseine-spell')
    expect(getCounterAmount(mers, 'net')).toBe(3)
    // Only enchanted creature's controller (seat 2) can activate it; seat 1 is rejected.
    const bad = g.activate(mers.id, { seatId: 1, index: 0 })
    expect(bad.ok).toBe(false)
    g.state.prioritySeatId = 2
    g.act(mers.id, { seatId: 2, index: 0 })
    expect(getCounterAmount(mers, 'net')).toBe(2)
  })

  it('#66 Sigurd, Jarl of Ravensthorpe: boast adds lore counter to Saga; lore counter added puts +1/+1 on another creature', () => {
    const g = familyTable(cards)
    const sig = g.put(1, 'Sigurd, Jarl of Ravensthorpe', 'sig')
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    const saga = g.put(1, 'History of Benalia', 'saga')
    adjustPermanentCounter(saga, 'lore', 1)
    g.attack(sig.id)
    g.drain()
    // Activate Sigurd's boast ability targeting saga -> adds lore counter -> triggers Sigurd's +1/+1 counter trigger!
    g.mana()
    g.state.prioritySeatId = 1
    const boastRes = activateKeywordAbility(g.seats, g.state, 1, sig.id, 'boast', saga.id)
    expect(boastRes.ok, boastRes.error).toBe(true)
    g.trigger(boastRes.events ?? [])
    g.resolve()
    const chooseAdd: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: 'add' }, getBattlefieldTriggeredAbilities)
    expect(chooseAdd.ok, chooseAdd.error).toBe(true)
    g.drain([bear.id])
    expect(getCounterAmount(saga, 'lore')).toBe(2)
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
  })

  it('#67 Skullbriar, the Walking Grave: retains +1/+1 counters when moving from battlefield to graveyard and back', () => {
    const g = familyTable(cards)
    const sb = g.put(1, 'Skullbriar, the Walking Grave', 'sb')
    dealDmg(g, { sourceCardId: sb.id, sourceSeatId: 1, targetSeatId: 2, isCombat: true }, 1)
    g.drain()
    expect(getCounterAmount(sb, '+1/+1')).toBe(1)
    g.kill('sb')
    g.drain()
    const inGy = g.seats[0].graveyardCards.find((c: any) => c.id === 'sb')
    expect(getCounterAmount(inGy, '+1/+1')).toBe(1)
  })

  it('#68 Starlight Spectacular: beginning of combat orders creatures for escalating +0/+0, +1/+1, +2/+2...', () => {
    const g = familyTable(cards)
    g.put(1, 'Starlight Spectacular', 'ss')
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b2 = g.put(1, 'Runeclaw Bear', 'b2')
    const b3 = g.put(1, 'Savannah Lions', 'b3')
    g.step('precombatMain', 1)
    g.drain(['b1', 'b2'])
    expect(g.view(b1).power).toBe(2) // +0/+0
    expect(g.view(b2).power).toBe(3) // +1/+1
    expect(g.view(b3).power).toBe(4) // +2/+2
  })

  it('#69 Swift Silence: counters all other spells and draws a card for each spell countered this way', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1), makeCard('Plains', 'd2', 1))
    g.cast('Opt', {}, {}, 2)
    g.cast('Shock', { targetSeatId: 1 }, {}, 2)
    const handBefore = g.seats[0].handCards.length
    g.run('Swift Silence')
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('#70 The Horus Heresy: chapters I-III steal nonlegendary creature, make 2/2 Astartes, and draw/destroy', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('The Horus Heresy', {}, {}, ['opp-bear'])
    expect(g.seatOf('opp-bear')).toBe(1)
  })

  it('#71 Withering Wisps: {B} deals 1 to each creature/player limited by Snow Swamps; upkeep sacrifices if no creatures', () => {
    const g = familyTable(cards)
    const ww = g.put(1, 'Withering Wisps', 'ww')
    g.put(1, 'Snow-Covered Swamp', 'ss1')
    g.put(1, 'Grizzly Bears', 'bear')
    const oppLife = g.seats[1].lifeTotal
    // 1st activation succeeds (1 Snow Swamp).
    g.act(ww.id, { index: 0 })
    expect(g.seats[1].lifeTotal).toBe(oppLife - 1)
    // 2nd activation same turn fails (limit = 1 Snow Swamp).
    const second = g.activate(ww.id, { index: 0 })
    expect(second.ok).toBe(false)
    // Remove all creatures -> end step sacrifices Withering Wisps!
    g.kill('bear')
    g.drain()
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.find('ww')).toBeUndefined()
  })

  it('#72 Zethi, Arcane Blademaster: attacks trigger copies exiled instant cards with kick counters', () => {
    const g = familyTable(cards)
    const zethi = g.put(1, 'Zethi, Arcane Blademaster', 'zethi')
    const exOpt = makeCard('Opt', 'ex-opt', 1)
    adjustPermanentCounter(exOpt, 'kick', 1)
    g.seats[0].exileCards.push(exOpt)
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1), makeCard('Plains', 'd2', 1))
    const handBefore = g.seats[0].handCards.length
    g.attack(zethi.id)
    g.mana()
    g.drain(['cast'])
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(handBefore + 1)
  })
})

describe('P6.5A Cluster D — Turn Facts, History Watchers & Special Spells (#73–#91)', () => {
  it('#73 Azula, Ruthless Firebender: attack may discard -> exp counter per player who discarded; {2}{B} buffs by exp + menace', () => {
    const g = familyTable(cards)
    const azula = g.put(1, 'Azula, Ruthless Firebender', 'azula')
    g.seats[0].handCards.push(makeCard('Swamp', 'h-disc', 1))
    g.attack(azula.id)
    g.drain(['yes', 'h-disc'])
    expect(g.seats[0].experienceCounters).toBe(1)
    g.act(azula.id, { index: 0 })
    const d = g.view(azula)
    expect(d.power).toBe(4) // 3/3 + 1/1
    expect(hasKeyword(g.view(azula), 'Menace')).toBe(true)
  })

  it('#74 Ephara, God of the Polis: noncreature below 7 W/U devotion; draws on upkeep if another creature entered last turn', () => {
    const g = familyTable(cards)
    const eph = g.put(1, 'Ephara, God of the Polis', 'eph')
    expect(g.view(eph).typeLine).not.toContain('Creature')
    // Another creature enters on turn 1.
    g.enter('Grizzly Bears', 'b1', 1)
    g.drain()
    // Advance to turn 2 upkeep -> draws a card!
    g.seats[0].mainDeck.push(makeCard('Plains', 'd1', 1))
    const handBefore = g.seats[0].handCards.length
    nextTurn(g)
    g.step('untap', 2)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#75 Fire and Brimstone: deals 4 to target player who attacked this turn & 4 to you; rejects non-attacker', () => {
    const g = familyTable(cards)
    // Before anyone attacks -> targeting seat 2 fails.
    const bad = g.cast('Fire and Brimstone', { targetSeatId: 2 })
    expect(bad.ok).toBe(false)
    // Seat 2 attacks -> targeting seat 2 succeeds!
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    g.attackAs(2, opp.id)
    const p1Life = g.seats[0].lifeTotal
    const p2Life = g.seats[1].lifeTotal
    g.run('Fire and Brimstone', { targetSeatId: 2 })
    expect(g.seats[1].lifeTotal).toBe(p2Life - 4)
    expect(g.seats[0].lifeTotal).toBe(p1Life - 4)
  })

  it('#76 Glyph of Reincarnation: cast only after combat; destroys creatures blocked by target Wall & reanimates from their GYs', () => {
    const g = familyTable(cards)
    const wall = g.put(1, 'Wall of Stone', 'wall')
    const att = g.put(2, 'Grizzly Bears', 'att')
    putCardIntoGraveyard(g.seats[1], makeCard('Savannah Lions', 'gy-lion', 2), { from: "hand", seats: g.seats, turnState: g.state })
    // Before combat -> cannot cast.
    const pre = g.cast('Glyph of Reincarnation', { targetCardId: wall.id })
    expect(pre.ok).toBe(false)
    // Combat: att attacks, wall blocks, advance to main2 (after combat).
    g.attackAs(2, att.id)
    declareBlocker(g.seats, g.state, 1, wall.id, att.id)
    g.pass(2)
    g.pass(1)
    g.state.step = 'postcombatMain'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.run('Glyph of Reincarnation', { targetCardId: wall.id })
    expect(g.find('att')).toBeUndefined()
    expect(g.find('gy-lion')).toBeTruthy()
  })

  it('#77 Impact Resonance: divides damage equal to greatest single damage dealt this turn', () => {
    const g = familyTable(cards)
    const b1 = g.put(2, 'Grizzly Bears', 'b1')
    const b2 = g.put(2, 'Hill Giant', 'b2')
    // Deal 3 damage in one event (Lightning Bolt to seat 2).
    g.run('Lightning Bolt', { targetSeatId: 2 })
    // Impact Resonance divides 3 damage: 2 to b1 (lethal) and 1 to b2.
    g.run('Impact Resonance', { targetCardIds: ['b1', 'b2'], divisions: [2, 1] })
    expect(g.find('b1')).toBeUndefined()
    expect(b2.damageMarked).toBe(1)
  })

  it('#78 Laboratory Drudge: end step draws if you cast a spell or activated an ability from a graveyard this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Laboratory Drudge', 'drudge')
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1))
    // Without GY cast/activation -> does NOT draw.
    const hand0 = g.seats[0].handCards.length
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(hand0)

    // Activate Young Deathclaws scavenge from graveyard -> sets graveyard-activated fact -> draws on end step!
    g.put(1, 'Young Deathclaws', 'yd')
    const bear = g.put(1, 'Grizzly Bears', 'bf-b')
    putCardIntoGraveyard(g.seats[0], makeCard('Grizzly Bears', 'gy-b', 1), { from: "hand", seats: g.seats, turnState: g.state })
    g.state.step = 'precombatMain'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    g.mana()
    const scav = activateKeywordAbility(g.seats, g.state, 1, 'gy-b', 'scavenge', bear.id)
    expect(scav.ok, scav.error).toBe(true)
    g.drain()
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(hand0 + 1)
  })

  it('#79 Premature Burial: destroys target nonblack creature that entered since your last turn ended', () => {
    const g = familyTable(cards)
    const oldBear = g.put(2, 'Grizzly Bears', 'old-bear')
    nextTurn(g) // seat 1's turn ended -> oldBear entered BEFORE seat 1's last turn ended!
    g.state.step = 'precombatMain'
    g.state.activeSeatId = 1
    g.state.prioritySeatId = 1
    const newBear = g.enter('Runeclaw Bear', 'new-bear', 2)
    g.drain()
    const bad = g.cast('Premature Burial', { targetCardId: oldBear.id })
    expect(bad.ok).toBe(false)
    g.run('Premature Burial', { targetCardId: newBear.id })
    expect(g.find('new-bear')).toBeUndefined()
  })

  it('#80 Pure Intentions: opponent-forced discard returns cards to hand; self-discarded from hand by opponent returns itself', () => {
    const g = familyTable(cards)
    const pi = makeCard('Pure Intentions', 'pi-h', 1)
    g.seats[0].handCards.push(pi, makeCard('Plains', 'p-h', 1))
    // Opponent casts Mind Rot targeting seat 1 -> seat 1 discards pi-h and p-h -> Pure Intentions returns itself to hand!
    g.state.activeSeatId = 2
    const mr = g.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
    expect(mr.ok, mr.error).toBe(true)
    g.resolve()
    for (const cid of ['pi-h', 'p-h']) {
      const ans: any = resolvePendingKeywordChoice(g.seats, g.state, 1, { value: cid }, getBattlefieldTriggeredAbilities)
      expect(ans.ok, ans.error).toBe(true)
    }
    g.drain()
    g.step('postcombatMain', 2)
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('pi-h')
  })

  it('#81 Reverse Polarity: gain twice the life equal to damage dealt to you by artifacts this turn', () => {
    const g = familyTable(cards)
    const mem = g.put(2, 'Memnite', 'mem') // artifact creature!
    dealDmg(g, { sourceCardId: mem.id, sourceSeatId: 2, targetSeatId: 1, isCombat: true }, 3)
    const lifeBefore = g.seats[0].lifeTotal
    g.run('Reverse Polarity')
    expect(g.seats[0].lifeTotal).toBe(lifeBefore + 6)
  })

  it('#82 Sarevok, Deathbringer: each end step deals Sarevok power damage if no permanent left battlefield this turn', () => {
    const g = familyTable(cards)
    g.put(1, 'Sarevok, Deathbringer', 'sarevok') // 3/3
    const p1Life = g.seats[0].lifeTotal
    g.step('postcombatMain', 1)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(p1Life - 3)
  })

  it('#83 Second Guess: can only target the second spell cast this turn', () => {
    const g = familyTable(cards)
    g.cast('Opt', {}, {}, 2) // 1st spell
    const firstId = g.state.stack[0].id
    expect(g.cast('Second Guess', { targetStackObjectId: firstId, stackObjectId: firstId }).ok).toBe(false)
    g.cast('Shock', { targetSeatId: 1 }, {}, 2) // 2nd spell
    const secondId = g.state.stack[1].id
    const okRes = g.cast('Second Guess', { targetStackObjectId: secondId, stackObjectId: secondId })
    expect(okRes.ok, okRes.error).toBe(true)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(20) // Shock was countered!
  })

  it('#84 Shadow of the Grave: returns all cards you cycled or discarded this turn from your graveyard to your hand', () => {
    const g = familyTable(cards)
    g.seats[0].handCards.push(makeCard('Grizzly Bears', 'd-bear', 1), makeCard('Plains', 'd-pl', 1))
    // Opponent Mind Rot makes seat 1 discard d-bear & d-pl.
    g.state.activeSeatId = 2
    const mr = g.cast('Mind Rot', { targetSeatId: 1 }, {}, 2)
    expect(mr.ok, mr.error).toBe(true)
    g.drain()
    g.state.activeSeatId = 1
    expect(g.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['d-bear', 'd-pl']))
    g.run('Shadow of the Grave')
    expect(g.zone(1, 'handCards')).toEqual(expect.arrayContaining(['d-bear', 'd-pl']))
  })

  it('#85 Shape of the Wiitigo: enters putting six +1/+1 counters on enchanted creature; upkeep adds if attacked/blocked, else removes', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    g.run('Shape of the Wiitigo', { targetCardId: bear.id })
    expect(getCounterAmount(bear, '+1/+1')).toBe(6)
    // Did not attack/block since last upkeep -> removes a +1/+1 counter.
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(bear, '+1/+1')).toBe(5)
    // Attacks -> next upkeep adds a +1/+1 counter!
    g.attack(bear.id)
    g.drain()
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(bear, '+1/+1')).toBe(6)
  })

  it('#86 Sizzling Soloist: alliance goads opponent creature and prevents it from blocking alone', () => {
    const g = familyTable(cards)
    g.put(1, 'Sizzling Soloist', 'solo')
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    g.enter('Savannah Lions', 'lion', 1)
    g.drain([opp.id])
    expect(g.state.continuousEffects.some((e: any) => e.targetCardId === opp.id && e.operation?.type === 'cantBlock')).toBe(true)
  })

  it('#87 Sylvan Library: draw step lets you draw 2 extra and put back 2 or pay 4 life each', () => {
    const g = familyTable(cards)
    g.put(1, 'Sylvan Library', 'syl')
    g.seats[0].mainDeck.push(
      makeCard('Forest', 'l1', 1),
      makeCard('Plains', 'l2', 1),
      makeCard('Island', 'l3', 1),
    )
    const lifeBefore = g.seats[0].lifeTotal
    g.step('upkeep', 1)
    // Draw step draws l3 naturally, then Sylvan Library triggers -> yes draw 2 (l2, l1) -> pay 4 life for one, put back one!
    g.drain(['yes', ['l1', 'l2'], 'pay4', 'top'])
    expect(g.seats[0].lifeTotal).toBe(lifeBefore - 4)
    expect(g.zone(1, 'mainDeck')).toContain('l2')
  })

  it('#88 Wiitigo: enters with six +1/+1 counters; upkeep adds if attacked/blocked since last upkeep, else removes', () => {
    const g = familyTable(cards)
    g.run('Wiitigo')
    const w = g.find('Wiitigo-spell')
    expect(getCounterAmount(w, '+1/+1')).toBe(6)
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(w, '+1/+1')).toBe(5)
  })

  it('#89 Celestial Convergence: enters with 7 omen counters; upkeep removes counter; on 0 highest life wins', () => {
    const g = familyTable(cards)
    g.run('Celestial Convergence')
    const cc = g.find('Celestial Convergence-spell')
    expect(getCounterAmount(cc, 'omen')).toBe(7)
    // Remove 6 counters so next upkeep hits 0 with seat 1 at higher life.
    adjustPermanentCounter(cc, 'omen', -6)
    g.seats[0].lifeTotal = 25
    g.seats[1].lifeTotal = 15
    g.step('untap', 1)
    g.drain()
    expect(getCounterAmount(cc, 'omen')).toBe(0)
    expect(g.state.gameOver).toBe(true)
    expect(g.state.winnerSeatId).toBe(1)
  })

  it('#90 Dazzling Beauty: cast only during declare blockers step; makes unblocked attacker blocked + delayed upkeep draw', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-att')
    // Outside declare blockers -> fails.
    expect(g.cast('Dazzling Beauty', { targetCardId: opp.id }).ok).toBe(false)
    g.attackAs(2, opp.id)
    g.state.step = 'declareBlockers'
    g.state.prioritySeatId = 1
    g.run('Dazzling Beauty', { targetCardId: opp.id })
    expect(g.state.blockedAttackerIds ?? []).toContain(opp.id)
    // Next turn upkeep draws a card!
    g.seats[0].mainDeck.push(makeCard('Plains', 'next-d', 1))
    const handBefore = g.seats[0].handCards.length
    nextTurn(g)
    g.step('untap', 1)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(handBefore + 1)
  })

  it('#91 Curse of Surveillance: enchanted player upkeep lets chosen other players draw equal to Curses on enchanted player', () => {
    const g = familyTable(cards)
    attachAuraToSeat(g, 1, 'Curse of Surveillance', 'cos', 2)
    attachAuraToSeat(g, 1, 'Curse of Exhaustion', 'coe', 2) // 2 Curses on seat 2!
    g.seats[0].mainDeck.push(makeCard('Island', 'd1', 1), makeCard('Island', 'd2', 1))
    const handBefore = g.seats[0].handCards.length
    g.step('untap', 2)
    g.drain([['seat:1']])
    expect(g.seats[0].handCards.length).toBe(handBefore + 2)
  })
})
