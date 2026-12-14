async function prepareImageUpload(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This image could not be opened. Choose a PNG, JPEG, or WebP.');
  });
  const canvas = document.createElement('canvas');
  // Cloudflare requires reference images smaller than 512 by 512.
  const scale = Math.min(1, 511 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  try {
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
  const reference = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!reference) throw new Error('GoCreate could not prepare the attachment.');
  return reference;
}

async function requestChat(prompt, conversationId, { source, attachment, forceNew, imagePrompt } = {}) {
  let headers = { 'Content-Type': 'application/json' };
  let body = JSON.stringify({ prompt, conversationId, imageAction: { type: forceNew ? 'new' : 'auto' } });
  if (attachment || source) {
    body = new FormData();
    body.set('prompt', prompt);
    if (imagePrompt) body.set('imagePrompt', imagePrompt);
    if (conversationId !== null) body.set('conversationId', String(conversationId));
    let original = attachment;
    if (original) {
      body.set('original', original);
    } else {
      const response = await fetch(source.url);
      if (response.status === 401) location.replace('/login');
      if (!response.ok) throw new Error('GoCreate could not load the selected image.');
      original = await response.blob();
      body.set('imageId', String(source.number));
    }
    body.set('reference', await prepareImageUpload(original), 'reference.png');
    headers = undefined;
  }
  let response;
  try {
    response = await fetch('/api/generate', {
      method: 'POST',
      headers,
      body,
    });
  } catch {
    throw new Error('Could not reach GoCreate. Check that the local server is running.');
  }
  const result = await response.json();
  if (response.status === 401) location.replace('/login');
  if (!response.ok) throw new Error(result.error || 'The image could not be generated.');
  if (result?.imageUrl === '/sample-mug.png') {
    throw new Error('GoCreate is still running the old preview server. Restart it and try again.');
  }
  if (result?.type === 'edit_required' && Number.isSafeInteger(result.number) && typeof result.imagePrompt === 'string') {
    return result;
  }
  if (result?.type === 'reply' && Number.isSafeInteger(result.conversationId) && typeof result.reply === 'string') {
    return result;
  }
  if (!Number.isSafeInteger(result?.conversationId) || !Number.isSafeInteger(result?.number) ||
      typeof result?.imageUrl !== 'string' || !result.imageUrl.startsWith('/generated/')) {
    throw new Error('GoCreate received an incomplete image response. Try again.');
  }
  return result;
}
