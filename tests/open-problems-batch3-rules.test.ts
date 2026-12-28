import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { getSupportedLandRulesMetadata } from '../server/view/land-ability-view.mjs'
import { describeCostPart } from '../server/engine/cost-labels.mjs'
import { beginSubgame, finishSubgame } from '../server/engine/subgames.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { serializeSeatsUncached } from '../server/table-view.mjs'
import { createReplayRecorder, reconstructReplayFrame } from '../server/table/replay-store.mjs'
import { adjustCommanderDamage } from '../server/table/seat-session.mjs'
import { getActivatedAbilityContextMenuLabel, type LandActivatedAbility } from '../src/features/ability-labels.ts'
import { matchesCostFilter, matchesTargetRequirements } from '../src/features/spell-cast-choices.ts'

const CARD_NAMES = [
  "The Brothers' War",
  'Iron Man Armor',
  'Embercleave',
  "Sensei's Divining Top",
  'Ghirapur Aether Grid',
  'Goldfury Strider',
  'Improvised Arsenal',
  'Weatherseed Totem',
  'Izzet Keyrune',
  'Wandering Fumarole',
  'Hotshot Mechanic',
  'Giant Ox',
  'Dress Down',
  'Urza, Lord Protector',
  'Grizzly Bears',
  'Lightning Bolt',
  'Sol Ring',
  'Mountain',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
  expect(CARD_NAMES.filter((name) => !cards.get(name))).toEqual([])
})

