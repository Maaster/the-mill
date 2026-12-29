// Shared action-declaration pipeline for spell casting, activated abilities, and keyword abilities:
// - Unified target-group socket emit loop (`emitWithTargetGroupLoop`)
// - Shared auto-tap planning & mana-selection tapping helpers
// - Shared target legality (hexproof/shroud) and candidate builders (battlefield/player/stack/graveyard)
// - Shared cost/mana DOM builders (checkbox lists, hybrid/Phyrexian controls, mana cost parsing, counters)

import { isValidManaCost, MANA_COLOR_BY_SYMBOL } from '../../shared/mana-cost.ts'
import type { TableSocket } from '../services/socket.ts'
import type {
  BattlefieldCard,
  KeywordManaCosts,
  LandManaAbilityOption,
  ManaColor,
  SeatSnapshot,
  ServerResponse,
  TargetGroupChoice,
  TurnState,
} from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'
import type { createAutoTapDialogController } from '../ui/auto-tap-dialog.ts'
import {
  collectAutoTapSources,
  mergeManaPools,
  mergeUsableRestrictedMana,
  planAutoTap,
  type AutoTapSelection,
} from '../../shared/auto-tap.ts'
import { chooseTargetGroupAsync, type TargetGroupValue } from './target-group-prompt.ts'

export { isValidManaCost }

export type SeatDisplayNameFn = (seat: Pick<SeatSnapshot, 'id' | 'playerName'>) => string

// Whether a stack object of this kind can be offered for a stack target that
// allows `kinds` (spells only when none are given).
export function allowsStackKind(kinds: readonly string[] | undefined, kind: string): boolean {
  return (kinds ?? ['spell']).includes(kind)
}

export function seatLabelForId(
  seats: readonly SeatSnapshot[],
  seatId: number,
  getSeatDisplayName: SeatDisplayNameFn,
): string {
  const seat = seats.find((candidate) => candidate.id === seatId)
  return seat ? getSeatDisplayName(seat) : `Seat ${seatId}`
}

export type TargetGroupEmitEvent =
  | 'activate-land-ability'
  | 'activate-keyword-ability'
  | 'cast-rule-spell'

// Unified recursive socket emit loop that handles server-driven `targetGroupChoice`
// prompts one at a time, plus an optional `onNeededManaCost` hook for auto-tap retries.
export function emitWithTargetGroupLoop<TState>(opts: {
  socket: TableSocket
  event: TargetGroupEmitEvent
  initialState: TState
  buildPayload: (state: TState) => Record<string, unknown>
  applyTargetGroup: (state: TState, choice: TargetGroupChoice, value: TargetGroupValue) => TState
  sourceName: string
  getSeats: () => SeatSnapshot[]
  getSeatDisplayName: SeatDisplayNameFn
  promptDialog: PromptDialog
  onNeededManaCost?: (
    state: TState,
    response: ServerResponse,
    retry: (nextState: TState) => void,
  ) => boolean
  onResult: (error: Error | null, response: ServerResponse) => void
  onCancel?: () => void
  timeoutMs?: number
}): void {
  const {
    socket,
    event,
    initialState,
    buildPayload,
    applyTargetGroup,
    sourceName,
    getSeats,
    getSeatDisplayName,
    promptDialog,
    onNeededManaCost,
    onResult,
    onCancel,
    timeoutMs = 5000,
  } = opts

  let autoTapAttempted = false
  const send = (state: TState): void => {
    socket.timeout(timeoutMs).emit(event, buildPayload(state), (error: Error | null, response: ServerResponse) => {
      if (!error && !response.ok && response.targetGroupChoice) {
        const choice = response.targetGroupChoice
        void chooseTargetGroupAsync(
          choice,
          sourceName,
          (seatId) => seatLabelForId(getSeats(), seatId, getSeatDisplayName),
          promptDialog,
        ).then((value) => {
          if (value === 'cancelled') {
            onCancel?.()
            return
          }
          send(applyTargetGroup(state, choice, value))
        })
        return
      }
      if (!error && !response.ok && response.neededManaCost && !autoTapAttempted && onNeededManaCost) {
        autoTapAttempted = true
        if (onNeededManaCost(state, response, (nextState) => send(nextState))) return
      }
      onResult(error, response)
    })
  }
  send(initialState)
}

