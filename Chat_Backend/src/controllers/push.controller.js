import PushDeviceToken from '../../models/PushDeviceToken.js';

const validToken = value => typeof value === 'string' && value.length >= 32 && value.length <= 4096;

export const registerPushToken = async (req, res) => {
  const token = req.body?.token;
  if (!validToken(token)) return res.status(400).json({error: 'FCM token không hợp lệ'});
  try {
    await PushDeviceToken.updateOne(
      {token},
      {$set: {userId: String(req.userId), token, platform: 'android', updatedAt: new Date()}},
      {upsert: true},
    );
    return res.json({success: true});
  } catch {
    return res.status(500).json({error: 'Không thể đăng ký thông báo cuộc gọi'});
  }
};

export const unregisterPushToken = async (req, res) => {
  const token = req.body?.token;
  if (!validToken(token)) return res.status(400).json({error: 'FCM token không hợp lệ'});
  try {
    await PushDeviceToken.deleteOne({userId: String(req.userId), token});
    return res.json({success: true});
  } catch {
    return res.status(500).json({error: 'Không thể hủy đăng ký thông báo cuộc gọi'});
  }
};
