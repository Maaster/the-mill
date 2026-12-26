// Meld, face-down puppet/copy, and stack retargeting/name-counter ops.

import { randomUUID } from 'node:crypto'
import { defineOp } from './define.mjs'
import { OBJECT_FILTER, matchesObject, publicStackObjectName } from '../filters.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, integer, optional, string } from '../schema.mjs'
import { triggeredAbility } from '../ability-builders.mjs'
import { clearExileState } from '../exile-and-escape-helpers.mjs'
import { MELD_BACK_FACES, MELD_PAIR_BY_RESULT, buildMeldedPermanent } from '../domains/layers-and-text.mjs'
import { recordNextEnteringAsCopy } from '../domains/facedown-runtime.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../rules-characteristics.mjs'
import { clearCardAttachments, countBattlefieldExit } from '../../rules-state.mjs'
import { clearBattlefieldState } from '../../table/card-movement.mjs'
import { putFaceDownCardOntoBattlefield } from '../../rules-permanents.mjs'
import { attackTargetOptions, recordChosenAttack } from './tokens.mjs'
import { flipCoinForPlayer } from './dice.mjs'
import { runResumableDamageBatch } from '../resumable-events.mjs'

function effectiveOwnerSeatId(card, controllerSeatId) {
  return Number.isSafeInteger(card?.ownerSeatId) ? card.ownerSeatId : controllerSeatId
}

function isOwnedAndControlledBy(card, seat, controllerSeatId) {
  return Boolean(card && seat && seat.id === controllerSeatId && effectiveOwnerSeatId(card, seat.id) === controllerSeatId)
}

function isAttackingPermanent(turnState, cardId) {
  return (turnState?.attackers ?? []).some((entry) => entry?.cardId === cardId)
}

function exilePermanentForMeld(seats, seat, card, events) {
  const index = (seat.battlefieldCards ?? []).indexOf(card)
  if (index < 0) return null
  clearCardAttachments(seats, card.id)
  seat.battlefieldCards.splice(index, 1)
  seat.battlefieldCount = seat.battlefieldCards.length
  countBattlefieldExit(card)
  const isToken = card.isToken === true
  const wasName = card.name
  clearBattlefieldState(card)
  card.rotation = 0
  events.push({
    type: 'card-left-battlefield',
    cardId: card.id,
    seatId: seat.id,
    cardName: wasName,
    leftBattlefield: true,
    destination: 'exile',
  })
  // CR 701.42c: a token that is exiled ceases to exist (never enters exileCards for melding).
  if (isToken) return { card, isToken: true, exiled: false }
  const owner = seats.find((item) => item.id === effectiveOwnerSeatId(card, seat.id)) ?? seat
  owner.exileCards ??= []
  owner.exileCards.push(card)
  owner.exileCount = owner.exileCards.length
  return { card, owner, isToken: false, exiled: true }
}

