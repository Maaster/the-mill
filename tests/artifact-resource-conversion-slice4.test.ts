import { describe, expect, it } from 'vitest'
import { compiled, isDraw, legacy } from './support/compiled'
import { isSearchLibraryInstruction } from '../shared/program-inspect.ts'
import { AUTHORED_CARD_DEFINITIONS } from '../server/card-scripts/authored/index.mjs'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition,
  getCardRuleDefinition, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

const game = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true, step: 'precombatMain',
  prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], replacementEffects: [] })
const seat = (id = 1): any => ({ id, resumeToken: `seat-${id}`, lifeTotal: 30,
  manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 40 },
  battlefieldCards: [] as any[], graveyardCards: [] as any[], handCards: [] as any[],
  exileCards: [] as any[], mainDeck: [] as any[] })
const permanent = (id: string, name: string, type_line = 'Artifact', extra = {}): any => ({
  id, name, type_line, ownerSeatId: 1, mana_cost: '{0}', cmc: 0, rotation: 0,
  oracle_text: '', tokens: [], ...extra,
})
const activate = (seats: any[], state: any, seatId: number, cardId: string,
  abilityIndex = 0, targetCardId?: string, targetSeatId?: number) =>
  activateLandAbility(seats, state, seatId, cardId, abilityIndex, targetCardId, undefined,
    targetSeatId)

const names = ['Manhole Cover', 'Maze Skullbomb', 'Memorial Vault', "Metalspinner's Puzzleknot",
  'Mirror of Fate', 'Mirror Universe', "Mishra's Bauble", "Mishra's Groundbreaker",
  "Mishra's Research Desk", 'Moonglove Extract', 'Moonsilver Key', 'Moratorium Stone',
  'Navigation Orb', 'Negative Zone Portal', 'Nihil Spellbomb', 'Oblivion Stone',
  'Orazca Puzzle-Door', 'Panic Spellbomb', 'Parallax Inhibitor', 'Phyrexian Furnace',
  'Pit Trap', 'Powder Keg', 'Protomatter Powder', 'Pyrite Spellbomb', 'Pyxis of Pandemonium',
  'Ransom Note', 'Ratchet Bomb', 'Ravenous Amulet', 'Repurposing Bay', 'Rod of Absorption']

