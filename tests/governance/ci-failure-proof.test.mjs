// TEMPORARY CI failure-path probe for P2-04. DO NOT SHIP.
//
// This file is intentionally broken for exactly one commit so that a real
// GitHub Actions run can prove the report-only governance workflow still writes
// its Step Summary when the test step FAILs (P2-04). The next commit removes
// this file and records the run as evidence in
// tests/governance/evidence/ci/github-actions-failure-path.txt.
//
// It exists only because the original bug (bash `-e` + `pipefail` aborting the
// step before the Step Summary was written) can only be demonstrated end-to-end
// on the real runner. It must never be part of a deliverable Head.

import assert from 'node:assert/strict';
import test from 'node:test';

test('INTENTIONAL FAILURE: CI failure-path probe for P2-04', () => {
  assert.equal(1, 2, 'intentional failure: proves the report-only CI Step Summary is written on FAIL');
});
