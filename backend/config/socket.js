const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Room = require('../models/Room');

module.exports = function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] }
  });

  // Online users track karna
  const onlineUsers = new Map(); // userId -> socketId
  const roomPeers = new Map();   // roomId -> Set of socketIds

  // ── Auth Middleware ──────────────────────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('No token'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('-password');
      if (!user) return next(new Error('User not found'));
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Auth failed'));
    }
  });

  // ── Connection ───────────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    const userId = socket.user._id.toString();
    onlineUsers.set(userId, socket.id);
    console.log(`🟢 ${socket.user.name} connected`);

    // Update user status online
    User.findByIdAndUpdate(userId, { status: 'online' }).exec();

    // ── Join Room ──────────────────────────────────────────────────────────
    socket.on('room:join', async ({ roomId }) => {
      socket.join(roomId);

      if (!roomPeers.has(roomId)) roomPeers.set(roomId, new Set());
      roomPeers.get(roomId).add(socket.id);

      // Tell existing peers about new user
      socket.to(roomId).emit('peer:joined', {
        socketId: socket.id,
        userId,
        userName: socket.user.name
      });

      // Send existing peers list to new user
      const peers = [...(roomPeers.get(roomId) || [])].filter(id => id !== socket.id);
      socket.emit('room:peers', { peers });

      // System message
      const systemMsg = {
        type: 'system',
        content: `${socket.user.name} joined the room`,
        createdAt: new Date()
      };
      io.to(roomId).emit('chat:message', systemMsg);

      // Save to DB
      await Room.findOneAndUpdate(
        { roomId },
        { $push: { messages: systemMsg } }
      );

      console.log(`${socket.user.name} joined room ${roomId}`);
    });

    // ── WebRTC Signaling ───────────────────────────────────────────────────
    socket.on('webrtc:offer', ({ offer, to }) => {
      io.to(to).emit('webrtc:offer', { offer, from: socket.id });
    });

    socket.on('webrtc:answer', ({ answer, to }) => {
      io.to(to).emit('webrtc:answer', { answer, from: socket.id });
    });

    socket.on('webrtc:ice', ({ candidate, to }) => {
      io.to(to).emit('webrtc:ice', { candidate, from: socket.id });
    });

    // ── Screen Share ───────────────────────────────────────────────────────
    socket.on('screen:start', ({ roomId }) => {
      socket.to(roomId).emit('screen:started', {
        socketId: socket.id,
        userName: socket.user.name
      });
    });

    socket.on('screen:stop', ({ roomId }) => {
      socket.to(roomId).emit('screen:stopped', { socketId: socket.id });
    });

    // ── Chat ───────────────────────────────────────────────────────────────
    socket.on('chat:send', async ({ roomId, content, type, fileUrl, fileName }) => {
      const message = {
        sender: userId,
        senderName: socket.user.name,
        type: type || 'text',
        content,
        fileUrl: fileUrl || '',
        fileName: fileName || '',
        createdAt: new Date()
      };

      io.to(roomId).emit('chat:message', message);

      await Room.findOneAndUpdate(
        { roomId },
        { $push: { messages: message } }
      );
    });

    // ── Whiteboard ─────────────────────────────────────────────────────────
    socket.on('whiteboard:draw', ({ roomId, data }) => {
      socket.to(roomId).emit('whiteboard:draw', data);
    });

    socket.on('whiteboard:clear', ({ roomId }) => {
      io.to(roomId).emit('whiteboard:clear');
    });

    // ── Leave Room ─────────────────────────────────────────────────────────
    socket.on('room:leave', ({ roomId }) => {
      socket.leave(roomId);
      const peers = roomPeers.get(roomId);
      if (peers) peers.delete(socket.id);
      socket.to(roomId).emit('peer:left', { socketId: socket.id });
    });

    // ── Disconnect ─────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      onlineUsers.delete(userId);
      User.findByIdAndUpdate(userId, { status: 'offline' }).exec();

      // Remove from all rooms
      roomPeers.forEach((peers, roomId) => {
        if (peers.has(socket.id)) {
          peers.delete(socket.id);
          socket.to(roomId).emit('peer:left', { socketId: socket.id });
        }
      });

      console.log(`🔴 ${socket.user.name} disconnected`);
    });
  });

  return { io };
};