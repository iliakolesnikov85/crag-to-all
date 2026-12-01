## JS/TS Declaration Order

In module files (`*.ts`, `*.tsx`), group declarations in this order:

1. **Imports**
2. **Private module declarations** (no `export`)
3. **Export declarations**

Within each group, keep a consistent order: constants → types/interfaces →
functions.

- Inside a class, put `private` / `#` members before public members.
- Barrel files (`index.ts`) are re-exports only. This rule does not apply.
- When you touch a file that is out of order, reorder it to match.

Example:

```typescript
// ❌ BAD — exports mixed with private helpers
export interface MapOption { id: string; }
function loadScript(src: string): Promise<void> { /* ... */ }
export function createLayer() { /* ... */ }

// ✅ GOOD — private first, exports last
function loadScript(src: string): Promise<void> { /* ... */ }
export interface MapOption { id: string; }
export function createLayer() { /* ... */ }
```
