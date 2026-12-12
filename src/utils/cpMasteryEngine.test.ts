import test from 'node:test';
import assert from 'node:assert/strict';
import { CP_PROFILE_PRESETS } from '../data/cpProfilesAndProblems.ts';
import {
  EMPIRICAL_DAG_EDGES,
  SYNTHETIC_CP_COHORT,
  summarizeSyntheticCohort,
} from '../data/cpSyntheticCohort.ts';
import {
  analyzeCPMastery,
  buildDynamicAttemptFeedback,
  computeTopicMasteries,
  mapCodeforcesApiSubmissions,
  parseCustomSubmissionsJson,
  parseSubmissionsCsv,
  runTemporalValidation,
  validateDagIsAcyclic,
} from './cpMasteryEngine.ts';

test('Concept Dependency Graph is strictly acyclic (valid DAG) with weighted edges', () => {
  const result = validateDagIsAcyclic();
  assert.equal(result.valid, true);
  assert.ok(EMPIRICAL_DAG_EDGES.length >= 15);
  for (const edge of EMPIRICAL_DAG_EDGES) {
    assert.ok(edge.weight > 0 && edge.weight <= 1);
    assert.ok((edge.refinedWeight ?? 0) > 0 && (edge.refinedWeight ?? 0) <= 1);
  }
});

test('Synthetic cohort generates 220 diverse users with realistic empirical edge lifts', () => {
  assert.ok(SYNTHETIC_CP_COHORT.length >= 200);
  const summary = summarizeSyntheticCohort();
  assert.equal(summary.totalUsers, 220);
  assert.ok(summary.totalSubmissions > 2000);
  assert.ok(summary.topEmpiricalEdges.length > 0);
});

test('Time-aware mastery scoring outputs 0-1 scores, valid 95% CIs, and distinguishes Never Attempted vs Attempted & Failed', () => {
  const dpProfile = CP_PROFILE_PRESETS.find((p) => p.id === 'dp-struggler')!;
  const masteries = computeTopicMasteries(dpProfile.submissions);

  assert.ok(masteries.sorting.masteryScore >= 70);
  assert.ok(masteries.arrays.masteryScore >= 70);
  assert.ok(masteries.dp_1d.masteryScore < 45);
  assert.ok(masteries.recursion.masteryScore < 45);
  assert.ok(masteries.memoization.masteryScore < 45);

  // Check CI bounds invariant across all topics
  for (const m of Object.values(masteries)) {
    assert.ok(m.mastery01 >= 0 && m.mastery01 <= 1);
    assert.ok(m.ciLow >= 0 && m.ciLow <= m.mastery01 + 0.001);
    assert.ok(m.ciHigh >= m.mastery01 - 0.001 && m.ciHigh <= 1);
  }

  // Distinguish Never Attempted vs Attempted & Failed
  assert.equal(masteries.shortest_paths.neverAttempted, true);
  assert.equal(masteries.shortest_paths.status, 'Never Attempted');
  assert.equal(masteries.dp_1d.neverAttempted, false);
  assert.equal(masteries.dp_1d.attemptedAndFailed, true);
});

test('Ranked backward prerequisite traversal outputs confidence-scored root causes and ZPD path', () => {
  const dpProfile = CP_PROFILE_PRESETS.find((p) => p.id === 'dp-struggler')!;
  const analysis = analyzeCPMastery(dpProfile.submissions, {}, {
    goal: 'fix_bottleneck',
    timeBudget: '1 hr/day',
  });

  assert.equal(analysis.topicMasteries.recursion.status, 'Missing Prerequisite');
  assert.equal(analysis.topicMasteries.memoization.status, 'Missing Prerequisite');
  assert.equal(analysis.topicMasteries.sorting.status, 'Mastered');
  assert.ok(analysis.rankedRootCauses.length >= 2);

  const topCause = analysis.rankedRootCauses[0];
  assert.ok(topCause.headlineStatement.startsWith('Struggling with '));
  assert.ok(topCause.confidencePercent >= 50 && topCause.confidencePercent <= 99);
  assert.ok(topCause.causeScore > 0);

  // Adaptive path places prerequisite bridge problems before target DP consolidation problems
  const firstProblem = analysis.recommendedPath[0];
  assert.equal(firstProblem.role, 'Bridge Prerequisite');
  assert.equal(firstProblem.topicId, 'recursion');
  assert.ok(firstProblem.dayAllocation >= 1);
  assert.ok(firstProblem.whyRecommended.includes('Recursion'));
});

