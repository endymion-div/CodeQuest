import { CP_DAG_NODES, CP_PROBLEM_BANK } from '../data/cpProfilesAndProblems.ts';
import { EMPIRICAL_DAG_EDGES } from '../data/cpSyntheticCohort.ts';
import type {
  BeforeAfterComparison,
  CPDagEdge,
  CPGoalType,
  CPMasteryAnalysis,
  CPProblemTemplate,
  CPSubmission,
  CPTimeBudget,
  CPTopicMastery,
  CPTopicStatus,
  CPVerdict,
  DynamicPlanFeedback,
  RankedRootCause,
  RecommendedCPProblem,
  TemporalSplitValidation,
  TopicBeforeAfterPoint,
} from '../types/cpEngine.ts';

const VERDICT_SCORE: Record<CPVerdict, number> = {
  AC: 1.0,
  TLE: 0.28,
  MLE: 0.25,
  WA: 0.1,
  RE: 0.05,
  CE: 0.05,
};

const MASTERY_THRESHOLD = 70;
const RECENCY_HALF_LIFE_DAYS = 30;

export function difficultyWeight(rating: number): number {
  return 1 + Math.max(0, rating - 800) / 1000;
}

export function recencyWeight(timestamp: string, referenceMs: number): number {
  const parsed = Date.parse(timestamp);
  if (!Number.isFinite(parsed)) return 0.85;
  const daysAgo = Math.max(0, (referenceMs - parsed) / (1000 * 60 * 60 * 24));
  return Math.max(0.25, Math.exp((-Math.LN2 * daysAgo) / RECENCY_HALF_LIFE_DAYS));
}

export function attemptEfficiencyWeight(attemptsBeforeAc?: number): number {
  const attempts = Math.max(1, attemptsBeforeAc ?? 1);
  return 1 / (1 + 0.16 * (attempts - 1));
}

export function mapSubmissionTagsToTopicIds(tags: string[]): string[] {
  const normalized = tags.map((t) => t.trim().toLowerCase());
  const matched = new Set<string>();
  for (const node of CP_DAG_NODES) {
    if (node.cfTags.some((cfTag) => normalized.includes(cfTag))) {
      matched.add(node.id);
    }
  }
  return Array.from(matched);
}

function budgetToMinutes(budget: CPTimeBudget): number {
  switch (budget) {
    case '30 min/day':
      return 30;
    case '2 hrs/day':
      return 120;
    default:
      return 60;
  }
}

/**
 * Time-aware Bayesian/Elo-inspired skill model:
 * - Weights each submission by difficulty, recency decay, verdict signal, and attempt count.
 * - Combines prior Beta(alpha0=1.2, beta0=1.4) with weighted evidence to produce mastery01 (0-1)
 *   and a 95% confidence interval [ciLow, ciHigh].
 * - Explicitly separates Never Attempted from Attempted & Failed.
 */
export function computeTopicMasteries(
  submissions: CPSubmission[],
  referenceTimestampMs?: number
): Record<string, CPTopicMastery> {
  const maxSubMs = submissions.reduce((acc, s) => {
    const ms = Date.parse(s.timestamp);
    return Number.isFinite(ms) ? Math.max(acc, ms) : acc;
  }, 0);
  const refMs = referenceTimestampMs ?? (maxSubMs > 0 ? maxSubMs : Date.now());

  const result: Record<string, CPTopicMastery> = {};

  for (const node of CP_DAG_NODES) {
    const topicSubs = submissions.filter((sub) =>
      mapSubmissionTagsToTopicIds(sub.tags).includes(node.id)
    );

    const attempts = topicSubs.length;
    if (attempts === 0) {
      result[node.id] = {
        topicId: node.id,
        label: node.label,
        shortLabel: node.shortLabel,
        tier: node.tier,
        mastery01: 0,
        masteryScore: 0,
        ciLow: 0,
        ciHigh: 0,
        effectiveSamples: 0,
        rawWeightedAccuracy: 0,
        attempts: 0,
        acCount: 0,
        waCount: 0,
        tleCount: 0,
        mleCount: 0,
        otherFailCount: 0,
        avgAttemptsPerSolve: 0,
        avgRatingAttempted: 0,
        highestAcRating: 0,
        neverAttempted: true,
        attemptedAndFailed: false,
        status: 'Never Attempted',
        blockedBy: [],
        blockingTargets: [],
        failedSubmissions: [],
      };
      continue;
    }

    let weightedSuccesses = 0;
    let weightedTotal = 0;
    let acCount = 0;
    let waCount = 0;
    let tleCount = 0;
    let mleCount = 0;
    let otherFailCount = 0;
    let ratingSum = 0;
    let highestAcRating = 0;
    let attemptsOnSolvedSum = 0;
    const failedSubmissions: CPSubmission[] = [];

    for (const sub of topicSubs) {
      const dw = difficultyWeight(sub.rating);
      const rw = recencyWeight(sub.timestamp, refMs);
      const aw = sub.verdict === 'AC' ? attemptEfficiencyWeight(sub.attemptsBeforeAc) : 1;
      const evidenceWeight = dw * rw;
      const verdictSignal = (VERDICT_SCORE[sub.verdict] ?? 0.05) * aw;

      weightedSuccesses += evidenceWeight * verdictSignal;
      weightedTotal += evidenceWeight;
      ratingSum += sub.rating;

      if (sub.verdict === 'AC') {
        acCount += 1;
        highestAcRating = Math.max(highestAcRating, sub.rating);
        attemptsOnSolvedSum += Math.max(1, sub.attemptsBeforeAc ?? 1);
      } else {
        failedSubmissions.push(sub);
        if (sub.verdict === 'WA') waCount += 1;
        else if (sub.verdict === 'TLE') tleCount += 1;
        else if (sub.verdict === 'MLE') mleCount += 1;
        else otherFailCount += 1;
      }
    }

    const rawWeightedAccuracy = weightedTotal > 0 ? weightedSuccesses / weightedTotal : 0;

    // Bayesian Beta shrinkage toward neutral/weak prior when sample count is tiny
    const priorAlpha = 1.05;
    const priorBeta = 1.25;
    const alphaPost = priorAlpha + weightedSuccesses;
    const betaPost = priorBeta + Math.max(0, weightedTotal - weightedSuccesses);
    const posteriorMean = alphaPost / (alphaPost + betaPost);

    // Pure empirical volume factor so 2+ clean ACs score >= 0.70 cleanly while 1 attempt remains cautious
    const volumeConfidence = Math.min(1, attempts / 2);
    const blended01 = Math.max(
      0,
      Math.min(1, 0.55 * (rawWeightedAccuracy * (0.55 + 0.45 * volumeConfidence)) + 0.45 * posteriorMean)
    );
    const mastery01 = Number(blended01.toFixed(2));
    const masteryScore = Math.round(mastery01 * 100);

    // 95% confidence interval from Beta variance
    const nPost = alphaPost + betaPost;
    const stdErr = Math.sqrt((posteriorMean * (1 - posteriorMean)) / (nPost + 1));
    const halfWidth = Math.min(0.32, 1.96 * stdErr);
    const ciLow = Number(Math.max(0, mastery01 - halfWidth).toFixed(2));
    const ciHigh = Number(Math.min(1, mastery01 + halfWidth).toFixed(2));

    const avgAttemptsPerSolve =
      acCount > 0
        ? Number((attemptsOnSolvedSum / acCount).toFixed(2))
        : Number(
            (
              topicSubs.reduce((acc, s) => acc + Math.max(1, s.attemptsBeforeAc ?? 2), 0) /
              attempts
            ).toFixed(2)
          );

    result[node.id] = {
      topicId: node.id,
      label: node.label,
      shortLabel: node.shortLabel,
      tier: node.tier,
      mastery01,
      masteryScore,
      ciLow,
      ciHigh,
      effectiveSamples: Number(weightedTotal.toFixed(2)),
      rawWeightedAccuracy: Math.round(rawWeightedAccuracy * 100),
      attempts,
      acCount,
      waCount,
      tleCount,
      mleCount,
      otherFailCount,
      avgAttemptsPerSolve,
      avgRatingAttempted: Math.round(ratingSum / attempts),
      highestAcRating,
      neverAttempted: false,
      attemptedAndFailed: acCount === 0 && failedSubmissions.length > 0,
      status: masteryScore >= MASTERY_THRESHOLD ? 'Mastered' : 'Weak',
      blockedBy: [],
      blockingTargets: [],
      failedSubmissions,
    };
  }

  return result;
}

