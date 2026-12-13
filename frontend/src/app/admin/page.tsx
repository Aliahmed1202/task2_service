'use client';

import React, { useEffect, useState } from 'react';
import {
  Activity,
  Award,
  Hash,
  MessageSquare,
  Radio,
  Users,
  WifiOff,
} from 'lucide-react';
import { API_URL } from '@/lib/config';
import { LiveStatsPayload } from '@/lib/types';

interface HistoryPoint {
  time: string;
  mpm: number;
  users: number;
}

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<LiveStatsPayload | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [sseStatus, setSseStatus] = useState<
    'connecting' | 'connected' | 'reconnecting'
  >('connecting');
  const [eventCount, setEventCount] = useState(0);

  useEffect(() => {
    const streamUrl = `${API_URL}/api/stats/stream`;
    const eventSource = new EventSource(streamUrl);

    eventSource.onopen = () => {
      setSseStatus('connected');
    };

    eventSource.onmessage = (event) => {
      try {
        const parsed: LiveStatsPayload = JSON.parse(event.data);
        setStats(parsed);
        setSseStatus('connected');
        setEventCount((c) => c + 1);
        setHistory((prev) => {
          const next = [
            ...prev,
            {
              time: new Date(parsed.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }),
              mpm: parsed.messagesPerMinute,
              users: parsed.connectedUsers,
            },
          ];
          return next.slice(-30);
        });
      } catch (err) {
        console.error('Failed to parse SSE payload:', err);
      }
    };

    eventSource.onerror = () => {
      setSseStatus('reconnecting');
    };

    return () => {
      eventSource.close();
    };
  }, []);

  const maxMpm = Math.max(5, ...history.map((h) => h.mpm));

  return (
    <div className="max-w-7xl w-full mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Live Statistics Admin Dashboard
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Real-time metrics streamed over{' '}
            <span className="text-indigo-300 font-medium">
              Server-Sent Events (SSE)
            </span>{' '}
            via <code>EventSource</code> from the same NestJS server hosting
            Socket.IO.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400">
            SSE events received:{' '}
            <strong className="text-slate-200">{eventCount}</strong>
          </span>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${
              sseStatus === 'connected'
                ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/70'
                : 'bg-amber-950/70 text-amber-300 border-amber-800/70'
            }`}
          >
            {sseStatus === 'connected' ? (
              <Radio className="h-3.5 w-3.5 animate-pulse" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {sseStatus === 'connected'
              ? 'SSE Stream Live'
              : sseStatus === 'connecting'
                ? 'Connecting to SSE...'
                : 'Reconnecting SSE...'}
          </span>
        </div>
      </div>

      {/* 4 Core KPI Cards (Part 2 Requirements) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium uppercase tracking-wider">
            <span>Messages / Minute</span>
            <Activity className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-3 text-3xl font-bold text-white">
            {stats ? stats.messagesPerMinute : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Sliding 60s window · {stats?.totalMessages ?? 0} total persisted
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium uppercase tracking-wider">
            <span>Largest Room</span>
            <Hash className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-3 text-3xl font-bold text-white truncate">
            {stats ? `#${stats.largestRoom.name}` : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {stats
              ? `${stats.largestRoom.memberCount} active member(s)`
              : 'Waiting for stream'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium uppercase tracking-wider">
            <span>Most Active User</span>
            <Award className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-3 text-3xl font-bold text-white truncate">
            {stats ? stats.mostActiveUser.username : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {stats
              ? `${stats.mostActiveUser.messageCount} message(s) sent`
              : 'Waiting for stream'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium uppercase tracking-wider">
            <span>Connected Users</span>
            <Users className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-3 text-3xl font-bold text-white">
            {stats ? stats.connectedUsers : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {stats
              ? `${stats.connectedSockets} active WebSocket connection(s)`
              : 'Waiting for stream'}
          </p>
        </div>
      </div>

      {/* Live Messages/Minute Timeline */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Messages per Minute (Live SSE Timeline)
            </h3>
            <p className="text-xs text-slate-500">
              Updates automatically without page refresh · Last update:{' '}
              {stats
                ? new Date(stats.timestamp).toLocaleTimeString()
                : 'waiting...'}
            </p>
          </div>
          <span className="text-xs text-slate-400">
            Endpoint: <code className="text-indigo-300">GET /api/stats/stream</code>
          </span>
        </div>

        <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-slate-800">
          {history.length === 0 ? (
            <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
              Waiting for SSE data points...
            </div>
          ) : (
            history.map((point, idx) => {
              const heightPct = Math.max(4, Math.round((point.mpm / maxMpm) * 100));
              return (
                <div
                  key={`${point.time}-${idx}`}
                  className="flex-1 flex flex-col items-center justify-end h-full group relative"
                >
                  <div
                    className="w-full rounded-t-md bg-indigo-500/80 group-hover:bg-indigo-400 transition-all duration-300"
                    style={{ height: `${heightPct}%` }}
                    title={`${point.time}: ${point.mpm} msg/min, ${point.users} online`}
                  />
                </div>
              );
            })
          )}
        </div>
        {history.length > 0 && (
          <div className="flex justify-between text-[10px] text-slate-500 mt-1.5">
            <span>{history[0].time}</span>
            <span>Peak: {maxMpm} msg/min</span>
            <span>{history[history.length - 1].time}</span>
          </div>
        )}
      </div>

      {/* Bottom 2-Column Breakdown: Rooms & Top Users */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Rooms Table */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 mb-4">
            <Hash className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">
              Rooms Breakdown
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="pb-2 font-medium">Room</th>
                  <th className="pb-2 font-medium text-right">Active Members</th>
                  <th className="pb-2 font-medium text-right">Total Messages</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {stats?.rooms.map((room) => (
                  <tr key={room.name} className="text-slate-200">
                    <td className="py-2.5 font-medium">#{room.name}</td>
                    <td className="py-2.5 text-right">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800/60">
                        {room.memberCount}
                      </span>
                    </td>
                    <td className="py-2.5 text-right text-slate-300">
                      {room.messageCount}
                    </td>
                  </tr>
                )) ?? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      Loading rooms...
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top Active Users */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 mb-4">
            <MessageSquare className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">
              Most Active Users
            </h3>
          </div>

          {!stats || stats.topUsers.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No chat messages recorded yet. Send messages in the Chat Client to
              see live rankings.
            </p>
          ) : (
            <div className="space-y-2.5">
              {stats.topUsers.map((user, idx) => {
                const topCount = stats.topUsers[0]?.messageCount || 1;
                const widthPct = Math.max(
                  6,
                  Math.round((user.messageCount / topCount) * 100),
                );
                return (
                  <div key={user.username} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        {idx + 1}. {user.username}
                      </span>
                      <span className="text-slate-400">
                        {user.messageCount} msg(s)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400/80 transition-all duration-300"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
