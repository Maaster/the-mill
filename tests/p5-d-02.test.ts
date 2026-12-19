// Consolidated test suite (5 original files).
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell, playBasicLand, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { block, finishBlocks } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("d1h-mana-x-and-piles", () => {
  const NAMES = [
    'Overgrown Zealot', 'Creeping Peeper', 'Tin Street Gossip', 'Qarsi Deceiver',
    'Warbreak Trumpeter', 'Bane of the Living', 'Fugitive Codebreaker', 'Exiled Doomsayer',
    'Ghastly Conscription', 'Become Anonymous', 'Hostile Negotiations', 'Klaw, Master of Sound',
    'Lumithread Field', 'Grizzly Bears', 'Ponyback Brigade', 'Shock', 'Divination', 'Forest', 'Island', 'Mountain', 'Swamp', 'Plains',
  ]

  let cards: Map<string, any>
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })

  function load() {
    const game = familyTable(cards)
    const seat = (id: number) => game.seats.find((s: any) => s.id === id)!
    const clearMana = (id: number) => {
      const s = seat(id)
      for (const k of Object.keys(s.manaCounters)) s.manaCounters[k] = 0
      s.restrictedManaCounters = {}
    }
    const addMana = (id: number, mana: Record<string, number>) => {
      const s = seat(id)
      for (const [k, v] of Object.entries(mana)) {
        if (k === 'generic') s.manaCounters.colorless += v
        else s.manaCounters[k] = (s.manaCounters[k] ?? 0) + v
      }
    }
    const copy = (name: string, id: string, ownerSeatId = 1) => ({
      ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0,
    })
    const activateRaw = (seatId: number, cardId: string, index = 0, color?: string) => {
      const res: any = activateLandAbility(
        game.seats, game.state, seatId, cardId, index,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, color,
      )
      if (res.ok) resolveAll()
      return res
    }
    const resolveAll = () => {
      for (let guard = 0; guard < 30 && game.state.stack.length > 0 && !game.state.pendingKeywordChoice; guard += 1) {
        game.resolve()
      }
    }
    return { ...game, seat, clearMana, addMana, copy, activateRaw, resolveAll }
  }

  function turnFaceUp(game: any, seatId: number, cardId: string, abilityName: 'morph' | 'disguise', xValue?: number) {
    return activateKeywordAbility(
      game.seats, game.state, seatId, cardId, abilityName,
      undefined, getBattlefieldTriggeredAbilities, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      xValue,
    )
  }

  describe('D1H: face-down restricted mana, morph X & cost modifiers, exile-pile manifest/cloak, Hostile Negotiations, Klaw', () => {
    it('Overgrown Zealot adds unrestricted mana of any color or two mana restricted to turning permanents face up', () => {
      const game = load()
      game.clearMana(1)
      const zealot = game.put(1, 'Overgrown Zealot', 'zealot')
      zealot.enteredTurnNumber = 0
      game.addMana(1, { generic: 3 })
      const castLum: any = game.castRaw(1, 'Lumithread Field', 'lum', {}, { morph: true })
      expect(castLum.ok, castLum.error).toBe(true)
      game.resolveAll()

      // Activate second ability ({T}: Add two mana of any one color for turn-face-up) choosing white.
      const addRes: any = game.activateRaw(1, 'zealot', 1, 'white')
      expect(addRes.ok, addRes.error).toBe(true)
      expect(game.seat(1).restrictedManaCounters?.['turn-face-up']?.white).toBe(2)

      // Negative: cannot spend turn-face-up mana to cast a regular creature spell.
      game.addMana(1, { green: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)

      // Positive: clear unrestricted {G} and spend the 2 restricted turn-face-up {W} to pay Lumithread Field's Morph {1}{W}.
      game.seat(1).manaCounters.green = 0
      const up: any = turnFaceUp(game, 1, 'lum', 'morph')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('lum')?.isFlipped).toBe(false)
      expect(game.seat(1).restrictedManaCounters?.['turn-face-up']?.white ?? 0).toBe(0)
    })

    it('Creeping Peeper adds {U} spendable for enchantment spells, unlocking doors, or turning permanents face up', () => {
      const game = load()
      game.clearMana(1)
      const peeper = game.put(1, 'Creeping Peeper', 'peeper')
      peeper.enteredTurnNumber = 0
      const add1: any = game.activateRaw(1, 'peeper', 0)
      expect(add1.ok, add1.error).toBe(true)

      // Negative: cannot spend on non-enchantment creature spell.
      game.addMana(1, { green: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)

      // Positive 1: can spend on enchantment spell (Lumithread Field costs {1}{W}).
      game.clearMana(1)
      peeper.rotation = 0
      expect(game.activateRaw(1, 'peeper', 0).ok).toBe(true)
      game.addMana(1, { white: 1 })
      const castEnch: any = game.castRaw(1, 'Lumithread Field', 'lum-ench')
      expect(castEnch.ok, castEnch.error).toBe(true)
      game.resolveAll()
      expect(game.find('lum-ench')).toBeTruthy()

      // Positive 2: can spend to turn a face-down permanent face up.
      game.clearMana(1)
      peeper.rotation = 0
      game.addMana(1, { generic: 3 })
      expect(game.castRaw(1, 'Lumithread Field', 'lum2', {}, { morph: true }).ok).toBe(true)
      game.resolveAll()
      expect(game.activateRaw(1, 'peeper', 0).ok).toBe(true)
      game.addMana(1, { white: 1 })
      const up: any = turnFaceUp(game, 1, 'lum2', 'morph')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('lum2')?.isFlipped).toBe(false)
    })

    it('Tin Street Gossip adds {R}{G} spendable to cast face-down spells or turn creatures face up', () => {
      const game = load()
      game.clearMana(1)
      const gossip = game.put(1, 'Tin Street Gossip', 'gossip')
      gossip.enteredTurnNumber = 0
      const add1: any = game.activateRaw(1, 'gossip', 0)
      expect(add1.ok, add1.error).toBe(true)

      // Negative: cannot spend on face-up Grizzly Bears.
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)

      // Positive 1: can spend {R}{G} + {1} to cast Warbreak Trumpeter face down.
      game.addMana(1, { generic: 1 })
      const castMorph: any = game.castRaw(1, 'Warbreak Trumpeter', 'trump', {}, { morph: true })
      expect(castMorph.ok, castMorph.error).toBe(true)
      game.resolveAll()
      expect(game.find('trump')?.isFlipped).toBe(true)

      // Positive 2: can spend {R}{G} to turn Warbreak Trumpeter face up (X=0 costs {R}).
      gossip.rotation = 0
      expect(game.activateRaw(1, 'gossip', 0).ok).toBe(true)
      const up: any = turnFaceUp(game, 1, 'trump', 'morph', 0)
      expect(up.ok, up.error).toBe(true)
      expect(game.find('trump')?.isFlipped).toBe(false)
    })

    it('Qarsi Deceiver adds {C} spendable for face-down creature spells, turning manifested creatures face up, or morph costs', () => {
      const game = load()
      game.clearMana(1)
      const dec = game.put(1, 'Qarsi Deceiver', 'dec')
      dec.enteredTurnNumber = 0
      const add1: any = game.activateRaw(1, 'dec', 0)
      expect(add1.ok, add1.error).toBe(true)

      // Negative: cannot spend on face-up creature spell.
      game.addMana(1, { green: 1 })
      expect(game.castRaw(1, 'Grizzly Bears', 'bears').ok).toBe(false)

      // Positive 1: can spend {C} + {2} to cast Bane of the Living face down.
      game.clearMana(1)
      dec.rotation = 0
      expect(game.activateRaw(1, 'dec', 0).ok).toBe(true)
      game.addMana(1, { generic: 2 })
      const castMorph: any = game.castRaw(1, 'Bane of the Living', 'bane', {}, { morph: true })
      expect(castMorph.ok, castMorph.error).toBe(true)
      game.resolveAll()

      // Positive 2: can spend {C} + {B}{B} to pay Morph {X}{B}{B} with X=1.
      dec.rotation = 0
      expect(game.activateRaw(1, 'dec', 0).ok).toBe(true)
      game.addMana(1, { black: 2 })
      const up: any = turnFaceUp(game, 1, 'bane', 'morph', 1)
      expect(up.ok, up.error).toBe(true)
      expect(game.find('bane')?.isFlipped).toBe(false)
    })

    it('Warbreak Trumpeter turns face up for Morph {X}{X}{R} and creates X 1/1 red Goblin tokens', () => {
      const game = load()
      game.clearMana(1)
      game.addMana(1, { generic: 3 })
      const castMorph: any = game.castRaw(1, 'Warbreak Trumpeter', 'trump', {}, { morph: true })
      expect(castMorph.ok, castMorph.error).toBe(true)
      game.resolveAll()

      // Negative: X=2 requires {4}{R}; {3}{R} is not enough.
      game.addMana(1, { generic: 3, red: 1 })
      expect(turnFaceUp(game, 1, 'trump', 'morph', 2).ok).toBe(false)

      // Positive: {4}{R} turns face up with X=2 and creates 2 Goblin tokens.
      game.addMana(1, { generic: 1 })
      const up: any = turnFaceUp(game, 1, 'trump', 'morph', 2)
      expect(up.ok, up.error).toBe(true)
      game.resolveAll()
      const goblins = game.seat(1).battlefieldCards.filter((c: any) => c.isToken && c.name === 'Goblin')
      expect(goblins).toHaveLength(2)
    })

    it('Bane of the Living turns face up for Morph {X}{B}{B} and gives all creatures -X/-X until end of turn', () => {
      const game = load()
      game.clearMana(1)
      game.put(2, 'Grizzly Bears', 'opp-bears')
      game.addMana(1, { generic: 3 })
      const castMorph: any = game.castRaw(1, 'Bane of the Living', 'bane', {}, { morph: true })
      expect(castMorph.ok, castMorph.error).toBe(true)
      game.resolveAll()

      // Negative: X=2 requires {2}{B}{B}; {1}{B}{B} fails.
      game.addMana(1, { generic: 1, black: 2 })
      expect(turnFaceUp(game, 1, 'bane', 'morph', 2).ok).toBe(false)

      // Positive: {2}{B}{B} turns face up with X=2 -> all creatures get -2/-2 (Bane is 2/1, opp Bears is 0/0).
      game.addMana(1, { generic: 1 })
      const up: any = turnFaceUp(game, 1, 'bane', 'morph', 2)
      expect(up.ok, up.error).toBe(true)
      game.resolveAll()
      const baneChars = deriveCardCharacteristics(game.find('bane'), game.state.continuousEffects ?? [], game.seats, game.state)
      const oppBears = game.find('opp-bears')
      expect(baneChars.power).toBe(2)
      expect(baneChars.toughness).toBe(1)
      if (oppBears) {
        const oppChars = deriveCardCharacteristics(oppBears, game.state.continuousEffects ?? [], game.seats, game.state)
        expect(oppChars.toughness).toBe(0)
      }
    })

    it('Fugitive Codebreaker reduces its Disguise cost by {1} per instant/sorcery in graveyard and discards hand to draw 3', () => {
      const game = load()
      game.clearMana(1)
      game.seat(1).handCards.push(game.copy('Forest', 'h1', 1))
      game.addMana(1, { generic: 3 })
      const castDisguise: any = game.castRaw(1, 'Fugitive Codebreaker', 'code', {}, { disguise: true })
      expect(castDisguise.ok, castDisguise.error).toBe(true)
      game.resolveAll()

      // Negative: with 0 instants/sorceries in graveyard, {2}{R} is not enough for Disguise {5}{R}.
      game.addMana(1, { generic: 2, red: 1 })
      expect(turnFaceUp(game, 1, 'code', 'disguise').ok).toBe(false)

      // Positive: put 3 instants/sorceries in graveyard -> cost becomes {2}{R}, discards hand, draws 3.
      game.seat(1).graveyardCards.push(
        game.copy('Shock', 'gy1', 1), game.copy('Divination', 'gy2', 1), game.copy('Shock', 'gy3', 1),
      )
      const up: any = turnFaceUp(game, 1, 'code', 'disguise')
      expect(up.ok, up.error).toBe(true)
      game.resolveAll()
      expect(game.seat(1).graveyardCards.some((c: any) => c.id === 'h1')).toBe(true)
      expect(game.seat(1).handCards).toHaveLength(3)
    })

    it('Exiled Doomsayer increases all morph costs by {2} without affecting the {3} face-down cast cost', () => {
      const game = load()
      game.clearMana(1)
      game.put(2, 'Exiled Doomsayer', 'doom')

      // Casting face down still costs exactly {3}.
      game.addMana(1, { generic: 3 })
      const castMorph: any = game.castRaw(1, 'Warbreak Trumpeter', 'trump', {}, { morph: true })
      expect(castMorph.ok, castMorph.error).toBe(true)
      game.resolveAll()

      // Morph X=0 normally costs {R}, now costs {2}{R}.
      game.addMana(1, { red: 1 })
      expect(turnFaceUp(game, 1, 'trump', 'morph', 0).ok).toBe(false)
      game.addMana(1, { generic: 2 })
      const up: any = turnFaceUp(game, 1, 'trump', 'morph', 0)
      expect(up.ok, up.error).toBe(true)
      expect(game.find('trump')?.isFlipped).toBe(false)
    })

    it('Ghastly Conscription exiles all creature cards from target graveyard face down and manifests them', () => {
      const game = load()
      game.clearMana(1)
      game.seat(2).graveyardCards.push(
        game.copy('Grizzly Bears', 'gy-b1', 2),
        game.copy('Ponyback Brigade', 'gy-b2', 2),
        game.copy('Shock', 'gy-noncreature', 2),
      )
      game.addMana(1, { generic: 5, black: 2 })
      expect(game.cast('Ghastly Conscription', { targetSeatId: 2 }).ok).toBe(true)
      game.resolveAll()

      // Noncreature stays in graveyard; both creatures are manifested under seat 1's control.
      expect(game.seat(2).graveyardCards.map((c: any) => c.id)).toEqual(['gy-noncreature'])
      const manifested = game.seat(1).battlefieldCards.filter((c: any) => c.isManifestedFaceDown === true)
      expect(manifested).toHaveLength(2)

      // Turn manifested Grizzly Bears face up for its mana cost {1}{G}.
      game.addMana(1, { generic: 1, green: 1 })
      const up: any = turnFaceUp(game, 1, 'gy-b1', 'disguise')
      expect(up.ok, up.error).toBe(true)
      expect(game.find('gy-b1')?.isFlipped).toBe(false)
    })

    it('Become Anonymous exiles target nontoken creature you own and top 2 cards of library, cloaking them tapped', () => {
      const game = load()
      game.clearMana(1)
      game.put(1, 'Grizzly Bears', 'my-bears')
      game.put(2, 'Grizzly Bears', 'opp-bears')
      game.seat(1).mainDeck.push(game.copy('Shock', 'top-noncreature', 1), game.copy('Ponyback Brigade', 'top-creature', 1))

      // Negative: cannot target a creature you don't own.
      game.addMana(1, { generic: 2, blue: 2 })
      expect(game.cast('Become Anonymous', { targetCardId: 'opp-bears' }).ok).toBe(false)

      // Positive: targets own nontoken creature, cloaks all 3 tapped with ward {2}.
      expect(game.cast('Become Anonymous', { targetCardId: 'my-bears' }).ok).toBe(true)
      game.resolveAll()
      const cloaked = game.seat(1).battlefieldCards.filter((c: any) => c.isCloakedFaceDown === true)
      expect(cloaked).toHaveLength(3)
      expect(cloaked.every((c: any) => c.rotation === 90)).toBe(true)
      const bearsChars = deriveCardCharacteristics(game.find('my-bears'), game.state.continuousEffects ?? [], game.seats, game.state)
      expect(bearsChars.keywords).toContain('Ward')

      // Creature card can be turned face up for its mana cost; instant card cannot.
      game.addMana(1, { generic: 1, green: 1, red: 1 })
      expect(turnFaceUp(game, 1, 'top-noncreature', 'disguise').ok).toBe(false)
      expect(turnFaceUp(game, 1, 'my-bears', 'disguise').ok).toBe(true)
      expect(game.find('my-bears')?.isFlipped).toBe(false)
    })

    it('Hostile Negotiations splits 6 exiled cards into two piles, turns chosen pile face up, opponent picks hand vs graveyard, and controller loses 3 life', () => {
      const game = load()
      game.clearMana(1)
      game.seat(1).mainDeck = [
        game.copy('Forest', 'l1', 1), game.copy('Island', 'l2', 1), game.copy('Mountain', 'l3', 1),
        game.copy('Swamp', 'l4', 1), game.copy('Plains', 'l5', 1), game.copy('Grizzly Bears', 'l6', 1),
      ]
      game.addMana(1, { generic: 3, black: 1 })
      expect(game.cast('Hostile Negotiations').ok).toBe(true)
      game.resolveAll()

      // Look at pile A, then pile B.
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'done' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'done' }, getBattlefieldTriggeredAbilities).ok).toBe(true)

      // Choose pile A to turn face up.
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'a' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      const faceUpExiled = game.seat(1).exileCards.filter((c: any) => c.faceDown !== true)
      const faceDownExiled = game.seat(1).exileCards.filter((c: any) => c.faceDown === true)
      expect(faceUpExiled).toHaveLength(3)
      expect(faceDownExiled).toHaveLength(3)

      // Opponent (seat 2) chooses pile B for hand (pile A to graveyard).
      if (game.state.pendingKeywordChoice?.chooserSeatId === 1) {
        expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      }
      expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
      expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'b' }, getBattlefieldTriggeredAbilities).ok).toBe(true)

      expect(game.seat(1).handCards).toHaveLength(3)
      expect(game.seat(1).graveyardCards.filter((c: any) => c.name !== 'Hostile Negotiations')).toHaveLength(3)
      expect(game.seat(1).lifeTotal).toBe(17)
    })

    it('Klaw, Master of Sound exiles top card of damaged player library face down to play with any type mana and gains indestructible when playing from exile', () => {
      const game = load()
      game.clearMana(1)
      const klaw = game.put(1, 'Klaw, Master of Sound', 'klaw')
      game.seat(2).mainDeck.push(game.copy('Forest', 'opp-forest', 2), game.copy('Grizzly Bears', 'opp-bears', 2))

      // Combat damage trigger -> look at top card (opp-bears), exile face down with play permission.
      game.state.activeSeatId = 1
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'klaw', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.resolveAll()
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'done' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      game.state.step = 'postcombatMain'
      const exiledBears = game.seat(1).exileCards.find((c: any) => c.id === 'opp-bears')
      expect(exiledBears?.isHideawayFaceDown).toBe(true)
      expect(exiledBears?.landImpulsePermission?.anyTypeMana).toBe(true)

      // Negative: casting from hand does NOT give Klaw indestructible.
      game.addMana(1, { red: 1 })
      expect(game.castRaw(1, 'Shock', 'hand-shock', { targetSeatId: 2 }).ok).toBe(true)
      game.resolveAll()
      expect(deriveCardCharacteristics(klaw, game.state.continuousEffects ?? [], game.seats, game.state).keywords).not.toContain('Indestructible')

      // Positive 1: cast exiled Grizzly Bears using {C}{C} (any type mana!) -> triggers Klaw for indestructible!
      game.addMana(1, { colorless: 2 })
      const castExiled: any = castSpell(
        game.seats, game.state, 1, 'opp-bears', getCardSpellDefinition(exiledBears), {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' },
      )
      expect(castExiled.ok, castExiled.error).toBe(true)
      game.resolveAll()
      expect(deriveCardCharacteristics(klaw, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Indestructible')

      // Positive 2: deal combat damage again to exile opp-forest face down, then play it from exile -> triggers Klaw too.
      game.state.continuousEffects = []
      game.state.step = 'combatDamage'
      game.state.attackers = [{ cardId: 'klaw', controllerSeatId: 1, defenderSeatId: 2, defenderKind: 'player' }]
      game.state.blockers = []
      resolveCombatDamage(game.seats, game.state, getBattlefieldTriggeredAbilities)
      game.resolveAll()
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'done' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
      game.state.step = 'postcombatMain'
      const played: any = playBasicLand(game.seats, game.state, 1, 'opp-forest', { sourceZone: 'landImpulse' })
      expect(played.ok, played.error).toBe(true)
      const landEvents = [{ type: 'land-played', cardId: 'opp-forest', seatId: 1, sourceZone: 'landImpulse' }]
      queueTriggeredAbilities(game.seats, game.state, landEvents, getBattlefieldTriggeredAbilities(game.seats, landEvents, game.state))
      game.resolveAll()
      expect(deriveCardCharacteristics(klaw, game.state.continuousEffects ?? [], game.seats, game.state).keywords).toContain('Indestructible')
    })
  })
})

