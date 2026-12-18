(function () {
  const content = document.getElementById('content');
  const notFound = document.getElementById('notFound');
  const ornament = document.getElementById('ornament');
  const personName = document.getElementById('personName');
  const wishesEl = document.getElementById('wishes');
  const wishesEmpty = document.getElementById('wishesEmpty');
  const wishForm = document.getElementById('wishForm');
  const authorInput = document.getElementById('author');
  const messageInput = document.getElementById('message');
  const wishSubmit = document.getElementById('wishSubmit');
  const wishError = document.getElementById('wishError');

  const parts = location.pathname.split('/').filter(Boolean);
  const photoId = decodeURIComponent(parts[parts.length - 1] || '');

  function renderWishes(wishes, animateLast) {
    wishesEl.innerHTML = '';
    wishesEmpty.classList.toggle('hidden', wishes.length > 0);
    wishes.forEach((wish, idx) => {
      const card = document.createElement('div');
      card.className = 'v-wish';
      if (!animateLast) card.style.animation = 'none';

      const head = document.createElement('div');
      head.className = 'v-wish-head';
      const author = document.createElement('span');
      author.className = 'v-wish-author';
      author.textContent = wish.author || 'Гость';
      const date = document.createElement('span');
      date.className = 'v-wish-date';
      date.textContent = new Date(wish.createdAt).toLocaleString('ru-RU', {
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      });
      head.append(author, date);

      const text = document.createElement('div');
      text.className = 'v-wish-text';
      text.textContent = wish.message;

      card.append(head, text);
      wishesEl.appendChild(card);
      if (animateLast && idx === wishes.length - 1) {
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }

  async function load() {
    try {
      const res = await fetch(`api/photos/${encodeURIComponent(photoId)}`);
      if (!res.ok) throw new Error('not_found');
      const data = await res.json();
      const photo = data.photo;

      ornament.innerHTML = buildOrnamentSVG(photo.url, `v${photo.id.replace(/[^a-zA-Z0-9]/g, '')}`);
      personName.textContent = photo.personName || 'Гость';
      document.title = `${photo.personName || 'Игрушка'} — ${data.tree ? data.tree.name : ''}`;
      renderWishes(data.wishes || [], false);
      notFound.classList.add('hidden');
      content.classList.remove('hidden');
    } catch (_) {
      content.classList.add('hidden');
      notFound.classList.remove('hidden');
    }
  }

  wishForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = messageInput.value.trim();
    if (!message) {
      messageInput.focus();
      return;
    }
    wishError.classList.add('hidden');
    wishSubmit.disabled = true;
    wishSubmit.textContent = 'Отправляем…';
    try {
      const res = await fetch(`api/photos/${encodeURIComponent(photoId)}/wishes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: authorInput.value.trim(), message }),
      });
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      messageInput.value = '';
      await loadWishesAfterPost(data.wish);
    } catch (_) {
      wishError.classList.remove('hidden');
    } finally {
      wishSubmit.disabled = false;
      wishSubmit.textContent = 'Оставить пожелание';
    }
  });

  async function loadWishesAfterPost(newWish) {
    try {
      const res = await fetch(`api/photos/${encodeURIComponent(photoId)}`);
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      renderWishes(data.wishes || [], true);
    } catch (_) {
      const card = document.createElement('div');
      card.className = 'v-wish';
      const head = document.createElement('div');
      head.className = 'v-wish-head';
      const author = document.createElement('span');
      author.className = 'v-wish-author';
      author.textContent = newWish.author || 'Гость';
      const date = document.createElement('span');
      date.className = 'v-wish-date';
      date.textContent = new Date(newWish.createdAt).toLocaleString('ru-RU');
      head.append(author, date);
      const text = document.createElement('div');
      text.className = 'v-wish-text';
      text.textContent = newWish.message;
      card.append(head, text);
      wishesEl.appendChild(card);
      wishesEmpty.classList.add('hidden');
    }
  }

  load();
})();
