// Tier A: Combinatorial Multi-Card Interaction Matrices (CR 613, 614, 616, 603.10a, 510, 702).
// Cross-multiplies pools of complex cards across interacting subsystems and verifies exact CR invariants.

import assert from 'node:assert/strict'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../../server/card-rules.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'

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
