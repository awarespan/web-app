import { useEffect, useState, type ReactNode } from 'react';
import { errorText, transient } from './api';

type Resource<T> = { key: string; data?: T; updated?: number; loading: boolean; error?: string };

export function useResource<T>(key: string, revision: number, load: (signal: AbortSignal) => Promise<T>) {
  const [resource, setResource] = useState<Resource<T>>({ key, loading: true });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    setResource(previous => previous.key === key
      ? { ...previous, loading: true, error: undefined } : { key, loading: true });
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResource({ key, data, updated: Date.now(), loading: false });
    }, error => {
      if (controller.signal.aborted) return;
      setResource(previous => ({
        ...(previous.key === key && transient(error) ? previous : { key }),
        loading: false,
        error: errorText(error),
      }));
    });
    return () => controller.abort();
    // Identity and revision represent all inputs used by this request.
  }, [key, revision]);
  return resource.key === key ? resource : { key, loading: true };
}

export function ResourceView<T>({ resource, children }: { resource: Resource<T>; children: (data: T) => ReactNode }) {
  return <>
    {resource.loading && <p className="muted" role="status">{resource.data === undefined ? 'Loading…' : 'Refreshing cached data…'}</p>}
    {resource.error && <p role="alert" className="notice">
      {resource.data === undefined ? 'Unavailable' : `Cached from ${new Date(resource.updated!).toLocaleTimeString()}`}. {resource.error}
    </p>}
    {resource.data !== undefined && children(resource.data)}
  </>;
}
