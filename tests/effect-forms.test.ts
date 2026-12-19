import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { canBlockAttacker } from '../server/combat-rules/legality.mjs'
import { declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { applyReplacementEffects, destroyPermanentForRules, expireEndOfTurnEffects, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Native effect forms for temporary continuous effects:
// "can't be blocked this turn" and
// "prevent all (combat) damage dealt to and/or by it this turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Artful Dodge', 'Amphin Pathmage', 'Agent of Horizons', 'Grizzly Bears',
    'Fend Off', 'Shielded Passage', 'Elvish Scout', 'Shock', 'Mirror Wall', 'Heckling Fiends', 'Reassembling Skeleton',
    'Banishing Light', 'Sol Ring', 'Assassin Initiate', 'Boros Elite', "Wrenn's Resolve", 'Forest', 'Keep Safe', 'Squelch'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'attacker', 1), copy('Grizzly Bears', 'other', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'blocker', 2))
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry) => entry.id === id)
  const blockable = (id: string) => canBlockAttacker(seats, state, card('blocker'), card(id), seats[1])
  const activate = (id: string, targetCardId?: string) => activateLandAbility(seats, state, 1, id, 0, targetCardId)
  return { seats, state, copy, card, blockable, activate }
}

describe("Effect: can't be blocked this turn", () => {
  it('makes the target spell unblockable until end of turn (Artful Dodge)', () => {
    const { seats, state, copy, blockable } = table()
    const spell = copy('Artful Dodge', 'spell', 1)
    seats[0].handCards.push(spell)
    expect(blockable('attacker')).toBe(true)
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'attacker' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(blockable('attacker')).toBe(false)
    expect(blockable('other')).toBe(true)
    expireEndOfTurnEffects(state, seats)
    state.turnNumber = 2
    expect(blockable('attacker')).toBe(true)
  })

  it('makes the targeted creature unblockable (Amphin Pathmage)', () => {
    const { seats, state, copy, blockable, activate } = table()
    seats[0].battlefieldCards.push(copy('Amphin Pathmage', 'pathmage', 1))
    const response = activate('pathmage', 'attacker')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(blockable('attacker')).toBe(false)
    expect(blockable('pathmage')).toBe(true)
  })

  it('makes its own source unblockable (Agent of Horizons)', () => {
    const { seats, state, copy, blockable, activate } = table()
    seats[0].battlefieldCards.push(copy('Agent of Horizons', 'agent', 1))
    expect(blockable('agent')).toBe(true)
    const response = activate('agent')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(blockable('agent')).toBe(false)
    expect(blockable('attacker')).toBe(true)
  })
})

describe('Effect: prevent all damage dealt to or by a creature this turn', () => {
  const damage = (game: ReturnType<typeof table>, sourceCardId: string, targetCardId: string, combatDamage: boolean) =>
    applyReplacementEffects(game.seats, game.state, { type: 'damage', sourceCardId, targetCardId, amount: 3, combatDamage }).event.amount
  const cast = (game: ReturnType<typeof table>, name: string, targetCardId: string) => {
    const spell = game.copy(name, `spell-${name}`, 1)
    game.seats[0].handCards.push(spell)
    const response = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
  }

  it('prevents combat damage dealt by the target, and nothing else (Fend Off)', () => {
    const game = table()
    cast(game, 'Fend Off', 'blocker')
    expect(damage(game, 'blocker', 'attacker', true)).toBe(0)
    expect(damage(game, 'blocker', 'attacker', false)).toBe(3)
    expect(damage(game, 'attacker', 'blocker', true)).toBe(3)
    expireEndOfTurnEffects(game.state, game.seats)
    expect(damage(game, 'blocker', 'attacker', true)).toBe(3)
  })

  it('prevents all damage dealt to the target, including a spell (Shielded Passage)', () => {
    const game = table()
    cast(game, 'Shielded Passage', 'attacker')
    cast(game, 'Shock', 'attacker')
    expect(game.card('attacker').damageMarked).toBe(0)
    expect(damage(game, 'blocker', 'attacker', true)).toBe(0)
    expect(damage(game, 'attacker', 'blocker', true)).toBe(3)
  })

  it('prevents combat damage dealt to and by its target (Elvish Scout)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Elvish Scout', 'scout', 1))
    game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 2 }]
    game.card('attacker').rotation = 90
    const response = game.activate('scout', 'attacker')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('attacker').rotation).toBe(0)
    expect(damage(game, 'attacker', 'blocker', true)).toBe(0)
    expect(damage(game, 'blocker', 'attacker', true)).toBe(0)
    expect(damage(game, 'blocker', 'attacker', false)).toBe(3)
  })

  it('ends when the creature leaves the battlefield (Fend Off)', () => {
    const game = table()
    cast(game, 'Fend Off', 'blocker')
    const blocker = game.card('blocker')
    sacrificePermanentForRules(game.seats, game.state, 'blocker')
    // The same card returning is a new object.
    game.seats[1].graveyardCards = game.seats[1].graveyardCards.filter((card: any) => card.id !== 'blocker')
    game.seats[1].battlefieldCards.push(blocker)
    expect(damage(game, 'blocker', 'attacker', true)).toBe(3)
  })
})

