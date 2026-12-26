// Comprehensive Rules domain effect operations: choices-votes-naming.

import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { copyStackObjectForRules } from '../../../rules-stack/rules-stack-copies.mjs'
import { destroyPermanentForRules, exilePermanentForRules, getRuntimeArray } from '../../../rules-state.mjs'
import { destroyCreatureForRules } from '../../../rules-state/rules-destruction.mjs'
import { notePublicReveals } from '../../damage-history.mjs'
import { evaluateQuantity, QUANTITY } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { BINDING_NAME, PLAYER_REF, resolvePlayer } from '../../refs.mjs'
import { literal } from '../../schema.mjs'
import { defineOp } from '../define.mjs'
import {
  COLOR_OPTIONS,
  getEntryOrSourceCard,
  getSourceLki,
  getTargetCardsFromStack,
  getTempStash,
  isCreatureTypeLine,
  isLandTypeLine,
  seatsInTurnOrder,
  STOP_VALUE,
  TEMP_CARDS_SYM,
} from './op-context-helpers.mjs'
import { discardOne, putCardInHand, putCardsOnLibraryBottomRandom } from './op-zone-helpers.mjs'
import { randomUUID } from 'node:crypto'

function destroyAnyPermanent(ctx, cardId) {
  const found = findBattlefieldCard(ctx.seats, cardId)
  if (!found) return
  const ch = deriveCardCharacteristics(found.card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
  if (isCreature(found.card, ch)) {
    destroyCreatureForRules(ctx.seats, ctx.turnState, found, {}, ctx.events)
    return
  }
  if (ch?.keywords?.some((k) => String(k).toLowerCase() === 'indestructible')) return
  const res = destroyPermanentForRules(ctx.seats, ctx.turnState, cardId)
  if (res?.event) ctx.events.push(res.event)
}

// ---------------------------------------------------------------------------
// 20. Selective Obliteration (#78): each player chooses a color; exile each permanent
//     unless it's colorless or it's only the color its controller chose
// ---------------------------------------------------------------------------
const p65bSelectiveObliteration = defineOp({
  op: 'p65bSelectiveObliteration',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const order = seatsInTurnOrder(ctx, ctx.turnState?.activeSeatId ?? ctx.stackObject?.controllerSeatId)
    const state = resume.state ? structuredClone(resume.state) : { idx: 0, chosenBySeat: {} }
    if (resume.state) {
      const chooser = order[state.idx]
      const val = resume.answer?.value
      if (chooser && COLOR_OPTIONS.some((o) => o.value === val)) {
        state.chosenBySeat[chooser.id] = val
      }
      state.idx += 1
    }
    if (state.idx < order.length) {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: order[state.idx].id,
          prompt: 'Choose a color for Selective Obliteration.',
          options: [...COLOR_OPTIONS],
        },
        state,
      }
    }
    const toExile = []
    for (const s of order) {
      const chosen = state.chosenBySeat[s.id]
      for (const perm of [...(s.battlefieldCards ?? [])]) {
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const colors = Array.isArray(ch?.colors) ? ch.colors : []
        const isColorless = colors.length === 0
        const isOnlyChosen = colors.length === 1 && colors[0] === chosen
        if (!isColorless && !isOnlyChosen) {
          toExile.push({ card: perm, seat: s })
        }
      }
    }
    for (const entry of toExile) {
      if (entry.seat.battlefieldCards.includes(entry.card)) {
        const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, entry.card.id)
        if (exiled?.event) ctx.events.push(exiled.event)
      }
    }
    return undefined
  },
  describe: () => 'each player chooses a color, then exile each permanent that isn\'t colorless or solely its controller\'s chosen color',
})

