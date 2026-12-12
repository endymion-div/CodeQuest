export type CPVerdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE';

export type CPTopicStatus =
  | 'Mastered'
  | 'Weak'
  | 'Missing Prerequisite'
  | 'Never Attempted';

export type CPGoalType =
  | 'fix_bottleneck'
  | 'reach_1600'
  | 'master_dp'
  | 'master_graphs';

export type CPTimeBudget = '30 min/day' | '1 hr/day' | '2 hrs/day';

export interface CPSubmission {
  submissionId: string;
  problemId: string;
  problemTitle: string;
  rating: number;
  tags: string[];
  verdict: CPVerdict;
  timeMs: number;
  timeTakenSec?: number;
  attemptsBeforeAc?: number;
  timeGapMinutes?: number;
  timestamp: string;
}

export interface CPDagEdge {
  from: string;
  to: string;
  weight: number; // Expert prior dependency strength (0-1)
  empiricalLift?: number; // Data-refined lift from 220-user cohort
  refinedWeight?: number; // Blended dependency strength
}

export interface CPDagNode {
  id: string;
  label: string;
  shortLabel: string;
  tier: 1 | 2 | 3 | 4;
  prerequisites: { id: string; weight: number }[];
  cfTags: string[];
  x: number;
  y: number;
  description: string;
}

export interface CPTopicMastery {
  topicId: string;
  label: string;
  shortLabel: string;
  tier: 1 | 2 | 3 | 4;
  mastery01: number; // 0.00 - 1.00
  masteryScore: number; // 0 - 100
  ciLow: number; // 0.00 - 1.00 (95% confidence lower bound)
  ciHigh: number; // 0.00 - 1.00 (95% confidence upper bound)
  effectiveSamples: number;
  rawWeightedAccuracy: number;
  attempts: number;
  acCount: number;
  waCount: number;
  tleCount: number;
  mleCount: number;
  otherFailCount: number;
  avgAttemptsPerSolve: number;
  avgRatingAttempted: number;
  highestAcRating: number;
  neverAttempted: boolean;
  attemptedAndFailed: boolean;
  status: CPTopicStatus;
  blockedBy: string[];
  blockingTargets: string[];
  failedSubmissions: CPSubmission[];
}

export interface RankedRootCause {
  id: string;
  failingTopicId: string;
  failingTopicLabel: string;
  rootPrerequisiteId: string;
  rootPrerequisiteLabel: string;
  chainTopicIds: string[];
  chainLabels: string[];
  ancestorMasteryGap: number;
  dependencyStrength: number;
  failureCorrelation: number;
  causeScore: number;
  confidencePercent: number;
  headlineStatement: string; // "Struggling with X is most likely caused by weak Y"
  evidenceSummary: string;
  evidenceSubmissions: CPSubmission[];
}

export interface CPProblemTemplate {
  problemId: string;
  title: string;
  platform: 'Codeforces' | 'CSES' | 'AtCoder';
  rating: number;
  topicId: string;
  subSkill: string;
  keyInsight: string;
  estimatedMinutes: number;
}

export interface RecommendedCPProblem extends CPProblemTemplate {
  stepNumber: number;
  dayAllocation: number;
  role: 'Bridge Prerequisite' | 'Target ZPD Consolidation';
  zpdTag: string;
  targetGapTopicId: string;
  targetGapTopicLabel: string;
  unlocksNext: string[];
  evidenceStat: string;
  whyRecommended: string;
  linkedFailures: { problemId: string; problemTitle: string; verdict: CPVerdict; rating: number }[];
  dagTraceLabels: string[];
  attemptStatus: 'pending' | 'ac' | 'failed';
}

export interface CPProfilePreset {
  id: string;
  label: string;
  handle: string;
  headline: string;
  summary: string;
  submissions: CPSubmission[];
}

export interface TopicBeforeAfterPoint {
  topicId: string;
  topic: string;
  beforeMastery: number;
  afterMastery: number;
  delta: number;
  statusAfter: CPTopicStatus;
}

export interface BeforeAfterComparison {
  beforeEffectiveRating: number;
  afterEffectiveRating: number;
  ratingDelta: number;
  beforeSolveRate: number;
  afterSolveRate: number;
  solveRateDelta: number;
  beforeAvgAttemptsPerSolve: number;
  afterAvgAttemptsPerSolve: number;
  beforeAvgMastery: number;
  afterAvgMastery: number;
  totalGapsDetected: number;
  gapsResolved: number;
  topicComparison: TopicBeforeAfterPoint[];
}

export interface TemporalSplitValidation {
  trainCount: number;
  testCount: number;
  trainSolveRate: number;
  testActualSolveRate: number;
  predictedWeakTopics: string[];
  heldOutFailRateOnWeakTopics: number;
  heldOutFailRateOnMasteredTopics: number;
  precisionOnStruggles: number;
  limitationsNote: string;
}

export interface DynamicPlanFeedback {
  action: 'advance' | 'repeat' | 'branch_back';
  message: string;
  problemId: string;
  topicLabel: string;
}

export interface CPMasteryAnalysis {
  effectiveRating: number;
  zpdMinRating: number;
  zpdMaxRating: number;
  solveRate: number;
  avgAttemptsPerSolve: number;
  totalSubmissions: number;
  uniqueAttempted: number;
  uniqueSolved: number;
  topicMasteries: Record<string, CPTopicMastery>;
  dagEdges: CPDagEdge[];
  rankedRootCauses: RankedRootCause[];
  baselineRootCauses: RankedRootCause[];
  rootMissingPrerequisites: string[];
  recommendedPath: RecommendedCPProblem[];
  beforeAfter: BeforeAfterComparison;
  temporalValidation: TemporalSplitValidation;
}

export interface SyntheticCohortUser {
  userId: string;
  handle: string;
  archetype:
    | 'DP-Blocked'
    | 'Graph-Blocked'
    | 'Binary-Search-Bottleneck'
    | 'Math-Gap'
    | 'Balanced-Climber';
  trueRating: number;
  submissions: CPSubmission[];
}

export interface CohortAnalyticsSummary {
  totalUsers: number;
  totalSubmissions: number;
  archetypeCounts: Record<string, number>;
  avgRatingGainAfterPath: number;
  avgSolveRateLift: number;
  topEmpiricalEdges: { fromLabel: string; toLabel: string; prior: number; lift: number; refined: number }[];
}
