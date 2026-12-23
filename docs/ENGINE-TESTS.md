# Engine test automation

The deterministic engine test workflow is defined in
[`.github/workflows/engine-tests.yml`](../.github/workflows/engine-tests.yml).

It runs on pushes and pull requests targeting `main`, and can also be started
manually from the repository's GitHub Actions page.

The workflow uses Node.js 22 and executes:

```sh
node ai/run-tests.mjs ./ai/m0-test-bundle.js --twice
```

The runner computes the test results from the checked-in bundle at runtime.
A JSON report is uploaded as the `engine-test-report` artifact, including
when the test command fails after producing its report.

A passing run should report the complete suite passing and the two executions
matching. The golden scenario hash should be checked against the expected
value documented in `AI-TEST.md`.
