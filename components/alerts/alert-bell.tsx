'use client';

import { useEffect, useState } from 'react';
import { Bell, BellRing, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { ALERT_WARNING, alertBody, alertTitle, statusText, timeAgo } from '@/lib/alerts/format';
import type { CenterState } from '@/lib/alerts/center';
import type { NotifyPermission } from '@/lib/alerts/browser-notify';
import type { AlertPrefs } from '@/lib/alerts/types';
import { useAlertCenter } from '@/hooks/use-alert-center';

export interface AlertBellViewProps {
  state: CenterState;
  prefs: AlertPrefs;
  permission: NotifyPermission;
  soundReady: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (o: boolean) => void;
  onMarkRead: (ids: string[]) => void;
  onMarkAllRead: () => void;
  onPrefs: (p: AlertPrefs) => void;
  onTestSound: () => void;
  onEnableBrowser: () => void;
  now?: number;
}

export function AlertBellView(p: AlertBellViewProps) {
  const { state, prefs, permission } = p;
  const now = p.now ?? Date.now();
  const badge = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
  const Icon = state.unreadCount > 0 ? BellRing : Bell;

  return (
    <Popover open={p.open} defaultOpen={p.defaultOpen} onOpenChange={p.onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={state.unreadCount > 0 ? `Signal alerts, ${state.unreadCount} unread` : 'Signal alerts, none unread'}
        >
          <Icon className="h-5 w-5" />
          {state.unreadCount > 0 && (
            <span
              data-testid="alert-badge"
              className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-semibold leading-none text-white"
            >
              {badge}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center justify-between px-4 py-3">
          <div className="text-sm font-semibold">Signal alerts</div>
          <Button variant="ghost" size="sm" disabled={state.unreadCount === 0} onClick={p.onMarkAllRead}>
            Mark all read
          </Button>
        </div>
        <Separator />
        {state.error && (
          <div role="alert" className="bg-amber-500/10 px-4 py-2 text-xs text-amber-600">
            {state.error}. Retrying every 20 s.
          </div>
        )}
        <ScrollArea className="max-h-80">
          {state.items.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted-foreground">
              {state.loading ? 'Loading…' : 'No signals yet. New setups will show up here.'}
            </div>
          ) : (
            <ul>
              {state.items.map((a) => {
                const unread = a.alert_read_at === null;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => unread && p.onMarkRead([a.id])}
                      className="flex w-full gap-3 px-4 py-3 text-left hover:bg-accent"
                      data-unread={unread}
                    >
                      <span
                        aria-hidden
                        className={'mt-1.5 h-2 w-2 shrink-0 rounded-full ' + (unread ? 'bg-red-600' : 'bg-transparent')}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={'block truncate text-sm ' + (unread ? 'font-semibold' : 'font-medium')}>
                          <span className={a.dir > 0 ? 'text-emerald-500' : 'text-red-500'}>{alertTitle(a)}</span>
                        </span>
                        <span className="block text-xs text-muted-foreground">{alertBody(a)}</span>
                        <span className="mt-0.5 block text-xs">
                          {statusText(a)} · <span className="text-muted-foreground">{timeAgo(a.created_at, now)}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
        <Separator />
        <div className="space-y-3 px-4 py-3 text-sm">
          <div className="flex items-center justify-between">
            <label htmlFor="alert-sound" className="flex items-center gap-2">
              <Volume2 className="h-4 w-4" /> Sound
            </label>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={p.onTestSound}>
                Test
              </Button>
              <Switch id="alert-sound" checked={prefs.sound} onCheckedChange={(v) => p.onPrefs({ ...prefs, sound: v })} />
            </div>
          </div>
          {prefs.sound && !p.soundReady && (
            <p className="text-xs text-muted-foreground">Click Test (or anywhere on the page) once so the browser allows sound.</p>
          )}
          <div className="flex items-center justify-between">
            <label htmlFor="alert-browser">Browser notifications</label>
            {permission === 'granted' ? (
              <Switch id="alert-browser" checked={prefs.browser} onCheckedChange={(v) => p.onPrefs({ ...prefs, browser: v })} />
            ) : permission === 'default' ? (
              <Button variant="outline" size="sm" onClick={p.onEnableBrowser}>
                Enable
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">
                {permission === 'denied' ? 'Blocked in browser settings' : 'Not supported here'}
              </span>
            )}
          </div>
        </div>
        <Separator />
        <p className="px-4 py-3 text-xs text-muted-foreground">{ALERT_WARNING}</p>
      </PopoverContent>
    </Popover>
  );
}

export function AlertBell() {
  const [open, setOpen] = useState(false);
  const c = useAlertCenter(() => setOpen(true));
  const [now, setNow] = useState<number | undefined>(undefined);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  return (
    <AlertBellView
      state={c.state}
      prefs={c.prefs}
      permission={c.permission}
      soundReady={c.soundReady}
      open={open}
      onOpenChange={setOpen}
      onMarkRead={(ids) => void c.markRead(ids)}
      onMarkAllRead={() => void c.markAllRead()}
      onPrefs={c.setPrefs}
      onTestSound={() => void c.testSound()}
      onEnableBrowser={() => void c.enableBrowserNotifications()}
      now={now}
    />
  );
}
