(function () {
  const stage = document.getElementById('stage');
  const qrBox = document.getElementById('qrBox');
  const qrUrl = document.getElementById('qrUrl');
  const countEl = document.getElementById('count');
  const countLabel = document.getElementById('countLabel');
  const treeTitle = document.getElementById('treeTitle');
  const ornaments = new Map();

  const basePath = new URL(document.baseURI).pathname;
  const slug = basePath.split('/').filter(Boolean)[0] || '';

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

  function updateCount() {
    const n = ornaments.size;
    countEl.textContent = String(n);
    countLabel.textContent = plural(n, ['игрушка на ёлке', 'игрушки на ёлке', 'игрушек на ёлке']);
  }

  function addOrnament(photo, animate) {
    if (!photo || !photo.slot || ornaments.has(photo.id)) return;
    const s = photo.slot;
    const el = document.createElement('a');
    el.className = 'ornament';
    el.dataset.id = photo.id;
    el.href = `photo/${encodeURIComponent(photo.id)}`;
    el.title = photo.personName ? `${photo.personName} — открыть и оставить пожелание` : 'Открыть и оставить пожелание';
    el.style.left = `${(s.cx / 1231) * 100}%`;
    el.style.top = `${(s.cy / 1278) * 100}%`;
    el.style.width = `${((s.d / 0.92) / 1231) * 100}%`;

    const seed = (photo.index || ornaments.size) * 1.73;
    const inner = document.createElement('div');
    inner.className = `ornament-swing ${animate ? 'entering' : 'idle'}`;
    inner.style.setProperty('--sway-dur', `${(4.4 + (seed % 2.3)).toFixed(2)}s`);
    inner.style.setProperty('--sway-delay', `${(-(seed % 4)).toFixed(2)}s`);
    inner.innerHTML = buildOrnamentSVG(photo.url, `k${photo.id.replace(/[^a-zA-Z0-9]/g, '')}`);

    el.appendChild(inner);
    stage.appendChild(el);
    ornaments.set(photo.id, el);
    updateCount();
  }

  function removeOrnament(id) {
    const el = ornaments.get(id);
    if (!el) return;
    ornaments.delete(id);
    updateCount();
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 520);
  }

  function removeAll() {
    for (const el of ornaments.values()) el.remove();
    ornaments.clear();
    updateCount();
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
      }
      for (const photo of data.photos || []) addOrnament(photo, false);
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
        removeAll();
        for (const photo of msg.photos || []) addOrnament(photo, false);
      } else if (msg.type === 'photo') {
        addOrnament(msg.photo, true);
      } else if (msg.type === 'remove') {
        removeOrnament(msg.id);
      } else if (msg.type === 'reset') {
        removeAll();
      }
    };

    ws.onclose = () => setTimeout(connectWS, 1200);
    ws.onerror = () => ws.close();
  }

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

  window.addEventListener('resize', resize);
  resize();
  requestAnimationFrame(tick);

  loadQR();
  loadState();
  connectWS();
})();
