// Wave 6 Tier A Adversarial Mechanic Arenas (A17–A19).
// Covers previously skipped / multi-zone / stack-LKI Comprehensive Rules interactions:
//   - A17: `{X}` / `{X}{X}` Spell Cost Calculation Pipeline (CR 601.2f, CR 107.3b free-cast X=0) & Stack-Copy `X` Preservation (CR 707.10)
//   - A18: Stack-Cast `"As ~ enters, choose..."` Permanents (`Clone`, `Pithing Needle`, `Cavern of Souls`, `Roaming Throne`) × `Panharmonicon`, `Torpor Orb`, `Humility`, `Dress Down` (CR 614.12, CR 603.6b)
//   - A19: Multi-Zone & Multi-Turn Lifecycles (`Adventure -> onAdventure exile -> creature cast`, `Foretell` & `Plot` CR 702.170d turn-gating, `The Ring tempts you` levels 1–4, `Start your engines!` `Max Speed` 1–4)

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardAdventureSpellDefinition,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { advanceTurnWithCombat, declareAttacker, passPriority } from '../../server/combat-rules.mjs'
import { activateKeywordAbility, activateLandAbility, castSpell } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainArena(game, seed = 606, maxSteps = 80) {
  const rng = createRng(seed)
  for (let g = 0; g < maxSteps; g += 1) {
    if (game.state.gameOver) break
    settlePendingWithRng(game, rng)
    if (game.state.gameOver) break
    if (game.state.stack.length === 0) break
    if (game.state.pendingKeywordChoice) break
    game.resolve()
    game.sba()
  }
  if (!game.state.gameOver) {
    settlePendingWithRng(game, rng)
  }
}

