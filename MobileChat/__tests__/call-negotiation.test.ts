import {
  canStartPeerOffer,
  hasPendingPeerNegotiation,
  recordPeerOffer,
  requestPeerNegotiation,
} from '../src/calls/peerNegotiation';

describe('simultaneous audio-to-video upgrades', () => {
  it('keeps the polite peer camera change queued after an offer collision', () => {
    const caller: any = {makingOffer: false, negotiationRevision: 0, negotiatedRevision: 0};
    const receiver: any = {makingOffer: false, negotiationRevision: 0, negotiatedRevision: 0};

    const callerCameraRevision = requestPeerNegotiation(caller);
    const receiverCameraRevision = requestPeerNegotiation(receiver);
    receiver.makingOffer = true;
    const collisionCameraRevision = requestPeerNegotiation(receiver);

    expect(callerCameraRevision).toBe(1);
    expect(receiverCameraRevision).toBe(1);
    expect(collisionCameraRevision).toBe(2);
    expect(canStartPeerOffer(receiver, 'stable')).toBe(false);

    recordPeerOffer(caller, callerCameraRevision);
    recordPeerOffer(receiver, receiverCameraRevision);
    caller.makingOffer = false;
    receiver.makingOffer = false;

    expect(canStartPeerOffer(caller, 'stable')).toBe(false);
    expect(canStartPeerOffer(receiver, 'have-local-offer')).toBe(false);
    expect(hasPendingPeerNegotiation(receiver)).toBe(true);
    expect(canStartPeerOffer(receiver, 'stable')).toBe(true);

    recordPeerOffer(receiver, collisionCameraRevision);
    expect(hasPendingPeerNegotiation(receiver)).toBe(false);
    expect(canStartPeerOffer(receiver, 'stable')).toBe(false);
  });
});