export async function tapManaSelections(
  socket: TableSocket,
  selections: readonly AutoTapSelection[],
): Promise<{ ok: boolean; error?: string; pausedForChoice?: boolean }> {
  // Tap non-filter sources first so Signet/filter activation mana ({1}) is already in the pool.
  const ordered = [...selections].sort((a, b) => (a.activationGenericCost ?? 0) - (b.activationGenericCost ?? 0))
  for (const selection of ordered) {
    const result = await new Promise<ServerResponse>((resolve) => {
      if (selection.kind === 'ability') {
        socket.timeout(5000).emit('activate-land-ability', {
          id: selection.cardId,
          abilityIndex: selection.abilityIndex ?? 0,
          ...(selection.chosenManaColor ? { manaColor: selection.chosenManaColor } : {}),
        }, (error: Error | null, response: ServerResponse) => {
          if (error) resolve({ ok: false, error: 'The table server did not respond.' })
          else resolve(response)
        })
        return
      }
      socket.timeout(5000).emit('tap-land-for-mana', {
        cardId: selection.cardId,
        manaOptionIndex: selection.manaOptionIndex,
      }, (error: Error | null, response: ServerResponse) => {
        if (error) resolve({ ok: false, error: 'The table server did not respond.' })
        else resolve(response)
      })
    })
    if (!result.ok) return { ok: false, error: result.error ?? 'Unable to tap land for mana.' }
    if (result.pendingReplacementOrder || result.pendingKeywordChoice) {
      return { ok: true, pausedForChoice: true }
    }
  }
  return { ok: true }
}

export function tryAutoTapForManaCost(opts: {
  socket: TableSocket
  currentSeat: SeatSnapshot | undefined
  response: ServerResponse
  actionName: string
  autoTapDialog: ReturnType<typeof createAutoTapDialogController>
  getLandManaAbilityChoices: (card: BattlefieldCard) => LandManaAbilityOption[]
  isLandManaOptionAvailable: (cardId: string, option: LandManaAbilityOption) => boolean
  onError: (message: string) => void
  onPausedForChoice: () => void
  onTapped: () => void
  onCancel?: () => void
}): boolean {
  const {
    socket,
    currentSeat,
    response,
    actionName,
    autoTapDialog,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
    onError,
    onPausedForChoice,
    onTapped,
    onCancel,
  } = opts
  if (!currentSeat || !response.neededManaCost) return false
  const sources = collectAutoTapSources(
    currentSeat,
    getLandManaAbilityChoices,
    isLandManaOptionAvailable,
    { includeActivatedManaAbilities: true },
  )
  const usableRestrictedMana = response.usableRestrictedMana
    ?? (response.applicableSpellRestrictions && currentSeat.restrictedManaCounters
      ? mergeUsableRestrictedMana({}, currentSeat.restrictedManaCounters, response.applicableSpellRestrictions)
      : undefined)
  const flags = {
    allowAnyColor: response.allowAnyColor === true,
    allowAnyType: response.allowAnyType === true,
    ...(currentSeat.snowManaCounters ? { snowManaCounters: currentSeat.snowManaCounters } : {}),
    ...(usableRestrictedMana ? { usableRestrictedMana } : {}),
  }
  const plan = planAutoTap(currentSeat.manaCounters, sources, response.neededManaCost, flags)
  if (plan.status === 'unambiguous') {
    void tapManaSelections(socket, plan.selections).then((tapRes) => {
      if (!tapRes.ok) {
        onError(tapRes.error ?? 'Unable to auto-tap lands.')
        return
      }
      if (tapRes.pausedForChoice) {
        onPausedForChoice()
        return
      }
      onTapped()
    })
    return true
  }
  if (plan.status === 'ambiguous') {
    void autoTapDialog.open({
      spellName: actionName,
      basePool: mergeManaPools(currentSeat.manaCounters, usableRestrictedMana),
      cost: response.neededManaCost,
      flags: {
        allowAnyColor: flags.allowAnyColor,
        allowAnyType: flags.allowAnyType,
        ...(currentSeat.snowManaCounters ? { snowManaCounters: currentSeat.snowManaCounters } : {}),
      },
      sources: plan.sources,
      suggested: plan.suggested,
    }).then(async (chosen) => {
      if (!chosen) {
        onCancel?.()
        return
      }
      const tapRes = await tapManaSelections(socket, chosen)
      if (!tapRes.ok) {
        onError(tapRes.error ?? 'Unable to tap selected lands.')
        return
      }
      if (tapRes.pausedForChoice) {
        onPausedForChoice()
        return
      }
      onTapped()
    })
    return true
  }
  return false
}