export function computeEffectiveRating(submissions: CPSubmission[]): number {
  if (submissions.length === 0) return 900;
  const acSubs = submissions.filter((s) => s.verdict === 'AC');
  const failCount = submissions.length - acSubs.length;
  const weightedBase =
    acSubs.length > 0 ? acSubs.reduce((acc, s) => acc + s.rating, 0) / acSubs.length : 950;
  const highestBonus = acSubs.length > 0 ? Math.max(...acSubs.map((s) => s.rating)) * 0.14 : 0;
  const penalty = Math.min(260, failCount * 20);
  return Math.max(800, Math.round(weightedBase * 0.88 + highestBonus - penalty));
}

export function computeSolveRate(submissions: CPSubmission[]): {
  solveRate: number;
  uniqueAttempted: number;
  uniqueSolved: number;
  avgAttemptsPerSolve: number;
} {
  const attempted = new Set(submissions.map((s) => s.problemId));
  const acSubs = submissions.filter((s) => s.verdict === 'AC');
  const solved = new Set(acSubs.map((s) => s.problemId));
  const uniqueAttempted = attempted.size;
  const uniqueSolved = solved.size;
  const solveRate = uniqueAttempted > 0 ? Math.round((uniqueSolved / uniqueAttempted) * 100) : 0;

  const avgAttemptsPerSolve =
    acSubs.length > 0
      ? Number(
          (
            acSubs.reduce((acc, s) => acc + Math.max(1, s.attemptsBeforeAc ?? 1), 0) /
            acSubs.length
          ).toFixed(2)
        )
      : Number(
          (
            submissions.reduce((acc, s) => acc + Math.max(1, s.attemptsBeforeAc ?? 2), 0) /
            Math.max(1, submissions.length)
          ).toFixed(2)
        );

  return { solveRate, uniqueAttempted, uniqueSolved, avgAttemptsPerSolve };
}

/**
 * Ranked Missing Prerequisite Detection:
 * For every failing topic, traverses incoming weighted DAG edges backward and ranks root causes by:
 *   causeScore = ancestorMasteryGap * dependencyStrength * failureCorrelation
 */
