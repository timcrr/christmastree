(function () {
  const stage = document.getElementById('stage');
  const qrBox = document.getElementById('qrBox');
  const qrUrl = document.getElementById('qrUrl');
  const countEl = document.getElementById('count');
  const countLabel = document.getElementById('countLabel');
  const treeTitle = document.getElementById('treeTitle');
  const pagesNav = document.getElementById('pagesNav');
  const qrHint = document.getElementById('qrHint');
  const photoCta = document.getElementById('photoCta');
  const stepsList = document.getElementById('stepsList');

  const basePath = new URL(document.baseURI).pathname;
  const slug = basePath.split('/').filter(Boolean)[0] || '';

  let perPage = 40;
  let currentPage = 0;
  const allPhotos = new Map();
  const ornaments = new Map();

  if (new URLSearchParams(location.search).has('view')) {
    document.body.classList.add('viewer');
  }

  function plural(n, forms) {
    const n10 = n % 10;
    const n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }

  function pagesCount() {
    let maxPage = 0;
    for (const p of allPhotos.values()) {
      const pg = typeof p.page === 'number' ? p.page : 0;
      if (pg > maxPage) maxPage = pg;
    }
    return maxPage + 1;
  }

  function applyQrMode(showQr) {
    const enabled = showQr !== false;
    qrBox.classList.toggle('hidden', !enabled);
    if (qrHint) qrHint.classList.toggle('hidden', !enabled);
    if (photoCta) photoCta.classList.toggle('hidden', enabled);
    if (stepsList) {
      const items = enabled
        ? [
            'Отсканируйте QR-код',
            'Введите имя и сделайте селфи на фронтальную камеру',
            'Фото повиснет на ёлке — нажмите на игрушку, чтобы оставить пожелание',
          ]
        : [
            'Нажмите кнопку «Сделать фото»',
            'Введите имя и сделайте селфи на фронтальную камеру',
            'Фото повиснет на ёлке — нажмите на игрушку, чтобы оставить пожелание',
          ];
      stepsList.innerHTML = '';
      for (const text of items) {
        const li = document.createElement('li');
        li.textContent = text;
        stepsList.appendChild(li);
      }
    }
  }

  function fitTitle() {
    if (!treeTitle) return;
    const bar = treeTitle.parentElement;
    if (!bar) return;
    const avail = Math.max(80, bar.clientWidth - 36);
    treeTitle.style.fontSize = '';
    treeTitle.style.maxWidth = 'none';
    const baseSize = parseFloat(getComputedStyle(treeTitle).fontSize) || 32;
    let size = baseSize;
    while (size > 12) {
      treeTitle.style.fontSize = `${size}px`;
      if (treeTitle.getBoundingClientRect().width <= avail) break;
      size -= 1;
    }
    treeTitle.style.maxWidth = '';
  }

  function updateCount() {
    const n = allPhotos.size;
    countEl.textContent = String(n);
    countLabel.textContent = plural(n, ['игрушка на ёлке', 'игрушки на ёлке', 'игрушек на ёлке']);
  }

  function addOrnament(photo, animate) {
    if (!photo || !photo.slot || ornaments.has(photo.id)) return;
    if ((typeof photo.page === 'number' ? photo.page : 0) !== currentPage) return;
    const s = photo.slot;
    const el = document.createElement('a');
    el.className = 'ornament';
    el.dataset.id = photo.id;
    el.href = `photo/${encodeURIComponent(photo.id)}`;
    el.title = photo.personName ? `${photo.personName} — открыть и оставить пожелание` : 'Открыть и оставить пожелание';
    el.style.left = `${(s.cx / 1231) * 100}%`;
    el.style.top = `${(s.cy / 1278) * 100}%`;
    el.style.width = `${((s.d / 0.92) / 1231) * 100}%`;

    const seed = (photo.slotIndex || 0) * 1.73;
    const inner = document.createElement('div');
    inner.className = `ornament-swing ${animate ? 'entering' : 'idle'}`;
    inner.style.setProperty('--sway-dur', `${(4.4 + (seed % 2.3)).toFixed(2)}s`);
    inner.style.setProperty('--sway-delay', `${(-(seed % 4)).toFixed(2)}s`);
    inner.innerHTML = buildOrnamentSVG(photo.url, `k${photo.id.replace(/[^a-zA-Z0-9]/g, '')}`);

    const hit = document.createElement('span');
    hit.className = 'ornament-hit';
    hit.setAttribute('aria-hidden', 'true');
    hit.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.location.href = el.href;
    });
    el.append(inner, hit);
    stage.appendChild(el);
    ornaments.set(photo.id, el);
  }

  function removeOrnament(id) {
    const el = ornaments.get(id);
    if (!el) return;
    ornaments.delete(id);
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 520);
  }

  function clearStageOrnaments() {
    for (const el of ornaments.values()) el.remove();
    ornaments.clear();
  }

  function updatePagesNav() {
    const total = pagesCount();
    if (currentPage >= total) currentPage = total - 1;
    if (currentPage < 0) currentPage = 0;

    if (total <= 1) {
      pagesNav.classList.add('hidden');
      pagesNav.innerHTML = '';
      return;
    }
    pagesNav.classList.remove('hidden');
    pagesNav.innerHTML = '';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'page-btn arrow';
    prev.textContent = '‹';
    prev.setAttribute('aria-label', 'Предыдущая страница');
    prev.disabled = currentPage === 0;
    prev.addEventListener('click', () => goToPage(currentPage - 1));
    pagesNav.appendChild(prev);

    for (let i = 0; i < total; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `page-btn${i === currentPage ? ' active' : ''}`;
      btn.textContent = String(i + 1);
      const pageCount = Array.from(allPhotos.values()).filter((p) => (p.page || 0) === i).length;
      btn.title = `Страница ${i + 1} — ${pageCount} ${plural(pageCount, ['игрушка', 'игрушки', 'игрушек'])}`;
      btn.addEventListener('click', () => goToPage(i));
      pagesNav.appendChild(btn);
    }

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'page-btn arrow';
    next.textContent = '›';
    next.setAttribute('aria-label', 'Следующая страница');
    next.disabled = currentPage === total - 1;
    next.addEventListener('click', () => goToPage(currentPage + 1));
    pagesNav.appendChild(next);
  }

  function renderPage() {
    clearStageOrnaments();
    for (const photo of allPhotos.values()) {
      const pg = typeof photo.page === 'number' ? photo.page : 0;
      if (pg === currentPage) addOrnament(photo, false);
    }
    updateCount();
    updatePagesNav();
  }

  function goToPage(page) {
    const total = pagesCount();
    const clamped = Math.max(0, Math.min(total - 1, page));
    if (clamped === currentPage) return;
    currentPage = clamped;
    renderPage();
  }

  async function loadQR() {
    try {
      const res = await fetch('api/qr');
      const data = await res.json();
      qrBox.innerHTML = data.svg;
      qrUrl.textContent = data.url;
    } catch (_) {
      qrBox.textContent = 'QR недоступен';
    }
  }

  async function loadState() {
    try {
      const res = await fetch('api/state');
      const data = await res.json();
      if (data.name) {
        document.title = data.name;
        if (treeTitle) treeTitle.textContent = data.name;
        fitTitle();
      }
      if (data.perPage) perPage = data.perPage;
      applyQrMode(data.showQr !== false);
      allPhotos.clear();
      for (const photo of data.photos || []) allPhotos.set(photo.id, photo);
      renderPage();
    } catch (_) {}
  }

  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?tree=${encodeURIComponent(slug)}`);

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'state') {
        allPhotos.clear();
        for (const photo of msg.photos || []) allPhotos.set(photo.id, photo);
        renderPage();
      } else if (msg.type === 'photo') {
        const photo = msg.photo;
        if (!photo) return;
        allPhotos.set(photo.id, photo);
        updateCount();
        updatePagesNav();
        if ((photo.page || 0) === currentPage) addOrnament(photo, true);
      } else if (msg.type === 'remove') {
        if (!allPhotos.has(msg.id)) return;
        allPhotos.delete(msg.id);
        removeOrnament(msg.id);
        updateCount();
        updatePagesNav();
      } else if (msg.type === 'reset') {
        allPhotos.clear();
        currentPage = 0;
        renderPage();
      } else if (msg.type === 'settings') {
        if (typeof msg.showQr === 'boolean') applyQrMode(msg.showQr);
      }
    };

    ws.onclose = () => setTimeout(connectWS, 1200);
    ws.onerror = () => ws.close();
  }

  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (pagesCount() <= 1) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goToPage(currentPage - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goToPage(currentPage + 1);
    }
  });

  const canvas = document.getElementById('snow');
  const ctx = canvas.getContext('2d');
  let flakes = [];
  let W = 0;
  let H = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round((W * H) / 26000);
    flakes = Array.from({ length: Math.max(30, Math.min(count, 110)) }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 0.8 + Math.random() * 2.2,
      vy: 0.25 + Math.random() * 0.7,
      drift: 0.2 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.25 + Math.random() * 0.55,
    }));
  }

  function tick(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    for (const f of flakes) {
      f.y += f.vy;
      f.x += Math.sin(t / 1400 + f.phase) * f.drift;
      if (f.y > H + 6) {
        f.y = -6;
        f.x = Math.random() * W;
      }
      if (f.x < -6) f.x = W + 6;
      if (f.x > W + 6) f.x = -6;
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    resize();
    fitTitle();
  });
  resize();
  fitTitle();
  requestAnimationFrame(tick);

  loadQR();
  loadState();
  connectWS();
})();
