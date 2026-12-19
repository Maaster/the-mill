// Consolidated test suite (5 original files).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpell, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { defaultRandomInt, resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, castSpell, deriveCardCharacteristics, performStateBasedActions, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { shouldRevealFaceDownCreatureIdentityToSeat } from '../server/table-view.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("d1a-zero-piece-face-down", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Weathered Bodyguards',
    'Bomat Courier',
    'Mindleecher',
    'Arbiter of the Ideal',
    'Colfenor\'s Plans',
    'Dermoplasm',
    'Roshan, Hidden Magister',
    'Extract Power',
    'Atris, Oracle of Half-Truths',
    'Grizzly Bears',
    'Ponyback Brigade',
    'Lightning Bolt',
    'Forest',
    'Island',
    'Plains',
    'Swamp',
    'Sol Ring',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const life = (game: any, seatId = 1) => game.seats[seatId - 1].lifeTotal

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  const turnFaceUpWithMorph = (game: any, id: string, seatId = 1) => {
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(game.seats, game.state, seatId, id, 'morph', undefined, getBattlefieldTriggeredAbilities) as any
  }

  const castFromExile = (game: any, seatId: number, cardId: string) => {
    const card = game.seats.flatMap((s: any) => s.exileCards ?? []).find((c: any) => c.id === cardId)
    return castSpell(game.seats, game.state, seatId, cardId, getCardSpell(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }

  describe('Weathered Bodyguards', () => {
    it('casts face down via morph, turns face up for {3}{W}, redirects unblocked combat damage while untapped, not while tapped or noncombat', () => {
      const game = table()
      castFaceDown(game, 'Weathered Bodyguards', 'wb', 'morph')
      expect(game.find('wb').isMorphedFaceDown).toBe(true)
      const downStats = deriveCardCharacteristics(game.find('wb'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(downStats.power).toBe(2)
      expect(downStats.toughness).toBe(2)

      // Turning face up requires {3}{W}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect(turnFaceUpWithMorph(game, 'wb').ok).toBe(false)

      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const up = turnFaceUpWithMorph(game, 'wb')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('wb').isMorphedFaceDown).toBeUndefined()
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Unblocked combat damage to seat 1 is redirected to untapped Weathered Bodyguards
      game.put(2, 'Grizzly Bears', 'atk')
      game.state.activeSeatId = 2
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'atk', controllerSeatId: 2, defenderSeatId: 1, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(life(game, 1)).toBe(20)
      expect(game.find('wb').damageMarked).toBe(2)

      // Noncombat damage to seat 1 is NOT redirected
      game.state.activeSeatId = 2
      game.state.step = 'precombatMain'
      game.mana()
      const boltRes: any = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 })
      expect(boltRes.ok, boltRes.error).toBe(true)
      game.drain()
      expect(life(game, 1)).toBe(17)
      expect(game.find('wb').damageMarked).toBe(2)

      // When tapped, combat damage is NOT redirected
      game.find('wb').rotation = 90
      game.find('wb').damageMarked = 0
      game.state.activeSeatId = 2
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'atk', controllerSeatId: 2, defenderSeatId: 1, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(life(game, 1)).toBe(15)
      expect(game.find('wb').damageMarked).toBe(0)
    })
  })

  describe('Bomat Courier', () => {
    it('exiles top library card face down on attack, and {R}, discard hand, sacrifice returns all exiled cards to hand', () => {
      const game = table()
      game.put(1, 'Bomat Courier', 'bomat')
      game.put(1, 'Forest', 'lib1', 'mainDeck')
      game.put(1, 'Island', 'lib2', 'mainDeck')
      game.put(1, 'Plains', 'inhand', 'handCards')

      game.attack('bomat')
      game.drain()
      expect(game.zone(1, 'exileCards')).toContain('lib2')
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'lib2').faceDown).toBe(true)

      // Next turn, attack a second time
      game.endTurn()
      game.endTurn()
      game.state.attackersFinalized = false
      game.find('bomat').rotation = 0
      game.attack('bomat')
      game.drain()
      expect(game.zone(1, 'exileCards')).toEqual(expect.arrayContaining(['lib1', 'lib2']))

      // Activate {R}, Discard your hand, Sacrifice Bomat Courier
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      game.state.step = 'postcombatMain'
      const act = game.activate('bomat')
      expect(act.ok, act.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['bomat', 'inhand']))
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['lib1', 'lib2']))
      expect(game.seats[0].handCards.find((c: any) => c.id === 'lib1').faceDown).toBeUndefined()
    })
  })

  describe('Mindleecher', () => {
    it('exiles top card of each opponent library face down when it mutates and lets you play it', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'host')
      game.put(2, 'Forest', 'oppTop', 'mainDeck')
      game.mana()
      const cast: any = game.castRaw(1, 'Mindleecher', 'ml', { targetCardId: 'host' }, { mutate: true, mutateTop: true })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()

      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'oppTop')
      expect(exiled).toBeDefined()
      expect(exiled.isHideawayFaceDown).toBe(true)

      // Seat 1 can play the exiled opponent land
      const played: any = playBasicLand(game.seats, game.state, 1, 'oppTop', { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
      expect(game.find('oppTop')).toBeDefined()
    })
  })

  describe('Arbiter of the Ideal', () => {
    it('reveals top card on becoming untapped, may put artifact/creature/land onto battlefield with manifestation counter as enchantment; not instants', () => {
      const game = table()
      game.put(1, 'Arbiter of the Ideal', 'arbiter')
      game.find('arbiter').rotation = 90
      game.put(1, 'Sol Ring', 'ring', 'mainDeck')

      game.step('cleanup', 2)
      game.step('untap', 1)
      game.drain(['yes'])

      const ring = game.find('ring')
      expect(ring).toBeDefined()
      expect(getCounterAmount(ring, 'manifestation')).toBe(1)
      const stats = deriveCardCharacteristics(ring, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(stats.typeLine).toContain('Enchantment')
      expect(stats.typeLine).toContain('Artifact')

      // Non-artifact/creature/land stays on top
      game.find('arbiter').rotation = 90
      game.put(1, 'Lightning Bolt', 'boltTop', 'mainDeck')
      game.step('cleanup', 2)
      game.step('untap', 1)
      game.drain()
      expect(game.zone(1, 'mainDeck')).toContain('boltTop')
      expect(game.find('boltTop')).toBeUndefined()
    })
  })

  describe('Colfenor\'s Plans', () => {
    it('exiles top 7 face down, allows playing while controlled, skips draw step, and limits to 1 spell per turn', () => {
      const game = table()
      for (let i = 1; i <= 6; i += 1) game.put(1, 'Forest', `f${i}`, 'mainDeck')
      game.put(1, 'Grizzly Bears', 'bear7', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'handBear', 'handCards')

      game.enter('Colfenor\'s Plans', 'plans')
      game.drain()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      expect(game.seats[0].exileCards).toHaveLength(7)
      expect(game.seats[0].exileCards.every((c: any) => c.faceDown === true)).toBe(true)

      // Cast 1 spell from among the exiled cards
      game.mana()
      const c1 = castFromExile(game, 1, 'bear7')
      expect(c1.ok, c1.error).toBe(true)
      game.drain()
      expect(game.find('bear7')).toBeDefined()

      // Cannot cast a second spell this turn
      game.mana()
      const handBear = game.seats[0].handCards.find((c: any) => c.id === 'handBear')
      const c2: any = castSpell(game.seats, game.state, 1, 'handBear', getCardSpell(handBear), {}, getBattlefieldTriggeredAbilities)
      expect(c2.ok).toBe(false)

      // Skip draw step
      game.put(1, 'Island', 'drawCheck', 'mainDeck')
      game.step('upkeep', 1)
      expect(game.state.step).not.toBe('draw')
      expect(game.zone(1, 'mainDeck')).toContain('drawCheck')
    })
  })

  describe('Dermoplasm', () => {
    it('turns face up via morph and may put a creature card with morph from hand onto battlefield face up, returning Dermoplasm to hand', () => {
      const game = table()
      castFaceDown(game, 'Dermoplasm', 'dermo', 'morph')
      game.put(1, 'Ponyback Brigade', 'pony', 'handCards')
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')

      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
      const up = turnFaceUpWithMorph(game, 'dermo')
      expect(up.ok, up.error).toBe(true)
      game.resolve()
      // Only Ponyback Brigade (has Morph) should be offered, not Grizzly Bears
      expect(game.offered()).toContain('pony')
      expect(game.offered()).not.toContain('bear')
      game.drain([['pony']])

      expect(game.find('pony')).toBeDefined()
      expect(game.find('pony').isMorphedFaceDown).toBeUndefined()
      expect(game.zone(1, 'handCards')).toContain('dermo')

      // Declining keeps Dermoplasm on the battlefield
      const g2 = table()
      castFaceDown(g2, 'Dermoplasm', 'dermo2', 'morph')
      g2.put(1, 'Ponyback Brigade', 'pony2', 'handCards')
      g2.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 2 }
      expect(turnFaceUpWithMorph(g2, 'dermo2').ok).toBe(true)
      g2.drain([[]])
      expect(g2.find('dermo2')).toBeDefined()
      expect(g2.zone(1, 'handCards')).toContain('pony2')
    })
  })

  describe('Roshan, Hidden Magister', () => {
    it('makes other creatures and off-battlefield creature cards Assassins, gives face-down creatures menace, and draws 1 / loses 1 life on turn face up', () => {
      const game = table()
      game.put(1, 'Roshan, Hidden Magister', 'roshan')
      game.put(1, 'Grizzly Bears', 'bear')
      game.put(1, 'Grizzly Bears', 'handBear', 'handCards')
      game.put(1, 'Island', 'draw1', 'mainDeck')
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const bearStats = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(bearStats.typeLine).toContain('Assassin')
      const handBearCard = game.seats[0].handCards.find((c: any) => c.id === 'handBear')
      const handStats = deriveCardCharacteristics(handBearCard, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(handStats.typeLine).toContain('Assassin')

      const downStats = deriveCardCharacteristics(game.find('pony'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(downStats.keywords).toContain('Menace')

      // Turning face up triggers draw 1 and lose 1 life, and removes Menace
      game.mana()
      const up = turnFaceUpWithMorph(game, 'pony')
      expect(up.ok, up.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('draw1')
      expect(life(game, 1)).toBe(19)
      const upStats = deriveCardCharacteristics(game.find('pony'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(upStats.keywords).not.toContain('Menace')
    })
  })

  describe('Extract Power', () => {
    it('exiles top card of each player library face down and lets you play them without paying mana costs', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'myTop', 'mainDeck')
      game.put(2, 'Sol Ring', 'oppTop', 'mainDeck')
      game.run('Extract Power')

      const ex1 = game.seats[0].exileCards.find((c: any) => c.id === 'myTop')
      const ex2 = game.seats[0].exileCards.find((c: any) => c.id === 'oppTop')
      expect(ex1?.isHideawayFaceDown).toBe(true)
      expect(ex2?.isHideawayFaceDown).toBe(true)

      // Cast opponent's Sol Ring for free with 0 mana
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const c = castFromExile(game, 1, 'oppTop')
      expect(c.ok, c.error).toBe(true)
      game.drain()
      expect(game.find('oppTop')).toBeDefined()
    })
  })

  describe('Atris, Oracle of Half-Truths', () => {
    it('has target opponent split top 3 into face-up and face-down piles and you put one pile into hand and other into graveyard', () => {
      const game = table()
      game.put(1, 'Forest', 'c1', 'mainDeck')
      game.put(1, 'Island', 'c2', 'mainDeck')
      game.put(1, 'Plains', 'c3', 'mainDeck')

      game.run('Atris, Oracle of Half-Truths', {}, {}, ['2', ['c3'], 'face-down'])
      expect(game.find('Atris, Oracle of Half-Truths-spell')).toBeDefined()
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['c1', 'c2']))
      expect(game.zone(1, 'graveyardCards')).toEqual(['c3'])
    })
  })
})