describe("fd1a-face-up-triggers", () => {
  // FD1A: face-up triggers, "enters or is turned face up", face-down group triggers and hybrid disguise costs.
  let cards: Map<string, any>
  const NAMES = ['Granite Witness', 'Faerie Snoop', 'Perimeter Enforcer', 'Alley Assailant', 'Culvert Ambusher', 'Rakish Scoundrel', 'Gadget Technician',
    'Dog Walker', 'Ponyback Brigade', 'Sanguine Savior', 'Salt Road Ambushers', 'Offender at Large', 'Efreet Weaponmaster', 'Riftburst Hellion',
    'Shady Informant', 'Undercover Crocodelf', 'Trail of Mystery', 'Cryptid Inspector', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  type Kind = 'morph' | 'disguise'
  const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  // Cast face down for {3} (morph or disguise), resolved; the permanent.
  const faceDown = (game: any, name: string, id: string, kind: Kind, seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    const permanent = game.find(id)
    expect(permanent.isFlipped).toBe(true)
    return permanent
  }
  // Turn it face up by its keyword (the special action), with the given mana (all colors by default).
  const turnUp = (game: any, id: string, kind: Kind, seatId = 1, mana?: Record<string, number>) => {
    if (mana) game.seats[seatId - 1].manaCounters = { ...NO_MANA, ...mana }
    else game.mana()
    game.state.prioritySeatId = seatId
    return activateKeywordAbility(game.seats, game.state, seatId, id, kind, undefined, getBattlefieldTriggeredAbilities) as any
  }
  const turnUpOk = (game: any, id: string, kind: Kind, seatId = 1, mana?: Record<string, number>) => {
    const turned = turnUp(game, id, kind, seatId, mana)
    expect(turned.ok, turned.error).toBe(true)
    expect(game.find(id).isFlipped).toBe(false)
    return turned
  }
  const life = (game: any) => game.seats.map((seat: any) => seat.lifeTotal)

  describe('hybrid disguise costs', () => {
    it('turns Granite Witness face up for {W/U}{W/U} paid with white, blue or both, and refuses other colors', () => {
      for (const mana of [{ white: 2 }, { blue: 2 }, { white: 1, blue: 1 }] as Record<string, number>[]) {
        const game = table()
        faceDown(game, 'Granite Witness', 'witness', 'disguise')
        turnUpOk(game, 'witness', 'disguise', 1, mana)
        expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0), JSON.stringify(mana)).toBe(true)
      }
      const game = table()
      faceDown(game, 'Granite Witness', 'witness', 'disguise')
      expect(turnUp(game, 'witness', 'disguise', 1, { white: 1, red: 5 }).ok).toBe(false)
      expect(game.find('witness').isFlipped).toBe(true)
    })
    it('charges the full {4}{R/G}{R/G} for Riftburst Hellion (the catalog keeps only {4}), and {2}{B/R}{B/R} for Shady Informant', () => {
      const game = table()
      faceDown(game, 'Riftburst Hellion', 'hellion', 'disguise')
      expect(turnUp(game, 'hellion', 'disguise', 1, { colorless: 4, red: 1 }).ok).toBe(false)
      turnUpOk(game, 'hellion', 'disguise', 1, { colorless: 4, red: 1, green: 1 })
      expect(game.view(game.find('hellion')).keywords).toContain('Reach')
      const informant = table()
      faceDown(informant, 'Shady Informant', 'informant', 'disguise')
      expect(turnUp(informant, 'informant', 'disguise', 1, { colorless: 3, black: 1 }).ok).toBe(false)
      turnUpOk(informant, 'informant', 'disguise', 1, { colorless: 2, black: 1, red: 1 })
    })
  })

  describe('when this creature is turned face up', () => {
    it('Granite Witness may tap a target creature', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      faceDown(game, 'Granite Witness', 'witness', 'disguise')
      turnUpOk(game, 'witness', 'disguise')
      game.drain(['giant', ['0']])
      expect(game.find('giant').rotation).toBe(90)
      const neither = table()
      neither.put(2, 'Hill Giant', 'giant')
      faceDown(neither, 'Granite Witness', 'witness', 'disguise')
      turnUpOk(neither, 'witness', 'disguise')
      neither.drain(['giant', ['2']])
      expect(neither.find('giant').rotation).toBe(0)
    })
    it('Faerie Snoop puts one of the top two into your hand and the other into your graveyard; not while it stays face down', () => {
      const game = table()
      game.put(1, 'Forest', 'second', 'mainDeck'); game.put(1, 'Grizzly Bears', 'first', 'mainDeck')
      faceDown(game, 'Faerie Snoop', 'snoop', 'disguise')
      expect(game.state.stack).toHaveLength(0)
      expect(turnUp(game, 'snoop', 'disguise', 1, { colorless: 1, blue: 1 }).ok).toBe(false)
      turnUpOk(game, 'snoop', 'disguise', 1, { colorless: 1, blue: 1, black: 1 })
      game.drain([['first']])
      expect(game.zone(1, 'handCards')).toContain('first')
      expect(game.zone(1, 'graveyardCards')).toContain('second')
    })
    it('Alley Assailant drains 3 from target opponent; cast face down it does not enter tapped', () => {
      const game = table()
      const assailant = faceDown(game, 'Alley Assailant', 'assailant', 'disguise')
      expect(assailant.rotation).toBe(0)
      turnUpOk(game, 'assailant', 'disguise')
      game.drain()
      expect(life(game)).toEqual([23, 17])
      const printed = table()
      printed.enter('Alley Assailant', 'face-up')
      printed.mana()
      const cast: any = printed.castRaw(1, 'Alley Assailant', 'cast-up', {}, {})
      expect(cast.ok, cast.error).toBe(true)
      printed.drain()
      expect(printed.find('cast-up').rotation).toBe(90)
    })
    it('Dog Walker creates two tapped Dogs', () => {
      const game = table()
      faceDown(game, 'Dog Walker', 'walker', 'disguise')
      turnUpOk(game, 'walker', 'disguise', 1, { red: 1, white: 1 })
      game.drain()
      const dogs = game.tokens(1, 'Dog')
      expect(dogs).toHaveLength(2)
      expect(dogs.every((dog: any) => dog.rotation === 90)).toBe(true)
    })
    it('Sanguine Savior gives lifelink to another creature you control, not to itself or an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      faceDown(game, 'Sanguine Savior', 'savior', 'disguise')
      turnUpOk(game, 'savior', 'disguise', 1, { white: 1, black: 1 })
      expect(game.offered()).toContain('bears')
      expect(game.offered()).not.toContain('giant')
      expect(game.offered()).not.toContain('savior')
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Lifelink')
    })
  })

  describe('when this creature enters or is turned face up', () => {
    it('Ponyback Brigade makes three Goblins when it enters face up and when it is turned face up, none as a face-down creature', () => {
      const game = table()
      game.enter('Ponyback Brigade', 'brigade')
      game.drain()
      expect(game.tokens(1, 'Goblin')).toHaveLength(3)
      const hidden = table()
      faceDown(hidden, 'Ponyback Brigade', 'brigade', 'morph')
      expect(hidden.tokens(1, 'Goblin')).toHaveLength(0)
      turnUpOk(hidden, 'brigade', 'morph')
      hidden.drain()
      expect(hidden.tokens(1, 'Goblin')).toHaveLength(3)
    })
    it('Gadget Technician makes a flying Thopter either way', () => {
      const game = table()
      faceDown(game, 'Gadget Technician', 'gadget', 'disguise')
      expect(game.tokens(1, 'Thopter')).toHaveLength(0)
      turnUpOk(game, 'gadget', 'disguise', 1, { blue: 1, red: 1 })
      game.drain()
      expect(game.view(game.tokens(1, 'Thopter')[0]).keywords).toContain('Flying')
      game.enter('Gadget Technician', 'second')
      game.drain()
      expect(game.tokens(1, 'Thopter')).toHaveLength(2)
    })
    it('Culvert Ambusher makes target creature block this turn if able', () => {
      const game = table()
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Culvert Ambusher', 'culvert')
      game.drain(['giant'])
      expect(JSON.stringify(game.state.continuousEffects ?? []) + JSON.stringify(game.find('giant'))).toContain('mustBlock')
    })
    it('Rakish Scoundrel makes target creature indestructible until end of turn, as it is turned face up', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      faceDown(game, 'Rakish Scoundrel', 'rakish', 'disguise')
      turnUpOk(game, 'rakish', 'disguise', 1, { colorless: 4, black: 1, green: 1 })
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Indestructible')
    })
    it('Offender at Large gives +2/+0 to up to one target creature, and may choose none', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Offender at Large', 'offender')
      game.drain([['bears']])
      expect(Number(game.view(game.find('bears')).power)).toBe(4)
      const none = table()
      none.put(1, 'Grizzly Bears', 'bears')
      faceDown(none, 'Offender at Large', 'offender', 'disguise')
      turnUpOk(none, 'offender', 'disguise')
      none.drain([[]])
      expect(Number(none.view(none.find('bears')).power)).toBe(2)
    })
    it('Efreet Weaponmaster gives +3/+0 to another creature you control only', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      faceDown(game, 'Efreet Weaponmaster', 'efreet', 'morph')
      turnUpOk(game, 'efreet', 'morph')
      expect(game.offered()).toEqual(['bears'])
      game.drain(['bears'])
      expect(Number(game.view(game.find('bears')).power)).toBe(5)
    })
  })

  describe('face-down group triggers', () => {
    it('Perimeter Enforcer gets +1/+1 when another Detective enters or a Detective is turned face up, not for other creatures', () => {
      const game = table()
      game.put(1, 'Perimeter Enforcer', 'enforcer')
      game.enter('Granite Witness', 'witness')
      game.drain()
      expect(Number(game.view(game.find('enforcer')).power)).toBe(2)
      faceDown(game, 'Granite Witness', 'hidden', 'disguise')
      // A face-down Granite Witness has no creature types: its entering is not a Detective entering.
      expect(Number(game.view(game.find('enforcer')).power)).toBe(2)
      turnUpOk(game, 'hidden', 'disguise')
      game.drain(['witness', ['2']])
      expect(Number(game.view(game.find('enforcer')).power)).toBe(3)
      game.enter('Grizzly Bears', 'bears')
      expect(game.stacked('enforcer')).toBe(0)
    })
    it('Salt Road Ambushers puts two counters on another creature you control turned face up, not on itself', () => {
      const game = table()
      game.put(1, 'Salt Road Ambushers', 'ambushers')
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      turnUpOk(game, 'brigade', 'morph')
      game.drain()
      expect(game.find('brigade').plusOneCounters).toBe(2)
      const self = table()
      faceDown(self, 'Salt Road Ambushers', 'ambushers', 'morph')
      turnUpOk(self, 'ambushers', 'morph')
      self.drain()
      // Megamorph's own counter only.
      expect(self.find('ambushers').plusOneCounters).toBe(1)
    })
    it('Trail of Mystery may search for a basic land when a face-down creature enters, and pumps a creature turned face up', () => {
      const game = table()
      game.put(1, 'Trail of Mystery', 'trail'); game.put(1, 'Forest', 'basic', 'mainDeck')
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      // The first basic land found (an Island of the library) goes to the hand.
      expect(game.zone(1, 'handCards').filter((id: string) => id === 'basic' || id.startsWith('deck-1'))).toHaveLength(1)
      turnUpOk(game, 'brigade', 'morph')
      game.drain()
      expect(Number(game.view(game.find('brigade')).power)).toBe(4)
      const declined = table()
      declined.put(1, 'Trail of Mystery', 'trail'); declined.put(1, 'Forest', 'basic', 'mainDeck')
      declined.mana()
      const cast: any = declined.castRaw(1, 'Ponyback Brigade', 'brigade', {}, { morph: true })
      expect(cast.ok, cast.error).toBe(true)
      declined.drain(['no'])
      expect(declined.zone(1, 'handCards')).toEqual([])
      declined.enter('Grizzly Bears', 'bears')
      expect(declined.stacked('trail')).toBe(0)
    })
    it('Cryptid Inspector gets a counter for a face-down permanent you control entering and for each one turned face up, itself included', () => {
      const game = table()
      game.put(1, 'Cryptid Inspector', 'inspector')
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      expect(game.find('inspector').plusOneCounters).toBe(1)
      turnUpOk(game, 'brigade', 'morph')
      game.drain()
      expect(game.find('inspector').plusOneCounters).toBe(2)
      game.enter('Grizzly Bears', 'bears')
      faceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)
      expect(game.find('inspector').plusOneCounters).toBe(2)
      const self = table()
      self.put(1, 'Cryptid Inspector', 'inspector', 'handCards')
      self.mana()
      const cast: any = self.castRaw(1, 'Cryptid Inspector', 'hidden', {}, { morph: true })
      expect(cast.ok).toBe(false)
    })
  })

  describe('other abilities of the hybrid disguise cards', () => {
    it('Shady Informant deals 2 damage to any target when it dies', () => {
      const game = table()
      game.put(1, 'Shady Informant', 'informant')
      game.kill('informant')
      game.drain([String(2)])
      expect(life(game)[1]).toBe(18)
    })
    it('Undercover Crocodelf investigates when it deals combat damage to a player', () => {
      const game = table()
      game.put(1, 'Undercover Crocodelf', 'croc')
      game.attack('croc'); game.drain(); game.dealCombatDamage(); game.drain()
      expect(game.tokens(1, 'Clue')).toHaveLength(1)
    })
  })
})

