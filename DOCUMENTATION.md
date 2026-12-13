# CS425: Live Chat System Project — Documentation

**University:** MSA University  
**Course:** CS425 — Service-Oriented Computing  
**Student Name:** `[Your Full Name]`  
**Student ID:** `[Your Student ID]`  
**Date:** December 2026  

---

## 1. Project Overview

This project implements a full-stack, multi-room live chat system paired with a real-time admin statistics dashboard. Building beyond the single-room Socket.IO chat from the Week 7 lab, this system introduces server-side multi-room state management, typing indicators, disconnect/reconnect state recovery, sliding-window rate limiting, global online/offline presence tracking, MongoDB persistence, and admin moderation (kick/mute).

A key architectural goal of the project is running **two distinct real-time protocols concurrently from a single NestJS server**:
1. **WebSocket (Socket.IO)** for low-latency, bidirectional chat communication between clients and rooms.
2. **Server-Sent Events (SSE)** for unidirectional, server-pushed real-time statistics consumed by the Next.js admin dashboard via the browser's native `EventSource` API.

---

## 2. System Architecture

```mermaid
flowchart LR
    subgraph NextJS["Next.js Frontend (Port 3000)"]
        ChatUI["Chat Client Page (/) \n socket.io-client"]
        AdminUI["Admin Stats Dashboard (/admin) \n Native EventSource"]
    end

    subgraph NestJS["Single NestJS Backend Server (Port 4000)"]
        Gateway["ChatGateway \n (Socket.IO WebSocket)"]
        RestCtrl["ChatController \n (REST /api/*)"]
        SseCtrl["StatsController \n (SSE /api/stats/stream)"]
        StateSvc["ChatStateService \n (In-Memory Maps: Rooms, Presence, Typing, Rate Limit)"]
        ChatSvc["ChatService \n (Persistence & Recovery)"]
        StatsSvc["StatsService \n (RxJS Subject + 60s Sliding Window)"]
    end

    Mongo[("MongoDB \n messages, rooms, users")]

    ChatUI <-->|"Bidirectional Socket.IO"| Gateway
    ChatUI -.->|"Optional REST"| RestCtrl
    AdminUI <--|"Unidirectional SSE Stream"| SseCtrl

    Gateway --> StateSvc
    Gateway --> ChatSvc
    RestCtrl --> ChatSvc
    ChatSvc --> StatsSvc
    SseCtrl --> StatsSvc
    ChatSvc <--> Mongo
```

---

## 3. Setup and Run Steps

1. **Start MongoDB** locally on `127.0.0.1:27017` (or run `docker compose up -d`).
2. **Configure environment files:**
   - Copy `backend/.env.example` to `backend/.env`.
   - Copy `frontend/.env.example` to `frontend/.env.local`.
3. **Start the NestJS Backend:**
   ```bash
   cd backend
   npm install
   npm run start:dev
   ```
4. **Start the Next.js Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
5. **Open multiple clients:**
   - Chat Client: `http://localhost:3000` (open 2–3 tabs with different usernames; check "Join with Admin Permissions" + passcode `admin123` in one tab).
   - Live Stats Admin Dashboard: `http://localhost:3000/admin`.

---

## 4. Environment Variables

Matches `.env.example`, `backend/.env.example`, and `frontend/.env.example`:

| Variable | Default Value | Description |
| --- | --- | --- |
| `PORT` | `4000` | Port for the NestJS server (WebSocket + SSE + REST). |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/cs425_live_chat` | MongoDB connection URI. |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed frontend origin(s) for CORS. |
| `ADMIN_PASSCODE` | `admin123` | Passcode used on login to assign the `admin` role. |
| `RATE_LIMIT_MAX_MESSAGES` | `2` | Max messages allowed per user within the rate-limit window. |
| `RATE_LIMIT_WINDOW_MS` | `1000` | Rate-limit sliding window duration in milliseconds. |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Backend HTTP base URL for Next.js (REST & SSE). |
| `NEXT_PUBLIC_WS_URL` | `http://localhost:4000` | Backend Socket.IO URL for Next.js chat client. |

---

## 5. MongoDB Schema and Collections

Database: `cs425_live_chat`

### 5.1 `messages` Collection
| Field | Type | Constraints / Index | Description |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Primary Key (monotonic) | Unique message ID used for chronological ordering & state recovery. |
| `room` | `String` | Required, Indexed | Room name where the message was sent. |
| `sender` | `String` | Required, Indexed | Username of sender (or `'system'` for admin notices). |
| `content` | `String` | Required | Message text body. |
| `type` | `String` | Enum: `'chat' \| 'system'` | Distinguishes user chat messages from system/moderation notices. |
| `createdAt` | `Date` | Auto timestamp, Indexed | Message creation timestamp. |

