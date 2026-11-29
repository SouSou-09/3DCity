import { renderTexture, textureSpec } from '../assets/tex';

/** Makes textures off the page's thread: the same code, so the same pixels, several at once on as many threads. */
self.onmessage = (e: MessageEvent<{ id: string; scale: number }>) => {
  const { id, scale } = e.data;
  const d = renderTexture(textureSpec(id), scale);
  const buffers = [...new Set([d.albedo.buffer, d.normal.buffer, d.orm.buffer])] as ArrayBuffer[];
  (self as unknown as Worker).postMessage({ id, scale, d }, buffers);
};
