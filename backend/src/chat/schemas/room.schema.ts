import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RoomDocument = HydratedDocument<Room>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class Room {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  name: string;

  @Prop({ default: '' })
  description: string;

  @Prop({ default: 'system' })
  createdBy: string;

  createdAt: Date;
}

export const RoomSchema = SchemaFactory.createForClass(Room);
