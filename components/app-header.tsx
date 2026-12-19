import { AlertBell } from '@/components/alerts/alert-bell';

export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between border-b bg-background/90 px-4 py-2 backdrop-blur">
      <div className="text-base font-semibold">SMC Signal Scanner</div>
      <AlertBell />
    </header>
  );
}
