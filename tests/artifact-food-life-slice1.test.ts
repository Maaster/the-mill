import { flatBattlefieldTriggers } from './support/trigger-view'
import { describe, expect, it } from 'vitest'
import { legacy } from './support/compiled'
import { programHasOp } from '../shared/program-inspect.ts'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'

const card = (id: string, name: string, type_line: string, oracle_text: string, extra = {}): any => ({
  id, ownerSeatId: 1, name, type_line, oracle_text, rotation: 0, tokens: [], ...extra,
})
const seat = (): any => ({ id: 1, resumeToken: 'seat-1', lifeTotal: 30,
  manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  mainDeck: [], handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [] })
const state = (): any => ({ turnNumber: 1, activeSeatId: 1, rulesEnabled: true,
  step: 'precombatMain', prioritySeatId: 1, passedPrioritySeatIds: [], stack: [],
  continuousEffects: [], replacementEffects: [] })

describe('Food and life artifact slice 1', () => {
  it('maps Bagel and Schmear, Balm of Restoration, and Sharepot activated modes', () => {
    const bagel = card('bagel', 'Bagel and Schmear', 'Artifact — Food',
      'Share — {W}, {T}, Sacrifice this artifact: Put a +1/+1 counter on up to one target creature. Draw a card. Activate only as a sorcery.\nNosh — {2}, {T}, Sacrifice this artifact: You gain 3 life and draw a card.')
    const balm = card('balm', 'Balm of Restoration', 'Artifact',
      '{1}, {T}, Sacrifice this artifact: Choose one —\n• You gain 2 life.\n• Prevent the next 2 damage that would be dealt to any target this turn.')
    const sharepot = card('sharepot', "Bumbleflower's Sharepot", 'Artifact',
      'When this artifact enters, create a Food token.\n{5}, {T}, Sacrifice this artifact: Destroy target nonland permanent. Activate only as a sorcery.')
    expect(getCardActivatedAbilityDefinition(bagel)?.activatedAbilities).toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(balm)?.activatedAbilities?.[0]?.instructions[0]?.program?.[0]?.from?.values)
      .toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(sharepot)?.activatedAbilities?.[0])
      .toMatchObject({ sorcerySpeed: true, sacrificeSource: true, targetKind: 'nonlandPermanent' })
  })

  it('resolves Druidic Satchel top-card outcomes for creature, land, and other cards', () => {
    for (const [id, typeLine, expected] of [
      ['creature', 'Creature — Elf', 'Saproling'],
      ['land', 'Basic Land — Forest', 'Forest'],
      ['other', 'Sorcery', 'life'],
    ]) {
      const s = seat(), game = state()
      const satchel = card(`satchel-${id}`, 'Druidic Satchel', 'Artifact',
        '{2}, {T}: Reveal the top card of your library. If it\'s a creature card, create a 1/1 green Saproling creature token. If it\'s a land card, put that card onto the battlefield under your control. If it\'s a noncreature, nonland card, you gain 2 life.')
      s.battlefieldCards.push(satchel)
      s.manaCounters.colorless = 2
      s.mainDeck.push(card(id, id === 'land' ? 'Forest' : id, typeLine, ''))
      expect(activateLandAbility([s], game, 1, satchel.id, 0).ok).toBe(true)
      expect(resolveTopOfStack([s], game).ok).toBe(true)
      if (expected === 'Saproling') expect(s.battlefieldCards.some((item: any) => /Saproling/.test(item.type_line))).toBe(true)
      else if (expected === 'Forest') expect(s.battlefieldCards.some((item: any) => item.name === 'Forest')).toBe(true)
      else expect(s.lifeTotal).toBe(32)
    }
  })

  it('resolves Food and life entry triggers and Golden Urn charge counters', () => {
    const s = seat(), game = state()
    const entry = card('pizza', 'Bumbleflower\'s Sharepot', 'Artifact',
      'When this artifact enters, create a Food token.\n{5}, {T}, Sacrifice this artifact: Destroy target nonland permanent.')
    entry.tokens = [{ name: 'Food', type_line: 'Token Artifact — Food', colors: [],
      keywords: [], oracle_text: '{2}, {T}, Sacrifice this token: You gain 3 life.',
      scryfall_uri: 'local:Food token' }]
    const urn = card('urn', 'Golden Urn', 'Artifact',
      'At the beginning of your upkeep, you may put a charge counter on this artifact.\n{T}, Sacrifice this artifact: You gain life equal to the number of charge counters on this artifact.',
      { chargeCounters: 3 })
    s.battlefieldCards.push(entry, urn)
    const defs = flatBattlefieldTriggers([s])
    const queued = queueTriggeredAbilities([s], game, [{ type: 'permanent-entered', cardId: entry.id, seatId: 1 }], defs)
    expect(queued).toBeGreaterThan(0)
    const resolved = resolveTopOfStack([s], game, defs)
    expect(resolved, JSON.stringify(resolved)).toMatchObject({ ok: true })
    expect(s.battlefieldCards.some((item: any) => item.name === 'Food' && item.isToken)).toBe(true)
    expect(getCardActivatedAbilityDefinition(urn)?.activatedAbilities?.[0]?.instructions?.[0])
      .toEqual({ type: 'effectProgram', program: [
        { do: 'require', condition: { playerExists: 'you' }, error: 'The artifact controller can no longer gain life.' },
        { op: 'gainLife', players: 'you', amount: { counters: 'charge', of: { lookup: 'battlefieldOrSnapshot' } } }] })
  })

  it('creates a Blood token from Glass-Cast Heart attacks and models its activations', () => {
    const controller = seat(), game = state()
    const heart = card('heart', 'Glass-Cast Heart', 'Artifact',
      'Whenever one or more Vampires you control attack, create a Blood token.\n{B}, {T}, Pay 1 life: Create a 1/1 white and black Vampire creature token with lifelink.\n{B}{B}, {T}, Sacrifice this artifact and thirteen Blood tokens: Each opponent loses 13 life and you gain 13 life.')
    const vampire = card('vampire', 'Vampire', 'Creature — Vampire', '')
    controller.battlefieldCards.push(heart, vampire)
    const attackEvent = { type: 'creature-attacks', cardId: vampire.id, seatId: 1, defenderSeatId: 2 }
    const definitions = flatBattlefieldTriggers([controller], [attackEvent], game)
    expect(definitions.some((ability: any) => ability.sourceCardId === heart.id
      && ability.instructions?.some((instruction: any) => instruction.program?.[0]?.op === 'createTokens'))).toBe(true)
    expect(queueTriggeredAbilities([controller], game, [attackEvent], definitions)).toBe(1)
    expect(resolveTopOfStack([controller], game, definitions).ok).toBe(true)
    expect(controller.battlefieldCards.filter((permanent: any) => permanent.isToken
      && permanent.name === 'Blood')).toHaveLength(1)
    const abilities = getCardActivatedAbilityDefinition(heart)?.activatedAbilities ?? []
    expect(abilities).toHaveLength(2)
    expect(abilities[0]).toMatchObject({ lifeCost: 1 })
    expect(abilities[1]?.additionalPermanentCost).toMatchObject({ filter: 'artifactToken', subtype: 'Blood', count: 13 })
  })

  it('keeps sacrifice activations distinct on Sunbeam Spellbomb, Scroll, Fountain, and Monolith', () => {
    const sunbeam = card('sunbeam', 'Sunbeam Spellbomb', 'Artifact',
      '{W}, Sacrifice this artifact: You gain 5 life.\n{1}, Sacrifice this artifact: Draw a card.')
    const scroll = card('scroll', 'Scroll of Avacyn', 'Artifact',
      '{1}, Sacrifice this artifact: Draw a card. If you control an Angel, you gain 5 life.')
    const fountain = card('fountain', 'Fountain of Renewal', 'Artifact',
      'At the beginning of your upkeep, you gain 1 life.\n{3}, Sacrifice this artifact: Draw a card.')
    const monolith = card('monolith', 'Sinister Monolith', 'Artifact',
      'At the beginning of combat on your turn, each opponent loses 1 life and you gain 1 life.\n{T}, Pay 2 life, Sacrifice this artifact: Draw two cards. Activate only as a sorcery.')
    expect(getCardActivatedAbilityDefinition(sunbeam)?.activatedAbilities).toHaveLength(2)
    expect(getCardActivatedAbilityDefinition(scroll)?.activatedAbilities).toHaveLength(1)
    expect(getCardActivatedAbilityDefinition(fountain)?.activatedAbilities).toHaveLength(1)
    expect(getCardActivatedAbilityDefinition(monolith)?.activatedAbilities?.[0])
      .toMatchObject({ lifeCost: 2, sorcerySpeed: true, sacrificeSource: true })
  })

  it('compiles the targeted entry effects on Anchovy, Guac, and Spicy Oatmeal Pizza', () => {
    for (const [name, text, targetKind, firstOp] of [
      ['Anchovy & Banana Pizza', 'When this artifact enters, destroy target creature.', 'creature', 'destroy'],
      ['Guac & Marshmallow Pizza', 'When this artifact enters, target creature gets +2/+2 until end of turn. Untap it.', 'creature', 'modify'],
      ['Spicy Oatmeal Pizza', 'When this artifact enters, it deals 4 damage to any target and 3 damage to you.', 'damageTarget', 'dealDamage'],
    ]) {
      const s = seat()
      const source = card(name, name, 'Artifact', text)
      s.battlefieldCards.push(source)
      const trigger = flatBattlefieldTriggers([s]).find((ability: any) =>
        ability.sourceCardId === source.id && ability.eventType === 'permanent-entered'
        && ability.targetKind === targetKind
        && programHasOp(ability.instructions?.[0], firstOp))
      expect(trigger).toBeDefined()
    }
  })

  it('activates Gate to the Afterlife only with six creature cards and finds the Gift from hand', () => {
    const s = seat(), game = state()
    s.manaCounters.colorless = 2
    const gate = card('gate', 'Gate to the Afterlife', 'Artifact',
      'Whenever a nontoken creature you control dies, you gain 1 life. Then you may draw a card. If you do, discard a card.\n{2}, {T}, Sacrifice this artifact: Search your graveyard, hand, and/or library for a card named God-Pharaoh\'s Gift and put it onto the battlefield. If you search your library this way, shuffle. Activate only if there are six or more creature cards in your graveyard.')
    const creatures = Array.from({ length: 6 }, (_, index) => card(`dead-${index}`, `Dead ${index}`,
      'Creature — Zombie', '', { ownerSeatId: 1 }))
    const gift = card('gift', "God-Pharaoh's Gift", 'Artifact', '')
    s.battlefieldCards.push(gate)
    s.graveyardCards.push(...creatures)
    s.handCards.push(gift)
    const ability = getCardActivatedAbilityDefinition(gate)?.activatedAbilities?.[0]
    expect(ability?.activationCondition).toMatchObject({ type: 'creatureCardsInGraveyardAtLeast', minimum: 6 })
    expect(activateLandAbility([s], game, 1, gate.id, 0).ok).toBe(true)
    // The only God-Pharaoh's Gift is chosen without a prompt.
    expect(resolveTopOfStack([s], game).ok).toBe(true)
    expect(game.pendingKeywordChoice ?? null).toBeNull()
    expect(s.battlefieldCards).toContain(gift)
  })
})
