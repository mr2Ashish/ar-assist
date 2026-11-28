const GAS_URL = 'https://script.google.com/macros/s/AKfycbyFVM6FNrAoGDDTCsYIuwRDNL8WXjahFViem9-zz1_zDyMXio47oN-77e1YRj-y6WLgNg/exec';

// Add your free Metered.ca TURN credentials here for 4G/5G reliability
const ICE_CONFIG = const iceServers = [
  {
    urls: "stun:stun.relay.metered.ca:80",
  },
  {
    urls: "turn:global.relay.metered.ca:80",
    username: "90217c3ec1a893aec7e80db4",
    credential: "rE8LG/PqI9CFL0a8",
  },
  {
    urls: "turn:global.relay.metered.ca:80?transport=tcp",
    username: "90217c3ec1a893aec7e80db4",
    credential: "rE8LG/PqI9CFL0a8",
  },
  {
    urls: "turn:global.relay.metered.ca:443",
    username: "90217c3ec1a893aec7e80db4",
    credential: "rE8LG/PqI9CFL0a8",
  },
  {
    urls: "turns:global.relay.metered.ca:443?transport=tcp",
    username: "90217c3ec1a893aec7e80db4",
    credential: "rE8LG/PqI9CFL0a8",
  },
];

let role = 'tech';
let peer, dataConn, localStream, currentSessionId = '', currentRoom = '';
let activeTool = 'arrow', pinCount = 1, isFrozen = false, torchOn = false;
let drawing = false, startPt = null;

const video = document.getElementById('videoFeed');
const freezeCanvas = document.getElementById('freezeCanvas');
const arCanvas = document.getElementById('arCanvas');
const arCtx = arCanvas.getContext('2d');
const eplanImg = document.getElementById('eplanOverlay');

// Auto-fill asset ID or room code from QR/WhatsApp URL parameters
window.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('asset')) document.getElementById('assetId').value = params.get('asset');
  if (params.get('room')) {
    setRole('eng');
    document.getElementById('joinRoomCode').value = params.get('room');
  }
  resizeCanvases();
});
window.addEventListener('resize', resizeCanvases);

function resizeCanvases() {
  const rect = document.getElementById('stageWrap').getBoundingClientRect();
  arCanvas.width = freezeCanvas.width = rect.width || 960;
  arCanvas.height = freezeCanvas.height = rect.height || 540;
}

function setRole(selected) {
  role = selected;
  document.getElementById('techForm').classList.toggle('hidden', selected !== 'tech');
  document.getElementById('engForm').classList.toggle('hidden', selected !== 'eng');
  document.getElementById('btnModeTech').className = selected === 'tech' ? '' : 'sec';
  document.getElementById('btnModeEng').className = selected === 'eng' ? '' : 'sec';
}

// 1. SITE ELECTRICIAN FLOW
async function startElectricianSession() {
  const clientId = document.getElementById('clientId').value.trim();
  const pin = document.getElementById('clientPin').value.trim();
  if (!clientId || !pin) return alert('Enter Client ID and AMC PIN.');

  setStatus('Verifying AMC Subscription...');
  const vRes = await fetch(`${GAS_URL}?action=verifyClient&clientId=${encodeURIComponent(clientId)}&pin=${encodeURIComponent(pin)}`).then(r => r.json());
  if (!vRes.ok) return alert(vRes.error);

  // Start rear camera + audio
  localStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: true
  });
  video.srcObject = localStream;
  video.muted = true; // prevent local echo

  currentRoom = 'ARY-' + Math.floor(1000 + Math.random() * 9000);
  peer = new Peer(currentRoom, { config: ICE_CONFIG });

  peer.on('open', async () => {
    document.getElementById('setupCard').classList.add('hidden');
    document.getElementById('roomBanner').classList.remove('hidden');
    document.getElementById('stageSection').classList.remove('hidden');
    document.getElementById('displayRoomCode').textContent = currentRoom;
    document.getElementById('hudLabel').textContent = `${vRes.companyName} | Waiting for Pune Engineer`;
    resizeCanvases();

    // Log session start in Google Sheets (text/plain avoids CORS preflight issues)
    const sRes = await fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'startSession',
        clientId,
        companyName: vRes.companyName,
        panelAssetId: document.getElementById('assetId').value,
        faultCategory: document.getElementById('faultCat').value,
        electricianName: document.getElementById('techName').value,
        roomCode: currentRoom
      })
    }).then(r => r.json());
    currentSessionId = sRes.sessionId || '';
    setStatus('Live — Ready for Engineer');
  });

  // Receive DataChannel (AR markers, torch, E-Plan) from Engineer
  peer.on('connection', conn => {
    dataConn = conn;
    dataConn.on('open', () => {
      // Send Session ID to engineer so engineer can close & log
      dataConn.send({ type: 'meta', sessionId: currentSessionId });
    });
    dataConn.on('data', handleIncomingAR);
  });

  // Answer Engineer's call with our live rear camera stream
  peer.on('call', call => {
    call.answer(localStream);
    document.getElementById('hudLabel').textContent = 'Connected to Aryavarta Engineer (Pune)';
    setStatus('Engineer Connected');
  });
}

