'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertCenter, type CenterState } from '@/lib/alerts/center';
import { fetchAlerts, markAlertsRead } from '@/lib/alerts/api';
import { alertBody, alertTitle, batchSummary } from '@/lib/alerts/format';
import { BeepPlayer } from '@/lib/alerts/sound';
import {
  notificationPermission,
  requestNotificationPermission,
  showAlertNotification,
  type NotifyPermission,
} from '@/lib/alerts/browser-notify';
import { createStorage, loadPrefs, savePrefs } from '@/lib/alerts/prefs';
import type { AlertPrefs, AlertSignal } from '@/lib/alerts/types';
import { getBrowserClient } from '@/lib/supabase/client';

const INITIAL: CenterState = { items: [], unreadCount: 0, loading: true, error: null, lastUpdated: null };

export function useAlertCenter(onOpenPanel?: () => void) {
  const [state, setState] = useState<CenterState>(INITIAL);
  const [prefs, setPrefsState] = useState<AlertPrefs>({ sound: true, browser: true });
  const [permission, setPermission] = useState<NotifyPermission>('default');
  const [soundReady, setSoundReady] = useState(false);
  const storage = useMemo(() => createStorage(), []);
  const player = useMemo(() => new BeepPlayer(), []);
  const centerRef = useRef<AlertCenter | null>(null);
  const prefsRef = useRef(prefs);
  const openRef = useRef(onOpenPanel);
  openRef.current = onOpenPanel;

  useEffect(() => {
    const p = loadPrefs(storage);
    setPrefsState(p);
    prefsRef.current = p;
    setPermission(notificationPermission());
  }, [storage]);

  // Browsers only allow sound after a user gesture: unlock on the first click / key press.
  useEffect(() => {
    const unlock = () => {
      if (player.unlock()) setSoundReady(true);
    };
    const opts = { once: true } as const;
    window.addEventListener('pointerdown', unlock, opts);
    window.addEventListener('keydown', unlock, opts);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [player]);

  const handleNew = useCallback(
    (items: AlertSignal[]) => {
      const p = prefsRef.current;
      const newest = items[items.length - 1];
      if (p.sound) player.play(newest.dir > 0 ? 'long' : 'short');
      const open = () => openRef.current?.();
      if (items.length <= 3) {
        items.forEach((a) =>
          toast(alertTitle(a), { description: alertBody(a), duration: 15000, action: { label: 'Open', onClick: open } }),
        );
      } else {
        const s = batchSummary(items);
        toast(s.title, { description: s.body, duration: 15000, action: { label: 'Open', onClick: open } });
      }
      const away = document.hidden || !document.hasFocus();
      if (p.browser && away) showAlertNotification(items, open);
    },
    [player],
  );

  useEffect(() => {
    const db = getBrowserClient();
    if (!db) {
      setState({ ...INITIAL, loading: false, error: 'Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).' });
      return;
    }
    const center = new AlertCenter({
      load: () => fetchAlerts(db),
      markRead: (ids) => markAlertsRead(db, ids),
      onNew: handleNew,
      storage,
    });
    centerRef.current = center;
    const unsub = center.subscribe(setState);
    center.start();
    const onVisible = () => {
      if (!document.hidden) void center.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unsub();
      center.stop();
      centerRef.current = null;
    };
  }, [handleNew, storage]);

  const setPrefs = useCallback(
    (next: AlertPrefs) => {
      prefsRef.current = next;
      setPrefsState(next);
      savePrefs(storage, next);
    },
    [storage],
  );

  return {
    state,
    prefs,
    permission,
    soundReady,
    setPrefs,
    markRead: (ids: string[]) => centerRef.current?.markRead(ids),
    markAllRead: () => centerRef.current?.markAllRead(),
    refresh: () => centerRef.current?.refresh(),
    testSound: () => {
      const ok = player.unlock() && player.play('test');
      setSoundReady(player.ready);
      return ok;
    },
    enableBrowserNotifications: async () => {
      const r = await requestNotificationPermission();
      setPermission(r);
      if (r === 'granted') setPrefs({ ...prefsRef.current, browser: true });
    },
  };
}
