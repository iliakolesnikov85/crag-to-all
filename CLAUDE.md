# Crags-for-All

Architecture, packages, and local setup are in README.md. `crag-api`,
`crag-explorer`, and `cost-guard` have their own READMEs. Read the relevant
one before a non-trivial change.

## Versions

- `main` is v1: the live site, with no API and no database.
- `managed-crags` is v2: `crag-api`, MongoDB, and Firebase Auth. It is not
  in production yet.

## Shared packages

- `crag-api` reads `shared-crag` and `shared-firebase` from their `dist`
  folders. After changing one, run `npm run build` in that package, or the
  API runs and tests against old code.
- `crag-explorer` (Vite and its tests) reads `shared-crag` from `src`, but
  `tsc` uses the types in `dist`.

## Checks

Run these in the package you changed:

- `crag-api`: `npm test` and `npx tsc --noEmit`
- `crag-explorer`: `npm test`, `npx tsc --noEmit`, and `npm run lint`
- `packages/*`: `npm test` and `npm run build`

## Related repo

`../crag-to-all-pipeline` writes external crags to the same MongoDB and
Storage. When a stored document's shape changes, check that repo too.
