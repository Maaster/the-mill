import { flatBattlefieldTriggers } from './support/trigger-view'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import { legacy, compiled } from './support/compiled'
import { getBattlefieldContinuousEffects, getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { ruleDefinitionWithStatics as getCardRuleDefinition } from './support/rule-view'
import {
  executeRuleInstruction,
  isValidRuleInstruction,
} from '../server/rules-instructions.mjs'
import {
  deriveCardCharacteristics,
  castSpell as castSpellWithEffectOffer,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  sanitizeRulesRuntimeState,
} from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { artifactZoneProgram, hasArtifactZoneProgram } from './support/artifact-zone-programs.mjs'

const assignedNames = [
  "Angel's Trumpet",
  'Semblance Anvil', "Serpent's Soul-Jar", 'Shell of the Last Kappa',
  'Spellweaver Helix', 'Sphere of Annihilation', 'Storybook Ride',
  'Synthesis Pod', 'Territory Forge', 'The Animus', 'The Darkness Crystal',
  'The Stasis Coffin', 'The Stone Brain', 'Thought Prison', 'Thran Foundry',
  'Timesifter', 'Tunnel of Love', "Ugin's Nexus", 'Unstable Amulet',
  'Wand of Vertebrae', 'Wand of Wonder', 'Whip of Erebos',
  "River Song's Diary",
  'Whirling Catapult', 'Wishing Well', "Wizard's Spellbook",
  'Wondrous Crucible', 'Yggdrasil, Rebirth Engine',
]
const attractionNames = new Set(['Storybook Ride', 'Tunnel of Love'])
let cards = new Map<string, any>()
let instant: any
let sorcery: any
let creature: any

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = [...assignedNames, 'Unsummon', 'Divination', 'Llanowar Elves']
    .map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${names})`)[0]?.values ?? []
  try {
    cards = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors, legalities] = row
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal') continue
      const card = {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''), keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      }
      if (assignedNames.includes(String(name)) && !cards.has(String(name))) {
        cards.set(String(name), card)
      }
      if (name === 'Unsummon') instant = card
      if (name === 'Divination') sorcery = card
      if (name === 'Llanowar Elves') creature = card
    }
  } finally {
    database.close()
  }
})

const seat = (id: number, overrides = {}): any => ({
  id, resumeToken: `seat-${id}`, lifeTotal: 20,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
  ...overrides,
})
const turn = (): any => ({
  turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[], replacementEffects: [],
})
const permanent = (card: Record<string, any>, ownerSeatId: number, extra = {}): any => ({
  ...card, ownerSeatId, rotation: 0, ...extra,
})
// Actions that are effect programs at the source: the card's own instruction,
// with the target filled.
const CARD_PROGRAMS: Record<string, (card: any, fields: Record<string, any>) => any> = {
  whipOfErebos: (card, fields) => ({ ...getCardRuleDefinition(card)?.activatedAbilities?.[0]?.instructions?.[0],
    targetCardId: fields.instruction?.targetCardId ?? fields.targetCardId }),
  semblanceAnvilImprint: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetCardId: fields.instruction?.targetCardId ?? fields.targetCardId }),
  theAnimusImprint: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetCardId: fields.instruction?.targetCardId ?? fields.targetCardId }),
  wandOfVertebraeShuffle: (card, fields) => ({ ...getCardRuleDefinition(card)?.activatedAbilities
    ?.find((ability: any) => ability.instructions?.[0]?.targetCardIds)?.instructions?.[0],
    targetCardIds: fields.targetCardIds }),
  thoughtPrisonImprint: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetSeatId: fields.instruction?.targetSeatId ?? fields.targetSeatId }),
  // The end-step trigger's program; the event's player is the trigger's
  // targetSeatId.
  angelsTrumpet: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetSeatId: fields.eventSeatId }),
  spellweaverHelixImprint: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetCardIds: fields.targetCardIds }),
  // The copy trigger's program; the cast spell's name fills eventCardName.
  spellweaverHelixCopy: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[1]?.instructions?.[0],
    eventCardName: fields.instruction?.eventCardSnapshot?.name }),
  wishingWellCast: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetCardId: fields.instruction?.targetCardId }),
  sphereOfAnnihilation: (card) => getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
  territoryForge: (card, fields) => ({ ...getCardRuleDefinition(card)?.triggeredAbilities?.[0]?.instructions?.[0],
    targetCardId: fields.instruction?.targetCardId ?? fields.targetCardId }),
}

function runAction(
  name: string,
  seats: ReturnType<typeof seat>[],
  state: ReturnType<typeof turn>,
  action: string,
  fields: Record<string, any> = {},
) {
  const sourceCard = permanent(cards.get(name)!, 1)
  if (!seats[0].battlefieldCards.some((card) => card.id === sourceCard.id)) {
    seats[0].battlefieldCards.push(sourceCard)
  }
  const events: Record<string, any>[] = []
  const error = executeRuleInstruction(seats, state, {
    sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard, ...fields,
  }, CARD_PROGRAMS[action]?.(sourceCard, fields)
    ?? (hasArtifactZoneProgram(action) ? artifactZoneProgram(action, { targetSeatId: fields.targetSeatId })
    : (() => { throw new Error(`No effect program for the action ${action}`) })()), events)
  expect(error, `${name}: ${action}`).toBeFalsy()
  return { sourceCard, events }
}

describe('Artifact removal/control: exile and zone removal (slice 3)', () => {
  it('loads the exact local catalog cohort and declares supported profiles', () => {
    expect([...cards.keys()].sort()).toEqual([...assignedNames].sort())
    for (const name of assignedNames) {
      const card = cards.get(name)!
      const rule = getCardRuleDefinition(card)
      expect(rule, name).toBeTruthy()
      if (attractionNames.has(name)) {
        expect(rule?.unsupportedMechanics).toContain('Attraction visit')
        continue
      }
      const abilities = getCardActivatedAbilityDefinition(card, [
        { id: 1, battlefieldCards: [card] },
      ])?.activatedAbilities ?? []
      const instructions = [
        ...(rule?.triggeredAbilities ?? []), ...abilities,
      ].flatMap((ability) => ability.instructions ?? [])
      expect(Object.keys(rule ?? {}).length + abilities.length, name).toBeGreaterThan(0)
      expect(instructions.every(isValidRuleInstruction), name).toBe(true)
    }
  })

  it('imprints a nonland card with Semblance Anvil and applies its shared card-type discount', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Semblance Anvil')!, 1)
    owner.battlefieldCards.push(source)
    const candidate = { ...sorcery, id: 'imprint-sorcery', ownerSeatId: 1 }
    owner.handCards.push(candidate)
    runAction('Semblance Anvil', [owner], state, 'semblanceAnvilImprint', {
      instruction: { targetCardId: candidate.id },
    })
    expect(owner.handCards).toHaveLength(0)
    expect(owner.exileCards[0]).toMatchObject({ id: candidate.id, exiledWithCardId: source.id })
    expect(source.imprintedCardTypeLine).toContain('Sorcery')
    owner.handCards.push(candidate)
    owner.manaCounters.blue = 1
    const discounted = castSpell([owner], state, 1, candidate.id,
      getCardSpellDefinition(candidate) ?? { instructions: [] })
    expect(discounted.ok, discounted.error).toBe(true)
    const unmatched = { ...creature, id: 'unmatched-creature', ownerSeatId: 1 }
    owner.handCards.push(unmatched)
    expect(castSpell([owner], state, 1, unmatched.id,
      getCardSpellDefinition(unmatched) ?? { instructions: [] }).ok).toBe(false)
  })

  it('exiles a dying Elf with Serpent’s Soul-Jar and grants a temporary creature cast permission', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get("Serpent's Soul-Jar")!, 1)
    const elf = { ...creature, id: 'dying-elf', ownerSeatId: 1 }
    owner.battlefieldCards.push(source)
    owner.graveyardCards.push(elf)
    const died = { type: 'creature-died', cardId: elf.id, seatId: owner.id,
      controllerSeatId: owner.id, cardSnapshot: elf, typeLine: elf.type_line }
    const definitions = flatBattlefieldTriggers([owner], [died], state)
    expect(queueTriggeredAbilities([owner], state, [died], definitions)).toBe(1)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    expect(executeRuleInstruction([owner], state, { sourceCardId: source.id,
      controllerSeatId: 1, cardSnapshot: source }, { type: 'effectProgram', program: [
      { op: 'grantLinkedExilePlayPermission', source: 'source', all: true,
        creatureOnly: true, maxCasts: 1 },
    ] }, [])).toBeFalsy()
    expect(owner.graveyardCards).toHaveLength(0)
    expect(owner.exileCards[0]).toMatchObject({
      id: elf.id, exiledWithCardId: source.id, landImpulsePermission: {
        controllerSeatId: 1, creatureOnly: true,
      },
    })
  })

  it('limits Soul-Jar to one creature spell and rejects other card types', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get("Serpent's Soul-Jar")!, 1)
    const first = { ...creature, id: 'jar-creature-one', ownerSeatId: 1,
      exiledWithCardId: source.id }
    const second = { ...creature, id: 'jar-creature-two', ownerSeatId: 1,
      exiledWithCardId: source.id }
    const noncreature = { ...sorcery, id: 'jar-sorcery', ownerSeatId: 1,
      exiledWithCardId: source.id }
    owner.battlefieldCards.push(source)
    owner.exileCards.push(first, second, noncreature)
    owner.manaCounters.green = 1
    owner.manaCounters.blue = 1
    expect(executeRuleInstruction([owner], state, { sourceCardId: source.id,
      controllerSeatId: 1, cardSnapshot: source }, { type: 'effectProgram', program: [
      { op: 'grantLinkedExilePlayPermission', source: 'source', all: true,
        creatureOnly: true, maxCasts: 1 },
    ] }, [])).toBeFalsy()
    const creatureSpellDefinition = {
      ...getCardSpellDefinition(sorcery),
      permanentType: 'creature',
    }
    const firstCast = castSpell([owner], state, 1, first.id,
      creatureSpellDefinition, {}, [], { sourceZone: 'landImpulse' })
    expect(firstCast.ok).toBe(true)
    const secondCast = castSpell([owner], state, 1, second.id,
      creatureSpellDefinition, {}, [], { sourceZone: 'landImpulse' })
    expect(secondCast.ok).toBe(false)
    const wrongType = castSpell([owner], state, 1, noncreature.id,
      getCardSpellDefinition(sorcery), {}, [], { sourceZone: 'landImpulse' })
    expect(wrongType.ok).toBe(false)
  })

  it('pays Serpent’s Soul-Jar costs without sacrificing the artifact', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get("Serpent's Soul-Jar")!, 1)
    const exiled = { ...creature, id: 'jar-activation-creature',
      ownerSeatId: 1, exiledWithCardId: source.id }
    owner.battlefieldCards.push(source)
    owner.exileCards.push(exiled)
    const activated = activateLandAbility([owner], state, 1, source.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(owner.battlefieldCards).toContainEqual(expect.objectContaining({ id: source.id }))
    expect(owner.lifeTotal).toBe(18)
    resolveTopOfStack([owner], state)
    expect(owner.exileCards[0].landImpulsePermission).toMatchObject({
      controllerSeatId: 1, creatureOnly: true, maxCasts: 1,
    })
  })

  it('exiles a spell targeting its controller with Shell of the Last Kappa', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Shell of the Last Kappa')!, 1)
    owner.battlefieldCards.push(source)
    const spell = { id: 'targeting-spell', kind: 'spell', controllerSeatId: 2,
      ownerSeatId: 2, cardSnapshot: { ...instant, id: 'targeting-spell' },
      instructions: [], targets: [{ seatId: 1 }] }
    state.stack.push(spell)
    const seats = [owner, opponent]
    const activated = activateLandAbility(seats, state, 1, source.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, spell.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(owner.exileCards[0]).toMatchObject({
      id: spell.id, exiledWithCardId: source.id,
    })
  })

  it('offers a linked exiled spell through the engine cast decision before sacrificing Shell', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Shell of the Last Kappa')!, 1)
    const linked = { ...instant, id: 'shell-linked-spell', ownerSeatId: 1,
      exiledWithCardId: source.id }
    const target = { ...creature, id: 'shell-spell-target', ownerSeatId: 2,
      power: '2', toughness: '2', damageMarked: 0 }
    owner.battlefieldCards.push(source)
    owner.exileCards.push(linked)
    opponent.battlefieldCards.push(target)
    const seats = [owner, opponent]
    const activated = activateLandAbility(seats, state, 1, source.id, 1)
    expect(activated.ok, activated.error).toBe(true)
    expect(owner.battlefieldCards).not.toContain(source)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'castOffer', sourceZone: 'effect' } })
    expect(state.pendingKeywordChoice.decision.options.map((option: any) => option.id))
      .toEqual([linked.id])
    const cast = castSpellWithEffectOffer(seats, state, 1, linked.id,
      getCardSpellDefinition(linked), { targetCardId: target.id }, [], { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack.map((item: any) => item.cardSnapshot?.id)).toContain(linked.id)
  })

  it('exiles the two chosen sorceries when Spellweaver Helix’s imprint trigger resolves', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Spellweaver Helix')!, 1)
    const first = { ...sorcery, id: 'helix-first', ownerSeatId: 1 }
    const second = { ...sorcery, id: 'helix-second', name: 'Other Sorcery', ownerSeatId: 1 }
    const third = { ...sorcery, id: 'helix-third', name: 'Third Sorcery', ownerSeatId: 1 }
    owner.battlefieldCards.push(source)
    const instantCard = { ...sorcery, id: 'helix-instant', name: 'An Instant', type_line: 'Instant', ownerSeatId: 1 }
    owner.graveyardCards.push(first, second, third, instantCard)
    const seats = [owner]
    const events = [{ type: 'permanent-entered', cardId: source.id, seatId: 1, wasCast: true }]
    const triggers = flatBattlefieldTriggers(seats, events, state)
      .filter((ability: any) => ability.sourceCardId === source.id && ability.eventType === 'permanent-entered')
    expect(queueTriggeredAbilities(seats, state, events, triggers)).toBe(1)
    // Exactly two sorcery cards are offered as targets.
    const decision = (state as any).pendingKeywordChoice?.decision
    expect([decision?.min, decision?.max]).toEqual([2, 2])
    expect(decision?.options.map((option: any) => option.id)).toEqual([first.id, second.id, third.id])
    expect(resolvePendingKeywordChoice(seats, state, 1, { cardIds: [first.id, third.id] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(owner.exileCards.map((card: any) => card.id).sort()).toEqual([first.id, third.id])
    expect(source.spellweaverHelixCardIds).toEqual([first.id, third.id])
    expect(owner.graveyardCards.map((card: any) => card.id)).toEqual([second.id, instantCard.id])
  })

  it('copies the other imprinted sorcery when a card with one’s name is cast (Spellweaver Helix trigger)', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Spellweaver Helix')!, 1)
    const named = { ...sorcery, id: 'helix-named', name: 'Named Sorcery', ownerSeatId: 1, exiledWithCardId: source.id }
    const other = { ...sorcery, id: 'helix-other', name: 'Other Sorcery', ownerSeatId: 1, exiledWithCardId: source.id }
    source.spellweaverHelixCardIds = [named.id, other.id]
    owner.battlefieldCards.push(source)
    owner.exileCards.push(named, other)
    const seats = [owner]
    const events = [{ type: 'spell-cast', seatId: 1, cardId: 'cast-copy', cardName: 'Named Sorcery' }]
    const triggers = flatBattlefieldTriggers(seats, events, state)
      .filter((ability: any) => ability.sourceCardId === source.id && ability.eventType === 'spell-cast')
    expect(queueTriggeredAbilities(seats, state, events, triggers)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    // The trigger is optional ("you may copy").
    if ((state as any).pendingKeywordChoice?.decision?.type === 'yesNo') {
      expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    }
    expect(state.stack.some((item: any) => item.spellCopy === true && item.cardSnapshot?.id === other.id)).toBe(true)
  })

  it('imprints two sorceries and copies the other with Spellweaver Helix', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Spellweaver Helix')!, 1)
    const first = { ...sorcery, id: 'first-sorcery', ownerSeatId: 1 }
    const second = { ...sorcery, id: 'second-sorcery', name: 'Other Sorcery' }
    owner.battlefieldCards.push(source)
    owner.graveyardCards.push(first, second)
    runAction('Spellweaver Helix', [owner], state, 'spellweaverHelixImprint', {
      targetCardIds: [first.id, second.id],
    })
    runAction('Spellweaver Helix', [owner], state, 'spellweaverHelixCopy', {
      instruction: { eventCardSnapshot: first },
    })
    expect(state.stack.some((item) => item.spellCopy === true
      && item.cardSnapshot?.id === second.id)).toBe(true)
  })

  it('sweeps eligible battlefield and graveyard cards with Sphere of Annihilation', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Sphere of Annihilation')!, 1, { counters: { void: 2 } })
    const small = { id: 'small', name: 'Small Creature', type_line: 'Creature', cmc: 2, ownerSeatId: 2 }
    const large = { id: 'large', name: 'Large Creature', type_line: 'Creature', cmc: 3, ownerSeatId: 2 }
    owner.battlefieldCards.push(source)
    opponent.battlefieldCards.push(small, large)
    opponent.graveyardCards.push({ ...small, id: 'small-yard' })
    runAction('Sphere of Annihilation', [owner, opponent], state, 'sphereOfAnnihilation')
    expect(opponent.battlefieldCards.map((card) => card.id)).toEqual(['large'])
    expect(opponent.exileCards.map((card) => card.id)).toContain('small-yard')
    expect(owner.battlefieldCards).toHaveLength(0)
  })

  it('exiles a spell as Synthesis Pod’s activation cost and offers the matching exiled card as it resolves (608.2g)', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Synthesis Pod')!, 1)
    const spell = { id: 'pod-spell', kind: 'spell', controllerSeatId: 1,
      ownerSeatId: 1, cardSnapshot: { ...sorcery, id: 'pod-spell', cmc: 2 } }
    owner.battlefieldCards.push(source)
    state.stack.push(spell)
    const hit = { ...sorcery, id: 'pod-hit', ownerSeatId: 2 }
    opponent.mainDeck.push(hit)
    const activated = activateLandAbility([owner, opponent], state, 1, source.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, spell.id, undefined, undefined, ['life'])
    expect(activated.ok, activated.error).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({
      id: spell.id,
    }))
    expect(state.stack[0].costSpellSnapshot).toMatchObject({ id: 'pod-spell', cmc: 2 })
    const resolved = resolveTopOfStack([owner, opponent], state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: hit.id }))
    expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1,
      decision: { type: 'castOffer', options: [expect.objectContaining({ id: hit.id })] } })
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
  })

  it('copies activated abilities from the artifact or land exiled with Territory Forge', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const target = permanent(cards.get('Wand of Vertebrae')!, 2)
    owner.battlefieldCards.push(permanent(cards.get('Territory Forge')!, 1))
    opponent.battlefieldCards.push(target)
    runAction('Territory Forge', [owner, opponent], state, 'territoryForge', {
      instruction: { targetCardId: target.id },
    })
    const forge = owner.battlefieldCards[0]
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: target.id }))
    expect(forge.copiedActivatedAbilities?.length).toBeGreaterThan(0)
  })

  it('adds memory and copies an eligible legendary creature with The Animus', () => {
    const owner = seat(1)
    const state = turn()
    const legendary = { ...creature, id: 'legendary-memory', type_line: 'Legendary Creature — Elf',
      power: '1', toughness: '1', counters: {}, ownerSeatId: 1 }
    const target = { ...creature, id: 'target-creature', type_line: 'Legendary Creature — Elf',
      power: '1', toughness: '1', ownerSeatId: 1 }
    owner.battlefieldCards.push(permanent(cards.get('The Animus')!, 1), target)
    owner.graveyardCards.push(legendary)
    runAction('The Animus', [owner], state, 'theAnimusImprint', {
      instruction: { targetCardId: legendary.id },
    })
    const activated = activateLandAbility([owner], state, 1,
      cards.get('The Animus')!.id, 0,
      target.id, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, legendary.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(state.stack[0]).toMatchObject({
      secondTargetCardId: legendary.id,
      instructions: [expect.objectContaining({ targetCardId: target.id })],
    })
    resolveTopOfStack([owner], state)
    expect(owner.exileCards[0]?.counters?.memory).toBe(1)
    expect(state.continuousEffects).toContainEqual(expect.objectContaining({
      targetCardId: target.id, layer: 'copy',
    }))
    expect(owner.battlefieldCards).toContainEqual(expect.objectContaining({
      id: cards.get('The Animus')!.id,
    }))
  })

  it('exiles and gains life for an opponent creature death with The Darkness Crystal', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const source = permanent(cards.get('The Darkness Crystal')!, 1)
    const target = { id: 'darkness-target', name: 'Target Creature',
      type_line: 'Creature', cmc: 2, ownerSeatId: 2, rotation: 0 }
    owner.battlefieldCards.push(source)
    opponent.battlefieldCards.push(target)
    destroyPermanentForRules([owner, opponent], turn(), target.id)
    expect(owner.lifeTotal).toBe(22)
    expect(opponent.exileCards[0]).toMatchObject({
      id: target.id, exiledWithCardId: source.id,
    })
  })

  it('reanimates a linked creature with The Darkness Crystal and adds two counters', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('The Darkness Crystal')!, 1)
    const target = { ...creature, id: 'darkness-reanimate', ownerSeatId: 2 }
    owner.battlefieldCards.push(source)
    opponent.battlefieldCards.push(target)
    destroyPermanentForRules([owner, opponent], state, target.id)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({
      id: target.id, exiledWithCardId: source.id,
    }))
    owner.manaCounters.black = 2
    owner.manaCounters.colorless = 4
    const activated = activateLandAbility([owner, opponent], state, 1, source.id, 0,
      target.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(owner.battlefieldCards.map((card) => card.id)).toContain(source.id)
    expect(state.stack[0]).toMatchObject({
      kind: 'activatedAbility', controllerSeatId: 1, sourceCardId: source.id,
    })
    expect(state.stack[0].instructions).toEqual([
      expect.objectContaining({
        type: 'effectProgram',
        choiceCardId: target.id,
        program: [
          { op: 'returnExiledToBattlefield', card: { slot: 'choiceCardId' },
            source: 'source', under: 'controller', tapped: true },
          { op: 'addCounters', objects: { card: { slot: 'choiceCardId' } },
            counterType: '+1/+1', amount: 2 },
        ],
      }),
    ])
    expect(state.stack[0].targets).toContainEqual(expect.objectContaining({
      cardId: target.id, zone: 'exile', requireCreature: true,
    }))
    const resolved = resolveTopOfStack([owner, opponent], state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(owner.battlefieldCards.map((card) => card.id)).toContain(target.id)
    const returned = owner.battlefieldCards.find((card) => card.id === target.id)
    expect(returned).toMatchObject({ rotation: 90, plusOneCounters: 2 })
  })

  it('grants and applies protection from everything with The Stasis Coffin', () => {
    const owner = seat(1)
    const state = turn()
    runAction('The Stasis Coffin', [owner], state, 'theStasisCoffin')
    expect(owner.protectionFromEverything).toBeTruthy()
    const events: Record<string, any>[] = []
    executeRuleInstruction([owner], state, { sourceCardId: 'bolt', controllerSeatId: 2 }, compiled({
      type: 'dealDamage', targetSeatId: 1, amount: 5,
    }), events)
    expect(owner.lifeTotal).toBe(20)
  })

  it('removes all matching copies from an opponent’s zones with The Stone Brain', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('The Stone Brain')!, 1)
    const named = { id: 'named', name: 'Chosen Name', type_line: 'Sorcery', ownerSeatId: 2 }
    opponent.mainDeck.push({ id: 'drawn', name: 'Drawn Card', type_line: 'Instant', ownerSeatId: 2 })
    opponent.handCards.push({ ...named, id: 'hand-name' })
    opponent.graveyardCards.push({ ...named, id: 'yard-name' })
    opponent.mainDeck.push({ ...named, id: 'deck-name' })
    opponent.mainDeck.push({ id: 'replacement-draw', name: 'Replacement Draw',
      type_line: 'Sorcery', ownerSeatId: 2 })
    owner.battlefieldCards.push(source)
    const activated = activateLandAbility([owner, opponent], state, 1, source.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, 'Chosen Name')
    expect(activated.ok).toBe(true)
    expect(state.stack[0]).toMatchObject({
      chosenCardName: 'Chosen Name',
      instructions: [expect.objectContaining({ targetSeatId: 2 })],
    })
    resolveTopOfStack([owner, opponent], state)
    expect(opponent.exileCards).toHaveLength(3)
    expect(opponent.handCards).toHaveLength(1)
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(opponent.handCount).toBe(opponent.handCards.length)
    expect(opponent.graveyardCount).toBe(opponent.graveyardCards.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
  })

  it('uses the generic name decision when The Stone Brain resolves without a chosen name', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const source = permanent(cards.get('The Stone Brain')!, 1)
    owner.battlefieldCards.push(source)
    const named = { id: 'stone-name', name: 'Chosen Name', type_line: 'Sorcery', ownerSeatId: 2 }
    opponent.handCards.push(named)
    opponent.mainDeck.push({ id: 'stone-draw', name: 'Replacement Draw', type_line: 'Instant', ownerSeatId: 2 })
    const state = turn()
    state.stack.push({ id: 'stone-brain-stack', kind: 'activatedAbility', controllerSeatId: 1,
      sourceCardId: source.id, cardSnapshot: source, targets: [],
      // The Stone Brain is an effect program at the source.
      instructions: [{"type":"effectProgram","targets":[{"seatId":"targetSeat"}],"targetSeatId":2,"program":[{"do":"if","condition":{"playerExists":{"seat":{"slot":"targetSeatId"}}},"then":[{"do":"if","condition":{"not":{"bound":"chosenCardName"}},"then":[{"do":"chooseName","chooser":"you","nameKind":"cardName","bind":"chosenCardName","prompt":"Choose a card name."}]},{"op":"exileCardsNamedFromZones","player":{"seat":{"slot":"targetSeatId"}},"nameFrom":"chosenCardName","zones":["graveyard","hand","library"],"maximum":4,"bindHandCount":"stoneBrainHandCount"},{"op":"draw","players":{"seat":{"slot":"targetSeatId"}},"amount":{"boundNumber":"stoneBrainHandCount"}},{"op":"shuffle","players":{"seat":{"slot":"targetSeatId"}}}]}]}] })
    expect(resolveTopOfStack([owner, opponent], state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'chooseName', nameKind: 'cardName' } })
    const answered = resolvePendingKeywordChoice([owner, opponent], state, 1,
      { type: 'chooseName', value: 'Chosen Name' })
    expect(answered.ok).toBe(true)
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: 'stone-name' }))
    expect(opponent.handCards).toHaveLength(1)
    expect(opponent.handCount).toBe(1)
  })

  it('exiles multiple targeted graveyards through shared movement with exact events', () => {
    const owner = seat(1)
    const firstTarget = seat(2)
    const secondTarget = seat(3)
    const firstCard = { id: 'first-graveyard-card', name: 'First Card' }
    const secondCard = { id: 'second-graveyard-card', name: 'Second Card' }
    firstTarget.graveyardCards.push(firstCard)
    secondTarget.graveyardCards.push(secondCard)
    const events: Record<string, any>[] = []

    expect(executeRuleInstruction([owner, firstTarget, secondTarget], turn(), {
      controllerSeatId: owner.id, sourceCardId: 'source-card',
    }, { type: 'effectProgram', program: [{ op: 'exileGraveyard', reportCards: true,
      players: { set: 'all', where: { seats: [firstTarget.id, secondTarget.id] } } }] },
    events)).toBeFalsy()

    expect(firstTarget.exileCards).toEqual([firstCard])
    expect(secondTarget.exileCards).toEqual([secondCard])
    expect(firstTarget.graveyardCount).toBe(firstTarget.graveyardCards.length)
    expect(secondTarget.graveyardCount).toBe(secondTarget.graveyardCards.length)
    expect(firstTarget.exileCount).toBe(firstTarget.exileCards.length)
    expect(secondTarget.exileCount).toBe(secondTarget.exileCards.length)
    expect(events).toEqual([
      { type: 'card-exiled', seatId: firstTarget.id, cardId: firstCard.id },
      { type: 'card-exiled', seatId: secondTarget.id, cardId: secondCard.id },
      // TM3: cards leaving a graveyard are always reported.
      { type: 'cards-left-graveyard', seatId: firstTarget.id, cardIds: [firstCard.id] },
      { type: 'cards-left-graveyard', seatId: secondTarget.id, cardIds: [secondCard.id] },
    ])
  })

  it('exiles each opponent graveyard but leaves the controller’s graveyard unchanged', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const controllerCard = { id: 'controller-graveyard-card', name: 'Controller Card' }
    const opponentCard = { id: 'opponent-graveyard-card', name: 'Opponent Card' }
    owner.graveyardCards.push(controllerCard)
    opponent.graveyardCards.push(opponentCard)
    const events: Record<string, any>[] = []

    expect(executeRuleInstruction([owner, opponent], turn(), {
      controllerSeatId: owner.id, sourceCardId: 'source-card',
    }, { type: 'effectProgram', program: [{ op: 'exileGraveyard', players: 'opponents', reportCards: true }] }, events)).toBeFalsy()

    expect(owner.graveyardCards).toEqual([controllerCard])
    expect(opponent.graveyardCards).toEqual([])
    expect(opponent.exileCards).toEqual([opponentCard])
    expect(opponent.graveyardCount).toBe(opponent.graveyardCards.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
    expect(events).toEqual([
      { type: 'card-exiled', seatId: opponent.id, cardId: opponentCard.id },
      // TM3: cards leaving a graveyard are always reported.
      { type: 'cards-left-graveyard', seatId: opponent.id, cardIds: [opponentCard.id] },
    ])
  })

  it('imprints Thought Prison and damages a player for a matching spell', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Thought Prison')!, 1)
    owner.battlefieldCards.push(source)
    const card = { ...sorcery, id: 'imprinted-prison', ownerSeatId: 2 }
    opponent.handCards.push(card)
    runAction('Thought Prison', [owner, opponent], state, 'thoughtPrisonImprint', {
      instruction: { targetSeatId: 2, chosenCardId: card.id },
    })
    // The imprinted card is exiled with Thought Prison.
    expect(opponent.exileCards.find((item: any) => item.id === card.id)?.exiledWithCardId).toBe(source.id)
    // A spell sharing the imprinted card's mana value triggers it; one that
    // shares neither color nor mana value does not.
    const castEvent = (manaValue: number) => [{ type: 'spell-cast', seatId: 2, cardId: `spell-${manaValue}`,
      manaValue, spellColors: [] }]
    const seats = [owner, opponent]
    const prisonTriggers = (events: object[]) => flatBattlefieldTriggers(seats, events, state)
      .filter((ability: any) => ability.sourceCardId === source.id && ability.eventType === 'spell-cast')
    expect(queueTriggeredAbilities(seats, state, castEvent(card.cmc + 1),
      prisonTriggers(castEvent(card.cmc + 1)))).toBe(0)
    expect(queueTriggeredAbilities(seats, state, castEvent(card.cmc), prisonTriggers(castEvent(card.cmc)))).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(opponent.lifeTotal).toBe(18)
  })

  it('reveals the targeted hand and uses a generic decision for Thought Prison’s imprint', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Thought Prison')!, 1)
    const chosen = { ...sorcery, id: 'prison-choice', ownerSeatId: 2 }
    const land = { id: 'prison-land', name: 'Land', type_line: 'Basic Land', ownerSeatId: 2 }
    const otherSpell = { ...sorcery, id: 'prison-other-choice', name: 'Other Sorcery', ownerSeatId: 2 }
    opponent.handCards.push(chosen, otherSpell, land)
    owner.battlefieldCards.push(source)
    const enteredEvent = {
      type: 'permanent-entered', cardId: source.id, seatId: owner.id,
      controllerSeatId: owner.id, wasCast: true,
    }
    const triggerDefinitions = flatBattlefieldTriggers(
      [owner, opponent], [enteredEvent], state,
    )
    expect(queueTriggeredAbilities(
      [owner, opponent], state, [enteredEvent], triggerDefinitions,
    )).toBe(1)
    expect(state.stack).toMatchObject([{
      kind: 'triggeredAbility',
      // The imprint is an effect program at the source.
      instructions: [expect.objectContaining({ type: 'effectProgram', targets: [{ seatId: 'targetSeat' }] })],
    }])
    expect(triggerTargetView(state)).toMatchObject({
      kind: 'triggerTarget', candidateSeatIds: [1, 2],
    })
    expect(resolvePendingKeywordChoice([owner, opponent], state, 1, {
      seatId: 2, value: '2',
    }).ok).toBe(true)
    const pending = resolveTopOfStack([owner, opponent], state)
    expect(pending).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'chooseObjects' },
    })
    const restoredState = JSON.parse(JSON.stringify(state))
    Object.assign(restoredState, sanitizeRulesRuntimeState(restoredState))
    expect(restoredState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: 1,
      decision: { type: 'chooseObjects' },
    })
    const resolved = resolvePendingKeywordChoice([owner, opponent], restoredState, 1, {
      value: chosen.id,
    })
    expect(resolved.ok).toBe(true)
    expect(restoredState.pendingKeywordChoice).toBeNull()
    expect(opponent.handCards.map((card) => card.id)).toEqual([otherSpell.id, land.id])
    expect(opponent.exileCards).toContainEqual(expect.objectContaining({ id: chosen.id }))
    expect(restoredState.stack).toHaveLength(0)
    expect(source).toMatchObject({
      imprintedCardName: chosen.name,
      imprintedCardManaValue: chosen.cmc,
    })
  })

  it('shuffles a target graveyard into its owner’s library with Thran Foundry', () => {
    const owner = seat(1)
    const target = seat(2)
    const card = { id: 'shuffled-card', name: 'Test Card', type_line: 'Sorcery', ownerSeatId: 2 }
    target.graveyardCards.push(card)
    const state = turn()
    const source = permanent(cards.get('Thran Foundry')!, 1)
    owner.battlefieldCards.push(source)
    const activated = activateLandAbility([owner, target], state, 1, source.id, 0,
      undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    const resolved = resolveTopOfStack([owner, target], state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(target.graveyardCards).toHaveLength(0)
    expect(target.mainDeck).toContainEqual(card)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({ id: source.id }))
  })

  it('exiles top cards and schedules an extra turn for the greatest Timesifter result', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    owner.mainDeck.push({ id: 'low', cmc: 1, ownerSeatId: 1 })
    opponent.mainDeck.push({ id: 'high', cmc: 5, ownerSeatId: 2 })
    runAction('Timesifter', [owner, opponent], state, 'timesifter')
    expect(opponent.exileCards.map((card) => card.id)).toEqual(['high'])
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
    expect(state.extraTurnSeatIds).toEqual([2])
  })

  it('repeats tied Timesifter reveals until a single player has the greatest card', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    owner.mainDeck.push(
      { id: 'owner-breaker', cmc: 2, ownerSeatId: 1 },
      { id: 'owner-tie', cmc: 3, ownerSeatId: 1 },
    )
    opponent.mainDeck.push(
      { id: 'opponent-breaker', cmc: 5, ownerSeatId: 2 },
      { id: 'opponent-tie', cmc: 3, ownerSeatId: 2 },
    )
    runAction('Timesifter', [owner, opponent], state, 'timesifter')
    expect(owner.exileCards.map((card) => card.id)).toEqual(['owner-tie', 'owner-breaker'])
    expect(opponent.exileCards.map((card) => card.id)).toEqual(['opponent-tie', 'opponent-breaker'])
    expect(owner.deckCount).toBe(owner.mainDeck.length)
    expect(owner.exileCount).toBe(owner.exileCards.length)
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
    expect(state.extraTurnSeatIds).toEqual([2])
  })

  it('exiles Ugin’s Nexus and grants its controller an extra turn when it dies', () => {
    const owner = seat(1)
    const source = permanent(cards.get("Ugin's Nexus")!, 1)
    owner.battlefieldCards.push(source)
    const state = turn()
    destroyPermanentForRules([owner], state, source.id)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({ id: source.id }))
    expect(state.extraTurnSeatIds).toEqual([1])
  })

  it('adds energy and damages opponents for Unstable Amulet casts from outside hand', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    const source = permanent(cards.get('Unstable Amulet')!, 1)
    owner.battlefieldCards.push(source)
    const energyEvents: Record<string, any>[] = []
    expect(executeRuleInstruction([owner, opponent], state, {
      sourceCardId: source.id, controllerSeatId: 1, cardSnapshot: source,
    }, { type: 'effectProgram', program: [{ op: 'addEnergy', players: 'you', amount: 2,
      event: 'energy-counters-added' }] }, energyEvents)).toBeFalsy()
    expect(energyEvents).toContainEqual({ type: 'energy-counters-added', seatId: 1, amount: 2 })
    const events: Record<string, any>[] = []
    executeRuleInstruction([owner, opponent], state, {
      sourceCardId: source.id, controllerSeatId: 1, cardSnapshot: source,
    }, compiled({ type: 'dealDamageToEachOpponent', seatId: 'controller', amount: 1 }), events)
    expect(owner.energyCounters).toBe(2)
    expect(opponent.lifeTotal).toBe(19)
  })

  it('keeps prior Unstable Amulet cards exiled but removes their play permission', () => {
    const owner = seat(1)
    const state = turn()
    const first = { id: 'amulet-first', name: 'First', type_line: 'Sorcery' }
    const second = { id: 'amulet-second', name: 'Second', type_line: 'Sorcery' }
    owner.mainDeck.push(first, second)
    const amulet = permanent(cards.get('Unstable Amulet')!, 1)
    owner.battlefieldCards.push(amulet)
    const exileTopProgram = { type: 'effectProgram', program: [{ op: 'exileTopForPlay',
      library: 'you', permission: 'play', duration: 'untilAnotherCardExiledWithSource',
      linkToSource: true, clearPreviousLinkedPermission: true }] }
    const resolveExileTop = () => executeRuleInstruction([owner], state, {
      sourceCardId: amulet.id, controllerSeatId: 1, cardSnapshot: amulet,
    }, exileTopProgram, [])
    expect(resolveExileTop()).toBeFalsy()
    const firstExiled = owner.exileCards[0]
    expect(firstExiled.landImpulsePermission).toBeTruthy()
    expect(resolveExileTop()).toBeFalsy()
    expect(owner.exileCards.map((card) => card.id)).toEqual([second.id, first.id])
    expect(firstExiled.landImpulsePermission).toBeUndefined()
    expect(owner.graveyardCards).toHaveLength(0)
    expect(owner.exileCards[1].landImpulsePermission).toBeTruthy()
    expect(owner.deckCount).toBe(owner.mainDeck.length)
    expect(owner.exileCount).toBe(owner.exileCards.length)
  })

  it('activates Wand of Vertebrae with several graveyard targets', () => {
    // Activation fills the effect programs' list of targets.
    for (const name of ['Wand of Vertebrae']) {
      const owner = seat(1)
      const state = turn()
      const first = { id: 'yard-1', name: 'Yard 1', type_line: 'Instant', ownerSeatId: 1 }
      const second = { id: 'yard-2', name: 'Yard 2', type_line: 'Creature', ownerSeatId: 1 }
      const third = { id: 'yard-3', name: 'Yard 3', type_line: 'Sorcery', ownerSeatId: 1 }
      owner.graveyardCards.push(first, second, third)
      const source = permanent(cards.get(name)!, 1)
      owner.battlefieldCards.push(source)
      owner.manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const abilityIndex = getCardRuleDefinition(source)!.activatedAbilities!
        .findIndex((ability: any) => ability.instructions?.[0]?.targetCardIds)
      const activation = activateLandAbility([owner], state, 1, source.id, abilityIndex,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, [first.id, second.id])
      expect(activation.ok, name + ': ' + activation.error).toBe(true)
      const resolution = resolveTopOfStack([owner], state)
      expect(resolution.ok, name + ': ' + resolution.error).toBe(true)
      expect(owner.graveyardCards.map((card: any) => card.id), name).toEqual([third.id])
      expect(owner.mainDeck.map((card: any) => card.id).sort(), name).toEqual([first.id, second.id])
    }
  })

  it('mills and shuffles up to five graveyard cards with Wand of Vertebrae', () => {
    const owner = seat(1)
    const state = turn()
    owner.mainDeck.push({ id: 'top', name: 'Top', type_line: 'Sorcery' })
    const first = { id: 'yard-1', name: 'Yard 1', type_line: 'Instant' }
    const second = { id: 'yard-2', name: 'Yard 2', type_line: 'Creature' }
    owner.graveyardCards.push(first, second)
    const wand = permanent(cards.get('Wand of Vertebrae')!, 1)
    owner.battlefieldCards.push(wand)
    expect(executeRuleInstruction([owner], state, {
      sourceCardId: wand.id, controllerSeatId: 1, cardSnapshot: wand,
    }, compiled({ type: 'millCards', seatId: 'controller', count: 1 }), [])).toBeFalsy()
    owner.battlefieldCards = owner.battlefieldCards.filter((item) => item.id !== wand.id)
    runAction('Wand of Vertebrae', [owner], state, 'wandOfVertebraeShuffle', {
      targetCardIds: [first.id, second.id],
    })
    expect(owner.graveyardCards).toHaveLength(1)
    expect(owner.mainDeck).toHaveLength(2)
    expect(owner.graveyardCount).toBe(owner.graveyardCards.length)
    expect(owner.deckCount).toBe(owner.mainDeck.length)
  })

  it("taps nonattacking creatures and damages the active player with Angel's Trumpet", () => {
    const owner = seat(1)
    const active = seat(2)
    const state = turn()
    const attacker = { ...creature, id: 'trumpet-attacker', ownerSeatId: 2 }
    const untapped = { ...creature, id: 'trumpet-untapped', ownerSeatId: 2,
      isIllusionaryMaskFaceDown: true, isMorphedFaceDown: true, faceDown: true }
    active.battlefieldCards.push(attacker, untapped)
    state.attackers = [{ cardId: attacker.id }]
    runAction("Angel's Trumpet", [owner, active], state, 'angelsTrumpet', {
      eventSeatId: active.id,
    })
    expect(attacker.rotation).toBeUndefined()
    expect(untapped.rotation).toBe(90)
    expect(untapped.isIllusionaryMaskFaceDown).toBeUndefined()
    expect(untapped.isMorphedFaceDown).toBeUndefined()
    expect(active.lifeTotal).toBe(19)
  })

  it("grants a free end-of-turn play permission to one random linked card with River Song's Diary", () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get("River Song's Diary")!, 1)
    const linked = Array.from({ length: 4 }, (_, index) => ({
      ...instant, id: `diary-linked-${index}`, ownerSeatId: 1, exiledWithCardId: source.id,
    }))
    owner.battlefieldCards.push(source)
    owner.exileCards.push(...linked)
    runAction("River Song's Diary", [owner], state, 'riverSongsDiaryCast')
    const permitted = linked.filter((card) => card.landImpulsePermission)
    expect(permitted).toHaveLength(1)
    expect(permitted[0].landImpulsePermission).toMatchObject({
      controllerSeatId: 1, sourceCardId: source.id, kind: 'play', free: true,
      duration: 'endOfCurrentTurn',
    })
  })

  it('exiles an instant or sorcery from each opponent and offers the cards after rolling', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    opponent.mainDeck.push(
      { ...sorcery, id: 'revealed-sorcery', ownerSeatId: 2 },
      { id: 'remainder', name: 'Remainder', type_line: 'Creature' },
    )
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    let result: ReturnType<typeof runAction>
    try { result = runAction('Wand of Wonder', [owner, opponent], state, 'wandOfWonder') }
    finally { vi.restoreAllMocks() }
    expect(opponent.exileCards.some((card) => card.id === 'revealed-sorcery')).toBe(true)
    expect(opponent.mainDeck).toHaveLength(1)
    expect(opponent.deckCount).toBe(opponent.mainDeck.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
    expect(state.pendingExileSpellCast).toBeUndefined()
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(state.pendingKeywordChoice?.decision.options.map((option: any) => option.id))
      .toContain('revealed-sorcery')
    expect(result!.events.some((event) => event.type === 'dice-rolled' && event.result === 20)).toBe(true)
    const cast = castSpellWithEffectOffer([owner, opponent], state, 1, 'revealed-sorcery',
      getCardSpellDefinition(sorcery), {}, [], { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack.some((item: any) => item.cardSnapshot?.id === 'revealed-sorcery')).toBe(true)
  })

  it('returns a creature with Whip of Erebos and exiles it at the next end step', () => {
    const owner = seat(1)
    const state = turn()
    const target = { ...creature, id: 'whip-creature', ownerSeatId: 1 }
    owner.graveyardCards.push(target)
    runAction('Whip of Erebos', [owner], state, 'whipOfErebos', {
      instruction: { targetCardId: target.id },
    })
    expect(owner.battlefieldCards.some((card) => card.id === target.id)).toBe(true)
    const returned = owner.battlefieldCards.find((card) => card.id === target.id)!
    expect(deriveCardCharacteristics(returned,
      getBattlefieldContinuousEffects([owner]), [owner], state).keywords).toContain('Lifelink')
    const endStep = advanceCombatStep([owner], { ...state, step: 'postcombatMain' },
      getBattlefieldTriggeredAbilities)
    expect(endStep.ok, endStep.error).toBe(true)
    expect(owner.exileCards.some((card) => card.id === target.id)).toBe(true)
  })

  it('deals damage after exiling two cards with Whirling Catapult', () => {
    const owner = seat(1)
    const opponent = seat(2)
    const state = turn()
    owner.mainDeck.push({ id: 'top-one' }, { id: 'top-two' })
    const source = permanent(cards.get('Whirling Catapult')!, 1)
    owner.battlefieldCards.push(source)
    opponent.battlefieldCards.push({
      id: 'flying-creature', name: 'Flyer', type_line: 'Creature',
      keywords: ['Flying'], power: '1', toughness: '2', ownerSeatId: 2,
    })
    const activated = activateLandAbility([owner, opponent], state, 1, source.id, 0)
    expect(activated.ok).toBe(true)
    expect(owner.mainDeck).toHaveLength(0)
    expect(owner.exileCards).toHaveLength(2)
    resolveTopOfStack([owner, opponent], state)
    expect(opponent.lifeTotal).toBe(19)
    expect(opponent.battlefieldCards[0].damageMarked).toBe(1)
    expect(owner.battlefieldCards).toContainEqual(expect.objectContaining({ id: source.id }))
  })

  it('casts the matching graveyard spell for free with Wishing Well and exiles it on resolution', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Wishing Well')!, 1, { counters: { coin: 3 } })
    const card = { ...sorcery, id: 'well-spell', ownerSeatId: 1 }
    owner.battlefieldCards.push(source)
    owner.graveyardCards.push(card)
    owner.mainDeck.push({ id: 'draw-one' }, { id: 'draw-two' })
    runAction('Wishing Well', [owner], state, 'wishingWellCast', {
      instruction: { targetCardId: card.id },
    })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', chooserSeatId: 1 })
    const response = castSpellWithEffectOffer([owner], state, 1, card.id,
      getCardSpellDefinition(card), {}, [], { sourceZone: 'effect' })
    expect(response.ok).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.stack.at(-1)).toMatchObject({
      kind: 'spell', cardSnapshot: { id: card.id }, exileIfWouldEnterGraveyard: true,
    })
    expect(owner.graveyardCards).toHaveLength(0)
    resolveTopOfStack([owner], state)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({ id: card.id }))
  })

  it('queues Wishing Well’s counter trigger only when an exact-mana-value spell is available', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Wishing Well')!, 1)
    const eligible = { ...sorcery, id: 'matching-well-spell', cmc: 1, ownerSeatId: 1 }
    const ineligible = { ...instant, id: 'nonmatching-well-spell', cmc: 2, ownerSeatId: 1 }
    owner.battlefieldCards.push(source)
    owner.graveyardCards.push(eligible, ineligible)
    const instruction = getCardRuleDefinition(source)?.activatedAbilities?.[0]?.instructions?.[0]
    expect(instruction?.type).toBe('effectProgram')
    const events: Record<string, any>[] = []
    const error = executeRuleInstruction([owner], state, {
      sourceCardId: source.id, controllerSeatId: owner.id, cardSnapshot: source,
    }, instruction!, events)
    expect(error).toBeFalsy()
    const definitions = flatBattlefieldTriggers([owner], events, state)
    const queued = queueTriggeredAbilities([owner], state, events, definitions)
    expect(queued).toBe(1)
  })

  it('keeps Wishing Well on the battlefield when its tap ability adds a coin counter', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get('Wishing Well')!, 1)
    owner.battlefieldCards.push(source)
    const activated = activateLandAbility([owner], state, 1, source.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    resolveTopOfStack([owner], state)
    expect(owner.battlefieldCards).toContainEqual(expect.objectContaining({
      id: source.id, coinCounters: 1,
    }))
  })

  it('exiles and copies a graveyard instant or sorcery with Wizard’s Spellbook', () => {
    const owner = seat(1)
    const card = { ...instant, id: 'spellbook-card', ownerSeatId: 1 }
    owner.graveyardCards.push(card)
    const state = turn()
    const source = permanent(cards.get("Wizard's Spellbook")!, 1)
    owner.battlefieldCards.push(source)
    // The real activation, targeting the graveyard card.
    const activated = activateLandAbility([owner], state, 1, source.id, 0, undefined, undefined, undefined,
      undefined, card.id)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({ id: card.id, exiledWithCardId: source.id }))
    // Every result copies the card (free, or for {1}).
    expect(state.stack.some((item: any) => item.spellCopy === true && item.cardSnapshot?.id === card.id)).toBe(true)
  })

  it('copies every card exiled with Wizard’s Spellbook on a 20', () => {
    const owner = seat(1)
    const state = turn()
    const source = permanent(cards.get("Wizard's Spellbook")!, 1)
    const earlier = { ...sorcery, id: 'spellbook-earlier', ownerSeatId: 1, exiledWithCardId: source.id }
    const card = { ...instant, id: 'spellbook-new', ownerSeatId: 1 }
    owner.battlefieldCards.push(source)
    owner.exileCards.push(earlier)
    owner.graveyardCards.push(card)
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999)
    try {
      expect(activateLandAbility([owner], state, 1, source.id, 0, undefined, undefined, undefined,
        undefined, card.id).ok).toBe(true)
      expect(resolveTopOfStack([owner], state).ok).toBe(true)
    } finally {
      random.mockRestore()
    }
    const copies = state.stack.filter((item: any) => item.spellCopy === true)
      .map((item: any) => [item.cardSnapshot?.id, item.castWithoutPayingManaCost])
    expect(copies).toEqual(expect.arrayContaining([[earlier.id, true], [card.id, true]]))
  })

  it('mills two cards, exiles a random nonland, and casts a copy with Wondrous Crucible', () => {
    const owner = seat(1)
    const state = turn()
    owner.mainDeck.push(
      { ...sorcery, id: 'crucible-top-one', ownerSeatId: 1 },
      { id: 'crucible-top-two', type_line: 'Land', cmc: 0, ownerSeatId: 1 },
    )
    runAction('Wondrous Crucible', [owner], state, 'wondrousCrucible')
    expect(owner.exileCards.some((card) => card.id === 'crucible-top-one')).toBe(true)
    expect(owner.deckCount).toBe(owner.mainDeck.length)
    expect(owner.graveyardCount).toBe(owner.graveyardCards.length)
    expect(owner.exileCount).toBe(owner.exileCards.length)
    expect(state.stack.some((item) => item.spellCopy === true)).toBe(true)
  })

  it('exiles creatures for Yggdrasil and returns one creature from its linked exile', () => {
    const owner = seat(1)
    const state = turn()
    const graveyardCreature = { ...creature, id: 'yggdrasil-yard', ownerSeatId: 1 }
    const graveyardSorcery = { ...sorcery, id: 'yggdrasil-sorcery', ownerSeatId: 1 }
    owner.graveyardCards.push(graveyardCreature, graveyardSorcery)
    const sourceCard = permanent(cards.get('Yggdrasil, Rebirth Engine')!, 1)
    owner.battlefieldCards.push(sourceCard)
    const enterInstruction = getCardRuleDefinition(sourceCard)?.triggeredAbilities?.[0]?.instructions?.[0]
    expect(enterInstruction?.type).toBe('effectProgram')
    expect(executeRuleInstruction([owner], state, {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, enterInstruction, [])).toBeFalsy()
    expect(owner.graveyardCards).toContain(graveyardSorcery)
    expect(owner.exileCards).toContainEqual(expect.objectContaining({
      id: graveyardCreature.id, exiledWithCardId: sourceCard.id,
    }))
    owner.manaCounters.colorless = 4
    const activated = activateLandAbility([owner], state, 1,
      sourceCard.id, 1, graveyardCreature.id)
    expect(activated.ok, activated.error).toBe(true)
    resolveTopOfStack([owner], state)
    expect(owner.exileCards).toHaveLength(0)
    expect(owner.battlefieldCards.some((card) => card.id === graveyardCreature.id)).toBe(true)
    expect(deriveCardCharacteristics(graveyardCreature, state.continuousEffects ?? [], [owner], state)
      .keywords).toContain('Haste')
  })

  it('exiles the top three Yggdrasil cards linked to it', () => {
    const owner = seat(1)
    const source = { ...cards.get('Yggdrasil, Rebirth Engine')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(source)
    const top = [0, 1, 2].map((index) => ({
      ...creature, id: `yggdrasil-top-${index}`, name: `Top Creature ${index}`, ownerSeatId: 1,
    }))
    owner.mainDeck.push(...top)
    const state = turn()
    const activated = activateLandAbility([owner], state, 1, source.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack([owner], state).ok).toBe(true)
    expect(owner.mainDeck).toHaveLength(0)
    expect(owner.exileCards.map((item) => item.id)).toEqual(top.map((item) => item.id))
    expect(owner.exileCards.every((item) => item.exiledWithCardId === source.id)).toBe(true)
  })
})
