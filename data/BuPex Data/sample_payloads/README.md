# Sample payloads

Fully **synthetic** Campus Solutions / CDM student payloads for learning the
input shape and smoke-testing the skill. No real student data — every `personid`
is a `TST_` value, and all names, emails, and IDs are invented.

Each file is wrapped as `{ "asOfDate": "YYYY-MM-DD", "payload_json": {...} }` —
`asOfDate` is the date the deterministic selection engine
(`utils/BupexHelpers/peSelection.ts`) treats as "today" when picking the
current term, so each fixture is self-contained and reproducible regardless
of when the tests actually run.

These are the 9 validated worked cases from `../pe_selection_rules.md`:

| File | Shape | Expected PEs |
| --- | --- | --- |
| `TST_0000001.json` | plan/program change + major/minor | PR BS (major) + I&E (minor); drops Advertising, Undeclared |
| `TST_0000002.json` | major change via PRGC | Film & TV; drops Media Science |
| `TST_0000003.json` | within-program double major | CS + Economics |
| `TST_0000004.json` | same-career dual degree (career# 0/1) | MBA + MPH |
| `TST_0000005.json` | cross-career dual degree, one matriculated-only | Law JD (activated) + PT-MBA (matriculated, future term) |
| `TST_0000006.json` | program change (UCAS→UENG) + major/minor | Biomedical Engineering (major) + I&E (minor); drops Undeclared BA |
| `TST_0000007.json` | two successive PRGC transfers, all career# 0 | International Relations BA only; drops Political Science, Business Admin |
| `TST_0000008.json` | dual degree, career# 0 (QST) + 1 (CAS) | Business Admin BSBA + Economics BA; drops the superseded Undeclared row |
| `TST_0000009.json` | completed program (CM), recent graduate | Social Work Online MSW, status Completed Program (within the 3-term pickup window) |

Only `TST_0000008.json` also has a `TST_0000008.reference.json` — an
independently authored, exact expected output used for a strict deep-equality
check. The other 8 are validated against `pe_selection_rules.md`'s expected/
dropped plan lists only (see `utils/BupexHelpers/peSelectionCases.ts`), not
against a self-generated reference file, since generating "reference" output
from the same code under test would not be an independent check.

Use it like a real input: "analyze TST_0000008" or paste the JSON and ask for
EDA / EDF / both. To add your own examples, keep them synthetic and `TST_`-keyed
— never commit real BUIDs alongside this skill (FERPA restricted-use).