describe("fd1b-face-up-counters-and-morphs", () => {
  // FD1B: "as this creature is turned face up" counters, face-up triggers that fight, exchange or choose a type, an Aura's
  // "when enchanted creature is turned face up", and morph creatures with combat damage and change-target abilities.
  let cards: Map<string, any>
  const NAMES = ['Bubble Smuggler', 'Hooded Hydra', 'Crowd-Control Warden', 'Temur War Shaman', 'Chromeshell Crab', 'Proteus Machine', 'Fatal Mutation',
    'Ebonblade Reaper', 'Skirk Commando', 'Snapping Thragg', 'Riptide Entrancer', 'Quicksilver Dragon', 'Grizzly Bears', 'Hill Giant', 'Island',
    'Lightning Bolt', 'Ponyback Brigade']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  type Kind = 'morph' | 'disguise'
  const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  const faceDown = (game: any, name: string, id: string, kind: Kind, seatId = 1) => {
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    expect(game.find(id).isFlipped).toBe(true)
    return game.find(id)
  }
  const turnUp = (game: any, id: string, kind: Kind, seatId = 1, mana?: Record<string, number>) => {
    if (mana) game.seats[seatId - 1].manaCounters = { ...NO_MANA, ...mana }
    else game.mana()
    game.state.prioritySeatId = seatId
    const turned: any = activateKeywordAbility(game.seats, game.state, seatId, id, kind, undefined, getBattlefieldTriggeredAbilities)
    expect(turned.ok, turned.error).toBe(true)
    expect(game.find(id).isFlipped).toBe(false)
    return turned
  }
  const stats = (game: any, id: string) => { const view = game.view(game.find(id)); return [Number(view.power), Number(view.toughness)] }

  describe('as this creature is turned face up, put counters on it', () => {
    it('Bubble Smuggler gets four +1/+1 counters as it turns face up (none while face down)', () => {
      const game = table()
      faceDown(game, 'Bubble Smuggler', 'bubble', 'disguise')
      expect(game.find('bubble').plusOneCounters ?? 0).toBe(0)
      turnUp(game, 'bubble', 'disguise', 1, { colorless: 5, blue: 1 })
      expect(game.find('bubble').plusOneCounters).toBe(4)
      expect(stats(game, 'bubble')).toEqual([6, 5])
      // Cast face up, it gets none.
      game.mana()
      expect(game.castRaw(1, 'Bubble Smuggler', 'printed', {}, {}).ok).toBe(true)
      game.drain()
      expect(game.find('printed').plusOneCounters ?? 0).toBe(0)
    })
    it('Hooded Hydra enters with X counters, gets five as it turns face up, and makes a Snake for each counter when it dies', () => {
      const game = table()
      faceDown(game, 'Hooded Hydra', 'hydra', 'morph')
      turnUp(game, 'hydra', 'morph')
      expect(game.find('hydra').plusOneCounters).toBe(5)
      game.kill('hydra')
      game.drain()
      expect(game.tokens(1, 'Snake')).toHaveLength(5)
      const cast = table()
      cast.mana()
      const spell: any = cast.castRaw(1, 'Hooded Hydra', 'x-hydra', {}, { xValue: 3 })
      expect(spell.ok, spell.error).toBe(true)
      cast.drain()
      expect(cast.find('x-hydra').plusOneCounters).toBe(3)
    })
    it('Crowd-Control Warden counts the other creatures you control as it enters face up or turns face up, not as a face-down creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Grizzly Bears', 'b'); game.put(2, 'Hill Giant', 'theirs')
      game.mana()
      expect(game.castRaw(1, 'Crowd-Control Warden', 'printed', {}, {}).ok).toBe(true)
      game.drain()
      expect(game.find('printed').plusOneCounters).toBe(2)
      const hidden = table()
      hidden.put(1, 'Grizzly Bears', 'a'); hidden.put(2, 'Hill Giant', 'theirs')
      faceDown(hidden, 'Crowd-Control Warden', 'warden', 'disguise')
      expect(hidden.find('warden').plusOneCounters ?? 0).toBe(0)
      hidden.put(1, 'Grizzly Bears', 'b')
      turnUp(hidden, 'warden', 'disguise', 1, { colorless: 3, green: 1, white: 1 })
      expect(hidden.find('warden').plusOneCounters).toBe(2)
    })
  })

  describe('face-up triggers', () => {
    it('Temur War Shaman manifests as it enters; a creature of yours turned face up may fight a creature you don\'t control', () => {
      const game = table()
      const library = game.seats[0].mainDeck.length
      game.enter('Temur War Shaman', 'shaman')
      game.drain()
      expect(game.seats[0].mainDeck.length).toBe(library - 1)
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isManifestedFaceDown)).toHaveLength(1)
      game.put(2, 'Grizzly Bears', 'bears')
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      turnUp(game, 'brigade', 'morph')
      game.drain(['bears', 'yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('bears')
      const declined = table()
      declined.put(1, 'Temur War Shaman', 'shaman'); declined.put(2, 'Grizzly Bears', 'bears')
      faceDown(declined, 'Ponyback Brigade', 'brigade', 'morph')
      turnUp(declined, 'brigade', 'morph')
      declined.drain(['bears', 'no'])
      expect(declined.find('bears')).toBeDefined()
      // An opponent's creature turned face up doesn't trigger it.
      const theirs = table()
      theirs.put(1, 'Temur War Shaman', 'shaman')
      faceDown(theirs, 'Ponyback Brigade', 'other', 'morph', 2)
      turnUp(theirs, 'other', 'morph', 2)
      expect(theirs.stacked('shaman')).toBe(0)
    })
    it('Chromeshell Crab may exchange control of your creature and an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      faceDown(game, 'Chromeshell Crab', 'crab', 'morph')
      turnUp(game, 'crab', 'morph')
      game.drain(['mine', 'theirs', 'yes'])
      expect(game.seatOf('theirs')).toBe(1)
      expect(game.seatOf('mine')).toBe(2)
      const declined = table()
      declined.put(1, 'Grizzly Bears', 'mine'); declined.put(2, 'Hill Giant', 'theirs')
      faceDown(declined, 'Chromeshell Crab', 'crab', 'morph')
      turnUp(declined, 'crab', 'morph')
      declined.drain(['mine', 'theirs', 'no'])
      expect(declined.seatOf('theirs')).toBe(2)
    })
    it('Proteus Machine becomes the chosen creature type for good', () => {
      const game = table()
      faceDown(game, 'Proteus Machine', 'proteus', 'morph')
      turnUp(game, 'proteus', 'morph', 1, {})
      game.drain(['Elf'])
      game.state.turnNumber += 2
      const view = game.view(game.find('proteus'))
      expect(JSON.stringify(view.subtypes ?? view.type_line ?? view)).toContain('Elf')
      expect(JSON.stringify(view.subtypes ?? view.type_line ?? view)).not.toContain('Shapeshifter')
    })
    it('Fatal Mutation destroys the enchanted creature when it is turned face up, not another creature', () => {
      const game = table()
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      faceDown(game, 'Ponyback Brigade', 'other', 'morph')
      game.put(1, 'Fatal Mutation', 'mutation').attachedToCardId = 'brigade'
      turnUp(game, 'other', 'morph')
      expect(game.stacked('mutation')).toBe(0)
      game.drain()
      turnUp(game, 'brigade', 'morph')
      expect(game.stacked('mutation')).toBe(1)
      game.drain()
      expect(game.find('brigade')).toBeUndefined()
      expect(game.zone(1, 'graveyardCards')).toContain('brigade')
    })
  })

  describe('morph creatures with combat abilities', () => {
    it('Ebonblade Reaper costs you half your life as it attacks and halves the damaged player\'s life', () => {
      const game = table()
      game.put(1, 'Ebonblade Reaper', 'reaper')
      game.seats[0].lifeTotal = 15
      game.attack('reaper'); game.drain()
      expect(game.seats[0].lifeTotal).toBe(7)
      game.dealCombatDamage(); game.drain()
      // 20 - 1 combat damage = 19, then half rounded up (10) is lost.
      expect(game.seats[1].lifeTotal).toBe(9)
    })
    it('Skirk Commando and Snapping Thragg may deal 2 or 3 damage to a creature of the damaged player', () => {
      for (const [name, amount] of [['Skirk Commando', 2], ['Snapping Thragg', 3]] as const) {
        const game = table()
        game.put(1, name, 'attacker'); game.put(2, 'Hill Giant', 'giant')
        game.attack('attacker'); game.drain(); game.dealCombatDamage()
        game.drain(['giant', 'yes'])
        // Hill Giant is a 3/3: 2 damage stays marked, 3 destroys it.
        if (amount === 2) expect(game.find('giant').damageMarked, name).toBe(2)
        else expect(game.zone(2, 'graveyardCards'), name).toContain('giant')
        const declined = table()
        declined.put(1, name, 'attacker'); declined.put(2, 'Hill Giant', 'giant')
        declined.attack('attacker'); declined.drain(); declined.dealCombatDamage()
        declined.drain(['giant', 'no'])
        expect(declined.find('giant').damageMarked ?? 0, name).toBe(0)
      }
    })
    it('Riptide Entrancer may be sacrificed to gain control of a creature of the damaged player', () => {
      const game = table()
      game.put(1, 'Riptide Entrancer', 'entrancer'); game.put(2, 'Hill Giant', 'giant')
      game.attack('entrancer'); game.drain(); game.dealCombatDamage()
      game.drain(['giant', 'yes'])
      expect(game.zone(1, 'graveyardCards')).toContain('entrancer')
      expect(game.seatOf('giant')).toBe(1)
      const declined = table()
      declined.put(1, 'Riptide Entrancer', 'entrancer'); declined.put(2, 'Hill Giant', 'giant')
      declined.attack('entrancer'); declined.drain(); declined.dealCombatDamage()
      declined.drain(['giant', 'no'])
      expect(declined.seatOf('giant')).toBe(2)
      expect(declined.find('entrancer')).toBeDefined()
    })
    it('Quicksilver Dragon changes the target of a spell whose only target is it to another creature, not of another spell', () => {
      const game = table()
      game.put(1, 'Quicksilver Dragon', 'dragon'); game.put(1, 'Grizzly Bears', 'bears')
      game.state.activeSeatId = 2
      game.seats[1].manaCounters = { ...NO_MANA, red: 2 }
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-bears', { targetCardId: 'bears' }).ok).toBe(true)
      const other = game.state.stack[0]
      game.state.prioritySeatId = 1
      const missed = game.activate('dragon', { index: 0, targetStackObjectId: other.id })
      expect(missed.ok, missed.error).toBe(true)
      game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      expect(game.state.stack[0].targets?.[0]?.cardId ?? game.state.stack[0].targetCardId).toBe('bears')
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-dragon', { targetCardId: 'dragon' }).ok).toBe(true)
      const bolt = game.state.stack[game.state.stack.length - 1]
      game.state.prioritySeatId = 1
      const done = game.activate('dragon', { index: 0, targetStackObjectId: bolt.id })
      expect(done.ok, done.error).toBe(true)
      // The only other creature is the new target (no choice to ask).
      game.drain()
      expect(game.find('dragon').damageMarked ?? 0).toBe(0)
      expect(game.zone(1, 'graveyardCards')).toContain('bears')
    })
  })
})

