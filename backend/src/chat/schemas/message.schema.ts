import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MessageDocument = HydratedDocument<Message>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class Message {
  @Prop({ required: true, index: true })
  room: string;

  @Prop({ required: true, index: true })
  sender: string;

  @Prop({ required: true })
  content: string;

  @Prop({ default: 'chat', enum: ['chat', 'system'] })
  type: 'chat' | 'system';

  createdAt: Date;
}

export const MessageSchema = SchemaFactory.createForClass(Message);
MessageSchema.index({ room: 1, _id: 1 });
MessageSchema.index({ createdAt: -1 });
