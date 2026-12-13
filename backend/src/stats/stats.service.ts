import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject, merge, interval, of } from 'rxjs';
import { map } from 'rxjs/operators';

export interface RoomStat {
  name: string;
  memberCount: number;
  messageCount: number;
}

export interface UserStat {
  username: string;
  messageCount: number;
}

export interface LiveStatsPayload {
  messagesPerMinute: number;
  largestRoom: {
    name: string;
    memberCount: number;
  };
  mostActiveUser: {
    username: string;
    messageCount: number;
  };
  connectedUsers: number;
  connectedSockets: number;
  totalMessages: number;
  rooms: RoomStat[];
  topUsers: UserStat[];
  timestamp: string;
}

@Injectable()
export class StatsService implements OnModuleDestroy {
  private readonly updates$ = new Subject<void>();

  /** Sliding window of message timestamps (epoch ms) within the last 60s */
  private readonly recentMessageTimestamps: number[] = [];

  /** Per-room current connected unique user count */
  private roomMemberCounts = new Map<string, number>();

  /** Per-room total chat message count */
  private readonly roomMessageCounts = new Map<string, number>();

  /** Per-user total chat message count */
  private readonly userMessageCounts = new Map<string, number>();

  private connectedUsersCount = 0;
  private connectedSocketsCount = 0;
  private totalMessagesCount = 0;

  onModuleDestroy(): void {
    this.updates$.complete();
  }

  /**
   * Seed historical counts from MongoDB on server startup so stats are accurate
   * even right after a restart.
   */
  seedHistoricalCounts(params: {
    roomCounts: Array<{ room: string; count: number }>;
    userCounts: Array<{ sender: string; count: number }>;
    recentTimestamps: number[];
    totalMessages: number;
    allRoomNames: string[];
  }): void {
    this.roomMessageCounts.clear();
    this.userMessageCounts.clear();
    this.recentMessageTimestamps.length = 0;

    for (const roomName of params.allRoomNames) {
      if (!this.roomMemberCounts.has(roomName)) {
        this.roomMemberCounts.set(roomName, 0);
      }
      if (!this.roomMessageCounts.has(roomName)) {
        this.roomMessageCounts.set(roomName, 0);
      }
    }

    for (const entry of params.roomCounts) {
      this.roomMessageCounts.set(entry.room, entry.count);
    }

    for (const entry of params.userCounts) {
      this.userMessageCounts.set(entry.sender, entry.count);
    }

    const cutoff = Date.now() - 60_000;
    for (const ts of params.recentTimestamps) {
      if (ts >= cutoff) {
        this.recentMessageTimestamps.push(ts);
      }
    }

    this.totalMessagesCount = params.totalMessages;
    this.notify();
  }

  registerRoom(roomName: string): void {
    if (!this.roomMemberCounts.has(roomName)) {
      this.roomMemberCounts.set(roomName, 0);
    }
    if (!this.roomMessageCounts.has(roomName)) {
      this.roomMessageCounts.set(roomName, 0);
    }
    this.notify();
  }

  recordMessage(room: string, sender: string, timestampMs = Date.now()): void {
    this.recentMessageTimestamps.push(timestampMs);
    this.pruneOldTimestamps();

    this.roomMessageCounts.set(room, (this.roomMessageCounts.get(room) ?? 0) + 1);
    this.userMessageCounts.set(
      sender,
      (this.userMessageCounts.get(sender) ?? 0) + 1,
    );
    this.totalMessagesCount += 1;
    this.notify();
  }

  updateConnectionStats(params: {
    connectedUsers: number;
    connectedSockets: number;
    roomMemberCounts: Map<string, number>;
  }): void {
    this.connectedUsersCount = params.connectedUsers;
    this.connectedSocketsCount = params.connectedSockets;

    const merged = new Map<string, number>();
    for (const roomName of this.roomMessageCounts.keys()) {
      merged.set(roomName, 0);
    }
    for (const [roomName, count] of params.roomMemberCounts.entries()) {
      merged.set(roomName, count);
    }
    this.roomMemberCounts = merged;
    this.notify();
  }

  getSnapshot(): LiveStatsPayload {
    this.pruneOldTimestamps();

    const allRooms = new Set<string>([
      ...this.roomMemberCounts.keys(),
      ...this.roomMessageCounts.keys(),
    ]);

    const rooms: RoomStat[] = Array.from(allRooms)
      .map((name) => ({
        name,
        memberCount: this.roomMemberCounts.get(name) ?? 0,
        messageCount: this.roomMessageCounts.get(name) ?? 0,
      }))
      .sort(
        (a, b) =>
          b.memberCount - a.memberCount ||
          b.messageCount - a.messageCount ||
          a.name.localeCompare(b.name),
      );

    const largestRoomEntry = rooms.find((r) => r.memberCount > 0) ?? rooms[0];
    const largestRoom = largestRoomEntry
      ? {
          name: largestRoomEntry.name,
          memberCount: largestRoomEntry.memberCount,
        }
      : { name: 'None', memberCount: 0 };

    const topUsers: UserStat[] = Array.from(this.userMessageCounts.entries())
      .map(([username, messageCount]) => ({ username, messageCount }))
      .sort(
        (a, b) =>
          b.messageCount - a.messageCount || a.username.localeCompare(b.username),
      )
      .slice(0, 10);

    const mostActiveUser =
      topUsers.length > 0
        ? topUsers[0]
        : { username: 'None', messageCount: 0 };

    return {
      messagesPerMinute: this.recentMessageTimestamps.length,
      largestRoom,
      mostActiveUser,
      connectedUsers: this.connectedUsersCount,
      connectedSockets: this.connectedSocketsCount,
      totalMessages: this.totalMessagesCount,
      rooms,
      topUsers,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Returns an Observable of MessageEvent objects for NestJS @Sse().
   * Emits immediately on subscribe, on every state/message change, and every 2s
   * so sliding-window metrics (messagesPerMinute) decay smoothly in real time.
   */
  getStatsStream(): Observable<{ data: LiveStatsPayload }> {
    return merge(of(null), this.updates$.asObservable(), interval(2000)).pipe(
      map(() => ({
        data: this.getSnapshot(),
      })),
    );
  }

  private pruneOldTimestamps(): void {
    const cutoff = Date.now() - 60_000;
    while (
      this.recentMessageTimestamps.length > 0 &&
      this.recentMessageTimestamps[0] < cutoff
    ) {
      this.recentMessageTimestamps.shift();
    }
  }

  private notify(): void {
    this.updates$.next();
  }
}