describe("fd1c-morph-cost-parts", () => {
  // FD1C: morph costs that aren't mana (return, sacrifice, reveal), paid as the creature is turned face up.
  let cards: Map<string, any>
  const NAMES = ['Fathom Seer', 'Skirk Volcanist', 'Horde Ambusher', 'Watcher of the Roost', 'Ruthless Ripper', 'Temur Charger', 'Dragon\'s Eye Savants',
    'Island', 'Mountain', 'Forest', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt', 'Giant Growth', 'Plains', 'Counterspell', 'Doom Blade', 'Healing Salve']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)
  const NO_MANA = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

  const faceDown = (game: any, name: string, id: string) => {
    game.mana()
    const cast: any = game.castRaw(1, name, id, {}, { morph: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.prioritySeatId = 1
    expect(game.find(id).isFlipped).toBe(true)
    return game.find(id)
  }
  // Turned face up with no mana at all: the cost is only its parts.
  const turnUp = (game: any, id: string, costCardIds: string[] = []) => {
    game.seats[0].manaCounters = { ...NO_MANA }
    game.state.prioritySeatId = 1
    return activateKeywordAbility(game.seats, game.state, 1, id, 'morph', undefined, getBattlefieldTriggeredAbilities, [], undefined, costCardIds) as any
  }

  describe('Morph—return or sacrifice permanents', () => {
    it('Fathom Seer returns two Islands you control to hand as it turns face up, then draws two', () => {
      const game = table()
      game.put(1, 'Island', 'i1'); game.put(1, 'Island', 'i2'); game.put(1, 'Island', 'i3'); game.put(1, 'Mountain', 'm1')
      faceDown(game, 'Fathom Seer', 'seer')
      const summary: any = getCardKeywordAbilitySummary(game.find('seer'), game.seats)
      expect(summary.morph.costParts).toEqual([{ returnToHand: { filter: { subtype: 'Island' }, count: 2 } }])
      // Three Islands: the player must choose; a Mountain doesn't pay.
      expect(turnUp(game, 'seer').ok).toBe(false)
      expect(turnUp(game, 'seer', ['i1', 'm1']).ok).toBe(false)
      expect(game.find('seer').isFlipped).toBe(true)
      const hand = game.seats[0].handCards.length
      const turned = turnUp(game, 'seer', ['i1', 'i3'])
      expect(turned.ok, turned.error).toBe(true)
      expect(game.find('seer').isFlipped).toBe(false)
      expect(game.zone(1, 'handCards')).toEqual(expect.arrayContaining(['i1', 'i3']))
      expect(game.find('i2')).toBeDefined()
      game.drain()
      expect(game.seats[0].handCards.length).toBe(hand + 4)
    })
    it('Fathom Seer can\'t be turned face up with only one Island', () => {
      const game = table()
      game.put(1, 'Island', 'i1')
      faceDown(game, 'Fathom Seer', 'seer')
      expect(turnUp(game, 'seer').ok).toBe(false)
      expect(turnUp(game, 'seer', ['i1']).ok).toBe(false)
      expect(game.find('i1')).toBeDefined()
    })
    it('Skirk Volcanist sacrifices two Mountains (the only two, without a choice) and divides 3 damage', () => {
      const game = table()
      game.put(1, 'Mountain', 'm1'); game.put(1, 'Mountain', 'm2'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      faceDown(game, 'Skirk Volcanist', 'volcanist')
      const turned = turnUp(game, 'volcanist')
      expect(turned.ok, turned.error).toBe(true)
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['m1', 'm2']))
      game.drain([['giant']])
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
      const none = table()
      none.put(1, 'Mountain', 'm1'); none.put(1, 'Island', 'i1')
      faceDown(none, 'Skirk Volcanist', 'volcanist')
      expect(turnUp(none, 'volcanist', ['m1', 'i1']).ok).toBe(false)
      expect(none.find('m1')).toBeDefined()
    })
  })

  describe('Morph—reveal a card of a color', () => {
    it('Watcher of the Roost reveals a white card from hand (it stays there) and gains 2 life; not with a nonwhite card', () => {
      const game = table()
      game.put(1, 'Healing Salve', 'white', 'handCards'); game.put(1, 'Lightning Bolt', 'red', 'handCards')
      faceDown(game, 'Watcher of the Roost', 'watcher')
      expect(turnUp(game, 'watcher', ['red']).ok).toBe(false)
      const turned = turnUp(game, 'watcher', ['white'])
      expect(turned.ok, turned.error).toBe(true)
      expect(game.zone(1, 'handCards')).toContain('white')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(22)
    })
    it('Horde Ambusher: a red card turns it up, target creature can\'t block; it deals 1 damage to you when it blocks', () => {
      const game = table()
      game.put(1, 'Lightning Bolt', 'red', 'handCards'); game.put(2, 'Grizzly Bears', 'bears')
      faceDown(game, 'Horde Ambusher', 'ambusher')
      expect(turnUp(game, 'ambusher').ok, 'one red card: no choice to make').toBe(true)
      game.drain(['bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Can\'t block')
      const blocks = table()
      blocks.put(1, 'Horde Ambusher', 'ambusher'); blocks.put(2, 'Hill Giant', 'giant')
      blocks.state.activeSeatId = 2
      blocks.attackAs(2, 'giant')
      blocks.runTo('declareBlockers')
      block(blocks, 'ambusher', 'giant', 1)
      finishBlocks(blocks)
      blocks.drain()
      expect(blocks.seats[0].lifeTotal).toBe(19)
    })
    it('Ruthless Ripper, Temur Charger and Dragon\'s Eye Savants reveal black, green and blue cards; none without one', () => {
      const ripper = table()
      ripper.put(1, 'Doom Blade', 'black', 'handCards')
      faceDown(ripper, 'Ruthless Ripper', 'ripper')
      expect(turnUp(ripper, 'ripper').ok).toBe(true)
      ripper.drain([String(2)])
      expect(ripper.seats[1].lifeTotal).toBe(18)
      const charger = table()
      charger.put(1, 'Giant Growth', 'green', 'handCards'); charger.put(1, 'Grizzly Bears', 'bears')
      faceDown(charger, 'Temur Charger', 'charger')
      expect(turnUp(charger, 'charger', ['green']).ok).toBe(true)
      charger.drain(['bears'])
      expect(charger.view(charger.find('bears')).keywords).toContain('Trample')
      const savants = table()
      savants.put(1, 'Counterspell', 'blue', 'handCards'); savants.put(2, 'Island', 'their-card', 'handCards')
      faceDown(savants, 'Dragon\'s Eye Savants', 'savants')
      expect(turnUp(savants, 'savants', ['blue']).ok).toBe(true)
      // The target opponent (the only one), then the look is confirmed.
      savants.drain([String(2), 'done'])
      expect(savants.state.stack).toHaveLength(0)
      const without = table()
      without.put(1, 'Lightning Bolt', 'red', 'handCards')
      faceDown(without, 'Dragon\'s Eye Savants', 'savants')
      expect(turnUp(without, 'savants').ok).toBe(false)
      expect(turnUp(without, 'savants', ['red']).ok).toBe(false)
    })
  })
})

describe("fd1d-turn-face-up-effects", () => {
  // FD1D: effects that turn a permanent face up (`turnFaceUp`), and "whenever you turn a permanent face up".
  let cards: Map<string, any>
  const NAMES = ['Growing Dread', 'Zimone, Mystery Unraveler', 'Hauntwoods Shrieker', 'Ponyback Brigade', 'Bubble Smuggler', 'Grizzly Bears', 'Forest',
    'Island', 'Lightning Bolt']
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)

  const faceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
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
  const manifested = (game: any, seatId = 1) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isManifestedFaceDown === true)
  const landfall = (game: any, id: string) => game.enter('Forest', id)

  describe('Growing Dread', () => {
    it('manifests dread as it enters, and puts a counter on each permanent you turn face up; not on an opponent\'s', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'second', 'mainDeck'); game.put(1, 'Island', 'first', 'mainDeck')
      game.enter('Growing Dread', 'dread')
      game.drain(['second'])
      expect(manifested(game).map((card: any) => card.id)).toEqual(['second'])
      expect(game.zone(1, 'graveyardCards')).toContain('first')
      faceDown(game, 'Ponyback Brigade', 'brigade', 'morph')
      game.mana()
      game.state.prioritySeatId = 1
      const turned: any = activateKeywordAbility(game.seats, game.state, 1, 'brigade', 'morph', undefined, getBattlefieldTriggeredAbilities)
      expect(turned.ok, turned.error).toBe(true)
      game.drain()
      expect(game.find('brigade').plusOneCounters).toBe(1)
      faceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)
      game.mana()
      game.state.prioritySeatId = 2
      expect((activateKeywordAbility(game.seats, game.state, 2, 'theirs', 'morph', undefined, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
      expect(game.stacked('dread')).toBe(0)
    })
  })

  describe('Zimone, Mystery Unraveler', () => {
    it('manifests dread the first time it resolves in a turn, then may turn a permanent you control face up', () => {
      const game = table()
      game.put(1, 'Zimone, Mystery Unraveler', 'zimone')
      game.put(1, 'Island', 'b', 'mainDeck'); game.put(1, 'Grizzly Bears', 'a', 'mainDeck')
      landfall(game, 'f1')
      game.drain(['a'])
      expect(manifested(game).map((card: any) => card.id)).toEqual(['a'])
      landfall(game, 'f2')
      game.drain([['a']])
      expect(game.find('a').isFlipped).toBe(false)
      expect(game.find('a').isManifestedFaceDown).toBeUndefined()
      // The third time: it may decline (and doesn't manifest again).
      faceDown(game, 'Bubble Smuggler', 'bubble', 'disguise')
      landfall(game, 'f3')
      game.drain([[]])
      expect(game.find('bubble').isFlipped).toBe(true)
      expect(manifested(game)).toHaveLength(0)
    })
    it('turns a disguised permanent face up with its "as turned face up" counters, and an opponent\'s face-down creature isn\'t offered', () => {
      const game = table()
      game.put(1, 'Zimone, Mystery Unraveler', 'zimone')
      faceDown(game, 'Bubble Smuggler', 'bubble', 'disguise')
      faceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)
      landfall(game, 'f1')
      game.drain()
      landfall(game, 'f2')
      game.resolve()
      expect(game.offered()).not.toContain('theirs')
      game.drain([['bubble']])
      expect(game.find('bubble').isFlipped).toBe(false)
      expect(game.find('bubble').plusOneCounters).toBe(4)
      // Its "when turned face up" triggers would see the event: Ponyback stays face down.
      expect(game.find('theirs').isFlipped).toBe(true)
    })
  })

  describe('Hauntwoods Shrieker', () => {
    it('may turn a face-down creature card face up (an opponent\'s too) when it reveals it, and not a noncreature card', () => {
      const game = table()
      game.put(1, 'Hauntwoods Shrieker', 'shrieker')
      faceDown(game, 'Ponyback Brigade', 'theirs', 'morph', 2)
      const done = game.activate('shrieker', { targetCardId: 'theirs' })
      expect(done.ok, done.error).toBe(true)
      game.resolve()
      // Answered as the server does, with the battlefield's triggers (the harness's answer leaves them out).
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      game.drain()
      expect(game.find('theirs').isFlipped).toBe(false)
      // Ponyback Brigade's own "turned face up" trigger made its controller's Goblins.
      expect(game.tokens(2, 'Goblin')).toHaveLength(3)
      const land = table()
      land.put(1, 'Hauntwoods Shrieker', 'shrieker')
      land.put(1, 'Island', 'top', 'mainDeck')
      land.trigger([])
      land.put(1, 'Island', 'other', 'mainDeck')
      // Manifest dread as it attacks: an Island face down.
      land.attack('shrieker')
      land.drain(['top'])
      const islandDown = manifested(land).find((card: any) => card.id === 'top')
      expect(islandDown).toBeDefined()
      land.state.step = 'postcombatMain'
      land.state.attackers = []
      const reveal = land.activate('shrieker', { targetCardId: 'top' })
      expect(reveal.ok, reveal.error).toBe(true)
      land.drain(['yes'])
      expect(land.find('top').isFlipped).toBe(true)
    })
    it('can\'t target a face-up permanent', () => {
      const game = table()
      game.put(1, 'Hauntwoods Shrieker', 'shrieker'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.activate('shrieker', { targetCardId: 'bears' }).ok).toBe(false)
    })
  })
})
