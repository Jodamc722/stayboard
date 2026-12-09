// A phone photo is 4 to 8 MB and Vercel refuses a request body over about 4.5 MB, so shrink it in the
// browser to a JPEG no wider than 1600px first (the DBPR inspection does the same). Client only.
export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as any)
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    const g = c.getContext('2d'); if (!g) return file
    g.drawImage(bmp, 0, 0, c.width, c.height)
    const out: Blob | null = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82))
    return out && out.size < file.size ? out : file
  } catch { return file }   // a format the browser cannot draw (some HEIC) goes as it is
}
/** Too big to send even after shrinking: say so here rather than let the upload fail. */
export const TOO_BIG = 4 * 1024 * 1024
