# CS425: Live Chat System Project

A full-stack, multi-room live chat system and real-time statistics dashboard built with **Next.js**, **NestJS**, and **MongoDB**. A single NestJS server runs **two real-time protocols simultaneously**:

- **WebSocket (Socket.IO)** for bidirectional multi-room live chat (Part 1).
- **Server-Sent Events (SSE)** for unidirectional live statistics streaming to the admin dashboard (Part 2).

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), React 19, Tailwind CSS v4, `socket.io-client`, native `EventSource`
- **Backend:** NestJS 11, `@nestjs/platform-socket.io` + `socket.io`, `@nestjs/common` `@Sse()`, `@nestjs/mongoose`
- **Database:** MongoDB (message, room, and user persistence)

---

## Project Structure

```text
ass2_service/
├── backend/                 # NestJS server (Socket.IO Gateway + SSE Controller + REST + MongoDB)
│   ├── src/
│   │   ├── app.module.ts
│   │   ├── main.ts
│   │   ├── chat/            # Schemas, ChatStateService, ChatService, ChatGateway, ChatController
│   │   └── stats/           # StatsService (sliding window + RxJS stream), StatsController (@Sse)
│   └── .env.example
├── frontend/                # Next.js App Router
│   ├── src/app/
│   │   ├── page.tsx         # Part 1: Multi-room Live Chat Client
│   │   └── admin/page.tsx   # Part 2: Live Statistics Admin Dashboard (EventSource)
│   └── .env.example
├── docker-compose.yml       # Optional local MongoDB 7 container
├── .env.example             # Combined environment variables reference
├── DOCUMENTATION.md         # Complete assignment documentation (ready to export to PDF/DOCX)
└── README.md
```

---

## Prerequisites

- **Node.js** v20+ (tested on v24) and **npm**
- **MongoDB** running locally on `127.0.0.1:27017` (or via Docker Compose / MongoDB Atlas)

---

## Setup & Run Steps

### 1. Start MongoDB

- If MongoDB is already installed locally as a service, ensure it is running on port `27017`.
- Or start MongoDB via Docker Compose:
  ```bash
  docker compose up -d
  ```

### 2. Configure Environment Variables

Copy the example env files:

```bash
# Backend
cp backend/.env.example backend/.env

# Frontend
cp frontend/.env.example frontend/.env.local
```

Default values in `backend/.env`:
- `PORT=4000`
- `MONGODB_URI=mongodb://127.0.0.1:27017/cs425_live_chat`
- `CORS_ORIGIN=http://localhost:3000`
- `ADMIN_PASSCODE=admin123`
- `RATE_LIMIT_MAX_MESSAGES=2`
- `RATE_LIMIT_WINDOW_MS=1000`

### 3. Install Dependencies & Start the NestJS Backend

```bash
cd backend
npm install
npm run start:dev
```

The single NestJS server will start on `http://localhost:4000` serving:
- Socket.IO WebSocket Gateway: `ws://localhost:4000`
- SSE Live Statistics Stream: `http://localhost:4000/api/stats/stream`
- REST API: `http://localhost:4000/api/rooms`, `/api/users`, `/api/health`

### 4. Install Dependencies & Start the Next.js Frontend

Open a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open in your browser:
- **Chat Client (Part 1):** `http://localhost:3000`
- **Admin Statistics Dashboard (Part 2):** `http://localhost:3000/admin`

---

## How Admin Role Assignment Works

On the Chat Client login screen (`http://localhost:3000`):
1. Enter a username (e.g. `admin`).
2. Check **"Join with Admin Permissions (kick & mute users)"**.
3. Enter the passcode matching `ADMIN_PASSCODE` in `backend/.env` (default: `admin123`).

Admin users receive an `ADMIN` badge in the UI and see inline **Mute / Unmute** and **Kick / Un-kick** controls next to other users in the Presence sidebar.

---

## How to Run Multiple Clients & Test Every Feature

Open **3 separate browser tabs or windows** side by side:

- **Tab 1 (`http://localhost:3000`):** Sign in as `alice` (**check Admin**, passcode `admin123`). Joins `#general`.
- **Tab 2 (`http://localhost:3000`):** Sign in as `bob` (regular user). Joins `#general`.
- **Tab 3 (`http://localhost:3000`):** Sign in as `charlie` (regular user). Click `#tech` in the left sidebar.
- **Tab 4 (`http://localhost:3000/admin`):** Open the **Live Statistics Admin Dashboard** (SSE).

### Feature Verification Checklist

1. **Rooms:** Send messages between `alice` and `bob` in `#general`. Confirm `charlie` in `#tech` does **not** receive them.
2. **Typing Indicator:** Start typing in `alice`'s composer — `bob` immediately sees `alice is typing...`. Send or stop typing for 2 seconds and the indicator disappears.
3. **State Recovery:**
   - In `bob`'s tab, click **Simulate Disconnect** in the room header.
   - Have `alice` send 2–3 messages in `#general`.
   - In `bob`'s tab, click **Reconnect & Recover**.
   - `bob` sends its last received message ID to the server and receives **only** the missed messages (zero duplicates, zero missing messages) with a confirmation banner.
4. **Rate Limiting:** Click **4x Burst** (or send >2 messages within 1 second). The server accepts the first 2 messages, rejects the extras, and notifies the client.
5. **Connection State (Presence):** Close `charlie`'s tab or click Disconnect — `alice` and `bob` immediately see `charlie` move from **Online** to **Offline** with a timestamp.
6. **Message Persistence:** Stop the NestJS backend (`Ctrl+C`), start it again (`npm run start:dev`), and refresh a chat tab — full conversation history is loaded from MongoDB.
7. **Admin Permissions (Kick & Mute):**
   - As `alice` (Admin), click **Mute** next to `bob`. A system message appears in the room, `bob` gets a `MUTED` badge, and `bob` cannot send messages.
   - Click **Kick** next to `bob` — `bob` is removed from `#general`, prevented from rejoining, and room members see the kick system notice. (Admin can also click **Un-kick** to restore access.)
8. **Part 2 SSE Live Dashboard:** Watch Tab 4 (`/admin`) while chatting across rooms — **Messages / Minute**, **Largest Room**, **Most Active User**, and **Connected Users** update live without refreshing the page.
