// Choosing a picture from the computer and storing it with the page (for page
// icons and covers). Works the same in the app window and in a browser tab.

import { api } from './api'

/** The file picker, for pictures only; null if cancelled. */
export function pickPicture(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

/** Stores the picture in the app's files and returns its address. */
export async function storePicture(file: File, pageId: string): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('That file is not a picture.')
  const stored = await api.uploadFile(file.name, new Uint8Array(await file.arrayBuffer()), pageId)
  return stored.url
}

/** Picks a picture and stores it; null if cancelled. */
export async function choosePicture(pageId: string): Promise<string | null> {
  const file = await pickPicture()
  return file ? storePicture(file, pageId) : null
}