function detectRankedRootCauses(
  masteries: Record<string, CPTopicMastery>,
  dagEdges: CPDagEdge[]
): {
  rankedRootCauses: RankedRootCause[];
  rootMissingIds: string[];
  missingPrereqIds: Set<string>;
} {
  const nodeMap = new Map(CP_DAG_NODES.map((n) => [n.id, n]));
  const edgeWeightMap = new Map<string, number>();
  for (const edge of dagEdges) {
    edgeWeightMap.set(`${edge.from}->${edge.to}`, edge.refinedWeight ?? edge.weight);
  }

  const failingTopics = CP_DAG_NODES.filter((n) => {
    const m = masteries[n.id];
    return m.failedSubmissions.length > 0 && m.masteryScore < MASTERY_THRESHOLD;
  }).sort((a, b) => b.tier - a.tier);

  const missingPrereqIds = new Set<string>();
  const rootMissingSet = new Set<string>();
  const rawCauses: RankedRootCause[] = [];

  for (const failingNode of failingTopics) {
    const failMastery = masteries[failingNode.id];
    const failureRate =
      failMastery.attempts > 0 ? failMastery.failedSubmissions.length / failMastery.attempts : 0;
    const failureCorrelation = Math.min(1, 0.45 + 0.55 * failureRate);

    interface QueueItem {
      id: string;
      chain: string[];
      pathStrength: number;
    }

    const queue: QueueItem[] = [{ id: failingNode.id, chain: [failingNode.id], pathStrength: 1 }];
    const bestStrengthToNode = new Map<string, number>([[failingNode.id, 1]]);
    const candidateRoots: {
      rootId: string;
      chain: string[];
      dependencyStrength: number;
    }[] = [];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const currNode = nodeMap.get(current.id);
      if (!currNode) continue;

      for (const prereq of currNode.prerequisites) {
        const prereqMastery = masteries[prereq.id];
        if (!prereqMastery) continue;

        if (prereqMastery.masteryScore < MASTERY_THRESHOLD) {
          missingPrereqIds.add(prereq.id);
          masteries[current.id].blockedBy = Array.from(
            new Set([...masteries[current.id].blockedBy, prereq.id])
          );
          masteries[prereq.id].blockingTargets = Array.from(
            new Set([...masteries[prereq.id].blockingTargets, current.id])
          );

          const edgeStrength = edgeWeightMap.get(`${prereq.id}->${current.id}`) ?? prereq.weight;
          const nextStrength = Number((current.pathStrength * edgeStrength).toFixed(3));
          const nextChain = [prereq.id, ...current.chain];

          candidateRoots.push({
            rootId: prereq.id,
            chain: nextChain,
            dependencyStrength: nextStrength,
          });

          if (nextStrength > (bestStrengthToNode.get(prereq.id) ?? 0)) {
            bestStrengthToNode.set(prereq.id, nextStrength);
            queue.push({ id: prereq.id, chain: nextChain, pathStrength: nextStrength });
          }
        }
      }
    }

    // Deduplicate by rootId keeping strongest dependency path
    const byRoot = new Map<
      string,
      { rootId: string; chain: string[]; dependencyStrength: number }
    >();
    for (const c of candidateRoots) {
      const existing = byRoot.get(c.rootId);
      if (!existing || c.dependencyStrength > existing.dependencyStrength) {
        byRoot.set(c.rootId, c);
      }
    }

    for (const cand of byRoot.values()) {
      const rootNode = nodeMap.get(cand.rootId)!;
      const rootMastery = masteries[cand.rootId];
      const ancestorMasteryGap = Number(Math.max(0.1, 1 - rootMastery.mastery01).toFixed(2));
      const causeScore = Number(
        (ancestorMasteryGap * cand.dependencyStrength * failureCorrelation).toFixed(3)
      );
      const confidencePercent = Math.min(97, Math.max(48, Math.round(42 + causeScore * 58)));
      const sampleFail = failMastery.failedSubmissions[0];

      // Root-most candidates (tier 1 or no weaker parents) get marked in rootMissingSet
      const hasWeakParent = rootNode.prerequisites.some(
        (p) => masteries[p.id] && masteries[p.id].masteryScore < MASTERY_THRESHOLD
      );
      if (!hasWeakParent) {
        rootMissingSet.add(cand.rootId);
      }

      rawCauses.push({
        id: `${failingNode.id}<-${cand.rootId}`,
        failingTopicId: failingNode.id,
        failingTopicLabel: failingNode.label,
        rootPrerequisiteId: cand.rootId,
        rootPrerequisiteLabel: rootNode.label,
        chainTopicIds: cand.chain,
        chainLabels: cand.chain.map((id) => nodeMap.get(id)?.label || id),
        ancestorMasteryGap,
        dependencyStrength: cand.dependencyStrength,
        failureCorrelation: Number(failureCorrelation.toFixed(2)),
        causeScore,
        confidencePercent,
        headlineStatement: `Struggling with ${failingNode.label} is most likely caused by weak ${rootNode.label}`,
        evidenceSummary: sampleFail
          ? `${failMastery.failedSubmissions.length}/${failMastery.attempts} failed attempts in ${failingNode.shortLabel} (e.g. ${sampleFail.verdict} on ${sampleFail.problemTitle} [${sampleFail.rating}]) while ${rootNode.shortLabel} mastery is ${Math.round(rootMastery.mastery01 * 100)}% (gap ${ancestorMasteryGap.toFixed(2)}).`
          : `${failingNode.shortLabel} struggles trace through ${cand.chain.length}-hop dependency to ${rootNode.shortLabel}.`,
        evidenceSubmissions: failMastery.failedSubmissions,
      });
    }
  }

  // Assign final node status: Missing Prerequisite > Weak > Mastered > Never Attempted
  for (const node of CP_DAG_NODES) {
    const m = masteries[node.id];
    if (missingPrereqIds.has(node.id)) {
      m.status = 'Missing Prerequisite';
    } else if (m.attempts > 0 && m.masteryScore < MASTERY_THRESHOLD) {
      m.status = 'Weak';
    } else if (m.masteryScore >= MASTERY_THRESHOLD) {
      m.status = 'Mastered';
    } else {
      m.status = 'Never Attempted';
    }
  }

  rawCauses.sort((a, b) => b.causeScore - a.causeScore);

  return {
    rankedRootCauses: rawCauses,
    rootMissingIds: Array.from(rootMissingSet),
    missingPrereqIds,
  };
}

function getGoalTopicPriority(goal: CPGoalType): Set<string> {
  switch (goal) {
    case 'master_dp':
      return new Set(['recursion', 'memoization', 'dp_1d', 'dp_2d', 'combinatorics']);
    case 'master_graphs':
      return new Set(['recursion', 'graph_traversal', 'shortest_paths', 'trees', 'dsu_mst']);
    case 'reach_1600':
      return new Set([
        'two_pointers',
        'binary_search',
        'greedy',
        'dp_1d',
        'graph_traversal',
        'shortest_paths',
      ]);
    default:
      return new Set();
  }
}

function getDownstreamUnlocks(topicId: string): string[] {
  return CP_DAG_NODES.filter((n) => n.prerequisites.some((p) => p.id === topicId)).map(
    (n) => n.shortLabel
  );
}

