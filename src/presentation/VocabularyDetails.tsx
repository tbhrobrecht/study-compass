import { vocabularyDetails } from '../domain/vocabulary';

export function VocabularyDetails({ metadata }: { metadata: Record<string, string> }) {
  return <VocabularyDetailList details={vocabularyDetails(metadata)} />;
}

export function VocabularyDetailList({ details }: { details: ReturnType<typeof vocabularyDetails> }) {
  if (!details.length) return null;
  return <dl className="vocabulary-details">{details.map(detail => <div key={detail.key}>
    <dt>{detail.label}</dt><dd className="preserve">{detail.value}</dd>
  </div>)}</dl>;
}
