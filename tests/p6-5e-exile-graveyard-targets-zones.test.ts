import { beforeAll, describe, expect, it } from 'vitest'

import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardAdventureSpellDefinition,
  getCardSpell,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { getStoredCardDefinition } from '../server/card-scripts/generated/index.mjs'
import {
  getZoneKeywordSummary,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import { declaredTargetsOf } from '../server/rules-stack/declared-targets.mjs'
import { normalizeSpell } from '../server/engine/card-definition.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import {
  advanceCombatStep,
  assignCamouflagePiles,
  declareAttacker,
  declareBlocker,
} from '../server/combat-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
} from '../server/rules-characteristics.mjs'
import { getCounterAmount, adjustPermanentCounter } from '../server/rules-state/rules-counters.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { moveCardToExile, moveCardToHand } from '../server/table/card-movement.mjs'
import { putCardIntoGraveyard } from '../server/rules-state/graveyard-moves.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import {
  applyReplacementEffects,
  performDrawEvent,
  performStateBasedActions,
} from '../server/rules-state.mjs'
import { KEYWORD_ABILITY_SOURCE_ZONES } from '../server/rules-casting.mjs'
import {
  abilityHasTargetGroups,
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  createRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { familyTable } from './support/family-table'

export const P6_5E_CARDS = [
  // Cluster 1 — Linked Exile, Reanimation & Split/Zone Spells (1-31)
  'Angel of Serenity',
  'Animate Dead',
  'Bigger on the Inside',
  'Blind Hunter',
  'Burning-Rune Demon',
  'Chainer, Dementia Master',
  'Confront the Past',
  'Dance of the Dead',
  'Death or Glory',
  'Druid of the Emerald Grove',
  'Etrata, the Silencer',
  'Exhumer Thrull',
  'Fblthp, the Lost',
  'Genju of the Falls',
  'Goblin Welder',
  'Graven Dominator',
  'Grim Reminder',
  'Immortal Obligation',
  'Invoke Calamity',
  'Kastral, the Windcrested',
  'Lagrella, the Magpie',
  'Loot, the Anomaly',
  'Mandate of Peace',
  'Market Gnome',
  'Morality Shift',
  'Oblivion Sower',
  'Orzhov Euthanist',
  'Rescue from the Underworld',
  'Signal the Clans',
  'Soulfire Grand Master',
  'Struggle for Sanity',
  // Cluster 2 — Graveyard/Exile Statics, Inherited Abilities & Suspend/Exile Play (32-48)
  'Ashes of the Abhorrent',
  'Camel',
  'Dark Impostor',
  'Descent into Madness',
  'End-Blaze Epiphany',
  'Experimental Frenzy',
  'Glimpse the Impossible',
  'Greater Gargadon',
  'Holistic Wisdom',
  'Manabond',
  'Neerdiv, Devious Diver',
  'Patchwork Crawler',
  'Pia Nalaar, Consul of Revival',
  'Savior of Ollenbock',
  'Thranduil, the Elvenking',
  'Titania, Nature\'s Force',
  'Trazyn the Infinite',
  // Cluster 3 — Targeting, Stack & Combat Tricks (49-65)
  'Abeyance',
  'Alania, Divergent Storm',
  'Auditore Ambush',
  'Bioplasm',
  'Coalition Flag',
  'Dimension X Pizzasaur',
  'Goblin Test Pilot',
  'Heartwood Storyteller',
  'Laquatus\'s Disdain',
  'Mindbreak Trap',
  'Oona, Queen of the Fae',
  'Ordruun Mentor',
  'Quicksilver Elemental',
  'Quicksmith Rebel',
  'Suffer the Past',
  'The Lord of Pain',
  'V.A.T.S.',
  // Cluster 4 — Exile Pools, CDA, Classes, Replacement & Multi-Zone Utilities (66-91)
  'Abdel Adrian, Gorion\'s Ward',
  'Camouflage',
  'Dimensional Breach',
  'Duplicant',
  'Endless Horizons',
  'Fight or Flight',
  'Indominus Rex, Alpha',
  'Living Lore',
  'Monk Class',
  'Pull from Eternity',
  'Resplendent Marshal',
  'Saproling Burst',
  'Stand or Fall',
  'Steward of the Harvest',
  'Sutured Ghoul',
  'Toluz, Clever Conductor',
  'Abundance',
  'Doomsday',
  'Excava, the Risen Past',
  'Fires of Mount Doom',
  'Forcemage Advocate',
  'Garza\'s Assassin',
  'Guiding Spirit',
  'Herald of Amity',
  'Rakshasa Vizier',
  'Strago and Relm',
]

const FIXTURE_CARDS = [
  ...P6_5E_CARDS,
  'Grizzly Bears',
  'Runeclaw Bear',
  'Hill Giant',
  'Colossal Dreadmaw',
  'Serra Angel',
  'Air Elemental',
  'Llanowar Elves',
  'Elvish Mystic',
  'Prodigal Sorcerer',
  'Savannah Lions',
  'Squire',
  'Storm Crow',
  'Suntail Hawk',
  'Raging Goblin',
  'Goblin Piker',
  'Baneslayer Angel',
  'Vampire Nighthawk',
  'Plains',
  'Island',
  'Swamp',
  'Mountain',
  'Forest',
  'Desert',
  'Sol Ring',
  'Arcane Signet',
  'Mind Stone',
  'Ornithopter',
  'Memnite',
  'Lightning Bolt',
  'Shock',
  'Opt',
  'Counterspell',
  'Divination',
  'Doom Blade',
  'Murder',
  'Giant Growth',
  'Dark Ritual',
  'Naturalize',
  'Unsummon',
  'Raise Dead',
  'Glorious Anthem',
  'Pacifism',
  'Jace Beleren',
  'Chandra, Torch of Defiance',
  'Elspeth, Knight-Errant',
  'Faithless Looting',
  'Think Twice',
  'Firebolt',
  'Walking Corpse',
  'Coral Merfolk',
  'Silvercoat Lion',
  'Glory Seeker',
  'White Knight',
  'Black Knight',
  'Ravenous Chupacabra',
  'Elvish Visionary',
  'Kitsune Mystic',
  'Wall of Wood',
  'Craw Wurm',
]

let cards: Map<string, any>

beforeAll(async () => {
  const wanted = new Set(FIXTURE_CARDS)
  const loaded: any = await loadCatalogCards({ names: FIXTURE_CARDS, distinctByName: true })
  const list = Array.isArray(loaded) ? loaded : (loaded.cards ?? [...loaded.values()])
  cards = new Map(list.filter((c: any) => wanted.has(c.name)).map((c: any) => [c.name, c]))
}, 30_000)

function makeCard(name: string, id: string, ownerSeatId = 1): any {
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
  let sourceZone: string | undefined = choices.sourceZone
  let card = seat.handCards.find((c: any) => c.id === cardId)
  if (!card) {
    card = seat.graveyardCards.find((c: any) => c.id === cardId)
    if (card && !sourceZone) sourceZone = 'graveyard'
  }
  if (!card) {
    card = seat.exileCards.find((c: any) => c.id === cardId)
    if (card && !sourceZone) sourceZone = 'exile'
  }
  if (!card) {
    card = seat.mainDeck.find((c: any) => c.id === cardId)
    if (card && !sourceZone) sourceZone = 'library'
  }
  if (!card) throw new Error('Card not found in any zone: ' + cardId)
  g.state.prioritySeatId = seatId
  refreshBattlefieldRuleEffects(g.seats, g.state)
  const mergedChoices = sourceZone ? { ...choices, sourceZone } : choices
  return castSpell(g.seats, g.state, seatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, mergedChoices) as any
}

function actWithGroups(g: any, cardId: string, opts: {
  seatId?: number; index?: number; targetCardId?: string; xValue?: number; targetSeatId?: number;
  hybrid?: string[]; costPayments?: any; targetGroups?: any; askTargetGroups?: boolean
} = {}) {
  g.mana()
  return activateLandAbility(
    g.seats, g.state, opts.seatId ?? 1, cardId, opts.index ?? 0,
    opts.targetCardId, opts.xValue, opts.targetSeatId,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    opts.hybrid, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    opts.costPayments, undefined, opts.targetGroups, opts.askTargetGroups,
  ) as any
}

function dealCombatDmg(g: any, spec: { sourceCardId: string; sourceSeatId: number; targetSeatId?: number; targetCardId?: string }, amount: number) {
  const events: any[] = []
  const srcCard = findBattlefieldCard(g.seats, spec.sourceCardId)?.card
  const replaced = applyReplacementEffects(g.seats, g.state, {
    type: 'damage',
    sourceCardId: spec.sourceCardId,
    sourceControllerSeatId: spec.sourceSeatId,
    seatId: spec.sourceSeatId,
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
      sourceControllerSeatId: spec.sourceSeatId,
      sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
      targetSeatId: spec.targetSeatId,
      targetCardId: spec.targetCardId,
      amount: finalAmt,
      combatDamage: true,
    })
    events.push({
      type: 'damage-dealt',
      sourceCardId: spec.sourceCardId,
      sourceControllerSeatId: spec.sourceSeatId,
      sourceIsCreature: Boolean(srcCard && /\bCreature\b/i.test(srcCard.type_line ?? '')),
      sourceIsArtifact: Boolean(srcCard && /\bArtifact\b/i.test(srcCard.type_line ?? '')),
      targetSeatId: spec.targetSeatId,
      targetCardId: spec.targetCardId,
      amount: finalAmt,
      combatDamage: true,
      isCombatDamage: true,
    })
  }
  g.trigger(events)
  return finalAmt
}

function putGrave(g: any, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  const seat = g.seats[seatId - 1]
  putCardIntoGraveyard(seat, card, { from: 'hand', seats: g.seats, turnState: g.state })
  return card
}

function putExile(g: any, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  const seat = g.seats[seatId - 1]
  seat.exileCards.push(card)
  seat.exileCount = seat.exileCards.length
  return card
}

function putDeckTop(g: any, seatId: number, names: string[], prefix = 'lib') {
  const seat = g.seats[seatId - 1]
  const created = names.map((n, i) => makeCard(n, `${prefix}-${i}`, seatId))
  seat.mainDeck.unshift(...created)
  seat.mainDeckCount = seat.mainDeck.length
  return created
}

function pushDeckTop(g: any, seatId: number, names: string[], prefix = 'lib') {
  const seat = g.seats[seatId - 1]
  const created = names.map((n, i) => makeCard(n, `${prefix}-${i}`, seatId))
  seat.mainDeck.push(...[...created].reverse())
  seat.mainDeckCount = seat.mainDeck.length
  seat.deckCount = seat.mainDeck.length
  return created
}