describe('openProblems batch 3 — rules, card normalization, cost/target filtering & ability labels', () => {
  it('tracks commander combat damage per commander and eliminates a player (including AI) at 21+ combat damage (CR 704.6c)', () => {
    const game = familyTable(cards) as any
    const seat1 = game.seats[0]
    const seat2 = game.seats[1]
    seat1.lifeTotal = 40
    seat2.lifeTotal = 40
    seat2.isAi = true
    seat1.commanderDamage = {}
    seat2.commanderDamage = {}

    const cmd = game.put(1, 'Grizzly Bears', 'cmd-1')
    cmd.name = 'Babo Commander'
    cmd.isCommander = true
    cmd.ownerSeatId = seat1.id
    cmd.power = '11'
    cmd.toughness = '11'
    cmd.enteredTurnNumber = 0
    cmd.rotation = 0
    seat1.commanderIds = [cmd.id]

    // Hit 1: 11 combat damage (not yet lethal at 11/21; life becomes 29).
    game.attack(cmd.id)
    game.dealCombatDamage()
    expect(seat2.lifeTotal).toBe(29)
    expect(seat2.commanderDamage[seat1.id]?.commander).toBe(11)
    expect(seat2.commanderDamageByCardId?.[cmd.id]).toBe(11)
    expect(Boolean(seat2.isEliminated)).toBe(false)

    // Non-combat SBA pass does NOT eliminate at 11/21.
    performStateBasedActions(game.seats, game.state)
    expect(Boolean(seat2.isEliminated)).toBe(false)

    // Hit 2 on a later combat: another 11 combat damage -> 22 >= 21 -> AI opponent loses despite having 18 life!
    cmd.rotation = 0
    game.state.turnNumber += 1
    game.attack(cmd.id)
    game.runTo('combatDamage')
    const dmg2: any = resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(dmg2.ok).toBe(true)
    expect(seat2.lifeTotal).toBe(18)
    expect(seat2.commanderDamage[seat1.id]?.commander).toBe(22)
    expect(seat2.isEliminated).toBe(true)
    expect(dmg2.eliminatedSeatIds).toEqual([seat2.id])
    expect(dmg2.gameOver).toBe(true)
    expect(dmg2.winnerSeatId).toBe(seat1.id)
  })

  it("resolves The Brothers' War chapter 3 damage to both a creature and a player via pairedTargets any-target slots", () => {
    const game = familyTable(cards) as any
    const seat1 = game.seats[0]
    const seat2 = game.seats[1]
    seat1.lifeTotal = 40
    seat2.lifeTotal = 40

    // Seat 1 controls 3 artifacts (X = 3) and The Brothers' War at 2 lore counters entering precombatMain -> chapter 3 triggers!
    for (let i = 1; i <= 3; i++) {
      game.put(1, 'Sol Ring', `art-${i}`)
    }
    const saga = game.put(1, "The Brothers' War", 'saga-bw')
    saga.loreCounters = 2

    const oppBear = game.put(2, 'Grizzly Bears', 'opp-bear')
    oppBear.power = '2'
    oppBear.toughness = '5'

    // Advance from draw -> precombatMain so Saga gains lore counter #3 and triggers chapter 3!
    game.step('draw', 1)

    // First paired target: choose opponent's creature (`opp-bear`); second paired target ("any other target"): choose opponent player (`2`).
    expect(game.choice()).toBeTruthy()
    game.drain([oppBear.id, String(seat2.id)])

    expect(oppBear.damageMarked).toBe(3)
    expect(seat2.lifeTotal).toBe(37)
  })

  it('restricts Iron Man Armor (and Embercleave) enters-attached trigger target options strictly to creatures you control', () => {
    const game = familyTable(cards) as any
    const myCreature = game.put(1, 'Grizzly Bears', 'my-bear')
    const oppCreature = game.put(2, 'Grizzly Bears', 'opp-bear')

    game.enter('Iron Man Armor', 'iron-armor-1', 1)
    const optionValues = game.offered()
    expect(optionValues).toContain(myCreature.id)
    expect(optionValues).not.toContain(oppCreature.id)
  })

  it('formats non-land animate abilities accurately (never "Animate this land") and produces concise {Cost}: Effect labels', () => {
    for (const nonlandName of ['Iron Man Armor', 'Weatherseed Totem', 'Izzet Keyrune']) {
      const card = { ...structuredClone(cards.get(nonlandName)), id: `id-${nonlandName}` }
      const meta = getSupportedLandRulesMetadata(card, {}, 'battlefield', [])
      const labels = (meta.landActivatedAbilities ?? []).map((ab: any) => ab.label)
      expect(labels.length).toBeGreaterThan(0)
      for (const lbl of labels) {
        expect(lbl).not.toContain('Animate this land')
      }
    }

    // Actual land with animation keeps "Animate this land".
    const fumaroleBase = cards.get('Wandering Fumarole')
    const fumarole = {
      ...structuredClone(fumaroleBase),
      id: 'id-fumarole',
      landRulesDefinition: getCardLandRulesDefinition(fumaroleBase),
    }
    const fumaroleMeta = getSupportedLandRulesMetadata(fumarole, {}, 'battlefield', [])
    expect((fumaroleMeta.landActivatedAbilities ?? []).map((a: any) => a.label)).toContain('Animate this land')

    // Sensei's Divining Top context menu labels:
    const top = { ...structuredClone(cards.get("Sensei's Divining Top")), id: 'id-top' }
    const topMeta = getSupportedLandRulesMetadata(top, {}, 'battlefield', [])
    const topMenuLabels = (topMeta.landActivatedAbilities ?? []).map((ab: any) =>
      getActivatedAbilityContextMenuLabel(ab as LandActivatedAbility, top.name))
    expect(topMenuLabels).toEqual([
      '{1}: Reorder top 3 of library',
      '{T}: Draw a card, put on top of library',
    ])

    // Iron Man Armor context menu label:
    const armor = { ...structuredClone(cards.get('Iron Man Armor')), id: 'id-armor' }
    const armorMeta = getSupportedLandRulesMetadata(armor, {}, 'battlefield', [])
    const armorMenuLabels = (armorMeta.landActivatedAbilities ?? []).map((ab: any) =>
      getActivatedAbilityContextMenuLabel(ab as LandActivatedAbility, armor.name))
    expect(armorMenuLabels).toEqual([
      '{2}: Become a */* Construct Hero creature with flying',
    ])

    // Ghirapur Aether Grid & Goldfury Strider & Improvised Arsenal context menu labels:
    const grid = { ...structuredClone(cards.get('Ghirapur Aether Grid')), id: 'id-grid' }
    const gridMeta = getSupportedLandRulesMetadata(grid, {}, 'battlefield', [])
    expect(getActivatedAbilityContextMenuLabel(gridMeta.landActivatedAbilities![0] as LandActivatedAbility, grid.name))
      .toBe('Tap 2 artifacts: Deal 1 damage to any target')

    const strider = { ...structuredClone(cards.get('Goldfury Strider')), id: 'id-strider' }
    const striderMeta = getSupportedLandRulesMetadata(strider, {}, 'battlefield', [])
    expect(striderMeta.landActivatedAbilities![0].costPartDescriptions![0].label)
      .toBe('Tap two untapped artifacts and/or creatures you control')
    expect(getActivatedAbilityContextMenuLabel(striderMeta.landActivatedAbilities![0] as LandActivatedAbility, strider.name))
      .toBe('Tap 2 artifacts/creatures: Target creature gets +2/+0')

    const arsenal = { ...structuredClone(cards.get('Improvised Arsenal')), id: 'id-arsenal' }
    const arsenalMeta = getSupportedLandRulesMetadata(arsenal, {}, 'battlefield', [])
    expect(getActivatedAbilityContextMenuLabel(arsenalMeta.landActivatedAbilities![0] as LandActivatedAbility, arsenal.name))
      .toBe('{4}{R}: Create a token copy of this Equipment')

    const urza = { ...structuredClone(cards.get('Urza, Lord Protector')), id: 'id-urza' }
    const urzaMeta = getSupportedLandRulesMetadata(urza, {}, 'battlefield', [])
    expect(getActivatedAbilityContextMenuLabel(urzaMeta.landActivatedAbilities![0] as LandActivatedAbility, urza.name))
      .toBe('{7}: Meld into Urza, Planeswalker')
  })

  it('filters anyTypes, allOf, typeLineHas, and non-creature Enchantments/Lands in matchesCostFilter & matchesTargetRequirements', () => {
    const anyArtifactOrCreature = { controller: 'you', anyTypes: ['Artifact', 'Creature'] }
    expect(describeCostPart({ tapUntapped: { filter: anyArtifactOrCreature, count: 2 } }).label)
      .toBe('Tap two untapped artifacts and/or creatures you control')

    const enchantment = { id: 'e1', type_line: 'Enchantment' }
    const land = { id: 'l1', type_line: 'Basic Land — Mountain' }
    const artifact = { id: 'a1', type_line: 'Token Artifact — Treasure' }
    const creature = { id: 'c1', type_line: 'Creature — Bear' }

    expect(matchesCostFilter(enchantment, anyArtifactOrCreature)).toBe(false)
    expect(matchesCostFilter(land, anyArtifactOrCreature)).toBe(false)
    expect(matchesCostFilter(artifact, anyArtifactOrCreature)).toBe(true)
    expect(matchesCostFilter(creature, anyArtifactOrCreature)).toBe(true)

    expect(matchesTargetRequirements(enchantment, 1, 1, { requireAnyDamageTarget: true })).toBe(false)
    expect(matchesTargetRequirements(land, 1, 1, { requireAnyDamageTarget: true })).toBe(false)
    expect(matchesTargetRequirements(creature, 1, 1, { requireAnyDamageTarget: true })).toBe(true)
    expect(matchesTargetRequirements(enchantment, 1, 1, { requireEnchantment: true })).toBe(true)
    expect(matchesTargetRequirements(creature, 1, 1, { requireEnchantment: true })).toBe(false)

    // Forwards controllerSeatId into `requirements.where` (`controller: 'you' | 'opponent'`)
    expect(matchesTargetRequirements(creature, 1, 1, { where: { controller: 'you' } })).toBe(true)
    expect(matchesTargetRequirements(creature, 2, 1, { where: { controller: 'you' } })).toBe(false)
    expect(matchesTargetRequirements(creature, 2, 1, { where: { controller: 'opponent' } })).toBe(true)
    expect(matchesTargetRequirements(creature, 1, 1, { where: { controller: 'opponent' } })).toBe(false)

    // CR 702.73a: Changeling grants all creature types, NOT non-creature subtypes (Equipment, Desert, Gate, Saga, Vehicle).
    const changeling = {
      id: 'chg-1',
      type_line: 'Artifact Creature — Shapeshifter',
      keywords: ['Changeling'],
    }
    expect(matchesTargetRequirements(changeling, 1, 1, { requireSubtype: 'Goblin' })).toBe(true)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireSubtype: 'Time Lord' })).toBe(true)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireSubtype: 'Equipment' })).toBe(false)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireSubtype: 'Desert' })).toBe(false)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireSubtype: 'Vehicle' })).toBe(false)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireNotSubtype: 'Human' })).toBe(false)
    expect(matchesTargetRequirements(changeling, 1, 1, { requireNotSubtype: 'Equipment' })).toBe(true)
    expect(matchesCostFilter(changeling, { anySubtypes: ['Equipment', 'Gate'] })).toBe(false)
    expect(matchesCostFilter(changeling, { anySubtypes: ['Elf', 'Wizard'] })).toBe(true)
    expect(matchesCostFilter(changeling, { lacksSubtype: 'human' })).toBe(false)
    expect(matchesCostFilter(changeling, { lacksSubtype: 'Equipment' })).toBe(true)
  })

  it('keeps commanderDamage and commanderDamageByCardId synchronized across manual +/-, replay frames, subgames, and game restart', () => {
    const game = familyTable(cards) as any
    const seat1 = game.seats[0]
    const seat2 = game.seats[1]
    const cmd = game.put(1, 'Grizzly Bears', 'cmd-sync')
    cmd.isCommander = true
    cmd.ownerSeatId = seat1.id
    seat1.commanderIds = [cmd.id]
    seat2.commanderDamage = { [seat1.id]: { commander: 20, partner: 0 } }
    seat2.commanderDamageByCardId = { [cmd.id]: 20 }

    // 1. Manual +/- syncs commanderDamageByCardId with commanderDamage:
    expect(adjustCommanderDamage(seat2, seat1.id, 'commander', -1, seat1)).toEqual({ ok: true })
    expect(seat2.commanderDamage[seat1.id].commander).toBe(19)
    expect(seat2.commanderDamageByCardId[cmd.id]).toBe(19)

    // 2. Replay recorder preserves commanderDamageByCardId in recorded frames:
    seat2.commanderDamageByCardId['self-cmd'] = 14
    const recorder = createReplayRecorder({ tableId: 'test-cmd-replay' })
    recorder.recordFrame({ seats: game.seats, turnState: game.state, gameLog: [], force: true })
    const reconstructed = reconstructReplayFrame(recorder.toJSON(), 0)
    const replaySeat2 = reconstructed?.seats.find((s: any) => s.id === seat2.id)
    expect(replaySeat2?.commanderDamageByCardId?.[cmd.id]).toBe(19)
    expect(replaySeat2?.commanderDamageByCardId?.['self-cmd']).toBe(14)

    // 3. Subgames (CR 730) reset both commanderDamage and commanderDamageByCardId for the subgame and restore parent state after:
    for (let i = 0; i < 10; i++) {
      seat1.mainDeck.push({ ...structuredClone(cards.get('Mountain')), id: `s1-m-${i}`, ownerSeatId: seat1.id })
      seat2.mainDeck.push({ ...structuredClone(cards.get('Mountain')), id: `s2-m-${i}`, ownerSeatId: seat2.id })
    }
    const subRes = beginSubgame(game.seats, game.state, { variant: 'shahrazad' }, [])
    expect(subRes.ok).toBe(true)
    expect(seat2.commanderDamage).toEqual({})
    expect(seat2.commanderDamageByCardId).toEqual({})
    performStateBasedActions(game.seats, game.state)
    expect(Boolean(seat2.isEliminated)).toBe(false)

    const finishRes = finishSubgame(game.seats, game.state, seat1.id, [])
    expect(finishRes.ok).toBe(true)
    expect(seat2.commanderDamage[seat1.id]?.commander).toBe(19)
    expect(seat2.commanderDamageByCardId?.[cmd.id]).toBe(19)

    // 4. Game Restart (CR 727, Karn Liberated) clears both commanderDamage and commanderDamageByCardId:
    runContinuation(
      {
        seats: game.seats,
        turnState: game.state,
        events: [],
        bindings: {},
        stackObject: { controllerSeatId: seat1.id, sourceCardId: cmd.id },
      },
      createContinuation([{ op: 'restartGame' }]),
    )
    expect(seat2.commanderDamage).toEqual({})
    expect(seat2.commanderDamageByCardId).toEqual({})
  })

  it('projects derivedCrewPower and cantCrew (including Dress Down ability removal) in serializeSeatsUncached', () => {
    const game = familyTable(cards) as any
    const pilot = game.put(1, 'Hotshot Mechanic', 'hotshot-1')
    const ox = game.put(1, 'Giant Ox', 'ox-1')
    refreshBattlefieldRuleEffects(game.seats, game.state)

    const view1 = serializeSeatsUncached(game.seats, game.state, null)
    const bf1 = view1[0].battlefieldCards
    const serializedPilot = bf1.find((c: any) => c.id === pilot.id)
    const serializedOx = bf1.find((c: any) => c.id === ox.id)
    expect(serializedPilot?.derivedPower).toBe(2)
    expect(serializedPilot?.derivedCrewPower).toBe(4)
    expect(serializedOx?.derivedPower).toBe(0)
    expect(serializedOx?.derivedToughness).toBe(6)
    expect(serializedOx?.derivedCrewPower).toBe(6)

    // Dress Down removes abilities -> crew power overrides disappear and abilitiesRemoved is true
    game.put(1, 'Dress Down', 'dress-down-1')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const view2 = serializeSeatsUncached(game.seats, game.state, null)
    const serializedPilotNoAbil = view2[0].battlefieldCards.find((c: any) => c.id === pilot.id)
    const serializedOxNoAbil = view2[0].battlefieldCards.find((c: any) => c.id === ox.id)
    expect(serializedPilotNoAbil?.abilitiesRemoved).toBe(true)
    expect(serializedPilotNoAbil?.derivedPower).toBe(2)
    expect(serializedPilotNoAbil?.derivedCrewPower).toBeUndefined()
    expect(serializedOxNoAbil?.derivedPower).toBe(0)
    expect(serializedOxNoAbil?.derivedCrewPower).toBeUndefined()
  })
})
