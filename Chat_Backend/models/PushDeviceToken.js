import mongoose from 'mongoose';

const pushDeviceTokenSchema = new mongoose.Schema({
  userId: {type: String, required: true, index: true},
  token: {type: String, required: true, unique: true},
  platform: {type: String, enum: ['android'], default: 'android'},
  updatedAt: {type: Date, default: Date.now},
}, {versionKey: false});

pushDeviceTokenSchema.index({userId: 1, updatedAt: -1});

export default mongoose.model('PushDeviceToken', pushDeviceTokenSchema);
