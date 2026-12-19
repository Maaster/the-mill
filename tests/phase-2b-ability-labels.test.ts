import '../server/engine/index.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { describeActivatedAbilityLabel } from '../server/card-rules/summaries.mjs'
import { getSupportedLandRulesMetadata } from '../server/table-view.mjs'
import {
  getLandActivatedAbilityBaseLabel,
  getLandActivatedAbilityLabel,
  type LandActivatedAbility,
} from '../src/features/ability-labels.ts'
import { loadCommanderCardMap } from './support/game-fixtures'

describe('Phase 2B-1: server-synthesized ability labels & client label formatting', () => {
  describe('describeActivatedAbilityLabel', () => {
    it('preserves an explicit non-empty label', () => {
      expect(describeActivatedAbilityLabel({ kind: 'ruleSequence', label: 'Custom draw' })).toBe('Custom draw')
    })

    it('synthesizes labels for ruleSequence token creation and instruction labels', () => {
      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{
          type: 'effectProgram',
          clause: 'createTokens',
          tokenName: 'Human',
          count: 1,
          program: [{ op: 'createTokens', fromInstruction: true, amount: { slot: 'count' } }],
        }],
      })).toBe('Create a Human token')
      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{ type: 'effectProgram', label: 'Draw cards.', program: [{ op: 'draw', players: 'you', amount: 1 }] }],
      })).toBe('Draw cards.')
      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        label: 'Max speed — Discard a card to draw',
        instructions: [],
      })).toBe('Max speed — Discard a card to draw')
      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        label: '2+ charge counters — Animate this land',
        instructions: [],
      })).toBe('2+ charge counters — Animate this land')
    })

    it('synthesizes labels for ruleSequence effectProgram instructions on the server', () => {
      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'createTokens', token: { name: 'Clue' } }],
        }],
      })).toBe('Investigate')

      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        targetSubtype: 'Elf',
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'untap', target: 'targetCard' }],
        }],
      })).toBe('Untap a target Elf')

      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{
          type: 'effectProgram',
          program: [{ op: 'addCounters', counterType: '+1/+1', amount: 1 }],
        }],
      })).toBe('Add a +1/+1 counter')

      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{
          type: 'dealDamageToEachOpponent',
          amount: 1,
        }],
      })).toBe('Damage each opponent')

      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{
          type: 'createTokens',
          count: 3,
          tokenName: 'Goblin',
        }],
      })).toBe('Create three Goblin tokens')

      expect(describeActivatedAbilityLabel({
        kind: 'ruleSequence',
        instructions: [{ type: 'effectProgram', label: 'Counter target spell.', program: [] }],
      })).toBe('Counter target spell.')

      expect(describeActivatedAbilityLabel({ kind: 'ruleSequence', instructions: [] }))
        .toBe('Activate ability')
    })
  })

  describe('server table-view projection populates label on landActivatedAbilities', () => {
    const CARD_NAMES = [
      'Mutavault',
      'Castle Ardenvale',
      'Arch of Orazca',
      'Wirewood Lodge',
      'Prodigal Sorcerer',
      'Kher Keep',
    ]
    let cards: Map<string, any>

    beforeAll(async () => {
      cards = await loadCommanderCardMap(CARD_NAMES)
      expect(CARD_NAMES.filter((name) => !cards.get(name))).toEqual([])
    })

    for (const name of CARD_NAMES) {
      it(`populates a non-empty label for every projected ability on ${name}`, () => {
        const base = cards.get(name)
        const landRulesDefinition = getCardLandRulesDefinition(base)
        const card = {
          ...base,
          id: `card-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          ...(landRulesDefinition ? { landRulesDefinition } : {}),
        }
        const meta = getSupportedLandRulesMetadata(card, {}, 'battlefield', [])
        expect(Array.isArray(meta.landActivatedAbilities)).toBe(true)
        expect(meta.landActivatedAbilities!.length).toBeGreaterThan(0)
        for (const ability of meta.landActivatedAbilities!) {
          expect(typeof ability.label).toBe('string')
          expect(ability.label.trim().length).toBeGreaterThan(0)
          expect(getLandActivatedAbilityLabel(ability as unknown as LandActivatedAbility)).toBe(ability.label)
        }
      })
    }
  })

  describe('client ability-labels.ts formats labels without walking instructions', () => {
    it('uses ability.label directly and falls back to Activate ability without inspecting instructions', () => {
      const labeled = {
        kind: 'ruleSequence',
        label: 'Investigate',
        instructions: [{ type: 'effectProgram', program: [{ op: 'untap' }] }],
      } as unknown as LandActivatedAbility
      expect(getLandActivatedAbilityBaseLabel(labeled)).toBe('Investigate')
      expect(getLandActivatedAbilityLabel(labeled)).toBe('Investigate')

      // Even if instructions contain an AST, client does NOT walk them when label is absent.
      const unlabeled = {
        kind: 'ruleSequence',
        instructions: [{ type: 'effectProgram', program: [{ op: 'proliferate' }] }],
      } as unknown as LandActivatedAbility
      expect(getLandActivatedAbilityBaseLabel(unlabeled)).toBe('Activate ability')
      expect(getLandActivatedAbilityLabel(unlabeled)).toBe('Activate ability')
    })

    it('appends energy cost suffix when not already mentioned in label', () => {
      const withEnergy = {
        kind: 'ruleSequence',
        label: 'Add a +1/+1 counter',
        energyCost: 2,
      } as unknown as LandActivatedAbility
      expect(getLandActivatedAbilityLabel(withEnergy)).toBe('Add a +1/+1 counter (pay 2 energy)')

      const alreadyMentionsEnergy = {
        kind: 'ruleSequence',
        label: 'Get an energy counter',
        energyCost: 1,
      } as unknown as LandActivatedAbility
      expect(getLandActivatedAbilityLabel(alreadyMentionsEnergy)).toBe('Get an energy counter')
    })
  })
})