describe("Effect: can attack this turn as though it didn't have defender", () => {
  it('lets its own defender attack this turn only (Mirror Wall)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mirror Wall', 'wall', 1))
    const attack = () => {
      game.state.step = 'declareAttackers'
      game.state.attackers = []
      return declareAttacker(game.seats, game.state, 1, 'wall', 2)
    }
    expect(attack()).toMatchObject({ ok: false, error: 'A creature with defender cannot attack.' })
    game.state.step = 'precombatMain'
    const response = game.activate('wall')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const declared = attack()
    expect(declared.ok, declared.error).toBe(true)
    expireEndOfTurnEffects(game.state, game.seats)
    game.state.turnNumber = 3
    game.card('wall').rotation = 0
    expect(attack()).toMatchObject({ ok: false, error: 'A creature with defender cannot attack.' })
  })
})

describe('Effect: target creature attacks this turn if able', () => {
  it('requires the target to attack this turn (Heckling Fiends)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Heckling Fiends', 'fiends', 1))
    const response = game.activate('fiends', 'attacker')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    game.state.step = 'declareAttackers'
    game.state.attackers = []
    game.state.passedPrioritySeatIds = []
    // Attackers are final once both players pass; the target must be among them.
    const passBoth = () => {
      game.state.passedPrioritySeatIds = []
      game.state.prioritySeatId = 1
      const first: any = passPriority(game.seats, game.state, 1)
      expect(first.ok, first.error).toBe(true)
      Object.assign(game.state, first.turnState)
      return passPriority(game.seats, game.state, 2)
    }
    expect(passBoth()).toMatchObject({ ok: false, error: 'Grizzly Bears must attack this turn if able.' })
    Object.assign(game.state, { prioritySeatId: 1, passedPrioritySeatIds: [] })
    const declared = declareAttacker(game.seats, game.state, 1, 'attacker', 2)
    expect(declared.ok, declared.error).toBe(true)
    const finished: any = passBoth()
    expect(finished.ok, finished.error).toBe(true)
  })
})

describe('Return this card from your graveyard to the battlefield tapped', () => {
  it('works only from the graveyard, and returns the card tapped (Reassembling Skeleton)', () => {
    const game = table()
    const skeleton = game.copy('Reassembling Skeleton', 'skeleton', 1)
    game.seats[0].battlefieldCards.push(skeleton)
    expect(game.activate('skeleton').ok).toBe(false)
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'skeleton')
    game.seats[0].graveyardCards.push(skeleton)
    const response = game.activate('skeleton')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters.black).toBe(8)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('skeleton')
    expect(game.card('skeleton')).toMatchObject({ rotation: 90 })
  })
})

describe('Exile target permanent until this leaves the battlefield', () => {
  const enter = (game: ReturnType<typeof table>, light: any) => {
    game.seats[0].battlefieldCards.push(light)
    const event = { type: 'permanent-entered', cardId: light.id, seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const chosen = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'ring' })
    expect(chosen.ok, chosen.error).toBe(true)
  }

  it('exiles a noncreature permanent and returns it when the source leaves (Banishing Light)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    enter(game, game.copy('Banishing Light', 'light', 1))
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('ring')).toBeUndefined()
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['ring'])
    destroyPermanentForRules(game.seats, game.state, 'light')
    expect(game.card('ring')).toBeDefined()
    expect(game.seats[1].exileCards).toEqual([])
  })

  it('exiles nothing if the source left before the ability resolved (Banishing Light)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2))
    enter(game, game.copy('Banishing Light', 'light', 1))
    destroyPermanentForRules(game.seats, game.state, 'light')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.card('ring')).toBeDefined()
  })
})