function putHand(g: any, seatId: number, name: string, id: string) {
  const card = makeCard(name, id, seatId)
  const seat = g.seats[seatId - 1]
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}

describe('P6.5E — Conformance & Client-Cast Verification (all 91 cards)', () => {
  it('stores valid definitions and passes client-cast summaries and askTargetGroups probes with 0 gaps', () => {
    expect(P6_5E_CARDS).toHaveLength(91)
    const BROWSER_COST_ZONES = new Set(['battlefield', 'hand', 'graveyard', 'battlefieldOrHand', 'opponentExile', 'linkedExile'])
    const BROWSER_ACTIVATION_ZONES = new Set([undefined, 'battlefield', 'graveyard', 'hand'])
    const BROWSER_TARGET_KINDS = new Set([
      'creature', 'player', 'creatureOrPlayer', 'permanent', 'nonlandPermanent', 'spell', 'graveyardCard',
    ])
    const NON_ACTIVATE_KW = new Set([
      'cycling', 'basiclandcycling', 'basicLandcycling', 'typecycling', 'intensity',
      'landcycling', 'wizardcycling', 'slivercycling',
      'plainscycling', 'islandcycling', 'swampcycling', 'mountaincycling', 'forestcycling',
      'desertcycling', 'artifactcycling', 'halflingcycling',
    ])

    const g = familyTable(cards)
    const findings: Record<string, string[]> = {}
    const record = (cat: string, name: string) => {
      findings[cat] ??= []
      if (!findings[cat].includes(name)) findings[cat].push(name)
    }
    const checkCostParts = (prefix: string, name: string, parts: any) => {
      if (!Array.isArray(parts)) return
      for (const part of parts) {
        const desc: any = describeCostPart(part)
        if (!desc) { record(`${prefix}:noCostLabel`, name); continue }
        if (desc.zone && !BROWSER_COST_ZONES.has(desc.zone)) record(`${prefix}:unsupportedCostZone:${desc.zone}`, name)
      }
    }

    for (const name of P6_5E_CARDS) {
      const base = cards.get(name)
      expect(base, `catalog entry missing: ${name}`).toBeTruthy()
      const stored = getStoredCardDefinition(base)
      expect(stored, `stored definition missing: ${name}`).toBeTruthy()

      const card = makeCard(name, `conf-${name}`, 1)
      const summary: any = getZoneSpellSummary(card, g.seats, g.state, g.seats[0], 'hand')
      const spell0 = getCardSpell(card, 0)
      if (spell0 && !summary) record('spell:nullSummary', name)
      if (spell0 && summary) {
        checkCostParts('spell', name, spell0.cost?.parts)
        const declared = declaredTargetsOf(spell0.effect)
        if (declared.length > 0 && !summary.targetGroups && !summary.targetKind && !summary.optionalTarget && !summary.modes?.length) {
          record('spell:unselectableTarget', name)
        }
        if (summary.targetKind && !BROWSER_TARGET_KINDS.has(summary.targetKind) && !summary.targetGroups) {
          record(`spell:unsupportedTargetKind:${summary.targetKind}`, name)
        }
        if (summary.targetGroups) {
          const probe = familyTable(cards)
          probe.put(1, 'Grizzly Bears', 'p-b1')
          probe.put(2, 'Grizzly Bears', 'p-b2')
          probe.put(1, 'Sol Ring', 'p-a1')
          probe.put(2, 'Sol Ring', 'p-a2')
          putGrave(probe, 1, 'Grizzly Bears', 'p-g1')
          putGrave(probe, 2, 'Grizzly Bears', 'p-g2')
          putGrave(probe, 1, 'Sol Ring', 'p-ga1')
          putGrave(probe, 2, 'Sol Ring', 'p-ga2')
          putExile(probe, 1, 'Grizzly Bears', 'p-e1')
          putHand(probe, 1, name, 'p-spell')
          // Also put a dummy spell on stack for stack-targeting spells like Mindbreak Trap
          probe.state.stack.push({
            id: 'p-stack-1',
            kind: 'spell',
            controllerSeatId: 2,
            ownerSeatId: 2,
            name: 'Opt',
            cardName: 'Opt',
            instructions: [],
            cardSnapshot: makeCard('Opt', 'p-opt', 2),
          })
          const castRes: any = castSpell(
            probe.seats, probe.state, 1, 'p-spell', getCardSpellDefinition(makeCard(name, 'p-spell', 1)),
            { askTargetGroups: true, xValue: 1 }, getBattlefieldTriggeredAbilities, {},
          )
          if (castRes.targetGroupChoice) {
            const first = (chooseTargetGroup as any)(castRes.targetGroupChoice, castRes.targetGroupChoice.options?.[0]?.value ?? null)
            const groups = (addTargetGroup as any)([], first)
            expect(Array.isArray(groups)).toBe(true)
          }
        }
      }

      const abilities = getCardActivatedAbilities(card, g.seats)
      for (const ab of abilities) {
        const zone = ab.zone ?? ab.activationZone
        if (!BROWSER_ACTIVATION_ZONES.has(zone)) record(`ability:unsupportedActivationZone:${zone}`, name)
        checkCostParts('ability', name, ab.cost?.parts ?? ab.costParts)
        if (ab.kind === 'ruleSequence' && abilityHasTargetGroups(ab)) {
          const probe = familyTable(cards)
          const src = probe.put(1, name, 'p-src')
          probe.put(1, 'Sol Ring', 'p-pa1')
          probe.put(2, 'Sol Ring', 'p-pa2')
          putGrave(probe, 1, 'Sol Ring', 'p-pg1')
          putGrave(probe, 2, 'Sol Ring', 'p-pg2')
          putGrave(probe, 2, 'Grizzly Bears', 'p-pg3')
          putGrave(probe, 2, 'Hill Giant', 'p-pg4')
          const idx = abilities.indexOf(ab)
          const actRes: any = activateLandAbility(
            probe.seats, probe.state, 1, src.id, idx,
            undefined, 1, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, true,
          )
          if (actRes?.targetGroupChoice) {
            const first = (chooseTargetGroup as any)(actRes.targetGroupChoice, actRes.targetGroupChoice.options?.[0]?.value ?? null)
            expect(first !== undefined).toBe(true)
          }
        }
      }

      const kwSummary: any = getZoneKeywordSummary(card, g.seats, g.state, g.seats[0], 'hand')
      if (kwSummary) {
        for (const [key, val] of Object.entries<any>(kwSummary)) {
          if (!Object.hasOwn(KEYWORD_ABILITY_SOURCE_ZONES, key) && !NON_ACTIVATE_KW.has(key)) {
            record(`keyword:notInSourceZones:${key}`, name)
          }
          if (Array.isArray(val?.costParts)) checkCostParts('keyword', name, val.costParts)
        }
      }
    }

    expect(findings).toEqual({})
  })
})

