// Tier 1 30,000-card catalog conformance test for server/client-cast.mjs,
// browser cast/activation prompts, and askTargetGroups (CR 601.2c / 602.2b).
//
// Scans every `full` card in docs/card-coverage-ledger.csv (~29,946 cards):
//   1. Spell summaries (front, split half 2, adventure/omen face, room door 2)
//      for castability, cost-part zones/labels, target-selection shapes, and
//      modal counted-target compatibility with src/features/table-controller.ts.
//   2. Activated abilities (getCardActivatedAbilities + abilityHasTargetGroups)
//      for activation zones, cost-part zones/labels, and declared target shapes.
//   3. Keyword ability summaries (getZoneKeywordSummary + KEYWORD_ABILITY_SOURCE_ZONES).
//   4. Live `askTargetGroups: true` probing on every target-group spell and
//      activated ability to confirm targetGroupChoice / chooseTargetGroup never
//      throw or emit malformed choices.
//
// Known real gaps are tracked explicitly in KNOWN_CLIENT_CAST_GAPS below so CI
// stays green while Tier 2 burns every category down to 0. Any NEW regression
// fails immediately; any fixed card must be removed from the baseline.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import '../server/engine/index.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardAdventureSpellDefinition,
  getCardSpell,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  clientCastOptions,
  clientCastTargets,
  findCastCard,
  getZoneKeywordSummary,
  getZoneSpellSummary,
} from '../server/rules-casting/client-cast.mjs'
import { declaredTargetsOf } from '../server/rules-stack/declared-targets.mjs'
import { normalizeSpell } from '../server/engine/card-definition.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { KEYWORD_ABILITY_SOURCE_ZONES } from '../server/rules-casting.mjs'
import { abilityHasTargetGroups, activateLandAbility, castSpell, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { addTargetGroup } from '../src/features/target-group-prompt'
import { chooseTargetGroup } from './support/target-group-sync'

// Browser cast & activation dialogs (src/features/table-controller.ts via costPartZoneCards) read these cost zones.
const BROWSER_COST_ZONES = new Set(['battlefield', 'hand', 'graveyard', 'battlefieldOrHand', 'opponentExile', 'linkedExile'])
// Browser context menu & server.mjs only expose activated abilities in these zones.
const BROWSER_ACTIVATION_ZONES = new Set([undefined, 'battlefield', 'graveyard', 'hand'])
// Browser spell cast dialog targetKind values.
const BROWSER_TARGET_KINDS = new Set([
  'creature', 'player', 'creatureOrPlayer', 'permanent', 'nonlandPermanent', 'spell', 'graveyardCard',
])
// Keyword summary entries handled by cycling / typecycling / intensity UI rather than activate-keyword-ability.
const NON_ACTIVATE_KEYWORD_SUMMARY_KEYS = new Set([
  'cycling', 'basiclandcycling', 'basicLandcycling', 'typecycling', 'intensity',
  'landcycling', 'wizardcycling', 'slivercycling',
  'plainscycling', 'islandcycling', 'swampcycling', 'mountaincycling', 'forestcycling',
  'desertcycling', 'artifactcycling', 'halflingcycling',
])

// Explicit Tier 2 burn-down baseline (exact card names per category).
// Target: empty (0 gaps across all 30,014 full cards).
export const KNOWN_CLIENT_CAST_GAPS: Record<string, string[]> = {}

function parseCsvFirstAndStatus(line: string): [string, string] | null {
  if (!line.trim()) return null
  const fields: string[] = []
  let i = 0
  while (i < line.length && fields.length < 4) {
    if (line[i] === '"') {
      i++
      let val = ''
      while (i < line.length) {
        if (line[i] === '"' && line[i + 1] === '"') { val += '"'; i += 2 }
        else if (line[i] === '"') { i++; break }
        else { val += line[i]; i++ }
      }
      fields.push(val)
      if (line[i] === ',') i++
    } else {
      const next = line.indexOf(',', i)
      if (next === -1) { fields.push(line.slice(i)); break }
      fields.push(line.slice(i, next))
      i = next + 1
    }
  }
  return fields.length >= 4 ? [fields[0], fields[3]] : null
}

function createEmptySeats() {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    handCards: [] as any[],
    handCount: 0,
    battlefieldCards: [] as any[],
    battlefieldCount: 0,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    mainDeck: [] as any[],
    deckCount: 0,
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 },
  }))
}

function createTurnState() {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    turnNumber: 2,
    step: 'precombatMain',
    activeSeatId: 1,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [] as any[],
    continuousEffects: [] as any[],
  }
}

