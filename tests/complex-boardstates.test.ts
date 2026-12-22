// Complex multi-card MTG boardstate interaction tests (issue #3).
// Each test constructs a realistic, rules-dense boardstate via `createBoardstate`
// and verifies exact Comprehensive Rules behavior across interacting systems.
import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, declareBlocker, passPriority, resolveCombatDamage } from '../server/combat-rules.mjs'
import { setChaosDragonCantAttackSeats } from '../server/engine/domains/combat-statics.mjs'
import { beginSubgame } from '../server/engine/subgames.mjs'
import { deriveCardCharacteristics, isValidKeywordValues, withDerivationCache } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility, castSpell, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { beginInspection, resolveInspection } from '../server/rules-library/library-inspection.mjs'
import { phaseOutPermanent } from '../server/rules-state/rules-phasing.mjs'
import { hydrateSavedSeats, serializeSeatsForSave } from '../server/table/seat-persistence.mjs'
import { createDefaultSeat, getActingSeatForSocket } from '../server/table/seat-session.mjs'
import { hydrateSavedTurnState } from '../server/table/turn-state-persistence.mjs'
import { serializeSeatsUncached } from '../server/table-view.mjs'
import { createBoardstate } from './support/boardstate-builder'
import { loadCommanderCardMap } from './support/game-fixtures'

const CARD_NAMES = [
  // Shared library filler
  'Island',
  // Boardstate 1: Layers & Continuous Effects (CR 613)
  'Humility',
  'Glorious Anthem',
  'Serra Angel',
  'Giant Growth',
  'Blood Moon',
  'Urborg, Tomb of Yawgmoth',
  'Command Tower',
  'Plains',
  // Boardstate 2: Replacement Effect Ordering (CR 616.1)
  'Torbran, Thane of Red Fell',
  'Furnace of Rath',
  'Lightning Bolt',
  // Boardstate 3: Complex Combat Keywords (First/Double Strike + Deathtouch + Trample + Lifelink vs Indestructible)
  'Colossal Dreadmaw',
  'Basilisk Collar',
  'Embercleave',
  'Darksteel Myr',
  'Hill Giant',
  // Boardstate 4: Persist + Undying + Death-Trigger Doubler + Counter Annihilation (CR 702.79, 702.93, 704.5q)
  'Kitchen Finks',
  'Mikaeus, the Unhallowed',
  'Teysa Karlov',
  'Blood Artist',
  'Viscera Seer',
  'Grizzly Bears',
  // Boardstate 5: 4-Player Commander Boardwipe Cascade (CR 601.2f, 603.3b, 603.10a)
  'Blasphemous Act',
  'Zulaport Cutthroat',
  'Solemn Simulacrum',
  'Syr Konrad, the Grim',
  'Llanowar Elves',
  'Wurmcoil Engine',
  'Anointed Procession',
  'Elvish Mystic',
  // Colab Run #1 regressions
  'The Fire Crystal',
  'Hammer of Purphoros',
  'Angel of Invention',
  'Quantum Riddler',
  'Divination',
  'Dowsing Dagger // Lost Vale',
  'Mountain',
  // Colab Run #3 regressions
  'Escaped Shapeshifter',
  'Maskwood Nexus',
  'Gemcutter Buccaneer',
  'Alpine Moon',
  // Colab Wave 2 (Run #5) regressions
  'Alacrian Armory',
  "Smuggler's Copter",
  'Germinating Wurm',
  'Knight Luminary',
  'Drix Fatemaker',
  // Colab Wave 2 (Run #6) seed=276 regressions
  'Forest',
  'Prismatic Omen',
  'Chromatic Lantern',
  'Raggadragga, Goreguts Boss',
  'Sachi, Daughter of Seshiro',
  'Tocasia, Dig Site Mentor',
  'Flood the Engine',
  'Ashaya, Soul of the Wild',
  // Colab Wave 2 (Run #7) seed=558 regressions
  "Titania's Song",
  "Nature's Revolt",
  'Arcane Adaptation',
  'Firewake Sliver',
  // Colab Wave 3 full-catalog & seed=932 regressions
  'Smoldering Stagecoach',
  'Lumbering Worldwagon',
  'Rolling Hamsphere',
  'The Earth Crystal',
  'Esoteric Duplicator',
  "Cenn's Enlistment",
  "Mastermind's Acquisition",
  'Transcendence',
  'Healing Salve',
  'Commandeer',
  'Opt',
  // Wave 5 CR regressions (A12 Mutate blink CR 731.3c, A13 Equipment Layer 7c vs Humility & Ixidron CR 614.12, A14 CR 800.4c)
  'Vulpikeet',
  'Cloudshift',
  'Bonesplitter',
  'Ixidron',
  'Control Magic',
  'Naturalize',
  // Wave 5 Colab Run #1 seed=2258 4-player Provoke blockerCorrectionSeatId regression
  'Deftblade Elite',
  'Descendant of Soramaro',
  // Wave 5 Colab Run #2 regressions (Down for Repairs unchosen optional cardIds slot, Fumiko must-attack pass guard, Bello + Starfield + Jetmir + Life and Limb cache)
  'Down for Repairs',
  'Fumiko the Lowblood',
  'Bello, Bard of the Brambles',
  'Starfield of Nyx',
  'Jetmir, Nexus of Revels',
  'Life and Limb',
  'Toph, Greatest Earthbender',
  // Wave 5 Colab Run #3 regressions (Cazur damage-dealt eventCard, CR 701.44a Explore on empty library, Goad passPriority guard, Coercive Portal 2P unoccupied seats)
  'Cazur, Ruthless Stalker',
  'Dire Fleet Interloper',
  'Seifer Almasy',
  'Blanchwood Prowler',
  'Coercive Portal',
  // Wave 5 Colab Run #4 regressions (Vengeful Ancestor + Captain Marvel post-finalization Goad CR 508.1d, empty table-chair exclusion in players:all / opponents)
  'Vengeful Ancestor',
  'Captain Marvel, Shooting Star',
  'Swamp',
  'Gray Merchant of Asphodel',
  // Wave 6 Colab Run #1 regressions (Jolrael animated land G/U setColors persistence round-trip; Celestial Dawn + Dralnu's Crusade + Encroaching Mycosynth derivation cache)
  'Jolrael, Voice of Zhalfir',
  'Celestial Dawn',
  "Dralnu's Crusade",
  'Encroaching Mycosynth',
  'Deadly Wanderings',
  'Goblin Skycutter',
  // Wave 7 Colab Run #1 & #2 regressions (Chaos Dragon CR 508.1d Symbol combat probe; Sword Coast Serpent spellsCastThisTurn mid-turn persistence; Shinen of Life's Roar Lure + Hellraiser Goblin cached probe)
  'Chaos Dragon',
  'Sword Coast Serpent // Capsizing Wave',
  'Hellraiser Goblin',
  "Shinen of Life's Roar",
  // Wave 8 monarchSeatId + indirect-attachment Phasing + turnHistory (Bontu), Plague of Vermin 4P bidding, Unidentified Hovership & New New York / Synthesizer Labship regressions
  'Bonesplitter',
  'Bontu the Glorified',
  'Murder',
  'Plague of Vermin',
  'Unidentified Hovership',
  'Synthesizer Labship',
  // Wave 10 CR 719.4 Prototype zone-exit restoration regressions
  'Autonomous Assembler',
  'Cloudshift',
  'Counterspell',
]

let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(CARD_NAMES)
})