describe("d1b-zero-piece-face-down", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Cloudform',
    'Lightform',
    'Rageform',
    'Whisperwood Elemental',
    'They Came from the Pipes',
    'Intet, the Dreamer',
    'Gonti, Night Minister',
    'Gonti, Canny Acquisitor',
    'Grizzly Bears',
    'Ponyback Brigade',
    'Sol Ring',
    'Forest',
    'Island',
    'Plains',
    'Swamp',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const manifested = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((c: any) => c.isManifestedFaceDown === true)
  const castFromExile = (game: any, seatId: number, cardId: string) => {
    const card = game.seats.flatMap((s: any) => s.exileCards ?? []).find((c: any) => c.id === cardId)
    return castSpell(game.seats, game.state, seatId, cardId, getCardSpell(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' }) as any
  }

  describe('Cloudform, Lightform, Rageform', () => {
    it.each([
      ['Cloudform', ['Flying', 'Hexproof']],
      ['Lightform', ['Flying', 'Lifelink']],
      ['Rageform', ['Double Strike']],
    ])('%s manifests top card, becomes Aura attached to it, grants keywords while face down and after turning face up', (name, expectedKeywords) => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'topBear', 'mainDeck')
      game.run(name)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const aura = game.find(`${name}-spell`)
      const bear = game.find('topBear')
      expect(aura).toBeDefined()
      expect(bear?.isManifestedFaceDown).toBe(true)
      expect(aura.attachedToCardId).toBe('topBear')

      const auraStats = deriveCardCharacteristics(aura, game.state.continuousEffects ?? [], game.seats, game.state)
      expect(auraStats.typeLine).toContain('Aura')

      const downStats = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      for (const kw of expectedKeywords) expect(downStats.keywords).toContain(kw)

      // Turn manifested creature face up for its mana cost {1}{G}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 1 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'topBear', 'disguise', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      expect(bear.isManifestedFaceDown).toBeUndefined()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const upStats = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
      for (const kw of expectedKeywords) expect(upStats.keywords).toContain(kw)

      // When enchanted creature dies, the Aura goes to graveyard via SBA
      game.kill('topBear')
      performStateBasedActions(game.seats, game.state)
      expect(game.zone(1, 'graveyardCards')).toContain(aura.id)
    })
  })

  describe('Whisperwood Elemental', () => {
    it('manifests top card on end step, and sacrifice grants dies-manifest trigger to face-up nontoken creatures only', () => {
      const game = table()
      game.put(1, 'Whisperwood Elemental', 'whisper')
      game.put(1, 'Grizzly Bears', 'faceUpBear')
      game.put(1, 'Forest', 'endTop', 'mainDeck')
      game.put(1, 'Island', 'diesTop', 'mainDeck')

      // End step manifests top card
      game.step('postcombatMain', 1)
      game.drain()
      expect(manifested(game).map((c: any) => c.id)).toEqual(['diesTop'])

      // Sacrifice Whisperwood Elemental: grants trigger to face-up nontoken creature (not the face-down manifested one)
      game.state.step = 'precombatMain'
      game.act('whisper')
      expect(game.zone(1, 'graveyardCards')).toContain('whisper')

      // Face-up creature dies -> manifests endTop
      game.kill('faceUpBear')
      game.drain()
      expect(manifested(game).map((c: any) => c.id)).toEqual(expect.arrayContaining(['diesTop', 'endTop']))

      // Face-down creature dies -> does NOT trigger (was face down when Whisperwood resolved)
      game.put(1, 'Plains', 'noManifest', 'mainDeck')
      game.kill('diesTop')
      game.drain()
      expect(game.zone(1, 'mainDeck')).toContain('noManifest')
    })
  })

  describe('They Came from the Pipes', () => {
    it('manifests dread twice on ETB and draws a card for each face-down creature entering under your control', () => {
      const game = table()
      game.put(1, 'Plains', 'draw2', 'mainDeck')
      game.put(1, 'Swamp', 'draw1', 'mainDeck')
      game.put(1, 'Forest', 'dread2b', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'dread2a', 'mainDeck')
      game.put(1, 'Island', 'dread1b', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'dread1a', 'mainDeck')

      game.enter('They Came from the Pipes', 'pipes')
      game.resolve()
      // Answer both manifest dread choices with battlefield triggers enabled (as the server does)
      const a1: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['dread1a'], cardIds: ['dread1a'] }, getBattlefieldTriggeredAbilities)
      expect(a1.ok, a1.error).toBe(true)
      const a2: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: ['dread2a'], cardIds: ['dread2a'] }, getBattlefieldTriggeredAbilities)
      expect(a2.ok, a2.error).toBe(true)
      game.drain()
      expect(manifested(game).map((c: any) => c.id)).toEqual(expect.arrayContaining(['dread1a', 'dread2a']))
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['dread1b', 'dread2b']))
      // Drew 2 cards (one for each face-down creature that entered)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['draw1', 'draw2']))
    })
  })

  describe('Intet, the Dreamer', () => {
    it('pays {2}{U} on combat damage to exile top card face down and play it free while Intet remains on battlefield', () => {
      const game = table()
      game.put(1, 'Intet, the Dreamer', 'intet')
      game.put(1, 'Sol Ring', 'topRing', 'mainDeck')
      game.mana()

      game.state.activeSeatId = 1
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'intet', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.drain(['pay'])

      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'topRing')
      expect(exiled?.faceDown).toBe(true)

      // Cast for free with 0 mana while Intet is on battlefield
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = castFromExile(game, 1, 'topRing')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('topRing')).toBeDefined()

      // If Intet leaves battlefield, exiled card can no longer be cast
      const g2 = table()
      g2.put(1, 'Intet, the Dreamer', 'intet2')
      g2.put(1, 'Sol Ring', 'topRing2', 'mainDeck')
      g2.mana()
      g2.state.activeSeatId = 1
      g2.state.step = 'combatDamage'
      g2.state.attackers = [{ cardId: 'intet2', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      g2.state.blockers = []
      resolveCombatDamage(g2.seats, g2.state, getBattlefieldTriggeredAbilities)
      g2.drain(['pay'])
      g2.kill('intet2')
      g2.state.step = 'postcombatMain'
      const castAfter = castFromExile(g2, 1, 'topRing2')
      expect(castAfter.ok).toBe(false)
    })
  })

  describe('Gonti, Night Minister', () => {
    it('exiles top of damaged opponent library face down playable with any type mana, and creates a Treasure when casting a spell you do not own', () => {
      const game = table()
      game.put(1, 'Gonti, Night Minister', 'gonti')
      game.put(2, 'Grizzly Bears', 'oppBear', 'mainDeck')
      game.state.activeSeatId = 1
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'gonti', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.drain()

      const exiled = game.seats[1].exileCards.find((c: any) => c.id === 'oppBear')
      expect(exiled?.isHideawayFaceDown).toBe(true)

      // Cast opponent's Grizzly Bears using only red mana (mana of any type) -> creates a Treasure token!
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 0 }
      const cast = castFromExile(game, 1, 'oppBear')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('oppBear')).toBeDefined()
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
  })

  describe('Gonti, Canny Acquisitor', () => {
    it('reduces cost of spells you cast but do not own by {1}, and exiles top card of damaged player library face down once per combat batch', () => {
      const game = table()
      game.put(1, 'Gonti, Canny Acquisitor', 'gonti')
      game.put(1, 'Grizzly Bears', 'ally')
      game.put(2, 'Forest', 'stayInLib', 'mainDeck')
      game.put(2, 'Grizzly Bears', 'oppBear', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      game.state.activeSeatId = 1
      game.state.step = 'combatDamage'
      game.state.attackers = [
        { cardId: 'gonti', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' },
        { cardId: 'ally', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' },
      ]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.drain()

      // Once per batch: only oppBear exiled, stayInLib stays in deck
      expect(game.zone(2, 'mainDeck')).toContain('stayInLib')
      expect(game.zone(2, 'mainDeck')).not.toContain('oppBear')
      const exiled = game.seats[0].exileCards.find((c: any) => c.id === 'oppBear')
      expect(exiled?.isHideawayFaceDown).toBe(true)

      // Cast Grizzly Bears ({1}{G}) for just {U} ({1} cost reduction + mana of any type!)
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
      const cast = castFromExile(game, 1, 'oppBear')
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('oppBear')).toBeDefined()

      // Can also play an exiled land
      const g2 = table()
      g2.put(1, 'Gonti, Canny Acquisitor', 'gonti2')
      g2.put(2, 'Forest', 'oppLand', 'mainDeck')
      g2.state.activeSeatId = 1
      g2.state.step = 'combatDamage'
      g2.state.attackers = [{ cardId: 'gonti2', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      g2.state.blockers = []
      resolveCombatDamage(g2.seats, g2.state, getBattlefieldTriggeredAbilities)
      g2.drain()
      g2.state.step = 'postcombatMain'
      const landRes: any = playBasicLand(g2.seats, g2.state, 1, 'oppLand', { sourceZone: 'landImpulse' })
      expect(landRes.ok, landRes.error).toBe(true)
    })
  })
})

describe("d1d-turn-face-down-and-returns", () => {
  const coin = { next: 0 }
  beforeAll(() => {
    setRandomIntForTests((...args: any[]) => (args.length === 1 && args[0] === 2 ? coin.next : (defaultRandomInt as any)(...args)))
  })


  let cards: Map<string, any>
  const NAMES = [
    'Skittish Valesk',
    'Ashcloud Phoenix',
    'Master of the Veil',
    'Weaver of Lies',
    'Shorecrasher Elemental',
    'Deathmist Raptor',
    'Yarus, Roar of the Old Gods',
    'Mischievous Quanar',
    'Ponyback Brigade',
    'Grizzly Bears',
    'Lightning Bolt',
    'Island',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const life = (game: any, seatId = 1) => game.seats[seatId - 1].lifeTotal

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  const turnFaceUp = (game: any, id: string, seatId = 1) => {
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(game.seats, game.state, seatId, id, 'morph', undefined, getBattlefieldTriggeredAbilities) as any
  }

  describe('Skittish Valesk', () => {
    it('turns face down on losing upkeep coin flip, then turns back face up for morph {5}{R}', () => {
      const game = table()
      game.put(1, 'Skittish Valesk', 'valesk')

      coin.next = 0 // loses flip
      game.step('untap', 1)
      game.drain()
      expect(game.find('valesk').isFlipped).toBe(true)
      expect(game.find('valesk').isMorphedFaceDown).toBe(true)
      const downStats = deriveCardCharacteristics(game.find('valesk'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(downStats.power).toBe(2)
      expect(downStats.toughness).toBe(2)

      // Turn face up for {5}{R}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 5 }
      const up = turnFaceUp(game, 'valesk')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('valesk').isMorphedFaceDown).toBeUndefined()
    })
  })

  describe('Ashcloud Phoenix', () => {
    it('returns face down when it dies, and deals 2 damage to each player when turned face up via morph {4}{R}{R}', () => {
      const game = table()
      game.put(1, 'Ashcloud Phoenix', 'phoenix')
      game.kill('phoenix')
      game.drain()

      const phx = game.find('phoenix')
      expect(phx).toBeDefined()
      expect(phx.isFlipped).toBe(true)
      expect(phx.isMorphedFaceDown).toBe(true)

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 2, green: 0, colorless: 4 }
      const up = turnFaceUp(game, 'phoenix')
      expect(up.ok, up.error).toBe(true)
      game.drain()
      expect(life(game, 1)).toBe(18)
      expect(life(game, 2)).toBe(18)
    })
  })

  describe('Master of the Veil', () => {
    it('turns face up via morph {2}{U} and may turn target creature with morph face down (not non-morph)', () => {
      const game = table()
      castFaceDown(game, 'Master of the Veil', 'master', 'morph')
      game.put(1, 'Ponyback Brigade', 'pony')
      game.put(1, 'Grizzly Bears', 'bear')

      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
      const up = turnFaceUp(game, 'master')
      expect(up.ok, up.error).toBe(true)
      // Target creature with morph (pony, master — NOT bear)
      expect(game.offered()).toContain('pony')
      expect(game.offered()).not.toContain('bear')
      game.drain(['pony', 'yes'])

      expect(game.find('pony').isFlipped).toBe(true)
      expect(game.find('pony').isMorphedFaceDown).toBe(true)
    })
  })

  describe('Weaver of Lies', () => {
    it('turns face up via morph {4}{U} and turns any number of other target creatures with morph face down', () => {
      const game = table()
      castFaceDown(game, 'Weaver of Lies', 'weaver', 'morph')
      game.put(1, 'Ponyback Brigade', 'pony1')
      game.put(2, 'Ashcloud Phoenix', 'phx2')
      game.put(1, 'Grizzly Bears', 'bear')

      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 4 }
      const up = turnFaceUp(game, 'weaver')
      expect(up.ok, up.error).toBe(true)
      expect(game.offered()).toEqual(expect.arrayContaining(['pony1', 'phx2']))
      expect(game.offered()).not.toContain('weaver')
      expect(game.offered()).not.toContain('bear')
      game.drain([['pony1', 'phx2']])

      expect(game.find('pony1').isMorphedFaceDown).toBe(true)
      expect(game.find('phx2').isMorphedFaceDown).toBe(true)
      expect(game.find('weaver').isMorphedFaceDown).toBeUndefined()
    })
  })

  describe('Shorecrasher Elemental', () => {
    it('blinks face down with {U}, pumps +1/-1 or -1/+1 with {1}, and turns face up with Megamorph {4}{U} gaining a +1/+1 counter', () => {
      const game = table()
      game.put(1, 'Shorecrasher Elemental', 'shore')

      // Pump +1/-1
      game.act('shore', { index: 1 }, ['0'])
      const pumped = deriveCardCharacteristics(game.find('shore'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(pumped.power).toBe(4)
      expect(pumped.toughness).toBe(2)

      // Blink face down with {U}
      game.act('shore', { index: 0 })
      expect(game.find('shore').isFlipped).toBe(true)
      expect(game.find('shore').isMorphedFaceDown).toBe(true)
      expect(game.find('shore').isMegamorphFaceDown).toBe(true)

      // Turn face up via Megamorph {4}{U} -> gets +1/+1 counter
      game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 4 }
      const up = turnFaceUp(game, 'shore')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('shore').isMorphedFaceDown).toBeUndefined()
      expect(game.find('shore').plusOneCounters).toBe(1)
    })
  })

  describe('Deathmist Raptor', () => {
    it('returns from graveyard face down when another permanent you control turns face up, and turns face up via Megamorph {4}{G}', () => {
      const game = table()
      game.put(1, 'Deathmist Raptor', 'raptor', 'graveyardCards')
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph')

      game.mana()
      const up = turnFaceUp(game, 'pony')
      expect(up.ok, up.error).toBe(true)
      // Choose mode 1: "Face down"
      game.drain(['1'])

      const raptor = game.find('raptor')
      expect(raptor).toBeDefined()
      expect(raptor.isMorphedFaceDown).toBe(true)
      expect(raptor.isMegamorphFaceDown).toBe(true)

      // Turn Deathmist Raptor face up via Megamorph {4}{G} -> gets +1/+1 counter
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 4 }
      const upRaptor = turnFaceUp(game, 'raptor')
      expect(upRaptor.ok, upRaptor.error).toBe(true)
      expect(raptor.plusOneCounters).toBe(1)
    })
  })

  describe('Yarus, Roar of the Old Gods', () => {
    it('gives other creatures haste, draws when face-down creature deals combat damage, and returns dying face-down permanent face up', () => {
      const game = table()
      game.put(1, 'Yarus, Roar of the Old Gods', 'yarus')
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph')
      game.put(1, 'Island', 'draw1', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const downStats = deriveCardCharacteristics(game.find('pony'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(downStats.keywords).toContain('Haste')

      // Face-down creature deals combat damage -> draw a card
      game.state.activeSeatId = 1
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'pony', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('draw1')

      // Face-down creature dies -> returns face down then turns face up (triggering Ponyback Brigade's 3 Goblins!)
      game.kill('pony')
      game.drain()
      expect(game.find('pony')).toBeDefined()
      expect(game.find('pony').isMorphedFaceDown).toBeUndefined()
      expect(game.tokens(1, 'Goblin')).toHaveLength(3)
    })
  })

  describe('Mischievous Quanar', () => {
    it('turns itself face down for {3}{U}{U} and copies target instant/sorcery when turned face up for {1}{U}{U}', () => {
      const game = table()
      game.put(1, 'Mischievous Quanar', 'quanar')
      game.act('quanar')
      expect(game.find('quanar').isMorphedFaceDown).toBe(true)

      // Put Lightning Bolt on the stack targeting seat 2
      game.mana()
      const cast: any = game.castRaw(1, 'Lightning Bolt', 'bolt', { targetSeatId: 2 })
      expect(cast.ok, cast.error).toBe(true)

      // Turn Quanar face up (special action doesn't use stack, queues copy trigger on top of Bolt!)
      game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 1 }
      const up = turnFaceUp(game, 'quanar')
      expect(up.ok, up.error).toBe(true)
      game.drain()

      // Seat 2 took 3 from copy + 3 from original = 6 damage (20 -> 14)
      expect(life(game, 2)).toBe(14)
    })
  })
  afterAll(() => { resetRandomIntForTests() })
})

describe("d1e-morph-disguise-and-face-up-rules", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Unable to Scream',
    'Lumithread Field',
    'Goblin Maskmaker',
    'Kadena, Slinking Sorcerer',
    'True Identity',
    'Zombie Cutthroat',
    'Karlov Watchdog',
    'Oblivious Bookworm',
    'Ponyback Brigade',
    'Grizzly Bears',
    'Break Open',
    'Forest',
    'Island',
    'Plains',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const life = (game: any, seatId = 1) => game.seats[seatId - 1].lifeTotal

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  describe('Unable to Scream', () => {
    it('makes enchanted creature a 0/2 Toy artifact creature with no abilities and prevents face-down enchanted creature from turning face up', () => {
      const game = table()
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph', 2)
      game.run('Unable to Scream', { targetCardId: 'pony' })
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const stats = deriveCardCharacteristics(game.find('pony'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(stats.power).toBe(0)
      expect(stats.toughness).toBe(2)
      expect(stats.typeLine).toContain('Toy')
      expect(stats.typeLine).toContain('Artifact')
      expect(stats.cantTurnFaceUp).toBe(true)

      // Seat 2 cannot turn it face up via Morph
      game.mana()
      game.state.prioritySeatId = 2
      const turn: any = activateKeywordAbility(game.seats, game.state, 2, 'pony', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(turn.ok).toBe(false)

      // Effect (Break Open) also cannot turn it face up
      game.run('Break Open', { targetCardId: 'pony' })
      expect(game.find('pony').isMorphedFaceDown).toBe(true)
    })
  })

  describe('Lumithread Field', () => {
    it('casts noncreature enchantment face down via morph, turns face up for {1}{W}, and gives creatures +0/+1', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear')
      castFaceDown(game, 'Lumithread Field', 'lumi', 'morph')
      expect(game.find('lumi').isMorphedFaceDown).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // While face down, does not give +0/+1
      let bearStats = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(bearStats.toughness).toBe(2)

      // Turn face up for {1}{W}
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'lumi', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      bearStats = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(bearStats.power).toBe(2)
      expect(bearStats.toughness).toBe(3)
      const lumiStats = deriveCardCharacteristics(game.find('lumi'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(lumiStats.typeLine).toBe('Enchantment')
    })
  })

  describe('Goblin Maskmaker', () => {
    it('reduces face-down spell cost by {1} this turn when it attacks, not face-up spells', () => {
      const game = table()
      game.put(1, 'Goblin Maskmaker', 'mask')
      game.attack('mask')
      game.drain()

      // Cast Ponyback Brigade face down for {2} instead of {3}
      game.state.step = 'postcombatMain'
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      const cast: any = game.castRaw(1, 'Ponyback Brigade', 'pony', {}, { morph: true })
      expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.find('pony').isMorphedFaceDown).toBe(true)

      // Face-up Grizzly Bears ({1}{G}) does NOT get the reduction
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
      const faceUpFail: any = game.castRaw(1, 'Grizzly Bears', 'bear')
      expect(faceUpFail.ok).toBe(false)
    })
  })

  describe('Kadena, Slinking Sorcerer', () => {
    it('makes the first face-down creature spell each turn cost {3} less ({0}) and draws a card when a face-down creature enters', () => {
      const game = table()
      game.put(1, 'Kadena, Slinking Sorcerer', 'kadena')
      game.put(1, 'Island', 'draw2', 'mainDeck')
      game.put(1, 'Forest', 'draw1', 'mainDeck')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // First face-down spell costs {0}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const first: any = game.castRaw(1, 'Ponyback Brigade', 'p1', {}, { morph: true })
      expect(first.ok, first.error).toBe(true)
      game.drain()
      expect(game.find('p1').isMorphedFaceDown).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('draw1')

      // Second face-down spell same turn costs full {3} (fails with {2})
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
      expect((game.castRaw(1, 'Ponyback Brigade', 'p2', {}, { morph: true }) as any).ok).toBe(false)

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
      const second: any = game.castRaw(1, 'Ponyback Brigade', 'p2', {}, { morph: true })
      expect(second.ok, second.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('draw2')
    })
  })

  describe('True Identity', () => {
    it('casts noncreature enchantment face down via disguise, turns face up for {W} triggering scry 1 + draw 1 once per turn', () => {
      const game = table()
      game.put(1, 'Forest', 'lib2', 'mainDeck')
      game.put(1, 'Island', 'lib1', 'mainDeck')
      castFaceDown(game, 'True Identity', 'ti', 'disguise')
      expect(game.find('ti').isDisguisedFaceDown).toBe(true)
      const downStats = deriveCardCharacteristics(game.find('ti'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(downStats.keywords).toContain('Ward')

      // Turn True Identity face up for {W} -> triggers itself (scry 1, draw 1)
      game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'ti', 'disguise', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('lib1')

      // Second turn-face-up in the same turn does NOT trigger again (once per turn)
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph')
      game.mana()
      game.state.prioritySeatId = 1
      expect((activateKeywordAbility(game.seats, game.state, 1, 'pony', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      game.drain()
      expect(game.zone(1, 'handCards')).not.toContain('lib2')
    })
  })

  describe('Zombie Cutthroat', () => {
    it('casts face down via morph and turns face up by paying 5 life', () => {
      const game = table()
      castFaceDown(game, 'Zombie Cutthroat', 'zc', 'morph')
      expect(game.find('zc').isMorphedFaceDown).toBe(true)

      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'zc', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
      expect(game.find('zc').isMorphedFaceDown).toBeUndefined()
      expect(life(game, 1)).toBe(15)

      // Cannot pay 5 life if life total is 4
      const g2 = table()
      castFaceDown(g2, 'Zombie Cutthroat', 'zc2', 'morph')
      g2.seats[0].lifeTotal = 4
      g2.state.prioritySeatId = 1
      expect((activateKeywordAbility(g2.seats, g2.state, 1, 'zc2', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)
    })
  })

  describe('Karlov Watchdog', () => {
    it('prevents opponents from turning permanents face up during your turn (allowed on theirs) and pumps on attacking with 3+ creatures', () => {
      const game = table()
      game.put(1, 'Karlov Watchdog', 'dog')
      game.put(1, 'Grizzly Bears', 'b1')
      game.put(1, 'Grizzly Bears', 'b2')
      castFaceDown(game, 'Ponyback Brigade', 'oppPony', 'morph', 2)
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // During seat 1's turn, seat 2 cannot turn oppPony face up
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 2
      game.mana()
      expect((activateKeywordAbility(game.seats, game.state, 2, 'oppPony', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(false)

      // Attack with 3 creatures -> creatures you control get +1/+1 until EOT
      game.attack('dog', 'b1', 'b2')
      game.drain()
      expect(deriveCardCharacteristics(game.find('b1'), game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(3)

      // During seat 2's turn, seat 2 CAN turn oppPony face up
      game.state.activeSeatId = 2
      game.state.prioritySeatId = 2
      game.mana()
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const up: any = activateKeywordAbility(game.seats, game.state, 2, 'oppPony', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)
    })
  })

  describe('Oblivious Bookworm', () => {
    it('draws and discards on end step if no face-down entered or turned face up, and skips discard when one was turned face up', () => {
      const game = table()
      game.put(1, 'Oblivious Bookworm', 'worm')
      game.put(1, 'Forest', 'inHand', 'handCards')
      game.put(1, 'Island', 'draw1', 'mainDeck')

      // No face-down entered or turned face up -> must discard
      game.step('postcombatMain', 1)
      game.drain(['yes', 'inHand'])
      expect(game.zone(1, 'handCards')).toEqual(['draw1'])
      expect(game.zone(1, 'graveyardCards')).toContain('inHand')

      // Turn a creature face up on next turn -> no discard!
      const g2 = table()
      g2.put(1, 'Oblivious Bookworm', 'worm2')
      castFaceDown(g2, 'Ponyback Brigade', 'pony', 'morph')
      g2.endTurn(); g2.endTurn() // new turn so entering face-down was last turn
      g2.put(1, 'Forest', 'inHand2', 'handCards')
      g2.put(1, 'Island', 'draw2', 'mainDeck')
      g2.mana()
      g2.state.activeSeatId = 1
      g2.state.prioritySeatId = 1
      expect((activateKeywordAbility(g2.seats, g2.state, 1, 'pony', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      g2.drain()
      g2.step('postcombatMain', 1)
      g2.drain(['yes'])
      expect(g2.zone(1, 'handCards')).toEqual(expect.arrayContaining(['inHand2', 'draw2']))
      expect(g2.zone(1, 'graveyardCards')).toHaveLength(0)
    })
  })
})

describe("d1g-look-face-down-and-imprint", () => {
  let cards: Map<string, any>
  const NAMES = [
    'Keeper of the Lens',
    'Lumbering Laundry',
    'Clone Shell',
    'Summoner\'s Egg',
    'Spy Network',
    'Revealing Wind',
    'Aven Soulgazer',
    'Smoke Teller',
    'Kaust, Eyes of the Glade',
    'Kozilek, the Broken Reality',
    'Ponyback Brigade',
    'Grizzly Bears',
    'Sol Ring',
    'Forest',
    'Island',
    'Plains',
    'Swamp',
  ]

  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  const table = () => familyTable(cards)
  const life = (game: any, seatId = 1) => game.seats[seatId - 1].lifeTotal
  const manifested = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((c: any) => c.isManifestedFaceDown === true)

  const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.find(id)
  }

  describe('Keeper of the Lens', () => {
    it('lets you look at face-down creatures you do not control any time', () => {
      const game = table()
      castFaceDown(game, 'Ponyback Brigade', 'oppMorph', 'morph', 2)
      expect(shouldRevealFaceDownCreatureIdentityToSeat(game.seats[0], game.seats[1], game.find('oppMorph'), game.state)).toBe(false)

      game.put(1, 'Keeper of the Lens', 'keeper')
      expect(shouldRevealFaceDownCreatureIdentityToSeat(game.seats[0], game.seats[1], game.find('oppMorph'), game.state)).toBe(true)
    })
  })

  describe('Lumbering Laundry', () => {
    it('casts face down via disguise, turns face up for {5}, and activates {2} to look at opponents face-down creatures until EOT', () => {
      const game = table()
      castFaceDown(game, 'Lumbering Laundry', 'laundry', 'disguise', 1)
      castFaceDown(game, 'Ponyback Brigade', 'oppMorph', 'morph', 2)
      expect(game.find('laundry').isDisguisedFaceDown).toBe(true)

      // Turn face up for {5}
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 5 }
      game.state.prioritySeatId = 1
      const up: any = activateKeywordAbility(game.seats, game.state, 1, 'laundry', 'disguise', undefined, getBattlefieldTriggeredAbilities)
      expect(up.ok, up.error).toBe(true)

      expect(shouldRevealFaceDownCreatureIdentityToSeat(game.seats[0], game.seats[1], game.find('oppMorph'), game.state)).toBe(false)
      game.act('laundry')
      expect(shouldRevealFaceDownCreatureIdentityToSeat(game.seats[0], game.seats[1], game.find('oppMorph'), game.state)).toBe(true)

      // Expires at end of turn
      game.endTurn()
      expect(shouldRevealFaceDownCreatureIdentityToSeat(game.seats[0], game.seats[1], game.find('oppMorph'), game.state)).toBe(false)
    })
  })

  describe('Clone Shell', () => {
    it('exiles 1 of top 4 face down on ETB, turns it face up on death, and puts it onto battlefield if creature (leaves noncreature face up in exile)', () => {
      const game = table()
      game.seats[0].mainDeck = []
      game.put(1, 'Forest', 'c1', 'mainDeck')
      game.put(1, 'Island', 'c2', 'mainDeck')
      game.put(1, 'Plains', 'c3', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'c4', 'mainDeck')

      game.enter('Clone Shell', 'shell')
      game.drain([['c4'], ['c3', 'c2', 'c1']])
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'c4')?.faceDown).toBe(true)

      game.kill('shell')
      game.drain()
      expect(game.find('c4')).toBeDefined()

      // Noncreature stays in exile face up
      const g2 = table()
      g2.seats[0].mainDeck = []
      g2.put(1, 'Forest', 'l1', 'mainDeck')
      g2.put(1, 'Island', 'l2', 'mainDeck')
      g2.put(1, 'Plains', 'l3', 'mainDeck')
      g2.put(1, 'Sol Ring', 'l4', 'mainDeck')
      g2.enter('Clone Shell', 'shell2')
      g2.drain([['l4'], ['l3', 'l2', 'l1']])
      g2.kill('shell2')
      g2.drain()
      const stillExiled = g2.seats[0].exileCards.find((c: any) => c.id === 'l4')
      expect(stillExiled).toBeDefined()
      expect(stillExiled.faceDown).toBeUndefined()
    })
  })

  describe('Summoner\'s Egg', () => {
    it('exiles a hand card face down on ETB, turns it face up on death, and puts creature onto battlefield', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bear', 'handCards')
      game.enter('Summoner\'s Egg', 'egg')
      game.drain([['bear']])
      expect(game.seats[0].exileCards.find((c: any) => c.id === 'bear')?.faceDown).toBe(true)

      game.kill('egg')
      game.drain()
      expect(game.find('bear')).toBeDefined()
    })
  })

  describe('Spy Network', () => {
    it('shows target player hand, library top, and face-down creatures, then reorders top 4 of your library', () => {
      const game = table()
      game.put(2, 'Forest', 'oppHand', 'handCards')
      game.put(2, 'Island', 'oppLib', 'mainDeck')
      castFaceDown(game, 'Ponyback Brigade', 'oppMorph', 'morph', 2)

      game.cast('Spy Network', { targetSeatId: 2 })
      game.resolve()
      const look = game.choice()?.decision
      expect(look?.type).toBe('look')
      expect(look?.cards.map((c: any) => c.id)).toEqual(expect.arrayContaining(['oppHand', 'oppLib', 'oppMorph']))
      game.answer(1, { value: 'done' })
      game.drain()
    })
  })

  describe('Revealing Wind', () => {
    it('prevents all combat damage this turn and lets you look at attacking/blocking face-down creatures', () => {
      const game = table()
      castFaceDown(game, 'Ponyback Brigade', 'atkMorph', 'morph', 2)
      game.state.attackers = [{ cardId: 'atkMorph', controllerSeatId: 2, defenderSeatId: 1, defenderKind: 'player' }]
      game.state.step = 'declareBlockers'

      game.cast('Revealing Wind')
      game.resolve()
      game.answer(1, { value: 'yes' })
      const look = game.choice()?.decision
      expect(look?.type).toBe('look')
      expect(look?.cards.map((c: any) => c.id)).toEqual(['atkMorph'])
      game.answer(1, { value: 'done' })
      game.drain()

      // Combat damage is prevented
      game.state.step = 'combatDamage'
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      expect(life(game, 1)).toBe(20)
    })
  })

  describe('Aven Soulgazer and Smoke Teller', () => {
    it.each([
      ['Aven Soulgazer', 'gazer'],
      ['Smoke Teller', 'teller'],
    ])('%s activates to look at target face-down creature and rejects face-up creatures', (name, id) => {
      const game = table()
      game.put(1, name, id)
      game.put(2, 'Grizzly Bears', 'faceUp')
      castFaceDown(game, 'Ponyback Brigade', 'faceDown', 'morph', 2)

      expect(game.activate(id, { targetCardId: 'faceUp' }).ok).toBe(false)
      const act = game.activate(id, { targetCardId: 'faceDown' })
      expect(act.ok, act.error).toBe(true)
      game.resolve()
      const look = game.choice()?.decision
      expect(look?.type).toBe('look')
      expect(look?.cards.map((c: any) => c.id)).toEqual(['faceDown'])
      game.answer(1, { value: 'done' })
      game.drain()
    })
  })

  describe('Kaust, Eyes of the Glade', () => {
    it('turns target face-down attacking creature face up and draws when a creature turned face up this turn deals combat damage', () => {
      const game = table()
      game.put(1, 'Kaust, Eyes of the Glade', 'kaust')
      castFaceDown(game, 'Ponyback Brigade', 'pony', 'morph', 1)
      game.put(1, 'Island', 'draw1', 'mainDeck')

      // Rejects non-attacking face-down creature
      expect(game.activate('kaust', { targetCardId: 'pony' }).ok).toBe(false)

      // Declare pony attacking, then activate Kaust to turn it face up
      game.state.activeSeatId = 1
      game.state.step = 'declareBlockers'
      game.state.attackers = [{ cardId: 'pony', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.act('kaust', { targetCardId: 'pony' })
      expect(game.find('pony').isMorphedFaceDown).toBeUndefined()
      expect(game.tokens(1, 'Goblin')).toHaveLength(3)

      // Pony deals combat damage -> draws a card!
      game.state.step = 'combatDamage'
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.drain()
      expect(game.zone(1, 'handCards')).toContain('draw1')
    })
  })

  describe('Kozilek, the Broken Reality', () => {
    it('has up to two target players manifest 2 cards from hand on cast, draws for each, and buffs other colorless creatures +3/+2', () => {
      const game = table()
      game.put(1, 'Forest', 'h1', 'handCards')
      game.put(1, 'Island', 'h2', 'handCards')
      game.put(1, 'Sol Ring', 'h3', 'handCards')
      game.put(2, 'Plains', 'oh1', 'handCards')
      game.put(2, 'Swamp', 'oh2', 'handCards')
      game.put(2, 'Sol Ring', 'oh3', 'handCards')
      game.put(1, 'Grizzly Bears', 'd1', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd2', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd3', 'mainDeck')
      game.put(1, 'Grizzly Bears', 'd4', 'mainDeck')

      game.run('Kozilek, the Broken Reality', {}, {}, [['seat:1', 'seat:2'], ['h1', 'h2'], ['oh1', 'oh2']])
      expect(manifested(game, 1).map((c: any) => c.id).sort()).toEqual(['h1', 'h2'])
      expect(manifested(game, 2).map((c: any) => c.id).sort()).toEqual(['oh1', 'oh2'])
      // Kept h3 + drew 4 cards (2 for seat 1's manifested + 2 for seat 2's manifested) = 5 cards in hand
      expect(game.seats[0].handCards).toHaveLength(5)
      expect(game.zone(1, 'handCards')).toContain('h3')

      // Other colorless creatures (manifested 2/2s!) get +3/+2 -> 5/4
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const mStats = deriveCardCharacteristics(game.find('h1'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(mStats.power).toBe(5)
      expect(mStats.toughness).toBe(4)
    })
  })
})