// ============================================================================
// 25. p65cGandalfTheGreyModes — Gandalf the Grey: choose one mode that hasn't
//     been chosen for this Gandalf object
// ============================================================================
const p65cGandalfTheGreyModes = defineOp({
  op: 'p65cGandalfTheGreyModes',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const gandalf = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
    if (!controller) return undefined
    const chosen = gandalf ? (gandalf.gandalfChosenModes ??= []) : []
    const state = resume.state ?? { phase: 'mode' }

    if (!resume.state) {
      const options = []
      if (!chosen.includes('tapOrUntap')) options.push({ value: 'tapOrUntap', label: 'You may tap or untap target permanent.' })
      if (!chosen.includes('damage')) options.push({ value: 'damage', label: 'Gandalf deals 3 damage to each opponent.' })
      if (!chosen.includes('copySpell') && (ctx.turnState.stack ?? []).some((s) => s.kind === 'spell' && s.controllerSeatId === controller.id && /\b(?:Instant|Sorcery)\b/i.test(s.cardSnapshot?.type_line ?? ''))) {
        options.push({ value: 'copySpell', label: 'Copy target instant or sorcery spell you control.' })
      }
      if (!chosen.includes('toTop')) options.push({ value: 'toTop', label: "Put Gandalf on top of its owner's library." })
      if (options.length === 0) return undefined
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: 'Gandalf the Grey: choose a mode that has not been chosen.',
          options,
        },
        state: { phase: 'mode' },
      }
    }

    if (state.phase === 'mode') {
      const mode = resume.answer?.value
      if (!mode || chosen.includes(mode)) return undefined
      chosen.push(mode)
      if (mode === 'damage') {
        for (const opp of ctx.seats) {
          if (opp.id === controller.id || opp.isEliminated) continue
          const curLife = Number.isSafeInteger(opp.lifeTotal) ? opp.lifeTotal : (Number(opp.life) || 20)
          opp.lifeTotal = curLife - 3
          if (typeof opp.life === 'number') opp.life = opp.lifeTotal
          ctx.events.push({ type: 'damage-dealt', sourceCardId: ctx.stackObject.sourceCardId, sourceControllerSeatId: controller.id,
            targetSeatId: opp.id, amount: 3, combat: false })
          ctx.events.push({ type: 'life-changed', seatId: opp.id, delta: -3, lifeTotal: opp.lifeTotal })
        }
        return undefined
      }
      if (mode === 'toTop') {
        const found = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)
        if (found) {
          const idx = found.seat.battlefieldCards.findIndex((c) => c.id === found.card.id)
          if (idx >= 0) {
            const [card] = found.seat.battlefieldCards.splice(idx, 1)
            delete card.gandalfChosenModes
            card.battlefieldExits = (card.battlefieldExits ?? 0) + 1
            const owner = ctx.seats.find((s) => s.id === (card.ownerSeatId ?? found.seat.id)) ?? found.seat
            owner.mainDeck ??= []
            owner.mainDeck.push(card)
            owner.deckCount = owner.mainDeck.length
            ctx.events.push({ type: 'permanent-put-on-library', cardId: card.id, seatId: found.seat.id, cardName: card.name })
          }
        }
        return undefined
      }
      if (mode === 'tapOrUntap') {
        const perms = ctx.seats.flatMap((s) => (s.battlefieldCards ?? []).map((p) => p))
        if (perms.length === 0) return undefined
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a permanent to tap or untap.',
            options: [
              ...perms.map((p) => ({ value: `tap:${p.id}`, label: `Tap ${p.name}` })),
              ...perms.map((p) => ({ value: `untap:${p.id}`, label: `Untap ${p.name}` })),
              { value: '__none__', label: 'Do neither' },
            ],
          },
          state: { phase: 'tapOrUntap' },
        }
      }
      if (mode === 'copySpell') {
        const spells = (ctx.turnState.stack ?? []).filter((s) =>
          s.kind === 'spell' && s.controllerSeatId === controller.id && /\b(?:Instant|Sorcery)\b/i.test(s.cardSnapshot?.type_line ?? ''))
        if (spells.length === 0) return undefined
        if (spells.length === 1) {
          copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
            sourceStackObjectSnapshot: structuredClone(spells[0]),
            mayChooseNewTargets: true,
          }, ctx.events)
          return undefined
        }
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose an instant or sorcery spell you control to copy.',
            options: spells.map((s) => ({ value: s.id, label: s.cardSnapshot?.name ?? s.label })),
          },
          state: { phase: 'copySpell' },
        }
      }
    }

    if (state.phase === 'tapOrUntap') {
      const val = resume.answer?.value
      if (typeof val === 'string' && val.startsWith('tap:')) {
        const found = findBattlefieldCard(ctx.seats, val.slice(4))
        if (found && found.card.rotation !== 90) {
          found.card.rotation = 90
          ctx.events.push({ type: 'permanent-became-tapped', cardId: found.card.id, seatId: found.seat.id })
        }
      } else if (typeof val === 'string' && val.startsWith('untap:')) {
        const found = findBattlefieldCard(ctx.seats, val.slice(6))
        if (found && found.card.rotation !== 0) {
          found.card.rotation = 0
          ctx.events.push({ type: 'permanent-became-untapped', cardId: found.card.id, seatId: found.seat.id })
        }
      }
      return undefined
    }

    if (state.phase === 'copySpell') {
      const sp = (ctx.turnState.stack ?? []).find((s) => s.id === resume.answer?.value)
      if (sp) {
        copyStackObjectForRules(ctx.seats, ctx.turnState, ctx.stackObject, {
          sourceStackObjectSnapshot: structuredClone(sp),
          mayChooseNewTargets: true,
        }, ctx.events)
      }
    }
    return undefined
  },
  describe: () => 'choose an unchosen Gandalf the Grey mode',
})

