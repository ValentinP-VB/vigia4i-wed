const $ = (id) => document.getElementById(id);
const KEY = 'vigia4i.mobile.v1';
const initial = JSON.parse(localStorage.getItem(KEY) || '{}');
const state = {
  ...initial,
  running: false,
  videoStream: null,
  micStream: null,
  watcher: null,
  landmarker: null,
  raf: 0,
  lastFrame: 0,
  closedSince: 0,
  yawnSince: 0,
  lastAlert: 0,
  recognition: null,
  speechDisabled: false,
  events: [],
};

function save() {
  localStorage.setItem(KEY, JSON.stringify({camera: state.camera, microphone: state.microphone,
    driver: $('driverName').value.trim(), phone: $('contactPhone').value.trim()}));
}

function setPct(p) {
  $('loadPct').textContent = `${p}%`;
  const road = document.querySelector('.road');
  const available = Math.max(0, road.clientWidth - 62);
  $('progress').style.width = `${available * p / 100}px`;
  $('car').style.left = `${31 + available * p / 100}px`;
}

function startSplash() {
  const started = performance.now();
  function tick(now) {
    const p = Math.min(100, Math.round((now - started) / 17));
    setPct(p);
    if (p < 100) requestAnimationFrame(tick);
    else setTimeout(enterApp, 160);
  }
  requestAnimationFrame(tick);
}

function enterApp() {
  $('splash').classList.add('fade');
  setTimeout(() => $('splash').remove(), 350);
  $('app').classList.remove('hidden');
  $('driverName').value = state.driver || '';
  $('contactPhone').value = state.phone || '';
  updatePermissionSummary();
  if (state.camera === undefined || state.microphone === undefined) $('permissionDialog').showModal();
}

function updatePermissionSummary() {
  const label = (value) => value === true ? 'Autorizado' : value === false ? 'No autorizado' : 'Pendiente';
  $('permissionSummary').textContent = `Cámara: ${label(state.camera)} · Micrófono: ${label(state.microphone)} · Ubicación: se solicitará al iniciar.`;
  $('micState').textContent = state.microphone === true ? 'Autorizado' : state.microphone === false ? 'Desactivado' : 'Pendiente';
}

async function askMedia(kind) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador no permite usar cámara o micrófono aquí. Abre la app desde una dirección HTTPS.');
  const stream = await navigator.mediaDevices.getUserMedia(kind === 'camera' ? {video: {facingMode: 'user'}, audio: false} : {audio: true, video: false});
  stream.getTracks().forEach(track => track.stop());
}

async function authorizeSensors() {
  $('allowSensorsBtn').disabled = true;
  $('allowSensorsBtn').textContent = 'Solicitando permisos…';
  for (const kind of ['camera', 'microphone']) {
    try {
      await askMedia(kind);
      state[kind] = true;
    } catch (error) {
      state[kind] = false;
      console.info(`Permiso ${kind} no concedido:`, error.name || error.message);
    }
    save();
  }
  $('permissionDialog').close();
  $('allowSensorsBtn').disabled = false;
  $('allowSensorsBtn').textContent = 'Autorizar sensores';
  updatePermissionSummary();
}

function skipSensors() {
  state.camera = false;
  state.microphone = false;
  save();
  $('permissionDialog').close();
  updatePermissionSummary();
}

function logEvent(message, level = 'info') {
  const item = {at: new Date().toLocaleTimeString('es-PE', {hour: '2-digit', minute: '2-digit', second: '2-digit'}), message, level};
  state.events.unshift(item);
  const li = document.createElement('li');
  li.textContent = `${item.at} · ${message}`;
  $('eventList').prepend(li);
}

function showAlert(text, level = 'caution') {
  const box = $('alertBox');
  box.textContent = text;
  box.className = `alert-box ${level}`;
  $('statusDot').className = `status-dot ${level === 'critical' ? 'warning' : 'active'}`;
  if (navigator.vibrate) navigator.vibrate(level === 'critical' ? [220, 120, 220, 120, 320] : [180, 80, 180]);
  if ('speechSynthesis' in window && !document.hidden && !state.recognition) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-PE';
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }
  logEvent(text, level);
  state.lastAlert = Date.now();
}