test('Time budget strictly shapes daily step allocations in Adaptive Learning Path', () => {
  const dpProfile = CP_PROFILE_PRESETS.find((p) => p.id === 'dp-struggler')!;
  const tight = analyzeCPMastery(dpProfile.submissions, {}, { timeBudget: '30 min/day' });
  const generous = analyzeCPMastery(dpProfile.submissions, {}, { timeBudget: '2 hrs/day' });

  const tightMaxDay = Math.max(...tight.recommendedPath.map((p) => p.dayAllocation));
  const generousMaxDay = Math.max(...generous.recommendedPath.map((p) => p.dayAllocation));
  assert.ok(tightMaxDay > generousMaxDay);
});

test('Dynamic re-planning handles AC advance vs WA/TLE branch-back cleanly', () => {
  const dpProfile = CP_PROFILE_PRESETS.find((p) => p.id === 'dp-struggler')!;
  const baseline = analyzeCPMastery(dpProfile.submissions, {});
  const allRecIds = baseline.recommendedPath.map((r) => r.problemId);

  const completedMap = Object.fromEntries(allRecIds.map((id) => [id, 'ac' as const]));
  const completed = analyzeCPMastery(dpProfile.submissions, completedMap);

  assert.ok(completed.beforeAfter.afterEffectiveRating > baseline.beforeAfter.beforeEffectiveRating);
  assert.ok(completed.beforeAfter.afterSolveRate > baseline.beforeAfter.beforeSolveRate);
  assert.ok(completed.beforeAfter.gapsResolved >= 1);
  assert.equal(completed.topicMasteries.recursion.status, 'Mastered');
  assert.equal(completed.topicMasteries.memoization.status, 'Mastered');
  assert.equal(completed.rankedRootCauses.length, 0);
  assert.ok(completed.baselineRootCauses.length >= 1);

  // Dynamic feedback helper differentiates AC vs failed branch-back
  const acFb = buildDynamicAttemptFeedback(allRecIds[0], 'ac', baseline);
  assert.equal(acFb.action, 'advance');
  const dpTarget = baseline.recommendedPath.find((p) => p.topicId === 'dp_1d') || baseline.recommendedPath[0];
  const failFb = buildDynamicAttemptFeedback(dpTarget.problemId, 'failed', baseline);
  assert.ok(failFb.action === 'branch_back' || failFb.action === 'repeat');
});

test('70/30 chronological temporal validation reports split metrics and honest limitations', () => {
  const graphProfile = CP_PROFILE_PRESETS.find((p) => p.id === 'graph-stuck')!;
  const tv = runTemporalValidation(graphProfile.submissions);

  assert.ok(tv.trainCount >= 7);
  assert.ok(tv.testCount >= 3);
  assert.ok(tv.heldOutFailRateOnWeakTopics >= tv.heldOutFailRateOnMasteredTopics);
  assert.ok(tv.limitationsNote.length > 20);
});

test('CSV, JSON, and Codeforces API mappers validate and normalize submissions cleanly', () => {
  const csv = [
    'problem_id,tags,rating,verdict,timestamp,time_taken',
    'CF-101A,arrays;prefix sums,900,AC,2026-12-01T10:00:00Z,420',
    'CF-455A,dp;memoization,1500,MLE,2026-12-05T14:00:00Z,1200',
  ].join('\n');

  const csvParsed = parseSubmissionsCsv(csv);
  assert.equal(csvParsed.ok, true);
  if (csvParsed.ok) {
    assert.equal(csvParsed.submissions.length, 2);
    assert.equal(csvParsed.submissions[1].verdict, 'MLE');
    assert.deepEqual(csvParsed.submissions[1].tags, ['dp', 'memoization']);
  }

  const badJson = parseCustomSubmissionsJson('{ invalid json');
  assert.equal(badJson.ok, false);

  const cfMapped = mapCodeforcesApiSubmissions([
    {
      id: 1,
      creationTimeSeconds: 1733800000,
      verdict: 'TIME_LIMIT_EXCEEDED',
      timeConsumedMillis: 1000,
      problem: { contestId: 455, index: 'A', name: 'Boredom', rating: 1500, tags: ['dp'] },
    },
    {
      id: 2,
      creationTimeSeconds: 1733800500,
      verdict: 'OK',
      timeConsumedMillis: 46,
      problem: { contestId: 455, index: 'A', name: 'Boredom', rating: 1500, tags: ['dp'] },
    },
  ]);
  assert.equal(cfMapped.length, 2);
  assert.equal(cfMapped[0].verdict, 'TLE');
  assert.equal(cfMapped[1].verdict, 'AC');
  assert.equal(cfMapped[1].attemptsBeforeAc, 2);
});
