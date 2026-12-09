export interface NamedBlob {
  blob: Blob
  filename: string
}

/** True where shareOrDownload opens the share sheet rather than downloading. */
export function opensShareSheet(): boolean {
  return matchMedia('(pointer: coarse)').matches && typeof navigator.canShare === 'function'
}

/**
 * On a phone: opens the share sheet (send to a chat, or "Save to Files").
 * On a computer, or where sharing files is not supported: downloads them.
 * Call it straight from a tap: Safari refuses the share sheet if too much time
 * has passed since the tap.
 */
export async function shareOrDownload(items: NamedBlob[], text?: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const files = items.map((i) => new File([i.blob], i.filename, { type: i.blob.type }))
  if (opensShareSheet() && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, text })
      return 'shared'
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled' // the user closed the sheet
    }
  }
  for (const i of items) download(i.blob, i.filename)
  return 'downloaded'
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