// ---------------------------------------------------------------------------
// 1. Alhammarret, High Arbiter (#1): opponents reveal hands, choose nonland name
// ---------------------------------------------------------------------------
const p65dAlhammarretEntry = defineOp({
  op: 'p65dAlhammarretEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const entryCard = getEntryOrSourceCard(ctx)
    if (!entryCard) return undefined
    if (resume.state) {
      const chosen = resume.answer?.value
      if (typeof chosen === 'string' && chosen.length > 0) {
        entryCard.chosenCardName = chosen
      }
      return undefined
    }
    const opponents = seatsInTurnOrder(ctx, controllerSeatId).filter((s) => s.id !== controllerSeatId)
    const names = []
    const seen = new Set()
    for (const opp of opponents) {
      const hand = opp.handCards ?? []
      notePublicReveals(ctx.turnState, opp.id, hand)
      ctx.events.push({ type: 'hand-revealed', seatId: opp.id, cardIds: hand.map((c) => c.id) })
      for (const c of hand) {
        if (isLandTypeLine(c.type_line)) continue
        const n = String(c.name ?? '').trim()
        if (!n || seen.has(n.toLowerCase())) continue
        seen.add(n.toLowerCase())
        names.push(n)
      }
    }
    if (names.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controllerSeatId,
        prompt: "Choose the name of a nonland card revealed from an opponent's hand.",
        cardPreviewByName: true,
        options: names.map((n) => ({ value: n, label: n })),
      },
      state: { phase: 'chooseName' },
    }
  },
  describe: () => 'opponents reveal hands and choose a revealed nonland card name',
})

// ---------------------------------------------------------------------------
// 23. Chaos Defiler (#35): for each opponent choose a nonland permanent, destroy one at random
// ---------------------------------------------------------------------------
const p65dChaosDefiler = defineOp({
  op: 'p65dChaosDefiler',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const opponents = seatsInTurnOrder(ctx, controllerSeatId).filter((s) => s.id !== controllerSeatId)
    const st = resume.state ? structuredClone(resume.state) : { oppIds: opponents.map((o) => o.id), idx: 0, chosenIds: [] }
    if (resume.state) {
      const val = resume.answer?.value
      if (typeof val === 'string') st.chosenIds.push(val)
      st.idx += 1
    }
    while (st.idx < st.oppIds.length) {
      const opp = ctx.seats.find((s) => s.id === st.oppIds[st.idx] && !s.isEliminated)
      const nonlands = (opp?.battlefieldCards ?? []).filter((p) => {
        const ch = deriveCardCharacteristics(p, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        return !isLandTypeLine(ch?.typeLine ?? p.type_line)
      })
      if (nonlands.length === 0) {
        st.idx += 1
        continue
      }
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: `Choose a nonland permanent controlled by ${opp.name ?? `Player ${opp.id}`}.`,
          options: nonlands.map((p) => ({ value: p.id, label: p.name })),
        },
        state: st,
      }
    }
    if (st.chosenIds.length > 0) {
      const pickedId = st.chosenIds[randomInt(st.chosenIds.length)]
      destroyAnyPermanent(ctx, pickedId)
    }
    return undefined
  },
  describe: () => 'for each opponent choose a nonland permanent they control, destroy one at random',
})

