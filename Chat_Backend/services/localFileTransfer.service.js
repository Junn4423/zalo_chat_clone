const onlineTransfers = new Map();
const TRANSFER_TTL_MS = 15 * 60 * 1000;

const attachmentList = fileMeta => [
  ...(fileMeta?.fileUrl && fileMeta.transferId ? [fileMeta] : []),
  ...(Array.isArray(fileMeta?.images) ? fileMeta.images : []),
].filter(item => item?.transferId && String(item.fileUrl || '').startsWith('mobilechat-file://'));

const keyFor = (messageId, recipientId) => `${String(messageId)}:${String(recipientId)}`;

export function registerOnlineLocalFileTransfers({messageId, roomId, senderId, recipientIds, fileMeta}) {
  const attachments = attachmentList(fileMeta);
  if (!attachments.length) return;
  for (const recipientId of recipientIds || []) {
    const key = keyFor(messageId, recipientId);
    const previous = onlineTransfers.get(key);
    if (previous?.timer) clearTimeout(previous.timer);
    const session = {
      messageId: String(messageId),
      roomId: String(roomId),
      senderId: String(senderId),
      recipientId: String(recipientId),
      attachments: new Map(attachments.map(item => [String(item.transferId), item])),
      timer: null,
    };
    session.timer = setTimeout(() => onlineTransfers.delete(key), TRANSFER_TTL_MS);
    session.timer.unref?.();
    onlineTransfers.set(key, session);
  }
}

export function getOnlineLocalFileTransfer({messageId, roomId, senderId, recipientId, transferId}) {
  const key = keyFor(messageId, recipientId);
  const session = onlineTransfers.get(key);
  if (!session || session.roomId !== String(roomId) || (senderId && session.senderId !== String(senderId))) return null;
  const attachment = session.attachments.get(String(transferId));
  return attachment ? {session, attachment} : null;
}

export function listOnlineLocalFileTransfers(senderId) {
  const normalizedSenderId = String(senderId || '');
  return Array.from(onlineTransfers.values())
    .filter(session => session.senderId === normalizedSenderId)
    .flatMap(session => Array.from(session.attachments.values(), attachment => ({
      messageId: session.messageId,
      roomId: session.roomId,
      senderId: session.senderId,
      recipientId: session.recipientId,
      attachment,
    })));
}

export function completeOnlineLocalFileTransfer({messageId, recipientId, transferId}) {
  const key = keyFor(messageId, recipientId);
  const session = onlineTransfers.get(key);
  if (!session) return;
  session.attachments.delete(String(transferId));
  if (session.attachments.size > 0) return;
  clearTimeout(session.timer);
  onlineTransfers.delete(key);
}