// 2. PUNE ENGINEER FLOW
async function joinAsEngineer() {
  const room = document.getElementById('joinRoomCode').value.trim().toUpperCase();
  if (!room) return alert('Enter the Electrician Room Code.');

  // Load E-Plan snippets from Google Sheets
  const dRes = await fetch(`${GAS_URL}?action=getDrawings`).then(r => r.json());
  if (dRes.ok) {
    const sel = document.getElementById('eplanSelect');
    dRes.drawings.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.url;
      opt.textContent = `[${d.panelType}] ${d.title}`;
      sel.appendChild(opt);
    });
  }

  // Engineer joins with audio only (no video needed from Pune)
  const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  peer = new Peer(undefined, { config: ICE_CONFIG });

  peer.on('open', () => {
    dataConn = peer.connect(room);
    dataConn.on('data', msg => {
      if (msg.type === 'meta') currentSessionId = msg.sessionId;
    });

    const call = peer.call(room, audioStream);
    call.on('stream', remoteStream => {
      video.srcObject = remoteStream;
      document.getElementById('setupCard').classList.add('hidden');
      document.getElementById('roomBanner').classList.remove('hidden');
      document.getElementById('stageSection').classList.remove('hidden');
      document.getElementById('engToolbar').classList.remove('hidden');
      document.getElementById('displayRoomCode').textContent = room;
      document.getElementById('hudLabel').textContent = 'LIVE SITE FEED — Draw on screen to guide electrician';
      setStatus('Connected to Site');
      resizeCanvases();
    });
  });
}

// 3. SYNCHRONIZED AR DRAWING ENGINE (Normalized 0..1 Coordinates)
function getNormCoords(e) {
  const rect = arCanvas.getBoundingClientRect();
  const cx = e.touches ? e.touches[0].clientX : e.clientX;
  const cy = e.touches ? e.touches[0].clientY : e.clientY;
  return { x: (cx - rect.left) / rect.width, y: (cy - rect.top) / rect.height };
}

arCanvas.addEventListener('pointerdown', e => {
  if (role !== 'eng') return;
  drawing = true;
  startPt = getNormCoords(e);
  if (activeTool === 'pin') {
    const cmd = { type: 'pin', x: startPt.x, y: startPt.y, num: pinCount++, color: getColor() };
    renderAR(cmd);
    sendAR(cmd);
    drawing = false;
  }
});

arCanvas.addEventListener('pointermove', e => {
  if (!drawing || role !== 'eng' || activeTool !== 'free') return;
  const pt = getNormCoords(e);
  const cmd = { type: 'line', x1: startPt.x, y1: startPt.y, x2: pt.x, y2: pt.y, color: getColor() };
  renderAR(cmd);
  sendAR(cmd);
  startPt = pt;
});

arCanvas.addEventListener('pointerup', e => {
  if (!drawing || role !== 'eng') return;
  drawing = false;
  if (activeTool === 'arrow') {
    const endPt = getNormCoords(e);
    const cmd = { type: 'arrow', x1: startPt.x, y1: startPt.y, x2: endPt.x, y2: endPt.y, color: getColor() };
    renderAR(cmd);
    sendAR(cmd);
  }
});

function renderAR(cmd) {
  const w = arCanvas.width, h = arCanvas.height;
  arCtx.strokeStyle = cmd.color;
  arCtx.fillStyle = cmd.color;
  arCtx.lineWidth = 5;
  arCtx.lineCap = 'round';
  arCtx.shadowColor = cmd.color;
  arCtx.shadowBlur = 12;

  if (cmd.type === 'line') {
    arCtx.beginPath();
    arCtx.moveTo(cmd.x1 * w, cmd.y1 * h);
    arCtx.lineTo(cmd.x2 * w, cmd.y2 * h);
    arCtx.stroke();
  } else if (cmd.type === 'arrow') {
    const x1 = cmd.x1 * w, y1 = cmd.y1 * h, x2 = cmd.x2 * w, y2 = cmd.y2 * h;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    arCtx.beginPath();
    arCtx.moveTo(x1, y1);
    arCtx.lineTo(x2, y2);
    arCtx.stroke();
    arCtx.beginPath();
    arCtx.moveTo(x2, y2);
    arCtx.lineTo(x2 - 20 * Math.cos(angle - Math.PI / 6), y2 - 20 * Math.sin(angle - Math.PI / 6));
    arCtx.lineTo(x2 - 20 * Math.cos(angle + Math.PI / 6), y2 - 20 * Math.sin(angle + Math.PI / 6));
    arCtx.closePath();
    arCtx.fill();
  } else if (cmd.type === 'pin') {
    const x = cmd.x * w, y = cmd.y * h;
    arCtx.beginPath();
    arCtx.arc(x, y, 18, 0, Math.PI * 2);
    arCtx.fill();
    arCtx.shadowBlur = 0;
    arCtx.fillStyle = '#000';
    arCtx.font = 'bold 16px sans-serif';
    arCtx.textAlign = 'center';
    arCtx.textBaseline = 'middle';
    arCtx.fillText(cmd.num, x, y);
  }
}

