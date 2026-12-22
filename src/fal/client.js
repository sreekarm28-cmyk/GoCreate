import { createFalClient, isAgentStopped } from '@fal-ai/client';
import { modelsForAction } from './models.js';

function getFalKey() {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw new Error('Set FAL_KEY on the GoCreate server.');
  return key;
}

let client;

function getClient() {
  client ??= createFalClient({ credentials: getFalKey });
  return client;
}

export function getFalAgent() {
  return getClient().agent;
}
const options = { timeoutMs: 5 * 60 * 1000 };
const cancelOptions = { timeoutMs: 12_000 };
const streamIdleTimeoutMs = 25_000;
const recoveryPollIntervalMs = 4000;

export async function prepareFalReference(source, onProgress) {
  if (source?.artifactId) return { type: 'fal.input_artifact', artifact_id: source.artifactId };
  if (source?.file) {
    onProgress('Uploading the reference image…');
    const image_url = await getClient().storage.upload(source.file);
    return { type: 'input_image', image_url };
  }
}

export async function cancelFalResponse(responseId) {
  const agent = getFalAgent();
  const snapshot = await agent.responses.cancel(responseId, cancelOptions);
  return snapshot.fal.phase === 'cancelling' ? agent.responses.wait(responseId, cancelOptions) : snapshot;
}

export async function streamFalTurn({ prompt, falConversationId, reference, markedReference, action, requiredModel, pending, answer }, onProgress) {
  const agent = getFalAgent();
  if (pending) {
    const accepted = await agent.responses.answer(pending.responseId, {
      input_request_id: pending.input.id,
      answer,
    }, options);
    if (isAgentStopped(accepted)) return accepted;
    return watchFalResponse(
      streamOptions => agent.responses.stream(accepted.id, streamOptions),
      onProgress, accepted.id, answer?.decision === 'approve',
    );
  }

  const imageTask = markedReference
    ? 'The first attached image is the clean original. The second is a copy with red brush marks identifying the region to edit. Apply the requested change only in the marked area of the original. Preserve its framing and the rest of the image. Remove the red marks from the finished image.'
    : action === 'edit'
    ? 'Use the attached reference image for this edit or variation.'
    : 'If this request calls for an image, create a new image from the description.';
  const modelInstruction = requiredModel
    ? `For this image request, use only the exact Fal endpoint ${requiredModel}.`
    : `For this image request, choose only from these Fal endpoints: ${modelsForAction(action).join(', ')}.`;
  const stopInstruction = 'If the listed endpoint or endpoints cannot complete the image request, explain why and stop. Do not substitute other models.';
  const text = [imageTask, modelInstruction, stopInstruction, '', prompt.trim()].join('\n');
  const content = [{ type: 'input_text', text }];
  if (reference) content.push(reference);
  if (markedReference) content.push(markedReference);
  return watchFalResponse(
    streamOptions => agent.stream({
      input: [{ role: 'user', content }],
      ...(falConversationId ? { conversation: falConversationId } : {}),
      fal: {
        generation_settings_overrides: {
          reviewBeforeGenerating: true,
          ...(requiredModel && action !== 'edit' ? { preferredModels: { 'text-to-image': requiredModel } } : {}),
        },
      },
    }, streamOptions),
    onProgress,
  );
}

async function watchFalResponse(stream, onProgress, responseId, approved = false) {
  const observer = new AbortController();
  const deadline = Date.now() + options.timeoutMs;
  let idleTimer;
  let lastText;
  function resetIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => observer.abort(), streamIdleTimeoutMs);
  }

  try {
    if (responseId) resetIdleTimer();
    for await (const snapshot of stream({ ...options, signal: observer.signal })) {
      responseId = snapshot.id;
      if (isAgentStopped(snapshot)) {
        if (snapshot.pending_inputs.some(item => item.kind === 'approval')) onProgress('Checking the proposed image model…');
        return snapshot;
      }
      resetIdleTimer();
      const generating = snapshot.output.some(item =>
        item.type === 'fal.operation' && item.kind === 'generation' && item.status === 'in_progress',
      );
      const text = generating || approved ? 'Generating image…' : snapshot.output_text.trim() ||
        (snapshot.fal.phase === 'queued' ? 'Waiting for fal…' : 'Working on your request…');
      if (text !== lastText) {
        onProgress(text);
        lastText = text;
      }
    }
  } catch (error) {
    responseId ??= error.responseId;
    if (!responseId) throw error;
  } finally {
    clearTimeout(idleTimer);
  }

  if (!responseId) throw new Error('The Fal stream ended before Fal accepted the request.');
  onProgress('Checking the existing Fal request…');
  try {
    // This is a read-only wait on the same response. Aborting observation never cancels it.
    return await getFalAgent().responses.wait(responseId, {
      timeoutMs: Math.max(8000, deadline - Date.now()),
      pollIntervalMs: recoveryPollIntervalMs,
    });
  } catch (error) {
    throw Object.assign(new Error('Could not recover the existing Fal response.', { cause: error }), {
      code: 'FAL_RESULT_UNAVAILABLE',
    });
  }
}

function endpointOf(item) {
  const endpoint = item?.endpoint_id ?? item?.endpointId ?? item?.model_id ?? item?.modelId ?? item?.model ?? item?.name;
  return typeof endpoint === 'string' && endpoint.includes('/') ? endpoint : undefined;
}

export function approvalModel(snapshot, request) {
  if (request?.kind !== 'approval' || !request.target) return;
  const target = request.target;
  const items = snapshot.output.flatMap(item => item.type === 'message' ? item.content : [item]);
  const item = items.find(item => item.id === target.item_id &&
    (item.revision == null || item.revision === target.revision));
  let endpoint;
  if (item?.type === 'fal.operation' && item.kind === 'generation' &&
      ['queued', 'in_progress'].includes(item.status)) {
    endpoint = endpointOf(item);
  } else if (item?.type === 'fal.block' && item.kind === 'plan') {
    const steps = item.data?.steps;
    if (Array.isArray(steps) && steps.length === 1 && steps[0].model_pinned === true) endpoint = endpointOf(steps[0]);
  }
  return endpoint;
}

export function artifactModel(snapshot, artifact) {
  const operation = snapshot.output.find(item => item.id === artifact.produced_by);
  return endpointOf(artifact.metadata) ?? endpointOf(artifact.data) ?? endpointOf(operation);
}
