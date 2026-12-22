import { approvalModel, cancelFalResponse, prepareFalReference, streamFalTurn } from './client.js';
import { fallbackModelForAction, modelsForAction } from './models.js';

export async function runFalImageTurn(turn, onProgress) {
  const allowed = modelsForAction(turn.action);
  let approvedModel = turn.answer?.decision === 'approve' ? turn.pending.model : turn.pending?.approvedModel;
  let routing = turn.pending?.routing;
  if (!turn.pending) {
    routing = { prompt: turn.prompt, reference: await prepareFalReference(turn.source, onProgress) };
    if (turn.markedImage) {
      routing.markedReference = await prepareFalReference({ file: turn.markedImage }, onProgress);
    }
  } else if (routing && turn.answer?.kind === 'answers') {
    routing = { ...routing, prompt: `${routing.prompt}\n\nUser clarification: ${turn.prompt.trim()}` };
  }

  let snapshot = await streamFalTurn({ ...turn, reference: routing?.reference, markedReference: routing?.markedReference }, onProgress);
  while (!approvedModel && turn.answer?.decision !== 'reject' && snapshot.fal.phase === 'waiting_for_input' &&
      !snapshot.fal.pending_submission && snapshot.pending_inputs.length === 1 &&
      !snapshot.artifacts.some(artifact => artifact.media_type === 'image')) {
    const [input] = snapshot.pending_inputs;
    if (input.kind !== 'approval') break;

    const model = approvalModel(snapshot, input);
    const requiredModel = routing?.requiredModel;
    const matches = allowed.includes(model) && (!requiredModel || model === requiredModel);
    if (matches && input.accepted_answers.includes('approve')) {
      onProgress(`Continuing with ${model}…`);
      snapshot = await streamFalTurn({
        pending: { responseId: snapshot.id, input },
        answer: { kind: 'approval', decision: 'approve' },
      }, onProgress);
      approvedModel = model;
      break;
    }

    if (!routing || (!requiredModel && (!model || matches))) break;

    // Wait for Fal to close the old response before creating a replacement in the same chat.
    let cancelled;
    try {
      cancelled = await cancelFalResponse(snapshot.id);
    } catch {
      // Keep the existing pending request available when Fal did not confirm cancellation.
    }
    if (cancelled?.status !== 'cancelled') {
      return { snapshot, routing, approvedModel, routingError: 'GoCreate could not confirm that Fal stopped the pending attempt. Close it before trying again.' };
    }
    snapshot = cancelled;
    if (requiredModel) {
      return { snapshot, routing, approvedModel, routingError: `Fal did not offer ${requiredModel} on the retry. GoCreate stopped the image request.` };
    }

    routing = { ...routing, requiredModel: fallbackModelForAction(turn.action) };
    onProgress(`Trying the approved model ${routing.requiredModel}…`);
    snapshot = await streamFalTurn({ ...routing, action: turn.action, falConversationId: snapshot.fal.conversation_id }, onProgress);
  }

  return { snapshot, routing, approvedModel };
}
