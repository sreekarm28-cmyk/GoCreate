const byId = id => document.getElementById(id);
const chats = [];
const composer = byId('composer');
const promptInput = byId('prompt');
const pickerToggle = byId('image-picker-toggle');
const markAreaButton = byId('mark-area-button');
const imageChoices = byId('image-choices');
const imageStrip = byId('image-strip');
const thumbnailPreview = byId('thumbnail-preview');
const imageViewer = byId('image-viewer');
const viewerStage = byId('viewer-stage');
const viewerImage = byId('viewer-image');
const deleteChatDialog = byId('delete-chat-dialog');
const confirmDeleteChat = byId('confirm-delete-chat');
const cancelDeleteChat = byId('cancel-delete-chat');
const deleteChatStatus = byId('delete-chat-status');
let activeChat = null;
let chatToDelete = null;
let imageTarget = null;
let awaitingImageChoice = false;
let awaitingMarkupChoice = false;
let markAfterAttachment = false;
let attachment = null;
let attachmentUrl = null;
let markedImage = null;
let markedImageUrl = null;
let imageZoom = 1;
const openImageMarkup = setupImageMarkup();

function renderImageZoom() {
  const { naturalWidth, naturalHeight } = viewerImage;
  const { clientWidth, clientHeight } = viewerStage;
  if (naturalWidth && naturalHeight && clientWidth && clientHeight) {
    const fit = Math.min(clientWidth / naturalWidth, clientHeight / naturalHeight, 1);
    viewerImage.style.width = `${Math.floor(naturalWidth * fit * imageZoom)}px`;
  }
  byId('viewer-level').value = `${Math.round(imageZoom * 100)}%`;
  byId('viewer-out').disabled = imageZoom === 1;
  byId('viewer-in').disabled = imageZoom === 4;
}

function setImageZoom(zoom) {
  imageZoom = Math.min(4, Math.max(1, zoom));
  renderImageZoom();
  if (imageZoom === 1) viewerStage.scrollTo(0, 0);
}

function openImageViewer(item) {
  byId('viewer-title').textContent = `Image ${item.number}`;
  viewerImage.alt = `Image ${item.number}`;
  viewerImage.src = item.url;
  imageViewer.showModal();
  setImageZoom(1);
}

viewerImage.addEventListener('load', renderImageZoom);
byId('viewer-out').onclick = () => setImageZoom(imageZoom - .25);
byId('viewer-fit').onclick = () => setImageZoom(1);
byId('viewer-in').onclick = () => setImageZoom(imageZoom + .25);
window.addEventListener('resize', () => {
  if (imageViewer.open) renderImageZoom();
});

function resizePrompt() {
  promptInput.style.height = 'auto';
  promptInput.style.height = `${promptInput.scrollHeight}px`;
}

promptInput.addEventListener('input', resizePrompt);
setupPromptRefinement(promptInput, () => Boolean(attachment || Number.isSafeInteger(imageTarget)), resizePrompt);
promptInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  composer.requestSubmit();
});
window.addEventListener('resize', resizePrompt);

function setAttachment(file) {
  setMarkedImage(null);
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachment = file;
  attachmentUrl = file ? URL.createObjectURL(file) : null;
  if (!file) byId('reference').value = '';
}

function setMarkedImage(file) {
  if (markedImageUrl) URL.revokeObjectURL(markedImageUrl);
  markedImage = file;
  markedImageUrl = file ? URL.createObjectURL(file) : null;
}

function markSavedImage(item) {
  if (activeChat?.pending || activeChat?.messages.some(message => message.pending)) return;
  const chat = activeChat;
  closePicker();
  openImageMarkup(item.url, `Image ${item.number}`, file => {
    if (activeChat !== chat) return;
    setAttachment(null);
    imageTarget = item.number;
    setMarkedImage(file);
    closePicker();
    renderComposer();
    promptInput.focus();
  });
}

function closePicker() {
  imageChoices.hidden = true;
  pickerToggle.setAttribute('aria-expanded', 'false');
  markAreaButton.setAttribute('aria-expanded', 'false');
  awaitingImageChoice = false;
  awaitingMarkupChoice = false;
  if (imageChoices.parentElement !== byId('image-picker')) byId('image-picker').append(imageChoices);
}

