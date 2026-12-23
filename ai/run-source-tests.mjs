// Direct source runner: tests the checked-in living-world/ modules, not the generated bundle.
import { runM0Tests, runDeterministicScenario, TEST_SUITE_VERSION } from '../living-world/tests/run-tests.js';
import { ENGINE_VERSION } from '../living-world/core/world-manager.js';

const first = await runM0Tests();
const second = await runM0Tests();
const scenario = runDeterministicScenario(12345);
const identical = JSON.stringify(first.results) === JSON.stringify(second.results);
const report = {
  kind: 'living-world-source-test-result',
  engineVersion: ENGINE_VERSION,
  testSuiteVersion: TEST_SUITE_VERSION,
  runtime: 'node/' + process.versions.node,
  source: 'living-world/',
  total: first.total,
  passed: first.passed,
  failed: first.failed,
  ok: first.ok && second.ok && identical,
  goldenHash: scenario.finalHash,
  finalTick: scenario.finalTick,
  identical,
  failures: first.results.filter(x => !x.pass).map(x => ({ suite: x.suite, name: x.name, detail: x.detail })),
};
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
