import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from './dto/chat.dto';

export interface SocketSession {
  socketId: string;
  username: string;
  role: UserRole;
  currentRoom: string | null;
  connectedAt: Date;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
  limit: number;
  windowMs: number;
}

@Injectable()
export class ChatStateService {
  /** socketId -> SocketSession */
  private readonly sockets = new Map<string, SocketSession>();

  /** username -> Set<socketId> (supports multi-tab connections per user) */
  private readonly userSockets = new Map<string, Set<string>>();

  /** roomName -> Set<socketId> */
  private readonly roomSockets = new Map<string, Set<string>>();

  /** roomName -> Set<username> currently typing */
  private readonly roomTyping = new Map<string, Set<string>>();

  /** username -> sliding window of message timestamps (ms) */
  private readonly rateLimitWindows = new Map<string, number[]>();

  private readonly rateLimitMaxMessages: number;
  private readonly rateLimitWindowMs: number;

  constructor(private readonly configService: ConfigService) {
    this.rateLimitMaxMessages = Number(
      this.configService.get<string>('RATE_LIMIT_MAX_MESSAGES', '2'),
    );
    this.rateLimitWindowMs = Number(
      this.configService.get<string>('RATE_LIMIT_WINDOW_MS', '1000'),
    );
  }

  registerSocket(
    socketId: string,
    username: string,
    role: UserRole,
  ): SocketSession {
    const existing = this.sockets.get(socketId);
    if (existing && existing.username !== username) {
      this.removeSocket(socketId);
    }

    const session: SocketSession = {
      socketId,
      username,
      role,
      currentRoom: existing?.currentRoom ?? null,
      connectedAt: new Date(),
    };

    this.sockets.set(socketId, session);

    if (!this.userSockets.has(username)) {
      this.userSockets.set(username, new Set());
    }
    this.userSockets.get(username)!.add(socketId);

    return session;
  }

  getSession(socketId: string): SocketSession | undefined {
    return this.sockets.get(socketId);
  }

  getSocketsForUser(username: string): string[] {
    return Array.from(this.userSockets.get(username) ?? []);
  }

  isUserOnline(username: string): boolean {
    const set = this.userSockets.get(username);
    return !!set && set.size > 0;
  }

  getUserCurrentRoom(username: string): string | null {
    const socketIds = this.userSockets.get(username);
    if (!socketIds || socketIds.size === 0) return null;
    for (const id of socketIds) {
      const session = this.sockets.get(id);
      if (session?.currentRoom) {
        return session.currentRoom;
      }
    }
    return null;
  }

  joinRoom(socketId: string, room: string): { previousRoom: string | null } {
    const session = this.sockets.get(socketId);
    if (!session) {
      return { previousRoom: null };
    }

    const previousRoom = session.currentRoom;
    if (previousRoom && previousRoom !== room) {
      this.leaveRoom(socketId, previousRoom);
    }

    if (!this.roomSockets.has(room)) {
      this.roomSockets.set(room, new Set());
    }
    this.roomSockets.get(room)!.add(socketId);
    session.currentRoom = room;

    return { previousRoom };
  }

  leaveRoom(socketId: string, room?: string): string | null {
    const session = this.sockets.get(socketId);
    if (!session) return null;

    const targetRoom = room ?? session.currentRoom;
    if (!targetRoom) return null;

    const members = this.roomSockets.get(targetRoom);
    if (members) {
      members.delete(socketId);
      if (members.size === 0) {
        this.roomSockets.delete(targetRoom);
      }
    }

    this.setTyping(targetRoom, session.username, false);

    if (session.currentRoom === targetRoom) {
      session.currentRoom = null;
    }

    return targetRoom;
  }

  removeSocket(socketId: string): {
    session: SocketSession | undefined;
    leftRoom: string | null;
    wentOffline: boolean;
  } {
    const session = this.sockets.get(socketId);
    if (!session) {
      return { session: undefined, leftRoom: null, wentOffline: false };
    }

    const leftRoom = this.leaveRoom(socketId);
    this.sockets.delete(socketId);

    let wentOffline = false;
    const userSet = this.userSockets.get(session.username);
    if (userSet) {
      userSet.delete(socketId);
      if (userSet.size === 0) {
        this.userSockets.delete(session.username);
        wentOffline = true;
      }
    }

    return { session, leftRoom, wentOffline };
  }

  getRoomMembers(room: string): string[] {
    const socketIds = this.roomSockets.get(room);
    if (!socketIds) return [];
    const usernames = new Set<string>();
    for (const id of socketIds) {
      const session = this.sockets.get(id);
      if (session) {
        usernames.add(session.username);
      }
    }
    return Array.from(usernames).sort();
  }

  getRoomMemberCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const room of this.roomSockets.keys()) {
      counts.set(room, this.getRoomMembers(room).length);
    }
    return counts;
  }

  setTyping(room: string, username: string, isTyping: boolean): string[] {
    if (!this.roomTyping.has(room)) {
      this.roomTyping.set(room, new Set());
    }
    const typingSet = this.roomTyping.get(room)!;
    if (isTyping) {
      typingSet.add(username);
    } else {
      typingSet.delete(username);
      if (typingSet.size === 0) {
        this.roomTyping.delete(room);
      }
    }
    return Array.from(this.roomTyping.get(room) ?? []);
  }

  getTypingUsers(room: string): string[] {
    return Array.from(this.roomTyping.get(room) ?? []);
  }

  checkRateLimit(username: string): RateLimitResult {
    const now = Date.now();
    const cutoff = now - this.rateLimitWindowMs;

    const timestamps = (this.rateLimitWindows.get(username) ?? []).filter(
      (ts) => ts > cutoff,
    );

    if (timestamps.length >= this.rateLimitMaxMessages) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(50, oldest + this.rateLimitWindowMs - now);
      this.rateLimitWindows.set(username, timestamps);
      return {
        allowed: false,
        retryAfterMs,
        limit: this.rateLimitMaxMessages,
        windowMs: this.rateLimitWindowMs,
      };
    }

    timestamps.push(now);
    this.rateLimitWindows.set(username, timestamps);
    return {
      allowed: true,
      retryAfterMs: 0,
      limit: this.rateLimitMaxMessages,
      windowMs: this.rateLimitWindowMs,
    };
  }

  getConnectedUserCount(): number {
    return this.userSockets.size;
  }

  getConnectedSocketCount(): number {
    return this.sockets.size;
  }
}