function selectTarget(target) {
  if (awaitingMarkupChoice && Number.isSafeInteger(target)) {
    const item = activeChat?.images.find(image => image.number === target);
    closePicker();
    if (item) markSavedImage(item);
    return;
  }
  const sendAfterSelection = awaitingImageChoice && target !== null;
  setAttachment(null);
  byId('attachment-name').textContent = '';
  imageTarget = target;
  closePicker();
  renderComposer();
  promptInput.focus();
  if (sendAfterSelection) composer.requestSubmit();
}

function imageButton(item, showLargerPreview = false) {
  const button = document.createElement('button');
  button.type = 'button';
  const target = item?.number ?? 'new';
  const label = item ? `Image ${item.number}` : 'New image';
  const currentTarget = attachment ? null : imageTarget;
  button.setAttribute('aria-pressed', String(currentTarget === target));
  if (item) {
    const thumbnail = document.createElement('img');
    thumbnail.src = item.url;
    thumbnail.alt = '';
    button.append(thumbnail);
    if (showLargerPreview) {
      const showPreview = () => {
        const left = button.getBoundingClientRect().left - imageStrip.getBoundingClientRect().left;
        thumbnailPreview.style.setProperty('--thumbnail-left', `${left}px`);
        thumbnailPreview.querySelector('img').src = item.url;
        thumbnailPreview.hidden = false;
      };
      button.onmouseenter = showPreview;
      button.onfocus = showPreview;
      button.onmouseleave = hideThumbnailPreview;
      button.onblur = hideThumbnailPreview;
    }
  }
  const text = document.createElement('span');
  text.textContent = label;
  button.append(text);
  button.onclick = () => selectTarget(target);
  return button;
}

function hideThumbnailPreview() {
  thumbnailPreview.hidden = true;
}

function recentImages() {
  return [...(activeChat?.images ?? [])].reverse();
}

function openPicker(marking = false) {
  awaitingMarkupChoice = marking;
  if (marking) awaitingImageChoice = false;
  const anchor = byId(marking ? 'mark-area-tool' : 'image-picker');
  anchor.append(imageChoices);
  let first;
  if (marking) {
    first = document.createElement('button');
    first.type = 'button';
    first.textContent = 'Upload image to mark';
    first.onclick = () => {
      closePicker();
      markAfterAttachment = true;
      byId('reference').click();
    };
    imageChoices.setAttribute('aria-label', 'Choose an image to mark');
  } else {
    first = imageButton();
    imageChoices.setAttribute('aria-label', 'Choose an image or start a new one');
  }
  imageChoices.replaceChildren(first, ...recentImages().map(item => imageButton(item)));
  imageChoices.hidden = false;
  pickerToggle.setAttribute('aria-expanded', String(!marking));
  markAreaButton.setAttribute('aria-expanded', String(marking));
  const firstChoice = imageChoices.querySelector('[aria-pressed="true"]') ?? imageChoices.querySelector('button');
  firstChoice.focus();
}

function renderComposer() {
  const selected = activeChat?.images.find(item => item.number === imageTarget);
  const editLabel = attachment ? `Editing ${attachment.name}` : selected ? `Editing Image ${selected.number}` : '';
  const label = editLabel ? `Choose image target, ${editLabel}` : 'Choose image target';
  pickerToggle.setAttribute('aria-label', label);
  pickerToggle.title = label;
  promptInput.placeholder = markedImage ? 'What should change in the marked area?' : editLabel ? 'What should change in this image?' : 'Describe your idea…';
  resizePrompt();
  byId('edit-target').hidden = !editLabel;
  if (editLabel) {
    byId('edit-target-thumbnail').src = markedImageUrl ?? attachmentUrl ?? selected.url;
    byId('edit-target-label').textContent = markedImage ? `${editLabel} · marked area` : editLabel;
  }
  byId('clear-marked-area').hidden = !markedImage;
  markAreaButton.disabled = Boolean(activeChat?.pending || activeChat?.messages.some(message => message.pending));
  hideThumbnailPreview();
  imageStrip.replaceChildren(imageButton(), ...recentImages().map(item => imageButton(item, true)));
  byId('compare-images').disabled = (activeChat?.images.length ?? 0) < 2;
}

