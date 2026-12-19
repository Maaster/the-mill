import type { Player } from './models.ts'
import {
  renderGameplayDialogsTemplate,
  renderSeatAndInspectDialogsTemplate,
} from './ui/shell-dialogs-template.ts'
import {
  renderCatalogAndDeckDialogsTemplate,
  renderShellDrawersTemplate,
} from './ui/shell-drawers-template.ts'
import {
  renderPhaseActionMenuTemplate,
  renderTableArenaTemplate,
  renderTableContextMenusTemplate,
} from './ui/shell-table-template.ts'

export const players: Player[] = [
  { id: 1, seat: 'Northwest seat', color: 'coral' },
  { id: 2, seat: 'Northeast seat', color: 'cerulean' },
  { id: 3, seat: 'Southwest seat', color: 'mint' },
  { id: 4, seat: 'Southeast seat', color: 'gold' },
]

export function renderAppShell(): string {
  return `
  <div class="table-viewport" data-testid="table-viewport">
${renderTableArenaTemplate(players)}

${renderShellDrawersTemplate(players)}
  </div>
${renderCatalogAndDeckDialogsTemplate()}
${renderTableContextMenusTemplate()}
${renderGameplayDialogsTemplate()}
${renderPhaseActionMenuTemplate()}
${renderSeatAndInspectDialogsTemplate()}
`
}

export function mountApp(): void {
  document.querySelector<HTMLDivElement>('#app')!.innerHTML = renderAppShell()
}
