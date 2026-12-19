// Consolidated test suite (5 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { activateKeywordAbility, castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { table } from './support/c3-table'
import { attack, block, dealCombatDamage, finishBlocks, toBlockers } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

describe("l4a-combat-damage-players", () => {
  // L4A: combat damage triggers that read the damaged player and the amount dealt from the event.
  const NAMES = ['Whispering Specter', 'Otrimi, the Ever-Playful', 'Skullsnatcher', 'Cephalid Constable', 'Froghemoth', 'Barrowgoyf', 'Nashi, Searcher in the Dark',
    'Shadow, Mysterious Assassin', 'Park Heights Pegasus', 'Reno and Rude', 'Michelangelo, Improviser', 'Fallen Shinobi', 'Thada Adel, Acquisitor', 'Creepy Doll',
    'Graceful Antelope', 'Gemrazer', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Plains', 'Ornithopter', 'Sol Ring', 'Pacifism', 'Lightning Bolt',
    'Isamaru, Hound of Konda', 'Shivan Dragon', 'Llanowar Elves', 'Darksteel Relic']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  // Resolves the stack, answering pending choices (a value, or "a,b" for several); the triggers of an answer's events are queued.
  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      const value = wanted === undefined ? { value: options[0] ?? 'yes' } : wanted.includes(',') || wanted === '' ? { values: wanted ? wanted.split(',') : [] } : { value: wanted }
      game.trigger(game.answer(choice.chooserSeatId, value).events ?? [])
    }
  }
  const choiceOptions = (game: any) => (game.state.pendingKeywordChoice?.decision?.options ?? game.state.pendingKeywordChoice?.options ?? []).map((option: any) => option.id ?? option.value)
  // The pending target choice refuses these targets.
  const refuses = (game: any, values: string[]) => {
    const choice = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { values }).ok).toBe(false)
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)
  const putIn = (game: any, seat: number, name: string, id: string, zone: string) => game.put(seat, name, id, zone)
  const onTop = (game: any, seat: number, name: string, id: string) => { game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat, rotation: 0, damageMarked: 0 }) }
  // Unblocked combat damage by `id`; its trigger goes on the stack.
  const hit = (game: any, id: string) => { attack(game, id); finishBlocks(game); dealCombatDamage(game) }

  describe('L4A combat damage triggers: that player', () => {
    it('Whispering Specter may be sacrificed; that player then discards a card for each poison counter', () => {
      const game = table(cards)
      game.put(1, 'Whispering Specter', 'specter')
      game.seats[1].poisonCounters = 1
      for (const id of ['h1', 'h2', 'h3', 'h4']) putIn(game, 2, 'Grizzly Bears', id, 'handCards')
      hit(game, 'specter')
      expect(game.seats[1].poisonCounters).toBe(2)
      settle(game, ['yes'])
      expect(ids(game, 1, 'graveyardCards')).toContain('specter')
      expect(game.seats[1].handCards).toHaveLength(2)
      // Declined: nothing is discarded.
      const declined = table(cards)
      declined.put(1, 'Whispering Specter', 'specter')
      for (const id of ['h1', 'h2']) putIn(declined, 2, 'Grizzly Bears', id, 'handCards')
      hit(declined, 'specter')
      settle(declined, ['no'])
      expect(ids(declined, 1)).toContain('specter')
      expect(declined.seats[1].handCards).toHaveLength(2)
    })

    it('Otrimi returns a creature card with mutate from your graveyard, not one without', () => {
      const game = table(cards)
      game.put(1, 'Otrimi, the Ever-Playful', 'otrimi')
      putIn(game, 1, 'Gemrazer', 'gemrazer', 'graveyardCards')
      putIn(game, 1, 'Grizzly Bears', 'bears', 'graveyardCards')
      hit(game, 'otrimi')
      expect(choiceOptions(game)).toContain('gemrazer')
      expect(choiceOptions(game)).not.toContain('bears')
      settle(game, ['gemrazer'])
      expect(ids(game, 1, 'handCards')).toEqual(['gemrazer'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['bears'])
    })

    it('Skullsnatcher exiles up to two cards from that player\'s graveyard, not yours or a third', () => {
      const game = table(cards)
      game.put(1, 'Skullsnatcher', 'snatcher')
      for (const id of ['g1', 'g2', 'g3']) putIn(game, 2, 'Grizzly Bears', id, 'graveyardCards')
      putIn(game, 1, 'Hill Giant', 'mine', 'graveyardCards')
      hit(game, 'snatcher')
      expect(choiceOptions(game)).not.toContain('mine')
      refuses(game, ['g1', 'g2', 'g3'])
      settle(game, ['g1,g2'])
      expect(ids(game, 2, 'graveyardCards')).toEqual(['g3'])
      expect(ids(game, 2, 'exileCards')).toEqual(['g1', 'g2'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['mine'])
    })

    it('Cephalid Constable returns up to that many permanents that player controls', () => {
      const game = table(cards)
      game.put(1, 'Cephalid Constable', 'constable')
      game.put(2, 'Ornithopter', 'thopter')
      game.put(2, 'Sol Ring', 'ring')
      game.put(1, 'Darksteel Relic', 'relic')
      hit(game, 'constable')
      // 1 damage: one target, not two; not your own permanent.
      expect(choiceOptions(game)).not.toContain('relic')
      refuses(game, ['thopter', 'ring'])
      settle(game, ['ring'])
      expect(ids(game, 2, 'handCards')).toEqual(['ring'])
      expect(ids(game, 2)).toEqual(['thopter'])
    })

    it('Froghemoth exiles up to that many cards from their graveyard: a counter per creature card, 1 life per other card', () => {
      const game = table(cards)
      game.put(1, 'Froghemoth', 'frog')
      putIn(game, 2, 'Grizzly Bears', 'bears', 'graveyardCards')
      putIn(game, 2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      putIn(game, 2, 'Hill Giant', 'giant', 'graveyardCards')
      putIn(game, 2, 'Sol Ring', 'ring', 'graveyardCards')
      putIn(game, 2, 'Pacifism', 'pacifism', 'graveyardCards')
      putIn(game, 1, 'Shivan Dragon', 'mine', 'graveyardCards')
      hit(game, 'frog')
      expect(game.seats[1].lifeTotal).toBe(16)
      expect(choiceOptions(game)).not.toContain('mine')
      // Four damage: five cards are too many.
      refuses(game, ['bears', 'bolt', 'giant', 'ring', 'pacifism'])
      settle(game, ['bears,bolt,giant,ring'])
      expect(ids(game, 2, 'exileCards').sort()).toEqual(['bears', 'bolt', 'giant', 'ring'])
      expect(getCounterAmount(game.onBattlefield(1, 'frog'), '+1/+1')).toBe(2)
      expect(game.seats[0].lifeTotal).toBe(22)
    })
  })

  describe('L4A combat damage triggers: that many cards of your library', () => {
    it('Barrowgoyf may mill that many cards and put a creature card from among them into your hand', () => {
      const game = table(cards)
      game.put(1, 'Barrowgoyf', 'goyf')
      // Card types in graveyards: creature and instant, so a 2/3.
      putIn(game, 2, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      putIn(game, 2, 'Lightning Bolt', 'gy-bolt', 'graveyardCards')
      const goyf = game.onBattlefield(1, 'goyf')
      expect(Number(game.view(goyf).power)).toBe(2)
      expect(Number(game.view(goyf).toughness)).toBe(3)
      onTop(game, 1, 'Hill Giant', 'top-giant')
      onTop(game, 1, 'Island', 'top-island')
      hit(game, 'goyf')
      expect(game.seats[1].lifeTotal).toBe(18)
      settle(game, ['yes', 'top-giant'])
      expect(ids(game, 1, 'handCards')).toEqual(['top-giant'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['top-island'])
      // Declined: nothing is milled.
      const declined = table(cards)
      declined.put(1, 'Barrowgoyf', 'goyf')
      putIn(declined, 2, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      hit(declined, 'goyf')
      settle(declined, ['no'])
      expect(declined.seats[0].graveyardCards).toHaveLength(0)
    })

    it('Nashi, Searcher in the Dark mills that many and keeps legendary or enchantment cards; with none kept it gets a counter', () => {
      const game = table(cards)
      game.put(1, 'Nashi, Searcher in the Dark', 'nashi')
      onTop(game, 1, 'Pacifism', 'top-pacifism')
      onTop(game, 1, 'Isamaru, Hound of Konda', 'top-isamaru')
      hit(game, 'nashi')
      game.resolve()
      expect(choiceOptions(game)).toEqual(expect.arrayContaining(['top-pacifism', 'top-isamaru']))
      settle(game, ['top-pacifism,top-isamaru'])
      expect(ids(game, 1, 'handCards').sort()).toEqual(['top-isamaru', 'top-pacifism'])
      expect(getCounterAmount(game.onBattlefield(1, 'nashi'), '+1/+1')).toBe(0)
      const none = table(cards)
      none.put(1, 'Nashi, Searcher in the Dark', 'nashi')
      onTop(none, 1, 'Grizzly Bears', 'top-bears')
      onTop(none, 1, 'Pacifism', 'top-pacifism')
      hit(none, 'nashi')
      none.resolve()
      // A Grizzly Bears is neither legendary nor an enchantment.
      expect(choiceOptions(none)).not.toContain('top-bears')
      settle(none, [''])
      expect(none.seats[0].handCards).toHaveLength(0)
      expect(getCounterAmount(none.onBattlefield(1, 'nashi'), '+1/+1')).toBe(1)
    })

    it('Michelangelo may put a creature card and a land card from your hand onto the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Michelangelo, Improviser', 'mikey')
      putIn(game, 1, 'Hill Giant', 'giant', 'handCards')
      putIn(game, 1, 'Forest', 'forest', 'handCards')
      putIn(game, 1, 'Lightning Bolt', 'bolt', 'handCards')
      hit(game, 'mikey')
      game.resolve()
      expect(choiceOptions(game)).toContain('giant')
      expect(choiceOptions(game)).not.toContain('bolt')
      settle(game, ['giant', 'forest'])
      expect(ids(game, 1)).toEqual(expect.arrayContaining(['giant', 'forest']))
      expect(ids(game, 1, 'handCards')).toEqual(['bolt'])
      const declined = table(cards)
      declined.put(1, 'Michelangelo, Improviser', 'mikey')
      putIn(declined, 1, 'Hill Giant', 'giant', 'handCards')
      hit(declined, 'mikey')
      settle(declined, ['decline', 'decline'])
      expect(ids(declined, 1, 'handCards')).toEqual(['giant'])
    })

    it('Park Heights Pegasus draws only if two or more creatures entered under your control this turn', () => {
      const game = table(cards)
      game.put(1, 'Park Heights Pegasus', 'pegasus')
      hit(game, 'pegasus')
      settle(game)
      expect(game.seats[0].handCards).toHaveLength(0)
      const drawn = table(cards)
      drawn.put(1, 'Park Heights Pegasus', 'pegasus')
      drawn.cast(1, 'Grizzly Bears', 'bears')
      settle(drawn)
      drawn.cast(1, 'Llanowar Elves', 'elves')
      settle(drawn)
      hit(drawn, 'pegasus')
      settle(drawn)
      expect(drawn.seats[0].handCards).toHaveLength(1)
    })
  })

  describe('L4A combat damage triggers: sacrifices, exiled cards and play permissions', () => {
    it('Shadow may sacrifice another nonland permanent: draw two and each opponent loses its mana value', () => {
      const game = table(cards)
      game.put(1, 'Shadow, Mysterious Assassin', 'shadow')
      game.put(1, 'Hill Giant', 'giant')
      game.put(1, 'Forest', 'forest')
      hit(game, 'shadow')
      game.resolve()
      expect(choiceOptions(game)).toContain('giant')
      expect(choiceOptions(game)).not.toContain('forest')
      expect(choiceOptions(game)).not.toContain('shadow')
      settle(game, ['giant'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['giant'])
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 4)
      const declined = table(cards)
      declined.put(1, 'Shadow, Mysterious Assassin', 'shadow')
      declined.put(1, 'Hill Giant', 'giant')
      hit(declined, 'shadow')
      settle(declined, [''])
      expect(declined.seats[0].handCards).toHaveLength(0)
      expect(declined.seats[1].lifeTotal).toBe(17)
    })

    it('Reno and Rude exiles that player\'s top card; only a sacrifice lets you play it', () => {
      const game = table(cards)
      game.put(1, 'Reno and Rude', 'reno')
      game.put(1, 'Ornithopter', 'thopter')
      onTop(game, 2, 'Hill Giant', 'their-giant')
      hit(game, 'reno')
      settle(game, ['thopter'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'their-giant')
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', anyTypeMana: true })
      const declined = table(cards)
      declined.put(1, 'Reno and Rude', 'reno')
      declined.put(1, 'Ornithopter', 'thopter')
      onTop(declined, 2, 'Hill Giant', 'their-giant')
      hit(declined, 'reno')
      settle(declined, [''])
      const kept = declined.seats[1].exileCards.find((card: any) => card.id === 'their-giant')
      expect(kept).toBeTruthy()
      expect(kept.landImpulsePermission).toBeUndefined()
      expect(ids(declined, 1)).toContain('thopter')
    })

    it('Fallen Shinobi has that player exile their top two cards; you may play them free this turn', () => {
      const game = table(cards)
      game.put(1, 'Fallen Shinobi', 'shinobi')
      onTop(game, 2, 'Hill Giant', 'their-giant')
      onTop(game, 2, 'Forest', 'their-forest')
      hit(game, 'shinobi')
      settle(game)
      for (const id of ['their-giant', 'their-forest']) {
        const exiled = game.seats[1].exileCards.find((card: any) => card.id === id)
        expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', free: true, duration: 'endOfCurrentTurn' })
      }
      expect(game.seats[1].mainDeck).toHaveLength(4)
    })

    it('Thada Adel exiles an artifact card from that player\'s library, which you may play this turn; never a nonartifact', () => {
      const game = table(cards)
      game.put(1, 'Thada Adel, Acquisitor', 'thada')
      onTop(game, 2, 'Sol Ring', 'their-ring')
      onTop(game, 2, 'Hill Giant', 'their-giant')
      hit(game, 'thada')
      game.resolve()
      expect(choiceOptions(game)).toContain('their-ring')
      expect(choiceOptions(game)).not.toContain('their-giant')
      settle(game, ['their-ring'])
      const exiled = game.seats[1].exileCards.find((card: any) => card.id === 'their-ring')
      expect(exiled.landImpulsePermission).toMatchObject({ controllerSeatId: 1, kind: 'play', duration: 'endOfCurrentTurn' })
      expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('their-giant')
    })

    it('Creepy Doll flips a coin when it deals combat damage to a creature and destroys it on a win', () => {
      const outcomes = new Set<boolean>()
      for (let tries = 0; tries < 40 && outcomes.size < 2; tries += 1) {
        const game = table(cards)
        game.put(1, 'Creepy Doll', 'doll')
        game.put(2, 'Hill Giant', 'giant')
        attack(game, 'doll')
        toBlockers(game)
        block(game, 'giant', 'doll')
        finishBlocks(game)
        dealCombatDamage(game)
        settle(game)
        const destroyed = ids(game, 2, 'graveyardCards').includes('giant')
        expect(ids(game, 1)).toContain('doll')
        outcomes.add(destroyed)
      }
      expect([...outcomes].sort()).toEqual([false, true])
      // Damage to a player is not damage to a creature.
      const player = table(cards)
      player.put(1, 'Creepy Doll', 'doll')
      hit(player, 'doll')
      expect(player.state.stack).toHaveLength(0)
    })

    it('Graceful Antelope may make a land a Plains until it leaves the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Graceful Antelope', 'antelope')
      game.put(2, 'Forest', 'forest')
      hit(game, 'antelope')
      settle(game, ['forest', 'yes'])
      const typeLine = () => deriveCardCharacteristics(game.onBattlefield(2, 'forest'), game.state.continuousEffects, game.seats, game.state).typeLine
      expect(typeLine()).toMatch(/Plains/)
      expect(typeLine()).not.toMatch(/Forest/)
      const antelope = game.seats[0].battlefieldCards.findIndex((card: any) => card.id === 'antelope')
      game.seats[0].graveyardCards.push(...game.seats[0].battlefieldCards.splice(antelope, 1))
      expect(typeLine()).toMatch(/Forest/)
    })
  })
})

describe("l4b-attacks-and-casts", () => {
  // L4B: attack and combat damage triggers: defending player's creatures, exiled cards played or cast, copies, energy, a d20.
  const NAMES = ['Colossal Whale', 'Ardent Dustspeaker', 'Synth Eradicator', 'Myr Battlesphere', 'Lightning Runner', 'Renegade Bull', 'Narset, Enlightened Exile',
    'Etali, Primal Storm', 'Silent-Blade Oni', 'Mindleech Mass', 'Kotis, the Fangkeeper', 'Cecily, Haunted Mage', 'Ancient Bronze Dragon',
    'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt', 'Divination', 'Shivan Dragon', 'Llanowar Elves', 'Pacifism', 'Ornithopter', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 80 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      const type = choice.decision?.type
      if (type === 'castOffer') {
        const option = choice.decision.options.find((entry: any) => entry.id === wanted)
        if (!option) { game.trigger(game.answer(choice.chooserSeatId, { value: 'decline' }).events ?? []); continue }
        const cast: any = castSpell(game.seats, game.state, choice.chooserSeatId, option.id, getCardSpellDefinition(option.spellCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
        expect(cast.ok, cast.error).toBe(true)
        continue
      }
      if (type === 'look') { game.trigger(game.answer(choice.chooserSeatId, { value: 'done' }).events ?? []); if (wanted !== 'ok') queue.unshift(wanted as string); continue }
      const value = wanted === undefined ? { value: options[0] ?? 'yes' }
          : wanted.includes(',') || wanted === '' ? { values: wanted ? wanted.split(',') : [] } : { value: wanted }
      game.trigger(game.answer(choice.chooserSeatId, value).events ?? [])
    }
  }
  const pending = (game: any) => game.state.pendingKeywordChoice
  const choiceOptions = (game: any) => (pending(game)?.decision?.options ?? pending(game)?.options ?? []).map((option: any) => option.id ?? option.value)
  const refuses = (game: any, values: string[]) => {
    expect(pending(game)).toBeTruthy()
    expect(resolvePendingKeywordChoice(game.seats, game.state, pending(game).chooserSeatId, { values }).ok).toBe(false)
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)
  const onTop = (game: any, seat: number, name: string, id: string) => { game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat, rotation: 0, damageMarked: 0 }) }
  const exiled = (game: any, seat: number, id: string) => game.seats[seat - 1].exileCards.find((card: any) => card.id === id)
  const hit = (game: any, id: string) => { attack(game, id); finishBlocks(game); dealCombatDamage(game) }

  describe('L4B attack triggers', () => {
    it('Colossal Whale may exile a creature defending player controls until it leaves the battlefield', () => {
      const game = table(cards)
      game.put(1, 'Colossal Whale', 'whale')
      game.put(2, 'Hill Giant', 'giant')
      game.put(1, 'Grizzly Bears', 'mine')
      attack(game, 'whale')
      expect(choiceOptions(game)).toContain('giant')
      expect(choiceOptions(game)).not.toContain('mine')
      settle(game, ['giant', 'yes'])
      expect(exiled(game, 2, 'giant').exiledWithCardId).toBe('whale')
      const declined = table(cards)
      declined.put(1, 'Colossal Whale', 'whale')
      declined.put(2, 'Hill Giant', 'giant')
      attack(declined, 'whale')
      settle(declined, ['giant', 'no'])
      expect(ids(declined, 2)).toContain('giant')
    })

    it('Ardent Dustspeaker puts an instant or sorcery card on the bottom, then exiles the top two to play this turn', () => {
      const game = table(cards)
      game.put(1, 'Ardent Dustspeaker', 'dust')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      onTop(game, 1, 'Forest', 'top-forest')
      onTop(game, 1, 'Grizzly Bears', 'top-bears')
      attack(game, 'dust')
      game.resolve()
      expect(choiceOptions(game)).toEqual(['bolt'])
      settle(game, ['bolt'])
      expect(game.seats[0].mainDeck[0].id).toBe('bolt')
      for (const id of ['top-forest', 'top-bears']) expect(exiled(game, 1, id).landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn' })
      const declined = table(cards)
      declined.put(1, 'Ardent Dustspeaker', 'dust')
      declined.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      attack(declined, 'dust')
      settle(declined, [''])
      expect(declined.seats[0].exileCards).toHaveLength(0)
    })

    it('Synth Eradicator exiles the top card; getting {E}{E} means no play permission; {T} and three energy deal 3 damage', () => {
      const game = table(cards)
      game.put(1, 'Synth Eradicator', 'synth')
      onTop(game, 1, 'Hill Giant', 'top-giant')
      attack(game, 'synth')
      settle(game, ['yes'])
      expect(game.seats[0].energyCounters).toBe(2)
      expect(exiled(game, 1, 'top-giant').landImpulsePermission).toBeUndefined()
      const play = table(cards)
      play.put(1, 'Synth Eradicator', 'synth')
      onTop(play, 1, 'Hill Giant', 'top-giant')
      attack(play, 'synth')
      settle(play, ['no'])
      expect(play.seats[0].energyCounters ?? 0).toBe(0)
      expect(exiled(play, 1, 'top-giant').landImpulsePermission).toMatchObject({ kind: 'play', duration: 'endOfCurrentTurn' })
      // The activated ability: {T} and three energy.
      const zap = table(cards)
      zap.put(1, 'Synth Eradicator', 'synth')
      zap.put(2, 'Hill Giant', 'giant')
      zap.seats[0].energyCounters = 2
      expect(zap.activate('synth', { targetCardId: 'giant' }).ok).toBe(false)
      zap.seats[0].energyCounters = 3
      expect(zap.activate('synth', { targetCardId: 'giant' }).ok).toBe(true)
      settle(zap)
      expect(ids(zap, 2, 'graveyardCards')).toContain('giant')
      expect(zap.seats[0].energyCounters).toBe(0)
    })

    it('Myr Battlesphere creates four Myr; tapping X Myr gives +X/+0 and X damage to the defending player', () => {
      const entered = table(cards)
      const cast = entered.cast(1, 'Myr Battlesphere', 'sphere')
      expect(cast.ok, cast.error).toBe(true)
      settle(entered)
      expect(entered.seats[0].battlefieldCards.filter((card: any) => card.name === 'Myr')).toHaveLength(4)
      const game = table(cards)
      game.put(1, 'Myr Battlesphere', 'sphere')
      for (const id of ['m1', 'm2', 'm3', 'm4']) game.put(1, 'Ornithopter', id)
      for (const id of ['m1', 'm2', 'm3', 'm4']) Object.assign(game.onBattlefield(1, id), { name: 'Myr', type_line: 'Artifact Creature — Myr' })
      game.onBattlefield(1, 'm4').rotation = 90
      const myr = ['m1', 'm2', 'm3', 'm4'].map((id) => game.onBattlefield(1, id))
      game.put(1, 'Grizzly Bears', 'bears')
      attack(game, 'sphere')
      game.resolve()
      // Untapped Myr only: not the tapped one, not a Bears, not the attacking (tapped) Battlesphere.
      expect(choiceOptions(game).sort()).toEqual(['m1', 'm2', 'm3'])
      settle(game, ['m1,m2,m3'])
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(Number(game.view(game.onBattlefield(1, 'sphere')).power)).toBe(7)
      expect(myr.filter((card: any) => card.rotation === 90)).toHaveLength(4)
      const none = table(cards)
      none.put(1, 'Myr Battlesphere', 'sphere')
      attack(none, 'sphere')
      settle(none, [''])
      expect(none.seats[1].lifeTotal).toBe(20)
    })

    it('Lightning Runner gives {E}{E}; with eight it may pay them to untap your creatures and add a combat phase', () => {
      const game = table(cards)
      game.put(1, 'Lightning Runner', 'runner')
      game.put(1, 'Grizzly Bears', 'bears')
      game.onBattlefield(1, 'bears').rotation = 90
      game.seats[0].energyCounters = 6
      attack(game, 'runner')
      settle(game, ['yes'])
      expect(game.seats[0].energyCounters).toBe(0)
      expect(game.onBattlefield(1, 'bears').rotation).toBe(0)
      expect(game.onBattlefield(1, 'runner').rotation).toBe(0)
      expect(game.state.additionalCombatPhasesPending).toBe(1)
      const few = table(cards)
      few.put(1, 'Lightning Runner', 'runner')
      few.seats[0].energyCounters = 5
      attack(few, 'runner')
      settle(few)
      // Seven energy: no payment is offered.
      expect(few.seats[0].energyCounters).toBe(7)
      expect(few.onBattlefield(1, 'runner').rotation).toBe(90)
      expect(few.state.additionalCombatPhasesPending ?? 0).toBe(0)
    })
  })

  describe('L4B copies and casts', () => {
    it('Renegade Bull gets +X/+0 for instants and sorceries, and casts a copy of an exiled instant or sorcery for free', () => {
      const game = table(cards)
      game.put(1, 'Renegade Bull', 'bull')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      game.put(1, 'Hill Giant', 'gy-giant', 'graveyardCards')
      attack(game, 'bull')
      expect(choiceOptions(game)).toContain('divination')
      expect(choiceOptions(game)).not.toContain('gy-giant')
      game.trigger(game.answer(1, { values: ['divination'] }).events ?? [])
      game.resolve()
      expect(exiled(game, 1, 'divination')).toBeTruthy()
      const offer = pending(game)
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options[0]).toMatchObject({ copy: true, free: true })
      settle(game, [offer.decision.options[0].id])
      expect(game.seats[0].handCards).toHaveLength(2)
      // The copy is a cast instant or sorcery spell: +3/+0 for Divination's mana value 3.
      expect(Number(game.view(game.onBattlefield(1, 'bull')).power)).toBe(3)
      // Up to one: none chosen, nothing happens.
      const none = table(cards)
      none.put(1, 'Renegade Bull', 'bull')
      none.put(1, 'Divination', 'divination', 'graveyardCards')
      attack(none, 'bull')
      settle(none, [''])
      expect(ids(none, 1, 'graveyardCards')).toEqual(['divination'])
    })

    it('Narset exiles a noncreature, nonland card with mana value less than her power from any graveyard and casts a copy', () => {
      const game = table(cards)
      game.put(1, 'Narset, Enlightened Exile', 'narset')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(2, 'Divination', 'divination', 'graveyardCards')
      game.put(2, 'Grizzly Bears', 'gy-bears', 'graveyardCards')
      attack(game, 'narset')
      // Power 3: Divination (3) is not less; Bears is a creature.
      expect(choiceOptions(game)).toEqual(['bolt'])
      game.trigger(game.answer(1, { value: 'bolt' }).events ?? [])
      game.resolve()
      const offer = pending(game)
      expect(offer?.decision?.type).toBe('castOffer')
      expect(offer.decision.options[0]).toMatchObject({ copy: true, free: true })
      expect(exiled(game, 2, 'bolt')).toBeTruthy()
    })

    it('Narset gives your creatures prowess', () => {
      const game = table(cards)
      game.put(1, 'Narset, Enlightened Exile', 'narset')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(2, 'Hill Giant', 'giant')
      expect(game.cast(1, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }).ok).toBe(true)
      settle(game)
      expect(Number(game.view(game.onBattlefield(1, 'bears')).power)).toBe(3)
      expect(Number(game.view(game.onBattlefield(1, 'narset')).power)).toBe(4)
    })

    it('Etali exiles the top card of each library and casts any number of them for free', () => {
      const game = table(cards)
      game.put(1, 'Etali, Primal Storm', 'etali')
      onTop(game, 1, 'Grizzly Bears', 'my-bears')
      onTop(game, 2, 'Divination', 'their-divination')
      attack(game, 'etali')
      game.resolve()
      expect(pending(game)?.decision?.type).toBe('castOffer')
      expect(choiceOptions(game).sort()).toEqual(['my-bears', 'their-divination'])
      settle(game, ['my-bears', 'their-divination'])
      expect(ids(game, 1)).toContain('my-bears')
      expect(game.seats[0].handCards).toHaveLength(2)
      expect(ids(game, 2, 'graveyardCards')).toContain('their-divination')
    })

    it('Silent-Blade Oni lets you cast a spell from that player\'s hand for free, not a land', () => {
      const game = table(cards)
      game.put(1, 'Silent-Blade Oni', 'oni')
      game.put(2, 'Hill Giant', 'their-giant', 'handCards')
      game.put(2, 'Forest', 'their-forest', 'handCards')
      hit(game, 'oni')
      game.resolve()
      expect(pending(game)?.decision?.type).toBe('look')
      game.trigger(game.answer(1, { value: 'done' }).events ?? [])
      expect(pending(game)?.decision?.type).toBe('castOffer')
      expect(choiceOptions(game)).toEqual(['their-giant'])
      settle(game, ['their-giant'])
      expect(ids(game, 1)).toContain('their-giant')
      expect(game.onBattlefield(1, 'their-giant').ownerSeatId).toBe(2)
    })

    it('Mindleech Mass asks before looking; declined, nothing is cast', () => {
      const game = table(cards)
      game.put(1, 'Mindleech Mass', 'mass')
      game.put(2, 'Hill Giant', 'their-giant', 'handCards')
      hit(game, 'mass')
      settle(game, ['no'])
      expect(ids(game, 2, 'handCards')).toEqual(['their-giant'])
      const yes = table(cards)
      yes.put(1, 'Mindleech Mass', 'mass')
      yes.put(2, 'Hill Giant', 'their-giant', 'handCards')
      hit(yes, 'mass')
      settle(yes, ['yes', 'ok', 'their-giant'])
      expect(ids(yes, 1)).toContain('their-giant')
    })

    it('Kotis exiles the top X cards of their library and casts those with mana value X or less', () => {
      const game = table(cards)
      game.put(1, 'Kotis, the Fangkeeper', 'kotis')
      onTop(game, 2, 'Shivan Dragon', 'their-dragon')
      onTop(game, 2, 'Llanowar Elves', 'their-elves')
      hit(game, 'kotis')
      game.resolve()
      // 2 damage: two cards exiled; the Dragon (6) can't be cast.
      expect(exiled(game, 2, 'their-dragon')).toBeTruthy()
      expect(exiled(game, 2, 'their-elves')).toBeTruthy()
      expect(choiceOptions(game)).toEqual(['their-elves'])
      settle(game, ['their-elves', 'none'])
      expect(ids(game, 1)).toContain('their-elves')
    })

    it('Cecily draws and loses 1 life, then casts an instant or sorcery free only with eleven or more cards in hand', () => {
      const game = table(cards)
      game.put(1, 'Cecily, Haunted Mage', 'cecily')
      for (let index = 0; index < 9; index += 1) game.put(1, 'Hill Giant', `h${index}`, 'handCards')
      game.put(1, 'Divination', 'divination', 'handCards')
      attack(game, 'cecily')
      game.resolve()
      expect(game.seats[0].lifeTotal).toBe(19)
      expect(pending(game)?.decision?.type).toBe('castOffer')
      expect(choiceOptions(game)).toEqual(['divination'])
      settle(game, ['divination'])
      expect(ids(game, 1, 'graveyardCards')).toContain('divination')
      const few = table(cards)
      few.put(1, 'Cecily, Haunted Mage', 'cecily')
      few.put(1, 'Divination', 'divination', 'handCards')
      attack(few, 'cecily')
      few.resolve()
      expect(pending(few)).toBeFalsy()
      expect(few.seats[0].handCards).toHaveLength(2)
    })

    it('Ancient Bronze Dragon rolls a d20; when it does, up to two creatures get that many +1/+1 counters', () => {
      const game = table(cards)
      game.put(1, 'Ancient Bronze Dragon', 'dragon')
      game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Llanowar Elves', 'elves')
      game.put(1, 'Ornithopter', 'thopter')
      hit(game, 'dragon')
      game.resolve()
      refuses(game, ['bears', 'elves', 'thopter'])
      settle(game, ['bears,elves'])
      const bears = getCounterAmount(game.onBattlefield(1, 'bears'), '+1/+1')
      expect(bears).toBeGreaterThanOrEqual(1)
      expect(bears).toBeLessThanOrEqual(20)
      expect(getCounterAmount(game.onBattlefield(1, 'elves'), '+1/+1')).toBe(bears)
      expect(getCounterAmount(game.onBattlefield(1, 'thopter'), '+1/+1')).toBe(0)
    })
  })
})

