// ── Config ───────────────────────────────────────────────────────────────────
const token = localStorage.getItem('token');
const user = JSON.parse(localStorage.getItem('user') || '{}');
const params = new URLSearchParams(window.location.search);
const roomId = params.get('roomId');
const roomName = params.get('roomName');

if (!token || !roomId) window.location.href = 'index.html';

// ── State ─────────────────────────────────────────────────────────────────────
let socket = null;
let localStream = null;
let screenStream = null;
let peers = {};           // socketId -> RTCPeerConnection
let micOn = true;
let camOn = true;
let isScreenSharing = false;

const iceConfig = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

// ── Init ─────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('roomNameDisplay').textContent = decodeURIComponent(roomName);
  document.getElementById('roomIdDisplay').textContent = roomId;
  document.getElementById('localLabel').textContent = user.name || 'You';

  await startLocalMedia();
  connectSocket();
  setupControls();
  setupChat();
  setupWhiteboard();
  loadMessages();
});

// ── Local Media ───────────────────────────────────────────────────────────────
async function startLocalMedia() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    document.getElementById('localVideo').srcObject = localStream;
  } catch (err) {
    console.warn('Camera/mic not available:', err);
    localStream = new MediaStream();
  }
}

// ── Socket ────────────────────────────────────────────────────────────────────
function connectSocket() {
  socket = io({ auth: { token } });

  socket.on('connect', () => {
    socket.emit('room:join', { roomId });
  });

  // Existing peers when joining
  socket.on('room:peers', ({ peers: existingPeers }) => {
    existingPeers.forEach(peerId => createPeerConnection(peerId, true));
  });

  // New peer joined
  socket.on('peer:joined', ({ socketId, userName }) => {
    createPeerConnection(socketId, false);
    addRemoteVideo(socketId, userName);
  });

  // WebRTC Signaling
  socket.on('webrtc:offer', async ({ offer, from }) => {
    const pc = getOrCreatePeer(from);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('webrtc:answer', { answer, to: from });
  });

  socket.on('webrtc:answer', async ({ answer, from }) => {
    const pc = peers[from];
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
  });

  socket.on('webrtc:ice', async ({ candidate, from }) => {
    const pc = peers[from];
    if (pc) await pc.addIceCandidate(new RTCIceCandidate(candidate));
  });

  // Peer left
  socket.on('peer:left', ({ socketId }) => {
    if (peers[socketId]) {
      peers[socketId].close();
      delete peers[socketId];
    }
    const wrapper = document.getElementById(`video-${socketId}`);
    if (wrapper) wrapper.remove();
  });

  // Chat
  socket.on('chat:message', (msg) => appendMessage(msg));

  // Screen share
  socket.on('screen:started', ({ userName }) => {
    showToast(`${userName} started screen sharing 🖥️`);
  });
  socket.on('screen:stopped', () => {
    showToast('Screen sharing stopped');
  });

  // Whiteboard
  socket.on('whiteboard:draw', (data) => drawOnCanvas(data));
  socket.on('whiteboard:clear', () => {
    const canvas = document.getElementById('whiteboardCanvas');
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  });
}

// ── WebRTC ────────────────────────────────────────────────────────────────────
function createPeerConnection(peerId, isInitiator) {
  const pc = new RTCPeerConnection(iceConfig);
  peers[peerId] = pc;

  // Add local tracks
  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  // ICE candidates
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) socket.emit('webrtc:ice', { candidate, to: peerId });
  };

  // Remote stream
  pc.ontrack = ({ streams }) => {
    let wrapper = document.getElementById(`video-${peerId}`);
    if (!wrapper) {
      wrapper = addRemoteVideo(peerId, 'Participant');
    }
    wrapper.querySelector('video').srcObject = streams[0];
  };

  if (isInitiator) {
    pc.createOffer().then(offer => {
      pc.setLocalDescription(offer);
      socket.emit('webrtc:offer', { offer, to: peerId });
    });
  }

  return pc;
}

