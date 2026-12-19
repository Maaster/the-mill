import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import '../server/rules-engine.mjs'
import { loadCatalogCards } from '../scripts/load-catalog-cards.mjs'
import { allStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { validProgramInstruction } from '../server/engine/index.mjs'

function hasVentureStep(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      if (hasVentureStep(node[i])) return true
    }
    return false
  }
  const rec = node as Record<string, unknown>
  if (rec.do === 'venture') return true
  for (const key in rec) {
    if (Object.hasOwn(rec, key) && hasVentureStep(rec[key])) return true
  }
  return false
}

function smokeBoard({ includeLand = false, includeDungeon = false, typeLine = 'Artifact', tokens = [] as any[] } = {}) {
  const seats: any[] = [1, 2].map((id) => ({
    id,
    resumeToken: `smoke-${id}`,
    lifeTotal: 20,
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    mainDeck: [{ id: `library-${id}`, name: 'Smoke Card', type_line: 'Sorcery', ownerSeatId: id }],
    poisonCounters: 0,
    energyCounters: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
  seats[0].battlefieldCards.push({
    id: 'source', name: 'Smoke Source', type_line: typeLine, ownerSeatId: 1,
    colors: [], keywords: [], oracle_text: '', tokens,
  })
  if (includeLand) {
    seats[0].battlefieldCards.push({
      id: 'smoke-land', name: 'Smoke Land', type_line: 'Basic Land — Forest', ownerSeatId: 1,
      colors: [], keywords: [],
    })
  }
  if (includeDungeon) {
    seats[0].battlefieldCards.push({
      id: 'smoke-dungeon', name: 'Smoke Dungeon', type_line: 'Dungeon', ownerSeatId: 1,
      colors: [], keywords: [], oracle_text: 'First Room — You gain 1 life.\nSecond Room — You gain 1 life.',
    })
  }
  seats[1].battlefieldCards.push({
    id: 'smoke-target', name: 'Smoke Target', type_line: 'Creature — Bear', ownerSeatId: 2,
    colors: [], keywords: [], power: '2', toughness: '2', damage: 0,
  })
  return {
    seats,
    turnState: {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
    },
    events: [] as Record<string, unknown>[],
  }
}

function hasEventDamageAmount(node: unknown): boolean {
  if (node === 'eventDamageAmount') return true
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      if (hasEventDamageAmount(node[i])) return true
    }
    return false
  }
  const rec = node as Record<string, unknown>
  for (const key in rec) {
    if (Object.hasOwn(rec, key) && hasEventDamageAmount(rec[key])) return true
  }
  return false
}

function replaceEventDamageAmount(value: any): any {
  if (value === 'eventDamageAmount') return 1
  if (Array.isArray(value)) return value.map(replaceEventDamageAmount)
  if (!value || typeof value !== 'object') return value
  for (const key of Object.keys(value)) {
    value[key] = replaceEventDamageAmount(value[key])
  }
  return value
}

function smokeInstruction(effect: Record<string, any>) {
  const instruction: Record<string, any> = hasEventDamageAmount(effect)
    ? replaceEventDamageAmount(structuredClone(effect))
    : { ...effect }
  const targets: Record<string, any>[] = Array.isArray(effect.targets) ? effect.targets : []
  const declared = targets[0]
  if (declared?.cardId) instruction.targetCardId = declared.requireLand ? 'smoke-land' : 'smoke-target'
  else if (instruction.targetCardId === 'targetCard') instruction.targetCardId = 'smoke-target'
  for (const slot of ['secondTargetCard', 'thirdTargetCard', 'fourthTargetCard', 'fifthTargetCard']) {
    const field = `${slot}Id`
    if (targets.some((target) => target.cardId === slot)) {
      instruction[field] = 'smoke-target'
      if (instruction.targetCardId === slot && instruction.targetSeatId === undefined) instruction.targetCardId = 'smoke-target'
    }
  }
  if (declared?.seatId) instruction.targetSeatId = 2
  else if (instruction.targetSeatId === 'targetSeat') instruction.targetSeatId = 2
  for (const slot of ['secondTargetSeat', 'thirdTargetSeat']) {
    if (targets.some((target) => target.seatId === slot)) instruction[`${slot}Id`] = 2
    if (instruction.targetSeatId === slot) {
      if (instruction.targetCardId === `${slot.replace('Seat', 'Card')}`) delete instruction.targetCardId
      instruction.targetSeatId = 2
    }
  }
  if (instruction.targetSeatId === 'eventTargetSeat') instruction.targetSeatId = 2
  if (declared?.stackObjectId) instruction.targetStackObjectId = 'smoke-target'
  if (instruction.amount === 'eventDamageAmount') instruction.amount = 1
  return instruction
}

function collectProgramInstructions(surfaces: any): Array<{ kind: 'spell' | 'activatedAbility' | 'triggeredAbility'; instruction: Record<string, any> }> {
  const out: Array<{ kind: 'spell' | 'activatedAbility' | 'triggeredAbility'; instruction: Record<string, any> }> = []
  const addList = (kind: 'spell' | 'activatedAbility' | 'triggeredAbility', list: unknown) => {
    if (!Array.isArray(list)) return
    for (const inst of list) {
      if (inst && typeof inst === 'object' && inst.type === 'effectProgram') {
        out.push({ kind, instruction: inst })
      }
    }
  }
  const visitSurface = (surface: any) => {
    if (!surface || typeof surface !== 'object') return
    addList('spell', surface.spell?.instructions)
    addList('spell', surface.spellDoor1?.instructions)
    if (Array.isArray(surface.adventure)) {
      for (const adv of surface.adventure) addList('spell', adv?.instructions)
    }
    for (const ab of surface.activated?.activatedAbilities ?? []) addList('activatedAbility', ab?.instructions)
    for (const trig of surface.rule?.triggeredAbilities ?? []) addList('triggeredAbility', trig?.instructions)
    for (const chap of surface.rule?.sagaChapters ?? []) addList('triggeredAbility', chap?.instructions)
    if (Array.isArray(surface.land)) {
      for (const land of surface.land) {
        addList('triggeredAbility', land?.triggeredAbility?.instructions)
        for (const ab of land?.activatedAbilities ?? []) addList('activatedAbility', ab?.instructions)
      }
    }
  }
  visitSurface(surfaces)
  if (surfaces?.back) visitSurface(surfaces.back)
  if (Array.isArray(surfaces?.roomDoors)) {
    for (const door of surfaces.roomDoors) visitSurface(door)
  }
  return out
}

describe('stored card definition conformance', () => {
  it('validates every effectProgram instruction across all stored card definitions', () => {
    const stored = allStoredCardSurfaces()
    expect(stored.size).toBeGreaterThan(30_000)
    let programCount = 0
    for (const [key, surfaces] of stored) {
      const name = key.split('\0')[0]
      for (const { instruction } of collectProgramInstructions(surfaces)) {
        programCount += 1
        expect(validProgramInstruction(instruction), name).toBe(true)
      }
    }
    expect(programCount).toBeGreaterThan(25_000)
  }, 60_000)

  it('smoke-resolves stored effectProgram instructions on a minimal board without throwing', async () => {
    const start = performance.now()
    const catalogByName = new Map<string, { type_line: string; tokens: any[] }>()
    for (const card of await loadCatalogCards({ distinctByName: true })) {
      if (!catalogByName.has(card.name)) {
        catalogByName.set(card.name, { type_line: card.type_line || 'Artifact', tokens: card.tokens ?? [] })
      }
    }
    const stored = allStoredCardSurfaces()
    let executed = 0
    let succeeded = 0
    for (const [key, surfaces] of stored) {
      const name = key.split('\0')[0]
      const meta = catalogByName.get(name)
      const cardTokens = meta?.tokens ?? []
      const cardTypeLine = meta?.type_line ?? 'Artifact'
      for (const { kind, instruction: raw } of collectProgramInstructions(surfaces)) {
        executed += 1
        const targets: Record<string, any>[] = Array.isArray(raw.targets) ? raw.targets : []
        const requiresLand = targets.some((target) => target.requireLand)
        const table = smokeBoard({ includeLand: requiresLand, includeDungeon: hasVentureStep(raw), typeLine: cardTypeLine, tokens: cardTokens })
        const instruction = smokeInstruction(raw)
        if (targets.some((target) => target.stackObjectId)) {
          table.turnState.stack ??= []
          table.turnState.stack.push({
            id: 'smoke-target', kind: 'spell', controllerSeatId: 2,
            ownerSeatId: 2, sourceCardId: 'smoke-stack-source',
            cardSnapshot: { id: 'smoke-target', name: 'Smoke Spell', type_line: 'Instant', colors: [], keywords: [] },
            instructions: [],
          })
        }
        const stackObject = {
          id: `smoke-${executed}`,
          kind,
          controllerSeatId: 1,
          ownerSeatId: 1,
          sourceCardId: 'source',
          instructions: [instruction],
          targets: targets.length ? [{ cardId: targets[0].requireLand ? 'smoke-land' : 'smoke-target' }] : [],
          cardSnapshot: { name, type_line: cardTypeLine, colors: [], keywords: [], tokens: cardTokens },
        }
        const error = executeRuleInstruction(table.seats, table.turnState, stackObject, instruction, table.events)
        expect(error === null || typeof error === 'string', `${name}: unexpected error shape`).toBe(true)
        if (error !== null) continue
        succeeded += 1
        for (let answers = 0; table.turnState.pendingKeywordChoice && answers < 10; answers += 1) {
          const pending = table.turnState.pendingKeywordChoice
          if (pending.kind !== 'effect-decision') break
          let choice: { value?: string; cardIds?: string[] }
          if (pending.decision?.type === 'chooseObjects') {
            choice = { cardIds: pending.decision.options.slice(0, pending.decision.min).map((option: any) => option.id) }
          } else {
            const value = pending.decision?.type === 'yesNo' ? 'yes'
              : pending.decision?.type === 'look' ? 'done'
              : pending.decision?.type === 'payCost' ? 'decline'
              : pending.decision?.type === 'chooseName' && pending.decision.nameKind === 'creatureType' ? 'Human'
              : pending.decision?.type === 'chooseName' && pending.decision.nameKind === 'cardName'
                ? (pending.decision.filter?.nonbasicLand || /nonbasic land/i.test(String(pending.decision.prompt ?? '')) ? 'Command Tower' : 'Lightning Bolt')
              : pending.decision?.options?.[0]?.value
            if (value === undefined) break
            choice = { value }
          }
          let answered: any
          try {
            answered = resolvePendingKeywordChoice(table.seats, table.turnState, pending.chooserSeatId, choice)
          } catch (err) {
            if (err instanceof Error && err.message === 'Unsupported quantity expression.') break
            throw new Error(`${name}: ${err instanceof Error ? err.message : String(err)}`)
          }
          expect(typeof answered?.ok, `${name}: malformed resolution result`).toBe('boolean')
          if (!answered.ok) break
        }
      }
    }
    expect(executed).toBeGreaterThan(25_000)
    expect(succeeded).toBeGreaterThan(20_000)
    const elapsedMs = performance.now() - start
    expect(elapsedMs, 'conformance smoke runtime budget (max 120 s)').toBeLessThan(120_000)
  }, 120_000)
})
