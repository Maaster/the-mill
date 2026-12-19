// B5: a triggered ability that chooses more than one mode ("choose one or more", "choose one or both", "you may choose two")
// (700.2). Each allowed set of modes becomes one choice, its modes' instructions in the printed order (700.2a); "Each mode must
// target a different player" (`modeCount.differentPlayers`): the player target of the second and third chosen mode is renamed
// to the second and third seat slot, each a different target (115.3), and the targets are asked as target groups
// (engine/target-groups.mjs). With `min: 0`, or `optional: true` ("you may choose two"), choosing no mode is a choice that does nothing.

const SEAT_SLOTS = [['targetSeat', 'targetSeatId'], ['secondTargetSeat', 'secondTargetSeatId'], ['thirdTargetSeat', 'thirdTargetSeatId']]

function combinations(count, min, max) {
  const sets = []
  for (let mask = 1; mask < 1 << count; mask += 1) {
    const set = Array.from({ length: count }, (_, index) => index).filter((index) => mask & (1 << index))
    if (set.length >= Math.max(1, min) && set.length <= max) sets.push(set)
  }
  return sets.sort((left, right) => left.length - right.length || left.join().localeCompare(right.join()))
}

// The mode's instructions with its player target moved to the seat slot of position `position`.
function renamedSeat(instructions, position) {
  if (position === 0) return structuredClone(instructions)
  const [placeholder, field] = SEAT_SLOTS[position]
  // RV39: only the slot references (values) are renamed; an op's own `targetSeatId` field ("dealDamage") keeps its name.
  const text = JSON.stringify(instructions).replace(/"targetSeatId"(?!\s*:)/g, `"${field}"`).replaceAll('"targetSeat"', `"${placeholder}"`)
  const renamed = JSON.parse(text)
  for (const instruction of renamed) {
    // The instruction's own seat slot field moves to the renamed slot.
    if (instruction && Object.hasOwn(instruction, 'targetSeatId')) {
      instruction[field] = instruction.targetSeatId
      delete instruction.targetSeatId
    }
    for (const target of instruction?.targets ?? []) if (target.seatId === placeholder) target.requireDifferentTarget = true
  }
  return renamed
}

export function multipleModeCount(modeCount) {
  return Boolean(modeCount) && (modeCount.max > 1 || (modeCount.moreIf?.max ?? 0) > 1)
}

// The modes of a trigger with a mode count above one: [{ label, instructions }].
// A11K: `moreIf` ("If you have exactly 13 life, you may choose both instead"): the larger combinations carry the condition,
// checked as the ability goes on the stack (603.3c).
export function triggerModeCombinations(modeCount, modes) {
  const sets = combinations(modes.length, modeCount.min, modeCount.moreIf ? modeCount.moreIf.max : modeCount.max)
  return [...sets.map((set) => ({
    label: set.map((index) => modes[index].label).join(' + ').slice(0, 300),
    ...(modeCount.maxFromEventX === true ? { maxModesFromEventX: set.length } : {}),
    ...(modeCount.moreIf && set.length > modeCount.max ? { condition: structuredClone(modeCount.moreIf.condition) } : {}),
    // A12: "If it was kicked, choose both instead" (`moreIf.min`): while the condition holds, fewer modes aren't a choice.
    ...(modeCount.moreIf?.min !== undefined && set.length < modeCount.moreIf.min ? { condition: { not: structuredClone(modeCount.moreIf.condition) } } : {}),
    // One mode alone keeps its own target kind (its target is asked as a modal trigger's is).
    ...(set.length === 1 && modes[set[0]].targetKind ? { targetKind: modes[set[0]].targetKind } : {}),
    // A11K: a conditional "choose both" whose one target is in one mode: that target is asked as that mode's is.
    // B20: so for any set of several modes with one targeted mode ("choose two —" with one targeted mode, Craftwork Crusher).
    ...(set.length > 1 && set.filter((index) => modes[index].targetKind).length === 1
      ? { targetKind: modes[set.find((index) => modes[index].targetKind)].targetKind } : {}),
    instructions: set.flatMap((index, position) => {
      // B20: a mode written with the second card slot (so two targeted modes can be chosen together) chosen alone uses the first.
      if (set.length === 1 && JSON.stringify(modes[index].instructions).includes('"secondTargetCard"')) {
        return JSON.parse(JSON.stringify(modes[index].instructions).replaceAll('"secondTargetCardId"', '"targetCardId"')
          .replaceAll('"secondTargetCard"', '"targetCard"'))
      }
      const instructions = modeCount.differentPlayers ? renamedSeat(modes[index].instructions, position)
        : set.length > 1 ? structuredClone(modes[index].instructions) : modes[index].instructions
      // Two or more player targets are asked one after another as target groups.
      // B20: any set with two or more targeted modes ("choose one or both —" with a target in each; Storvald).
      if (set.length > 1 && (modeCount.differentPlayers
        || set.filter((other) => modes[other].targetKind).length > 1)) {
        for (const instruction of instructions) for (const target of instruction?.targets ?? []) target.targetGroup = true
      }
      return instructions
    }),
  })), ...(modeCount.min === 0 || modeCount.optional === true ? [{ label: 'Choose no mode', instructions: [] }] : [])]
}