// ---------------------------------------------------------------------------
// 5. Dauntless Bodyguard (#8): choose another creature on entry & grant indestructible via LKI
// ---------------------------------------------------------------------------
const p65dChooseAnotherCreatureOnEntry = defineOp({
  op: 'p65dChooseAnotherCreatureOnEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    const entryCard = getEntryOrSourceCard(ctx)
    if (!controller || !entryCard) return undefined
    if (resume.state) {
      const pickedId = resume.answer?.value
      if (typeof pickedId === 'string') {
        const found = findBattlefieldCard(ctx.seats, pickedId)?.card
        if (found && found.id !== entryCard.id) {
          entryCard.chosenPermanentCardId = found.id
          entryCard.chosenPermanentExits = found.battlefieldExits ?? 0
        }
      }
      return undefined
    }
    const others = (controller.battlefieldCards ?? []).filter((c) => {
      if (c.id === entryCard.id) return false
      const ch = deriveCardCharacteristics(c, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
      return isCreature(c, ch)
    })
    if (others.length === 0) return undefined
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controller.id,
        prompt: 'Choose another creature you control.',
        options: others.map((c) => ({ value: c.id, label: c.name })),
      },
      state: { phase: 'choose' },
    }
  },
  describe: () => 'choose another creature you control as this enters',
})