describe('full-catalog client-cast & askTargetGroups conformance', () => {
  let byName = new Map<string, any>()
  let fullNames: string[] = []

  beforeAll(async () => {
    const catalogCards = await loadCatalogCards()
    byName = new Map<string, any>()
    for (const card of catalogCards) {
      if (!byName.has(card.name)) byName.set(card.name, card)
    }
    const ledgerPath = join(process.cwd(), 'docs', 'card-coverage-ledger.csv')
    const names = new Set<string>()
    for (const line of readFileSync(ledgerPath, 'utf8').split(/\r?\n/).slice(1)) {
      const parsed = parseCsvFirstAndStatus(line)
      if (parsed && parsed[1] === 'full') names.add(parsed[0])
    }
    fullNames = [...names].sort()
  }, 30_000)

  it('validates spell summaries, cost dialogs, activated abilities, and keyword summaries across all full cards', () => {
    const seats = createEmptySeats()
    const turnState = createTurnState()
    const findings = new Map<string, Set<string>>()
    const record = (category: string, cardName: string) => {
      if (!findings.has(category)) findings.set(category, new Set())
      findings.get(category)!.add(cardName)
    }

    const checkCostParts = (prefix: string, name: string, rawParts: any[] | undefined) => {
      for (const raw of rawParts ?? []) {
        const desc: any = describeCostPart(raw)
        if (!desc?.label || desc.label.includes('undefined')) record(`${prefix}:badCostLabel`, name)
        if (desc?.zone && !BROWSER_COST_ZONES.has(desc.zone)) record(`${prefix}:unsupportedCostZone:${desc.zone}`, name)
        if (raw?.exileFromGraveyard?.anyGraveyard && desc?.anyGraveyard !== true) record(`${prefix}:costAnyGraveyard`, name)
        if (raw?.removeCounters?.includeSuspendedExile && desc?.includeSuspendedExile !== true) record(`${prefix}:costIncludeSuspendedExile`, name)
        if (prefix === 'ability' && desc?.kind === 'opponentGainsLife') record('ability:costOpponentGainsLife', name)
      }
    }

    const checkSpell = (name: string, spell: any, summary: any) => {
      if (!spell || !summary) return
      checkCostParts('spell', name, spell.cost?.additional)
      checkCostParts('spell', name, spell.castOptions?.flashbackParts)
      for (const choice of spell.cost?.additionalChoice ?? []) checkCostParts('spell', name, choice)
      for (const alt of spell.cost?.alternatives ?? []) checkCostParts('spell', name, alt.parts)
      for (const opt of spell.cost?.optional ?? []) checkCostParts('spell', name, opt.parts)
      for (const sc of spell.selfCastFromZones ?? []) {
        if (!['graveyard', 'exile'].includes(sc.zone)) record(`spell:selfCastZone:${sc.zone}`, name)
        checkCostParts('spellSelfCast', name, [...(sc.additionalCostParts ?? []), ...(sc.alternativeCost?.parts ?? [])])
      }

      const declared = declaredTargetsOf(spell.effect)
      const distinctSlots = new Set(declared.map((d: any) => d.cardId ?? d.seatId ?? d.stackObjectId))
      const hasModes = Array.isArray(spell.modes) && spell.modes.length > 0
      if (declared.length > 0 && !hasModes) {
        if (!summary.targetGroups && !summary.targetKind && !summary.pairedTargetRequirements && !summary.targetCount) {
          record('spell:unselectableTargets', name)
        }
        if (distinctSlots.size >= 2 && !summary.targetGroups && !summary.pairedTargetRequirements) {
          record('spell:multiTargetUnhandled', name)
        }
        if (summary.targetKind && !BROWSER_TARGET_KINDS.has(summary.targetKind)) {
          record(`spell:unknownTargetKind:${summary.targetKind}`, name)
        }
        if (!summary.targetGroups && declared.some((d: any) => d.zone && !['battlefield', 'graveyard', 'stack'].includes(d.zone))) {
          const zones = [...new Set(declared.map((d: any) => d.zone).filter((z: any) => z && !['battlefield', 'graveyard', 'stack'].includes(z)))].sort()
          for (const zone of zones) record(`spell:unhandledTargetZone:${zone}`, name)
        }
      }
      if (hasModes) {
        for (let i = 0; i < spell.modes.length; i += 1) {
          const mode = spell.modes[i]
          const summaryMode = summary.modes?.[i]
          const modeDeclared = declaredTargetsOf(mode.instructions)
          if (modeDeclared.length === 0) continue
          if (!summary.targetGroups && !summaryMode?.targetGroups && !summaryMode?.targetKind && !summary.targetKind) {
            record('spell:modalUnselectableTarget', name)
          }
          if (!summary.targetGroups && !summaryMode?.targetGroups
            && modeDeclared.some((d: any) => d.zone && !['battlefield', 'graveyard', 'stack'].includes(d.zone))) {
            record('spell:modalUnhandledTargetZone', name)
          }
          if (spell.modeCount && summaryMode?.targetCount) {
            if (modeDeclared[0]?.seatId) record('spell:modalCountedPlayerTarget', name)
            if (modeDeclared[0]?.divideAmount !== undefined) record('spell:modalCountedDivide', name)
            if (modeDeclared[0]?.xTargets !== undefined) record('spell:modalCountedX', name)
          }
        }
      }
    }

    for (const name of fullNames) {
      const base = byName.get(name)
      if (!base) { record('catalog:missing', name); continue }
      const card = { ...base, id: 'c1', ownerSeatId: 1, rotation: 0 }

      // 1. Spell summaries (front, split half 2, adventure/omen face)
      const summary: any = getZoneSpellSummary(card, seats, turnState, seats[0], 'hand')
      const spell0 = getCardSpell(card, 0)
      if (spell0 && !summary) record('spell:nullSummary', name)
      checkSpell(name, spell0, summary)
      if (summary?.splitFaces) checkSpell(name, getCardSpell(card, 1), summary.splitFaces[1])
      if (summary?.spellFaces?.[1]) checkSpell(name, normalizeSpell(getCardAdventureSpellDefinition(card, 1)), summary.spellFaces[1])

      // 2. Activated abilities
      const abilities = getCardActivatedAbilities(card, seats)
      for (const ab of abilities) {
        const zone = ab.zone ?? ab.activationZone
        if (!BROWSER_ACTIVATION_ZONES.has(zone)) record(`ability:unsupportedActivationZone:${zone}`, name)
        checkCostParts('ability', name, ab.cost?.parts ?? ab.costParts)
        if (ab.kind === 'ruleSequence') {
          const declared = declaredTargetsOf(ab.effect)
          const distinctSlots = new Set(declared.map((d: any) => d.cardId ?? d.seatId ?? d.stackObjectId))
          if (distinctSlots.size >= 2 && !abilityHasTargetGroups(ab) && !ab.target?.kind && !ab.target?.filter && !ab.target?.multiple) {
            record('ability:multiTargetNoTargetGroups', name)
          }
          if (declared.length === 1 && !abilityHasTargetGroups(ab)) {
            if (Number.isSafeInteger(declared[0].maxTargets)) {
              if (declared[0].xTargets) record('ability:countedXTargets', name)
              if (declared[0].zone && !['battlefield', 'graveyard'].includes(declared[0].zone)) {
                record(`ability:countedTargetZone:${declared[0].zone}`, name)
              }
            } else if (declared[0].zone && !['battlefield', 'graveyard', 'stack'].includes(declared[0].zone)) {
              record(`ability:unhandledTargetZone:${declared[0].zone}`, name)
            }
          }
        }
      }

      // 3. Keyword summaries
      const kwSummary: any = getZoneKeywordSummary(card, seats, turnState, seats[0], 'hand')
      if (kwSummary) {
        for (const [key, val] of Object.entries<any>(kwSummary)) {
          if (!Object.hasOwn(KEYWORD_ABILITY_SOURCE_ZONES, key) && !NON_ACTIVATE_KEYWORD_SUMMARY_KEYS.has(key)) {
            record(`keyword:notInSourceZones:${key}`, name)
          }
          if (Array.isArray(val?.costParts)) checkCostParts('keyword', name, val.costParts)
        }
      }
    }

    const actual: Record<string, string[]> = {}
    for (const [cat, set] of [...findings.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      actual[cat] = [...set].sort()
    }
    expect(actual).toEqual(KNOWN_CLIENT_CAST_GAPS)
  }, 90_000)

  it('probes askTargetGroups live on every target-group spell and activated ability without throwing or emitting invalid choices', () => {
    const templateCards = ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Sol Ring', 'Glorious Anthem', 'Island', 'Forest', 'Shock', 'Divination']
      .map((name) => byName.get(name))
      .filter(Boolean)

    const buildTable = () => {
      const seats = createEmptySeats()
      const state = createTurnState()
      for (const seat of seats) {
        for (const tpl of templateCards) {
          if (/\b(?:Creature|Artifact|Enchantment|Land)\b/i.test(tpl.type_line ?? '')) {
            seat.battlefieldCards.push({ ...tpl, id: `${tpl.name}-bf-${seat.id}`, ownerSeatId: seat.id, rotation: 0 })
          }
          seat.graveyardCards.push({ ...tpl, id: `${tpl.name}-gy-${seat.id}`, ownerSeatId: seat.id, rotation: 0 })
        }
        seat.battlefieldCount = seat.battlefieldCards.length
        seat.graveyardCount = seat.graveyardCards.length
      }
      const divination = byName.get('Divination')
      if (divination) {
        const stackCard = { ...divination, id: 'stack-card-1', ownerSeatId: 2, rotation: 0 }
        seats[1].handCards.push(stackCard)
        seats[1].handCount = 1
        state.activeSeatId = 2
        state.prioritySeatId = 2
        castSpell(
          seats, state, 2, 'stack-card-1', getCardSpellDefinition(stackCard),
          {}, getBattlefieldTriggeredAbilities, { sourceZone: 'hand' } as any,
        )
        state.activeSeatId = 1
        state.prioritySeatId = 1
      }
      return { seats, state }
    }

    const probeSeats = createEmptySeats()
    const probeState = createTurnState()
    let probedSpells = 0
    let probedAbilities = 0
    const broken: string[] = []

    for (const name of fullNames) {
      const base = byName.get(name)
      if (!base) continue
      const probeCard = { ...base, id: 'probe-1', ownerSeatId: 1, rotation: 0 }
      const summary: any = getZoneSpellSummary(probeCard, probeSeats, probeState, probeSeats[0], 'hand')

      if (summary?.targetGroups === true && !(summary.modes?.length > 0)) {
        probedSpells += 1
        const { seats, state } = buildTable()
        const handCard = { ...base, id: 'cast-1', ownerSeatId: 1, rotation: 0 }
        seats[0].handCards.push(handCard)
        seats[0].handCount = 1
        let targets: any = {}
        let options: any = {}
        try {
          for (let guard = 0; guard < 8; guard += 1) {
            const payload = { cardId: 'cast-1', ...targets, ...options, askTargetGroups: true }
            const found = findCastCard(seats, state, seats[0], 'hand', 'cast-1')
            const response: any = castSpell(
              seats, state, 1, 'cast-1', getCardSpellDefinition(found),
              clientCastTargets(payload), getBattlefieldTriggeredAbilities,
              { ...clientCastOptions(payload), sourceZone: 'hand' } as any,
            )
            if (!response.targetGroupChoice) break
            const choice = response.targetGroupChoice
            const value = chooseTargetGroup(choice, name, (seatId) => `Player ${seatId}`, () =>
              Array.from({ length: Math.max(1, choice.min) }, (_, idx) => idx + 1).join(','))
            if (value === 'invalid' || value === 'cancelled') {
              broken.push(`spell:${name}: chooseTargetGroup returned ${value} for choice ${choice.index}/${choice.total}`)
              break
            }
            ;[targets, options] = addTargetGroup(targets, options, choice, value)
          }
        } catch (err: any) {
          broken.push(`spell:${name}: threw ${err?.message ?? err}`)
        }
      }

      const abilities = getCardActivatedAbilities(probeCard, probeSeats)
      for (let idx = 0; idx < abilities.length; idx += 1) {
        if (!abilityHasTargetGroups(abilities[idx])) continue
        probedAbilities += 1
        const { seats, state } = buildTable()
        const perm = { ...base, id: 'perm-1', ownerSeatId: 1, rotation: 0, enteredBattlefieldTurnNumber: 1 }
        seats[0].battlefieldCards.push(perm)
        seats[0].battlefieldCount = seats[0].battlefieldCards.length
        let groups: any[] = []
        try {
          for (let guard = 0; guard < 8; guard += 1) {
            const response: any = activateLandAbility(
              seats, state, 1, 'perm-1', idx,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, undefined, undefined, undefined,
              undefined, undefined, groups, true,
            )
            if (!response?.targetGroupChoice) break
            const choice = response.targetGroupChoice
            const value = chooseTargetGroup(choice, name, (seatId) => `Player ${seatId}`, () =>
              Array.from({ length: Math.max(1, choice.min) }, (_, i) => i + 1).join(','))
            if (value === 'invalid' || value === 'cancelled') {
              broken.push(`ability:${name}[${idx}]: chooseTargetGroup returned ${value}`)
              break
            }
            groups = [...groups, value]
          }
        } catch (err: any) {
          broken.push(`ability:${name}[${idx}]: threw ${err?.message ?? err}`)
        }
      }
    }

    expect(probedSpells).toBeGreaterThan(200)
    expect(probedAbilities).toBeGreaterThan(10)
    expect(broken).toEqual([])
  }, 90_000)
})