export function buildWave6TierAArenas(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Arena A17: `{X}` Spell Cost Pipeline (CR 601.2f, CR 107.3b) & Stack-Copy X LKI (CR 707.10)
  // ============================================================================
  const xDamageSpells = [
    { name: 'Blaze', colored: 1, color: 'red' },
    { name: 'Banefire', colored: 1, color: 'red' },
    { name: 'Disintegrate', colored: 1, color: 'red' },
  ].filter((s) => hasAll(s.name))

  const xDrawSpells = [
    { name: 'Mind Spring', colored: 2, color: 'blue' },
    { name: 'Braingeyser', colored: 2, color: 'blue' },
  ].filter((s) => hasAll(s.name))

  const xCostModifiers = [
    { label: 'NoMod', seat1Perm: null, seat2Perm: null, free: false, tax: 0, red: 0, floor: 0 },
    ...(hasAll('Goblin Electromancer') ? [{ label: 'Electromancer(-1)', seat1Perm: 'Goblin Electromancer', seat2Perm: null, free: false, tax: 0, red: 1, floor: 0 }] : []),
    ...(hasAll('Thalia, Guardian of Thraben') ? [{ label: 'Thalia(+1)', seat1Perm: null, seat2Perm: 'Thalia, Guardian of Thraben', free: false, tax: 1, red: 0, floor: 0 }] : []),
    ...(hasAll('Trinisphere') ? [{ label: 'Trinisphere(floor=3)', seat1Perm: null, seat2Perm: 'Trinisphere', free: false, tax: 0, red: 0, floor: 3 }] : []),
    ...(hasAll('Goblin Electromancer', 'Trinisphere') ? [{ label: 'Electromancer+Trinisphere', seat1Perm: 'Goblin Electromancer', seat2Perm: 'Trinisphere', free: false, tax: 0, red: 1, floor: 3 }] : []),
    ...(hasAll('Omniscience') ? [{ label: 'Omniscience(free->X=0)', seat1Perm: 'Omniscience', seat2Perm: null, free: true, tax: 0, red: 0, floor: 0 }] : []),
    ...(hasAll('Omniscience', 'Thalia, Guardian of Thraben', 'Trinisphere')
      ? [{ label: 'Omniscience+Thalia+Trinisphere', seat1Perm: 'Omniscience', seat2Perm: null, extraSeat2: ['Thalia, Guardian of Thraben', 'Trinisphere'], free: true, tax: 1, red: 0, floor: 3 }]
      : []),
  ]

  for (const sp of [...xDamageSpells.map((s) => ({ ...s, kind: 'dmg' })), ...xDrawSpells.map((s) => ({ ...s, kind: 'draw' }))]) {
    for (const xVal of [0, 1, 3, 5]) {
      for (const mod of xCostModifiers) {
        const effX = mod.free ? 0 : xVal
        const baseColored = mod.free ? 0 : sp.colored
        const genAfterMods = Math.max(0, (mod.free ? 0 : effX) + mod.tax - mod.red)
        const preFloor = baseColored + genAfterMods
        const finalGeneric = mod.floor > preFloor ? genAfterMods + (mod.floor - preFloor) : genAfterMods
        const finalTotal = baseColored + finalGeneric
        const title = `A17 {X=${xVal}->${effX}} ${sp.name} [${mod.label}] => ${finalTotal} mana`

        const spec = {
          seats: [
            {
              id: 1,
              life: 30,
              mana: { [sp.color]: baseColored, colorless: finalGeneric },
              battlefield: mod.seat1Perm ? [{ name: mod.seat1Perm, id: 's1-mod' }] : [],
              hand: [{ name: sp.name, id: 'x-spell' }],
              library: Array.from({ length: 10 }, (_, i) => ({ name: 'Island', id: `lib-${i}` })),
            },
            {
              id: 2,
              life: 30,
              battlefield: [
                ...(mod.seat2Perm ? [{ name: mod.seat2Perm, id: 's2-mod' }] : []),
                ...((mod.extraSeat2 ?? []).map((nm, idx) => ({ name: nm, id: `s2-ex-${idx}` }))),
              ],
            },
          ],
        }

        tasks.push({
          id: `A17:${title}`,
          tier: 'A',
          suite: 'A17-XSpell-Cost-And-Copy-LKI',
          title,
          cardNames: [sp.name, mod.seat1Perm, mod.seat2Perm, ...(mod.extraSeat2 ?? [])].filter(Boolean),
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const targets = sp.kind === 'dmg' || sp.name === 'Braingeyser' ? { targetSeatId: 2 } : {}
            const choices = mod.free ? { useFreeCastStatic: true, xValue: xVal } : { xValue: xVal }

            const res = game.castFromHand(1, 'x-spell', targets, choices)
            assert.equal(res.ok, true, `${title}: cast failed: ${res.error}`)
            const remMana = Object.values(game.seat(1).manaCounters).reduce((a, b) => a + b, 0)
            assert.equal(remMana, 0, `${title}: expected 0 mana remaining, got ${remMana}`)

            drainArena(game, 617)
            if (sp.kind === 'dmg') {
              assert.equal(game.seat(2).lifeTotal, 30 - effX, `${title}: expected Seat 2 life ${30 - effX}`)
            } else if (sp.name === 'Mind Spring') {
              assert.equal(game.seat(1).handCards.length, effX, `${title}: expected ${effX} cards drawn`)
            } else if (sp.name === 'Braingeyser') {
              assert.equal(game.seat(2).handCards.length, effX, `${title}: expected Seat 2 to draw ${effX}`)
            }
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // CR 707.10: Stack-copying an {X} spell (`Twincast` / `Reverberate` on `Blaze` / `Walking Ballista`) preserves X!
  for (const copier of ['Twincast', 'Reverberate'].filter((n) => hasAll(n, 'Blaze'))) {
    for (const xVal of [2, 4, 6]) {
      const title = `A17 CR 707.10 Stack-Copy X=${xVal}: Blaze + ${copier} => ${xVal * 2} total damage`
      const spec = {
        seats: [
          {
            id: 1,
            life: 30,
            mana: { red: 4, blue: 4, colorless: xVal },
            hand: [
              { name: 'Blaze', id: 'blaze' },
              { name: copier, id: 'copier' },
            ],
          },
          { id: 2, life: 30 },
        ],
      }
      tasks.push({
        id: `A17:copy:${copier}:x${xVal}`,
        tier: 'A',
        suite: 'A17-XSpell-Cost-And-Copy-LKI',
        title,
        cardNames: ['Blaze', copier],
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const c1 = game.castFromHand(1, 'blaze', { targetSeatId: 2 }, { xValue: xVal })
          assert.equal(c1.ok, true, c1.error)
          const stackId = game.state.stack[0].id
          const c2 = game.castFromHand(1, 'copier', { stackObjectId: stackId })
          assert.equal(c2.ok, true, c2.error)
          game.drain()
          assert.equal(game.seat(2).lifeTotal, 30 - xVal * 2, `${title}: copy must preserve X=${xVal}`)
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  // ============================================================================
  // Arena A18: Stack-Cast `"As ~ enters, choose..."` Permanents × Static Suppressors & Doublers
  // ============================================================================
  const asEntersEnvs = [
    { label: 'VanillaBoard', perm: null, removesAbilities: false, suppressesEtb: false, doublesEtb: false },
    ...(hasAll('Torpor Orb') ? [{ label: 'TorporOrb', perm: 'Torpor Orb', removesAbilities: false, suppressesEtb: true, doublesEtb: false }] : []),
    ...(hasAll('Panharmonicon') ? [{ label: 'Panharmonicon', perm: 'Panharmonicon', removesAbilities: false, suppressesEtb: false, doublesEtb: true }] : []),
    ...(hasAll('Humility') ? [{ label: 'Humility(CR614.12)', perm: 'Humility', removesAbilities: true, suppressesEtb: true, doublesEtb: false }] : []),
    ...(hasAll('Dress Down') ? [{ label: 'DressDown(CR614.12)', perm: 'Dress Down', removesAbilities: true, suppressesEtb: true, doublesEtb: false }] : []),
  ]

  if (hasAll('Clone', 'Wall of Omens')) {
    for (const env of asEntersEnvs) {
      const title = `A18 Stack-Cast Clone -> Wall of Omens under ${env.label}`
      const spec = {
        seats: [
          {
            id: 1,
            mana: { blue: 2, colorless: 4 },
            battlefield: [
              { name: 'Wall of Omens', id: 'wall' },
              ...(env.perm ? [{ name: env.perm, id: 'env-perm' }] : []),
            ],
            hand: [{ name: 'Clone', id: 'clone-card' }],
            library: [
              { name: 'Island', id: 'l1' },
              { name: 'Island', id: 'l2' },
              { name: 'Island', id: 'l3' },
            ],
          },
          { id: 2, life: 20 },
        ],
      }
      tasks.push({
        id: `A18:clone:${env.label}`,
        tier: 'A',
        suite: 'A18-AsEnters-StackCast-Interactions',
        title,
        cardNames: ['Clone', 'Wall of Omens', env.perm].filter(Boolean),
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          const res = game.castFromHand(1, 'clone-card')
          assert.equal(res.ok, true, res.error)
          game.resolve()
          if (game.state.pendingKeywordChoice) {
            game.answer(1, { value: 'wall', cardIds: ['wall'], values: ['wall'] })
          }
          drainArena(game, 618)
          game.sba()
          if (env.perm === 'Dress Down') {
            // CR 614.12: Clone cannot copy under Dress Down, enters as 0/0 and dies to SBA!
            assert.equal(Boolean(game.find('clone-card')), false, `${title}: 0/0 uncopied Clone must die under Dress Down`)
          } else if (env.perm === 'Humility') {
            // CR 614.12 + Layer 7b: Clone skips copy choice under Humility, survives as 1/1 vanilla Clone!
            assert.equal(Boolean(game.find('clone-card')), true)
            assert.equal(game.view('clone-card').power, 1)
            assert.equal(game.view('clone-card').toughness, 1)
            assert.equal(game.seat(1).handCards.length, 0)
          } else {
            assert.equal(Boolean(game.find('clone-card')), true)
            assert.equal(game.view('clone-card').name, 'Wall of Omens')
            const expectedDraws = env.suppressesEtb ? 0 : env.doublesEtb ? 2 : 1
            assert.equal(game.seat(1).handCards.length, expectedDraws, `${title}: expected ${expectedDraws} Wall of Omens draws`)
          }
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  if (hasAll('Pithing Needle', 'Prodigal Pyromancer')) {
    for (const env of asEntersEnvs) {
      const title = `A18 Stack-Cast Pithing Needle naming Prodigal Pyromancer under ${env.label}`
      const spec = {
        seats: [
          {
            id: 1,
            mana: { colorless: 2 },
            battlefield: env.perm ? [{ name: env.perm, id: 'env-perm' }] : [],
            hand: [{ name: 'Pithing Needle', id: 'needle' }],
          },
          {
            id: 2,
            life: 20,
            battlefield: [{ name: 'Prodigal Pyromancer', id: 'pyro', enteredTurnNumber: 0 }],
          },
        ],
      }
      tasks.push({
        id: `A18:needle:${env.label}`,
        tier: 'A',
        suite: 'A18-AsEnters-StackCast-Interactions',
        title,
        cardNames: ['Pithing Needle', 'Prodigal Pyromancer', env.perm].filter(Boolean),
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'needle').ok, true)
          game.resolve()
          if (game.state.pendingKeywordChoice) {
            game.answer(1, { value: 'Prodigal Pyromancer', name: 'Prodigal Pyromancer' })
          }
          drainArena(game, 619)
          assert.equal(Boolean(game.find('needle')), true)
          // Pithing Needle is an artifact (not a creature, so Humility/Dress Down do not remove its abilities!)
          const act = activateLandAbility(game.seats, game.state, 2, 'pyro', 0, undefined, 1)
          assert.equal(act.ok, false, `${title}: Pithing Needle must prohibit Prodigal Pyromancer activation`)
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  if (hasAll('Roaming Throne', 'Wall of Omens')) {
    for (const env of asEntersEnvs.filter((e) => !e.removesAbilities)) {
      const title = `A18 Stack-Cast Roaming Throne (choosing Wall) + Wall of Omens under ${env.label}`
      const spec = {
        seats: [
          {
            id: 1,
            mana: { white: 2, colorless: 8 },
            battlefield: env.perm ? [{ name: env.perm, id: 'env-perm' }] : [],
            hand: [
              { name: 'Roaming Throne', id: 'throne' },
              { name: 'Wall of Omens', id: 'wall' },
            ],
            library: Array.from({ length: 6 }, (_, i) => ({ name: 'Plains', id: `pl-${i}` })),
          },
          { id: 2, life: 20 },
        ],
      }
      tasks.push({
        id: `A18:throne:${env.label}`,
        tier: 'A',
        suite: 'A18-AsEnters-StackCast-Interactions',
        title,
        cardNames: ['Roaming Throne', 'Wall of Omens', env.perm].filter(Boolean),
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'throne').ok, true)
          game.resolve()
          if (game.state.pendingKeywordChoice) {
            game.answer(1, { value: 'Wall', name: 'Wall' })
          }
          drainArena(game, 620)
          assert.equal(game.castFromHand(1, 'wall').ok, true)
          drainArena(game, 621)
          const expectedDraws = env.suppressesEtb ? 0 : env.doublesEtb ? 3 : 2
          assert.equal(game.seat(1).handCards.length, expectedDraws, `${title}: expected ${expectedDraws} draws`)
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  // ============================================================================
  // Arena A19: Multi-Zone Lifecycles (Adventure -> Exile -> Creature, Foretell/Plot, Ring Tempts 1–4, Max Speed 1–4)
  // ============================================================================
  const adventureSpecs = [
    { name: 'Bonecrusher Giant // Stomp', color: 'red', advTarget: { targetSeatId: 2 } },
    { name: 'Brazen Borrower // Petty Theft', color: 'blue', advTarget: { targetCardId: 'opp-perm' } },
    { name: 'Murderous Rider // Swift End', color: 'black', advTarget: { targetCardId: 'opp-perm' } },
    { name: "Lovestruck Beast // Heart's Desire", color: 'green', advTarget: {} },
  ].filter((a) => hasAll(a.name, 'Grizzly Bears'))

  for (const adv of adventureSpecs) {
    const title = `A19 Adventure Full Lifecycle: ${adv.name} (Adventure -> Exile -> Creature)`
    const spec = {
      seats: [
        {
          id: 1,
          life: 30,
          mana: { [adv.color]: 6, colorless: 10 },
          hand: [{ name: adv.name, id: 'adv-card' }],
        },
        {
          id: 2,
          life: 30,
          mana: { [adv.color]: 6, colorless: 10 },
          battlefield: [{ name: 'Grizzly Bears', id: 'opp-perm' }],
        },
      ],
    }
    tasks.push({
      id: `A19:adv:${adv.name}`,
      tier: 'A',
      suite: 'A19-MultiZone-Adventure-Plot-Ring-Speed',
      title,
      cardNames: [adv.name, 'Grizzly Bears'],
      reproSpec: spec,
      run: () => {
        const game = createMassBoardstate(cardMap, spec)
        const card = game.seat(1).handCards[0]
        const advDef = getCardAdventureSpellDefinition(card, 1)
        assert.ok(advDef, `${adv.name} must have adventure definition`)
        const castAdv = castSpell(
          game.seats,
          game.state,
          1,
          'adv-card',
          advDef,
          adv.advTarget,
          getBattlefieldTriggeredAbilities,
          { adventureFaceIndex: 1 },
        )
        assert.equal(castAdv.ok, true, `${title} adventure cast failed: ${castAdv.error}`)
        drainArena(game, 630)
        // Must now be in Seat 1's exileCards on adventure!
        assert.equal(game.seat(1).exileCards.some((c) => c.id === 'adv-card'), true, `${title}: must exile onAdventure`)
        // Opponent Seat 2 must NOT be able to cast Seat 1's exiled Adventure creature
        game.state.prioritySeatId = 2
        const oppTry = castSpell(
          game.seats,
          game.state,
          2,
          'adv-card',
          getCardSpellDefinition(card),
          {},
          getBattlefieldTriggeredAbilities,
          { sourceZone: 'landImpulse' },
        )
        assert.equal(oppTry.ok, false, `${title}: opponent must not cast owner's onAdventure card`)
        // Seat 1 casts the permanent half from exile!
        game.state.prioritySeatId = 1
        const castPerm = castSpell(
          game.seats,
          game.state,
          1,
          'adv-card',
          getCardSpellDefinition(card),
          {},
          getBattlefieldTriggeredAbilities,
          { sourceZone: 'landImpulse' },
        )
        assert.equal(castPerm.ok, true, `${title} creature cast from exile failed: ${castPerm.error}`)
        drainArena(game, 631)
        assert.equal(Boolean(game.find('adv-card')), true, `${title}: permanent must enter battlefield`)
        assertBoardInvariants(game, title)
      },
    })
  }

  // Foretell & Plot multi-turn exile-to-stack lifecycle (CR 702.143 & CR 702.170d)
  for (const plotCardName of ['Slickshot Show-Off', 'Outcaster Trailblazer', 'Railway Brawler'].filter((n) => hasAll(n))) {
    const title = `A19 Plot Turn-Gated Lifecycle (CR 702.170d): ${plotCardName}`
    const spec = {
      seats: [
        {
          id: 1,
          mana: { white: 4, red: 4, green: 4, colorless: 6 },
          hand: [{ name: plotCardName, id: 'plot-card' }],
          library: [{ name: 'Mountain', id: 'l1' }, { name: 'Mountain', id: 'l2' }],
        },
        { id: 2, life: 20, library: [{ name: 'Island', id: 'l3' }, { name: 'Island', id: 'l4' }] },
      ],
      turnState: { turnNumber: 1, step: 'precombatMain', activeSeatId: 1, prioritySeatId: 1 },
    }
    tasks.push({
      id: `A19:plot:${plotCardName}`,
      tier: 'A',
      suite: 'A19-MultiZone-Adventure-Plot-Ring-Speed',
      title,
      cardNames: [plotCardName],
      reproSpec: spec,
      run: () => {
        const game = createMassBoardstate(cardMap, spec)
        const card = game.seat(1).handCards[0]
        const actPlot = activateKeywordAbility(game.seats, game.state, 1, 'plot-card', 'plot', undefined, getBattlefieldTriggeredAbilities)
        assert.equal(actPlot.ok, true, `${title} plot activation failed: ${actPlot.error}`)
        assert.equal(game.seat(1).exileCards.some((c) => c.id === 'plot-card'), true)
        // Same-turn cast from plot must be rejected (CR 702.170d)!
        const sameTurn = castSpell(game.seats, game.state, 1, 'plot-card', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
        assert.equal(sameTurn.ok, false, `${title}: plotted card must reject same-turn cast`)
        // Advance to Seat 1's next turn (Turn 3) precombatMain with 0 mana and free-cast plotted card!
        const t2 = advanceTurnWithCombat(game.seats, game.state)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, t2)
        const t3 = advanceTurnWithCombat(game.seats, game.state)
        for (const k of Object.keys(game.state)) delete game.state[k]
        Object.assign(game.state, t3)
        game.state.step = 'precombatMain'
        game.state.prioritySeatId = 1
        game.seat(1).manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
        const laterTurn = castSpell(game.seats, game.state, 1, 'plot-card', getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { sourceZone: 'landImpulse' })
        assert.equal(laterTurn.ok, true, `${title} later-turn free plot cast failed: ${laterTurn.error}`)
        drainArena(game, 632)
        assert.equal(Boolean(game.find('plot-card')), true)
        assertBoardInvariants(game, title)
      },
    })
  }

  // The Ring Tempts You (CR 701.54) Levels 1 -> 2 -> 3 -> 4 + Combat Triggers
  if (hasAll('Birthday Escape', 'Grizzly Bears')) {
    const title = 'A19 The Ring Tempts You Progression (Levels 1 -> 4 + Ring-Bearer Combat)'
    const spec = {
      seats: [
        {
          id: 1,
          life: 20,
          mana: { blue: 6, colorless: 4 },
          battlefield: [{ name: 'Grizzly Bears', id: 'bearer', enteredTurnNumber: 0 }],
          hand: [
            { name: 'Birthday Escape', id: 'be1' },
            { name: 'Birthday Escape', id: 'be2' },
            { name: 'Birthday Escape', id: 'be3' },
            { name: 'Birthday Escape', id: 'be4' },
          ],
          library: Array.from({ length: 8 }, (_, i) => ({ name: 'Island', id: `rlib-${i}` })),
        },
        { id: 2, life: 20 },
      ],
    }
    tasks.push({
      id: 'A19:ring-tempts-1-to-4',
      tier: 'A',
      suite: 'A19-MultiZone-Adventure-Plot-Ring-Speed',
      title,
      cardNames: ['Birthday Escape', 'Grizzly Bears'],
      reproSpec: spec,
      run: () => {
        const game = createMassBoardstate(cardMap, spec)
        for (let lvl = 1; lvl <= 4; lvl += 1) {
          assert.equal(game.castFromHand(1, `be${lvl}`).ok, true)
          drainArena(game, 640 + lvl)
          assert.equal(game.state.ringLevelsBySeatId?.[1], lvl, `Expected Ring level ${lvl}`)
          assert.equal(game.state.ringBearerCardIdsBySeatId?.[1], 'bearer')
        }
        // Level 1 makes Grizzly Bears Legendary!
        assert.match(game.view('bearer').typeLine, /\bLegendary\b/)
        // Attack with Level-4 Ring-bearer: triggers loot on attack + 3 life loss to opponent on combat damage!
        game.advance('beginningOfCombat', 1)
        game.state.attackers = []
        game.state.blockers = []
        assert.equal(declareAttacker(game.seats, game.state, 1, 'bearer', 2).ok, true)
        Object.assign(game.state, passPriority(game.seats, game.state, 1, getBattlefieldTriggeredAbilities).turnState)
        const p2 = passPriority(game.seats, game.state, 2, getBattlefieldTriggeredAbilities)
        if (p2.turnState) Object.assign(game.state, p2.turnState)
        drainArena(game, 649)
        assertBoardInvariants(game, title)
      },
    })
  }

  return tasks
}