function eyeRatio(points, a, b, c, d, e, f) {
  const distance = (p, q) => Math.hypot(points[p].x - points[q].x, points[p].y - points[q].y);
  const width = distance(a, b);
  return width ? (distance(c, d) + distance(e, f)) / (2 * width) : 1;
}

async function loadFaceModel() {
  $('faceState').textContent = 'Descargando analizador facial…';
  const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest');
  const files = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm');
  state.landmarker = await vision.FaceLandmarker.createFromOptions(files, {
    baseOptions: {modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', delegate: 'GPU'},
    runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: .5, minTrackingConfidence: .5,
  });
  $('faceState').textContent = 'Analizador facial activo';
}

function analyzeFrame(now) {
  if (!state.running) return;
  if (state.landmarker && $('video').readyState >= 2 && now - state.lastFrame > 120) {
    state.lastFrame = now;
    try {
      const result = state.landmarker.detectForVideo($('video'), now);
      const points = result.faceLandmarks?.[0];
      if (points?.length > 263) {
        const left = eyeRatio(points, 33, 133, 160, 144, 158, 153);
        const right = eyeRatio(points, 362, 263, 385, 380, 387, 373);
        const ear = (left + right) / 2;
        $('earValue').textContent = `EAR: ${ear.toFixed(2)}`;
        $('faceState').textContent = ear < .23 ? 'Ojos cerrados' : 'Rostro detectado';
        if (ear < .23) {
          state.closedSince ||= now;
          if (now - state.closedSince > 1800 && Date.now() - state.lastAlert > 15000) showAlert('Atención: mantén los ojos abiertos y detente en un lugar seguro si sientes sueño.', 'critical');
        } else state.closedSince = 0;
        const mouthWidth = Math.hypot(points[308].x - points[78].x, points[308].y - points[78].y);
        const mouthOpen = mouthWidth ? Math.hypot(points[13].x - points[14].x, points[13].y - points[14].y) / mouthWidth : 0;
        if (mouthOpen > .68) {
          state.yawnSince ||= now;
          if (now - state.yawnSince > 1400 && Date.now() - state.lastAlert > 15000) showAlert('Posible bostezo detectado. Haz una pausa si notas cansancio.', 'caution');
        } else state.yawnSince = 0;
      } else {
        $('faceState').textContent = 'Acércate y centra el rostro';
        $('earValue').textContent = 'EAR: —';
      }
    } catch (error) {
      $('faceState').textContent = 'No se pudo analizar el cuadro';
      console.warn(error);
    }
  }
  state.raf = requestAnimationFrame(analyzeFrame);
}

function startSpeechRecognition() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech || state.microphone !== true) {
    $('micState').textContent = state.microphone ? 'Voz no compatible' : 'Desactivado';
    return;
  }
  try {
    const recognition = new Speech();
    recognition.lang = 'es-PE';
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = event => {
      const text = event.results[event.results.length - 1][0].transcript.toLowerCase();
      if (/\b(auxilio|ayuda|socorro)\b/.test(text) && Date.now() - state.lastAlert > 15000) {
        showAlert('Se detectó una posible solicitud de auxilio. Confirma la situación y pide apoyo.', 'critical');
      }
    };
    recognition.onerror = event => {
      $('micState').textContent = `Voz: ${event.error}`;
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) state.speechDisabled = true;
    };
    recognition.onend = () => { if (state.running && !state.speechDisabled) { try { recognition.start(); } catch {} } };
    recognition.start();
    state.recognition = recognition;
    $('micState').textContent = 'Escuchando (si el navegador lo admite)';
  } catch (error) {
    $('micState').textContent = 'Voz no disponible';
    console.warn(error);
  }
}

