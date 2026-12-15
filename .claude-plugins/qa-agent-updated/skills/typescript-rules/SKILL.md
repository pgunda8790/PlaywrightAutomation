---
name: typescript-rules
description: Strict typing, no any, discriminated unions, explicit error handling. Read before writing or editing **/*.ts, **/*.tsx.
---
## TypeScript

- Treat `strict` as on. Don't use `any`; prefer `unknown` + narrowing, or a
  precise type. Avoid non-null assertions (`!`) — narrow instead.
- Model state with discriminated unions, not booleans-everywhere.
- Validate external data (API responses, request bodies) at the boundary with a
  schema (e.g. Zod) and infer types from it.
- Prefer `const`, immutability, and pure functions. Keep side effects at the edges.
- Don't swallow errors; type them and handle or rethrow with context.
