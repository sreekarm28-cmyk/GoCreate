import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { currentProfile, handleAuth, sameOrigin } from './auth.js';
import { dataDirectory, deleteConversation, loadConversations, openDatabase, saveTurn } from './database.js';
import { artifactModel } from './fal/client.js';
import { runFalImageTurn } from './fal/image-turn.js';
import { downloadFalImage } from './fal/media.js';
import { modelsForAction } from './fal/models.js';
import { handlePromptRefinement } from './prompt-refinement.js';

const database = openDatabase();
const imageDirectory = new URL('images/', dataDirectory);
const imageTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const generatedImagePath = /^\/generated\/([\da-f-]{36}\.(png|jpg|webp))$/;
const activeTurns = new Set();

const publicFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/login', ['login.html', 'text/html']],
  ['/login.js', ['login.js', 'text/javascript']],
  ['/chat.js', ['chat.js', 'text/javascript']],
  ['/generation.js', ['generation.js', 'text/javascript']],
  ['/prompt-refinement.js', ['prompt-refinement.js', 'text/javascript']],
  ['/image-markup.js', ['image-markup.js', 'text/javascript']],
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

async function readAttachedImage(file) {
  if (!(file instanceof File) || file.size < 1 || file.size > 8 * 1024 * 1024) return null;
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = imageExtension(bytes);
  return extension ? { bytes, extension } : null;
}

function getFalAnswer(pending, { inputId, decision, answers }) {
  const input = pending?.input;
  if (!input || input.id !== inputId) return null;
  if (input.kind === 'approval') {
    if (decision === 'approve' && !modelsForAction(pending.action).includes(pending.model)) return null;
    return input.accepted_answers.includes(decision) ? { kind: 'approval', decision } : null;
  }
  if (!Array.isArray(answers) || answers.length !== input.questions.length) return null;
  const items = [];
  for (const question of input.questions) {
    const answer = answers.find(item => item?.question_id === question.id);
    const ids = answer?.selected_option_ids;
    const text = typeof answer?.text === 'string' ? answer.text.trim() : '';
    if (!Array.isArray(ids) || ids.length > (question.multiple ? 20 : 1) ||
        new Set(ids).size !== ids.length || ids.some(id => !question.options.some(option => option.id === id)) ||
        (text && (!question.allow_text || text.length > 2000)) || (!text && !ids.length)) return null;
    items.push({ question_id: question.id, selected_option_ids: ids, ...(text ? { text } : {}) });
  }
  return { kind: 'answers', answers: items };
}

function falError(error) {
  if (error.code === 'FAL_RESULT_UNAVAILABLE') return 'GoCreate could not retrieve the final result. The existing request may still finish on Fal.';
  if (error.status === 401 || error.status === 403) return 'fal denied the request. Check that FAL_KEY has Agent SDK access and permission for the requested feature.';
  if (error.status === 429) return 'fal limited the request. Check the key’s quota and try again later.';
  if (error.status === 402) return 'fal reported that this key has insufficient credit.';
  if (error.status === 409) return 'fal could not resume this request because its state changed.';
  return 'GoCreate could not complete the fal request. Check the key and try again.';
}

async function saveFalResult({ snapshot, routing, approvedModel, routingError }, turn) {
  const { upload, pending, answer, action, markedImage, ...savedTurn } = turn;
  let nextInput = snapshot.pending_inputs[0];
  const allowed = modelsForAction(action);
  const data = { ...savedTurn, falConversationId: snapshot.fal.conversation_id, reply: routingError ?? snapshot.output_text.trim() };
  if (nextInput?.kind === 'approval') {
    data.reply = routingError ?? (approvedModel
      ? 'GoCreate already approved one image operation for this request.'
      : 'GoCreate could not automatically verify and approve this image operation.');
    nextInput = nextInput.accepted_answers.includes('reject')
      ? { ...nextInput, prompt: 'Decline this step and try a new request.', accepted_answers: ['reject'] }
      : undefined;
  }
  if (nextInput) {
    data.pending = {
      input: nextInput, responseId: snapshot.id, action, parentNumber: data.parentNumber, approvedModel, routing,
    };
    data.reply ||= nextInput.prompt;
  }

  const artifacts = snapshot.final_artifacts.length ? snapshot.final_artifacts : snapshot.artifacts;
  const artifact = !snapshot.pending_inputs.length && artifacts.find(item => item.media_type === 'image');
  const paths = [];
  async function saveFile(filename, bytes) {
    await mkdir(imageDirectory, { recursive: true });
    const path = new URL(filename, imageDirectory);
    await writeFile(path, bytes, { flag: 'wx' });
    paths.push(path);
    return `/generated/${filename}`;
  }
  try {
    if (upload) data.uploadedImageUrl = await saveFile(upload.filename, upload.bytes);
    if (artifact && answer?.decision !== 'reject') {
      const reported = artifactModel(snapshot, artifact);
      const model = reported ?? approvedModel;
      if (routing?.requiredModel && model !== routing.requiredModel) {
        data.reply = `GoCreate could not verify that Fal used ${routing.requiredModel} on the retry. The image was not saved.`;
      } else if (!allowed.includes(model)) {
        data.reply = 'GoCreate could not verify that Fal used one of the approved models. The image was not saved.';
      } else {
        try {
          const bytes = await downloadFalImage(artifact);
          const extension = imageExtension(bytes);
          if (!extension) throw new Error('Unsupported fal image format.');
          data.imageUrl = await saveFile(`${randomUUID()}.${extension}`, bytes);
          data.modelId = model;
          data.falArtifactId = artifact.id;
          // The Agent's last text can still describe the approval step after the image arrives.
          data.reply = action === 'edit' ? 'Image edited' : 'Image generated';
        } catch {
          data.reply = 'fal generated the image, but GoCreate could not save it.';
        }
      }
    }
    if (!nextInput && answer?.decision === 'reject') {
      data.reply = 'Generation declined.';
    } else if (!routingError && !data.imageUrl && !artifact && snapshot.status !== 'completed' && !snapshot.pending_inputs.length) {
      data.reply = 'fal stopped before completing the request.';
    }
    if (!data.imageUrl) data.reply ||= 'fal did not return a message or an image.';
    const saved = saveTurn(database, data);
    return data.imageUrl
      ? { type: 'image', ...saved, imageUrl: data.imageUrl, modelId: data.modelId, label: data.modelId }
      : { type: 'reply', ...saved, pending: nextInput };
  } catch (error) {
    await Promise.allSettled(paths.map(path => unlink(path)));
    throw error;
  }
}

