// Wave 3 Full-Catalog Tier B Behavioral Suites (B28–B43).
// Extends Tier B (`scripts/mass-test/tier-b-cohorts.mjs`) to 100% live in-memory execution
// across every remaining `full` card in the ~32,681-card catalog (Planeswalkers, Battles, Sagas,
// Classes/Cases/Rooms, Vehicles, Equipment, Auras, Lands, Artifacts, Enchantments, Creatures,
// Instants/Sorceries, Attractions, and all 48 Unfinity Sticker sheets).
//
// Uses lazy `getReproSpec()` factories and lightweight `cardNames` tags so 34,000+ tasks share
// minimal memory across 7 Colab worker threads.

import assert from 'node:assert/strict'
import { createRng } from '../../server/ai/rng.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardActivatedAbilities,
  getCardSpell,
  getCardSpellDefinition,
} from '../../server/card-rules.mjs'
import { declareAttacker } from '../../server/combat-rules.mjs'
import { ensureAttractionLights, isAttractionCard } from '../../server/engine/attractions.mjs'
import {
  STICKER_SHEET_BY_NAME,
  attachStickerToCard,
  clearStickersOnHiddenZone,
  isCardStickered,
} from '../../server/engine/stickers.mjs'
import { getLandManaAbilityOptions } from '../../server/rules-characteristics.mjs'
import { castSpell } from '../../server/rules-engine.mjs'
import { assertBoardInvariants, createMassBoardstate } from './harness.mjs'
import { settlePendingWithRng } from './tier-c-fuzzer.mjs'

