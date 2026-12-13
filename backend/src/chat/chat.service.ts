import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Message, MessageDocument } from './schemas/message.schema';
import { Room, RoomDocument } from './schemas/room.schema';
import { User, UserDocument } from './schemas/user.schema';
import { SerializedMessage, UserPresence, UserRole } from './dto/chat.dto';
import { ChatStateService } from './chat-state.service';
import { StatsService } from '../stats/stats.service';

const DEFAULT_ROOMS = [
  { name: 'general', description: 'General discussion for everyone' },
  { name: 'tech', description: 'Software engineering, NestJS & Next.js' },
  { name: 'random', description: 'Off-topic chats and casual banter' },
  { name: 'announcements', description: 'Course & project announcements' },
];

@Injectable()
export class ChatService implements OnModuleInit {
  private readonly logger = new Logger(ChatService.name);
  private readonly adminPasscode: string;

  constructor(
    @InjectModel(Message.name)
    private readonly messageModel: Model<MessageDocument>,
    @InjectModel(Room.name)
    private readonly roomModel: Model<RoomDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly chatState: ChatStateService,
    private readonly statsService: StatsService,
    private readonly configService: ConfigService,
  ) {
    this.adminPasscode = this.configService.get<string>(
      'ADMIN_PASSCODE',
      'admin123',
    );
  }

  async onModuleInit(): Promise<void> {
    await this.seedDefaultRooms();
    await this.hydrateStatsFromDatabase();
  }

  private async seedDefaultRooms(): Promise<void> {
    for (const room of DEFAULT_ROOMS) {
      await this.roomModel.updateOne(
        { name: room.name },
        { $setOnInsert: { ...room, createdBy: 'system' } },
        { upsert: true },
      );
    }
    this.logger.log('Default chat rooms verified in MongoDB.');
  }

  private async hydrateStatsFromDatabase(): Promise<void> {
    const [allRooms, roomCounts, userCounts, recentMessages, totalMessages] =
      await Promise.all([
        this.roomModel.find().lean().exec(),
        this.messageModel
          .aggregate<{ _id: string; count: number }>([
            { $match: { type: 'chat' } },
            { $group: { _id: '$room', count: { $sum: 1 } } },
          ])
          .exec(),
        this.messageModel
          .aggregate<{ _id: string; count: number }>([
            { $match: { type: 'chat' } },
            { $group: { _id: '$sender', count: { $sum: 1 } } },
          ])
          .exec(),
        this.messageModel
          .find({
            type: 'chat',
            createdAt: { $gte: new Date(Date.now() - 60_000) },
          })
          .select('createdAt')
          .lean()
          .exec(),
        this.messageModel.countDocuments({ type: 'chat' }).exec(),
      ]);

    this.statsService.seedHistoricalCounts({
      allRoomNames: allRooms.map((r) => r.name),
      roomCounts: roomCounts.map((r) => ({ room: r._id, count: r.count })),
      userCounts: userCounts.map((u) => ({ sender: u._id, count: u.count })),
      recentTimestamps: recentMessages.map((m) =>
        new Date(m.createdAt).getTime(),
      ),
      totalMessages,
    });
  }

  verifyAdminPasscode(passcode?: string): boolean {
    if (!passcode) return false;
    return passcode.trim() === this.adminPasscode;
  }

  async upsertUserOnConnect(
    username: string,
    requestedAdminPasscode?: string,
  ): Promise<UserDocument> {
    const isAdminPasscodeValid = this.verifyAdminPasscode(
      requestedAdminPasscode,
    );

    const existing = await this.userModel.findOne({ username }).exec();
    if (existing) {
      if (isAdminPasscodeValid) {
        existing.role = 'admin';
      } else if (requestedAdminPasscode === '') {
        // Explicit empty string means user chose regular mode
        existing.role = 'user';
      }
      existing.lastSeen = new Date();
      return existing.save();
    }

    const role: UserRole = isAdminPasscodeValid ? 'admin' : 'user';
    return this.userModel.create({
      username,
      role,
      isMuted: false,
      kickedFromRooms: [],
      lastSeen: new Date(),
    });
  }

  async updateUserLastSeen(username: string): Promise<void> {
    await this.userModel
      .updateOne({ username }, { $set: { lastSeen: new Date() } })
      .exec();
  }