async function sendFalTurn(request, response, turn) {
  const streaming = request.headers.accept?.includes('application/x-ndjson');
  let heartbeat;
  function emit(event) {
    if (streaming && !response.destroyed && !response.writableEnded) response.write(JSON.stringify(event) + '\n');
  }
  if (streaming) {
    response.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    response.flushHeaders();
    heartbeat = setInterval(() => emit({ type: 'heartbeat' }), 15000);
  }
  try {
    const report = text => emit({ type: 'progress', text });
    const outcome = await runFalImageTurn(turn, report);
    if (outcome.snapshot.artifacts.length) emit({ type: 'progress', text: 'Saving your image…' });
    const result = await saveFalResult(outcome, turn);
    if (streaming) emit({ type: 'result', result });
    else sendJson(response, 200, result);
  } catch (error) {
    const message = falError(error);
    if (streaming) emit({ type: 'error', error: message });
    else sendJson(response, error.status === 429 ? 429 : 502, { error: message });
  } finally {
    clearInterval(heartbeat);
    if (streaming && !response.destroyed) response.end();
  }
}

async function handleGeneration(request, response, profileId) {
  const contentType = request.headers['content-type'] ?? '';
  const multipart = /^multipart\/form-data\s*;/i.test(contentType);
  if (!multipart && !/^application\/json(?:\s*;|$)/i.test(contentType)) {
    request.resume();
    return sendJson(response, 415, { error: 'Send JSON or an image attachment with your prompt.' });
  }

  const maxBody = multipart ? 18 * 1024 * 1024 : 16 * 1024;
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
  if (!['auto', 'new', 'edit', 'answer'].includes(action)) {
    return sendJson(response, 400, { error: 'Choose New image or select an image to edit.' });
  }
  if (conversationId !== null && (!Number.isSafeInteger(conversationId) || conversationId <= 0)) {
    return sendJson(response, 400, { error: 'Invalid conversation ID.' });
  }
  const chat = conversationId === null ? null : database.prepare(
    'SELECT fal_conversation_id, fal_pending_input FROM chats WHERE id = ? AND user_id = ?',
  ).get(conversationId, profileId);
  if (conversationId !== null && !chat) {
    return sendJson(response, 404, { error: 'Conversation not found.' });
  }
  const pending = chat?.fal_pending_input ? JSON.parse(chat.fal_pending_input) : null;
  const answer = action === 'answer' && getFalAnswer(pending, input.imageAction);
  if (action === 'answer' && !answer) {
    return sendJson(response, 400, { error: 'Answer the current fal question using its controls.' });
  }
  if (pending && action !== 'answer') {
    return sendJson(response, 409, { error: 'Answer the pending fal question before sending a new prompt.' });
  }
  if (action === 'auto' && conversationId !== null && database.prepare(
    'SELECT 1 FROM images WHERE chat_id = ? LIMIT 1',
  ).get(conversationId)) {
    return sendJson(response, 400, { error: 'Choose New image or select an image to edit before sending.' });
  }

  if (!process.env.FAL_KEY?.trim()) {
    return sendJson(response, 503, { error: 'Set FAL_KEY in the GoCreate server environment.' });
  }

  let parentNumber = pending?.parentNumber ?? null;
  let source;
  let upload;
  let markedImage;
  if (multipart) {
    const original = form.get('original');
    const marked = form.get('marked');
    const selected = form.has('imageId');
    if (selected ? original !== null || marked === null : original === null) {
      return sendJson(response, 400, { error: 'Choose an original image for the edit.' });
    }
    if (original !== null) {
      const image = await readAttachedImage(original);
      if (!image) return sendJson(response, 400, { error: 'Attach a valid PNG, JPEG, or WebP image up to 8 MB.' });
      upload = { bytes: image.bytes, filename: `${randomUUID()}.${image.extension}` };
      source = { file: new File([image.bytes], upload.filename, { type: imageTypes[image.extension] }) };
    }
    if (marked !== null) {
      const image = await readAttachedImage(marked);
      if (!image) return sendJson(response, 400, { error: 'The marked image must be a valid image up to 8 MB.' });
      markedImage = new File([image.bytes], `marked-area.${image.extension}`, { type: imageTypes[image.extension] });
    }
  }
  if (action === 'edit' && !upload) {
    parentNumber = input.imageAction.imageId;
    if (conversationId === null || !Number.isSafeInteger(parentNumber) || parentNumber <= 0) {
      return sendJson(response, 400, { error: 'Select an image in this conversation to edit.' });
    }
    const image = database.prepare(
      'SELECT file_path, fal_artifact_id FROM images WHERE chat_id = ? AND number = ?',
    ).get(conversationId, parentNumber);
    const file = image && generatedImagePath.exec(image.file_path);
    if (!file) return sendJson(response, 404, { error: 'The selected image was not found in this conversation.' });
    source = image.fal_artifact_id
      ? { artifactId: image.fal_artifact_id }
      : { file: new File([await readFile(new URL(file[1], imageDirectory))], file[1], { type: imageTypes[file[2]] }) };
  }

  if (chat && activeTurns.has(conversationId)) {
    return sendJson(response, 409, { error: 'A request is already running in this chat.' });
  }
  if (chat) {
    const current = database.prepare('SELECT fal_conversation_id, fal_pending_input FROM chats WHERE id = ?')
      .get(conversationId);
    if (!current || current.fal_pending_input !== chat.fal_pending_input || current.fal_conversation_id !== chat.fal_conversation_id) {
      return sendJson(response, 409, { error: 'This chat changed in another tab. Reload GoCreate and try again.' });
    }
    activeTurns.add(conversationId);
  }
  try {
    await sendFalTurn(request, response, {
      profileId, conversationId, prompt, action: pending?.action ?? action, source, parentNumber,
      falConversationId: chat?.fal_conversation_id, pending, answer, upload, markedImage,
    });
  } finally {
    if (chat) activeTurns.delete(conversationId);
  }
}

