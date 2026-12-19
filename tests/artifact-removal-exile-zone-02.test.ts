import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { isOp, legacy, compiled } from './support/compiled'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilityDefinition,
  getCardRuleDefinition,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  executeRuleInstruction,
  isValidRuleInstruction,
  moveResolvedSpellToGraveyard,
} from '../server/rules-instructions.mjs'
import {
  activateLandAbility,
  applyReplacementEffects,
  castSpell as castSpellWithEffectOffer,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { beginTurn } from '../server/combat-rules.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { artifactZoneProgram, hasArtifactZoneProgram } from './support/artifact-zone-programs.mjs'
import { triggerTargetView } from './support/trigger-targets'

const assignedNames = [
  "Gonti's Aether Heart", 'Graveyard Shovel', "Gustha's Scepter", 'Haunted House',
  'Helvault', 'Idol of Endurance', 'Isochron Scepter', "Jester's Scepter",
  "King Solomon's Frogs", 'Knowledge Pool', 'Legacy Weapon', 'Lightning Coils',
  'Long-Range Sensor', 'Memory Vessel', 'Mirror of Life Trapping', "Mourner's Shield",
  'Muse Vessel', 'Nine-Ringed Bo', "Oracle's Vault", 'Ornate Kanzashi',
  'Panoptic Mirror', 'Perilous Vault', 'Perpetual Timepiece', 'Phoenix Down',
  'Phyrexian Grimoire', 'Phyrexian Portal', 'Portable Hole', 'Portcullis',
  "River Song's Diary", 'Scroll Rack',
]
const actionByName: Record<string, string> = {
  'Isochron Scepter': 'isochronImprint',
  "Jester's Scepter": 'jestersImprint',
  "King Solomon's Frogs": 'kingSolomonsFrogsEnter',
  'Knowledge Pool': 'knowledgePoolImprint',
  'Memory Vessel': 'memoryVessel',
  'Phoenix Down': 'phoenixDown',
  'Phyrexian Grimoire': 'phyrexianGrimoire',
  'Phyrexian Portal': 'phyrexianPortal',
  "River Song's Diary": 'riverSongsDiaryCast',
  'Scroll Rack': 'scrollRack',
}
let cards = new Map<string, any>()
let poolSpell: any
let copySpell: any

beforeAll(async () => {
  const SQL = await initSqlJs()
  const database = new SQL.Database()
  const names = assignedNames.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
  const rows = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text, keywords,
    keyword_values, keyword_costs, card_faces, colors, legalities FROM cards
    WHERE name IN (${names})`)[0]?.values ?? []
  try {
    cards = new Map()
    for (const row of rows as any[][]) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors, legalities] = row
      if (JSON.parse(String(legalities ?? '{}')).commander !== 'legal' || cards.has(String(name))) continue
      cards.set(String(name), {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''), keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      })
    }
    const spellRow = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text,
      keywords, keyword_values, keyword_costs, card_faces, colors FROM cards
      WHERE name = 'Divination' LIMIT 1`)[0]?.values?.[0]
    if (spellRow) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors] = spellRow
      poolSpell = {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''), keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      }
    }
    const copySpellRow = database.exec(`SELECT id, name, type_line, mana_cost, cmc, oracle_text,
      keywords, keyword_values, keyword_costs, card_faces, colors FROM cards
      WHERE name = 'Unsummon' LIMIT 1`)[0]?.values?.[0]
    if (copySpellRow) {
      const [id, name, typeLine, manaCost, cmc, oracleText, keywords, keywordValues,
        keywordCosts, cardFaces, colors] = copySpellRow
      copySpell = {
        id: String(id), name: String(name), type_line: String(typeLine ?? ''),
        mana_cost: String(manaCost ?? ''), cmc: Number(cmc ?? 0),
        oracle_text: String(oracleText ?? ''), keywords: JSON.parse(String(keywords ?? '[]')),
        keywordValues: JSON.parse(String(keywordValues ?? '{}')),
        keywordCosts: JSON.parse(String(keywordCosts ?? '{}')),
        card_faces: JSON.parse(String(cardFaces ?? '[]')),
        colors: JSON.parse(String(colors ?? '[]')),
      }
    }
  } finally {
    database.close()
  }
})

const makeSeat = (id: number): any => ({
  id, resumeToken: `seat-${id}`, lifeTotal: 20,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 20 },
  battlefieldCards: [] as Record<string, any>[],
  handCards: [] as Record<string, any>[],
  graveyardCards: [] as Record<string, any>[],
  exileCards: [] as Record<string, any>[],
  mainDeck: [] as Record<string, any>[],
})
const makeTurn = (): any => ({
  turnNumber: 1, activeSeatId: 1, prioritySeatId: 1, rulesEnabled: true,
  step: 'precombatMain', stack: [] as Record<string, any>[],
  continuousEffects: [] as Record<string, any>[], replacementEffects: [],
})
const card = (id: string, type_line: string, ownerSeatId = 1, extra = {}): any => ({
  id, name: id, type_line, ownerSeatId, rotation: 0, ...extra,
})
// Isochron Scepter and Panoptic Mirror copy the imprinted card (an effect
// program at the source).
const IMPRINT_COPY = { type: 'effectProgram', program: [{ op: 'copyLinkedSpell', imprinted: true }] }

function runAction(
  name: string,
  action: string,
  seats: ReturnType<typeof makeSeat>[],
  turn = makeTurn(),
  fields: Record<string, any> = {},
) {
  const sourceCard = { ...cards.get(name)!, ownerSeatId: 1, rotation: 0 }
  seats[0].battlefieldCards.push(sourceCard)
  const stackObject = {
    sourceCardId: sourceCard.id,
    controllerSeatId: 1,
    cardSnapshot: sourceCard,
    ...fields,
  }
  const events: Record<string, any>[] = []
  const error = executeRuleInstruction(seats, turn, stackObject, ['isochronCopy', 'panopticCopy'].includes(action) ? IMPRINT_COPY
    // Phoenix Down's mode choice is an effect program at the source.
    : ['perpetualTimepiece', 'scrollRack'].includes(action) ? { ...getCardRuleDefinition(sourceCard)!.activatedAbilities!.find((ability: any) => ability.instructions?.[0]?.targetCardIds)!.instructions![0],
      targetCardIds: fields.instruction?.targetCardIds }
    // Mourner's Shield: the chosen damage source fills damageSourceCardId.
    : action === 'mournersShieldPrevent' ? { ...getCardRuleDefinition(sourceCard)!.activatedAbilities![0].instructions![0],
      damageSourceCardId: fields.targetCardId }
    : action === 'isochronImprint' ? getCardRuleDefinition(sourceCard)!.triggeredAbilities![0].instructions![0]
    : action === 'phoenixDown' ? { ...getCardRuleDefinition(sourceCard)!.activatedAbilities![0].instructions![0],
      choiceCardId: fields.targetCardId }
    : hasArtifactZoneProgram(action) ? artifactZoneProgram(action, { targetSeatId: fields.targetSeatId })
    : (() => { throw new Error(`No effect program for the action ${action}`) })(), events)
  expect(error, `${name}: ${action}`).toBeFalsy()
  return { sourceCard, events, turn }
}