Compound index: `{ room: 1, _id: 1 }` for fast room history and `$gt` state recovery queries.

### 5.2 `rooms` Collection
| Field | Type | Constraints | Description |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Primary Key | Unique room identifier. |
| `name` | `String` | Required, Unique, Lowercase | Room slug (e.g., `general`, `tech`, `random`, `announcements`). |
| `description` | `String` | Default `""` | Short room description. |
| `createdBy` | `String` | Default `'system'` | Creator username. |
| `createdAt` | `Date` | Auto timestamp | Creation timestamp. |

### 5.3 `users` Collection
| Field | Type | Constraints | Description |
| --- | --- | --- | --- |
| `_id` | `ObjectId` | Primary Key | Unique user identifier. |
| `username` | `String` | Required, Unique | Display/login username. |
| `role` | `String` | Enum: `'user' \| 'admin'` | Role governing kick/mute permissions. |
| `isMuted` | `Boolean` | Default `false` | Whether the user is currently muted by an admin. |
| `kickedFromRooms` | `String[]` | Default `[]` | Rooms from which the user has been kicked. |
| `lastSeen` | `Date` | Default `now` | Last active timestamp shown when offline. |

---

## 6. Routes, WebSocket Events, and SSE Endpoint

### 6.1 REST Endpoints
| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check returning `{ status: "ok", timestamp }`. |
| `GET` | `/api/rooms` | Lists all rooms with current online member counts and member lists. |
| `POST` | `/api/rooms` | Creates a new room (`{ name, description?, createdBy? }`). |
| `GET` | `/api/rooms/:room/messages` | Returns room history (`?limit=100`) or messages after an ID (`?afterId=<objectId>`). |
| `GET` | `/api/users` | Returns all known users with online/offline presence, role, and mute status. |
| `GET` | `/api/stats/snapshot` | Returns a one-time JSON snapshot of current live statistics. |

### 6.2 SSE Endpoint
| Method | Path | Content-Type | Payload |
| --- | --- | --- | --- |
| `GET` | `/api/stats/stream` | `text/event-stream` | Pushes `LiveStatsPayload` JSON on initial connect, on every chat/connection event, and every 2 seconds: `{ messagesPerMinute, largestRoom: { name, memberCount }, mostActiveUser: { username, messageCount }, connectedUsers, connectedSockets, totalMessages, rooms[], topUsers[], timestamp }`. |

### 6.3 WebSocket (Socket.IO) Events

#### Client → Server
| Event | Payload | Purpose |
| --- | --- | --- |
| `register` | `{ username: string, adminPasscode?: string }` | Registers socket session, assigns `user`/`admin` role, broadcasts presence. |
| `createRoom` | `{ name: string, description?: string }` | Creates a new room in MongoDB and broadcasts updated room list. |
| `joinRoom` | `{ room: string, lastMessageId?: string }` | Joins a room (enforces kick check); triggers state recovery if `lastMessageId` is supplied, else sends full history. |
| `leaveRoom` | `{ room: string }` | Leaves a room and updates room membership & presence. |
| `sendMessage` | `{ room: string, content: string }` | Validates membership, mute status, and rate limit; persists message and emits to `room` only. |
| `typing` | `{ room: string, isTyping: boolean }` | Updates typing state and broadcasts to other members in `room`. |
| `recoverState` | `{ room: string, lastMessageId: string }` | Explicitly requests all messages in `room` created strictly after `lastMessageId`. |
| `kickUser` | `{ targetUsername: string, room: string, reason?: string }` | Admin-only: removes user from room, blocks rejoin, broadcasts system notice. |
| `unkickUser` | `{ targetUsername: string, room: string }` | Admin-only: removes room ban so user can rejoin. |
| `muteUser` | `{ targetUsername: string, room?: string, muted: boolean }` | Admin-only: mutes or unmutes user and broadcasts system notice. |