// --- Target legality & candidate builders ---

export function canActorIgnoreOpponentHexproof(
  actorSeat: SeatSnapshot | undefined,
  turnState: TurnState,
  actorSeatId: number,
  targetSeatId: number,
  targetIsCreature: boolean,
): boolean {
  if (targetSeatId === actorSeatId) return false
  if (targetIsCreature && actorSeat?.canIgnoreOpponentHexproof === true) return true
  if (!targetIsCreature && actorSeat?.canIgnoreOpponentNoncreatureHexproof === true) return true
  // Fallback for synthetic unit-test TurnState snapshots that bypass server/table-view.mjs.
  return (turnState.continuousEffects ?? []).some((effect) =>
    effect.controllerSeatId === actorSeatId
    && (effect.duration === 'untilEndOfTurn' || effect.duration === 'whileSourceOnBattlefield')
    && effect.operation?.type === 'ignoreOpponentHexproofForTargeting'
    && (targetIsCreature || (effect.operation as { includeNoncreature?: boolean }).includeNoncreature === true))
}

export function canTargetBattlefieldPermanent(
  permanent: BattlefieldCard,
  targetSeat: SeatSnapshot,
  actorSeat: SeatSnapshot | undefined,
  turnState: TurnState,
  creatureOnlyHexproofBypass = false,
): boolean {
  if (permanent.cantBeTargeted === true) return false
  const actorSeatId = actorSeat?.id
  const keywords = permanent.keywords ?? []
  if (keywords.some((keyword) => keyword.toLowerCase() === 'shroud')) return false
  const hasHexproof = keywords.some((keyword) => keyword.toLowerCase() === 'hexproof')
  if (!hasHexproof || targetSeat.id === actorSeatId) return true
  if (actorSeatId === undefined) return false
  const isCreature = /\bCreature\b/i.test(permanent.type_line)
  if (creatureOnlyHexproofBypass && !isCreature) return false
  return canActorIgnoreOpponentHexproof(actorSeat, turnState, actorSeatId, targetSeat.id, isCreature)
    || (isCreature && targetSeat.creaturesIgnoreHexproof === true)
}

export function buildPlayerTargetCandidates(
  seats: readonly SeatSnapshot[],
  getSeatDisplayName: SeatDisplayNameFn,
  opts?: {
    excludeSeatId?: number
    requireOccupied?: boolean
    formatLabel?: (seat: SeatSnapshot, displayName: string) => string
  },
): { seat: SeatSnapshot; label: string }[] {
  const requireOccupied = opts?.requireOccupied ?? true
  return seats
    .filter((seat) => (!requireOccupied || seat.occupied)
      && !seat.isEliminated
      && (opts?.excludeSeatId === undefined || seat.id !== opts.excludeSeatId))
    .map((seat) => {
      const displayName = getSeatDisplayName(seat)
      return {
        seat,
        label: opts?.formatLabel ? opts.formatLabel(seat, displayName) : `${displayName} — player`,
      }
    })
}

export function buildGraveyardTargetCandidates(
  seats: readonly SeatSnapshot[],
  getSeatDisplayName: SeatDisplayNameFn,
  opts?: {
    requireOccupied?: boolean
    filter?: (card: SeatSnapshot['graveyardCards'][number], seat: SeatSnapshot) => boolean
    formatLabel?: (card: SeatSnapshot['graveyardCards'][number], seat: SeatSnapshot, displayName: string) => string
  },
): { card: SeatSnapshot['graveyardCards'][number]; seat: SeatSnapshot; label: string }[] {
  const requireOccupied = opts?.requireOccupied ?? true
  return seats
    .filter((seat) => !requireOccupied || seat.occupied)
    .flatMap((seat) => {
      const displayName = getSeatDisplayName(seat)
      return (seat.graveyardCards ?? [])
        .filter((card) => (opts?.filter ? opts.filter(card, seat) : true))
        .map((card) => ({
          card,
          seat,
          label: opts?.formatLabel
            ? opts.formatLabel(card, seat, displayName)
            : `${card.name} — ${displayName}'s graveyard`,
        }))
    })
}

