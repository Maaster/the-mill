import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { exilePlaySeatIds } from '../server/rules-casting/client-cast.mjs'
import { getSeatPlayPermissionView } from '../server/table-view.mjs'
import { answerKeywordChoice, resolveCombatDamage } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castOfferTable as b24Table } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

const NAMES = [
  'Cunning Giant',
  'Craw Wurm',
  'Nowhere to Run',
  'Invisible Stalker',
  'Valgavoth, Terror Eater',
  'Share the Spoils',
  'Grizzly Bears',
  'Island',
  'Crucible of Worlds',
  'Threefold Signal',
  'Darksteel Monolith',
  'Fist of Suns',
  'Serum Powder',
]

let cards: Map<string, any>
beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

describe('#346 UI edge-case fixes (server helpers & combat completion)', () => {
  it('exilePlaySeatIds surfaces Valgavoth, Terror Eater and Share the Spoils without requiring unrelated exilePlayPermissions', () => {
    const g = b24Table(cards) as any
    const valg = g.put(1, 'Valgavoth, Terror Eater', 'valg')
    const exiledBear = g.put(2, 'Grizzly Bears', 'ex-bear', 'exileCards')
    exiledBear.ownerSeatId = 2
    exiledBear.exiledWithCardId = valg.id
    g.state.activeSeatId = 1

    expect(exilePlaySeatIds(g.seats, g.state, exiledBear)).toEqual([1])
    // Valgavoth only grants play during its controller's turn.
    g.state.activeSeatId = 2
    expect(exilePlaySeatIds(g.seats, g.state, exiledBear)).toEqual([])

    const g2 = b24Table(cards) as any
    const sts = g2.put(1, 'Share the Spoils', 'sts')
    const exiledIsland = g2.put(2, 'Island', 'ex-island', 'exileCards')
    exiledIsland.ownerSeatId = 2
    exiledIsland.exiledWithCardId = sts.id
    g2.state.activeSeatId = 1
    expect(exilePlaySeatIds(g2.seats, g2.state, exiledIsland)).toEqual([1])
    g2.state.activeSeatId = 2
    expect(exilePlaySeatIds(g2.seats, g2.state, exiledIsland)).toEqual([2])
  })

  it('getSeatPlayPermissionView exposes Piracy canTapOpponentLandsForMana and Nowhere to Run creaturesIgnoreHexproof', () => {
    const g = b24Table(cards) as any
    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[0]).canTapOpponentLandsForMana).toBeUndefined()
    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[1]).creaturesIgnoreHexproof).toBeUndefined()

    g.state.playerEffects = [{ kind: 'tapOpponentLandsForMana', seatId: 1, expiresAtTurnNumber: g.state.turnNumber }]
    g.put(1, 'Nowhere to Run', 'nowhere')

    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[0]).canTapOpponentLandsForMana).toBe(true)
    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[1]).canTapOpponentLandsForMana).toBeUndefined()
    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[1]).creaturesIgnoreHexproof).toBe(true)
    expect(getSeatPlayPermissionView(g.seats, g.state, g.seats[0]).creaturesIgnoreHexproof).toBeUndefined()
  })

  it('Cunning Giant combatDamage completion marks damageResolved and restores priority to active player', () => {
    const g = b24Table(cards) as any
    const giant = g.put(1, 'Cunning Giant', 'giant')
    const wurm = g.put(2, 'Craw Wurm', 'wurm')
    refreshBattlefieldRuleEffects(g.seats, g.state)
    g.attack(giant.id)
    g.pass(1)
    g.pass(2)
    expect(g.state.step).toBe('combatDamage')

    const first = resolveCombatDamage(g.seats, g.state, getBattlefieldTriggeredAbilities) as any
    expect(first.ok).toBe(true)
    expect(first.pendingKeywordChoice).toBe(true)
    expect(g.state.damageResolved).toBe(false)
    expect(g.state.pendingKeywordChoice).toBeTruthy()

    const answered = answerKeywordChoice(g.seats, g.state, 1, { value: `card:${wurm.id}` }, getBattlefieldTriggeredAbilities) as any
    expect(answered.ok, answered.error).toBe(true)
    expect(g.state.damageResolved).toBe(true)
    expect(g.state.prioritySeatId).toBe(1)
    expect(g.seats[1].lifeTotal).toBe(20)
    expect(g.seats[1].battlefieldCards.some((c: any) => c.id === wurm.id)).toBe(false)
  })

  it('emits server-derived seat permission flags and redacts hidden-hand Serum Powder', () => {
    const g = b24Table(cards) as any
    g.put(1, 'Crucible of Worlds', 'crucible', 'battlefieldCards')
    g.put(1, 'Threefold Signal', 'signal', 'battlefieldCards')
    const monolith = g.put(1, 'Darksteel Monolith', 'monolith', 'battlefieldCards')
    g.put(1, 'Fist of Suns', 'fist', 'battlefieldCards')
    g.put(1, 'Serum Powder', 'powder', 'handCards')
    g.state.continuousEffects = [{
      id: 'lighthouse',
      controllerSeatId: 1,
      duration: 'untilEndOfTurn',
      operation: { type: 'ignoreOpponentHexproofForTargeting', includeNoncreature: true },
    }]

    const selfView = getSeatPlayPermissionView(g.seats, g.state, g.seats[0], { canViewHand: true })
    expect(selfView).toMatchObject({
      canPlayLandsFromGraveyard: true,
      hasThreefoldReplicate: true,
      canDarksteelMonolithFreeCast: true,
      canFistOfSunsAlternativeCost: true,
      canSerumPowderMulligan: true,
      canIgnoreOpponentHexproof: true,
      canIgnoreOpponentNoncreatureHexproof: true,
    })

    const opponentView = getSeatPlayPermissionView(g.seats, g.state, g.seats[0], { canViewHand: false })
    expect(opponentView.canSerumPowderMulligan).toBeUndefined()

    monolith.darksteelMonolithFreeCastTurnNumber = g.state.turnNumber
    const afterMonolithUse = getSeatPlayPermissionView(g.seats, g.state, g.seats[0], { canViewHand: true })
    expect(afterMonolithUse.canDarksteelMonolithFreeCast).toBeUndefined()
  })
})
