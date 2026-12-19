export type BoardstateExportOptions = {
  frontendVersion: string
  tableId?: string
  fetchImpl?: typeof fetch
  documentRef?: Document
  urlRef?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
}

export function fallbackBoardstateFilename(): string {
  return `mtg-boardstate-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
}

export async function downloadBoardstateExport({
  frontendVersion,
  tableId,
  fetchImpl = fetch,
  documentRef = document,
  urlRef = URL,
}: BoardstateExportOptions): Promise<{ filename: string }> {
  const query = new URLSearchParams({ frontendVersion })
  if (tableId) query.set('tableId', tableId)
  const response = await fetchImpl(`/api/boardstate/export?${query.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`Export failed (HTTP ${response.status}).`)
  }
  const jsonText = await response.text()
  const headerFilename = response.headers.get('X-Boardstate-Filename')?.trim()
  const filename = headerFilename && headerFilename.length > 0
    ? headerFilename
    : fallbackBoardstateFilename()

  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
  const objectUrl = urlRef.createObjectURL(blob)
  try {
    const link = documentRef.createElement('a')
    link.href = objectUrl
    link.download = filename
    link.rel = 'noopener'
    link.style.display = 'none'
    documentRef.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    urlRef.revokeObjectURL(objectUrl)
  }

  return { filename }
}

export type BindBoardstateExportDeps = {
  button: HTMLButtonElement
  frontendVersion: string
  tableId?: string
  isConnected?: () => boolean
  showTableNotice: (message: string, state?: 'error' | 'success') => void
  fetchImpl?: typeof fetch
  documentRef?: Document
  urlRef?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
}

export function bindBoardstateExportButton({
  button,
  frontendVersion,
  tableId,
  isConnected = () => true,
  showTableNotice,
  fetchImpl,
  documentRef,
  urlRef,
}: BindBoardstateExportDeps): void {
  let exporting = false
  button.addEventListener('click', () => {
    if (exporting) return
    if (!isConnected()) {
      showTableNotice('Connect to the table server before exporting the boardstate.', 'error')
      return
    }
    exporting = true
    const originalLabel = button.textContent
    button.disabled = true
    button.textContent = 'Exporting…'
    void downloadBoardstateExport({ frontendVersion, tableId, fetchImpl, documentRef, urlRef })
      .then(({ filename }) => {
        showTableNotice(`Exported boardstate (${filename}).`, 'success')
      })
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message
          ? error.message
          : 'Unable to export boardstate.'
        showTableNotice(message, 'error')
      })
      .finally(() => {
        exporting = false
        button.disabled = false
        button.textContent = originalLabel
      })
  })
}
