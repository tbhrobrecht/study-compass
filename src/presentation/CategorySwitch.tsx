import { useRef, type TouchEvent } from 'react';
import { categories } from '../domain/categories';
import type { Category } from '../domain/model';

export function CategorySwitch({ category, onChange }: { category: Category; onChange: (category: Category) => void }) {
  return <nav className="category-switch" aria-label="Learning category" data-category={category}>
    {(['subjects', 'languages'] as const).map(id => <button key={id} type="button"
      aria-pressed={category === id} onClick={() => onChange(id)}>{categories[id].label}</button>)}
  </nav>;
}

// Leave native back/forward swipes and interactive controls alone. Lock the
// gesture as soon as its intent is clear, and switch only on a completed swipe.
const interactive = 'form, button, a, input, select, textarea, label, summary, [contenteditable], [role="button"], [data-no-category-swipe]';

export function useCategorySwipe(enabled: boolean, category: Category, onChange: (category: Category) => void) {
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null);
  const clear = () => { gesture.current = null; };
  return {
    onTouchStart(event: TouchEvent) {
      clear();
      const finger = event.touches[0];
      if (!enabled || event.touches.length !== 1 || !(event.target instanceof Element) || event.target.closest(interactive)) return;
      if (finger.clientX < 32 || finger.clientX > window.innerWidth - 32) return;
      gesture.current = { id: finger.identifier, x: finger.clientX, y: finger.clientY, horizontal: false };
    },
    onTouchMove(event: TouchEvent) {
      const start = gesture.current;
      if (!start || event.touches.length !== 1) return clear();
      const finger = event.touches[0];
      const dx = Math.abs(finger.clientX - start.x);
      const dy = Math.abs(finger.clientY - start.y);
      if (dy > 28 || (dy > 10 && dy >= dx)) return clear();
      if (dx > 12 && dx > 1.5 * dy) start.horizontal = true;
    },
    onTouchEnd(event: TouchEvent) {
      const start = gesture.current;
      clear();
      if (!enabled || !start?.horizontal || event.touches.length) return;
      const finger = Array.from(event.changedTouches).find(touch => touch.identifier === start.id);
      if (!finger) return;
      const dx = finger.clientX - start.x;
      if (Math.abs(dx) < 52 || Math.abs(finger.clientY - start.y) > 28) return;
      const next = dx < 0 ? 'languages' : 'subjects';
      if (next !== category) onChange(next);
    },
    onTouchCancel: clear,
  };
}