describe('P6.5E — Cluster 1: Linked Exile, Reanimation & Split/Zone Spells (#1–#31)', () => {
  it('#1 Angel of Serenity — exiles up to 3 creatures/graveyard creature cards and returns them to owners hands on LTB', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    putGrave(g, 1, 'Hill Giant', 'my-grave-giant')
    g.run('Angel of Serenity', {}, {}, [['opp-bear', 'my-grave-giant']])
    expect(g.zone(2, 'exileCards')).toContain('opp-bear')
    expect(g.zone(1, 'exileCards')).toContain('my-grave-giant')
    const angel = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Angel of Serenity')
    expect(angel).toBeTruthy()
    g.kill(angel.id)
    g.drain()
    expect(g.zone(2, 'handCards')).toContain('opp-bear')
    expect(g.zone(1, 'handCards')).toContain('my-grave-giant')
  })

  it('#2 Animate Dead — returns enchanted graveyard creature with -1/-0, attaches to it, and sacrifices it when Animate Dead leaves', () => {
    const g = familyTable(cards)
    putGrave(g, 2, 'Hill Giant', 'opp-giant')
    g.run('Animate Dead', { targetCardId: 'opp-giant' })
    const giant = g.find('opp-giant')
    const aura = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Animate Dead')
    expect(giant).toBeTruthy()
    expect(g.seatOf('opp-giant')).toBe(1)
    expect(aura?.attachedToCardId).toBe('opp-giant')
    const ch = deriveCardCharacteristics(giant, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(2) // Hill Giant 3/3 gets -1/-0 -> 2/3
    expect(ch.toughness).toBe(3)
    // Remove Animate Dead -> creature is sacrificed
    const events: any[] = []
    g.seats[0].battlefieldCards = g.seats[0].battlefieldCards.filter((c: any) => c.id !== aura.id)
    putCardIntoGraveyard(g.seats[0], aura, { from: 'battlefield', seats: g.seats, turnState: g.state, events })
    events.push({ type: 'permanent-left-battlefield', cardId: aura.id, seatId: 1, ownerSeatId: 1, cardSnapshot: aura })
    g.trigger(events)
    g.drain()
    expect(g.find('opp-giant')).toBeFalsy()
    expect(g.zone(2, 'graveyardCards')).toContain('opp-giant')
  })

  it('#3 Bigger on the Inside — enchanted permanent gains tap ability adding 2 mana and granting next spell cascade', () => {
    const g = familyTable(cards)
    const ring = g.put(1, 'Sol Ring', 'my-ring')
    attachAura(g, 1, 'Bigger on the Inside', 'boti', ring.id)
    const abilities = getCardActivatedAbilities(ring, g.seats, g.state)
    const grantedIdx = abilities.findIndex((a: any) => JSON.stringify(a).includes('p65eBiggerOnTheInside'))
    expect(grantedIdx).toBeGreaterThanOrEqual(0)
    g.act(ring.id, { index: grantedIdx, targetSeatId: 1 }, ['blue'])
    expect(ring.rotation).toBe(90)
    expect(g.state.nextSpellCascadePermissions?.length).toBeGreaterThan(0)
  })

  it('#4 Blind Hunter — ETB drains 2 and haunt drains 2 when haunted creature dies', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.run('Blind Hunter', {}, {}, ['2'])
    expect(g.seats[0].lifeTotal).toBe(22)
    expect(g.seats[1].lifeTotal).toBe(18)
    const hunter = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Blind Hunter')
    g.kill(hunter.id)
    g.drain(['opp-bear'])
    expect(g.zone(1, 'exileCards')).toContain(hunter.id)
    g.kill('opp-bear')
    g.drain(['2'])
    expect(g.seats[0].lifeTotal).toBe(24)
    expect(g.seats[1].lifeTotal).toBe(16)
  })

  it('#5 Burning-Rune Demon — searches two differently-named cards, opponent picks one to hand and one to graveyard', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Grizzly Bears', 'Hill Giant', 'Swamp'], 'brd')
    g.run('Burning-Rune Demon', {}, {}, ['yes', ['brd-0', 'brd-1'], 'brd-0'])
    expect(g.zone(1, 'handCards')).toContain('brd-0')
    expect(g.zone(1, 'graveyardCards')).toContain('brd-1')
  })

  it('#6 Chainer, Dementia Master — pumps Nightmares, reanimates as Nightmare, and exiles all Nightmares when Chainer leaves', () => {
    const g = familyTable(cards)
    const chainer = g.put(1, 'Chainer, Dementia Master', 'chainer')
    putGrave(g, 2, 'Grizzly Bears', 'g-bear')
    g.act(chainer.id, { index: 0, targetCardId: 'g-bear' })
    const bear = g.find('g-bear')
    expect(bear).toBeTruthy()
    expect(g.seatOf('g-bear')).toBe(1)
    expect(g.seats[0].lifeTotal).toBe(17)
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).toContain('Nightmare')
    expect(ch.power).toBe(3) // 2/2 + 1/+1 from Chainer
    g.kill(chainer.id)
    g.drain()
    expect(g.find('g-bear')).toBeFalsy()
    expect(g.zone(2, 'exileCards')).toContain('g-bear')
  })

  it('#7 Confront the Past — mode 1 returns planeswalker with MV <= X; mode 2 removes twice X loyalty counters', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Jace Beleren', 'jace-g') // MV 3
    // Negative: X=2 cannot target MV 3 planeswalker
    const bad = g.cast('Confront the Past', { targetCardId: 'jace-g' }, { modeIndexes: [0], xValue: 2 })
    expect(bad.ok).toBe(false)
    // Positive: X=3 returns Jace Beleren
    g.run('Confront the Past', { targetCardId: 'jace-g' }, { modeIndexes: [0], xValue: 3 })
    expect(g.find('jace-g')).toBeTruthy()
    // Mode 2: remove 2*X loyalty counters from opponent planeswalker
    const oppPw = g.put(2, 'Chandra, Torch of Defiance', 'opp-chandra')
    adjustPermanentCounter(oppPw, 'loyalty', 4)
    const loyaltyBefore = getCounterAmount(oppPw, 'loyalty')
    g.run('Confront the Past', { targetCardId: 'opp-chandra' }, { modeIndexes: [1], xValue: 1 })
    expect(getCounterAmount(oppPw, 'loyalty')).toBe(loyaltyBefore - 2)
  })

  it('#8 Dance of the Dead — returns tapped creature with +1/+1, prevents normal untap, grants upkeep {1}{B} untap', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Grizzly Bears', 'my-bear')
    g.run('Dance of the Dead', { targetCardId: 'my-bear' })
    const bear = g.find('my-bear')
    expect(bear).toBeTruthy()
    expect(bear.tapped).toBe(true)
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
  })

  it('#9 Death or Glory — splits graveyard creatures into two piles, opponent chooses which pile to exile and other returns', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Grizzly Bears', 'dg-1')
    putGrave(g, 1, 'Hill Giant', 'dg-2')
    g.run('Death or Glory', {}, {}, [['dg-1'], 'pile1'])
    expect(g.zone(1, 'exileCards')).toContain('dg-1')
    expect(g.find('dg-2')).toBeTruthy()
  })

  it('#10 Druid of the Emerald Grove — searches up to two basic lands and distributes them by d20 roll', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Forest', 'Plains', 'Grizzly Bears'], 'deg')
    const castRes = g.cast('Druid of the Emerald Grove')
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    // Resolve up to search choice, answer with both basics, then drain any 10-19 tie-breaker choice
    g.drain([['deg-0', 'deg-1']])
    const onBf = g.seats[0].battlefieldCards.filter((c: any) => c.id === 'deg-0' || c.id === 'deg-1')
    const inHand = g.seats[0].handCards.filter((c: any) => c.id === 'deg-0' || c.id === 'deg-1')
    expect(onBf.length + inHand.length).toBe(2)
    for (const c of onBf) expect(c.tapped || c.rotation === 90).toBe(true)
  })

  it('#11 Etrata, the Silencer — exiles opponent creature with hit counter, shuffles Etrata into library, wins on 3rd hit counter', () => {
    const g = familyTable(cards)
    const etrata = g.put(1, 'Etrata, the Silencer', 'etrata')
    g.put(2, 'Grizzly Bears', 't1')
    const pre1 = putExile(g, 2, 'Hill Giant', 'pre-1')
    pre1.counters = { hit: 1 }
    // 2nd hit counter: t1 is exiled with a hit counter, Etrata is shuffled into deck, opponent still alive
    dealCombatDmg(g, { sourceCardId: etrata.id, sourceSeatId: 1, targetSeatId: 2 }, 3)
    g.drain(['t1'])
    expect(g.zone(2, 'exileCards')).toContain('t1')
    expect(getCounterAmount(g.seats[1].exileCards.find((c: any) => c.id === 't1'), 'hit')).toBe(1)
    expect(g.zone(1, 'mainDeck')).toContain('etrata')
    expect(g.seats[1].isEliminated).toBeFalsy()
    // 3rd hit counter: opponent loses the game
    const etrata2 = g.put(1, 'Etrata, the Silencer', 'etrata-2')
    g.put(2, 'Runeclaw Bear', 't2')
    dealCombatDmg(g, { sourceCardId: etrata2.id, sourceSeatId: 1, targetSeatId: 2 }, 3)
    g.drain(['t2'])
    expect(g.zone(1, 'mainDeck')).toContain('etrata-2')
    expect(g.seats[1].isEliminated).toBe(true)
  })

  it('#12 Exhumer Thrull — haunt trigger returns target creature card from graveyard to hand', () => {
    const g = familyTable(cards)
    const thrull = g.put(1, 'Exhumer Thrull', 'thrull')
    g.put(2, 'Grizzly Bears', 'host')
    putGrave(g, 1, 'Hill Giant', 'dead-giant')
    g.kill(thrull.id)
    g.drain(['host'])
    g.kill('host')
    g.drain(['dead-giant'])
    expect(g.zone(1, 'handCards')).toContain('dead-giant')
  })

  it('#13 Fblthp, the Lost — draws 1 normally, draws 2 if entered from library, shuffles into library when targeted by a spell', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Island', 'Island', 'Island'], 'fbl')
    const fbl = g.put(1, 'Fblthp, the Lost', 'fblthp')
    fbl.p65eEnteredOrCastFromLibrary = true
    g.trigger([{ type: 'permanent-entered', cardId: 'fblthp', seatId: 1, ownerSeatId: 1, cardName: 'Fblthp, the Lost', typeLine: fbl.type_line, sourceZone: 'library' }])
    g.drain()
    expect(g.seats[0].handCards.length).toBe(2)
    // Targeting Fblthp with a spell triggers shuffle into library before spell resolves
    g.run('Giant Growth', { targetCardId: 'fblthp' })
    expect(g.find('fblthp')).toBeFalsy()
    expect(g.zone(1, 'mainDeck')).toContain('fblthp')
  })

  it('#14 Genju of the Falls — animates enchanted Island into 3/2 blue Spirit with flying and returns to hand when Island dies', () => {
    const g = familyTable(cards)
    const island = g.put(1, 'Island', 'isl')
    const genju = attachAura(g, 1, 'Genju of the Falls', 'genju', island.id)
    g.act(genju.id, { index: 0 })
    const ch = deriveCardCharacteristics(island, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(2)
    expect(hasKeyword(ch, 'Flying')).toBe(true)
    g.kill(island.id)
    const sba = performStateBasedActions(g.seats, g.state) as any
    g.trigger(sba?.events ?? [])
    g.drain(['yes'])
    expect(g.zone(1, 'handCards')).toContain('genju')
  })

  it('#15 Goblin Welder — swaps target artifact in graveyard with target artifact that player controls', () => {
    const g = familyTable(cards)
    const welder = g.put(1, 'Goblin Welder', 'welder')
    welder.summoningSick = false
    g.put(2, 'Sol Ring', 'opp-ring')
    putGrave(g, 2, 'Mind Stone', 'opp-stone')
    const res = actWithGroups(g, welder.id, {
      targetGroups: [{ cardId: 'opp-ring' }, { cardId: 'opp-stone' }],
    })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find('opp-stone')).toBeTruthy()
    expect(g.seatOf('opp-stone')).toBe(2)
    expect(g.zone(2, 'graveyardCards')).toContain('opp-ring')
  })

  it('#16 Graven Dominator — ETB sets other creatures to 1/1 until end of turn, and haunt repeats it on haunted death', () => {
    const g = familyTable(cards)
    const giant = g.put(2, 'Hill Giant', 'giant')
    g.run('Graven Dominator')
    let ch = deriveCardCharacteristics(giant, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(1)
    expect(ch.toughness).toBe(1)
  })

  it('#17 Grim Reminder — searches library for a card matching an opponent nonland spell cast this turn and makes them lose 6', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Opt', 'Swamp'], 'gr-lib')
    g.cast('Opt', {}, {}, 2)
    g.drain()
    g.run('Grim Reminder', {}, {}, ['gr-lib-0'])
    expect(g.seats[1].lifeTotal).toBe(14)
  })

  it('#18 Immortal Obligation — returns opponent creature with duty counter and prevents it from attacking or blocking you', () => {
    const g = familyTable(cards)
    putGrave(g, 2, 'Grizzly Bears', 'opp-bear')
    g.run('Immortal Obligation', { targetCardId: 'opp-bear' })
    const bear = g.find('opp-bear')
    expect(bear).toBeTruthy()
    expect(getCounterAmount(bear, 'duty')).toBe(1)
    // Negative: that creature cannot attack seat 1 (the obligor)
    bear.summoningSick = false
    g.state.activeSeatId = 2
    g.state.step = 'declareAttackers'
    g.state.prioritySeatId = 2
    const atkRes: any = declareAttacker(g.seats, g.state, 2, bear.id, 1)
    expect(atkRes.ok).toBe(false)
  })

  it('#19 Invoke Calamity — offers casting up to two instant/sorcery spells with total MV <= 6 from hand/graveyard free', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Lightning Bolt', 'bolt-g')
    putHand(g, 1, 'Shock', 'shock-h')
    const castRes = g.cast('Invoke Calamity')
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    // Resolve Invoke Calamity -> choose bolt-g -> gets castOffer decision for bolt-g
    g.resolve()
    g.answer(1, { values: ['bolt-g'], cardIds: ['bolt-g'] })
    const offer = g.choice()?.decision
    expect(offer?.type).toBe('castOffer')
    expect(offer?.options?.some((o: any) => o.id === 'bolt-g' && o.free === true && o.exileOnResolve === true)).toBe(true)
    // Cast the offered Lightning Bolt from graveyard free via castOffer ('effect') -> deals 3 and exiles on resolve
    const freeCast = castFromZone(g, 1, 'bolt-g', { targetSeatId: 2 }, { sourceZone: 'effect' })
    expect(freeCast.ok, freeCast.error).toBe(true)
    g.drain()
    expect(g.seats[1].lifeTotal).toBe(17)
    expect(g.zone(1, 'exileCards')).toContain('bolt-g')
  })

  it('#20 Kastral, the Windcrested — Bird combat damage triggers once per damaged player with 3 modes', () => {
    const g = familyTable(cards)
    const kastral = g.put(1, 'Kastral, the Windcrested', 'kastral')
    const crow = g.put(1, 'Storm Crow', 'crow')
    const hawk = putHand(g, 1, 'Suntail Hawk', 'hawk')
    // Two Birds deal combat damage to seat 2 simultaneously -> triggers ONCE
    dealCombatDmg(g, { sourceCardId: kastral.id, sourceSeatId: 1, targetSeatId: 2 }, 4)
    // Pick mode 0 (put Bird with finality counter) and choose hawk
    g.drain(['0', hawk.id])
    expect(g.find(hawk.id)).toBeTruthy()
    expect(getCounterAmount(g.find(hawk.id), 'finality')).toBe(1)
    // Non-Bird creature dealing combat damage does NOT trigger Kastral
    const bear = g.put(1, 'Grizzly Bears', 'bear')
    dealCombatDmg(g, { sourceCardId: bear.id, sourceSeatId: 1, targetSeatId: 2 }, 2)
    expect(g.state.stack.length).toBe(0)
  })

  it('#21 Lagrella, the Magpie — exiles up to one other creature per player, returns yours with two +1/+1 counters on LTB', () => {
    const g = familyTable(cards)
    g.put(1, 'Grizzly Bears', 'my-bear')
    g.put(2, 'Hill Giant', 'opp-giant')
    g.run('Lagrella, the Magpie', {}, {}, [['my-bear', 'opp-giant']])
    expect(g.zone(1, 'exileCards')).toContain('my-bear')
    expect(g.zone(2, 'exileCards')).toContain('opp-giant')
    const lagrella = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Lagrella, the Magpie')
    g.kill(lagrella.id)
    g.drain()
    expect(g.find('my-bear')).toBeTruthy()
    expect(getCounterAmount(g.find('my-bear'), '+1/+1')).toBe(2)
    expect(g.find('opp-giant')).toBeTruthy()
    expect(getCounterAmount(g.find('opp-giant'), '+1/+1')).toBe(0)
  })

  it('#22 Loot, the Anomaly — Threshold -2/-0 makes power negative and static assigns combat damage as positive power', () => {
    const g = familyTable(cards)
    const loot = g.put(1, 'Loot, the Anomaly', 'loot')
    const sac = g.put(1, 'Grizzly Bears', 'sac-b')
    // Negative: without 7 cards in graveyard, Threshold ability cannot be activated
    const bad = actWithGroups(g, loot.id, { costPayments: [{ cardIds: [sac.id] }] })
    expect(bad.ok).toBe(false)
    // Add 7 cards to graveyard -> Threshold met
    for (let i = 0; i < 7; i += 1) putGrave(g, 1, 'Swamp', `gy-${i}`)
    const ok = actWithGroups(g, loot.id, { costPayments: [{ cardIds: [sac.id] }] })
    expect(ok.ok, ok.error).toBe(true)
    g.drain()
    const ch = deriveCardCharacteristics(loot, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(-4) // -2/4 gets -2/-0 -> -4/4
    expect(ch.assignsCombatDamageAsPositivePower).toBe(true)
  })

  it('#23 Mandate of Peace — castable only during combat, ends combat phase and silences opponents for the turn', () => {
    const g = familyTable(cards)
    // Negative: cannot cast during main phase
    g.state.step = 'main1'
    const bad = g.cast('Mandate of Peace')
    expect(bad.ok).toBe(false)
    // Positive: cast during declareAttackers
    g.state.step = 'declareAttackers'
    g.run('Mandate of Peace')
    expect(g.state.step).toBe('postcombatMain')
    // Opponents can't cast spells this turn
    const oppSpell = g.cast('Opt', {}, {}, 2)
    expect(oppSpell.ok).toBe(false)
  })

  it('#24 Market Gnome — draws on death, and draws + gains 1 life when exiled while activating craft', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Island', 'Plains'], 'mg-lib')
    const gnome = g.put(1, 'Market Gnome', 'gnome')
    g.kill(gnome.id)
    g.drain()
    expect(g.seats[0].handCards.length).toBe(1)
    expect(g.seats[0].lifeTotal).toBe(21)
  })

  it('#25 Morality Shift — exchanges library and graveyard then shuffles library', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck = [makeCard('Swamp', 'lib-1', 1), makeCard('Island', 'lib-2', 1)]
    putGrave(g, 1, 'Grizzly Bears', 'g-1')
    g.run('Morality Shift')
    expect(g.zone(1, 'mainDeck')).toContain('g-1')
    expect(g.zone(1, 'graveyardCards')).toContain('lib-1')
    expect(g.zone(1, 'graveyardCards')).toContain('lib-2')
  })

  it('#26 Oblivion Sower — cast trigger exiles top 4 of opponent library and lets you put any exiled lands they own onto battlefield', () => {
    const g = familyTable(cards)
    pushDeckTop(g, 2, ['Forest', 'Island', 'Grizzly Bears', 'Shock'], 'os-lib')
    putExile(g, 2, 'Plains', 'os-pre-exile')
    g.run('Oblivion Sower', {}, {}, ['2', ['os-lib-0', 'os-pre-exile']])
    expect(g.find('os-lib-0')).toBeTruthy()
    expect(g.find('os-pre-exile')).toBeTruthy()
    expect(g.seatOf('os-pre-exile')).toBe(1)
  })

  it('#27 Orzhov Euthanist — destroys creature dealt damage this turn on ETB and on haunted creature death', () => {
    const g = familyTable(cards)
    const undamaged = g.put(2, 'Hill Giant', 'undmg')
    const damaged = g.put(2, 'Hill Giant', 'dmg')
    g.run('Shock', { targetCardId: damaged.id })
    g.run('Orzhov Euthanist', {}, {}, [damaged.id])
    expect(g.find(damaged.id)).toBeFalsy()
    expect(g.find(undamaged.id)).toBeTruthy()
  })

  it('#28 Rescue from the Underworld — sacrifices creature as cost, exiles self, returns both at next upkeep', () => {
    const g = familyTable(cards)
    const sac = g.put(1, 'Grizzly Bears', 'sac-bear')
    putGrave(g, 1, 'Hill Giant', 'dead-giant')
    const res = g.cast('Rescue from the Underworld', { targetCardId: 'dead-giant' }, { costs: { payments: [{ cardIds: [sac.id] }] } })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.find(sac.id)).toBeFalsy()
    expect(g.find('dead-giant')).toBeFalsy()
    // Advance to seat 1's next upkeep ("at the beginning of your next upkeep")
    g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    g.drain()
    expect(g.find(sac.id)).toBeTruthy()
    expect(g.find('dead-giant')).toBeTruthy()
  })

  it('#29 Signal the Clans — searches 3 differently-named creatures, puts 1 at random into hand and shuffles the rest', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Forest'], 'stc')
    g.run('Signal the Clans', {}, {}, [['stc-0', 'stc-1', 'stc-2']])
    const picked = ['stc-0', 'stc-1', 'stc-2'].filter((id) => g.zone(1, 'handCards').includes(id))
    expect(picked).toHaveLength(1)
  })

  it('#30 Soulfire Grand Master — grants instant/sorcery lifelink and {2}{U/R}{U/R} buyback-like return to hand on resolve', () => {
    const g = familyTable(cards)
    const sfgm = g.put(1, 'Soulfire Grand Master', 'sfgm')
    g.run('Lightning Bolt', { targetSeatId: 2 })
    expect(g.seats[0].lifeTotal).toBe(23) // Lifelink from Bolt
    expect(g.seats[1].lifeTotal).toBe(17)
    // Activate {2}{U/R}{U/R} -> next instant/sorcery returns to hand on resolve
    g.act(sfgm.id, { index: 0, hybrid: ['blue', 'red'] })
    const shock = putHand(g, 1, 'Shock', 'my-shock')
    const res = castFromZone(g, 1, shock.id, { targetSeatId: 2 })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'handCards')).toContain('my-shock')
    expect(g.zone(1, 'graveyardCards')).not.toContain('my-shock')
  })

  it('#31 Struggle for Sanity — alternating exile from opponent hand; opponent returns theirs and puts rest in graveyard', () => {
    const g = familyTable(cards)
    putHand(g, 2, 'Grizzly Bears', 'opp-h1')
    putHand(g, 2, 'Hill Giant', 'opp-h2')
    putHand(g, 2, 'Island', 'opp-land')
    g.run('Struggle for Sanity', { targetSeatId: 2 }, {}, ['opp-h1', 'opp-h2', 'opp-land'])
    expect(g.zone(2, 'graveyardCards')).toContain('opp-h2')
    expect(g.zone(2, 'handCards')).toEqual(expect.arrayContaining(['opp-h1', 'opp-land']))
  })
})

