import { useEffect, useState } from 'react';

export function parseHash(hash: string): { path: string; segments: string[] } {
  const path = hash.replace(/^#/, '') || '/';
  return { path, segments: path.split('/').filter(Boolean) };
}

export function navigate(path: string): void {
  window.location.hash = path;
}

export function redirect(path: string): void {
  window.location.replace('#' + path);
}

export function useHashRoute() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  // Read on every render, not kept in state: when one tap changes the session and calls navigate(), the
  // render that follows must already show the new route (hashchange fires later). Otherwise the old screen
  // renders against the new session and its redirect wins (Saved's Back to Home landed on the photo picker).
  return parseHash(window.location.hash);
}