describe('artifact resource conversion rules in issue #226', () => {
  it('audits Commander-legal catalog profiles and their activated abilities', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const quotedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`SELECT name,type_line,cmc,mana_cost,colors,keywords,keyword_values,
      keyword_costs,oracle_text,produced_mana,card_faces,legalities FROM cards
      WHERE name IN (${quotedNames})`)[0]?.values ?? []
    const found = new Set<string>()
    const failures: string[] = []
    try {
      for (const row of rows) {
        const [name, typeLine, cmc, manaCost, colors, keywords, keywordValues, keywordCosts,
          oracleText, producedMana, cardFaces, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal' || found.has(name)) continue
        found.add(name)
        const card: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          colors: JSON.parse(colors || '[]'), keywords: JSON.parse(keywords || '[]'),
          keywordValues: JSON.parse(keywordValues || '{}'), keywordCosts: JSON.parse(keywordCosts || '{}'),
          oracle_text: oracleText, produced_mana: JSON.parse(producedMana || '[]'),
          card_faces: JSON.parse(cardFaces || '[]'), rotation: 0, tokens: [] }
        const count = getCardActivatedAbilityDefinition(card, [{ id: 1, battlefieldCards: [card] }])
          ?.activatedAbilities?.length ?? 0
        const rule = getCardRuleDefinition(card)
        if (!count && !rule?.triggeredAbilities?.length && !rule?.continuousEffects?.length) {
          failures.push(`${name}: no compiled rules profile for ${oracleText}`)
        }
      }
    } finally { database.close() }
    expect([...found].sort()).toEqual([...names].sort())
    expect(failures).toEqual([])
  })

  it('supports Nihil Spellbomb graveyard exile and its optional black draw trigger', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bomb = permanent('nihil', 'Nihil Spellbomb')
    const card = permanent('grave-card', 'Grave Card')
    players[0].battlefieldCards.push(bomb)
    players[1].graveyardCards.push(card)
    const activation = activate(players, state, 1, bomb.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(state.stack[0]?.instructions).toEqual([expect.objectContaining({ type: 'effectProgram', targetSeatId: 2 })])
    const resolved = resolveTopOfStack(players, state)
    expect(resolved, JSON.stringify({ resolved, stack: state.stack }))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    const resumed = resolvePendingKeywordChoice(players, state, 1, { value: 'decline' })
    expect(resumed, JSON.stringify(resumed)).toMatchObject({ ok: true })
    const spell = resolveTopOfStack(players, state)
    expect(spell, JSON.stringify({ ok: spell.ok, waitingForChoice: spell.waitingForChoice,
      pending: state.pendingKeywordChoice, stackCount: state.stack.length, events: spell.events }))
      .toMatchObject({ ok: true })
    expect(state.stack).toHaveLength(0)
    expect(players[1].graveyardCards, JSON.stringify({ spell, stack: state.stack,
      pending: state.pendingKeywordChoice, exile: players[1].exileCards }))
      .toHaveLength(0)
    expect(players[1].exileCards).toContain(card)
  })

  it('sacrifices Maze Skullbomb to draw a card', () => {
    const players = [seat()]
    const state = game()
    const bomb = permanent('maze-bomb', 'Maze Skullbomb', 'Artifact', {
      oracle_text: '{1}, Sacrifice Maze Skullbomb: Draw a card.',
    })
    const draw = permanent('maze-draw', 'Drawn Card')
    players[0].battlefieldCards.push(bomb)
    players[0].mainDeck.push(draw)

    const abilityIndex = getCardActivatedAbilityDefinition(bomb, players)
      ?.activatedAbilities?.findIndex((ability: any) =>
        ability.sacrificeSource === true
          && ability.instructions?.some((instruction: any) =>
            isDraw(instruction, 1))) ?? -1
    const activation = activate(players, state, 1, bomb.id, abilityIndex)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(draw.id)
    expect(players[0].graveyardCards).toContain(bomb)
  })

  it('resolves Ransom Note’s draw mode and surveils on entry', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const note = permanent('note', 'Ransom Note')
    const top = permanent('top', 'Top Card')
    const drawn = permanent('drawn', 'Drawn Card')
    players[0].battlefieldCards.push(note)
    players[0].mainDeck.push(drawn, top)
    const enters = [{ type: 'permanent-entered', cardId: note.id, seatId: 1,
      name: note.name, typeLine: note.type_line }]
    const triggers = getBattlefieldTriggeredAbilities(players, enters, state)
    expect(queueTriggeredAbilities(players, state, enters, triggers)).toBe(1)
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(resolveInspection(players[0], ['graveyard'], [0]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const activation = activate(players, state, 1, note.id, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(state.stack[0]?.instructions).toEqual([compiled({ type: 'drawCards', seatId: 'controller', count: 1 })])
    const draw = resolveTopOfStack(players, state)
    expect(draw, JSON.stringify({ draw, stack: state.stack, hand: players[0].handCards })).toMatchObject({ ok: true })
    expect(players[0].handCards.map((card: any) => card.id)).toContain(drawn.id)
    expect(players[0].graveyardCards).toContain(note)
  })

  it('adds fade counters to each permanent with fading for Parallax Inhibitor', () => {
    const players = [seat()]
    const state = game()
    const inhibitor = permanent('inhibitor', 'Parallax Inhibitor')
    const fadingA = permanent('fade-a', 'Fading A', 'Artifact Creature', { keywords: ['Fading'] })
    const fadingB = permanent('fade-b', 'Fading B', 'Enchantment', { keywords: ['Fading'] })
    const notFading = permanent('plain', 'Plain Permanent', 'Artifact')
    players[0].battlefieldCards.push(inhibitor, fadingA, fadingB, notFading)
    expect(activate(players, state, 1, inhibitor.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(fadingA.fadeCounters).toBe(1)
    expect(fadingB.fadeCounters).toBe(1)
    expect(notFading.fadeCounters).toBeUndefined()
  })

  it('draws for a target player with Manhole Cover and protects the chosen entry creature', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const cover = permanent('cover', 'Manhole Cover')
    const draw = permanent('draw', 'Drawn')
    const entrant = permanent('entrant', 'Entrant', 'Creature — Bear')
    players[0].battlefieldCards.push(cover)
    players[1].mainDeck.push(draw)
    players[0].battlefieldCards.push(entrant)
    const event = [{ type: 'permanent-entered', cardId: cover.id, seatId: 1,
      name: cover.name, typeLine: cover.type_line, scryfallUri: 'https://scryfall.com/card/test/cover' }]
    const triggerDefinitions = getBattlefieldTriggeredAbilities(players, event, state)
    expect(queueTriggeredAbilities(players, state, event, triggerDefinitions)).toBe(1)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(players, state, 1, { value: entrant.id }).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(deriveCardCharacteristics(entrant, state.continuousEffects, players, state).keywords)
      .toContain('Indestructible')
    expect(activate(players, state, 1, cover.id, 0, undefined, 2)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].handCards.map((card: any) => card.id)).toContain(draw.id)
  })

  it('draws and loses life for Metalspinner’s Puzzleknot entry and sacrifice modes', () => {
    const players = [seat()]
    const state = game()
    const puzzleknot = permanent('puzzleknot', "Metalspinner's Puzzleknot")
    const entryDraw = permanent('entry-draw', 'Entry Draw')
    const activationDraw = permanent('activation-draw', 'Activation Draw')
    players[0].battlefieldCards.push(puzzleknot)
    players[0].mainDeck.push(entryDraw, activationDraw)
    const enterEvent = [{ type: 'permanent-entered', cardId: puzzleknot.id, seatId: 1,
      name: puzzleknot.name, typeLine: puzzleknot.type_line, scryfallUri: 'https://scryfall.com/card/test/knot' }]
    const enterTriggers = getBattlefieldTriggeredAbilities(players, enterEvent, state)
    expect(queueTriggeredAbilities(players, state, enterEvent, enterTriggers)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(29)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(activationDraw.id)
    expect(activate(players, state, 1, puzzleknot.id)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(28)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(entryDraw.id)
  })

  it('uses Moonglove Extract and Pyrite Spellbomb as sacrifice damage engines', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const extract = permanent('extract', 'Moonglove Extract')
    const bomb = permanent('pyrite', 'Pyrite Spellbomb')
    const creature = permanent('creature', 'Target', 'Creature — Bear')
    players[0].battlefieldCards.push(extract, bomb)
    players[1].battlefieldCards.push(creature)
    const extractActivation = activate(players, state, 1, extract.id, 0, creature.id)
    expect(extractActivation, JSON.stringify(extractActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(creature.damageMarked).toBe(2)
    const pyriteActivation = activate(players, state, 1, bomb.id, 1, undefined, 2)
    expect(pyriteActivation, JSON.stringify(pyriteActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].lifeTotal).toBe(28)
  })

  it('uses Pit Trap only against an attacking creature without flying', () => {
    const players = [seat(), seat(2)]
    const state = game()
    state.attackers = [{ cardId: 'attacker', controllerSeatId: 2 }]
    const trap = permanent('trap', 'Pit Trap')
    const attacker = permanent('attacker', 'Attacker', 'Creature — Bear', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(trap)
    players[1].battlefieldCards.push(attacker)
    const activation = activate(players, state, 1, trap.id, 0, attacker.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].battlefieldCards).not.toContain(attacker)
    expect(players[1].graveyardCards).toContain(attacker)
  })

  it('makes Mishra’s Groundbreaker land a permanent 3/3 artifact creature', () => {
    const players = [seat()]
    const state = game()
    const groundbreaker = permanent('groundbreaker', "Mishra's Groundbreaker")
    const land = permanent('land', 'Target Land', 'Basic Land — Forest')
    players[0].battlefieldCards.push(groundbreaker, land)
    const activation = activate(players, state, 1, groundbreaker.id, 0, land.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const characteristics = deriveCardCharacteristics(land, state.continuousEffects, players, state)
    expect(characteristics.typeLine).toMatch(/Artifact.*Creature.*Land|Artifact.*Land.*Creature|Land.*Artifact.*Creature/)
    expect(characteristics.power).toBe(3)
    expect(characteristics.toughness).toBe(3)
    expect(state.continuousEffects.every((effect: any) => effect.duration === 'permanent')).toBe(true)
  })

  it('stops a creature from blocking with Panic Spellbomb', () => {
    const players = [seat()]
    const state = game()
    const bomb = permanent('panic', 'Panic Spellbomb')
    const creature = permanent('target', 'Target Creature', 'Creature — Bear')
    players[0].battlefieldCards.push(bomb, creature)
    const activation = activate(players, state, 1, bomb.id, 0, creature.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(state.stack[0]?.instructions?.[0]).toMatchObject({ type: 'effectProgram', targetCardId: creature.id,
      program: [{ op: 'modify', effect: { operation: { type: 'addKeywords', keywords: ["Can't block"] } } }] })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(players, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(deriveCardCharacteristics(creature, state.continuousEffects, players, state).keywords,
      JSON.stringify(state.continuousEffects))
      .toContain("Can't block")
  })

  it('exiles every same-name creature card in the chosen graveyard with Moratorium Stone', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const stone = permanent('stone', 'Moratorium Stone')
    const target = permanent('target-grave', 'Grave Bear', 'Creature — Bear', { ownerSeatId: 2 })
    const sameName = permanent('other-printing', 'Grave Bear', 'Creature — Bear', { ownerSeatId: 2 })
    const other = permanent('other-card', 'Different Card', 'Sorcery', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(stone)
    players[1].graveyardCards.push(target, sameName, other)
    const activation = activateLandAbility(players, state, 1, stone.id, 0, undefined, undefined,
      undefined, undefined, target.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toEqual([other])
    expect(players[1].exileCards).toEqual(expect.arrayContaining([target, sameName]))
  })

  it('exiles a target graveyard bottom card and sacrifices Phyrexian Furnace to draw', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const furnace = permanent('furnace', 'Phyrexian Furnace')
    const bottom = permanent('bottom', 'Bottom Card', 'Sorcery', { ownerSeatId: 2 })
    const next = permanent('next', 'Next Card', 'Creature — Bear', { ownerSeatId: 2 })
    const draw = permanent('draw', 'Drawn Card')
    players[0].battlefieldCards.push(furnace)
    players[0].mainDeck.push(draw)
    players[1].graveyardCards.push(bottom, next)
    const first = activate(players, state, 1, furnace.id, 0, undefined, 2)
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContain(bottom)
    expect(players[1].graveyardCards).toEqual([next])
    expect(players[1].graveyardCount).toBe(players[1].graveyardCards.length)
    expect(players[1].exileCount).toBe(players[1].exileCards.length)
    furnace.rotation = 0
    const second = activateLandAbility(players, state, 1, furnace.id, 1, undefined, undefined,
      undefined, undefined, next.id)
    expect(second, JSON.stringify(second)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContain(next)
    expect(players[1].graveyardCount).toBe(players[1].graveyardCards.length)
    expect(players[1].exileCount).toBe(players[1].exileCards.length)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(draw.id)
    expect(players[0].graveyardCards).toContain(furnace)
  })

  it('searches only for a basic land or artifact with a mana ability using Moonsilver Key', () => {
    const players = [seat()]
    const state = game()
    const key = permanent('key', 'Moonsilver Key')
    const rock = permanent('rock', 'Mana Rock', 'Artifact', { oracle_text: '{T}: Add {C}.' })
    const basic = permanent('forest', 'Forest', 'Basic Land — Forest', { tags: ['Basic Land'] })
    const uselessArtifact = permanent('artifact', 'Vanilla Relic', 'Artifact', { oracle_text: '{T}: Draw a card.' })
    const nonbasic = permanent('nonbasic', 'Utility Land', 'Land')
    players[0].battlefieldCards.push(key)
    players[0].mainDeck.push(rock, basic, uselessArtifact, nonbasic)
    const activation = activate(players, state, 1, key.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].pendingLandcycling.candidateCardIds).toEqual(expect.arrayContaining([rock.id, basic.id]))
    expect(players[0].pendingLandcycling.candidateCardIds).not.toContain(uselessArtifact.id)
    expect(players[0].pendingLandcycling.candidateCardIds).not.toContain(nonbasic.id)
    expect(resolveLandcycling(players[0], rock.id, Math.random, false, state, players).ok).toBe(true)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(rock.id)
    expect(players[0].graveyardCards).toContain(key)
  })

  it('returns a targeted artifact from the graveyard with Protomatter Powder', () => {
    const players = [seat()]
    const state = game()
    const powder = permanent('powder', 'Protomatter Powder')
    const target = permanent('target-artifact', 'Lost Artifact')
    players[0].battlefieldCards.push(powder)
    players[0].graveyardCards.push(target)
    const activation = activateLandAbility(players, state, 1, powder.id, 0, undefined, undefined,
      undefined, undefined, target.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(target.id)
    expect(players[0].graveyardCards).toContain(powder)
    expect(players[0].graveyardCards).not.toContain(target)
  })

  it('draws and stores soul counters with Ravenous Amulet, then makes opponents lose that much life', () => {
    const players = [seat(), seat(2), seat(3)]
    const state = game()
    const amulet = permanent('amulet', 'Ravenous Amulet', 'Artifact', { soulCounters: 2 })
    const creature = permanent('sacrifice', 'Sacrifice Creature', 'Creature — Bear')
    const draw = permanent('draw', 'Drawn Card')
    players[0].battlefieldCards.push(amulet, creature)
    players[0].mainDeck.push(draw)
    const first = activateLandAbility(players, state, 1, amulet.id, 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [creature.id])
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true })
    expect(state.stack[0]?.instructions, JSON.stringify(state.stack[0])).toEqual([
      compiled({ type: 'drawCards', seatId: 'controller', count: 1 }),
      legacy({ type: 'addCounter', targetCardId: 'sourceCard', counterType: 'soul', amount: 1 }),
    ])
    const firstResolution = resolveTopOfStack(players, state)
    expect(firstResolution, JSON.stringify(firstResolution)).toMatchObject({ ok: true })
    expect(amulet.soulCounters, JSON.stringify({ amulet, resolution: firstResolution,
      graveyard: players[0].graveyardCards, battlefield: players[0].battlefieldCards })).toBe(3)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(draw.id)
    amulet.rotation = 0
    const second = activate(players, state, 1, amulet.id, 1)
    expect(second, JSON.stringify(second)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].lifeTotal).toBe(27)
    expect(players[2].lifeTotal).toBe(27)
    expect(players[0].graveyardCards).toContain(amulet)
  })

  it('finds an artifact one mana value above the sacrificed artifact with Repurposing Bay', () => {
    const players = [seat()]
    const state = game()
    const bay = permanent('bay', 'Repurposing Bay')
    const sacrifice = permanent('sacrifice-artifact', 'Sacrificed Relic', 'Artifact', { cmc: 2 })
    const matching = permanent('matching-artifact', 'Three Mana Artifact', 'Artifact', { cmc: 3 })
    const wrong = permanent('wrong-artifact', 'Two Mana Artifact', 'Artifact', { cmc: 2 })
    players[0].battlefieldCards.push(bay, sacrifice)
    players[0].mainDeck.push(wrong, matching)
    const activation = activateLandAbility(players, state, 1, bay.id, 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [sacrifice.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].pendingLandcycling.candidateCardIds).toEqual([matching.id])
    expect(resolveLandcycling(players[0], matching.id, Math.random, false, state, players).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(matching.id)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(sacrifice.id)
  })

  it('exchanges life totals with an opponent during its controller’s upkeep using Mirror Universe', () => {
    const players = [seat(), seat(2)]
    const state = game()
    state.step = 'upkeep'
    players[0].lifeTotal = 8
    players[1].lifeTotal = 27
    const mirror = permanent('mirror', 'Mirror Universe')
    players[0].battlefieldCards.push(mirror)
    const activation = activate(players, state, 1, mirror.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(27)
    expect(players[1].lifeTotal).toBe(8)
    expect(players[0].graveyardCards).toContain(mirror)
  })

  it('exiles one plus the sacrificed artifact’s mana value with Memorial Vault', () => {
    const players = [seat()]
    const state = game()
    const vault = permanent('vault', 'Memorial Vault')
    const sacrifice = permanent('sacrifice-artifact', 'Sacrificed Relic', 'Artifact', { cmc: 2 })
    const library = [0, 1, 2, 3].map((index) => permanent(`library-${index}`, `Card ${index}`, 'Sorcery'))
    players[0].battlefieldCards.push(vault, sacrifice)
    players[0].mainDeck.push(...library)
    const activation = activateLandAbility(players, state, 1, vault.id, 0, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, [sacrifice.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].exileCards.map((card: any) => card.id)).toEqual([
      'library-3', 'library-2', 'library-1',
    ])
    expect(players[0].exileCards.every((card: any) =>
      card.landImpulsePermission?.controllerSeatId === 1
      && card.landImpulsePermission.duration === 'endOfCurrentTurn')).toBe(true)
    expect(players[0].mainDeck.map((card: any) => card.id)).toEqual(['library-0'])
  })

  it('adds charge counters and destroys nonland permanents at that mana value with Ratchet Bomb', () => {
    const players = [seat()]
    const state = game()
    const bomb = permanent('ratchet', 'Ratchet Bomb')
    const mvOneCreature = permanent('mv-one', 'One Mana Creature', 'Creature — Bear', { cmc: 1 })
    const mvOneEnchantment = permanent('mv-one-enchantment', 'One Mana Enchantment', 'Enchantment', { cmc: 1 })
    const mvZero = permanent('mv-zero', 'Zero Mana Artifact', 'Artifact', { cmc: 0 })
    players[0].battlefieldCards.push(bomb, mvOneCreature, mvOneEnchantment, mvZero)
    const addCounter = activate(players, state, 1, bomb.id, 0)
    expect(addCounter, JSON.stringify(addCounter)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(bomb.chargeCounters).toBe(1)
    bomb.rotation = 0
    const detonate = activate(players, state, 1, bomb.id, 1)
    expect(detonate, JSON.stringify(detonate)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([mvOneCreature.id, mvOneEnchantment.id, bomb.id]))
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(mvZero.id)
  })

  it('optionally adds a fuse counter and destroys only artifacts and creatures with Powder Keg', () => {
    const players = [seat()]
    const state = game()
    state.step = 'upkeep'
    const keg = permanent('keg', 'Powder Keg')
    const mvOneCreature = permanent('mv-one-creature', 'One Mana Creature', 'Creature — Bear', { cmc: 1 })
    const mvOneArtifact = permanent('mv-one-artifact', 'One Mana Artifact', 'Artifact', { cmc: 1 })
    const mvOneEnchantment = permanent('mv-one-enchantment', 'One Mana Enchantment', 'Enchantment', { cmc: 1 })
    const mvZeroArtifact = permanent('mv-zero-artifact', 'Zero Mana Artifact', 'Artifact', { cmc: 0 })
    players[0].battlefieldCards.push(keg, mvOneCreature, mvOneArtifact, mvOneEnchantment, mvZeroArtifact)
    const event = [{ type: 'upkeep-begins', seatId: 1 }]
    const definitions = getBattlefieldTriggeredAbilities(players, event, state)
    expect(queueTriggeredAbilities(players, state, event, definitions)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.kind).toBe('effect-decision')
    expect(resolvePendingKeywordChoice(players, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(keg.fuseCounters).toBe(1)
    keg.rotation = 0
    const detonate = activate(players, state, 1, keg.id)
    expect(detonate, JSON.stringify(detonate)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([mvOneCreature.id, mvOneArtifact.id, keg.id]))
    expect(players[0].battlefieldCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([mvOneEnchantment.id, mvZeroArtifact.id]))
  })

  it('looks at a target player’s top card and schedules Mishra’s Bauble’s delayed draw', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bauble = permanent('bauble', "Mishra's Bauble")
    const top = permanent('top', 'Top Card', 'Sorcery', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(bauble)
    players[1].mainDeck.push(top)
    const activation = activate(players, state, 1, bauble.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'look',
      cards: [{ id: top.id, name: top.name, seatId: 2 }] })
    expect(resolvePendingKeywordChoice(players, state, 1, { value: 'done' }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(state.delayedTriggers).toContainEqual(expect.objectContaining({
      controllerSeatId: 1, sourceCardId: bauble.id, when: { events: ['turn-upkeep-begins'] },
    }))
    expect(players[1].mainDeck).toContain(top)
    expect(players[0].graveyardCards).toContain(bauble)
  })

  it('puts one of Orazca Puzzle-Door’s top two cards in hand and the other in the graveyard', () => {
    const players = [seat()]
    const state = game()
    const door = permanent('door', 'Orazca Puzzle-Door')
    const first = permanent('top-one', 'Top One', 'Sorcery')
    const second = permanent('top-two', 'Top Two', 'Creature — Bear')
    players[0].battlefieldCards.push(door)
    players[0].mainDeck.push(first, second)
    const activation = activate(players, state, 1, door.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseObjects')
    expect(state.pendingKeywordChoice?.decision?.options.map((card: any) => card.id))
      .toEqual([second.id, first.id])
    expect(resolvePendingKeywordChoice(players, state, 1, { value: first.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(first.id)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(second.id)
    expect(players[0].mainDeck).toHaveLength(0)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(door.id)
  })

  it('protects fate-marked permanents from Oblivion Stone and then clears the counters', () => {
    const players = [seat()]
    const state = game()
    const stone = permanent('stone', 'Oblivion Stone')
    const protectedArtifact = permanent('protected-artifact', 'Protected Artifact')
    const land = permanent('land', 'Fate Land', 'Land', { fateCounters: 1 })
    const unmarkedCreature = permanent('unmarked-creature', 'Unmarked Creature', 'Creature — Bear')
    const indestructible = permanent('indestructible', 'Indestructible Creature', 'Creature — Golem',
      { keywords: ['Indestructible'] })
    players[0].battlefieldCards.push(stone, protectedArtifact, land, unmarkedCreature, indestructible)
    const mark = activate(players, state, 1, stone.id, 0, protectedArtifact.id)
    expect(mark, JSON.stringify(mark)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(protectedArtifact.fateCounters).toBe(1)
    stone.rotation = 0
    const detonate = activate(players, state, 1, stone.id, 1)
    expect(detonate, JSON.stringify(detonate)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([stone.id, unmarkedCreature.id]))
    expect(players[0].battlefieldCards.map((card: any) => card.id))
      .toEqual(expect.arrayContaining([protectedArtifact.id, land.id, indestructible.id]))
    expect(protectedArtifact.fateCounters).toBeUndefined()
    expect(land.fateCounters).toBeUndefined()
  })

  it('exiles one linked card from each library face down and deploys linked permanents with Pyxis', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const pyxis = permanent('pyxis', 'Pyxis of Pandemonium', 'Artifact', { oracle_text: AUTHORED_CARD_DEFINITIONS
      .find((definition) => definition.name === 'Pyxis of Pandemonium')!.oracleText })
    const first = permanent('first-exile', 'First Artifact', 'Artifact', { ownerSeatId: 1 })
    const second = permanent('second-exile', 'Second Creature', 'Creature — Bear', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(pyxis)
    players[0].mainDeck.push(first)
    players[1].mainDeck.push(second)
    const exile = activate(players, state, 1, pyxis.id, 0)
    expect(exile, JSON.stringify(exile)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].exileCards[0]).toMatchObject({ faceDown: true, exiledWithCardId: pyxis.id })
    expect(players[1].exileCards[0]).toMatchObject({ faceDown: true, exiledWithCardId: pyxis.id })
    pyxis.rotation = 0
    const deploy = activate(players, state, 1, pyxis.id, 1)
    expect(deploy, JSON.stringify(deploy)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(first.id)
    expect(players[1].battlefieldCards.map((card: any) => card.id)).toContain(second.id)
    expect(players[0].graveyardCards).toContain(pyxis)
    expect(players[0].exileCards).toHaveLength(0)
    expect(players[1].exileCards).toHaveLength(0)
  })

  it('selects face-up cards owned by the controller with Mirror of Fate', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const mirror = permanent('mirror-fate', 'Mirror of Fate')
    const chosen = permanent('exiled-chosen', 'Chosen', 'Sorcery', { ownerSeatId: 1 })
    const foretold = permanent('exiled-foretold', 'Foretold', 'Sorcery',
      { ownerSeatId: 1, isForetoldFaceDown: true })
    const libraryTop = permanent('library-top', 'Library Top')
    players[0].battlefieldCards.push(mirror)
    players[1].exileCards.push(chosen, foretold)
    players[0].mainDeck.push(libraryTop)

    const abilityIndex = getCardActivatedAbilityDefinition(mirror, players)
      ?.activatedAbilities?.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) => JSON.stringify(instruction).includes('libraryExiledForChosenExiledCards'))) ?? -1
    const mirrorAbility = getCardActivatedAbilityDefinition(mirror, players)?.activatedAbilities?.[abilityIndex]
    expect(mirrorAbility?.instructions, JSON.stringify(mirrorAbility)).toEqual([expect.objectContaining({ type: 'effectProgram' })])
    expect(mirrorAbility?.instructions.every(isValidRuleInstruction)).toBe(true)
    const activation = activate(players, state, 1, mirror.id, abilityIndex)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options.map((card: any) => card.id)).toContain(chosen.id)
    expect(state.pendingKeywordChoice?.decision?.options.map((card: any) => card.id)).not.toContain(foretold.id)
    expect(resolvePendingKeywordChoice(players, state, 1, { values: [chosen.id] }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(players[0].mainDeck).toEqual([chosen])
    expect(players[0].exileCards).toContain(libraryTop)
    expect(players[1].exileCards).toContain(foretold)
    expect(players[0].deckCount).toBe(players[0].mainDeck.length)
    expect(players[0].exileCount).toBe(players[0].exileCards.length)
    expect(players[1].exileCount).toBe(players[1].exileCards.length)
  })

  it('lets Mishra’s Research Desk play one of the top two exiled cards through next turn', () => {
    const players = [seat()]
    const state = game()
    const desk = permanent('research-desk', "Mishra's Research Desk")
    const older = permanent('older-card', 'Older Card', 'Sorcery')
    const top = permanent('top-card', 'Top Card', 'Land — Island')
    players[0].battlefieldCards.push(desk)
    players[0].mainDeck.push(older, top)

    const abilityIndex = getCardActivatedAbilityDefinition(desk, players)
      ?.activatedAbilities?.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) =>
          JSON.stringify(instruction).includes('"mark":"playableUntilEndOfNextTurn"'))) ?? -1
    const deskAbility = getCardActivatedAbilityDefinition(desk, players)?.activatedAbilities?.[abilityIndex]
    expect(deskAbility?.instructions, JSON.stringify(deskAbility)).toEqual([
      expect.objectContaining({ type: 'effectProgram' }),
    ])
    expect(deskAbility?.instructions.every(isValidRuleInstruction)).toBe(true)
    const activation = activate(players, state, 1, desk.id, abilityIndex)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(players[0].exileCards.map((card: any) => card.id)).toEqual([top.id, older.id])
    expect(players[0].deckCount).toBe(players[0].mainDeck.length)
    expect(players[0].exileCount).toBe(players[0].exileCards.length)
    expect(resolvePendingKeywordChoice(players, state, 1, { value: top.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(top.landImpulsePermission).toMatchObject({
      controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn',
    })
    expect(older.landImpulsePermission).toBeUndefined()
  })

  it('puts Navigation Orb’s first searched land onto the battlefield tapped and the next into hand', () => {
    const players = [seat()]
    const state = game()
    const orb = permanent('navigation-orb', 'Navigation Orb')
    const basic = permanent('basic', 'Forest', 'Basic Land — Forest')
    const gate = permanent('gate', 'Gate of Many Things', 'Land — Gate')
    players[0].battlefieldCards.push(orb)
    players[0].mainDeck.push(gate, basic)

    const abilityIndex = getCardActivatedAbilityDefinition(orb, players)
      ?.activatedAbilities?.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) => isSearchLibraryInstruction(instruction)
          && instruction.searchKind === 'basic-land-or-gate')) ?? -1
    const activation = activate(players, state, 1, orb.id, abilityIndex)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const first = resolveLandcycling(players[0], basic.id, Math.random, false, state, players)
    expect(first, JSON.stringify({ first, pending: players[0].pendingLandcycling }))
      .toMatchObject({ ok: true, moreChoices: true, destination: 'battlefieldTapped' })
    expect(players[0].battlefieldCards).toContain(basic)
    expect(basic.rotation).toBe(90)
    const second = resolveLandcycling(players[0], gate.id, Math.random, false, state, players)
    expect(second.ok).toBe(true)
    expect(players[0].handCards).toContain(gate)
    expect(players[0].graveyardCards).toContain(orb)
  })

  it('links Negative Zone Portal’s opponent graveyard exile and draws for a creature', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const portal = permanent('portal', 'Negative Zone Portal')
    const creature = permanent('exiled-creature', 'Grave Creature', 'Creature — Bear', { ownerSeatId: 2 })
    const draw = permanent('draw', 'Drawn Card')
    players[0].battlefieldCards.push(portal)
    players[0].mainDeck.push(draw)
    players[1].graveyardCards.push(creature)

    const abilityIndex = getCardActivatedAbilityDefinition(portal, players)
      ?.activatedAbilities?.findIndex((ability: any) =>
        ability.instructions?.some((instruction: any) => JSON.stringify(instruction).includes('"mark":"graveyardCardExiledByChoice"')
          && JSON.stringify(instruction).includes('"op":"draw"'))) ?? -1
    const activation = activateLandAbility(players, state, 1, portal.id, abilityIndex,
      undefined, undefined, undefined, undefined, creature.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContainEqual(expect.objectContaining({
      id: creature.id, exiledWithCardId: portal.id,
    }))
    expect(players[0].handCards.map((card: any) => card.id)).toContain(draw.id)
  })

  it('queues Negative Zone Portal’s upkeep trigger with its validated instruction', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const portal = permanent('portal', 'Negative Zone Portal')
    portal.type_line = 'Artifact'
    players[0].battlefieldCards.push(portal)
    players[1].exileCards.push(...Array.from({ length: 4 }, (_, index) =>
      permanent(`linked-${index}`, `Linked Creature ${index}`, 'Creature — Bear', {
        ownerSeatId: 2,
        exiledWithCardId: portal.id,
      })))
    const upkeep = { type: 'upkeep-begins', cardId: portal.id, seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(players, [upkeep], state)

    expect(queueTriggeredAbilities(players, state, [upkeep], triggers)).toBe(1)
    expect(state.stack).toHaveLength(1)
    expect(JSON.stringify(state.stack[0].instructions)).toContain('"mark":"randomLinkedExileReturned"')
  })

  it('tracks resolved instant spells under Rod of Absorption', () => {
    const players = [seat()]
    const state = game()
    const rod = permanent('rod', 'Rod of Absorption', 'Artifact', {
      oracle_text: 'Whenever a player casts an instant or sorcery spell, exile it instead of putting it into a graveyard as it resolves.\n{X}, {T}, Sacrifice this artifact: You may cast any number of spells from among cards exiled with this artifact with total mana value X or less without paying their mana costs.',
    })
    const instant = permanent('instant', 'Opt', 'Instant', {
      ownerSeatId: 1, mana_cost: '{U}', cmc: 1, oracle_text: 'Scry 1. Draw a card.',
    })
    const libraryCard = permanent('library-card', 'Library Card')
    players[0].battlefieldCards.push(rod)
    players[0].handCards.push(instant)
    players[0].mainDeck.push(libraryCard)
    const definition = getCardSpellDefinition(instant)
    expect(definition).toBeDefined()
    const cast = castSpell(players, state, 1, instant.id, definition, {}, getBattlefieldTriggeredAbilities)
    expect(cast, JSON.stringify(cast)).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack(players, state)
    expect(resolution, JSON.stringify({ resolution, stack: state.stack,
      pending: state.pendingInspectionSeatId })).toMatchObject({ ok: true, pendingInspectionChoice: true })
    expect(resolveInspection(players[0], ['top'], [0]).ok).toBe(true)
    delete state.pendingInspectionSeatId
    delete state.pendingInspectionStackObjectId
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].exileCards).toContainEqual(expect.objectContaining({
      id: instant.id, exiledWithCardId: rod.id,
    }))
    expect(players[0].graveyardCards).not.toContainEqual(expect.objectContaining({ id: instant.id }))
  })
})
