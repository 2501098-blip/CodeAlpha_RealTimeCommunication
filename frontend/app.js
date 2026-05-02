// ── Config ───────────────────────────────────────────────────────────────────
const token = localStorage.getItem('token');
const user = JSON.parse(localStorage.getItem('user') || '{}');

if (!token) window.location.href = 'login.html';

// ── Init ─────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('navUserName').textContent = `👤 ${user.name}`;
  loadRooms();
  setupModals();

  document.getElementById('logoutBtn').addEventListener('click', () => {
    localStorage.clear();
    window.location.href = 'login.html';
  });
});

// ── Load Rooms ────────────────────────────────────────────────────────────────
async function loadRooms() {
  const grid = document.getElementById('roomsGrid');
  grid.innerHTML = '<div class="loading">Loading rooms...</div>';

  const rooms = await apiFetch('/api/rooms');
  if (!rooms.length) {
    grid.innerHTML = '<div class="loading">No active rooms. Create one!</div>';
    return;
  }

  grid.innerHTML = rooms.map(room => `
    <div class="room-card" onclick="enterRoom('${room.roomId}', '${room.name}', ${!!room.password})">
      <div class="room-card-name">📡 ${room.name}</div>
      <div class="room-card-id">${room.roomId}</div>
      <div class="room-card-meta">
        <div class="room-participants">
          👥 ${room.participants.length} participant${room.participants.length !== 1 ? 's' : ''}
        </div>
        <span>${room.password ? '🔒 Private' : '🌐 Public'}</span>
      </div>
    </div>`).join('');
}

// ── Enter Room ────────────────────────────────────────────────────────────────
function enterRoom(roomId, roomName, hasPassword) {
  if (hasPassword) {
    const password = prompt(`Enter password for "${roomName}":`);
    if (password === null) return;
    joinRoom(roomId, password);
  } else {
    window.location.href = `room.html?roomId=${roomId}&roomName=${encodeURIComponent(roomName)}`;
  }
}

async function joinRoom(roomId, password = '') {
  const res = await apiFetch('/api/rooms/join', 'POST', { roomId, password });
  if (res.roomId) {
    window.location.href = `room.html?roomId=${res.roomId}&roomName=${encodeURIComponent(res.name)}`;
  } else {
    alert(res.message || 'Could not join room');
  }
}

// ── Modals ────────────────────────────────────────────────────────────────────
function setupModals() {
  // Create Room
  document.getElementById('createRoomBtn').addEventListener('click', () => {
    document.getElementById('createModal').classList.remove('hidden');
  });

  document.getElementById('cancelCreate').addEventListener('click', () => {
    document.getElementById('createModal').classList.add('hidden');
  });

  document.getElementById('confirmCreate').addEventListener('click', async () => {
    const name = document.getElementById('roomName').value.trim();
    const password = document.getElementById('roomPassword').value;
    if (!name) return;

    const room = await apiFetch('/api/rooms', 'POST', { name, password });
    document.getElementById('createModal').classList.add('hidden');
    document.getElementById('roomName').value = '';
    document.getElementById('roomPassword').value = '';

    window.location.href = `room.html?roomId=${room.roomId}&roomName=${encodeURIComponent(room.name)}`;
  });

  // Join Room
  document.getElementById('joinRoomBtn').addEventListener('click', () => {
    document.getElementById('joinModal').classList.remove('hidden');
  });

  document.getElementById('cancelJoin').addEventListener('click', () => {
    document.getElementById('joinModal').classList.add('hidden');
  });

  document.getElementById('confirmJoin').addEventListener('click', async () => {
    const roomId = document.getElementById('joinRoomId').value.trim().toUpperCase();
    const password = document.getElementById('joinPassword').value;
    const errEl = document.getElementById('joinError');

    if (!roomId) return;

    const res = await apiFetch('/api/rooms/join', 'POST', { roomId, password });
    if (res.roomId) {
      window.location.href = `room.html?roomId=${res.roomId}&roomName=${encodeURIComponent(res.name)}`;
    } else {
      errEl.textContent = res.message || 'Could not join room';
      errEl.classList.remove('hidden');
    }
  });
}

// ── Helper ────────────────────────────────────────────────────────────────────
async function apiFetch(endpoint, method = 'GET', body = null) {
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(endpoint, opts);
  return res.json();
}