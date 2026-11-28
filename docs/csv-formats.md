# CSV formats and legacy compatibility

Files must be UTF-8 (with or without a BOM), comma-delimited and under 20 MB in the import UI. Use the CSV UTF-8 export setting in spreadsheet software. Header names are trimmed and case-insensitive; repeated/empty headers and inconsistent field counts are rejected. Empty rows are ignored. Every data row must be valid before import is enabled. Row numbers are CSV record numbers, including the header, rather than physical text lines when fields span lines.

Standard CSV quoting applies: enclose a field containing commas, quotes or newlines in double quotes, and escape a double quote by doubling it. Leading/trailing field whitespace is trimmed. Unicode, formula symbols and interior newlines remain text; formulas are displayed, never evaluated as spreadsheet code or HTML.

## Vocabulary

Required headers:

```csv
term,definition
```

Optional formula:

```csv
term,definition,formula
Contribution margin,"Revenue less variable costs.","CM = Revenue − Variable costs"
Opportunity cost,"The next best alternative forgone.",
```

`term` and `definition` must be nonempty. An empty/missing formula is allowed.

## Multiple choice

Original headers:

```csv
question,option_a,option_b,option_c,option_d,correct_answer
```

Extended headers and examples:

```csv
question,option_a,option_b,option_c,option_d,correct_answer,explanation
"Which are current assets?",Cash,Buildings,Inventory,Long-term debt,"a,c","Cash and inventory are current assets."
"A binding price ceiling causes a shortage.",True,False,,,a,"Quantity demanded exceeds quantity supplied."
```

The six original columns are required even when some options are empty. A question needs a prompt, nonempty A and B and 2–4 options. Three-option legacy rows are also accepted. `correct_answer` must reference at least one existing option using A–D; comma-separated identifiers allow multiple correct answers. Whitespace/case are normalised and repeated identifiers deduplicated. Empty options cannot be referenced. Quote a multiple-answer field (`"a,c"`) so its comma is not interpreted as another CSV column. Explanation is optional.

Actual True/False (A=True, B=False, C/D empty, case-insensitive) always displays True before False. Other two-option questions are supported and shuffled. Canonical option IDs travel with displayed text; evaluation never uses the shuffled position. Display letters can therefore differ from source letters.

## Scoring (all scores are fractions of one point)

Let `C` be the number of correct answers, `R` the number of distinct correct selections and `W` the number of distinct wrong selections.

| Policy | Credit |
| --- | --- |
| All or nothing | 1 for exactly the correct set; otherwise 0 |
| Positive partial credit | R / C |
| Penalised partial credit (default) | max(0, (R − W) / C) |
| Legacy CLI | Multiple-answer: max(0, R / C − 0.25 × W); single-answer: exact match |

Empty selections receive zero. Duplicate selections never add credit. Order does not affect evaluation. Selecting every option cannot yield full penalised credit if any option is incorrect. Positive credit deliberately does not penalise extra selections; it can award full credit while exact recall remains false. Choose a policy appropriate for your subject; the app does not impose an institution’s exam rules.

For correct A,C and selection A,B,C: all-or-nothing = 0, positive = 1, penalised = 0.5, legacy = 0.75. Tests exhaust every subset of a four-option question and check order/duplicate invariance.

## Duplicates and independent decks

Duplicate detection is scoped to the destination deck and considers full canonical content, not filenames or row positions. Preview includes duplicates already in the deck and within the file. Explanations and metadata are excluded from identity, so reimporting a changed explanation does not overwrite an existing item. Imports allocate IDs once, append new content and never replace existing attempts. Importing into a different deck creates independent copies.

## Inspected legacy source

Read-only inspection found `../studyyyy` as the matching Python CLI repository, with `vocabulary_template` and `practice_decks` directories. The simpler `../quizzy` loader was also inspected. Neither repository was edited or used as a runtime dependency.

Compatibility decisions came from:

- `studyyyy/learn_simulator.py`: `csv.DictReader` formats, optional formula/explanation, save/load of review fields.
- `studyyyy/flashcard.py`: correct-answer normalisation, available-option detection, `calculate_partial_score`: R/C minus 0.25 per wrong answer.
- `studyyyy/question_handlers.py`: fixed True/False ordering, shuffled canonical option mapping and partial-credit flow.
- `studyyyy/web_study.py`: confirmation of the same multi-answer formula and exact single-answer behavior.
- `studyyyy/tests/test_learn_simulator_csv.py`, `test_mcq_randomization.py`, and related test inventory: vocabulary/formula round trips and shuffled-answer expectations.

The new tests encode those compatibility expectations in TypeScript. They are independent of terminal input, `msvcrt`, Python, the old folder workflow and old terminal UI. The original Python tests were inspected, not altered or claimed as executed for this project.

Additional legacy columns, including `ease`, `interval`, `repetitions`, `last_review` and image-reference fields, are retained as per-item metadata and exported again. They are not translated into fabricated individual review attempts. Legacy image references are preserved with an explicit warning; image binaries, rendering, hints, fuzzy typed answers and the old staged SM-2 workflow are outside this milestone. Current recall ratings and complete new review history are available offline.

## Export

Each deck offers separate vocabulary and question CSV downloads. Core fields and optional formula/explanation columns are included, followed by retained metadata columns. Exports use a UTF-8 BOM and CRLF for spreadsheet compatibility and proper quoting for multiline/commas/quotes. Text beginning with formula characters remains literal study content in the app; treat exported CSV as data when opening it in spreadsheet software. The authoritative transfer format for library structure, attempts, bookmarks and sessions is the versioned JSON backup.
