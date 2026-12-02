import { IonIcon } from '@ionic/react';
import { ellipsisHorizontalOutline, layersOutline } from 'ionicons/icons';
import type { Category, Library as LibraryData } from '../domain/model';
import { useState } from 'react';
import { categoryOf } from '../domain/categories';
import { legacySetContext } from '../domain/learning-sets';

export function Library({ library, busy, onManage, onStudy, onExample }: {
  library: LibraryData; busy: boolean;
  onManage: (button: HTMLButtonElement, groupId: string, deckId?: string) => void;
  onStudy: (deckId: string) => void;
  onExample: () => void;
}) {
  const [type, setType] = useState<Category | ''>('');
  const groups = library.subjects.filter(group => !type || categoryOf(group) === type);
  const populatedSets = new Set(library.items.map(item => item.deckId));

  return <div className="library-collections">
    {!!library.subjects.length && <label className="library-filter">
      <span className="sr-only">Filter by set type</span>
      <select value={type} onChange={event => setType(event.target.value as Category | '')}>
        <option value="">All sets</option><option value="languages">Languages</option><option value="subjects">Subjects</option>
      </select>
    </label>}
    {!groups.length && <p className="muted">{type ? 'No sets of this type.' : 'Tap + to create a learning set or import a file.'}</p>}
    {!library.items.length && <button className="text-button align-start" disabled={busy} onClick={onExample}>Try the example deck</button>}
    {groups.map(group => {
      const language = categoryOf(group) === 'languages';
      const decks = library.decks.filter(deck => deck.subjectId === group.id);
      return <section className="library-collection" key={group.id} aria-label={group.name}>
        <div className="library-collection-heading">
          <div><h2>{group.name}</h2><span className="meta">{language ? 'Language' : 'Subject'}</span></div>
          <button type="button" className="icon-button text-button" aria-label={`Manage ${group.name}`} aria-haspopup="dialog"
            onClick={event => onManage(event.currentTarget, group.id)}>
            <IonIcon icon={ellipsisHorizontalOutline} aria-hidden="true" />
          </button>
        </div>
        {decks.map(deck => {
          const context = legacySetContext(library, deck);
          return <div className="library-set" key={deck.id}>
            <h3 aria-label={deck.name}><button className="library-set-manage" aria-label={`Manage learning set ${deck.name}${context ? ` · ${context}` : ''}`}
              aria-haspopup="dialog" disabled={busy} onClick={event => onManage(event.currentTarget, group.id, deck.id)}>
              <IonIcon className="library-set-icon" icon={layersOutline} aria-hidden="true" />
              <span>{deck.name}{context && <small className="meta">{context}</small>}</span>
            </button></h3>
            {populatedSets.has(deck.id) && <button className="library-study" disabled={busy} data-navigation-focus={deck.id}
              aria-label={`Study ${deck.name}${context ? ` · ${context}` : ''}`} onClick={() => onStudy(deck.id)}>Study</button>}
          </div>;
        })}
        {!decks.length && <p className="meta library-no-sets">No learning sets yet.</p>}
      </section>;
    })}
  </div>;
}
