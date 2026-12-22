import { getScryfallImageUrl, isCounterMarkerCardId, isSupplementalCardType } from '../../card-catalog.mjs'
import {
  adjustCardNumberCounter,
  adjustCardPowerToughness,
  adjustPlusOneCounters,
  changeBattlefieldCardPrinting,
  copyCardToBattlefield,
  createTokenOnBattlefield,
  deleteBattlefieldCard,
  denoteCardAsToken,
  makeTokenCopy,
  rotateBattlefieldCard,
  setDungeonRoom,
  toggleCardCounters,
  toggleCardFace,
  toggleCardNumberCounter,
  toggleCardPowerToughness,
  toggleCardTransform,
  untapBattlefieldCards,
} from '../../table/card-movement.mjs'
import { respond } from './session-and-deck-handlers.mjs'

export function registerManualPermanentHandlers(socket, ctx) {
  const { seats, cardCatalog, log } = ctx

  const findBattlefieldOwner = (cardId) => seats.find((seat) => seat.battlefieldCards.some((card) => card.id === cardId))
  const findHandOwner = (cardId) => seats.find((seat) => seat.handCards.some((card) => card.id === cardId))
  const requireOwnBattlefieldCard = (actor, cardId, actionLabel) => {
    const owner = findBattlefieldOwner(cardId)
    if (owner && owner.id !== actor.id) {
      return { ok: false, error: `Only the controller can ${actionLabel} that permanent.` }
    }
    return { ok: true, owner }
  }

  socket.on('flip-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'flipping a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card flipping is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'flip')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const handOwner = findHandOwner(cardId)
    if (handOwner && handOwner.id !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can flip a card in their hand.' })
    }
    const response = toggleCardFace(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('transform-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'transforming a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card transforming is disabled while rules are enabled.' })
    }
    const handOwner = findHandOwner(cardId)
    if (handOwner && auth.seat.id !== handOwner.id) {
      return respond(acknowledge, { ok: false, error: 'Only the owner can transform a card in their hand.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'transform')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)

    const response = toggleCardTransform(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('rotate-card', (cardId, direction, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'rotating a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Use card abilities to tap or untap permanents while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'rotate')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = rotateBattlefieldCard(seats, cardId, direction)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('untap-battlefield', (acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'untapping your battlefield')
    if (!auth.ok) return respond(acknowledge, auth)
    const seat = auth.seat
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: "Permanents untap automatically during their controller's untap step while rules are enabled." })
    }
    const response = untapBattlefieldCards(seat)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('delete-card', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'deleting a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card deletion is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'delete')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = deleteBattlefieldCard(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('copy-card-to-battlefield', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'copying a card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual card copying is disabled while rules are enabled.' })
    }
    if (payload?.targetSeatId !== undefined && Number(payload.targetSeatId) !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'You can only copy cards onto your own battlefield.' })
    }
    const response = copyCardToBattlefield(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('add-supplemental-card', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adding a supplemental card')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual supplemental card spawning is disabled while rules are enabled.' })
    }
    const seat = auth.seat
    if (seat.pendingInspection || seat.pendingDiscover || seat.pendingCascade || seat.pendingMadness || seat.pendingLandcycling) {
      return respond(acknowledge, { ok: false, error: 'Resolve your current library choice first.' })
    }
    if (typeof payload?.cardId !== 'string' || !Number.isFinite(payload.x) || !Number.isFinite(payload.y)) {
      return respond(acknowledge, { ok: false, error: 'The supplemental card request is invalid.' })
    }

    const card = typeof cardCatalog?.findCardById === 'function' ? cardCatalog.findCardById(payload.cardId) : null
    if (!card || (!isSupplementalCardType(card.type_line) && !isCounterMarkerCardId(card.id))) {
      return respond(acknowledge, { ok: false, error: 'That card is not in the supplemental catalog.' })
    }
    const response = copyCardToBattlefield(seats, {
      card: {
        name: card.name,
        type_line: card.type_line,
        scryfall_uri: card.scryfall_uri,
        imageUrl: getScryfallImageUrl(card.image_uris),
        backImageUrl: getScryfallImageUrl(card.card_faces?.[1]?.image_uris),
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        keywords: card.keywords ?? [],
        keywordValues: card.keywordValues ?? {},
        tokens: card.tokens ?? [],
        enteredTapped: (card.rotation ?? 0) !== 0,
        power: card.power,
        toughness: card.toughness,
        loyalty: card.loyalty,
        colors: card.colors ?? [],
        oracle_text: card.oracle_text ?? card.card_faces?.find((face) => /^Dungeon\b/i.test(face.type_line ?? ''))?.oracle_text,
      },
      targetSeatId: seat.id,
      x: payload.x,
      y: payload.y,
    })
    if (!response.ok) return respond(acknowledge, response)
    log.recordCardMove(seat, card.name, 'extra cards', 'battlefield')
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('create-token', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'creating a token')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token creation is disabled while rules are enabled.' })
    }
    if (payload?.targetSeatId !== undefined && Number(payload.targetSeatId) !== auth.seat.id) {
      return respond(acknowledge, { ok: false, error: 'You can only create tokens on your own battlefield.' })
    }
    const response = createTokenOnBattlefield(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('make-token-copy', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'creating a token copy')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token copying is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'create a token copy of')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = makeTokenCopy(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('denote-token', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'marking a token')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual token toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'mark as a token')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = denoteCardAsToken(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-counters', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'change counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardCounters(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-number-counter', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'change counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardNumberCounter(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('toggle-card-power-toughness', (cardId, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'toggling power and toughness')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual power and toughness toggling is disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, cardId, 'toggle power and toughness on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = toggleCardPowerToughness(seats, cardId)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('change-card-printing', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing a card printing')
    if (!auth.ok) return respond(acknowledge, auth)
    const printingCardId = typeof payload?.printingCardId === 'string' ? payload.printingCardId.trim() : ''
    const catalogPrinting = printingCardId && typeof cardCatalog?.findCardById === 'function'
      ? cardCatalog.findCardById(printingCardId)
      : undefined
    const printingPayload = catalogPrinting
      ? {
        cardId: payload?.cardId,
        imageUrl: getScryfallImageUrl(catalogPrinting.image_uris)
          ?? getScryfallImageUrl(catalogPrinting.card_faces?.[0]?.image_uris)
          ?? payload?.imageUrl,
        backImageUrl: getScryfallImageUrl(catalogPrinting.card_faces?.[1]?.image_uris) ?? undefined,
        scryfall_uri: catalogPrinting.scryfall_uri,
        image_updated_at: catalogPrinting.image_updated_at,
        faceImageUris: catalogPrinting.card_faces?.map((face) => face?.image_uris),
      }
      : {
        cardId: payload?.cardId,
        imageUrl: payload?.imageUrl,
        backImageUrl: payload?.backImageUrl ?? undefined,
        scryfall_uri: payload?.scryfall_uri,
      }
    const response = changeBattlefieldCardPrinting(seats, printingPayload, auth.seat.id)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-card-power-toughness', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting power and toughness')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual power and toughness adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust power and toughness on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustCardPowerToughness(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('set-dungeon-room', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'changing a Dungeon room')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual dungeon room adjustments are disabled while rules are enabled.' })
    }
    const seat = auth.seat
    const response = setDungeonRoom(seats, seat.id, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-plus-one-counters', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting +1/+1 counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustPlusOneCounters(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })

  socket.on('adjust-card-number-counter', (payload, acknowledge) => {
    const auth = ctx.requireActiveSeatedPlayer(socket.id, 'adjusting counters')
    if (!auth.ok) return respond(acknowledge, auth)
    if (ctx.getTurnState().rulesEnabled) {
      return respond(acknowledge, { ok: false, error: 'Manual counter adjustments are disabled while rules are enabled.' })
    }
    const ownCheck = requireOwnBattlefieldCard(auth.seat, payload?.cardId, 'adjust counters on')
    if (!ownCheck.ok) return respond(acknowledge, ownCheck)
    const response = adjustCardNumberCounter(seats, payload)
    if (!response.ok) return respond(acknowledge, response)
    ctx.broadcastTable()
    respond(acknowledge, response)
  })
}
