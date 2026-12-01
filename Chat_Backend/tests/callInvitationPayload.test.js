import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPendingCallInvite} from '../services/callInvitationPayload.js';

test('builds the same direct audio invitation shape used by Socket.IO', () => {
  const invite = buildPendingCallInvite({
    _id: 'record-1', clientCallId: 'client-call-1', caller: 'caller',
    callType: 'audio', activeMemberIds: ['caller'],
  }, {_id: 'room-1', type: 'direct'}, new Map([['caller', {name: 'Caller Name'}]]));

  assert.deepEqual(invite, {
    roomId: 'room-1',
    from: 'caller',
    signal: {
      kind: 'invite', callId: 'client-call-1', video: false, group: false,
      participants: [{id: 'caller', name: 'Caller Name', avatar: '', muted: false}],
    },
  });
});

test('keeps group, video, and accepted participant data in a polled invitation', () => {
  const invite = buildPendingCallInvite({
    _id: 'record-2', clientCallId: 'client-call-2', caller: 'caller',
    callType: 'video', activeMemberIds: ['caller', 'member', 'member'],
  }, {_id: 'room-2', type: 'group'}, new Map([
    ['caller', {name: 'Caller'}], ['member', {name: 'Member'}],
  ]));

  assert.equal(invite.signal.video, true);
  assert.equal(invite.signal.group, true);
  assert.deepEqual(invite.signal.participants, [
    {id: 'caller', name: 'Caller', avatar: '', muted: false}, {id: 'member', name: 'Member', avatar: '', muted: false},
  ]);
});
