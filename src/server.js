import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { currentProfile, handleAuth, sameOrigin } from './auth.js';
import { dataDirectory, getChatContext, loadConversations, openDatabase, saveTurn } from './database.js';
import { decideChatAction, editingModel, generateImage } from './image-models.js';

const database = openDatabase();
const imageDirectory = new URL('images/', dataDirectory);
const imageTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const generatedImagePath = /^\/generated\/([\da-f-]{36}\.(png|jpg|webp))$/;

const publicFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/login', ['login.html', 'text/html']],
  ['/login.js', ['login.js', 'text/javascript']],
  ['/chat.js', ['chat.js', 'text/javascript']],
  ['/generation.js', ['generation.js', 'text/javascript']],
  ['/comparison.js', ['comparison.js', 'text/javascript']],
  ['/gallery.js', ['gallery.js', 'text/javascript']],
  ['/profile.js', ['profile.js', 'text/javascript']],
  ['/layout.css', ['layout.css', 'text/css']],
  ['/screens.css', ['screens.css', 'text/css']],
  ['/creative-empty.png', ['creative-empty.png', 'image/png']],
]);

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function imageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function handleGeneration(request, response, profileId) {
  const contentType = request.headers['content-type'] ?? '';
  const multipart = /^multipart\/form-data\s*;/i.test(contentType);
  if (!multipart && !/^application\/json(?:\s*;|$)/i.test(contentType)) {
    request.resume();
    return sendJson(response, 415, { error: 'Send JSON or an image attachment with your prompt.' });
  }

  const maxBody = multipart ? 10 * 1024 * 1024 : 16 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) {
      request.resume();
      return sendJson(response, 413, { error: 'The request is too large.' });
    }
    chunks.push(chunk);
  }

  let input;
  let form;
  try {
    const body = Buffer.concat(chunks, size);
    if (multipart) {
      form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
      input = {
        prompt: form.get('prompt'),
        conversationId: form.has('conversationId') ? Number(form.get('conversationId')) : null,
        imageAction: { type: 'edit', imageId: form.has('imageId') ? Number(form.get('imageId')) : null },
      };
    } else {
      input = JSON.parse(body.toString('utf8'));
    }
  } catch {
    return sendJson(response, 400, { error: 'The image request could not be read.' });
  }
  if (typeof input?.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 2000) {
    return sendJson(response, 400, { error: 'Enter a prompt between 1 and 2,000 characters.' });
  }

  const { prompt } = input;
  const conversationId = input.conversationId ?? null;
  const action = input.imageAction === undefined ? 'auto' : input.imageAction?.type;
  if (!['auto', 'new', 'edit'].includes(action)) {
    return sendJson(response, 400, { error: 'Choose New image or select an image to edit.' });
  }
  if (conversationId !== null && (!Number.isSafeInteger(conversationId) || conversationId <= 0)) {
    return sendJson(response, 400, { error: 'Invalid conversation ID.' });
  }
  if (conversationId !== null && !database.prepare(
    'SELECT id FROM conversations WHERE id = ? AND profile_id = ?',
  ).get(conversationId, profileId)) {
    return sendJson(response, 404, { error: 'Conversation not found.' });
  }
  if (action === 'auto' && conversationId !== null && database.prepare(
    'SELECT 1 FROM images WHERE conversation_id = ? LIMIT 1',
  ).get(conversationId)) {
    return sendJson(response, 400, { error: 'Choose New image or select an image to edit before sending.' });
  }

  let parentNumber = null;
  let sourceImage = null;
  let upload;
  if (multipart) {
    const reference = form.get('reference');
    if (!(reference instanceof File) || reference.size > 1024 * 1024) {
      return sendJson(response, 400, { error: 'GoCreate could not read the edit reference.' });
    }
    const referenceBytes = Buffer.from(await reference.arrayBuffer());
    if (referenceBytes.length < 24 || imageExtension(referenceBytes) !== 'png' ||
        referenceBytes.readUInt32BE(16) >= 512 || referenceBytes.readUInt32BE(20) >= 512) {
      return sendJson(response, 400, { error: 'The edit reference must be a PNG smaller than 512 × 512 pixels.' });
    }
    sourceImage = new File([referenceBytes], 'reference.png', { type: 'image/png' });
    if (form.has('original')) {
      const original = form.get('original');
      if (!(original instanceof File) || original.size > 8 * 1024 * 1024 || form.has('imageId')) {
        return sendJson(response, 400, { error: 'Attach one image up to 8 MB.' });
      }
      const originalBytes = Buffer.from(await original.arrayBuffer());
      const extension = imageExtension(originalBytes);
      if (!extension) return sendJson(response, 400, { error: 'Attach a valid PNG, JPEG, or WebP image.' });
      upload = { bytes: originalBytes, filename: `${randomUUID()}.${extension}` };
    }
  }
  if (action === 'edit' && !upload) {
    parentNumber = input.imageAction.imageId;
    if (conversationId === null || !Number.isSafeInteger(parentNumber) || parentNumber <= 0) {
      return sendJson(response, 400, { error: 'Select an image in this conversation to edit.' });
    }
    const source = database.prepare(
      'SELECT file_path FROM images WHERE conversation_id = ? AND image_number = ?',
    ).get(conversationId, parentNumber);
    const file = source && generatedImagePath.exec(source.file_path);
    if (!file) return sendJson(response, 404, { error: 'The selected image was not found in this conversation.' });
    if (!sourceImage) return sendJson(response, 400, { error: 'Refresh GoCreate so it can prepare the selected image for editing.' });
  }

  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!accountId || !token) {
    return sendJson(response, 503, { error: 'Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the GoCreate server.' });
  }

  let model;
  let bytes;
  let imagePrompt = prompt;
  try {
    if (action === 'edit') {
      model = editingModel;
      const resolvedPrompt = form?.get('imagePrompt');
      if (typeof resolvedPrompt === 'string' && resolvedPrompt.trim() && resolvedPrompt.length <= 2000) {
        imagePrompt = resolvedPrompt;
      }
    } else {
      const context = getChatContext(database, conversationId);
      const decision = await decideChatAction({ prompt, ...context, forceNew: action === 'new' }, accountId, token);
      if (decision.action === 'reply') {
        const saved = saveTurn(database, { profileId, conversationId, prompt, reply: decision.text });
        return sendJson(response, 200, { type: 'reply', ...saved });
      }
      if (decision.action === 'edit') {
        return sendJson(response, 400, { error: 'Select an image to edit before sending.' });
      }
      model = decision.model;
      imagePrompt = decision.imagePrompt;
    }
    bytes = await generateImage(imagePrompt, model, accountId, token, sourceImage);
  } catch (error) {
    const message = error.message.startsWith('Cloudflare ')
      ? error.message
      : 'GoCreate could not complete the request to the model provider.';
    return sendJson(response, error.status === 429 ? 429 : 502, { error: message });
  }
  const extension = imageExtension(bytes);
  if (!extension) return sendJson(response, 502, { error: 'Cloudflare returned an unsupported image format.' });
  const filename = `${randomUUID()}.${extension}`;
  const imagePath = new URL(filename, imageDirectory);
  const imageUrl = `/generated/${filename}`;
  await mkdir(imageDirectory, { recursive: true });
  await writeFile(imagePath, bytes, { flag: 'wx' });

  let saved;
  let uploadPath;
  try {
    let uploadedImageUrl = null;
    if (upload) {
      const path = new URL(upload.filename, imageDirectory);
      await writeFile(path, upload.bytes, { flag: 'wx' });
      uploadPath = path;
      uploadedImageUrl = `/generated/${upload.filename}`;
    }
    saved = saveTurn(database, {
      profileId, conversationId, prompt, modelId: model.id, imageUrl, parentNumber, uploadedImageUrl, imagePrompt,
    });
  } catch (error) {
    await Promise.allSettled(uploadPath ? [unlink(imagePath), unlink(uploadPath)] : [unlink(imagePath)]);
    throw error;
  }
  return sendJson(response, 200, { type: 'image', ...saved, imageUrl, modelId: model.id, label: model.id.split('/').at(-1) });
}

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const authAction = /^\/api\/auth\/(signup|login|logout)$/.exec(pathname);
    if (request.method === 'POST' && authAction) {
      return await handleAuth(database, request, response, authAction[1], sendJson);
    }
    const profile = currentProfile(database, request);
    if (request.method === 'GET' && ((pathname === '/' && !profile) || (pathname === '/login' && profile))) {
      response.writeHead(303, { Location: profile ? '/' : '/login', 'Cache-Control': 'no-store' }).end();
      return;
    }
    if (request.method === 'GET' && pathname === '/api/conversations') {
      if (!profile) return sendJson(response, 401, { error: 'Sign in to open your chats.' });
      return sendJson(response, 200, { profile, chats: loadConversations(database, profile.id) });
    }
    if (request.method === 'POST' && pathname === '/api/generate') {
      if (!profile || !sameOrigin(request)) {
        request.resume();
        return sendJson(response, profile ? 403 : 401, { error: 'Sign in to send a prompt.' });
      }
      await handleGeneration(request, response, profile.id);
      return;
    }
    const generated = request.method === 'GET' && generatedImagePath.exec(pathname);
    if (generated) {
      const image = profile && database.prepare(`
        SELECT 1 FROM images JOIN conversations ON conversations.id = images.conversation_id
        WHERE images.file_path = ? AND conversations.profile_id = ? LIMIT 1
      `).get(pathname, profile.id);
      if (!image) return sendJson(response, 404, { error: 'Image not found.' });
      const content = await readFile(new URL(generated[1], imageDirectory));
      response.writeHead(200, { 'Content-Type': imageTypes[generated[2]], 'Cache-Control': 'private, no-store' });
      response.end(content);
      return;
    }
    const asset = request.method === 'GET' && publicFiles.get(pathname);
    if (!asset) return sendJson(response, 404, { error: 'Page not found.' });

    const [filename, type] = asset;
    const content = await readFile(new URL(`../ui/${filename}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(content);
  } catch {
    sendJson(response, 500, { error: 'GoCreate could not complete the request.' });
  }
});

const port = Number(process.env.PORT ?? 8000);
server.listen(port, '127.0.0.1', () => {
  console.log(`GoCreate is running at http://127.0.0.1:${server.address().port}`);
});
