const galleryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function renderGallery(chats, openConversation) {
  const entries = chats.flatMap(chat => chat.images.map(image => ({ chat, image })));
  entries.sort((a, b) => (b.image.createdAt ?? '').localeCompare(a.image.createdAt ?? '') ||
    b.chat.id - a.chat.id || b.image.number - a.image.number);

  document.getElementById('gallery-empty').hidden = entries.length > 0;
  document.getElementById('gallery-grid').replaceChildren(...entries.map(({ chat, image }) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'gallery-card';
    card.onclick = () => openConversation(chat);

    const thumbnail = document.createElement('img');
    thumbnail.src = image.url;
    thumbnail.alt = '';
    thumbnail.loading = 'lazy';
    const title = document.createElement('strong');
    title.textContent = `Image ${image.number} · Chat #${chat.id}`;
    const date = document.createElement('time');
    if (image.createdAt) {
      date.dateTime = image.createdAt;
      date.textContent = galleryDate.format(new Date(image.createdAt));
    }
    card.append(thumbnail, title, date);
    return card;
  }));
}
