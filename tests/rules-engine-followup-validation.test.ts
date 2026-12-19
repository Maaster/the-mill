import { describe, expect, it } from 'vitest'
import { PENDING_KEYWORD_CHOICE_KINDS } from '../shared/pending-choice-kinds.ts'
import { sanitizeRulesRuntimeState } from '../server/rules-engine.mjs'
import { putObjectOnStack } from '../server/rules-stack.mjs'

describe('runtime pending-choice validation follow-up', () => {
  it('rejects malformed candidate entries without throwing', () => {
    const malformedChoices = [
      {
        kind: 'visage-card-search',
        chooserSeatId: 1,
        sourceCardName: 'Visage',
        stackObjectId: 'stack-1',
        instructionIndex: 0,
        cardName: 'Island',
        candidateCards: [null],
      },
      {
        kind: 'perception-bobblehead',
        chooserSeatId: 1,
        sourceCardName: 'Perception Bobblehead',
        stackObjectId: 'stack-1',
        instructionIndex: 0,
        librarySeatId: 1,
        libraryCardIds: ['card-1'],
        candidateCards: [null],
        candidateSpellCards: [{ id: 'card-1', name: 'Spell', cmc: 1, type_line: 'Sorcery' }],
      },
      {
        kind: 'perception-bobblehead',
        chooserSeatId: 1,
        sourceCardName: 'Perception Bobblehead',
        stackObjectId: 'stack-1',
        instructionIndex: 0,
        librarySeatId: 1,
        libraryCardIds: ['card-1'],
        candidateCards: [{ id: 'card-1', name: 'Spell', seatId: 1 }],
        candidateSpellCards: [null],
      },
      {
        kind: 'time-travel',
        chooserSeatId: 1,
        sourceCardName: 'Time Travel',
        candidateCards: [null],
        timeTravelCandidates: [null],
      },
    ]

    for (const pendingKeywordChoice of malformedChoices) {
      expect(() => sanitizeRulesRuntimeState({ pendingKeywordChoice })).not.toThrow()
      expect(sanitizeRulesRuntimeState({ pendingKeywordChoice }).pendingKeywordChoice).toBeNull()
    }
  })

  it('keeps a waiting procedure only together with its decision', () => {
    const decision = { type: 'chooseOption', chooserSeatId: 1, prompt: 'Choose.',
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }
    const pendingProcedure = { id: 'procedure-1', kind: 'drawReplacement', controllerSeatId: 1, label: 'Dredge',
      continuation: { version: 1, frames: [{ steps: [{ op: 'gainLife', players: 'you', amount: 1 }], pc: 0 }],
        bindings: {}, pending: decision, answer: null } }
    const pendingKeywordChoice = { kind: 'effect-decision', chooserSeatId: 1, procedureId: 'procedure-1',
      sourceCardName: 'Dredge', instructionIndex: -1, decision }
    const kept = sanitizeRulesRuntimeState({ pendingKeywordChoice, pendingProcedure })
    expect(kept.pendingKeywordChoice).toMatchObject({ procedureId: 'procedure-1' })
    expect(kept.pendingProcedure).toMatchObject({ id: 'procedure-1' })
    const orphan = sanitizeRulesRuntimeState({ pendingKeywordChoice })
    expect(orphan.pendingKeywordChoice).toBeNull()
    expect(orphan.pendingProcedure).toBeUndefined()
  })

  it('does not throw for malformed candidate values across the registered choice inventory', () => {
    for (const kind of PENDING_KEYWORD_CHOICE_KINDS) {
      const pendingKeywordChoice = {
        kind,
        chooserSeatId: 1,
        sourceCardName: 'Test source',
        stackObjectId: 'stack-1',
        instructionIndex: 0,
        candidateCards: [null],
        candidateChoices: [null],
        candidateSeatIds: [null],
        candidateColors: [null],
        candidateKeywords: [null],
        candidateCounterTypes: [null],
        candidateBasicLandTypes: [null],
        candidatePlayerCounters: [null],
        timeTravelCandidates: [null],
        libraryCardIds: ['card-1'],
        candidateSpellCards: [null],
      }
      expect(() => sanitizeRulesRuntimeState({ pendingKeywordChoice })).not.toThrow()
      expect(sanitizeRulesRuntimeState({ pendingKeywordChoice }).pendingKeywordChoice).toBeNull()
    }
  })

  it('preserves validated stack continuation fields and rejects malformed queued events', () => {
    const stackObject = {
      id: 'stack-1',
      kind: 'spell',
      sourceZone: 'graveyard',
      controllerSeatId: 1,
      sourceCardId: 'card-1',
      cardSnapshot: { id: 'card-1', type_line: 'Instant' },
      instructions: [],
      exileOnResolve: true,
      xValue: 3,
      pendingResolutionEvents: [{
        type: 'counters-removed',
        cardId: 'tank-1',
        seatId: 1,
        counterType: 'charge',
        amount: 1,
      }],
    }
    const runtime = sanitizeRulesRuntimeState({ stack: [stackObject] })
    expect(runtime.stack[0]).toMatchObject({
      sourceZone: 'graveyard',
      exileOnResolve: true,
      xValue: 3,
      pendingResolutionEvents: stackObject.pendingResolutionEvents,
    })
    expect(sanitizeRulesRuntimeState({
      stack: [{ ...stackObject, pendingResolutionEvents: [{ type: 4 }] }],
    }).stack).toEqual([])
  })

  it('retains validated continuation fields when creating and restoring a stack object', () => {
    const continuation = {
      activatedAbilityIndex: 2,
      chosenDamageSourceCardId: 'damage-source',
      chocoboBirdEntryCounters: { green: 1 },
      copyTargetIndex: 1,
      copyTargetSelectionPending: true,
      costTappedCreatureCardId: 'tapped-creature',
      costTappedCreaturePower: null,
      dampingSphereReplacementApplied: true,
      eventCard: { id: 'event-card' },
      eventCardId: 'event-card',
      eventCardSnapshot: { id: 'event-card' },
      eventDamageAmount: 2,
      eventSeatId: 2,
      eventXValue: 3,
      illusionaryMaskCast: true,
      maxTargets: 2,
      multipleTargetsChosen: true,
      pendingLibrarySearchSeatId: 2,
      selectedCardIds: ['selected-card'],
      selectedLibraryCards: [{ id: 'selected-card' }],
      targetCardIds: ['target-card'],
      targetNoncreature: true,
      targetSeatId: 2,
      targetStackObjectId: 'target-stack',
      bottomOfLibraryOnResolve: true,
      dashPaid: true,
      castWithHaste: true,
      pendingResolutionEvents: [{ type: 'test-event', cardId: 'event-card' }],
    }
    const seats = [{
      id: 1,
      resumeToken: 'seat-1',
      battlefieldCards: [],
      handCards: [],
      graveyardCards: [],
      exileCards: [],
    }]
    const turnState = {
      rulesEnabled: true,
      prioritySeatId: 1,
      stack: [],
      passedPrioritySeatIds: [],
    }
    const result = putObjectOnStack(seats, turnState, 1, {
      kind: 'spell',
      controllerSeatId: 1,
      sourceCardId: 'source-card',
      sourceZone: 'graveyard',
      cardSnapshot: { id: 'source-card', type_line: 'Instant' },
      instructions: [],
      ...continuation,
    })

    expect(result.ok, result.error).toBe(true)
    if (!result.ok) return
    expect(result.stackObject).toMatchObject(continuation)
    expect(sanitizeRulesRuntimeState(turnState).stack[0]).toMatchObject(continuation)
    expect(sanitizeRulesRuntimeState({
      stack: [{
        ...result.stackObject,
        castWithHaste: 'yes',
      }],
    }).stack).toEqual([])
  })
})
