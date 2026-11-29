// Compare common spreadsheet labels without changing the retained source keys.
export const vocabularyHeader = (header: string) => header.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

export const vocabularyAliases = {
  term: ['term', 'word', 'target text', 'hanzi'],
  definition: ['definition', 'translation', 'english translation', 'meaning'],
};

const detailFields = [
  { label: 'Pronunciation', aliases: ['pinyin', 'pronunciation', 'romanization', 'romanisation'] },
  { label: 'Part of speech', aliases: ['pos', 'part of speech'] },
  { label: 'Level', aliases: ['level', 'hsk level'] },
  { label: 'Example sentence', aliases: ['example sentence', 'example', 'sentence'] },
  { label: 'Sentence pronunciation', aliases: ['sentence pinyin', 'sentence pronunciation', 'example pinyin', 'example pronunciation'] },
  { label: 'Example translation', aliases: ['sentence translation', 'example translation', 'example sentence translation'] },
];

export function vocabularyDetails(metadata: Readonly<Record<string, string>>) {
  return detailFields.flatMap(field => Object.entries(metadata)
    .filter(([key, value]) => value.trim() && field.aliases.includes(vocabularyHeader(key)))
    .map(([key, value]) => ({ key, label: field.label, value })));
}
