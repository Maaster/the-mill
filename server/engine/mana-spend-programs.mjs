// What mana does for the spell it pays for: an addMana `spendEffect` carried on the mana's provenance.
// B4: `{ type: 'spellProgram', where, label, program }`: "When you spend this mana to cast <a spell matching a filter>, <effect>"
// (Gilanra, Caller of Wirewood), queued as a trigger of the mana's source when a matching spell is paid with it.
// RV46R: `{ type: 'spellRider', where, label, entryCounters | haste }`: "If that mana is spent to cast <a spell>, that creature enters with an
// additional +1/+1 counter on it" / "it gains haste until end of turn" (`haste: 'untilEndOfTurn'`). No trigger (603.1, 614.1c): the spell
// paid with the mana has it at once, without the stack, and a copy of the spell doesn't.
import { OBJECT_FILTER, matchesObject } from './filters.mjs'

export const SPELL_PROGRAM = 'spellProgram'
export const SPELL_RIDER = 'spellRider'

export function spellProgramSpendEffectError(effect) {
  if (!effect || typeof effect !== 'object' || ![SPELL_PROGRAM, SPELL_RIDER].includes(effect.type)) return 'expected a spellProgram or spellRider spend effect'
  const { type, where, label, program, entryCounters, haste, riot, ...rest } = effect
  if (Object.keys(rest).length) return 'unknown spend effect field'
  if (OBJECT_FILTER.check(where, 'where') !== null) return 'invalid spend effect filter'
  if (typeof label !== 'string' || !label || label.length > 200) return 'invalid spend effect label'
  if (type === SPELL_RIDER) {
    const riderKinds = [entryCounters !== undefined, haste !== undefined, riot !== undefined].filter(Boolean).length
    if (program !== undefined || riderKinds !== 1) return 'expected entryCounters, haste, or riot'
    if (riot !== undefined) return riot === true ? null : 'invalid riot'
    return haste === undefined ? Number.isSafeInteger(entryCounters) && entryCounters >= 1 && entryCounters <= 99 ? null : 'invalid entryCounters'
      : haste === 'untilEndOfTurn' ? null : 'invalid haste'
  }
  if (entryCounters !== undefined || haste !== undefined || riot !== undefined) return 'unknown spellProgram field'
  return Array.isArray(program) && program.length >= 1 && program.length <= 20 ? null : 'invalid spellProgram program'
}

const matchesSpell = (seats, turnState, effect, spell, controllerSeatId, sourceCardId) => matchesObject({ seats, turnState, bindings: {}, subject: null,
  stackObject: { controllerSeatId, sourceCardId } }, spell, seats.find((entry) => entry.id === controllerSeatId), effect.where)

// The trigger's instructions when `spell` (the spell as it was cast, engine/spell-as-cast.mjs) matches, else null.
export function spellProgramInstructions(seats, turnState, effect, spell, controllerSeatId, sourceCardId) {
  if (effect?.type !== SPELL_PROGRAM || !matchesSpell(seats, turnState, effect, spell, controllerSeatId, sourceCardId)) return null
  return [{ type: 'effectProgram', label: effect.label, stackObjectId: 'targetSpell', program: structuredClone(effect.program) }]
}

const addEntryCounters = (stackObject, amount) => {
  stackObject.entryPlusOneCounters = Math.min(999, (Number.isSafeInteger(stackObject.entryPlusOneCounters) ? stackObject.entryPlusOneCounters : 0) + amount)
}

// The spend effects that aren't triggers: what each gives the spell on the stack. The lands' own types name their spells
// (`facts`: isCreatureSpell, isCommander, commanderCasts).
const RIDERS = {
  [SPELL_RIDER]: (stackObject, effect) => {
    if (effect.riot === true) {
      stackObject.instructions = [
        ...(Array.isArray(stackObject.instructions) ? stackObject.instructions : []),
        {
          type: 'effectProgram',
          label: 'Riot',
          program: [
            { do: 'chooseOption', chooser: 'you', bind: 'riot', prompt: 'Riot: choose a +1/+1 counter or haste.',
              from: { values: [{ value: 'counter', label: 'A +1/+1 counter' }, { value: 'haste', label: 'Haste' }] } },
            { do: 'if', condition: { chosen: 'riot', value: 'counter' },
              then: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'counter' } }],
              else: [{ op: 'mark', mark: 'riotChosen', data: { choice: 'haste' } }] },
          ],
        },
      ]
    } else if (effect.haste === 'untilEndOfTurn') stackObject.landManaGrantedHasteUntilEndOfTurn = true
    else addEntryCounters(stackObject, effect.entryCounters)
  },
  // Guildmages' Forum: "a multicolored creature spell".
  plusOneCounterOnCreature: (stackObject, effect) => addEntryCounters(stackObject, effect.amount ?? 1),
  // Opal Palace: as many as it has been cast from the command zone.
  commanderCastCounters: (stackObject, effect, facts) => addEntryCounters(stackObject, facts.commanderCasts),
  // Hall of the Bandit Lord; Arena of Glory, Generator Servant.
  hasteSpellCreature: (stackObject) => { stackObject.landManaGrantedHaste = true },
  hasteSpellCreatureUntilEndOfTurn: (stackObject) => { stackObject.landManaGrantedHasteUntilEndOfTurn = true },
}
const RIDER_APPLIES = {
  plusOneCounterOnCreature: (facts, spell) => facts.isCreatureSpell && (spell.colors?.length ?? 0) > 1,
  commanderCastCounters: (facts) => facts.isCommander && facts.commanderCasts > 0,
  hasteSpellCreature: (facts) => facts.isCreatureSpell,
  hasteSpellCreatureUntilEndOfTurn: (facts) => facts.isCreatureSpell,
}

// Whether the mana's spend effect is one of these; the caller applies it once per activation with `applySpendRider`.
export const isSpendRider = (effect) => Object.hasOwn(RIDERS, effect?.type)
export function applySpendRider(seats, turnState, source, spell, stackObject, facts) {
  const { effect } = source
  const applies = effect.type === SPELL_RIDER
    ? matchesSpell(seats, turnState, effect, spell, source.sourceSeatId, source.sourceCardId) : RIDER_APPLIES[effect.type](facts, spell)
  if (applies && stackObject) RIDERS[effect.type](stackObject, effect, facts)
}

// All the mana of one activation is "that mana": its spend effect happens once for a spell. `activation` on each mana's provenance tells
// the activations of one source apart (a permanent untapped and tapped again); unique among the mana in that pool.
const ACTIVATIONS = new WeakMap()
export function manaActivation(seat, activationObject) {
  const known = ACTIVATIONS.get(activationObject)
  if (known) return known
  const activation = 1 + Math.max(0, ...(seat.landManaProvenance ?? []).map((entry) => entry.activation ?? 0))
  ACTIVATIONS.set(activationObject, activation)
  return activation
}
export const spendEffectKey = (source) => [source.sourceSeatId, source.sourceCardId, source.activation ?? 0, source.effect?.type].join(':')
