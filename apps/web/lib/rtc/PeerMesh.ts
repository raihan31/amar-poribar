import type { SignalSender } from "./signalling";

/** A call holds at most 4 people, me included (FR-VIDEO-02): at most 3 remote peers. */
export const MAX_PARTICIPANTS = 4;

export interface MeshCallbacks {
  /** A remote stream arrived (or changed) for one user. */
  onStream?: (userId: string, stream: MediaStream) => void;
  onState?: (userId: string, state: RTCPeerConnectionState) => void;
  onPeerRemoved?: (userId: string) => void;
}

export interface MeshOptions extends MeshCallbacks {
  callId: string;
  myId: string;
  signals: Pick<SignalSender, "offer" | "answer" | "ice">;
  createPc: () => Promise<RTCPeerConnection> | RTCPeerConnection;
  localStream?: MediaStream | null;
}

interface Peer {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pending: RTCIceCandidateInit[];
}

/**
 * One `RTCPeerConnection` per remote user, negotiated with the perfect-negotiation pattern.
 * Polite/impolite follows user id order: the larger id is polite and yields on glare.
 */
export class PeerMesh {
  private peers = new Map<string, Peer>();
  private opening = new Set<string>();
  private closed = false;

  constructor(private readonly o: MeshOptions) {}

  get size(): number {
    return this.peers.size;
  }
  has(userId: string): boolean {
    return this.peers.has(userId);
  }
  connection(userId: string): RTCPeerConnection | undefined {
    return this.peers.get(userId)?.pc;
  }
  connections(): RTCPeerConnection[] {
    return [...this.peers.values()].map((p) => p.pc);
  }

  /** Whether one more remote user fits (me + remotes <= 4). */
  canAdd(userId: string): boolean {
    return this.peers.has(userId) || this.peers.size + this.opening.size + 1 < MAX_PARTICIPANTS;
  }

  /** Creates the connection for a user (idempotent). Returns false when the call is full. */
  async addPeer(userId: string): Promise<boolean> {
    if (this.closed) return false;
    if (this.peers.has(userId) || this.opening.has(userId)) return true;
    if (!this.canAdd(userId)) return false;
    this.opening.add(userId);
    let pc: RTCPeerConnection;
    try {
      pc = await this.o.createPc();
    } finally {
      this.opening.delete(userId);
    }
    if (this.closed) {
      pc.close();
      return false;
    }
    const peer: Peer = { pc, polite: this.o.myId > userId, makingOffer: false, ignoreOffer: false, pending: [] };
    this.peers.set(userId, peer);
    const { callId, signals } = this.o;

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        await signals.offer(callId, userId, pc.localDescription?.sdp ?? "");
      } catch {
        // A failed offer is retried by the next negotiationneeded event.
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      void signals.ice(callId, userId, candidate ? candidate.toJSON() : null).catch(() => {});
    };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      this.o.onStream?.(userId, stream);
    };
    pc.onconnectionstatechange = () => this.o.onState?.(userId, pc.connectionState);

    const local = this.o.localStream;
    if (local) for (const track of local.getTracks()) pc.addTrack(track, local);
    return true;
  }

  /** `call.offer` / `call.answer` from a peer. */
  async handleDescription(userId: string, description: RTCSessionDescriptionInit): Promise<void> {
    const peer = this.peers.get(userId);
    if (!peer) return;
    const { pc } = peer;
    const collision = description.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) return;
    // The polite peer rolls back its own offer implicitly when setting the remote one.
    await pc.setRemoteDescription(description);
    for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    if (description.type === "offer") {
      await pc.setLocalDescription();
      await this.o.signals.answer(this.o.callId, userId, pc.localDescription?.sdp ?? "");
    }
  }

  async handleCandidate(userId: string, candidate: RTCIceCandidateInit | null): Promise<void> {
    const peer = this.peers.get(userId);
    if (!peer || !candidate) return;
    if (!peer.pc.remoteDescription) {
      peer.pending.push(candidate);
      return;
    }
    try {
      await peer.pc.addIceCandidate(candidate);
    } catch (e) {
      if (!peer.ignoreOffer) throw e;
    }
  }

  removePeer(userId: string): void {
    const peer = this.peers.get(userId);
    if (!peer) return;
    peer.pc.close();
    this.peers.delete(userId);
    this.o.onPeerRemoved?.(userId);
  }

  /** `call.end`: closes every connection. */
  close(): void {
    this.closed = true;
    for (const id of [...this.peers.keys()]) this.removePeer(id);
  }
}
