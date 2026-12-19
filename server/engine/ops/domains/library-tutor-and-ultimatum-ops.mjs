// Comprehensive Rules domain effect operations: library-search-dig.

import {
  cardHasRule,
  getCardActivatedAbilityDefinition,
  getCardLandRulesDefinitions,
  getCardRuleDefinition,
  getCardRuleStatics,
  getPlayerStatics,
} from '../../../card-rules.mjs'
import { addCopyLayer, getSculptingSteelOriginalCharacteristics, SCULPTING_STEEL_COPY_FIELDS } from '../../../card-rules/card-copy.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { sacrificePermanentForRules } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { upFaceValues } from '../../copy-exceptions.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../../refs.mjs'
import { defineOp } from '../define.mjs'
import {
  canPermanentBeSacrificed,
  cardManaValue,
  isCreatureTypeLine,
  isLandTypeLine,
  isPermanentTypeLine,
  pickCardId,
  seatCanSearch,
  seatsInTurnOrder,
  selectedIdsFromAnswer,
  STOP_VALUE,
} from './op-context-helpers.mjs'
import {
  cryptoShuffleLibrary,
  putCardInExile,
  putCardInHand,
  putCardsOnLibraryBottomRandom,
  syncCounts,
} from './op-zone-helpers.mjs'

function extractLandSubtypes(typeLine) {
  const parts = String(typeLine ?? '').split('//', 1)[0].split(/\s+[—-]\s+/)
  if (parts.length < 2) return []
  return parts[1].trim().split(/\s+/).filter(Boolean)
}

function playerCantSearch(ctx, seatId) {
  return (ctx.seats ?? []).some((s) => !s.isEliminated && (s.battlefieldCards ?? []).some((p) => {
    if (hasLostAllAbilities(p, ctx.seats, ctx.turnState)) return false
    if (cardHasRule(p, 'playersCantSearchLibraries', ctx.seats, ctx.turnState) === true) return true
    if (s.id !== seatId && cardHasRule(p, 'opponentsCantSearchLibraries', ctx.seats, ctx.turnState) === true) return true
    return false
  }))
}

