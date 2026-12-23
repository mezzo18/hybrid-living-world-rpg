# Engine test automation

The workflow is defined in
[`.github/workflows/engine-tests.yml`](../.github/workflows/engine-tests.yml).
It runs on pushes to `main` and `milestone/**`, pull requests targeting
`main`, and manual dispatch. It uses Node.js 22 and has two independent jobs.

## Source-native tests

`ai/run-source-tests.mjs` imports the actual modules under `living-world/`
and runs the complete test harness twice. It reports the engine version,
test counts, golden scenario hash, final tick, identical-run result, and
failure details. This is the authoritative test path for current source work.

Run locally with:

```sh
node ai/run-source-tests.mjs
```

The workflow uploads `source-engine-test-report` as an artifact.

## Published bundle regression

`ai/run-tests.mjs ./ai/m0-test-bundle.js --twice` runs the separately checked-in
single-file bundle. The current bundle is the M1.0.2-era 179-test artifact and
is retained as a historical regression check; it does not include source-only
M1.1 work until a fresh bundle is built and published.

The workflow uploads `bundle-engine-test-report` as an artifact. A successful
source job and successful bundle job are reported separately so an old bundle
cannot be mistaken for a test of new source modules.
