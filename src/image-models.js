const models = [
  { id: '@cf/black-forest-labs/flux-1-schnell', description: 'Fast general-purpose default for simple scenes and quick concepts.' },
  { id: '@cf/leonardo/phoenix-1.0', description: 'Choose when readable lettering or close adherence to a detailed composition matters.' },
  { id: '@cf/black-forest-labs/flux-2-klein-4b', description: 'Fast drafts and exploratory variations.', multipart: true },
  { id: '@cf/black-forest-labs/flux-2-klein-9b', description: 'Balanced choice for prompts with multiple subjects or visual constraints.', multipart: true },
  { id: '@cf/black-forest-labs/flux-2-dev', description: 'Choose for detailed, realistic scenes where quality matters more than speed.', multipart: true },
];

export const editingModel = models.find(model => model.id === '@cf/black-forest-labs/flux-2-klein-4b');

async function checkCloudflareResponse(response, operation) {
  if (response.ok) return;
  const result = await response.json().catch(() => null);
  const failure = result?.errors?.[0] ?? result?.error;
  const code = String(failure?.code ?? '');
  const detail = typeof failure?.message === 'string' ? failure.message.slice(0, 240) : '';
  if (response.status === 429) {
    let message = `Cloudflare limited the ${operation} request (HTTP 429).`;
    if (code === '3036' || /daily.*(allocation|limit|quota)|neurons.*(limit|exceed)/i.test(detail)) {
      message = 'Cloudflare Workers AI has reached the daily usage limit for this account. Try again after the quota resets.';
    } else if (code === '3040' || /capacity/i.test(detail)) {
      message = `Cloudflare is temporarily out of capacity for ${operation}. Try again shortly.`;
    } else if (detail) {
      message += ` ${detail}`;
    }
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter) && Number(retryAfter) > 0 && code !== '3036') {
      message += ` Cloudflare suggests waiting ${retryAfter} seconds.`;
    }
    throw Object.assign(new Error(message), { status: 429 });
  }
  const note = response.status === 400 && detail ? ` ${detail}` : '';
  throw new Error(`Cloudflare ${operation} failed (HTTP ${response.status}).${note}`);
}

export async function decideChatAction({ prompt, history, images, forceNew }, accountId, token) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: '@cf/openai/gpt-oss-20b',
      max_tokens: 1200,
      messages: [
        {
          role: 'system',
          content: [
            'You are GoCreate, an image creation and editing assistant. Return one JSON object.',
            'For brainstorming, feedback, general conversation, or requests outside image creation and editing, use {"action":"unsupported"}.',
            'For a clear request to create an image, use {"action":"generate","model_id":"catalog ID","imagePrompt":"self-contained image prompt"}.',
            'For a request to edit an existing image, use {"action":"edit","imageNumber":1,"imagePrompt":"self-contained edit instruction"}.',
            'Use the conversation to resolve references such as "the second idea". Preserve the original prompt when it is already self-contained.',
            'If a creation or edit request is missing information needed to act, use {"action":"clarify","text":"one short question"}.',
            'If several images could be the edit source, ask which one. If no image is available, ask the user to attach one.',
            'When forceNew is true, generate a new image. Use the first catalog model if no specialist clearly fits.',
            'Model catalog: ' + JSON.stringify(models.map(({ id, description }) => ({ id, description }))),
          ].join('\n'),
        },
        { role: 'user', content: JSON.stringify({ history, images, forceNew, prompt }) },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  await checkCloudflareResponse(response, 'GPT-OSS chat');

  const result = await response.json();
  let selection;
  try {
    selection = JSON.parse(result.choices?.[0]?.message?.content);
  } catch {
    throw new Error('Cloudflare GPT-OSS returned an unreadable reply.');
  }
  const imagePrompt = typeof selection?.imagePrompt === 'string' ? selection.imagePrompt.trim().slice(0, 2000) : '';
  if (selection?.action === 'generate') {
    const model = models.find(item => item.id === selection.model_id);
    if (model) return { action: 'generate', model, imagePrompt: imagePrompt || prompt };
  }
  if (forceNew) throw new Error('Cloudflare GPT-OSS could not choose a model for the new image.');
  if (selection?.action === 'unsupported') {
    return { action: 'reply', text: 'Describe an image you want to create, or select or attach an image and tell me what to change.' };
  }
  if (selection?.action === 'clarify' && typeof selection.text === 'string' && selection.text.trim()) {
    return { action: 'reply', text: selection.text.trim().slice(0, 300) };
  }
  if (selection?.action === 'edit') {
    if (images.some(image => image.number === selection.imageNumber)) {
      return { action: 'edit', imageNumber: selection.imageNumber, imagePrompt: imagePrompt || prompt };
    }
    return { action: 'reply', text: images.length ? 'Which image should I edit? You can select one above the chat.' : 'Attach an image and tell me what you want changed.' };
  }
  throw new Error('Cloudflare GPT-OSS returned an unsupported action.');
}

export async function generateImage(prompt, model, accountId, token, sourceImage = null) {
  const headers = { Authorization: `Bearer ${token}` };
  let body;
  if (model.multipart) {
    body = new FormData();
    body.set('prompt', prompt);
    body.set('width', '1024');
    body.set('height', '1024');
    if (sourceImage) body.set('input_image_0', sourceImage);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ prompt });
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model.id}`,
    { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(120_000) },
  );
  await checkCloudflareResponse(response, model.id.split('/').at(-1));

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.startsWith('image/') || contentType.startsWith('application/octet-stream')) {
    return Buffer.from(await response.arrayBuffer());
  }
  const data = await response.json();
  const image = data.result?.image;
  if (data.success === false || typeof image !== 'string' || !image) {
    throw new Error('Cloudflare returned no image.');
  }
  return Buffer.from(image, 'base64');
}
