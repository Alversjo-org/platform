/** Encodes a canvas as WebP, or PNG when the browser can't encode WebP (Safari returns PNG). */
export async function encodeCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  const webp = await toBlob(canvas, 'image/webp', 0.9);
  return webp.type === 'image/webp' ? webp : toBlob(canvas, 'image/png');
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the screenshot'))), type, quality);
  });
}
