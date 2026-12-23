# Engine test automation

The workflow is defined in
[`.github/workflows/engine-tests.yml`](../.github/workflows/engine-tests.yml).
It runs on pushes to `main` and `milestone/**`, pull requests targeting
`main`, and manual dispatch. It uses Node.js 22 and has three independent jobs.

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

## Generated current-source bundle

The workflow bundles `living-world/index.js` with esbuild into
`ai/m1-test-bundle.js`, runs the generated bundle twice with the independent
runner, and uploads the bundle plus JSON report as
`m1-current-bundle-and-report`. On push events, a changed generated bundle is
committed back to the same branch with a `[skip ci]` commit. Pull-request runs
build and test it without writing to the source branch.

This bundle is the current M1.1 artifact. The older `ai/m0-test-bundle.js`
remains a separate historical regression check.

## Historical M0 bundle regression

`ai/run-tests.mjs ./ai/m0-test-bundle.js --twice` runs the separately checked-in
M1.0.2 bundle. It should remain at 179/179 and is intentionally not treated as
a test of M1.1 source modules. The workflow uploads its report as
`bundle-engine-test-report`.
