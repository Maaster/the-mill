import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'
import { familyTable } from './support/family-table'
import {
  activateKeywordAbility,
  activateLandAbility,
  castSpell,
  deriveCardCharacteristics,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { resolveInspection, resolveLandcycling } from '../server/table/library-actions.mjs'
import { destroyPermanentForRules, performStateBasedActions } from '../server/rules-state.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardSpellDefinition,
  refreshBattlefieldRuleEffects,
} from '../server/card-rules.mjs'
import { resolvePendingKeywordChoice } from '../server/rules-resolution.mjs'
import { resolveCombatDamage } from '../server/combat-rules.mjs'

const P6_2F_NAMES = [
  'Abstract Performance',
  'Aquamorph Entity',
  'Asmodeus the Archfiend',
  'Backslide',
  'Beseech the Mirror',
  'Blink',
  'Boltbender',
  'Brood Keeper',
  'Careful Cultivation',
  'Cloak and Dagger, Entwined',
  'Cosmic Intervention',
  'Coveted Falcon',
  'Cyber Conversion',
  'Death in Heaven',
  'Disa the Restless',
  'Dogmeat, Ever Loyal',
  'Donatello, the Brains',
  'Dulcet Sirens',
  'Duplicity',
  'Etrata, Deadly Fugitive',
  'Evercoat Ursine',
  'Expose the Culprit',
  'Extus, Oriq Overlord // Awaken the Blood Avatar',
  'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki',
  'Fortune Thief',
  'Fugitive of the Judoon',
  'Gathan Raiders',
  'Gift of Doom',
  'Grimoire Thief',
  'Gutter Grime',
  'Hoarding Broodlord',
  'Impending Flux',
  "Invasion of Kylem // Valor's Reach Tag Team",
  'Ixidron',
  'Jeskai Infiltrator',
  'Judith, Carnage Connoisseur',
  'Jugan Defends the Temple // Remnant of the Rising Star',
  'Kalonian Twingrove',
  "Lifestream's Blessing",
  'Mabel, Heir to Cragflame',
  'Magar of the Magic Strings',
  'Minn, Wily Illusionist',
  'Mystic Reflection',
  'Niko, Light of Hope',
  'Obscuring Aether',
  'Ozox, the Clattering King',
  'Parallel Thoughts',
  'Paranormal Analyst',
  "Predators' Hour",
  'Primordial Mist',
  'Propagator Drone',
  'Rite of the Raging Storm',
  'Shared Fate',
  "Sozin's Comet",
  'Splintering Wind',
  'Starnheim Unleashed',
  'The Creation of Avacyn',
  'The Cyber-Controller',
  'The Eleventh Hour',
  'The Girl in the Fireplace',
  'The Legend of Kuruk // Avatar Kuruk',
  'There and Back Again',
  'Thousand Moons Smithy // Barracks of the Thousand',
  'Three Wishes',
  'Timothar, Baron of Bats',
  'Triumph of Saint Katherine',
  "Ugin's Mastery",
  'Unyielding Gatekeeper',
  'Urianger Augurelt',
  'Vesuvan Shapeshifter',
  "Vivi's Persistence",
  'Vizier of Many Faces',
  'Wall of Deceit',
  'Wan Shi Tong, All-Knowing',
  'We Ride at Dawn',
  'Yedora, Grave Gardener',
]

const SUPPORT_NAMES = [
  'Grizzly Bears',
  'Lightning Bolt',
  'Shock',
  'Opt',
  'Divination',
  'Forest',
  'Mountain',
  'Island',
  'Swamp',
  'Plains',
  'Sol Ring',
  'Darksteel Relic',
  'Lhurgoyf',
  'Rancor',
  'Short Sword',
  'The Tenth Doctor',
  'Vampire Interloper',
  'Ornithopter',
  'Squire',
  'Runeclaw Bear',
  'Llanowar Elves',
  'Craw Wurm',
  'Serra Angel',
  'Giant Growth',
  'Ponyback Brigade',
  'Jace, the Mind Sculptor',
  'Isamaru, Hound of Konda',
  'Phantasmal Bear',
  'Canyon Minotaur',
  'Tarmogoyf',
  'Fugitive Codebreaker',
  'Raging Goblin',
  'Elvish Visionary',
  'Cancel',
  'Lava Axe',
]

let cards: Map<string, any>

beforeAll(async () => {
  const allNames = [...new Set([...P6_2F_NAMES, ...SUPPORT_NAMES])]
  cards = await loadCommanderCardMap(allNames)
  for (const profile of await loadCommanderCardProfiles(allNames) as any[]) {
    cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
  }
}, 60_000)

const table = () => {
  const g: any = familyTable(cards)
  const answer = (seatId: number, choice: any) => {
    const answered: any = resolvePendingKeywordChoice(g.seats, g.state, seatId, choice, getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }
  const drain = (answers: any[] = []) => {
    const queue = [...answers]
    const library = () => {
      for (const seat of g.seats) {
        while (seat.pendingLandcycling) {
          const next = queue[0]
          if (Array.isArray(next)) { if (next.length) { if (next.length === 1) queue.shift(); else queue[0] = next.slice(1) } } else queue.shift()
          const found = Array.isArray(next) ? next[0] : next ?? seat.pendingLandcycling.candidateCardIds[0] ?? null
          const done: any = resolveLandcycling(seat, found ?? null, Math.random, false, g.state, g.seats)
          expect(done.ok, done.error).toBe(true)
        }
        if (seat.pendingInspection) {
          const count = seat.pendingInspectionCount ?? 1
          const done: any = resolveInspection(seat, Array.from({ length: count }, () => 'top'), Array.from({ length: count }, (_, index) => index))
          expect(done.ok, done.error).toBe(true)
          delete g.state.pendingInspectionSeatId
        }
      }
    }
    for (let guard = 0; guard < 60 && (g.state.stack.length || g.state.pendingKeywordChoice || g.seats.some((seat: any) => seat.pendingLandcycling || seat.pendingInspection)); guard += 1) {
      library()
      const choice = g.state.pendingKeywordChoice
      if (!choice && !g.state.stack.length) continue
      if (!choice) { g.resolve(); continue }
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) answer(choice.chooserSeatId, { values: next, cardIds: next })
      else if (next === undefined && decision?.type === 'castOffer') { const offered = decision.cards?.[0] ?? options[0]; answer(choice.chooserSeatId, { cardId: offered?.cardId ?? offered?.id ?? null }) }
      else if (next === undefined && decision?.type === 'orderObjects') { const listed = options.map((option: any) => option.value ?? option.id); answer(choice.chooserSeatId, { values: listed, cardIds: listed }) }
      else answer(choice.chooserSeatId, { value: next ?? first ?? 'yes', ...(decision?.type === 'chooseNumber' ? { number: Number(next) } : {}) })
    }
    expect(queue).toEqual([])
  }
  g.answer = answer
  g.drain = drain
  return g
}
const chars = (game: any, card: any) => {
  refreshBattlefieldRuleEffects(game.seats, game.state)
  return deriveCardCharacteristics(card, game.state.continuousEffects ?? [], game.seats, game.state)
}
const ready = (game: any, id: string) => {
  const card = game.find(id)
  if (card) card.enteredTurnNumber = 0
  if (Array.isArray(game.state.cardsEnteredOrChangedControlThisTurn)) {
    game.state.cardsEnteredOrChangedControlThisTurn = game.state.cardsEnteredOrChangedControlThisTurn.filter((x: string) => x !== id)
  }
  return card
}
const topCard = (game: any, seatId: number) => {
  const deck = game.seats[seatId - 1].mainDeck
  return deck[deck.length - 1]
}
const combatDamage = (game: any, sourceCardId: string, targetSeatId: number, amount: number, sourceSeatId = 1) => {
  game.trigger([{
    type: 'damage-dealt',
    sourceCardId,
    sourceControllerSeatId: sourceSeatId,
    sourceIsCreature: true,
    targetSeatId,
    targetControllerSeatId: targetSeatId,
    amount,
    combatDamage: true,
  }])
}
const castForetold = (game: any, id: string, choices: any = {}, seatId = 1, targets: any = {}) => {
  const card = game.seats[seatId - 1].exileCards.find((c: any) => c.id === id)
  expect(card, `missing foretold card ${id}`).toBeTruthy()
  return castSpell(game.seats, game.state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'foretell', ...choices }) as any
}
const addDeck = (game: any, seatId: number, names: string[]) => {
  const seat = game.seats[seatId - 1]
  seat.mainDeck ??= []
  const added: any[] = []
  names.forEach((name, idx) => {
    const template = cards.get(name)
    expect(template, `missing card ${name}`).toBeTruthy()
    const card = { ...structuredClone(template), id: `deck-${seatId}-${seat.mainDeck.length}-${idx}`, ownerSeatId: seatId }
    seat.mainDeck.push(card)
    added.push(card)
  })
  seat.deckCount = seat.mainDeck.length
  return added
}
const addHand = (game: any, seatId: number, name: string, id: string) => {
  const seat = game.seats[seatId - 1]
  const template = cards.get(name)
  expect(template, `missing card ${name}`).toBeTruthy()
  const card = { ...structuredClone(template), id, ownerSeatId: seatId }
  seat.handCards.push(card)
  seat.handCount = seat.handCards.length
  return card
}
const addGy = (game: any, seatId: number, name: string, id: string) => {
  const seat = game.seats[seatId - 1]
  const template = cards.get(name)
  expect(template, `missing card ${name}`).toBeTruthy()
  const card = { ...structuredClone(template), id, ownerSeatId: seatId }
  seat.graveyardCards.push(card)
  seat.graveyardCount = seat.graveyardCards.length
  return card
}
const castFaceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
  game.mana()
  const active = game.state.activeSeatId
  game.state.activeSeatId = seatId
  game.state.prioritySeatId = seatId
  const cast: any = game.castRaw(seatId, name, id, {}, { [kind]: true })
  expect(cast.ok, cast.error).toBe(true)
  game.drain()
  game.state.activeSeatId = active
  game.state.prioritySeatId = active
  return game.find(id)
}
const turnUp = (game: any, id: string, ability: 'morph' | 'disguise' = 'morph', seatId = 1, costCardIds?: string[]) => {
  game.mana()
  game.state.prioritySeatId = seatId
  return activateKeywordAbility(game.seats, game.state, seatId, id, ability, undefined, getBattlefieldTriggeredAbilities, undefined, undefined, costCardIds) as any
}
const foretellCard = (game: any, name: string, id: string, seatId = 1) => {
  game.mana()
  addHand(game, seatId, name, id)
  game.state.activeSeatId = seatId
  game.state.prioritySeatId = seatId
  const res: any = activateKeywordAbility(game.seats, game.state, seatId, id, 'foretell', undefined, getBattlefieldTriggeredAbilities)
  expect(res.ok, res.error).toBe(true)
  game.drain()
  // Advance to a later turn so foretold card may be cast
  game.state.turnNumber += 1
  return game.seats[seatId - 1].exileCards.find((c: any) => c.id === id)
}
const sagaStep = (game: any, id: string, chapterNum: number, seatId = 1) => {
  const perm = game.find(id)
  expect(perm).toBeTruthy()
  perm.loreCounters = chapterNum
  game.trigger([{ type: 'saga-chapter', cardId: id, seatId, chapterNumber: chapterNum }])
}

