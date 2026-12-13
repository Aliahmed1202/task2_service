import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true, unique: true, trim: true })
  username: string;

  @Prop({ default: 'user', enum: ['user', 'admin'] })
  role: 'user' | 'admin';

  @Prop({ default: false })
  isMuted: boolean;

  @Prop({ type: [String], default: [] })
  kickedFromRooms: string[];

  @Prop({ default: () => new Date() })
  lastSeen: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