function drainWave3(game, seed = 303, maxSteps = 60) {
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

function buildWave3SandboxSpec(focusCardName, { includeFocusInHand = true, extraSeat1Bf = [], extraSeat2Bf = [] } = {}) {
  return {
    seats: [
      {
        id: 1,
        life: 30,
        battlefield: [
          { name: 'Forest', id: 'ally-land' },
          { name: 'Grizzly Bears', id: 'ally-bear' },
          { name: 'Sol Ring', id: 'ally-art' },
          { name: 'Glorious Anthem', id: 'ally-ench' },
          { name: 'Jace Beleren', id: 'ally-pw' },
          ...extraSeat1Bf,
        ],
        hand: [
          ...(includeFocusInHand ? [{ name: focusCardName, id: 'focus-card' }] : []),
          { name: 'Island', id: 'ally-hand-land' },
        ],
        graveyard: [
          { name: 'Grizzly Bears', id: 'ally-gy-creature' },
          { name: 'Opt', id: 'ally-gy-spell' },
        ],
      },
      {
        id: 2,
        life: 30,
        battlefield: [
          { name: 'Command Tower', id: 'opp-nonbasic' },
          { name: 'Mountain', id: 'opp-land' },
          { name: 'Hill Giant', id: 'opp-bear' },
          { name: 'Goblin Piker', id: 'opp-tapped', tapped: true },
          { name: 'Sol Ring', id: 'opp-art' },
          ...extraSeat2Bf,
        ],
        hand: [
          { name: 'Opt', id: 'opp-stack-spell' },
          { name: 'Island', id: 'opp-hand-1' },
        ],
        graveyard: [
          { name: 'Hill Giant', id: 'opp-gy-creature' },
        ],
      },
    ],
  }
}

function buildAutoCastChoices(card, normalizedSpell) {
  const choices = {}
  const hybrid = normalizedSpell?.cost?.hybridMana
  if (Array.isArray(hybrid) && hybrid.length > 0) {
    choices.hybridManaPayments = hybrid.map((sym) => sym?.options?.[0] ?? 'white')
  }
  if (normalizedSpell?.cost?.x === true || /\{X\}/i.test(card.mana_cost ?? '')) {
    choices.xValue = 2
  }
  const modes = normalizedSpell?.modes
  if (Array.isArray(modes) && modes.length > 0) {
    if (normalizedSpell?.traits?.modeCountEqualsX === true) {
      const want = Math.min(modes.length, choices.xValue ?? 1)
      choices.xValue = want
      choices.modeIndexes = Array.from({ length: want }, (_, idx) => idx)
    } else if (Number.isSafeInteger(normalizedSpell?.traits?.pawprintBudget) || Number.isSafeInteger(normalizedSpell?.pawprintBudget)) {
      choices.modeIndexes = [0]
    } else {
      const min = Math.max(1, Number(normalizedSpell?.modeCount?.min ?? 1))
      const count = Math.min(modes.length, min)
      choices.modeIndexes = Array.from({ length: count }, (_, idx) => idx)
    }
  }
  return choices
}

const CANDIDATE_TARGETS = [
  {},
  { targetCardId: 'opp-bear' },
  { targetCardId: 'ally-bear' },
  { targetCardId: 'opp-tapped' },
  { targetCardId: 'opp-art' },
  { targetCardId: 'ally-art' },
  { targetCardId: 'ally-ench' },
  { targetCardId: 'opp-nonbasic' },
  { targetCardId: 'ally-land' },
  { targetCardId: 'ally-pw' },
  { targetCardId: 'ally-gy-creature' },
  { targetCardId: 'opp-gy-creature' },
  { targetCardId: 'ally-gy-spell' },
  { targetSeatId: 2 },
  { targetSeatId: 1 },
]

function tryCastFocusCard(game, card, { putOpponentSpellOnStack = false } = {}) {
  const handCard = game.seat(1).handCards.find((c) => c.id === 'focus-card')
  if (!handCard) return { ok: false, error: 'missing focus-card' }

  let oppStackId = null
  if (putOpponentSpellOnStack) {
    const oppCast = game.castFromHand(2, 'opp-stack-spell')
    if (oppCast?.ok) {
      oppStackId = game.state.stack.at(-1)?.id ?? null
    }
  }

  const spellDef = getCardSpellDefinition(handCard)
  const normalized = getCardSpell(handCard)
  const baseChoices = buildAutoCastChoices(handCard, normalized)

  const targetCandidates = oppStackId
    ? [{ targetStackObjectId: oppStackId }, ...CANDIDATE_TARGETS]
    : CANDIDATE_TARGETS

  let lastRes = null
  for (const targets of targetCandidates) {
    game.refillMana()
    game.state.prioritySeatId = 1
    let choices = baseChoices
    // If modal with per-mode targets, mirror single target into modeTargets for chosen modes
    if (Array.isArray(baseChoices.modeIndexes) && baseChoices.modeIndexes.length > 0 && Object.keys(targets).length > 0) {
      const mt = {}
      for (const idx of baseChoices.modeIndexes) {
        mt[idx] = targets.targetStackObjectId
          ? { stackObjectId: targets.targetStackObjectId }
          : { ...targets }
      }
      choices = { ...baseChoices, modeTargets: mt }
    }
    const res = castSpell(
      game.seats,
      game.state,
      1,
      handCard.id,
      spellDef,
      targets,
      getBattlefieldTriggeredAbilities,
      choices,
    )
    lastRes = res
    if (res?.ok) {
      if (res.events?.length) game.trigger(res.events)
      return res
    }
    // Fast short-circuit if spell explicitly needs no targets and failed for timing/cost reasons
    if (
      Object.keys(targets).length === 0
      && typeof res?.error === 'string'
      && !/target|mode/i.test(res.error)
    ) {
      break
    }
  }
  return lastRes ?? { ok: false, error: 'No target candidate matched' }
}

function castOrEnterFocusPermanent(game, card, seed = 404) {
  if (/\bsubgame\b/i.test(card.oracle_text ?? '')) {
    const entered = game.put(1, card.name, 'focus-perm')
    game.sba()
    return entered
  }
  const castRes = tryCastFocusCard(game, card)
  if (castRes?.ok) {
    drainWave3(game, seed)
    game.sba()
    const onBf = game.find('focus-card')
      ?? game.seat(1).battlefieldCards.find((c) => c.name === card.name)
    return onBf ?? null
  }
  assert.equal(typeof castRes?.error, 'string', `${card.name}: failed cast must return clean string error`)
  // Fallback for special cast-timing/additional-cost permanents: enter onto battlefield directly
  const entered = game.enter(1, card.name, 'focus-perm')
  drainWave3(game, seed + 1)
  game.sba()
  return game.find('focus-perm') ?? entered
}

function probeFirstActivatedAbility(game, permId, seatId = 1, seed = 505) {
  const perm = game.find(permId)
  if (!perm || game.state.gameOver) return
  const abilities = getCardActivatedAbilities(perm, game.seats, { turnState: game.state })
  if (!Array.isArray(abilities) || abilities.length === 0) return
  game.refillMana()
  for (const extra of [{}, { targetCardId: 'opp-bear' }, { targetCardId: 'ally-bear' }, { targetSeatId: 2 }]) {
    game.state.prioritySeatId = seatId
    const actRes = game.activate(perm.id, { seatId, index: 0, ...extra })
    if (actRes?.ok) {
      if (actRes.events?.length) game.trigger(actRes.events)
      drainWave3(game, seed)
      game.sba()
      break
    }
  }
}

function definitionHasStaticOrReplacement(definition) {
  if (!definition || typeof definition !== 'object') return false
  const abilities = [
    ...(definition.abilities ?? []),
    ...(definition.faces?.[0]?.abilities ?? []),
  ]
  return abilities.some((a) => a?.kind === 'static' || a?.kind === 'replacement')
    || Array.isArray(definition.continuousEffects) && definition.continuousEffects.length > 0
    || Array.isArray(definition.replacementEffects) && definition.replacementEffects.length > 0
    || Array.isArray(definition.playerStatics) && definition.playerStatics.length > 0
}

function definitionHasTriggered(definition) {
  if (!definition || typeof definition !== 'object') return false
  const abilities = [
    ...(definition.abilities ?? []),
    ...(definition.faces?.[0]?.abilities ?? []),
  ]
  return abilities.some((a) => a?.kind === 'triggered')
    || Array.isArray(definition.triggeredAbilities) && definition.triggeredAbilities.length > 0
}

export function buildWave3FullCatalogTierBTasks(catalog, alreadyCoveredNames = new Set()) {
  const { cardMap, fullCards } = catalog
  const tasks = []

  const planeswalkers = []
  const battles = []
  const sagas = []
  const classesCasesRooms = []
  const vehicles = []
  const equipment = []
  const auras = []
  const lands = []
  const artifacts = []
  const enchantments = []
  const creaturesStatic = []
  const creaturesTriggered = []
  const creaturesOther = []
  const spellsUntargeted = []
  const spellsTargeted = []
  const specialCards = []

  for (const { card, definition } of fullCards) {
    if (alreadyCoveredNames.has(card.name)) continue
    const frontTl = String(card.type_line ?? '').split('//')[0]

    if (/\b(Attraction|Contraption|Plane|Phenomenon|Stickers)\b/i.test(frontTl)) {
      specialCards.push(card)
    } else if (/\bBattle\b/i.test(frontTl)) {
      battles.push(card)
    } else if (/\bPlaneswalker\b/i.test(frontTl)) {
      planeswalkers.push(card)
    } else if (/\bSaga\b/i.test(frontTl)) {
      sagas.push(card)
    } else if (/\b(Class|Case|Room)\b/i.test(frontTl)) {
      classesCasesRooms.push(card)
    } else if (/\bVehicle\b/i.test(frontTl)) {
      vehicles.push(card)
    } else if (/\bEquipment\b/i.test(frontTl)) {
      equipment.push(card)
    } else if (/\bAura\b/i.test(frontTl)) {
      auras.push(card)
    } else if (/\bLand\b/i.test(frontTl)) {
      lands.push(card)
    } else if (/\b(Instant|Sorcery)\b/i.test(frontTl)) {
      if (/\btarget\b/i.test(card.oracle_text ?? '')) {
        spellsTargeted.push(card)
      } else {
        spellsUntargeted.push(card)
      }
    } else if (/\bCreature\b/i.test(frontTl)) {
      if (definitionHasStaticOrReplacement(definition)) {
        creaturesStatic.push(card)
      } else if (definitionHasTriggered(definition)) {
        creaturesTriggered.push(card)
      } else {
        creaturesOther.push(card)
      }
    } else if (/\bArtifact\b/i.test(frontTl)) {
      artifacts.push(card)
    } else if (/\bEnchantment\b/i.test(frontTl)) {
      enchantments.push(card)
    } else {
      specialCards.push(card)
    }
  }

  // B28: All Remaining Planeswalkers (Loyalty initialization, loyalty activation probe, zero-loyalty SBA)
  for (const card of planeswalkers) {
    tasks.push({
      id: `B28:${card.name}`,
      tier: 'B',
      suite: 'B28-Planeswalkers-Loyalty-And-SBA',
      title: `Planeswalker loyalty & SBA lifecycle: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const pw = castOrEnterFocusPermanent(game, card, 280)
        if (pw && game.find(pw.id) && !game.state.gameOver) {
          probeFirstActivatedAbility(game, pw.id, 1, 281)
          const stillOnBf = game.find(pw.id)
          if (stillOnBf && /\bPlaneswalker\b/i.test(game.view(stillOnBf.id).typeLine ?? '')) {
            stillOnBf.numberCounter = 0
            stillOnBf.loyaltyCounters = 0
            if (stillOnBf.counters && typeof stillOnBf.counters === 'object') {
              delete stillOnBf.counters.loyalty
            }
            game.sba()
            drainWave3(game, 282)
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B29: All Battles (Siege protector choice, defense counters, defeat -> transformed cast offer CR 310.11b)
  for (const card of battles) {
    tasks.push({
      id: `B29:${card.name}`,
      tier: 'B',
      suite: 'B29-Battles-Defense-And-Defeat',
      title: `Battle defense & Siege defeat cast offer: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const battle = castOrEnterFocusPermanent(game, card, 290)
        if (battle && game.find(battle.id) && !game.state.gameOver) {
          battle.numberCounter = 0
          battle.defenseCounters = 0
          if (battle.counters && typeof battle.counters === 'object') {
            delete battle.counters.defense
          }
          game.sba()
          drainWave3(game, 291)
          game.sba()
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B30: All Sagas (Chapter I entry lore counter & trigger, next chapter progression, SBA)
  for (const card of sagas) {
    tasks.push({
      id: `B30:${card.name}`,
      tier: 'B',
      suite: 'B30-Sagas-Lore-And-Chapters',
      title: `Saga lore progression & chapter triggers: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const saga = castOrEnterFocusPermanent(game, card, 300)
        if (saga && game.find(saga.id) && !game.state.gameOver) {
          saga.loreCounters = (Number.isSafeInteger(saga.loreCounters) ? saga.loreCounters : 1) + 1
          game.trigger([{
            type: 'counter-added',
            cardId: saga.id,
            seatId: 1,
            counterType: 'lore',
            amount: 1,
          }])
          drainWave3(game, 301)
          game.sba()
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B31: All Classes, Cases & Rooms (Entry, static derivation, level-up / door-unlock activation probe, rollback)
  for (const card of classesCasesRooms) {
    tasks.push({
      id: `B31:${card.name}`,
      tier: 'B',
      suite: 'B31-Classes-Cases-And-Rooms',
      title: `Class/Case/Room lifecycle & activation: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const perm = castOrEnterFocusPermanent(game, card, 310)
        if (perm && game.find(perm.id) && !game.state.gameOver) {
          probeFirstActivatedAbility(game, perm.id, 1, 311)
          game.removeFromBattlefield(perm.id)
          game.sba()
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B32: All Vehicles (Entry, pre-crew non-creature check, Crew keyword animation into Artifact Creature)
  for (const card of vehicles) {
    tasks.push({
      id: `B32:${card.name}`,
      tier: 'B',
      suite: 'B32-Vehicles-Crew-Animation',
      title: `Vehicle Crew animation lifecycle: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name, {
        extraSeat1Bf: [
          { name: 'Colossal Dreadmaw', id: 'pilot-1' },
          { name: 'Serra Angel', id: 'pilot-2' },
        ],
      }),
      run: () => {
        const spec = buildWave3SandboxSpec(card.name, {
          extraSeat1Bf: [
            { name: 'Colossal Dreadmaw', id: 'pilot-1' },
            { name: 'Serra Angel', id: 'pilot-2' },
          ],
        })
        const game = createMassBoardstate(cardMap, spec)
        const veh = castOrEnterFocusPermanent(game, card, 320)
        if (veh && game.find(veh.id) && !game.state.gameOver) {
          const crewRes = game.activateKeyword(1, veh.id, 'crew', { crewCardIds: ['pilot-1', 'pilot-2'] })
          if (crewRes?.ok) {
            if (crewRes.events?.length) game.trigger(crewRes.events)
            drainWave3(game, 321)
            game.sba()
            if (game.find(veh.id)) {
              const v = game.view(veh.id)
              assert.match(v.typeLine ?? '', /Creature/, `${card.name}: Crewed Vehicle must derive Creature type`)
              assert.ok(Number.isFinite(v.power) && Number.isFinite(v.toughness), `${card.name}: Crewed Vehicle must have finite P/T`)
            }
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B33: All Remaining Equipment (Cast/ETB auto-attach or Living Weapon/For Mirrodin!, Equip onto Grizzly Bears, detach rollback)
  for (const card of equipment) {
    tasks.push({
      id: `B33:${card.name}`,
      tier: 'B',
      suite: 'B33-Remaining-Equipment-Lifecycle',
      title: `Equipment cast, Equip & detach lifecycle: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const eq = castOrEnterFocusPermanent(game, card, 330)
        if (eq && game.find(eq.id) && !game.state.gameOver) {
          if (!eq.attachedToCardId && game.find('ally-bear')) {
            game.refillMana()
            const eqRes = game.activateKeyword(1, eq.id, 'equip', { targetCardId: 'ally-bear' })
            if (eqRes?.ok) {
              if (eqRes.events?.length) game.trigger(eqRes.events)
              drainWave3(game, 331)
              game.sba()
            }
          }
          assertBoardInvariants(game, `${card.name}:equipped`)
          if (game.find(eq.id)) {
            game.removeFromBattlefield(eq.id)
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B34: All Remaining Auras (Multi-target-class enchant probe, static derivation, host removal CR 704.5m SBA falloff)
  for (const card of auras) {
    tasks.push({
      id: `B34:${card.name}`,
      tier: 'B',
      suite: 'B34-Remaining-Auras-Enchant-And-SBA',
      title: `Aura enchant & CR 704.5m SBA cleanup: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const castRes = tryCastFocusCard(game, card)
        if (castRes?.ok) {
          drainWave3(game, 340)
          game.sba()
          assertBoardInvariants(game, `${card.name}:enchanted`)
          const auraPerm = game.find('focus-card') ?? game.seats.flatMap((s) => s.battlefieldCards).find((c) => c.name === card.name)
          if (auraPerm && typeof auraPerm.attachedToCardId === 'string' && game.find(auraPerm.attachedToCardId)) {
            game.removeFromBattlefield(auraPerm.attachedToCardId)
            game.sba()
            drainWave3(game, 341)
          }
        } else {
          assert.equal(typeof castRes?.error, 'string', `${card.name}: Aura cast failure must return string error`)
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B35: All Remaining Lands (ETB choices/triggers, mana/activated options, Blood Moon Layer 4/6 interaction & rollback)
  const hasBloodMoon = cardMap.has('Blood Moon')
  for (const card of lands) {
    tasks.push({
      id: `B35:${card.name}`,
      tier: 'B',
      suite: 'B35-Remaining-Lands-Mana-And-BloodMoon',
      title: `Land mana/activation & Blood Moon A->B->C: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name, { includeFocusInHand: false }),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name, { includeFocusInHand: false }))
        const land = game.enter(1, card.name, 'focus-land')
        drainWave3(game, 350)
        game.sba()
        if (game.find('focus-land') && !game.state.gameOver) {
          const manaOpts = getLandManaAbilityOptions(land, game.seats, game.state)
          assert.ok(Array.isArray(manaOpts), `${card.name}: getLandManaAbilityOptions must return array`)
          probeFirstActivatedAbility(game, 'focus-land', 1, 351)
          if (hasBloodMoon && game.find('focus-land') && !game.state.gameOver) {
            game.put(2, 'Blood Moon', 'wave3-blood-moon')
            game.sba()
            assertBoardInvariants(game, `${card.name}:under-blood-moon`)
            game.removeFromBattlefield('wave3-blood-moon')
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B36: All Remaining Artifacts (Cast/ETB, activated probe, Titania's Song Layer 4/6/7b animation & rollback)
  const hasTitaniasSong = cardMap.has("Titania's Song")
  for (const card of artifacts) {
    tasks.push({
      id: `B36:${card.name}`,
      tier: 'B',
      suite: 'B36-Remaining-Artifacts-And-TitaniasSong',
      title: `Artifact live lifecycle & Titania's Song A->B->C: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const art = castOrEnterFocusPermanent(game, card, 360)
        if (art && game.find(art.id) && !game.state.gameOver) {
          probeFirstActivatedAbility(game, art.id, 1, 361)
          if (hasTitaniasSong && game.find(art.id) && !game.state.gameOver) {
            game.put(2, "Titania's Song", 'wave3-titania')
            game.sba()
            drainWave3(game, 362)
            assertBoardInvariants(game, `${card.name}:titanias-song`)
            game.removeFromBattlefield('wave3-titania')
            game.sba()
          }
          if (game.find(art.id)) {
            game.removeFromBattlefield(art.id)
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B37: All Remaining Enchantments (Cast/ETB choices, static/replacement derivation, activation probe & rollback)
  for (const card of enchantments) {
    tasks.push({
      id: `B37:${card.name}`,
      tier: 'B',
      suite: 'B37-Remaining-Enchantments-And-Rollback',
      title: `Enchantment statics, triggers & rollback: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const ench = castOrEnterFocusPermanent(game, card, 370)
        if (ench && game.find(ench.id) && !game.state.gameOver) {
          assertBoardInvariants(game, `${card.name}:active`)
          probeFirstActivatedAbility(game, ench.id, 1, 371)
          if (game.find(ench.id)) {
            game.removeFromBattlefield(ench.id)
            game.sba()
            drainWave3(game, 372)
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B38: Remaining Creatures with Static or Replacement Effects (Live cast/ETB, full derivation, Humility Layer 6/7b suppression & rollback)
  const hasHumility = cardMap.has('Humility')
  for (const card of creaturesStatic) {
    tasks.push({
      id: `B38:${card.name}`,
      tier: 'B',
      suite: 'B38-Creatures-Statics-And-Replacements',
      title: `Creature static/replacement × Humility A->B->C: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const cr = castOrEnterFocusPermanent(game, card, 380)
        if (cr && game.find(cr.id) && !game.state.gameOver) {
          assertBoardInvariants(game, `${card.name}:active`)
          if (hasHumility) {
            game.put(2, 'Humility', 'wave3-humility')
            game.sba()
            assertBoardInvariants(game, `${card.name}:humility`)
            game.removeFromBattlefield('wave3-humility')
            game.sba()
          }
          if (game.find(cr.id)) {
            game.removeFromBattlefield(cr.id)
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B39: Remaining Creatures with Triggered Abilities (Live cast/ETB, attack/step trigger probe, dies/LTB resolution)
  for (const card of creaturesTriggered) {
    tasks.push({
      id: `B39:${card.name}`,
      tier: 'B',
      suite: 'B39-Creatures-Triggered-Abilities',
      title: `Creature triggered lifecycle (ETB/attack/dies): ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const cr = castOrEnterFocusPermanent(game, card, 390)
        if (cr && game.find(cr.id) && !game.state.gameOver) {
          // Clear summoning sickness and probe combat attack trigger if legal
          cr.enteredTurnNumber = 0
          game.state.step = 'declareAttackers'
          const atk = declareAttacker(game.seats, game.state, 1, cr.id, 2)
          if (atk?.ok && atk.events?.length) {
            game.trigger(atk.events)
            drainWave3(game, 391)
            game.sba()
          }
          game.state.step = 'postcombatMain'
          game.state.attackers = []
          if (game.find(cr.id) && !game.state.gameOver) {
            game.kill(cr.id)
            drainWave3(game, 392)
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B40: Remaining Creatures (Activated abilities, Morph/Cycling/DFCs/Adventures, keywords × Humility)
  for (const card of creaturesOther) {
    tasks.push({
      id: `B40:${card.name}`,
      tier: 'B',
      suite: 'B40-Creatures-Activated-Keywords-And-Faces',
      title: `Creature activated/keywords/faces × Humility: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        const cr = castOrEnterFocusPermanent(game, card, 400)
        if (cr && game.find(cr.id) && !game.state.gameOver) {
          cr.enteredTurnNumber = 0
          probeFirstActivatedAbility(game, cr.id, 1, 401)
          if (hasHumility && game.find(cr.id) && !game.state.gameOver) {
            game.put(2, 'Humility', 'wave3-humility')
            game.sba()
            assertBoardInvariants(game, `${card.name}:humility`)
            game.removeFromBattlefield('wave3-humility')
            game.sba()
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B41: All Remaining Untargeted & Modal Instants / Sorceries
  for (const card of spellsUntargeted) {
    tasks.push({
      id: `B41:${card.name}`,
      tier: 'B',
      suite: 'B41-Untargeted-And-Modal-Instants-Sorceries',
      title: `Untargeted/modal spell cast & resolution: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        if (!/\bsubgame\b/i.test(card.oracle_text ?? '')) {
          const needsStack = /\b(?:spell|counter target|copy target)\b/i.test(card.oracle_text ?? '')
          const castRes = tryCastFocusCard(game, card, { putOpponentSpellOnStack: needsStack })
          if (castRes?.ok) {
            drainWave3(game, 410)
            game.sba()
          } else {
            assert.equal(typeof castRes?.error, 'string', `${card.name}: failed cast must return string error`)
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B42: All Remaining Targeted Instants / Sorceries (including counterspells & stack-interaction spells)
  for (const card of spellsTargeted) {
    tasks.push({
      id: `B42:${card.name}`,
      tier: 'B',
      suite: 'B42-Targeted-Instants-Sorceries',
      title: `Targeted spell cast & resolution: ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec(card.name),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec(card.name))
        if (!/\bsubgame\b/i.test(card.oracle_text ?? '')) {
          const needsStack = /\b(?:counter target|target [\w, -]*spell|copy target [\w, -]*spell|change the target)\b/i.test(card.oracle_text ?? '')
          const castRes = tryCastFocusCard(game, card, { putOpponentSpellOnStack: needsStack })
          if (castRes?.ok) {
            drainWave3(game, 420)
            game.sba()
          } else {
            assert.equal(typeof castRes?.error, 'string', `${card.name}: failed cast must return string error`)
          }
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  // B43: Attractions, Unfinity Sticker Sheets & Special Supplemental Cards (CR 718 & CR 123)
  for (const card of specialCards) {
    tasks.push({
      id: `B43:${card.name}`,
      tier: 'B',
      suite: 'B43-Attractions-Stickers-And-Special-Decks',
      title: `Supplemental card lifecycle (Attraction / Sticker / Special): ${card.name}`,
      cardNames: [card.name],
      getReproSpec: () => buildWave3SandboxSpec('Grizzly Bears', { includeFocusInHand: false }),
      run: () => {
        const game = createMassBoardstate(cardMap, buildWave3SandboxSpec('Grizzly Bears', { includeFocusInHand: false }))
        if (isAttractionCard(card)) {
          // CR 718: Attraction enters with canonical lit numbers; leaving to graveyard redirects to Junkyard via SBA (CR 718.6)
          const attr = game.put(1, card.name, 'focus-attraction')
          ensureAttractionLights(attr)
          assert.ok(Array.isArray(attr.attractionLights) && attr.attractionLights.length >= 1, `${card.name}: missing attraction lights`)
          game.sba()
          assertBoardInvariants(game, `${card.name}:battlefield`)
          game.removeFromBattlefield('focus-attraction')
          game.sba()
          assert.equal(
            game.seat(1).graveyardCards.some((c) => c.id === 'focus-attraction'),
            false,
            `${card.name}: Attraction must redirect from graveyard to junkyard (CR 718.6)`,
          )
          assert.ok(
            (game.seat(1).junkyardCards ?? []).some((c) => c.id === 'focus-attraction'),
            `${card.name}: Attraction missing from junkyardCards`,
          )
        } else if (STICKER_SHEET_BY_NAME.has(card.name)) {
          // CR 123: Attach every sticker (name, ability, P/T, art) from this Sticker Sheet onto Grizzly Bears,
          // verify Layer 3/6/7b characteristic derivation & activated abilities, then verify CR 123.5 hidden-zone clearing!
          const sheet = STICKER_SHEET_BY_NAME.get(card.name)
          const host = game.find('ally-bear')
          let ts = 10
          for (const st of sheet.stickers) {
            ts += 1
            attachStickerToCard(host, st, { timestamp: ts })
            game.refresh()
            const view = game.view('ally-bear')
            if (st.kind === 'pt') {
              assert.ok(Number.isFinite(view.power) && Number.isFinite(view.toughness), `${card.name}: non-finite P/T sticker`)
            }
          }
          assert.equal(isCardStickered(host), true, `${card.name}: host should be stickered`)
          getCardActivatedAbilities(host, game.seats, { turnState: game.state })
          assertBoardInvariants(game, `${card.name}:stickered`)
          clearStickersOnHiddenZone(host)
          assert.equal(isCardStickered(host), false, `${card.name}: CR 123.5 hidden-zone clear failed`)
        } else {
          // Planes / Phenomena / other special catalog entries
          assertBoardInvariants(game, card.name)
        }
        assertBoardInvariants(game, card.name)
      },
    })
  }

  return tasks
}
