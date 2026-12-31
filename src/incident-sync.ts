import { useEffect, useRef, useState } from 'react';
import { errorText, Gateway } from './api';

export type IncidentSyncStatus = 'Initializing' | 'Catching up' | 'Current' | 'Unavailable';

const PAGE_SIZE = 100;
const MAX_PAGES_PER_REFRESH = 20;

/**
 * Maintains a dashboard high-water cursor independently of the archive pager.
 * The first request establishes the recent snapshot; subsequent requests consume
 * new/updated incident deltas. Cursor state is advanced only after a valid page.
 */
export function useIncidentSync(gateway: Gateway, revision: number) {
  const cursor = useRef<string | undefined>(undefined);
  const bootstrap = useRef<Promise<string> | undefined>(undefined);
  const [status, setStatus] = useState<IncidentSyncStatus>('Initializing');
  const [lastSyncedAt, setLastSyncedAt] = useState<number>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();

    async function synchronize() {
      setStatus(cursor.current ? 'Catching up' : 'Initializing');
      setError(undefined);
      try {
        if (!cursor.current) {
          if (!bootstrap.current) {
            bootstrap.current = gateway.request((api, headers) => api.GET('/api/v1/incidents/sync', {
              headers, params: { query: { limit: PAGE_SIZE } },
            })).then(snapshot => {
              if (!Array.isArray(snapshot.items) || typeof snapshot.nextCursor !== 'string' || !snapshot.nextCursor) {
                throw new Error('The gateway returned an invalid incident sync snapshot.');
              }
              return snapshot.nextCursor;
            });
          }
          const pendingBootstrap = bootstrap.current;
          try {
            const initialCursor = await pendingBootstrap;
            if (controller.signal.aborted) return;
            cursor.current = initialCursor;
          } catch (failure) {
            if (bootstrap.current === pendingBootstrap) bootstrap.current = undefined;
            throw failure;
          }
        } else {
          let nextCursor = cursor.current;
          let hasMore = true;
          let pages = 0;
          while (hasMore && pages < MAX_PAGES_PER_REFRESH) {
            const page = await gateway.request((api, headers) => api.GET('/api/v1/incidents/sync', {
              headers,
              signal: controller.signal,
              params: { query: { cursor: nextCursor, limit: PAGE_SIZE } },
            }));
            if (controller.signal.aborted) return;
            if (!Array.isArray(page.items) || typeof page.nextCursor !== 'string' || !page.nextCursor) {
              throw new Error('The gateway returned an invalid incident sync page.');
            }
            hasMore = page.hasMore === true;
            if (hasMore && (page.items.length === 0 || page.nextCursor === nextCursor)) {
              throw new Error('The gateway returned a non-advancing incident sync cursor.');
            }
            nextCursor = page.nextCursor;
            cursor.current = nextCursor;
            pages += 1;
          }
          if (hasMore) {
            setStatus('Catching up');
            setLastSyncedAt(Date.now());
            return;
          }
        }
        if (!controller.signal.aborted) {
          setStatus('Current');
          setLastSyncedAt(Date.now());
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        setStatus('Unavailable');
        setError(errorText(failure));
      }
    }

    void synchronize();
    return () => controller.abort();
  }, [gateway, revision]);

  return { status, lastSyncedAt, error };
}
