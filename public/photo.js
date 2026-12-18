(function () {
  const cameraView = document.getElementById('cameraView');
  const previewView = document.getElementById('previewView');
  const successView = document.getElementById('successView');

  const video = document.getElementById('video');
  const countdown = document.getElementById('countdown');
  const camError = document.getElementById('camError');
  const controls = document.getElementById('controls');
  const subControls = document.getElementById('subControls');
  const fallbackWrap = document.getElementById('fallbackWrap');
  const shootBtn = document.getElementById('shootBtn');
  const switchBtn = document.getElementById('switchBtn');
  const fileInput = document.getElementById('fileInput');
  const galleryInput = document.getElementById('galleryInput');

  const nameField = document.getElementById('nameField');
  const personNameInput = document.getElementById('personName');

  const previewOrnament = document.getElementById('previewOrnament');
  const retakeBtn = document.getElementById('retakeBtn');
  const uploadBtn = document.getElementById('uploadBtn');
  const sendError = document.getElementById('sendError');

  const successOrnament = document.getElementById('successOrnament');
  const againBtn = document.getElementById('againBtn');
  const openMineBtn = document.getElementById('openMineBtn');

  const hasGUM = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const OUTPUT_SIZE = 720;

  const basePath = new URL(document.baseURI).pathname;
  const slug = basePath.split('/').filter(Boolean)[0] || '';
  const storageKey = `tree_person_name:${slug}`;

  let stream = null;
  let facing = 'user';
  let captured = null;
  let busy = false;
  let countdownAbort = false;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function showView(view) {
    for (const v of [cameraView, previewView, successView]) {
      v.classList.toggle('hidden', v !== view);
    }
  }

  function getPersonName() {
    return personNameInput.value.trim();
  }

  function requirePersonName() {
    const name = getPersonName();
    if (name) {
      nameField.classList.remove('invalid');
      try {
        localStorage.setItem(storageKey, name);
      } catch (_) {}
      return true;
    }
    nameField.classList.add('invalid');
    camError.textContent = 'Введите имя — оно появится рядом с вашей игрушкой.';
    camError.classList.remove('hidden');
    try {
      personNameInput.focus();
    } catch (_) {}
    setTimeout(() => nameField.classList.remove('invalid'), 1400);
    return false;
  }

  function stopCamera() {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    video.srcObject = null;
  }

  function showFallback(message) {
    stopCamera();
    camError.textContent = message;
    camError.classList.remove('hidden');
    controls.classList.add('hidden');
    subControls.classList.add('hidden');
    fallbackWrap.classList.remove('hidden');
  }

  function hideFallback() {
    camError.classList.add('hidden');
    controls.classList.remove('hidden');
    subControls.classList.remove('hidden');
    fallbackWrap.classList.add('hidden');
  }

  async function openStream() {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: facing,
        width: { ideal: 1280 },
        height: { ideal: 1280 },
      },
    });
  }

  async function startCamera() {
    stopCamera();
    if (!hasGUM) {
      showFallback('Автоматический доступ к камере недоступен. Нажмите кнопку «Сделать фото» — откроется камера телефона.');
      return;
    }
    hideFallback();
    try {
      stream = await openStream();
    } catch (err) {
      if (facing !== 'user') {
        facing = 'user';
        try {
          stream = await openStream();
        } catch (err2) {
          showFallback('Не удалось открыть камеру. Разрешите доступ к камере или нажмите кнопку «Сделать фото».');
          return;
        }
      } else {
        showFallback('Не удалось открыть камеру. Разрешите доступ к камере или нажмите кнопку «Сделать фото».');
        return;
      }
    }
    video.srcObject = stream;
    video.classList.toggle('mirrored', facing === 'user');
    try {
      await video.play();
    } catch (_) {}
  }

  function captureFrame(source) {
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    const side = Math.min(w, h);
    const sx = (w - side) / 2;
    const sy = (h - side) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext('2d');
    const mirror = source === video && facing === 'user';
    if (mirror) {
      ctx.translate(OUTPUT_SIZE, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, sx, sy, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    return canvas.toDataURL('image/jpeg', 0.86);
  }

  function showPreview(dataUrl) {
    captured = dataUrl;
    previewOrnament.innerHTML = buildOrnamentSVG(dataUrl, `pv${Date.now()}`);
    sendError.classList.add('hidden');
    uploadBtn.disabled = false;
    uploadBtn.textContent = 'Повесить на ёлку';
    showView(previewView);
  }

  async function shoot() {
    if (busy || !stream) return;
    if (!requirePersonName()) return;
    busy = true;
    countdownAbort = false;
    shootBtn.disabled = true;
    switchBtn.disabled = true;
    for (let n = 3; n >= 1; n--) {
      if (countdownAbort) break;
      countdown.textContent = String(n);
      countdown.classList.remove('pop');
      void countdown.offsetWidth;
      countdown.classList.add('pop');
      await sleep(640);
    }
    countdown.textContent = '';
    countdown.classList.remove('pop');
    shootBtn.disabled = false;
    switchBtn.disabled = false;
    busy = false;
    if (countdownAbort) return;
    if (!stream || video.readyState < 2 || !video.videoWidth) {
      camError.textContent = 'Камера ещё запускается, попробуйте секунду спустя.';
      camError.classList.remove('hidden');
      return;
    }
    try {
      showPreview(captureFrame(video));
    } catch (_) {
      camError.textContent = 'Не удалось сделать снимок. Попробуйте ещё раз.';
      camError.classList.remove('hidden');
    }
  }

  async function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    if (!requirePersonName()) return;
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      showPreview(captureFrame(img));
    } catch (_) {
      camError.textContent = 'Не удалось открыть это изображение. Попробуйте другое фото.';
      camError.classList.remove('hidden');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function upload() {
    if (busy || !captured) return;
    if (!requirePersonName()) return;
    busy = true;
    uploadBtn.disabled = true;
    retakeBtn.disabled = true;
    sendError.classList.add('hidden');
    uploadBtn.textContent = 'Вешаем на ёлку…';
    try {
      const res = await fetch('api/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: captured, name: getPersonName() }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const photoId = data.photo && data.photo.id;
      successOrnament.innerHTML = buildOrnamentSVG(captured, `sc${Date.now()}`);
      if (photoId) {
        openMineBtn.href = `photo/${encodeURIComponent(photoId)}`;
        openMineBtn.classList.remove('hidden');
      } else {
        openMineBtn.classList.add('hidden');
      }
      stopCamera();
      showView(successView);
    } catch (_) {
      sendError.classList.remove('hidden');
    } finally {
      busy = false;
      uploadBtn.disabled = false;
      retakeBtn.disabled = false;
      uploadBtn.textContent = 'Повесить на ёлку';
    }
  }

  function retake() {
    countdownAbort = true;
    captured = null;
    previewOrnament.innerHTML = '';
    camError.classList.add('hidden');
    showView(cameraView);
    if (!stream) startCamera();
  }

  function again() {
    captured = null;
    successOrnament.innerHTML = '';
    openMineBtn.classList.add('hidden');
    openMineBtn.removeAttribute('href');
    camError.classList.add('hidden');
    showView(cameraView);
    startCamera();
  }

  shootBtn.addEventListener('click', shoot);
  uploadBtn.addEventListener('click', upload);
  retakeBtn.addEventListener('click', retake);
  againBtn.addEventListener('click', again);
  switchBtn.addEventListener('click', () => {
    if (busy) return;
    facing = facing === 'user' ? 'environment' : 'user';
    startCamera();
  });

  personNameInput.addEventListener('input', () => {
    nameField.classList.remove('invalid');
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    handleFile(file);
  });

  galleryInput.addEventListener('change', () => {
    const file = galleryInput.files && galleryInput.files[0];
    galleryInput.value = '';
    handleFile(file);
  });

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) personNameInput.value = saved;
  } catch (_) {}

  showView(cameraView);
  startCamera();
})();
