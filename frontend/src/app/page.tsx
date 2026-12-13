'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Hash,
  LogOut,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { WS_URL } from '@/lib/config';
import {
  ChatMessage,
  RoomInfo,
  UserPresence,
  UserRole,
} from '@/lib/types';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function ChatClientPage() {
  // Login / identity state
  const [usernameInput, setUsernameInput] = useState('');
  const [joinAsAdmin, setJoinAsAdmin] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: UserRole;
    isMuted: boolean;
    kickedFromRooms: string[];
  } | null>(null);

  // Connection & room state
  const [isConnected, setIsConnected] = useState(false);
  const [isManuallyDisconnected, setIsManuallyDisconnected] = useState(false);
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [activeRoom, setActiveRoom] = useState<string>('general');
  const [messagesByRoom, setMessagesByRoom] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [roomMembers, setRoomMembers] = useState<string[]>([]);
  const [presenceList, setPresenceList] = useState<UserPresence[]>([]);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  // Create room state
  const [showNewRoomForm, setShowNewRoomForm] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');

  // Composer & notices
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<{
    type: 'info' | 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Refs for socket listeners (avoid stale closures)
  const socketRef = useRef<Socket | null>(null);
  const credentialsRef = useRef<{
    username: string;
    adminPasscode: string;
  } | null>(null);
  const activeRoomRef = useRef<string>('general');
  const lastMessageIdByRoomRef = useRef<Record<string, string>>({});
  const isTypingRef = useRef<boolean>(false);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback(
    (type: 'info' | 'success' | 'warning' | 'error', text: string, ms = 5000) => {
      setNotice({ type, text });
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => {
        setNotice(null);
      }, ms);
    },
    [],
  );

  const mergeMessages = useCallback(
    (room: string, incoming: ChatMessage[], replace = false) => {
      setMessagesByRoom((prev) => {
        const existing = replace ? [] : prev[room] ?? [];
        const seen = new Set(existing.map((m) => m.id));
        const merged = [...existing];
        for (const msg of incoming) {
          if (!seen.has(msg.id)) {
            seen.add(msg.id);
            merged.push(msg);
          }
        }
        if (merged.length > 0) {
          lastMessageIdByRoomRef.current[room] = merged[merged.length - 1].id;
        }
        return {
          ...prev,
          [room]: merged,
        };
      });
    },
    [],
  );

  const joinRoomOnSocket = useCallback(
    (room: string, useRecovery = false) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) return;

      const normalized = room.trim().toLowerCase();
      activeRoomRef.current = normalized;
      setActiveRoom(normalized);
      setTypingUsers([]);

      const lastId = useRecovery
        ? lastMessageIdByRoomRef.current[normalized]
        : undefined;

      socket.emit('joinRoom', {
        room: normalized,
        ...(lastId ? { lastMessageId: lastId } : {}),
      });
    },
    [],
  );

  const connectAndRegister = useCallback(
    (username: string, passcode: string) => {
      setAuthError(null);
      credentialsRef.current = { username, adminPasscode: passcode };

      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
      }

      const socket = io(WS_URL, {
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
      });

      socketRef.current = socket;

      socket.on('connect', () => {
        setIsConnected(true);
        setIsManuallyDisconnected(false);
        const creds = credentialsRef.current;
        if (creds) {
          socket.emit('register', {
            username: creds.username,
            adminPasscode: creds.adminPasscode,
          });
        }
      });

      socket.on('disconnect', () => {
        setIsConnected(false);
        setTypingUsers([]);
      });

      socket.on(
        'registered',
        (data: {
          username: string;
          role: UserRole;
          isMuted: boolean;
          kickedFromRooms: string[];
        }) => {
          setCurrentUser(data);
          setAuthError(null);

          const targetRoom = activeRoomRef.current || 'general';
          const hasLastId = Boolean(lastMessageIdByRoomRef.current[targetRoom]);
          // If we already have a lastMessageId for this room, trigger state recovery!
          joinRoomOnSocket(targetRoom, hasLastId);
        },
      );

      socket.on('roomsUpdate', (updatedRooms: RoomInfo[]) => {
        setRooms(updatedRooms);
      });

      socket.on('presenceUpdate', (users: UserPresence[]) => {
        setPresenceList(users);
        const creds = credentialsRef.current;
        if (creds) {
          const me = users.find((u) => u.username === creds.username);
          if (me) {
            setCurrentUser((prev) =>
              prev
                ? {
                    ...prev,
                    role: me.role,
                    isMuted: me.isMuted,
                    kickedFromRooms: me.kickedFromRooms,
                  }
                : prev,
            );
          }
        }
      });

      socket.on(
        'roomHistory',
        (data: { room: string; messages: ChatMessage[] }) => {
          mergeMessages(data.room, data.messages, true);
        },
      );

      socket.on(
        'stateRecovered',
        (data: {
          room: string;
          messages: ChatMessage[];
          recoveredCount: number;
        }) => {
          mergeMessages(data.room, data.messages, false);
          showNotice(
            'success',
            data.recoveredCount > 0
              ? `State recovered for #${data.room}: synced ${data.recoveredCount} missed message(s) with no duplicates.`
              : `Reconnected to #${data.room}: conversation is already up to date (0 missed messages).`,
            6000,
          );
        },
      );

      socket.on('newMessage', (msg: ChatMessage) => {
        mergeMessages(msg.room, [msg], false);
      });

      socket.on(
        'roomMembersUpdate',
        (data: { room: string; members: string[] }) => {
          if (data.room === activeRoomRef.current) {
            setRoomMembers(data.members);
          }
        },
      );

      socket.on(
        'typingUpdate',
        (data: { room: string; typingUsers: string[] }) => {
          if (data.room === activeRoomRef.current) {
            const me = credentialsRef.current?.username;
            setTypingUsers(data.typingUsers.filter((u) => u !== me));
          }
        },
      );

      socket.on(
        'rateLimitExceeded',
        (data: { message: string; retryAfterMs: number }) => {
          showNotice('warning', data.message, 3500);
        },
      );

      socket.on(
        'userKicked',
        (data: { room: string; kickedBy: string; reason: string }) => {
          showNotice(
            'error',
            `You were kicked from #${data.room} by ${data.kickedBy} (${data.reason}).`,
            7000,
          );
          if (activeRoomRef.current === data.room) {
            setRoomMembers([]);
            setTypingUsers([]);
          }
        },
      );

      socket.on('userUnkicked', (data: { room: string; by: string }) => {
        showNotice(
          'success',
          `You were un-kicked from #${data.room} by ${data.by}. You can now rejoin.`,
          5000,
        );
      });

      socket.on(
        'muteStatusChanged',
        (data: { isMuted: boolean; by: string }) => {
          setCurrentUser((prev) =>
            prev ? { ...prev, isMuted: data.isMuted } : prev,
          );
          showNotice(
            data.isMuted ? 'error' : 'success',
            data.isMuted
              ? `You have been muted by admin ${data.by}.`
              : `You have been unmuted by admin ${data.by}.`,
            6000,
          );
        },
      );

      socket.on(
        'errorEvent',
        (data: { code?: string; message: string; room?: string }) => {
          if (
            data.code === 'INVALID_USERNAME' ||
            data.code === 'INVALID_ADMIN_PASSCODE'
          ) {
            setAuthError(data.message);
            socket.disconnect();
            return;
          }
          showNotice('error', data.message, 5000);
        },
      );
    },
    [joinRoomOnSocket, mergeMessages, showNotice],
  );

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
      }
    };
  }, []);

  const currentMessages = useMemo(
    () => messagesByRoom[activeRoom] ?? [],
    [messagesByRoom, activeRoom],
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentMessages.length, activeRoom]);

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usernameInput.trim();
    if (cleaned.length < 2) {
      setAuthError('Please enter a username (at least 2 characters).');
      return;
    }
    connectAndRegister(cleaned, joinAsAdmin ? adminPasscode.trim() : '');
  };

  const handleLogout = () => {
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    credentialsRef.current = null;
    lastMessageIdByRoomRef.current = {};
    setCurrentUser(null);
    setIsConnected(false);
    setIsManuallyDisconnected(false);
    setMessagesByRoom({});
    setRoomMembers([]);
    setTypingUsers([]);
    setNotice(null);
  };

  const handleSimulateDisconnect = () => {
    const socket = socketRef.current;
    if (!socket) return;
    if (socket.connected) {
      setIsManuallyDisconnected(true);
      socket.disconnect();
      showNotice(
        'info',
        `Disconnected from server. Last received message ID in #${activeRoom}: ${
          lastMessageIdByRoomRef.current[activeRoom]?.slice(-6) ?? 'none'
        }. Send messages from another client, then click Reconnect to test state recovery.`,
        8000,
      );
    } else {
      setIsManuallyDisconnected(false);
      socket.connect();
    }
  };

  const stopTyping = useCallback(() => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (isTypingRef.current && socketRef.current?.connected) {
      isTypingRef.current = false;
      socketRef.current.emit('typing', {
        room: activeRoomRef.current,
        isTyping: false,
      });
    }
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!socketRef.current?.connected || currentUser?.isMuted) return;

    if (val.trim().length === 0) {
      stopTyping();
      return;
    }

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socketRef.current.emit('typing', {
        room: activeRoomRef.current,
        isTyping: true,
      });
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      stopTyping();
    }, 2000);
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content || !socketRef.current?.connected) return;

    stopTyping();
    socketRef.current.emit('sendMessage', {
      room: activeRoom,
      content,
    });
    setDraft('');
  };

  const handleBurstTest = () => {
    if (!socketRef.current?.connected) return;
    for (let i = 1; i <= 4; i++) {
      socketRef.current.emit('sendMessage', {
        room: activeRoom,
        content: `Rate-limit burst test #${i}`,
      });
    }
  };

  const handleSelectRoom = (roomName: string) => {
    if (roomName === activeRoom && isConnected) return;
    stopTyping();
    if (isConnected) {
      joinRoomOnSocket(roomName, false);
    } else {
      activeRoomRef.current = roomName;
      setActiveRoom(roomName);
    }
  };

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newRoomName.trim();
    if (!name || !socketRef.current?.connected) return;
    socketRef.current.emit('createRoom', {
      name,
      description: newRoomDesc.trim(),
    });
    const normalized = name.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    setNewRoomName('');
    setNewRoomDesc('');
    setShowNewRoomForm(false);
    setTimeout(() => joinRoomOnSocket(normalized, false), 150);
  };

  const handleKick = (targetUsername: string) => {
    socketRef.current?.emit('kickUser', {
      targetUsername,
      room: activeRoom,
      reason: 'Removed by room admin',
    });
  };

  const handleUnkick = (targetUsername: string, room: string) => {
    socketRef.current?.emit('unkickUser', {
      targetUsername,
      room,
    });
  };

  const handleToggleMute = (targetUsername: string, currentlyMuted: boolean) => {
    socketRef.current?.emit('muteUser', {
      targetUsername,
      room: activeRoom,
      muted: !currentlyMuted,
    });
  };

  const isKickedFromActiveRoom =
    currentUser?.kickedFromRooms?.includes(activeRoom) ?? false;

  const onlineUsers = presenceList.filter((u) => u.online);
  const offlineUsers = presenceList.filter((u) => !u.online);

  // Login screen
  if (!currentUser) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl">
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-white">
              Join Live Chat
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Open multiple browser tabs or windows with different usernames to
              test rooms, typing indicators, presence, state recovery, and admin
              controls.
            </p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Username
              </label>
              <input
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="e.g. alice, bob, admin"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                autoFocus
                required
              />
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={joinAsAdmin}
                  onChange={(e) => setJoinAsAdmin(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-amber-400" />
                  Join with Admin Permissions (kick &amp; mute users)
                </span>
              </label>

              {joinAsAdmin && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Admin Passcode (default in <code>.env</code>: <code>admin123</code>)
                  </label>
                  <input
                    type="password"
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    placeholder="Enter admin passcode"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                    required
                  />
                </div>
              )}
            </div>

            {authError && (
              <div className="rounded-xl border border-red-800/80 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="submit"
              className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-sm py-2.5 transition-colors shadow-lg shadow-indigo-600/20 cursor-pointer"
            >
              Connect to Chat
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 max-w-7xl w-full mx-auto px-4 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-3.5rem)] min-h-[600px]">
      {/* LEFT SIDEBAR: ROOMS */}
      <aside className="lg:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Chat Rooms
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Messages stay isolated per room
            </p>
          </div>
          <button
            onClick={() => setShowNewRoomForm((v) => !v)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
            title="Create new room"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {showNewRoomForm && (
          <form
            onSubmit={handleCreateRoom}
            className="p-3 border-b border-slate-800 bg-slate-950/60 space-y-2"
          >
            <input
              type="text"
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Room name (e.g. cs425-lab)"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
              required
            />
            <input
              type="text"
              value={newRoomDesc}
              onChange={(e) => setNewRoomDesc(e.target.value)}
              placeholder="Short description (optional)"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 py-1.5 text-xs font-medium text-white cursor-pointer"
            >
              Create &amp; Join
            </button>
          </form>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {rooms.map((room) => {
            const isActive = room.name === activeRoom;
            const isKicked = currentUser.kickedFromRooms.includes(room.name);
            return (
              <button
                key={room.name}
                onClick={() => handleSelectRoom(room.name)}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600/20 border border-indigo-500/40 text-white'
                    : 'hover:bg-slate-800/70 text-slate-300 border border-transparent'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Hash className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    <span className="text-sm font-medium truncate">
                      {room.name}
                    </span>
                    {isKicked && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-950 text-red-300 border border-red-800/70">
                        kicked
                      </span>
                    )}
                  </div>
                  {room.description && (
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">
                      {room.description}
                    </p>
                  )}
                </div>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 shrink-0">
                  {room.memberCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Logged-in user footer */}
        <div className="p-3 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium text-white truncate">
                {currentUser.username}
              </span>
              {currentUser.role === 'admin' && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  ADMIN
                </span>
              )}
              {currentUser.isMuted && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40">
                  MUTED
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {isConnected ? 'Socket.IO Connected' : 'Disconnected'}
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Switch user / Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* CENTER: ACTIVE ROOM MESSAGES */}
      <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col overflow-hidden">
        {/* Room Header + State Recovery Controls */}
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-950/40">
          <div>
            <div className="flex items-center gap-2">
              <Hash className="h-4 w-4 text-indigo-400" />
              <h2 className="text-base font-semibold text-white">
                {activeRoom}
              </h2>
              <span className="text-xs text-slate-400">
                ({roomMembers.length} in room)
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Last synced ID:{' '}
              <code className="text-slate-300">
                {lastMessageIdByRoomRef.current[activeRoom]
                  ? `...${lastMessageIdByRoomRef.current[activeRoom].slice(-8)}`
                  : 'none'}
              </code>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                isConnected
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
                  : 'bg-red-950/60 text-red-300 border-red-800/70'
              }`}
            >
              {isConnected ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              {isConnected ? 'Online' : 'Offline'}
            </span>

            <button
              onClick={handleSimulateDisconnect}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                isConnected
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-500'
              }`}
              title="Test State Recovery: disconnect, have another user send messages, then reconnect"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isConnected
                ? 'Simulate Disconnect'
                : isManuallyDisconnected
                  ? 'Reconnect & Recover'
                  : 'Reconnect'}
            </button>
          </div>
        </div>

        {/* Notification Banner */}
        {notice && (
          <div
            className={`px-4 py-2.5 text-xs flex items-center gap-2 border-b ${
              notice.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-800/70 text-emerald-200'
                : notice.type === 'warning'
                  ? 'bg-amber-950/70 border-amber-800/70 text-amber-200'
                  : notice.type === 'error'
                    ? 'bg-red-950/70 border-red-800/70 text-red-200'
                    : 'bg-sky-950/70 border-sky-800/70 text-sky-200'
            }`}
          >
            {notice.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {isKickedFromActiveRoom ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
              <Ban className="h-10 w-10 text-red-400 mb-3" />
              <p className="text-sm font-medium text-red-300">
                You were kicked from #{activeRoom}
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Select another room on the left or wait for an admin to un-kick
                you.
              </p>
            </div>
          ) : currentMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 text-sm">
              <Hash className="h-8 w-8 mb-2 opacity-40" />
              <p>No messages in #{activeRoom} yet.</p>
              <p className="text-xs mt-1">
                Start the conversation — all messages persist in MongoDB.
              </p>
            </div>
          ) : (
            currentMessages.map((msg) => {
              if (msg.type === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="flex justify-center"
                  >
                    <span className="text-[11px] px-3 py-1 rounded-full bg-slate-800/80 text-amber-300 border border-slate-700/70">
                      {msg.content} · {formatTime(msg.createdAt)}
                    </span>
                  </div>
                );
              }

              const isMe = msg.sender === currentUser.username;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-baseline gap-2 mb-1 px-1">
                    <span
                      className={`text-xs font-semibold ${
                        isMe ? 'text-indigo-300' : 'text-slate-300'
                      }`}
                    >
                      {msg.sender}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {formatTime(msg.createdAt)}
                    </span>
                  </div>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words ${
                      isMe
                        ? 'bg-indigo-600 text-white rounded-tr-sm'
                        : 'bg-slate-800 text-slate-100 rounded-tl-sm border border-slate-700/60'
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Typing Indicator Bar */}
        <div className="px-4 h-6 flex items-center text-xs text-indigo-300/90 bg-slate-950/30">
          {typingUsers.length > 0 && (
            <span className="animate-pulse">
              {typingUsers.length === 1
                ? `${typingUsers[0]} is typing...`
                : `${typingUsers.join(', ')} are typing...`}
            </span>
          )}
        </div>

        {/* Message Composer */}
        <form
          onSubmit={handleSendMessage}
          className="p-3 border-t border-slate-800 bg-slate-950/50 flex items-center gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            disabled={
              !isConnected || currentUser.isMuted || isKickedFromActiveRoom
            }
            placeholder={
              !isConnected
                ? 'Disconnected — reconnect to send messages'
                : currentUser.isMuted
                  ? 'You are muted by an admin'
                  : isKickedFromActiveRoom
                    ? `You were kicked from #${activeRoom}`
                    : `Message #${activeRoom}...`
            }
            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />

          <button
            type="button"
            onClick={handleBurstTest}
            disabled={
              !isConnected || currentUser.isMuted || isKickedFromActiveRoom
            }
            title="Send 4 messages at once to demonstrate server-side rate limiting"
            className="px-2.5 py-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-medium flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <Zap className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">4x Burst</span>
          </button>

          <button
            type="submit"
            disabled={
              !isConnected ||
              !draft.trim() ||
              currentUser.isMuted ||
              isKickedFromActiveRoom
            }
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-sm font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        </form>
      </section>

      {/* RIGHT SIDEBAR: PRESENCE & ADMIN MODERATION */}
      <aside className="lg:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/70 flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Presence ({onlineUsers.length} online)
            </h2>
          </div>
          {currentUser.role === 'admin' && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
              Admin Tools
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Online users */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400/90 mb-2">
              Online — {onlineUsers.length}
            </p>
            <div className="space-y-1.5">
              {onlineUsers.map((u) => {
                const isSelf = u.username === currentUser.username;
                const isKickedHere = u.kickedFromRooms.includes(activeRoom);
                return (
                  <div
                    key={u.username}
                    className="rounded-xl border border-slate-800 bg-slate-950/50 px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                        <span className="text-xs font-medium text-white truncate">
                          {u.username}
                          {isSelf ? ' (you)' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {u.role === 'admin' && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                            ADMIN
                          </span>
                        )}
                        {u.isMuted && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">
                            MUTED
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>
                        {u.currentRoom ? `in #${u.currentRoom}` : 'lobby'}
                      </span>

                      {currentUser.role === 'admin' && !isSelf && (
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() =>
                              handleToggleMute(u.username, u.isMuted)
                            }
                            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
                            title={u.isMuted ? 'Unmute user' : 'Mute user'}
                          >
                            {u.isMuted ? (
                              <>
                                <Volume2 className="h-3 w-3 text-emerald-400" />
                                Unmute
                              </>
                            ) : (
                              <>
                                <VolumeX className="h-3 w-3 text-amber-400" />
                                Mute
                              </>
                            )}
                          </button>

                          {isKickedHere ? (
                            <button
                              onClick={() =>
                                handleUnkick(u.username, activeRoom)
                              }
                              className="px-1.5 py-0.5 rounded bg-emerald-950 hover:bg-emerald-900 text-emerald-300 cursor-pointer"
                              title={`Allow ${u.username} back into #${activeRoom}`}
                            >
                              Un-kick
                            </button>
                          ) : (
                            <button
                              onClick={() => handleKick(u.username)}
                              className="px-1.5 py-0.5 rounded bg-red-950 hover:bg-red-900 text-red-300 flex items-center gap-1 cursor-pointer"
                              title={`Kick ${u.username} from #${activeRoom}`}
                            >
                              <Ban className="h-3 w-3" />
                              Kick
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Offline users */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Offline — {offlineUsers.length}
            </p>
            <div className="space-y-1.5">
              {offlineUsers.length === 0 ? (
                <p className="text-xs text-slate-600">No offline users yet.</p>
              ) : (
                offlineUsers.map((u) => (
                  <div
                    key={u.username}
                    className="rounded-xl border border-slate-800/60 bg-slate-950/30 px-2.5 py-2 opacity-75"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="h-2 w-2 rounded-full bg-slate-600 shrink-0" />
                        <span className="text-xs text-slate-300 truncate">
                          {u.username}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {formatTime(u.lastSeen)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
