// Counter trigger families: counters placed on self/permanents/players, first-time
// counter placement, counter removal, last-counter removal, and suspend time counters.
import { OBJECT_FILTER } from '../filters.mjs'
import { COUNTER_PUTTING } from '../counter-putting.mjs'

const SELF_COUNTER_TYPES = new Set(['+1/+1', 'plan'])
const REMOVED_COUNTER_TYPE = /^(?:[+-]1\/[+-]1|[a-z][a-z -]{0,29})$/
const PUT_COUNTER_KEYS = new Set(['by', 'on', 'where', 'counterType', 'together'])

export default [
  // TN2 / A3F / TF6: "Whenever one or more +1/+1 (or plan) counters are put on this creature".
  {
    trigger: 'countersPutOnSelf',
    field: 'countersPut',
    events(countersPut) {
      return [{ eventType: 'counter-added', filterCardId: 'sourceCard', filterCounterType: countersPut.counterType,
        ...(countersPut.eachCounter ? { filterEachCounter: true } : {}) }]
    },
    valid(countersPut) {
      const { counterType, eachCounter, ...rest } = countersPut ?? {}
      return !Object.keys(rest).length && SELF_COUNTER_TYPES.has(counterType) && (eachCounter === undefined || eachCounter === true)
    },
    invalid: 'invalid counters-put trigger',
  },
  // A11Q / B27: "Whenever one or more counters are put on a permanent, if it's the first time this turn".
  {
    trigger: 'countersPutFirstTimeThisTurn',
    field: 'countersPutFirst',
    events(value) {
      return [{ eventType: 'counter-added', ...(value.counterType === 'any' ? { requiresFirstAnyCounterThisTurn: true }
        : { filterCounterType: value.counterType, requiresFirstThisTurn: true }),
        ...(value.where ? { filterBattlefieldCard: structuredClone(value.where) } : {}) }]
    },
    valid(value) {
      const { counterType, where, ...rest } = value ?? {}
      return !Object.keys(rest).length && (counterType === '+1/+1' || counterType === 'charge' || counterType === 'any')
        && (where === undefined || OBJECT_FILTER.check(where, 'where') === null)
    },
    invalid: 'invalid first-time counters trigger',
  },
  // CN1: "Whenever you put one or more [+1/+1] counters on <a permanent or player>".
  {
    trigger: 'youPutCounters',
    field: 'putCounters',
    events(put) {
      return [{ eventType: 'counter-added', filterCounterPutting: { by: put.by ?? 'you', on: put.on ?? 'permanent' },
        ...(put.where !== undefined ? { filterBattlefieldCard: structuredClone(put.where) } : {}),
        ...(put.counterType !== undefined ? { filterCounterType: put.counterType } : {}),
        ...(put.together === true ? { filterOncePerBatch: true } : {}) }]
    },
    valid(put) {
      if (!put || typeof put !== 'object' || Object.keys(put).some((key) => !PUT_COUNTER_KEYS.has(key))) return false
      if (COUNTER_PUTTING.check({ by: put.by ?? 'you', on: put.on ?? 'permanent' }, 'putCounters') !== null) return false
      if (put.where !== undefined && (put.on === 'player' || OBJECT_FILTER.check(put.where, 'where') !== null)) return false
      if (put.counterType !== undefined && (typeof put.counterType !== 'string' || !/^[+-]?[A-Za-z0-9/+ -]{1,40}$/.test(put.counterType))) return false
      return put.together === undefined || put.together === true
    },
    invalid: 'invalid counters-you-put trigger',
  },
  // B13: "Whenever a <kind> counter is removed from this creature" (Protean Hydra).
  {
    trigger: 'counterRemovedFromSelf',
    field: 'counterRemoved',
    events(spec) {
      return [{
        eventType: 'counter-removed',
        cardId: 'sourceCard',
        ...(spec.counterType !== undefined ? { filterCounterType: spec.counterType } : {}),
      }]
    },
    valid(spec) {
      return spec && typeof spec === 'object' && !Array.isArray(spec)
        && Object.keys(spec).every((key) => key === 'counterType')
        && (spec.counterType === undefined || REMOVED_COUNTER_TYPE.test(spec.counterType))
    },
    invalid: 'counterRemovedFromSelf: expected { counterType? }',
  },
  // A8N / A11F: "When the last <kind> counter is removed from this permanent".
  {
    trigger: 'lastCounterRemovedFromSelf',
    field: 'lastCounterRemoved',
    events(spec) {
      return [{
        eventType: 'counter-removed',
        filterCardId: 'sourceCard',
        filterCounterType: spec.counterType,
        filterCounterRemaining: 0,
        ...(spec.byYou === true ? { filterCounterRemovedBy: 'controller' } : {}),
      }]
    },
    valid(spec) {
      const { counterType, byYou, ...rest } = spec ?? {}
      return !Object.keys(rest).length
        && (byYou === undefined || byYou === true)
        && typeof counterType === 'string'
        && /^[a-z0-9/+ -]{1,30}$/i.test(counterType)
    },
    invalid: 'invalid last-counter-removed trigger',
  },
  // SU1: "Whenever a time counter / the last time counter is removed from this card while it's exiled".
  {
    trigger: 'selfTimeCounterRemovedInExile',
    field: 'timeCounterRemoved',
    events(data) {
      return [data.last === true
        ? { eventType: 'suspend-last-counter-removed', filterCardId: 'sourceCard', triggerFromExile: true, requiresSourceInExile: true }
        : { eventType: 'counter-removed', filterCardId: 'sourceCard', filterCounterType: 'time', triggerFromExile: true,
          requiresSourceInExile: true }]
    },
    valid(data) {
      return Boolean(data) && typeof data === 'object' && Object.keys(data).every((key) => key === 'last')
        && (data.last === undefined || data.last === true)
    },
    invalid: 'invalid time-counter-removed trigger',
  },
]
