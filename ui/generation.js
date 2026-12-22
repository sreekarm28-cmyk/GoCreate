async function readChatStream(response, onProgress) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let result;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const event = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (event.type === 'progress') onProgress?.(event.text);
        if (event.type === 'result') result = event.result;
        if (event.type === 'error') throw new Error(event.error);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!result) throw new Error('The connection ended before GoCreate received a result. Check your chat history before retrying.');
  return result;
}

async function requestChat(prompt, conversationId, { source, attachment, marked, forceNew, answer, onProgress } = {}) {
  const headers = { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' };
  const imageAction = answer
    ? { type: 'answer', ...answer }
    : source ? { type: 'edit', imageId: source.number }
      : { type: forceNew ? 'new' : 'auto' };
  let body = JSON.stringify({ prompt, conversationId, imageAction });
  if (attachment || marked) {
    delete headers['Content-Type'];
    body = new FormData();
    body.set('prompt', prompt);
    if (attachment) body.set('original', attachment);
    if (marked) {
      body.set('marked', marked);
      if (source) body.set('imageId', String(source.number));
    }
    if (conversationId !== null) body.set('conversationId', String(conversationId));
  }
  let response;
  try {
    response = await fetch('/api/generate', { method: 'POST', headers, body });
  } catch {
    throw new Error('Could not reach GoCreate. Check that the local server is running.');
  }
  if (response.status === 401) location.replace('/login');
  if (!response.ok) {
    const result = await response.json();
    throw new Error(result.error || 'The request could not be completed.');
  }
  const result = response.headers.get('Content-Type')?.includes('application/x-ndjson')
    ? await readChatStream(response, onProgress)
    : await response.json();
  if (result?.type === 'reply' && Number.isSafeInteger(result.conversationId) && typeof result.reply === 'string') {
    return result;
  }
  if (!Number.isSafeInteger(result?.conversationId) || !Number.isSafeInteger(result?.number) ||
      typeof result?.imageUrl !== 'string' || !result.imageUrl.startsWith('/generated/')) {
    throw new Error('GoCreate received an incomplete image response.');
  }
  return result;
}

function renderFalInput(input, submit) {
  const form = document.createElement('form');
  form.className = 'fal-input';
  const button = (label, value) => {
    const element = document.createElement('button');
    element.type = 'submit';
    element.textContent = label;
    element.value = value;
    form.append(element);
  };
  if (input.kind === 'approval') {
    const prompt = document.createElement('p');
    prompt.textContent = input.prompt;
    form.append(prompt);
    for (const decision of input.accepted_answers) button(decision === 'approve' ? 'Approve' : 'Decline', decision);
  } else {
    for (const question of input.questions) {
      const group = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = question.text;
      group.append(legend);
      for (const option of question.options) {
        const label = document.createElement('label');
        const field = document.createElement('input');
        field.type = question.multiple ? 'checkbox' : 'radio';
        field.name = question.id;
        field.value = option.id;
        label.append(field, option.label);
        group.append(label);
      }
      if (question.allow_text) {
        const field = document.createElement('input');
        field.type = 'text';
        field.placeholder = 'Type your answer';
        field.setAttribute('aria-label', question.text);
        field.name = `text-${question.id}`;
        field.maxLength = 2000;
        group.append(field);
      }
      form.append(group);
    }
    button('Send answer', '');
  }
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  form.append(status);
  form.onsubmit = event => {
    event.preventDefault();
    if (input.kind === 'approval') {
      const decision = event.submitter?.value;
      if (decision) submit(decision === 'approve' ? 'Approved generation' : 'Declined generation', { inputId: input.id, decision });
      return;
    }
    const data = new FormData(form);
    const answers = input.questions.map(question => ({
      question_id: question.id,
      selected_option_ids: data.getAll(question.id),
      text: String(data.get(`text-${question.id}`) ?? '').trim(),
    }));
    if (answers.some(answer => !answer.selected_option_ids.length && !answer.text)) {
      status.textContent = 'Answer each question before continuing.';
      return;
    }
    const summary = input.questions.map((question, index) => [
      ...question.options.filter(option => answers[index].selected_option_ids.includes(option.id)).map(option => option.label),
      answers[index].text,
    ].filter(Boolean).join(', ')).join('\n');
    submit(summary.slice(0, 2000), { inputId: input.id, answers });
  };
  return form;
}