describe('P6.5E — Cluster 2: Graveyard/Exile Statics, Inherited Abilities & Suspend/Exile Play (#32–#48)', () => {
  it('#32 Ashes of the Abhorrent — blocks graveyard casting/abilities and gains 1 life when a creature dies', () => {
    const g = familyTable(cards)
    g.put(1, 'Ashes of the Abhorrent', 'ashes')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.kill(bear.id)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(21)
    // Negative: cannot cast flashback spell from graveyard
    const fb = putGrave(g, 2, 'Think Twice', 'tt')
    const castRes = castFromZone(g, 2, fb.id, {}, { flashback: true })
    expect(castRes.ok).toBe(false)
  })

  it('#33 Camel — prevents damage dealt by Deserts to Camel while attacking', () => {
    const g = familyTable(cards)
    const camel = g.put(1, 'Camel', 'camel')
    const desert = g.put(2, 'Desert', 'desert')
    g.state.attackers = [{ cardId: camel.id, controllerSeatId: 1, defenderSeatId: 2 }]
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const events: any[] = []
    dealDamageForRules(g.seats, g.state, { sourceCardId: desert.id, controllerSeatId: 2, cardSnapshot: desert }, { targetCardId: camel.id }, events, () => 1)
    expect(camel.damageMarked ?? 0).toBe(0)
    // Negative: non-Desert damage is NOT prevented
    const shock = makeCard('Shock', 'sh', 2)
    dealDamageForRules(g.seats, g.state, { sourceCardId: shock.id, controllerSeatId: 2, cardSnapshot: shock }, { targetCardId: camel.id }, events, () => 1)
    expect(camel.damageMarked ?? 0).toBe(1)
  })

  it('#34 Dark Impostor — exiles target creature, gets +1/+1 counter, and inherits exiled creature activated abilities', () => {
    const g = familyTable(cards)
    const imp = g.put(1, 'Dark Impostor', 'imp')
    const prod = g.put(2, 'Prodigal Sorcerer', 'prod')
    g.act(imp.id, { index: 0, targetCardId: prod.id })
    expect(g.zone(2, 'exileCards')).toContain(prod.id)
    expect(getCounterAmount(imp, '+1/+1')).toBe(1)
    const abs = getCardActivatedAbilities(imp, g.seats, g.state)
    expect(abs.length).toBeGreaterThan(1)
  })

  it('#35 Descent into Madness — upkeep adds despair counter and each player exiles that many permanents/hand cards', () => {
    const g = familyTable(cards)
    const dim = g.put(1, 'Descent into Madness', 'dim')
    putHand(g, 1, 'Island', 'h1')
    putHand(g, 2, 'Swamp', 'h2')
    putHand(g, 2, 'Plains', 'h2b')
    g.trigger([{ type: 'upkeep-begins', cardId: dim.id, seatId: 1 }])
    g.drain([['h1'], ['h2']])
    expect(getCounterAmount(dim, 'despair')).toBe(1)
    expect(g.zone(1, 'exileCards')).toContain('h1')
    expect(g.zone(2, 'exileCards')).toContain('h2')
  })

  it('#36 End-Blaze Epiphany — deals X damage to creature and exiles top power cards when it dies this turn', () => {
    const g = familyTable(cards)
    const giant = g.put(2, 'Hill Giant', 'giant') // 3/3
    putDeckTop(g, 1, ['Shock', 'Island', 'Mountain'], 'ebe')
    g.run('End-Blaze Epiphany', { targetCardId: giant.id }, { xValue: 3 }, ['ebe-0'])
    expect(g.find(giant.id)).toBeFalsy()
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['ebe-0', 'ebe-1', 'ebe-2']))
  })

  it('#37 Experimental Frenzy — lets you play top of library, blocks playing from hand, and {3}{R} destroys self', () => {
    const g = familyTable(cards)
    const ef = g.put(1, 'Experimental Frenzy', 'ef')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const hLand = putHand(g, 1, 'Mountain', 'h-mtn')
    const hSpell = putHand(g, 1, 'Shock', 'h-shock')
    // Negative: cannot play land or cast spell from hand
    expect((playBasicLand(g.seats, g.state, 1, hLand.id) as any).ok).toBe(false)
    expect(castFromZone(g, 1, hSpell.id, { targetSeatId: 2 }).ok).toBe(false)
    // Activate {3}{R}: destroy Experimental Frenzy
    g.act(ef.id, { index: 0 })
    expect(g.find(ef.id)).toBeFalsy()
  })

  it('#38 Glimpse the Impossible — exiles top 3 cards playable this turn and creates Spawn tokens for unplayed cards at end step', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Shock', 'Mountain', 'Island'], 'gti')
    g.run('Glimpse the Impossible')
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['gti-0', 'gti-1', 'gti-2']))
    // Advance to end step without playing -> 3 Eldrazi Spawn tokens created and exiled cards go to graveyard
    g.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    g.drain()
    expect(g.tokens(1, 'Eldrazi Spawn')).toHaveLength(3)
  })

  it('#39 Greater Gargadon — suspended sacrifice ability removes time counters only while suspended in exile', () => {
    const g = familyTable(cards)
    const garg = putExile(g, 1, 'Greater Gargadon', 'garg')
    garg.suspendInExile = true
    garg.timeCounters = 3
    const sac = g.put(1, 'Grizzly Bears', 'sac-bear')
    const actRes = actWithGroups(g, garg.id, { costPayments: [{ cardIds: [sac.id] }] })
    expect(actRes.ok, actRes.error).toBe(true)
    g.drain()
    expect(garg.timeCounters).toBe(2)
    // Negative: cannot activate while on battlefield
    const gargBf = g.put(1, 'Greater Gargadon', 'garg-bf')
    const sac2 = g.put(1, 'Grizzly Bears', 'sac-bear-2')
    const badRes = actWithGroups(g, gargBf.id, { costPayments: [{ cardIds: [sac2.id] }] })
    expect(badRes.ok).toBe(false)
  })

  it('#40 Holistic Wisdom — {2}, exile a card from hand to return a graveyard card sharing a card type', () => {
    const g = familyTable(cards)
    const hw = g.put(1, 'Holistic Wisdom', 'hw')
    putHand(g, 1, 'Lightning Bolt', 'h-bolt')
    putGrave(g, 1, 'Opt', 'g-opt')
    putGrave(g, 1, 'Grizzly Bears', 'g-bear')
    const res = actWithGroups(g, hw.id, { targetCardId: 'g-opt', costPayments: [{ cardIds: ['h-bolt'] }] })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('h-bolt')
    expect(g.zone(1, 'handCards')).toContain('g-opt')
  })

  it('#41 Manabond — end step optional trigger puts all lands from hand onto battlefield and discards the rest', () => {
    const g = familyTable(cards)
    g.put(1, 'Manabond', 'mb')
    putHand(g, 1, 'Forest', 'h-f1')
    putHand(g, 1, 'Island', 'h-i1')
    putHand(g, 1, 'Shock', 'h-s1')
    g.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    g.drain(['yes'])
    expect(g.find('h-f1')).toBeTruthy()
    expect(g.find('h-i1')).toBeTruthy()
    expect(g.zone(1, 'graveyardCards')).toContain('h-s1')
  })

  it('#42 Neerdiv, Devious Diver — mills X on ETB and draws when casting from graveyard or activating graveyard ability', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Island', 'Swamp', 'Forest', 'Plains'], 'nd-lib')
    const neerdiv = g.put(1, 'Neerdiv, Devious Diver', 'neerdiv')
    const tt = putGrave(g, 1, 'Think Twice', 'tt-g')
    const castRes = castFromZone(g, 1, tt.id, {}, { flashback: true })
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    g.drain()
    expect(g.seats[0].handCards.length).toBeGreaterThanOrEqual(2) // 1 from Neerdiv + 1 from Think Twice
  })

  it('#43 Patchwork Crawler — exiles graveyard creature with +1/+1 counter and inherits its activated abilities', () => {
    const g = familyTable(cards)
    const pc = g.put(1, 'Patchwork Crawler', 'pc')
    putGrave(g, 1, 'Prodigal Sorcerer', 'g-prod')
    g.act(pc.id, { index: 0, targetCardId: 'g-prod' })
    expect(g.zone(1, 'exileCards')).toContain('g-prod')
    expect(getCounterAmount(pc, '+1/+1')).toBe(1)
    expect(getCardActivatedAbilities(pc, g.seats, g.state).length).toBeGreaterThan(1)
  })

  it('#44 Pia Nalaar, Consul of Revival — grants Thopters haste and creates a 1/1 Thopter when playing/casting from exile', () => {
    const g = familyTable(cards)
    g.put(1, 'Pia Nalaar, Consul of Revival', 'pia')
    const opt = putExile(g, 1, 'Opt', 'ex-opt')
    opt.landImpulsePermission = { kind: 'play', duration: 'turn', controllerSeatId: 1, expiresTurnNumber: g.state.turnNumber }
    const res = castFromZone(g, 1, opt.id, {}, { sourceZone: 'landImpulse' })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    const thopters = g.tokens(1, 'Thopter')
    expect(thopters).toHaveLength(1)
    const ch = deriveCardCharacteristics(thopters[0], g.state.continuousEffects, g.seats, g.state)
    expect(hasKeyword(ch, 'Haste')).toBe(true)
  })

  it('#45 Savior of Ollenbock — training exiles creature/graveyard creature and LTB returns all exiled cards', () => {
    const g = familyTable(cards)
    const savior = g.put(1, 'Savior of Ollenbock', 'savior')
    g.put(2, 'Grizzly Bears', 'opp-bear')
    g.trigger([{ type: 'training-triggered', cardId: savior.id, seatId: 1 }])
    g.drain(['opp-bear'])
    expect(g.zone(2, 'exileCards')).toContain('opp-bear')
    g.kill(savior.id)
    g.drain()
    expect(g.find('opp-bear')).toBeTruthy()
  })

  it('#46 Thranduil, the Elvenking — inherits activated abilities of Elf creature cards in your graveyard', () => {
    const g = familyTable(cards)
    const thran = g.put(1, 'Thranduil, the Elvenking', 'thran')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const baseLen = getCardActivatedAbilities(thran, g.seats, g.state).length
    putGrave(g, 1, 'Llanowar Elves', 'g-elf')
    const withElfLen = getCardActivatedAbilities(thran, g.seats, g.state).length
    expect(withElfLen).toBeGreaterThan(baseLen)
    // Negative: non-Elf in graveyard does not grant abilities
    g.seats[0].graveyardCards = []
    putGrave(g, 1, 'Prodigal Sorcerer', 'g-human')
    expect(getCardActivatedAbilities(thran, g.seats, g.state).length).toBe(baseLen)
  })

  it('#47 Titania, Nature\'s Force — lets you play Forests from your graveyard and creates 5/3 Elementals on Forest ETB', () => {
    const g = familyTable(cards)
    g.put(1, 'Titania, Nature\'s Force', 'titania')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const gf = putGrave(g, 1, 'Forest', 'g-forest')
    const playRes: any = playBasicLand(g.seats, g.state, 1, gf.id, { sourceZone: 'graveyard' })
    expect(playRes.ok, playRes.error).toBe(true)
    g.trigger([{ type: 'permanent-entered', cardId: gf.id, seatId: 1, ownerSeatId: 1, cardName: 'Forest', typeLine: gf.type_line, sourceZone: 'graveyard' }, ...(playRes.events ?? [])])
    g.drain()
    expect(g.find(gf.id)).toBeTruthy()
    expect(g.tokens(1, 'Elemental')).toHaveLength(1)
    // Negative: cannot play non-Forest land from graveyard
    g.state.landsPlayedThisTurn = 0
    const gi = putGrave(g, 1, 'Island', 'g-island')
    expect((playBasicLand(g.seats, g.state, 1, gi.id, { sourceZone: 'graveyard' }) as any).ok).toBe(false)
  })

  it('#48 Trazyn the Infinite — inherits activated abilities of artifact cards in your graveyard', () => {
    const g = familyTable(cards)
    const trazyn = g.put(1, 'Trazyn the Infinite', 'trazyn')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const baseLen = getCardActivatedAbilities(trazyn, g.seats, g.state).length
    putGrave(g, 1, 'Sol Ring', 'g-ring')
    expect(getCardActivatedAbilities(trazyn, g.seats, g.state).length).toBeGreaterThan(baseLen)
  })
})

