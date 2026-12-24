## Commit Messages

Write every commit message as a subject line plus a sectioned bullet body,
in English. Never write the body as one long paragraph.

- **Subject**: imperative, under about 70 characters, no trailing period.
  Then a blank line.
- **Sections**: a short label ending in a colon, with bullets under it.
  Put `What users see:` first, then the code changes by package
  (`crag-api:`, `crag-explorer:`, `Shared packages:`), or one `Code:`
  section when the change is small.
- Leave out sections with nothing to say. A trivial commit needs only the
  subject.
- One change per bullet. Say what changed, and why when it is not obvious.
- Wrap body lines at about 72 characters.

Example:

```text
Show dates the same way in every browser language

What users see:
- The audit log shows times as YYYY-MM-DD HH:mm:ss in the viewer's time
  zone, instead of toLocaleString, which differed between languages.

Code:
- Add utils/common/formatDate with localDay and formatDateTime, with
  tests.
```
