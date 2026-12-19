import type { LandActivatedAbility } from '../models.ts'

// Imported (and other program-based) activated abilities declare their target
// in their effect programs (`instructions[].targets`) instead of the legacy
// picker fields (`targetKind`, `targetFilter`, ...) the activation dialog
// reads. This derives those picker fields from the declaration, so the
// dialog offers the right kind of target. The server still checks the chosen
// target against the full declaration.

type DeclaredTarget = Record<string, unknown>
type StackKind = NonNullable<LandActivatedAbility['targetStackKinds']>[number]

export function declaredTargetOf(ability: Pick<LandActivatedAbility, 'instructions'>): DeclaredTarget | undefined {
  for (const instruction of ability.instructions ?? []) {
    const targets = (instruction as { targets?: unknown }).targets
    if (Array.isArray(targets) && targets.length > 0 && targets[0] && typeof targets[0] === 'object') {
      return targets[0] as DeclaredTarget
    }
  }
  return undefined
}

// A declared target with a range ("up to two target creatures"): how many to
// choose, in which zone, and what each must be.
export function countedTargetOf(ability: Pick<LandActivatedAbility, 'instructions' | 'targetDivideAmount'>) {
  const target = declaredTargetOf(ability)
  if (typeof target?.maxTargets !== 'number' || target.xTargets !== undefined) return undefined
  const divideAmount = typeof target.divideAmount === 'number' ? target.divideAmount : ability.targetDivideAmount
  return {
    count: { min: divideAmount === 0 ? 0 : Number(target.minTargets ?? 0), max: divideAmount === 0 ? 0 : target.maxTargets },
    zone: target.zone === 'graveyard' ? 'graveyard' as const : 'battlefield' as const,
    requirements: target,
    // "Any target": players may be chosen too.
    players: target.seatId === 'targetSeat',
    // "N damage divided as you choose among ...".
    ...(divideAmount !== undefined ? { divideAmount } : {}),
  }
}

// The narrowest permanent picker for a declared permanent target.
const PERMANENT_FILTERS: [string, NonNullable<LandActivatedAbility['targetFilter']>][] = [
  ['requireArtifactOrEnchantment', 'artifactOrEnchantment'],
  ['requireArtifactOrCreature', 'artifactOrCreature'],
  ['requireCreatureOrArtifact', 'artifactOrCreature'],
  ['requireArtifactOrLand', 'artifactOrLand'],
  ['requireNonlandPermanent', 'nonlandPermanent'],
  ['requireArtifact', 'artifact'],
  ['requireLand', 'land'],
]

function permanentFilter(target: DeclaredTarget): NonNullable<LandActivatedAbility['targetFilter']> {
  for (const [requirement, filter] of PERMANENT_FILTERS) if (target[requirement] === true) return filter
  return target.requireCreature === true ? 'creature' : 'anyPermanent'
}

const STACK_KINDS = new Set<StackKind>(['spell', 'activatedAbility', 'triggeredAbility'])

// The ability with picker fields from its declared target, or the ability
// itself when it already has legacy picker fields, declares no target, or
// declares one the dialog has no picker for (a card in a graveyard).
export function withDeclaredTargetPicker(ability: LandActivatedAbility): LandActivatedAbility {
  if (ability.targetKind || ability.targetFilter || ability.targetPlayerChoice) return ability
  const target = declaredTargetOf(ability)
  if (!target || target.zone === 'graveyard' || target.zone === 'exile') return ability
  if (typeof target.stackObjectId === 'string') {
    const kinds = (Array.isArray(target.requireStackKinds) ? target.requireStackKinds : ['spell'])
      .filter((kind): kind is StackKind => STACK_KINDS.has(kind as StackKind))
    return {
      ...ability,
      targetKind: 'stackObject',
      targetStackKinds: kinds,
      ...(target.requireInstantOrSorcery === true ? { targetStackFilter: 'instantSorcery' as const } : {}),
      ...(target.requirePermanentSpell === true ? { targetStackFilter: 'permanentSpell' as const } : {}),
      ...(target.requireController === true ? { targetStackController: 'controller' as const } : {}),
    }
  }
  const controller = target.requireController === true ? { targetController: 'controller' as const }
    : target.requireOpponentControlled === true || target.requireOpponent === true
      ? { targetController: 'opponent' as const } : {}
  if (typeof target.cardId === 'string' && typeof target.seatId === 'string') {
    return { ...ability, targetKind: target.requirePlaneswalker === true ? 'playerOrPlaneswalker' : 'any', ...controller }
  }
  if (typeof target.seatId === 'string') return { ...ability, targetKind: 'player', ...controller }
  if (typeof target.cardId === 'string') {
    return {
      ...ability,
      targetFilter: permanentFilter(target),
      ...controller,
      ...(target.where && typeof target.where === 'object' ? { targetWhere: target.where as Record<string, unknown> } : {}),
      ...(target.requireAttacking === true ? { targetMustBeAttacking: true } : {}),
      ...(target.requireBlocking === true ? { targetMustBeBlocking: true } : {}),
    }
  }
  return ability
}

// Whether a stack object of this kind can be offered for a stack target that
// allows `kinds` (spells only when none are given).
export function allowsStackKind(kinds: readonly string[] | undefined, kind: string): boolean {
  return (kinds ?? ['spell']).includes(kind)
}
