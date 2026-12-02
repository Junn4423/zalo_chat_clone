export type PeerNegotiationState = {
  makingOffer?: boolean;
  negotiationRevision?: number;
  negotiatedRevision?: number;
};

export function requestPeerNegotiation(peer: PeerNegotiationState) {
  peer.negotiationRevision = (peer.negotiationRevision || 0) + 1;
  return peer.negotiationRevision;
}

export function hasPendingPeerNegotiation(peer: PeerNegotiationState) {
  return (peer.negotiationRevision || 0) > (peer.negotiatedRevision || 0);
}

export function canStartPeerOffer(peer: PeerNegotiationState, signalingState: string) {
  return !peer.makingOffer && signalingState === 'stable' && hasPendingPeerNegotiation(peer);
}

export function recordPeerOffer(peer: PeerNegotiationState, revision: number) {
  peer.negotiatedRevision = Math.max(peer.negotiatedRevision || 0, revision);
}
