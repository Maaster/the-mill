// Extended player-mark handlers.

import { isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { findAvailableBattlefieldPosition } from '../../../rules-permanents.mjs'
import { changeLifeTotalForRules, exilePermanentForRules, markEnergyPaidOrLostThisTurn } from '../../../rules-state.mjs'
import { putCardIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { recordChosenRingBearer, temptPlayerWithRing } from '../../../rules-state/ring-tempts.mjs'
import { getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { returnLinkedExileCards } from '../../../rules-state/rules-linked-exile.mjs'
import { phaseInPermanentGroup } from '../../../rules-state/rules-phasing.mjs'
import { moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { clearExileState, linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { CREATURE_CARD, LAND_CARD, sourceId, turn } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const PLAYER_TURN_MARKS = {
  // Look at the top data.count cards of this player's library: the chosen
  // card (`card`, if any) goes to hand or exile (data.destination); the rest go
  // to the bottom (shuffled unless data.shuffleRemainder is false).
  topCardsSharingTypeSettled: (ctx, seat, step) => {
    const library = seat.mainDeck
    if (!Array.isArray(library)) return 'The library is unavailable.'
    const count = Math.min(step.data?.count ?? 0, library.length)
    if (count === 0) return undefined
    const topCards = library.slice(-count)
    let selected = null
    if (typeof step.card === 'string') {
      const index = topCards.findIndex((entry) => entry.id === step.card)
      if (index < 0) return 'The selected card no longer shares a creature type among the inspected cards.'
      ;[selected] = topCards.splice(index, 1)
    }
    library.splice(library.length - count, count)
    if (step.data?.shuffleRemainder !== false) shuffleCards(topCards)
    library.unshift(...topCards)
    seat.deckCount = library.length
    if (!selected) return undefined
    if (step.data?.destination === 'hand') {
      seat.handCards ??= []
      seat.handCards.push(selected)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-revealed-into-hand', seatId: seat.id, cardId: selected.id, cardName: selected.name,
        sourceCardId: sourceId(ctx) })
    } else {
      seat.exileCards ??= []
      seat.exileCards.push(selected)
      seat.exileCount = seat.exileCards.length
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: selected.id, cardName: selected.name,
        reason: 'Conjurer’s Mantle' })
    }
    return undefined
  },
  // The named card (`card`) is put into this player's hand from their library
  // (value 'library', then the library is shuffled) or graveyard, revealed.
  // `value`: the zone ('library' or 'graveyard'), or else where the card is.
  namedCardFoundToHand: (ctx, seat, rawStep) => {
    const step = rawStep.value !== undefined ? rawStep
      : { ...rawStep, value: (seat.mainDeck ?? []).some((entry) => entry.id === rawStep.card) ? 'library' : 'graveyard' }
    const zone = step.value === 'library' ? seat.mainDeck : seat.graveyardCards
    const card = zone?.find((entry) => entry.id === step.card)
    if (!card) return 'Choose a matching card still in your library or graveyard, or decline.'
    const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
    if (!moved.ok) return moved.error
    if (step.value === 'library') shuffleLibraryForEffect(seat, ctx.events)
    ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, cardName: card.name, destination: 'hand' })
    return undefined
  },
  // Pyxis of Pandemonium: the cards exiled with the source are turned face
  // up; permanent cards among them enter under their owners' control.
  pyxisCardsReturned: (ctx) => {
    for (const exileZone of ctx.seats) {
      for (const card of (exileZone.exileCards ?? []).filter((entry) => entry.exiledWithCardId === sourceId(ctx))) {
        delete card.faceDown
        delete card.exiledWithCardId
        if (!/\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i.test((card.type_line ?? '').split('//', 1)[0])) {
          continue
        }
        exileZone.exileCards.splice(exileZone.exileCards.indexOf(card), 1)
        exileZone.exileCount = exileZone.exileCards.length
        clearExileState(card)
        const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId && !seat.isEliminated) ?? exileZone
        const position = findAvailableBattlefieldPosition(owner)
        Object.assign(card, { rotation: 0, x: position.x, y: position.y, enteredTurnNumber: turn(ctx),
          damageMarked: 0, deathtouchDamageMarked: false })
        owner.battlefieldCards ??= []
        owner.battlefieldCards.push(card)
        owner.battlefieldCount = owner.battlefieldCards.length
        ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id,
          ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id, name: card.name,
          scryfallUri: card.scryfall_uri, typeLine: card.type_line, keywords: card.keywords ?? [],
          keywordValues: card.keywordValues, tokens: card.tokens ?? [], sourceZone: 'exile' })
      }
      exileZone.exileCount = exileZone.exileCards?.length ?? 0
    }
  },
  // Northampton Farm: the chosen linked creature card (`card`; none when
  // there is none) returns to the battlefield under this player's control;
  // the other cards exiled with the source (data.sourceCardId) go to their
  // owners' hands.
  // `data.sourceCardId`: a card id, or 'source' (the resolving object's source).
  linkedExileSettled: (ctx, seat, step) => {
    const sourceCardId = step.data?.sourceCardId === 'source' ? ctx.stackObject.sourceCardId : step.data?.sourceCardId
    return returnLinkedExileCards(ctx.seats, ctx.turnState, sourceCardId, seat.id, ctx.events,
      step.card, false, false, step.card === undefined) ?? undefined
  },
  // Bison Whistle: the inspected top card (`card`) goes to this player's hand,
  // graveyard, or battlefield (`value`).
  bisonWhistleTopMoved: (ctx, seat, step) => {
    const card = seat.mainDeck?.at(-1)
    if (!card || card.id !== step.card) return "Bison Whistle's inspected card is no longer on top of the library."
    if (step.value === 'battlefield' && isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library')) return undefined
    seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
    if (step.value === 'hand') {
      seat.handCards ??= []
      seat.handCards.push(card)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-revealed-into-hand', seatId: seat.id, cardId: card.id, cardName: card.name,
        sourceCardId: sourceId(ctx) })
    } else if (step.value === 'graveyard') {
      putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      ctx.events.push({ type: 'card-moved-to-graveyard', seatId: seat.id, cardId: card.id, cardName: card.name,
        sourceCardId: sourceId(ctx) })
    } else {
      const position = findAvailableBattlefieldPosition(seat)
      card.rotation = 0
      card.x = position.x
      card.y = position.y
      card.enteredTurnNumber = turn(ctx)
      card.ownerSeatId ??= seat.id
      seat.battlefieldCards ??= []
      seat.battlefieldCards.push(card)
      seat.battlefieldCount = seat.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: seat.id, ownerSeatId: card.ownerSeatId,
        cardName: card.name, typeLine: card.type_line, sourceZone: 'library' })
    }
    return undefined
  },
  // Apple of Eden: this player's hand is exiled face down; the ability's
  // controller may play those cards this turn (they return at end step).
  handExiledForAppleOfEden: (ctx, seat) => {
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject.controllerSeatId && !entry.isEliminated)
    if (!controller) return undefined
    for (const card of [...(seat.handCards ?? [])]) {
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      card.faceDown = true
      linkExiledCard(card, ctx.stackObject)
      card.appleOfEdenControllerSeatId = controller.id
      card.appleOfEdenReturnAtEndStepTurnNumber = turn(ctx)
      card.landImpulsePermission = { controllerSeatId: controller.id, sourceCardId: sourceId(ctx), kind: 'play',
        duration: 'endOfCurrentTurn', anyColorMana: true, grantedAtTurnNumber: turn(ctx) }
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand', sourceSeatId: seat.id,
        targetSeatId: controller.id })
      if (!moved.ok) return moved.error
    }
    return undefined
  },
  // Reflecting Mirror: the spell (data.spellId) targeting only the ability's
  // controller now targets this player instead.
  spellRedirectedToPlayer: (ctx, seat, step) => {
    const spell = (ctx.turnState.stack ?? []).find((item) => item.id === step.data?.spellId && item.kind === 'spell')
    const currentTarget = spell?.targets?.[0]
    const currentSeatId = currentTarget?.seatId ?? currentTarget?.targetSeatId
    if (!spell || spell.targets.length !== 1 || currentSeatId !== ctx.stackObject.controllerSeatId
      || seat.id === currentSeatId) return undefined
    const redirected = { ...currentTarget }
    if (Object.hasOwn(currentTarget, 'seatId') || !Object.hasOwn(currentTarget, 'targetSeatId')) redirected.seatId = seat.id
    if (Object.hasOwn(currentTarget, 'targetSeatId')) redirected.targetSeatId = seat.id
    spell.targets[0] = redirected
    const replace = (value) => {
      if (Array.isArray(value)) { for (const item of value) replace(item); return }
      if (!value || typeof value !== 'object') return
      for (const [key, nested] of Object.entries(value)) {
        if (key === 'targetSeatId' && nested === currentSeatId) value[key] = seat.id
        else replace(nested)
      }
    }
    replace(spell.instructions)
    return undefined
  },
  // Every other creature with power `amount` or greater is exiled until the
  // source leaves (nontoken cards are linked to it).
  powerfulCreaturesExiledWithSource: (ctx, seat, step) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source) return undefined
    const minimumPower = evaluateQuantity(ctx, step.amount ?? 0)
    const targetIds = ctx.seats.flatMap((entry) => entry.battlefieldCards ?? [])
      .filter((card) => card.id !== source.card.id)
      .filter((card) => {
        const characteristics = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats,
          ctx.turnState)
        return isCreature(card, characteristics) && Number.isSafeInteger(characteristics.power)
          && characteristics.power >= minimumPower
      })
      .map((card) => card.id)
    source.card.returnLinkedExileOnLeave = true
    for (const cardId of targetIds) {
      const target = findBattlefieldCard(ctx.seats, cardId)
      if (!target) continue
      const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
      const exiled = exilePermanentForRules(ctx.seats, ctx.turnState, cardId)
      if (!exiled) continue
      ctx.events.push(exiled.event)
      const owner = ctx.seats.find((entry) => entry.id === ownerSeatId)
      const exiledCard = owner?.exileCards?.find((card) => card.id === cardId)
      if (exiledCard && exiledCard.isToken !== true) exiledCard.exiledWithCardId = source.card.id
    }
    return undefined
  },
  // Cards put into a graveyard from the battlefield this turn (artifacts,
  // creatures, enchantments, lands) return to the battlefield tapped.
  graveyardArrivalsReturnedTapped: (ctx) => {
    const cardIds = new Set(ctx.turnState.cardsPutIntoGraveyardFromBattlefieldThisTurn ?? [])
    for (const seat of ctx.seats) {
      for (const card of [...(seat.graveyardCards ?? [])]) {
        if (!cardIds.has(card.id)
          || !/\b(?:Artifact|Creature|Enchantment|Land)\b/i.test((card.type_line ?? '').split(/\s+[—-]/, 1)[0])
          || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard')) continue
        const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        const owner = ctx.seats.find((candidate) => candidate.id === ownerSeatId && !candidate.isEliminated)
        if (!owner) continue
        seat.graveyardCards.splice(seat.graveyardCards.indexOf(card), 1)
        seat.graveyardCount = seat.graveyardCards.length
        Object.assign(card, { rotation: 90, damageMarked: 0, deathtouchDamageMarked: false, plusOneCounters: 0,
          minusOneCounters: 0, showPlusOneCounters: false, isFlipped: false, isTransformed: false,
          isMorphedFaceDown: false, isDisguisedFaceDown: false, isCloakedFaceDown: false, isManifestedFaceDown: false })
        owner.battlefieldCards ??= []
        owner.battlefieldCards.push(card)
        owner.battlefieldCount = owner.battlefieldCards.length
        ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id, ownerSeatId,
          cardName: card.name, typeLine: card.type_line, sourceZone: 'graveyard', enteredTapped: true })
      }
    }
    return undefined
  },
  // Cranial Archive: this player's graveyard goes into its owners' libraries,
  // each shuffled.
  graveyardShuffledIntoLibrary: (ctx, seat) => {
    const cards = [...(seat.graveyardCards ?? [])]
    seat.graveyardCards = []
    seat.graveyardCount = 0
    for (const card of cards) {
      const owner = ctx.seats.find((entry) => entry.id === card.ownerSeatId) ?? seat
      owner.mainDeck ??= []
      owner.mainDeck.push(card)
      owner.deckCount = owner.mainDeck.length
      shuffleLibraryForEffect(owner, ctx.events)
    }
    if (cards.length === 0 && Array.isArray(seat.mainDeck)) shuffleLibraryForEffect(seat, ctx.events)
  },
  // Report a dice roll already made (data.sides, data.results).
  diceRolled: (ctx, seat, step) => {
    const results = step.data?.results ?? []
    ctx.events.push({ type: 'dice-rolled', seatId: seat.id, sourceCardId: sourceId(ctx), dieSides: step.data?.sides,
      results, result: results.reduce((sum, result) => sum + result, 0),
      ...(Number.isSafeInteger(step.data?.modifier) ? { modifier: step.data.modifier } : {}) })
  },
  // Negative Zone Portal: a random card exiled with the source returns to its
  // owner's hand.
  randomLinkedExileReturned: (ctx) => {
    const linked = ctx.seats.flatMap((seat) => (seat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === sourceId(ctx)))
    if (linked.length === 0) return
    const returned = linked[randomInt(linked.length)]
    const owner = ctx.seats.find((seat) => seat.exileCards?.includes(returned))
    owner.exileCards.splice(owner.exileCards.indexOf(returned), 1)
    owner.exileCount = owner.exileCards.length
    clearExileState(returned)
    owner.handCards ??= []
    owner.handCards.push(returned)
    owner.handCount = owner.handCards.length
    ctx.events.push({ type: 'card-returned-to-hand', seatId: owner.id, cardId: returned.id, cardName: returned.name,
      sourceCardId: sourceId(ctx) })
  },
  // Hearse / Pit of Offerings: the targeted graveyard cards are exiled and
  // recorded on the source (value 'linked': added to the Hearse list).
  targetedGraveyardCardsExiled: (ctx, seat, step) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    const exiledCardIds = []
    for (const target of ctx.stackObject.targets ?? []) {
      if (typeof target.cardId !== 'string') continue
      const owner = ctx.seats.find((entry) => entry.graveyardCards?.some((item) => item.id === target.cardId))
      const card = owner?.graveyardCards.find((item) => item.id === target.cardId && item.isToken !== true)
      if (!owner || !card) continue
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
        targetSeatId: owner.id })
      if (!moved.ok) return moved.error
      exiledCardIds.push(card.id)
      ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id })
    }
    if (source) {
      if (step.value === 'linked') {
        source.card.hearseExiledCardIds = [...new Set([...(source.card.hearseExiledCardIds ?? []), ...exiledCardIds])]
      } else source.card.pitOfOfferingsExiledCardIds = exiledCardIds
    }
    return undefined
  },
  // Memory Jar: the player's hand is exiled face down, returning at the next
  // end step.
  memoryJarExiled: (ctx, seat) => {
    const cards = seat.handCards?.splice(0) ?? []
    seat.handCount = seat.handCards?.length ?? 0
    seat.exileCards ??= []
    for (const card of cards) {
      linkExiledCard(card, ctx.stackObject)
      card.memoryJarSourceCardId = sourceId(ctx)
      card.memoryJarControllerSeatId = ctx.stackObject.controllerSeatId
      card.memoryJarReturnAtNextEndStep = true
      card.memoryJarSourceName = ctx.stackObject.cardSnapshot?.name ?? 'Memory Jar'
      card.faceDown = true
      card.ownerSeatId ??= seat.id
      seat.exileCards.push(card)
    }
    seat.exileCount = seat.exileCards.length
  },
  // Bottled Cloister: the player's hand is exiled face down, linked to the
  // source.
  handExiledFaceDownWithSource: (ctx, seat) => {
    for (const card of [...(seat.handCards ?? [])]) {
      card.ownerSeatId ??= seat.id
      card.faceDown = true
      linkExiledCard(card, ctx.stackObject)
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand', sourceSeatId: seat.id,
        targetSeatId: seat.id })
      if (!moved.ok) return moved.error
    }
    return undefined
  },
  // Urza's Bauble: the ability's controller looks at a random card in this
  // player's hand (a private event).
  randomHandCardLooked: (ctx, seat) => {
    if (!Array.isArray(seat.handCards) || seat.handCards.length === 0) return
    const card = seat.handCards[randomInt(seat.handCards.length)]
    ctx.events.push({ type: 'card-looked-at', cardId: card.id, cardName: card.name, seatId: seat.id,
      viewerSeatId: ctx.stackObject.controllerSeatId, privateToSeatId: ctx.stackObject.controllerSeatId,
      reason: "Urza's Bauble" })
  },
  // The player's hand and graveyard go into their library (shuffled by the
  // next step).
  handAndGraveyardIntoLibrary: (ctx, seat) => {
    if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards) || !Array.isArray(seat.graveyardCards)) {
      return 'The player cannot shuffle their hand and graveyard into their library.'
    }
    seat.mainDeck.push(...seat.handCards, ...seat.graveyardCards)
    seat.handCards = []
    seat.graveyardCards = []
    seat.handCount = 0
    seat.graveyardCount = 0
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // Doubling Cube: the player's mana pool (and its snow and restricted parts)
  // doubles.
  manaPoolDoubled: (ctx, seat) => {
    const colors = ['white', 'blue', 'black', 'red', 'green', 'colorless']
    const limit = Math.floor(Number.MAX_SAFE_INTEGER / 2)
    const doubles = (counters) => Object.fromEntries(colors.map((color) => {
      const amount = counters?.[color] ?? 0
      return [color, Number.isSafeInteger(amount) && amount >= 0 && amount <= limit ? amount * 2 : null]
    }))
    const manaCounters = doubles(seat.manaCounters)
    const snowManaCounters = doubles(seat.snowManaCounters)
    const raw = seat.restrictedManaCounters ?? {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return 'The restricted mana pool is outside the supported range for doubling.'
    }
    const restricted = structuredClone(raw)
    if (Object.values(manaCounters).some((amount) => amount === null)
      || Object.values(snowManaCounters).some((amount) => amount === null)
      || Object.values(restricted).some((pool) => !pool || typeof pool !== 'object' || Array.isArray(pool)
        || colors.some((color) => !Number.isSafeInteger(pool[color] ?? 0) || (pool[color] ?? 0) < 0
          || (pool[color] ?? 0) > limit))) {
      return 'The mana pool is outside the supported range for doubling.'
    }
    for (const pool of Object.values(restricted)) for (const color of colors) pool[color] = (pool[color] ?? 0) * 2
    if (colors.some((color) => snowManaCounters[color] > manaCounters[color])) {
      return 'The snow mana pool is inconsistent with the total mana pool.'
    }
    seat.manaCounters = manaCounters
    seat.snowManaCounters = snowManaCounters
    seat.restrictedManaCounters = restricted
    return undefined
  },
  // The top card of this player's library (it must still be the card named by
  // `card`) moves: value 'hand', 'graveyard', or 'battlefield'.
  libraryTopMoved: (ctx, seat, step) => {
    const card = seat.mainDeck?.at(-1)
    if (!card || card.id !== step.card) return 'The top card of the library has changed.'
    if (step.value === 'hand') {
      const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
      return moved.ok ? undefined : moved.error
    }
    if (step.value === 'battlefield' && isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library')) {
      return 'That permanent card cannot enter the battlefield from the library.'
    }
    seat.mainDeck.pop()
    seat.deckCount = seat.mainDeck.length
    if (step.value === 'graveyard') {
      putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
      return undefined
    }
    const position = findAvailableBattlefieldPosition(seat)
    card.rotation = 0
    card.x = position.x
    card.y = position.y
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(card)
    seat.battlefieldCount = seat.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: seat.id,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id,
      cardName: card.name, typeLine: card.type_line, sourceZone: 'library' })
    return undefined
  },
  // The Ring tempts this player: its level rises (at most 4).
  // (The two-mark form; imported cards use the ringTempts op. RG1: both report `ring-tempted`.)
  ringTempted: (ctx, seat) => temptPlayerWithRing(ctx.turnState, seat.id, null, ctx.events),
  // The creature in data.selectedCardIds becomes this player's Ring-bearer.
  ringBearerChosen: (ctx, seat, step) => {
    const bearerId = step.data?.selectedCardIds?.[0]
    if (typeof bearerId !== 'string') return
    recordChosenRingBearer(ctx.turnState, seat.id, bearerId, ctx.events)
  },
  // Rainbow Vale: this player gains control of the land named by `card`.
  // `card`: a card id, or 'source'.
  landControlGiven: (ctx, seat, step) => {
    const land = findBattlefieldCard(ctx.seats, step.card === 'source' ? ctx.stackObject.sourceCardId : step.card)
    if (!land || land.seat.id === seat.id) return
    land.seat.battlefieldCards.splice(land.seat.battlefieldCards.indexOf(land.card), 1)
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(land.card)
  },
  // Phyrexian Processor: the life paid as it entered (`amount`).
  processorLifePaid: (ctx, seat, step) => {
    if (ctx.stackObject.cardSnapshot) ctx.stackObject.cardSnapshot.processorLifePaid = evaluateQuantity(ctx, step.amount ?? 0)
  },
  // Mox Diamond's entry replacement: `value` is 'kept' (a land was
  // discarded) or 'declined' (the spell goes to the graveyard instead).
  moxDiamondEntry: (ctx, seat, step) => {
    if (ctx.stackObject.cardSnapshot) ctx.stackObject.cardSnapshot.moxDiamondEntryDeclined = step.value === 'declined'
  },
  enduringStory: (ctx, seat) => { seat.hasEnduringStory = true },
  ringOfMarufReplacement: (ctx, seat) => {
    addPlayerEffect(ctx.turnState, { kind: 'drawFromOutsideGame', seatId: seat.id, expires: 'endOfTurnOrUse' },
      { unique: true })
  },
  // Eternity Vessel: the player's life total becomes the source's charge counters.
  lifeToSourceChargeCounters: (ctx, seat) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source) return
    const life = getCounterAmount(source.card, 'charge')
    // RV46R (119.5): the player gains or loses the difference.
    const delta = life - seat.lifeTotal
    if (delta > 0) return { branch: [{ op: 'gainLife', players: { seat: seat.id }, amount: delta, failSilently: true }] }
    if (delta < 0) changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, delta, ctx.events, { reason: 'Eternity Vessel' })
  },
  // Sands of Time: the player's artifacts, creatures, and lands swap tapped
  // and untapped; data.selectedCardIds lists the ones chosen to untap.
  sandsOfTime: (ctx, seat, step) => {
    const selected = new Set(step.data?.selectedCardIds ?? [])
    for (const card of seat.battlefieldCards ?? []) {
      const typeLine = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        .typeLine
      if (!/\b(?:Artifact|Creature|Land)\b/i.test(typeLine.split(/\s+[—-]/, 1)[0])) continue
      const shouldUntap = selected.has(card.id)
      const isTapped = card.rotation === 90
      card.rotation = shouldUntap ? 0 : 90
      if (isTapped === !shouldUntap) continue
      ctx.events.push({ type: shouldUntap ? 'permanent-became-untapped' : 'permanent-became-tapped',
        cardId: card.id, seatId: seat.id, ownerSeatId: card.ownerSeatId ?? seat.id,
        name: card.name, typeLine: card.type_line, reason: 'Sands of Time' })
    }
  },
  // A random nontoken creature card from the player's graveyard to hand.
  randomGraveyardCreatureToHand: (ctx, seat) => {
    const candidates = (seat.graveyardCards ?? []).filter((card) =>
      card.isToken !== true && CREATURE_CARD.test(card.type_line ?? ''))
    if (candidates.length === 0) return
    const card = candidates[Math.floor(Math.random() * candidates.length)]
    seat.graveyardCards.splice(seat.graveyardCards.indexOf(card), 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.handCards ??= []
    seat.handCards.push(card)
    seat.handCount = seat.handCards.length
  },
  // A group of permanents phased out together phases in (data.groupId).
  phaseInGroup: (ctx, seat, step) => {
    const index = seat.phasedOutPermanentGroups?.findIndex((group) => group.id === step.data?.groupId) ?? -1
    if (index < 0) return
    const [group] = seat.phasedOutPermanentGroups.splice(index, 1)
    ctx.events.push(...phaseInPermanentGroup(ctx.seats, group))
  },
  // Cards the player owns that were exiled with the source return to hand.
  linkedExileToHand: (ctx, seat) => {
    for (const exileSeat of ctx.seats) {
      for (const card of [...(exileSeat.exileCards ?? [])]) {
        if (card.exiledWithCardId !== sourceId(ctx)
          || (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id) !== seat.id) continue
        const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
        delete card.faceDown
        delete card.exiledWithCardId
      }
    }
    return undefined
  },
  // Tap up to as many chosen (data.selectedCardIds) untapped artifacts,
  // creatures, and lands as the source has fade counters.
  tapByFadeCounters: (ctx, seat, step) => {
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    if (!source) return
    const amount = Math.max(0, Number.isSafeInteger(source.card.fadeCounters) ? source.card.fadeCounters : 0)
    const eligible = (seat.battlefieldCards ?? []).filter((card) => {
      if ((card.rotation ?? 0) === 90) return false
      const typeLine = deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
        .typeLine
      return /\b(?:Artifact|Creature|Land)\b/i.test(typeLine.split(/\s+[—-]/, 1)[0])
    })
    const selected = (step.data?.selectedCardIds ?? []).map((id) => eligible.find((card) => card.id === id)).filter(Boolean)
    for (const card of selected.slice(0, amount)) {
      card.rotation = 90
      ctx.events.push({ type: 'permanent-became-tapped', cardId: card.id, seatId: seat.id,
        ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id,
        name: card.name, typeLine: card.type_line })
    }
  },
  // The chosen cards (data.cardIds) in the player's graveyard go to the
  // bottom of their library.
  graveyardCardsToLibraryBottom: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.graveyardCards)) return
    const cards = (step.data?.cardIds ?? []).map((id) => {
      const index = seat.graveyardCards.findIndex((card) => card.id === id)
      return index < 0 ? null : seat.graveyardCards.splice(index, 1)[0]
    }).filter(Boolean)
    seat.graveyardCount = seat.graveyardCards.length
    seat.mainDeck.unshift(...cards.reverse())
    seat.deckCount = seat.mainDeck.length
    for (const card of cards) {
      ctx.events.push({ type: 'card-moved', cardId: card.id, seatId: seat.id, sourceZone: 'graveyard',
        destination: 'library', libraryPosition: 'bottom' })
    }
  },
  // The player pays `amount` energy, failing without enough.
  energyPaid: (ctx, seat, step) => {
    const amount = evaluateQuantity(ctx, step.amount ?? 0)
    const energy = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
    if (energy < amount) return 'You no longer have enough energy counters to pay.'
    seat.energyCounters = energy - amount
    markEnergyPaidOrLostThisTurn(ctx.turnState, seat.id, amount)
    return undefined
  },
  // The player pays `amount` life (value: the cause), failing without enough life.
  lifePaid: (ctx, seat, step) => {
    const amount = evaluateQuantity(ctx, step.amount ?? 0)
    if (!Number.isSafeInteger(seat.lifeTotal) || seat.lifeTotal < amount
      || changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, -amount, ctx.events, { cause: step.value }) === null) {
      return 'That player does not have enough life to pay.'
    }
    return undefined
  },
  // The player's lands become the basic land type `value` until end of turn
  // (one effect per land, sharing a timestamp as the legacy choice did).
  controllerLandsBasicType: (ctx, seat, step) => {
    const timestamp = ctx.turnState.nextEffectTimestamp ?? 1
    const effects = (seat.battlefieldCards ?? []).filter((permanent) =>
      LAND_CARD.test(permanent.type_line?.split('—', 1)[0] ?? '')).map((permanent) => ({
      id: randomUUID(), targetCardId: permanent.id, duration: 'untilEndOfTurn', layer: 'type',
      operation: { type: 'setBasicLandSubtype', subtype: step.value }, timestamp,
    }))
    ctx.turnState.continuousEffects ??= []
    ctx.turnState.continuousEffects.push(...effects)
    ctx.turnState.nextEffectTimestamp = timestamp + effects.length
  },
  // The player reveals their hand (recorded for the table).
  handRevealed: (ctx, seat) => {
    ctx.turnState.publicHandRevealEvents ??= []
    ctx.turnState.publicHandRevealEvents.push({ seatId: seat.id, cardIds: (seat.handCards ?? []).map((card) => card.id),
      cardNames: (seat.handCards ?? []).map((card) => card.name) })
  },
  // Moonring Mirror: exile the player's hand face down with the source, then
  // the cards they own that were already exiled with it return to hand.
  moonringMirrorSwap: (ctx, seat) => {
    const priorLinkedCards = ctx.seats.flatMap((exileSeat) => (exileSeat.exileCards ?? [])
      .filter((card) => card.exiledWithCardId === sourceId(ctx)
        && (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id) === seat.id)
      .map((card) => card.id))
    for (const card of [...(seat.handCards ?? [])]) {
      card.ownerSeatId ??= seat.id
      card.faceDown = true
      linkExiledCard(card, ctx.stackObject)
      const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand', sourceSeatId: seat.id,
        targetSeatId: seat.id })
      if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    }
    for (const exileSeat of ctx.seats) {
      for (const card of [...(exileSeat.exileCards ?? [])]) {
        if (!priorLinkedCards.includes(card.id)) continue
        delete card.faceDown
        delete card.exiledWithCardId
        const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
      }
    }
    return undefined
  },
  // Ghost Ark: nontoken artifact creature cards in the graveyard gain unearth.
  unearthArtifactCreatures: (ctx, seat) => {
    for (const card of seat.graveyardCards ?? []) {
      const types = (card.type_line ?? '').split(/\s+[—-]/, 1)[0]
      if (card.isToken !== true && /\bArtifact\b/i.test(types) && /\bCreature\b/i.test(types)) {
        card.ghostArkUnearthGrantedThisTurn = true
      }
    }
  },
  aladdinsLampDrawReplacement: (ctx, seat, step) => {
    const amount = step.amount === undefined ? null : evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount < 1) return step.error ?? 'The draw replacement needs a positive amount.'
    seat.aladdinsLampDrawReplacements ??= []
    seat.aladdinsLampDrawReplacements.push({ amount, turnNumber: turn(ctx), sourceCardId: sourceId(ctx) })
    return undefined
  },
  // Two rad counters whenever this opponent casts a spell, through their
  // next turn.
  radCountersOnSpellCast: (ctx, seat) => {
    if (seat.id === ctx.stackObject.controllerSeatId) return
    addPlayerEffect(ctx.turnState, { kind: 'radCountersOnSpellCast', seatId: seat.id, expires: 'endOfSeatTurn', amount: 2 })
  },
  ticketCounters: (ctx, seat, step) => {
    const amount = evaluateQuantity(ctx, step.amount ?? 1)
    const current = Number.isSafeInteger(seat.ticketCounters) ? seat.ticketCounters : 0
    if (current + amount > 999999) return 'The ticket counter total exceeds the supported limit.'
    seat.ticketCounters = current + amount
    ctx.events.push({ type: 'counter-added', seatId: seat.id, counterType: 'ticket', amount, remaining: seat.ticketCounters })
    return undefined
  },
  // D1: Lumbering Laundry: until end of turn, you may look at face-down creatures you don't control any time.
  lookAtOpponentsFaceDownCreatures: (ctx, seat) => {
    addPlayerEffect(ctx.turnState, { kind: 'lookAtOpponentsFaceDownCreatures', seatId: seat.id, expires: 'endOfTurn' })
  },
  // Planetarium of Wan Shi Tong: look at the top card this turn, and play it
  // this turn if it is a nonland card.
  planetariumTopCard: (ctx, seat) => {
    const top = seat.mainDeck?.at(-1)
    seat.planetariumLookAtTopCardTurnNumber = turn(ctx)
    if (top && !LAND_CARD.test((top.type_line ?? '').split('//', 1)[0])) {
      seat.planetariumTopCardPermission = { cardId: top.id, turnNumber: turn(ctx) }
    }
  },
}