  async getUser(username: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ username }).exec();
  }

  async setUserMuted(
    username: string,
    isMuted: boolean,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOneAndUpdate(
        { username },
        { $set: { isMuted } },
        { new: true },
      )
      .exec();
  }

  async addKickedRoom(
    username: string,
    room: string,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOneAndUpdate(
        { username },
        { $addToSet: { kickedFromRooms: room } },
        { new: true },
      )
      .exec();
  }

  async removeKickedRoom(
    username: string,
    room: string,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOneAndUpdate(
        { username },
        { $pull: { kickedFromRooms: room } },
        { new: true },
      )
      .exec();
  }

  async isUserKickedFromRoom(username: string, room: string): Promise<boolean> {
    const user = await this.userModel.findOne({ username }).lean().exec();
    return !!user?.kickedFromRooms?.includes(room);
  }

  async listRooms(): Promise<
    Array<{
      name: string;
      description: string;
      createdBy: string;
      memberCount: number;
      members: string[];
    }>
  > {
    const rooms = await this.roomModel.find().sort({ name: 1 }).lean().exec();
    return rooms.map((r) => {
      const members = this.chatState.getRoomMembers(r.name);
      return {
        name: r.name,
        description: r.description,
        createdBy: r.createdBy,
        memberCount: members.length,
        members,
      };
    });
  }

  async createRoom(
    name: string,
    description = '',
    createdBy = 'system',
  ): Promise<RoomDocument> {
    const normalized = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-');

    const room = await this.roomModel
      .findOneAndUpdate(
        { name: normalized },
        {
          $setOnInsert: {
            name: normalized,
            description: description.trim() || `Room #${normalized}`,
            createdBy,
          },
        },
        { upsert: true, new: true },
      )
      .exec();

    this.statsService.registerRoom(room.name);
    return room;
  }

  async ensureRoomExists(name: string): Promise<string> {
    const normalized = name.trim().toLowerCase();
    const existing = await this.roomModel.findOne({ name: normalized }).lean().exec();
    if (!existing) {
      await this.createRoom(normalized);
    }
    return normalized;
  }

  async saveMessage(params: {
    room: string;
    sender: string;
    content: string;
    type?: 'chat' | 'system';
  }): Promise<SerializedMessage> {
    const doc = await this.messageModel.create({
      room: params.room,
      sender: params.sender,
      content: params.content,
      type: params.type ?? 'chat',
    });

    if ((params.type ?? 'chat') === 'chat') {
      this.statsService.recordMessage(
        params.room,
        params.sender,
        doc.createdAt.getTime(),
      );
    }

    return this.serializeMessage(doc);
  }

  async getRoomHistory(room: string, limit = 100): Promise<SerializedMessage[]> {
    const docs = await this.messageModel
      .find({ room })
      .sort({ _id: -1 })
      .limit(limit)
      .lean()
      .exec();

    return docs.reverse().map((doc) => this.serializeMessage(doc));
  }

  /**
   * State recovery: returns strictly every message in `room` created AFTER
   * `lastMessageId`, in chronological order (no duplicates, no missed messages).
   */
  async getMessagesAfter(
    room: string,
    lastMessageId: string,
  ): Promise<SerializedMessage[]> {
    if (!Types.ObjectId.isValid(lastMessageId)) {
      return this.getRoomHistory(room);
    }

    const docs = await this.messageModel
      .find({
        room,
        _id: { $gt: new Types.ObjectId(lastMessageId) },
      })
      .sort({ _id: 1 })
      .lean()
      .exec();

    return docs.map((doc) => this.serializeMessage(doc));
  }

  async getAllUsersPresence(): Promise<UserPresence[]> {
    const users = await this.userModel
      .find()
      .sort({ username: 1 })
      .lean()
      .exec();

    return users
      .map((u) => {
        const online = this.chatState.isUserOnline(u.username);
        return {
          username: u.username,
          role: u.role as UserRole,
          online,
          currentRoom: online
            ? this.chatState.getUserCurrentRoom(u.username)
            : null,
          isMuted: u.isMuted,
          kickedFromRooms: u.kickedFromRooms ?? [],
          lastSeen: new Date(u.lastSeen).toISOString(),
        };
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || a.username.localeCompare(b.username));
  }

  syncConnectionStats(): void {
    this.statsService.updateConnectionStats({
      connectedUsers: this.chatState.getConnectedUserCount(),
      connectedSockets: this.chatState.getConnectedSocketCount(),
      roomMemberCounts: this.chatState.getRoomMemberCounts(),
    });
  }

  private serializeMessage(doc: {
    _id: Types.ObjectId | string;
    room: string;
    sender: string;
    content: string;
    type: 'chat' | 'system';
    createdAt: Date | string;
  }): SerializedMessage {
    return {
      id: doc._id.toString(),
      room: doc.room,
      sender: doc.sender,
      content: doc.content,
      type: doc.type,
      createdAt: new Date(doc.createdAt).toISOString(),
    };
  }
}
