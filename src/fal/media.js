import { getFalAgent } from './client.js';

const maxImageBytes = 32 * 1024 * 1024;

export async function downloadFalImage(artifact) {
  const imageFile = item => item.files?.find(file => /^image\/(png|jpeg|webp)$/i.test(file.mime_type));
  const file = imageFile(artifact) ?? imageFile(await getFalAgent().artifacts.retrieve(artifact.id, { revision: artifact.revision, timeoutMs: 15000 }));
  if (!file) throw new Error('fal returned no supported image file.');
  const url = new URL(file.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/(^|\.)fal\.(media|ai)$/.test(url.hostname)) {
    throw new Error('fal returned an image URL outside its file hosts.');
  }
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body) throw new Error('GoCreate could not download the fal image.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxImageBytes) throw new Error('The generated image exceeds the file size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