export const meld = defineOp({
  op: 'meld',
  fields: {
    withName: string({ maxLength: 120 }),
    withFilter: optional(OBJECT_FILTER),
    into: string({ maxLength: 120 }),
    tapped: optional(boolean()),
    attacking: optional(boolean()),
    requireSourceAttacking: optional(boolean()),
    requirePartnerAttacking: optional(boolean()),
  },
  execute(ctx, step) {
    const { seats, turnState, stackObject, events } = ctx
    const controllerSeatId = stackObject.controllerSeatId
    const sourceEntry = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (!sourceEntry || !isOwnedAndControlledBy(sourceEntry.card, sourceEntry.seat, controllerSeatId)) {
      return undefined
    }
    if (step.requireSourceAttacking === true && !isAttackingPermanent(turnState, sourceEntry.card.id)) {
      return undefined
    }
    const partnerCandidates = (sourceEntry.seat.battlefieldCards ?? []).filter((candidate) => {
      if (candidate.id === sourceEntry.card.id) return false
      if (!isOwnedAndControlledBy(candidate, sourceEntry.seat, controllerSeatId)) return false
      const chars = deriveCardCharacteristics(candidate, turnState.continuousEffects ?? [], seats, turnState)
      const currentName = chars?.name ?? candidate.name
      if (currentName !== step.withName && candidate.name !== step.withName) return false
      if (step.withFilter && !matchesObject(ctx, candidate, sourceEntry.seat, step.withFilter)) return false
      if (step.requirePartnerAttacking === true && !isAttackingPermanent(turnState, candidate.id)) return false
      return true
    })
    const partnerCard = partnerCandidates[0]
    if (!partnerCard) return undefined

    const template = MELD_BACK_FACES[step.into]
    const pair = MELD_PAIR_BY_RESULT[step.into]
    if (!template || !pair) return undefined

    const priorAttack = step.attacking === true
      ? (turnState.attackers ?? []).find((a) => a.cardId === sourceEntry.card.id || a.cardId === partnerCard.id)
      : null

    // Step 1: Exile both permanents (CR 701.42a / 701.42c).
    const firstExile = exilePermanentForMeld(seats, sourceEntry.seat, sourceEntry.card, events)
    const secondExile = exilePermanentForMeld(seats, sourceEntry.seat, partnerCard, events)
    if (!firstExile || !secondExile) return undefined

    // Step 2: Check CR 701.42b-c — only two real (non-token) cards forming the exact meld pair can meld.
    const bothRealInExile = firstExile.exiled && secondExile.exiled
      && !firstExile.isToken && !secondExile.isToken
      && firstExile.card.sculptingSteelCopied !== true && secondExile.card.sculptingSteelCopied !== true
    const exiledNames = new Set([firstExile.card.name, secondExile.card.name])
    const exactPair = bothRealInExile && pair.every((name) => exiledNames.has(name))
    if (!exactPair) return undefined

    // Step 3: Remove both cards from exile and put them onto the battlefield melded (CR 701.42a).
    const owner = firstExile.owner
    for (const half of [firstExile.card, secondExile.card]) {
      const idx = (owner.exileCards ?? []).indexOf(half)
      if (idx >= 0) owner.exileCards.splice(idx, 1)
    }
    owner.exileCount = (owner.exileCards ?? []).length

    if (Number.isSafeInteger(turnState.nextEffectTimestamp)) {
      turnState.nextEffectTimestamp += 1
    }
    const melded = buildMeldedPermanent(
      firstExile.card,
      secondExile.card,
      template,
      owner.id,
      turnState,
      step.tapped === true || step.attacking === true,
    )
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(melded)
    owner.battlefieldCount = owner.battlefieldCards.length

    if (step.attacking === true) {
      const options = attackTargetOptions(ctx, owner.id)
      const chosenOption = priorAttack
        ? { seatId: priorAttack.defenderSeatId, ...(priorAttack.defenderCardId ? { cardId: priorAttack.defenderCardId } : {}) }
        : options[0] ?? null
      if (chosenOption) recordChosenAttack(ctx, melded.id, chosenOption)
    }

    events.push({
      type: 'permanent-entered',
      cardId: melded.id,
      seatId: owner.id,
      cardName: melded.name,
      sourceZone: 'exile',
      wasCast: false,
      isMelded: true,
    })
    return undefined
  },
  describe: (step) => `meld with ${step.withName} into ${step.into}`,
})

