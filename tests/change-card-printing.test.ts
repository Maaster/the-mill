import { afterEach, describe, expect, it } from 'vitest'
import { io as createClient } from 'socket.io-client'
import { changeBattlefieldCardPrinting } from '../server/table/card-movement.mjs'
import { createTableServer } from '../server.mjs'

const SLD_SOL_RING_IMG = 'https://cards.scryfall.io/grid/front/a/5/a582a225-07f9-4770-885b-bfa99290c049.webp'
const SLD_SOL_RING_BACK = 'https://cards.scryfall.io/grid/back/a/5/a582a225-07f9-4770-885b-bfa99290c049.webp'
const CMM_SOL_RING_IMG = 'https://cards.scryfall.io/grid/front/4/6/46ca0b66-a000-4483-b916-f5b89e710244.webp'
const DELVER_OLD_FRONT = 'https://cards.scryfall.io/grid/front/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.webp'
const DELVER_OLD_BACK = 'https://cards.scryfall.io/grid/back/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.webp'
const DELVER_NEW_FRONT = 'https://cards.scryfall.io/grid/front/a/b/abff6c81-65a4-48fa-ba8f-580f87b0344a.webp'
const DELVER_NEW_BACK = 'https://cards.scryfall.io/grid/back/a/b/abff6c81-65a4-48fa-ba8f-580f87b0344a.webp'