function getOrCreatePeer(peerId) {
  if (!peers[peerId]) createPeerConnection(peerId, false);
  return peers[peerId];
}

function addRemoteVideo(socketId, userName) {
  const grid = document.getElementById('videoGrid');
  const wrapper = document.createElement('div');
  wrapper.className = 'video-wrapper';
  wrapper.id = `video-${socketId}`;
  wrapper.innerHTML = `
    <video autoplay playsinline></video>
    <span class="video-label">${userName}</span>`;
  grid.appendChild(wrapper);
  return wrapper;
}

// ── Controls ──────────────────────────────────────────────────────────────────
function setupControls() {
  // Mic
  document.getElementById('micBtn').addEventListener('click', () => {
    micOn = !micOn;
    localStream.getAudioTracks().forEach(t => t.enabled = micOn);
    document.getElementById('micBtn').textContent = micOn ? '🎤' : '🔇';
    document.getElementById('micBtn').classList.toggle('off', !micOn);
  });

  // Camera
  document.getElementById('camBtn').addEventListener('click', () => {
    camOn = !camOn;
    localStream.getVideoTracks().forEach(t => t.enabled = camOn);
    document.getElementById('camBtn').textContent = camOn ? '📹' : '📷';
    document.getElementById('camBtn').classList.toggle('off', !camOn);
  });

  // Screen Share
  document.getElementById('screenBtn').addEventListener('click', async () => {
    if (!isScreenSharing) {
      try {
        screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = screenStream.getVideoTracks()[0];

        // Replace video track in all peers
        Object.values(peers).forEach(pc => {
          const sender = pc.getSenders().find(s => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(screenTrack);
        });

        document.getElementById('localVideo').srcObject = screenStream;
        document.getElementById('screenBtn').classList.add('active');
        isScreenSharing = true;
        socket.emit('screen:start', { roomId });

        screenTrack.onended = stopScreenShare;
      } catch (err) {
        console.warn('Screen share cancelled');
      }
    } else {
      stopScreenShare();
    }
  });

  // Chat Tab
  document.getElementById('chatTabBtn').addEventListener('click', () => {
    document.getElementById('chatTab').classList.remove('hidden');
    document.getElementById('whiteboardTab').classList.add('hidden');
    document.getElementById('chatTabBtn').classList.add('active-tab');
    document.getElementById('whiteboardTabBtn').classList.remove('active-tab');
  });

  // Whiteboard Tab
  document.getElementById('whiteboardTabBtn').addEventListener('click', () => {
    document.getElementById('whiteboardTab').classList.remove('hidden');
    document.getElementById('chatTab').classList.add('hidden');
    document.getElementById('whiteboardTabBtn').classList.add('active-tab');
    document.getElementById('chatTabBtn').classList.remove('active-tab');
    resizeCanvas();
  });

  // Leave
  document.getElementById('leaveBtn').addEventListener('click', leaveRoom);
  document.getElementById('endBtn').addEventListener('click', leaveRoom);
}

function stopScreenShare() {
  isScreenSharing = false;
  screenStream?.getTracks().forEach(t => t.stop());
  document.getElementById('localVideo').srcObject = localStream;
  document.getElementById('screenBtn').classList.remove('active');
  socket.emit('screen:stop', { roomId });

  // Restore camera track
  const camTrack = localStream.getVideoTracks()[0];
  Object.values(peers).forEach(pc => {
    const sender = pc.getSenders().find(s => s.track?.kind === 'video');
    if (sender && camTrack) sender.replaceTrack(camTrack);
  });
}

function leaveRoom() {
  socket?.emit('room:leave', { roomId });
  localStream?.getTracks().forEach(t => t.stop());
  screenStream?.getTracks().forEach(t => t.stop());
  Object.values(peers).forEach(pc => pc.close());
  window.location.href = 'index.html';
}

// ── Chat ──────────────────────────────────────────────────────────────────────
function setupChat() {
  document.getElementById('sendBtn').addEventListener('click', sendMessage);
  document.getElementById('chatInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') sendMessage();
  });

  // File upload
  document.getElementById('fileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`/api/rooms/${roomId}/file`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });
    const data = await res.json();

    socket.emit('chat:send', {
      roomId,
      content: file.name,
      type: 'file',
      fileUrl: data.fileUrl,
      fileName: file.name
    });
  });
}

