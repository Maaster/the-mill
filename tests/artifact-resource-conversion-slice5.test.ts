import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initCatalogSqlJs as initSqlJs } from './support/catalog-sql-compat'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition, getCardRuleDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { executeRuleInstruction, isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { compiled } from './support/compiled'

const names = ['Runed Arch', 'Runesword', 'Sandstone Deadfall', 'Scalding Cauldron', 'Scourglass',
  'Scrabbling Claws', 'Sewer-veillance Cam', 'Shrine of Burning Rage', 'Shrine of Piercing Vision',
  'Silent Dart', 'Silver Bolt', 'Skull Catapult', 'Skyshaper', 'Sleeper Dart', 'Smelting Vat',
  'Smoke Bomb', "Sorcerer's Strongbox", 'Soul-Guide Lantern', 'Spare Supplies', 'Springjaw Trap',
  'Steamclaw', 'Supply Drop', 'Surgical Skullbomb', 'Sword of the Ages', 'Synod Sanctum',
  "Tezzeret's Gatebreaker", 'Thaumaton Torpedo', 'Thought Dissector', 'Throne of Geth', 'Time Bomb']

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

describe('artifact resource conversion rules in issue #227', () => {
  it('loads all thirty Commander-legal cards with validated rules profiles', async () => {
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
        if (!abilities.length && !rule?.triggeredAbilities?.length && !rule?.continuousEffects?.length) {
          failures.push(`${name}: missing rules profile`)
        }
        for (const ability of abilities) {
          for (const instruction of ability.instructions ?? []) {
            if (!isValidRuleInstruction(instruction)) failures.push(`${name}: invalid ${instruction.type}`)
          }
        }
        for (const ability of rule?.triggeredAbilities ?? []) {
          for (const instruction of ability.instructions ?? []) {
            if (!isValidRuleInstruction(instruction)) failures.push(`${name}: invalid trigger ${instruction.type}`)
          }
        }
      }
    } finally { database.close() }
    expect([...found].sort()).toEqual([...names].sort())
    expect(failures).toEqual([])
  })

  it('deals three damage to a creature and sacrifices Scalding Cauldron', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const cauldron = permanent('cauldron', 'Scalding Cauldron', 'Artifact', {
      oracle_text: '{3}, {T}, Sacrifice this artifact: It deals 3 damage to target creature.',
    })
    const target = permanent('target', 'Target Creature', 'Creature', {
      power: 3, toughness: 5, damageMarked: 0,
    })
    players[0].battlefieldCards.push(cauldron)
    players[1].battlefieldCards.push(target)
    const activation = activate(players, state, 1, cauldron.id, 0, target.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(target.damageMarked).toBe(3)
    expect(players[0].graveyardCards).toContain(cauldron)
  })

  it('grants evasion to exactly X creatures with power 2 or less with Runed Arch', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const arch = permanent('arch', 'Runed Arch')
    const first = permanent('first', 'First Creature', 'Creature', { power: 2, toughness: 3 })
    const second = permanent('second', 'Second Creature', 'Creature', { power: 1, toughness: 1 })
    const tooStrong = permanent('strong', 'Strong Creature', 'Creature', { power: 3, toughness: 3 })
    players[0].battlefieldCards.push(arch, first)
    players[1].battlefieldCards.push(second, tooStrong)
    const activation = activateLandAbility(players, state, 1, arch.id, 0,
      undefined, 2, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [first.id, second.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(state.continuousEffects.some((effect: any) =>
      effect.targetCardId === first.id || effect.targetCardId === second.id)).toBe(true)
    expect(state.continuousEffects.some((effect: any) => effect.targetCardId === tooStrong.id)).toBe(false)
  })

  it('tracks Runesword’s target damage so damaged creatures cannot regenerate and are exiled if they die', () => {
    const players = [seat(), seat(2)]
    const state: any = { ...game(), attackers: [{ cardId: 'attacker', defenderSeatId: 2 }] }
    const sword = permanent('sword', 'Runesword')
    const attacker = permanent('attacker', 'Attacking Creature', 'Creature', { power: 2, toughness: 4 })
    const victim = permanent('victim', 'Victim Creature', 'Creature', {
      ownerSeatId: 2, power: 1, toughness: 2, regenerationShields: 1,
    })
    players[0].battlefieldCards.push(sword, attacker)
    players[1].battlefieldCards.push(victim)
    const activation = activate(players, state, 1, sword.id, 0, attacker.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(attacker.runeswordEffectTurnNumber).toBe(state.turnNumber)
    const events: any[] = []
    expect(executeRuleInstruction(players, state, { controllerSeatId: 1,
      sourceCardId: attacker.id, cardSnapshot: attacker }, compiled({
      type: 'dealDamage', targetCardId: victim.id, amount: 2,
    }), events)).toBeFalsy()
    expect(performStateBasedActions(players, state).events.some((event: any) =>
      event.type === 'creature-exiled' && event.cardId === victim.id)).toBe(true)
    expect(players[1].exileCards.map((card: any) => card.id)).toContain(victim.id)
    expect(players[1].graveyardCards.map((card: any) => card.id)).not.toContain(victim.id)
    players[0].battlefieldCards.splice(players[0].battlefieldCards.indexOf(attacker), 1)
    const leftEvents = [{ type: 'permanent-left-battlefield', cardId: attacker.id,
      seatId: 1, typeLine: 'Creature' }]
    expect(queueTriggeredAbilities(players, state, leftEvents)).toBe(1)
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(sword.id)
  })

  it('exiles a targeted graveyard card and draws when Scrabbling Claws is sacrificed', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const claws = permanent('claws', 'Scrabbling Claws')
    const graveCard = permanent('grave-card', 'Grave Card')
    const drawn = permanent('drawn-card', 'Drawn Card')
    players[0].battlefieldCards.push(claws)
    players[1].graveyardCards.push(graveCard)
    players[0].mainDeck.push(drawn)
    const activation = activateLandAbility(players, state, 1, claws.id, 1, undefined,
      undefined, undefined, undefined, graveCard.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].exileCards).toContain(graveCard)
    expect(players[1].exileCount).toBe(1)
    expect(players[1].graveyardCount).toBe(0)
    expect(players[0].handCards.map((card: any) => card.id)).toContain(drawn.id)
  })

  it('lets the targeted player choose which card Scrabbling Claws exiles from their graveyard', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const claws = permanent('claws', 'Scrabbling Claws')
    const first = permanent('first-grave-card', 'First Grave Card')
    const second = permanent('second-grave-card', 'Second Grave Card')
    players[0].battlefieldCards.push(claws)
    players[1].graveyardCards.push(first, second)
    const activation = activate(players, state, 1, claws.id, 0, undefined, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    const choiceResult = resolvePendingKeywordChoice(players, state, 2, { value: second.id })
    expect(choiceResult, JSON.stringify({ choiceResult, pending: state.pendingKeywordChoice,
      stack: state.stack })).toMatchObject({ ok: true })
    expect(players[1].exileCards.map((card: any) => card.id)).toContain(second.id)
    expect(players[1].graveyardCards.map((card: any) => card.id)).toEqual([first.id])
    expect(players[1].exileCount).toBe(1)
    expect(players[1].graveyardCount).toBe(1)
  })

  it('destroys a Werewolf dealt damage by Silver Bolt', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bolt = permanent('bolt', 'Silver Bolt', 'Artifact', {
      oracle_text: '{3}, {T}, Sacrifice this artifact: It deals 3 damage to target creature. If a Werewolf is dealt damage this way, destroy it.',
    })
    const wolf = permanent('wolf', 'Large Werewolf', 'Creature — Werewolf', {
      power: 4, toughness: 7, damageMarked: 0,
    })
    players[0].battlefieldCards.push(bolt)
    players[1].battlefieldCards.push(wolf)
    const activation = activate(players, state, 1, bolt.id, 0, wolf.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].battlefieldCards.map((card: any) => card.id)).not.toContain(wolf.id)
  })

  it('puts selected noncreature artifacts from Smelting Vat onto the battlefield within the sacrificed artifact value', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const vat = permanent('vat', 'Smelting Vat', 'Artifact', { cmc: 3 })
    const cost = permanent('cost', 'Sacrificed Artifact', 'Artifact', { cmc: 3 })
    const one = permanent('one', 'One Mana Artifact', 'Artifact', { cmc: 1 })
    const two = permanent('two', 'Two Mana Artifact', 'Artifact', { cmc: 2 })
    const three = permanent('three', 'Three Mana Artifact', 'Artifact', { cmc: 3 })
    const creature = permanent('creature-artifact', 'Artifact Creature', 'Artifact Creature', { cmc: 0 })
    players[0].battlefieldCards.push(vat, cost)
    players[0].mainDeck.push(one, two, three, creature)
    const activation = activateLandAbility(players, state, 1, vat.id, 0,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, [cost.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    const resolution = resolveTopOfStack(players, state)
    expect(resolution, JSON.stringify({ resolution, stack: state.stack, players: players[0] }))
      .toMatchObject({ ok: true, pendingKeywordChoice: true })
    // The legal picks: each eligible card alone, the pair within mana value 3, or none.
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual([three.id, two.id, one.id, `${two.id},${one.id}`, 'none'])
    expect(resolvePendingKeywordChoice(players, state, 1, { value: `${two.id},${one.id}` }).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toEqual([vat.id, one.id, two.id])
    expect(players[0].mainDeck).toHaveLength(2)
    expect(players[0].mainDeck.map((card: any) => card.id)).toContain(three.id)
    expect(players[0].mainDeck.map((card: any) => card.id)).toContain(creature.id)
  })

  it('deals the sacrificed creatures’ total power with Sword of the Ages and exiles them', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const sword = permanent('sword', 'Sword of the Ages', 'Artifact')
    const ogre = permanent('ogre', 'Ogre', 'Creature — Ogre', { power: 3, toughness: 3 })
    const elf = permanent('elf', 'Elf', 'Creature — Elf', { power: 1, toughness: 1 })
    players[0].battlefieldCards.push(sword, ogre, elf)
    const activation = activateLandAbility(players, state, 1, sword.id, 0,
      undefined, undefined, 2, undefined, undefined, undefined, undefined,
      undefined, [ogre.id, elf.id])
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[1].lifeTotal).toBe(26)
    expect(players[0].exileCards.map((card: any) => card.id)).toEqual(expect.arrayContaining([ogre.id, elf.id]))
    expect(players[0].graveyardCards.map((card: any) => card.id)).not.toContain(ogre.id)
  })

  it('uses Time Bomb’s last counter count after sacrificing it to activate', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const bomb = permanent('bomb', 'Time Bomb', 'Artifact', { timeCounters: 2 })
    players[0].battlefieldCards.push(bomb)
    const activation = activate(players, state, 1, bomb.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].lifeTotal).toBe(28)
    expect(players[1].lifeTotal).toBe(28)
  })

  it('puts Shrine of Piercing Vision’s selected card into hand and keeps the rest ordered at the bottom', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const shrine = permanent('vision', 'Shrine of Piercing Vision', 'Artifact', { chargeCounters: 3 })
    const first = permanent('library-first', 'First Library Card', 'Sorcery')
    const selected = permanent('library-selected', 'Selected Library Card', 'Artifact')
    const last = permanent('library-last', 'Last Library Card', 'Creature')
    players[0].battlefieldCards.push(shrine)
    players[0].mainDeck.push(first, selected, last)
    const activation = activate(players, state, 1, shrine.id)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    const selectionResult = resolvePendingKeywordChoice(players, state, 1, { value: selected.id })
    expect(selectionResult, JSON.stringify({ selectionResult, player: players[0], pending: state.pendingKeywordChoice }))
      .toMatchObject({ ok: true })
    expect(state.stack).toHaveLength(0)
    expect(players[0].handCards.map((card: any) => card.id), JSON.stringify({ selectionResult,
      player: players[0], stack: state.stack })).toContain(selected.id)
    expect(players[0].mainDeck.map((card: any) => card.id)).toEqual([first.id, last.id])
  })

  it('sacrifices Smoke Bomb before its controller chooses a creature to make unblockable', () => {
    const players = [seat(), seat(2)]
    const state = { ...game(), step: 'upkeep' }
    const bomb = permanent('bomb', 'Smoke Bomb')
    const creature = permanent('creature', 'Creature', 'Creature', { power: 2, toughness: 2 })
    players[0].battlefieldCards.push(bomb, creature)
    const events = [{ type: 'upkeep-begins', seatId: 1 }]
    const triggers = getBattlefieldTriggeredAbilities(players, events, state)
    expect(queueTriggeredAbilities(players, state, events, triggers)).toBe(1)
    // The only creature you control is chosen without a prompt.
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(bomb.id)
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(state.continuousEffects.some((effect: any) => effect.targetCardId === creature.id
      && effect.operation?.keywords?.includes("Can't be blocked"))).toBe(true)
  })

  it('lets Sewer-veillance Cam choose tap or untap for a target creature when it enters', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const cam = permanent('cam', 'Sewer-veillance Cam')
    const creature = permanent('creature', 'Target Creature', 'Creature', { power: 2, toughness: 2 })
    players[0].battlefieldCards.push(cam, creature)
    state.stack.push({ id: 'cam-trigger', kind: 'triggeredAbility', controllerSeatId: 1,
      sourceCardId: cam.id, cardSnapshot: cam, targets: [{ cardId: creature.id,
        requirePermanent: true, requireCreature: true }],
      // The tap-or-untap choice is an effect program at the source.
      instructions: [{ type: 'effectProgram', targetCardId: creature.id, program: [{ do: 'if', condition: { objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } }, match: {} }, then: [
        { do: 'chooseOption', chooser: 'you', prompt: 'Tap or untap the targeted creature?', bind: 'tapChoice', from: { values: [
          { value: 'tap', label: 'Tap it' }, { value: 'untap', label: 'Untap it' }, { value: 'decline', label: 'Decline' }] } },
        { do: 'if', condition: { chosen: 'tapChoice', value: 'tap' },
          then: [{ op: 'tap', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } } }] },
        { do: 'if', condition: { chosen: 'tapChoice', value: 'untap' },
          then: [{ op: 'untap', objects: { card: { slot: 'targetCardId' }, where: { types: ['Creature'] } } }] },
      ] }] }] })
    expect(resolveTopOfStack(players, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual(['tap', 'untap', 'decline'])
    const choiceResult = resolvePendingKeywordChoice(players, state, 1, { value: 'tap' })
    expect(choiceResult, JSON.stringify({ choiceResult, pending: state.pendingKeywordChoice,
      stack: state.stack })).toMatchObject({ ok: true })
    expect(creature.rotation).toBe(90)
  })

  it('steals the first revealed artifact with Thought Dissector and sacrifices the source', () => {
    const players = [seat(), seat(2)]
    const state = game()
    const dissector = permanent('dissector', 'Thought Dissector')
    const artifact = permanent('revealed-artifact', 'Artifact Card')
    const nonartifact = permanent('revealed-nonartifact', 'Nonartifact Card', 'Sorcery')
    players[0].battlefieldCards.push(dissector)
    players[1].mainDeck.push(artifact, nonartifact)
    const activation = activateLandAbility(players, state, 1, dissector.id, 0,
      undefined, 2, 2)
    expect(activation, JSON.stringify(activation)).toMatchObject({ ok: true })
    expect(resolveTopOfStack(players, state).ok).toBe(true)
    expect(players[0].battlefieldCards.map((card: any) => card.id)).toContain(artifact.id)
    expect(players[1].graveyardCards.map((card: any) => card.id)).toContain(nonartifact.id)
    expect(players[0].graveyardCards.map((card: any) => card.id)).toContain(dissector.id)
  })
})