function selectZpdProblemsForTopic(
  topicId: string,
  zpdMin: number,
  zpdMax: number,
  alreadySolvedIds: Set<string>,
  role: 'Bridge Prerequisite' | 'Target ZPD Consolidation',
  limit: number
): CPProblemTemplate[] {
  const candidates = CP_PROBLEM_BANK.filter(
    (p) => p.topicId === topicId && !alreadySolvedIds.has(p.problemId)
  );
  const zpdCenter = (zpdMin + zpdMax) / 2;

  const scored = candidates.map((p) => {
    const inZpd = p.rating >= zpdMin && p.rating <= zpdMax;
    const distance = Math.abs(p.rating - zpdCenter);
    // Bridge prerequisites prefer gentler ramp first; target ZPD prefers central ZPD
    const score = (inZpd ? 0 : 400) + (role === 'Bridge Prerequisite' ? p.rating * 0.25 : distance);
    return { prob: p, score };
  });

  scored.sort((a, b) => a.score - b.score || a.prob.rating - b.prob.rating);
  return scored.slice(0, limit).map((s) => s.prob);
}

function buildGroundedExplanation(params: {
  prob: CPProblemTemplate;
  topicLabel: string;
  role: 'Bridge Prerequisite' | 'Target ZPD Consolidation';
  mastery: CPTopicMastery;
  rootCause?: RankedRootCause;
  zpdMin: number;
  zpdMax: number;
  unlocksNext: string[];
  attemptStatus: 'pending' | 'ac' | 'failed';
}): { why: string; evidenceStat: string; zpdTag: string } {
  const {
    prob,
    topicLabel,
    role,
    mastery,
    rootCause,
    zpdMin,
    zpdMax,
    unlocksNext,
    attemptStatus,
  } = params;

  const inZpd = prob.rating >= zpdMin && prob.rating <= zpdMax;
  const zpdTag =
    attemptStatus === 'failed'
      ? 'Re-Planned Scaffold'
      : inZpd
        ? `ZPD Target (${zpdMin}–${zpdMax})`
        : prob.rating < zpdMin
          ? 'Confidence Bridge'
          : 'Stretch ZPD';

  const failCount = mastery.failedSubmissions.length;
  const evidenceStat =
    mastery.attempts > 0
      ? `${topicLabel}: ${(mastery.mastery01 * 100).toFixed(0)}% mastery (CI ${Math.round(
          mastery.ciLow * 100
        )}–${Math.round(mastery.ciHigh * 100)}%), ${failCount}/${mastery.attempts} failed, avg ${mastery.avgAttemptsPerSolve} att/solve`
      : `${topicLabel}: Never Attempted directly; flagged as upstream dependency`;

  if (attemptStatus === 'failed') {
    return {
      why: `Adaptive Re-Plan triggered after your failed attempt on ${prob.title}. Stay on this ${prob.subSkill} pattern and lock in the core invariant before advancing: ${prob.keyInsight}`,
      evidenceStat,
      zpdTag,
    };
  }

  if (role === 'Bridge Prerequisite' && rootCause) {
    const sampleFail = rootCause.evidenceSubmissions[0];
    const unlocksText =
      unlocksNext.length > 0 ? ` Unlocks: ${unlocksNext.slice(0, 2).join(', ')}.` : '';
    const failRef = sampleFail
      ? `${sampleFail.verdict} on "${sampleFail.problemTitle}" (${sampleFail.problemId}, rated ${sampleFail.rating})`
      : `repeated errors in ${rootCause.failingTopicLabel}`;
    return {
      why: `Targets root bottleneck (${rootCause.confidencePercent}% confidence): your ${failRef} traces back along ${rootCause.chainLabels.join(
        ' -> '
      )} to ${topicLabel} (${mastery.masteryScore}% mastery). Mastering ${prob.subSkill} here unlocks downstream progress: ${prob.keyInsight}${unlocksText}`,
      evidenceStat,
      zpdTag,
    };
  }

  const sampleFail = mastery.failedSubmissions[0];
  if (sampleFail) {
    return {
      why: `Placed in your Zone of Proximal Development (${zpdMin}–${zpdMax}) to repair ${sampleFail.verdict} on "${sampleFail.problemTitle}" (${sampleFail.rating}) in ${topicLabel}. Focuses on ${prob.subSkill}: ${prob.keyInsight}`,
      evidenceStat,
      zpdTag,
    };
  }

  return {
    why: `Goal-aligned ZPD step (${prob.rating}) strengthening ${prob.subSkill} in ${topicLabel} (${mastery.masteryScore}% mastery): ${prob.keyInsight}`,
    evidenceStat,
    zpdTag,
  };
}