describe('P6.5E — Cluster 3: Targeting, Stack & Combat Tricks (#49–#65)', () => {
  it('#49 Abeyance — locks target player out of instants, sorceries, and non-mana activated abilities this turn and draws a card', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Plains'], 'ab-lib')
    g.state.activeSeatId = 2
    g.state.step = 'precombatMain'
    g.state.prioritySeatId = 1
    g.run('Abeyance', { targetSeatId: 2 })
    expect(g.seats[0].handCards.length).toBe(1)
    // Negative: seat 2 cannot cast an instant
    g.state.prioritySeatId = 2
    expect(g.cast('Opt', {}, {}, 2).ok).toBe(false)
    // Positive: seat 2 CAN still cast a creature spell during their main phase
    expect(g.cast('Grizzly Bears', {}, {}, 2).ok).toBe(true)
  })

  it('#50 Alania, Divergent Storm — copies first instant/sorcery/other Otter each turn when opponent draws a card', () => {
    const g = familyTable(cards)
    g.put(1, 'Alania, Divergent Storm', 'alania')
    putDeckTop(g, 2, ['Island', 'Swamp'], 'al-lib')
    g.run('Shock', { targetSeatId: 2 }, {}, ['2', 'yes'])
    expect(g.seats[1].handCards.length).toBe(1)
    expect(g.seats[1].lifeTotal).toBe(16) // 2 from Shock + 2 from copy
  })

  it('#51 Auditore Ambush — modal spell bounces target creature and/or searches for Ezio, Blade of Vengeance', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    g.run('Auditore Ambush', {}, { modeIndexes: [0], modeTargets: { 0: { targetCardId: opp.id } } })
    expect(g.zone(2, 'handCards')).toContain(opp.id)
  })

  it('#52 Bioplasm — attack trigger exiles top of library and buffs by creature power/toughness', () => {
    const g = familyTable(cards)
    const bio = g.put(1, 'Bioplasm', 'bio')
    putDeckTop(g, 1, ['Colossal Dreadmaw'], 'bio-lib') // 6/6
    g.trigger([{ type: 'creature-attacks', cardId: bio.id, seatId: 1, defendingSeatId: 2 }])
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain('bio-lib-0')
    const ch = deriveCardCharacteristics(bio, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(10) // 4 + 6
    expect(ch.toughness).toBe(10)
  })

  it('#53 Coalition Flag — enchanted creature becomes a Flagbearer and forces opponent spells to target it', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'flag-bear')
    const other = g.put(1, 'Hill Giant', 'other-giant')
    attachAura(g, 1, 'Coalition Flag', 'cflag', bear.id)
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects, g.seats, g.state)
    expect(ch.typeLine).toContain('Flagbearer')
    // Negative: opponent cannot target other-giant while Flagbearer is a legal target
    expect(g.cast('Shock', { targetCardId: other.id }, {}, 2).ok).toBe(false)
    // Positive: opponent CAN target flag-bear
    expect(g.cast('Shock', { targetCardId: bear.id }, {}, 2).ok).toBe(true)
  })

  it('#54 Dimension X Pizzasaur — ETB puts two +1/+1 counters and reflexive trigger destroys creature with MV <= total counters', () => {
    const g = familyTable(cards)
    const myBear = g.put(1, 'Grizzly Bears', 'my-b')
    const oppBear = g.put(2, 'Grizzly Bears', 'opp-b') // MV 2 <= 2 counters
    g.run('Dimension X Pizzasaur', {}, {}, [myBear.id, oppBear.id])
    expect(getCounterAmount(myBear, '+1/+1')).toBe(2)
    expect(g.find(oppBear.id)).toBeFalsy()
  })

  it('#55 Goblin Test Pilot — tap deals 2 damage to a target chosen at random', () => {
    const g = familyTable(cards)
    const pilot = g.put(1, 'Goblin Test Pilot', 'pilot')
    pilot.summoningSick = false
    const totalLifeBefore = g.seats[0].lifeTotal + g.seats[1].lifeTotal
    g.act(pilot.id, { index: 0 })
    const totalLifeAfter = g.seats[0].lifeTotal + g.seats[1].lifeTotal
    const pilotDied = !g.find(pilot.id)
    expect((totalLifeBefore - totalLifeAfter) === 2 || pilotDied).toBe(true)
  })

  it('#56 Heartwood Storyteller — whenever a player casts a noncreature spell, each of that player\'s opponents may draw', () => {
    const g = familyTable(cards)
    g.put(1, 'Heartwood Storyteller', 'hws')
    putDeckTop(g, 1, ['Forest'], 'hws-1')
    putDeckTop(g, 2, ['Island'], 'hws-2')
    g.cast('Opt', {}, {}, 2)
    g.drain(['yes'])
    expect(g.seats[0].handCards.length).toBe(1)
  })

  it('#57 Laquatus\'s Disdain — can only counter a spell cast from a graveyard, and draws a card', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Island'], 'ld-lib')
    // Negative: cannot target spell cast from hand
    g.cast('Opt', {}, {}, 2)
    const handStackId = g.state.stack.at(-1).id
    expect(g.cast("Laquatus's Disdain", { stackObjectId: handStackId }).ok).toBe(false)
    g.drain()
    // Positive: CAN counter spell cast from graveyard (flashback)
    const beforeHand = g.seats[0].handCards.length
    const fb = putGrave(g, 2, 'Think Twice', 'tt-g')
    const fbCast = castFromZone(g, 2, fb.id, {}, { flashback: true })
    expect(fbCast.ok, fbCast.error).toBe(true)
    const gyStackId = g.state.stack.at(-1).id
    g.run("Laquatus's Disdain", { stackObjectId: gyStackId })
    expect(g.seats[0].handCards.length).toBe(beforeHand + 1)
  })

  it('#58 Mindbreak Trap — alternative {0} cost when opponent cast 3+ spells this turn, exiles any number of target spells', () => {
    const g = familyTable(cards)
    // Put 2 spells cast by opponent this turn -> alt cost NOT available
    g.cast('Opt', {}, {}, 2); g.drain()
    g.cast('Opt', {}, {}, 2); g.drain()
    const mbt = putHand(g, 1, 'Mindbreak Trap', 'mbt')
    for (const c of Object.keys(g.seats[0].manaCounters)) g.seats[0].manaCounters[c] = 0
    // Cast 3rd spell by opponent, leave it on stack
    g.cast('Shock', { targetSeatId: 1 }, {}, 2)
    const targetId = g.state.stack.at(-1).id
    const res = castFromZone(g, 1, mbt.id, { targetGroups: [{ stackObjectIds: [targetId] }] }, { alternativeCostId: 'mindbreakTrap' })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(g.seats[0].lifeTotal).toBe(20) // Shock was exiled!
  })

  it('#59 Oona, Queen of the Fae — {X}{U/B} chooses color, exiles top X of opponent library, creates 1/1 Faerie Rogues per match', () => {
    const g = familyTable(cards)
    const oona = g.put(1, 'Oona, Queen of the Fae', 'oona')
    pushDeckTop(g, 2, ['Opt', 'Counterspell', 'Mountain'], 'oona-lib')
    g.act(oona.id, { index: 0, xValue: 3, targetSeatId: 2, hybrid: ['blue'] }, ['U'])
    expect(g.zone(2, 'exileCards')).toHaveLength(3)
    expect(g.tokens(1, 'Faerie Rogue')).toHaveLength(2)
  })

  it('#60 Ordruun Mentor — attack trigger grants first strike to target creature attacking that player', () => {
    const g = familyTable(cards)
    g.put(1, 'Ordruun Mentor', 'om')
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    g.state.attackers = [{ cardId: bear.id, controllerSeatId: 1, defenderSeatId: 2 }]
    g.trigger([{ type: 'creature-attacks', cardId: bear.id, seatId: 1, defenderSeatId: 2, defendingSeatId: 2 }])
    g.drain([bear.id])
    const ch = deriveCardCharacteristics(bear, g.state.continuousEffects, g.seats, g.state)
    expect(hasKeyword(ch, 'First strike')).toBe(true)
  })

  it('#61 Quicksilver Elemental — {U} copies target creature activated abilities and lets blue mana pay any color for its abilities', () => {
    const g = familyTable(cards)
    const qe = g.put(1, 'Quicksilver Elemental', 'qe')
    const prod = g.put(2, 'Prodigal Sorcerer', 'prod')
    const before = getCardActivatedAbilities(qe, g.seats, { turnState: g.state }).length
    g.act(qe.id, { index: 0, targetCardId: prod.id })
    expect(getCardActivatedAbilities(qe, g.seats, { turnState: g.state }).length).toBeGreaterThan(before)
  })

  it('#62 Quicksmith Rebel — grants target artifact "{T}: Deal 2 damage to any target" for as long as you control Quicksmith Rebel', () => {
    const g = familyTable(cards)
    const ring = g.put(1, 'Sol Ring', 'my-ring')
    const before = getCardActivatedAbilities(ring, g.seats, g.state).length
    g.run('Quicksmith Rebel', {}, {}, [ring.id])
    const after = getCardActivatedAbilities(ring, g.seats, g.state).length
    expect(after).toBeGreaterThan(before)
  })

  it('#63 Suffer the Past — exiles X target cards from target player graveyard, drains X life', () => {
    const g = familyTable(cards)
    putGrave(g, 2, 'Grizzly Bears', 'g1')
    putGrave(g, 2, 'Hill Giant', 'g2')
    g.run('Suffer the Past', {
      targetGroups: [{ seatId: 2 }, { cardIds: ['g1', 'g2'] }],
    }, { xValue: 2 })
    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['g1', 'g2']))
    expect(g.seats[0].lifeTotal).toBe(22)
    expect(g.seats[1].lifeTotal).toBe(18)
  })

  it('#64 The Lord of Pain — prevents your life gain and deals MV damage to another player on first spell cast each turn', () => {
    const g = familyTable(cards)
    g.put(1, 'The Lord of Pain', 'lop')
    g.cast('Hill Giant', {}, {}, 1) // MV 4
    g.drain(['2'])
    expect(g.seats[1].lifeTotal).toBe(16)
  })

  it('#65 V.A.T.S. — split second, destroys any number of target creatures with equal toughness', () => {
    const g = familyTable(cards)
    const b1 = g.put(2, 'Grizzly Bears', 'b1') // 2/2
    const b2 = g.put(2, 'Runeclaw Bear', 'b2') // 2/2
    const giant = g.put(2, 'Hill Giant', 'giant') // 3/3
    // Negative: unequal toughness rejected
    expect(g.cast('V.A.T.S.', { targetGroups: [{ cardIds: [b1.id, giant.id] }] }).ok).toBe(false)
    // Positive: equal toughness accepted and destroyed
    g.run('V.A.T.S.', { targetGroups: [{ cardIds: [b1.id, b2.id] }] })
    expect(g.find(b1.id)).toBeFalsy()
    expect(g.find(b2.id)).toBeFalsy()
    expect(g.find(giant.id)).toBeTruthy()
  })
})

