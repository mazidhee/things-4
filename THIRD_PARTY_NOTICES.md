# Third-party notices

## AFFiNE

Parts of Things 4's workspace are copied from or adapted from AFFiNE
(https://github.com/toeverything/AFFiNE). Only MIT-licensed parts of AFFiNE are used (nothing from
`packages/backend` or `packages/common/native`).

| Things 4 file | From AFFiNE | How |
| --- | --- | --- |
| `web/src/lib/affine/fuzzy-match.ts` | `packages/frontend/core/src/utils/fuzzy-match.ts` | copied unchanged |
| `web/src/lib/affine/journal-date.ts` | `packages/frontend/core/src/modules/journal/suggest-journal-date.ts` | ported (dayjs → plain Dates, i18n → English) |
| `web/src/components/WeekDatePicker.tsx`, `web/src/styles/affine.css` (week strip) | `packages/frontend/component/src/ui/date-picker/week-date-picker.tsx`, `week-date-picker.css.tsx` | ported (dayjs → plain Dates, vanilla-extract → CSS, journal dots added) |
| `web/src/pages/Journal.tsx` | `packages/frontend/core/src/modules/journal/services/journal.ts`, `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/journal/index.tsx` | adapted: one page per day kept in a `journal` property, created on that day, template page; month panel with journal/activity dots and the pages created/edited that day |
| `web/src/components/PageProperties.tsx`, `Sources/Things4/Store/TaskStore+Workspace.swift` | `packages/frontend/core/src/modules/doc-info`, `modules/workspace-property`, `modules/tag` | adapted: page properties (tags, journal date, workspace-wide custom properties) |
| `Sources/Things4/Store/TaskStore+Workspace.swift` (files) | blob storage in `packages/common/nbstore` | idea: files keyed by the SHA-256 of their bytes |

```
The MIT License (MIT)

Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