// ---------------------------------------------------------------------------
// 20. Sigarda's Vanguard (#29) & Sigardian Zealot (#30): choose any number of creatures with different powers
// ---------------------------------------------------------------------------
const p65dChooseCreaturesDifferentPowers = defineOp({
  op: 'p65dChooseCreaturesDifferentPowers',
  decides: true,
  fields: {
    mode: literal('doubleStrike', 'zealotBuff'),
  },
  execute(ctx, step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const st = resume.state ? structuredClone(resume.state) : { chosenIds: [], usedPowers: [] }
    if (resume.state) {
      const val = resume.answer?.value
      if (val === STOP_VALUE || typeof val !== 'string') {
        let pumpX = 0
        if (step.mode === 'zealotBuff') {
          const live = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
          const lki = getSourceLki(ctx)
          const srcCh = live
            ? deriveCardCharacteristics(live, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
            : lki?.characteristics
          pumpX = Number.isFinite(Number(srcCh?.power)) ? Number(srcCh.power) : 0
        }
        for (const cid of st.chosenIds) {
          const found = findBattlefieldCard(ctx.seats, cid)
          if (!found) continue
          const ts = ctx.turnState.nextEffectTimestamp ?? 1
          ctx.turnState.nextEffectTimestamp = ts + 1
          if (step.mode === 'doubleStrike') {
            getRuntimeArray(ctx.turnState, 'continuousEffects').push({
              id: randomUUID(),
              sourceCardId: ctx.stackObject.sourceCardId,
              controllerSeatId,
              targetCardId: found.card.id,
              targetBattlefieldExits: found.card.battlefieldExits ?? 0,
              layer: 'ability',
              operation: { type: 'addKeyword', keyword: 'Double Strike' },
              duration: 'untilEndOfTurn',
              timestamp: ts,
            })
          } else {
            getRuntimeArray(ctx.turnState, 'continuousEffects').push({
              id: randomUUID(),
              sourceCardId: ctx.stackObject.sourceCardId,
              controllerSeatId,
              targetCardId: found.card.id,
              targetBattlefieldExits: found.card.battlefieldExits ?? 0,
              layer: 'powerToughnessModify',
              operation: { type: 'modifyPowerToughness', power: pumpX, toughness: pumpX },
              duration: 'untilEndOfTurn',
              timestamp: ts,
            })
            const ts2 = ctx.turnState.nextEffectTimestamp ?? 1
            ctx.turnState.nextEffectTimestamp = ts2 + 1
            getRuntimeArray(ctx.turnState, 'continuousEffects').push({
              id: randomUUID(),
              sourceCardId: ctx.stackObject.sourceCardId,
              controllerSeatId,
              targetCardId: found.card.id,
              targetBattlefieldExits: found.card.battlefieldExits ?? 0,
              layer: 'ability',
              operation: { type: 'addKeyword', keyword: 'Vigilance' },
              duration: 'untilEndOfTurn',
              timestamp: ts2,
            })
          }
        }
        return undefined
      }
      const picked = findBattlefieldCard(ctx.seats, val)?.card
      if (picked && !st.chosenIds.includes(picked.id)) {
        const ch = deriveCardCharacteristics(picked, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        const p = Number.isFinite(Number(ch?.power)) ? Number(ch.power) : 0
        if (!st.usedPowers.includes(p)) {
          st.chosenIds.push(picked.id)
          st.usedPowers.push(p)
        }
      }
    }

    const remaining = []
    for (const seat of ctx.seats ?? []) {
      if (!seat || seat.isEliminated) continue
      for (const perm of seat.battlefieldCards ?? []) {
        if (st.chosenIds.includes(perm.id)) continue
        const ch = deriveCardCharacteristics(perm, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        if (!isCreature(perm, ch)) continue
        const p = Number.isFinite(Number(ch?.power)) ? Number(ch.power) : 0
        if (st.usedPowers.includes(p)) continue
        remaining.push({ value: perm.id, label: `${perm.name} (Power ${p})` })
      }
    }
    if (remaining.length === 0) {
      return p65dChooseCreaturesDifferentPowers.execute(ctx, step, { state: st, answer: { value: STOP_VALUE } })
    }
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: controllerSeatId,
        prompt: 'Choose a creature with a different power (or finish choosing).',
        options: [...remaining.slice(0, 200), { value: STOP_VALUE, label: 'Done choosing' }],
      },
      state: st,
    }
  },
  describe: () => 'choose any number of creatures with different powers and apply bonus until end of turn',
})

// ---------------------------------------------------------------------------
// 10. Green Sun's Twilight (#16): reveal top X+1, choose creature and/or land, hand or BF (if X>=5), rest bottom random
// ---------------------------------------------------------------------------
const p65dGreenSunsTwilight = defineOp({
  op: 'p65dGreenSunsTwilight',
  decides: true,
  fields: {
    xAmount: QUANTITY,
  },
  execute(ctx, step, resume = {}) {
    const controller = ctx.seats.find((s) => s.id === ctx.stackObject.controllerSeatId && !s.isEliminated)
    if (!controller) return undefined
    const stash = getTempStash(ctx.turnState)
    const st = resume.state ? structuredClone(resume.state) : null
    if (!st) {
      const xVal = Math.max(0, evaluateQuantity(ctx, step.xAmount) || 0)
      const deck = controller.mainDeck ?? []
      const take = Math.min(xVal + 1, deck.length)
      if (take === 0) return undefined
      const revealed = deck.splice(deck.length - take, take).reverse()
      controller.deckCount = deck.length
      notePublicReveals(ctx.turnState, controller.id, revealed)
      ctx.events.push({ type: 'cards-revealed', seatId: controller.id, cardIds: revealed.map((c) => c.id) })
      const stashId = randomUUID()
      stash[stashId] = revealed
      const creatures = revealed.filter((c) => isCreatureTypeLine(c.type_line))
      const lands = revealed.filter((c) => isLandTypeLine(c.type_line))
      const next = { stashId, xVal, phase: 'chooseCreature', chosenCreatureId: null, chosenLandId: null, destIndex: 0, chosenIds: [] }
      if (creatures.length > 0) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a creature card from among the revealed cards, or decline.',
            options: [
              ...creatures.map((c) => ({ value: c.id, label: c.name })),
              { value: STOP_VALUE, label: 'None' },
            ],
          },
          state: next,
        }
      }
      next.phase = 'chooseLand'
      if (lands.length > 0) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a land card from among the revealed cards, or decline.',
            options: [
              ...lands.map((c) => ({ value: c.id, label: c.name })),
              { value: STOP_VALUE, label: 'None' },
            ],
          },
          state: next,
        }
      }
      delete stash[stashId]
      putCardsOnLibraryBottomRandom(controller, revealed)
      return undefined
    }

    const revealed = stash[st.stashId] ?? []
    if (st.phase === 'chooseCreature') {
      const val = resume.answer?.value
      if (typeof val === 'string' && val !== STOP_VALUE) st.chosenCreatureId = val
      st.phase = 'chooseLand'
      const lands = revealed.filter((c) => isLandTypeLine(c.type_line) && c.id !== st.chosenCreatureId)
      if (lands.length > 0) {
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: 'Choose a land card from among the revealed cards, or decline.',
            options: [
              ...lands.map((c) => ({ value: c.id, label: c.name })),
              { value: STOP_VALUE, label: 'None' },
            ],
          },
          state: st,
        }
      }
    } else if (st.phase === 'chooseLand') {
      const val = resume.answer?.value
      if (typeof val === 'string' && val !== STOP_VALUE) st.chosenLandId = val
    } else if (st.phase === 'chooseDest') {
      const dest = resume.answer?.value === 'battlefield' ? 'battlefield' : 'hand'
      const cardId = st.chosenIds[st.destIndex]
      const card = revealed.find((c) => c.id === cardId)
      if (card) {
        if (dest === 'battlefield') {
          putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'library')
        } else {
          putCardInHand(controller, card)
        }
      }
      st.destIndex += 1
      if (st.destIndex < st.chosenIds.length) {
        const nextCard = revealed.find((c) => c.id === st.chosenIds[st.destIndex])
        return {
          decision: {
            type: 'chooseOption',
            chooserSeatId: controller.id,
            prompt: `Put ${nextCard?.name ?? 'card'} onto the battlefield or into your hand?`,
            options: [
              { value: 'battlefield', label: 'Put onto the battlefield' },
              { value: 'hand', label: 'Put into your hand' },
            ],
          },
          state: st,
        }
      }
      const chosenSet = new Set(st.chosenIds)
      const rest = revealed.filter((c) => !chosenSet.has(c.id))
      delete stash[st.stashId]
      putCardsOnLibraryBottomRandom(controller, rest)
      return undefined
    }

    st.chosenIds = [st.chosenCreatureId, st.chosenLandId].filter(Boolean)
    if (st.chosenIds.length > 0 && st.xVal >= 5) {
      st.phase = 'chooseDest'
      st.destIndex = 0
      const firstCard = revealed.find((c) => c.id === st.chosenIds[0])
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controller.id,
          prompt: `Put ${firstCard?.name ?? 'card'} onto the battlefield or into your hand?`,
          options: [
            { value: 'battlefield', label: 'Put onto the battlefield' },
            { value: 'hand', label: 'Put into your hand' },
          ],
        },
        state: st,
      }
    }

    const chosenSet = new Set(st.chosenIds)
    for (const card of revealed) {
      if (chosenSet.has(card.id)) putCardInHand(controller, card)
    }
    const rest = revealed.filter((c) => !chosenSet.has(c.id))
    delete stash[st.stashId]
    putCardsOnLibraryBottomRandom(controller, rest)
    return undefined
  },
  describe: () => "resolve Green Sun's Twilight reveal, choose creature/land, hand or battlefield",
})

