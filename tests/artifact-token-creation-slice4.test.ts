import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'

const state = (): any => ({ turnNumber: 1, activeSeatId: 1, step: 'precombatMain',
  prioritySeatId: 1, passedPrioritySeatIds: [], continuousEffects: [], replacementEffects: [],
  stack: [], rulesEnabled: true })
const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 30,
  manaCounters: { white: 0, blue: 3, black: 0, red: 0, green: 0, colorless: 8 },
  battlefieldCards: [], graveyardCards: [], handCards: [], exileCards: [], mainDeck: [] })
const artifact = (name: string, oracle_text = '') => ({ id: name, name, type_line: 'Artifact',
  oracle_text, ownerSeatId: 1, rotation: 0, tokens: [] })

describe('artifact token creation rules in issue #222', () => {
  it('compiles the token creation and copy profiles in this slice', () => {
    const rammer: any = { ...artifact('Wedgelight Rammer'), type_line: 'Artifact — Spacecraft',
      oracle_text: 'When this Spacecraft enters, create a 2/2 colorless Robot artifact creature token.\nStation (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It\'s an artifact creature at 9+.)\n9+ | Flying, first strike',
      keywords: ['Station'], keywordValues: { Station: 9 }, chargeCounters: 9 }
    const abilities = getCardActivatedAbilityDefinition(artifact('Whirlermaker',
      '{4}, {T}: Create a 1/1 colorless Thopter artifact creature token with flying.'))
    const helm = getCardActivatedAbilityDefinition(artifact('Worldwalker Helm',
      'If you would create one or more artifact tokens, instead create those tokens plus an additional Map token.\n{1}{U}, {T}: Create a token that\'s a copy of target artifact token you control.'))
    expect(abilities?.activatedAbilities?.[0]).toMatchObject({ kind: 'ruleSequence' })
    expect(helm?.activatedAbilities?.[0]).toMatchObject({ kind: 'ruleSequence', targetFilter: 'artifactToken' })
    expect(deriveCardCharacteristics(rammer, [], [seat()], state()).keywords).toEqual(
      expect.arrayContaining(['Flying', 'First strike']),
    )
  })

  it('creates a Robot on Wedgelight Rammer entry and grants its threshold keywords', () => {
    const controller = seat()
    const game = state()
    const rammer: any = { ...artifact('Wedgelight Rammer'), type_line: 'Artifact — Spacecraft',
      oracle_text: "When this Spacecraft enters, create a 2/2 colorless Robot artifact creature token.\nStation (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 9+.)\n9+ | Flying, first strike",
      keywords: ['Station'], keywordValues: { Station: 9 }, chargeCounters: 9 }
    controller.battlefieldCards.push(rammer)
    const definitions = getBattlefieldTriggeredAbilities([controller])
    expect(queueTriggeredAbilities([controller], game, [{ type: 'permanent-entered', cardId: rammer.id,
      seatId: 1, typeLine: rammer.type_line }], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions).ok).toBe(true)
    expect(controller.battlefieldCards.some((item: any) => item.isToken && item.name === 'Robot'
      && item.power === 2 && item.toughness === 2)).toBe(true)
    expect(deriveCardCharacteristics(rammer, [], [controller], game).keywords)
      .toEqual(expect.arrayContaining(['Flying', 'First strike']))
    // Below the threshold it has neither.
    rammer.chargeCounters = 8
    expect(deriveCardCharacteristics(rammer, [], [controller], game).keywords).not.toContain('Flying')
    expect(deriveCardCharacteristics(rammer, [], [controller], game).keywords).not.toContain('First strike')
  })

  it('creates Maps for artifact tokens and copies an artifact token with Worldwalker Helm', () => {
    const controller = seat()
    const game = state()
    const helm = artifact('Worldwalker Helm', 'If you would create one or more artifact tokens, instead create those tokens plus an additional Map token. (It\'s an artifact with "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.")\n{1}{U}, {T}: Create a token that\'s a copy of target artifact token you control.')
    const whirler = artifact('Whirlermaker')
    const servo: any = { id: 'servo', name: 'Servo', type_line: 'Token Artifact Creature — Servo',
      isToken: true, ownerSeatId: 1, rotation: 0, power: 1, toughness: 1,
      scryfall_uri: 'manual:Servo token', imageUrl: '/card-back.webp', keywords: [], colors: [], oracle_text: '' }
    controller.battlefieldCards.push(helm, whirler, servo)
    expect(activateLandAbility([controller], game, 1, whirler.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Map')).toHaveLength(1)
    const ability = getCardActivatedAbilityDefinition(helm)?.activatedAbilities?.[0]
    expect(ability).toMatchObject({ kind: 'ruleSequence', targetFilter: 'artifactToken' })
    const activation = activateLandAbility([controller], game, 1, helm.id, 0, servo.id)
    expect(activation.ok, activation.error).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Servo')).toHaveLength(2)
    expect(controller.battlefieldCards.filter((item: any) => item.isToken && item.name === 'Map')).toHaveLength(2)
    const map = controller.battlefieldCards.find((item: any) => item.isToken && item.name === 'Map')!
    expect(getCardActivatedAbilityDefinition(map)?.activatedAbilities?.[0]).toMatchObject({
      kind: 'ruleSequence', sacrificeSource: true, targetFilter: 'creature',
    })
    const creature: any = { id: 'map-target', name: 'Map Target', type_line: 'Creature — Scout',
      ownerSeatId: 1, rotation: 0, power: 2, toughness: 2 }
    controller.mainDeck.push({ name: 'Top card', type_line: 'Sorcery' })
    controller.battlefieldCards.push(creature)
    expect(activateLandAbility([controller], game, 1, map.id, 0, creature.id).ok).toBe(true)
    const mapResolution = resolveTopOfStack([controller], game)
    expect(mapResolution.ok, mapResolution.error).toBe(true)
    expect(mapResolution.pendingInspectionChoice).toBe(true)
    expect(controller.battlefieldCards.some((item: any) => item.id === map.id)).toBe(false)
  })

  it('resolves Whirlermaker and Wirefly Hive activated token engines', () => {
    const controller = seat()
    const game = state()
    const whirlermaker = artifact('Whirlermaker', '{4}, {T}: Create a 1/1 colorless Thopter artifact creature token with flying.')
    const hive = artifact('Wirefly Hive', '{3}, {T}: Flip a coin. If you win the flip, create a 2/2 colorless Insect artifact creature token with flying named Wirefly. If you lose the flip, destroy all permanents named Wirefly.')
    const oldFly = { ...artifact('Wirefly'), id: 'old-wirefly', type_line: 'Token Artifact Creature — Insect',
      isToken: true, power: 2, toughness: 2 }
    controller.manaCounters.colorless = 20
    controller.battlefieldCards.push(whirlermaker, hive, oldFly)
    expect(activateLandAbility([controller], game, 1, whirlermaker.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    expect(controller.battlefieldCards.some((item: any) => item.name === 'Thopter' && item.isToken)).toBe(true)
    const hiveAbility = getCardActivatedAbilityDefinition(hive)?.activatedAbilities?.[0]
    expect(hiveAbility?.kind).toBe('ruleSequence')
    expect(hiveAbility?.instructions?.[0]).toMatchObject({ type: 'effectProgram', program: expect.arrayContaining([
      expect.objectContaining({ op: 'flipCoin' })]) })
    expect(activateLandAbility([controller], game, 1, hive.id, 0).ok).toBe(true)
    expect(resolveTopOfStack([controller], game).ok).toBe(true)
    const wireflies = controller.battlefieldCards.filter((item: any) => item.name === 'Wirefly')
    expect(wireflies.length >= 2 || !controller.battlefieldCards.some((item: any) => item.id === oldFly.id))
      .toBe(true)
  })
})
