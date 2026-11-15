export interface NamedBlob {
  blob: Blob
  filename: string
}

/**
 * On a phone: opens the share sheet (send to a chat, or "Save to Files").
 * On a computer, or where sharing files is not supported: downloads them.
 */
export async function shareOrDownload(items: NamedBlob[], text?: string): Promise<void> {
  const files = items.map((i) => new File([i.blob], i.filename, { type: i.blob.type }))
  const onPhone = matchMedia('(pointer: coarse)').matches
  if (onPhone && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, text })
      return
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return // the user closed the sheet
    }
  }
  for (const i of items) download(i.blob, i.filename)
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
