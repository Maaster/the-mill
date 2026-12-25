import type { BattlefieldCard } from '../models.ts'
import { getClassLevelLabel } from '../../shared/class-level.ts'

const SHOW_ALL_ABILITY_BADGES_KEY = 'the-mill:show-all-ability-badges'

export function loadShowAllAbilityBadgesPreference(): boolean {
  try {
    return window.localStorage?.getItem(SHOW_ALL_ABILITY_BADGES_KEY) === 'true'
  } catch {
    return false
  }
}

export function saveShowAllAbilityBadgesPreference(enabled: boolean): void {
  try {
    window.localStorage?.setItem(SHOW_ALL_ABILITY_BADGES_KEY, String(enabled))
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function buildBattlefieldKeywordBadges(
  card: BattlefieldCard,
  options: { showFaceDownBack?: boolean; showAllAbilityBadges: boolean },
): HTMLElement[] {
  const { showFaceDownBack = false, showAllAbilityBadges } = options
  const keywordBadges: HTMLElement[] = []

  const classLevelLabel = getClassLevelLabel(card)
  if (classLevelLabel) {
    const classLevelBadge = document.createElement('span')
    classLevelBadge.className = 'card-keyword-counter'
    classLevelBadge.textContent = classLevelLabel
    classLevelBadge.setAttribute('aria-label', classLevelLabel)
    keywordBadges.push(classLevelBadge)
  }

  for (const [counterName, counterCount] of [
    ['Fade', card.fadeCounters],
    ['Time', card.timeCounters],
    ['Age', card.ageCounters],
    ['Charge', card.chargeCounters],
    ['Mining', card.miningCounters],
    ['Hatchling', card.hatchlingCounters],
    ['Luck', card.luckCounters],
    ['Depletion', card.depletionCounters],
    ['Level', card.levelCounters],
    ['Indestructible', card.indestructibleCounters],
  ] as readonly (readonly [string, number | undefined])[]) {
    if (typeof counterCount !== 'number' || !Number.isInteger(counterCount) || counterCount <= 0) continue
    const counterDisplay = document.createElement('span')
    counterDisplay.className = 'card-keyword-counter'
    counterDisplay.textContent = `${counterName} ${counterCount}`
    counterDisplay.setAttribute('aria-label', `${counterCount} ${counterName.toLowerCase()} counter${counterCount === 1 ? '' : 's'}`)
    keywordBadges.push(counterDisplay)
  }

  if (card.counters && typeof card.counters === 'object') {
    for (const [kind, count] of Object.entries(card.counters)) {
      if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) continue
      const lower = kind.toLocaleLowerCase('en')
      if (['+1/+1', '-1/-1', 'loyalty', 'defense', 'fade', 'time', 'age', 'charge', 'mining', 'hatchling', 'luck', 'depletion', 'level', 'indestructible'].includes(lower)) continue
      const label = kind.charAt(0).toUpperCase() + kind.slice(1)
      const counterDisplay = document.createElement('span')
      counterDisplay.className = 'card-keyword-counter'
      counterDisplay.textContent = `${label} ${count}`
      counterDisplay.setAttribute('aria-label', `${count} ${lower} counter${count === 1 ? '' : 's'}`)
      keywordBadges.push(counterDisplay)
    }
  }

  const seenModLabels = new Set<string>()
  if (!showFaceDownBack && Array.isArray(card.activeEffects) && card.activeEffects.length > 0) {
    for (const eff of card.activeEffects) {
      const desc = String(eff.description ?? '').trim()
      if (!desc) continue
      const short = desc.length > 22 ? `${desc.slice(0, 20)}…` : desc
      if (seenModLabels.has(short.toLocaleLowerCase('en')) || keywordBadges.length >= 6) continue
      seenModLabels.add(short.toLocaleLowerCase('en'))
      const modBadge = document.createElement('span')
      modBadge.className = 'card-keyword-counter card-modifier-badge'
      modBadge.textContent = short
      modBadge.title = eff.sourceName ? `${eff.sourceName}: ${desc}` : desc
      modBadge.setAttribute('aria-label', modBadge.title)
      keywordBadges.push(modBadge)
    }
  }

  const effectiveTypeLine = card.type_line ?? ''
  if (
    showAllAbilityBadges
    && !showFaceDownBack
    && !card.abilitiesRemoved
    && /\bCreature\b/i.test(effectiveTypeLine)
    && Array.isArray(card.keywords)
  ) {
    const kwValues = (card as BattlefieldCard & { keywordValues?: Record<string, number> }).keywordValues ?? {}
    for (const rawKw of card.keywords) {
      const kw = String(rawKw ?? '').trim()
      if (!kw || keywordBadges.length >= 8) continue
      const numericVal = kwValues[kw]
      const fullKw = typeof numericVal === 'number' && Number.isFinite(numericVal) ? `${kw} ${numericVal}` : kw
      const short = fullKw.length > 22 ? `${fullKw.slice(0, 20)}…` : fullKw
      const lowerKey = short.toLocaleLowerCase('en')
      const baseLower = kw.toLocaleLowerCase('en')
      if (seenModLabels.has(lowerKey) || seenModLabels.has(baseLower)) continue
      seenModLabels.add(lowerKey)
      const kwBadge = document.createElement('span')
      kwBadge.className = 'card-keyword-counter card-ability-badge'
      kwBadge.textContent = short
      kwBadge.title = fullKw
      kwBadge.setAttribute('aria-label', `Ability: ${fullKw}`)
      keywordBadges.push(kwBadge)
    }
  }

  if (!showFaceDownBack && ((card.powerModifier ?? 0) !== 0 || (card.toughnessModifier ?? 0) !== 0) && keywordBadges.length < 6) {
    const pm = card.powerModifier ?? 0
    const tm = card.toughnessModifier ?? 0
    const modBadge = document.createElement('span')
    modBadge.className = 'card-keyword-counter card-modifier-badge'
    modBadge.textContent = `${pm >= 0 ? '+' : ''}${pm}/${tm >= 0 ? '+' : ''}${tm}`
    modBadge.title = `Stat modifier ${modBadge.textContent}`
    keywordBadges.push(modBadge)
  }

  return keywordBadges
}