describe('Complex boardstate interactions (#3)', () => {
  it('1. Layers & continuous effects: Humility + Glorious Anthem + +1/+1 counters + Giant Growth + Blood Moon + Urborg', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Serra Angel', id: 'angel', plusOneCounters: 2 },
            { name: 'Glorious Anthem', id: 'anthem' },
            { name: 'Command Tower', id: 'tower' },
            { name: 'Plains', id: 'plains' },
          ],
          hand: [
            { name: 'Giant Growth', id: 'growth' },
          ],
        },
        {
          id: 2,
          battlefield: [
            { name: 'Humility', id: 'humility' },
            { name: 'Blood Moon', id: 'blood-moon' },
            { name: 'Urborg, Tomb of Yawgmoth', id: 'urborg' },
          ],
        },
      ],
    })

    // Before Giant Growth:
    // Layer 6: Humility removes Flying & Vigilance from Serra Angel.
    // Layer 7b: Humility sets base P/T to 1/1.
    // Layer 7c: Glorious Anthem (+1/+1) + two +1/+1 counters (+2/+2) -> 4/4.
    const angelBefore = game.view('angel')
    expect(angelBefore.keywords).not.toContain('Flying')
    expect(angelBefore.keywords).not.toContain('Vigilance')
    expect(angelBefore.power).toBe(4)
    expect(angelBefore.toughness).toBe(4)

    // Cast Giant Growth (+3/+3 until end of turn, Layer 7c) on Serra Angel -> 7/7.
    const castRes = game.castFromHand(1, 'growth', { targetCardId: 'angel' })
    expect(castRes.ok, castRes.error).toBe(true)
    game.drain()

    const angelAfter = game.view('angel')
    expect(angelAfter.power).toBe(7)
    expect(angelAfter.toughness).toBe(7)
    expect(angelAfter.keywords).not.toContain('Flying')
    expect(angelAfter.keywords).not.toContain('Vigilance')

    // Layer 4 dependency (CR 613.8): Blood Moon turns nonbasic lands (Command Tower & Urborg)
    // into Mountains, removing Urborg's Swamp-granting static ability before Urborg can apply.
    const tower = game.view('tower')
    const urborg = game.view('urborg')
    const plains = game.view('plains')
    expect(tower.typeLine).toMatch(/Mountain/)
    expect(tower.typeLine).not.toMatch(/Swamp/)
    expect(urborg.typeLine).toMatch(/Mountain/)
    expect(urborg.typeLine).not.toMatch(/Swamp/)
    expect(plains.typeLine).toMatch(/Plains/)
    expect(plains.typeLine).not.toMatch(/Swamp/)
  })

  it('2. Replacement effect ordering (CR 616.1): Torbran + Furnace of Rath with affected player choosing order', () => {
    // Sub-scenario A: Affected player (seat 2) chooses Furnace of Rath first, then Torbran -> 3 * 2 + 2 = 8 damage.
    const gameA = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Torbran, Thane of Red Fell', id: 'torbran' },
            { name: 'Furnace of Rath', id: 'furnace' },
          ],
          hand: [{ name: 'Lightning Bolt', id: 'bolt' }],
        },
        { id: 2, life: 20 },
      ],
    })

    const castA = gameA.castFromHand(1, 'bolt', { targetSeatId: 2 })
    expect(castA.ok, castA.error).toBe(true)
    gameA.resolve()

    // Affected player (seat 2) is prompted to order the two damage replacement effects.
    const choiceA = gameA.choice()
    expect(choiceA).toBeTruthy()
    expect(choiceA.chooserSeatId).toBe(2)
    const optionsA: Array<{ value?: string; id?: string; label?: string; name?: string }> =
      choiceA.decision?.options ?? choiceA.options ?? []
    const furnaceOptionA = optionsA.find((o) => /furnace/i.test(String(o.name ?? o.label ?? o.value ?? '')))
    const torbranOptionA = optionsA.find((o) => /torbran/i.test(String(o.name ?? o.label ?? o.value ?? '')))
    expect(furnaceOptionA, `Expected Furnace option in ${JSON.stringify(optionsA)}`).toBeTruthy()
    expect(torbranOptionA, `Expected Torbran option in ${JSON.stringify(optionsA)}`).toBeTruthy()

    const furnaceValA = furnaceOptionA!.value ?? furnaceOptionA!.id
    const torbranValA = torbranOptionA!.value ?? torbranOptionA!.id
    gameA.drain([[furnaceValA!, torbranValA!]])
    expect(gameA.lifeOf(2)).toBe(12) // 20 - (3 * 2 + 2) = 12

    // Sub-scenario B: Affected player (seat 2) chooses Torbran first, then Furnace of Rath -> (3 + 2) * 2 = 10 damage.
    const gameB = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Torbran, Thane of Red Fell', id: 'torbran' },
            { name: 'Furnace of Rath', id: 'furnace' },
          ],
          hand: [{ name: 'Lightning Bolt', id: 'bolt' }],
        },
        { id: 2, life: 20 },
      ],
    })

    const castB = gameB.castFromHand(1, 'bolt', { targetSeatId: 2 })
    expect(castB.ok, castB.error).toBe(true)
    gameB.resolve()

    const choiceB = gameB.choice()
    expect(choiceB?.chooserSeatId).toBe(2)
    const optionsB: Array<{ value?: string; id?: string; label?: string; name?: string }> =
      choiceB.decision?.options ?? choiceB.options ?? []
    const furnaceOptionB = optionsB.find((o) => /furnace/i.test(String(o.name ?? o.label ?? o.value ?? '')))
    const torbranOptionB = optionsB.find((o) => /torbran/i.test(String(o.name ?? o.label ?? o.value ?? '')))
    const furnaceValB = furnaceOptionB!.value ?? furnaceOptionB!.id
    const torbranValB = torbranOptionB!.value ?? torbranOptionB!.id
    gameB.drain([[torbranValB!, furnaceValB!]])
    expect(gameB.lifeOf(2)).toBe(10) // 20 - ((3 + 2) * 2) = 10
  })

  it('3. Combat keyword collision: Double Strike + Deathtouch + Trample + Lifelink vs Indestructible + multi-block', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Colossal Dreadmaw', id: 'dreadmaw' },
            { name: 'Basilisk Collar', id: 'collar', attachedTo: 'dreadmaw' },
            { name: 'Embercleave', id: 'cleave', attachedTo: 'dreadmaw' },
          ],
        },
        {
          id: 2,
          life: 20,
          battlefield: [
            { name: 'Darksteel Myr', id: 'myr' },
            { name: 'Hill Giant', id: 'giant' },
          ],
        },
      ],
    })

    // Colossal Dreadmaw (6/6 Trample) + Embercleave (+1/+1, Double strike, Trample) + Basilisk Collar (Deathtouch, Lifelink)
    const attackerView = game.view('dreadmaw')
    expect(attackerView.power).toBe(7)
    expect(attackerView.toughness).toBe(7)
    expect(attackerView.keywords).toEqual(
      expect.arrayContaining(['Trample', 'Double strike', 'Deathtouch', 'Lifelink']),
    )

    game.attack('dreadmaw')
    game.toBlockers()
    game.block('myr', 'dreadmaw', 2)
    game.block('giant', 'dreadmaw', 2)
    game.settleBlocks()

    // First-strike damage step:
    // 1 deathtouch damage to Darksteel Myr (lethal even though Indestructible, CR 702.19b),
    // 1 deathtouch damage to Hill Giant (lethal),
    // remaining 5 tramples to Seat 2! Seat 1 gains 7 life from Lifelink.
    game.dealCombatDamage('firstStrikeDamage')
    game.drain()

    expect(game.find('giant')).toBeUndefined() // Hill Giant died to 1 deathtouch damage
    expect(game.find('myr')).toBeDefined() // Darksteel Myr survives (Indestructible)
    expect(game.lifeOf(2)).toBe(15) // 20 - 5 trample damage
    expect(game.lifeOf(1)).toBe(27) // 20 + 7 lifelink

    // Regular combat damage step:
    // Darksteel Myr (0/1 Indestructible) already has 1 lethal damage marked from first strike,
    // so Dreadmaw (7/7) tramples all 7 (or 6 if 1 more assigned) to Seat 2 and gains 7 more life!
    // Under CR 702.19b + 510.1c, lethal damage is already marked on Myr, so 0 is required on Myr and 7 tramples over.
    game.dealCombatDamage('combatDamage')
    game.drain()

    expect(game.find('myr')).toBeDefined() // Darksteel Myr still indestructible
    expect(game.find('dreadmaw')).toBeDefined() // Myr has 0 power, Dreadmaw took 0 damage
    expect(game.lifeOf(2)).toBe(8) // 15 - 7 trample damage
    expect(game.lifeOf(1)).toBe(34) // 27 + 7 lifelink
  })

  it('4. Persist + Undying + Teysa Karlov death-trigger doubling + +1/+1/-1/-1 counter annihilation (CR 704.5q)', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Kitchen Finks', id: 'finks' },
            { name: 'Mikaeus, the Unhallowed', id: 'mikaeus' },
            { name: 'Teysa Karlov', id: 'teysa' },
            { name: 'Blood Artist', id: 'artist' },
            { name: 'Viscera Seer', id: 'seer' },
            { name: 'Grizzly Bears', id: 'bears', plusOneCounters: 2, minusOneCounters: 1 },
          ],
        },
        { id: 2, life: 20 },
      ],
    })

    // First verify CR 704.5q counter annihilation on Grizzly Bears (2 +1/+1 and 1 -1/-1 -> 1 +1/+1, 0 -1/-1).
    game.sba()
    const bears = game.find('bears')
    expect(bears.plusOneCounters ?? 0).toBe(1)
    expect(bears.minusOneCounters ?? 0).toBe(0)

    // Kitchen Finks (Ouphe, non-Human) gets +1/+1 and Undying from Mikaeus, and natively has Persist.
    const finksView = game.view('finks')
    expect(finksView.keywords).toEqual(expect.arrayContaining(['Persist', 'Undying']))
    expect(finksView.power).toBe(4) // 3 + 1 from Mikaeus
    expect(finksView.toughness).toBe(3) // 2 + 1 from Mikaeus

    // Sacrifice Kitchen Finks to Viscera Seer:
    // - Blood Artist triggers TWICE (Teysa Karlov doubles creature-death triggers) -> Seat 2 loses 2, Seat 1 gains 2.
    // - Both Persist and Undying trigger (Finks had neither +1/+1 nor -1/-1 counters).
    // - Whichever returns Finks first puts it back on the battlefield with its counter; the other trigger does nothing.
    // - Returning Finks triggers its ETB gain 2 life!
    const actRes = game.activate('seer', { additionalPermanentCostCardIds: ['finks'] })
    expect(actRes.ok, actRes.error).toBe(true)
    if (actRes.events) game.trigger(actRes.events)

    // Drain stack, targeting seat 2 for any Blood Artist target choices.
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((s: any) => s.pendingInspection)); guard += 1) {
      if (game.seats.some((s: any) => s.pendingInspection)) {
        game.drain()
        continue
      }
      const ch = game.choice()
      if (ch) {
        const opts: any[] = ch.decision?.options ?? ch.options ?? []
        const seat2Opt = opts.find((o) => String(o.value ?? o.id) === '2' || /seat 2|player 2/i.test(String(o.label ?? '')))
        const pick = seat2Opt ? (seat2Opt.value ?? seat2Opt.id) : (opts[0]?.value ?? opts[0]?.id ?? 'yes')
        game.answer(ch.chooserSeatId, { value: pick })
      } else {
        game.resolve()
      }
    }

    // Kitchen Finks returned to the battlefield with exactly ONE counter type (either +1/+1 from Undying or -1/-1 from Persist).
    const returnedFinks = game.find('finks')
    expect(returnedFinks).toBeDefined()
    const plus = returnedFinks.plusOneCounters ?? 0
    const minus = returnedFinks.minusOneCounters ?? 0
    expect(plus + minus).toBe(1)

    // Seat 2 lost 2 life (Blood Artist triggered twice due to Teysa Karlov).
    expect(game.lifeOf(2)).toBe(18)
    // Seat 1 gained 2 life from Blood Artist (x2) + 2 life from Kitchen Finks ETB = 24 life.
    expect(game.lifeOf(1)).toBe(24)
  })

  it('5. 4-player Commander boardwipe cascade: Blasphemous Act cost reduction, Indestructible survivor, simultaneous death triggers & token doubling', () => {
    // 11 creatures across 4 seats -> Blasphemous Act ({8}{R}) costs only {R}!
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          mana: { red: 1 }, // Exactly {R} — proves cost reduction by 11 creatures works!
          battlefield: [
            { name: 'Teysa Karlov', id: 'teysa' },
            { name: 'Blood Artist', id: 'artist' },
            { name: 'Grizzly Bears', id: 'bears' },
          ],
          hand: [{ name: 'Blasphemous Act', id: 'blasphemous' }],
        },
        {
          id: 2,
          life: 40,
          battlefield: [
            { name: 'Zulaport Cutthroat', id: 'zulaport' },
            { name: 'Solemn Simulacrum', id: 'solemn' },
            { name: 'Darksteel Myr', id: 'myr' }, // Indestructible — survives 13 damage!
          ],
        },
        {
          id: 3,
          life: 40,
          battlefield: [
            { name: 'Syr Konrad, the Grim', id: 'konrad' },
            { name: 'Hill Giant', id: 'giant' },
            { name: 'Llanowar Elves', id: 'llanowar' },
          ],
        },
        {
          id: 4,
          life: 40,
          battlefield: [
            { name: 'Wurmcoil Engine', id: 'wurmcoil' },
            { name: 'Anointed Procession', id: 'procession' },
            { name: 'Elvish Mystic', id: 'mystic' },
          ],
        },
      ],
    })

    const seat2HandBefore = game.seat(2).handCards.length

    // Seat 1 casts Blasphemous Act paying only {R} thanks to 11 creatures on the battlefield.
    const castRes = game.castFromHand(1, 'blasphemous')
    expect(castRes.ok, castRes.error).toBe(true)
    expect(game.seat(1).manaCounters.red).toBe(0)

    // Resolve Blasphemous Act and all cascading death triggers across all 4 seats.
    // For Blood Artist triggers (20 total: 10 creatures died * 2 from Teysa Karlov), always target seat 2.
    for (let guard = 0; guard < 120 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const ch = game.choice()
      if (ch) {
        const opts: any[] = ch.decision?.options ?? ch.options ?? []
        const seat2Opt = opts.find((o) => String(o.value ?? o.id) === '2' || /seat 2|player 2/i.test(String(o.label ?? '')))
        const pick = seat2Opt ? (seat2Opt.value ?? seat2Opt.id) : (opts[0]?.value ?? opts[0]?.id ?? 'yes')
        game.answer(ch.chooserSeatId, { value: pick })
      } else {
        game.resolve()
      }
    }

    // Indestructible Darksteel Myr survives; Anointed Procession (enchantment) survives; all 10 other creatures died!
    expect(game.find('myr')).toBeDefined()
    expect(game.find('procession')).toBeDefined()
    for (const deadId of ['teysa', 'artist', 'bears', 'zulaport', 'solemn', 'konrad', 'giant', 'llanowar', 'wurmcoil', 'mystic']) {
      expect(game.find(deadId), `Expected ${deadId} to die to Blasphemous Act`).toBeUndefined()
    }

    // Solemn Simulacrum died -> Seat 2 drew 1 card.
    expect(game.seat(2).handCards.length).toBe(seat2HandBefore + 1)

    // Wurmcoil Engine died with Anointed Procession on board -> Seat 4 gets 4 Wurm tokens (2 Deathtouch, 2 Lifelink)!
    const seat4Wurms = game.seat(4).battlefieldCards.filter((c: any) => c.isToken && /Wurm/i.test(c.name))
    expect(seat4Wurms).toHaveLength(4)

    // Exact life-total audit across all 4 seats:
    // 10 creatures died simultaneously:
    // - Blood Artist (seat 1) + Teysa Karlov (x2): 10 * 2 = 20 triggers targeting seat 2 -> Seat 1 +20, Seat 2 -20
    // - Zulaport Cutthroat (seat 2): 2 of seat 2's creatures died (Zulaport + Solemn) -> Seat 2 +2, Seats 1/3/4 -2 each
    // - Syr Konrad (seat 3): 9 OTHER creatures died -> Seats 1/2/4 take 9 damage each
    expect([game.lifeOf(1), game.lifeOf(2), game.lifeOf(3), game.lifeOf(4)]).toEqual([
      40 + 20 - 2 - 9, // 49
      40 - 20 + 2 - 9, // 13
      40 - 2, // 38
      40 - 2 - 9, // 29
    ])
  })

  it('6. Colab Run #1 regressions: The Fire Crystal, Hammer of Purphoros, Angel of Invention, Quantum Riddler (CR 121.2c), and null-face cast guard', () => {
    // A) The Fire Crystal: grants Haste to creatures you control, reduces Red spells by {1}, and creates end-step token copy.
    const crystalGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          mana: { red: 1, white: 0, blue: 0, black: 0, green: 0, colorless: 1 },
          battlefield: [
            { name: 'The Fire Crystal', id: 'crystal' },
            { name: 'Grizzly Bears', id: 'bear' },
          ],
          hand: [{ name: 'Lightning Bolt', id: 'bolt' }],
        },
        { id: 2, life: 20 },
      ],
    })
    expect(crystalGame.view('bear').keywords).toContain('Haste')

    // B) Hammer of Purphoros + Angel of Invention: Haste + +1/+1 to other creatures, plus land-sacrifice 3/3 Golem token.
    const hammerAngelGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Hammer of Purphoros', id: 'hammer' },
            { name: 'Angel of Invention', id: 'angel' },
            { name: 'Grizzly Bears', id: 'bear' },
            { name: 'Mountain', id: 'mtn' },
          ],
        },
        { id: 2 },
      ],
    })
    const buffedBear = hammerAngelGame.view('bear')
    expect(buffedBear.keywords).toContain('Haste')
    expect(buffedBear.power).toBe(3)
    expect(buffedBear.toughness).toBe(3)
    // Angel of Invention says "Other creatures you control get +1/+1" (does not buff itself).
    expect(hammerAngelGame.view('angel').power).toBe(2)

    hammerAngelGame.act('hammer', { costPayments: [{ cardIds: ['mtn'] }] })
    expect(hammerAngelGame.tokens(1, 'Golem')).toHaveLength(1)
    expect(hammerAngelGame.view(hammerAngelGame.tokens(1, 'Golem')[0]).keywords).toContain('Haste')

    // C) Quantum Riddler: ETB draw 1 + CR 121.2c "if you would draw one or more cards while handSize <= 1, draw that many plus one instead".
    const riddlerGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          library: Array.from({ length: 12 }, () => 'Island'),
          hand: [
            { name: 'Quantum Riddler', id: 'riddler' },
            { name: 'Divination', id: 'div' },
          ],
        },
        { id: 2 },
      ],
    })
    // Cast Quantum Riddler leaving 1 card ('div') in hand (handSize === 1 <= 1) -> ETB draw 1 becomes 1 + 1 = 2 cards drawn (handSize = 1 + 2 = 3)!
    const castRiddler = riddlerGame.castFromHand(1, 'riddler')
    expect(castRiddler.ok, castRiddler.error).toBe(true)
    riddlerGame.drain()
    expect(riddlerGame.seat(1).handCards).toHaveLength(3)

    // With 3 cards in hand, casting Divination leaves 2 cards in hand (handSize === 2 > 1) -> draws normal 2 cards (handSize = 2 + 2 = 4).
    const castDiv = riddlerGame.castFromHand(1, 'div')
    expect(castDiv.ok, castDiv.error).toBe(true)
    riddlerGame.drain()
    expect(riddlerGame.seat(1).handCards).toHaveLength(4)

    // Empty hand to 1 card and cast a second Divination -> leaves 0 cards in hand (<= 1), so batch draw 2 becomes 2 + 1 = 3 cards (CR 121.2c, NOT 4)!
    riddlerGame.seat(1).handCards.length = 0
    riddlerGame.put(1, 'Divination', 'div-2', 'handCards')
    const castDiv2 = riddlerGame.castFromHand(1, 'div-2')
    expect(castDiv2.ok, castDiv2.error).toBe(true)
    riddlerGame.drain()
    expect(riddlerGame.seat(1).handCards).toHaveLength(3)

    // D) Null spell definition / transform DFC guard (no TypeError reading 'face' on null).
    riddlerGame.put(1, 'Mountain', 'hand-land', 'handCards')
    const landCastAttempt = riddlerGame.castFromHand(1, 'hand-land')
    expect(landCastAttempt.ok).toBe(false)
    riddlerGame.put(1, 'Dowsing Dagger // Lost Vale', 'dagger')
    riddlerGame.refresh()
    expect(riddlerGame.view('dagger').name).toMatch(/Dowsing Dagger/)
  })

  it('7. Colab Run #3 regressions: Escaped Shapeshifter conditional Layer-6 queries + Maskwood Nexus/Gemcutter Buccaneer Layer 4/6/7 + Alpine Moon nonbasicLandCard naming', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Command Tower', id: 'tower-1' },
            { name: 'Escaped Shapeshifter', id: 'shifter-1' },
            { name: 'Maskwood Nexus', id: 'nexus' },
            { name: 'Gemcutter Buccaneer', id: 'buccaneer' },
            { name: 'Grizzly Bears', id: 'bears' },
          ],
          hand: [{ name: 'Alpine Moon', id: 'alpine' }],
        },
        {
          id: 2,
          life: 40,
          battlefield: [
            { name: 'Command Tower', id: 'tower-2' },
            { name: 'Escaped Shapeshifter', id: 'shifter-2' }, // Named Escaped Shapeshifter -> ignored by shifter-1!
            { name: 'Serra Angel', id: 'serra' }, // Flying -> grants Flying to shifter-1!
          ],
        },
      ],
    })

    // Escaped Shapeshifter gains Flying from opponent's Serra Angel, while ignoring opponent's Escaped Shapeshifter.
    const shifter1View = game.view('shifter-1')
    expect(shifter1View.keywords).toContain('Flying')
    expect(shifter1View.keywords).not.toContain('Trample')

    // Maskwood Nexus makes Grizzly Bears every creature type (including Pirate!).
    const bearsView = game.view('bears')
    expect(bearsView.typeLine).toMatch(/Creature/)

    // Cast Alpine Moon and name "Command Tower" (validates nonbasicLandCard filter + Layer 4/6 land ability removal on opponent's Command Tower).
    const castAlpine = game.castFromHand(1, 'alpine')
    expect(castAlpine.ok, castAlpine.error).toBe(true)
    game.resolve()
    const choice = game.choice()
    expect(choice?.decision?.type).toBe('chooseName')
    expect(choice?.decision?.cardNameFilter).toBe('nonbasicLandCard')
    // Naming a basic land ("Forest") must be rejected by nonbasicLandCard validation.
    const badName = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Forest' }, getBattlefieldTriggeredAbilities)
    expect(badName.ok).toBe(false)
    // Naming "Command Tower" succeeds!
    game.answer(1, { value: 'Command Tower' })
    game.sba()

    // Opponent's Command Tower loses its printed land types/abilities while controller's Command Tower is unaffected.
    expect(game.view('tower-2').abilitiesRemoved).toBe(true)
    expect(game.view('tower-1').abilitiesRemoved).not.toBe(true)
  })

  it('8. Colab Wave 2 regressions: Alacrian Armory unchosen optional target slot substitution & restored EOE Warp creature abilities', () => {
    // A) Alacrian Armory beginning-of-combat trigger with 0 Mounts/Vehicles (unchosen optionalTarget must not fail schema validation).
    const armoryGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Alacrian Armory', id: 'armory' },
            { name: 'Grizzly Bears', id: 'bears' },
          ],
        },
        { id: 2 },
      ],
    })
    // Static buff: +0/+1 and Vigilance on controlled creatures
    expect(armoryGame.view('bears').toughness).toBe(3)
    expect(armoryGame.view('bears').keywords).toContain('Vigilance')

    // Advance into beginningOfCombat with ZERO Mounts or Vehicles on board -> trigger resolves cleanly with unchosen target!
    armoryGame.advance('precombatMain', 1)
    expect(armoryGame.state.step).toBe('beginningOfCombat')
    armoryGame.drain()

    // Now put Smuggler's Copter (3/3 Vehicle) on board and trigger beginningOfCombat on next turn -> animates into 3/4 Vigilance artifact creature!
    armoryGame.put(1, "Smuggler's Copter", 'copter')
    armoryGame.state.turnNumber = 3
    armoryGame.advance('precombatMain', 1)
    armoryGame.drain([['copter']])
    const copterView = armoryGame.view('copter')
    expect(copterView.typeLine).toMatch(/Creature/)
    expect(copterView.power).toBe(3)
    expect(copterView.toughness).toBe(4) // 3 base + 1 from Alacrian Armory
    expect(copterView.keywords).toContain('Vigilance')

    // B) Restored EOE Warp creatures (Germinating Wurm ETB +2 life, Knight Luminary ETB 1/1 token, Drix Fatemaker ETB +1/+1 counter & Trample grant).
    const warpGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          hand: [
            { name: 'Germinating Wurm', id: 'wurm' },
            { name: 'Knight Luminary', id: 'luminary' },
            { name: 'Drix Fatemaker', id: 'fatemaker' },
          ],
        },
        { id: 2, life: 20 },
      ],
    })
    expect(warpGame.castFromHand(1, 'wurm', {}, { warp: true }).ok).toBe(true)
    warpGame.drain()
    expect(warpGame.lifeOf(1)).toBe(22)

    expect(warpGame.castFromHand(1, 'luminary').ok).toBe(true)
    warpGame.drain()
    expect(warpGame.tokens(1, 'Human Soldier')).toHaveLength(1)

    expect(warpGame.castFromHand(1, 'fatemaker', {}, { warp: true }).ok).toBe(true)
    warpGame.drain(['wurm'])
    expect(warpGame.find('wurm').plusOneCounters).toBe(1)
    expect(warpGame.view('wurm').keywords).toContain('Trample')
  })

  it('9. Colab Wave 2 seed=276 regression: Raggadragga + Sachi + Tocasia + Prismatic Omen + Chromatic Lantern + Flood the Engine + Ashaya (Layers 4, 6, 7a, 7c)', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Forest', id: 'f1' },
            { name: 'Command Tower', id: 'ct1' },
            { name: 'Prismatic Omen', id: 'omen' },
            { name: 'Chromatic Lantern', id: 'lantern' },
            { name: 'Raggadragga, Goreguts Boss', id: 'raggadragga' },
            { name: 'Sachi, Daughter of Seshiro', id: 'sachi' },
            { name: 'Tocasia, Dig Site Mentor', id: 'tocasia' },
            { name: 'Grizzly Bears', id: 'bears' },
          ],
          hand: [
            { name: 'Flood the Engine', id: 'flood' },
            { name: 'Ashaya, Soul of the Wild', id: 'ashaya' },
          ],
        },
        { id: 2, life: 40 },
      ],
    })

    // Sachi (1/3 Shaman) grants "{T}: Add {G}{G}" to Shamans -> Raggadragga buffs Sachi to 3/5!
    expect(game.view('sachi').power).toBe(3)
    expect(game.view('sachi').toughness).toBe(5)
    expect(game.view('sachi').keywords).toContain('Vigilance') // from Tocasia

    // Chromatic Lantern only grants mana abilities to Lands, NOT non-land creatures -> Grizzly Bears stays 2/2 (no Raggadragga buff).
    expect(game.view('bears').power).toBe(2)
    expect(game.view('bears').toughness).toBe(2)

    // Cast Flood the Engine targeting Sachi -> Sachi loses all abilities in Layer 6, losing its Shaman mana grant -> Sachi drops back to 1/3!
    const castFlood = game.castFromHand(1, 'flood', { targetCardId: 'sachi' })
    expect(castFlood.ok, castFlood.error).toBe(true)
    game.drain()
    expect(game.view('sachi').abilitiesRemoved).toBe(true)
    expect(game.view('sachi').power).toBe(1)
    expect(game.view('sachi').toughness).toBe(3)

    // Cast Ashaya, Soul of the Wild -> Layer 4 turns nontoken creatures you control into Forest lands -> intrinsic "{T}: Add {G}" triggers Raggadragga (+2/+2) on Grizzly Bears (4/4)!
    const castAshaya = game.castFromHand(1, 'ashaya')
    expect(castAshaya.ok, castAshaya.error).toBe(true)
    game.drain()
    expect(game.view('bears').typeLine).toMatch(/Land/)
    expect(game.view('bears').typeLine).toMatch(/Forest/)
    expect(game.view('bears').power).toBe(4)
    expect(game.view('bears').toughness).toBe(4)
  })

  it("10. Colab Wave 2 seed=558 regression: Titania's Song + Nature's Revolt + Arcane Adaptation (Sliver) + Firewake Sliver granted sacrifice activation", () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Command Tower', id: 'ct1' },
            { name: 'Chromatic Lantern', id: 'lantern' }, // {3} noncreature Artifact
            { name: "Titania's Song", id: 'titania' },
            { name: "Nature's Revolt", id: 'revolt' },
          ],
          hand: [
            { name: 'Arcane Adaptation', id: 'adaptation' },
            { name: 'Firewake Sliver', id: 'firewake' },
          ],
        },
        { id: 2, life: 40 },
      ],
    })

    // Titania's Song turns Chromatic Lantern (MV 3) into a 3/3 Artifact Creature with its printed abilities removed.
    expect(game.view('lantern').typeLine).toMatch(/Creature/)
    expect(game.view('lantern').power).toBe(3)
    expect(game.view('lantern').toughness).toBe(3)
    expect(game.view('lantern').abilitiesRemoved).toBe(true)

    // Nature's Revolt turns Command Tower into a 2/2 Land Creature.
    expect(game.view('ct1').typeLine).toMatch(/Creature/)
    expect(game.view('ct1').power).toBe(2)
    expect(game.view('ct1').toughness).toBe(2)

    // Cast Arcane Adaptation choosing "Sliver", then cast Firewake Sliver (newer timestamp than Titania's Song).
    expect(game.castFromHand(1, 'adaptation').ok).toBe(true)
    game.drain(['Sliver'])
    expect(game.castFromHand(1, 'firewake').ok).toBe(true)
    game.drain()

    // Both animated Command Tower and animated Chromatic Lantern are now Sliver creatures with Haste!
    expect(game.view('ct1').typeLine).toMatch(/Sliver/)
    expect(game.view('ct1').keywords).toContain('Haste')
    expect(game.view('lantern').typeLine).toMatch(/Sliver/)
    expect(game.view('lantern').keywords).toContain('Haste')

    // Activate Command Tower's Firewake-granted "{1}, Sacrifice this permanent: Target Sliver creature gets +2/+2" targeting Chromatic Lantern!
    game.act('ct1', { index: 0, targetCardId: 'lantern' })
    game.drain()
    expect(game.find('ct1')).toBeUndefined()
    expect(game.view('lantern').power).toBe(5)
    expect(game.view('lantern').toughness).toBe(5)
  })

  it("11. Colab Wave 3 Tier B full-catalog regressions: scalingBonus * Vehicles, The Earth Crystal multi-target distribution, Esoteric Duplicator LKI snapshot, Cenn's Enlistment & Mastermind's Acquisition", () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 30,
          battlefield: [
            { name: 'Forest', id: 'f1' },
            { name: 'Island', id: 'i1' },
            { name: 'Grizzly Bears', id: 'bear1' },
            { name: 'Grizzly Bears', id: 'bear2' },
            { name: 'Colossal Dreadmaw', id: 'crew6' },
            { name: 'Smoldering Stagecoach', id: 'stagecoach' },
            { name: 'Lumbering Worldwagon', id: 'worldwagon' },
            { name: 'The Earth Crystal', id: 'earth-crystal' },
            { name: 'Esoteric Duplicator', id: 'duplicator' },
          ],
          hand: [
            { name: "Cenn's Enlistment", id: 'enlistment' },
            { name: "Mastermind's Acquisition", id: 'acquisition' },
          ],
          graveyard: [
            { name: 'Opt', id: 'gy-opt' },
            { name: 'Lightning Bolt', id: 'gy-bolt' },
            { name: 'Divination', id: 'gy-div' },
          ],
          library: [
            { name: 'Serra Angel', id: 'lib-angel' },
            { name: 'Plains', id: 'lib-plains' },
          ],
        },
        { id: 2, life: 30 },
      ],
    })

    // (a) Smoldering Stagecoach (*/5: Instant/Sorcery count in graveyard = 3) & Lumbering Worldwagon (*/4: Land count = 2)
    const crewStagecoach = activateKeywordAbility(
      game.seats,
      game.state,
      1,
      'stagecoach',
      'crew',
      undefined,
      getBattlefieldTriggeredAbilities,
      ['bear1'],
    )
    expect(crewStagecoach.ok).toBe(true)
    const crewWagon = activateKeywordAbility(
      game.seats,
      game.state,
      1,
      'worldwagon',
      'crew',
      undefined,
      getBattlefieldTriggeredAbilities,
      ['crew6'],
    )
    expect(crewWagon.ok).toBe(true)
    game.drain()
    expect(game.view('stagecoach').power).toBe(3)
    expect(game.view('stagecoach').toughness).toBe(5)
    expect(game.view('worldwagon').power).toBe(2)
    expect(game.view('worldwagon').toughness).toBe(4)
    expect(game.view('crew6').power).toBe(6)

    // (b) The Earth Crystal: {4}{G}{G}, {T}: Distribute two +1/+1 counters among 1..2 target creatures you control (doubled by its own replacement effect!)
    game.act('earth-crystal', { index: 0, targetCardId: 'bear1' }, [['bear1', 'bear2']])
    // 1 counter distributed to each bear, doubled to 2 +1/+1 counters each -> 4/4!
    expect(game.view('bear1').power).toBe(4)
    expect(game.view('bear2').power).toBe(4)

    // (c) Cenn's Enlistment: creates two 1/1 white Kithkin Soldier tokens from catalog subtype match
    game.seat(1).manaCounters = { white: 5, blue: 10, black: 10, red: 5, green: 5, colorless: 10 }
    expect(game.castFromHand(1, 'enlistment').ok).toBe(true)
    game.drain()
    const kithkinSoldiers = game.seat(1).battlefieldCards.filter((c: any) => c.isToken && /Soldier/.test(c.type_line ?? ''))
    expect(kithkinSoldiers).toHaveLength(2)

    // (d) Mastermind's Acquisition (mode 0: library search without explicit searchLabel)
    expect(game.castFromHand(1, 'acquisition', {}, { modeIndexes: [0] }).ok).toBe(true)
    game.resolve()
    expect(game.seat(1).pendingLandcycling).toBeTruthy()
    game.drain(['lib-angel'])
    expect(game.seat(1).handCards.some((c: any) => c.id === 'lib-angel')).toBe(true)

    // (e) Esoteric Duplicator: sacrifice itself to draw, pay {2} on its LKI trigger, and create a token copy at beginning of endStep!
    game.seat(1).manaCounters = { white: 5, blue: 10, black: 10, red: 5, green: 5, colorless: 10 }
    game.act('duplicator', { index: 0 }, ['pay'])
    expect(game.find('duplicator')).toBeUndefined()
    game.runTo('endStep')
    game.drain()
    const duplicatorTokenCopy = game.seat(1).battlefieldCards.find((c: any) => c.name === 'Esoteric Duplicator' && c.isToken === true)
    expect(duplicatorTokenCopy).toBeDefined()
  })

  it('12. Colab Wave 3 seed=932 4-player CR 800.4a elimination regression: stack cleanup, stolen spell reversion & active-turn handoff', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 18,
          battlefield: [
            { name: 'Transcendence', id: 'transcendence' },
          ],
          hand: [
            { name: 'Grizzly Bears', id: 's1-bear-spell' },
            { name: 'Healing Salve', id: 's1-salve' },
            { name: 'Commandeer', id: 's1-commandeer' },
            { name: 'Opt', id: 's1-pitch-1' },
            { name: 'Island', id: 's1-pitch-2' },
          ],
        },
        {
          id: 2,
          life: 30,
          hand: [
            { name: 'Opt', id: 's2-opt' },
          ],
        },
        { id: 3, life: 30 },
        { id: 4, life: 30 },
      ],
    })

    for (const sid of [1, 2, 3, 4]) {
      game.seat(sid).manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
    }

    // Seat 1 (active player) casts permanent spell Grizzly Bears onto the stack.
    expect(game.castFromHand(1, 's1-bear-spell').ok).toBe(true)
    // Seat 2 responds with Opt (Instant); Seat 1 steals control of Seat 2's Opt on the stack via Commandeer!
    expect(game.castFromHand(2, 's2-opt').ok).toBe(true)
    const optStackId = game.state.stack.at(-1).id
    expect(game.castFromHand(1, 's1-commandeer', { stackObjectId: optStackId }).ok).toBe(true)
    // Resolve Commandeer so Seat 1 now controls Seat 2's Opt on the stack (with controlHistory = [2]).
    game.resolve()
    const stolenOpt = game.state.stack.find((item: any) => item.id === optStackId)
    expect(stolenOpt?.controllerSeatId).toBe(1)

    // Seat 1 responds with Healing Salve (mode 0: gain 3 life -> 21 life), triggering Transcendence's "lose the game" trigger!
    expect(game.castFromHand(1, 's1-salve', { targetSeatId: 1 }, { modeIndexes: [0] }).ok).toBe(true)
    game.resolve() // resolves Healing Salve -> Seat 1 reaches 21 life -> queues Transcendence game-loss trigger
    game.resolve() // resolves Transcendence trigger -> Seat 1 loses the game!

    expect(game.seat(1).isEliminated).toBe(true)
    expect(Boolean(game.state.gameOver)).toBe(false)
    // CR 800.4a: Seat 1's Grizzly Bears spell left the game, while Seat 2's stolen Opt reverted control back to Seat 2!
    expect(game.state.stack.some((item: any) => item.ownerSeatId === 1)).toBe(false)
    const revertedOpt = game.state.stack.find((item: any) => item.id === optStackId)
    expect(revertedOpt?.controllerSeatId).toBe(2)

    // Seat 2's Opt resolves cleanly under Seat 2's control, and advancing steps hands the turn cleanly to Seat 2!
    game.drain()
    expect(game.state.stack).toHaveLength(0)
    game.advance('precombatMain', 1)
    expect(game.state.activeSeatId).toBe(2)
  })

  it('13. Wave 5 CR regressions: Cloudshift splits merged Mutate piles (CR 731.3c), Bonesplitter Layer 7c applies after Humility Layer 7b + suppresses Ixidron entry (CR 613.4c / 614.12), and CR 800.4c exiles permanents whose default controller left the game', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Serra Angel', id: 'angel-host' },
            { name: 'Grizzly Bears', id: 'equipped-bear' },
            { name: 'Bonesplitter', id: 'splitter', attachedTo: 'equipped-bear' },
          ],
          hand: [
            { name: 'Vulpikeet', id: 'vulpikeet' },
            { name: 'Cloudshift', id: 'cloudshift' },
            { name: 'Ixidron', id: 'ixidron' },
          ],
        },
        { id: 2, life: 40 },
        {
          id: 3,
          life: 40,
          hand: [{ name: 'Control Magic', id: 'ctrl-magic' }],
        },
        {
          id: 4,
          life: 40,
          hand: [{ name: 'Naturalize', id: 'naturalize' }],
        },
      ],
    })

    for (const sid of [1, 2, 3, 4]) {
      game.seat(sid).manaCounters = { white: 15, blue: 15, black: 15, red: 15, green: 15, colorless: 15 }
    }

    // (a) CR 731.3c: Mutate Vulpikeet over Serra Angel, then blink with Cloudshift -> both components return as separate permanents!
    const mutCast = game.castFromHand(1, 'vulpikeet', { targetCardId: 'angel-host' }, { mutate: true, mutateTop: true })
    expect(mutCast.ok, mutCast.error).toBe(true)
    game.drain()
    expect(game.view('angel-host').name).toBe('Vulpikeet')
    expect(game.view('angel-host').keywords).toContain('Vigilance')
    expect(game.view('angel-host').power).toBe(3) // 2/3 Vulpikeet + 1 (+1/+1 counter)

    const blinkCast = game.castFromHand(1, 'cloudshift', { targetCardId: 'angel-host' })
    expect(blinkCast.ok, blinkCast.error).toBe(true)
    game.drain()
    const s1Names = game.seat(1).battlefieldCards.map((c: any) => c.name)
    expect(s1Names).toContain('Serra Angel')
    expect(s1Names).toContain('Vulpikeet')

    // (b) CR 613.4b vs 613.4c + CR 614.12: Under Humility, Grizzly Bears + Bonesplitter (+2/+0) is 3/1 (1/1 base + 2/0 Layer 7c),
    // and Ixidron entering under Humility does NOT turn creatures face down!
    game.put(2, 'Humility', 'humility')
    game.sba()
    expect(game.view('equipped-bear').power).toBe(3)
    expect(game.view('equipped-bear').toughness).toBe(1)

    const ixCast = game.castFromHand(1, 'ixidron')
    expect(ixCast.ok, ixCast.error).toBe(true)
    game.drain()
    expect(Boolean(game.find('equipped-bear')?.isFaceDown)).toBe(false)
    expect(game.view('ixidron').power).toBe(1)
    expect(game.view('ixidron').toughness).toBe(1)
    game.seat(2).battlefieldCards = game.seat(2).battlefieldCards.filter((c: any) => c.id !== 'humility')
    game.sba()

    // (c) CR 800.4c: Seat 2 put a creature owned by Seat 1 onto the battlefield under Seat 2's default control (e.g. Bribery);
    // Seat 3 steals it with Control Magic; Seat 2 is eliminated; Seat 4 destroys Control Magic -> creature is exiled immediately!
    const bribed = game.put(2, 'Colossal Dreadmaw', 'bribed-dino')
    bribed.ownerSeatId = 1
    game.state.activeSeatId = 3
    game.state.prioritySeatId = 3
    expect(game.castFromHand(3, 'ctrl-magic', { targetCardId: 'bribed-dino' }).ok).toBe(true)
    game.drain()
    expect(game.seat(3).battlefieldCards.some((c: any) => c.id === 'bribed-dino')).toBe(true)

    game.seat(2).lifeTotal = 0
    game.sba()
    expect(game.seat(2).isEliminated).toBe(true)
    expect(game.seat(3).battlefieldCards.some((c: any) => c.id === 'bribed-dino')).toBe(true)

    expect(game.castFromHand(4, 'naturalize', { targetCardId: 'ctrl-magic' }).ok).toBe(true)
    game.drain()
    game.sba()
    expect(game.find('bribed-dino')).toBeUndefined()
    expect(game.seat(1).exileCards.some((c: any) => c.id === 'bribed-dino')).toBe(true)
  })

  it('14. Colab Wave 5 seed=2258 4-player Provoke regression: Deftblade Elite provoking tapped Descendant of Soramaro untaps it and returns blockerCorrectionSeatId=2 when Seat 4 passes priority', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [{ name: 'Deftblade Elite', id: 'deftblade' }],
        },
        {
          id: 2,
          life: 40,
          battlefield: [{ name: 'Descendant of Soramaro', id: 'descendant', tapped: true }],
        },
        { id: 3, life: 40 },
        { id: 4, life: 40 },
      ],
    })

    // Advance Seat 1 into declareAttackers and attack Seat 2 with Deftblade Elite (Provoke).
    game.advance('beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    const atk = declareAttacker(game.seats, game.state, 1, 'deftblade', 2)
    expect(atk.ok, atk.error).toBe(true)
    Object.assign(game.state, atk.turnState)

    // Pass priority around all 4 seats to finalize attackers -> queues Deftblade Elite's Provoke trigger!
    for (const sid of [1, 2, 3, 4]) {
      game.pass(sid)
    }
    // Answer Provoke target choice targeting Seat 2's tapped Descendant of Soramaro and resolve the trigger.
    game.drain(['descendant'])
    expect(game.find('descendant')?.rotation ?? 0).toBe(0) // untapped by Provoke!

    // Advance into declareBlockers if still in declareAttackers post-trigger priority window.
    while (game.state.step === 'declareAttackers') {
      game.pass(game.state.prioritySeatId)
    }
    expect(game.state.step).toBe('declareBlockers')

    // Seats 1, 2, 3, and 4 all pass priority without Seat 2 assigning Descendant of Soramaro to block Deftblade Elite:
    // Seat 4's pass MUST return ok: true with blockerCorrectionRequired=true and prioritySeatId=2 (defending Seat 2)!
    for (const sid of [1, 2, 3, 4]) {
      game.pass(sid)
    }
    expect(game.state.step).toBe('declareBlockers')
    expect(game.state.blockerCorrectionRequired).toBe(true)
    expect(game.state.prioritySeatId).toBe(2)

    // Once Seat 2 declares the required block, priority passes cleanly into combatDamage!
    const blk = declareBlocker(game.seats, game.state, 2, 'descendant', 'deftblade')
    expect(blk.ok).toBe(true)
    if (blk.turnState) Object.assign(game.state, blk.turnState)
    game.state.blockerCorrectionRequired = false
    game.state.passedPrioritySeatIds = []
    for (const sid of [2, 3, 4, 1]) {
      game.pass(sid)
    }
    expect(game.state.step).toBe('combatDamage')
  })

  it('15. Colab Wave 5 Run #2 regressions: Down for Repairs unchosen optional cardIds slot, Fumiko declareAttackers active-seat pass guard, controlledPlayerTurn pending choice routing, and Bello + Starfield + Life and Limb grantAbilities cache', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Grizzly Bears', id: 's1-bear' },
          ],
          hand: [
            { name: 'Down for Repairs', id: 'down-for-repairs' },
          ],
        },
        {
          id: 2,
          life: 40,
          battlefield: [
            { name: 'Fumiko the Lowblood', id: 'fumiko' },
            { name: 'Bello, Bard of the Brambles', id: 'bello' },
            { name: 'Starfield of Nyx', id: 'starfield' },
          ],
          hand: [
            { name: 'Lightning Bolt', id: 's2-bolt' },
            { name: 'Plains', id: 's2-plains' },
          ],
        },
        {
          id: 3,
          life: 40,
          battlefield: [
            { name: 'Jetmir, Nexus of Revels', id: 'jetmir' },
            { name: 'Life and Limb', id: 'life-and-limb' },
          ],
        },
        {
          id: 4,
          life: 40,
          battlefield: [
            { name: 'Toph, Greatest Earthbender', id: 'toph' },
          ],
        },
      ],
    })

    for (const sid of [1, 2, 3, 4]) {
      game.seat(sid).manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
    }

    // (a) Down for Repairs (seed=1273): cast targeting opponent Seat 2 with 0 Attractions (unchosen optional `targetCardId` inside `exists.cardIds: [{ slot: 'targetCardId' }]`)!
    const castRepairs = game.castFromHand(1, 'down-for-repairs', { targetGroups: [{ seatId: 2 }, null] })
    expect(castRepairs.ok, castRepairs.error).toBe(true)
    game.drain()
    expect(game.seat(2).graveyardCards.some((c: any) => c.id === 's2-bolt')).toBe(true)

    // (b) Fumiko the Lowblood (seed=1253): Seat 1's Grizzly Bears must attack if able; finalizing declareAttackers across all seats rejects unmet must-attack!
    game.advance('beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    game.pass(1)
    game.pass(2)
    game.pass(3)
    const illegalPass: any = passPriority(game.seats, game.state, 4, getBattlefieldTriggeredAbilities)
    expect(illegalPass.ok).toBe(false)
    expect(illegalPass.error).toMatch(/Grizzly Bears must attack/)
    expect(illegalPass.attackerCorrectionSeatId).toBe(1)

    // (c) controlledPlayerTurn pending choice routing (seed=1271): when Seat 1 controls Seat 2 during Seat 2's turn and an effect-decision opens for Seat 1 (priority=null), Seat 1's socket still receives its pendingRulesChoice!
    game.seat(1).ownerSocketId = 'socket-s1'
    game.seat(2).ownerSocketId = 'socket-s2'
    game.state.activeSeatId = 2
    game.state.prioritySeatId = null
    game.state.controlledPlayerTurn = { controllerSeatId: 1, targetSeatId: 2 }
    game.state.pendingKeywordChoice = {
      kind: 'effect-decision',
      chooserSeatId: 1,
      sourceCardName: 'Test Decision',
      instructionIndex: 0,
      decision: { type: 'yesNo', chooserSeatId: 1, prompt: 'Draw a card?' },
    }
    expect(getActingSeatForSocket(game.seats, game.state, 'socket-s1')?.id).toBe(1)
    const serializedForS1 = serializeSeatsUncached(game.seats, game.state, 'socket-s1')
    expect(serializedForS1.find((s: any) => s.id === 1)?.pendingRulesChoice?.kind).toBe('effect-decision')
    game.state.pendingKeywordChoice = null
    delete game.state.controlledPlayerTurn

    // (d) Bello + Starfield of Nyx + Jetmir + Life and Limb + Toph grantAbilities trigger scan (seed=2510): must reuse activeDerivationCache and complete in < 500ms!
    game.refresh()
    const t0 = performance.now()
    const triggers = getBattlefieldTriggeredAbilities(game.seats, [{ type: 'beginning-of-combat', seatId: 2 }], game.state)
    expect(Array.isArray(triggers)).toBe(true)
    expect(performance.now() - t0).toBeLessThan(500)
  })

  it('16. Colab Wave 5 Run #3 regressions: Cazur combat-damage eventCard counter, CR 701.44a Explore on empty library, Goad declareAttackers finalization guard, and Coercive Portal skipping unoccupied server seats', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Cazur, Ruthless Stalker', id: 'cazur' },
            { name: 'Grizzly Bears', id: 'attacker-bear' },
            { name: 'Coercive Portal', id: 'portal' },
          ],
          hand: [
            { name: 'Dire Fleet Interloper', id: 'interloper' },
          ],
          library: [],
        },
        {
          id: 2,
          life: 40,
          battlefield: [
            { name: 'Seifer Almasy', id: 'seifer' },
            { name: 'Blanchwood Prowler', id: 'prowler' },
          ],
        },
        // Simulate server.mjs unoccupied table seats 3 & 4 (resumeToken: null, isEliminated: false)
        { id: 3, life: 40 },
        { id: 4, life: 40 },
      ],
    })

    game.seat(1).resumeToken = 'claimed-1'
    game.seat(2).resumeToken = 'claimed-2'
    game.seat(3).resumeToken = null
    game.seat(4).resumeToken = null
    for (const sid of [1, 2]) {
      game.seat(sid).manaCounters = { white: 10, blue: 10, black: 10, red: 10, green: 10, colorless: 10 }
    }

    // (a) CR 701.44a / 701.44b (seed=3051): Dire Fleet Interloper explores when Seat 1's library is empty -> receives a +1/+1 counter (3/3) without error!
    expect(game.seat(1).mainDeck).toHaveLength(0)
    const castInterloper = game.castFromHand(1, 'interloper')
    expect(castInterloper.ok, castInterloper.error).toBe(true)
    game.drain()
    expect(game.view('interloper').power).toBe(3)
    expect(game.view('interloper').toughness).toBe(3)

    // (b) Cazur, Ruthless Stalker (seed=1628): Grizzly Bears deals combat damage to Seat 2 -> Cazur's `eventCard` trigger puts a +1/+1 counter on Grizzly Bears (3/3)!
    game.advance('beginningOfCombat', 1)
    game.state.attackers = []
    game.state.blockers = []
    expect(declareAttacker(game.seats, game.state, 1, 'attacker-bear', 2).ok).toBe(true)
    game.pass(1)
    game.pass(2)
    game.pass(1)
    game.pass(2)
    expect(game.state.step).toBe('combatDamage')
    game.dealCombatDamage()
    game.drain()
    expect(game.view('attacker-bear').power).toBe(3)
    expect(game.view('attacker-bear').toughness).toBe(3)

    // (c) Goad declareAttackers finalization guard (seed=3099): on Seat 2's turn, Blanchwood Prowler is goaded by Seat 1;
    // Seat 2 attacking with ONLY Seifer Almasy cannot pass priority to finalize attackers without declaring Blanchwood Prowler!
    const prowler = game.find('prowler')!
    prowler.goadedBySeatIds = [1]
    game.state.turnNumber = 2
    game.advance('beginningOfCombat', 2)
    game.state.attackers = []
    game.state.blockers = []
    expect(declareAttacker(game.seats, game.state, 2, 'seifer', 1).ok).toBe(true)
    game.pass(2)
    const goadPass = passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities)
    expect(goadPass.ok).toBe(false)
    expect(goadPass.error).toMatch(/Blanchwood Prowler must attack/)

    // (d) Coercive Portal in a 2-player game with unoccupied Seats 3 & 4 (seed=1311): upkeep vote ONLY asks occupied Seats 1 and 2 (never chooserSeatId 3 or 4)!
    game.state.turnNumber = 3
    // Put 1 card in Seat 1's library so Homage's draw doesn't lose the game
    game.put(1, 'Plains', 'portal-draw-card', 'mainDeck')
    game.advance('untap', 1)
    expect(game.state.step).toBe('upkeep')
    game.resolve()
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    const homageVal = game.state.pendingKeywordChoice.decision.options.find((o: any) => /homage/i.test(o.label ?? o.value))?.value
      ?? game.state.pendingKeywordChoice.decision.options[0].value
    game.answer(1, { value: homageVal })
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(2)
    game.answer(2, { value: homageVal })
    expect(game.state.pendingKeywordChoice).toBeNull()
  })

  it('17. Wave 5 Run #4 regression: post-finalization Goad in declareAttackers (CR 508.1d) & empty table-chair exclusion in players:all / landSearchOffered', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Vengeful Ancestor', id: 'ancestor' },
            { name: 'Captain Marvel, Shooting Star', id: 'marvel' },
            { name: 'Swamp', id: 's1' },
            { name: 'Swamp', id: 's2' },
            { name: 'Swamp', id: 's3' },
            { name: 'Swamp', id: 's4' },
            { name: 'Swamp', id: 's5' },
          ],
          hand: [{ name: 'Gray Merchant of Asphodel', id: 'gary' }],
        },
        {
          id: 2,
          life: 20,
          battlefield: [{ name: 'Command Tower', id: 'opp-tower' }],
        },
        { id: 3, life: 40 },
        { id: 4, life: 40 },
      ],
      turnState: {
        turnNumber: 4,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })

    // Simulate a 2-player server.mjs table: Seats 1 & 2 claimed, Seats 3 & 4 empty unoccupied table chairs!
    game.seat(1).resumeToken = 'claimed-1'
    game.seat(2).resumeToken = 'claimed-2'
    for (const s of [game.seat(3), game.seat(4)]) {
      s.resumeToken = null
      s.mainDeck = []
      s.handCards = []
      s.battlefieldCards = []
      s.graveyardCards = []
      s.exileCards = []
      s.commanderCard = null
    }

    // (a) Empty table chairs 3 & 4 are excluded from `players: 'opponents'` / `players: 'all'` (seed=1313):
    // Gray Merchant of Asphodel (devotion to black = 2) drains ONLY Seat 2 for 2 life (Seat 1 gains 2, NOT 6 from chairs 3 & 4!).
    const castGary = game.castFromHand(1, 'gary')
    expect(castGary.ok, castGary.error).toBe(true)
    game.drain()
    expect(game.seat(2).lifeTotal).toBe(18)
    expect(game.seat(1).lifeTotal).toBe(22)
    expect(game.seat(3).lifeTotal).toBe(40)
    expect(game.seat(4).lifeTotal).toBe(40)

    // (b) CR 508.1d (seed=3533): Vengeful Ancestor attacks while Captain Marvel stays untapped;
    // Vengeful Ancestor's attack trigger goads Captain Marvel AFTER attackersFinalized === true,
    // and passing priority out of declareAttackers cleanly advances to declareBlockers!
    game.advance('beginningOfCombat', 1)
    expect(game.state.step).toBe('declareAttackers')
    game.state.attackers = []
    game.state.blockers = []
    expect(declareAttacker(game.seats, game.state, 1, 'ancestor', 2).ok).toBe(true)
    game.pass(1)
    game.pass(2)
    expect(game.state.attackersFinalized).toBe(true)
    // Choose Captain Marvel as the target of Vengeful Ancestor's attack trigger ("goad target creature")
    if (game.state.pendingKeywordChoice) {
      game.answer(1, { cardIds: ['marvel'], values: ['marvel'], value: 'marvel' })
    }
    game.drain()
    expect(game.find('marvel')?.goadedBySeatIds).toContain(1)
    // Leaving declareAttackers -> declareBlockers must succeed because attackers were already finalized (CR 508.1d)!
    game.pass(1)
    game.pass(2)
    expect(game.state.step).toBe('declareBlockers')
  })

  it('18. Wave 6 persistence round-trip: mid-stack spell + pending Explore inspection preserves mode & targetCardId across save/load', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 25,
          battlefield: [
            { name: 'Grizzly Bears', id: 'exploring-bear' },
            { name: 'Glorious Anthem', id: 'anthem' },
          ],
          hand: [{ name: 'Lightning Bolt', id: 'bolt' }],
          library: [{ name: 'Giant Growth', id: 'top-nonland' }],
        },
        {
          id: 2,
          life: 25,
          battlefield: [{ name: 'Hill Giant', id: 'giant' }],
        },
      ],
      turnState: {
        turnNumber: 3,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })

    expect(game.castFromHand(1, 'bolt', { targetSeatId: 2 }).ok).toBe(true)
    expect(game.state.stack).toHaveLength(1)

    const insp = beginInspection(game.seat(1), 'explore', 1, 'exploring-bear')
    expect(insp.ok).toBe(true)
    game.state.pendingInspectionSeatId = 1
    game.state.prioritySeatId = null

    const savedPayload = JSON.parse(JSON.stringify({
      seats: serializeSeatsForSave(game.seats),
      turnState: game.state,
    }))
    const defaultSeats = Array.from({ length: game.seats.length }, (_, idx) => createDefaultSeat(idx + 1))
    const loadedSeats = hydrateSavedSeats(savedPayload.seats, defaultSeats)
    const loadedTurnState = hydrateSavedTurnState(savedPayload.turnState, loadedSeats)

    expect(loadedSeats[0].pendingInspection).toBe('explore')
    expect(loadedSeats[0].pendingInspectionTargetCardId).toBe('exploring-bear')
    expect(loadedTurnState.stack).toHaveLength(1)
    expect(isValidKeywordValues({ Crew: 4 })).toBe(true)

    const resInsp = resolveInspection(loadedSeats[0], ['graveyard'], [0])
    expect(resInsp.ok).toBe(true)
    expect(loadedSeats[0].battlefieldCards.find((c: any) => c.id === 'exploring-bear')?.plusOneCounters).toBe(1)

    delete loadedTurnState.pendingInspectionSeatId
    loadedTurnState.prioritySeatId = 1
    game.seats.splice(0, game.seats.length, ...loadedSeats)
    for (const k of Object.keys(game.state)) delete (game.state as any)[k]
    Object.assign(game.state, loadedTurnState)
    game.resolve()
    expect(game.seat(2).lifeTotal).toBe(22)
  })

  it("19. Wave 6 Run #1 regressions: Jolrael animated land ['G','U'] color persistence (E1 seed=3771) & Celestial Dawn + Dralnu's Crusade + Encroaching Mycosynth layer cache (C seed=4912)", () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 40,
          battlefield: [
            { name: 'Command Tower', id: 'land-1' },
            { name: 'Jolrael, Voice of Zhalfir', id: 'jolrael' },
            { name: 'Celestial Dawn', id: 'dawn' },
          ],
          hand: [{ name: 'Goblin Skycutter', id: 'skycutter' }],
        },
        {
          id: 2,
          life: 40,
          battlefield: [
            { name: 'Deadly Wanderings', id: 'wanderings' },
            { name: 'Grizzly Bears', id: 'bear' },
          ],
        },
        {
          id: 3,
          life: 40,
          battlefield: [{ name: "Dralnu's Crusade", id: 'crusade' }],
        },
        {
          id: 4,
          life: 40,
          battlefield: [{ name: 'Encroaching Mycosynth', id: 'mycosynth' }],
        },
      ],
      turnState: {
        turnNumber: 5,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })

    // (a) Trigger Jolrael's beginning-of-combat ability targeting Command Tower ("becomes an X/X green and blue Bird creature with flying and haste"):
    game.advance('precombatMain', 1)
    if (game.state.pendingTriggeredTargetChoice) {
      game.chooseTarget(1, { cardId: 'land-1' })
    }
    if (game.state.pendingKeywordChoice) {
      game.answer(1, { value: 'yes', cardIds: ['land-1'], values: ['land-1'] })
    }
    game.drain()
    expect(game.view('land-1').colors).toEqual(['G', 'U'])
    expect(game.view('land-1').keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))

    // Round-trip through table save/load: setColors ['G', 'U'] must survive validContinuousEffect!
    const saved = JSON.parse(JSON.stringify({
      seats: serializeSeatsForSave(game.seats),
      turnState: game.state,
    }))
    const defaultSeats = Array.from({ length: game.seats.length }, (_, idx) => createDefaultSeat(idx + 1))
    const loadedSeats = hydrateSavedSeats(saved.seats, defaultSeats)
    const loadedTurnState = hydrateSavedTurnState(saved.turnState, loadedSeats)
    refreshBattlefieldRuleEffects(loadedSeats, loadedTurnState)
    const restoredLand = loadedSeats[0].battlefieldCards.find((c: any) => c.id === 'land-1')
    const restoredDerived = deriveCardCharacteristics(restoredLand, loadedTurnState.continuousEffects, loadedSeats, loadedTurnState)
    expect(restoredDerived.colors).toEqual(['G', 'U'])
    expect(restoredDerived.keywords).toEqual(expect.arrayContaining(['Flying', 'Haste']))

    // (b) Cast & resolve Goblin Skycutter ({1}{R}, paid with {W}{W} via Celestial Dawn!) under Celestial Dawn + Dralnu's Crusade + Encroaching Mycosynth:
    game.state.step = 'postcombatMain'
    game.state.prioritySeatId = 1
    game.seat(1).manaCounters.white = 2
    expect(game.castFromHand(1, 'skycutter').ok).toBe(true)
    expect(game.resolve().ok).toBe(true)
    const sky = game.view('skycutter')
    expect(sky.typeLine).toContain('Goblin')
    expect(sky.typeLine).toContain('Zombie')
    expect(sky.power).toBe(3)
    expect(sky.toughness).toBe(2)

    // Verify cached repeated derivations under Celestial Dawn (isAbilityRemoval) run in < 100ms!
    const t0 = performance.now()
    withDerivationCache(game.seats, game.state, () => {
      for (let rep = 0; rep < 25; rep += 1) {
        for (const s of game.seats) {
          for (const c of s.battlefieldCards) {
            deriveCardCharacteristics(c, game.state.continuousEffects, game.seats, game.state)
          }
        }
      }
    })
    expect(performance.now() - t0).toBeLessThan(250)
  })

  it('20. Wave 7 regressions: Chaos Dragon CR 508.1d Symbol combat probe when all opponents roll higher + Sword Coast Serpent spellsCastThisTurn persistence round-trip', () => {
    // (a) Chaos Dragon ("This creature attacks each combat if able", plus d20 beginning-of-combat restriction
    // stored under Symbol.for('mtg.p64d.chaosDragonCantAttack')): when the sole opponent in 2P rolled highest,
    // Chaos Dragon cannot attack Seat 2 AND must NOT soft-lock declareAttackers with "must attack this combat if able".
    const dragonGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [{ name: 'Chaos Dragon', id: 'dragon' }],
        },
        {
          id: 2,
          battlefield: [{ name: 'Grizzly Bears', id: 'bear' }],
        },
      ],
      turnState: {
        turnNumber: 3,
        step: 'declareAttackers',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })
    setChaosDragonCantAttackSeats(dragonGame.state, 'dragon', 0, [2])
    const illegalAtk = declareAttacker(dragonGame.seats, dragonGame.state, 1, 'dragon', 2)
    expect(illegalAtk.ok).toBe(false)
    // Advancing out of declareAttackers with 0 attackers must succeed under CR 508.1d ("if able")!
    dragonGame.advance('declareAttackers', 1)
    expect(dragonGame.state.step).not.toBe('declareAttackers')

    // (b) Sword Coast Serpent // Capsizing Wave ("can't be blocked as long as you've cast a noncreature spell this turn")
    // must retain its derived "Can't be blocked" keyword across mid-turn table save/load round-trips!
    const serpentGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Sword Coast Serpent // Capsizing Wave', id: 'serpent' },
            { name: 'Grizzly Bears', id: 'pump-target' },
          ],
          hand: [
            { name: 'Giant Growth', id: 'growth' },
          ],
        },
        {
          id: 2,
          battlefield: [{ name: 'Hill Giant', id: 'blocker' }],
        },
      ],
      turnState: {
        turnNumber: 4,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })
    expect(serpentGame.view('serpent').keywords).not.toContain("Can't be blocked")
    expect(serpentGame.castFromHand(1, 'growth', { targetCardId: 'pump-target' }).ok).toBe(true)
    serpentGame.drain()
    expect(serpentGame.view('serpent').keywords).toContain("Can't be blocked")

    // Round-trip through serializeSeatsForSave + hydrateSavedSeats + hydrateSavedTurnState:
    const savedPayload = JSON.parse(JSON.stringify({
      seats: serializeSeatsForSave(serpentGame.seats),
      turnState: serpentGame.state,
    }))
    const defaultSeats = Array.from({ length: serpentGame.seats.length }, (_, idx) => createDefaultSeat(idx + 1))
    const loadedSeats = hydrateSavedSeats(savedPayload.seats, defaultSeats)
    const loadedTurnState = hydrateSavedTurnState(savedPayload.turnState, loadedSeats)
    refreshBattlefieldRuleEffects(loadedSeats, loadedTurnState)

    const restoredSerpent = loadedSeats[0].battlefieldCards.find((c: any) => c.id === 'serpent')
    const restoredDerived = deriveCardCharacteristics(
      restoredSerpent,
      loadedTurnState.continuousEffects,
      loadedSeats,
      loadedTurnState,
    )
    expect(restoredDerived.keywords).toContain("Can't be blocked")

    // (c) Hellraiser Goblin + Shinen of Life's Roar ("All creatures able to block Shinen of Life's Roar do so", CR 509.1c):
    // If a defending creature blocks Hellraiser Goblin instead of Shinen of Life's Roar, passPriority rejects finalizing
    // blockers with blockerCorrectionRequired; once reassigned to Shinen of Life's Roar, blockers finalize cleanly and fast.
    const lureGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Hellraiser Goblin', id: 'hellraiser' },
            { name: "Shinen of Life's Roar", id: 'shinen' },
          ],
        },
        {
          id: 2,
          battlefield: [
            { name: 'Grizzly Bears', id: 'bear-1' },
            { name: 'Hill Giant', id: 'giant-2' },
          ],
        },
      ],
      turnState: {
        turnNumber: 5,
        step: 'declareAttackers',
        activeSeatId: 1,
        prioritySeatId: 1,
        attackers: [],
        blockers: [],
      },
    })
    expect(declareAttacker(lureGame.seats, lureGame.state, 1, 'hellraiser', 2).ok).toBe(true)
    expect(declareAttacker(lureGame.seats, lureGame.state, 1, 'shinen', 2).ok).toBe(true)
    lureGame.advance('declareAttackers', 1)
    expect(lureGame.state.step).toBe('declareBlockers')

    // Assigning bear-1 to Hellraiser Goblin while leaving Shinen unblocked violates CR 509.1c:
    expect(declareBlocker(lureGame.seats, lureGame.state, 2, 'bear-1', 'hellraiser').ok).toBe(true)
    lureGame.pass(1)
    const pass2Invalid = lureGame.pass(2)
    expect(pass2Invalid.blockerCorrectionRequired).toBe(true)
    expect(pass2Invalid.warning).toMatch(/Shinen of Life's Roar/)
    expect(lureGame.state.step).toBe('declareBlockers')
    expect(lureGame.state.blockerCorrectionRequired).toBe(true)

    // Reassigning both eligible Seat 2 creatures to Shinen of Life's Roar satisfies CR 509.1c and advances to combatDamage:
    lureGame.state.blockers = []
    lureGame.state.blockerCorrectionRequired = false
    expect(declareBlocker(lureGame.seats, lureGame.state, 2, 'bear-1', 'shinen').ok).toBe(true)
    expect(declareBlocker(lureGame.seats, lureGame.state, 2, 'giant-2', 'shinen').ok).toBe(true)
    lureGame.advance('declareBlockers', 2)
    expect(lureGame.state.step).toBe('combatDamage')
  })

  it('21. Wave 8 persistence: monarchSeatId designation and phasedOutPermanentGroups (with indirect Equipment attachment) survive table save/load and phase back in on untap', () => {
    const game = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Grizzly Bears', id: 'phased-bear', plusOneCounters: 2 },
            { name: 'Bonesplitter', id: 'phased-axe', attachedTo: 'phased-bear' },
          ],
        },
        {
          id: 2,
          battlefield: [{ name: 'Hill Giant', id: 'giant-2' }],
        },
      ],
      turnState: {
        turnNumber: 3,
        step: 'precombatMain',
        activeSeatId: 2,
        prioritySeatId: 2,
      },
    })
    expect(game.view('phased-bear').power).toBe(6) // 2 base + 2 counters + 2 Bonesplitter
    const phaseEvts = phaseOutPermanent(game.seats, 'phased-bear')
    expect(phaseEvts).toHaveLength(2)
    expect(game.find('phased-bear')).toBeUndefined()
    expect(game.find('phased-axe')).toBeUndefined()

    game.state.monarchSeatId = 2
    game.state.initiativeSeatId = 1

    const savedPayload = JSON.parse(JSON.stringify({
      seats: serializeSeatsForSave(game.seats),
      turnState: game.state,
    }))
    const defaultSeats = Array.from({ length: game.seats.length }, (_, idx) => createDefaultSeat(idx + 1))
    const loadedSeats = hydrateSavedSeats(savedPayload.seats, defaultSeats)
    const loadedTurnState = hydrateSavedTurnState(savedPayload.turnState, loadedSeats)

    expect(loadedTurnState.monarchSeatId).toBe(2)
    expect(loadedTurnState.initiativeSeatId).toBe(1)
    expect(loadedSeats[0].phasedOutPermanentGroups).toHaveLength(1)
    expect(loadedSeats[0].phasedOutPermanentGroups[0].cards).toHaveLength(2)

    // Restore and advance out of Seat 2's cleanup into Seat 1's turn (CR 502.1 untap phase-in) -> phased-bear + phased-axe return attached at 6/4!
    game.seats.splice(0, game.seats.length, ...loadedSeats)
    for (const k of Object.keys(game.state)) delete game.state[k]
    Object.assign(game.state, loadedTurnState)
    game.advance('cleanup', 2)
    if (game.state.step === 'untap') game.advance('untap', 1)
    expect(game.seat(1).phasedOutPermanentGroups).toHaveLength(0)
    expect(game.find('phased-bear')).toBeDefined()
    expect(game.find('phased-axe')?.attachedToCardId).toBe('phased-bear')
    expect(game.view('phased-bear').power).toBe(6)
  })

  it('22. Wave 8 Colab Run #1 regressions: turnHistory & CR 302.6 control-continuity persistence (Bontu the Glorified E1:seed-8757) and Plague of Vermin 4P multi-round bidding convergence (seed=8824)', () => {
    // (a) Bontu the Glorified ("can't attack or block unless a creature died under your control this turn")
    // evaluates `{ thisTurn: { event: 'putIntoGraveyardFromBattlefield', players: 'you', where: { types: ['Creature'] } } }`
    // from `turnState.turnHistory`, which must survive mid-turn table save/load (`hydrateSavedTurnState`).
    const bontuGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Bontu the Glorified', id: 'bontu' },
            { name: 'Grizzly Bears', id: 'fodder-bear' },
            { name: 'Swamp', id: 'sw1' },
            { name: 'Swamp', id: 'sw2' },
            { name: 'Swamp', id: 'sw3' },
          ],
          hand: [{ name: 'Murder', id: 'murder-1' }],
        },
        {
          id: 2,
          battlefield: [{ name: 'Swamp', id: 'sw-opp' }],
        },
      ],
      turnState: {
        turnNumber: 3,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
        attackers: [],
        blockers: [],
      },
    })

    // Before a creature dies under Seat 1's control this turn, Bontu has "Can't block":
    expect(bontuGame.view('bontu').keywords).toContain("Can't block")

    // Destroy Seat 1's own Grizzly Bears with Murder -> records putIntoGraveyardFromBattlefield in turnHistory:
    expect(bontuGame.castFromHand(1, 'murder-1', { targetCardId: 'fodder-bear' }).ok).toBe(true)
    bontuGame.resolve()
    bontuGame.sba()
    expect(bontuGame.view('bontu').keywords).not.toContain("Can't block")

    // Also record a freshly entered creature in `cardsEnteredOrChangedControlThisTurn` to verify CR 302.6 survives save/load:
    bontuGame.state.controlContinuityTurnNumber = 3
    bontuGame.state.cardsEnteredOrChangedControlThisTurn = ['fresh-summoned-id']

    const savedPayload = JSON.parse(JSON.stringify({
      seats: serializeSeatsForSave(bontuGame.seats),
      turnState: bontuGame.state,
    }))
    const loadedSeats = hydrateSavedSeats(savedPayload.seats, [createDefaultSeat(1), createDefaultSeat(2)])
    const loadedTurnState = hydrateSavedTurnState(savedPayload.turnState, loadedSeats)
    refreshBattlefieldRuleEffects(loadedSeats, loadedTurnState)

    expect(loadedTurnState.turnHistory?.turnNumber).toBe(3)
    expect(loadedTurnState.cardsEnteredOrChangedControlThisTurn).toEqual(['fresh-summoned-id'])
    const loadedBontu = loadedSeats[0].battlefieldCards.find((c: any) => c.id === 'bontu')
    const loadedChars = deriveCardCharacteristics(loadedBontu, loadedTurnState.continuousEffects ?? [], loadedSeats, loadedTurnState)
    expect(loadedChars.keywords).not.toContain("Can't block")

    // And Bontu can declare as an attacker in combat on the hydrated turnState:
    loadedTurnState.step = 'declareAttackers'
    loadedTurnState.attackers = []
    loadedTurnState.blockers = []
    expect(declareAttacker(loadedSeats, loadedTurnState, 1, 'bontu', 2).ok).toBe(true)

    // (b) Plague of Vermin 4P multi-round life-bidding loop (seed=8824):
    const povGame = createBoardstate(cards, {
      seats: [
        { id: 1, life: 40, hand: [{ name: 'Plague of Vermin', id: 'pov' }] },
        { id: 2, life: 40 },
        { id: 3, life: 40 },
        { id: 4, life: 40 },
      ],
      turnState: {
        turnNumber: 5,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })
    expect(povGame.castFromHand(1, 'pov').ok).toBe(true)
    povGame.resolve()

    // Round 1: Seat 1 pays 3, Seat 2 pays 2, Seat 3 pays 0, Seat 4 pays 1
    // Round 2: Seat 1 pays 1, Seat 2 pays 0, Seat 3 pays 2, Seat 4 pays 0
    // Round 3: All 4 seats pay 0 -> loop terminates and creates 4, 2, 2, 1 Rat tokens!
    const bids = [3, 2, 0, 1, 1, 0, 2, 0, 0, 0, 0, 0]
    for (const bid of bids) {
      const ch = povGame.state.pendingKeywordChoice
      expect(ch).toBeTruthy()
      const ans = resolvePendingKeywordChoice(
        povGame.seats,
        povGame.state,
        ch.chooserSeatId,
        { value: bid, number: bid },
        getBattlefieldTriggeredAbilities,
      )
      expect(ans.ok).toBe(true)
    }
    expect(povGame.state.pendingKeywordChoice).toBeNull()
    expect(povGame.seat(1).lifeTotal).toBe(36)
    expect(povGame.seat(2).lifeTotal).toBe(38)
    expect(povGame.seat(3).lifeTotal).toBe(38)
    expect(povGame.seat(4).lifeTotal).toBe(39)
    expect(povGame.seat(1).battlefieldCards.filter((c: any) => c.name === 'Rat')).toHaveLength(4)
    expect(povGame.seat(2).battlefieldCards.filter((c: any) => c.name === 'Rat')).toHaveLength(2)
    expect(povGame.seat(3).battlefieldCards.filter((c: any) => c.name === 'Rat')).toHaveLength(2)
    expect(povGame.seat(4).battlefieldCards.filter((c: any) => c.name === 'Rat')).toHaveLength(1)
  })

  it('23. Wave 8 Colab Run #2 regressions: Unidentified Hovership empty-exile LTB (C:seed-10263) and Planechase New New York / Synthesizer Labship nonland combat animation & Layer-4/6 Crew (D3:seed-8777)', () => {
    // (a) Unidentified Hovership leaving the battlefield when no card was exiled with it must resolve cleanly as a no-op (CR 607.2a),
    // and when a creature WAS exiled with it, that card's owner manifests dread.
    const hoverGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [{ name: 'Unidentified Hovership', id: 'hover-empty' }],
          hand: [
            { name: 'Naturalize', id: 'nat-1' },
            { name: 'Unidentified Hovership', id: 'hover-2' },
            { name: 'Naturalize', id: 'nat-2' },
          ],
        },
        {
          id: 2,
          battlefield: [{ name: 'Grizzly Bears', id: 'opp-bear' }],
        },
      ],
      turnState: {
        turnNumber: 3,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
      },
    })
    expect(hoverGame.castFromHand(1, 'nat-1', { targetCardId: 'hover-empty' }).ok).toBe(true)
    hoverGame.resolve() // destroys hover-empty -> queues LTB trigger
    hoverGame.sba()
    expect(hoverGame.state.stack.length).toBe(1)
    hoverGame.resolve() // LTB trigger with no linkedExile resolves cleanly without error!
    expect(hoverGame.state.stack.length).toBe(0)

    // Now cast hover-2, exile opp-bear on ETB, then destroy hover-2 -> Seat 2 manifests dread!
    const seat2DeckBefore = hoverGame.seat(2).mainDeck.length
    expect(hoverGame.castFromHand(1, 'hover-2').ok).toBe(true)
    hoverGame.resolve() // hover-2 enters -> ETB optional target prompt
    if (hoverGame.state.pendingKeywordChoice) {
      const ch = hoverGame.state.pendingKeywordChoice
      expect(
        resolvePendingKeywordChoice(
          hoverGame.seats,
          hoverGame.state,
          ch.chooserSeatId,
          { value: 'opp-bear', values: ['opp-bear'], cardIds: ['opp-bear'] },
          getBattlefieldTriggeredAbilities,
        ).ok,
      ).toBe(true)
    }
    while (hoverGame.state.stack.length > 0) hoverGame.resolve()
    expect(hoverGame.seat(2).exileCards.some((c: any) => c.id === 'opp-bear')).toBe(true)

    expect(hoverGame.castFromHand(1, 'nat-2', { targetCardId: 'hover-2' }).ok).toBe(true)
    hoverGame.resolve() // destroys hover-2 -> queues LTB trigger
    hoverGame.resolve() // opens Seat 2 manifest dread choice across top 2 cards
    const dreadChoice = hoverGame.state.pendingKeywordChoice
    expect(dreadChoice?.chooserSeatId).toBe(2)
    const pickedId = dreadChoice.decision.options[0].value ?? dreadChoice.decision.options[0].id
    expect(
      resolvePendingKeywordChoice(
        hoverGame.seats,
        hoverGame.state,
        2,
        { values: [pickedId], cardIds: [pickedId] },
        getBattlefieldTriggeredAbilities,
      ).ok,
    ).toBe(true)
    expect(hoverGame.seat(2).mainDeck.length).toBe(seat2DeckBefore - 2)
    expect(hoverGame.seat(2).graveyardCards.length).toBe(1)
    expect(hoverGame.seat(2).battlefieldCards.some((c: any) => c.isManifestedFaceDown || c.faceDown)).toBe(true)

    // (b) Planechase New New York + Synthesizer Labship (2+ charge counters) at beginningOfCombat (D3:seed-8777):
    const nnyGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          battlefield: [
            { name: 'Bonesplitter', id: 'axe-nny' },
            { name: 'Grizzly Bears', id: 'pilot-bear' },
            { name: 'Synthesizer Labship', id: 'labship', counters: { charge: 2 } },
          ],
        },
        { id: 2 },
      ],
      turnState: {
        turnNumber: 4,
        step: 'precombatMain',
        activeSeatId: 1,
        prioritySeatId: 1,
        planechaseEnabled: true,
        planarControllerSeatId: 1,
        activePlanes: [
          {
            id: 'plane-nny',
            name: 'New New York',
            type_line: 'Plane — Earth',
            oracle_text:
              'At the beginning of combat on your turn, until end of turn, noncreature artifacts you control become 3/3 Vehicles in addition to their other types and gain flying, haste, and crew 1.\nWhenever chaos ensues, create a Treasure token and a 2/2 white Alien creature token.',
          },
        ],
      },
    })
    // Advance precombatMain -> beginningOfCombat: queues New New York + Synthesizer Labship triggers
    nnyGame.advance('precombatMain', 1)
    expect(nnyGame.state.step).toBe('beginningOfCombat')
    while (nnyGame.state.pendingKeywordChoice || nnyGame.state.stack.length > 0) {
      if (nnyGame.state.pendingKeywordChoice) {
        const ch = nnyGame.state.pendingKeywordChoice
        expect(
          resolvePendingKeywordChoice(
            nnyGame.seats,
            nnyGame.state,
            ch.chooserSeatId,
            { value: 'axe-nny', values: ['axe-nny'], cardIds: ['axe-nny'] },
            getBattlefieldTriggeredAbilities,
          ).ok,
        ).toBe(true)
        continue
      }
      const p1 = nnyGame.pass(1)
      expect(p1.ok).not.toBe(false)
      if (nnyGame.state.stack.length > 0 && !nnyGame.state.pendingKeywordChoice) {
        const p2 = nnyGame.pass(2)
        expect(p2.ok).not.toBe(false)
      }
    }
    // Labship itself (not targeted by Labship) became a 3/3 Artifact — Spacecraft Vehicle with Flying, Haste & Crew 1 via New New York,
    // and can now activate Crew 1 using pilot-bear!
    const labCharsBeforeCrew = nnyGame.view('labship')
    expect(labCharsBeforeCrew.typeLine).toContain('Vehicle')
    expect(labCharsBeforeCrew.power).toBe(3)
    expect(labCharsBeforeCrew.toughness).toBe(3)
    const crewRes = activateKeywordAbility(
      nnyGame.seats,
      nnyGame.state,
      1,
      'labship',
      'crew',
      undefined,
      getBattlefieldTriggeredAbilities,
      ['pilot-bear'],
    )
    expect(crewRes.ok).toBe(true)
    nnyGame.resolve()
    expect(nnyGame.view('labship').typeLine).toContain('Creature')
  })

  it('24. Wave 9 CR regressions: Dowsing Dagger // Lost Vale detaches via CR 704.5p upon transforming into a Land, and finishSubgame clears subgame isEliminated before applying Shahrazad life halving (CR 730.5)', () => {
    // (a) CR 704.5p / 301.5c: Transforming Equipment whose back face is a Land (Lost Vale) becomes unattached on SBA.
    const daggerGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 20,
          battlefield: [
            { name: 'Grizzly Bears', id: 'carrier', enteredTurnNumber: 0 },
            { name: 'Dowsing Dagger // Lost Vale', id: 'dagger', attachedTo: 'carrier' },
          ],
        },
        { id: 2, life: 20 },
      ],
      turnState: {
        turnNumber: 3,
        step: 'declareAttackers',
        activeSeatId: 1,
        prioritySeatId: 1,
        attackers: [],
        blockers: [],
      },
    })
    expect(declareAttacker(daggerGame.seats, daggerGame.state, 1, 'carrier', 2).ok).toBe(true)
    daggerGame.advance('declareAttackers', 1)
    daggerGame.advance('declareBlockers', 1)
    expect(resolveCombatDamage(daggerGame.seats, daggerGame.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    while (daggerGame.state.stack.length > 0 || daggerGame.state.pendingKeywordChoice) {
      if (daggerGame.state.pendingKeywordChoice) {
        expect(
          resolvePendingKeywordChoice(
            daggerGame.seats,
            daggerGame.state,
            daggerGame.state.pendingKeywordChoice.chooserSeatId,
            { value: 'yes' },
            getBattlefieldTriggeredAbilities,
          ).ok,
        ).toBe(true)
      } else {
        daggerGame.resolve()
      }
      daggerGame.sba()
    }
    const lostVale = daggerGame.find('dagger')
    expect(lostVale).toBeDefined()
    expect(daggerGame.view('dagger').typeLine).toMatch(/\bLand\b/)
    expect(lostVale?.attachedToCardId).toBeUndefined()
    expect(daggerGame.view('carrier').power).toBe(2)

    // (b) CR 730.5: When a parent seat was constructed without an explicit own `isEliminated: false` property,
    // losing a Shahrazad subgame must NOT leak `isEliminated: true` onto the restored parent seat and must halve life rounded up.
    const subGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          life: 25,
          battlefield: [{ name: 'Grizzly Bears', id: 'parent-bear' }],
          library: Array.from({ length: 16 }, () => 'Island'),
        },
        {
          id: 2,
          life: 31,
          library: Array.from({ length: 16 }, () => 'Island'),
        },
      ],
    })
    delete (subGame.seat(1) as any).isEliminated
    delete (subGame.seat(2) as any).isEliminated
    expect(beginSubgame(subGame.seats, subGame.state, { variant: 'shahrazad', sourceName: 'Shahrazad' }, []).ok).toBe(true)
    subGame.seat(2).lifeTotal = 0
    subGame.sba()
    expect(subGame.state.subgameStack).toHaveLength(0)
    expect(Boolean(subGame.seat(2).isEliminated)).toBe(false)
    expect(subGame.seat(1).lifeTotal).toBe(25)
    expect(subGame.seat(2).lifeTotal).toBe(15)
  })

  it('25. Wave 10 CR 719.4 regression: Prototyped spells & permanents restore normal characteristics on battlefield flicker (Cloudshift) and stack exit (Counterspell)', () => {
    const protoGame = createBoardstate(cards, {
      seats: [
        {
          id: 1,
          hand: [
            { name: 'Autonomous Assembler', id: 'proto-bf' },
            { name: 'Autonomous Assembler', id: 'proto-stk' },
            { name: 'Cloudshift', id: 'blink-proto' },
          ],
        },
        {
          id: 2,
          hand: [{ name: 'Counterspell', id: 'counter-proto' }],
        },
      ],
    })

    // (a) Cast prototyped Autonomous Assembler ({1}{W} -> 2/2 white, MV 2), then Cloudshift -> returns 4/5 colorless, MV 5!
    const bfCard = protoGame.seat(1).handCards.find((c: any) => c.id === 'proto-bf')
    expect(
      castSpell(
        protoGame.seats,
        protoGame.state,
        1,
        'proto-bf',
        getCardSpellDefinition(bfCard),
        {},
        getBattlefieldTriggeredAbilities,
        { prototype: true },
      ).ok,
    ).toBe(true)
    protoGame.resolve()
    expect(protoGame.view('proto-bf').power).toBe(2)
    expect(protoGame.view('proto-bf').toughness).toBe(2)
    expect(protoGame.view('proto-bf').colors).toEqual(['W'])
    expect(protoGame.find('proto-bf')?.cmc).toBe(2)

    expect(protoGame.castFromHand(1, 'blink-proto', { targetCardId: 'proto-bf' }).ok).toBe(true)
    protoGame.resolve()
    expect(protoGame.view('proto-bf').power).toBe(4)
    expect(protoGame.view('proto-bf').toughness).toBe(5)
    expect(protoGame.view('proto-bf').colors).toEqual([])
    expect(protoGame.find('proto-bf')?.cmc).toBe(5)

    // (b) Cast prototyped Autonomous Assembler, opponent counters with Counterspell -> graveyard card has normal 4/5 colorless MV 5!
    const stkCard = protoGame.seat(1).handCards.find((c: any) => c.id === 'proto-stk')
    expect(
      castSpell(
        protoGame.seats,
        protoGame.state,
        1,
        'proto-stk',
        getCardSpellDefinition(stkCard),
        {},
        getBattlefieldTriggeredAbilities,
        { prototype: true },
      ).ok,
    ).toBe(true)
    const protoStackId = protoGame.state.stack.at(-1).id
    expect(protoGame.castFromHand(2, 'counter-proto', { stackObjectId: protoStackId }).ok).toBe(true)
    protoGame.resolve()
    const gyProto = protoGame.seat(1).graveyardCards.find((c: any) => c.id === 'proto-stk')
    expect(gyProto).toBeDefined()
    expect(gyProto?.power).toBe('4')
    expect(gyProto?.toughness).toBe('5')
    expect(gyProto?.colors ?? []).toEqual([])
    expect(gyProto?.cmc).toBe(5)
    expect(gyProto?.prototypePaid).toBeUndefined()
  })
})