export const flipCoinsUntilBothHeads = defineOp({
  op: 'flipCoinsUntilBothHeads',
  decides: true,
  fields: {
    player: PLAYER_REF,
    opponent: PLAYER_REF,
    tailsDamage: optional(integer({ min: 1, max: 20 })),
  },
  execute(ctx, step, resume = {}) {
    const firstPlayer = resolvePlayer(ctx, step.player)
    const secondPlayer = resolvePlayer(ctx, step.opponent)
    if (!firstPlayer || !secondPlayer) return undefined
    const amount = step.tailsDamage ?? 1
    const maxFlips = 1000
    let round = resume.state?.round ?? 0
    if (resume.state?.__replDamage) {
      const res = runResumableDamageBatch(ctx, [], resume, {
        outerState: { round, stopAfterDamage: resume.state.stopAfterDamage },
      })
      if (res.decision) return res
      if (resume.state.stopAfterDamage) return undefined
      round += 1
    }
    for (; round < maxFlips; round += 1) {
      const firstFlip = flipCoinForPlayer(ctx.seats, firstPlayer.id)
      const secondFlip = flipCoinForPlayer(ctx.seats, secondPlayer.id)
      const firstHeads = firstFlip.won === true
      const secondHeads = secondFlip.won === true
      ctx.events.push({ type: 'coin-flipped', seatId: firstPlayer.id, won: firstFlip.won, flips: firstFlip.flips })
      ctx.events.push({ type: 'coin-flipped', seatId: secondPlayer.id, won: secondFlip.won, flips: secondFlip.flips })
      const items = []
      if (!firstHeads) {
        items.push({ targetSeatId: firstPlayer.id, amount, sourceCardId: ctx.stackObject.sourceCardId })
      }
      if (!secondHeads) {
        items.push({ targetSeatId: secondPlayer.id, amount, sourceCardId: ctx.stackObject.sourceCardId })
      }
      if (items.length > 0) {
        const res = runResumableDamageBatch(ctx, items, {}, {
          outerState: { round, stopAfterDamage: firstHeads && secondHeads },
        })
        if (res.decision) return res
      }
      if (firstHeads && secondHeads) break
    }
    return undefined
  },
  describe: () => 'flip coins until both come up heads',
})

export const putExiledCardOnLibraryBottom = defineOp({
  op: 'putExiledCardOnLibraryBottom',
  fields: { card: string({ maxLength: 64 }) },
  execute(ctx, step) {
    const holder = (ctx.seats ?? []).find((seat) => (seat.exileCards ?? []).some((item) => item.id === step.card))
    if (!holder) return undefined
    const index = holder.exileCards.findIndex((item) => item.id === step.card)
    if (index < 0) return undefined
    const [card] = holder.exileCards.splice(index, 1)
    holder.exileCount = holder.exileCards.length
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
    const owner = (ctx.seats ?? []).find((seat) => seat.id === ownerSeatId) ?? holder
    delete card.faceDown
    delete card.exiledWithCardId
    delete card.exiledWithExits
    delete card.isHideawayFaceDown
    delete card.hideawaySourceCardId
    owner.mainDeck ??= []
    owner.mainDeck.unshift(card)
    owner.deckCount = owner.mainDeck.length
    ctx.events.push({ type: 'card-put-on-library', seatId: owner.id, cardId: card.id, from: 'exile', position: 'bottom' })
    return undefined
  },
  describe: () => "put an exiled card on the bottom of its owner's library",
})

// Op: `setNextEnteringAsCopy` — stores target creature's snapshot for Mystic Reflection.
export const setNextEnteringAsCopy = defineOp({
  op: 'setNextEnteringAsCopy',
  fields: {
    objects: OBJECT_SET,
  },
  execute(ctx, step) {
    const target = resolveObjects(ctx, step.objects)[0]
    if (!target?.card) return undefined
    recordNextEnteringAsCopy(ctx.turnState, ctx.stackObject.sourceCardId, ctx.stackObject.controllerSeatId, target.card)
    return undefined
  },
  describe: () => 'make the next entering creatures or planeswalkers enter as copies',
})

