const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const Room = require('../models/Room');
const { protect } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');

// File upload setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } }); // 10MB

// GET /api/rooms — saare active rooms
router.get('/', protect, async (req, res) => {
  try {
    const rooms = await Room.find({ isActive: true })
      .populate('host', 'name email')
      .populate('participants', 'name email')
      .select('-messages');
    res.json(rooms);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/rooms — naya room banao
router.post('/', protect, async (req, res) => {
  try {
    const { name, password } = req.body;
    const roomId = uuidv4().substring(0, 8).toUpperCase();

    const room = await Room.create({
      name,
      roomId,
      password: password || '',
      host: req.user._id,
      participants: [req.user._id]
    });

    res.status(201).json(room);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/rooms/join — room join karo
router.post('/join', protect, async (req, res) => {
  try {
    const { roomId, password } = req.body;
    const room = await Room.findOne({ roomId });

    if (!room) return res.status(404).json({ message: 'Room not found' });
    if (room.password && room.password !== password)
      return res.status(401).json({ message: 'Wrong password' });

    if (!room.participants.includes(req.user._id)) {
      room.participants.push(req.user._id);
      await room.save();
    }

    res.json(room);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET /api/rooms/:roomId/messages — chat history
router.get('/:roomId/messages', protect, async (req, res) => {
  try {
    const room = await Room.findOne({ roomId: req.params.roomId });
    if (!room) return res.status(404).json({ message: 'Room not found' });
    res.json(room.messages);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/rooms/:roomId/file — file upload
router.post('/:roomId/file', protect, upload.single('file'), async (req, res) => {
  try {
    const fileUrl = `/uploads/${req.file.filename}`;
    res.json({ fileUrl, fileName: req.file.originalname });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;