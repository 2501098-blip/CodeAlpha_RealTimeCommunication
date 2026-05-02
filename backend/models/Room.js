const mongoose = require('mongoose');

const MessageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  senderName: String,
  type: { 
    type: String, 
    enum: ['text', 'file', 'system'], 
    default: 'text' 
  },
  content: { type: String, required: true },
  fileUrl: { type: String, default: '' },
  fileName: { type: String, default: '' }
}, { timestamps: true });

const RoomSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  roomId: { type: String, required: true, unique: true },
  host: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  participants: [{ 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User' 
  }],
  messages: [MessageSchema],
  isActive: { type: Boolean, default: true },
  password: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('Room', RoomSchema);