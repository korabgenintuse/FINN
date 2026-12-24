import { $, api, logout } from '/api.js';

// A card has to be out of view this long before the camera counts it again.
const CARD_GONE_MS = 1500;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let camera = null;
let busy = false;
let inView = { barcode: null, seenAt: 0 };

function show(state, title, detail = '') {
  const strong = document.createElement('strong');
  strong.textContent = title;
  $('result').className = `result ${state}`;
  $('result').replaceChildren(strong, detail);
}

async function scan(barcode) {
  if (busy) return;
  busy = true;
  const kind = document.querySelector('[name=kind]:checked').value;
  try {
    const { name, change, points } = await api('scan', { barcode, kind });
    if (kind === 'coffee') show('coffee', `Give ${name} a free coffee`, `${points} points left`);
    else show('ok', `+${change} points for ${name}`, `${points} points in total`);
    navigator.vibrate?.(100);
    // Go back to the everyday action, so the next customer is not charged by mistake.
    document.querySelector('[value=earn]').checked = true;
  } catch (err) {
    if (err.status === 401) return location.replace('/');
    show('bad', err.message, err.data?.points === undefined ? '' : `${err.data.points} points`);
  } finally {
    busy = false;
  }
}

async function readBarcode(video, canvas) {
  if (!video.videoWidth) return null;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(video, 0, 0);
  const found = await ZXingWASM.readBarcodes(
    context.getImageData(0, 0, canvas.width, canvas.height),
    { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 1 },
  );
  // Ignore anything that is not shaped like a Finn card, such as product barcodes.
  return found.find(({ text }) => /^\d{12}$/.test(text))?.text ?? null;
}

async function watch(stream) {
  const canvas = document.createElement('canvas');
  while (camera === stream) {
    const barcode = await readBarcode($('video'), canvas);
    if (barcode && camera === stream) {
      const isNew = barcode !== inView.barcode || Date.now() - inView.seenAt > CARD_GONE_MS;
      inView = { barcode, seenAt: Date.now() };
      if (isNew) {
        await scan(barcode);
        inView.seenAt = Date.now();
      }
    }
    await wait(120);
  }
}

async function startCamera() {
  $('camera-toggle').disabled = true;
  let stream;
  try {
    await ZXingWASM.prepareZXingModule({
      overrides: { locateFile: () => '/vendor/scanner.wasm' },
      fireImmediately: true,
    });
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    $('camera').hidden = false;
    $('video').srcObject = stream;
    await $('video').play();
    camera = stream;
    $('camera-toggle').textContent = 'Stop camera';
    watch(stream).catch(cameraFailed);
  } catch (err) {
    stream?.getTracks().forEach((track) => track.stop());
    cameraFailed(err);
  } finally {
    $('camera-toggle').disabled = false;
  }
}

function cameraFailed(err) {
  console.error(err);
  stopCamera();
  show('bad', 'The camera could not start.', 'Allow camera access for this site, or type the number below.');
}

function stopCamera() {
  camera?.getTracks().forEach((track) => track.stop());
  camera = null;
  $('video').srcObject = null;
  $('camera').hidden = true;
  $('camera-toggle').textContent = 'Start camera';
}

$('camera-toggle').addEventListener('click', () => (camera ? stopCamera() : startCamera()));
// Choosing another action is a clear request to scan the card in view again.
for (const input of document.querySelectorAll('[name=kind]')) {
  input.addEventListener('change', () => { inView.barcode = null; });
}
$('manual').addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = $('code').value;
  $('code').value = '';
  await scan(code);
  $('code').focus();
});
$('logout').addEventListener('click', logout);

try {
  const me = await api('me');
  if (me.role !== 'worker') location.replace('/');
  else {
    $('earn-points').textContent = me.pointsPerScan;
    $('scan-page').hidden = false;
  }
} catch (err) {
  if (err.status === 401) location.replace('/');
  else $('page-error').textContent = err.message;
}
