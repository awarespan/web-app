import { useEffect, useState } from 'react';
import { baseUrl, Gateway, type Session } from './api';

export type LiveEvent = { eventId: string; type: string; timestamp?: string };
type StreamStatus = 'Connecting' | 'Live' | 'Reconnecting';

export function useEvents(gateway: Gateway, session: Session, refresh: () => void) {
  const [status, setStatus] = useState<StreamStatus>('Connecting');
  const [events, setEvents] = useState<LiveEvent[]>([]);

  useEffect(() => {
    let closed = false;
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let rotate: number | undefined;
    let delay = 1_000;
    const streamUrl = new URL('/ws/events', baseUrl);
    streamUrl.protocol = streamUrl.protocol === 'https:' ? 'wss:' : 'ws:';

    function reconnect() {
      if (closed) return;
      setStatus('Reconnecting');
      retry = window.setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30_000);
    }

    async function connect() {
      try {
        const token = await gateway.accessToken();
        if (closed) return;
        socket = new WebSocket(streamUrl, ['awarespan.events.v1', `bearer.${token}`]);
        socket.onopen = () => {
          setStatus('Live');
          delay = 1_000;
          refresh();
        };
        socket.onmessage = ({ data }) => {
          if (!socket) return;
          let event: Partial<LiveEvent> | null = null;
          try { event = JSON.parse(String(data)); } catch { return; }
          if (!event || typeof event.type !== 'string' || typeof event.eventId !== 'string') return;
          const item = { eventId: event.eventId, type: event.type, timestamp: event.timestamp };
          setEvents(previous => previous.some(e => e.eventId === item.eventId) ? previous : [item, ...previous].slice(0, 20));
          if (['INCIDENT_NEW', 'INCIDENT_UPDATED', 'NODE_STATUS_CHANGED', 'SYSTEM_ALERT'].includes(item.type)) refresh();
        };
        socket.onclose = reconnect;
        socket.onerror = () => socket?.close();
      } catch {
        reconnect();
      }
    }

    void connect();
    rotate = window.setTimeout(() => {
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    }, Math.max(1_000, (session.expiresIn ?? 60) * 1_000 - 4_000));
    return () => {
      closed = true;
      window.clearTimeout(retry);
      window.clearTimeout(rotate);
      if (socket) {
        socket.onclose = socket.onerror = socket.onmessage = socket.onopen = null;
        socket.close();
      }
    };
  }, [gateway, session, refresh]);

  return { status, events };
}