export function buildStackTargetCandidates(
  stack: NonNullable<TurnState['stack']>,
  seats: readonly SeatSnapshot[],
  getSeatDisplayName: SeatDisplayNameFn,
  filter?: (stackObject: NonNullable<TurnState['stack']>[number]) => boolean,
): { stackObject: NonNullable<TurnState['stack']>[number]; label: string }[] {
  return stack
    .filter((stackObject) => (filter ? filter(stackObject) : true))
    .map((stackObject) => ({
      stackObject,
      label: `${stackObject.label} (${seatLabelForId(seats, stackObject.controllerSeatId, getSeatDisplayName)})`,
    }))
}

// --- Shared DOM & mana/counter helpers ---

export function buildSelectOption(value: string, textContent: string): HTMLOptionElement {
  const option = document.createElement('option')
  option.value = value
  option.textContent = textContent
  return option
}

export function buildCheckboxOption(value: string, labelText: string): HTMLLabelElement {
  const label = document.createElement('label')
  const checkbox = document.createElement('input')
  checkbox.type = 'checkbox'
  checkbox.value = value
  label.append(checkbox, document.createTextNode(labelText))
  return label
}

export function renderCheckboxList(
  container: HTMLElement,
  items: readonly { value: string; label: string }[],
  emptyMessage?: string,
): void {
  if (items.length === 0) {
    if (emptyMessage) {
      const empty = document.createElement('p')
      empty.textContent = emptyMessage
      container.replaceChildren(empty)
    } else {
      container.replaceChildren()
    }
    return
  }
  container.replaceChildren(...items.map((item) => buildCheckboxOption(item.value, item.label)))
}

export function renderHybridManaControls(
  container: HTMLElement,
  hybridSymbols: readonly { options: readonly ManaColor[]; genericAmount?: number }[],
): number {
  const elements = hybridSymbols.map((symbol, index) => {
    const label = document.createElement('label')
    label.textContent = `Hybrid symbol ${index + 1} `
    const select = document.createElement('select')
    select.dataset.hybridIndex = String(index)
    select.setAttribute('aria-label', `Payment for hybrid mana symbol ${index + 1}`)
    select.append(buildSelectOption('', 'Choose payment'))
    for (const color of symbol.options) {
      select.append(buildSelectOption(color, color[0].toLocaleUpperCase('en') + color.slice(1)))
    }
    if (Number.isSafeInteger(symbol.genericAmount) && (symbol.genericAmount ?? 0) > 0) {
      select.append(buildSelectOption('generic', `${symbol.genericAmount} generic mana`))
    }
    label.append(select)
    return label
  })
  container.replaceChildren(...elements)
  return elements.length
}

const PHYREXIAN_COLORS = [
  ['white', 'White'],
  ['blue', 'Blue'],
  ['black', 'Black'],
  ['red', 'Red'],
  ['green', 'Green'],
] as const

export function renderPhyrexianManaControls(
  container: HTMLElement,
  phyrexianSymbols: Partial<Record<'white' | 'blue' | 'black' | 'red' | 'green', number>>,
): number {
  const elements = PHYREXIAN_COLORS.flatMap(([color, label]) => {
    const count = phyrexianSymbols[color] ?? 0
    if (count <= 0) return []
    const paymentLabel = document.createElement('label')
    paymentLabel.textContent = `${label} Phyrexian symbols paid with life `
    const input = document.createElement('input')
    input.type = 'number'
    input.min = '0'
    input.max = String(count)
    input.step = '1'
    input.value = '0'
    input.dataset.color = color
    input.setAttribute('aria-label', `${label} Phyrexian life payments`)
    paymentLabel.append(input)
    return [paymentLabel]
  })
  container.replaceChildren(...elements)
  return elements.length
}

