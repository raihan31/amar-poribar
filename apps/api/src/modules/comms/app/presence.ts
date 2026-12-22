import type { LastSeenBucket, PresenceItem } from "@amar-poribar/shared";
import type { Db } from "../../../platform/db.js";
import type { FrameInput } from "../../../platform/realtime/protocol.js";
import { presenceRepo } from "../infra/presence-repo.js";
import type { CommsWsRouter } from "./ws-handlers.js";

/**
 * Offline is announced only after the user's last socket has been gone this long, so a brief reconnect does not
 * flap. The task text says 10 s, but AC-22 (SRS, which wins) wants offline to appear within 3 s.
 */
export const OFFLINE_DEBOUNCE_MS = 2_000;
/** At most one relayed `typing` frame per user per conversation in this window; extra frames are dropped. */
export const TYPING_INTERVAL_MS = 2_000;

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const JUST_NOW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "Last seen" as a word bucket (DEC-15), on the Asia/Dhaka calendar (UTC+6, no daylight saving): under 5 minutes is
 * `now`; earlier today is `today_morning` (before 12), `today_noon` (12–17) or `today_evening` (from 17); the day
 * before is `yesterday`; anything older, or never seen, is `earlier`.
 */
export function lastSeenBucket(seen: Date | null | undefined, now: Date): LastSeenBucket {
  if (!seen) return "earlier";
  if (now.getTime() - seen.getTime() < JUST_NOW_MS) return "now";
  const s = seen.getTime() + DHAKA_OFFSET_MS;
  const days = Math.floor((now.getTime() + DHAKA_OFFSET_MS) / DAY_MS) - Math.floor(s / DAY_MS);
  if (days === 0) {
    const hour = new Date(s).getUTCHours();
    if (hour < 12) return "today_morning";
    if (hour < 17) return "today_noon";
    return "today_evening";
  }
  return days === 1 ? "yesterday" : "earlier";
}

/** The part of the platform hub presence uses (the real `Hub` satisfies it). */
export interface PresenceHub {
  isOnline(userId: string): boolean;
  sendToFamily(familyId: string, frame: FrameInput, opts?: { exceptUserId?: string }): Promise<unknown>;
  onPresence(listener: (change: { userId: string; familyId: string; online: boolean }) => void): void;
}

/** Other modules' data, reached through their facades. */
export interface PresencePorts {
  /** Families the user belongs to now. */
  listFamilyIds(userId: string): Promise<string[]>;
  listMemberIds(familyId: string): Promise<string[]>;
  /** The user's "hide my presence" preference (notifications, FR-PRES-02). */
  isHidden(userId: string): Promise<boolean>;
  setHidden(userId: string, hidden: boolean): Promise<void>;
  isQuietNow(userId: string): Promise<boolean>;
}

export interface PresenceDeps {
  db: Db;
  /** Absent without a database connection or on a worker: the list then relies on `presence_seen` only. */
  hub?: PresenceHub;
  ports: PresencePorts;
  clock: () => Date;
  offlineDebounceMs?: number;
  typingIntervalMs?: number;
  onError?: (err: unknown) => void;
}

export interface PresenceService {
  /** Every member of the family; `viewerId` sees their own real state even when hidden. Caller authorises. */
  list(familyId: string, viewerId: string): Promise<PresenceItem[]>;
  /** `presence.hide`: stores the preference and tells the user's families the new state. */
  setHidden(userId: string, hidden: boolean): Promise<void>;
  /** Applies an HTTP preference change to connected clients. */
  refreshVisibility(userId: string): Promise<void>;
  /** False when a typing frame would reveal hidden presence or exceed the rate limit. */
  allowTyping(userId: string, conversationId: string): Promise<boolean>;
  /** Resolves when queued presence work has finished (tests). */
  settled(): Promise<void>;
  stop(): void;
}

/**
 * Presence and typing (T-COMM-12, FR-PRES-01/02, FR-CHAT-09, DEC-15). The hub reports a user's first socket and
 * last socket on this instance; this service debounces the offline edge, records `presence_seen`, and sends
 * `{t:"presence", userId, online}` to every family the user belongs to, unless the user hides presence.
 */
