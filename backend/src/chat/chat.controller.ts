import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ChatService } from './chat.service';

@Controller('api')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('health')
  health() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('rooms')
  async getRooms() {
    return this.chatService.listRooms();
  }

  @Post('rooms')
  async createRoom(
    @Body() body: { name?: string; description?: string; createdBy?: string },
  ) {
    const name = body?.name?.trim();
    if (!name || name.length < 2 || name.length > 32) {
      throw new BadRequestException(
        'Room name must be between 2 and 32 characters.',
      );
    }
    const room = await this.chatService.createRoom(
      name,
      body.description ?? '',
      body.createdBy ?? 'rest-api',
    );
    return {
      name: room.name,
      description: room.description,
      createdBy: room.createdBy,
    };
  }

  @Get('rooms/:room/messages')
  async getRoomMessages(
    @Param('room') room: string,
    @Query('afterId') afterId?: string,
    @Query('limit') limit?: string,
  ) {
    const normalized = room.trim().toLowerCase();
    if (afterId) {
      return this.chatService.getMessagesAfter(normalized, afterId);
    }
    const parsedLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return this.chatService.getRoomHistory(normalized, parsedLimit);
  }

  @Get('users')
  async getUsers() {
    return this.chatService.getAllUsersPresence();
  }
}
