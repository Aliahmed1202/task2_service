export type UserRole = 'user' | 'admin';

export interface RegisterPayload {
  username: string;
  adminPasscode?: string;
}

export interface JoinRoomPayload {
  room: string;
  lastMessageId?: string;
}

export interface LeaveRoomPayload {
  room: string;
}

export interface SendMessagePayload {
  room: string;
  content: string;
}

export interface TypingPayload {
  room: string;
  isTyping: boolean;
}

export interface RecoverStatePayload {
  room: string;
  lastMessageId: string;
}

export interface KickUserPayload {
  targetUsername: string;
  room: string;
  reason?: string;
}

export interface UnkickUserPayload {
  targetUsername: string;
  room: string;
}

export interface MuteUserPayload {
  targetUsername: string;
  room?: string;
  muted: boolean;
}

export interface CreateRoomPayload {
  name: string;
  description?: string;
}

export interface SerializedMessage {
  id: string;
  room: string;
  sender: string;
  content: string;
  type: 'chat' | 'system';
  createdAt: string;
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