async function startMonitoring() {
  save();
  $('welcome').classList.add('hidden');
  $('monitor').classList.remove('hidden');
  $('statusTitle').textContent = 'Iniciando monitoreo';
  state.running = true;
  state.speechDisabled = false;
  if (state.camera === true) {
    try {
      state.videoStream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}}, audio: false});
      $('video').srcObject = state.videoStream;
      await $('video').play();
      $('videoPlaceholder').classList.add('hidden');
      $('statusTitle').textContent = 'Monitoreo activo';
      $('statusDot').classList.add('active');
      try {
        await loadFaceModel();
        analyzeFrame(performance.now());
      } catch (error) {
        $('faceState').textContent = 'Analizador no descargado; revisa la conexión';
        logEvent('No se pudo descargar el analizador facial.');
        console.error(error);
      }
    } catch (error) {
      $('statusTitle').textContent = 'Cámara no disponible';
      $('statusText').textContent = 'Revisa los permisos del navegador y los ajustes de privacidad del dispositivo.';
      logEvent('No se pudo abrir la cámara.');
    }
  } else {
    $('statusTitle').textContent = 'Modo sin cámara';
    $('faceState').textContent = 'Análisis facial desactivado';
    $('statusText').textContent = 'El monitoreo facial no funciona porque no autorizaste la cámara.';
  }
  if (state.microphone === true) startSpeechRecognition();
  else $('micState').textContent = 'Desactivado';
  startLocation();
}

function startLocation() {
  if (!navigator.geolocation) { $('locationState').textContent = 'No disponible'; return; }
  $('locationState').textContent = 'Buscando…';
  state.watcher = navigator.geolocation.watchPosition(pos => {
    const {latitude, longitude, accuracy} = pos.coords;
    $('locationState').textContent = `${latitude.toFixed(5)}, ${longitude.toFixed(5)} (±${Math.round(accuracy)} m)`;
    const link = $('mapLink');
    link.href = `https://maps.google.com/?q=${latitude},${longitude}`;
    link.classList.remove('hidden');
  }, error => {
    $('locationState').textContent = error.code === 1 ? 'Permiso denegado' : 'Sin señal GPS';
  }, {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
}

function requestHelp() {
  const phone = $('contactPhone').value.trim();
  const name = $('driverName').value.trim() || 'Conductor';
  const posText = $('locationState').textContent;
  const url = $('mapLink').href;
  const message = encodeURIComponent(`[SIMULACRO VigIA4I] ${name} solicita apoyo. Ubicación: ${url && url !== location.href ? url : posText}`);
  logEvent('Solicitud manual de apoyo preparada; confirma antes de enviar.');
  if (phone) {
    const smsUrl = `sms:${phone.replace(/[^+\d]/g, '')}?body=${message}`;
    window.location.href = smsUrl;
  } else {
    showAlert('Agrega un contacto de apoyo para preparar un SMS.', 'caution');
  }
}

function callContact() {
  const phone = $('contactPhone').value.trim();
  if (!phone) { showAlert('Agrega un contacto de apoyo antes de llamar.', 'caution'); return; }
  logEvent('Se abrió el marcador para que confirmes la llamada al contacto.');
  window.location.href = `tel:${phone.replace(/[^+\d]/g, '')}`;
}

function stopMonitoring() {
  state.running = false;
  cancelAnimationFrame(state.raf);
  if (state.watcher !== null) navigator.geolocation?.clearWatch(state.watcher);
  state.watcher = null;
  if (state.recognition) { state.recognition.onend = null; try { state.recognition.stop(); } catch {} }
  state.recognition = null;
  state.videoStream?.getTracks().forEach(t => t.stop());
  state.micStream?.getTracks().forEach(t => t.stop());
  state.videoStream = state.micStream = null;
  state.landmarker?.close();
  state.landmarker = null;
  $('video').srcObject = null;
  $('videoPlaceholder').classList.remove('hidden');
  $('monitor').classList.add('hidden');
  $('welcome').classList.remove('hidden');
  $('statusDot').className = 'status-dot';
  $('alertBox').classList.add('hidden');
  $('statusTitle').textContent = 'Esperando cámara';
  $('faceState').textContent = 'Análisis facial no iniciado';
  $('earValue').textContent = 'EAR: —';
}

$('allowSensorsBtn').addEventListener('click', authorizeSensors);
$('denySensorsBtn').addEventListener('click', skipSensors);
$('startBtn').addEventListener('click', startMonitoring);
$('permissionsBtn').addEventListener('click', () => $('permissionDialog').showModal());
$('helpBtn').addEventListener('click', requestHelp);
$('callBtn').addEventListener('click', callContact);
$('stopBtn').addEventListener('click', stopMonitoring);
$('driverName').addEventListener('change', save);
$('contactPhone').addEventListener('change', save);

let installPrompt;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault(); installPrompt = event; $('installBtn').classList.remove('hidden');
});
$('installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('installBtn').classList.add('hidden');
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('No se registró el modo offline:', error));
}
startSplash();
