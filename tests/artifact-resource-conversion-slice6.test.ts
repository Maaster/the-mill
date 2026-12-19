import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { resolveInspection } from '../server/table/library-actions.mjs'

const names = ["Tormod's Crypt", 'Triangle of War', 'Triassic Egg', 'Universal Solvent',
  "Urza's Bauble", 'Vexing Bauble', 'Vial of Dragonfire', 'Vial of Poison', 'Voyager Staff',
  'Wedding Invitation', 'Welding Jar', 'Wine of Blood and Iron', 'Witching Well']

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
const activate = (seats: any[], state: any, cardId: string, abilityIndex = 0,
  targetCardId?: string, targetSeatId?: number, secondTargetCardId?: string,
  graveyardCardId?: string) => activateLandAbility(seats, state, 1, cardId, abilityIndex,
    targetCardId, undefined, targetSeatId, undefined, graveyardCardId,
    undefined, undefined, undefined, undefined, secondTargetCardId)

describe('artifact resource conversion rules in issue #228', () => {
  it('loads all thirteen Commander-legal cards with valid rules profiles', async () => {
    const SQL = await initSqlJs()
    const database = new SQL.Database()
    const quotedNames = names.map((name) => `'${name.replaceAll("'", "''")}'`).join(', ')
    const rows = database.exec(`SELECT name,type_line,cmc,mana_cost,oracle_text,legalities FROM cards
      WHERE name IN (${quotedNames})`)[0]?.values ?? []
    const found = new Set<string>()
    const failures: string[] = []
    try {
      for (const row of rows) {
        const [name, typeLine, cmc, manaCost, oracleText, legalities] = row as string[]
        if (JSON.parse(legalities || '{}').commander !== 'legal' || found.has(name)) continue
        found.add(name)
        const card: any = { id: name, name, type_line: typeLine, cmc, mana_cost: manaCost,
          oracle_text: oracleText, rotation: 0, tokens: [] }
        const abilities = getCardActivatedAbilityDefinition(card, [{ id: 1, battlefieldCards: [card] }])
          ?.activatedAbilities ?? []
        const rule = getCardRuleDefinition(card)
        const triggers = rule?.triggeredAbilities ?? []
        if (!abilities.length && !triggers.length && !rule?.continuousEffects?.length) {
          failures.push(`${name}: missing rules profile`)
        }
        for (const ability of abilities) for (const instruction of ability.instructions ?? []) {
          if (!isValidRuleInstruction(instruction)) failures.push(`${name}: invalid ${instruction.type}`)
        }
        for (const ability of triggers) for (const instruction of ability.instructions ?? []) {
          if (!isValidRuleInstruction(instruction)) failures.push(`${name}: invalid trigger ${instruction.type}`)
        }
      }
    } finally { database.close() }
    expect([...found].sort()).toEqual([...names].sort())
    expect(failures).toEqual([])
  })

  it('exiles the chosen player\'s graveyard with Tormod\'s Crypt', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const crypt = permanent('crypt', "Tormod's Crypt")
    const grave = permanent('grave', 'Grave Card', 'Creature')
    players[0].battlefieldCards.push(crypt)
    players[1].graveyardCards.push(grave)
    expect(activate(players, state, crypt.id, 0, undefined, 2).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContain(grave)
  })

  it('fights with Triangle of War and sacrifices it', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const triangle = permanent('triangle', 'Triangle of War')
    const friendly = permanent('friendly', 'Friendly', 'Creature', { power: 2, toughness: 4, damageMarked: 0 })
    const opposing = permanent('opposing', 'Opposing', 'Creature', { ownerSeatId: 2, power: 1, toughness: 2, damageMarked: 0 })
    players[0].battlefieldCards.push(triangle, friendly)
    players[1].battlefieldCards.push(opposing)
    const activation = activate(players, state, triangle.id, 0, friendly.id, undefined, opposing.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].battlefieldCards).not.toContain(opposing)
    expect(players[1].graveyardCards).toContain(opposing)
    expect(friendly.damageMarked).toBe(1)
    expect(players[0].graveyardCards).toContain(triangle)
  })

  it('does not fight with Triangle of War when the opposing creature became an illegal target', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const triangle = permanent('triangle', 'Triangle of War')
    const friendly = permanent('friendly', 'Friendly', 'Creature', { power: 2, toughness: 4, damageMarked: 0 })
    const opposing = permanent('opposing', 'Opposing', 'Creature', { ownerSeatId: 2, power: 1, toughness: 2, damageMarked: 0 })
    players[0].battlefieldCards.push(triangle, friendly)
    players[1].battlefieldCards.push(opposing)
    expect(activate(players, state, triangle.id, 0, friendly.id, undefined, opposing.id).ok).toBe(true)
    opposing.keywords = ['Hexproof']
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].battlefieldCards).toContain(opposing)
    expect(friendly.damageMarked).toBe(0)
    expect(opposing.damageMarked).toBe(0)
  })

  it('scries on entry with Witching Well and draws two when sacrificed', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const well = permanent('well', 'Witching Well', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/eld/247/witching-well',
      oracle_text: 'When this artifact enters, scry 2. {3}{U}, Sacrifice this artifact: Draw two cards.',
    })
    players[0].battlefieldCards.push(well)
    const drawn = [permanent('one', 'One'), permanent('two', 'Two'),
      permanent('three', 'Three'), permanent('four', 'Four')]
    players[0].mainDeck.push(...drawn)
    const enters = [{ type: 'permanent-entered', cardId: well.id, seatId: 1, typeLine: 'Artifact',
      scryfallUri: 'https://scryfall.com/card/eld/247/witching-well' }]
    expect(queueTriggeredAbilities(players, state, enters, getBattlefieldTriggeredAbilities)).toBe(1)
    const scryResolution = resolveTopOfStack(players, state)
    expect(scryResolution.ok).toBe(true)
    expect(resolveInspection(players[0], ['bottom', 'bottom'], [0, 1]).ok).toBe(true)
    state.pendingInspectionSeatId = null
    players[0].pendingInspection = null
    players[0].pendingInspectionCount = null
    const wellActivation = activate(players, state, well.id, 0)
    expect(wellActivation, JSON.stringify(wellActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].handCards).toEqual(expect.arrayContaining(drawn.slice(0, 2)))
  })

  it('destroys the targeted permanent with Universal Solvent and pays its costs', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const solvent = permanent('solvent', 'Universal Solvent', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/aer/178/universal-solvent?utm_source=api',
      oracle_text: '{7}, {T}, Sacrifice this artifact: Destroy target permanent.',
    })
    const target = permanent('target', 'Target Artifact', 'Artifact', { ownerSeatId: 2 })
    players[0].battlefieldCards.push(solvent)
    players[1].battlefieldCards.push(target)
    expect(activate(players, state, solvent.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(target)
    expect(players[0].graveyardCards).toContain(solvent)
  })

  it('grants the Wedding Invitation target unblockability and Vampire lifelink', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const invitation = permanent('invitation', 'Wedding Invitation', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/vow/260/wedding-invitation?utm_source=api',
      oracle_text: 'When this artifact enters, draw a card. {T}, Sacrifice this artifact: Target creature can\'t be blocked this turn. If it\'s a Vampire, it also gains lifelink until end of turn.',
    })
    const vampire = permanent('vampire', 'Vampire', 'Creature — Vampire', { power: 2, toughness: 2 })
    players[0].battlefieldCards.push(invitation, vampire)
    expect(activate(players, state, invitation.id, 0, vampire.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    const keywords = state.continuousEffects.filter((effect: any) => effect.targetCardId === vampire.id)
      .flatMap((effect: any) => effect.operation.keywords ?? [effect.operation.keyword])
    expect(keywords).toContain('Unblockable')
    expect(keywords).toContain('Lifelink')
  })

  it('regenerates a targeted artifact with Welding Jar', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const jar = permanent('jar', 'Welding Jar', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/mrd/274/welding-jar?utm_source=api',
      oracle_text: 'Sacrifice this artifact: Regenerate target artifact.',
    })
    const target = permanent('target', 'Target Artifact', 'Artifact', { ownerSeatId: 1 })
    players[0].battlefieldCards.push(jar, target)
    const jarActivation = activate(players, state, jar.id, 0, target.id)
    expect(jarActivation, JSON.stringify(jarActivation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(target.regenerationShields).toBe(1)
    expect(players[0].graveyardCards).toContain(jar)
  })

  it('grants deathtouch with Vial of Poison and damages with Vial of Dragonfire', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const poison = permanent('poison', 'Vial of Poison', 'Artifact', {
      oracle_text: '{1}, Sacrifice this artifact: Target creature gains deathtouch until end of turn.',
    })
    const dragonfire = permanent('dragonfire', 'Vial of Dragonfire', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/dtk/247/vial-of-dragonfire?utm_source=api',
      oracle_text: '{2}, {T}, Sacrifice this artifact: It deals 2 damage to target creature.',
    })
    const target = permanent('target', 'Target Creature', 'Creature', { ownerSeatId: 2, power: 2, toughness: 2, damageMarked: 0 })
    players[0].battlefieldCards.push(poison, dragonfire)
    players[1].battlefieldCards.push(target)
    expect(activate(players, state, poison.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(state.continuousEffects.some((effect: any) => effect.targetCardId === target.id
      && effect.operation.keyword === 'Deathtouch')).toBe(true)
    expect(activate(players, state, dragonfire.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].graveyardCards).toContain(target)
  })

  it('counters spells cast without mana with Vexing Bauble', () => {
    const players = [seat(), seat(2)]
    const spell = permanent('spell', 'Free Spell', 'Instant')
    const bauble = permanent('bauble', 'Vexing Bauble', 'Artifact', {
      oracle_text: 'Whenever a player casts a spell, if no mana was spent to cast it, counter that spell. {1}, {T}, Sacrifice this artifact: Draw a card.',
    })
    players[0].battlefieldCards.push(bauble)
    const state: any = { ...game(), stack: [{ id: 'spell-stack', kind: 'spell', controllerSeatId: 2,
      sourceCardId: spell.id, cardSnapshot: spell, instructions: [] }] }
    expect(queueTriggeredAbilities(players, state, [{ type: 'spell-cast', seatId: 2,
      spellType: 'Instant', stackObjectId: 'spell-stack', manaSpent: 0 }],
    getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(state.stack.some((item: any) => item.id === 'spell-stack')).toBe(false)
  })

  it('returns Voyager Staff’s exiled creature at the next end step', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const staff = permanent('staff', 'Voyager Staff', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/rav/274/voyager-staff?utm_source=api',
      oracle_text: '{2}, Sacrifice this artifact: Exile target creature. Return the exiled card to the battlefield under its owner\'s control at the beginning of the next end step.',
    })
    const target = permanent('target', 'Target Creature', 'Creature', { ownerSeatId: 2, power: 2, toughness: 2 })
    players[0].battlefieldCards.push(staff)
    players[1].battlefieldCards.push(target)
    expect(activate(players, state, staff.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContain(target)
    expect(queueTriggeredAbilities(players, state, [{ type: 'end-step-begins', seatId: 2, cardId: target.id }],
      getBattlefieldTriggeredAbilities)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].battlefieldCards.map((card: any) => card.id)).toContain(target.id)
  })

  it('adds its current power and schedules Wine of Blood and Iron for sacrifice', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const wine = permanent('wine', 'Wine of Blood and Iron', 'Artifact', {
      scryfall_uri: 'https://scryfall.com/card/sok/161/wine-of-blood-and-iron?utm_source=api',
      oracle_text: '{4}: Target creature gets +X/+0 until end of turn, where X is its power. Sacrifice this artifact at the beginning of the next end step.',
    })
    const target = permanent('target', 'Target Creature', 'Creature', { power: 3, toughness: 4 })
    players[0].battlefieldCards.push(wine)
    players[1].battlefieldCards.push(target)
    expect(activate(players, state, wine.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(state.continuousEffects.some((effect: any) => effect.targetCardId === target.id
      && effect.operation.power === 3)).toBe(true)
    expect(wine.sacrificeAtNextEndStepTurnNumber).toBe(1)
  })

  it('gates both Triassic Egg sacrifice modes on two hatchling counters', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const egg = permanent('egg', 'Triassic Egg', 'Artifact', {
      hatchlingCounters: 2,
      oracle_text: '{3}, {T}: Put a hatchling counter on this artifact. Sacrifice this artifact: Choose one. Activate only if there are two or more hatchling counters on this artifact. • You may put a creature card from your hand onto the battlefield. • Return target creature card from your graveyard to the battlefield.',
    })
    const creature = permanent('hand-creature', 'Hand Creature', 'Creature — Human', {
      power: 2, toughness: 2,
    })
    players[0].battlefieldCards.push(egg)
    players[0].handCards.push(creature)
    const handMode = activate(players, state, egg.id, 1)
    expect(handMode, JSON.stringify(handMode)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const handChoice = resolvePendingKeywordChoice(players, state, 1, { value: creature.id })
    expect(handChoice, JSON.stringify(handChoice)).toMatchObject({ ok: true })
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(creature.id)

    const egg2 = permanent('egg2', 'Triassic Egg', 'Artifact', { hatchlingCounters: 2 })
    const graveCreature = permanent('grave-creature', 'Grave Creature', 'Creature — Beast', {
      power: 3, toughness: 3,
    })
    players[0].battlefieldCards.push(egg2)
    players[0].graveyardCards.push(graveCreature)
    const graveMode = activate(players, state, egg2.id, 2, undefined, undefined, undefined,
      graveCreature.id)
    expect(graveMode, JSON.stringify(graveMode)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(graveCreature.id)
  })

  it('looks at one random card and schedules Urza’s Bauble draw at the next upkeep', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bauble = permanent('urza', "Urza's Bauble", 'Artifact', {
      oracle_text: '{T}, Sacrifice this artifact: Look at a card at random in target player\'s hand. You draw a card at the beginning of the next turn\'s upkeep.',
    })
    const first = permanent('hidden-1', 'Hidden One')
    const second = permanent('hidden-2', 'Hidden Two')
    players[0].battlefieldCards.push(bauble)
    players[1].handCards.push(first, second)
    const activation = activate(players, state, bauble.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack(players, state)
    expect(resolution.ok).toBe(true)
    const lookedAt = resolution.events.find((event: any) => event.type === 'card-looked-at')
    expect(lookedAt).toMatchObject({ seatId: 2, viewerSeatId: 1, privateToSeatId: 1 })
    expect([first.id, second.id]).toContain(lookedAt.cardId)
    expect(state.delayedTriggers).toEqual(expect.arrayContaining([
      expect.objectContaining({ controllerSeatId: 1, label: "Urza's Bauble's delayed draw" }),
    ]))
  })
})
