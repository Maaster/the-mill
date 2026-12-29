import type { ServerResponse } from '../models.ts'
import type { PromptDialog } from '../ui/prompt-dialog.ts'

// The targets of a spell or ability the client has no picker of its own for ("target player", then "up to three target cards from their
// graveyard"; a card in a graveyard; a keyword ability's target): the server offers the next one with its legal targets
// (server/engine/target-group-choice.mjs), and the choice goes into the next request.

export type TargetGroupChoice = NonNullable<ServerResponse['targetGroupChoice']>
// What the server takes for one group: one target, a list for a counted group, or null for an optional target left unchosen.
export type TargetGroupValue = TargetGroupChoice['candidates'][number]['value']
  | { cardIds?: string[]; seatIds?: number[]; stackObjectIds?: string[]; divisions?: number[] } | null

// Async HTML <dialog> prompt for one target group.
export async function chooseTargetGroupAsync(
  choice: TargetGroupChoice,
  spellName: string,
  seatName: (seatId: number) => string,
  dialog: PromptDialog,
): Promise<TargetGroupValue | 'cancelled'> {
  const { candidates, min, max, listKey } = choice
  const labels = candidates.map(({ value, name, seatId }) =>
    value.seatId !== undefined ? seatName(seatId) : `${name} — ${seatName(seatId)}`)
  const optionCardIds = candidates.map(({ value }) => value.cardId)
  const optionSeatIds = candidates.map(({ value }) => value.seatId)
  const optionStackObjectIds = candidates.map(({ value }) => value.stackObjectId)
  const title = `${spellName}${choice.modeLabel ? `: ${choice.modeLabel}` : ''}${choice.total > 1 ? ` (choice ${choice.index + 1} of ${choice.total})` : ''}`

  let selection: number[]
  if (max === 0) {
    selection = []
  } else if (listKey === undefined && max === 1) {
    const picked = await dialog.chooseOne(
      title,
      min === 0 ? `Choose up to 1 target for ${title}.` : `Choose a target for ${title}.`,
      labels,
      min === 0
        ? { noneLabel: 'No target', eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds }
        : { eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds },
    )
    if (picked === null) return 'cancelled'
    selection = picked === -1 ? [] : [picked]
  } else {
    const picked = await dialog.chooseMany(
      title,
      min === max
        ? `Choose ${min} target${min === 1 ? '' : 's'} for ${title}.`
        : min === 0
          ? `Choose up to ${max} target${max === 1 ? '' : 's'} for ${title}.`
          : `Choose ${min} to ${max} targets for ${title}.`,
      labels,
      { min, max, eyebrow: 'TARGETING', optionCardIds, optionSeatIds, optionStackObjectIds },
    )
    if (picked === null) return 'cancelled'
    selection = picked
  }

  if (listKey === undefined) return selection.length > 0 ? candidates[selection[0]].value : null
  const chosen = [...selection].sort(
    (left, right) => Number(candidates[left].value.seatId !== undefined) - Number(candidates[right].value.seatId !== undefined),
  )
  const listed = (key: 'cardId' | 'seatId' | 'stackObjectId') => chosen.flatMap((index) => candidates[index].value[key] ?? [])
  const seatIds = listed('seatId')
  const value = {
    [listKey]: listed(listKey === 'cardIds' ? 'cardId' : listKey === 'seatIds' ? 'seatId' : 'stackObjectId'),
    ...(listKey === 'cardIds' && seatIds.length > 0 ? { seatIds } : {}),
  }
  if (choice.divideAmount === undefined || chosen.length < 2) return value as TargetGroupValue
  const shares = await dialog.divide(
    spellName,
    `Divide ${choice.divideAmount} among the chosen targets (at least 1 each).`,
    chosen.map((index) => labels[index]),
    choice.divideAmount,
    {
      eyebrow: 'DECISION',
      optionCardIds: chosen.map((index) => candidates[index].value.cardId),
      optionSeatIds: chosen.map((index) => candidates[index].value.seatId),
      optionStackObjectIds: chosen.map((index) => candidates[index].value.stackObjectId),
    },
  )
  if (shares === null) return 'cancelled'
  return { ...value, divisions: shares } as TargetGroupValue
}

// The cast request's targets and options with the group added: for the spell, or for the mode that has the groups.
export function addTargetGroup<Targets extends { targetGroups?: TargetGroupValue[] }, Options extends { modeTargets?: Record<number, unknown> }>(
  targets: Targets, options: Options, choice: TargetGroupChoice, value: TargetGroupValue): [Targets, Options] {
  if (choice.modeIndex === undefined) return [{ ...targets, targetGroups: [...(targets.targetGroups ?? []), value] }, options]
  const chosen = (options.modeTargets?.[choice.modeIndex] as { targetGroups?: TargetGroupValue[] } | undefined)?.targetGroups ?? []
  return [targets, { ...options, modeTargets: { ...options.modeTargets, [choice.modeIndex]: { targetGroups: [...chosen, value] } } }]
}