describe('Change battlefield card printing (#378)', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
  const clients: Array<ReturnType<typeof createClient>> = []

  afterEach(async () => {
    while (clients.length > 0) clients.pop()!.disconnect()
    while (servers.length > 0) await servers.pop()!.close()
  })

  it('updates only printing art fields while preserving all board state and rules data', () => {
    const permanent = {
      id: 'sol-1',
      name: 'Sol Ring',
      type_line: 'Artifact',
      oracle_text: '{T}: Add {C}{C}.',
      mana_cost: '{1}',
      cmc: 1,
      keywords: ['Indestructible'],
      imageUrl: SLD_SOL_RING_IMG,
      backImageUrl: SLD_SOL_RING_BACK,
      scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring',
      x: 37,
      y: 62,
      rotation: 90,
      plusOneCounters: 3,
      minusOneCounters: 1,
      showPlusOneCounters: true,
      numberCounter: 5,
      showNumberCounter: true,
      counters: { charge: 4 },
      damageMarked: 2,
      deathtouchDamageMarked: true,
      attachedToCardId: 'host-99',
      isToken: true,
      enteredTurnNumber: 2,
      battlefieldTimestamp: 17,
      powerModifier: 2,
      toughnessModifier: -1,
      showPowerToughness: true,
    }
    const seats = [{ id: 1, battlefieldCards: [permanent] }]

    const result = changeBattlefieldCardPrinting(seats, {
      cardId: 'sol-1',
      imageUrl: CMM_SOL_RING_IMG,
      backImageUrl: undefined,
      scryfall_uri: 'https://scryfall.com/card/cmm/410/sol-ring',
      image_updated_at: '2026-01-01',
    })

    expect(result).toEqual({ ok: true })
    expect(permanent.imageUrl).toBe(CMM_SOL_RING_IMG)
    expect(permanent.backImageUrl).toBeUndefined()
    expect(permanent.scryfall_uri).toBe('https://scryfall.com/card/cmm/410/sol-ring')
    expect((permanent as Record<string, unknown>).image_updated_at).toBe('2026-01-01')

    // Every single gameplay / board-state property is untouched
    expect(permanent.id).toBe('sol-1')
    expect(permanent.name).toBe('Sol Ring')
    expect(permanent.type_line).toBe('Artifact')
    expect(permanent.oracle_text).toBe('{T}: Add {C}{C}.')
    expect(permanent.mana_cost).toBe('{1}')
    expect(permanent.cmc).toBe(1)
    expect(permanent.keywords).toEqual(['Indestructible'])
    expect(permanent.x).toBe(37)
    expect(permanent.y).toBe(62)
    expect(permanent.rotation).toBe(90)
    expect(permanent.plusOneCounters).toBe(3)
    expect(permanent.minusOneCounters).toBe(1)
    expect(permanent.showPlusOneCounters).toBe(true)
    expect(permanent.numberCounter).toBe(5)
    expect(permanent.showNumberCounter).toBe(true)
    expect(permanent.counters).toEqual({ charge: 4 })
    expect(permanent.damageMarked).toBe(2)
    expect(permanent.deathtouchDamageMarked).toBe(true)
    expect(permanent.attachedToCardId).toBe('host-99')
    expect(permanent.isToken).toBe(true)
    expect(permanent.enteredTurnNumber).toBe(2)
    expect(permanent.battlefieldTimestamp).toBe(17)
    expect(permanent.powerModifier).toBe(2)
    expect(permanent.toughnessModifier).toBe(-1)
    expect(permanent.showPowerToughness).toBe(true)
  })

  it('updates both faces of a transformed DFC without altering transform state or face rules', () => {
    const dfc = {
      id: 'delver-1',
      name: 'Delver of Secrets // Insectile Aberration',
      type_line: 'Creature — Human Insect',
      isTransformed: true,
      transformFront: { type_line: 'Creature — Human Wizard', power: '1', toughness: '1' },
      power: '3',
      toughness: '2',
      imageUrl: DELVER_OLD_FRONT,
      backImageUrl: DELVER_OLD_BACK,
      scryfall_uri: 'https://scryfall.com/card/isd/51/delver-of-secrets-insectile-aberration',
      card_faces: [
        {
          name: 'Delver of Secrets',
          type_line: 'Creature — Human Wizard',
          oracle_text: 'At the beginning of your upkeep, look at the top card of your library.',
          power: '1',
          toughness: '1',
          image_uris: { normal: DELVER_OLD_FRONT, grid: DELVER_OLD_FRONT },
        },
        {
          name: 'Insectile Aberration',
          type_line: 'Creature — Human Insect',
          oracle_text: 'Flying',
          power: '3',
          toughness: '2',
          image_uris: { normal: DELVER_OLD_BACK, grid: DELVER_OLD_BACK },
        },
      ],
    }
    const seats = [{ id: 1, battlefieldCards: [dfc] }]

    const result = changeBattlefieldCardPrinting(seats, {
      cardId: 'delver-1',
      imageUrl: DELVER_NEW_FRONT,
      backImageUrl: DELVER_NEW_BACK,
      scryfall_uri: 'https://scryfall.com/card/mid/47/delver-of-secrets-insectile-aberration',
      faceImageUris: [{ grid: DELVER_NEW_FRONT }, { grid: DELVER_NEW_BACK }],
    })

    expect(result).toEqual({ ok: true })
    expect(dfc.isTransformed).toBe(true)
    expect(dfc.transformFront).toEqual({ type_line: 'Creature — Human Wizard', power: '1', toughness: '1' })
    expect(dfc.imageUrl).toBe(DELVER_NEW_FRONT)
    expect(dfc.backImageUrl).toBe(DELVER_NEW_BACK)
    expect(dfc.card_faces[0].image_uris).toEqual({ grid: DELVER_NEW_FRONT })
    expect(dfc.card_faces[1].image_uris).toEqual({ grid: DELVER_NEW_BACK })
    expect(dfc.card_faces[0].oracle_text).toBe('At the beginning of your upkeep, look at the top card of your library.')
    expect(dfc.card_faces[1].oracle_text).toBe('Flying')
  })

  it('rejects face-down cards, missing cards, and invalid image/Scryfall URLs', () => {
    const seats = [{
      id: 1,
      battlefieldCards: [{
        id: 'morph-1',
        name: 'Willbender',
        type_line: 'Creature — Human Wizard',
        imageUrl: SLD_SOL_RING_IMG,
        isFlipped: true,
      }],
    }]

    expect(changeBattlefieldCardPrinting(seats, {
      cardId: 'morph-1',
      imageUrl: CMM_SOL_RING_IMG,
    }, 2)).toEqual({ ok: false, error: 'You can only change the printing of cards on your own battlefield.' })

    expect(changeBattlefieldCardPrinting(seats, {
      cardId: 'morph-1',
      imageUrl: CMM_SOL_RING_IMG,
    }, 1)).toEqual({ ok: false, error: 'Face-down cards cannot have their printing changed.' })

    expect(changeBattlefieldCardPrinting(seats, {
      cardId: 'does-not-exist',
      imageUrl: CMM_SOL_RING_IMG,
    })).toEqual({ ok: false, error: 'That card is no longer on a battlefield.' })

    expect(changeBattlefieldCardPrinting(seats, {
      cardId: 'morph-1',
      imageUrl: 'https://evil.example/fake.webp',
    })).toEqual({ ok: false, error: 'The card printing request is invalid.' })

    expect(changeBattlefieldCardPrinting(seats, {
      cardId: 'morph-1',
      imageUrl: CMM_SOL_RING_IMG,
      scryfall_uri: 'https://evil.example/card/1',
    })).toEqual({ ok: false, error: 'The card printing request is invalid.' })
  })

  it('supports /api/cards/search?exact=1 and Socket.IO change-card-printing while rules are enabled', async () => {
    const sldSolRing = {
      id: 'a582a225-07f9-4770-885b-bfa99290c049',
      name: 'Sol Ring',
      type_line: 'Artifact',
      mana_cost: '{1}',
      cmc: 1,
      oracle_text: '{T}: Add {C}{C}.',
      keywords: [],
      colors: [],
      set: 'sld',
      collector_number: '2587',
      image_uris: { grid: SLD_SOL_RING_IMG },
      scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring',
    }
    const cmmSolRing = {
      id: '46ca0b66-a000-4483-b916-f5b89e710244',
      name: 'Sol Ring',
      type_line: 'Artifact',
      mana_cost: '{1}',
      cmc: 1,
      oracle_text: '{T}: Add {C}{C}.',
      keywords: [],
      colors: [],
      set: 'cmm',
      collector_number: '410',
      image_uris: { grid: CMM_SOL_RING_IMG },
      scryfall_uri: 'https://scryfall.com/card/cmm/410/sol-ring',
    }
    const solTalisman = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Sol Ring Talisman',
      type_line: 'Artifact',
      mana_cost: '',
      cmc: 0,
      oracle_text: '',
      keywords: [],
      colors: [],
      set: 'mh2',
      collector_number: '236',
      image_uris: { grid: DELVER_OLD_FRONT },
      scryfall_uri: 'https://scryfall.com/card/mh2/236/sol-ring-talisman',
    }
    const allCards = [sldSolRing, cmmSolRing, solTalisman]

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      cardCatalog: {
        getStatus: () => ({ ready: true, cardCount: allCards.length }),
        isImporting: () => false,
        findCardById: (id: string) => allCards.find((card) => card.id === id),
        findPlayableCardByName: (name: string) => allCards.find((card) => card.name === name) ?? null,
        findCardsByExactName: (name: string) => allCards.filter((card) => card.name.toLowerCase() === name.toLowerCase()),
        findCardsByNameFragment: (frag: string) => allCards.filter((card) => card.name.toLowerCase().includes(frag.toLowerCase())),
        findSupplementalCards: () => [],
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    // Exact search returns only exact printings and includes collector_number
    const exactRes = await fetch(`http://127.0.0.1:${port}/api/cards/search?query=Sol%20Ring&exact=1`)
    expect(exactRes.status).toBe(200)
    const exactBody = await exactRes.json() as { ready: boolean; cards: Array<{ id: string; set: string; collector_number: string }> }
    expect(exactBody.ready).toBe(true)
    expect(exactBody.cards.map((card) => `${card.set}#${card.collector_number}`)).toEqual(['sld#2587', 'cmm#410'])

    // Fragment search still returns substring matches
    const fragRes = await fetch(`http://127.0.0.1:${port}/api/cards/search?query=Sol%20Ring`)
    const fragBody = await fragRes.json() as { cards: Array<{ name: string }> }
    expect(fragBody.cards.map((card) => card.name)).toEqual(['Sol Ring', 'Sol Ring', 'Sol Ring Talisman'])

    // Claim Seat 1 (Alice) and Seat 2 (Bob) before seeding game state
    const aliceClient = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    const bobClient = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    clients.push(aliceClient, bobClient)
    expect((await new Promise<{ ok: boolean }>((resolve) => aliceClient.emit('claim-seat', 1, resolve))).ok).toBe(true)
    expect((await new Promise<{ ok: boolean }>((resolve) => bobClient.emit('claim-seat', 2, resolve))).ok).toBe(true)

    // Seed a rules-enabled game with Seat 1 holding a tapped SLD Sol Ring with counters
    await fetch(`http://127.0.0.1:${port}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            battlefieldCards: [{
              id: 'bf-sol-1',
              name: 'Sol Ring',
              type_line: 'Artifact',
              imageUrl: SLD_SOL_RING_IMG,
              scryfall_uri: sldSolRing.scryfall_uri,
              rotation: 90,
              plusOneCounters: 2,
              showPlusOneCounters: true,
              x: 42,
              y: 58,
            }],
          },
          { id: 2, occupied: true, playerName: 'Bob', battlefieldCards: [] },
        ],
        turnState: {
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      }),
    })

    // Unseated spectator is rejected
    const spectator = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    clients.push(spectator)
    const unseatedRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      spectator.emit('change-card-printing', {
        cardId: 'bf-sol-1',
        printingCardId: cmmSolRing.id,
      }, resolve)
    })
    expect(unseatedRes.ok).toBe(false)

    // Seat 2 (opponent) cannot change Seat 1's battlefield card printing
    const opponentRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      bobClient.emit('change-card-printing', {
        cardId: 'bf-sol-1',
        printingCardId: cmmSolRing.id,
        imageUrl: CMM_SOL_RING_IMG,
        scryfall_uri: cmmSolRing.scryfall_uri,
      }, resolve)
    })
    expect(opponentRes).toEqual({ ok: false, error: 'You can only change the printing of cards on your own battlefield.' })

    // Seat 1 (controller) can change her own unreadable SLD Sol Ring to CMM while rules are enabled
    const tableStateUpdated = new Promise<Array<{ id: number; battlefieldCards: Array<Record<string, unknown>> }>>((resolve) => {
      const onState = (seatsPayload: Array<{ id: number; battlefieldCards: Array<Record<string, unknown>> }>) => {
        const card = seatsPayload?.[0]?.battlefieldCards?.find((item) => item.id === 'bf-sol-1')
        if (card?.imageUrl === CMM_SOL_RING_IMG) {
          aliceClient.off('table-state', onState)
          resolve(seatsPayload)
        }
      }
      aliceClient.on('table-state', onState)
    })

    const changeRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      aliceClient.emit('change-card-printing', {
        cardId: 'bf-sol-1',
        printingCardId: cmmSolRing.id,
        imageUrl: CMM_SOL_RING_IMG,
        scryfall_uri: cmmSolRing.scryfall_uri,
      }, resolve)
    })

    expect(changeRes).toEqual({ ok: true })
    const updatedSeats = await tableStateUpdated
    const updatedCard = updatedSeats[0].battlefieldCards.find((item) => item.id === 'bf-sol-1')!
    expect(updatedCard.imageUrl).toBe(CMM_SOL_RING_IMG)
    expect(updatedCard.scryfall_uri).toBe(cmmSolRing.scryfall_uri)
    expect(updatedCard.rotation).toBe(90)
    expect(updatedCard.plusOneCounters).toBe(2)
    expect(updatedCard.x).toBe(42)
    expect(updatedCard.y).toBe(58)
    expect(server.getTurnState().turnNumber).toBe(3)
    expect(server.getTurnState().stack).toEqual([])
  })
})
