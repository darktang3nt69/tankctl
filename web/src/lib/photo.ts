/** Shrinks a chosen picture in the browser, so the hub only ever stores a small JPEG. */
export function fit(w: number, h: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(w, h))
  return [Math.round(w * k), Math.round(h * k)]
}

export async function shrink(file: File, max = 1280): Promise<Blob> {
  const img = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = fit(img.width, img.height, max)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('Could not read that picture'))), 'image/jpeg', 0.8))
}

export const photoUrl = (t: { id: string; photo?: number | null }) => (t.photo ? `/api/v1/tanks/${t.id}/photo?v=${t.photo}` : undefined)