export function createPresence(deps: PresenceDeps): PresenceService {
  const { db, hub, ports, clock } = deps;
  const debounceMs = deps.offlineDebounceMs ?? OFFLINE_DEBOUNCE_MS;
  const typingMs = deps.typingIntervalMs ?? TYPING_INTERVAL_MS;
  const onError = deps.onError ?? (() => {});
  const pendingOffline = new Map<string, NodeJS.Timeout>();
  const queues = new Map<string, Promise<void>>();
  const lastTyping = new Map<string, number>();

  /** Presence work for one user runs in order, so an online never overtakes the offline before it. */
  const enqueue = (userId: string, work: () => Promise<void>): Promise<void> => {
    const result = (queues.get(userId) ?? Promise.resolve()).then(work);
    const next = result.catch(onError);
    queues.set(userId, next);
    void next.then(() => {
      if (queues.get(userId) === next) queues.delete(userId);
    });
    return result;
  };

  const broadcast = async (userId: string, online: boolean) => {
    if (!hub) return;
    const familyIds = await ports.listFamilyIds(userId);
    await Promise.all(
      familyIds.map((familyId) =>
        hub.sendToFamily(familyId, { t: "presence", userId, online }, { exceptUserId: userId }),
      ),
    );
  };

  const announce = async (userId: string, online: boolean) => {
    await presenceRepo.record(db, userId, online, clock());
    if (!(await ports.isHidden(userId))) await broadcast(userId, online);
  };

  /**
   * The hub of this instance is the authority (one API instance, SRS §2 deployment), plus a disconnect still inside
   * the debounce window. The stored flag is used only where there is no hub, so a crash cannot leave a user
   * "online" forever.
   */
  const isOnline = (userId: string, stored: boolean | undefined): boolean =>
    hub ? hub.isOnline(userId) || pendingOffline.has(userId) : (stored ?? false);

  const announceVisibility = async (userId: string) => {
    if (!hub) return;
    const hidden = await ports.isHidden(userId);
    await broadcast(userId, !hidden && isOnline(userId, undefined));
  };

  hub?.onPresence(({ userId, online }) => {
    const pending = pendingOffline.get(userId);
    if (online) {
      if (pending) {
        // Back before the debounce ran out: the others never saw this user go offline.
        clearTimeout(pending);
        pendingOffline.delete(userId);
        return;
      }
      void enqueue(userId, () => announce(userId, true));
      return;
    }
    if (pending) clearTimeout(pending);
    const timer = setTimeout(() => {
      pendingOffline.delete(userId);
      void enqueue(userId, async () => {
        if (hub.isOnline(userId)) return;
        await announce(userId, false);
      });
    }, debounceMs);
    timer.unref();
    pendingOffline.set(userId, timer);
  });

  return {
    async list(familyId, viewerId) {
      const memberIds = await ports.listMemberIds(familyId);
      const stored = await presenceRepo.findMany(db, memberIds);
      const now = clock();
      return Promise.all(
        memberIds.map(async (userId): Promise<PresenceItem> => {
          const [hidden, quietNow] = await Promise.all([
            userId === viewerId ? false : ports.isHidden(userId),
            ports.isQuietNow(userId),
          ]);
          if (hidden) return { userId, online: false, lastSeenBucket: "earlier", quietNow };
          const row = stored.get(userId);
          const online = isOnline(userId, row?.online);
          return { userId, online, lastSeenBucket: online ? "now" : lastSeenBucket(row?.lastSeenAt, now), quietNow };
        }),
      );
    },

    setHidden: (userId, hidden) =>
      enqueue(userId, async () => {
        await ports.setHidden(userId, hidden);
        await announceVisibility(userId);
      }),

    refreshVisibility: (userId) => enqueue(userId, () => announceVisibility(userId)),

    async allowTyping(userId, conversationId) {
      const now = clock().getTime();
      const key = `${userId}:${conversationId}`;
      const last = lastTyping.get(key);
      if (last !== undefined && now - last < typingMs) return false;
      lastTyping.set(key, now);
      if (lastTyping.size > 10_000) {
        for (const [k, at] of lastTyping) if (now - at >= typingMs) lastTyping.delete(k);
      }
      return !(await ports.isHidden(userId));
    },

    async settled() {
      while (queues.size > 0) await Promise.all([...queues.values()]);
    },

    stop() {
      for (const t of pendingOffline.values()) clearTimeout(t);
      pendingOffline.clear();
    },
  };
}

/** Binds the `presence.hide` frame (the router has already checked family membership). */
export function bindPresenceFrames(router: CommsWsRouter, presence: PresenceService): void {
  router.handle("presence.hide", ({ session, frame }) => presence.setHidden(session.userId, frame.hidden));
}
