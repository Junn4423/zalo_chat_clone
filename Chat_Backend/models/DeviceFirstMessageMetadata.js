import mongoose from 'mongoose';

const deviceFirstMessageMetadataSchema = new mongoose.Schema({
  _id: {type: mongoose.Schema.Types.ObjectId},
  roomId: {type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true},
  userId: {type: String, required: true, index: true},
  timestamp: {type: Date, required: true},
  createdAt: {type: Date, required: true},
  expiresAt: {type: Date, required: true},
  deletedAt: {type: Date, default: null},
}, {versionKey: false, collection: 'device_first_message_metadata'});

deviceFirstMessageMetadataSchema.index({expiresAt: 1}, {expireAfterSeconds: 0});
deviceFirstMessageMetadataSchema.index({roomId: 1, timestamp: -1});

export default mongoose.model('DeviceFirstMessageMetadata', deviceFirstMessageMetadataSchema);