// ---------------------------------------------------------------------------
// 26. Nebuchadnezzar (#38): target opponent reveals X random cards from hand, discards named ones
// ---------------------------------------------------------------------------
const p65dNebuchadnezzar = defineOp({
  op: 'p65dNebuchadnezzar',
  fields: {
    targetPlayer: PLAYER_REF,
    nameFrom: BINDING_NAME,
    amount: QUANTITY,
  },
  execute(ctx, step) {
    const target = resolvePlayer(ctx, step.targetPlayer)
    if (!target) return undefined
    const rawName = ctx.bindings?.[step.nameFrom]?.value ?? ctx.bindings?.[step.nameFrom]
    const chosenName = typeof rawName === 'string' ? rawName.trim().toLowerCase() : ''
    const xVal = Math.max(0, evaluateQuantity(ctx, step.amount) || 0)
    const hand = [...(target.handCards ?? [])]
    const take = Math.min(xVal, hand.length)
    if (take === 0) return undefined
    const pool = [...hand]
    const revealed = []
    for (let i = 0; i < take; i += 1) {
      const idx = randomInt(pool.length)
      revealed.push(pool.splice(idx, 1)[0])
    }
    notePublicReveals(ctx.turnState, target.id, revealed)
    ctx.events.push({ type: 'cards-revealed', seatId: target.id, cardIds: revealed.map((c) => c.id) })
    for (const c of revealed) {
      if (chosenName && String(c.name ?? '').trim().toLowerCase() === chosenName) {
        discardOne(ctx, target, c.id)
      }
    }
    return undefined
  },
  describe: () => 'target opponent reveals X cards at random from hand and discards all with chosen name',
})