// ---------------------------------------------------------------------------
// 5. Emergent Ultimatum (#29): search up to 3 monocolored different-named cards,
//    exile, opponent chooses 1 -> shuffle into library, bind remaining for free cast
// ---------------------------------------------------------------------------
const p65bEmergentUltimatum = defineOp({
  op: 'p65bEmergentUltimatum',
  decides: true,
  fields: {
    bindRemaining: BINDING_NAME,
  },
  execute(ctx, step, resume = {}) {
    const seat = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!seat) return undefined
    const deck = seat.mainDeck ?? []
    const state = resume.state ? structuredClone(resume.state) : { phase: 'search', exiledIds: [], oppSeatId: null }

    if (state.phase === 'search') {
      if (!resume.state) {
        if (playerCantSearch(ctx, seat.id)) {
          ctx.bindings[step.bindRemaining] = []
          return undefined
        }
        const mono = deck.filter((c) => Array.isArray(c.colors) && c.colors.length === 1)
        if (mono.length === 0) {
          shuffleCards(deck)
          ctx.bindings[step.bindRemaining] = []
          return undefined
        }
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: seat.id,
            prompt: 'Search your library for up to three monocolored cards with different names to exile.',
            min: 0,
            max: Math.min(3, mono.length),
            differentNames: true,
            options: mono.map((c) => ({
              id: c.id,
              cardName: c.name,
              name: c.name,
              seatId: seat.id,
              zone: 'library',
              manaValue: cardManaValue(c),
            })),
          },
          state,
        }
      }
      const chosenIds = Array.isArray(resume.answer?.cardIds) ? resume.answer.cardIds : []
      for (const id of chosenIds) {
        const idx = deck.findIndex((c) => c.id === id)
        if (idx >= 0) {
          const [card] = deck.splice(idx, 1)
          putCardInExile(seat, card)
          state.exiledIds.push(card.id)
        }
      }
      seat.deckCount = deck.length
      shuffleCards(deck)
      if (state.exiledIds.length === 0) {
        ctx.bindings[step.bindRemaining] = []
        return undefined
      }
      const opps = seatsInTurnOrder(ctx, seat.id).filter((s) => s.id !== seat.id)
      if (opps.length === 0) {
        ctx.bindings[step.bindRemaining] = state.exiledIds.map((cardId) => ({ cardId, seatId: seat.id }))
        return undefined
      }
      if (opps.length === 1) {
        state.oppSeatId = opps[0].id
        state.phase = 'oppChooseCard'
      } else {
        state.phase = 'chooseOpp'
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Choose an opponent to pick one of the exiled cards to shuffle back.',
            options: opps.map((o) => ({ value: String(o.id), label: o.name ?? `Seat ${o.id}` })),
          },
          state,
        }
      }
    }

    if (state.phase === 'chooseOpp') {
      const oppId = Number.parseInt(String(resume.answer?.value ?? ''), 10)
      const opp = ctx.seats.find((s) => s.id === oppId && s.id !== seat.id && !s.isEliminated)
        ?? ctx.seats.find((s) => s.id !== seat.id && !s.isEliminated)
      state.oppSeatId = opp?.id ?? null
      state.phase = 'oppChooseCard'
    }

    if (state.phase === 'oppChooseCard') {
      const exiledCards = state.exiledIds
        .map((id) => (seat.exileCards ?? []).find((c) => c.id === id))
        .filter(Boolean)
      if (exiledCards.length === 0 || !Number.isSafeInteger(state.oppSeatId)) {
        ctx.bindings[step.bindRemaining] = []
        return undefined
      }
      if (resume.state?.phase !== 'oppChooseCard') {
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: state.oppSeatId,
            prompt: 'Choose one of the exiled cards to shuffle into its owner\'s library.',
            min: 1,
            max: 1,
            options: exiledCards.map((c) => ({
              id: c.id,
              cardName: c.name,
              name: c.name,
              seatId: seat.id,
              zone: 'exile',
              manaValue: cardManaValue(c),
            })),
          },
          state,
        }
      }
      const picked = pickCardId(resume.answer) ?? exiledCards[0].id
      const eIdx = (seat.exileCards ?? []).findIndex((c) => c.id === picked)
      if (eIdx >= 0) {
        const [returned] = seat.exileCards.splice(eIdx, 1)
        seat.exileCount = seat.exileCards.length
        seat.mainDeck.push(returned)
        seat.deckCount = seat.mainDeck.length
        shuffleCards(seat.mainDeck)
      }
      const remaining = state.exiledIds.filter((id) => id !== picked)
      ctx.bindings[step.bindRemaining] = remaining.map((cardId) => ({ cardId, seatId: seat.id }))
      return undefined
    }
    return undefined
  },
  describe: () => 'search for up to three monocolored cards, opponent shuffles one back, bind remaining to cast free',
})

// ---------------------------------------------------------------------------
// 6. Guff Rewrites History (#30): shuffle targeted permanents into owners' libraries,
//    each affected controller exiles until nonland, rest on bottom random, bind per player
// ---------------------------------------------------------------------------
const p65bGuffRewritesHistory = defineOp({
  op: 'p65bGuffRewritesHistory',
  fields: {
    objects: OBJECT_SET,
    bindExiled: BINDING_NAME,
  },
  execute(ctx, step) {
    const entries = resolveObjects(ctx, step.objects)
    const affectedSeats = []
    const seenSeatIds = new Set()
    const ownersToShuffle = new Set()
    for (const entry of entries) {
      const found = findBattlefieldCard(ctx.seats, entry.card?.id ?? entry.cardId)
      if (!found) continue
      if (!seenSeatIds.has(found.seat.id)) {
        seenSeatIds.add(found.seat.id)
        affectedSeats.push(found.seat)
      }
      const ownerSeat = ctx.seats.find((s) => s.id === (found.card.ownerSeatId ?? found.seat.id)) ?? found.seat
      const idx = found.seat.battlefieldCards.indexOf(found.card)
      if (idx >= 0) found.seat.battlefieldCards.splice(idx, 1)
      if (found.card.isToken !== true) {
        ownerSeat.mainDeck ??= []
        ownerSeat.mainDeck.push(found.card)
        ownerSeat.deckCount = ownerSeat.mainDeck.length
        ownersToShuffle.add(ownerSeat)
      }
    }
    for (const owner of ownersToShuffle) {
      shuffleCards(owner.mainDeck)
    }
    // In APNAP order, each player who controlled one of those permanents exiles until nonland.
    const orderedSeats = seatsInTurnOrder(ctx, ctx.turnState?.activeSeatId ?? ctx.stackObject?.controllerSeatId).filter((s) => seenSeatIds.has(s.id))
    const exiledNonlands = []
    for (const player of orderedSeats) {
      const deck = player.mainDeck ?? []
      const revealedRest = []
      let foundNonland = null
      while (deck.length > 0) {
        const top = deck.pop()
        player.deckCount = deck.length
        const isLand = /\bLand\b/i.test(String(top.type_line ?? '').split('//', 1)[0])
        if (!isLand) {
          foundNonland = top
          break
        }
        revealedRest.push(top)
      }
      if (foundNonland) {
        putCardInExile(player, foundNonland)
        exiledNonlands.push({ cardId: foundNonland.id, seatId: player.id })
      }
      putCardsOnLibraryBottomRandom(player, revealedRest)
    }
    ctx.bindings[step.bindExiled] = exiledNonlands
    return undefined
  },
  describe: () => 'shuffle targeted permanents into libraries and exile until nonland for each affected controller',
})

