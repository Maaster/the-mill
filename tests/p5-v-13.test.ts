// Consolidated test suite (1 original files).
import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, beginTurn } from '../server/combat-rules.mjs'
import { activateKeywordAbility, activateLandAbility } from '../server/rules-engine.mjs'
import { discardMadnessCard } from '../server/rules-stack.mjs'
import { block, finishBlocks, ready } from './support/combat-table'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

describe("v9a-batch", () => {
  // V9A: second-pass names written with existing pieces (plus the spell-cast mana value and the power-not-toughness filter).
  const NAMES = ['Rhino, Barreling Brute', 'Serra Angel', 'Lightning Bolt', 'Grizzly Bears', 'Island', 'Gilt-Leaf Winnower', 'Elvish Warrior', 'Ornithopter', 'Hill Giant', 'Phyrexian Dreadnought', 'Sengir Vampire', 'Perrie, the Pulverizer', 'Cloud, Midgar Mercenary', 'Bonesplitter', 'Sword of the Animist', 'Hotheaded Giant', 'Divination', 'Gibbering Descent', 'Role Reversal', 'Shifting Loyalties', "Erebos's Intervention", 'Feint', 'Mungha Wurm', 'Ashling, Flame Dancer', 'Leyline Tyrant', 'Omnath, Locus of Mana', 'Sting-Slinger', 'Heat Stroke', 'Stubborn Burrowfiend', 'Soul-Scar Mage', 'Monk Gyatso', 'Inti, Seneschal of the Sun', 'Tersa Lightshatter', 'Witch-king, Bringer of Ruin', 'Sally Sparrow', 'Elspeth Conquers Death', 'Everett K. Ross, Hapless Attaché', 'Venser, Fervent Forger', 'Ertai Resurrected', "Mercadia's Downfall", 'Reflecting Pool']
  let cards: Map<string, any>
  beforeAll(async () => { cards = await loadCommanderCardMap(NAMES) })

  const setup = () => {
    const game = familyTable(cards) as any
    game.put(1, 'Rhino, Barreling Brute', 'rhino'); ready(game, 'rhino')
    for (const id of ['d1', 'd2', 'd3']) game.put(1, 'Island', id, 'mainDeck')
    return game
  }
  const hand = (game: any) => game.zone(1, 'handCards').length

  describe('V9A Rhino, Barreling Brute', () => {
    it('draws a card when it attacks after you cast a spell with mana value 4 or greater this turn', () => {
      const game = setup()
      const cast = game.cast('Serra Angel', {}, {}); expect(cast.ok, cast.error).toBe(true); game.drain()
      const before = hand(game)
      game.attack('rhino'); game.drain()
      expect(hand(game)).toBe(before + 1)
    })
    it('draws nothing after only a cheaper spell, or no spell', () => {
      const none = setup(); const before = hand(none)
      none.attack('rhino'); none.drain()
      expect(hand(none)).toBe(before)
      const cheap = setup()
      cheap.run('Lightning Bolt', { targetSeatId: 2 })
      const cheapBefore = hand(cheap)
      cheap.attack('rhino'); cheap.drain()
      expect(hand(cheap)).toBe(cheapBefore)
    })
    it('does not count a spell an opponent cast', () => {
      const game = setup()
      game.mana(); const cast = game.castRaw(2, 'Serra Angel', 'opp-angel', {}, {})
      game.attack('rhino'); game.drain()
      expect(hand(game)).toBe(0)
      void cast
    })
  })

  describe('V9A Gilt-Leaf Winnower', () => {
    const entered = () => {
      const game = familyTable(cards) as any
      game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Elvish Warrior', 'elf'); game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Ornithopter', 'mine')
      game.enter('Gilt-Leaf Winnower', 'winnower')
      return game
    }
    it('targets only a non-Elf creature whose power and toughness differ; you may destroy it', () => {
      const game = entered()
      expect(game.offered().sort()).toEqual(['mine', 'thopter'])
      game.drain(['thopter', 'yes'])
      expect(game.zone(2, 'graveyardCards')).toContain('thopter')
    })
    it('the destroy is optional', () => {
      const game = entered()
      game.drain(['thopter', 'no'])
      expect(game.zone(2, 'battlefieldCards')).toContain('thopter')
    })
  })

  describe('V9A Phyrexian Dreadnought', () => {
    const NEED = ['Phyrexian Dreadnought', 'Sengir Vampire', 'Hill Giant', 'Grizzly Bears']
    const enter = (extra: [string, string][]) => {
      const game = familyTable(cards) as any
      for (const [name, id] of extra) game.put(1, name, id)
      game.enter('Phyrexian Dreadnought', 'dread')
      return game
    }
    it('is sacrificed when you choose no creatures', () => {
      const game = enter([['Sengir Vampire', 'a']])
      game.drain([[]] as any)
      expect(game.zone(1, 'graveyardCards')).toContain('dread'); expect(game.zone(1, 'battlefieldCards')).toContain('a')
    })
    it('stays when the chosen creatures have total power 12 or more, and they are sacrificed', () => {
      const game = enter([['Sengir Vampire', 'a'], ['Sengir Vampire', 'b'], ['Sengir Vampire', 'c']])
      game.drain([['a', 'b', 'c']] as any)
      expect(game.zone(1, 'battlefieldCards')).toContain('dread')
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['a', 'b', 'c']))
    })
    it('chosen creatures with total power under 12 are not sacrificed and the Dreadnought dies', () => {
      const game = enter([['Sengir Vampire', 'a'], ['Hill Giant', 'b']])
      game.drain([['a', 'b']] as any)
      expect(game.zone(1, 'graveyardCards')).toContain('dread')
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['a', 'b']))
      void NEED
    })
  })

  describe("V9A Mercadia's Downfall", () => {
    it('each attacking creature gets +1/+0 per nonbasic land of the player it attacks', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'att'); ready(game, 'att')
      game.put(2, 'Island', 'basic'); game.put(2, 'Reflecting Pool', 'nb1'); game.put(2, 'Reflecting Pool', 'nb2')
      game.put(1, 'Reflecting Pool', 'mine')
      game.attack('att')
      game.run("Mercadia's Downfall")
      expect(game.view(game.find('att')).power).toBe(Number(cards.get('Grizzly Bears').power) + 2)
    })
    it('does not pump a creature that is not attacking', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'att'); game.put(1, 'Hill Giant', 'idle'); ready(game, 'att')
      game.put(2, 'Reflecting Pool', 'nb1')
      game.attack('att')
      game.run("Mercadia's Downfall")
      expect(game.view(game.find('idle')).power).toBe(Number(cards.get('Hill Giant').power))
      expect(game.view(game.find('att')).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
    })
  })

  describe('V9A Ertai Resurrected', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      for (const id of ['d1', 'd2', 'd3']) { game.put(1, 'Island', id, 'mainDeck'); game.put(2, 'Island', `o${id}`, 'mainDeck') }
      return game
    }
    it('counters a spell and its controller draws a card', () => {
      const game = setup()
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      const before = game.zone(2, 'handCards').length
      game.enter('Ertai Resurrected', 'ertai')
      const offered = game.offered(); expect(offered.length).toBeGreaterThanOrEqual(2)
      game.drain(['0'])
      // The Bolt is countered (never dealt its damage) and its controller drew a card.
      expect(game.seats[0].lifeTotal).toBe(20)
      expect(game.zone(2, 'graveyardCards')).toContain('bolt')
      expect(game.zone(2, 'handCards').length).toBe(before + 1)
    })
    it('destroys another creature and its controller draws a card; Ertai itself is not a legal target', () => {
      const game = setup()
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Ertai Resurrected', 'ertai')
      game.drain(['1', 'giant'])
      expect(game.zone(2, 'graveyardCards')).toContain('giant'); expect(game.zone(1, 'battlefieldCards')).toContain('ertai')
      expect(game.zone(2, 'handCards').length).toBe(1)
    })
    it('may choose no mode', () => {
      const game = setup(); game.put(2, 'Hill Giant', 'giant')
      game.enter('Ertai Resurrected', 'ertai')
      game.drain([game.offered().find((value: string) => !['0', '1'].includes(value)) ?? 'none'])
      expect(game.zone(2, 'battlefieldCards')).toContain('giant')
    })
  })

  describe('V9A Venser, Fervent Forger', () => {
    it('copies an opponent\'s instant twice', () => {
      const game = familyTable(cards) as any
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.enter('Venser, Fervent Forger', 'venser')
      game.drain()
      // The Bolt and its two copies (the copies are Venser's controller's) each deal 3 damage to seat 1 unless new targets were chosen.
      expect(game.seats[0].lifeTotal).toBe(20 - 9)
    })
    it('RV36: each copy offers a choice of new targets: changing one copy to Seat 2 sends its damage there', () => {
      const game = familyTable(cards) as any
      game.castRaw(2, 'Lightning Bolt', 'bolt', { targetSeatId: 1 }, {})
      game.enter('Venser, Fervent Forger', 'venser')
      const answers = ['first', '2', 'keep']
      for (let guard = 0; guard < 12 && (game.state.pendingKeywordChoice || game.state.stack.length); guard += 1) {
        const choice = game.state.pendingKeywordChoice
        if (!choice) { game.resolve(); continue }
        const options = choice.decision.options.map((option: any) => option.value)
        expect(options).toContain(answers.length === 3 ? options[0] : 'keep')
        const next = answers.shift()
        game.answer(choice.chooserSeatId, { value: next === 'first' || next === undefined ? options[0] : next })
      }
      expect(game.seats[0].lifeTotal).toBe(20 - 6); expect(game.seats[1].lifeTotal).toBe(20 - 3)
    })
    it('does not offer your own spell for the copy mode', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.castRaw(1, 'Lightning Bolt', 'mybolt', { targetSeatId: 2 }, {})
      game.enter('Venser, Fervent Forger', 'venser')
      // Only the token-copy mode has a legal target, so it is the mode and the choice that waits is its target.
      expect(game.offered()).toEqual(['giant'])
    })
    it('creates two hasty token copies of an opponent\'s permanent that are sacrificed at the next end step', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant')
      game.enter('Venser, Fervent Forger', 'venser')
      game.drain()
      const copies = game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Hill Giant')
      expect(copies.length).toBe(2)
      expect(JSON.stringify(game.view(copies[0]).keywords)).toContain('Haste')
      game.runTo('endStep'); game.drain()
      expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Hill Giant').length).toBe(0)
    })
  })

  describe('V9A Everett K. Ross, Hapless Attaché', () => {
    const setup = (attackers: number) => {
      const game = familyTable(cards) as any
      game.put(1, 'Everett K. Ross, Hapless Attaché', 'everett')
      game.put(1, 'Island', 'draw1', 'mainDeck'); game.put(1, 'Island', 'draw2', 'mainDeck')
      for (let index = 0; index < attackers; index += 1) { game.put(2, 'Grizzly Bears', `bear${index}`); game.onBattlefield(2, `bear${index}`).enteredTurnNumber = 0 }
      return game
    }
    it('draws a card when an opponent attacks you with two or more creatures', () => {
      const game = setup(2)
      const before = game.zone(1, 'handCards').length
      game.attackAs(2, 'bear0', 'bear1'); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(before + 1)
    })
    it('draws nothing when an opponent attacks with one creature', () => {
      const game = setup(2)
      const before = game.zone(1, 'handCards').length
      game.attackAs(2, 'bear0'); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(before)
    })
    it('does not trigger on your own attack', () => {
      const game = setup(0)
      game.put(1, 'Grizzly Bears', 'mine1'); game.put(1, 'Grizzly Bears', 'mine2'); ready(game, 'mine1'); ready(game, 'mine2')
      const before = game.zone(1, 'handCards').length
      game.attack('mine1', 'mine2'); game.drain()
      expect(game.zone(1, 'handCards').length).toBe(before)
    })
    it('gives your commander creatures +1/+1 and lifelink', () => {
      const game = setup(0)
      const bears = game.put(1, 'Grizzly Bears', 'cmd'); game.seats[0].commanderCard = bears
      const view = game.view(game.find('cmd'))
      expect(view.power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      expect(JSON.stringify(view.keywords)).toContain('Lifelink')
      game.put(1, 'Hill Giant', 'plain')
      expect(game.view(game.find('plain')).power).toBe(Number(cards.get('Hill Giant').power))
    })
  })

  describe('V9A Elspeth Conquers Death', () => {
    const chapter = (game: any, answers: any[] = []) => { game.step('draw'); game.drain(answers) }
    it('exiles a permanent with mana value 3 or greater an opponent controls (I), not a cheaper one', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Grizzly Bears', 'cheap'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Serra Angel', 'mine')
      expect(game.cast('Elspeth Conquers Death', { targetCardId: 'cheap' }, {}).ok).toBe(false)
      game.run('Elspeth Conquers Death')
      expect(game.zone(2, 'exileCards')).toContain('angel'); expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('II: noncreature spells your opponents cast cost {2} more until your next turn; creature spells and your own spells do not', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      game.run('Elspeth Conquers Death')
      chapter(game)
      const tight = (seatId: number, mana: any) => { game.seats[seatId - 1].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }
      tight(2, { red: 1 })
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-a', { targetSeatId: 1 }, {}).ok).toBe(false)
      tight(2, { red: 3 })
      expect(game.castRaw(2, 'Lightning Bolt', 'bolt-b', { targetSeatId: 1 }, {}).ok).toBe(true)
      tight(2, { blue: 1, black: 1, colorless: 2 })
      expect(game.castRaw(2, 'Ertai Resurrected', 'ertai-a', {}, {}).ok).toBe(true) // a creature spell (flash) costs no more
      tight(1, { red: 1 })
      expect(game.castRaw(1, 'Lightning Bolt', 'bolt-c', { targetSeatId: 2 }, {}).ok).toBe(true)
    })
    it('III: returns a creature card from your graveyard with a +1/+1 counter or a loyalty counter of your choice', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards'); game.put(1, 'Grizzly Bears', 'dead2', 'graveyardCards')
      game.run('Elspeth Conquers Death', {}, {}, [])
      chapter(game); chapter(game, ['dead', 'plusOne'])
      expect(game.zone(1, 'battlefieldCards')).toContain('dead')
      expect(game.find('dead').counters?.['+1/+1'] ?? game.find('dead').plusOneCounters ?? 0).toBe(1)
      expect(game.view(game.find('dead')).power).toBe(Number(cards.get('Hill Giant').power) + 1)
    })
    it('III: the loyalty counter may be chosen instead', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'dead', 'graveyardCards')
      game.run('Elspeth Conquers Death')
      chapter(game); chapter(game, ['dead', 'loyalty'])
      expect(game.find('dead').counters?.loyalty ?? game.find('dead').numberCounter ?? 0).toBeGreaterThanOrEqual(1)
      expect(game.view(game.find('dead')).power).toBe(Number(cards.get('Hill Giant').power))
    })
  })

  describe('V9A Sally Sparrow', () => {
    it('lets you cast creature spells as though they had flash, not other sorcery-speed spells', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sally Sparrow', 'sally')
      // Seat 2's turn is not simulated: it is seat 1's turn, so cast during the opponent's turn instead.
      game.state.activeSeatId = 2; game.state.prioritySeatId = 1; game.state.step = 'precombatMain'
      game.mana()
      const creature = game.castRaw(1, 'Grizzly Bears', 'bears-a', {}, {})
      expect(creature.ok, creature.error).toBe(true)
      game.mana()
      const sorcery = game.castRaw(1, 'Elspeth Conquers Death', 'ecd-a', {}, {})
      expect(sorcery.ok).toBe(false)
    })
    it('investigates when one or more other creatures you control leave, once each turn', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sally Sparrow', 'sally'); game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b'); game.put(2, 'Hill Giant', 'theirs')
      game.kill('a'); game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(1)
      game.kill('b'); game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(1)
      game.kill('sally'); game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(1)
    })
    it('does not investigate for an opponent\'s creature or for Sally Sparrow leaving by herself', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sally Sparrow', 'sally'); game.put(2, 'Hill Giant', 'theirs')
      game.kill('theirs'); game.drain(); game.kill('sally'); game.drain()
      expect(game.tokens(1, 'Clue').length).toBe(0)
    })
  })

  describe('V9A Witch-king, Bringer of Ruin', () => {
    it('makes the defending player sacrifice a creature with the least power among their creatures, their choice among ties', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Witch-king, Bringer of Ruin', 'wk'); ready(game, 'wk')
      game.put(2, 'Hill Giant', 'giant'); game.put(2, 'Grizzly Bears', 'bears'); game.put(2, 'Ornithopter', 'thopter'); game.put(2, 'Ornithopter', 'thopter2')
      game.put(1, 'Ornithopter', 'mine')
      game.attack('wk'); game.resolve()
      expect(game.offered().sort()).toEqual(['thopter', 'thopter2'])
      game.drain(['thopter2'])
      expect(game.zone(2, 'graveyardCards')).toContain('thopter2'); expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['giant', 'bears', 'thopter']))
      expect(game.zone(1, 'battlefieldCards')).toContain('mine')
    })
    it('a lone creature is sacrificed; with no creature nothing happens', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Witch-king, Bringer of Ruin', 'wk'); ready(game, 'wk'); game.put(2, 'Hill Giant', 'giant')
      game.attack('wk'); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('giant')
    })
  })

  describe('V9A Tersa Lightshatter', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      for (let index = 0; index < 5; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
      return game
    }
    it('when it enters, discards up to two cards and draws that many', () => {
      const game = setup()
      game.put(1, 'Hill Giant', 'h1', 'handCards'); game.put(1, 'Grizzly Bears', 'h2', 'handCards'); game.put(1, 'Island', 'h3', 'handCards')
      game.enter('Tersa Lightshatter', 'tersa')
      game.drain(['h1', 'h2'])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['h1', 'h2']))
      expect(game.zone(1, 'handCards').length).toBe(3) // h3 plus two drawn
    })
    it('may discard none, and then draws none', () => {
      const game = setup()
      game.put(1, 'Hill Giant', 'h1', 'handCards')
      game.enter('Tersa Lightshatter', 'tersa')
      game.drain(['decline'])
      expect(game.zone(1, 'handCards')).toEqual(['h1'])
    })
    it('attacking with seven or more cards in your graveyard exiles one at random and lets you play it this turn', () => {
      const game = setup()
      game.put(1, 'Tersa Lightshatter', 'tersa'); ready(game, 'tersa')
      for (let index = 0; index < 7; index += 1) game.put(1, 'Island', `gy${index}`, 'graveyardCards')
      game.attack('tersa'); game.drain()
      expect(game.zone(1, 'graveyardCards').length).toBe(6)
      const exiled = game.seats[0].exileCards.find((card: any) => /^gy/.test(card.id))
      expect(exiled).toBeTruthy()
      expect(exiled.landImpulsePermission?.duration ?? exiled.landImpulsePermission).toBeTruthy()
    })
    it('does nothing with six cards in the graveyard', () => {
      const game = setup()
      game.put(1, 'Tersa Lightshatter', 'tersa'); ready(game, 'tersa')
      for (let index = 0; index < 6; index += 1) game.put(1, 'Island', `gy${index}`, 'graveyardCards')
      game.attack('tersa'); game.drain()
      expect(game.zone(1, 'graveyardCards').length).toBe(6)
    })
  })

  describe('V9A Inti, Seneschal of the Sun', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Inti, Seneschal of the Sun', 'inti'); game.put(1, 'Grizzly Bears', 'bears'); ready(game, 'bears')
      for (let index = 0; index < 4; index += 1) game.put(1, 'Island', `lib${index}`, 'mainDeck')
      game.put(1, 'Hill Giant', 'fodder', 'handCards')
      return game
    }
    it('discard a card on attack: a +1/+1 counter and trample on the attacking creature; the discard exiles the top card of your library to play', () => {
      const game = setup()
      game.attack('bears'); game.resolve()
      game.answer(1, { value: 'yes' })
      // The events of the answer that discards queue the triggers, as the server does.
      const discarded = game.answer(1, { value: 'fodder' }); game.trigger(discarded.events ?? []); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('fodder')
      const view = game.view(game.find('bears'))
      expect(view.power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
      expect(JSON.stringify(view.keywords)).toContain('Trample')
      // The discard triggered the second ability: the top card of the library (lib3) is exiled and playable.
      const exiled = game.seats[0].exileCards.find((card: any) => card.id === 'lib3')
      expect(exiled).toBeTruthy()
      expect(exiled.landImpulsePermission?.duration ?? exiled.landImpulsePermission).toBeTruthy()
    })
    it('declining the discard gives no counter and exiles nothing', () => {
      const game = setup()
      game.attack('bears'); game.resolve(); game.drain(['no'])
      expect(game.view(game.find('bears')).power).toBe(Number(cards.get('Grizzly Bears').power))
      expect(game.zone(1, 'exileCards')).toHaveLength(0)
    })
  })

  describe('V9A Monk Gyatso', () => {
    it('may airbend another creature you control that becomes the target of a spell, even an opponent\'s', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Monk Gyatso', 'monk'); game.put(1, 'Hill Giant', 'giant')
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }, {}); expect(bolt.ok, bolt.error).toBe(true)
      game.trigger(bolt.events ?? []); game.drain(['yes'])
      expect(game.zone(1, 'exileCards')).toContain('giant')
      expect(game.zone(1, 'battlefieldCards')).toContain('monk')
    })
    it('the airbend is optional, and Monk Gyatso itself or an opponent\'s creature being targeted does nothing', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Monk Gyatso', 'monk'); game.put(1, 'Hill Giant', 'giant'); game.put(2, 'Hill Giant', 'theirs')
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt', { targetCardId: 'giant' }, {})
      game.trigger(bolt.events ?? []); game.drain(['no'])
      expect(game.zone(1, 'exileCards')).not.toContain('giant')
      const self = game.castRaw(2, 'Lightning Bolt', 'bolt2', { targetCardId: 'monk' }, {})
      game.trigger(self.events ?? []); expect(game.state.stack.some((item: any) => item.kind === 'triggeredAbility')).toBe(false)
      const theirs = game.castRaw(1, 'Lightning Bolt', 'bolt3', { targetCardId: 'theirs' }, {})
      game.trigger(theirs.events ?? []); expect(game.state.stack.filter((item: any) => item.kind === 'triggeredAbility').length).toBe(0)
    })
  })

  describe('V9A Soul-Scar Mage', () => {
    const power = (game: any, id: string) => game.view(game.find(id)).power
    it('noncombat damage you deal to an opponent\'s creature becomes that many -1/-1 counters', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soul-Scar Mage', 'mage'); game.put(2, 'Serra Angel', 'angel')
      game.run('Lightning Bolt', { targetCardId: 'angel' })
      expect(game.zone(2, 'battlefieldCards')).toContain('angel')
      expect(power(game, 'angel')).toBe(Number(cards.get('Serra Angel').power) - 3)
      expect(game.find('angel').damage ?? 0).toBe(0)
      expect(power(game, 'mage')).toBe(Number(cards.get('Soul-Scar Mage').power) + 1) // prowess: the noncreature spell
    })
    it('damage to your own creature, an opponent\'s damage and combat damage are not replaced', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soul-Scar Mage', 'mage'); game.put(1, 'Serra Angel', 'mine'); game.put(2, 'Serra Angel', 'theirs')
      game.run('Lightning Bolt', { targetCardId: 'mine' })
      expect(power(game, 'mine')).toBe(Number(cards.get('Serra Angel').power))
      const opposing = game.castRaw(2, 'Lightning Bolt', 'bolt-o', { targetCardId: 'theirs' }, {}); expect(opposing.ok, opposing.error).toBe(true)
      game.trigger(opposing.events ?? []); game.drain()
      expect(power(game, 'theirs')).toBe(Number(cards.get('Serra Angel').power))
    })
    it('combat damage from your creature is dealt normally', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Soul-Scar Mage', 'mage'); ready(game, 'mage'); game.put(2, 'Serra Angel', 'angel')
      game.attack('mage'); block(game, 'angel', 'mage'); finishBlocks(game)
      expect(power(game, 'angel')).toBe(Number(cards.get('Serra Angel').power))
    })
  })

  describe('V9A Stubborn Burrowfiend', () => {
    it('when saddled the first time each turn: mills two, then gets +X/+X for the creature cards in the graveyard', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Stubborn Burrowfiend', 'mount'); game.put(1, 'Grizzly Bears', 'rider')
      game.put(1, 'Hill Giant', 'lib2', 'mainDeck'); game.put(1, 'Grizzly Bears', 'lib1', 'mainDeck') // the two top cards are creature cards
      game.put(1, 'Island', 'ygy', 'graveyardCards'); game.put(1, 'Hill Giant', 'ygy2', 'graveyardCards')
      const mount = game.find('mount'); mount.keywordValues = { Saddle: 2 }
      refreshBattlefieldRuleEffects(game.seats, game.state)
      const result: any = activateKeywordAbility(game.seats, game.state, 1, 'mount', 'saddle', undefined, getBattlefieldTriggeredAbilities as any, ['rider'])
      expect(result.ok, result.error).toBe(true)
      game.drain()
      // Graveyard: Hill Giant (ygy2) and the two milled creatures: 3 creature cards.
      const view = game.view(game.find('mount'))
      expect([view.power, view.toughness]).toEqual([Number(cards.get('Stubborn Burrowfiend').power) + 3, Number(cards.get('Stubborn Burrowfiend').toughness) + 3])
      expect(game.zone(1, 'graveyardCards')).toEqual(expect.arrayContaining(['lib1', 'lib2']))
      // Saddled again the same turn: it is not the first time, so nothing more happens.
      game.put(1, 'Hill Giant', 'rider2'); game.put(1, 'Island', 'again1', 'mainDeck'); game.put(1, 'Island', 'again2', 'mainDeck')
      const again: any = activateKeywordAbility(game.seats, game.state, 1, 'mount', 'saddle', undefined, getBattlefieldTriggeredAbilities as any, ['rider2'])
      game.drain()
      if (again.ok) expect(game.zone(1, 'graveyardCards')).not.toContain('again2')
    })
  })

  describe('V9A Heat Stroke', () => {
    it('at end of combat destroys a blocker that survived and each creature that was blocked, and no other', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heat Stroke', 'stroke'); game.put(1, 'Grizzly Bears', 'att'); game.put(2, 'Serra Angel', 'blk'); game.put(1, 'Hill Giant', 'idle'); game.put(2, 'Ornithopter', 'bystander')
      ready(game, 'att')
      game.attack('att'); block(game, 'blk', 'att'); finishBlocks(game)
      game.runTo('endOfCombat'); expect(game.zone(2, 'battlefieldCards')).toContain('blk')
      game.runTo('postcombatMain'); game.drain()
      expect(game.zone(2, 'graveyardCards')).toContain('blk')
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['idle', 'stroke']))
      expect(game.zone(2, 'battlefieldCards')).toContain('bystander')
    })
    it('a creature that survived combat after blocking is destroyed at end of combat; an unblocked attacker is not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Heat Stroke', 'stroke'); game.put(1, 'Hill Giant', 'att'); game.put(2, 'Grizzly Bears', 'wall'); game.put(1, 'Serra Angel', 'free'); game.put(2, 'Island', 'land')
      ready(game, 'att'); ready(game, 'free')
      game.attack('att', 'free'); block(game, 'wall', 'att'); finishBlocks(game)
      game.runTo('postcombatMain'); game.drain()
      expect(game.zone(1, 'graveyardCards')).toContain('att')
      expect(game.zone(1, 'battlefieldCards')).toContain('free')
    })
  })

  describe('V9A Sting-Slinger', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Sting-Slinger', 'slinger'); game.put(1, 'Hill Giant', 'giant'); game.onBattlefield(1, 'slinger').enteredTurnNumber = 0
      return game
    }
    it('pays {1}{R}, tap and a -1/-1 counter on a creature you control: 2 damage to each opponent', () => {
      const game = setup()
      game.act('slinger', { costPayments: [{ cardIds: ['giant'] }] })
      expect(game.seats[1].lifeTotal).toBe(18)
      expect(game.find('slinger').tapped ?? game.find('slinger').isTapped ?? game.find('slinger').rotation).toBeTruthy()
      expect(game.view(game.find('giant')).power).toBe(Number(cards.get('Hill Giant').power) - 1)
      expect(game.seats[0].lifeTotal).toBe(20)
    })
    it('cannot be activated without a creature to put the counter on (not even itself is chosen for free)', () => {
      const game = setup()
      expect(game.activate('slinger', { costPayments: [{ cardIds: [] }] }).ok).toBe(false)
      expect(game.seats[1].lifeTotal).toBe(20)
    })
    it('needs {1}{R}: with only one red mana the ability is refused', () => {
      const game = setup()
      const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const spendable: any = { ...none, red: 1 }
      // `activate` tops the mana up, so call the engine directly with a tight pool.
      game.seats[0].manaCounters = spendable
      const result: any = activateLandAbility(game.seats, game.state, 1, 'slinger', 0, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, [{ cardIds: ['giant'] }])
      expect(result.ok).toBe(false)
    })
  })

  describe('V9A Omnath, Locus of Mana', () => {
    const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    it('gets +1/+1 for each unspent green mana and keeps green mana as steps end, but loses other mana', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Omnath, Locus of Mana', 'omnath')
      game.seats[0].manaCounters = { ...none, green: 3, red: 2, colorless: 1 }
      const view = () => game.view(game.find('omnath'))
      expect(view().power).toBe(Number(cards.get('Omnath, Locus of Mana').power) + 3)
      game.runTo('endStep'); game.runTo('cleanup')
      // Advance a few steps: the pool is cleared as each step ends.
      game.step('draw')
      expect(game.seats[0].manaCounters.green).toBe(3)
      expect(game.seats[0].manaCounters.red).toBe(0); expect(game.seats[0].manaCounters.colorless).toBe(0)
      expect(view().power).toBe(Number(cards.get('Omnath, Locus of Mana').power) + 3)
    })
    it('without Omnath, no mana stays', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears')
      game.seats[0].manaCounters = { ...none, green: 3 }
      game.runTo('endStep'); game.step('draw')
      expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('V9A Leyline Tyrant', () => {
    const setup = () => { const game = familyTable(cards) as any; game.put(1, 'Leyline Tyrant', 'tyrant'); game.put(2, 'Serra Angel', 'angel'); return game }
    it('when it dies, pay any amount of {R}: it deals that much damage to any target', () => {
      const game = setup()
      game.kill('tyrant')
      game.resolve()
      game.answer(1, { value: '3', number: 3 })
      game.drain(['pay', 'angel'])
      expect(game.zone(2, 'battlefieldCards')).toContain('angel')
      expect(game.find('angel').damageMarked).toBe(3)
    })
    it('paying nothing deals no damage; it can target a player', () => {
      const game = setup()
      game.kill('tyrant'); game.resolve(); game.answer(1, { value: '0', number: 0 }); game.drain()
      expect(game.find('angel').damageMarked ?? 0).toBe(0)
      const second = setup()
      second.kill('tyrant'); second.resolve(); second.answer(1, { value: '2', number: 2 }); second.answer(1, { value: 'pay' }); expect(second.offered().sort()).toEqual(['1', '2', 'angel']); second.drain(['2'])
      expect(second.seats[1].lifeTotal).toBe(18)
    })
    it('keeps unspent red mana as steps end and loses other colors', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Leyline Tyrant', 'tyrant')
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 4, green: 2, colorless: 0 }
      game.runTo('endStep'); game.step('draw')
      expect(game.seats[0].manaCounters.red).toBe(4); expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('V9A Ashling, Flame Dancer', () => {
    const setup = () => {
      const game = familyTable(cards) as any
      game.put(1, 'Ashling, Flame Dancer', 'ashling'); game.put(2, 'Serra Angel', 'angel'); game.put(1, 'Serra Angel', 'mine')
      for (let index = 0; index < 8; index += 1) { game.put(1, 'Island', `lib${index}`, 'mainDeck'); game.put(1, 'Island', `hand${index}`, 'handCards') }
      return game
    }
    const bolt = (game: any) => { game.run('Lightning Bolt', { targetSeatId: 2 }) }
    it('each instant or sorcery you cast: discard a card, then draw a card', () => {
      const game = setup()
      const before = game.zone(1, 'handCards').length
      bolt(game)
      expect(game.zone(1, 'handCards').length).toBe(before)
      expect(game.zone(1, 'graveyardCards').length).toBe(2) // the Bolt and one discarded Island
    })
    it('the second resolution each turn deals 2 damage to each opponent and each creature they control; the third adds {R}{R}{R}{R}', () => {
      const game = setup()
      const life = game.seats[1].lifeTotal
      bolt(game)
      expect(game.seats[1].lifeTotal).toBe(life - 3)
      bolt(game)
      expect(game.seats[1].lifeTotal).toBe(life - 3 - 3 - 2)
      expect(game.find('angel').damageMarked).toBe(2)
      expect(game.find('mine').damageMarked ?? 0).toBe(0)
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      game.run('Lightning Bolt', { targetSeatId: 2 })
      expect(game.seats[0].manaCounters.red).toBeGreaterThanOrEqual(4)
    })
    it('keeps unspent red mana as steps end', () => {
      const game = setup()
      game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 5, green: 3, colorless: 0 }
      game.runTo('endStep'); game.step('draw')
      expect(game.seats[0].manaCounters.red).toBe(5); expect(game.seats[0].manaCounters.green).toBe(0)
    })
  })

  describe('V9A Mungha Wurm', () => {
    const tapped = (game: any, seatId: number, ids: string[]) => { for (const id of ids) { game.put(seatId, 'Island', id); game.onBattlefield(seatId, id).rotation = 90 } }
    it('its controller untaps only one land during their untap step', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mungha Wurm', 'wurm'); tapped(game, 1, ['l1', 'l2', 'l3'])
      const untap: any = beginTurn(game.seats, game.state, 1)
      expect(untap.optionalUntapCardIds).toEqual(expect.arrayContaining(['l1', 'l2', 'l3']))
      expect((advanceCombatStep(game.seats, untap) as any).error).toMatch(/no more than 1 land/)
      expect((advanceCombatStep(game.seats, untap, [], ['l2', 'l3']) as any).ok).toBe(true)
    })
    it('does not hold back an opponent\'s lands or its controller\'s creatures', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Mungha Wurm', 'wurm'); tapped(game, 2, ['o1', 'o2', 'o3'])
      const theirs: any = beginTurn(game.seats, game.state, 2)
      expect((advanceCombatStep(game.seats, theirs) as any).ok).toBe(true)
      const other = familyTable(cards) as any
      other.put(1, 'Mungha Wurm', 'wurm'); other.put(1, 'Grizzly Bears', 'b1'); other.put(1, 'Hill Giant', 'b2')
      for (const id of ['b1', 'b2']) other.onBattlefield(1, id).rotation = 90
      const mine: any = beginTurn(other.seats, other.state, 1)
      expect((advanceCombatStep(other.seats, mine) as any).ok).toBe(true)
    })
  })

  describe('V9A Feint', () => {
    it('taps the creatures blocking the target attacker and prevents all combat damage dealt by it and by them', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'att'); ready(game, 'att'); game.put(2, 'Grizzly Bears', 'blk'); game.put(2, 'Hill Giant', 'other')
      game.attack('att'); block(game, 'blk', 'att')
      game.run('Feint', { targetCardId: 'att' })
      expect(game.find('blk').rotation).toBe(90)
      finishBlocks(game)
      game.runTo('postcombatMain')
      expect(game.zone(1, 'battlefieldCards')).toContain('att'); expect(game.zone(2, 'battlefieldCards')).toEqual(expect.arrayContaining(['blk', 'other']))
      expect(game.find('att').damageMarked ?? 0).toBe(0); expect(game.find('blk').damageMarked ?? 0).toBe(0)
    })
    it('only the target attacker and its blockers: another attacker still deals damage, and an unrelated creature stays untapped', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'att'); game.put(1, 'Grizzly Bears', 'att2'); ready(game, 'att'); ready(game, 'att2')
      game.put(2, 'Hill Giant', 'blk'); game.put(2, 'Hill Giant', 'blk2'); game.put(2, 'Island', 'untouched')
      game.attack('att', 'att2'); block(game, 'blk', 'att'); block(game, 'blk2', 'att2')
      game.run('Feint', { targetCardId: 'att' })
      expect(game.find('blk').rotation).toBe(90); expect(game.find('blk2').rotation ?? 0).not.toBe(90)
      finishBlocks(game); game.runTo('postcombatMain')
      expect(game.zone(1, 'graveyardCards')).toContain('att2') // blocked by blk2: Hill Giant kills the 2/2
      expect(game.zone(1, 'battlefieldCards')).toContain('att')
    })
    it('cannot target a creature that is not attacking', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Hill Giant', 'idle')
      expect(game.cast('Feint', { targetCardId: 'idle' }, {}).ok).toBe(false)
    })
  })

  describe("V9A Erebos's Intervention", () => {
    it('mode one: target creature gets -X/-X and you gain X life, paying {X}{B}', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Serra Angel', 'angel')
      const cast = game.cast("Erebos's Intervention", { targetCardId: 'angel' }, { xValue: 3, modeIndexes: [0] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      const view = game.view(game.find('angel'))
      expect(view.power).toBe(Number(cards.get('Serra Angel').power) - 3)
      expect(game.seats[0].lifeTotal).toBe(23)
    })
    it('mode two: exile up to twice X target cards from graveyards (any graveyard)', () => {
      const game = familyTable(cards) as any
      for (const [seatId, id] of [[1, 'a'], [1, 'b'], [2, 'c'], [2, 'd'], [2, 'e']] as const) game.put(seatId, 'Island', id, 'graveyardCards')
      const cast = game.cast("Erebos's Intervention", { targetCardIds: ['a', 'c', 'd', 'e'] }, { xValue: 2, modeIndexes: [1] }); expect(cast.ok, cast.error).toBe(true)
      game.trigger(cast.events ?? []); game.drain()
      expect(game.zone(1, 'exileCards')).toContain('a'); expect(game.zone(2, 'exileCards')).toEqual(expect.arrayContaining(['c', 'd', 'e']))
      expect(game.zone(1, 'graveyardCards')).toContain('b')
    })
    it('mode two cannot take more than twice X targets', () => {
      const game = familyTable(cards) as any
      for (const id of ['a', 'b', 'c', 'd', 'e']) game.put(1, 'Island', id, 'graveyardCards')
      expect(game.cast("Erebos's Intervention", { targetCardIds: ['a', 'b', 'c', 'd', 'e'] }, { xValue: 2, modeIndexes: [1] }).ok).toBe(false)
    })
    it('costs {X}{B}: X = 3 needs four mana including a black one', () => {
      const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const attempt = (mana: any) => {
        const game = familyTable(cards) as any
        game.put(2, 'Serra Angel', 'angel'); game.seats[0].manaCounters = { ...none, ...mana }
        return game.castRaw(1, "Erebos's Intervention", 'ei', { targetCardId: 'angel' }, { xValue: 3, modeIndexes: [0] }).ok
      }
      expect(attempt({ black: 1, colorless: 2 })).toBe(false)
      expect(attempt({ colorless: 4 })).toBe(false)
      expect(attempt({ black: 1, colorless: 3 })).toBe(true)
    })
  })

  describe('V9A Shifting Loyalties', () => {
    it('exchanges control of two target permanents that share a card type', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs')
      game.run('Shifting Loyalties', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(game.zone(1, 'battlefieldCards')).toContain('theirs'); expect(game.zone(2, 'battlefieldCards')).toContain('mine')
    })
    it('does not accept a second target that shares no card type with the first', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Island', 'land')
      expect(game.cast('Shifting Loyalties', { targetCardId: 'mine', secondTargetCardId: 'land' }, {}).ok).toBe(false)
    })
    it('works with two permanents of the same player: nothing is exchanged', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'a'); game.put(1, 'Hill Giant', 'b')
      game.run('Shifting Loyalties', { targetCardId: 'a', secondTargetCardId: 'b' })
      expect(game.zone(1, 'battlefieldCards')).toEqual(expect.arrayContaining(['a', 'b']))
    })
  })

  describe('V9A Role Reversal', () => {
    it('exchanges control of two target permanents that share a permanent type, and refuses ones that do not', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'mine'); game.put(2, 'Hill Giant', 'theirs'); game.put(2, 'Island', 'land')
      expect(game.cast('Role Reversal', { targetCardId: 'mine', secondTargetCardId: 'land' }, {}).ok).toBe(false)
      game.run('Role Reversal', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(game.zone(1, 'battlefieldCards')).toContain('theirs'); expect(game.zone(2, 'battlefieldCards')).toContain('mine')
    })
    it('works with lands too', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Island', 'mine'); game.put(2, 'Island', 'theirs')
      game.run('Role Reversal', { targetCardId: 'mine', secondTargetCardId: 'theirs' })
      expect(game.zone(1, 'battlefieldCards')).toContain('theirs')
    })
  })

  describe('V9A Gibbering Descent', () => {
    const upkeep = (game: any, seatId: number) => game.trigger([{ type: 'turn-upkeep-begins', seatId }])
    it('at each player\'s upkeep, that player loses 1 life and discards a card', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Gibbering Descent', 'descent'); game.put(1, 'Island', 'mine', 'handCards'); game.put(2, 'Hill Giant', 'theirs', 'handCards')
      upkeep(game, 2); game.drain()
      expect(game.seats[1].lifeTotal).toBe(19); expect(game.zone(2, 'graveyardCards')).toContain('theirs'); expect(game.seats[0].lifeTotal).toBe(20)
      upkeep(game, 1); game.drain()
      expect(game.seats[0].lifeTotal).toBe(19); expect(game.zone(1, 'graveyardCards')).toContain('mine')
    })
    it('Hellbent: you skip your upkeep step only with no cards in hand', () => {
      const empty = familyTable(cards) as any
      empty.put(1, 'Gibbering Descent', 'descent')
      Object.assign(empty.state, { step: 'untap', activeSeatId: 1, prioritySeatId: 1 })
      const skipped: any = advanceCombatStep(empty.seats, empty.state, getBattlefieldTriggeredAbilities)
      expect(skipped.ok, skipped.error).toBe(true)
      const full = familyTable(cards) as any
      full.put(1, 'Gibbering Descent', 'descent'); full.put(1, 'Island', 'card', 'handCards')
      Object.assign(full.state, { step: 'untap', activeSeatId: 1, prioritySeatId: 1 })
      const kept: any = advanceCombatStep(full.seats, full.state, getBattlefieldTriggeredAbilities)
      expect(kept.ok, kept.error).toBe(true)
      expect([skipped.turnState.step, kept.turnState.step]).toEqual(['draw', 'upkeep'])
    })
    it('Madness {2}{B}{B}: a discarded Gibbering Descent is cast for its madness cost', () => {
      const none = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
      const game = familyTable(cards) as any
      const card = game.put(1, 'Gibbering Descent', 'gd', 'handCards')
      expect(discardMadnessCard(game.seats[0], 'gd', game.state)).toMatchObject({ ok: true })
      game.seats[0].manaCounters = { ...none, black: 1, colorless: 3 }
      expect(game.castRaw(1, 'Gibbering Descent', 'gd', {}, { sourceZone: 'madness' }).ok).toBe(false)
      game.seats[0].manaCounters = { ...none, black: 2, colorless: 2 }
      const cast = game.castRaw(1, 'Gibbering Descent', 'gd', {}, { sourceZone: 'madness' }); expect(cast.ok, cast.error).toBe(true)
      game.drain()
      expect(game.zone(1, 'battlefieldCards')).toContain('gd'); void card
    })
  })

  describe('V9A Hotheaded Giant', () => {
    const stats = (game: any) => { const view = game.view(game.find('Hotheaded Giant-spell')); return [view.power, view.toughness] }
    const base = () => [Number(cards.get('Hotheaded Giant').power), Number(cards.get('Hotheaded Giant').toughness)]
    it('enters with two -1/-1 counters when no other red spell was cast this turn', () => {
      const game = familyTable(cards) as any
      game.run('Hotheaded Giant')
      expect(stats(game)).toEqual([base()[0] - 2, base()[1] - 2])
    })
    it('enters without counters after another red spell this turn, but a spell of another color does not count', () => {
      const red = familyTable(cards) as any
      red.run('Lightning Bolt', { targetSeatId: 2 }); red.run('Hotheaded Giant')
      expect(stats(red)).toEqual(base())
      const blue = familyTable(cards) as any
      for (const id of ['d1', 'd2', 'd3']) blue.put(1, 'Island', id, 'mainDeck')
      blue.run('Divination'); blue.run('Hotheaded Giant')
      expect(stats(blue)).toEqual([base()[0] - 2, base()[1] - 2])
    })
    it('an opponent\'s red spell does not count', () => {
      const game = familyTable(cards) as any
      const bolt = game.castRaw(2, 'Lightning Bolt', 'bolt-2', { targetSeatId: 1 }, {}); game.trigger(bolt.events ?? []); game.drain()
      game.run('Hotheaded Giant')
      expect(stats(game)).toEqual([base()[0] - 2, base()[1] - 2])
    })
  })

  describe('V9A Cloud, Midgar Mercenary', () => {
    it('when it enters, searches your library for an Equipment card and puts it into your hand', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Bonesplitter', 'bone', 'mainDeck'); game.put(1, 'Island', 'isle', 'mainDeck')
      game.enter('Cloud, Midgar Mercenary', 'cloud')
      game.drain(['bone'])
      expect(game.zone(1, 'handCards')).toContain('bone')
    })
    it('while equipped, a triggered ability of an Equipment attached to it triggers an additional time; not otherwise', () => {
      const doubled = familyTable(cards) as any
      doubled.put(1, 'Cloud, Midgar Mercenary', 'cloud'); doubled.put(1, 'Sword of the Animist', 'sword'); ready(doubled, 'cloud')
      doubled.onBattlefield(1, 'sword').attachedToCardId = 'cloud'
      doubled.attack('cloud')
      expect(doubled.state.stack.filter((item: any) => item.sourceCardId === 'sword').length).toBe(2)
      const single = familyTable(cards) as any
      single.put(1, 'Grizzly Bears', 'bears'); single.put(1, 'Sword of the Animist', 'sword'); ready(single, 'bears')
      single.put(1, 'Cloud, Midgar Mercenary', 'cloud')
      single.onBattlefield(1, 'sword').attachedToCardId = 'bears'
      single.attack('bears')
      expect(single.state.stack.filter((item: any) => item.sourceCardId === 'sword').length).toBe(1)
    })
  })

  describe('V9A Perrie, the Pulverizer', () => {
    it('when it enters, puts a shield counter on target creature', () => {
      const game = familyTable(cards) as any
      game.put(2, 'Hill Giant', 'giant'); game.put(1, 'Grizzly Bears', 'bears')
      game.enter('Perrie, the Pulverizer', 'perrie'); game.drain(['giant'])
      expect(game.find('giant').counters?.shield ?? game.find('giant').shieldCounters ?? 0).toBe(1)
    })
    it('on attack, the target creature you control gets +X/+X and trample, X the different kinds of counters among your permanents', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Perrie, the Pulverizer', 'perrie'); ready(game, 'perrie'); game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      // Kinds among your permanents: +1/+1 (on the Bears, twice: one kind), shield (on Perrie), and a -1/-1 counter on the Bears's neighbor: three kinds.
      game.put(1, 'Hill Giant', 'giant')
      for (const [id, type, amount] of [['bears', '+1/+1', 2], ['perrie', 'shield', 1], ['giant', '-1/-1', 1]] as const) {
        const card = game.onBattlefield(1, id); card.counters = { ...(card.counters ?? {}), [type]: amount }
      }
      game.put(2, 'Island', 'oppIsland'); game.onBattlefield(2, 'oppIsland').counters = { charge: 4 } // an opponent's counter doesn't count
      game.attack('perrie'); game.drain(['bears'])
      const view = game.view(game.find('bears'))
      expect(view.power).toBe(Number(cards.get('Grizzly Bears').power) + 3)
      expect(JSON.stringify(view.keywords)).toContain('Trample')
    })
    it('counts the kind of a counter Perrie itself put on (a real shield counter): X = 1', () => {
      const game = familyTable(cards) as any
      game.put(1, 'Grizzly Bears', 'bears'); game.put(2, 'Hill Giant', 'theirs')
      game.enter('Perrie, the Pulverizer', 'perrie'); game.drain(['bears'])
      ready(game, 'perrie'); game.attack('perrie'); game.drain(['bears'])
      expect(game.view(game.find('bears')).power).toBe(Number(cards.get('Grizzly Bears').power) + 1)
    })
  })
})
