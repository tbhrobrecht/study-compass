import { masteryLevels, masterySummary, type Mastery } from '../domain/mastery';
import type { Item } from '../domain/model';

export function MasterySummary({ items, mastery, now }: {
  items: Item[]; mastery: ReadonlyMap<string, Mastery>; now: number;
}) {
  const { percent, due, counts } = masterySummary(items, mastery, now);
  return <section className="set-mastery" aria-label="Set mastery">
    <div className="set-mastery-heading"><strong>{percent}% mastery</strong><span className="meta">{due} due for review</span></div>
    <progress aria-label="Overall mastery" value={percent} max={100} />
    <ul className="mastery-distribution">{masteryLevels.map(level => <li key={level}><span>{level}</span> <strong>{counts[level]}</strong></li>)}</ul>
  </section>;
}