// Op: `changeAnyStackTargets` — "you may choose new targets for any number of other spells and/or abilities" (Boltbender).
export const changeAnyStackTargets = defineOp({
  op: 'changeAnyStackTargets',
  decides: true,
  fields: {
    prompt: optional(string({ maxLength: 300 })),
    skip: optional(arrayOf(string({ maxLength: 64 }), { max: 50 })),
  },
  execute(ctx, step, resume = {}) {
    const others = (ctx.turnState.stack ?? []).filter((item) => item.id !== ctx.stackObject.id)
    if (others.length === 0) return undefined
    const already = new Set([...(step.skip ?? []), ...(resume.state?.processed ?? [])])
    if (resume.state) {
      const pickedId = resume.answer?.value
      if (!pickedId || pickedId === 'done') return undefined
      if (others.some((item) => item.id === pickedId) && !already.has(pickedId)) {
        const nextSkip = [...already, pickedId].slice(0, 50)
        return {
          branch: [
            { op: 'changeTargets', stackObject: pickedId, mode: 'chooseNew' },
            { op: 'changeAnyStackTargets', prompt: step.prompt, skip: nextSkip },
          ],
        }
      }
      return undefined
    }
    const remaining = others.filter((item) => !already.has(item.id))
    if (remaining.length === 0) return undefined
    const options = [
      ...remaining.map((item) => ({
        value: item.id,
        label: `Choose new targets for ${publicStackObjectName(item, 'spell or ability').slice(0, 120)}`,
      })),
      { value: 'done', label: 'Done choosing targets' },
    ]
    return {
      decision: {
        type: 'chooseOption',
        chooserSeatId: ctx.stackObject.controllerSeatId,
        prompt: (step.prompt ?? 'Choose a spell or ability to choose new targets for, or finish.').slice(0, 300),
        options,
      },
      state: { processed: [...already] },
    }
  },
  describe: () => 'choose new targets for any number of other spells and/or abilities',
})

// Op: `counterSpellsByBoundNames` — "Counter all spells with those names" (Grimoire Thief).
export const counterSpellsByBoundNames = defineOp({
  op: 'counterSpellsByBoundNames',
  fields: {
    cardsFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const entries = [ctx.bindings[step.cardsFrom] ?? []].flat().filter(Boolean)
    const names = new Set()
    for (const entry of entries) {
      const cardId = entry?.cardId ?? entry?.value
      if (typeof cardId !== 'string') continue
      for (const seat of ctx.seats) {
        const card = (seat.exileCards ?? []).find((item) => item.id === cardId)
        if (card?.name) names.add(card.name.toLocaleLowerCase('en'))
      }
    }
    if (names.size === 0) return undefined
    const matchingIds = (ctx.turnState.stack ?? [])
      .filter((item) => item.kind === 'spell' && item.id !== ctx.stackObject.id)
      .filter((item) => {
        const spellName = item.cardSnapshot?.isMorphedFaceDown || item.cardSnapshot?.isDisguisedFaceDown
          ? '' : String(item.cardSnapshot?.name ?? '').toLocaleLowerCase('en')
        return spellName && names.has(spellName)
      })
      .map((item) => item.id)
    if (matchingIds.length === 0) return undefined
    return { branch: matchingIds.map((id) => ({ op: 'counter', stackObject: id })) }
  },
  describe: () => 'counter all spells with the matching names',
})

// Op: `linkExiledToTokens` — associates bound exiled card(s) with bound created token(s)
// so `returnLinkedExile` from the token returns the exiled card (Timothar, Baron of Bats).
export const linkExiledToTokens = defineOp({
  op: 'linkExiledToTokens',
  fields: {
    cardsFrom: BINDING_NAME,
    tokensFrom: BINDING_NAME,
  },
  execute(ctx, step) {
    const exiledIds = [ctx.bindings[step.cardsFrom] ?? []].flat()
      .map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
    const tokenIds = [ctx.bindings[step.tokensFrom] ?? []].flat()
      .map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
    if (exiledIds.length === 0 || tokenIds.length === 0) return undefined
    for (const tokenId of tokenIds) {
      const found = findBattlefieldCard(ctx.seats, tokenId)
      if (!found) continue
      found.card.linkedExiledCardIds = [...new Set([...(found.card.linkedExiledCardIds ?? []), ...exiledIds])]
    }
    return undefined
  },
  describe: () => 'link exiled card to created tokens',
})

