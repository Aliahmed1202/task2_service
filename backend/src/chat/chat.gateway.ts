import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { ChatStateService } from './chat-state.service';
import {
  CreateRoomPayload,
  JoinRoomPayload,
  KickUserPayload,
  LeaveRoomPayload,
  MuteUserPayload,
  RecoverStatePayload,
  RegisterPayload,
  SendMessagePayload,
  TypingPayload,
  UnkickUserPayload,
} from './dto/chat.dto';

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly chatState: ChatStateService,
  ) {}

  handleConnection(client: Socket): void {
    this.logger.log(`Client connected: ${client.id}`);
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const { session, leftRoom, wentOffline } = this.chatState.removeSocket(
      client.id,
    );

    if (!session) {
      this.logger.log(`Unregistered client disconnected: ${client.id}`);
      return;
    }

    this.logger.log(
      `Client disconnected: ${client.id} (${session.username}, wentOffline=${wentOffline})`,
    );

    if (wentOffline) {
      await this.chatService.updateUserLastSeen(session.username);
    }

    if (leftRoom) {
      this.server.to(leftRoom).emit('roomMembersUpdate', {
        room: leftRoom,
        members: this.chatState.getRoomMembers(leftRoom),
      });
      this.server.to(leftRoom).emit('typingUpdate', {
        room: leftRoom,
        typingUsers: this.chatState.getTypingUsers(leftRoom),
      });
    }

    await this.broadcastPresenceAndRooms();
    this.chatService.syncConnectionStats();
  }

  @SubscribeMessage('register')
  async handleRegister(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: RegisterPayload,
  ): Promise<void> {
    const username = payload?.username?.trim();
    if (!username || username.length < 2 || username.length > 30) {
      client.emit('errorEvent', {
        code: 'INVALID_USERNAME',
        message: 'Username must be between 2 and 30 characters.',
      });
      return;
    }

    if (
      payload.adminPasscode &&
      payload.adminPasscode.trim().length > 0 &&
      !this.chatService.verifyAdminPasscode(payload.adminPasscode)
    ) {
      client.emit('errorEvent', {
        code: 'INVALID_ADMIN_PASSCODE',
        message: 'Invalid admin passcode.',
      });
      return;
    }

    const user = await this.chatService.upsertUserOnConnect(
      username,
      payload.adminPasscode,
    );

    this.chatState.registerSocket(client.id, user.username, user.role);

    client.emit('registered', {
      username: user.username,
      role: user.role,
      isMuted: user.isMuted,
      kickedFromRooms: user.kickedFromRooms ?? [],
    });

    await this.broadcastPresenceAndRooms();
    this.chatService.syncConnectionStats();
  }

  @SubscribeMessage('createRoom')
  async handleCreateRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: CreateRoomPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session) {
      client.emit('errorEvent', {
        code: 'UNAUTHORIZED',
        message: 'Please register before creating a room.',
      });
      return;
    }

    const rawName = payload?.name?.trim();
    if (!rawName || rawName.length < 2 || rawName.length > 32) {
      client.emit('errorEvent', {
        code: 'INVALID_ROOM',
        message: 'Room name must be between 2 and 32 characters.',
      });
      return;
    }

    const room = await this.chatService.createRoom(
      rawName,
      payload.description ?? '',
      session.username,
    );

    client.emit('roomCreated', {
      name: room.name,
      description: room.description,
    });

    await this.broadcastRooms();
  }

  @SubscribeMessage('joinRoom')
  async handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinRoomPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session) {
      client.emit('errorEvent', {
        code: 'UNAUTHORIZED',
        message: 'Please register before joining a room.',
      });
      return;
    }

    const roomName = payload?.room?.trim().toLowerCase();
    if (!roomName) {
      client.emit('errorEvent', {
        code: 'INVALID_ROOM',
        message: 'Room name is required.',
      });
      return;
    }

    const isKicked = await this.chatService.isUserKickedFromRoom(
      session.username,
      roomName,
    );
    if (isKicked) {
      client.emit('errorEvent', {
        code: 'KICKED',
        room: roomName,
        message: `You were kicked from #${roomName} and cannot rejoin unless un-kicked by an admin.`,
      });
      return;
    }

    await this.chatService.ensureRoomExists(roomName);

    const { previousRoom } = this.chatState.joinRoom(client.id, roomName);
    if (previousRoom && previousRoom !== roomName) {
      await client.leave(previousRoom);
      this.server.to(previousRoom).emit('roomMembersUpdate', {
        room: previousRoom,
        members: this.chatState.getRoomMembers(previousRoom),
      });
      this.server.to(previousRoom).emit('typingUpdate', {
        room: previousRoom,
        typingUsers: this.chatState.getTypingUsers(previousRoom),
      });
    }

    await client.join(roomName);

    if (payload.lastMessageId) {
      const missedMessages = await this.chatService.getMessagesAfter(
        roomName,
        payload.lastMessageId,
      );
      client.emit('stateRecovered', {
        room: roomName,
        messages: missedMessages,
        recoveredCount: missedMessages.length,
      });
    } else {
      const history = await this.chatService.getRoomHistory(roomName);
      client.emit('roomHistory', {
        room: roomName,
        messages: history,
      });
    }

    this.server.to(roomName).emit('roomMembersUpdate', {
      room: roomName,
      members: this.chatState.getRoomMembers(roomName),
    });

    await this.broadcastPresenceAndRooms();
    this.chatService.syncConnectionStats();
  }

  @SubscribeMessage('leaveRoom')
  async handleLeaveRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: LeaveRoomPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session) return;

    const leftRoom = this.chatState.leaveRoom(client.id, payload?.room);
    if (!leftRoom) return;

    await client.leave(leftRoom);

    this.server.to(leftRoom).emit('roomMembersUpdate', {
      room: leftRoom,
      members: this.chatState.getRoomMembers(leftRoom),
    });
    this.server.to(leftRoom).emit('typingUpdate', {
      room: leftRoom,
      typingUsers: this.chatState.getTypingUsers(leftRoom),
    });

    await this.broadcastPresenceAndRooms();
    this.chatService.syncConnectionStats();
  }

  @SubscribeMessage('sendMessage')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: SendMessagePayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session) {
      client.emit('errorEvent', {
        code: 'UNAUTHORIZED',
        message: 'Please register before sending messages.',
      });
      return;
    }

    const room = (payload?.room ?? session.currentRoom)?.trim().toLowerCase();
    const content = payload?.content?.trim();

    if (!room || session.currentRoom !== room) {
      client.emit('errorEvent', {
        code: 'NOT_IN_ROOM',
        message: 'You must join the room before sending messages.',
      });
      return;
    }

    if (!content) {
      return;
    }

    const user = await this.chatService.getUser(session.username);
    if (user?.kickedFromRooms?.includes(room)) {
      client.emit('errorEvent', {
        code: 'KICKED',
        room,
        message: `You were kicked from #${room}.`,
      });
      return;
    }

    if (user?.isMuted) {
      client.emit('errorEvent', {
        code: 'MUTED',
        message: 'You are muted by an admin and cannot send messages.',
      });
      return;
    }

    const rateLimit = this.chatState.checkRateLimit(session.username);
    if (!rateLimit.allowed) {
      client.emit('rateLimitExceeded', {
        message: `Rate limit exceeded (max ${rateLimit.limit} messages per ${rateLimit.windowMs}ms). Please slow down.`,
        retryAfterMs: rateLimit.retryAfterMs,
        limit: rateLimit.limit,
        windowMs: rateLimit.windowMs,
      });
      return;
    }

    const typingUsers = this.chatState.setTyping(room, session.username, false);
    client.to(room).emit('typingUpdate', { room, typingUsers });

    const savedMessage = await this.chatService.saveMessage({
      room,
      sender: session.username,
      content,
      type: 'chat',
    });

    this.server.to(room).emit('newMessage', savedMessage);
  }

  @SubscribeMessage('typing')
  handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: TypingPayload,
  ): void {
    const session = this.chatState.getSession(client.id);
    if (!session) return;

    const room = (payload?.room ?? session.currentRoom)?.trim().toLowerCase();
    if (!room || session.currentRoom !== room) return;

    const typingUsers = this.chatState.setTyping(
      room,
      session.username,
      Boolean(payload?.isTyping),
    );

    client.to(room).emit('typingUpdate', {
      room,
      typingUsers,
    });
  }

  @SubscribeMessage('recoverState')
  async handleRecoverState(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: RecoverStatePayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session) {
      client.emit('errorEvent', {
        code: 'UNAUTHORIZED',
        message: 'Please register before recovering state.',
      });
      return;
    }

    const room = payload?.room?.trim().toLowerCase();
    if (!room || !payload?.lastMessageId) {
      return;
    }

    const missedMessages = await this.chatService.getMessagesAfter(
      room,
      payload.lastMessageId,
    );

    client.emit('stateRecovered', {
      room,
      messages: missedMessages,
      recoveredCount: missedMessages.length,
    });
  }

  @SubscribeMessage('kickUser')
  async handleKickUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: KickUserPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session || session.role !== 'admin') {
      client.emit('errorEvent', {
        code: 'FORBIDDEN',
        message: 'Only admins can kick users.',
      });
      return;
    }

    const targetUsername = payload?.targetUsername?.trim();
    const room = payload?.room?.trim().toLowerCase();
    if (!targetUsername || !room) return;

    if (targetUsername === session.username) {
      client.emit('errorEvent', {
        code: 'INVALID_ACTION',
        message: 'You cannot kick yourself.',
      });
      return;
    }

    await this.chatService.addKickedRoom(targetUsername, room);

    const targetSocketIds = this.chatState.getSocketsForUser(targetUsername);
    for (const socketId of targetSocketIds) {
      const targetSession = this.chatState.getSession(socketId);
      const targetSocket = this.server.sockets.sockets.get(socketId);

      if (targetSession?.currentRoom === room) {
        this.chatState.leaveRoom(socketId, room);
        if (targetSocket) {
          await targetSocket.leave(room);
        }
      }

      if (targetSocket) {
        targetSocket.emit('userKicked', {
          room,
          kickedBy: session.username,
          reason: payload.reason?.trim() || 'Removed by admin',
        });
      }
    }

    const systemMsg = await this.chatService.saveMessage({
      room,
      sender: 'system',
      content: `${targetUsername} was kicked from #${room} by ${session.username}${
        payload.reason ? ` (${payload.reason})` : ''
      }.`,
      type: 'system',
    });

    this.server.to(room).emit('newMessage', systemMsg);
    this.server.to(room).emit('roomMembersUpdate', {
      room,
      members: this.chatState.getRoomMembers(room),
    });
    this.server.to(room).emit('typingUpdate', {
      room,
      typingUsers: this.chatState.getTypingUsers(room),
    });

    await this.broadcastPresenceAndRooms();
    this.chatService.syncConnectionStats();
  }

  @SubscribeMessage('unkickUser')
  async handleUnkickUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: UnkickUserPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session || session.role !== 'admin') {
      client.emit('errorEvent', {
        code: 'FORBIDDEN',
        message: 'Only admins can un-kick users.',
      });
      return;
    }

    const targetUsername = payload?.targetUsername?.trim();
    const room = payload?.room?.trim().toLowerCase();
    if (!targetUsername || !room) return;

    await this.chatService.removeKickedRoom(targetUsername, room);

    const targetSocketIds = this.chatState.getSocketsForUser(targetUsername);
    for (const socketId of targetSocketIds) {
      const targetSocket = this.server.sockets.sockets.get(socketId);
      targetSocket?.emit('userUnkicked', {
        room,
        by: session.username,
      });
    }

    await this.broadcastPresenceAndRooms();
  }

  @SubscribeMessage('muteUser')
  async handleMuteUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: MuteUserPayload,
  ): Promise<void> {
    const session = this.chatState.getSession(client.id);
    if (!session || session.role !== 'admin') {
      client.emit('errorEvent', {
        code: 'FORBIDDEN',
        message: 'Only admins can mute or unmute users.',
      });
      return;
    }

    const targetUsername = payload?.targetUsername?.trim();
    if (!targetUsername) return;

    if (targetUsername === session.username) {
      client.emit('errorEvent', {
        code: 'INVALID_ACTION',
        message: 'You cannot mute yourself.',
      });
      return;
    }

    const muted = Boolean(payload.muted);
    const updatedUser = await this.chatService.setUserMuted(
      targetUsername,
      muted,
    );
    if (!updatedUser) {
      client.emit('errorEvent', {
        code: 'USER_NOT_FOUND',
        message: `User "${targetUsername}" not found.`,
      });
      return;
    }

    const targetSocketIds = this.chatState.getSocketsForUser(targetUsername);
    for (const socketId of targetSocketIds) {
      const targetSocket = this.server.sockets.sockets.get(socketId);
      targetSocket?.emit('muteStatusChanged', {
        isMuted: muted,
        by: session.username,
      });
    }

    const room =
      payload.room?.trim().toLowerCase() ??
      this.chatState.getUserCurrentRoom(targetUsername) ??
      session.currentRoom;

    if (room) {
      const systemMsg = await this.chatService.saveMessage({
        room,
        sender: 'system',
        content: `${targetUsername} was ${muted ? 'muted' : 'unmuted'} by ${session.username}.`,
        type: 'system',
      });
      this.server.to(room).emit('newMessage', systemMsg);
    }

    await this.broadcastPresenceAndRooms();
  }

  private async broadcastRooms(): Promise<void> {
    const rooms = await this.chatService.listRooms();
    this.server.emit('roomsUpdate', rooms);
  }

  private async broadcastPresenceAndRooms(): Promise<void> {
    const [users, rooms] = await Promise.all([
      this.chatService.getAllUsersPresence(),
      this.chatService.listRooms(),
    ]);
    this.server.emit('presenceUpdate', users);
    this.server.emit('roomsUpdate', rooms);
  }
}