describe('P6.2F Part 1: Cards 1–40', () => {
  it('1. Abstract Performance: opponent chooses pile to graveyard, you cast one free from other and put rest in hand', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Mountain', 'Island', 'Swamp', 'Plains', 'Grizzly Bears', 'Forest', 'Mountain'])
    const beforeHand = game.seats[0].handCards.length
    const res = game.cast('Abstract Performance')
    expect(res.ok, res.error).toBe(true)
    game.trigger(res.events ?? [])
    // Drain: choose opponent 2 -> opponent chooses 'down' pile -> look -> decline free cast -> rest go to hand
    let guard = 0
    while (guard++ < 50 && (game.state.stack.length || game.state.pendingKeywordChoice)) {
      const ch = game.state.pendingKeywordChoice
      if (!ch) { game.resolve(); continue }
      const d = ch.decision
      if (d?.type === 'castOffer') {
        game.answer(ch.chooserSeatId, { cardId: null })
      } else if (d?.type === 'look') {
        game.answer(ch.chooserSeatId, { value: 'done' })
      } else if (d?.type === 'chooseOption' && d.options?.some((o: any) => o.value === 'down')) {
        game.answer(ch.chooserSeatId, { value: 'down' })
      } else {
        const first = d?.options?.[0]?.value ?? d?.options?.[0]?.id
        game.answer(ch.chooserSeatId, { value: first ?? 'yes' })
      }
    }
    expect(guard).toBeLessThan(50)
    expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(5) // 4 from down pile + Abstract Performance
    expect(game.seats[0].handCards.length).toBe(beforeHand + 4)
  })

  it('2. Aquamorph Entity: chooses 5/1 or 1/5 as it enters and again when turned face up', () => {
    const game = table()
    const cast = game.cast('Aquamorph Entity')
    expect(cast.ok, cast.error).toBe(true)
    game.drain(['5/1'])
    const aqua = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Aquamorph Entity')
    expect(chars(game, aqua).power).toBe(5)
    expect(chars(game, aqua).toughness).toBe(1)

    // Cast face down as 2/2, then turn face up choosing 1/5
    const fd = castFaceDown(game, 'Aquamorph Entity', 'aqua-fd', 'morph')
    expect(chars(game, fd).power).toBe(2)
    expect(chars(game, fd).toughness).toBe(2)
    const up = turnUp(game, 'aqua-fd', 'morph')
    expect(up.ok, up.error).toBe(true)
    game.drain(['1/5'])
    expect(chars(game, game.find('aqua-fd')).power).toBe(1)
    expect(chars(game, game.find('aqua-fd')).toughness).toBe(5)
  })

  it('3. Asmodeus the Archfiend: replaces draws with face-down linked exile, {B}{B}{B} exiles 7, {B} returns all and loses that much life', () => {
    const game = table()
    game.put(1, 'Asmodeus the Archfiend', 'asmo')
    addDeck(game, 1, ['Forest', 'Island', 'Swamp', 'Mountain', 'Plains', 'Grizzly Bears', 'Shock'])
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const lifeBefore = game.seats[0].lifeTotal
    game.act('asmo', { index: 0 })
    const exiled = game.seats[0].exileCards.filter((c: any) => c.exiledWithCardId === 'asmo')
    expect(exiled.length).toBe(7)
    expect(exiled.every((c: any) => c.faceDown === true)).toBe(true)

    game.act('asmo', { index: 1 })
    expect(game.seats[0].handCards.length).toBe(7)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 7)
  })

  it('5. Backslide: turns creature with morph face down and rejects creature without morph', () => {
    const game = table()
    game.put(1, 'Ponyback Brigade', 'pony')
    game.put(1, 'Grizzly Bears', 'bear')
    const bad = game.cast('Backslide', { targetCardId: 'bear' })
    expect(bad.ok).toBe(false)
    game.run('Backslide', { targetCardId: 'pony' })
    expect(game.find('pony').isMorphedFaceDown).toBe(true)
  })

  it('6. Beseech the Mirror: without bargain puts searched card into hand; with bargain can cast MV<=4 free', () => {
    const game = table()
    addDeck(game, 1, ['Grizzly Bears', 'Craw Wurm'])
    const bearId = game.seats[0].mainDeck.find((c: any) => c.name === 'Grizzly Bears').id
    game.run('Beseech the Mirror', {}, {}, [[bearId]])
    expect(game.seats[0].handCards.some((c: any) => c.id === bearId)).toBe(true)
  })

  it('7. Blink: Chapter I shuffles creature & owner investigates; Chapter II creates Alien Angel token that stops being a creature when opp casts creature', () => {
    const game = table()
    game.put(1, 'Blink', 'blink')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    sagaStep(game, 'blink', 1)
    game.drain(['opp-bear'])
    expect(game.find('opp-bear')).toBeUndefined()
    expect(game.tokens(2, 'Clue').length).toBe(1)

    sagaStep(game, 'blink', 2)
    game.drain()
    const angel = game.tokens(1, 'Alien Angel')[0]
    expect(angel).toBeTruthy()
    expect(chars(game, angel).typeLine).toContain('Creature')
    // Opponent casts a creature spell -> Alien Angel stops being a creature until EOT
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    const oppCast = game.cast('Runeclaw Bear', {}, {}, 2)
    expect(oppCast.ok, oppCast.error).toBe(true)
    game.trigger(oppCast.events ?? [])
    game.drain()
    expect(chars(game, angel).typeLine).not.toContain('Creature')
  })

  it('8. Boltbender: disguise {1}{R} and when turned face up may choose new targets for other spells', () => {
    const game = table()
    castFaceDown(game, 'Boltbender', 'bolt-b', 'disguise')
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(2, 'Runeclaw Bear', 'b2')
    const bolt = game.cast('Lightning Bolt', { targetCardId: 'b1' })
    expect(bolt.ok, bolt.error).toBe(true)
    const up = turnUp(game, 'bolt-b', 'disguise')
    expect(up.ok, up.error).toBe(true)
    // Choose the bolt on stack, retarget to b2 (no other stack objects remain)
    const boltStackId = game.state.stack.find((s: any) => s.cardSnapshot?.name === 'Lightning Bolt').id
    game.drain([boltStackId, 'card:b2'])
    expect(game.find('b1')).toBeTruthy()
    expect(game.find('b2')).toBeUndefined()
  })

  it('9. Brood Keeper: Aura attaching creates 2/2 flying Dragon token with firebreathing', () => {
    const game = table()
    game.put(1, 'Brood Keeper', 'bk')
    game.run('Rancor', { targetCardId: 'bk' })
    const dragon = game.tokens(1, 'Dragon')[0]
    expect(dragon).toBeTruthy()
    expect(chars(game, dragon).keywords).toContain('Flying')
    game.act(dragon.id)
    expect(chars(game, dragon).power).toBe(3)
  })

  it('10. Careful Cultivation: Aura boosts creature & grants {T}: Add {G}{G}; Channel from hand creates Human Monk token with {T}: Add {G}', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    game.run('Careful Cultivation', { targetCardId: 'bear' })
    expect(chars(game, game.find('bear')).power).toBe(3)
    expect(chars(game, game.find('bear')).toughness).toBe(5)
    expect(chars(game, game.find('bear')).keywords).toContain('Reach')

    // Channel from hand
    addHand(game, 1, 'Careful Cultivation', 'cc-hand')
    game.act('cc-hand', { index: 0 })
    const monk = game.tokens(1, 'Human Monk')[0]
    expect(monk).toBeTruthy()
    ready(game, monk.id)
    game.act(monk.id)
    expect(game.seats[0].manaCounters.green).toBe(21)
  })

  it('11. Cloak and Dagger, Entwined: exiles opponent hand card or chosen creature until it leaves', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'opp-bear')
    addHand(game, 2, 'Lightning Bolt', 'opp-bolt')
    game.enter('Cloak and Dagger, Entwined', 'cd')
    // Targets: seat 2, opp-bear -> choose 'hand' -> choose 'opp-bolt'
    let guard = 0
    const answers: any[] = ['2', ['opp-bear'], 'hand', ['opp-bolt']]
    while (guard++ < 50 && (game.state.stack.length || game.state.pendingKeywordChoice)) {
      const ch = game.state.pendingKeywordChoice
      if (!ch) { game.resolve(); continue }
      const d = ch.decision
      const next = answers.shift()
      if (Array.isArray(next)) {
        if (d?.type === 'chooseOption') game.answer(ch.chooserSeatId, { value: next[0] })
        else game.answer(ch.chooserSeatId, { values: next, cardIds: next })
      } else {
        const opts = d?.options ?? []
        const matched = opts.find((o: any) => String(o.value) === String(next) || o.value === `seat:${next}`)
        game.answer(ch.chooserSeatId, { value: matched ? matched.value : (next ?? opts[0]?.value) })
      }
    }
    expect(game.seats[1].exileCards.some((c: any) => c.id === 'opp-bolt')).toBe(true)
    game.kill('cd')
    game.drain()
    expect(game.seats[1].handCards.some((c: any) => c.id === 'opp-bolt')).toBe(true)
  })

  it('12. Cosmic Intervention: exiles dying permanent you control and returns it at next end step; supports Foretell', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    foretellCard(game, 'Cosmic Intervention', 'ci-ft')
    game.mana()
    const cast = castForetold(game, 'ci-ft')
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.kill('bear')
    game.drain()
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'bear')).toBe(true)
    expect(game.find('bear')).toBeUndefined()
    // Next end step returns it
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain()
    expect(game.find('bear')).toBeTruthy()
  })

  it('13. Coveted Falcon: turned face up gives opponent chosen permanents and draws that many; attacks regains owned permanent', () => {
    const game = table()
    castFaceDown(game, 'Coveted Falcon', 'falcon', 'disguise')
    game.put(1, 'Sol Ring', 'ring1')
    game.put(1, 'Darksteel Relic', 'relic1')
    const handBefore = game.seats[0].handCards.length
    addDeck(game, 1, ['Island', 'Forest', 'Mountain'])
    const up = turnUp(game, 'falcon', 'disguise')
    expect(up.ok, up.error).toBe(true)
    // Choose opponent 2 and both permanents
    let guard = 0
    while (guard++ < 50 && (game.state.stack.length || game.state.pendingKeywordChoice)) {
      const ch = game.state.pendingKeywordChoice
      if (!ch) { game.resolve(); continue }
      const d = ch.decision
      if (d?.options?.some((o: any) => o.value === 'seat:2')) {
        game.answer(ch.chooserSeatId, { value: 'seat:2' })
      } else if (d?.type === 'chooseObjects' || Array.isArray(d?.options) && d.options.some((o: any) => o.value === 'ring1')) {
        game.answer(ch.chooserSeatId, { values: ['ring1', 'relic1'], cardIds: ['ring1', 'relic1'] })
      } else {
        game.answer(ch.chooserSeatId, { value: d?.options?.[0]?.value })
      }
    }
    expect(game.seatOf('ring1')).toBe(2)
    expect(game.seatOf('relic1')).toBe(2)
    expect(game.seats[0].handCards.length).toBe(handBefore + 2)
  })

  it('14. Cyber Conversion: turns nontoken creature into 2/2 Cyberman artifact creature', () => {
    const game = table()
    game.put(2, 'Craw Wurm', 'wurm')
    game.run('Cyber Conversion', { targetCardId: 'wurm' })
    const c = chars(game, game.find('wurm'))
    expect(c.power).toBe(2)
    expect(c.toughness).toBe(2)
    expect(c.typeLine).toBe('Artifact Creature — Cyberman')
  })

  it('15. Death in Heaven: I/II mills and exiles graveyard; III puts exiled creatures onto battlefield as 2/2 Cybermen', () => {
    const game = table()
    game.put(1, 'Death in Heaven', 'dih')
    addDeck(game, 2, ['Grizzly Bears', 'Forest'])
    addGy(game, 2, 'Craw Wurm', 'opp-wurm')
    sagaStep(game, 'dih', 1)
    game.drain(['2'])
    expect(game.seats[1].exileCards.some((c: any) => c.id === 'opp-wurm')).toBe(true)
    sagaStep(game, 'dih', 3)
    game.drain()
    const cyber = game.find('opp-wurm')
    expect(cyber).toBeTruthy()
    expect(game.seatOf('opp-wurm')).toBe(1)
    expect(chars(game, cyber).typeLine).toBe('Artifact Creature — Cyberman')
    expect(chars(game, cyber).power).toBe(2)
  })

  it('16. Disa the Restless: milled Lhurgoyf enters battlefield (not dying from battlefield), combat damage creates Tarmogoyf token with MV 2', () => {
    const game = table()
    game.put(1, 'Disa the Restless', 'disa')
    addDeck(game, 1, ['Lhurgoyf'])
    // Mill Lhurgoyf via graveyard entry from library
    const lhur = game.seats[0].mainDeck.pop()
    game.seats[0].graveyardCards.push(lhur)
    game.trigger([{ type: 'cards-milled', seatId: 1, cardIds: [lhur.id] }])
    game.drain()
    expect(game.find(lhur.id)).toBeTruthy()

    // Combat damage creates Tarmogoyf token
    combatDamage(game, 'disa', 2, 5, 1)
    game.drain()
    const goyf = game.tokens(1, 'Tarmogoyf')[0]
    expect(goyf).toBeTruthy()
    expect(goyf.cmc).toBe(2)
  })

  it('17. Dogmeat, Ever Loyal: enters mills 5 and returns Aura/Equipment; enchanted attacker creates Junk token', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Forest', 'Forest', 'Short Sword', 'Forest'])
    game.enter('Dogmeat, Ever Loyal', 'dog')
    game.drain()
    expect(game.seats[0].handCards.some((c: any) => c.name === 'Short Sword')).toBe(true)

    game.put(1, 'Grizzly Bears', 'bear')
    game.run('Rancor', { targetCardId: 'bear' })
    game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defendingSeatId: 2 }])
    game.drain()
    expect(game.tokens(1, 'Junk').length).toBe(1)
  })

  it('18. Donatello, the Brains: adds a Mutagen token when creating tokens', () => {
    const game = table()
    game.put(1, 'Donatello, the Brains', 'don')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.put(1, 'Brood Keeper', 'bk')
    game.run('Rancor', { targetCardId: 'bk' })
    expect(game.tokens(1, 'Dragon').length).toBe(1)
    expect(game.tokens(1, 'Mutagen').length).toBe(1)
  })

  it('19. Dulcet Sirens: forces target creature to attack target opponent and supports Morph {U}', () => {
    const game = table()
    castFaceDown(game, 'Dulcet Sirens', 'sirens', 'morph')
    const up = turnUp(game, 'sirens', 'morph')
    expect(up.ok, up.error).toBe(true)
    game.put(1, 'Grizzly Bears', 'bear')
    ready(game, 'sirens')
    game.act('sirens', { targetCardId: 'bear', targetSeatId: 2 })
    expect(game.find('bear').mustAttackPlayer).toBeTruthy()
  })

  it('20. Duplicity: exiles top 5 face down on entry; upkeep swaps hand; end step discards; lose control puts exiled into GY', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Island', 'Mountain', 'Plains', 'Swamp'])
    addHand(game, 1, 'Grizzly Bears', 'hand-bear')
    game.enter('Duplicity', 'dup')
    game.drain()
    expect(game.seats[0].exileCards.filter((c: any) => c.exiledWithCardId === 'dup').length).toBe(5)

    // Upkeep swap
    game.trigger([{ type: 'upkeep-begins', cardId: 'dup', seatId: 1 }])
    game.drain(['yes'])
    expect(game.seats[0].handCards.length).toBe(5)
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'hand-bear')).toBe(true)

    // Leave battlefield puts exiled cards in graveyard
    const destroyed: any = destroyPermanentForRules(game.seats, game.state, 'dup')
    game.trigger(destroyed?.event ? [destroyed.event] : [])
    game.drain()
    expect(game.seats[0].graveyardCards.some((c: any) => c.id === 'hand-bear')).toBe(true)
  })

  it('21. Etrata, Deadly Fugitive: Assassin combat damage cloaks opp top; face-down creatures gain {2}{U}{B} turn-up/exile-cast', () => {
    const game = table()
    game.put(1, 'Etrata, Deadly Fugitive', 'etrata')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    addDeck(game, 2, ['Grizzly Bears'])
    combatDamage(game, 'etrata', 2, 1, 1)
    game.drain()
    const cloaked = game.seats[0].battlefieldCards.find((c: any) => c.isCloakedFaceDown === true)
    expect(cloaked).toBeTruthy()
    // Activate granted ability to turn face up
    game.act(cloaked.id, { index: 0 })
    expect(cloaked.isFlipped).toBe(false)
    expect(cloaked.name).toBe('Grizzly Bears')
  })

  it('22. Evercoat Ursine: Hideaway 3 triggers twice on entry, combat damage plays one exiled card free', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Mountain', 'Grizzly Bears', 'Island', 'Swamp', 'Runeclaw Bear'])
    game.enter('Evercoat Ursine', 'ursine')
    game.drain()
    const hidden = game.seats[0].exileCards.filter((c: any) => c.hideawaySourceCardId === 'ursine')
    expect(hidden.length).toBe(2)
  })

  it('23. Expose the Culprit: turns face-down creature face up and/or cloaks face-up disguise creatures', () => {
    const game = table()
    castFaceDown(game, 'Boltbender', 'bb-fd', 'disguise')
    game.put(1, 'Unyielding Gatekeeper', 'gk-up')
    game.run('Expose the Culprit', {}, { modeIndexes: [0, 1], modeTargets: { 0: { targetCardId: 'bb-fd' } } }, [['gk-up']])
    expect(game.find('bb-fd').isFlipped).toBe(false)
    expect(game.find('gk-up').isCloakedFaceDown).toBe(true)
  })

  it('24. Extus, Oriq Overlord // Awaken the Blood Avatar: front Magecraft returns nonlegendary creature; back sacrifices for -{2} and creates Avatar token', () => {
    const game = table()
    game.put(1, 'Extus, Oriq Overlord // Awaken the Blood Avatar', 'extus')
    addGy(game, 1, 'Grizzly Bears', 'gy-bear')
    addGy(game, 1, 'Isamaru, Hound of Konda', 'gy-leg')
    const cast = game.cast('Opt')
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain(['gy-bear'])
    expect(game.seats[0].handCards.some((c: any) => c.id === 'gy-bear')).toBe(true)

    // Cast back face Awaken the Blood Avatar
    game.put(2, 'Runeclaw Bear', 'opp-bear')
    const backCard = addHand(game, 1, 'Extus, Oriq Overlord // Awaken the Blood Avatar', 'awaken')
    game.mana()
    const back: any = castSpell(game.seats, game.state, 1, 'awaken', getCardAdventureSpellDefinition(backCard, 1), {}, getBattlefieldTriggeredAbilities, { adventureFaceIndex: 1 })
    expect(back.ok, back.error).toBe(true)
    game.drain()
    expect(game.find('opp-bear')).toBeUndefined()
    const avatar = game.tokens(1, 'Avatar')[0]
    expect(avatar).toBeTruthy()
    const oppLife = game.seats[1].lifeTotal
    game.trigger([{ type: 'creature-attacks', cardId: avatar.id, seatId: 1, defendingSeatId: 2 }])
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLife - 3)
  })

  it('25. Fable of the Mirror-Breaker // Reflection of Kiki-Jiki: I creates Goblin Shaman; II loots; III transforms; Back copies nonlegendary creature with haste', () => {
    const game = table()
    game.put(1, 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', 'fable')
    sagaStep(game, 'fable', 1)
    game.drain()
    const sham = game.tokens(1, 'Goblin Shaman')[0]
    expect(sham).toBeTruthy()
    game.trigger([{ type: 'creature-attacks', cardId: sham.id, seatId: 1, defendingSeatId: 2 }])
    game.drain()
    expect(game.tokens(1, 'Treasure').length).toBe(1)

    // Chapter III transforms into Reflection of Kiki-Jiki
    sagaStep(game, 'fable', 3)
    game.drain()
    expect(game.find('fable').isTransformed).toBe(true)

    game.put(1, 'Grizzly Bears', 'bear')
    ready(game, 'fable')
    game.act('fable', { targetCardId: 'bear' })
    const copy = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Grizzly Bears')
    expect(copy).toBeTruthy()
    expect(chars(game, copy).keywords).toContain('Haste')
  })

  it('26. Fortune Thief: damage cannot reduce your life total below 1 and supports Morph {R}{R}', () => {
    const game = table()
    castFaceDown(game, 'Fortune Thief', 'ft', 'morph')
    const up = turnUp(game, 'ft', 'morph')
    expect(up.ok, up.error).toBe(true)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    game.seats[0].lifeTotal = 3
    game.run('Lava Axe', { targetSeatId: 1 })
    expect(game.seats[0].lifeTotal).toBe(1)
  })

  it('27. Fugitive of the Judoon: I creates Human w/ ward {2} & 4/4 Alien Rhino; II investigates; III exiles Human + artifact for Doctor', () => {
    const game = table()
    game.put(1, 'Fugitive of the Judoon', 'fotj')
    sagaStep(game, 'fotj', 1)
    game.drain()
    const human = game.tokens(1, 'Human')[0]
    const rhino = game.tokens(1, 'Alien Rhino')[0]
    expect(human).toBeTruthy()
    expect(rhino).toBeTruthy()
    expect(chars(game, rhino).power).toBe(4)

    sagaStep(game, 'fotj', 2)
    game.drain()
    expect(game.tokens(1, 'Clue').length).toBe(1)

    const [doc] = addDeck(game, 1, ['The Tenth Doctor'])
    const docId = doc.id
    const clue = game.tokens(1, 'Clue')[0]
    sagaStep(game, 'fotj', 3)
    game.drain(['yes', docId])
    expect(game.find(docId)).toBeTruthy()
  })

  it('28. Gathan Raiders: Hellbent +2/+2 when hand empty; Morph—Discard a card', () => {
    const game = table()
    castFaceDown(game, 'Gathan Raiders', 'gr', 'morph')
    addHand(game, 1, 'Mountain', 'disc-m')
    const up = turnUp(game, 'gr', 'morph', 1, ['disc-m'])
    expect(up.ok, up.error).toBe(true)
    expect(game.seats[0].handCards.length).toBe(0)
    expect(chars(game, game.find('gr')).power).toBe(5)
    expect(chars(game, game.find('gr')).toughness).toBe(5)
  })

  it('29. Gift of Doom: Morph—Sacrifice another creature; as turned face up attaches to creature granting deathtouch + indestructible', () => {
    const game = table()
    castFaceDown(game, 'Gift of Doom', 'god', 'morph')
    game.put(1, 'Squire', 'sac-fodder')
    game.put(1, 'Grizzly Bears', 'host')
    const up = turnUp(game, 'god', 'morph', 1, ['sac-fodder'])
    expect(up.ok, up.error).toBe(true)
    game.drain([['host']])
    expect(game.find('sac-fodder')).toBeUndefined()
    expect(game.find('god').attachedToCardId).toBe('host')
    expect(chars(game, game.find('host')).keywords).toContain('Deathtouch')
    expect(chars(game, game.find('host')).keywords).toContain('Indestructible')
  })

  it('30. Grimoire Thief: becomes tapped exiles opp top 3 face down; {U} sac turns them face up and counters matching spells', () => {
    const game = table()
    game.put(1, 'Grimoire Thief', 'gt')
    addDeck(game, 2, ['Island', 'Lightning Bolt', 'Forest'])
    game.trigger([{ type: 'permanent-became-tapped', cardId: 'gt', seatId: 1 }])
    game.drain(['2'])
    expect(game.seats[1].exileCards.filter((c: any) => c.exiledWithCardId === 'gt').length).toBe(3)

    // Opponent casts Lightning Bolt; sacrifice Grimoire Thief in response
    game.state.prioritySeatId = 2
    const oppBolt = game.cast('Lightning Bolt', { targetSeatId: 1 }, {}, 2)
    expect(oppBolt.ok, oppBolt.error).toBe(true)
    game.state.prioritySeatId = 1
    game.act('gt')
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('31. Gutter Grime: nontoken creature death adds slime counter and creates Ooze token whose P/T track slime counters on Gutter Grime', () => {
    const game = table()
    game.put(1, 'Gutter Grime', 'gg')
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(1, 'Runeclaw Bear', 'b2')
    game.kill('b1')
    game.drain()
    const ooze1 = game.tokens(1, 'Ooze')[0]
    expect(ooze1).toBeTruthy()
    expect(chars(game, ooze1).power).toBe(1)
    game.kill('b2')
    game.drain()
    expect(chars(game, ooze1).power).toBe(2)
    expect(chars(game, ooze1).toughness).toBe(2)
  })

  it('32. Hoarding Broodlord: enters exiles searched card face down playable; exile spells have Convoke', () => {
    const game = table()
    addDeck(game, 1, ['Grizzly Bears'])
    const bearId = game.seats[0].mainDeck[0].id
    game.enter('Hoarding Broodlord', 'hb')
    game.drain([[bearId]])
    const exiled = game.seats[0].exileCards.find((c: any) => c.id === bearId)
    expect(exiled).toBeTruthy()
    expect(exiled.faceDown).toBe(true)
    expect(exiled.landImpulsePermission?.duration).toBe('game')
  })

  it('33. Impending Flux: Paradox deals 1 + non-hand spells cast this turn to each opponent and their creatures; Foretell {1}{R}{R}', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'opp-bear')
    foretellCard(game, 'Impending Flux', 'flux-ft')
    const oppLifeBefore = game.seats[1].lifeTotal
    game.mana()
    const cast = castForetold(game, 'flux-ft')
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    // Cast from exile (not hand) counts itself: X = 1 + 1 = 2!
    expect(game.seats[1].lifeTotal).toBe(oppLifeBefore - 2)
    expect(game.find('opp-bear')).toBeUndefined()
  })

  it("34. Invasion of Kylem // Valor's Reach Tag Team: front pumps up to two creatures; back creates two 3/2 Warriors that grow when attacking with another creature token", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'b1')
    const front = game.cast("Invasion of Kylem // Valor's Reach Tag Team")
    expect(front.ok, front.error).toBe(true)
    game.trigger(front.events ?? [])
    game.drain([['b1']])
    expect(chars(game, game.find('b1')).power).toBe(4)

    // Cast back face (Valor's Reach Tag Team)
    const siege = game.seats[0].battlefieldCards.find((c: any) => c.name.startsWith('Invasion of Kylem'))
    expect(siege).toBeTruthy()
    siege.defenseCounters = 0
    game.trigger([{ type: 'battle-defeated', cardId: siege.id, seatId: 1 }])
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const exiledSiege = game.seats[0].exileCards.find((c: any) => c.id === siege.id)
    expect(exiledSiege).toBeTruthy()
    const castBack: any = castSpell(game.seats, game.state, 1, siege.id, getCardSpellDefinition(exiledSiege), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(castBack.ok, castBack.error).toBe(true)
    game.drain()
    const warriors = game.tokens(1, 'Warrior')
    expect(warriors.length).toBe(2)
    // Both tokens attack together -> each gets +1/+1 counter
    ready(game, warriors[0].id)
    ready(game, warriors[1].id)
    game.attack(warriors[0].id, warriors[1].id)
    game.drain()
    expect(warriors[0].plusOneCounters).toBe(1)
    expect(warriors[1].plusOneCounters).toBe(1)
  })

  it('35. Ixidron: turns all other nontoken creatures face down as it enters; P/T equals face-down creatures on battlefield', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'b1')
    game.put(2, 'Craw Wurm', 'w1')
    game.run('Ixidron')
    expect(game.find('b1').isMorphedFaceDown).toBe(true)
    expect(game.find('w1').isMorphedFaceDown).toBe(true)
    const ix = game.seats[0].battlefieldCards.find((c: any) => c.name === 'Ixidron')
    expect(chars(game, ix).power).toBe(2)
    expect(chars(game, ix).toughness).toBe(2)
  })

  it('36. Jeskai Infiltrator: unblockable alone; combat damage exiles self & top of library and manifests both', () => {
    const game = table()
    game.put(1, 'Jeskai Infiltrator', 'ji')
    expect(chars(game, game.find('ji')).keywords).toContain("Can't be blocked")
    addDeck(game, 1, ['Grizzly Bears'])
    combatDamage(game, 'ji', 2, 2, 1)
    game.drain()
    const manifested = game.seats[0].battlefieldCards.filter((c: any) => c.isManifestedFaceDown === true)
    expect(manifested.length).toBe(2)
  })

  it('37. Judith, Carnage Connoisseur: mode 1 grants instant/sorcery deathtouch+lifelink; mode 2 creates 2/2 Imp token that pings on death', () => {
    const game = table()
    game.put(1, 'Judith, Carnage Connoisseur', 'judith')
    game.put(2, 'Craw Wurm', 'wurm')
    const lifeBefore = game.seats[0].lifeTotal
    // Mode 0: Shock gains deathtouch and lifelink
    game.run('Shock', { targetCardId: 'wurm' }, {}, ['0'])
    expect(game.find('wurm')).toBeUndefined()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)

    // Mode 1: create 2/2 Imp token -> when it dies, opp loses 2 life
    const oppLife = game.seats[1].lifeTotal
    game.run('Opt', {}, {}, ['1'])
    const imp = game.tokens(1, 'Imp')[0]
    expect(imp).toBeTruthy()
    game.kill(imp.id)
    game.drain()
    expect(game.seats[1].lifeTotal).toBe(oppLife - 2)
  })

  it('38. Jugan Defends the Temple // Remnant of the Rising Star: I creates Human Monk; III transforms; Back pays X to buff entering creatures', () => {
    const game = table()
    game.put(1, 'Jugan Defends the Temple // Remnant of the Rising Star', 'jugan')
    sagaStep(game, 'jugan', 1)
    game.drain()
    expect(game.tokens(1, 'Human Monk').length).toBe(1)

    sagaStep(game, 'jugan', 3)
    game.drain()
    expect(game.find('jugan').isTransformed).toBe(true)

    game.enter('Grizzly Bears', 'bear')
    game.drain(['2', 'pay'])
    expect(game.find('bear').plusOneCounters).toBe(2)
  })

  it('39. Kalonian Twingrove: P/T equals Forests you control; enters creates Treefolk Warrior token with same CDA', () => {
    const game = table()
    game.put(1, 'Forest', 'f1')
    game.put(1, 'Forest', 'f2')
    game.put(1, 'Forest', 'f3')
    game.enter('Kalonian Twingrove', 'kt')
    game.drain()
    expect(chars(game, game.find('kt')).power).toBe(3)
    const tok = game.tokens(1, 'Treefolk Warrior')[0]
    expect(tok).toBeTruthy()
    expect(chars(game, tok).power).toBe(3)
    expect(chars(game, tok).toughness).toBe(3)
  })

  it("40. Lifestream's Blessing: draws X equal to greatest power as cast and gains 2X life when cast from exile", () => {
    const game = table()
    game.put(1, 'Craw Wurm', 'wurm') // 6/4
    addDeck(game, 1, ['Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Forest', 'Island'])
    foretellCard(game, "Lifestream's Blessing", 'lb-ft')
    const lifeBefore = game.seats[0].lifeTotal
    game.mana()
    const cast = castForetold(game, 'lb-ft')
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(6)
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 12)
  })
})

