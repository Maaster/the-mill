import { players } from './domain/card-lookup.ts'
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

export { players }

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