function showPage() {
  const profileOpen = location.hash === '#profile';
  const galleryOpen = location.hash === '#gallery';
  byId('chat').hidden = profileOpen || galleryOpen;
  byId('profile').hidden = !profileOpen;
  byId('gallery').hidden = !galleryOpen;
  if (profileOpen || galleryOpen) closePicker();
  if (galleryOpen) renderGallery(chats, openChat);
  byId('profile-link').setAttribute('aria-current', profileOpen ? 'page' : 'false');
  byId('gallery-link').setAttribute('aria-current', galleryOpen ? 'page' : 'false');
  document.title = profileOpen ? 'Profile · GoCreate' : galleryOpen ? 'My Gallery · GoCreate' : 'GoCreate';
}

function renderChat() {
  const messages = activeChat?.messages ?? [];
  byId('welcome').hidden = messages.length > 0;
  byId('messages').replaceChildren();
  for (const message of messages) {
    const assistant = message.role === 'assistant';
    const bubble = document.createElement(assistant ? 'article' : 'p');
    if (assistant) bubble.className = 'assistant-message';
    if (message.image) {
      const item = message.image;
      const image = document.createElement('img');
      image.src = item.url;
      image.alt = `Image ${item.number} preview`;
      image.title = 'Double-click to zoom';
      image.ondblclick = () => openImageViewer(item);
      const zoom = document.createElement('button');
      zoom.type = 'button';
      zoom.className = 'image-zoom-button';
      zoom.textContent = 'Zoom';
      zoom.setAttribute('aria-label', `Zoom Image ${item.number}`);
      zoom.onclick = () => openImageViewer(item);
      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'image-zoom-button image-mark-button';
      mark.textContent = 'Mark area';
      mark.setAttribute('aria-label', `Mark an area on Image ${item.number}`);
      mark.disabled = Boolean(activeChat?.pending || messages.some(message => message.pending));
      mark.onclick = () => markSavedImage(item);
      bubble.append(mark, zoom, image);
    }
    if (assistant) {
      const details = document.createElement('div');
      details.className = 'message-details';
      const label = message.image
        ? `Image ${message.image.number} · ${message.image.mode}`
        : message.label;
      if (label) {
        const caption = document.createElement('strong');
        caption.textContent = label;
        details.append(caption);
      }
      const feedback = document.createElement('span');
      feedback.textContent = message.image ? [message.text, message.image.feedback].filter(Boolean).join(' · ') : message.text;
      details.append(feedback);
      if (message.pending && !activeChat.pending) {
        details.append(renderFalInput(message.pending, (text, answer) => sendTurn(activeChat, text, { answer, pendingMessage: message })));
      }
      bubble.append(details);
    } else {
      bubble.textContent = [message.text, message.file].filter(Boolean).join('\n');
    }
    byId('messages').append(bubble);
  }
  composer.querySelector('.send').disabled = Boolean(activeChat?.pending || messages.some(message => message.pending));
  renderComposer();
  renderHistory();
  byId('thread').scrollTop = byId('thread').scrollHeight;
}