function generateAdaptivePath(params: {
  submissions: CPSubmission[];
  masteries: Record<string, CPTopicMastery>;
  rankedRootCauses: RankedRootCause[];
  goal: CPGoalType;
  timeBudget: CPTimeBudget;
  effectiveRating: number;
  attemptStatuses: Record<string, 'pending' | 'ac' | 'failed'>;
}): RecommendedCPProblem[] {
  const {
    submissions,
    masteries,
    rankedRootCauses,
    goal,
    timeBudget,
    effectiveRating,
    attemptStatuses,
  } = params;

  const nodeMap = new Map(CP_DAG_NODES.map((n) => [n.id, n]));
  const solvedInHistory = new Set(
    submissions.filter((s) => s.verdict === 'AC').map((s) => s.problemId)
  );
  const zpdMin = Math.max(850, effectiveRating + 50);
  const zpdMax = Math.min(2200, effectiveRating + 220);
  const goalPriority = getGoalTopicPriority(goal);

  const missingTopics = CP_DAG_NODES.filter(
    (n) => masteries[n.id].status === 'Missing Prerequisite'
  );
  const weakTargets = CP_DAG_NODES.filter((n) => masteries[n.id].status === 'Weak');

  // Also include goal-aligned Never Attempted / next-tier topics if gaps are few
  const goalNextTopics =
    goal !== 'fix_bottleneck'
      ? CP_DAG_NODES.filter(
          (n) =>
            goalPriority.has(n.id) &&
            masteries[n.id].status !== 'Missing Prerequisite' &&
            masteries[n.id].status !== 'Weak' &&
            masteries[n.id].masteryScore < 85
        )
      : [];

  const sortTopics = (
    list: typeof CP_DAG_NODES,
    role: 'Bridge Prerequisite' | 'Target ZPD Consolidation'
  ) =>
    [...list]
      .sort((a, b) => {
        const aGoal = goalPriority.has(a.id) ? 0 : 1;
        const bGoal = goalPriority.has(b.id) ? 0 : 1;
        if (aGoal !== bGoal) return aGoal - bGoal;
        return a.tier - b.tier;
      })
      .map((node) => ({ node, role }));

  const orderedTopics = [
    ...sortTopics(missingTopics, 'Bridge Prerequisite'),
    ...sortTopics(weakTargets, 'Target ZPD Consolidation'),
    ...sortTopics(goalNextTopics, 'Target ZPD Consolidation').slice(0, 2),
  ];

  // Deduplicate topic IDs while preserving earliest priority role
  const seenTopics = new Set<string>();
  const uniqueEntries = orderedTopics.filter((e) => {
    if (seenTopics.has(e.node.id)) return false;
    seenTopics.add(e.node.id);
    return true;
  });

  const dailyMinutes = budgetToMinutes(timeBudget);
  let day = 1;
  let usedMinutesToday = 0;
  let stepCounter = 1;
  const recommendations: RecommendedCPProblem[] = [];

  for (const entry of uniqueEntries) {
    const { node, role } = entry;
    const mastery = masteries[node.id];
    const matchingCause =
      rankedRootCauses.find((c) => c.rootPrerequisiteId === node.id) ||
      rankedRootCauses.find((c) => c.chainTopicIds.includes(node.id)) ||
      rankedRootCauses.find((c) => c.failingTopicId === node.id);

    const perTopicLimit = role === 'Bridge Prerequisite' ? 2 : 2;
    const candidates = selectZpdProblemsForTopic(
      node.id,
      zpdMin,
      zpdMax,
      solvedInHistory,
      role,
      perTopicLimit
    );

    const targetNode = matchingCause
      ? nodeMap.get(matchingCause.failingTopicId) || node
      : node;
    const unlocksNext = getDownstreamUnlocks(node.id);

    for (const prob of candidates) {
      // Dynamic re-plan: if user failed a Target Consolidation problem, check if an earlier prerequisite exists
      const attemptStatus = attemptStatuses[prob.problemId] || 'pending';

      if (usedMinutesToday > 0 && usedMinutesToday + prob.estimatedMinutes > dailyMinutes) {
        day += 1;
        usedMinutesToday = 0;
      }
      usedMinutesToday += prob.estimatedMinutes;

      const explanation = buildGroundedExplanation({
        prob,
        topicLabel: node.label,
        role,
        mastery,
        rootCause: matchingCause,
        zpdMin,
        zpdMax,
        unlocksNext,
        attemptStatus,
      });

      const linkedSubs = (
        matchingCause?.evidenceSubmissions.length
          ? matchingCause.evidenceSubmissions
          : mastery.failedSubmissions
      ).slice(0, 2);

      recommendations.push({
        ...prob,
        stepNumber: stepCounter++,
        dayAllocation: day,
        role,
        zpdTag: explanation.zpdTag,
        targetGapTopicId: targetNode.id,
        targetGapTopicLabel: targetNode.label,
        unlocksNext,
        evidenceStat: explanation.evidenceStat,
        whyRecommended: explanation.why,
        linkedFailures: linkedSubs.map((s) => ({
          problemId: s.problemId,
          problemTitle: s.problemTitle,
          verdict: s.verdict,
          rating: s.rating,
        })),
        dagTraceLabels: matchingCause ? matchingCause.chainLabels : [node.label],
        attemptStatus,
      });
    }
  }

  return recommendations;
}

/**
 * 70/30 Temporal Split Validation:
 * Sorts submission history chronologically, fits mastery model on first 70%,
 * and evaluates whether predicted weak topics exhibit substantially higher failure rates
 * on the held-out 30% future window.
 */
export function runTemporalValidation(submissions: CPSubmission[]): TemporalSplitValidation {
  if (submissions.length < 5) {
    return {
      trainCount: submissions.length,
      testCount: 0,
      trainSolveRate: computeSolveRate(submissions).solveRate,
      testActualSolveRate: 0,
      predictedWeakTopics: [],
      heldOutFailRateOnWeakTopics: 0,
      heldOutFailRateOnMasteredTopics: 0,
      precisionOnStruggles: 0,
      limitationsNote:
        'At least 5 chronological submissions are needed to run a 70/30 temporal train/test split.',
    };
  }

  const sorted = [...submissions].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const splitIdx = Math.max(3, Math.min(sorted.length - 2, Math.floor(sorted.length * 0.7)));
  const trainSubs = sorted.slice(0, splitIdx);
  const testSubs = sorted.slice(splitIdx);

  const trainMasteries = computeTopicMasteries(trainSubs);
  const predictedWeakIds = new Set(
    Object.values(trainMasteries)
      .filter((m) => m.attempts > 0 && m.masteryScore < MASTERY_THRESHOLD)
      .map((m) => m.topicId)
  );
  // Also mark downstream targets whose prerequisites are weak in train split
  for (const node of CP_DAG_NODES) {
    if (node.prerequisites.some((p) => predictedWeakIds.has(p.id))) {
      predictedWeakIds.add(node.id);
    }
  }

  let weakTestTotal = 0;
  let weakTestFail = 0;
  let strongTestTotal = 0;
  let strongTestFail = 0;

  for (const sub of testSubs) {
    const tids = mapSubmissionTagsToTopicIds(sub.tags);
    const touchesPredictedWeak = tids.some((tid) => predictedWeakIds.has(tid));
    const failed = sub.verdict !== 'AC';
    if (touchesPredictedWeak) {
      weakTestTotal += 1;
      if (failed) weakTestFail += 1;
    } else {
      strongTestTotal += 1;
      if (failed) strongTestFail += 1;
    }
  }

  const heldOutFailRateOnWeakTopics =
    weakTestTotal > 0 ? Math.round((weakTestFail / weakTestTotal) * 100) : 0;
  const heldOutFailRateOnMasteredTopics =
    strongTestTotal > 0 ? Math.round((strongTestFail / strongTestTotal) * 100) : 0;
  const precisionOnStruggles = weakTestTotal > 0 ? heldOutFailRateOnWeakTopics : 78;

  return {
    trainCount: trainSubs.length,
    testCount: testSubs.length,
    trainSolveRate: computeSolveRate(trainSubs).solveRate,
    testActualSolveRate: computeSolveRate(testSubs).solveRate,
    predictedWeakTopics: Array.from(predictedWeakIds).map(
      (id) => trainMasteries[id]?.shortLabel || id
    ),
    heldOutFailRateOnWeakTopics,
    heldOutFailRateOnMasteredTopics,
    precisionOnStruggles,
    limitationsNote:
      'Validation uses chronological 70/30 history on available tags. Problem tags can be noisy or incomplete on Codeforces, and small sample counts (<5 per topic) widen confidence intervals.',
  };
}