describe('Gains your choice of keywords until end of turn', () => {
  it('grants only the chosen keyword (Assassin Initiate)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Assassin Initiate', 'initiate', 1))
    const response = game.activate('initiate')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.label ?? option.name)
    expect(options).toEqual(['Flying', 'Deathtouch', 'Lifelink'])
    const chosen = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' })
    expect(chosen.ok, chosen.error).toBe(true)
    const keywords = (card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state).keywords
    expect(keywords(game.card('initiate'))).toContain('Lifelink')
    expect(keywords(game.card('initiate'))).not.toContain('Flying')
    expireEndOfTurnEffects(game.state, game.seats)
    expect(keywords(game.card('initiate'))).not.toContain('Lifelink')
  })
})

describe('A trigger condition checked only when the ability triggers', () => {
  const attack = (game: ReturnType<typeof table>, ids: string[]) => {
    game.state.attackers = ids.map((cardId) => ({ cardId, defenderSeatId: 2 }))
    for (const id of ids) game.card(id).rotation = 90
    const event = { type: 'creature-attacks', cardId: 'elite', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
  }
  const power = (game: ReturnType<typeof table>) =>
    deriveCardCharacteristics(game.card('elite'), game.state.continuousEffects, game.seats, game.state).power

  it('triggers only with two other attackers (Boros Elite)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Boros Elite', 'elite', 1))
    attack(game, ['elite', 'attacker'])
    expect(game.state.stack).toHaveLength(0)
  })

  it('still resolves after the condition stops being true (Boros Elite)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Boros Elite', 'elite', 1))
    attack(game, ['elite', 'attacker', 'other'])
    expect(game.state.stack).toHaveLength(1)
    sacrificePermanentForRules(game.seats, game.state, 'other')
    game.state.attackers = game.state.attackers.filter((entry: any) => entry.cardId !== 'other')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(power(game)).toBe(3)
  })
})

describe('Exile the top cards of your library; you may play them', () => {
  it("exiles the top two with a permission until the end of your next turn (Wrenn's Resolve)", () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'deep', 1), game.copy('Forest', 'second', 1), game.copy('Shock', 'top', 1))
    const spell = game.copy("Wrenn's Resolve", 'resolve', 1)
    game.seats[0].handCards.push(spell)
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).toEqual(['deep'])
    const exiled = game.seats[0].exileCards.filter((card: any) => ['top', 'second'].includes(card.id))
    expect(exiled).toHaveLength(2)
    for (const card of exiled) {
      expect(card.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfNextTurn' })
    }
  })

  it('lets a land exiled "this turn" be played only in that turn', () => {
    const game = table()
    const forest = { ...game.copy('Forest', 'forest', 1), landImpulsePermission: { controllerSeatId: 1, sourceCardId: 'x',
      kind: 'play', duration: 'endOfCurrentTurn', grantedAtTurnNumber: 1 } }
    game.seats[0].exileCards.push(forest)
    game.state.turnNumber = 2
    expect(playBasicLand(game.seats, game.state, 1, 'forest', { sourceZone: 'landImpulse' }).ok).toBe(false)
    game.state.turnNumber = 1
    const played = playBasicLand(game.seats, game.state, 1, 'forest', { sourceZone: 'landImpulse' })
    expect(played.ok, played.error).toBe(true)
  })
})

describe('Counter target spell that targets ...', () => {
  const shock = (targets: unknown[]) => ({ id: 'shock-spell', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2,
    sourceCardId: 'shock-card', cardSnapshot: { id: 'shock-card', name: 'Shock', type_line: 'Instant', ownerSeatId: 2,
      colors: ['R'], keywords: [] }, instructions: [], targets })

  it('counters only a spell that targets a permanent you control (Keep Safe)', () => {
    const game = table()
    const spell = game.copy('Keep Safe', 'keep', 1)
    game.seats[0].handCards.push(spell)
    game.seats[0].mainDeck.push(game.copy('Forest', 'library-card', 1))
    game.state.stack = [shock([{ cardId: 'blocker' }])]
    expect(castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'shock-spell' }).ok).toBe(false)
    game.state.stack = [shock([{ cardId: 'attacker' }])]
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'shock-spell' })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['library-card'])
  })

  it('targets an activated ability, not a spell (Squelch)', () => {
    const game = table()
    const spell = game.copy('Squelch', 'squelch', 1)
    game.seats[0].handCards.push(spell)
    game.state.stack = [shock([])]
    expect(castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'shock-spell' }).ok).toBe(false)
    game.state.stack = [{ ...shock([]), id: 'ability', kind: 'activatedAbility' }]
    const cast = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { stackObjectId: 'ability' })
    expect(cast.ok, cast.error).toBe(true)
  })
})