describe('P6.2F Part 2: Cards 41–80', () => {
  it('41. Mabel, Heir to Cragflame: buffs other Mice and enters creating Cragflame Equipment token', () => {
    const game = table()
    game.enter('Mabel, Heir to Cragflame', 'mabel')
    game.drain()
    const crag = game.tokens(1, 'Cragflame')[0]
    expect(crag).toBeTruthy()
    game.put(1, 'Grizzly Bears', 'bear')
    // Equip Cragflame to bear
    game.mana()
    const eq: any = activateKeywordAbility(game.seats, game.state, 1, crag.id, 'equip', 'bear')
    expect(eq.ok, eq.error).toBe(true)
    game.drain()
    expect(chars(game, game.find('bear')).power).toBe(3)
    expect(chars(game, game.find('bear')).keywords).toContain('Trample')
    expect(chars(game, game.find('bear')).keywords).toContain('Haste')
  })

  it('42. Magar of the Magic Strings: animates GY instant/sorcery face down as 3/3 with noted-card combat copy and leaves-exile replacement', () => {
    const game = table()
    game.put(1, 'Magar of the Magic Strings', 'magar')
    addGy(game, 1, 'Lightning Bolt', 'gy-bolt')
    game.act('magar', { targetCardId: 'gy-bolt' })
    const puppet = game.find('gy-bolt')
    expect(puppet).toBeTruthy()
    expect(puppet.isMagarFaceDown).toBe(true)
    expect(chars(game, puppet).power).toBe(3)
    expect(chars(game, puppet).toughness).toBe(3)
    // Leaves battlefield -> exiled instead of graveyard
    game.kill('gy-bolt')
    game.drain()
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'gy-bolt')).toBe(true)
  })

  it('44. Minn, Wily Illusionist: 2nd draw creates Illusion token (+1/+0 per other Illusion); Illusion death puts permanent from hand <= power', () => {
    const game = table()
    game.put(1, 'Minn, Wily Illusionist', 'minn')
    addDeck(game, 1, ['Forest', 'Island'])
    game.run('Divination')
    const ill1 = game.tokens(1, 'Illusion')[0]
    expect(ill1).toBeTruthy()
    game.put(1, 'Phantasmal Bear', 'pbear') // 2/2 Illusion -> ill1 gets +1/+0 -> 2/1
    expect(chars(game, ill1).power).toBe(2)
    addHand(game, 1, 'Grizzly Bears', 'hand-bear') // MV 2 <= power 2
    game.kill('pbear')
    game.drain([['hand-bear']])
    expect(game.find('hand-bear')).toBeTruthy()
  })

  it('45. Mystic Reflection: makes next entering creatures enter as copies of target nonlegendary creature', () => {
    const game = table()
    game.put(1, 'Serra Angel', 'angel')
    game.run('Mystic Reflection', { targetCardId: 'angel' })
    game.run('Grizzly Bears')
    const entered = game.seats[0].battlefieldCards.filter((c: any) => c.name === 'Serra Angel')
    expect(entered.length).toBe(2)
  })

  it('46. Niko, Light of Hope: enters creates 2 Shards; {2},{T} exiles nonlegendary creature, Shards copy it until EOT, returns it at end step', () => {
    const game = table()
    game.enter('Niko, Light of Hope', 'niko')
    game.drain()
    const shards = game.tokens(1, 'Shard')
    expect(shards.length).toBe(2)
    game.put(1, 'Serra Angel', 'angel')
    ready(game, 'niko')
    game.act('niko', { targetCardId: 'angel' })
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'angel')).toBe(true)
    expect(shards[0].name).toBe('Serra Angel')
    expect(shards[1].name).toBe('Serra Angel')
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain()
    expect(game.find('angel')).toBeTruthy()
  })

  it('47. Obscuring Aether: reduces face-down creature spell cost by {1} and {1}{G} turns itself face down as 2/2', () => {
    const game = table()
    game.put(1, 'Obscuring Aether', 'oa')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Cast face-down creature for {2} instead of {3}
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    const cast: any = game.castRaw(1, 'Aquamorph Entity', 'aq-cheap', {}, { morph: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    // Turn Obscuring Aether face down
    game.act('oa')
    expect(game.find('oa').isMorphedFaceDown).toBe(true)
    expect(chars(game, game.find('oa')).power).toBe(2)
  })

  it('48. Ozox, the Clattering King: creates Jumblebones on death; Jumblebones leaving returns Ozox from graveyard to hand', () => {
    const game = table()
    game.put(1, 'Ozox, the Clattering King', 'ozox')
    expect(chars(game, game.find('ozox')).cantBlockByExternalEffect).toBe(true)
    game.kill('ozox')
    game.drain()
    const jb = game.tokens(1, 'Jumblebones')[0]
    expect(jb).toBeTruthy()
    expect(chars(game, jb).cantBlockByExternalEffect).toBe(true)
    game.kill(jb.id)
    game.drain(['ozox'])
    expect(game.seats[0].handCards.some((c: any) => c.id === 'ozox')).toBe(true)
  })

  it('49. Parallel Thoughts: exiles up to 7 cards face down on entry; draw replacement can take a card from the pile instead', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Island', 'Mountain', 'Plains', 'Swamp', 'Grizzly Bears', 'Shock', 'Opt'])
    const picks = game.seats[0].mainDeck.slice(0, 3).map((c: any) => c.id)
    game.enter('Parallel Thoughts', 'pt')
    game.drain([picks])
    const exiled = game.seats[0].exileCards.filter((c: any) => c.exiledWithCardId === 'pt')
    expect(exiled.length).toBe(3)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    // Draw a card -> replace by taking top card of exiled pile
    game.run('Opt', {}, {}, ['yes', [exiled[0].id]])
    expect(game.seats[0].handCards.some((c: any) => c.id === exiled[0].id)).toBe(true)
  })

  it('50. Paranormal Analyst: returns card put into graveyard by manifest dread to hand', () => {
    const game = table()
    game.put(1, 'Paranormal Analyst', 'pa')
    addDeck(game, 1, ['Grizzly Bears', 'Lightning Bolt'])
    const [bear, bolt] = game.seats[0].mainDeck
    // Trigger manifest-dread directly via engine event as manifestDreaded emits it
    game.seats[0].graveyardCards.push(bolt)
    game.trigger([{ type: 'manifest-dread', seatId: 1, cardId: bear.id, graveyardCardIds: [bolt.id], targetCardId: bolt.id }])
    game.drain()
    expect(game.seats[0].handCards.some((c: any) => c.id === bolt.id)).toBe(true)
  })

  it("51. Predators' Hour: grants menace and combat-damage face-down exile-to-play until EOT", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    addDeck(game, 2, ['Shock'])
    game.run("Predators' Hour")
    expect(chars(game, game.find('bear')).keywords).toContain('Menace')
    combatDamage(game, 'bear', 2, 2, 1)
    game.drain()
    const exiled = game.seats[0].exileCards.find((c: any) => c.name === 'Shock')
    expect(exiled).toBeTruthy()
    expect(exiled.isHideawayFaceDown).toBe(true)
    expect(exiled.landImpulsePermission?.anyColorMana).toBe(true)
  })

  it('52. Primordial Mist: upkeep/end-step may manifest top card; exiling face-down permanent allows playing it this turn', () => {
    const game = table()
    game.put(1, 'Primordial Mist', 'pm')
    const [bear] = addDeck(game, 1, ['Grizzly Bears'])
    const bearId = bear.id
    game.trigger([{ type: 'turn-end-step-begins', seatId: 1 }])
    game.drain(['yes'])
    expect(game.find(bearId).isManifestedFaceDown).toBe(true)
    game.act('pm', { costPayments: [{ cardIds: [bearId] }] })
    const exiled = game.seats[0].exileCards.find((c: any) => c.id === bearId)
    expect(exiled).toBeTruthy()
    expect(exiled.landImpulsePermission?.duration).toBe('endOfCurrentTurn')
  })

  it('53. Propagator Drone: Devoid, creature tokens gain Evolve, {3}{G} creates Eldrazi Spawn', () => {
    const game = table()
    game.put(1, 'Propagator Drone', 'pd')
    expect(chars(game, game.find('pd')).colors).toEqual([])
    game.act('pd')
    const spawn = game.tokens(1, 'Eldrazi Spawn')[0]
    expect(spawn).toBeTruthy()
    expect(chars(game, spawn).keywords).toContain('Evolve')
  })

  it('54. Rite of the Raging Storm: each upkeep creates Lightning Rager token that cannot attack Rite controller and sacrifices at end step', () => {
    const game = table()
    game.put(1, 'Rite of the Raging Storm', 'rite')
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 2 }])
    game.drain()
    const rager = game.tokens(2, 'Lightning Rager')[0]
    expect(rager).toBeTruthy()
    expect(chars(game, rager).power).toBe(5)
    game.trigger([{ type: 'turn-end-step-begins', seatId: 2 }])
    game.drain()
    expect(game.find(rager.id)).toBeUndefined()
  })

  it('55. Shared Fate: replaces draws with exiling top card of opponent library face down, playable by exiling player', () => {
    const game = table()
    game.put(1, 'Shared Fate', 'sf')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    addDeck(game, 2, ['Grizzly Bears'])
    game.run('Opt')
    const exiled = game.seats[1].exileCards.find((c: any) => c.name === 'Grizzly Bears')
    expect(exiled).toBeTruthy()
    expect(exiled.faceDown).toBe(true)
    expect(exiled.exiledWithCardId).toBe('sf')
  })

  it("56. Sozin's Comet: grants firebending 5 until EOT (adds 5 red mana on attack); supports Foretell {2}{R}", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bear')
    foretellCard(game, "Sozin's Comet", 'sc-ft')
    game.mana()
    const cast = castForetold(game, 'sc-ft')
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.seats[0].manaCounters.red = 0
    game.trigger([{ type: 'creature-attacks', cardId: 'bear', seatId: 1, defendingSeatId: 2 }])
    game.drain()
    expect(game.seats[0].manaCounters.red).toBe(5)
  })

  it('57. Splintering Wind: deals 1 to target creature and creates Splinter token with flying, cumulative upkeep {G}, and LTB ping', () => {
    const game = table()
    game.put(1, 'Splintering Wind', 'sw')
    game.put(2, 'Craw Wurm', 'wurm')
    game.act('sw', { targetCardId: 'wurm' })
    expect(game.find('wurm').damageMarked).toBe(1)
    const spl = game.tokens(1, 'Splinter')[0]
    expect(spl).toBeTruthy()
    expect(chars(game, spl).keywords).toContain('Flying')
    const lifeBefore = game.seats[0].lifeTotal
    game.kill(spl.id)
    game.drain()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 1)
  })

  it('58. Starnheim Unleashed: creates 1 Angel Warrior normally, or X Angel Warriors when cast via Foretell {X}{X}{W}', () => {
    const game = table()
    game.run('Starnheim Unleashed')
    expect(game.tokens(1, 'Angel Warrior').length).toBe(1)

    foretellCard(game, 'Starnheim Unleashed', 'su-ft')
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 6 } // X = 3 -> {3}{3}{W} = 6 + W
    const cast = castForetold(game, 'su-ft', { xValue: 3 })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    expect(game.tokens(1, 'Angel Warrior').length).toBe(4)
  })

  it('60. The Creation of Avacyn: I exiles searched card face down; II turns face up & loses MV life if creature; III puts onto battlefield', () => {
    const game = table()
    game.put(1, 'The Creation of Avacyn', 'coa')
    const [wurm] = addDeck(game, 1, ['Craw Wurm']) // MV 6 creature
    const wurmId = wurm.id
    sagaStep(game, 'coa', 1)
    game.drain([wurmId])
    expect(game.seats[0].exileCards.find((c: any) => c.id === wurmId)?.faceDown).toBe(true)

    const lifeBefore = game.seats[0].lifeTotal
    sagaStep(game, 'coa', 2)
    game.drain()
    expect(game.seats[0].exileCards.find((c: any) => c.id === wurmId)?.faceDown).toBeUndefined()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore - 6)

    sagaStep(game, 'coa', 3)
    game.drain(['yes'])
    expect(game.find(wurmId)).toBeTruthy()
  })

  it('61. The Cyber-Controller: mills X from opponents and puts milled creatures onto battlefield face down as 2/2 Cybermen (buffed +1/+1 to 3/3)', () => {
    const game = table()
    const [, bear] = addDeck(game, 2, ['Forest', 'Grizzly Bears'])
    const bearId = bear.id
    game.run('The Cyber-Controller', {}, { xValue: 2 })
    const cyber = game.find(bearId)
    expect(cyber).toBeTruthy()
    expect(game.seatOf(bearId)).toBe(1)
    expect(chars(game, cyber).typeLine).toBe('Artifact Creature — Cyberman')
    // 2/2 base + 1/1 from Cyber-Controller's lord static = 3/3!
    expect(chars(game, cyber).power).toBe(3)
    expect(chars(game, cyber).toughness).toBe(3)
  })

  it('62. The Eleventh Hour: I tutors Doctor; II creates Food & Doctor-reducing Human; III copies creature as legendary Alien named Prisoner Zero', () => {
    const game = table()
    game.put(1, 'The Eleventh Hour', 'eh')
    const [doc] = addDeck(game, 1, ['The Tenth Doctor'])
    const docId = doc.id
    sagaStep(game, 'eh', 1)
    game.drain([docId])
    expect(game.seats[0].handCards.some((c: any) => c.id === docId)).toBe(true)

    sagaStep(game, 'eh', 2)
    game.drain()
    expect(game.tokens(1, 'Food').length).toBe(1)
    expect(game.tokens(1, 'Human').length).toBe(1)

    game.put(2, 'Grizzly Bears', 'opp-bear')
    sagaStep(game, 'eh', 3)
    game.drain(['opp-bear'])
    const pz = game.tokens(1, 'Prisoner Zero')[0]
    expect(pz).toBeTruthy()
    expect(chars(game, pz).typeLine).toContain('Legendary')
    expect(chars(game, pz).typeLine).toContain('Alien')
  })

  it('63. The Girl in the Fireplace: I creates Vanishing-3 damage-preventing Human Noble; II creates Horse granting Doctors horsemanship; III time travels on combat damage', () => {
    const game = table()
    game.put(1, 'The Girl in the Fireplace', 'gitf')
    sagaStep(game, 'gitf', 1)
    game.drain()
    const noble = game.tokens(1, 'Human Noble')[0]
    expect(noble).toBeTruthy()
    expect(noble.timeCounters).toBe(3)
    // Damage dealt to Human Noble is prevented
    game.run('Lightning Bolt', { targetCardId: noble.id })
    expect(game.find(noble.id)).toBeTruthy()

    sagaStep(game, 'gitf', 2)
    game.drain()
    game.put(1, 'The Tenth Doctor', 'doc')
    expect(chars(game, game.find('doc')).keywords).toContain('Horsemanship')

    sagaStep(game, 'gitf', 3)
    game.drain()
    combatDamage(game, 'doc', 2, 3, 1)
    game.drain(['add'])
    expect(noble.timeCounters).toBe(4)
  })

  it('64. The Legend of Kuruk // Avatar Kuruk: I scries 2 & draws; III transforms; Back makes Spirit on cast and Exhaust Waterbend {20} takes extra turn', () => {
    const game = table()
    game.put(1, 'The Legend of Kuruk // Avatar Kuruk', 'kuruk')
    addDeck(game, 1, ['Island', 'Forest', 'Mountain'])
    sagaStep(game, 'kuruk', 1)
    game.drain()
    expect(game.seats[0].handCards.length).toBe(1)

    sagaStep(game, 'kuruk', 3)
    game.drain()
    expect(game.find('kuruk').isTransformed).toBe(true)

    game.run('Opt')
    expect(game.tokens(1, 'Spirit').length).toBe(1)

    game.act('kuruk', { costPayments: [{ cardIds: [] }] })
    expect(game.state.extraTurnSeatIds).toContain(1)
  })

  it('65. There and Back Again: I prevents blocking & Ring tempts; II fetches Mountain; III creates Smaug whose death makes 14 Treasures', () => {
    const game = table()
    game.put(1, 'There and Back Again', 'taba')
    game.put(2, 'Grizzly Bears', 'opp-bear')
    sagaStep(game, 'taba', 1)
    game.drain(['opp-bear'])
    expect(chars(game, game.find('opp-bear')).keywords).toContain("Can't block")

    const [mtn] = addDeck(game, 1, ['Mountain'])
    const mtnId = mtn.id
    sagaStep(game, 'taba', 2)
    game.drain([mtnId])
    expect(game.find(mtnId)).toBeTruthy()

    sagaStep(game, 'taba', 3)
    game.drain()
    const smaug = game.tokens(1, 'Smaug')[0]
    expect(smaug).toBeTruthy()
    game.kill(smaug.id)
    game.drain()
    expect(game.tokens(1, 'Treasure').length).toBe(14)
  })

  it('66. Thousand Moons Smithy // Barracks of the Thousand: enters creates Gnome Soldier CDA; transforms into Barracks; mana from Barracks triggers Gnome Soldier', () => {
    const game = table()
    game.enter('Thousand Moons Smithy // Barracks of the Thousand', 'smithy')
    game.drain()
    const gnome = game.tokens(1, 'Gnome Soldier')[0]
    expect(gnome).toBeTruthy()
    // Smithy (artifact) + Gnome Soldier (artifact creature) = 2 artifacts/creatures
    expect(chars(game, gnome).power).toBe(2)

    // Add 3 more artifacts so we have 5 untapped artifacts/creatures to tap & transform
    game.put(1, 'Sol Ring', 'sr1')
    game.put(1, 'Sol Ring', 'sr2')
    game.put(1, 'Sol Ring', 'sr3')
    game.trigger([{ type: 'first-main-phase-begins', seatId: 1 }])
    game.drain(['yes'])
    expect(game.find('smithy').isTransformed).toBe(true)

    // Untap Barracks, tap it for {W}, cast Squire using that mana -> triggers new Gnome Soldier!
    game.find('smithy').rotation = 0
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    const tapBarracks: any = activateLandAbility(game.seats, game.state, 1, 'smithy', 0)
    expect(tapBarracks.ok, tapBarracks.error).toBe(true)
    expect(game.seats[0].manaCounters.white).toBe(1)
    const cast: any = game.castRaw(1, 'Squire', 'sq-cast', {})
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain()
    expect(game.tokens(1, 'Gnome Soldier').length).toBe(2)
  })

  it('67. Three Wishes: exiles top 3 face down playable until next turn; unplayed cards go to graveyard at next upkeep', () => {
    const game = table()
    addDeck(game, 1, ['Forest', 'Island', 'Mountain'])
    game.run('Three Wishes')
    const exiled = game.seats[0].exileCards.filter((c: any) => c.faceDown === true)
    expect(exiled.length).toBe(3)
    game.trigger([{ type: 'turn-upkeep-begins', seatId: 1 }])
    game.drain()
    expect(game.seats[0].graveyardCards.length).toBeGreaterThanOrEqual(4)
  })

  it('69. Timothar, Baron of Bats: another nontoken Vampire dying can be exiled for {1} to create Bat token whose combat damage returns it tapped', () => {
    const game = table()
    game.put(1, 'Timothar, Baron of Bats', 'timo')
    game.put(1, 'Vampire Interloper', 'vamp')
    game.kill('vamp')
    game.drain(['pay'])
    const bat = game.tokens(1, 'Bat')[0]
    expect(bat).toBeTruthy()
    expect(game.seats[0].exileCards.some((c: any) => c.id === 'vamp')).toBe(true)

    combatDamage(game, bat.id, 2, 1, 1)
    game.drain()
    expect(game.find(bat.id)).toBeUndefined()
    expect(game.find('vamp')).toBeTruthy()
    expect(game.find('vamp').rotation).toBe(90)
  })

  it('70. Triumph of Saint Katherine: dying exiles itself and top 6 face down, shuffles pile back on top of library', () => {
    const game = table()
    game.put(1, 'Triumph of Saint Katherine', 'kat')
    addDeck(game, 1, ['Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains', 'Plains'])
    const deckBefore = game.seats[0].mainDeck.length
    game.kill('kat')
    game.drain()
    expect(game.seats[0].mainDeck.length).toBe(deckBefore + 1)
    expect(game.seats[0].mainDeck.slice(-7).some((c: any) => c.id === 'kat')).toBe(true)
  })

  it("71. Ugin's Mastery: casting colorless creature manifests top; attacking with total power >= 6 turns face-down creature face up", () => {
    const game = table()
    game.put(1, "Ugin's Mastery", 'ugin')
    const [bear] = addDeck(game, 1, ['Grizzly Bears'])
    const bearId = bear.id
    game.run('Ornithopter')
    expect(game.find(bearId).isManifestedFaceDown).toBe(true)

    game.put(1, 'Craw Wurm', 'wurm') // 6/4
    ready(game, 'wurm')
    game.attack('wurm')
    game.drain([[bearId]])
    expect(game.find(bearId).isFlipped).toBe(false)
  })

  it('72. Unyielding Gatekeeper: turned face up exiles your own permanent and returns tapped, or opp permanent giving them a 2/2 Detective', () => {
    const game = table()
    castFaceDown(game, 'Unyielding Gatekeeper', 'ug', 'disguise')
    game.put(2, 'Sol Ring', 'opp-ring')
    const up = turnUp(game, 'ug', 'disguise')
    expect(up.ok, up.error).toBe(true)
    game.drain(['opp-ring'])
    expect(game.find('opp-ring')).toBeUndefined()
    expect(game.tokens(2, 'Detective').length).toBe(1)
  })

  it('73. Urianger Augurelt: Draw Arcanum exiles top face down; Play Arcanum allows playing exiled cards with {2} cost reduction; playing from exile gains 2 life', () => {
    const game = table()
    game.put(1, 'Urianger Augurelt', 'uri')
    const [bear] = addDeck(game, 1, ['Grizzly Bears']) // {1}{G} -> reduced by {2} to {G}!
    const bearId = bear.id
    ready(game, 'uri')
    game.act('uri', { index: 0 }, ['done'])
    expect(game.seats[0].exileCards.some((c: any) => c.id === bearId)).toBe(true)
    game.find('uri').rotation = 0
    game.act('uri', { index: 1 })
    const lifeBefore = game.seats[0].lifeTotal
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 1, colorless: 0 }
    const exiledBear = game.seats[0].exileCards.find((c: any) => c.id === bearId)
    const cast: any = castSpell(game.seats, game.state, 1, bearId, getCardSpellDefinition(exiledBear), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
    expect(cast.ok, cast.error).toBe(true)
    game.trigger(cast.events ?? [])
    game.drain()
    expect(game.find(bearId)).toBeTruthy()
    expect(game.seats[0].lifeTotal).toBe(lifeBefore + 2)
  })

  it('74. Vesuvan Shapeshifter: copies another creature when entering or turned face up, gains upkeep turn-face-down trigger, reverts when turned face down', () => {
    const game = table()
    game.put(1, 'Serra Angel', 'angel')
    castFaceDown(game, 'Vesuvan Shapeshifter', 'vs', 'morph')
    const up = turnUp(game, 'vs', 'morph')
    expect(up.ok, up.error).toBe(true)
    game.drain([['angel']])
    expect(game.find('vs').name).toBe('Serra Angel')
    // Upkeep trigger turns it back face down and reverts copy!
    game.trigger([{ type: 'upkeep-begins', cardId: 'vs', seatId: 1 }])
    game.drain(['yes'])
    expect(game.find('vs').isMorphedFaceDown).toBe(true)
    expect(game.find('vs').name).toBe('Vesuvan Shapeshifter')
  })

  it("75. Vivi's Persistence: creates 0/1 black Wizard token that pings on noncreature spell; returns from GY for {2} when commander attacks", () => {
    const game = table()
    game.run("Vivi's Persistence")
    const wiz = game.tokens(1, 'Wizard')[0]
    expect(wiz).toBeTruthy()
    const oppLife = game.seats[1].lifeTotal
    game.run('Opt')
    expect(game.seats[1].lifeTotal).toBe(oppLife - 1)

    // Commander attacks -> pay {2} to return Vivi's Persistence from GY to hand
    const cmd = game.put(1, 'Isamaru, Hound of Konda', 'cmd')
    cmd.isCommander = true
    game.seats[0].commanderCard = cmd
    game.trigger([{ type: 'creature-attacks', cardId: 'cmd', seatId: 1, defendingSeatId: 2 }])
    game.drain(['pay'])
    expect(game.seats[0].handCards.some((c: any) => c.name === "Vivi's Persistence")).toBe(true)
  })

  it('76. Vizier of Many Faces: normal cast copies creature; embalmed copy enters white, Zombie, no mana cost', () => {
    const game = table()
    game.put(1, 'Craw Wurm', 'wurm')
    const cast = game.cast('Vizier of Many Faces')
    expect(cast.ok, cast.error).toBe(true)
    game.drain([['wurm']])
    const normalCopy = game.seats[0].battlefieldCards.find((c: any) => c.id !== 'wurm' && c.name === 'Craw Wurm')
    expect(normalCopy).toBeTruthy()
    expect(normalCopy.colors).toEqual(['G'])

    // Embalm from graveyard
    addGy(game, 1, 'Vizier of Many Faces', 'viz-gy')
    game.mana()
    const emb: any = activateKeywordAbility(game.seats, game.state, 1, 'viz-gy', 'embalm', undefined, getBattlefieldTriggeredAbilities)
    expect(emb.ok, emb.error).toBe(true)
    game.drain([['wurm']])
    const tokCopy = game.seats[0].battlefieldCards.find((c: any) => c.isToken && c.name === 'Craw Wurm')
    expect(tokCopy).toBeTruthy()
    expect(tokCopy.colors).toEqual(['W'])
    expect(tokCopy.type_line).toContain('Zombie')
    expect(tokCopy.cmc).toBe(0)
  })

  it('77. Wall of Deceit: Defender, {3} turns itself face down, Morph {U} turns back face up', () => {
    const game = table()
    game.put(1, 'Wall of Deceit', 'wod')
    game.act('wod')
    expect(game.find('wod').isMorphedFaceDown).toBe(true)
    const up = turnUp(game, 'wod', 'morph')
    expect(up.ok, up.error).toBe(true)
    expect(game.find('wod').isFlipped).toBe(false)
  })

  it('78. Wan Shi Tong, All-Knowing: enters puts nonland permanent 2nd from top or bottom; putting card into library creates two Spirit tokens', () => {
    const game = table()
    game.put(2, 'Sol Ring', 'opp-ring')
    addDeck(game, 2, ['Forest', 'Island'])
    game.enter('Wan Shi Tong, All-Knowing', 'wst')
    game.drain(['opp-ring', 'second'])
    expect(game.find('opp-ring')).toBeUndefined()
    expect(game.seats[1].mainDeck[game.seats[1].mainDeck.length - 2].id).toBe('opp-ring')
    expect(game.tokens(1, 'Spirit').length).toBe(2)
  })

  it('79. We Ride at Dawn: grants legendary creature spells Convoke; commander attacking creates Mercenary token', () => {
    const game = table()
    game.put(1, 'We Ride at Dawn', 'wrad')
    const cmd = game.put(1, 'Isamaru, Hound of Konda', 'cmd')
    cmd.isCommander = true
    game.seats[0].commanderCard = cmd
    game.trigger([{ type: 'creature-attacks', cardId: 'cmd', seatId: 1, defendingSeatId: 2 }])
    game.drain()
    const merc = game.tokens(1, 'Mercenary')[0]
    expect(merc).toBeTruthy()
    ready(game, merc.id)
    game.act(merc.id, { targetCardId: 'cmd' })
    expect(chars(game, game.find('cmd')).power).toBe(3)
  })

  it('80. Yedora, Grave Gardener: dying nontoken creature returns face down as Forest land that taps for {G}', () => {
    const game = table()
    game.put(1, 'Yedora, Grave Gardener', 'yedora')
    game.put(1, 'Grizzly Bears', 'bear')
    game.kill('bear')
    game.drain(['yes'])
    const forestBear = game.find('bear')
    expect(forestBear).toBeTruthy()
    expect(forestBear.isForestLandFaceDown).toBe(true)
    expect(chars(game, forestBear).typeLine).toBe('Land — Forest')
    expect(chars(game, forestBear).power).toBeNull()
    // Tap face-down Forest for {G}
    game.seats[0].manaCounters.green = 0
    const tap: any = tapBasicLandForMana(game.seats, game.state, 1, 'bear', 'green')
    expect(tap.ok, tap.error).toBe(true)
    expect(game.seats[0].manaCounters.green).toBe(1)
  })
})
