/**
 * Canvas rasterisation for delivery PNGs. Transparent artwork keeps its exact
 * aspect ratio at the requested longest edge; background previews place the
 * artwork centred on a 1600 × 1000 canvas.
 */

export interface RasterAsset {
  dataUrl: string;
  ratio: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The artwork could not be rendered.'));
    img.src = src;
  });
}

export async function rasterizeAsset(asset: RasterAsset, size: number, background: string | null = null): Promise<Uint8Array> {
  const image = await loadImage(asset.dataUrl);
  const canvas = document.createElement('canvas');
  const ratio = asset.ratio;

  let w: number;
  let h: number;
  if (background) {
    w = size;
    h = Math.round(size * 0.625);
  } else if (ratio >= 1) {
    w = size;
    h = Math.max(1, Math.round(size / ratio));
  } else {
    w = Math.max(1, Math.round(size * ratio));
    h = size;
  }

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Canvas rendering is unavailable.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    const width = Math.min(w * 0.75, h * 0.6 * ratio);
    const height = width / ratio;
    ctx.drawImage(image, (w - width) / 2, (h - height) / 2, width, height);
  } else {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG generation failed.'))), 'image/png');
  });
  canvas.width = 1;
  canvas.height = 1;
  return new Uint8Array(await blob.arrayBuffer());
}
