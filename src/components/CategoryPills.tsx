import type { ProductCategory } from '../types/domain';

export type CategoryFilter = 'All' | ProductCategory | 'Case Only';

interface CategoryPillsProps {
  options: Array<{ value: CategoryFilter; label: string; count: number }>;
  selected: CategoryFilter;
  onSelect: (value: CategoryFilter) => void;
}

export function CategoryPills({ options, selected, onSelect }: CategoryPillsProps) {
  return (
    <div
      className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5"
      role="tablist"
      aria-label="Filter products by category"
    >
      {options.map((opt) => {
        const active = selected === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(opt.value)}
            className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition-colors ${
              active
                ? 'border-accent bg-accent text-surface'
                : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            <span className="whitespace-nowrap">{opt.label}</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                active ? 'bg-surface/20 text-surface' : 'bg-surface-subtle text-ink-muted'
              }`}
            >
              {opt.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
