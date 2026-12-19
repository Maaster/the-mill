import type { DivideAmount } from '../../src/models.ts'
import { divideAmountText } from '../../src/features/spell-cast-choices.ts'
import type { TargetGroupChoice, TargetGroupValue } from '../../src/features/target-group-prompt.ts'

function targetCountPrompt(cardName: string, count: { min: number; max: number }, labels: string[]): string {
  const amount = count.min === count.max ? `exactly ${count.min}` : count.min === 0 ? `up to ${count.max}`
    : `${count.min} to ${count.max}`
  return `Choose ${amount} target${count.max === 1 ? '' : 's'} for ${cardName} (comma-separated numbers${
    count.min === 0 ? ', or 0 for none' : ''}):\n${labels.map((label, index) => `${index + 1}. ${label}`).join('\n')}`
}

function parseTargetCountSelection(
  selection: string | null, count: { min: number; max: number }, optionCount: number,
): number[] | null | 'invalid' {
  if (selection === null) return null
  const text = selection.trim()
  const indexes = text === '' || text === '0' ? [] : text.split(',').map((value) => Number(value.trim()) - 1)
  return indexes.length >= count.min && indexes.length <= count.max && new Set(indexes).size === indexes.length
    && indexes.every((index) => Number.isSafeInteger(index) && index >= 0 && index < optionCount) ? indexes : 'invalid'
}

function divisionPrompt(cardName: string, amount: DivideAmount, labels: string[]): string {
  const note = amount === 'X' ? '; X is their total' : typeof amount === 'object' && 'x' in amount ? `; X is their total minus ${amount.plus}` : ''
  return `Divide ${divideAmountText(amount)} among the targets of ${cardName}, at least 1 each${note} (comma-separated, in this order):\n${
    labels.map((label, index) => `${index + 1}. ${label}`).join('\n')}`
}

function parseDivision(selection: string | null, amount: DivideAmount, count: number): number[] | null | 'invalid' {
  if (selection === null) return null
  const shares = selection.split(',').map((value) => Number(value.trim()))
  const total = shares.reduce((sum, share) => sum + share, 0)
  const fits = amount === 'X' || (typeof amount === 'number' ? total === amount : 'x' in amount ? total >= amount.plus : amount.oneOf.includes(total))
  return shares.length === count && shares.every((share) => Number.isSafeInteger(share) && share >= 1) && fits ? shares : 'invalid'
}

// Synchronous test harness equivalent of chooseTargetGroupAsync.
export function chooseTargetGroup(
  choice: TargetGroupChoice,
  spellName: string,
  seatName: (seatId: number) => string,
  ask: (text: string, preset: string) => string | null,
): TargetGroupValue | 'cancelled' | 'invalid' {
  const { candidates, min, max, listKey } = choice
  const labels = candidates.map(({ value, name, seatId }) => value.seatId !== undefined ? seatName(seatId) : `${name} — ${seatName(seatId)}`)
  const title = `${spellName}${choice.modeLabel ? `: ${choice.modeLabel}` : ''}${choice.total > 1 ? ` (choice ${choice.index + 1} of ${choice.total})` : ''}`
  const selection = max === 0 ? [] : parseTargetCountSelection(ask(targetCountPrompt(title, { min, max }, labels), min === 0 ? '0' : ''),
    { min, max }, candidates.length)
  if (selection === null) return 'cancelled'
  if (selection === 'invalid') return 'invalid'
  if (listKey === undefined) return selection.length > 0 ? candidates[selection[0]].value : null
  const chosen = [...selection].sort((left, right) => Number(candidates[left].value.seatId !== undefined) - Number(candidates[right].value.seatId !== undefined))
  const listed = (key: 'cardId' | 'seatId' | 'stackObjectId') => chosen.flatMap((index) => candidates[index].value[key] ?? [])
  const seatIds = listed('seatId')
  const value = { [listKey]: listed(listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'),
    ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}) }
  if (choice.divideAmount === undefined || chosen.length < 2) return value as TargetGroupValue
  const shares = parseDivision(ask(divisionPrompt(spellName, choice.divideAmount, chosen.map((index) => labels[index])), ''), choice.divideAmount, chosen.length)
  if (shares === null) return 'cancelled'
  return shares === 'invalid' ? 'invalid' : { ...value, divisions: shares } as TargetGroupValue
}
