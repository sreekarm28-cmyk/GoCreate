function setupPromptRefinement(prompt, isEditing, onApply) {
  const button = document.getElementById('refine-prompt');
  const dialog = document.getElementById('prompt-review');
  const status = document.getElementById('prompt-review-status');
  const suggestion = document.getElementById('prompt-suggestion');
  const use = document.getElementById('use-prompt');
  let currentRequest;

  button.onclick = async () => {
    const original = prompt.value;
    suggestion.hidden = true;
    suggestion.textContent = '';
    use.hidden = true;
    use.onclick = null;
    status.textContent = original.trim() ? 'Checking your draft…' : 'Write a prompt first.';
    dialog.showModal();
    if (!original.trim()) return;

    const request = new AbortController();
    currentRequest = request;
    try {
      const response = await fetch('/api/refine-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: original, editing: isEditing() }),
        signal: request.signal,
      });
      if (response.status === 401) location.replace('/login');
      const result = await response.json();
      if (currentRequest !== request || !dialog.open) return;
      if (!response.ok) throw new Error(result.error);
      if (result.kind === 'rewrite') {
        status.textContent = 'Suggested prompt';
        suggestion.textContent = result.text;
        suggestion.hidden = false;
        use.hidden = false;
        use.onclick = () => {
          if (prompt.value !== original) {
            status.textContent = 'Your draft changed. Open a new suggestion to review the latest version.';
            use.hidden = true;
            return;
          }
          prompt.value = result.text;
          dialog.close();
          onApply();
        };
      } else {
        status.textContent = result.kind === 'question' ? result.text : 'You can send this draft as written.';
      }
    } catch (error) {
      if (currentRequest === request && dialog.open && !request.signal.aborted) {
        status.textContent = error instanceof SyntaxError ? 'Could not read the suggestion.' : error.message || 'Could not get a suggestion.';
      }
    } finally {
      if (currentRequest === request) currentRequest = null;
    }
  };

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    currentRequest?.abort();
    currentRequest = null;
    prompt.focus();
  });
}