// ---------------------------------------------------------------------------
// 14. Null Chamber (#22): you and an opponent each choose a non-basic-land card name
// ---------------------------------------------------------------------------
const p65dNullChamberEntry = defineOp({
  op: 'p65dNullChamberEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const entryCard = getEntryOrSourceCard(ctx)
    if (!entryCard) return undefined
    const opponents = seatsInTurnOrder(ctx, controllerSeatId).filter((s) => s.id !== controllerSeatId)
    const st = resume.state ? { ...resume.state } : { phase: 'controllerName', names: [], oppSeatId: opponents.length === 1 ? opponents[0].id : null }
    if (resume.state) {
      if (st.phase === 'controllerName') {
        const val = String(resume.answer?.value ?? '').trim()
        if (val) st.names.push(val)
        if (opponents.length === 0) {
          entryCard.nullChamberChosenNames = st.names
          return undefined
        }
        st.phase = opponents.length === 1 ? 'oppName' : 'chooseOpp'
      } else if (st.phase === 'chooseOpp') {
        const picked = Number(resume.answer?.value)
        const found = opponents.find((o) => o.id === picked) ?? opponents[0]
        st.oppSeatId = found.id
        st.phase = 'oppName'
      } else if (st.phase === 'oppName') {
        const val = String(resume.answer?.value ?? '').trim()
        if (val) st.names.push(val)
        entryCard.nullChamberChosenNames = st.names
        return undefined
      }
    }
    if (st.phase === 'controllerName') {
      return {
        decision: {
          type: 'chooseName',
          chooserSeatId: controllerSeatId,
          nameKind: 'cardName',
          excludeLandNames: false,
          suggestions: [],
          cardNameFilter: 'nonBasicLand',
          prompt: 'Choose a card name other than a basic land card name for Null Chamber.',
        },
        state: st,
      }
    }
    if (st.phase === 'chooseOpp') {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose an opponent to choose a card name for Null Chamber.',
          options: opponents.map((o) => ({ value: String(o.id), label: o.name ?? `Player ${o.id}` })),
        },
        state: st,
      }
    }
    return {
      decision: {
        type: 'chooseName',
        chooserSeatId: st.oppSeatId,
        nameKind: 'cardName',
        excludeLandNames: false,
        suggestions: [],
        cardNameFilter: 'nonBasicLand',
        prompt: 'Choose a card name other than a basic land card name for Null Chamber.',
      },
      state: st,
    }
  },
  describe: () => 'you and an opponent each choose a non-basic-land card name as Null Chamber enters',
})

// ---------------------------------------------------------------------------
// 4. Callous Oppressor (#5): as enters, an opponent chooses a creature type
// ---------------------------------------------------------------------------
const p65dOpponentChoosesCreatureTypeOnEntry = defineOp({
  op: 'p65dOpponentChoosesCreatureTypeOnEntry',
  decides: true,
  fields: {},
  execute(ctx, _step, resume = {}) {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    const entryCard = getEntryOrSourceCard(ctx)
    if (!entryCard) return undefined
    const opponents = seatsInTurnOrder(ctx, controllerSeatId).filter((s) => s.id !== controllerSeatId)
    if (opponents.length === 0) return undefined
    const st = resume.state ? { ...resume.state } : { phase: opponents.length === 1 ? 'chooseType' : 'chooseOpp', oppSeatId: opponents.length === 1 ? opponents[0].id : null }
    if (resume.state) {
      if (st.phase === 'chooseOpp') {
        const picked = Number(resume.answer?.seatId ?? resume.answer?.value)
        const found = opponents.find((o) => o.id === picked) ?? opponents[0]
        st.oppSeatId = found.id
        st.phase = 'chooseType'
      } else if (st.phase === 'chooseType') {
        const chosen = String(resume.answer?.value ?? '').trim()
        if (chosen) entryCard.chosenCreatureType = chosen
        return undefined
      }
    }
    if (st.phase === 'chooseOpp') {
      return {
        decision: {
          type: 'chooseOption',
          chooserSeatId: controllerSeatId,
          prompt: 'Choose an opponent to choose a creature type.',
          options: opponents.map((o) => ({ value: String(o.id), label: o.name ?? `Player ${o.id}` })),
        },
        state: st,
      }
    }
    return {
      decision: {
        type: 'chooseName',
        chooserSeatId: st.oppSeatId,
        nameKind: 'creatureType',
        excludeLandNames: false,
        suggestions: [],
        prompt: 'Choose a creature type for Callous Oppressor.',
      },
      state: st,
    }
  },
  describe: () => 'an opponent chooses a creature type as this creature enters',
})

export const CHOICES_NAMING_AND_SELECTION_OPS = [
  p65bSelectiveObliteration,
  p65cGandalfTheGreyModes,
  p65dAlhammarretEntry,
  p65dChaosDefiler,
  p65dChooseAnotherCreatureOnEntry,
  p65dChooseCreaturesDifferentPowers,
  p65dGreenSunsTwilight,
  p65dNebuchadnezzar,
  p65dNullChamberEntry,
  p65dOpponentChoosesCreatureTypeOnEntry,
]
