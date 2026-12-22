export const generationModels = [
  'fal-ai/flux/schnell',
  'fal-ai/flux/dev',
  'google/nano-banana-2.1',
  'openai/gpt-image-2',
];

export const editModels = [
  'google/nano-banana-2.1/edit',
  'openai/gpt-image-2/edit',
];

export function modelsForAction(action) {
  return action === 'edit' ? editModels : generationModels;
}

export function fallbackModelForAction(action) {
  return action === 'edit' ? 'google/nano-banana-2.1/edit' : 'google/nano-banana-2.1';
}