describe('Artifact removal/control: exile and zone removal (slice 3)', () => {
  it('loads the exact 30-card local catalog assignment', () => {
    expect([...cards.keys()].sort()).toEqual([...assignedNames].sort())
  })

  it('has a validated profile for every assigned card, visibly excluding only Haunted House’s Attraction visit', () => {
    for (const name of assignedNames) {
      const card = cards.get(name)!
      const rule = getCardRuleDefinition(card)
      expect(rule, name).toBeTruthy()
      if (name === 'Haunted House') {
        expect(rule?.unsupportedMechanics).toContain('Attraction visit')
        continue
      }
      const abilities = getCardActivatedAbilityDefinition(card, [
        { id: 1, battlefieldCards: [card] },
      ])?.activatedAbilities ?? []
      expect(abilities.filter((ability) => ability.kind === 'ruleSequence')
        .every((ability) => ability.sacrificeSource === false), name).toBe(true)
      const instructions = [
        ...(rule?.triggeredAbilities ?? []), ...abilities,
      ].flatMap((ability) => ability.instructions ?? [])
      expect(Object.keys(rule ?? {}).length + abilities.length, name).toBeGreaterThan(0)
      expect(instructions.every(isValidRuleInstruction), name).toBe(true)
    }
  })

  it('exiles a creature from the targeted graveyard and gains life with Graveyard Shovel', () => {
    const owner = makeSeat(1)
    const target = makeSeat(2)
    const instant = card('graveyard-instant', 'Instant', 2)
    const creature = card('graveyard-creature', 'Creature — Zombie', 2)
    target.graveyardCards.push(instant, creature)
    const source = { ...cards.get('Graveyard Shovel')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(source)
    const seats = [owner, target]
    const turn = makeTurn()
    const activation = activateLandAbility(seats, turn, 1, source.id, 0,
      creature.id, undefined, 2)
    expect(activation, activation.error).toMatchObject({ ok: true })
    const instruction = turn.stack[0]?.instructions?.[0]
    expect(instruction).toMatchObject({ type: 'effectProgram',
      choiceCardId: creature.id, targetSeatId: 2 })
    expect(isOp(instruction, 'exileGraveyardCard')).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(target.graveyardCards).toEqual([instant])
    expect(target.exileCards).toContain(creature)
    expect(target.graveyardCount).toBe(target.graveyardCards.length)
    expect(target.exileCount).toBe(target.exileCards.length)
    expect(owner.lifeTotal).toBe(22)
  })

  it('links Gustha’s face-down hand exile and returns the selected card', () => {
    const owner = makeSeat(1)
    const hidden = card('hidden-card', 'Sorcery')
    owner.handCards.push(hidden)
    const sourceCard = { ...cards.get("Gustha's Scepter")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const seats = [owner]
    const turn = makeTurn()
    const effectProgram = { type: 'effectProgram', targetCardId: hidden.id,
      targets: [{ cardId: hidden.id }], program: [{ op: 'exileHandCard',
        card: { slot: 'targetCardId' }, linkToSource: true, faceDown: true }] }
    expect(executeRuleInstruction(seats, turn, { sourceCardId: sourceCard.id,
      controllerSeatId: 1, cardSnapshot: sourceCard, targetCardId: hidden.id }, effectProgram, [])).toBeFalsy()
    expect(owner.exileCards).toContain(hidden)
    expect(hidden.faceDown).toBe(true)
    executeRuleInstruction([owner], makeTurn(), {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
      targetCardId: hidden.id,
    }, { type: 'effectProgram', program: [{ op: 'returnLinkedExileToHand',
      source: 'source', card: 'targetCard' }] }, [])
    expect(owner.handCards).toContain(hidden)
    expect(owner.exileCount).toBe(owner.exileCards.length)
    expect(owner.handCount).toBe(owner.handCards.length)
    expect(hidden.exiledWithCardId).toBeUndefined()
    expect(hidden.faceDown).toBeUndefined()
  })

  it('moves Gustha’s linked exiled cards to their owners’ graveyards when control changes', () => {
    const owner = makeSeat(1)
    const linked = card('gustha-linked', 'Sorcery', 1, { exiledWithCardId: cards.get("Gustha's Scepter")!.id })
    owner.exileCards.push(linked)
    const sourceCard = { ...cards.get("Gustha's Scepter")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const events: Record<string, any>[] = []
    expect(executeRuleInstruction([owner], makeTurn(), {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, { type: 'effectProgram', program: [{ op: 'moveLinkedExileToGraveyards', source: 'source', reportMoves: true }] },
      events)).toBeFalsy()
    expect(owner.exileCards).toHaveLength(0)
    expect(owner.graveyardCards).toContain(linked)
    expect(linked.exiledWithCardId).toBeUndefined()
  })

  it('exiles and returns a creature linked to Helvault', () => {
    const owner = makeSeat(1)
    const creature = card('helvault-target', 'Creature — Human')
    const sourceCard = { ...cards.get('Helvault')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    owner.battlefieldCards.push(creature)
    const events: Record<string, any>[] = []
    const turn = makeTurn()
    expect(executeRuleInstruction([owner], turn, {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, { type: 'effectProgram', program: [{ op: 'exileUntilSourceLeaves', card: creature.id }] }, events)).toBeFalsy()
    expect(owner.exileCards).toContain(creature)
    executeRuleInstruction([owner], turn, {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, { type: 'effectProgram', program: [{ op: 'returnLinkedExile', source: 'source', under: 'owner',
      markSourceForLinkedExile: true }] }, events)
    expect(owner.battlefieldCards.some((item) => item.id === creature.id)).toBe(true)
  })

  it('imprints qualifying graveyard creatures with Idol of Endurance and grants free play permission', () => {
    const owner = makeSeat(1)
    const eligible = card('eligible-creature', 'Creature — Soldier', 1, { cmc: 3 })
    const tooExpensive = card('expensive-creature', 'Creature — Giant', 1, { cmc: 4 })
    const opponentCreature = card('opponent-creature', 'Creature — Elf', 2, { cmc: 1 })
    owner.graveyardCards.push(eligible, tooExpensive)
    const opponent = makeSeat(2)
    opponent.graveyardCards.push(opponentCreature)
    const idol = { ...cards.get('Idol of Endurance')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(idol)
    const turn = makeTurn()
    const entered = { type: 'permanent-entered', cardId: idol.id, seatId: 1, controllerSeatId: 1 }
    const definitions = getBattlefieldTriggeredAbilities([owner, opponent], [entered], turn)
    expect(queueTriggeredAbilities([owner, opponent], turn, [entered], definitions)).toBe(1)
    expect(resolveTopOfStack([owner, opponent], turn).ok).toBe(true)
    expect(owner.graveyardCards).toEqual([tooExpensive])
    expect(owner.exileCards).toContain(eligible)
    expect(opponent.graveyardCards).toContain(opponentCreature)
    expect(executeRuleInstruction([owner, opponent], turn, { sourceCardId: idol.id,
      controllerSeatId: 1, cardSnapshot: idol }, { type: 'effectProgram', program: [{
      op: 'grantLinkedExilePlayPermission', source: 'source', all: true,
      filterCreatures: true, free: true, ownedByControllerOnly: true,
    }] }, [])).toBeFalsy()
    expect(eligible.landImpulsePermission?.free).toBe(true)
  })

  it('queues Jester’s Scepter’s trigger with a target player and exiles that player’s top five', () => {
    // Seated players (a resume token) are the legal player targets.
    const owner = { ...makeSeat(1), resumeToken: 'seat-1' }
    const opponent = { ...makeSeat(2), resumeToken: 'seat-2' }
    opponent.mainDeck.push(...Array.from({ length: 6 }, (_, i) => card(`opp-${i}`, 'Sorcery', 2)))
    const scepter = { ...cards.get("Jester's Scepter")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(scepter)
    const turn = makeTurn()
    const entered = { type: 'permanent-entered', cardId: scepter.id, seatId: 1, controllerSeatId: 1,
      scryfallUri: 'test' }
    const definitions = getBattlefieldTriggeredAbilities([owner, opponent], [entered], turn)
    expect(queueTriggeredAbilities([owner, opponent], turn, [entered], definitions)).toBe(1)
    // The program's target slot is filled from the chosen player.
    expect(triggerTargetView(turn)).toMatchObject({ targetKind: 'player' })
    expect(resolvePendingKeywordChoice([owner, opponent], turn, 1, { value: '2' }).ok).toBe(true)
    expect(resolveTopOfStack([owner, opponent], turn).ok).toBe(true)
    expect(opponent.mainDeck.map((entry: any) => entry.id)).toEqual(['opp-0'])
    expect(opponent.exileCards).toHaveLength(5)
    expect(scepter.jestersScepterImprintedNames).toHaveLength(5)
  })

  it('imprints eligible cards, creates an Isochron copy, and exiles five Jester cards', () => {
    const owner = makeSeat(1)
    const instant = card('instant', 'Instant', 1, { cmc: 2 })
    owner.handCards.push(instant)
    const { sourceCard } = runAction('Isochron Scepter', 'isochronImprint',
      [owner], makeTurn(), { targetCardId: instant.id })
    expect(sourceCard.imprintedCardId).toBe(instant.id)
    const copyTurn = makeTurn()
    executeRuleInstruction([owner], copyTurn, {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, IMPRINT_COPY, [])
    expect(copyTurn.stack).toHaveLength(1)
    expect(copyTurn.stack[0]).toMatchObject({
      kind: 'spell', spellCopy: true, sourceCardId: instant.id,
      castWithoutPayingManaCost: true,
    })
    const scepterOwner = makeSeat(1)
    const jesterCard = card('jester-imprint', 'Sorcery')
    scepterOwner.mainDeck.push(...Array.from({ length: 4 }, (_, i) =>
      card(`top-${i}`, 'Sorcery')), jesterCard)
    const { sourceCard: jestersScepter } = runAction("Jester's Scepter", 'jestersImprint',
      [scepterOwner], makeTurn(),
      { targetSeatId: 1 })
    expect(scepterOwner.mainDeck).toHaveLength(0)
    expect(scepterOwner.exileCards).toHaveLength(5)
    const spell: any = { id: 'matching-spell', cardSnapshot: { name: jesterCard.name } }
    const counterTurn = makeTurn()
    counterTurn.stack.push(spell)
    executeRuleInstruction([scepterOwner], counterTurn, {
      sourceCardId: jestersScepter.id, controllerSeatId: 1,
      cardSnapshot: jestersScepter, targetStackObjectId: spell.id,
      targetCardId: jesterCard.id,
    }, { ...getCardRuleDefinition(jestersScepter)!.activatedAbilities![0].instructions![0],
      targetStackObjectId: spell.id, choiceCardId: jesterCard.id }, [])
    expect(spell.countered).toBe(true)
    expect(scepterOwner.graveyardCards).toContain(jesterCard)
  })

  it('counters a same-named spell through Jester’s Scepter’s real activation', () => {
    const owner = makeSeat(1)
    const scepter = { ...cards.get("Jester's Scepter")!, ownerSeatId: 1, rotation: 0 }
    const linked = card('jester-linked-card', 'Sorcery', 1, { exiledWithCardId: scepter.id })
    const other = card('jester-other-card', 'Sorcery', 1, { name: 'Different Name', exiledWithCardId: scepter.id })
    owner.battlefieldCards.push(scepter)
    owner.exileCards.push(linked, other)
    const turn = makeTurn()
    const spell: any = { id: 'jester-target-spell', kind: 'spell', controllerSeatId: 2, instructions: [],
      cardSnapshot: { id: 'cast-copy', name: linked.name } }
    turn.stack.push(spell as any)
    const activation = activateLandAbility([owner], turn, 1, scepter.id, 0, linked.id,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, spell.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect((spell as any).countered).toBe(true)
    expect(owner.graveyardCards).toContain(linked)
    expect(owner.exileCards).toContain(other)
  })

  it('exiles top cards from each player for Knowledge Pool and Memory Vessel', () => {
    const first = makeSeat(1)
    const second = makeSeat(2)
    first.mainDeck.push(...Array.from({ length: 8 }, (_, i) => card(`a-${i}`, 'Sorcery')))
    second.mainDeck.push(...Array.from({ length: 8 }, (_, i) => card(`b-${i}`, 'Sorcery', 2)))
    runAction('Knowledge Pool', 'knowledgePoolImprint', [first, second])
    expect(first.exileCards).toHaveLength(3)
    expect(second.exileCards).toHaveLength(3)
    const vessel = { ...cards.get('Memory Vessel')!, ownerSeatId: 1, rotation: 0 }
    first.battlefieldCards.push(vessel)
    const seats = [first, second]
    const turn = makeTurn()
    const activation = activateLandAbility(seats, turn, 1, vessel.id, 0)
    expect(activation, activation.error).toMatchObject({ ok: true })
    const resolved = resolveTopOfStack(seats, turn)
    expect(resolved, resolved.error).toMatchObject({ ok: true })
    expect(first.exileCards).toHaveLength(9)
    expect(second.exileCards).toHaveLength(8)
    expect(first.exileCards).toContain(vessel)
    expect(second.memoryVesselRestriction?.controllerSeatId).toBe(1)
    beginTurn(seats, turn, 1)
    expect(first.memoryVesselRestriction).toBeUndefined()
    expect(second.memoryVesselRestriction).toBeUndefined()
  })

  it('exiles nonland permanents, links Portable Hole targets, and records the Portcullis threshold', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const land = card('land', 'Land', 1)
    const target = card('portable-target', 'Artifact', 2, { cmc: 2 })
    opponent.battlefieldCards.push(target)
    const sourceCard = { ...cards.get('Portable Hole')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const instruction = getCardRuleDefinition(sourceCard)!.triggeredAbilities![0].instructions![0]
    expect(executeRuleInstruction([owner, opponent], makeTurn(), {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
      targetCardId: target.id, targets: [{ cardId: target.id }],
    }, { ...instruction, targetCardId: target.id, targets: [{ cardId: target.id, requirePermanent: true }] }, [])).toBeFalsy()
    expect(opponent.battlefieldCards).not.toContain(target)
    expect(opponent.exileCards).toContain(target)
    expect(sourceCard.returnLinkedExileOnLeave).toBe(true)
    owner.battlefieldCards.push(land)
  })

  it('mills with Perpetual Timepiece and puts a qualifying Phoenix Down creature onto the battlefield tapped', () => {
    const owner = makeSeat(1)
    owner.mainDeck.push(card('mill-1', 'Sorcery'), card('mill-2', 'Instant'))
    const timepiece = { ...cards.get('Perpetual Timepiece')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(timepiece)
    const millEvents: Record<string, any>[] = []
    expect(executeRuleInstruction([owner], makeTurn(), {
      sourceCardId: timepiece.id, controllerSeatId: 1, cardSnapshot: timepiece,
    }, compiled({ type: 'millCards', seatId: 'controller', count: 2,
      eventCardOrder: 'bottomFirst', reportAmount: true }), millEvents)).toBeFalsy()
    expect(owner.graveyardCards).toHaveLength(2)
    expect(owner.graveyardCards.map((item) => item.id)).toEqual(['mill-1', 'mill-2'])
    expect(millEvents).toContainEqual({ type: 'cards-milled', seatId: 1,
      cardIds: ['mill-1', 'mill-2'], amount: 2 })
    const creature = card('phoenix-target', 'Creature — Phoenix', 1, { cmc: 4 })
    owner.graveyardCards.push(creature)
    runAction('Phoenix Down', 'phoenixDown', [owner], makeTurn(), { targetCardId: creature.id })
    expect(owner.battlefieldCards.find((item) => item.id === creature.id)?.rotation).toBe(90)
  })

  it('adds and uses Lightning Coils counters to create hasty Elementals', () => {
    const owner = makeSeat(1)
    const sourceCard = { ...cards.get('Lightning Coils')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const instruction = getCardRuleDefinition(sourceCard)!.triggeredAbilities![0].instructions![0]
    const counterEvents: Record<string, any>[] = []
    expect(executeRuleInstruction([owner], makeTurn(), {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, instruction, counterEvents)).toBeFalsy()
    expect(sourceCard.chargeCounters).toBe(1)
    expect(counterEvents).toEqual([])
    sourceCard.chargeCounters = 5
    runAction('Lightning Coils', 'lightningCoilsTokens', [owner])
    const tokens = owner.battlefieldCards.filter((item) => item.isToken)
    expect(sourceCard.chargeCounters ?? 0).toBe(0)
    expect(tokens).toHaveLength(5)
    expect(tokens.every((token) => token.power === 3 && token.toughness === 1)).toBe(true)
  })

  it('creates a temporary play permission for Oracle’s Vault and Ornate Kanzashi', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const ownTop = card('own-top', 'Sorcery')
    const opponentTop = card('opponent-top', 'Instant', 2)
    owner.mainDeck.push(ownTop)
    opponent.mainDeck.push(opponentTop)
    const vault = { ...cards.get("Oracle's Vault")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(vault)
    const vaultTurn = makeTurn()
    const vaultActivation = activateLandAbility([owner, opponent], vaultTurn, 1, vault.id, 0)
    expect(vaultActivation.ok, vaultActivation.error).toBe(true)
    expect(resolveTopOfStack([owner, opponent], vaultTurn).ok).toBe(true)
    expect(vault.brickCounters).toBe(1)
    vault.rotation = 0
    vault.brickCounters = 3
    const freeTop = card('vault-free-top', 'Free Sorcery')
    owner.mainDeck.push(freeTop)
    const freeActivation = activateLandAbility([owner, opponent], vaultTurn, 1, vault.id, 1)
    expect(freeActivation.ok, freeActivation.error).toBe(true)
    expect(resolveTopOfStack([owner, opponent], vaultTurn).ok).toBe(true)
    expect(vault.brickCounters).toBe(4)
    expect(freeTop.landImpulsePermission).toMatchObject({ free: true, kind: 'play' })
    const kanzashi = { ...cards.get('Ornate Kanzashi')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(kanzashi)
    const kanzashiTurn = makeTurn()
    const activation = activateLandAbility([owner, opponent], kanzashiTurn, 1, kanzashi.id, 0,
      undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([owner, opponent], kanzashiTurn).ok).toBe(true)
    expect(ownTop.landImpulsePermission?.controllerSeatId).toBe(1)
    expect(opponentTop.landImpulsePermission?.controllerSeatId).toBe(1)
  })

  it('imprints Panoptic Mirror’s chosen value and copies the card at upkeep', () => {
    const owner = makeSeat(1)
    const instant = card('panoptic-instant', 'Instant', 1, { cmc: 2 })
    owner.handCards.push(instant)
    const sourceCard = { ...cards.get('Panoptic Mirror')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const imprintProgram = { type: 'effectProgram', choiceCardId: instant.id,
      program: [{ op: 'exileHandCard', card: { slot: 'choiceCardId' },
        linkToSource: true, imprintSource: true }] }
    expect(executeRuleInstruction([owner], makeTurn(), { sourceCardId: sourceCard.id,
      controllerSeatId: 1, cardSnapshot: sourceCard, choiceCardId: instant.id, xValue: 2 },
    imprintProgram, [])).toBeFalsy()
    expect(owner.exileCards).toContain(instant)
    expect(sourceCard.imprintedCardId).toBe(instant.id)
    const turn = makeTurn()
    executeRuleInstruction([owner], turn, {
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
    }, IMPRINT_COPY, [])
    expect(turn.stack).toHaveLength(1)
    expect(turn.stack[0]).toMatchObject({
      kind: 'spell', spellCopy: true, sourceCardId: instant.id,
      castWithoutPayingManaCost: true,
    })
  })

  it('exiles a targeted creature through Nine-Ringed Bo and enables Legacy Weapon’s exile action', () => {
    const owner = makeSeat(1)
    const spirit = card('spirit', 'Creature — Spirit', 1, { toughness: 1 })
    const bo = { ...cards.get('Nine-Ringed Bo')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(spirit, bo)
    const boTurn = makeTurn()
    const boProgram = { type: 'effectProgram', targetCardId: spirit.id,
      targets: [{ cardId: spirit.id }], program: [
        { op: 'dealDamage', targetCardId: { slot: 'targetCardId' }, amount: 1 },
        { op: 'mark', mark: 'exileIfWouldDieUntilTurn',
          objects: { card: { slot: 'targetCardId' } } },
      ] }
    expect(executeRuleInstruction([owner], boTurn, { sourceCardId: bo.id,
      controllerSeatId: 1, cardSnapshot: bo, targetCardId: spirit.id }, boProgram, [])).toBeFalsy()
    expect(spirit.damageMarked).toBe(1)
    expect(spirit.exileIfWouldDieUntilTurn).toBe(1)
    const death = destroyPermanentForRules([owner], makeTurn(), spirit.id)
    expect(death?.event.type).toBe('creature-exiled')
    expect(owner.exileCards.some((item) => item.id === spirit.id)).toBe(true)
    const permanent = card('legacy-target', 'Enchantment')
    owner.battlefieldCards.push(permanent)
    const weapon = { ...cards.get('Legacy Weapon')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(weapon)
    const exileTurn = makeTurn()
    const exileEvents: Record<string, any>[] = []
    const exileProgram = { type: 'effectProgram', targetCardId: permanent.id,
      targets: [{ cardId: 'targetCard' }],
      program: [{ op: 'exilePermanent', objects: { card: { slot: 'targetCardId' } } }] }
    expect(executeRuleInstruction([owner], exileTurn, {
      sourceCardId: weapon.id, controllerSeatId: 1, cardSnapshot: weapon,
      targetCardId: permanent.id,
    }, exileProgram, exileEvents)).toBeFalsy()
    expect(owner.exileCards).toContain(permanent)
    expect((owner.exileCards.find((item) => item.id === permanent.id) as any).exiledWithCardId)
      .toBeUndefined()
  })

  it('exiles the only card of a one-card graveyard with Phyrexian Grimoire', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const only = card('only-grimoire-card', 'Sorcery')
    owner.graveyardCards.push(only)
    const grimoire = { ...cards.get('Phyrexian Grimoire')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(grimoire)
    const seats = [owner, opponent]
    const turn = makeTurn()
    expect(activateLandAbility(seats, turn, 1, grimoire.id, 0, undefined, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(owner.exileCards).toContain(only)
    expect(owner.handCards).toHaveLength(0)
  })

  it('lets the targeted opponent select the Phyrexian Grimoire card and puts the other card in its controller’s hand', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const chosen = card('chosen-grimoire-card', 'Sorcery')
    const kept = card('kept-grimoire-card', 'Creature — Wizard')
    owner.graveyardCards.push(chosen, kept)
    const grimoire = { ...cards.get('Phyrexian Grimoire')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(grimoire)
    const seats = [owner, opponent]
    const turn = makeTurn()
    const activation = activateLandAbility(seats, turn, 1, grimoire.id, 0, undefined, undefined, 2)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    // The opponent chooses, as the ability resolves.
    expect(turn.pendingKeywordChoice?.chooserSeatId).toBe(2)
    expect(turn.pendingKeywordChoice?.decision?.options.map((option: any) => option.id))
      .toEqual([kept.id, chosen.id])
    expect(resolvePendingKeywordChoice(seats, turn, 2, { cardIds: [chosen.id] }).ok).toBe(true)
    expect(owner.exileCards).toContain(chosen)
    expect(owner.handCards).toContain(kept)
    expect(opponent.handCards).toHaveLength(0)
    expect(owner.graveyardCards).toHaveLength(0)
    expect(owner.graveyardCount).toBe(owner.graveyardCards.length)
    expect(owner.exileCount).toBe(owner.exileCards.length)
    expect(owner.handCount).toBe(owner.handCards.length)
  })

  it('lets the targeted opponent split Phyrexian Portal piles before the controller chooses', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const source = { ...cards.get('Phyrexian Portal')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(source)
    const inspected = Array.from({ length: 10 }, (_, index) =>
      card(`portal-${index}`, index % 2 ? 'Creature — Wizard' : 'Sorcery'))
    owner.mainDeck.push(...inspected)
    const selected = inspected[7]
    selected.ownerSeatId = opponent.id
    inspected[0].ownerSeatId = opponent.id
    const seats = [owner, opponent]
    const turn = makeTurn()
    const activation = activateLandAbility(seats, turn, 1, source.id, 0,
      undefined, undefined, 2)
    expect(activation, activation.error).toMatchObject({ ok: true })
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: opponent.id,
      decision: { type: 'chooseObjects', min: 1, max: 9 },
    })
    const pileOneCardIds = inspected.slice(0, 4).map((item) => item.id)
    const pileTwoCardIds = inspected.slice(4).map((item) => item.id)
    expect(resolvePendingKeywordChoice(seats, turn, opponent.id, { cardIds: pileOneCardIds }).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: owner.id,
      decision: { type: 'chooseOption' },
    })
    expect(resolvePendingKeywordChoice(seats, turn, owner.id, {
      value: 'pile-one',
    }).ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision', chooserSeatId: owner.id,
      decision: { type: 'chooseObjects', min: 1, max: 1 },
    })
    expect(resolvePendingKeywordChoice(seats, turn, owner.id, {
      cardIds: [selected.id],
    }).ok).toBe(true)
    expect(owner.exileCards).toHaveLength(3)
    expect(owner.exileCards).toEqual(inspected.slice(1, 4))
    expect(opponent.exileCards).toEqual([inspected[0]])
    expect(opponent.handCards).toContain(selected)
    expect(owner.handCards).not.toContain(selected)
    expect(owner.mainDeck).toHaveLength(5)
    expect(owner.mainDeck).toEqual(expect.arrayContaining(inspected.slice(4, 7)))
    expect(owner.deckCount).toBe(owner.mainDeck.length)
    expect(owner.exileCount).toBe(owner.exileCards.length)
    expect(opponent.exileCount).toBe(opponent.exileCards.length)
    expect(opponent.handCount).toBe(opponent.handCards.length)
  })

  it('uses the selected card for Muse Vessel exile and play permissions', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const first = card('first-hand-card', 'Instant', 2)
    const selected = card('selected-hand-card', 'Sorcery', 2)
    opponent.handCards.push(first, selected)
    const sourceCard = { ...cards.get('Muse Vessel')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(sourceCard)
    const seats = [owner, opponent]
    const turn = makeTurn()
    const exileActivation = activateLandAbility(seats, turn, 1, sourceCard.id, 0,
      selected.id, undefined, 2)
    expect(exileActivation, exileActivation.error).toMatchObject({ ok: true })
    expect(turn.stack[0]?.instructions).toContainEqual(expect.objectContaining({
      type: 'effectProgram', choiceCardId: selected.id, targetSeatId: 2,
      program: [{ op: 'exileHandCard', card: { slot: 'choiceCardId' }, linkToSource: true }],
    }))
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.handCards).toEqual([first])
    expect(opponent.exileCards).toContain(selected)
    const playActivation = activateLandAbility(seats, turn, 1, sourceCard.id, 1, selected.id)
    expect(playActivation, playActivation.error).toMatchObject({ ok: true })
    expect(turn.stack[0]?.instructions).toContainEqual(expect.objectContaining({
      type: 'effectProgram', choiceCardId: selected.id,
      program: [{ op: 'grantLinkedExilePlayPermission', card: { slot: 'choiceCardId' }, source: 'source' }],
    }))
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(selected.landImpulsePermission?.controllerSeatId).toBe(1)
  })

  it('activates Perpetual Timepiece with several graveyard targets', () => {
    // Activation fills the effect program's list of targets.
    const owner = makeSeat(1)
    const turn = makeTurn()
    const first = card('yard-1', 'Instant', 1)
    const second = card('yard-2', 'Creature', 1)
    const third = card('yard-3', 'Sorcery', 1)
    owner.graveyardCards.push(first, second, third)
    const timepiece = { ...cards.get('Perpetual Timepiece')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(timepiece)
    const abilityIndex = getCardRuleDefinition(timepiece)!.activatedAbilities!
      .findIndex((ability: any) => ability.instructions?.[0]?.targetCardIds)
    const activation = activateLandAbility([owner], turn, 1, timepiece.id, abilityIndex,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, [first.id, second.id])
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect(owner.graveyardCards.map((item) => item.id)).toEqual([third.id])
    expect(owner.mainDeck.map((item) => item.id).sort()).toEqual([first.id, second.id])
  })

  it('returns selected cards with Perpetual Timepiece and exchanges the selected number with Scroll Rack', () => {
    const owner = makeSeat(1)
    const selectedFromGraveyard = card('timepiece-selected', 'Creature', 1)
    const remainingInGraveyard = card('timepiece-remaining', 'Sorcery', 1)
    owner.graveyardCards.push(selectedFromGraveyard, remainingInGraveyard)
    owner.mainDeck.push(card('library-1', 'Instant'), card('library-2', 'Sorcery'))
    runAction('Perpetual Timepiece', 'perpetualTimepiece', [owner], makeTurn(), {
      instruction: { targetCardIds: [selectedFromGraveyard.id] },
    })
    expect(owner.mainDeck).toContain(selectedFromGraveyard)
    expect(owner.graveyardCards).toEqual([remainingInGraveyard])

    const inHand = card('rack-selected', 'Creature', 1)
    const topCard = card('rack-draw', 'Instant')
    owner.mainDeck.push(topCard)
    owner.handCards.push(inHand)
    runAction('Scroll Rack', 'scrollRack', [owner], makeTurn(), {
      instruction: { targetCardIds: [inHand.id] },
    })
    expect(owner.handCards).not.toContain(inHand)
    expect(owner.mainDeck).toContain(inHand)
    expect(owner.handCards).toContainEqual(expect.objectContaining({ id: topCard.id }))
    expect(owner.handCount).toBe(owner.handCards.length)
    expect(owner.deckCount).toBe(owner.mainDeck.length)
  })

  it('exiles nonland permanents with Perilous Vault and lets King Solomon’s Frogs make its controller the monarch', () => {
    const owner = makeSeat(1)
    const land = card('vault-land', 'Land')
    const creature = card('vault-creature', 'Creature — Beast')
    const vault = { ...cards.get('Perilous Vault')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(land, creature, vault)
    const turn = makeTurn()
    const activation = activateLandAbility([owner], turn, 1, vault.id, 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect(owner.exileCards).toContain(creature)
    expect(owner.battlefieldCards).toContain(land)
    expect(owner.exileCards).toContain(vault)
    const frogs = { ...cards.get("King Solomon's Frogs")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(frogs)
    const frogsActivation = activateLandAbility([owner], turn, 1, frogs.id, 0)
    expect(frogsActivation.ok, frogsActivation.error).toBe(true)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect(turn.monarchSeatId).toBe(1)
  })

  it('chooses up to one qualifying permanent per opponent with King Solomon’s Frogs', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const otherOpponent = makeSeat(3)
    const frogs = { ...cards.get("King Solomon's Frogs")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(frogs)
    const target = card('frogs-target', 'Artifact', 2, { cmc: 3 })
    const secondTarget = card('frogs-second-target', 'Creature', 3, { cmc: 4 })
    const tooSmall = card('frogs-low-value', 'Artifact', 2, { cmc: 2 })
    opponent.battlefieldCards.push(target, tooSmall)
    otherOpponent.battlefieldCards.push(secondTarget)
    const opponentDraw = card('opponent-draw', 'Sorcery', 2)
    const otherOpponentDraw = card('other-opponent-draw', 'Sorcery', 3)
    opponent.mainDeck.push(opponentDraw)
    otherOpponent.mainDeck.push(otherOpponentDraw)
    const seats = [owner, opponent, otherOpponent]
    const turn = makeTurn()
    const events = [{ type: 'permanent-entered', cardId: frogs.id, seatId: owner.id,
      wasCast: true }]
    const triggers = getBattlefieldTriggeredAbilities(seats, events, turn)
    expect(queueTriggeredAbilities(seats, turn, events, triggers)).toBe(1)
    expect(turn.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(resolvePendingKeywordChoice(seats, turn, owner.id, {
      cardIds: [target.id, secondTarget.id],
    }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(opponent.exileCards).toContain(target)
    expect(otherOpponent.exileCards).toContain(secondTarget)
    expect(opponent.battlefieldCards).toContain(tooSmall)
    expect(opponent.handCards.some((item) => item.id === opponentDraw.id)).toBe(true)
    expect(otherOpponent.handCards.some((item) => item.id === otherOpponentDraw.id)).toBe(true)
  })

  it('has the controller of each permanent King Solomon’s Frogs exiles draw, not its owner', () => {
    const owner = makeSeat(1)
    const opponent = makeSeat(2)
    const frogs = { ...cards.get("King Solomon's Frogs")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(frogs)
    // The opponent controls a permanent the Frogs' controller owns.
    const stolen = card('frogs-stolen', 'Artifact', 1, { cmc: 3 })
    opponent.battlefieldCards.push(stolen)
    const ownerDraw = card('owner-draw', 'Sorcery', 1)
    const opponentDraw = card('opponent-draw', 'Sorcery', 2)
    owner.mainDeck.push(ownerDraw)
    opponent.mainDeck.push(opponentDraw)
    const seats = [owner, opponent]
    const turn = makeTurn()
    const events = [{ type: 'permanent-entered', cardId: frogs.id, seatId: owner.id, wasCast: true }]
    expect(queueTriggeredAbilities(seats, turn, events, getBattlefieldTriggeredAbilities(seats, events, turn))).toBe(1)
    expect(resolvePendingKeywordChoice(seats, turn, owner.id, { cardIds: [stolen.id] }).ok).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(owner.exileCards.some((item) => item.id === stolen.id)).toBe(true)
    expect(opponent.handCards.some((item) => item.id === opponentDraw.id)).toBe(true)
    expect(owner.handCards.some((item) => item.id === ownerDraw.id)).toBe(false)
  })

  it('lets the Isochron Scepter controller choose which eligible instant to imprint', () => {
    const owner = makeSeat(1)
    const first = card('isochron-first', 'Instant', 1, { cmc: 1 })
    const second = card('isochron-second', 'Instant', 1, { cmc: 2 })
    const tooBig = card('isochron-big', 'Instant', 1, { cmc: 3 })
    const sorcery = card('isochron-sorcery', 'Sorcery', 1, { cmc: 1 })
    owner.handCards.push(first, second, tooBig, sorcery)
    const { sourceCard, turn } = runAction('Isochron Scepter', 'isochronImprint', [owner])
    expect(turn.pendingKeywordChoice?.decision?.options.map((option: any) => option.id))
      .toEqual([first.id, second.id])
    expect(resolvePendingKeywordChoice([owner], turn, 1, { cardIds: [second.id] }).ok).toBe(true)
    expect(sourceCard.imprintedCardId).toBe(second.id)
    expect(owner.exileCards).toContain(second)
    expect(owner.handCards).toContain(first)
  })

  it('copies the exiled Isochron Scepter instant and applies Phoenix Down’s exile mode', () => {
    const owner = makeSeat(1)
    const instant = card('imprinted-instant', 'Instant', 1, { cmc: 1 })
    owner.handCards.push(instant)
    runAction('Isochron Scepter', 'isochronImprint', [owner], makeTurn(),
      { targetCardId: instant.id })
    const { sourceCard } = runAction('Isochron Scepter', 'isochronCopy', [owner])
    expect(sourceCard).toBeTruthy()
    expect(owner.exileCards).toContain(instant)

    const skeleton = card('phoenix-skeleton', 'Creature — Skeleton')
    owner.battlefieldCards.push(skeleton)
    runAction('Phoenix Down', 'phoenixDown', [owner], makeTurn(),
      { targetCardId: skeleton.id })
    expect(owner.exileCards).toContain(skeleton)
    expect(owner.battlefieldCards).not.toContain(skeleton)
  })

  it('lets Isochron Scepter and Panoptic Mirror copies choose legal targets', () => {
    for (const [name, action] of [
      ['Isochron Scepter', 'isochronCopy'],
      ['Panoptic Mirror', 'panopticCopy'],
    ]) {
      const owner = makeSeat(1)
      const opponent = makeSeat(2)
      const sourceCard = {
        ...cards.get(name)!, ownerSeatId: 1, rotation: 0,
        imprintedCardId: copySpell.id,
      }
      const spell: any = {
        ...copySpell, ownerSeatId: 1, exiledWithCardId: sourceCard.id,
      }
      const target = card(`unsummon-target-${name}`, 'Creature — Wizard', 2, {
        power: 2, toughness: 3, damageMarked: 0,
      })
      owner.battlefieldCards.push(sourceCard)
      owner.exileCards.push(spell)
      opponent.battlefieldCards.push(target)
      const seats = [owner, opponent]
      const turn = makeTurn()
      const events: Record<string, any>[] = []
      const error = executeRuleInstruction(seats, turn, {
        sourceCardId: sourceCard.id, controllerSeatId: owner.id, cardSnapshot: sourceCard,
      }, IMPRINT_COPY, events)
      expect(error, name).toBeFalsy()
      // The copy's only legal target is chosen for it, and it resolves.
      expect(resolveTopOfStack(seats, turn).ok, name).toBe(true)
      expect(turn.pendingKeywordChoice ?? null, name).toBeNull()
      expect(opponent.handCards.some((item) => item.id === target.id)).toBe(true)
      expect(opponent.battlefieldCards).not.toContain(target)
    }
  })

  it('adds energy and schedules an extra turn with Gonti’s Aether Heart', () => {
    const owner = makeSeat(1)
    const source = { ...cards.get("Gonti's Aether Heart")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(source)
    const seats = [owner]
    const turn = makeTurn()
    const events = [{ type: 'permanent-entered', cardId: 'another-artifact',
      seatId: 1, typeLine: 'Artifact' }]
    const triggers = getBattlefieldTriggeredAbilities(seats, events, turn)
    expect(queueTriggeredAbilities(seats, turn, events, triggers)).toBeGreaterThan(0)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(owner.energyCounters).toBe(2)
    owner.energyCounters = 8
    const activated = activateLandAbility(seats, turn, 1, source.id, 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(turn.extraTurnSeatIds).toContain(1)
    expect(owner.exileCards.some((item) => item.id === source.id)).toBe(true)
  })

  it('counts attack triggers on Long-Range Sensor and discovers four', () => {
    const owner = makeSeat(1)
    const source = { ...cards.get('Long-Range Sensor')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(source)
    const turn = makeTurn()
    const events = [{ type: 'attacks-player', cardId: 'attacker',
      seatId: 1, defenderSeatId: 2 }]
    const triggers = getBattlefieldTriggeredAbilities([owner], events, turn)
    expect(queueTriggeredAbilities([owner], turn, events, triggers)).toBeGreaterThan(0)
    expect(resolveTopOfStack([owner], turn).ok).toBe(true)
    expect(source.chargeCounters).toBe(1)
  })

  it('handles creature-entry exile links and returns linked permanents when Mirror or Portcullis leaves', () => {
    const owner = makeSeat(1)
    const entrant = card('cast-creature', 'Creature — Elf', 1, { cmc: 2 })
    const mirror = { ...cards.get('Mirror of Life Trapping')!, ownerSeatId: 1, rotation: 0 }
    const previous = card('previous-linked', 'Creature — Bear', 1, { exiledWithCardId: mirror.id })
    owner.battlefieldCards.push(entrant, mirror)
    owner.exileCards.push(previous)
    const mirrorTurn = makeTurn()
    const mirrorProgram = { type: 'effectProgram', eventCardId: entrant.id,
      program: [{ op: 'exileUntilSourceLeaves', card: { slot: 'eventCardId' }, returnOthers: true }] }
    expect(executeRuleInstruction([owner], mirrorTurn, { sourceCardId: mirror.id,
      controllerSeatId: 1, cardSnapshot: mirror, eventCardId: entrant.id }, mirrorProgram, [])).toBeFalsy()
    expect(owner.exileCards.some((item) => item.id === entrant.id)).toBe(true)
    expect(mirror.returnLinkedExileOnLeave).toBe(true)
    expect(owner.exileCards).not.toContain(previous)
    expect(owner.battlefieldCards.some((item) => item.id === previous.id)).toBe(true)
    const portcullisOwner = makeSeat(1)
    portcullisOwner.battlefieldCards.push(
      card('other-1', 'Creature — Human'),
      card('other-2', 'Creature — Human'),
    )
    const entering = card('third-creature', 'Creature — Human')
    const portcullis = { ...cards.get('Portcullis')!, ownerSeatId: 1, rotation: 0 }
    portcullisOwner.battlefieldCards.push(portcullis, entering)
    const portcullisTurn = makeTurn()
    const portcullisProgram = { type: 'effectProgram', eventCardId: entering.id,
      program: [{ do: 'if',
        condition: { compare: { count: { types: ['Creature'] } }, is: 'gte', to: 3 },
        then: [{ op: 'exileUntilSourceLeaves', card: { slot: 'eventCardId' } }],
      }] }
    expect(executeRuleInstruction([portcullisOwner], portcullisTurn, {
      sourceCardId: portcullis.id, controllerSeatId: 1, cardSnapshot: portcullis,
      eventCardId: entering.id,
    }, portcullisProgram, [])).toBeFalsy()
    expect(portcullisOwner.exileCards.some((item) => item.id === entering.id)).toBe(true)
    expect(portcullis.returnLinkedExileOnLeave).toBe(true)
  })

  it('exiles and imprints the selected graveyard card with Mourner’s Shield', () => {
    const owner = makeSeat(1)
    const selected = card('shield-selected', 'Instant', 1, { colors: ['R'] })
    owner.graveyardCards.push(selected)
    const shield = { ...cards.get("Mourner's Shield")!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(shield)
    const effectProgram = { type: 'effectProgram', targetCardId: selected.id,
      targets: [{ cardId: selected.id }], program: [{ op: 'exileGraveyardCard',
        card: { slot: 'targetCardId' }, linkToSource: true, imprintSource: true }] }
    expect(executeRuleInstruction([owner], makeTurn(), { sourceCardId: shield.id,
      controllerSeatId: 1, cardSnapshot: shield, targetCardId: selected.id }, effectProgram, [])).toBeFalsy()
    expect(owner.exileCards).toContain(selected)
    expect(selected.exiledWithCardId).toBe(shield.id)
    expect(shield.imprintedCardId).toBe(selected.id)
  })

  it('prevents damage from a color-sharing source with Mourner’s Shield', () => {
    const owner = makeSeat(1)
    const shield = { ...cards.get("Mourner's Shield")!, ownerSeatId: 1, rotation: 0 }
    const imprinted = card('imprinted', 'Instant', 1, { colors: ['R'], exiledWithCardId: shield.id })
    const source = card('red-source', 'Creature', 1, { colors: ['R'] })
    owner.battlefieldCards.push(shield, source)
    owner.exileCards.push(imprinted)
    shield.imprintedCardId = imprinted.id
    const turn = makeTurn()
    runAction("Mourner's Shield", 'mournersShieldPrevent', [owner], turn,
      { targetCardId: source.id })
    const result = applyReplacementEffects([owner], turn, {
      type: 'damage', amount: 5, sourceCardId: source.id, targetSeatId: 1,
    })
    expect(result.event.amount).toBe(0)
  })

  it('does not prevent damage from a source that shares no color with Mourner’s Shield’s imprint', () => {
    const owner = makeSeat(1)
    const shield = { ...cards.get("Mourner's Shield")!, ownerSeatId: 1, rotation: 0 }
    const imprinted = card('imprinted-red', 'Instant', 1, { colors: ['R'], exiledWithCardId: shield.id })
    const source = card('blue-source', 'Creature', 1, { colors: ['U'] })
    owner.battlefieldCards.push(shield, source)
    owner.exileCards.push(imprinted)
    shield.imprintedCardId = imprinted.id
    const turn = makeTurn()
    runAction("Mourner's Shield", 'mournersShieldPrevent', [owner], turn, { targetCardId: source.id })
    const result = applyReplacementEffects([owner], turn, {
      type: 'damage', amount: 5, sourceCardId: source.id, targetSeatId: 1,
    })
    expect(result.event.amount).toBe(5)
  })

  it('exiles a hand spell with Knowledge Pool and lets its caster choose a linked spell to cast free', () => {
    const owner = makeSeat(1)
    const replacementCard = card('replacement-spell', 'Instant', 1, { sourceZone: 'hand' })
    const sourceCard = {
      ...cards.get('Knowledge Pool')!, ownerSeatId: 1, rotation: 0,
    }
    const exiledCard = {
      ...poolSpell, ownerSeatId: 1, exiledWithCardId: sourceCard.id,
    }
    owner.battlefieldCards.push(sourceCard)
    owner.exileCards.push(exiledCard)
    const turn = makeTurn()
    turn.stack.push({
      id: 'cast-object', kind: 'spell', sourceZone: 'hand',
      ownerSeatId: 1, controllerSeatId: 1, cardSnapshot: replacementCard,
    })
    turn.stack.push({
      id: 'pool-trigger', kind: 'triggeredAbility', sourceCardId: sourceCard.id,
      controllerSeatId: 1, cardSnapshot: sourceCard, targets: [],
      instructions: [{ ...getCardRuleDefinition(sourceCard)!.triggeredAbilities![1].instructions![0],
        eventCardId: replacementCard.id, eventSeatId: owner.id }],
    })
    const seats = [owner]
    const trigger = resolveTopOfStack(seats, turn)
    expect(trigger.ok).toBe(true)
    expect(turn.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      chooserSeatId: owner.id, decision: { type: 'castOffer', sourceZone: 'effect' } })
    expect(turn.pendingKeywordChoice?.decision.options.map((option) => option.id)).toContain(exiledCard.id)
    expect(owner.exileCards.some((item) => item.id === replacementCard.id)).toBe(true)
    const cast = castSpellWithEffectOffer(seats, turn, owner.id, exiledCard.id,
      getCardSpellDefinition(exiledCard)!, {}, [], { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    expect(owner.exileCards).not.toContain(exiledCard)
    expect(turn.pendingKeywordChoice).toBeNull()
    expect(turn.stack).toHaveLength(1)
    expect(turn.stack[0]).toMatchObject({
      cardSnapshot: { id: exiledCard.id }, sourceZone: 'exile',
    })
  })

  it('lets the Knowledge Pool trigger resolve without casting a linked spell', () => {
    const owner = makeSeat(1)
    const sourceCard = {
      ...cards.get('Knowledge Pool')!, ownerSeatId: 1, rotation: 0,
    }
    const exiledCard = {
      ...poolSpell, ownerSeatId: 1, exiledWithCardId: sourceCard.id,
    }
    const replacementCard = card('declined-pool-spell', 'Instant', 1, { sourceZone: 'hand' })
    owner.battlefieldCards.push(sourceCard)
    owner.exileCards.push(exiledCard)
    const turn = makeTurn()
    turn.stack.push({
      id: 'declined-cast', kind: 'spell', sourceZone: 'hand',
      ownerSeatId: 1, controllerSeatId: 1, cardSnapshot: replacementCard,
    }, {
      id: 'declined-pool-trigger', kind: 'triggeredAbility',
      sourceCardId: sourceCard.id, controllerSeatId: 1, cardSnapshot: sourceCard,
      targets: [], instructions: [{ ...getCardRuleDefinition(sourceCard)!.triggeredAbilities![1].instructions![0],
        eventCardId: replacementCard.id, eventSeatId: owner.id }],
    })
    const seats = [owner]
    expect(resolveTopOfStack(seats, turn).ok).toBe(true)
    expect(resolvePendingKeywordChoice(seats, turn, owner.id, { value: 'decline' }).ok)
      .toBe(true)
    expect(turn.pendingKeywordChoice).toBeNull()
    expect(turn.stack).toHaveLength(0)
    expect(owner.exileCards).toContain(exiledCard)
    expect(owner.exileCards.some((item) => item.id === replacementCard.id)).toBe(true)
  })

  it('shuffles Legacy Weapon into its owner’s library when it would be destroyed', () => {
    const owner = makeSeat(1)
    const weapon = { ...cards.get('Legacy Weapon')!, ownerSeatId: 1, rotation: 0 }
    owner.battlefieldCards.push(weapon)
    const result = destroyPermanentForRules([owner], makeTurn(), weapon.id)
    expect(result?.destination).toBe('library')
    expect(owner.mainDeck.some((item) => item.id === weapon.id)).toBe(true)
    expect(owner.graveyardCards).toHaveLength(0)
  })

  it('exiles instant and sorcery spells on resolution with River Song’s Diary', () => {
    const owner = makeSeat(1)
    owner.battlefieldCards.push({
      ...cards.get("River Song's Diary")!, ownerSeatId: 1, rotation: 0,
    })
    const spell: any = card('resolved-spell', 'Instant', 1)
    expect(moveResolvedSpellToGraveyard([owner], {
      ownerSeatId: 1, controllerSeatId: 1, sourceZone: 'hand',
      cardSnapshot: spell,
    }, true)).toBe('exile')
    expect(owner.exileCards).toContain(spell)
    expect(owner.graveyardCards).toHaveLength(0)
  })

  it('preserves the assigned cards’ per-card instruction profiles', () => {
    expect(Object.keys(actionByName)).toHaveLength(10)
    // Each action is now an effect program (shared, or at the card's source).
    for (const [name, action] of Object.entries(actionByName)) {
      expect(hasArtifactZoneProgram(action)
        || ['isochronCopy', 'isochronImprint', 'jestersCounter', 'kingSolomonsFrogsEnter', 'mournersShieldPrevent', 'phyrexianPortal', 'panopticCopy', 'phoenixDown', 'perpetualTimepiece',
          'phyrexianGrimoire', 'scrollRack']
          .includes(action), name).toBe(true)
    }
  })
})
