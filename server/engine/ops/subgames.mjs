// Effect-engine operation for Subgame Cards (#387, CR 730):
// `startSubgame` supports Shahrazad, Enter the Dungeon, The Countdown Is at One,
// Tug of War (with interactive up-to-3 distinct-name permanent selection),
// and Shahrazad and Sindbad (only if no subgames have been played this match).

import { beginSubgame } from '../subgames.mjs'
import { boolean, integer, literal, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

const PERMANENT_TYPES = /\b(?:Artifact|Battle|Creature|Enchantment|Land|Planeswalker)\b/i

function permanentLibraryCandidates(seat) {
  return (seat?.mainDeck ?? []).filter((card) => card && PERMANENT_TYPES.test(String(card.type_line ?? '')))
}

export const startSubgame = defineOp({
  op: 'startSubgame',
  decides: true,
  fields: {
    variant: literal('shahrazad', 'enterTheDungeon', 'countdownIsAtOne', 'tugOfWar'),
    startingLife: optional(integer({ min: 1, max: 100 })),
    sourceName: optional(string({ maxLength: 120 })),
    onlyIfNoSubgamesThisMatch: optional(boolean()),
  },
  execute(ctx, step, { state, answer }) {
    if (step.onlyIfNoSubgamesThisMatch === true && (ctx.turnState?.subgamesPlayedThisMatch ?? 0) > 0) {
      return undefined
    }

    const activeSeats = (ctx.seats ?? []).filter((s) => s && !s.isEliminated)
    if (activeSeats.length === 0) return undefined

    // Tug of War: each active player chooses up to 3 permanent cards with
    // different names from their main-game library to start on the battlefield.
    if (step.variant === 'tugOfWar') {
      const seatIds = state?.seatIds ?? activeSeats.map((s) => s.id)
      const index = state?.index ?? 0
      const chosenBySeat = state?.chosenBySeat ? { ...state.chosenBySeat } : {}

      if (state && answer) {
        if (answer.type !== 'chooseObjects' || !Array.isArray(answer.cardIds)) {
          return 'Choose up to three permanent cards with different names.'
        }
        const currentSeatId = seatIds[index]
        const currentSeat = activeSeats.find((s) => s.id === currentSeatId)
        const candidates = permanentLibraryCandidates(currentSeat)
        const byId = new Map(candidates.map((c) => [c.id, c]))
        const seenNames = new Set()
        if (answer.cardIds.length > 3) return 'Choose at most three permanent cards.'
        for (const id of answer.cardIds) {
          const card = byId.get(id)
          if (!card) return 'Choose only permanent cards from your library.'
          const key = String(card.name ?? '').toLocaleLowerCase('en')
          if (seenNames.has(key)) return 'Chosen permanent cards must have different names.'
          seenNames.add(key)
        }
        chosenBySeat[currentSeatId] = [...answer.cardIds]
        const nextIndex = index + 1
        if (nextIndex < seatIds.length) {
          const nextSeat = activeSeats.find((s) => s.id === seatIds[nextIndex])
          const nextCandidates = permanentLibraryCandidates(nextSeat)
          if (nextCandidates.length > 0) {
            return {
              decision: {
                type: 'chooseObjects',
                chooserSeatId: nextSeat.id,
                prompt: 'Tug of War: Choose up to three permanent cards with different names from your library to start on the subgame battlefield.',
                min: 0,
                max: Math.min(3, nextCandidates.length),
                differentNames: true,
                options: nextCandidates.slice(0, 500).map((c) => ({
                  id: c.id,
                  name: String(c.name ?? 'Card').slice(0, 200),
                  cardName: String(c.name ?? 'Card').slice(0, 200),
                  seatId: nextSeat.id,
                })),
              },
              state: { seatIds, index: nextIndex, chosenBySeat },
            }
          }
          chosenBySeat[nextSeat.id] = []
        }
        beginSubgame(ctx.seats, ctx.turnState, {
          variant: 'tugOfWar',
          startingLife: step.startingLife ?? 5,
          sourceName: step.sourceName ?? 'Tug of War',
          tugOfWarInitialCardIdsBySeatId: chosenBySeat,
        }, ctx.events)
        return undefined
      }

      // First Tug of War prompt
      for (let i = index; i < seatIds.length; i += 1) {
        const s = activeSeats.find((entry) => entry.id === seatIds[i])
        const candidates = permanentLibraryCandidates(s)
        if (candidates.length === 0) {
          chosenBySeat[s.id] = []
          continue
        }
        return {
          decision: {
            type: 'chooseObjects',
            chooserSeatId: s.id,
            prompt: 'Tug of War: Choose up to three permanent cards with different names from your library to start on the subgame battlefield.',
            min: 0,
            max: Math.min(3, candidates.length),
            differentNames: true,
            options: candidates.slice(0, 500).map((c) => ({
              id: c.id,
              name: String(c.name ?? 'Card').slice(0, 200),
              cardName: String(c.name ?? 'Card').slice(0, 200),
              seatId: s.id,
            })),
          },
          state: { seatIds, index: i, chosenBySeat },
        }
      }
      beginSubgame(ctx.seats, ctx.turnState, {
        variant: 'tugOfWar',
        startingLife: step.startingLife ?? 5,
        sourceName: step.sourceName ?? 'Tug of War',
        tugOfWarInitialCardIdsBySeatId: chosenBySeat,
      }, ctx.events)
      return undefined
    }

    // Shahrazad, Enter the Dungeon, The Countdown Is at One
    beginSubgame(ctx.seats, ctx.turnState, {
      variant: step.variant,
      startingLife: step.startingLife,
      sourceName: step.sourceName,
    }, ctx.events)
    return undefined
  },
  describe: () => 'start a Magic subgame',
})