function sendMessage() {
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('chat:send', { roomId, content: text, type: 'text' });
  input.value = '';
}

async function loadMessages() {
  const messages = await fetch(`/api/rooms/${roomId}/messages`, {
    headers: { Authorization: `Bearer ${token}` }
  }).then(r => r.json());
  messages.forEach(m => appendMessage(m));
}

function appendMessage(msg) {
  const container = document.getElementById('messages');
  const div = document.createElement('div');

  if (msg.type === 'system') {
    div.className = 'msg system';
    div.textContent = msg.content;
  } else if (msg.type === 'file') {
    div.className = `msg ${msg.senderName === user.name ? 'mine' : 'theirs'}`;
    div.innerHTML = `
      <div class="msg-sender">${msg.senderName}</div>
      <a class="msg-file" href="${msg.fileUrl}" target="_blank">📎 ${msg.fileName}</a>`;
  } else {
    div.className = `msg ${msg.senderName === user.name ? 'mine' : 'theirs'}`;
    div.innerHTML = `
      <div class="msg-sender">${msg.senderName}</div>
      <div>${msg.content}</div>`;
  }

  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

// ── Whiteboard ────────────────────────────────────────────────────────────────
function setupWhiteboard() {
  const canvas = document.getElementById('whiteboardCanvas');
  const ctx = canvas.getContext('2d');
  let drawing = false;
  let lastX = 0, lastY = 0;

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  canvas.addEventListener('mousedown', (e) => {
    drawing = true;
    [lastX, lastY] = [e.offsetX, e.offsetY];
  });

  canvas.addEventListener('mousemove', (e) => {
    if (!drawing) return;
    const color = document.getElementById('colorPicker').value;
    const size = document.getElementById('brushSize').value;

    drawLine(ctx, lastX, lastY, e.offsetX, e.offsetY, color, size);
    socket.emit('whiteboard:draw', {
      x1: lastX, y1: lastY,
      x2: e.offsetX, y2: e.offsetY,
      color, size
    });
    [lastX, lastY] = [e.offsetX, e.offsetY];
  });

  canvas.addEventListener('mouseup', () => drawing = false);
  canvas.addEventListener('mouseleave', () => drawing = false);

  document.getElementById('clearBoard').addEventListener('click', () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    socket.emit('whiteboard:clear', { roomId });
  });
}

function drawOnCanvas({ x1, y1, x2, y2, color, size }) {
  const canvas = document.getElementById('whiteboardCanvas');
  drawLine(canvas.getContext('2d'), x1, y1, x2, y2, color, size);
}

function drawLine(ctx, x1, y1, x2, y2, color, size) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function resizeCanvas() {
  const canvas = document.getElementById('whiteboardCanvas');
  const parent = canvas.parentElement;
  canvas.width = parent.clientWidth;
  canvas.height = parent.clientHeight - 50;
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(message) {
  const toast = document.createElement('div');
  toast.style.cssText = `
    position:fixed; bottom:1.5rem; right:1.5rem;
    background:var(--surface2); border:1px solid var(--border);
    border-left:4px solid var(--accent); border-radius:10px;
    padding:0.8rem 1.2rem; font-size:0.85rem;
    box-shadow:0 4px 20px rgba(0,0,0,0.3);
    animation:slideIn 0.3s ease; z-index:999;`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}