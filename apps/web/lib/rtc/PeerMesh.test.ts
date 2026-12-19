import { describe, expect, it, vi } from "vitest";
import { PeerMesh } from "./PeerMesh";

class FakePc {
  signalingState: RTCSignalingState = "stable";
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: RTCSessionDescriptionInit | null = null;
  closed = false;
  remoteSet: RTCSessionDescriptionInit[] = [];
  onnegotiationneeded: (() => unknown) | null = null;
  onicecandidate: unknown = null;
  ontrack: unknown = null;
  onconnectionstatechange: unknown = null;
  addTrack = vi.fn();
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteSet.push(d);
    this.remoteDescription = d;
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async setLocalDescription() {
    if (this.signalingState === "have-remote-offer") {
      this.signalingState = "stable";
      this.localDescription = { type: "answer", sdp: "answer-sdp" };
    } else {
      this.signalingState = "have-local-offer";
      this.localDescription = { type: "offer", sdp: "offer-sdp" };
    }
  }
  addIceCandidate = vi.fn(async () => {});
  close() {
    this.closed = true;
  }
}

function mesh(myId: string) {
  const pcs: FakePc[] = [];
  const signals = { offer: vi.fn(async () => {}), answer: vi.fn(async () => {}), ice: vi.fn(async () => {}) };
  const m = new PeerMesh({
    callId: "c1",
    myId,
    signals,
    createPc: () => {
      const pc = new FakePc();
      pcs.push(pc);
      return pc as unknown as RTCPeerConnection;
    },
  });
  return { m, pcs, signals };
}

describe("PeerMesh", () => {
  it("perfect negotiation resolves glare", async () => {
    // Both sides are mid-offer when the other's offer arrives.
    const polite = mesh("u9");
    const impolite = mesh("u1");
    await polite.m.addPeer("u1");
    await impolite.m.addPeer("u9");
    const [pp] = polite.pcs;
    const [ip] = impolite.pcs;
    pp!.signalingState = "have-local-offer";
    ip!.signalingState = "have-local-offer";

    await impolite.m.handleDescription("u9", { type: "offer", sdp: "x" });
    expect(ip!.remoteSet).toHaveLength(0); // impolite ignores the colliding offer
    expect(impolite.signals.answer).not.toHaveBeenCalled();

    await polite.m.handleDescription("u1", { type: "offer", sdp: "y" });
    expect(pp!.remoteSet).toHaveLength(1); // polite yields and answers
    expect(polite.signals.answer).toHaveBeenCalledWith("c1", "u1", "answer-sdp");
  });

  it("sends an offer when negotiation is needed and queues early candidates", async () => {
    const { m, pcs, signals } = mesh("u1");
    await m.addPeer("u2");
    await pcs[0]!.onnegotiationneeded!();
    expect(signals.offer).toHaveBeenCalledWith("c1", "u2", "offer-sdp");
    await m.handleCandidate("u3", { candidate: "a" });
    await m.handleCandidate("u2", { candidate: "b" });
    expect(pcs[0]!.addIceCandidate).not.toHaveBeenCalled();
    await m.handleDescription("u2", { type: "answer", sdp: "a" });
    expect(pcs[0]!.addIceCandidate).toHaveBeenCalledWith({ candidate: "b" });
  });

  it("limits to 4 participants", async () => {
    const { m, pcs } = mesh("u1");
    expect(await m.addPeer("u2")).toBe(true);
    expect(await m.addPeer("u3")).toBe(true);
    expect(await m.addPeer("u4")).toBe(true);
    expect(await m.addPeer("u5")).toBe(false);
    expect(m.size).toBe(3);
    expect(await m.addPeer("u2")).toBe(true); // already there
    m.close();
    expect(pcs.every((p) => p.closed)).toBe(true);
    expect(m.size).toBe(0);
  });
});