// ---------------------------------------------------------------------------
// 12. Hiveheart Shaman (#18): search library for basic land not sharing land type with lands you control
// ---------------------------------------------------------------------------
const p65dHiveheartSearch = defineOp({
  op: 'p65dHiveheartSearch',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (getPlayerStatics(ctx.seats, ctx.turnState, controller.id).cantSearchLibraries === true) return undefined
    if (resume.state) {
      const chosenId = resume.answer?.value
      if (typeof chosenId === 'string' && chosenId !== STOP_VALUE) {
        const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === chosenId)
        if (idx >= 0) {
          const [card] = controller.mainDeck.splice(idx, 1)
          controller.deckCount = controller.mainDeck.length
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
          const placed = findBattlefieldCard(ctx.seats, card.id)?.card
          if (placed) placed.rotation = 90
        }
      }
      shuffleLibraryForEffect(controller, ctx.events)
      return undefined
    }
    const controlledLandTypes = new Set()
    for (const perm of controller.battlefieldCards ?? []) {
      const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      const tl = String(ch?.typeLine ?? perm.type_line ?? '')
      if (!isLandTypeLine(tl)) continue
      for (const st of extractLandSubtypes(tl)) controlledLandTypes.add(st.toLowerCase())
    }
    const candidates = (controller.mainDeck ?? []).filter((c) => {
      const tl = String(c.type_line ?? '')
      if (!/\bBasic\b/i.test(tl) || !isLandTypeLine(tl)) return false
      const subs = extractLandSubtypes(tl)
      return !subs.some((st) => controlledLandTypes.has(st.toLowerCase()))
    })
    if (candidates.length === 0) {
      shuffleLibraryForEffect(controller, ctx.events)
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: "Search for a basic land card that doesn't share a land type with a land you control.",
        options: [
          ...candidates.slice(0, 200).map((c) => ({ value: c.id, label: c.name })),
          { value: STOP_VALUE, label: 'Fail to find' },
        ],
      },
      state: { phase: 'search' },
    }
  },
  describe: () => 'search for a basic land not sharing a land type with a land you control',
})