export function parseRoomManaCost(value: string | undefined): {
  manaCost: KeywordManaCosts
  hybridManaSymbols: { options: ManaColor[]; genericAmount?: number }[]
} | null {
  if (typeof value !== 'string') return null
  const symbols = [...value.matchAll(/\{([^}]+)\}/g)]
  if (symbols.length === 0 || symbols.map((match) => match[0]).join('') !== value) return null
  const cost: KeywordManaCosts = { generic: 0 }
  const hybridManaSymbols: { options: ManaColor[]; genericAmount?: number }[] = []
  const colors = MANA_COLOR_BY_SYMBOL
  for (const [, symbol] of symbols) {
    if (/^\d+$/.test(symbol)) {
      cost.generic = (cost.generic ?? 0) + Number(symbol)
    } else if (symbol === 'W' || symbol === 'U' || symbol === 'B' || symbol === 'R' || symbol === 'G') {
      const color = colors[symbol]
      cost[color] = (cost[color] ?? 0) + 1
    } else if (symbol === 'C') {
      cost.colorless = (cost.colorless ?? 0) + 1
    } else if (symbol === 'S') {
      cost.snow = (cost.snow ?? 0) + 1
    } else {
      const colorParts = symbol.split('/')
      if (colorParts.length === 2 && colorParts.every((part) => colors[part])) {
        hybridManaSymbols.push({ options: colorParts.map((part) => colors[part]) })
      } else {
        const genericHybrid = /^(\d)\/([WUBRG])$/.exec(symbol)
        if (!genericHybrid) return null
        hybridManaSymbols.push({
          options: [colors[genericHybrid[2]]],
          genericAmount: Number(genericHybrid[1]),
        })
      }
    }
  }
  return { manaCost: cost, hybridManaSymbols }
}

export function getCardCounterTypes(card: object): string[] {
  const types = Object.entries(card)
    .filter(([property, count]) =>
      property.endsWith('Counters') && Number.isSafeInteger(count) && count > 0)
    .map(([property]) => (property === 'plusOneCounters'
      ? '+1/+1'
      : property === 'minusOneCounters'
        ? '-1/-1'
        : property === 'plusTwoCounters'
          ? '+2/+2'
          : property.slice(0, -'Counters'.length)
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .toLocaleLowerCase('en')))
  const nestedCounters = 'counters' in card && card.counters && typeof card.counters === 'object'
    ? Object.entries(card.counters)
      .filter(([, count]) => Number.isSafeInteger(count) && count > 0)
      .map(([counterType]) => counterType)
    : []
  if ('type_line' in card && /\bPlaneswalker\b/i.test(String(card.type_line))
    && 'numberCounter' in card && Number.isSafeInteger(card.numberCounter)
    && Number(card.numberCounter) > 0) types.push('loyalty')
  return [...new Map([...types, ...nestedCounters].map((counterType) => [
    counterType.toLocaleLowerCase('en'),
    counterType,
  ])).values()]
}

export function getCardCounterAmount(card: object, counterType: string): number {
  if (counterType === 'loyalty' && 'numberCounter' in card
    && Number.isSafeInteger(card.numberCounter)) return Number(card.numberCounter)
  const propertyName = counterType === '+1/+1'
    ? 'plusOneCounters'
    : counterType === '-1/-1'
      ? 'minusOneCounters'
      : counterType === '+2/+2'
        ? 'plusTwoCounters'
        : `${counterType.replace(/[\s-]+(.)?/g, (_match, letter: string | undefined) =>
          (letter ? letter.toLocaleUpperCase('en') : '')).replace(/^./, (letter) =>
          letter.toLocaleLowerCase('en'))}Counters`
  const direct = Object.entries(card).find(([property]) => property === propertyName)?.[1]
  if (Number.isSafeInteger(direct)) return Number(direct)
  if ('counters' in card && card.counters && typeof card.counters === 'object') {
    const nested = Object.entries(card.counters).find(([type]) =>
      type.toLocaleLowerCase('en') === counterType.toLocaleLowerCase('en'))?.[1]
    if (Number.isSafeInteger(nested)) return Number(nested)
  }
  return 0
}
