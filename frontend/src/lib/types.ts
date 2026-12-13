export type UserRole = 'user' | 'admin';

export interface ChatMessage {
  id: string;
  room: string;
  sender: string;
  content: string;
  type: 'chat' | 'system';
  createdAt: string;
}

export interface RoomInfo {
  name: string;
  description: string;
  createdBy: string;
  memberCount: number;
  members: string[];
}

export interface UserPresence {
  username: string;
  role: UserRole;
  online: boolean;
  currentRoom: string | null;
  isMuted: boolean;
  kickedFromRooms: string[];
  lastSeen: string;
}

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