#### Server → Client
| Event | Payload | Scope |
| --- | --- | --- |
| `registered` | `{ username, role, isMuted, kickedFromRooms }` | Requesting client |
| `roomHistory` | `{ room, messages[] }` | Requesting client |
| `stateRecovered` | `{ room, messages[], recoveredCount }` | Requesting client |
| `newMessage` | `{ id, room, sender, content, type, createdAt }` | Room members only (`server.to(room)`) |
| `roomMembersUpdate` | `{ room, members[] }` | Room members only |
| `typingUpdate` | `{ room, typingUsers[] }` | Other room members (`client.to(room)`) |
| `presenceUpdate` | `UserPresence[]` | All connected clients |
| `roomsUpdate` | `RoomInfo[]` | All connected clients |
| `rateLimitExceeded` | `{ message, retryAfterMs, limit, windowMs }` | Offending client |
| `userKicked` | `{ room, kickedBy, reason }` | Target user's sockets |
| `userUnkicked` | `{ room, by }` | Target user's sockets |
| `muteStatusChanged` | `{ isMuted, by }` | Target user's sockets |
| `errorEvent` | `{ code, message, room? }` | Requesting client |

---

## 7. Implementation Details

### Part 1: WebSocket Core Features
1. **Rooms (`ChatStateService` + `ChatGateway`):** Maintained via `roomSockets: Map<string, Set<string>>` and `sockets: Map<string, SocketSession>`, paired with Socket.IO room channels (`client.join(room)` / `client.leave(room)`). Messages are emitted exclusively via `this.server.to(room).emit('newMessage', savedMessage)`.
2. **Typing Indicator:** Tracked per room in `roomTyping: Map<string, Set<string>>`. The Next.js client emits `typing: true` on input and automatically emits `typing: false` after 2 seconds of inactivity or upon sending a message. The server broadcasts `typingUpdate` only to other users in the same room via `client.to(room).emit(...)`.
3. **State Recovery:** The client tracks `lastMessageIdByRoomRef` for every room. On reconnect (either automatic or via the **Simulate Disconnect / Reconnect & Recover** button), the client passes `lastMessageId` in `joinRoom` (or emits `recoverState`). The server queries MongoDB for `{ room, _id: { $gt: new Types.ObjectId(lastMessageId) } }` sorted ascending by `_id`, returning strictly missed messages. The client merges by message `id` so no duplicates or gaps occur.
4. **Rate Limiting:** Implemented in `ChatStateService.checkRateLimit(username)` using a per-user sliding window of timestamps (`rateLimitWindows: Map<string, number[]>`). If a user sends more than `RATE_LIMIT_MAX_MESSAGES` (default `2`) within `RATE_LIMIT_WINDOW_MS` (`1000ms`), the message is rejected without saving or broadcasting and `rateLimitExceeded` is emitted to that client.
5. **Connection State (Presence):** `userSockets: Map<string, Set<string>>` tracks active sockets per user (supporting multiple tabs). A user transitions offline only when all their sockets disconnect, updating `lastSeen` in MongoDB and broadcasting `presenceUpdate` to all connected clients.
6. **Message Persistence:** Every chat and system message is saved to the MongoDB `messages` collection via Mongoose before broadcasting. Default rooms are seeded on startup (`OnModuleInit`), and room history survives server restarts.
7. **Admin Permissions:** Admin role is granted by providing `ADMIN_PASSCODE` at login. `kickUser` persists the room in `kickedFromRooms`, forces the target's sockets out of the room, blocks rejoining, and posts a system message. `muteUser` persists `isMuted` in MongoDB, blocks `sendMessage` with a `MUTED` error, and posts a system notice visible to all room members.

### Part 2: SSE & Live Statistics Dashboard
- `StatsService` maintains an in-memory 60-second sliding window of message timestamps (`messagesPerMinute`), live per-room member counts (`largestRoom`), persisted + live per-user message counts (`mostActiveUser`), and unique online user count (`connectedUsers`). On startup, historical counts are hydrated from MongoDB aggregation pipelines.
- `StatsController` exposes `GET /api/stats/stream` decorated with `@Sse('stream')` inside the same NestJS process. It merges an initial emission, an RxJS `Subject` triggered on every chat/connection event, and a 2-second `interval` so sliding-window rates decay smoothly.
- `frontend/src/app/admin/page.tsx` opens `new EventSource(\`${API_URL}/api/stats/stream\`)` and updates all KPI cards, the live activity chart, the rooms breakdown table, and the top active users leaderboard without any manual page refresh.

---

## 8. Screenshots

> Insert screenshots of the running application here before exporting to PDF/DOCX:
> 1. Login screen (showing Admin passcode option)
> 2. Multi-room chat isolation (two clients in `#general`, one in `#tech`)
> 3. Typing indicator active in `#general`
> 4. State recovery banner after Disconnect → Reconnect
> 5. Rate-limit warning banner after burst messages
> 6. Admin Mute & Kick action with system notice in room
> 7. Live Statistics Admin Dashboard (`/admin`) updating over SSE