// Op: `offerCastNotedCardCopy` — creates a copy of the card whose name/snapshot was noted on the source
// permanent and offers to cast it without paying its mana cost (Magar of the Magic Strings puppet).
export const offerCastNotedCardCopy = defineOp({
  op: 'offerCastNotedCardCopy',
  fields: {},
  execute(ctx) {
    const source = findBattlefieldCard(ctx.seats, ctx.stackObject.sourceCardId)?.card
      ?? (ctx.turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === ctx.stackObject.sourceCardId)?.card
    const snapshot = source?.magarNotedCardSnapshot
    if (!snapshot) return undefined
    const copyId = `magar-copy:${randomUUID().slice(0, 12)}`
    const copyCard = { ...structuredClone(snapshot), id: copyId }
    return {
      branch: [{
        do: 'offerCast',
        chooser: 'you',
        prompt: `You may cast a copy of ${copyCard.name} without paying its mana cost.`,
        options: [{
          id: copyId,
          seatId: ctx.stackObject.controllerSeatId,
          label: `Cast copy of ${copyCard.name} without paying its mana cost`,
          sourceZone: 'exile',
          free: true,
          copy: true,
          spellCard: copyCard,
        }],
        bind: 'magarCastCopy',
      }],
    }
  },
  describe: () => 'create and optionally cast a copy of the noted card',
})

const MAGAR_COMBAT_TRIGGER = {
  kind: 'triggered',
  trigger: 'selfCombatDamagesPlayer',
  effect: [{
    type: 'effectProgram',
    label: 'Whenever this creature deals combat damage to a player, you may create a copy of the card with the noted name. You may cast the copy without paying its mana cost.',
    program: [
      { do: 'may', chooser: 'you', prompt: 'Create a copy of the noted card and cast it without paying its mana cost?',
        yesLabel: 'Create copy', noLabel: 'Decline',
        then: [{ op: 'offerCastNotedCardCopy' }] },
    ],
  }],
}

// Op: `putMagarPuppet` — notes target instant/sorcery card in your graveyard and puts it onto the
// battlefield face down as a 3/3 creature with the noted-card combat damage trigger and leaves-exile replacement.
export const putMagarPuppet = defineOp({
  op: 'putMagarPuppet',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const controller = resolvePlayer(ctx, 'you')
    if (!controller || controller.isEliminated) return undefined
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const cardId = step.card ?? (Array.isArray(bound) ? bound[0] : bound)?.cardId
    if (typeof cardId !== 'string') return undefined
    const idx = (controller.graveyardCards ?? []).findIndex((c) => c.id === cardId && c.isToken !== true)
    if (idx < 0) return undefined
    const card = controller.graveyardCards[idx]
    if (!/\b(?:Instant|Sorcery)\b/i.test((card.type_line ?? '').split('//', 1)[0])) return undefined
    const notedSnapshot = structuredClone(card)
    controller.graveyardCards.splice(idx, 1)
    controller.graveyardCount = controller.graveyardCards.length
    clearExileState(card)
    const permanent = putFaceDownCardOntoBattlefield(controller, card, 'morph', ctx.turnState)
    permanent.isMagarFaceDown = true
    permanent.magarNotedName = notedSnapshot.name
    permanent.magarNotedCardSnapshot = notedSnapshot
    permanent.leaveBattlefieldExileAsAbility = true
    const exitsAtGrant = Number.isSafeInteger(permanent.battlefieldExits) ? permanent.battlefieldExits : 0
    const compiled = triggeredAbility(MAGAR_COMBAT_TRIGGER).map((trigger) => ({
      ...structuredClone(trigger),
      granted: true,
      exitsAtGrant,
      grantedAtTimestamp: permanent.battlefieldTimestamp ?? ctx.turnState.nextEffectTimestamp ?? 1,
    }))
    permanent.copiedTriggeredAbilities = [...(permanent.copiedTriggeredAbilities ?? []), ...compiled]
    ctx.events.push({
      type: 'permanent-entered',
      cardId: permanent.id,
      seatId: controller.id,
      cardName: 'Face-down creature',
      typeLine: 'Creature',
      enteredFaceDown: true,
    })
    return undefined
  },
  describe: () => 'put target instant or sorcery card onto the battlefield face down as a 3/3 creature',
})