// ---------------------------------------------------------------------------
// 15. Pir's Whim (#23): choose friend/foe for each player, friends search land tapped, foes sac art/ench
// ---------------------------------------------------------------------------
const p65dPirsWhim = defineOp({
  op: 'p65dPirsWhim',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const ordered = seatsInTurnOrder(ctx, controllerSeatId)
    const st = resume.state ? structuredClone(resume.state) : {
      phase: 'assign',
      seatIds: ordered.map((s) => s.id),
      idx: 0,
      friends: [],
      foes: [],
    }
    if (resume.state) {
      if (st.phase === 'assign') {
        const sid = st.seatIds[st.idx]
        if (resume.answer?.value === 'friend') st.friends.push(sid)
        else st.foes.push(sid)
        st.idx += 1
      } else if (st.phase === 'friendSearch') {
        const sid = st.friends[st.idx]
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        if (seat) {
          const val = resume.answer?.value
          if (typeof val === 'string' && val !== STOP_VALUE) {
            const idx = (seat.mainDeck ?? []).findIndex((c) => c.id === val)
            if (idx >= 0) {
              const [card] = seat.mainDeck.splice(idx, 1)
              seat.deckCount = seat.mainDeck.length
              putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, seat, card, ctx.events, 'library')
              const placed = findBattlefieldCard(ctx.seats, card.id)?.card
              if (placed) placed.rotation = 90
            }
          }
          shuffleLibraryForEffect(seat, ctx.events)
        }
        st.idx += 1
      } else if (st.phase === 'foeSac') {
        const sid = st.foes[st.idx]
        const cardId = resume.answer?.value
        if (typeof cardId === 'string') {
          const found = findBattlefieldCard(ctx.seats, cardId)
          if (found && found.seat.id === sid && canPermanentBeSacrificed(found.card, ctx.seats, ctx.turnState)) {
            const res = sacrificePermanentForRules(ctx.seats, ctx.turnState, found.card.id)
            if (res?.event) ctx.events.push(res.event)
          }
        }
        st.idx += 1
      }
    }

    if (st.phase === 'assign') {
      if (st.idx < st.seatIds.length) {
        const targetSeat = ctx.seats.find((s) => s.id === st.seatIds[st.idx])
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controllerSeatId,
            prompt: `Choose friend or foe for ${targetSeat?.name ?? `Player ${st.seatIds[st.idx]}`}.`,
            options: [
              { value: 'friend', label: 'Friend' },
              { value: 'foe', label: 'Foe' },
            ],
          },
          state: st,
        }
      }
      st.phase = 'friendSearch'
      st.idx = 0
    }

    if (st.phase === 'friendSearch') {
      while (st.idx < st.friends.length) {
        const sid = st.friends[st.idx]
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        if (!seat || getPlayerStatics(ctx.seats, ctx.turnState, seat.id).cantSearchLibraries === true) {
          st.idx += 1
          continue
        }
        const lands = (seat.mainDeck ?? []).filter((c) => isLandTypeLine(c.type_line))
        if (lands.length === 0) {
          shuffleLibraryForEffect(seat, ctx.events)
          st.idx += 1
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Search your library for a land card to put onto the battlefield tapped.',
            options: [
              ...lands.slice(0, 200).map((c) => ({ value: c.id, label: c.name })),
              { value: STOP_VALUE, label: 'Fail to find' },
            ],
          },
          state: st,
        }
      }
      st.phase = 'foeSac'
      st.idx = 0
    }

    if (st.phase === 'foeSac') {
      while (st.idx < st.foes.length) {
        const sid = st.foes[st.idx]
        const seat = ctx.seats.find((s) => s.id === sid && !s.isEliminated)
        const sacOptions = (seat?.battlefieldCards ?? []).filter((c) => {
          if (!canPermanentBeSacrificed(c, ctx.seats, ctx.turnState)) return false
          const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
          const front = String(ch?.typeLine ?? c.type_line ?? '').split('//', 1)[0].split(/\s+[—-]\s+/, 1)[0]
          return /\b(?:Artifact|Enchantment)\b/i.test(front)
        })
        if (sacOptions.length === 0) {
          st.idx += 1
          continue
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: seat.id,
            prompt: 'Sacrifice an artifact or enchantment.',
            options: sacOptions.map((c) => ({ value: c.id, label: c.name })),
          },
          state: st,
        }
      }
    }
    return undefined
  },
  describe: () => "resolve Pir's Whim friend-or-foe choices, land searches, and artifact/enchantment sacrifices",
})

