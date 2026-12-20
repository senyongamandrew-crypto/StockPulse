import { PackageCheck, ShoppingBag, MapPin, Tag, Scale, BookOpen } from 'lucide-react';
import type { TabId } from '../types/domain';

interface BottomNavProps {
  activeTab: TabId;
  onChange: (tab: TabId) => void;
  loadedCount: number;
}

const NAV_ITEMS: ReadonlyArray<{
  id: TabId;
  label: string;
  Icon: typeof PackageCheck;
}> = [
  { id: 'load-out', label: 'Load-Out', Icon: PackageCheck },
  { id: 'sell', label: 'Sell (POS)', Icon: ShoppingBag },
  { id: 'route', label: 'Route', Icon: MapPin },
  { id: 'promos', label: 'Promos', Icon: Tag },
  { id: 'balance', label: 'Balance', Icon: Scale },
  { id: 'catalog', label: 'Catalog', Icon: BookOpen },
];

export function BottomNav({ activeTab, onChange, loadedCount }: BottomNavProps) {
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-safe-nav"
    >
      <div className="mx-auto grid max-w-lg grid-cols-6">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChange(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                active
                  ? 'text-accent'
                  : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 top-0 h-[3px] rounded-b bg-accent"
                />
              )}
              <span className="relative inline-flex items-center justify-center">
                <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.4 : 1.9} />
                {id === 'load-out' && loadedCount > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 min-w-[15px] rounded-full bg-accent px-1 text-[9px] font-bold leading-[15px] text-surface tabular-nums">
                    {loadedCount}
                  </span>
                )}
              </span>
              <span
                className={`whitespace-nowrap text-[10px] leading-none tracking-tight ${
                  active ? 'font-bold' : 'font-medium'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