async function handleDeleteConversation(response, profileId, conversationId) {
  if (!Number.isSafeInteger(conversationId)) {
    return sendJson(response, 400, { error: 'Invalid conversation ID.' });
  }
  const chat = database.prepare('SELECT 1 FROM chats WHERE id = ? AND user_id = ?').get(conversationId, profileId);
  if (!chat) return sendJson(response, 404, { error: 'Conversation not found.' });
  if (activeTurns.has(conversationId)) {
    return sendJson(response, 409, { error: 'Wait for the current request to finish before deleting this chat.' });
  }
  const paths = deleteConversation(database, profileId, conversationId);
  if (!paths) return sendJson(response, 404, { error: 'Conversation not found.' });
  for (const path of paths) {
    const file = generatedImagePath.exec(path);
    if (!file) continue;
    try {
      await unlink(new URL(file[1], imageDirectory));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Could not remove a local file after deleting a chat.', error.code);
    }
  }
  response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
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
    const conversation = /^\/api\/conversations\/([1-9]\d*)$/.exec(pathname);
    if (request.method === 'DELETE' && conversation) {
      if (!profile || !sameOrigin(request)) {
        return sendJson(response, profile ? 403 : 401, { error: 'Sign in to delete your chat from GoCreate.' });
      }
      return await handleDeleteConversation(response, profile.id, Number(conversation[1]));
    }
    if (request.method === 'POST' && pathname === '/api/generate') {
      if (!profile || !sameOrigin(request)) {
        request.resume();
        return sendJson(response, profile ? 403 : 401, { error: 'Sign in to send a prompt.' });
      }
      await handleGeneration(request, response, profile.id);
      return;
    }
    if (request.method === 'POST' && pathname === '/api/refine-prompt') {
      if (!profile || !sameOrigin(request)) {
        request.resume();
        return sendJson(response, profile ? 403 : 401, { error: 'Sign in to improve a prompt.' });
      }
      return await handlePromptRefinement(request, response, profile.id, sendJson);
    }
    const generated = request.method === 'GET' && generatedImagePath.exec(pathname);
    if (generated) {
      const image = profile && database.prepare(`
        SELECT 1 FROM images JOIN chats ON chats.id = images.chat_id
        WHERE images.file_path = ? AND chats.user_id = ? LIMIT 1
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
    if (!response.headersSent) sendJson(response, 500, { error: 'GoCreate could not complete the request.' });
    else response.end();
  }
});

const port = Number(process.env.PORT ?? 8000);
const host = process.env.HOST ?? (process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1');
server.listen(port, host, () => {
  console.log(`GoCreate is running at http://${host}:${server.address().port}`);
});