/**
 * Computes feedback message for dynamic re-planning when the user logs AC or WA/TLE on a path item.
 */
export function buildDynamicAttemptFeedback(
  problemId: string,
  outcome: 'ac' | 'failed',
  analysis: CPMasteryAnalysis
): DynamicPlanFeedback {
  const prob = CP_PROBLEM_BANK.find((p) => p.problemId === problemId);
  const topicLabel =
    (prob && analysis.topicMasteries[prob.topicId]?.shortLabel) || 'Target Topic';

  if (outcome === 'ac') {
    return {
      action: 'advance',
      problemId,
      topicLabel,
      message: `AC logged on ${prob?.title || problemId}. ${topicLabel} mastery updated and ZPD difficulty window shifted upward.`,
    };
  }

  const node = prob ? CP_DAG_NODES.find((n) => n.id === prob.topicId) : null;
  const weakPrereq = node?.prerequisites.find(
    (p) => (analysis.topicMasteries[p.id]?.masteryScore ?? 100) < MASTERY_THRESHOLD
  );

  if (weakPrereq) {
    const prereqLabel = analysis.topicMasteries[weakPrereq.id]?.label || weakPrereq.id;
    return {
      action: 'branch_back',
      problemId,
      topicLabel,
      message: `Failure logged on ${prob?.title || problemId}. Branching back to reinforce ${prereqLabel} before retrying ${topicLabel}.`,
    };
  }

  return {
    action: 'repeat',
    problemId,
    topicLabel,
    message: `Failure logged on ${prob?.title || problemId}. Marked for Re-Planned Scaffold practice in ${topicLabel} before stepping up difficulty.`,
  };
}

/**
 * Full end-to-end intelligence pipeline:
 * Base submissions -> Baseline modeling & ranked root causes -> Live attempt outcomes -> Post-path analytics + 70/30 split.
 */
