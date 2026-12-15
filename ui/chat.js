const byId = id => document.getElementById(id);
const chats = [];
const composer = byId('composer');
const promptInput = byId('prompt');
const pickerToggle = byId('image-picker-toggle');
const imageChoices = byId('image-choices');
const imageStrip = byId('image-strip');
const thumbnailPreview = byId('thumbnail-preview');
const imageViewer = byId('image-viewer');
const viewerStage = byId('viewer-stage');
const viewerImage = byId('viewer-image');
let activeChat = null;
let imageTarget = null;
let awaitingImageChoice = false;
let attachment = null;
let attachmentUrl = null;
let imageZoom = 1;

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
promptInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  composer.requestSubmit();
});
window.addEventListener('resize', resizePrompt);

function setAttachment(file) {
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachment = file;
  attachmentUrl = file ? URL.createObjectURL(file) : null;
  if (!file) byId('reference').value = '';
}

function closePicker() {
  imageChoices.hidden = true;
  pickerToggle.setAttribute('aria-expanded', 'false');
  awaitingImageChoice = false;
}

function selectTarget(target) {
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

function openPicker() {
  imageChoices.replaceChildren(imageButton(), ...recentImages().map(imageButton));
  imageChoices.hidden = false;
  pickerToggle.setAttribute('aria-expanded', 'true');
  const firstChoice = imageChoices.querySelector('[aria-pressed="true"]') ?? imageChoices.querySelector('button');
  firstChoice.focus();
}

function renderComposer() {
  const selected = activeChat?.images.find(item => item.number === imageTarget);
  const editLabel = attachment ? `Editing ${attachment.name}` : selected ? `Editing Image ${selected.number}` : '';
  const label = editLabel ? `Choose image target, ${editLabel}` : 'Choose image target';
  pickerToggle.setAttribute('aria-label', label);
  pickerToggle.title = label;
  promptInput.placeholder = editLabel ? 'What should change in this image?' : 'Describe your idea…';
  resizePrompt();
  byId('edit-target').hidden = !editLabel;
  if (editLabel) {
    byId('edit-target-thumbnail').src = attachmentUrl ?? selected.url;
    byId('edit-target-label').textContent = editLabel;
  }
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
      bubble.append(zoom, image);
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
      feedback.textContent = message.image?.feedback ?? message.text;
      details.append(feedback);
      bubble.append(details);
    } else {
      bubble.textContent = [message.text, message.file].filter(Boolean).join('\n');
    }
    byId('messages').append(bubble);
  }
  composer.querySelector('.send').disabled = Boolean(activeChat?.pending);
  renderComposer();
  byId('history').replaceChildren();
  for (const chat of chats) {
    const button = document.createElement('button');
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
    byId('history').append(button);
  }
  byId('thread').scrollTop = byId('thread').scrollHeight;
}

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
imageStrip.onscroll = hideThumbnailPreview;
pickerToggle.onclick = () => imageChoices.hidden ? openPicker() : closePicker();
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
    closePicker();
    pickerToggle.focus();
  }
});
byId('attach').onclick = () => byId('reference').click();
byId('reference').onchange = event => {
  const file = event.target.files[0];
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
};
composer.onsubmit = async event => {
  event.preventDefault();
  if (activeChat?.pending) return;
  const text = promptInput.value;
  const uploadedFile = attachment;
  const file = uploadedFile?.name;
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
    activeChat = { title: text || file, messages: [], images: [] };
    chats.unshift(activeChat);
  }
  const chat = activeChat;
  imageTarget = null;
  const reply = {
    role: 'assistant',
    text: uploadedFile ? 'Editing attached image…' : source ? `Editing Image ${source.number}…` : forceNew ? 'Generating image…' : 'Thinking…',
  };
  chat.messages.push({ text, file }, reply);
  chat.pending = Boolean(text);
  resetComposer();
  renderChat();
  promptInput.focus();
  try {
    const result = await requestChat(text, chat.id ?? null, { source, attachment: uploadedFile, forceNew });
    chat.id = result.conversationId;
    if (result.type === 'reply') {
      reply.text = result.reply;
      return;
    }
    if (result.uploadedImage) chat.images.push(result.uploadedImage);
    const parent = result.uploadedImage?.number ?? source?.number ?? null;
    const mode = parent === null ? 'New image' : `Edit of Image ${parent}`;
    const image = { number: result.number, url: result.imageUrl, createdAt: result.createdAt, mode, feedback: result.label };
    chat.images.push(image);
    reply.image = image;
  } catch (error) {
    reply.text = error.message || 'The image could not be generated.';
    if (activeChat === chat && !promptInput.value && !attachment) {
      promptInput.value = text;
      if (uploadedFile) setAttachment(uploadedFile);
      imageTarget = uploadedFile ? null : source?.number ?? (forceNew ? 'new' : null);
    }
  } finally {
    chat.pending = false;
    if (activeChat === chat) renderChat();
    if (location.hash === '#gallery') renderGallery(chats, openChat);
  }
};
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
