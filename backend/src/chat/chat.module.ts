import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Message, MessageSchema } from './schemas/message.schema';
import { Room, RoomSchema } from './schemas/room.schema';
import { User, UserSchema } from './schemas/user.schema';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { ChatStateService } from './chat-state.service';
import { ChatController } from './chat.controller';
import { StatsModule } from '../stats/stats.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Message.name, schema: MessageSchema },
      { name: Room.name, schema: RoomSchema },
      { name: User.name, schema: UserSchema },
    ]),
    StatsModule,
  ],
  controllers: [ChatController],
  providers: [ChatGateway, ChatService, ChatStateService],
  exports: [ChatService, ChatStateService],
})
export class ChatModule {}