function handleIncomingAR(cmd) {
  if (cmd.type === 'clear') return clearAR(false);
  if (cmd.type === 'freeze') return applyFreeze(cmd.state);
  if (cmd.type === 'eplan') return applyEplan(cmd.url, cmd.opacity);
  if (cmd.type === 'torch') return applyLocalTorch(cmd.state);
  renderAR(cmd);
}

// 4. FREEZE-FRAME, E-PLAN OVERLAY & REMOTE TORCH
function toggleFreeze() {
  isFrozen = !isFrozen;
  applyFreeze(isFrozen);
  sendAR({ type: 'freeze', state: isFrozen });
  document.getElementById('btnFreeze').textContent = isFrozen ? 'Unfreeze Live' : 'Freeze Frame';
}

function applyFreeze(state) {
  isFrozen = state;
  if (state) {
    freezeCanvas.getContext('2d').drawImage(video, 0, 0, freezeCanvas.width, freezeCanvas.height);
    freezeCanvas.style.display = 'block';
  } else {
    freezeCanvas.style.display = 'none';
  }
}

function pushEplanOverlay() {
  const url = document.getElementById('eplanSelect').value;
  const opacity = document.getElementById('eplanOpacity').value;
  applyEplan(url, opacity);
  sendAR({ type: 'eplan', url, opacity });
}

function applyEplan(url, opacity) {
  if (!url) { eplanImg.style.display = 'none'; return; }
  eplanImg.src = url;
  eplanImg.style.opacity = opacity;
  eplanImg.style.display = 'block';
}

function toggleRemoteTorch() {
  torchOn = !torchOn;
  sendAR({ type: 'torch', state: torchOn });
}

async function applyLocalTorch(state) {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  try { await track.applyConstraints({ advanced: [{ torch: state }] }); }
  catch (e) { console.warn('Torch unsupported on this device.'); }
}

function clearAR(broadcast) {
  arCtx.clearRect(0, 0, arCanvas.width, arCanvas.height);
  pinCount = 1;
  if (broadcast) sendAR({ type: 'clear' });
}

// 5. SNAPSHOT COMPOSITE & GOOGLE SHEETS LOGGING
function openCloseModal() {
  document.getElementById('closeCard').classList.remove('hidden');
}

async function submitCloseSession() {
  // Composite video + AR markers into a single PNG proof image
  const out = document.createElement('canvas');
  out.width = arCanvas.width;
  out.height = arCanvas.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(isFrozen ? freezeCanvas : video, 0, 0, out.width, out.height);
  ctx.drawImage(arCanvas, 0, 0, out.width, out.height);
  const snapshotBase64 = out.toDataURL('image/png', 0.85);

  setStatus('Saving snapshot & closing ticket...');
  const res = await fetch(GAS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'closeSession',
      sessionId: currentSessionId,
      engineerName: document.getElementById('engName').value || 'Pune Support',
      resolutionNotes: document.getElementById('resNotes').value,
      travelSaved: document.getElementById('travelSaved').value,
      snapshotBase64
    })
  }).then(r => r.json());

  if (res.ok) {
    alert(`Session closed (${res.durationMins} mins). Snapshot saved to Drive & logged in Google Sheets.`);
    location.reload();
  } else {
    alert('Error closing session: ' + res.error);
  }
}

function shareWhatsApp() {
  const link = `${location.origin}${location.pathname}?room=${currentRoom}`;
  window.open(`https://wa.me/?text=${encodeURIComponent('Aryavarta AR-Assist Live Support Room ' + currentRoom + ': ' + link)}`);
}

function setTool(t) { activeTool = t; }
function getColor() { return document.getElementById('drawColor').value; }
function sendAR(obj) { if (dataConn && dataConn.open) dataConn.send(obj); }
function setStatus(txt) { document.getElementById('connStatus').textContent = txt; }