// ---------------------------------------------------------------------------
// 17. Sanctum of All (#25): search library and/or graveyard for a Shrine, put onto BF, shuffle if searched lib
// ---------------------------------------------------------------------------
const p65dSanctumOfAllSearch = defineOp({
  op: 'p65dSanctumOfAllSearch',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const cantSearchLib = getPlayerStatics(ctx.seats, ctx.turnState, controller.id).cantSearchLibraries === true
    const isShrine = (c) => /\bShrine\b/i.test(String(c.type_line ?? ''))
    const st = resume.state ? { ...resume.state } : { phase: 'zones', searchedLib: false }
    if (resume.state) {
      if (st.phase === 'zones') {
        const mode = resume.answer?.value
        if (mode === STOP_VALUE) return undefined
        const searchLib = !cantSearchLib && (mode === 'library' || mode === 'both')
        const searchGy = mode === 'graveyard' || mode === 'both'
        st.searchedLib = searchLib
        st.phase = 'pick'
        const opts = []
        if (searchLib) {
          for (const c of controller.mainDeck ?? []) {
            if (isShrine(c)) opts.push({ value: `lib:${c.id}`, label: `${c.name} (Library)` })
          }
        }
        if (searchGy) {
          for (const c of controller.graveyardCards ?? []) {
            if (isShrine(c)) opts.push({ value: `gy:${c.id}`, label: `${c.name} (Graveyard)` })
          }
        }
        if (opts.length === 0) {
          if (searchLib) shuffleLibraryForEffect(controller, ctx.events)
          return undefined
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a Shrine card to put onto the battlefield (or fail to find).',
            options: [...opts.slice(0, 200), { value: STOP_VALUE, label: 'Fail to find' }],
          },
          state: st,
        }
      }
      if (st.phase === 'pick') {
        const val = resume.answer?.value
        if (typeof val === 'string' && val !== STOP_VALUE) {
          if (val.startsWith('lib:')) {
            const id = val.slice(4)
            const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === id)
            if (idx >= 0) {
              const [card] = controller.mainDeck.splice(idx, 1)
              controller.deckCount = controller.mainDeck.length
              putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
            }
          } else if (val.startsWith('gy:')) {
            const id = val.slice(3)
            const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === id)
            if (idx >= 0) {
              const [card] = controller.graveyardCards.splice(idx, 1)
              controller.graveyardCount = controller.graveyardCards.length
              putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'graveyard')
            }
          }
        }
        if (st.searchedLib) shuffleLibraryForEffect(controller, ctx.events)
        return undefined
      }
    }
    const zoneOpts = []
    if (!cantSearchLib) zoneOpts.push({ value: 'both', label: 'Search library and graveyard' })
    if (!cantSearchLib) zoneOpts.push({ value: 'library', label: 'Search library only' })
    zoneOpts.push({ value: 'graveyard', label: 'Search graveyard only' })
    zoneOpts.push({ value: STOP_VALUE, label: 'Decline' })
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Sanctum of All: search your library and/or graveyard for a Shrine card?',
        options: zoneOpts,
      },
      state: st,
    }
  },
  describe: () => 'search library and/or graveyard for a Shrine card and put it onto the battlefield',
})

// ---------------------------------------------------------------------------
// 41. Scion of the Ur-Dragon (#64): search for Dragon permanent card -> GY; become copy until EOT; shuffle
// ---------------------------------------------------------------------------
const p65dScionOfTheUrDragon = defineOp({
  op: 'p65dScionOfTheUrDragon',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    if (getPlayerStatics(ctx.seats, ctx.turnState, controller.id).cantSearchLibraries === true) return undefined
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string' && val !== STOP_VALUE) {
        const idx = (controller.mainDeck ?? []).findIndex((c) => c.id === val)
        if (idx >= 0) {
          const [card] = controller.mainDeck.splice(idx, 1)
          controller.deckCount = controller.mainDeck.length
          putCardIntoGraveyard(controller, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
          const scion = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
          if (scion) {
            const up = upFaceValues(card)
            const rule = getCardRuleDefinition(card)
            const statics = getCardRuleStatics(card)
            const activated = getCardActivatedAbilityDefinition(card, ctx.seats, { includeSuppressed: true })?.activatedAbilities ?? []
            const land = getCardLandRulesDefinitions(card)
            addCopyLayer(scion, { turnNumber: ctx.turnState.turnNumber }, () => {
              if (scion.sculptingSteelCopied !== true || !scion.sculptingSteelOriginalCharacteristics) {
                scion.sculptingSteelOriginalCharacteristics = getSculptingSteelOriginalCharacteristics(scion)
                scion.becameCopyOriginalTriggers = Object.hasOwn(scion, 'copiedTriggeredAbilities')
                  ? structuredClone(scion.copiedTriggeredAbilities) : null
              }
              for (const field of SCULPTING_STEEL_COPY_FIELDS) {
                if (Object.hasOwn(up, field)) scion[field] = structuredClone(up[field])
                else delete scion[field]
              }
              scion.copiedActivatedAbilities = structuredClone(activated)
              if (rule) scion.copiedCardRuleDefinition = structuredClone(rule)
              else delete scion.copiedCardRuleDefinition
              scion.copiedCardRuleStatics = statics
              if (Array.isArray(land) && land.some(Boolean)) scion.copiedCardLandRulesDefinitions = land
              else delete scion.copiedCardLandRulesDefinitions
              scion.copiedDefinitionName = card.name
              scion.sculptingSteelCopied = true
            })
            ctx.events.push({ type: 'permanent-copied', cardId: scion.id, targetCardId: card.id, seatId: controller.id, cardName: scion.name })
          }
        }
      }
      shuffleLibraryForEffect(controller, ctx.events)
      return undefined
    }
    const dragons = (controller.mainDeck ?? []).filter((c) =>
      /\bDragon\b/i.test(String(c.type_line ?? '')) && isPermanentTypeLine(c.type_line))
    if (dragons.length === 0) {
      shuffleLibraryForEffect(controller, ctx.events)
      return undefined
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Search your library for a Dragon permanent card (or fail to find).',
        options: [
          ...dragons.slice(0, 200).map((c) => ({ value: c.id, label: c.name })),
          { value: STOP_VALUE, label: 'Fail to find' },
        ],
      },
      state: { phase: 'search' },
    }
  },
  describe: () => 'search library for Dragon permanent card, put into GY, become copy until EOT, shuffle',
})

