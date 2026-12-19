// "Whenever <something> is dealt damage" triggers once for each creature or player dealt damage at the same time, however many
// sources dealt it, and "that much" is all of it (120.3, 603.2c). A trigger that names a source ("whenever a source deals damage to
// this creature") triggers for each source: its event names a source filter, or says `oncePerBatch: false`.

const SOURCE_FIELDS = ['sourceCardId', 'damageSourceCreature', 'damageSourceController', 'damageSourceCardType', 'sourceSubtype',
  'eventSourceController', 'eventController']
const SOURCE_CONDITIONS = ['sourceFilter', 'sourceIsSelf', 'sourceIsAttached']
const SOURCE_REQUIREMENTS = ['damageSourceControlledByController', 'damageSourceDifferentFromSource', 'acidicDaggerDamageTrigger']

// Whether a damage trigger is about the creature or player dealt the damage, whatever the source.
export function isDealtDamageTrigger(definition) {
  const { event, requires = {} } = definition
  if (event?.type !== 'damage-dealt' || event.oncePerBatch !== undefined || event.oncePerPlayerBatch === true) return false
  const conditions = event.damageConditions ?? {}
  if (SOURCE_FIELDS.some((field) => event[field] !== undefined) || SOURCE_CONDITIONS.some((field) => conditions[field] !== undefined)
    || SOURCE_REQUIREMENTS.some((field) => requires[field] !== undefined)) return false
  return requires.damageToSourceCard === true || requires.damageToController === true || event.targetCardId !== undefined
    || event.creatureDamageTarget === true || event.eventTargetSeat !== undefined
    || conditions.recipientIsSelf === true || conditions.recipient !== undefined
}

// RV47 (603.2c): "whenever <a source> deals [combat] damage", with no recipient named, triggers once for all the damage that source
// deals at the same time, to however many creatures and players; "that much" is all of it. Double strike deals damage twice. Only these
// fields may be on the trigger: any other one says something about the recipient or about one part of the damage.
const DEALS_EVENT_FIELDS = new Set(['type', 'sourceCardId', 'combatDamage', 'damageConditions', 'damageSourceCreature', 'damageSourceController',
  'damageSourceCardType', 'sourceSubtype'])
const DEALS_CONDITIONS = new Set([...SOURCE_CONDITIONS, 'noncombatOnly'])
const DEALS_REQUIREMENTS = new Set(['controllerTurn', 'combatDamage', 'creatureSource', 'untappedSource', 'sourceInGraveyard'])

export function isDealsDamageDefinition(definition) {
  const { event, requires = {} } = definition
  if (event?.type !== 'damage-dealt') return false
  const conditions = event.damageConditions ?? {}
  return (event.sourceCardId !== undefined || SOURCE_CONDITIONS.some((field) => conditions[field] !== undefined))
    && Object.keys(event).every((field) => DEALS_EVENT_FIELDS.has(field) || event[field] === undefined)
    && Object.keys(conditions).every((field) => DEALS_CONDITIONS.has(field) || conditions[field] === undefined)
    && Object.keys(requires).every((field) => DEALS_REQUIREMENTS.has(field) || requires[field] === undefined)
}

// The definition with its batching spelled out; `dealtDamage` marks that the batch is one recipient's.
export function withDealtDamageBatch(definition) {
  if (isDealsDamageDefinition(definition)) return { ...definition, event: { ...definition.event, oncePerBatch: true } }
  return isDealtDamageTrigger(definition)
    ? { ...definition, event: { ...definition.event, oncePerBatch: true, dealtDamage: true } } : definition
}

// A delayed "whenever <that creature / a creature> is dealt damage this turn": the matching events, one for each recipient, with the
// total. RV45S: "whenever <that creature> deals damage this turn" (a source, no recipient) triggers once for all the damage it deals
// at one time, with the total. Another trigger that names the damage's source keeps its events.
export function dealtDamageEvents(when, events) {
  if (!when.events.includes('damage-dealt')) return events
  if (isDealsDamageTrigger(when)) return mergedDamage(events, (event) => event.sourceCardId)
  if (when.batch !== undefined || when.source !== undefined || when.sourceCardId !== undefined
    || when.toCardId === undefined && when.to === undefined && when.toSeat === undefined && when.toSeatId === undefined) return events
  return mergedDamage(events, (event) => event.targetCardId ?? `seat:${event.targetSeatId}`)
}

const RECIPIENT_FIELDS = ['toCardId', 'to', 'toSeat', 'toSeatId', 'toPlayer', 'toYouOrYourPlaneswalker']

function isDealsDamageTrigger(when) {
  return when.sourceCardId !== undefined && RECIPIENT_FIELDS.every((field) => when[field] === undefined)
}

// One event for each key, with the total amount.
function mergedDamage(events, keyOf) {
  const byKey = new Map()
  return events.reduce((merged, event) => {
    if (event.type !== 'damage-dealt') return [...merged, event]
    const first = byKey.get(keyOf(event))
    if (first) { first.amount += Number.isSafeInteger(event.amount) ? event.amount : 0; return merged }
    const total = { ...event }
    byKey.set(keyOf(event), total)
    return [...merged, total]
  }, [])
}