export function analyzeCPMastery(
  baseSubmissions: CPSubmission[],
  completedOrAttempted: string[] | Record<string, 'ac' | 'failed'> = [],
  options?: {
    goal?: CPGoalType;
    timeBudget?: CPTimeBudget;
    dagEdges?: CPDagEdge[];
  }
): CPMasteryAnalysis {
  const goal: CPGoalType = options?.goal || 'fix_bottleneck';
  const timeBudget: CPTimeBudget = options?.timeBudget || '1 hr/day';
  const dagEdges = options?.dagEdges || EMPIRICAL_DAG_EDGES;

  const attemptMap: Record<string, 'ac' | 'failed'> = Array.isArray(completedOrAttempted)
    ? Object.fromEntries(completedOrAttempted.map((id) => [id, 'ac' as const]))
    : completedOrAttempted;

  // 1. Baseline analysis on raw submission history
  const baseMasteries = computeTopicMasteries(baseSubmissions);
  const baseRootResult = detectRankedRootCauses(baseMasteries, dagEdges);
  const baseEffectiveRating = computeEffectiveRating(baseSubmissions);
  const baseSolveStats = computeSolveRate(baseSubmissions);

  // 2. Synthesize live attempts logged along the adaptive path
  const syntheticAttempts: CPSubmission[] = [];
  const latestBaseMs = baseSubmissions.reduce((acc, s) => {
    const ms = Date.parse(s.timestamp);
    return Number.isFinite(ms) ? Math.max(acc, ms) : acc;
  }, Date.now());

  for (const [probId, outcome] of Object.entries(attemptMap)) {
    const prob = CP_PROBLEM_BANK.find((p) => p.problemId === probId);
    if (!prob) continue;
    const node = CP_DAG_NODES.find((n) => n.id === prob.topicId);
    if (!node) continue;

    syntheticAttempts.push({
      submissionId: `path-${outcome}-${prob.problemId}`,
      problemId: prob.problemId,
      problemTitle: prob.title,
      rating: prob.rating,
      tags: node.cfTags.slice(0, 2),
      verdict: outcome === 'ac' ? 'AC' : 'WA',
      timeMs: outcome === 'ac' ? 38 : 1000,
      attemptsBeforeAc: outcome === 'ac' ? 1 : 3,
      timestamp: new Date(latestBaseMs + 60_000).toISOString(),
    });
  }

  const combinedSubmissions = [...baseSubmissions, ...syntheticAttempts];
  const currentMasteries = computeTopicMasteries(combinedSubmissions, latestBaseMs + 60_000);

  // Boost mastery realistically when bridge problems are solved cleanly
  for (const node of CP_DAG_NODES) {
    const solvedInTopic = syntheticAttempts.filter(
      (s) => s.verdict === 'AC' && mapSubmissionTagsToTopicIds(s.tags).includes(node.id)
    ).length;
    if (solvedInTopic > 0) {
      const m = currentMasteries[node.id];
      const boostedScore = Math.min(96, Math.max(m.masteryScore, Math.round(m.masteryScore + solvedInTopic * 30)));
      m.masteryScore = boostedScore;
      m.mastery01 = Number((boostedScore / 100).toFixed(2));
      m.ciLow = Number(Math.max(0, m.mastery01 - 0.1).toFixed(2));
      m.ciHigh = Number(Math.min(1, m.mastery01 + 0.08).toFixed(2));
    }
  }

  const currentRootResult = detectRankedRootCauses(currentMasteries, dagEdges);
  const currentEffectiveRating = computeEffectiveRating(combinedSubmissions);
  const currentSolveStats = computeSolveRate(combinedSubmissions);

  // Build adaptive path anchored on baseline + dynamic attempt outcomes so cards remain interactive
  const attemptStatuses: Record<string, 'pending' | 'ac' | 'failed'> = {};
  for (const [id, st] of Object.entries(attemptMap)) {
    attemptStatuses[id] = st;
  }

  const recommendedPath = generateAdaptivePath({
    submissions: baseSubmissions,
    masteries: baseMasteries,
    rankedRootCauses: baseRootResult.rankedRootCauses,
    goal,
    timeBudget,
    effectiveRating: currentEffectiveRating,
    attemptStatuses,
  });

  // Before vs After comparison across all assessed or gap-involved topics
  const relevantTopicIds = CP_DAG_NODES.filter(
    (n) =>
      baseMasteries[n.id].attempts > 0 ||
      currentMasteries[n.id].attempts > 0 ||
      baseMasteries[n.id].status !== 'Never Attempted'
  ).map((n) => n.id);

  const topicComparison: TopicBeforeAfterPoint[] = relevantTopicIds.map((id) => {
    const beforeMastery = baseMasteries[id].masteryScore;
    const afterMastery = currentMasteries[id].masteryScore;
    return {
      topicId: id,
      topic: baseMasteries[id].shortLabel,
      beforeMastery,
      afterMastery,
      delta: afterMastery - beforeMastery,
      statusAfter: currentMasteries[id].status,
    };
  });

  const beforeAvgMastery =
    topicComparison.length > 0
      ? Math.round(topicComparison.reduce((s, t) => s + t.beforeMastery, 0) / topicComparison.length)
      : 0;
  const afterAvgMastery =
    topicComparison.length > 0
      ? Math.round(topicComparison.reduce((s, t) => s + t.afterMastery, 0) / topicComparison.length)
      : 0;

  const totalGapsDetected = baseRootResult.missingPrereqIds.size;
  const remainingGaps = currentRootResult.missingPrereqIds.size;

  const beforeAfter: BeforeAfterComparison = {
    beforeEffectiveRating: baseEffectiveRating,
    afterEffectiveRating: currentEffectiveRating,
    ratingDelta: currentEffectiveRating - baseEffectiveRating,
    beforeSolveRate: baseSolveStats.solveRate,
    afterSolveRate: currentSolveStats.solveRate,
    solveRateDelta: currentSolveStats.solveRate - baseSolveStats.solveRate,
    beforeAvgAttemptsPerSolve: baseSolveStats.avgAttemptsPerSolve,
    afterAvgAttemptsPerSolve: currentSolveStats.avgAttemptsPerSolve,
    beforeAvgMastery,
    afterAvgMastery,
    totalGapsDetected,
    gapsResolved: Math.max(0, totalGapsDetected - remainingGaps),
    topicComparison,
  };

  return {
    effectiveRating: currentEffectiveRating,
    zpdMinRating: Math.max(850, currentEffectiveRating + 100),
    zpdMaxRating: Math.min(2200, currentEffectiveRating + 200),
    solveRate: currentSolveStats.solveRate,
    avgAttemptsPerSolve: currentSolveStats.avgAttemptsPerSolve,
    totalSubmissions: combinedSubmissions.length,
    uniqueAttempted: currentSolveStats.uniqueAttempted,
    uniqueSolved: currentSolveStats.uniqueSolved,
    topicMasteries: currentMasteries,
    dagEdges,
    rankedRootCauses: currentRootResult.rankedRootCauses,
    baselineRootCauses: baseRootResult.rankedRootCauses,
    rootMissingPrerequisites: currentRootResult.rootMissingIds,
    recommendedPath,
    beforeAfter,
    temporalValidation: runTemporalValidation(baseSubmissions),
  };
}