describe("l4c-reflexive-piles-and-control", () => {
  // L4C: reflexive triggers aimed at the damaged or defending player's permanents, piles, a Gate dig, casts, control changes.
  const NAMES = ['Dokuchi Silencer', 'Ace, Fearless Rebel', 'Scarlet Witch, Chaotic Avenger', 'Sphinx of Clear Skies', 'Nine-Fingers Keene', 'Helmut Zemo, Mastermind',
    'Grime Gorger', 'Blim, Comedic Genius', 'Kain, Traitorous Dragoon', 'Neyam Shai Murad', 'Grizzly Bears', 'Hill Giant', 'Island', 'Forest', 'Lightning Bolt',
    'Divination', 'Ornithopter', 'Jace Beleren', 'Azorius Guildgate', 'Amateur Hero', 'Sol Ring', 'Pacifism', 'Shivan Dragon', 'Serra Angel']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const settle = (game: any, answers: string[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 80 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const options = (choice.decision?.options ?? choice.options ?? []).map((option: any) => option.id ?? option.value)
      const wanted = queue.shift()
      if (choice.decision?.type === 'castOffer') {
        const option = choice.decision.options.find((entry: any) => entry.id === wanted)
        if (!option) { game.trigger(game.answer(choice.chooserSeatId, { value: 'decline' }).events ?? []); continue }
        const cast: any = castSpell(game.seats, game.state, choice.chooserSeatId, option.id, getCardSpellDefinition(option.spellCard), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
        expect(cast.ok, cast.error).toBe(true)
        continue
      }
      const value = wanted === undefined ? { value: options[0] ?? 'yes' }
        : wanted.includes(',') || wanted === '' ? { values: wanted ? wanted.split(',') : [] } : { value: wanted }
      game.trigger(game.answer(choice.chooserSeatId, value).events ?? [])
    }
  }
  const pending = (game: any) => game.state.pendingKeywordChoice
  const choiceOptions = (game: any) => (pending(game)?.decision?.options ?? pending(game)?.options ?? []).map((option: any) => option.id ?? option.value)
  // Resolves until a choice is pending (or the stack is empty).
  const untilChoice = (game: any) => { for (let guard = 0; guard < 10 && !pending(game) && game.state.stack.length; guard += 1) game.resolve() }
  // Answers the pending choice (a value, or a list) and queues the triggers of its events.
  const answer = (game: any, value: string | string[]) => {
    const choice = pending(game)
    expect(choice).toBeTruthy()
    game.trigger(game.answer(choice.chooserSeatId, Array.isArray(value) ? { values: value } : { value }).events ?? [])
  }
  const ids = (game: any, seat: number, zone = 'battlefieldCards') => game.seats[seat - 1][zone].map((card: any) => card.id)
  const onTop = (game: any, seat: number, name: string, id: string) => { game.seats[seat - 1].mainDeck.push({ ...structuredClone(cards.get(name)), id, ownerSeatId: seat, rotation: 0, damageMarked: 0 }) }
  const hit = (game: any, id: string) => { attack(game, id); finishBlocks(game); dealCombatDamage(game) }

  describe('L4C reflexive triggers aimed at that player', () => {
    it('Dokuchi Silencer: discard a creature card; when you do, destroy a creature or planeswalker that player controls, not yours', () => {
      const game = table(cards)
      game.put(1, 'Dokuchi Silencer', 'dokuchi')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Hill Giant', 'giant')
      game.put(2, 'Jace Beleren', 'jace')
      game.put(1, 'Shivan Dragon', 'dragon-card', 'handCards')
      game.put(1, 'Lightning Bolt', 'bolt-card', 'handCards')
      hit(game, 'dokuchi')
      game.resolve()
      expect(choiceOptions(game)).toEqual(['dragon-card'])
      answer(game, ['dragon-card'])
      expect(ids(game, 1, 'graveyardCards')).toContain('dragon-card')
      untilChoice(game)
      expect(choiceOptions(game).sort()).toEqual(['giant', 'jace'])
      settle(game, ['jace'])
      expect(ids(game, 2, 'graveyardCards')).toContain('jace')
      expect(ids(game, 1)).toContain('mine')
      const declined = table(cards)
      declined.put(1, 'Dokuchi Silencer', 'dokuchi')
      declined.put(2, 'Hill Giant', 'giant')
      declined.put(1, 'Shivan Dragon', 'dragon-card', 'handCards')
      hit(declined, 'dokuchi')
      settle(declined, [''])
      expect(ids(declined, 2)).toContain('giant')
      expect(ids(declined, 1, 'handCards')).toEqual(['dragon-card'])
    })

    it('Ace sacrifices an artifact; when it does it gets a counter and fights up to one creature defending player controls', () => {
      const game = table(cards)
      game.put(1, 'Ace, Fearless Rebel', 'ace')
      game.put(1, 'Ornithopter', 'thopter')
      game.put(1, 'Grizzly Bears', 'mine')
      game.put(2, 'Grizzly Bears', 'bears')
      attack(game, 'ace')
      game.resolve()
      answer(game, ['thopter'])
      untilChoice(game)
      expect(choiceOptions(game)).toEqual(['bears'])
      settle(game, ['bears'])
      expect(getCounterAmount(game.onBattlefield(1, 'ace'), '+1/+1')).toBe(1)
      expect(ids(game, 2, 'graveyardCards')).toContain('bears')
      expect(game.onBattlefield(1, 'ace').damageMarked).toBe(2)
      // No target: the counter still happens.
      const alone = table(cards)
      alone.put(1, 'Ace, Fearless Rebel', 'ace')
      alone.put(1, 'Ornithopter', 'thopter')
      attack(alone, 'ace')
      settle(alone, ['thopter'])
      expect(getCounterAmount(alone.onBattlefield(1, 'ace'), '+1/+1')).toBe(1)
      // Declined: nothing.
      const declined = table(cards)
      declined.put(1, 'Ace, Fearless Rebel', 'ace')
      declined.put(1, 'Ornithopter', 'thopter')
      attack(declined, 'ace')
      settle(declined, [''])
      expect(ids(declined, 1)).toContain('thopter')
      expect(getCounterAmount(declined.onBattlefield(1, 'ace'), '+1/+1')).toBe(0)
    })
  })

  describe('L4C exiled cards, piles and digs', () => {
    it('Scarlet Witch exiles the top two face down and may cast a Hero or noncreature spell among the cards exiled with her', () => {
      const game = table(cards)
      game.put(1, 'Scarlet Witch, Chaotic Avenger', 'witch')
      onTop(game, 1, 'Grizzly Bears', 'top-bears')
      onTop(game, 1, 'Divination', 'top-divination')
      hit(game, 'witch')
      game.resolve()
      const exiled = game.seats[0].exileCards.map((card: any) => card.id).sort()
      expect(exiled).toEqual(['top-bears', 'top-divination'])
      expect(game.seats[0].exileCards.every((card: any) => card.faceDown === true && card.exiledWithCardId === 'witch')).toBe(true)
      expect(choiceOptions(game)).toEqual(['top-divination'])
      settle(game, ['top-divination'])
      expect(game.seats[0].handCards).toHaveLength(2)
      const hero = table(cards)
      hero.put(1, 'Scarlet Witch, Chaotic Avenger', 'witch')
      onTop(hero, 1, 'Amateur Hero', 'top-hero')
      hit(hero, 'witch')
      hero.resolve()
      expect(choiceOptions(hero)).toEqual(['top-hero'])
    })

    it('Sphinx of Clear Skies reveals X cards; an opponent splits them; one pile to hand, the other to the graveyard', () => {
      const game = table(cards)
      game.put(1, 'Sphinx of Clear Skies', 'sphinx')
      game.put(1, 'Island', 'island')
      game.put(1, 'Forest', 'forest')
      onTop(game, 1, 'Grizzly Bears', 'top-bears')
      onTop(game, 1, 'Divination', 'top-divination')
      hit(game, 'sphinx')
      game.resolve()
      // The opponent chooses the piles.
      expect(pending(game).chooserSeatId).toBe(2)
      settle(game, ['top-bears', 'pile-two'])
      expect(ids(game, 1, 'handCards')).toEqual(['top-divination'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['top-bears'])
    })

    it('Nine-Fingers Keene puts a Gate onto the battlefield and the rest on the bottom without nine Gates', () => {
      const game = table(cards)
      game.put(1, 'Nine-Fingers Keene', 'keene')
      onTop(game, 1, 'Azorius Guildgate', 'top-gate')
      onTop(game, 1, 'Hill Giant', 'top-giant')
      hit(game, 'keene')
      game.resolve()
      expect(choiceOptions(game)).toEqual(['top-gate'])
      settle(game, ['top-gate'])
      expect(ids(game, 1)).toContain('top-gate')
      expect(game.seats[0].handCards).toHaveLength(0)
      expect(game.seats[0].mainDeck).toHaveLength(5)
      const nine = table(cards)
      nine.put(1, 'Nine-Fingers Keene', 'keene')
      for (let index = 0; index < 8; index += 1) nine.put(1, 'Azorius Guildgate', `gate-${index}`)
      onTop(nine, 1, 'Azorius Guildgate', 'top-gate')
      onTop(nine, 1, 'Hill Giant', 'top-giant')
      hit(nine, 'keene')
      nine.resolve()
      settle(nine, ['top-gate'])
      expect(ids(nine, 1, 'handCards')).toContain('top-giant')
      expect(nine.seats[0].mainDeck).toHaveLength(0)
    })

    it('Nine-Fingers Keene has ward—pay 9 life', () => {
      const game = table(cards)
      game.put(1, 'Nine-Fingers Keene', 'keene')
      const bolt = game.cast(2, 'Lightning Bolt', 'bolt', { targetCardId: 'keene' })
      expect(bolt.ok, bolt.error).toBe(true)
      settle(game, ['pay'])
      expect(game.seats[1].lifeTotal).toBe(11)
    })

    it('Helmut Zemo casts an instant or sorcery with mana value up to his power from your graveyard and gets a counter', () => {
      const game = table(cards)
      game.put(1, 'Helmut Zemo, Mastermind', 'zemo')
      game.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Divination', 'divination', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant')
      attack(game, 'zemo')
      // Power 2: Divination (3) is not a legal target.
      expect(choiceOptions(game)).toEqual(['bolt'])
      game.trigger(game.answer(1, { value: 'bolt' }).events ?? [])
      game.resolve()
      const offer = pending(game)
      expect(offer?.decision?.type).toBe('castOffer')
      const option = offer.decision.options[0]
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 0 }
      const cast: any = castSpell(game.seats, game.state, 1, option.id, getCardSpellDefinition(option.spellCard), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      settle(game)
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(ids(game, 1, 'exileCards')).toContain('bolt')
      expect(getCounterAmount(game.onBattlefield(1, 'zemo'), '+1/+1')).toBe(1)
      const declined = table(cards)
      declined.put(1, 'Helmut Zemo, Mastermind', 'zemo')
      declined.put(1, 'Lightning Bolt', 'bolt', 'graveyardCards')
      attack(declined, 'zemo')
      settle(declined, ['bolt', 'none'])
      expect(getCounterAmount(declined.onBattlefield(1, 'zemo'), '+1/+1')).toBe(0)
      expect(ids(declined, 1, 'graveyardCards')).toContain('bolt')
    })

    it('Grime Gorger exiles up to one card of each card type from defending player\'s graveyard and counts them', () => {
      const game = table(cards)
      game.put(1, 'Grime Gorger', 'gorger')
      game.put(2, 'Grizzly Bears', 'bears', 'graveyardCards')
      game.put(2, 'Hill Giant', 'giant', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'bolt', 'graveyardCards')
      game.put(1, 'Divination', 'mine', 'graveyardCards')
      attack(game, 'gorger')
      game.resolve()
      // Creature first (Artifact and Battle have none): one of the two creatures, then the instant.
      expect(choiceOptions(game).sort()).toEqual(['bears', 'giant'])
      settle(game, ['bears', 'bolt'])
      expect(ids(game, 2, 'exileCards').sort()).toEqual(['bears', 'bolt'])
      expect(ids(game, 2, 'graveyardCards')).toEqual(['giant'])
      expect(ids(game, 1, 'graveyardCards')).toEqual(['mine'])
      expect(getCounterAmount(game.onBattlefield(1, 'gorger'), '+1/+1')).toBe(2)
    })
  })

  describe('L4C control given to the damaged player', () => {
    it('Blim gives that player a permanent you control; then each player loses life and discards for each permanent they control but don\'t own', () => {
      const game = table(cards)
      game.put(1, 'Blim, Comedic Genius', 'blim')
      game.put(1, 'Sol Ring', 'ring')
      game.put(2, 'Grizzly Bears', 'their-bears')
      for (const id of ['h1', 'h2', 'h3']) game.put(2, 'Hill Giant', id, 'handCards')
      hit(game, 'blim')
      expect(choiceOptions(game)).not.toContain('their-bears')
      settle(game, ['ring'])
      expect(ids(game, 2)).toContain('ring')
      expect(game.seats[1].lifeTotal).toBe(20 - 4 - 1)
      expect(game.seats[1].handCards).toHaveLength(2)
      expect(game.seats[0].lifeTotal).toBe(20)
    })

    it('Kain: that player gains control of it; then you draw, create tapped Treasures and lose life equal to the damage', () => {
      const game = table(cards)
      game.put(1, 'Kain, Traitorous Dragoon', 'kain')
      expect(game.view(game.onBattlefield(1, 'kain')).keywords).toContain('Flying')
      hit(game, 'kain')
      settle(game)
      expect(ids(game, 2)).toContain('kain')
      expect(game.seats[0].handCards).toHaveLength(2)
      const treasures = game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Treasure')
      expect(treasures).toHaveLength(2)
      expect(treasures.every((card: any) => card.rotation === 90)).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(18)
      // Not your turn: no flying for its new controller's opponent... it has flying only during its controller's turn.
      game.state.activeSeatId = 1
      expect(game.view(game.onBattlefield(2, 'kain')).keywords ?? []).not.toContain('Flying')
    })

    it('Neyam Shai Murad: that player may be made to return a permanent card; then they choose one in your graveyard for you', () => {
      const game = table(cards)
      game.put(1, 'Neyam Shai Murad', 'neyam')
      game.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      game.put(2, 'Lightning Bolt', 'their-bolt', 'graveyardCards')
      game.put(1, 'Serra Angel', 'my-angel', 'graveyardCards')
      game.put(1, 'Grizzly Bears', 'my-bears', 'graveyardCards')
      hit(game, 'neyam')
      expect(choiceOptions(game)).toEqual(['their-giant'])
      answer(game, 'their-giant')
      game.resolve()
      answer(game, 'yes')
      expect(ids(game, 2, 'handCards')).toEqual(['their-giant'])
      expect(pending(game).chooserSeatId).toBe(2)
      settle(game, ['my-bears'])
      expect(ids(game, 1)).toContain('my-bears')
      expect(ids(game, 1, 'graveyardCards')).toEqual(['my-angel'])
      const declined = table(cards)
      declined.put(1, 'Neyam Shai Murad', 'neyam')
      declined.put(2, 'Hill Giant', 'their-giant', 'graveyardCards')
      declined.put(1, 'Serra Angel', 'my-angel', 'graveyardCards')
      hit(declined, 'neyam')
      settle(declined, ['their-giant', 'no'])
      expect(ids(declined, 2, 'graveyardCards')).toEqual(['their-giant'])
      expect(ids(declined, 1, 'graveyardCards')).toEqual(['my-angel'])
    })
  })
})

describe("l6a-group-triggers", () => {
  // L6A: triggers on groups and on "a creature you control" (attacks alone, becomes blocked, menace attackers).
  let cards: Map<string, any>
  const NAMES = ['Beastmaster\'s Magemark', 'Spider-Man Noir', 'J. Jonah Jameson', 'Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Island', 'Swamp', 'The Destined Thief', 'Whirlwind, Killer Cyclone', 'Salvation Swan', 'Pawpatch Recruit', 'Deep Gnome Terramancer', 'Woodland Champion', 'Ingenious Artillerist', 'Raise the Alarm', 'Sol Ring', 'Mind Stone', 'Vulture, Feathered Fiend', 'Breeches, Brazen Plunderer', 'Malcolm, Keen-Eyed Navigator', 'Hordewing Skaab', 'Walking Corpse']
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })
  const table = () => familyTable(cards)
  const power = (game: any, id: string) => Number(game.view(game.find(id)).power)
  const toughness = (game: any, id: string) => Number(game.view(game.find(id)).toughness)

  describe('Beastmaster\'s Magemark', () => {
    it('gives enchanted creatures you control +1/+1 and +1/+1 more for each creature blocking an enchanted one', () => {
      const game = table()
      game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Hill Giant', 'giant')
      game.put(2, 'Grizzly Bears', 'b1'); game.put(2, 'Hill Giant', 'b2')
      game.put(1, 'Beastmaster\'s Magemark', 'mark').attachedToCardId = 'bears'
      expect(power(game, 'bears')).toBe(3)
      expect(power(game, 'giant')).toBe(3)
      game.attack('bears', 'giant')
      game.runTo('declareBlockers')
      block(game, 'b1', 'bears'); block(game, 'b2', 'bears')
      finishBlocks(game)
      game.drain()
      expect(power(game, 'bears')).toBe(5)
      expect(toughness(game, 'bears')).toBe(5)
      // The creature that isn't enchanted gets nothing when it becomes blocked.
      const other = table()
      other.put(1, 'Grizzly Bears', 'bears'); other.put(1, 'Hill Giant', 'giant')
      other.put(2, 'Grizzly Bears', 'b1')
      other.put(1, 'Beastmaster\'s Magemark', 'mark').attachedToCardId = 'bears'
      other.attack('giant')
      other.runTo('declareBlockers')
      block(other, 'b1', 'giant')
      finishBlocks(other)
      other.drain()
      expect(power(other, 'giant')).toBe(3)
      expect(other.state.stack).toHaveLength(0)
    })
  })

  describe('Spider-Man Noir', () => {
    it('puts a +1/+1 counter on a creature that attacks alone and surveils for the counters on it', () => {
      const game = table()
      game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.find('bears').plusOneCounters).toBe(1)
      expect(power(game, 'bears')).toBe(3)
    })
    it('does not trigger when two creatures attack', () => {
      const game = table()
      game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears', 'noir')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('J. Jonah Jameson', () => {
    it('creates a Treasure when a creature you control with menace attacks, not for one without', () => {
      const game = table()
      game.put(1, 'J. Jonah Jameson', 'jjj'); game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain()
      expect(game.tokens(1, 'Treasure')).toHaveLength(0)
      const other = table()
      other.put(1, 'J. Jonah Jameson', 'jjj'); other.put(1, 'Spider-Man Noir', 'noir')
      other.attack('noir')
      other.drain()
      expect(other.tokens(1, 'Treasure')).toHaveLength(1)
    })
    it('suspects up to one target creature when it enters', () => {
      const game = table()
      game.put(2, 'Grizzly Bears', 'bears')
      game.run('J. Jonah Jameson', {}, {}, ['bears'])
      expect(game.view(game.find('bears')).keywords).toContain('Menace')
      // "Up to one": declining the target suspects nothing.
      const none = table()
      none.put(2, 'Grizzly Bears', 'bears')
      none.run('J. Jonah Jameson', {}, {}, [[]])
      expect(none.view(none.find('bears')).keywords ?? []).not.toContain('Menace')
    })
  })

  describe('The Destined Thief', () => {
    it('draws and discards once when two creatures deal combat damage to a player, not when a blocker takes it', () => {
      const game = table()
      game.put(1, 'The Destined Thief', 'thief'); game.put(1, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.put(1, 'Island', 'extra', 'handCards')
      const hand = game.seats[0].handCards.length
      game.attack('giant', 'bears')
      game.dealCombatDamage()
      game.drain()
      // One draw and one discard for the whole batch (not a trigger for each creature).
      expect(game.seats[0].handCards.length).toBe(hand)
      expect(game.seats[1].lifeTotal).toBe(20 - 3 - 2)
      expect(game.zone(1, 'graveyardCards').length).toBe(1)
    })
    it('draws three cards instead with a full party (Cleric, Rogue, Warrior and Wizard)', () => {
      const game = table()
      game.put(1, 'The Destined Thief', 'thief'); game.put(1, 'Salvation Swan', 'cleric'); game.put(1, 'Pawpatch Recruit', 'warrior')
      game.put(1, 'Deep Gnome Terramancer', 'wizard'); game.put(1, 'Hill Giant', 'giant')
      const library = game.seats[0].mainDeck.length
      game.attack('giant')
      game.dealCombatDamage()
      game.drain()
      expect(library - game.seats[0].mainDeck.length).toBe(3)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(0)
    })
    it('does not trigger when the attacker is blocked and no player is dealt damage', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'giant'); game.put(1, 'The Destined Thief', 'thief'); game.put(2, 'Hill Giant', 'wall')
      game.attack('giant')
      game.runTo('declareBlockers')
      block(game, 'wall', 'giant')
      finishBlocks(game)
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(0)
    })
    it('can\'t be blocked, and gives another creature that this turn', () => {
      const game = table()
      game.put(1, 'The Destined Thief', 'thief'); game.put(1, 'Grizzly Bears', 'bears')
      expect(game.view(game.find('thief')).keywords).toContain('Can\'t be blocked')
      game.act('thief', { targetCardId: 'bears' })
      expect(game.view(game.find('bears')).keywords).toContain('Can\'t be blocked')
    })
  })

  describe('Whirlwind, Killer Cyclone', () => {
    it('stops a creature of the attacked player from blocking when a creature that entered this turn attacks', () => {
      const game = table()
      game.put(1, 'Whirlwind, Killer Cyclone', 'whirl'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.find('whirl').enteredTurnNumber = game.state.turnNumber
      game.state.cardsEnteredOrChangedControlThisTurn = ['whirl']
      game.attack('whirl')
      game.drain(['giant'])
      expect(game.view(game.find('giant')).keywords ?? []).toContain('Can\'t block')
    })
    it('does not trigger for creatures that were there since the turn began', () => {
      const game = table()
      game.put(1, 'Whirlwind, Killer Cyclone', 'whirl'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      game.attack('bears')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  const entered = (game: any, seatId: number, ...ids: string[]) => game.trigger(ids.map((id) => {
    const card = game.find(id)
    return { type: 'permanent-entered', cardId: id, seatId, ownerSeatId: seatId, cardName: card.name, name: card.name, typeLine: card.type_line, sourceZone: 'hand' }
  }))

  describe('Woodland Champion', () => {
    it('gets a +1/+1 counter for each token that entered together, once for the batch', () => {
      const game = table()
      game.put(1, 'Woodland Champion', 'champion')
      game.run('Raise the Alarm')
      expect(game.tokens(1, 'Soldier')).toHaveLength(2)
      expect(game.find('champion').plusOneCounters).toBe(2)
    })
    it('ignores nontoken permanents and tokens an opponent controls', () => {
      const game = table()
      game.put(1, 'Woodland Champion', 'champion'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Grizzly Bears', 'theirs')
      entered(game, 1, 'bears')
      expect(game.state.stack).toHaveLength(0)
      game.put(2, 'Raise the Alarm', 'alarm-copy')
      game.seats[1].battlefieldCards.find((card: any) => card.id === 'alarm-copy').isToken = true
      entered(game, 2, 'alarm-copy')
      expect(game.state.stack).toHaveLength(0)
      expect(game.find('champion').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('Ingenious Artillerist', () => {
    it('deals damage to each opponent equal to the artifacts that entered together', () => {
      const game = table()
      game.put(1, 'Ingenious Artillerist', 'artillerist'); game.put(1, 'Sol Ring', 'ring'); game.put(1, 'Mind Stone', 'stone')
      entered(game, 1, 'ring', 'stone')
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('does not trigger for an artifact an opponent controls or a nonartifact', () => {
      const game = table()
      game.put(1, 'Ingenious Artillerist', 'artillerist'); game.put(2, 'Sol Ring', 'ring'); game.put(1, 'Grizzly Bears', 'bears')
      entered(game, 2, 'ring'); entered(game, 1, 'bears')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Vulture, Feathered Fiend', () => {
    it('puts a +1/+1 counter on each creature with flying that dealt combat damage and draws once', () => {
      const game = table()
      game.put(1, 'Vulture, Feathered Fiend', 'vulture'); game.put(1, 'Serra Angel', 'angel'); game.put(1, 'Hill Giant', 'giant')
      const library = game.seats[0].mainDeck.length
      game.attack('vulture', 'angel', 'giant')
      game.dealCombatDamage()
      game.drain()
      expect(game.find('vulture').plusOneCounters).toBe(1)
      expect(game.find('angel').plusOneCounters).toBe(1)
      expect(game.find('giant').plusOneCounters ?? 0).toBe(0)
      expect(library - game.seats[0].mainDeck.length).toBe(1)
    })
    it('does not trigger when only a creature without flying deals damage', () => {
      const game = table()
      game.put(1, 'Vulture, Feathered Fiend', 'vulture'); game.put(1, 'Hill Giant', 'giant')
      game.attack('giant')
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Breeches, Brazen Plunderer and Malcolm, Keen-Eyed Navigator', () => {
    it('exiles the top card of the damaged opponent\'s library to play this turn, once for two Pirates', () => {
      const game = table()
      game.put(1, 'Breeches, Brazen Plunderer', 'breeches'); game.put(1, 'Malcolm, Keen-Eyed Navigator', 'malcolm')
      const library = game.seats[1].mainDeck.length
      game.attack('breeches', 'malcolm')
      game.dealCombatDamage()
      game.drain()
      expect(library - game.seats[1].mainDeck.length).toBe(1)
      expect(game.seats[0].exileCards).toHaveLength(1)
      expect(game.seats[0].exileCards[0].landImpulsePermission).toBeDefined()
      // Malcolm: one Treasure for the one opponent dealt damage.
      expect(game.tokens(1, 'Treasure')).toHaveLength(1)
    })
    it('does nothing for a creature that is not a Pirate, or when the Pirate is blocked by a creature', () => {
      const game = table()
      game.put(1, 'Breeches, Brazen Plunderer', 'breeches'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'wall'); game.put(2, 'Hill Giant', 'wall2')
      game.attack('giant', 'breeches')
      game.runTo('declareBlockers')
      block(game, 'wall', 'breeches'); block(game, 'wall2', 'breeches')
      finishBlocks(game)
      game.dealCombatDamage()
      game.drain()
      // The blocked Pirate dealt damage to a creature, not to an opponent: no trigger. The Giant is no Pirate.
      expect(game.seats[0].exileCards).toHaveLength(0)
      expect(game.seats[1].exileCards).toHaveLength(0)
    })
  })

  describe('Hordewing Skaab', () => {
    it('gives other Zombies you control flying, and not itself twice or an opponent\'s Zombies', () => {
      const game = table()
      game.put(1, 'Hordewing Skaab', 'skaab'); game.put(1, 'Walking Corpse', 'mine'); game.put(2, 'Walking Corpse', 'theirs')
      expect(game.view(game.find('mine')).keywords).toContain('Flying')
      expect(game.view(game.find('theirs')).keywords ?? []).not.toContain('Flying')
    })
    it('may draw for each opponent dealt damage by Zombies, then discards that many', () => {
      const game = table()
      game.put(1, 'Hordewing Skaab', 'skaab'); game.put(1, 'Walking Corpse', 'corpse'); game.put(1, 'Island', 'spare', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.attack('skaab', 'corpse')
      game.dealCombatDamage()
      game.drain(['yes'])
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toHaveLength(1)
    })
    it('does nothing if the player declines, or when a non-Zombie deals the damage', () => {
      const declined = table()
      declined.put(1, 'Hordewing Skaab', 'skaab'); declined.put(1, 'Island', 'spare', 'handCards')
      const library = declined.seats[0].mainDeck.length
      declined.attack('skaab')
      declined.dealCombatDamage()
      declined.drain(['no'])
      expect(declined.seats[0].mainDeck.length).toBe(library)
      const other = table()
      other.put(1, 'Hordewing Skaab', 'skaab'); other.put(1, 'Hill Giant', 'giant')
      other.attack('giant')
      other.dealCombatDamage()
      expect(other.state.stack).toHaveLength(0)
    })
  })
})

describe("l6c-group-triggers", () => {
  // L6C: "whenever a creature you control enters this turn" and other group triggers.
  let cards: Map<string, any>
  const NAMES = ['First Day of Class', 'Pyrogoyf', 'Voracious Brood', 'Perimeter Captain', 'Master Symmetrist', 'Fecund Greenshell', 'Vulture, Feathered Fiend', 'Zurgo and Ojutai', 'Moss-Pit Skeleton', 'Spider-Man Noir', 'Enduring Scalelord', 'Unblinking Bleb', 'Pine Walker', 'Experiment Twelve', 'Pyrotechnic Performer', 'Printlifter Ooze', 'Projektor Inspector', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain', 'Forest']
  // The card map leaves out the catalog's keyword costs (morph, disguise): add them from the profiles.
  beforeAll(async () => {
    cards = await loadCommanderCardMap(NAMES)
    for (const profile of await loadCommanderCardProfiles(NAMES) as any[]) {
      cards.set(profile.name, { ...cards.get(profile.name), keywordValues: profile.keywordValues, keywordCosts: profile.keywordCosts })
    }
  })
  const table = () => familyTable(cards)

  describe('First Day of Class', () => {
    it('puts a +1/+1 counter and haste on each creature you control that enters this turn, and Learn discards to draw', () => {
      const game = table()
      game.put(1, 'Island', 'spare', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.run('First Day of Class', {}, {}, ['spare'])
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      game.enter('Grizzly Bears', 'bears')
      game.drain()
      game.enter('Hill Giant', 'giant')
      game.drain()
      for (const id of ['bears', 'giant']) {
        expect(game.find(id).plusOneCounters, id).toBe(1)
        expect(game.view(game.find(id)).keywords, id).toContain('Haste')
      }
    })
    it('ignores an opponent\'s creature, and a creature entering after the turn ended; Learn may be declined', () => {
      const game = table()
      game.put(1, 'Island', 'spare', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.run('First Day of Class', {}, {}, ['decline'])
      expect(game.seats[0].mainDeck.length).toBe(library)
      game.enter('Grizzly Bears', 'theirs', 2)
      expect(game.state.stack).toHaveLength(0)
      game.state.turnNumber += 1
      game.enter('Hill Giant', 'late')
      expect(game.state.stack).toHaveLength(0)
      expect(game.find('late').plusOneCounters ?? 0).toBe(0)
    })
  })

  describe('Pyrogoyf', () => {
    it('is as big as the card types in all graveyards (+1 toughness) and deals damage equal to its power when it enters', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards'); game.put(2, 'Island', 'land', 'graveyardCards')
      game.run('Pyrogoyf', {}, {}, [])
      const goyf = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Pyrogoyf')
      expect([Number(game.view(goyf).power), Number(game.view(goyf).toughness)]).toEqual([2, 3])
      // The trigger had a target (the first option: a player or permanent) and dealt 2 damage to it.
      const damaged = game.seats.reduce((total: number, seat: any) => total + (20 - seat.lifeTotal)
        + seat.battlefieldCards.reduce((sum: number, card: any) => sum + (card.damageMarked ?? 0), 0), 0)
      expect(damaged).toBe(2)
    })
    it('does not trigger when a creature that is not a Lhurgoyf enters', () => {
      const game = table()
      game.put(1, 'Pyrogoyf', 'goyf')
      game.enter('Grizzly Bears', 'bears')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Voracious Brood', () => {
    const intoGraveyard = (game: any, seatId: number, ...ids: string[]) => game.trigger([{ type: 'cards-put-into-graveyard', seatId, cardIds: ids }])
    it('enters with a counter for each creature card in your graveyard', () => {
      const game = table()
      game.put(1, 'Hill Giant', 'a', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'b', 'graveyardCards'); game.put(1, 'Island', 'c', 'graveyardCards')
      game.put(2, 'Hill Giant', 'theirs', 'graveyardCards')
      game.run('Voracious Brood')
      const brood = game.seats[0].battlefieldCards.find((card: any) => card.name === 'Voracious Brood')
      expect(brood.plusOneCounters).toBe(2)
    })
    it('gets that many counters for the creature cards put into your graveyard together, not for lands or an opponent\'s cards', () => {
      const game = table()
      game.put(1, 'Voracious Brood', 'brood')
      game.put(1, 'Hill Giant', 'a', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'b', 'graveyardCards'); game.put(1, 'Island', 'c', 'graveyardCards')
      intoGraveyard(game, 1, 'a', 'b', 'c')
      expect(game.state.stack).toHaveLength(1)
      game.drain()
      expect(game.find('brood').plusOneCounters).toBe(2)
      game.put(1, 'Island', 'd', 'graveyardCards'); game.put(2, 'Hill Giant', 'e', 'graveyardCards')
      intoGraveyard(game, 1, 'd'); intoGraveyard(game, 2, 'e')
      expect(game.state.stack).toHaveLength(0)
    })
  })

  // Face-up triggers: the creature is cast face down (morph or disguise) and turned face up by the real keyword action.
  const faceDown = (game: any, name: string, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    const card = game.put(seatId, name, id, 'handCards')
    game.mana()
    const active = game.state.activeSeatId
    game.state.activeSeatId = seatId
    game.state.prioritySeatId = seatId
    const cast: any = game.castRaw(seatId, name, `${id}-cast`, {}, { [kind]: true })
    expect(cast.ok, cast.error).toBe(true)
    game.drain()
    game.state.activeSeatId = active
    game.state.prioritySeatId = active
    return game.seats[seatId - 1].battlefieldCards.find((permanent: any) => permanent.name === name || permanent.id === `${id}-cast`)
  }
  const turnUp = (game: any, id: string, kind: 'morph' | 'disguise', seatId = 1) => {
    game.mana()
    game.state.prioritySeatId = seatId
    const turned: any = activateKeywordAbility(game.seats, game.state, seatId, id, kind, undefined, getBattlefieldTriggeredAbilities)
    expect(turned.ok, turned.error).toBe(true)
    return turned
  }
  const faceUpId = (game: any, name: string, kind: 'morph' | 'disguise', seatId = 1) => {
    const permanent = faceDown(game, name, `${name}-face-down`, kind, seatId)
    return permanent.id
  }

  describe('face-up triggers', () => {
    it('Unblinking Bleb scries 2 when any permanent is turned face up, and the player may decline', () => {
      const game = table()
      game.put(1, 'Unblinking Bleb', 'bleb')
      const id = faceUpId(game, 'Pine Walker', 'morph')
      turnUp(game, id, 'morph')
      expect(game.state.stack.length).toBeGreaterThan(0)
      game.drain(['yes'])
      const declined = table()
      declined.put(1, 'Unblinking Bleb', 'bleb')
      turnUp(declined, faceUpId(declined, 'Pine Walker', 'morph'), 'morph')
      declined.drain(['no'])
      expect(declined.seats[0].pendingInspection).toBeFalsy()
    })
    it('Pine Walker untaps the creature that was turned face up', () => {
      const game = table()
      game.put(1, 'Pine Walker', 'walker')
      const id = faceUpId(game, 'Experiment Twelve', 'disguise')
      game.find(id).rotation = 90
      turnUp(game, id, 'disguise')
      game.drain()
      expect(game.find(id).rotation).toBe(0)
    })
    it('Experiment Twelve puts counters equal to the power of the creature turned face up, but not for an opponent\'s creature', () => {
      const game = table()
      game.put(1, 'Experiment Twelve', 'twelve')
      const id = faceUpId(game, 'Pyrotechnic Performer', 'disguise')
      turnUp(game, id, 'disguise')
      game.drain()
      // Pyrotechnic Performer is a 3/2: it gets 3 counters; its own damage trigger is also on the stack's way.
      expect(game.find(id).plusOneCounters).toBe(3)
      const theirs = table()
      theirs.put(1, 'Experiment Twelve', 'twelve')
      turnUp(theirs, faceUpId(theirs, 'Pyrotechnic Performer', 'disguise', 2), 'disguise', 2)
      // Only the opponent\'s own Performer triggers (for its controller), not Experiment Twelve.
      expect(theirs.state.stack.filter((item: any) => item.sourceCardId === 'twelve')).toHaveLength(0)
    })
    it('Pyrotechnic Performer deals damage equal to the power of the creature turned face up to each opponent', () => {
      const game = table()
      const id = faceUpId(game, 'Pyrotechnic Performer', 'disguise')
      turnUp(game, id, 'disguise')
      game.drain()
      expect(game.seats[1].lifeTotal).toBe(17)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('Printlifter Ooze makes an Ooze with a counter for each creature you control', () => {
      const game = table()
      game.put(1, 'Printlifter Ooze', 'ooze'); game.put(1, 'Grizzly Bears', 'bears')
      const id = faceUpId(game, 'Experiment Twelve', 'disguise')
      turnUp(game, id, 'disguise')
      game.drain()
      const tokens = game.tokens(1, 'Ooze')
      expect(tokens).toHaveLength(1)
      // Printlifter Ooze, Grizzly Bears and the creature turned face up (Experiment Twelve's own trigger adds counters to it).
      expect(tokens[0].plusOneCounters).toBeGreaterThanOrEqual(3)
      expect(game.view(tokens[0]).keywords).toContain('Trample')
    })
    it('Projektor Inspector loots when a Detective you control enters or is turned face up, not for another creature type', () => {
      const game = table()
      game.put(1, 'Island', 'spare', 'handCards')
      const library = game.seats[0].mainDeck.length
      game.enter('Projektor Inspector', 'inspector')
      game.drain(['yes', 'spare'])
      expect(library - game.seats[0].mainDeck.length).toBe(1)
      expect(game.zone(1, 'graveyardCards')).toContain('spare')
      const other = table()
      other.put(1, 'Projektor Inspector', 'inspector')
      other.enter('Grizzly Bears', 'bears')
      expect(other.state.stack).toHaveLength(0)
      const faceUp = table()
      faceUp.put(1, 'Projektor Inspector', 'inspector')
      const bleb = faceUpId(faceUp, 'Pine Walker', 'morph')
      turnUp(faceUp, bleb, 'morph')
      expect(faceUp.state.stack.filter((item: any) => item.sourceCardId === 'inspector')).toHaveLength(0)
    })
  })

  describe('Perimeter Captain', () => {
    const blocked = (game: any, blocker: string) => {
      game.attackAs(2, 'giant')
      game.runTo('declareBlockers')
      block(game, blocker, 'giant', 1)
      finishBlocks(game)
    }
    it('may gain 2 life when a creature with defender you control blocks (itself, a block with no other defender), and may decline', () => {
      const game = table()
      game.put(1, 'Perimeter Captain', 'captain'); game.put(2, 'Hill Giant', 'giant')
      game.state.activeSeatId = 2
      blocked(game, 'captain')
      game.drain(['yes'])
      expect(game.seats[0].lifeTotal).toBe(22)
      const declined = table()
      declined.put(1, 'Perimeter Captain', 'captain'); declined.put(2, 'Hill Giant', 'giant')
      blocked(declined, 'captain')
      declined.drain(['no'])
      expect(declined.seats[0].lifeTotal).toBe(20)
    })
    it('does nothing when a creature without defender blocks', () => {
      const game = table()
      game.put(1, 'Perimeter Captain', 'captain'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'giant')
      blocked(game, 'bears')
      game.drain()
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.state.stack).toHaveLength(0)
    })
  })

  describe('Master Symmetrist', () => {
    it('gives trample to an attacker whose power equals its toughness, not to one whose does not', () => {
      const game = table()
      game.put(1, 'Master Symmetrist', 'symmetrist'); game.put(1, 'Grizzly Bears', 'bears'); game.put(1, 'Vulture, Feathered Fiend', 'vulture')
      game.attack('bears', 'vulture')
      game.drain()
      expect(game.view(game.find('bears')).keywords).toContain('Trample')
      expect(game.view(game.find('vulture')).keywords ?? []).not.toContain('Trample')
    })
  })

  describe('Fecund Greenshell', () => {
    const onTop = (game: any, name: string, id: string) => game.put(1, name, id, 'mainDeck')
    it('puts a land from the top onto the battlefield tapped, or any other card into your hand, when a creature with toughness over power enters', () => {
      const land = table()
      onTop(land, 'Grizzly Bears', 'under')
      onTop(land, 'Forest', 'top-land')
      land.enter('Fecund Greenshell', 'shell')
      land.drain(['top-land'])
      expect(land.find('top-land')).toBeDefined()
      expect(land.find('top-land').rotation).not.toBe(0)
      // "Otherwise" doesn't look at the next card: the nonland under the land stays in the library.
      expect(land.zone(1, 'handCards')).not.toContain('under')
      const spell = table()
      onTop(spell, 'Grizzly Bears', 'top-spell')
      spell.enter('Fecund Greenshell', 'shell')
      spell.drain()
      expect(spell.zone(1, 'handCards')).toContain('top-spell')
    })
    it('leaves a declined land on top, and ignores a creature whose toughness is not greater than its power', () => {
      const game = table()
      onTop(game, 'Forest', 'top-land')
      game.put(1, 'Fecund Greenshell', 'shell')
      game.enter('Hill Giant', 'giant')
      expect(game.state.stack).toHaveLength(0)
      game.enter('Vulture, Feathered Fiend', 'vulture')
      game.drain([[]])
      expect(game.find('top-land')).toBeUndefined()
      expect(game.zone(1, 'handCards')).not.toContain('top-land')
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('top-land')
    })
    it('gives creatures you control +2/+2 with ten or more lands, and not with nine', () => {
      const game = table()
      game.put(1, 'Fecund Greenshell', 'shell'); game.put(1, 'Hill Giant', 'giant')
      for (let index = 0; index < 9; index += 1) game.put(1, 'Forest', `land-${index}`)
      expect(Number(game.view(game.find('giant')).power)).toBe(3)
      game.put(1, 'Forest', 'land-9')
      expect(Number(game.view(game.find('giant')).power)).toBe(5)
    })
  })

  describe('Zurgo and Ojutai', () => {
    const library = (game: any) => game.seats[0].mainDeck.map((card: any) => card.id)
    const setup = () => {
      const game = table()
      game.put(1, 'Zurgo and Ojutai', 'zurgo'); game.put(1, 'Enduring Scalelord', 'scalelord'); game.put(1, 'Hill Giant', 'giant')
      game.find('zurgo').enteredTurnNumber = 0
      // The library's top card is the last: t1, t2, t3 are the top three.
      for (const id of ['t3', 't2', 't1']) game.put(1, 'Grizzly Bears', id, 'mainDeck')
      return game
    }
    it('looks at the top three, takes one into hand, puts the rest on the bottom, and may return one of the Dragons that dealt damage', () => {
      const game = setup()
      game.attack('zurgo', 'scalelord', 'giant')
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(1)
      game.drain(['t2', ['t1', 't3'], 'scalelord'])
      expect(game.zone(1, 'handCards')).toContain('t2')
      expect(game.zone(1, 'handCards')).toContain('scalelord')
      expect(game.find('scalelord')).toBeUndefined()
      expect(library(game).slice(0, 2).sort()).toEqual(['t1', 't3'])
      expect(game.find('zurgo')).toBeDefined()
    })
    it('does not trigger for a creature that is not a Dragon, and is hexproof only the turn it entered', () => {
      const game = setup()
      game.put(1, 'Island', 'x', 'mainDeck')
      game.attack('giant')
      game.dealCombatDamage()
      expect(game.state.stack).toHaveLength(0)
      expect(game.view(game.find('zurgo')).keywords ?? []).not.toContain('Hexproof')
      const fresh = table()
      fresh.put(1, 'Zurgo and Ojutai', 'zurgo')
      fresh.find('zurgo').enteredTurnNumber = fresh.state.turnNumber
      fresh.state.cardsEnteredOrChangedControlThisTurn = ['zurgo']
      expect(fresh.view(fresh.find('zurgo')).keywords).toContain('Hexproof')
    })
  })

  describe('Moss-Pit Skeleton', () => {
    it('enters with three +1/+1 counters only if kicked', () => {
      const kicked = table()
      kicked.run('Moss-Pit Skeleton', {}, { costs: { optional: ['kicker'] } })
      expect(kicked.seats[0].battlefieldCards.find((card: any) => card.name === 'Moss-Pit Skeleton').plusOneCounters).toBe(3)
      const plain = table()
      plain.run('Moss-Pit Skeleton')
      expect(plain.seats[0].battlefieldCards.find((card: any) => card.name === 'Moss-Pit Skeleton').plusOneCounters ?? 0).toBe(0)
    })
    it('may go from the graveyard on top of your library when counters are put on a creature you control', () => {
      const game = table()
      game.put(1, 'Moss-Pit Skeleton', 'skeleton', 'graveyardCards'); game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['yes'])
      expect(game.zone(1, 'graveyardCards')).not.toContain('skeleton')
      expect(game.seats[0].mainDeck[game.seats[0].mainDeck.length - 1].id).toBe('skeleton')
    })
    it('stays put when declined, and does nothing for counters on an opponent\'s creature or from the battlefield', () => {
      const game = table()
      game.put(1, 'Moss-Pit Skeleton', 'skeleton', 'graveyardCards'); game.put(1, 'Spider-Man Noir', 'noir'); game.put(1, 'Grizzly Bears', 'bears')
      game.attack('bears')
      game.drain(['no'])
      expect(game.zone(1, 'graveyardCards')).toContain('skeleton')
      const other = table()
      other.put(1, 'Moss-Pit Skeleton', 'skeleton', 'graveyardCards'); other.put(2, 'Grizzly Bears', 'theirs')
      other.trigger([{ type: 'counter-added', cardId: 'theirs', seatId: 2, counterType: '+1/+1', amount: 1 }])
      expect(other.state.stack).toHaveLength(0)
    })
  })
})
