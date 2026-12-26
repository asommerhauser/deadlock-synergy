/** The longest side a logo is kept at: it is drawn far smaller. */
const MOST = 256;

/** A picture as a small data: URL, to be kept with the clips. Rejects when it can't be read. */
export async function shrunk(url: string): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  // An SVG can have no size of its own.
  const w = img.naturalWidth || MOST, h = img.naturalHeight || MOST;
  const s = Math.min(1, MOST / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * s));
  canvas.height = Math.max(1, Math.round(h * s));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/webp", 0.92);
}