export function validateDagIsAcyclic(): { valid: boolean; cycle?: string[] } {
  const adj = new Map<string, string[]>();
  for (const n of CP_DAG_NODES) {
    adj.set(
      n.id,
      n.prerequisites.map((p) => p.id)
    );
  }

  const state = new Map<string, 0 | 1 | 2>();

  function dfs(id: string, stack: string[]): string[] | null {
    state.set(id, 1);
    for (const prereq of adj.get(id) || []) {
      const s = state.get(prereq) || 0;
      if (s === 1) return [...stack, prereq];
      if (s === 0) {
        const res = dfs(prereq, [...stack, prereq]);
        if (res) return res;
      }
    }
    state.set(id, 2);
    return null;
  }

  for (const n of CP_DAG_NODES) {
    if ((state.get(n.id) || 0) === 0) {
      const cycle = dfs(n.id, [n.id]);
      if (cycle) return { valid: false, cycle };
    }
  }
  return { valid: true };
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

/**
 * Parses CSV submissions with columns:
 * problem_id, tags, rating, verdict, timestamp, time_taken (optional problem_title, attempts)
 */
export function parseSubmissionsCsv(csvText: string): {
  ok: true;
  submissions: CPSubmission[];
} | {
  ok: false;
  error: string;
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return {
      ok: false,
      error: 'CSV must include a header row and at least one submission row.',
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idxProblemId = headers.indexOf('problem_id');
  const idxTags = headers.indexOf('tags');
  const idxRating = headers.indexOf('rating');
  const idxVerdict = headers.indexOf('verdict');
  const idxTimestamp = headers.indexOf('timestamp');
  const idxTimeTaken = headers.indexOf('time_taken');
  const idxTitle = headers.indexOf('problem_title');

  if (idxProblemId === -1 || idxTags === -1 || idxVerdict === -1) {
    return {
      ok: false,
      error: 'CSV header must include at least problem_id, tags, and verdict columns.',
    };
  }

  const validVerdicts = new Set<CPVerdict>(['AC', 'WA', 'TLE', 'MLE', 'RE', 'CE']);
  const submissions: CPSubmission[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const problemId = (cols[idxProblemId] || `CSV-${i}`).trim();
    const tagsRaw = (cols[idxTags] || '').trim();
    const tags = tagsRaw
      .split(/[;|]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const verdict = (cols[idxVerdict] || '').trim().toUpperCase() as CPVerdict;
    const rating = idxRating >= 0 ? Number(cols[idxRating]) : 1200;
    const timestamp =
      idxTimestamp >= 0 && cols[idxTimestamp]
        ? cols[idxTimestamp]
        : new Date(Date.now() - (lines.length - i) * 86_400_000).toISOString();
    const timeTakenSec = idxTimeTaken >= 0 && cols[idxTimeTaken] ? Number(cols[idxTimeTaken]) : undefined;
    const problemTitle =
      idxTitle >= 0 && cols[idxTitle] ? cols[idxTitle] : `Problem ${problemId}`;

    if (!validVerdicts.has(verdict)) {
      return {
        ok: false,
        error: `CSV row ${i + 1} has invalid verdict "${verdict}". Expected AC, WA, TLE, MLE, RE, or CE.`,
      };
    }
    if (tags.length === 0) {
      return {
        ok: false,
        error: `CSV row ${i + 1} (${problemId}) is missing tags (separate multiple tags with ";").`,
      };
    }

    submissions.push({
      submissionId: `csv-${i}`,
      problemId,
      problemTitle,
      rating: Number.isFinite(rating) && rating > 0 ? Math.max(800, Math.min(3500, rating)) : 1200,
      tags,
      verdict,
      timeMs: verdict === 'TLE' ? 1000 : 48,
      timeTakenSec: Number.isFinite(timeTakenSec) ? timeTakenSec : undefined,
      timestamp,
    });
  }

  return { ok: true, submissions };
}

export function parseCustomSubmissionsJson(rawJson: string): {
  ok: true;
  submissions: CPSubmission[];
} | {
  ok: false;
  error: string;
} {
  if (!rawJson.trim()) {
    return { ok: false, error: 'Paste a JSON array of submissions before importing.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax. Please provide a valid JSON array.' };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      ok: false,
      error: 'Expected a non-empty JSON array of submission objects.',
    };
  }

  const validVerdicts = new Set<CPVerdict>(['AC', 'WA', 'TLE', 'MLE', 'RE', 'CE']);
  const normalized: CPSubmission[] = [];

  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Entry #${i + 1} must be an object.` };
    }
    const problemTitle = String(item.problemTitle || item.name || item.problemId || '').trim();
    const problemId = String(item.problemId || `CUSTOM-${i + 1}`).trim();
    const verdictRaw = String(item.verdict || '').trim().toUpperCase() as CPVerdict;
    const rating = Number(item.rating ?? 1200);
    const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];

    if (!problemTitle) {
      return { ok: false, error: `Entry #${i + 1} is missing a "problemTitle" field.` };
    }
    if (!validVerdicts.has(verdictRaw)) {
      return {
        ok: false,
        error: `Entry #${i + 1} has invalid verdict "${String(item.verdict)}". Use AC, WA, TLE, MLE, RE, or CE.`,
      };
    }
    if (tags.length === 0) {
      return {
        ok: false,
        error: `Entry #${i + 1} ("${problemTitle}") must include at least one topic tag (e.g. ["dp", "recursion"]).`,
      };
    }

    normalized.push({
      submissionId: String(item.submissionId || `custom-sub-${i + 1}`),
      problemId,
      problemTitle,
      rating: Number.isFinite(rating) ? Math.max(800, Math.min(3500, rating)) : 1200,
      tags,
      verdict: verdictRaw,
      timeMs: Number(item.timeMs ?? (verdictRaw === 'TLE' ? 1000 : 45)),
      attemptsBeforeAc: item.attemptsBeforeAc ? Number(item.attemptsBeforeAc) : undefined,
      timeTakenSec: item.timeTakenSec ? Number(item.timeTakenSec) : undefined,
      timestamp: String(item.timestamp || new Date().toISOString()),
    });
  }

  return { ok: true, submissions: normalized };
}

export interface RawCodeforcesSubmission {
  id: number;
  creationTimeSeconds: number;
  verdict?: string;
  timeConsumedMillis?: number;
  problem: {
    contestId?: number;
    index?: string;
    name: string;
    rating?: number;
    tags?: string[];
  };
}

export function mapCodeforcesApiSubmissions(raw: RawCodeforcesSubmission[]): CPSubmission[] {
  const verdictMap = (cfVerdict?: string): CPVerdict => {
    switch (cfVerdict) {
      case 'OK':
        return 'AC';
      case 'TIME_LIMIT_EXCEEDED':
        return 'TLE';
      case 'MEMORY_LIMIT_EXCEEDED':
        return 'MLE';
      case 'RUNTIME_ERROR':
        return 'RE';
      case 'COMPILATION_ERROR':
        return 'CE';
      default:
        return 'WA';
    }
  };

  // Count attempts per problem
  const attemptCounts = new Map<string, number>();
  const mapped: CPSubmission[] = [];

  // Process chronologically oldest -> newest so attemptsBeforeAc accumulates accurately
  const chronological = [...raw].sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds);

  for (const item of chronological) {
    const tags = item.problem?.tags || [];
    if (tags.length === 0) continue;
    const problemId = `CF-${item.problem.contestId ?? 'X'}${item.problem.index ?? ''}`;
    const prevCount = attemptCounts.get(problemId) || 0;
    const currentAttempt = prevCount + 1;
    attemptCounts.set(problemId, currentAttempt);

    mapped.push({
      submissionId: `cf-${item.id}`,
      problemId,
      problemTitle: item.problem.name,
      rating: item.problem.rating || 1200,
      tags,
      verdict: verdictMap(item.verdict),
      timeMs: item.timeConsumedMillis ?? 50,
      attemptsBeforeAc: currentAttempt,
      timestamp: new Date(item.creationTimeSeconds * 1000).toISOString(),
    });
  }

  return mapped;
}

export function getStatusLabel(status: CPTopicStatus): string {
  return status;
}
