// Tier A: Combinatorial Multi-Card Interaction Matrices (CR 613, 614, 616, 603.10a, 510, 702).
// Cross-multiplies pools of complex cards across interacting subsystems and verifies exact CR invariants.

import assert from 'node:assert/strict'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../../server/card-rules.mjs'
import { castSpell, resolveWardPayment } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { buildWave5TierAMatrices } from './tier-a-wave5-matrices.mjs'
import { buildWave6TierAArenas } from './tier-a-wave6-arenas.mjs'
import { buildWave7TierAArenas } from './tier-a-wave7-arenas.mjs'
import { buildWave8TierAArenas } from './tier-a-wave8-arenas.mjs'
import { buildWave9TierAArenas } from './tier-a-wave9-arenas.mjs'
import { buildWave10TierAArenas } from './tier-a-wave10-arenas.mjs'

export function buildTierATasks(catalog) {
  const { cardMap } = catalog
  const hasAll = (...names) => names.every((n) => cardMap.has(n))
  const tasks = []

  // ============================================================================
  // Matrix A1a: Creature Continuous-Effect Layers (Layer 6 + 7b + 7c + Counters)
  // ============================================================================
  const setters = [
    { name: 'Humility', sets11: true, removesAbilities: true },
    { name: 'Dress Down', sets11: false, removesAbilities: true },
    { name: 'Godhead of Awe', sets11: true, removesAbilities: false },
  ].filter((s) => hasAll(s.name))

  const anthems = [
    { name: null, bonus: 0 },
    { name: 'Glorious Anthem', bonus: 1 },
    { name: "Gaea's Anthem", bonus: 1 },
    { name: 'Dictate of Heliod', bonus: 2 },
  ].filter((a) => !a.name || hasAll(a.name))

  const counterCases = [
    { label: '0c', plus: 0, minus: 0, net: 0 },
    { label: '+2c', plus: 2, minus: 0, net: 2 },
    { label: '+2/-1c', plus: 2, minus: 1, net: 1 },
  ]

  const pumps = [
    { name: null, bonus: 0 },
    { name: 'Giant Growth', bonus: 3 },
    { name: 'Titanic Growth', bonus: 4 },
  ].filter((p) => !p.name || hasAll(p.name))

  const subjects = [
    { name: 'Serra Angel', baseP: 4, baseT: 4, kw: 'Flying' },
    { name: 'Vampire Nighthawk', baseP: 2, baseT: 3, kw: 'Deathtouch' },
  ].filter((s) => hasAll(s.name))

  for (const setter of setters) {
    for (const anthem of anthems) {
      for (const cnt of counterCases) {
        for (const pump of pumps) {
          for (const subj of subjects) {
            const title = `${setter.name} × ${anthem.name ?? 'NoAnthem'} × ${cnt.label} × ${pump.name ?? 'NoPump'} on ${subj.name}`
            const spec = {
              seats: [
                {
                  id: 1,
                  battlefield: [
                    { name: subj.name, id: 'subj', plusOneCounters: cnt.plus, minusOneCounters: cnt.minus },
                    ...(anthem.name ? [{ name: anthem.name, id: 'anthem' }] : []),
                  ],
                  hand: pump.name ? [{ name: pump.name, id: 'pump' }] : [],
                },
                {
                  id: 2,
                  battlefield: [{ name: setter.name, id: 'setter' }],
                },
              ],
            }
            tasks.push({
              id: `A1a:${title}`,
              tier: 'A',
              suite: 'A1a-Creature-Layers',
              title,
              reproSpec: spec,
              run: () => {
                const game = createMassBoardstate(cardMap, spec)
                game.sba() // settles +1/+1 vs -1/-1 counter annihilation (CR 704.5q)
                if (pump.name) {
                  const castRes = game.castFromHand(1, 'pump', { targetCardId: 'subj' })
                  assert.equal(castRes.ok, true, castRes.error)
                  game.drain()
                }
                const derived = game.view('subj')
                const expectedBaseP = setter.sets11 ? 1 : subj.baseP
                const expectedBaseT = setter.sets11 ? 1 : subj.baseT
                const expectedP = expectedBaseP + anthem.bonus + cnt.net + pump.bonus
                const expectedT = expectedBaseT + anthem.bonus + cnt.net + pump.bonus

                assert.equal(derived.power, expectedP, `${title}: expected power ${expectedP}, got ${derived.power}`)
                assert.equal(derived.toughness, expectedT, `${title}: expected toughness ${expectedT}, got ${derived.toughness}`)
                if (setter.removesAbilities) {
                  assert.ok(!derived.keywords.includes(subj.kw), `${title}: expected ${subj.kw} removed`)
                } else {
                  assert.ok(derived.keywords.includes(subj.kw), `${title}: expected ${subj.kw} retained`)
                }

                // Removing the Layer 6/7b setter restores native base P/T & printed keywords.
                game.removeFromBattlefield('setter')
                const afterRemoval = game.view('subj')
                assert.equal(afterRemoval.power, subj.baseP + anthem.bonus + cnt.net + pump.bonus)
                assert.equal(afterRemoval.toughness, subj.baseT + anthem.bonus + cnt.net + pump.bonus)
                assert.ok(afterRemoval.keywords.includes(subj.kw))
                assertBoardInvariants(game, title)
              },
            })
          }
        }
      }
    }
  }

  // ============================================================================
  // Matrix A1b: Land Type-Changing Dependencies (CR 613.8)
  // ============================================================================
  const moons = ['Blood Moon', 'Magus of the Moon'].filter((n) => hasAll(n))
  const landAdders = [
    { name: 'Urborg, Tomb of Yawgmoth', addedSubtype: 'Swamp' },
    { name: 'Yavimaya, Cradle of Growth', addedSubtype: 'Forest' },
  ].filter((l) => hasAll(l.name))
  const nonbasics = ['Command Tower', 'Steam Vents', 'Godless Shrine', 'Overgrown Tomb'].filter((n) => hasAll(n))

  for (const moon of moons) {
    for (const adder of landAdders) {
      for (const nb of nonbasics) {
        if (!hasAll('Plains')) continue
        const title = `${moon} × ${adder.name} × ${nb} + Plains`
        const spec = {
          seats: [
            {
              id: 1,
              battlefield: [
                { name: nb, id: 'nonbasic' },
                { name: 'Plains', id: 'basic-plains' },
              ],
            },
            {
              id: 2,
              battlefield: [
                { name: moon, id: 'moon' },
                { name: adder.name, id: 'adder' },
              ],
            },
          ],
        }
        tasks.push({
          id: `A1b:${title}`,
          tier: 'A',
          suite: 'A1b-Land-Dependencies',
          title,
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const nbView = game.view('nonbasic')
            const adderView = game.view('adder')
            const basicView = game.view('basic-plains')

            assert.match(nbView.typeLine, /Mountain/)
            assert.doesNotMatch(nbView.typeLine, new RegExp(adder.addedSubtype))
            assert.match(adderView.typeLine, /Mountain/)
            assert.doesNotMatch(adderView.typeLine, new RegExp(adder.addedSubtype))
            assert.match(basicView.typeLine, /Plains/)
            assert.doesNotMatch(basicView.typeLine, new RegExp(adder.addedSubtype))

            // Remove Moon -> Urborg/Yavimaya wakes up and grants its subtype to all lands!
            game.removeFromBattlefield('moon')
            assert.match(game.view('nonbasic').typeLine, new RegExp(adder.addedSubtype))
            assert.match(game.view('basic-plains').typeLine, new RegExp(adder.addedSubtype))
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // ============================================================================
  // Matrix A2: Graveyard-Exile Replacement × Death-Trigger Doubler × Wipe/Kill
  // ============================================================================
  const gyReplacements = [
    { name: null, exilesSeat1Deaths: false },
    { name: 'Rest in Peace', exilesSeat1Deaths: true },
    { name: 'Leyline of the Void', exilesSeat1Deaths: true },
  ].filter((r) => !r.name || hasAll(r.name))

  const deathDoublers = [
    { name: null, mult: 1 },
    { name: 'Teysa Karlov', mult: 2 },
    { name: 'Drivnod, Carnage Dominus', mult: 2 },
  ].filter((d) => !d.name || hasAll(d.name))

  const deathDrainers = [
    { name: 'Blood Artist', targeted: true, isCreature: true },
    { name: 'Zulaport Cutthroat', targeted: false, isCreature: true },
    { name: 'Cruel Celebrant', targeted: false, isCreature: true },
    { name: 'Bastion of Remembrance', targeted: false, isCreature: false }, // creates a 1/1 token on ETB if cast, not when placed directly
  ].filter((w) => hasAll(w.name))

  const dyingSubjects = [
    { name: 'Grizzly Bears', returns: false, draws: 0, tokensOnDeath: 0 },
    { name: 'Kitchen Finks', returns: true, etbLife: 2, draws: 0, tokensOnDeath: 0 },
    { name: 'Butcher Ghoul', returns: true, etbLife: 0, draws: 0, tokensOnDeath: 0 },
    { name: 'Solemn Simulacrum', returns: false, draws: 1, tokensOnDeath: 0 },
    { name: 'Wurmcoil Engine', returns: false, draws: 0, tokensOnDeath: 2 },
  ].filter((s) => hasAll(s.name))

  const killModes = [
    { mode: 'singleKill', wipeCard: null },
    ...(hasAll('Wrath of God') ? [{ mode: 'boardwipe', wipeCard: 'Wrath of God' }] : []),
  ]

  for (const rep of gyReplacements) {
    for (const doubler of deathDoublers) {
      for (const drainer of deathDrainers) {
        for (const subj of dyingSubjects) {
          for (const km of killModes) {
            const title = `${rep.name ?? 'NoGYHate'} × ${doubler.name ?? 'NoDoubler'} × ${drainer.name} × ${subj.name} [${km.mode}]`
            const spec = {
              seats: [
                {
                  id: 1,
                  life: 20,
                  battlefield: [
                    { name: drainer.name, id: 'drainer' },
                    { name: subj.name, id: 'subj' },
                    ...(doubler.name ? [{ name: doubler.name, id: 'doubler' }] : []),
                  ],
                  hand: km.wipeCard ? [{ name: km.wipeCard, id: 'wipe' }] : [],
                },
                {
                  id: 2,
                  life: 20,
                  battlefield: rep.name ? [{ name: rep.name, id: 'gy-rep' }] : [],
                },
              ],
            }

            tasks.push({
              id: `A2:${title}`,
              tier: 'A',
              suite: 'A2-Death-Replacement-Triggers',
              title,
              reproSpec: spec,
              run: () => {
                const game = createMassBoardstate(cardMap, spec)
                const handBefore = game.seat(1).handCards.length - (km.wipeCard ? 1 : 0)

                if (km.wipeCard) {
                  const res = game.castFromHand(1, 'wipe')
                  assert.equal(res.ok, true, res.error)
                } else {
                  game.kill('subj')
                }

                // Drain stack; always target Seat 2 for targeted Blood Artist triggers.
                for (let guard = 0; guard < 80 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice); guard += 1) {
                  const ch = game.state.pendingKeywordChoice
                  if (ch) {
                    const opts = ch.decision?.options ?? ch.options ?? []
                    const seat2Opt = opts.find((o) => String(o.value ?? o.id) === '2' || /seat 2|player 2/i.test(String(o.name ?? o.label ?? '')))
                    const pick = seat2Opt ? (seat2Opt.value ?? seat2Opt.id) : (opts[0]?.value ?? opts[0]?.id ?? 'yes')
                    game.answer(ch.chooserSeatId, { value: pick })
                  } else {
                    game.resolve()
                  }
                }

                if (rep.exilesSeat1Deaths) {
                  // Exiled instead of dying -> 0 creature-died triggers!
                  assert.equal(game.lifeOf(2), 20, `${title}: expected 0 drain under ${rep.name}`)
                  assert.equal(game.find('subj'), undefined, `${title}: subject should not return under ${rep.name}`)
                  assert.equal(game.seat(1).handCards.length, handBefore, `${title}: Solemn should not draw on exile`)
                } else {
                  const dyingCount = km.wipeCard
                    ? 1 + (drainer.isCreature ? 1 : 0) + (doubler.name ? 1 : 0)
                    : 1
                  const expectedDrain = dyingCount * doubler.mult
                  assert.equal(
                    game.lifeOf(2),
                    20 - expectedDrain,
                    `${title}: expected seat 2 life ${20 - expectedDrain}, got ${game.lifeOf(2)}`,
                  )
                  if (subj.returns) {
                    assert.ok(game.find('subj'), `${title}: expected ${subj.name} to return via Persist/Undying`)
                  }
                  if (subj.draws > 0) {
                    assert.equal(
                      game.seat(1).handCards.length,
                      handBefore + subj.draws * doubler.mult,
                      `${title}: expected ${subj.draws * doubler.mult} death draw(s)`,
                    )
                  }
                  if (subj.tokensOnDeath > 0) {
                    const tokens = game.seat(1).battlefieldCards.filter((c) => c.isToken)
                    assert.equal(
                      tokens.length,
                      subj.tokensOnDeath * doubler.mult,
                      `${title}: expected ${subj.tokensOnDeath * doubler.mult} death tokens`,
                    )
                  }
                }
                assertBoardInvariants(game, title)
              },
            })
          }
        }
      }
    }
  }

  // ============================================================================
  // Matrix A3: Damage Replacement Ordering (CR 616.1 — Adder × Multiplier × Burn)
  // ============================================================================
  const adders = [
    { name: 'Torbran, Thane of Red Fell', add: 2 },
    { name: 'Mechanized Warfare', add: 1 },
  ].filter((a) => hasAll(a.name))

  const multipliers = [
    { name: 'Furnace of Rath', mult: 2 },
    { name: 'Dictate of the Twin Gods', mult: 2 },
    { name: 'Fiery Emancipation', mult: 3 },
    { name: 'City on Fire', mult: 3 },
    { name: 'Solphim, Mayhem Dominus', mult: 2 },
    { name: 'Gisela, Blade of Goldnight', mult: 2 },
  ].filter((m) => hasAll(m.name))

  const burns = [
    { name: 'Shock', dmg: 2 },
    { name: 'Lightning Bolt', dmg: 3 },
    { name: 'Lava Spike', dmg: 3 },
  ].filter((b) => hasAll(b.name))

  for (const adder of adders) {
    for (const mult of multipliers) {
      for (const burn of burns) {
        for (const orderMode of ['multiplyFirst', 'addFirst']) {
          const title = `${adder.name} (+${adder.add}) × ${mult.name} (x${mult.mult}) × ${burn.name} (${burn.dmg}) [${orderMode}]`
          const spec = {
            seats: [
              {
                id: 1,
                life: 30,
                battlefield: [
                  { name: adder.name, id: 'adder' },
                  { name: mult.name, id: 'mult' },
                ],
                hand: [{ name: burn.name, id: 'burn' }],
              },
              { id: 2, life: 30 },
            ],
          }

          tasks.push({
            id: `A3:${title}`,
            tier: 'A',
            suite: 'A3-Damage-Replacement-Ordering',
            title,
            reproSpec: spec,
            run: () => {
              const game = createMassBoardstate(cardMap, spec)
              const castRes = game.castFromHand(1, 'burn', { targetSeatId: 2 })
              assert.equal(castRes.ok, true, castRes.error)
              game.resolve()

              const ch = game.state.pendingKeywordChoice
              assert.ok(ch, `${title}: expected pending replacement ordering choice`)
              assert.equal(ch.chooserSeatId, 2, `${title}: affected player (seat 2) must choose order`)
              const opts = ch.decision?.options ?? ch.options ?? []
              const addOpt = opts.find((o) => String(o.value ?? o.id).includes('adder'))
              const multOpt = opts.find((o) => String(o.value ?? o.id).includes('mult'))
              assert.ok(addOpt && multOpt, `${title}: missing adder/mult options in ${JSON.stringify(opts)}`)

              const aId = addOpt.value ?? addOpt.id
              const mId = multOpt.value ?? multOpt.id
              const ordered = orderMode === 'multiplyFirst' ? [mId, aId] : [aId, mId]
              game.drain([ordered])

              const expectedDmg = orderMode === 'multiplyFirst'
                ? burn.dmg * mult.mult + adder.add
                : (burn.dmg + adder.add) * mult.mult
              assert.equal(
                game.lifeOf(2),
                30 - expectedDmg,
                `${title}: expected ${expectedDmg} damage (life ${30 - expectedDmg}), got life ${game.lifeOf(2)}`,
              )
              assertBoardInvariants(game, title)
            },
          })
        }
      }
    }
  }

  // ============================================================================
  // Matrix A4: Combat Keyword Collisions (CR 510, 702)
  // ============================================================================
  const attackerProfiles = [
    { label: 'Dreadmaw(6/6 Trample)', base: 'Colossal Dreadmaw', equips: [], p: 6, trample: true, dt: false, ds: false, fs: false, ll: false },
    { label: 'Dreadmaw+Collar(6/6 Trample+DT+LL)', base: 'Colossal Dreadmaw', equips: ['Basilisk Collar'], p: 6, trample: true, dt: true, ds: false, fs: false, ll: true },
    { label: 'Dreadmaw+Cleave(7/7 Trample+DS)', base: 'Colossal Dreadmaw', equips: ['Embercleave'], p: 7, trample: true, dt: false, ds: true, fs: false, ll: false },
    { label: 'Dreadmaw+Collar+Cleave(7/7 Trample+DS+DT+LL)', base: 'Colossal Dreadmaw', equips: ['Basilisk Collar', 'Embercleave'], p: 7, trample: true, dt: true, ds: true, fs: false, ll: true },
    { label: 'Bears+Warhammer+Collar(5/2 Trample+DT+LL)', base: 'Grizzly Bears', equips: ['Loxodon Warhammer', 'Basilisk Collar'], p: 5, trample: true, dt: true, ds: false, fs: false, ll: true },
  ].filter((ap) => hasAll(ap.base, ...ap.equips))

  const blockerLineups = [
    { label: 'Unblocked', blockers: [] },
    { label: 'HillGiant(3/3)', blockers: [{ name: 'Hill Giant', id: 'b1', t: 3, indest: false }] },
    { label: 'DarksteelMyr(0/1 Indest)', blockers: [{ name: 'Darksteel Myr', id: 'b1', t: 1, indest: true }] },
    {
      label: 'Myr(0/1 Indest)+HillGiant(3/3)',
      blockers: [
        { name: 'Darksteel Myr', id: 'b1', t: 1, indest: true },
        { name: 'Hill Giant', id: 'b2', t: 3, indest: false },
      ],
    },
  ].filter((bl) => bl.blockers.every((b) => hasAll(b.name)))

  for (const ap of attackerProfiles) {
    for (const bl of blockerLineups) {
      const title = `${ap.label} vs ${bl.label}`
      const spec = {
        seats: [
          {
            id: 1,
            life: 20,
            battlefield: [
              { name: ap.base, id: 'atk' },
              ...ap.equips.map((eq, idx) => ({ name: eq, id: `eq-${idx}`, attachedTo: 'atk' })),
            ],
          },
          {
            id: 2,
            life: 20,
            battlefield: bl.blockers.map((b) => ({ name: b.name, id: b.id })),
          },
        ],
      }

      tasks.push({
        id: `A4:${title}`,
        tier: 'A',
        suite: 'A4-Combat-Keyword-Collisions',
        title,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          game.attack(['atk'], 1, 2)
          game.runTo('declareBlockers')
          for (const b of bl.blockers) game.block(b.id, 'atk', 2)
          game.settleBlocks()

          if (ap.ds || ap.fs) {
            game.dealCombatDamage('firstStrikeDamage')
            game.drain()
          }
          game.dealCombatDamage('combatDamage')
          game.drain()

          // Calculate exact expected trample damage to Seat 2 & lifelink gain for Seat 1:
          const neededFirstHit = bl.blockers.reduce((sum, b) => sum + (ap.dt ? 1 : b.t), 0)
          const trampleFirst = ap.trample
            ? Math.max(0, ap.p - neededFirstHit)
            : (bl.blockers.length === 0 ? ap.p : 0)
          // In regular damage of Double Strike, lethal damage was already dealt/marked on surviving indestructible blockers if neededFirstHit <= ap.p!
          let trampleSecond = 0
          if (ap.ds) {
            const remNeeded = Math.max(0, neededFirstHit - ap.p)
            trampleSecond = ap.trample
              ? Math.max(0, ap.p - remNeeded)
              : (bl.blockers.length === 0 ? ap.p : 0)
          }
          const totalPlayerDmg = trampleFirst + trampleSecond
          const strikesPerformed = ap.ds ? 2 : 1
          const expectedLife1 = 20 + (ap.ll ? ap.p * strikesPerformed : 0)

          assert.equal(game.lifeOf(2), 20 - totalPlayerDmg, `${title}: expected seat 2 life ${20 - totalPlayerDmg}, got ${game.lifeOf(2)}`)
          assert.equal(game.lifeOf(1), expectedLife1, `${title}: expected seat 1 life ${expectedLife1}, got ${game.lifeOf(1)}`)
          for (const b of bl.blockers) {
            if (b.indest) assert.ok(game.find(b.id), `${title}: indestructible ${b.name} must survive`)
          }
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  // ============================================================================
  // Matrix A5: Stax / Lock Pieces × Casting & Activation Pathways
  // ============================================================================
  const staxPieces = [
    { name: 'Rule of Law', kind: 'oneSpell' },
    { name: 'Arcane Laboratory', kind: 'oneSpell' },
    { name: 'Eidolon of Rhetoric', kind: 'oneSpell' },
    { name: 'Archon of Emeria', kind: 'oneSpell' },
    { name: 'High Noon', kind: 'oneSpell' },
    { name: 'Collector Ouphe', kind: 'artifactLock' },
    { name: 'Stony Silence', kind: 'artifactLock' },
    { name: 'Karn, the Great Creator', kind: 'oppArtifactLock' },
    { name: 'Drannith Magistrate', kind: 'nonHandLock' },
    { name: 'Grand Abolisher', kind: 'oppTurnLock' },
    { name: 'Myrel, Shield of Argive', kind: 'oppTurnLock' },
    { name: 'Teferi, Time Raveler', kind: 'sorcerySpeedOnly' },
  ].filter((s) => hasAll(s.name, 'Opt', 'Divination', 'Sol Ring'))

  for (const stax of staxPieces) {
    const title = `Stax Lock Matrix: ${stax.name} (${stax.kind})`
    const spec = {
      seats: [
        {
          id: 1,
          battlefield: [{ name: 'Sol Ring', id: 'ring-1' }],
          hand: [
            { name: 'Opt', id: 'opt-1' },
            { name: 'Opt', id: 'opt-2' },
          ],
          commander: { name: 'Grizzly Bears', id: 'cmd-1' },
        },
        {
          id: 2,
          battlefield: [{ name: stax.name, id: 'stax' }],
          hand: [{ name: 'Opt', id: 'opp-opt' }],
        },
      ],
    }

    tasks.push({
      id: `A5:${title}`,
      tier: 'A',
      suite: 'A5-Stax-Lock-Pathways',
      title,
      reproSpec: spec,
      run: () => {
        const game = createMassBoardstate(cardMap, spec)

        if (stax.kind === 'oneSpell') {
          const c1 = game.castFromHand(1, 'opt-1')
          assert.equal(c1.ok, true, `${stax.name}: 1st spell should succeed: ${c1.error}`)
          game.drain()
          const c2 = game.castFromHand(1, 'opt-2')
          assert.equal(c2.ok, false, `${stax.name}: 2nd spell must be blocked`)
          game.removeFromBattlefield('stax')
          const c2After = game.castFromHand(1, 'opt-2')
          assert.equal(c2After.ok, true, `${stax.name}: 2nd spell should succeed after removal`)
          game.drain()
        } else if (stax.kind === 'artifactLock' || stax.kind === 'oppArtifactLock') {
          const actBlocked = game.activate('ring-1', { seatId: 1, index: 0 })
          assert.equal(actBlocked.ok, false, `${stax.name}: Seat 1 Sol Ring activation must be blocked`)
          game.removeFromBattlefield('stax')
          const actAfter = game.activate('ring-1', { seatId: 1, index: 0 })
          assert.equal(actAfter.ok, true, `${stax.name}: Sol Ring activation should work after removal: ${actAfter.error}`)
        } else if (stax.kind === 'nonHandLock') {
          // Hand spell works, commander cast from command zone is blocked!
          const handOk = game.castFromHand(1, 'opt-1')
          assert.equal(handOk.ok, true, handOk.error)
          game.drain()
          const cmdCard = game.seat(1).commanderCard
          const cmdBlocked = castCommanderCheck(game, 1, cmdCard)
          assert.equal(cmdBlocked.ok, false, `${stax.name}: Commander cast must be blocked`)
          game.removeFromBattlefield('stax')
          const cmdAllowed = castCommanderCheck(game, 1, cmdCard)
          assert.equal(cmdAllowed.ok, true, `${stax.name}: Commander cast should work after removal: ${cmdAllowed.error}`)
          game.drain()
        } else if (stax.kind === 'oppTurnLock') {
          // On Seat 2's turn, Seat 1 cannot cast Opt!
          game.state.activeSeatId = 2
          game.state.prioritySeatId = 1
          game.refresh()
          const blocked = game.castFromHand(1, 'opt-1')
          assert.equal(blocked.ok, false, `${stax.name}: Opponent spell during controller's turn must be blocked`)
          game.removeFromBattlefield('stax')
          const allowed = game.castFromHand(1, 'opt-1')
          assert.equal(allowed.ok, true, `${stax.name}: Spell should succeed after removal: ${allowed.error}`)
          game.drain()
        } else if (stax.kind === 'sorcerySpeedOnly') {
          // Put an item on stack -> Seat 1 cannot cast instant Opt at instant speed under Teferi!
          const oppCast = game.castFromHand(2, 'opp-opt')
          assert.equal(oppCast.ok, true, oppCast.error)
          const responseBlocked = game.castFromHand(1, 'opt-1')
          assert.equal(responseBlocked.ok, false, `${stax.name}: Instant response on non-empty stack must be blocked`)
          game.drain()
        }

        assertBoardInvariants(game, title)
      },
    })
  }

  // ============================================================================
  // Matrix A6: Copy / Clone Layer Chains (CR 707.2 + CR 613 Layers 1, 6, 7b, 7c, 7d)
  // ============================================================================
  const cloneCards = [
    { name: 'Clone', extraCounters: 0 },
    { name: 'Spark Double', extraCounters: 1 },
    { name: 'Clever Impersonator', extraCounters: 0 },
  ].filter((c) => hasAll(c.name))

  const cloneTargets = [
    { name: 'Serra Angel', baseP: 4, baseT: 4, kw: 'Flying' },
    { name: 'Vampire Nighthawk', baseP: 2, baseT: 3, kw: 'Lifelink' },
  ].filter((t) => hasAll(t.name))

  const cloneAnthems = [
    { name: null, bonus: 0 },
    { name: 'Glorious Anthem', bonus: 1 },
  ].filter((a) => !a.name || hasAll(a.name))

  const clonePumps = [
    { name: null, bonus: 0 },
    { name: 'Giant Growth', bonus: 3 },
  ].filter((p) => !p.name || hasAll(p.name))

  const postCloneSetters = [
    { name: null, sets11: false, removesAbilities: false },
    { name: 'Humility', sets11: true, removesAbilities: true },
    { name: 'Dress Down', sets11: false, removesAbilities: true },
    { name: 'Godhead of Awe', sets11: true, removesAbilities: false },
  ].filter((s) => !s.name || hasAll(s.name))

  for (const cloner of cloneCards) {
    for (const target of cloneTargets) {
      for (const anthem of cloneAnthems) {
        for (const pump of clonePumps) {
          for (const setter of postCloneSetters) {
            const title = `${cloner.name} -> ${target.name}(+2c/${pump.name ?? 'NoPump'}) × ${anthem.name ?? 'NoAnthem'} × ${setter.name ?? 'NoSetter'}`
            const spec = {
              seats: [
                {
                  id: 1,
                  battlefield: [
                    { name: target.name, id: 'orig', plusOneCounters: 2 },
                    ...(anthem.name ? [{ name: anthem.name, id: 'anthem' }] : []),
                  ],
                  hand: [
                    ...(pump.name ? [{ name: pump.name, id: 'pump' }] : []),
                    { name: cloner.name, id: 'clone-spell' },
                  ],
                },
                { id: 2, battlefield: [] },
              ],
            }
            tasks.push({
              id: `A6:${title}`,
              tier: 'A',
              suite: 'A6-Copy-Clone-Layer-Chains',
              title,
              reproSpec: spec,
              run: () => {
                const game = createMassBoardstate(cardMap, spec)
                if (pump.name) {
                  const pRes = game.castFromHand(1, 'pump', { targetCardId: 'orig' })
                  assert.equal(pRes.ok, true, pRes.error)
                  game.drain()
                }
                // Cast Clone and choose 'orig' as the permanent to copy
                const cRes = game.castFromHand(1, 'clone-spell')
                assert.equal(cRes.ok, true, cRes.error)
                game.drain(['orig'])

                // CR 707.2: Clone copies printed characteristics of 'orig', NOT its +2 counters or Giant Growth!
                const cloneBeforeSetter = game.view('clone-spell')
                const expectedCloneBaseP = target.baseP + anthem.bonus + cloner.extraCounters
                const expectedCloneBaseT = target.baseT + anthem.bonus + cloner.extraCounters
                assert.equal(cloneBeforeSetter.power, expectedCloneBaseP, `${title}: clone P mismatch before setter`)
                assert.equal(cloneBeforeSetter.toughness, expectedCloneBaseT, `${title}: clone T mismatch before setter`)
                assert.ok(cloneBeforeSetter.keywords.includes(target.kw), `${title}: clone missing copied ${target.kw}`)

                if (setter.name) {
                  game.put(2, setter.name, 'setter')
                  const underSetter = game.view('clone-spell')
                  const expP = (setter.sets11 ? 1 : target.baseP) + anthem.bonus + cloner.extraCounters
                  const expT = (setter.sets11 ? 1 : target.baseT) + anthem.bonus + cloner.extraCounters
                  assert.equal(underSetter.power, expP, `${title}: clone P mismatch under ${setter.name}`)
                  assert.equal(underSetter.toughness, expT, `${title}: clone T mismatch under ${setter.name}`)
                  if (setter.removesAbilities) {
                    assert.ok(!underSetter.keywords.includes(target.kw), `${title}: ${setter.name} should remove ${target.kw}`)
                  }
                  // Removing setter restores the Layer-1 copied characteristics cleanly
                  game.removeFromBattlefield('setter')
                  const restored = game.view('clone-spell')
                  assert.equal(restored.power, expectedCloneBaseP)
                  assert.ok(restored.keywords.includes(target.kw))
                }
                assertBoardInvariants(game, title)
              },
            })
          }
        }
      }
    }
  }

  // ============================================================================
  // Matrix A7: Cost Calculation Pipeline (CR 601.2f — Base/Free × Tax × Reduction × Trinisphere)
  // ============================================================================
  const costSpells = [
    { name: 'Divination', generic: 2, color: 'blue', colored: 1, targetSeat2: false },
    { name: 'Lightning Strike', generic: 1, color: 'red', colored: 1, targetSeat2: true },
    { name: 'Harmonize', generic: 2, color: 'green', colored: 2, targetSeat2: false },
  ].filter((s) => hasAll(s.name))

  const baseCostModes = [
    { label: 'Printed', perm: null, free: false },
    ...(hasAll('Omniscience') ? [{ label: 'Omniscience', perm: 'Omniscience', free: true }] : []),
  ]

  const costTaxers = [
    { name: null, tax: 0 },
    { name: 'Thalia, Guardian of Thraben', tax: 1 },
    { name: 'Sphere of Resistance', tax: 1 },
    { name: 'Thorn of Amethyst', tax: 1 },
  ].filter((t) => !t.name || hasAll(t.name))

  const costReducers = [
    { name: null, red: 0 },
    { name: 'Baral, Chief of Compliance', red: 1 },
    { name: 'Goblin Electromancer', red: 1 },
    { name: 'Helm of Awakening', red: 1 },
  ].filter((r) => !r.name || hasAll(r.name))

  const costFloors = [
    { name: null, floor: 0 },
    ...(hasAll('Trinisphere') ? [{ name: 'Trinisphere', floor: 3 }] : []),
  ]

  for (const sp of costSpells) {
    for (const bm of baseCostModes) {
      for (const tx of costTaxers) {
        for (const rd of costReducers) {
          for (const fl of costFloors) {
            const baseColored = bm.free ? 0 : sp.colored
            const baseGen = bm.free ? 0 : sp.generic
            const genAfterMods = Math.max(0, baseGen + tx.tax - rd.red)
            const preFloorTotal = baseColored + genAfterMods
            const finalGeneric = fl.floor > preFloorTotal ? genAfterMods + (fl.floor - preFloorTotal) : genAfterMods
            const finalTotal = baseColored + finalGeneric

            const title = `CR 601.2f: ${sp.name} [${bm.label}] + ${tx.name ?? 'NoTax'} - ${rd.name ?? 'NoRed'} | ${fl.name ?? 'NoFloor'} => ${finalTotal} mana`
            const spec = {
              seats: [
                {
                  id: 1,
                  mana: { [sp.color]: baseColored, colorless: finalGeneric },
                  battlefield: [
                    ...(bm.perm ? [{ name: bm.perm, id: 'base-perm' }] : []),
                    ...(rd.name ? [{ name: rd.name, id: 'reducer' }] : []),
                  ],
                  hand: [{ name: sp.name, id: 'test-spell' }],
                },
                {
                  id: 2,
                  battlefield: [
                    ...(tx.name ? [{ name: tx.name, id: 'taxer' }] : []),
                    ...(fl.name ? [{ name: fl.name, id: 'floor' }] : []),
                  ],
                },
              ],
            }

            tasks.push({
              id: `A7:${title}`,
              tier: 'A',
              suite: 'A7-Cost-Calculation-Pipeline',
              title,
              reproSpec: spec,
              run: () => {
                const game = createMassBoardstate(cardMap, spec)
                const targets = sp.targetSeat2 ? { targetSeatId: 2 } : {}

                // If finalTotal > 0, verify 1 mana short is rejected!
                if (finalGeneric > 0) {
                  game.seat(1).manaCounters.colorless = finalGeneric - 1
                  const shortAttempt = game.castFromHand(1, 'test-spell', targets)
                  assert.equal(shortAttempt.ok, false, `${title}: should fail when 1 generic mana short`)
                  game.seat(1).manaCounters.colorless = finalGeneric
                }

                const exactAttempt = game.castFromHand(1, 'test-spell', targets)
                assert.equal(exactAttempt.ok, true, `${title}: exact mana failed: ${exactAttempt.error}`)
                const remMana = Object.values(game.seat(1).manaCounters).reduce((a, b) => a + b, 0)
                assert.equal(remMana, 0, `${title}: expected 0 mana remaining after exact payment, got ${remMana}`)
                game.drain()
                assertBoardInvariants(game, title)
              },
            })
          }
        }
      }
    }
  }

  // ============================================================================
  // Matrix A8: Stack Copy, Uncounterable Spells & Ward Wars (CR 707.10, 702.21)
  // ============================================================================
  const stackBurns = [
    { name: 'Shock', dmg: 2 },
    { name: 'Lightning Bolt', dmg: 3 },
    { name: 'Lightning Strike', dmg: 3 },
  ].filter((b) => hasAll(b.name))

  const stackCopiers = ['Fork', 'Twincast', 'Reverberate'].filter((c) => hasAll(c))
  const copyBoosters = [
    { name: null, mult: 1, add: 0 },
    ...(hasAll('Torbran, Thane of Red Fell') ? [{ name: 'Torbran, Thane of Red Fell', mult: 1, add: 2 }] : []),
    ...(hasAll('Furnace of Rath') ? [{ name: 'Furnace of Rath', mult: 2, add: 0 }] : []),
  ]

  for (const burn of stackBurns) {
    for (const copier of stackCopiers) {
      for (const boost of copyBoosters) {
        // Twincast copies blue/red; Fork turns copy red (important for Torbran!).
        const title = `Stack Copy: ${burn.name} × ${copier} × ${boost.name ?? 'NoBoost'}`
        const spec = {
          seats: [
            {
              id: 1,
              life: 30,
              battlefield: boost.name ? [{ name: boost.name, id: 'boost' }] : [],
              hand: [
                { name: burn.name, id: 'burn' },
                { name: copier, id: 'copier' },
              ],
            },
            { id: 2, life: 30 },
          ],
        }
        tasks.push({
          id: `A8a:${title}`,
          tier: 'A',
          suite: 'A8-Stack-Copy-And-Ward-Wars',
          title,
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const c1 = game.castFromHand(1, 'burn', { targetSeatId: 2 })
            assert.equal(c1.ok, true, c1.error)
            const burnStackId = game.state.stack.at(-1)?.id
            assert.ok(burnStackId)
            const c2 = game.castFromHand(1, 'copier', { stackObjectId: burnStackId })
            assert.equal(c2.ok, true, c2.error)
            // Resolve copier (default option keeps Seat 2 target) and resolve copy + original
            game.drain()
            const perHit = (burn.dmg + boost.add) * boost.mult
            assert.equal(game.lifeOf(2), 30 - perHit * 2, `${title}: expected ${perHit * 2} total damage`)
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // A8b: Uncounterable spells vs Counterspells + Ward Pay vs Decline
  const counterSpells = ['Counterspell', 'Cancel'].filter((c) => hasAll(c))
  if (hasAll('Abrupt Decay', 'Grizzly Bears')) {
    for (const cs of counterSpells) {
      const title = `Uncounterable Abrupt Decay vs ${cs}`
      const spec = {
        seats: [
          { id: 1, hand: [{ name: 'Abrupt Decay', id: 'decay' }] },
          { id: 2, battlefield: [{ name: 'Grizzly Bears', id: 'bear' }], hand: [{ name: cs, id: 'cs' }] },
        ],
      }
      tasks.push({
        id: `A8b:${title}`,
        tier: 'A',
        suite: 'A8-Stack-Copy-And-Ward-Wars',
        title,
        reproSpec: spec,
        run: () => {
          const game = createMassBoardstate(cardMap, spec)
          assert.equal(game.castFromHand(1, 'decay', { targetCardId: 'bear' }).ok, true)
          const decayStackId = game.state.stack.at(-1)?.id
          const csRes = game.castFromHand(2, 'cs', { stackObjectId: decayStackId })
          if (csRes.ok) {
            game.drain()
          } else {
            game.drain()
          }
          // Either way, Abrupt Decay cannot be countered and Grizzly Bears is destroyed!
          assert.equal(game.find('bear'), undefined, `${title}: Grizzly Bears must be destroyed by uncounterable Abrupt Decay`)
          assertBoardInvariants(game, title)
        },
      })
    }
  }

  if (hasAll('Coppercoat Vanguard', 'Thalia, Guardian of Thraben', 'Murder', 'Lightning Bolt')) {
    for (const killSpell of ['Murder', 'Lightning Bolt']) {
      for (const payWard of [true, false]) {
        const title = `Ward {1} (Coppercoat Vanguard -> Human) vs ${killSpell} [pay=${payWard}]`
        const spec = {
          seats: [
            { id: 1, hand: [{ name: killSpell, id: 'kill' }] },
            {
              id: 2,
              battlefield: [
                { name: 'Coppercoat Vanguard', id: 'vanguard' },
                { name: 'Thalia, Guardian of Thraben', id: 'human-target' },
              ],
            },
          ],
        }
        tasks.push({
          id: `A8c:${title}`,
          tier: 'A',
          suite: 'A8-Stack-Copy-And-Ward-Wars',
          title,
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const cRes = game.castFromHand(1, 'kill', { targetCardId: 'human-target' })
            assert.equal(cRes.ok, true, cRes.error)
            // Resolve Ward trigger (may use pendingWardPayment or effect-decision payCost)
            for (let g = 0; g < 20 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice || game.state.pendingWardPayment); g += 1) {
              if (game.state.pendingWardPayment) {
                resolveWardPayment(game.seats, game.state, 1, payWard)
              } else if (game.state.pendingKeywordChoice) {
                game.answer(game.state.pendingKeywordChoice.chooserSeatId, { value: payWard ? 'pay' : 'decline' })
              } else {
                game.resolve()
              }
            }
            game.sba()
            if (payWard) {
              assert.equal(game.find('human-target'), undefined, `${title}: paying Ward should allow ${killSpell} to destroy target`)
            } else {
              assert.ok(game.find('human-target'), `${title}: declining Ward should counter ${killSpell}`)
            }
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // ============================================================================
  // Matrix A9: Planeswalker & Battle Combat + SBAs (CR 306, 310, 510, 704.5i/v)
  // ============================================================================
  const pwBattleAttackers = [
    { name: 'Grizzly Bears', p: 2, strikes: 1, lifelink: false },
    { name: 'Vampire Nighthawk', p: 2, strikes: 1, lifelink: true },
    { name: 'Colossal Dreadmaw', p: 6, strikes: 1, lifelink: false },
    { name: 'Fencing Ace', p: 1, strikes: 2, lifelink: false },
  ].filter((a) => hasAll(a.name))

  const defendingObjectives = [
    { name: 'Jace Beleren', kind: 'pw', startCounters: 3 },
    { name: 'Chandra Nalaar', kind: 'pw', startCounters: 6 },
    { name: 'Invasion of Gobakhan // Lightshield Array', kind: 'battle', startCounters: 3 },
    { name: 'Invasion of Zendikar // Awakened Skyclave', kind: 'battle', startCounters: 3 },
  ].filter((d) => hasAll(d.name))

  const combatAnthems = [
    { name: null, bonus: 0 },
    ...(hasAll('Glorious Anthem') ? [{ name: 'Glorious Anthem', bonus: 1 }] : []),
  ]

  for (const atk of pwBattleAttackers) {
    for (const obj of defendingObjectives) {
      for (const anth of combatAnthems) {
        const hitPerStrike = atk.p + anth.bonus
        const totalDmg = hitPerStrike * atk.strikes
        const title = `${atk.name}${anth.name ? '+Anthem' : ''} (${totalDmg} dmg) -> ${obj.kind.toUpperCase()} ${obj.name} (${obj.startCounters})`
        const spec = {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [
                { name: atk.name, id: 'atk' },
                ...(anth.name ? [{ name: anth.name, id: 'anth' }] : []),
                ...(obj.kind === 'battle'
                  ? [{ name: obj.name, id: 'objective', defenseCounters: obj.startCounters, battleProtectorSeatId: 2 }]
                  : []),
              ],
            },
            {
              id: 2,
              life: 20,
              battlefield: obj.kind === 'pw' ? [{ name: obj.name, id: 'objective', loyalty: obj.startCounters }] : [],
            },
          ],
        }
        tasks.push({
          id: `A9:${title}`,
          tier: 'A',
          suite: 'A9-Planeswalker-And-Battle-Combat',
          title,
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            game.attack(['atk'], 1, 2, 'objective')
            game.runTo('declareBlockers')
            game.settleBlocks()
            if (atk.strikes === 2) {
              game.dealCombatDamage('firstStrikeDamage')
              game.drain()
            }
            // If objective already died on first strike, regular combat damage deals 0
            const survivedFirst = Boolean(game.find('objective'))
            const actualStrikesLanded = atk.strikes === 2 && !survivedFirst ? 1 : atk.strikes
            if (game.state.step !== 'combatDamage' || !game.state.damageResolved) {
              game.dealCombatDamage('combatDamage')
              game.drain()
            }
            game.sba()

            const expectedRemaining = Math.max(0, obj.startCounters - hitPerStrike * actualStrikesLanded)
            if (expectedRemaining === 0) {
              if (obj.kind === 'pw') {
                assert.equal(game.find('objective'), undefined, `${title}: 0-loyalty planeswalker must leave battlefield`)
                assert.ok(game.seat(2).graveyardCards.some((c) => c.id === 'objective'))
              } else {
                // Defeated Siege either exiled/transformed via castOffer decline or sits at 0 defeated
                const onBf = game.find('objective')
                const inExileOrTransformed = game.seat(1).exileCards.some((c) => c.id === 'objective')
                  || onBf?.isTransformed === true
                  || (onBf?.defenseCounters ?? 0) === 0
                assert.ok(inExileOrTransformed, `${title}: Battle at 0 defense should defeat/exile/transform`)
              }
            } else {
              const liveObj = game.find('objective')
              assert.ok(liveObj, `${title}: objective with ${expectedRemaining} counters remaining should survive`)
              const rem = obj.kind === 'pw' ? liveObj.numberCounter : liveObj.defenseCounters
              assert.equal(rem, expectedRemaining, `${title}: expected ${expectedRemaining} counters left, got ${rem}`)
            }

            const expectedLife1 = 20 + (atk.lifelink ? hitPerStrike * actualStrikesLanded : 0)
            assert.equal(game.lifeOf(1), expectedLife1, `${title}: lifelink on ${obj.kind} expected ${expectedLife1}, got ${game.lifeOf(1)}`)
            assert.equal(game.lifeOf(2), 20, `${title}: player life should remain 20 when ${obj.kind} is attacked`)
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // ============================================================================
  // Matrix A10: Linked-Exile Return Chains & Flicker LKI Reset (CR 610.3, 400.7)
  // ============================================================================
  const exileRings = ['Banishing Light', 'Oblivion Ring', 'Detention Sphere'].filter((n) => hasAll(n))
  const ringRemovers = ['Disenchant', 'Naturalize'].filter((n) => hasAll(n))
  const ringTargets = [
    { label: 'PlainBear', isToken: false, counters: 0 },
    { label: 'CounteredBear(+3)', isToken: false, counters: 3 },
    { label: 'SoldierToken', isToken: true, counters: 0 },
  ]

  if (hasAll('Grizzly Bears', 'Raise the Alarm')) {
    for (const ring of exileRings) {
      for (const rem of ringRemovers) {
        for (const rt of ringTargets) {
          const title = `CR 610.3 Linked Exile: ${ring} -> ${rt.label} -> ${rem}`
          const spec = {
            seats: [
              { id: 1, hand: [{ name: ring, id: 'ring' }, { name: rem, id: 'rem' }] },
              {
                id: 2,
                battlefield: rt.isToken ? [] : [{ name: 'Grizzly Bears', id: 'victim', plusOneCounters: rt.counters }],
                hand: rt.isToken ? [{ name: 'Raise the Alarm', id: 'mk-tok' }] : [],
              },
            ],
          }
          tasks.push({
            id: `A10a:${title}`,
            tier: 'A',
            suite: 'A10-Linked-Exile-And-Flicker',
            title,
            reproSpec: spec,
            run: () => {
              const game = createMassBoardstate(cardMap, spec)
              let victimId = 'victim'
              if (rt.isToken) {
                game.state.prioritySeatId = 2
                assert.equal(game.castFromHand(2, 'mk-tok').ok, true)
                game.drain()
                victimId = game.seat(2).battlefieldCards.find((c) => c.isToken)?.id
                assert.ok(victimId)
              }
              const cRing = game.castFromHand(1, 'ring')
              assert.equal(cRing.ok, true, cRing.error)
              game.drain([victimId])
              assert.equal(game.find(victimId), undefined, `${title}: ${victimId} should be exiled by ${ring}`)

              // Destroy the ring -> nontoken returns as a fresh object (0 counters!), token does NOT return!
              const cRem = game.castFromHand(1, 'rem', { targetCardId: 'ring' })
              assert.equal(cRem.ok, true, cRem.error)
              game.drain()
              game.sba()

              const returned = game.find(victimId)
              if (rt.isToken) {
                assert.equal(returned, undefined, `${title}: exiled token must cease to exist and never return`)
              } else {
                assert.ok(returned, `${title}: nontoken victim must return when ${ring} leaves`)
                assert.equal(returned.plusOneCounters ?? 0, 0, `${title}: CR 400.7 returned permanent must reset counters to 0`)
              }
              assertBoardInvariants(game, title)
            },
          })
        }
      }
    }
  }

  const flickers = ['Cloudshift', 'Ephemerate'].filter((n) => hasAll(n))
  const flickerTargets = [
    { name: 'Serra Angel', draws: 0, life: 0 },
    { name: 'Elvish Visionary', draws: 1, life: 0 },
    { name: 'Kitchen Finks', draws: 0, life: 2 },
  ].filter((t) => hasAll(t.name))
  const panharmonicons = [
    { name: null, mult: 1 },
    ...(hasAll('Panharmonicon') ? [{ name: 'Panharmonicon', mult: 2 }] : []),
  ]

  for (const fl of flickers) {
    for (const ft of flickerTargets) {
      for (const pan of panharmonicons) {
        const title = `CR 400.7 Flicker: ${fl} on ${ft.name} (tapped, 2 dmg, +2c) × ${pan.name ?? 'NoPan'}`
        const spec = {
          seats: [
            {
              id: 1,
              life: 20,
              battlefield: [
                { name: ft.name, id: 'ft', tapped: true, plusOneCounters: 2, extra: { damageMarked: 1 } },
                ...(pan.name ? [{ name: pan.name, id: 'pan' }] : []),
              ],
              hand: [{ name: fl, id: 'fl' }],
            },
            { id: 2, life: 20 },
          ],
        }
        tasks.push({
          id: `A10b:${title}`,
          tier: 'A',
          suite: 'A10-Linked-Exile-And-Flicker',
          title,
          reproSpec: spec,
          run: () => {
            const game = createMassBoardstate(cardMap, spec)
            const cRes = game.castFromHand(1, 'fl', { targetCardId: 'ft' })
            assert.equal(cRes.ok, true, cRes.error)
            game.drain()
            const after = game.find('ft')
            assert.ok(after, `${title}: flickered creature must be back on battlefield`)
            assert.equal(after.plusOneCounters ?? 0, 0, `${title}: flickered creature must shed +1/+1 counters`)
            assert.equal(after.damageMarked ?? 0, 0, `${title}: flickered creature must shed marked damage`)
            assert.equal(after.rotation ?? 0, 0, `${title}: flickered creature must enter untapped`)
            assert.equal(game.seat(1).handCards.length, ft.draws * pan.mult, `${title}: expected ${ft.draws * pan.mult} ETB draws`)
            assert.equal(game.lifeOf(1), 20 + ft.life * pan.mult, `${title}: expected ${20 + ft.life * pan.mult} life`)
            assertBoardInvariants(game, title)
          },
        })
      }
    }
  }

  // ============================================================================
  // Matrix A11: Counter Enhancers × Token Doublers × Proliferate Chains
  // ============================================================================
  const a11CounterMods = [
    { name: null, apply: (n) => n },
    { name: 'Hardened Scales', apply: (n) => n + 1 },
    { name: 'Winding Constrictor', apply: (n) => n + 1 },
    { name: 'Branching Evolution', apply: (n) => n * 2 },
    { name: 'Doubling Season', apply: (n) => n * 2, doublesTokens: true },
    { name: 'Vorinclex, Monstrous Raider', apply: (n) => n * 2 },
  ].filter((m) => !m.name || hasAll(m.name))

  const a11TokenMods = [
    { name: null, mult: 1 },
    { name: 'Anointed Procession', mult: 2 },
    { name: 'Parallel Lives', mult: 2 },
  ].filter((m) => !m.name || hasAll(m.name))

  const proliferateSpells = ['Contentious Plan', 'Experimental Augury'].filter((n) => hasAll(n))

  if (hasAll('Grizzly Bears', "Basri's Solidarity", 'Raise the Alarm')) {
    for (const cm of a11CounterMods) {
      for (const tm of a11TokenMods) {
        for (const prolif of proliferateSpells) {
          const tokMult = tm.mult * (cm.doublesTokens ? 2 : 1)
          const expectedTokens = 2 * tokMult
          const countersAfterBasri = cm.apply(1)
          const countersAfterProlif = countersAfterBasri + cm.apply(1)
          const title = `${cm.name ?? 'NoCounterMod'} × ${tm.name ?? 'NoTokenMod'} × RaiseTheAlarm(${expectedTokens}t) + Basri + ${prolif}(=>${countersAfterProlif}c)`
          const spec = {
            seats: [
              {
                id: 1,
                battlefield: [
                  { name: 'Grizzly Bears', id: 'bear' },
                  ...(cm.name ? [{ name: cm.name, id: 'cm' }] : []),
                  ...(tm.name ? [{ name: tm.name, id: 'tm' }] : []),
                ],
                hand: [
                  { name: 'Raise the Alarm', id: 'rta' },
                  { name: "Basri's Solidarity", id: 'basri' },
                  { name: prolif, id: 'prolif' },
                ],
              },
              { id: 2 },
            ],
          }
          tasks.push({
            id: `A11:${title}`,
            tier: 'A',
            suite: 'A11-Counter-And-Token-Chains',
            title,
            reproSpec: spec,
            run: () => {
              const game = createMassBoardstate(cardMap, spec)
              assert.equal(game.castFromHand(1, 'rta').ok, true)
              game.drain()
              const tokens = game.seat(1).battlefieldCards.filter((c) => c.isToken)
              assert.equal(tokens.length, expectedTokens, `${title}: expected ${expectedTokens} tokens, got ${tokens.length}`)

              assert.equal(game.castFromHand(1, 'basri').ok, true)
              game.drain()
              assert.equal(game.find('bear')?.plusOneCounters ?? 0, countersAfterBasri, `${title}: Basri counter mismatch`)

              assert.equal(game.castFromHand(1, 'prolif').ok, true)
              // Choose 'bear' when Proliferate asks which permanents/players to proliferate!
              for (let g = 0; g < 30 && (game.state.stack.length > 0 || game.state.pendingKeywordChoice); g += 1) {
                const ch = game.state.pendingKeywordChoice
                if (ch?.decision?.type === 'chooseObjects') {
                  const opts = ch.decision.options ?? []
                  const bearOpt = opts.find((o) => (o.value ?? o.id) === 'bear')
                  const pick = bearOpt ? ['bear'] : opts.slice(0, Math.max(1, ch.decision.min ?? 0)).map((o) => o.value ?? o.id)
                  game.answer(ch.chooserSeatId, { values: pick, cardIds: pick })
                } else {
                  game.drain()
                }
              }
              assert.equal(game.find('bear')?.plusOneCounters ?? 0, countersAfterProlif, `${title}: Proliferate counter mismatch`)
              assertBoardInvariants(game, title)
            },
          })
        }
      }
    }
  }

  tasks.push(...buildWave5TierAMatrices(catalog))
  tasks.push(...buildWave6TierAArenas(catalog))
  tasks.push(...buildWave7TierAArenas(catalog))
  tasks.push(...buildWave8TierAArenas(catalog))
  tasks.push(...buildWave9TierAArenas(catalog))
  tasks.push(...buildWave10TierAArenas(catalog))
  return tasks
}

function castCommanderCheck(game, seatId, cmdCard) {
  game.refresh()
  game.state.prioritySeatId = seatId
  return castSpell(
    game.seats,
    game.state,
    seatId,
    cmdCard.id,
    getCardSpellDefinition(cmdCard),
    {},
    getBattlefieldTriggeredAbilities,
    { sourceZone: 'commander' },
  )
}
