const details = document.getElementById('details');
const avatar = document.getElementById('avatar');
const photo = document.getElementById('photo');
const statusText = document.getElementById('profile-status');
let profile = {};
let storageKey;
let picture = '';
accountReady.then(account => {
  if (!account) return;
  storageKey = `gocreate.profile.${account.id}`;
  try {
    const saved = localStorage.getItem(storageKey) ?? localStorage.getItem(`gochat.profile.${account.id}`);
    profile = JSON.parse(saved) || {};
  } catch {
    statusText.textContent = 'Your saved profile could not be loaded.';
  }
  for (const field of ['displayName', 'email', 'bio']) {
    details.elements[field].value = profile[field] ?? account[field] ?? '';
  }
  picture = profile.picture || '';
  showAvatar();
});

function showAvatar() {
  const words = details.elements.displayName.value.trim().split(/\s+/);
  avatar.textContent = words.slice(0, 2).map(word => word.charAt(0)).join('').toUpperCase() || 'G';
  if (picture) {
    const image = document.createElement('img');
    image.src = picture;
    image.alt = 'Profile photo';
    avatar.replaceChildren(image);
  }
}

document.getElementById('change-photo').onclick = () => photo.click();
photo.onchange = async () => {
  const file = photo.files[0];
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const size = Math.min(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - size) / 2,
      (bitmap.height - size) / 2, size, size, 0, 0, 160, 160);
    bitmap.close();
    picture = canvas.toDataURL('image/png');
    showAvatar();
    statusText.textContent = 'Photo ready. Select Save changes to keep it.';
  } catch {
    statusText.textContent = 'Choose a readable image, such as a JPG or PNG.';
  }
};
details.oninput = () => {
  statusText.textContent = '';
  showAvatar();
};
details.onsubmit = event => {
  event.preventDefault();
  if (!storageKey) return;
  const fields = Object.fromEntries(new FormData(details));
  try {
    localStorage.setItem(storageKey, JSON.stringify({ ...fields, picture }));
    statusText.textContent = 'Profile saved in this browser.';
  } catch {
    statusText.textContent = 'Browser storage is unavailable. Your changes could not be saved.';
  }
};
showAvatar();