// ============================================================================
// #51 Auditore Ambush (mode 2):
//     Target player searches their library and/or graveyard for a card named
//     Ezio, Blade of Vengeance, reveals it, and puts it into their hand. If they
//     search their library this way, they shuffle.
// ============================================================================
const p65eAuditoreAmbushSearch = defineOp({
  op: 'p65eAuditoreAmbushSearch',
  decides: true,
  fields: { player: PLAYER_REF },
  execute(ctx, step, resume = {}) {
    const target = resolvePlayer(ctx, step.player)
    if (!target || target.isEliminated) return undefined
    const targetName = 'Ezio, Blade of Vengeance'
    if (!resume?.state) {
      const canSearchLib = seatCanSearch(ctx, target.id)
      const options = [
        ...(canSearchLib ? (target.mainDeck ?? []).filter((c) => c.name === targetName)
          .map((c) => ({ id: c.id, name: `${c.name} (library)`, seatId: target.id })) : []),
        ...(target.graveyardCards ?? []).filter((c) => c.name === targetName)
          .map((c) => ({ id: c.id, name: `${c.name} (graveyard)`, seatId: target.id })),
      ]
      if (options.length === 0) {
        if (canSearchLib) cryptoShuffleLibrary(target, ctx.events, true, target.id)
        return undefined
      }
      return {
        decision: {
          type: 'chooseObjects',
          chooserSeatId: target.id,
          prompt: 'Search your library and/or graveyard for a card named Ezio, Blade of Vengeance.',
          min: 0,
          max: 1,
          options,
        },
        state: { canSearchLib },
      }
    }
    const [pickedId] = selectedIdsFromAnswer(resume.answer)
    let searchedLibrary = resume.state.canSearchLib
    if (pickedId) {
      const libIdx = (target.mainDeck ?? []).findIndex((c) => c.id === pickedId && c.name === targetName)
      if (libIdx >= 0 && resume.state.canSearchLib) {
        const [card] = target.mainDeck.splice(libIdx, 1)
        target.handCards.push(card)
        searchedLibrary = true
      } else {
        const gyIdx = (target.graveyardCards ?? []).findIndex((c) => c.id === pickedId && c.name === targetName)
        if (gyIdx >= 0) {
          const [card] = target.graveyardCards.splice(gyIdx, 1)
          target.handCards.push(card)
          searchedLibrary = false
        }
      }
      syncCounts(target)
    }
    if (searchedLibrary) {
      cryptoShuffleLibrary(target, ctx.events, true, target.id)
    }
    return undefined
  },
  describe: () => 'target player searches library and/or graveyard for Ezio, Blade of Vengeance',
})

export const LIBRARY_TUTOR_AND_ULTIMATUM_OPS = [
  p65bEmergentUltimatum,
  p65bGuffRewritesHistory,
  p65dHiveheartSearch,
  p65dPirsWhim,
  p65dSanctumOfAllSearch,
  p65dScionOfTheUrDragon,
  p65eAuditoreAmbushSearch,
]
