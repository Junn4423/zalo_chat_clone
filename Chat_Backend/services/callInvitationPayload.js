export function buildPendingCallInvite(call, room, userById) {
  const callerId = String(call.caller || '');
  const activeMemberIds = Array.isArray(call.activeMemberIds) && call.activeMemberIds.length
    ? call.activeMemberIds.map(String)
    : [callerId];
  const participants = [...new Set(activeMemberIds)].map(id => ({
    id,
    name: userById.get(id)?.name || userById.get(id)?.lv001 || id,
    avatar: userById.get(id)?.avatar || '',
    muted: false,
  }));

  return {
    roomId: String(room._id),
    from: callerId,
    signal: {
      kind: 'invite',
      callId: String(call.clientCallId || call._id),
      video: call.callType === 'video',
      group: room.type === 'group',
      participants,
    },
  };
}