function renderHistory() {
  const entries = [];
  for (const chat of chats) {
    const entry = document.createElement('div');
    entry.className = 'history-entry';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'history-open';
    const latestImage = chat.images.at(-1);
    if (latestImage) {
      const thumbnail = document.createElement('img');
      thumbnail.className = 'history-thumb';
      thumbnail.src = latestImage.url;
      thumbnail.alt = '';
      button.append(thumbnail);
      button.classList.add('has-thumbnail');
    }
    const title = document.createElement('span');
    title.textContent = chat.title;
    button.append(title);
    button.setAttribute('aria-current', chat === activeChat ? 'page' : 'false');
    button.onclick = () => openChat(chat);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'history-delete';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete chat ${chat.title}`);
    remove.setAttribute('aria-haspopup', 'dialog');
    remove.disabled = !chat.id || Boolean(chat.pending);
    remove.onclick = () => {
      chatToDelete = chat;
      byId('delete-chat-name').textContent = chat.title;
      deleteChatStatus.hidden = true;
      deleteChatDialog.showModal();
    };
    entry.append(button, remove);
    entries.push(entry);
  }
  byId('history').replaceChildren(...entries);
}

cancelDeleteChat.onclick = () => deleteChatDialog.close();
deleteChatDialog.oncancel = event => {
  if (confirmDeleteChat.disabled) event.preventDefault();
};
byId('delete-chat-form').onsubmit = async event => {
  event.preventDefault();
  const chat = chatToDelete;
  if (!chat || confirmDeleteChat.disabled) return;
  confirmDeleteChat.disabled = cancelDeleteChat.disabled = true;
  deleteChatStatus.hidden = true;
  try {
    const response = await fetch(`/api/conversations/${chat.id}`, { method: 'DELETE' });
    if (response.status === 401) {
      location.replace('/login');
      return;
    }
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      if (response.status !== 404 || result?.error !== 'Conversation not found.') {
        throw new Error(result?.error || 'Could not delete the chat. Try again.');
      }
    }

    const index = chats.indexOf(chat);
    if (index !== -1) chats.splice(index, 1);
    deleteChatDialog.close();
    if (activeChat === chat) {
      activeChat = null;
      imageTarget = null;
      closePicker();
      resetComposer();
      renderChat();
    } else {
      renderHistory();
    }
    if (location.hash === '#gallery') renderGallery(chats, openChat);
    byId('new-chat').focus();
  } catch (error) {
    deleteChatStatus.textContent = error.message || 'Could not delete the chat. Try again.';
    deleteChatStatus.hidden = false;
  } finally {
    confirmDeleteChat.disabled = cancelDeleteChat.disabled = false;
  }
};

function openChat(chat) {
  activeChat = chat;
  imageTarget = null;
  closePicker();
  location.hash = 'chat';
  showPage();
  resetComposer();
  renderChat();
  promptInput.focus();
}

function resetComposer() {
  setAttachment(null);
  composer.reset();
  byId('attachment-name').textContent = '';
}

byId('new-chat').onclick = () => openChat(null);
byId('compare-images').onclick = () => openImageComparison(recentImages());
byId('close-sidebar').onclick = () => setSidebarOpen(false);
byId('reopen-sidebar').onclick = () => setSidebarOpen(true);
byId('logout').onclick = async () => {
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) throw new Error();
    location.replace('/login');
  } catch {
    byId('account-status').textContent = 'Could not sign out. Try again.';
  }
};

function setSidebarOpen(open) {
  byId('sidebar').hidden = !open;
  byId('reopen-sidebar').hidden = open;
  resizePrompt();
  byId(open ? 'close-sidebar' : 'reopen-sidebar').focus();
}

byId('clear-edit-target').onclick = () => selectTarget(null);
byId('clear-marked-area').onclick = () => { setMarkedImage(null); renderComposer(); };
function openMarkArea() {
  if (activeChat?.pending || activeChat?.messages.some(message => message.pending)) return;
  if (awaitingMarkupChoice && !imageChoices.hidden) {
    closePicker();
    return;
  }
  if (attachment) {
    closePicker();
    const original = attachment;
    openImageMarkup(attachmentUrl, original.name, file => {
      if (attachment !== original) return;
      setMarkedImage(file);
      renderComposer();
      promptInput.focus();
    });
  } else {
    const image = activeChat?.images.find(item => item.number === imageTarget);
    if (image) markSavedImage(image);
    else if (recentImages().length) openPicker(true);
    else {
      closePicker();
      markAfterAttachment = true;
      byId('reference').click();
    }
  }
}
markAreaButton.onclick = openMarkArea;
imageStrip.onscroll = hideThumbnailPreview;
pickerToggle.onclick = () => imageChoices.hidden || awaitingMarkupChoice ? openPicker() : closePicker();
imageChoices.addEventListener('keydown', event => {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const choices = Array.from(imageChoices.children);
  const index = choices.indexOf(event.target);
  if (index === -1) return;
  event.preventDefault();
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  choices[(index + direction + choices.length) % choices.length].focus();
});
document.addEventListener('click', event => {
  if (!imageChoices.hidden && !composer.contains(event.target)) closePicker();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !imageChoices.hidden) {
    const toggle = awaitingMarkupChoice ? markAreaButton : pickerToggle;
    closePicker();
    toggle.focus();
  }
});
byId('attach').onclick = () => { markAfterAttachment = false; byId('reference').click(); };
byId('reference').addEventListener('cancel', () => { markAfterAttachment = false; });
byId('reference').onchange = event => {
  const file = event.target.files[0];
  const shouldMark = markAfterAttachment;
  markAfterAttachment = false;
  if (!file) return;
  if ((file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) ||
      file.size < 1 || file.size > 8 * 1024 * 1024) {
    setAttachment(null);
    byId('attachment-name').textContent = 'Choose a PNG, JPEG, or WebP image up to 8 MB.';
    renderComposer();
    return;
  }
  setAttachment(file);
  imageTarget = null;
  byId('attachment-name').textContent = '';
  closePicker();
  renderComposer();
  promptInput.focus();
  if (shouldMark) openMarkArea();
};
composer.onsubmit = async event => {
  event.preventDefault();
  if (activeChat?.pending || activeChat?.messages.some(message => message.pending)) return;
  const text = promptInput.value;
  const uploadedFile = attachment;
  const marked = markedImage;
  if (!text.trim()) return;
  const source = activeChat?.images.find(item => item.number === imageTarget);
  const forceNew = imageTarget === 'new';
  if (activeChat?.images.length && !uploadedFile && !source && !forceNew) {
    awaitingImageChoice = true;
    openPicker();
    return;
  }
  closePicker();
  if (!activeChat) {
    activeChat = { title: text, messages: [], images: [] };
    chats.unshift(activeChat);
  }
  imageTarget = null;
  await sendTurn(activeChat, text, { source, attachment: uploadedFile, marked, forceNew });
};

async function sendTurn(chat, text, { source, attachment: uploadedFile, marked, forceNew, answer, pendingMessage } = {}) {
  if (chat.pending) return;
  const reply = {
    role: 'assistant',
    text: marked ? 'Editing the marked area…' : uploadedFile ? 'Editing attached image…' : source ? `Editing Image ${source.number}…` : 'Waiting for fal…',
  };
  chat.messages.push({ text, file: uploadedFile?.name }, reply);
  chat.pending = true;
  if (!answer) resetComposer();
  renderChat();
  promptInput.focus();
  try {
    const result = await requestChat(text, chat.id ?? null, {
      source, attachment: uploadedFile, marked, forceNew, answer,
      onProgress(text) {
        reply.text = text;
        if (activeChat !== chat) return;
        const feedback = byId('messages').lastElementChild?.querySelector('.message-details span');
        if (feedback) feedback.textContent = text;
      },
    });
    chat.id = result.conversationId;
    if (pendingMessage) delete pendingMessage.pending;
    if (result.uploadedImage) chat.images.push(result.uploadedImage);
    if (result.type === 'reply') {
      reply.text = result.reply;
      reply.pending = result.pending;
      return;
    }
    const parent = result.parentNumber;
    const mode = parent === null ? 'New image' : `Edit of Image ${parent}`;
    const image = { number: result.number, url: result.imageUrl, createdAt: result.createdAt, mode, feedback: result.label };
    chat.images.push(image);
    reply.image = image;
    reply.text = result.reply;
  } catch (error) {
    reply.text = error.message || 'The image could not be generated.';
    if (!answer && activeChat === chat && !promptInput.value && !attachment) {
      promptInput.value = text;
      if (uploadedFile) setAttachment(uploadedFile);
      imageTarget = uploadedFile ? null : source?.number ?? (forceNew ? 'new' : null);
      if (marked) setMarkedImage(marked);
    }
  } finally {
    chat.pending = false;
    if (activeChat === chat) renderChat();
    else renderHistory();
    if (location.hash === '#gallery') renderGallery(chats, openChat);
  }
}
window.addEventListener('hashchange', showPage);
showPage();
renderComposer();

const accountReady = fetch('/api/conversations')
  .then(async response => {
    if (response.status === 401) {
      location.replace('/login');
      return null;
    }
    if (!response.ok) throw new Error();
    const { chats: savedChats, profile } = await response.json();
    const newIds = new Set(chats.map(chat => chat.id));
    chats.push(...savedChats.filter(chat => !newIds.has(chat.id)));
    renderChat();
    if (location.hash === '#gallery') renderGallery(chats, openChat);
    return profile;
  })
  .catch(() => {
    byId('account-status').textContent = 'Saved chats could not be loaded.';
    return null;
  });
