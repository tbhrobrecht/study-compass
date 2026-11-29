import { categories } from '../domain/categories';
import type { Category } from '../domain/model';

export function CategorySwitch({ category, onChange }: { category: Category; onChange: (category: Category) => void }) {
  return <nav className="category-switch" aria-label="Learning category">
    {(['subjects', 'languages'] as const).map(id => <button key={id} type="button"
      aria-pressed={category === id} onClick={() => onChange(id)}>{categories[id].label}</button>)}
  </nav>;
}