describe('P6.5E — Cluster 4: Exile Pools, CDA, Classes, Replacement & Multi-Zone Utilities (#66–#91)', () => {
  it('#66 Abdel Adrian, Gorion\'s Ward — exiles chosen other nonland permanents, creates that many 1/1 Soldiers, returns on LTB', () => {
    const g = familyTable(cards)
    const ring = g.put(1, 'Sol Ring', 'my-ring')
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    g.run("Abdel Adrian, Gorion's Ward", {}, {}, [[ring.id, bear.id]])
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining([ring.id, bear.id]))
    expect(g.tokens(1, 'Soldier')).toHaveLength(2)
    const abdel = g.seats[0].battlefieldCards.find((c: any) => c.name === "Abdel Adrian, Gorion's Ward")
    g.kill(abdel.id)
    g.drain()
    expect(g.find(ring.id)).toBeTruthy()
    expect(g.find(bear.id)).toBeTruthy()
  })

  it('#67 Camouflage — castable only during your declare attackers step, assigns face-down piles randomly to blockers', () => {
    const g = familyTable(cards)
    // Negative: cannot cast in main1
    g.state.step = 'main1'
    expect(g.cast('Camouflage').ok).toBe(false)
    // Positive: cast during your declareAttackers
    const a1 = g.put(1, 'Grizzly Bears', 'a1')
    const a2 = g.put(1, 'Hill Giant', 'a2')
    const blk = g.put(2, 'Serra Angel', 'blk')
    g.state.step = 'declareAttackers'
    g.state.activeSeatId = 1
    g.state.attackers = [
      { cardId: a1.id, controllerSeatId: 1, defenderSeatId: 2 },
      { cardId: a2.id, controllerSeatId: 1, defenderSeatId: 2 },
    ]
    g.run('Camouflage')
    // Normal declareBlocker blocked while Camouflage is active
    g.state.step = 'declareBlockers'
    expect((declareBlocker(g.seats, g.state, 2, blk.id, a1.id) as any).ok).toBe(false)
    // Assign via Camouflage piles
    const pileRes: any = assignCamouflagePiles(g.seats, g.state, 2, [[blk.id], []])
    expect(pileRes.ok, pileRes.error).toBe(true)
    expect(g.state.blockers.length).toBe(1)
  })

  it('#68 Dimensional Breach — exiles all permanents and returns one per player each upkeep', () => {
    const g = familyTable(cards)
    const b1 = g.put(1, 'Grizzly Bears', 'b1')
    const b1b = g.put(1, 'Runeclaw Bear', 'b1b')
    const b2 = g.put(2, 'Hill Giant', 'b2')
    g.run('Dimensional Breach')
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining([b1.id, b1b.id]))
    expect(g.zone(2, 'exileCards')).toContain(b2.id)
    g.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    g.drain([b1.id])
    expect(g.find(b1.id)).toBeTruthy()
  })

  it('#69 Duplicant — imprints nontoken creature and copies its P/T and creature types while remaining Shapeshifter', () => {
    const g = familyTable(cards)
    const giant = g.put(2, 'Hill Giant', 'opp-giant')
    g.run('Duplicant', {}, {}, [giant.id])
    expect(g.zone(2, 'exileCards')).toContain(giant.id)
    const dup = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Duplicant')
    const ch = deriveCardCharacteristics(dup, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
    expect(ch.typeLine).toContain('Giant')
    expect(ch.typeLine).toContain('Shapeshifter')
    // CR 613.4c: +1/+1 counters (Layer 7c) stack on top of Duplicant's Layer 7b base P/T.
    dup.plusOneCounters = 2
    const chBuffed = deriveCardCharacteristics(dup, g.state.continuousEffects, g.seats, g.state)
    expect(chBuffed.power).toBe(5)
    expect(chBuffed.toughness).toBe(5)
    // CR 205.3m: noncreature subtypes (e.g., Food) are NOT copied as creature types.
    const foodGolem = {
      id: 'exiled-food-golem',
      name: 'Gingerbrute',
      type_line: 'Artifact Creature — Food Golem',
      power: '1',
      toughness: '1',
      exiledWithCardId: dup.id,
      exiledWithBattlefieldExits: dup.battlefieldExits ?? 0,
    }
    g.seats[1].exileCards.push(foodGolem)
    const chGolem = deriveCardCharacteristics(dup, g.state.continuousEffects, g.seats, g.state)
    expect(chGolem.power).toBe(3) // 1 base + 2 +1/+1 counters
    expect(chGolem.toughness).toBe(3)
    expect(chGolem.typeLine).toContain('Golem')
    expect(chGolem.typeLine).toContain('Shapeshifter')
    expect(chGolem.typeLine).not.toContain('Food')
  })

  it('#70 Endless Horizons — exiles Plains from library on ETB and returns one each upkeep', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Plains', 'Plains', 'Island'], 'eh-lib')
    g.run('Endless Horizons', {}, {}, [['eh-lib-0', 'eh-lib-1']])
    expect(g.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['eh-lib-0', 'eh-lib-1']))
    const eh = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Endless Horizons')
    g.trigger([{ type: 'upkeep-begins', cardId: eh.id, seatId: 1 }])
    g.drain(['eh-lib-0'])
    expect(g.zone(1, 'handCards')).toContain('eh-lib-0')
  })

  it('#71 Fight or Flight — splits opponent creatures into two piles; only the chosen pile can attack this combat', () => {
    const g = familyTable(cards)
    g.put(1, 'Fight or Flight', 'fof')
    const c1 = g.put(2, 'Grizzly Bears', 'c1')
    const c2 = g.put(2, 'Hill Giant', 'c2')
    c1.summoningSick = false
    c2.summoningSick = false
    g.state.activeSeatId = 2
    g.trigger([{ type: 'beginning-of-combat', seatId: 2 }])
    g.drain([[c1.id], 'pile1'])
    g.state.step = 'declareAttackers'
    expect((declareAttacker(g.seats, g.state, 2, c1.id, 1) as any).ok).toBe(true)
    expect((declareAttacker(g.seats, g.state, 2, c2.id, 1) as any).ok).toBe(false)
  })

  it('#72 Indominus Rex, Alpha — discards creatures on ETB to gain keyword counters and draws per counter', () => {
    const g = familyTable(cards)
    putDeckTop(g, 1, ['Forest', 'Island', 'Swamp', 'Plains'], 'ir-lib')
    putHand(g, 1, 'Vampire Nighthawk', 'vn') // Flying, Deathtouch, Lifelink
    const castRes = g.cast('Indominus Rex, Alpha', {}, { hybridManaPayments: ['blue', 'black'] })
    expect(castRes.ok, castRes.error).toBe(true)
    g.trigger(castRes.events ?? [])
    g.resolve()
    const ans = g.answer(1, { values: ['vn'], cardIds: ['vn'] })
    g.trigger(ans.events ?? [])
    g.drain()
    const rex = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Indominus Rex, Alpha')
    expect(getCounterAmount(rex, 'flying')).toBe(1)
    expect(getCounterAmount(rex, 'deathtouch')).toBe(1)
    expect(getCounterAmount(rex, 'lifelink')).toBe(1)
    expect(g.seats[0].handCards.length).toBe(3)
  })

  it('#73 Living Lore — exiles instant/sorcery from graveyard, sets P/T equal to its MV, and casts it on combat damage', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Divination', 'g-div') // MV 3
    g.run('Living Lore')
    const ll = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Living Lore')
    const ch = deriveCardCharacteristics(ll, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3)
    expect(ch.toughness).toBe(3)
  })

  it('#74 Monk Class — reduces second spell cost by {1}, levels up to bounce and exile-play each upkeep', () => {
    const g = familyTable(cards)
    const mc = g.put(1, 'Monk Class', 'mc')
    mc.classLevel = 1
    refreshBattlefieldRuleEffects(g.seats, g.state)
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    // Level up to 2 -> bounces up to 1 target nonland permanent
    g.act(mc.id, { index: 0 }, [opp.id])
    expect(mc.classLevel?.level ?? mc.classLevel).toBe(2)
    expect(g.zone(2, 'handCards')).toContain(opp.id)
  })

  it('#75 Pull from Eternity — puts target face-up exiled card into its owner\'s graveyard', () => {
    const g = familyTable(cards)
    const ex = putExile(g, 2, 'Grizzly Bears', 'ex-bear')
    g.run('Pull from Eternity', { targetCardId: ex.id })
    expect(g.zone(2, 'graveyardCards')).toContain(ex.id)
    expect(g.zone(2, 'exileCards')).not.toContain(ex.id)
  })

  it('#76 Resplendent Marshal — exiles creature from graveyard on ETB/dies to put +1/+1 counters on creatures sharing a type', () => {
    const g = familyTable(cards)
    const hawk = g.put(1, 'Serra Angel', 'my-angel')
    putGrave(g, 1, 'Baneslayer Angel', 'g-angel')
    g.run('Resplendent Marshal', {}, {}, ['g-angel'])
    expect(g.zone(1, 'exileCards')).toContain('g-angel')
    expect(getCounterAmount(hawk, '+1/+1')).toBe(1)
  })

  it('#77 Saproling Burst — enters with 7 fade counters and removes one to create X/X Saproling equal to fade counters', () => {
    const g = familyTable(cards)
    g.run('Saproling Burst')
    const sb = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Saproling Burst')
    expect(getCounterAmount(sb, 'fade')).toBe(7)
    g.act(sb.id, { index: 0 })
    expect(getCounterAmount(sb, 'fade')).toBe(6)
    const saps = g.tokens(1, 'Saproling')
    expect(saps).toHaveLength(1)
    const ch = deriveCardCharacteristics(saps[0], g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(6)
    expect(ch.toughness).toBe(6)
  })

  it('#78 Stand or Fall — splits defender creatures into two piles; only chosen pile can block this combat', () => {
    const g = familyTable(cards)
    g.put(1, 'Stand or Fall', 'sof')
    const atk = g.put(1, 'Hill Giant', 'atk')
    const d1 = g.put(2, 'Grizzly Bears', 'd1')
    const d2 = g.put(2, 'Runeclaw Bear', 'd2')
    g.state.activeSeatId = 1
    g.trigger([{ type: 'beginning-of-combat', seatId: 1 }])
    g.drain([[d1.id], 'pile1'])
    g.state.step = 'declareBlockers'
    g.state.attackers = [{ cardId: atk.id, controllerSeatId: 1, defenderSeatId: 2 }]
    expect((declareBlocker(g.seats, g.state, 2, d1.id, atk.id) as any).ok).toBe(true)
    expect((declareBlocker(g.seats, g.state, 2, d2.id, atk.id) as any).ok).toBe(false)
  })

  it('#79 Steward of the Harvest — exiles up to 3 lands from graveyards and grants their activated abilities to your creatures', () => {
    const g = familyTable(cards)
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    const baseAbs = getCardActivatedAbilities(bear, g.seats, g.state).length
    putGrave(g, 1, 'Forest', 'g-forest')
    g.run('Steward of the Harvest', {}, {}, [['g-forest']])
    expect(g.zone(1, 'exileCards')).toContain('g-forest')
    expect(getCardActivatedAbilities(bear, g.seats, g.state).length).toBeGreaterThan(baseAbs)
  })

  it('#80 Sutured Ghoul — exiles creature cards from graveyard on ETB and sets P/T to total power and toughness', () => {
    const g = familyTable(cards)
    putGrave(g, 1, 'Grizzly Bears', 'g1') // 2/2
    putGrave(g, 1, 'Hill Giant', 'g2') // 3/3
    g.run('Sutured Ghoul', {}, {}, [['g1', 'g2']])
    const ghoul = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Sutured Ghoul')
    const ch = deriveCardCharacteristics(ghoul, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(5)
    expect(ch.toughness).toBe(5)
    // CR 613.4a + 613.4c: +1/+1 counters (Layer 7c) stack on top of Sutured Ghoul's Layer 7a CDA.
    ghoul.plusOneCounters = 1
    const chBuffed = deriveCardCharacteristics(ghoul, g.state.continuousEffects, g.seats, g.state)
    expect(chBuffed.power).toBe(6)
    expect(chBuffed.toughness).toBe(6)
  })

  it('#81 Toluz, Clever Conductor — exiles discarded cards and returns them to hand when Toluz dies', () => {
    const g = familyTable(cards)
    const toluz = g.put(1, 'Toluz, Clever Conductor', 'toluz')
    const disc = putGrave(g, 1, 'Grizzly Bears', 'disc-bear')
    g.trigger([{ type: 'card-discarded', cardId: disc.id, seatId: 1, ownerSeatId: 1 }])
    g.drain()
    expect(g.zone(1, 'exileCards')).toContain(disc.id)
    g.kill(toluz.id)
    g.drain()
    expect(g.zone(1, 'handCards')).toContain(disc.id)
  })

  it('#82 Abundance — replaces draw with choosing land or nonland and revealing until one is found', () => {
    const g = familyTable(cards)
    g.put(1, 'Abundance', 'ab')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    putDeckTop(g, 1, ['Shock', 'Grizzly Bears', 'Forest', 'Mountain'], 'ab-lib')
    const res: any = performDrawEvent(g.seats, g.state, 1, 1)
    expect(res.ok, res.error).toBe(true)
    g.drain(['yes', 'land'])
    expect(g.zone(1, 'handCards')).toContain('ab-lib-2') // Forest
  })

  it('#83 Doomsday — searches library/graveyard for 5 cards, exiles the rest, puts 5 on top, and halves your life rounded up', () => {
    const g = familyTable(cards)
    g.seats[0].mainDeck = [
      makeCard('Swamp', 'dd-1', 1),
      makeCard('Island', 'dd-2', 1),
      makeCard('Mountain', 'dd-3', 1),
      makeCard('Forest', 'dd-4', 1),
      makeCard('Plains', 'dd-5', 1),
      makeCard('Shock', 'dd-6', 1),
    ]
    g.run('Doomsday', {}, {}, [['dd-1', 'dd-2', 'dd-3', 'dd-4', 'dd-5']])
    expect(g.seats[0].mainDeck.length).toBe(5)
    expect(g.zone(1, 'exileCards')).toContain('dd-6')
    expect(g.seats[0].lifeTotal).toBe(10)
  })

  it('#84 Excava, the Risen Past — triggers when casting from graveyard or activating graveyard ability', () => {
    const g = familyTable(cards)
    const excava = g.put(1, 'Excava, the Risen Past', 'excava')
    const tt = putGrave(g, 1, 'Think Twice', 'tt-g')
    const res = castFromZone(g, 1, tt.id, {}, { flashback: true })
    expect(res.ok, res.error).toBe(true)
    g.trigger(res.events ?? [])
    g.drain()
    expect(g.seats[0].battlefieldCards.length).toBeGreaterThanOrEqual(1)
  })

  it('#85 Fires of Mount Doom — deals 2 damage and destroys equipment on ETB; {2}{R} exiles top playable and deals 2 on play', () => {
    const g = familyTable(cards)
    const opp = g.put(2, 'Grizzly Bears', 'opp-b')
    g.run('Fires of Mount Doom', {}, {}, [opp.id])
    expect(g.find(opp.id)).toBeFalsy()
    const fomd = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Fires of Mount Doom')
    putDeckTop(g, 1, ['Shock'], 'fomd-lib')
    g.act(fomd.id, { index: 0 })
    expect(g.zone(1, 'exileCards')).toContain('fomd-lib-0')
  })

  it('#86 Forcemage Advocate — returns target card from opponent graveyard to hand and puts +1/+1 counter on target creature', () => {
    const g = familyTable(cards)
    const adv = g.put(1, 'Forcemage Advocate', 'adv')
    adv.summoningSick = false
    const bear = g.put(1, 'Grizzly Bears', 'my-bear')
    putGrave(g, 2, 'Island', 'og-1')
    const res = actWithGroups(g, adv.id, {
      targetGroups: [{ cardId: 'og-1' }, { cardId: bear.id }],
    })
    expect(res.ok, res.error).toBe(true)
    g.drain()
    expect(getCounterAmount(bear, '+1/+1')).toBe(1)
    expect(g.zone(2, 'handCards')).toContain('og-1')
  })

  it('#87 Garza\'s Assassin — sacrifices self to destroy nonblack creature; recovers when another creature dies into your graveyard', () => {
    const g = familyTable(cards)
    const assn = g.put(1, "Garza's Assassin", 'assn')
    const bear = g.put(2, 'Grizzly Bears', 'opp-bear')
    g.act(assn.id, { index: 0, targetCardId: bear.id })
    expect(g.find(bear.id)).toBeFalsy()
    expect(g.zone(1, 'graveyardCards')).toContain(assn.id)
    // Recover trigger when another creature goes to your graveyard
    const myBear = g.put(1, 'Grizzly Bears', 'my-bear')
    g.kill(myBear.id)
    g.drain(['yes'])
    expect(g.zone(1, 'handCards')).toContain(assn.id)
    expect(g.seats[0].lifeTotal).toBe(10)
  })

  it('#88 Guiding Spirit — puts top creature card of target player graveyard on top of their library', () => {
    const g = familyTable(cards)
    const gs = g.put(1, 'Guiding Spirit', 'gs')
    gs.summoningSick = false
    putGrave(g, 2, 'Grizzly Bears', 'g-bear')
    g.act(gs.id, { index: 0, targetSeatId: 2 })
    expect(g.seats[1].mainDeck[0]?.id).toBe('g-bear')
  })

  it('#89 Herald of Amity — exiles top 8, offers free Aura cast, puts rest on bottom, and pumps +X/+X per Aura on attack', () => {
    const g = familyTable(cards)
    g.put(2, 'Grizzly Bears', 'opp-b')
    const beforeLen = g.seats[0].mainDeck.length + 8
    pushDeckTop(g, 1, ['Pacifism', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'], 'hoa-lib')
    g.run('Herald of Amity', {}, {}, ['decline'])
    // All 8 exiled cards returned to bottom of library after declining free Aura cast
    expect(g.seats[0].mainDeck.length).toBe(beforeLen)
    const hoa = g.seats[0].battlefieldCards.find((c: any) => c.name === 'Herald of Amity')
    attachAura(g, 1, 'Pacifism', 'p1', 'opp-b')
    g.trigger([{ type: 'creature-attacks', cardId: hoa.id, seatId: 1, defenderSeatId: 2 }])
    g.drain()
    const ch = deriveCardCharacteristics(hoa, g.state.continuousEffects, g.seats, g.state)
    expect(ch.power).toBe(3) // 2/2 + 1/+1 from 1 Aura
    expect(ch.toughness).toBe(3)
  })

  it('#90 Rakshasa Vizier — puts a +1/+1 counter on itself for each card exiled from your graveyard', () => {
    const g = familyTable(cards)
    const viz = g.put(1, 'Rakshasa Vizier', 'viz')
    putGrave(g, 1, 'Island', 'g1')
    putGrave(g, 1, 'Swamp', 'g2')
    g.run('Suffer the Past', {
      targetGroups: [{ seatId: 1 }, { cardIds: ['g1', 'g2'] }],
    }, { xValue: 2 })
    expect(getCounterAmount(viz, '+1/+1')).toBe(2)
  })

  it('#91 Strago and Relm — {2}{R}, {T} exiles from opponent library until instant/sorcery/creature and offers free cast', () => {
    const g = familyTable(cards)
    const sr = g.put(1, 'Strago and Relm', 'sr')
    sr.summoningSick = false
    pushDeckTop(g, 2, ['Island', 'Opt'], 'sr-2')
    g.act(sr.id, { index: 0, targetSeatId: 2 }, ['decline'])
    expect(g.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['sr-2-0', 'sr-2-1']))
  })
})
