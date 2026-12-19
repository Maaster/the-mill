// PO1: Overload (702.96): the spell with "target" replaced by "each". Derived
// from an instant's or sorcery's one declared target and its program; null
// when a part of it has no "each" form here.

const FILTERS = {
  requireCreature: { types: ['Creature'] }, requireArtifact: { types: ['Artifact'] }, requireEnchantment: { types: ['Enchantment'] },
  requireLand: { types: ['Land'] },
  requireArtifactCreature: { allOf: [{ types: ['Artifact'] }, { types: ['Creature'] }] },
  requirePermanent: {}, requireNonlandPermanent: { not: { types: ['Land'] } },
  requireController: { controller: 'you' }, requireOpponentControlled: { controller: 'opponents' },
  requireNonFlying: { not: { hasKeyword: 'Flying' } },
  // V3: "target noncreature artifact you control" (Rise and Shine).
  requireNoncreature: { not: { types: ['Creature'] } },
}

export function overloadFilter(target) {
  const parts = []
  for (const [key, value] of Object.entries(target)) {
    if (key === 'cardId') continue
    if (key === 'where') parts.push(value)
    else if (value === true && FILTERS[key]) parts.push(FILTERS[key])
    else return null
  }
  const merged = {}
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      if (merged[key] !== undefined && JSON.stringify(merged[key]) !== JSON.stringify(value)) return { allOf: parts }
      merged[key] = value
    }
  }
  return merged
}

const CARD_SLOT = '{"slot":"targetCardId"}'
const SEAT_SLOT = '{"slot":"targetSeatId"}'

function eachStep(step, filter, players) {
  const text = JSON.stringify(step)
  if (!text.includes('"slot":"target')) return [step]
  if (players) {
    if (!text.includes(SEAT_SLOT)) return null
    const body = JSON.parse(text.replaceAll(`{"seat":${SEAT_SLOT}}`, '{"binding":"overloaded"}'))
    return JSON.stringify(body).includes('"slot":"target') ? null : [{ do: 'forEach', players, bind: 'overloaded', body: [body] }]
  }
  // A step over a set of objects takes them all at once.
  const whole = text.replaceAll(`{"card":${CARD_SLOT}}`, JSON.stringify({ all: filter }))
  if (!whole.includes('"slot":"target') && step.op !== undefined) return [JSON.parse(whole)]
  const single = text.replaceAll(`"card":${CARD_SLOT}`, '"objects":{"binding":"overloaded"}')
    .replaceAll(CARD_SLOT, '{"binding":"overloaded"}')
  return single.includes('"slot":"target') || single.includes('"targetSeatId"') || step.op === undefined ? null
    : [{ do: 'forEach', objects: { all: filter }, bind: 'overloaded', body: [JSON.parse(single)] }]
}

export function overloadEffect(ability) {
  if (!Array.isArray(ability?.targets) || ability.targets.length !== 1 || !Array.isArray(ability.effect) || ability.effect.length !== 1) return null
  const [target] = ability.targets
  const [instruction] = ability.effect
  if (instruction?.type !== 'effectProgram' || !Array.isArray(instruction.program)) return null
  // P6.3A: Overload on a stack spell target (Counterflux: "Counter each spell you don't control").
  if (target.stackObjectId !== undefined && target.cardId === undefined && target.seatId === undefined) {
    const isCounterOnly = instruction.program.length === 1 && instruction.program[0]?.op === 'counter'
    if (isCounterOnly) {
      const controller = target.requireOpponentControlled === true ? 'opponents' : 'all'
      return [{ type: 'effectProgram', ...(instruction.label ? { label: instruction.label } : {}),
        program: [{ op: 'sweepStack', action: 'counter', kind: 'spells', controller, excludeSelf: true }] }]
    }
    return null
  }
  let players = null
  let filter = null
  if (target.seatId !== undefined && target.cardId === undefined) {
    players = target.requireOpponent === true ? 'opponents' : 'all'
    if (Object.keys(target).some((key) => !['seatId', 'requirePlayer', 'requireOpponent'].includes(key))) return null
  } else if (target.cardId === 'targetCard' && target.zone === undefined) {
    filter = overloadFilter(target)
    if (!filter) return null
  } else return null
  const program = []
  for (const step of instruction.program) {
    const steps = eachStep(step, filter, players)
    if (!steps) return null
    program.push(...steps)
  }
  return [{ type: 'effectProgram', ...(instruction.label ? { label: instruction.label } : {}), program }]
}
