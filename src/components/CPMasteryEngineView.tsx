import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  CircleDashed,
  Clock,
  Code2,
  Compass,
  Database,
  FileSpreadsheet,
  GitBranch,
  Globe,
  Info,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Upload,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CP_DAG_NODES, CP_PROFILE_PRESETS } from '../data/cpProfilesAndProblems.ts';
import { summarizeSyntheticCohort } from '../data/cpSyntheticCohort.ts';
import type {
  CPGoalType,
  CPSubmission,
  CPTimeBudget,
  CPTopicStatus,
  DynamicPlanFeedback,
} from '../types/cpEngine.ts';
import {
  analyzeCPMastery,
  buildDynamicAttemptFeedback,
  parseCustomSubmissionsJson,
  parseSubmissionsCsv,
} from '../utils/cpMasteryEngine.ts';
import { CPBlueprintTab } from './CPBlueprintTab.tsx';

const SAMPLE_CUSTOM_JSON = JSON.stringify(
  [
    {
      problemId: 'CF-1700A',
      problemTitle: 'Optimal Path Grid',
      rating: 900,
      tags: ['arrays', 'math'],
      verdict: 'AC',
    },
    {
      problemId: 'CF-1611C',
      problemTitle: 'Polycarp Recovers Permutation',
      rating: 1100,
      tags: ['recursion'],
      verdict: 'WA',
    },
    {
      problemId: 'CSES-1633',
      problemTitle: 'Dice Combinations',
      rating: 1200,
      tags: ['memoization', 'dp'],
      verdict: 'TLE',
    },
    {
      problemId: 'CF-455A',
      problemTitle: 'Boredom',
      rating: 1500,
      tags: ['dp'],
      verdict: 'WA',
    },
  ],
  null,
  2
);

const SAMPLE_CUSTOM_CSV = [
  'problem_id,problem_title,tags,rating,verdict,timestamp,time_taken',
  'CF-1807D,Odd Queries,arrays;prefix sums,900,AC,2026-11-10T10:00:00Z,410',
  'CF-1613C,Poisoned Dagger,binary search;sortings,1200,AC,2026-11-18T14:20:00Z,590',
  'CSES-1623,Apple Division,recursion;backtracking,1200,WA,2026-11-26T16:10:00Z,1100',
  'CSES-1633,Dice Combinations,memoization;dp,1200,TLE,2026-12-03T18:45:00Z,1420',
  'CSES-1158,Book Shop,knapsack;2d dp,1600,MLE,2026-12-09T20:00:00Z,1800',
].join('\n');

const GOAL_OPTIONS: { id: CPGoalType; label: string }[] = [
  { id: 'fix_bottleneck', label: 'Fix Top Bottleneck' },
  { id: 'reach_1600', label: 'Reach 1600 Rating' },
  { id: 'master_dp', label: 'Master Dynamic Programming' },
  { id: 'master_graphs', label: 'Master Graph Algorithms' },
];

const BUDGET_OPTIONS: CPTimeBudget[] = ['30 min/day', '1 hr/day', '2 hrs/day'];

function statusStyle(status: CPTopicStatus) {
  switch (status) {
    case 'Mastered':
      return {
        nodeClass:
          'border-emerald-500/50 bg-emerald-950/55 text-emerald-100 hover:border-emerald-400',
        textClass: 'text-emerald-300',
        barClass: 'bg-emerald-400',
        Icon: CheckCircle2,
      };
    case 'Weak':
      return {
        nodeClass:
          'border-amber-500/55 bg-amber-950/55 text-amber-100 hover:border-amber-400',
        textClass: 'text-amber-300',
        barClass: 'bg-amber-400',
        Icon: AlertTriangle,
      };
    case 'Missing Prerequisite':
      return {
        nodeClass: 'border-rose-500/65 bg-rose-950/65 text-rose-100 hover:border-rose-400',
        textClass: 'text-rose-300',
        barClass: 'bg-rose-400',
        Icon: XCircle,
      };
    default:
      return {
        nodeClass:
          'border-slate-700/80 bg-slate-900/75 text-slate-300 hover:border-slate-500',
        textClass: 'text-slate-400',
        barClass: 'bg-slate-600',
        Icon: CircleDashed,
      };
  }
}

interface CPMasteryEngineViewProps {
  authToken?: string | null;
}

export function CPMasteryEngineView({ authToken }: CPMasteryEngineViewProps) {
  const [activeTab, setActiveTab] = useState<'workspace' | 'blueprint'>('workspace');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(CP_PROFILE_PRESETS[0].id);
  const [dataSourceMode, setDataSourceMode] = useState<'preset' | 'custom' | 'codeforces'>(
    'preset'
  );

  // Ingestion state (CSV, JSON, Live Codeforces)
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [csvText, setCsvText] = useState(SAMPLE_CUSTOM_CSV);
  const [customJsonText, setCustomJsonText] = useState(SAMPLE_CUSTOM_JSON);
  const [importError, setImportError] = useState<string | null>(null);
  const [customSubmissions, setCustomSubmissions] = useState<CPSubmission[] | null>(null);
  const [customSourceLabel, setCustomSourceLabel] = useState<string>('Custom Upload');

  const [cfHandleInput, setCfHandleInput] = useState('');
  const [cfLoading, setCfLoading] = useState(false);
  const [cfError, setCfError] = useState<string | null>(null);
  const [cfLoadedProfile, setCfLoadedProfile] = useState<{
    handle: string;
    rating?: number;
    rank?: string;
    submissions: CPSubmission[];
  } | null>(null);

  // Panels & Controls
  const [showCohortDrawer, setShowCohortDrawer] = useState(false);
  const [showMethodology, setShowMethodology] = useState(false);
  const [showSubmissionsFeed, setShowSubmissionsFeed] = useState(false);

  const [goal, setGoal] = useState<CPGoalType>('fix_bottleneck');
  const [timeBudget, setTimeBudget] = useState<CPTimeBudget>('1 hr/day');

  const [attemptMapByProfile, setAttemptMapByProfile] = useState<
    Record<string, Record<string, 'ac' | 'failed'>>
  >({});
  const [dynamicFeedback, setDynamicFeedback] = useState<DynamicPlanFeedback | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState<string>('recursion');

  // Optional grounded Gemini narrative cache per problemId
  const [geminiExplains, setGeminiExplains] = useState<Record<string, string>>({});
  const [geminiLoadingId, setGeminiLoadingId] = useState<string | null>(null);
  const [geminiError, setGeminiError] = useState<string | null>(null);

  const cohortSummary = useMemo(() => summarizeSyntheticCohort(), []);

  const activePreset =
    CP_PROFILE_PRESETS.find((p) => p.id === selectedPresetId) || CP_PROFILE_PRESETS[0];

  const activeProfileKey =
    dataSourceMode === 'codeforces' && cfLoadedProfile
      ? `cf:${cfLoadedProfile.handle}`
      : dataSourceMode === 'custom'
        ? 'custom'
        : activePreset.id;

  const activeHandleLabel =
    dataSourceMode === 'codeforces' && cfLoadedProfile
      ? cfLoadedProfile.handle
      : dataSourceMode === 'custom'
        ? customSourceLabel
        : activePreset.handle;

  const activeSubmissions =
    dataSourceMode === 'codeforces' && cfLoadedProfile
      ? cfLoadedProfile.submissions
      : dataSourceMode === 'custom' && customSubmissions
        ? customSubmissions
        : activePreset.submissions;

  const activeAttemptMap = attemptMapByProfile[activeProfileKey] || {};

  const analysis = useMemo(
    () =>
      analyzeCPMastery(activeSubmissions, activeAttemptMap, {
        goal,
        timeBudget,
      }),
    [activeSubmissions, activeAttemptMap, goal, timeBudget]
  );

  // Auto-select top root cause if current topic isn't valid
  useEffect(() => {
    if (!analysis.topicMasteries[selectedTopicId]) {
      const fallback =
        analysis.rankedRootCauses[0]?.rootPrerequisiteId ||
        analysis.baselineRootCauses[0]?.rootPrerequisiteId ||
        'dp_1d';
      setSelectedTopicId(fallback);
    }
  }, [analysis, selectedTopicId]);

  const topRootCause = analysis.rankedRootCauses[0] || null;
  const resolvedBaselineCause =
    !topRootCause && analysis.baselineRootCauses.length > 0
      ? analysis.baselineRootCauses[0]
      : null;

  const inspectedTopicId = analysis.topicMasteries[selectedTopicId]
    ? selectedTopicId
    : topRootCause?.rootPrerequisiteId || resolvedBaselineCause?.rootPrerequisiteId || 'dp_1d';
  const inspectedMastery = analysis.topicMasteries[inspectedTopicId];
  const inspectedNode =
    CP_DAG_NODES.find((n) => n.id === inspectedTopicId) || CP_DAG_NODES[0];

  const highlightedEdgeSet = useMemo(() => {
    const set = new Set<string>();
    for (const cause of analysis.rankedRootCauses) {
      for (let i = 0; i < cause.chainTopicIds.length - 1; i++) {
        set.add(`${cause.chainTopicIds[i]}->${cause.chainTopicIds[i + 1]}`);
      }
    }
    return set;
  }, [analysis.rankedRootCauses]);

  const edgeWeightLookup = useMemo(() => {
    const map = new Map<string, { refined: number; lift: number }>();
    for (const edge of analysis.dagEdges) {
      map.set(`${edge.from}->${edge.to}`, {
        refined: edge.refinedWeight ?? edge.weight,
        lift: edge.empiricalLift ?? 1,
      });
    }
    return map;
  }, [analysis.dagEdges]);

  const radarData = useMemo(() => {
    const keyIds = [
      'arrays',
      'sorting',
      'recursion',
      'number_theory',
      'binary_search',
      'memoization',
      'graph_traversal',
      'dp_1d',
      'shortest_paths',
      'dsu_mst',
    ];
    return keyIds.map((id) => {
      const m = analysis.topicMasteries[id];
      return {
        topic: m.shortLabel,
        mastery: m.masteryScore,
        fullMark: 100,
      };
    });
  }, [analysis.topicMasteries]);

  function handleSelectPreset(presetId: string) {
    setDataSourceMode('preset');
    setSelectedPresetId(presetId);
    setShowImportPanel(false);
    setImportError(null);
    setCfError(null);
    setDynamicFeedback(null);
    const preset = CP_PROFILE_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      const next = analyzeCPMastery(preset.submissions, attemptMapByProfile[presetId] || {}, {
        goal,
        timeBudget,
      });
      if (next.rankedRootCauses[0]) {
        setSelectedTopicId(next.rankedRootCauses[0].rootPrerequisiteId);
      }
    }
  }

  async function handleFetchCodeforces(e: FormEvent) {
    e.preventDefault();
    const trimmed = cfHandleInput.trim();
    if (!trimmed) {
      setCfError('Enter a Codeforces handle (e.g. tourist or Petr) to fetch.');
      return;
    }
    setCfLoading(true);
    setCfError(null);
    try {
      const res = await fetch(`/api/cp/codeforces/${encodeURIComponent(trimmed)}`);
      const data = await res.json();
      if (!res.ok) {
        setCfError(data.error || 'Could not load Codeforces handle.');
        return;
      }
      setCfLoadedProfile({
        handle: data.user?.handle || trimmed,
        rating: data.user?.rating,
        rank: data.user?.rank,
        submissions: data.submissions || [],
      });
      setDataSourceMode('codeforces');
      setDynamicFeedback(null);
      const next = analyzeCPMastery(data.submissions || [], {}, { goal, timeBudget });
      if (next.rankedRootCauses[0]) {
        setSelectedTopicId(next.rankedRootCauses[0].rootPrerequisiteId);
      }
    } catch {
      setCfError(
        'Network error reaching Codeforces proxy. Use CSV/JSON upload or preset profiles.'
      );
    } finally {
      setCfLoading(false);
    }
  }

  function handleApplyImport() {
    const parsed =
      importFormat === 'csv'
        ? parseSubmissionsCsv(csvText)
        : parseCustomSubmissionsJson(customJsonText);
    if (!parsed.ok) {
      setImportError(parsed.error);
      return;
    }
    setImportError(null);
    setCustomSubmissions(parsed.submissions);
    setCustomSourceLabel(importFormat === 'csv' ? 'Imported CSV' : 'Imported JSON');
    setDataSourceMode('custom');
    setShowImportPanel(false);
    setDynamicFeedback(null);
    const next = analyzeCPMastery(parsed.submissions, {}, { goal, timeBudget });
    if (next.rankedRootCauses[0]) {
      setSelectedTopicId(next.rankedRootCauses[0].rootPrerequisiteId);
    }
  }

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (file.name.toLowerCase().endsWith('.json')) {
        setImportFormat('json');
        setCustomJsonText(content);
      } else {
        setImportFormat('csv');
        setCsvText(content);
      }
      setImportError(null);
    };
    reader.readAsText(file);
  }

  function handleLogAttempt(problemId: string, outcome: 'ac' | 'failed') {
    const fb = buildDynamicAttemptFeedback(problemId, outcome, analysis);
    setDynamicFeedback(fb);
    setAttemptMapByProfile((prev) => {
      const current = prev[activeProfileKey] || {};
      const nextMap = { ...current };
      if (nextMap[problemId] === outcome) {
        delete nextMap[problemId];
      } else {
        nextMap[problemId] = outcome;
      }
      return { ...prev, [activeProfileKey]: nextMap };
    });
  }

  function handleSimulateFullPath() {
    const allAc = Object.fromEntries(
      analysis.recommendedPath.map((p) => [p.problemId, 'ac' as const])
    );
    setAttemptMapByProfile((prev) => ({ ...prev, [activeProfileKey]: allAc }));
    setDynamicFeedback({
      action: 'advance',
      problemId: 'ALL',
      topicLabel: 'Full Path',
      message:
        'Simulated clean AC completion across every step in the adaptive roadmap. All prerequisite blockers cleared and metrics updated.',
    });
  }

  function handleResetPath() {
    setAttemptMapByProfile((prev) => ({ ...prev, [activeProfileKey]: {} }));
    setDynamicFeedback(null);
  }

  async function handleGeminiExplain(rec: (typeof analysis.recommendedPath)[number]) {
    if (!authToken) {
      setGeminiError('Sign in to generate live Gemini explanations.');
      return;
    }
    setGeminiLoadingId(rec.problemId);
    setGeminiError(null);
    try {
      const res = await fetch('/api/cp/explain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          handle: activeHandleLabel,
          effectiveRating: analysis.effectiveRating,
          zpdWindow: `${analysis.zpdMinRating}-${analysis.zpdMaxRating}`,
          problemTitle: rec.title,
          topicLabel: CP_DAG_NODES.find((n) => n.id === rec.topicId)?.label || rec.topicId,
          evidenceStat: rec.evidenceStat,
          rootCauses: analysis.rankedRootCauses
            .slice(0, 2)
            .map((c) => `${c.headlineStatement} (${c.confidencePercent}%)`),
          keyInsight: rec.keyInsight,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGeminiError(data.error || 'Gemini explanation unavailable.');
        return;
      }
      if (data.explanation) {
        setGeminiExplains((prev) => ({ ...prev, [rec.problemId]: data.explanation }));
      }
    } catch {
      setGeminiError('Unable to reach Gemini explanation service.');
    } finally {
      setGeminiLoadingId(null);
    }
  }

  const solvedPathCount = analysis.recommendedPath.filter((p) => p.attemptStatus === 'ac').length;

  return (
    <div className="space-y-6">
      {/* Top Engine Header + View Tabs */}
      <section className="rounded-xl border border-slate-800 bg-[#0D1424] p-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
          <div>
            <p className="text-xs font-medium text-cyan-300">
              Find why a coder struggles, and build the path to fix it
            </p>
            <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">
              Adaptive CP Mastery &amp; Learning-Path Intelligence Engine
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">
              {dataSourceMode === 'codeforces' && cfLoadedProfile
                ? `Live Codeforces telemetry for ${cfLoadedProfile.handle} (${
                    cfLoadedProfile.rank || 'Rated Coder'
                  }${cfLoadedProfile.rating ? ` · ${cfLoadedProfile.rating}` : ''}).`
                : dataSourceMode === 'custom'
                  ? `Analyzing ${activeSubmissions.length} imported submissions via time-aware Bayesian mastery and weighted prerequisite traversal.`
                  : activePreset.summary}
            </p>
          </div>

          {/* Primary Tab Switcher: Diagnostic Workspace vs Architecture & Pitch */}
          <div
            role="tablist"
            aria-label="CP Intelligence Engine Views"
            className="flex w-full flex-wrap gap-1 rounded-xl border border-slate-700 bg-[#070B14] p-1 sm:inline-flex sm:w-auto sm:flex-nowrap shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'workspace'}
              onClick={() => setActiveTab('workspace')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:flex-initial whitespace-nowrap ${
                activeTab === 'workspace'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Compass className="h-3.5 w-3.5 shrink-0" />
              Diagnostic Workspace
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'blueprint'}
              onClick={() => setActiveTab('blueprint')}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors sm:flex-initial whitespace-nowrap ${
                activeTab === 'blueprint'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5 shrink-0" />
              Architecture &amp; Pitch
            </button>
          </div>
        </div>

        {activeTab === 'workspace' && (
          <>
            {/* Data Sources Row: Presets + Live Codeforces Handle + CSV/JSON Upload */}
            <div className="mt-5 grid gap-4 border-t border-slate-800/80 pt-5 lg:grid-cols-12">
              <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs font-medium text-slate-400">Coder Profile:</span>
                {CP_PROFILE_PRESETS.map((preset) => {
                  const isActive = dataSourceMode === 'preset' && selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-cyan-500 text-slate-950'
                          : 'border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/40 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {customSubmissions && (
                  <button
                    type="button"
                    onClick={() => setDataSourceMode('custom')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      dataSourceMode === 'custom'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'border border-slate-700 bg-slate-900 text-slate-200'
                    }`}
                  >
                    {customSourceLabel} ({customSubmissions.length})
                  </button>
                )}
                {cfLoadedProfile && (
                  <button
                    type="button"
                    onClick={() => setDataSourceMode('codeforces')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      dataSourceMode === 'codeforces'
                        ? 'bg-cyan-500 text-slate-950'
                        : 'border border-slate-700 bg-slate-900 text-slate-200'
                    }`}
                  >
                    CF: {cfLoadedProfile.handle} ({cfLoadedProfile.submissions.length})
                  </button>
                )}
              </div>

              {/* Codeforces Live Handle Fetch */}
              <form
                onSubmit={(e) => void handleFetchCodeforces(e)}
                className="lg:col-span-5 flex items-center gap-2"
              >
                <label htmlFor="cf-handle-input" className="sr-only">
                  Codeforces Handle
                </label>
                <div className="relative flex-1">
                  <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="cf-handle-input"
                    type="text"
                    value={cfHandleInput}
                    onChange={(e) => setCfHandleInput(e.target.value)}
                    placeholder="Fetch Codeforces handle (e.g. tourist)"
                    className="w-full rounded-lg border border-slate-700 bg-[#070B14] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={cfLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {cfLoading ? 'Fetching...' : 'Fetch CF'}
                </button>
              </form>
            </div>

            {cfError && (
              <p role="alert" className="mt-3 text-xs font-medium text-rose-300">
                {cfError}
              </p>
            )}

            {/* Goal, Time Budget & Action Toolbar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <label htmlFor="cp-goal-select" className="text-xs text-slate-400">
                    Goal:
                  </label>
                  <select
                    id="cp-goal-select"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value as CPGoalType)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:border-cyan-500 focus:outline-none"
                  >
                    {GOAL_OPTIONS.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <label htmlFor="cp-budget-select" className="text-xs text-slate-400">
                    Budget:
                  </label>
                  <select
                    id="cp-budget-select"
                    value={timeBudget}
                    onChange={(e) => setTimeBudget(e.target.value as CPTimeBudget)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:border-cyan-500 focus:outline-none"
                  >
                    {BUDGET_OPTIONS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportPanel((p) => !p)}
                  aria-expanded={showImportPanel}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-cyan-400" />
                  CSV / JSON Import
                </button>
                <button
                  type="button"
                  onClick={() => setShowCohortDrawer((p) => !p)}
                  aria-expanded={showCohortDrawer}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 whitespace-nowrap"
                >
                  <Database className="h-3.5 w-3.5 text-cyan-400" />
                  220-User Cohort
                </button>
                <button
                  type="button"
                  onClick={() => setShowSubmissionsFeed((p) => !p)}
                  aria-expanded={showSubmissionsFeed}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 whitespace-nowrap"
                >
                  <Code2 className="h-3.5 w-3.5 text-cyan-400" />
                  Log ({activeSubmissions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowMethodology((p) => !p)}
                  aria-expanded={showMethodology}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 whitespace-nowrap"
                >
                  <Info className="h-3.5 w-3.5 text-cyan-400" />
                  Model Math
                </button>
                <button
                  type="button"
                  onClick={handleSimulateFullPath}
                  disabled={analysis.recommendedPath.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  Simulate Full Path
                </button>
                <button
                  type="button"
                  onClick={handleResetPath}
                  disabled={Object.keys(activeAttemptMap).length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
            </div>

            {/* Collapsible Model Math */}
            {showMethodology && (
              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-300 space-y-2">
                <p className="font-semibold text-cyan-300">
                  Time-Aware Bayesian Mastery &amp; Ranked Prerequisite Detection
                </p>
                <p className="font-mono text-[11px] text-slate-200">
                  evidence = (1 + max(0, rating-800)/1000) * exp(-ln(2)*daysAgo/30) · verdict =
                  &#123;AC:1.0, TLE:0.28, MLE:0.25, WA:0.10, RE/CE:0.05&#125; · RootCauseScore =
                  AncestorGap * RefinedEdgeWeight * FailureCorrelation
                </p>
                <p className="text-slate-400 leading-relaxed">
                  Beta(1.05, 1.25) shrinkage produces calibrated 0.00–1.00 mastery with 95% confidence
                  intervals and separates Never Attempted from Attempted &amp; Failed.
                </p>
              </div>
            )}

            {/* Collapsible 220-User Synthetic Cohort & Empirical DAG Lift Drawer */}
            {showCohortDrawer && (
              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      220-User Synthetic Benchmark Cohort &amp; Empirical DAG Edge Refinement
                    </h2>
                    <p className="text-xs text-slate-400">
                      {cohortSummary.totalUsers} deterministic coders ·{' '}
                      {cohortSummary.totalSubmissions} submissions · Avg path lift: +
                      {cohortSummary.avgRatingGainAfterPath} rating, +{cohortSummary.avgSolveRateLift}%
                      solve rate
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                    <p className="text-xs font-semibold text-slate-200 mb-2">
                      Cohort Skill Archetypes
                    </p>
                    <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                      {Object.entries(cohortSummary.archetypeCounts).map(([arch, count]) => (
                        <div key={arch} className="flex items-center justify-between text-slate-300">
                          <span className="truncate font-sans">{arch}</span>
                          <span className="text-cyan-300">{count}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                    <p className="text-xs font-semibold text-slate-200 mb-2">
                      Top Empirical Edge Lifts (Prior -&gt; Observed Lift -&gt; Refined)
                    </p>
                    <div className="space-y-1.5 text-xs font-mono tabular-nums">
                      {cohortSummary.topEmpiricalEdges.map((edge) => (
                        <div
                          key={`${edge.fromLabel}-${edge.toLabel}`}
                          className="flex items-center justify-between gap-2 text-slate-300"
                        >
                          <span className="truncate font-sans">
                            {edge.fromLabel} -&gt; {edge.toLabel}
                          </span>
                          <span className="text-emerald-300 shrink-0">
                            {edge.prior} | {edge.lift}x -&gt; {edge.refined}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Collapsible CSV / JSON Ingestion Panel */}
            {showImportPanel && (
              <div className="mt-4 rounded-xl border border-slate-700 bg-slate-950/85 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setImportFormat('csv');
                        setImportError(null);
                      }}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                        importFormat === 'csv'
                          ? 'bg-cyan-500 text-slate-950'
                          : 'border border-slate-700 text-slate-300'
                      }`}
                    >
                      CSV Upload / Paste
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImportFormat('json');
                        setImportError(null);
                      }}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                        importFormat === 'json'
                          ? 'bg-cyan-500 text-slate-950'
                          : 'border border-slate-700 text-slate-300'
                      }`}
                    >
                      JSON Paste
                    </button>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400">
                    <Upload className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Upload .csv / .json</span>
                    <input
                      type="file"
                      accept=".csv,.json,text/csv,application/json"
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>

                <label htmlFor="cp-import-textarea" className="sr-only">
                  Submission CSV or JSON input
                </label>
                <textarea
                  id="cp-import-textarea"
                  rows={6}
                  value={importFormat === 'csv' ? csvText : customJsonText}
                  onChange={(e) =>
                    importFormat === 'csv'
                      ? setCsvText(e.target.value)
                      : setCustomJsonText(e.target.value)
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] p-3 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />

                {importError && (
                  <p role="alert" className="text-xs font-medium text-rose-300">
                    {importError}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowImportPanel(false)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyImport}
                    className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    Analyze {importFormat.toUpperCase()} Submissions
                  </button>
                </div>
              </div>
            )}

            {/* Collapsible Raw Submission Log */}
            {showSubmissionsFeed && (
              <div className="mt-4 max-h-64 overflow-auto rounded-xl border border-slate-800 bg-slate-950/60">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-950">
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="px-4 py-2 font-medium">Problem</th>
                      <th className="px-4 py-2 font-medium">Rating</th>
                      <th className="px-4 py-2 font-medium">Tags</th>
                      <th className="px-4 py-2 font-medium text-right">Attempts</th>
                      <th className="px-4 py-2 font-medium text-right">Verdict</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {activeSubmissions.map((sub) => (
                      <tr key={sub.submissionId} className="hover:bg-slate-900/50">
                        <td className="px-4 py-2 font-medium text-slate-100">
                          <span className="mr-2 font-mono text-slate-400">{sub.problemId}</span>
                          {sub.problemTitle}
                        </td>
                        <td className="px-4 py-2 font-mono tabular-nums text-slate-300">
                          {sub.rating}
                        </td>
                        <td className="px-4 py-2 text-slate-400">{sub.tags.join(', ')}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">
                          {sub.attemptsBeforeAc ?? 1}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono font-semibold ${
                            sub.verdict === 'AC'
                              ? 'text-emerald-300'
                              : sub.verdict === 'TLE'
                                ? 'text-amber-300'
                                : 'text-rose-300'
                          }`}
                        >
                          {sub.verdict}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {activeTab === 'blueprint' ? (
        <CPBlueprintTab />
      ) : (
        <>
          {/* 4 Key Diagnostic KPIs */}
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <p className="text-xs text-slate-400">Effective Rating &amp; ZPD</p>
              <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-2xl font-bold text-white">{analysis.effectiveRating}</span>
                {analysis.beforeAfter.ratingDelta > 0 && (
                  <span className="text-xs font-semibold text-emerald-300">
                    +{analysis.beforeAfter.ratingDelta}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-cyan-300 tabular-nums">
                ZPD Window: {analysis.zpdMinRating}–{analysis.zpdMaxRating}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <p className="text-xs text-slate-400">Solve Rate &amp; Efficiency</p>
              <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-2xl font-bold text-cyan-300">{analysis.solveRate}%</span>
                {analysis.beforeAfter.solveRateDelta > 0 && (
                  <span className="text-xs font-semibold text-emerald-300">
                    +{analysis.beforeAfter.solveRateDelta}%
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                {analysis.uniqueSolved}/{analysis.uniqueAttempted} solved ·{' '}
                {analysis.avgAttemptsPerSolve} att/solve
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <p className="text-xs text-slate-400">Top Missing Prerequisite</p>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-rose-300">
                {topRootCause ? `${topRootCause.confidencePercent}%` : '0'}
              </div>
              <p className="mt-1 truncate text-xs text-slate-300">
                {topRootCause
                  ? `Weak ${topRootCause.rootPrerequisiteLabel}`
                  : 'All root blockers cleared'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <p className="text-xs text-slate-400">Adaptive Path Progress</p>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-300">
                {solvedPathCount} / {analysis.recommendedPath.length}
              </div>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                {analysis.beforeAfter.gapsResolved} of {analysis.beforeAfter.totalGapsDetected}{' '}
                gaps resolved
              </p>
            </div>
          </section>

          {/* Live Dynamic Re-Plan Feedback Banner */}
          {dynamicFeedback && (
            <section
              role="status"
              className={`rounded-xl border p-4 text-xs font-medium ${
                dynamicFeedback.action === 'advance'
                  ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200'
                  : 'border-amber-500/45 bg-amber-950/25 text-amber-200'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Target className="h-4 w-4 shrink-0" />
                  <span>
                    <strong className="uppercase mr-1.5">
                      {dynamicFeedback.action.replace('_', ' ')}:
                    </strong>
                    {dynamicFeedback.message}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDynamicFeedback(null)}
                  className="text-slate-400 hover:text-white shrink-0"
                >
                  Dismiss
                </button>
              </div>
            </section>
          )}

          {/* Ranked Missing Prerequisite Root Causes */}
          {analysis.rankedRootCauses.length > 0 ? (
            <section className="rounded-xl border border-rose-500/35 bg-rose-950/20 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
                  <GitBranch className="h-4 w-4" />
                  <span>Ranked Root-Cause Diagnosis (Gap x Weight x Failure Correlation)</span>
                </div>
                <span className="font-mono text-xs tabular-nums text-rose-200">
                  {analysis.rankedRootCauses.length} ranked bottleneck
                  {analysis.rankedRootCauses.length > 1 ? 's' : ''}
                </span>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                {analysis.rankedRootCauses.slice(0, 2).map((cause, idx) => (
                  <div
                    key={cause.id}
                    className="rounded-lg border border-rose-500/25 bg-[#0A101D]/90 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-semibold text-white">
                        #{idx + 1} · {cause.headlineStatement}
                      </p>
                      <span className="font-mono text-xs font-bold tabular-nums text-rose-300 shrink-0">
                        {cause.confidencePercent}% conf
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{cause.evidenceSummary}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-mono tabular-nums text-slate-400">
                      <span>
                        Score {cause.causeScore} = Gap {cause.ancestorMasteryGap} x Wt{' '}
                        {cause.dependencyStrength} x Corr {cause.failureCorrelation}
                      </span>
                      <span className="flex items-center gap-1 text-slate-300">
                        {cause.chainLabels.join(' -> ')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : resolvedBaselineCause ? (
            <section className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-5">
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>All Prerequisite Gaps Resolved</span>
                  </div>
                  <p className="text-sm font-medium text-slate-100">
                    Foundational bridge problems mastered — the bottleneck blocking{' '}
                    {resolvedBaselineCause.failingTopicLabel} is cleared.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-emerald-200">
                  {resolvedBaselineCause.chainLabels.map((lbl, idx) => (
                    <span key={lbl} className="inline-flex items-center gap-2">
                      <span>{lbl}</span>
                      {idx < resolvedBaselineCause.chainLabels.length - 1 && (
                        <ArrowRight className="h-3.5 w-3.5 text-emerald-500/70" />
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          {/* Full-Width Weighted Concept Dependency Graph (DAG) + Inspector */}
          <section className="space-y-5">
            <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-white">
                    Weighted Concept Dependency Graph (DAG)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Edge thickness reflects cohort-refined dependency strength. Click any node to
                    inspect 95% CIs and failure evidence.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Mastered
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Weak
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-rose-300">
                    <XCircle className="h-3.5 w-3.5" />
                    Missing Prerequisite
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <CircleDashed className="h-3.5 w-3.5" />
                    Never Attempted
                  </span>
                </div>
              </div>

              <div className="mt-4 overflow-x-auto pb-2">
                <div
                  data-testid="cp-dag-canvas"
                  className="relative h-[560px] min-w-[780px] w-full rounded-xl border border-slate-800/90 bg-[#070B14]"
                >
                  <div className="pointer-events-none absolute inset-x-0 top-2.5 grid grid-cols-4 px-6 text-[11px] font-medium text-slate-500">
                    <span>Tier 1 · Foundations</span>
                    <span>Tier 2 · Core Techniques</span>
                    <span>Tier 3 · Paradigms</span>
                    <span className="text-right">Tier 4 · Advanced</span>
                  </div>

                  <svg
                    viewBox="0 0 1040 560"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    <defs>
                      <marker
                        id="dag-arrow-muted"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="6"
                        markerHeight="6"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
                      </marker>
                      <marker
                        id="dag-arrow-alert"
                        viewBox="0 0 10 10"
                        refX="8"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1 L 10 5 L 0 9 z" fill="#FB7185" />
                      </marker>
                    </defs>

                    {CP_DAG_NODES.flatMap((node) =>
                      node.prerequisites.map((prereq) => {
                        const parent = CP_DAG_NODES.find((p) => p.id === prereq.id);
                        if (!parent) return null;
                        const startX = parent.x + 82;
                        const startY = parent.y + 16;
                        const endX = node.x - 84;
                        const endY = node.y + 16;
                        const midX = (startX + endX) / 2;
                        const edgeKey = `${prereq.id}->${node.id}`;
                        const isHighlighted = highlightedEdgeSet.has(edgeKey);
                        const edgeStats = edgeWeightLookup.get(edgeKey);
                        const weight = edgeStats?.refined ?? prereq.weight;

                        return (
                          <path
                            key={edgeKey}
                            d={`M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`}
                            fill="none"
                            stroke={isHighlighted ? '#FB7185' : '#334155'}
                            strokeOpacity={isHighlighted ? 0.95 : 0.45 + weight * 0.45}
                            strokeWidth={isHighlighted ? 2.6 : 1 + weight * 1.4}
                            strokeDasharray={isHighlighted ? '6 4' : undefined}
                            markerEnd={
                              isHighlighted ? 'url(#dag-arrow-alert)' : 'url(#dag-arrow-muted)'
                            }
                          />
                        );
                      })
                    )}
                  </svg>

                  {CP_DAG_NODES.map((node) => {
                    const mastery = analysis.topicMasteries[node.id];
                    const style = statusStyle(mastery.status);
                    const Icon = style.Icon;
                    const isSelected = inspectedTopicId === node.id;

                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => setSelectedTopicId(node.id)}
                        style={{
                          left: `${(node.x / 1040) * 100}%`,
                          top: `${((node.y + 16) / 560) * 100}%`,
                        }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-[162px] rounded-xl border px-3 py-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                          style.nodeClass
                        } ${isSelected ? 'ring-2 ring-cyan-400 ring-offset-2 ring-offset-[#070B14]' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <Icon className={`h-3.5 w-3.5 shrink-0 ${style.textClass}`} />
                          <span className="font-mono text-[11px] font-bold tabular-nums">
                            {mastery.neverAttempted ? '—' : `${mastery.masteryScore}%`}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs font-semibold text-white">
                          {node.shortLabel}
                        </p>
                        <p className={`truncate text-[10px] font-medium ${style.textClass}`}>
                          {mastery.status}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Selected Topic Inspector */}
            <aside className="rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <div className="grid gap-6 lg:grid-cols-3">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-400">Tier {inspectedNode.tier} Topic Inspector</p>
                      <h3 className="mt-0.5 font-display text-lg font-bold text-white">
                        {inspectedNode.label}
                      </h3>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                        statusStyle(inspectedMastery.status).textClass
                      }`}
                    >
                      {(() => {
                        const Icon = statusStyle(inspectedMastery.status).Icon;
                        return <Icon className="h-4 w-4" />;
                      })()}
                      {inspectedMastery.status}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    {inspectedNode.description}
                  </p>
                  <p className="text-xs text-slate-400">
                    State:{' '}
                    <span className="font-semibold text-slate-200">
                      {inspectedMastery.neverAttempted
                        ? 'Never Attempted'
                        : inspectedMastery.attemptedAndFailed
                          ? 'Attempted & Failed (0 AC)'
                          : `${inspectedMastery.acCount} AC / ${inspectedMastery.attempts} total`}
                    </span>
                  </p>
                </div>

                <div className="space-y-3 lg:border-l lg:border-slate-800/80 lg:pl-6">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Mastery (0–1) &amp; 95% CI</span>
                      <span className="font-mono font-bold tabular-nums text-white">
                        {inspectedMastery.mastery01.toFixed(2)} [
                        {inspectedMastery.ciLow.toFixed(2)}–{inspectedMastery.ciHigh.toFixed(2)}]
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          statusStyle(inspectedMastery.status).barClass
                        }`}
                        style={{ width: `${Math.max(4, inspectedMastery.masteryScore)}%` }}
                      />
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                      <div>
                        <span className="block text-[11px] font-sans text-slate-400">AC</span>
                        <span className="font-semibold text-emerald-300">
                          {inspectedMastery.acCount}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-slate-400">WA</span>
                        <span className="font-semibold text-rose-300">
                          {inspectedMastery.waCount}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-slate-400">TLE/MLE</span>
                        <span className="font-semibold text-amber-300">
                          {inspectedMastery.tleCount + inspectedMastery.mleCount}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] font-sans text-slate-400">Att/Solve</span>
                        <span className="font-semibold text-cyan-300">
                          {inspectedMastery.avgAttemptsPerSolve}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 border-t border-slate-800/80 pt-3 text-xs">
                    <div>
                      <span className="text-slate-400">Prerequisites (wt): </span>
                      <span className="text-slate-200">
                        {inspectedNode.prerequisites.length > 0
                          ? inspectedNode.prerequisites
                              .map((p) => {
                                const w =
                                  edgeWeightLookup.get(`${p.id}->${inspectedNode.id}`)?.refined ??
                                  p.weight;
                                return `${analysis.topicMasteries[p.id]?.shortLabel} (${w})`;
                              })
                              .join(', ')
                          : 'None (Entry Foundation)'}
                      </span>
                    </div>
                    {inspectedMastery.blockedBy.length > 0 && (
                      <div>
                        <span className="text-rose-300 font-medium">Blocked by: </span>
                        <span className="text-rose-200">
                          {inspectedMastery.blockedBy
                            .map((id) => analysis.topicMasteries[id]?.label)
                            .join(', ')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:border-l lg:border-slate-800/80 lg:pl-6">
                  <p className="text-xs font-semibold text-slate-200">
                    Failure Evidence ({inspectedMastery.failedSubmissions.length})
                  </p>
                  {inspectedMastery.failedSubmissions.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-400">
                      No failed submissions logged directly under {inspectedNode.shortLabel}.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {inspectedMastery.failedSubmissions.map((sub) => (
                        <li
                          key={sub.submissionId}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate text-slate-300">
                            <span className="font-mono text-slate-400 mr-1.5">
                              {sub.problemId}
                            </span>
                            {sub.problemTitle}
                          </span>
                          <span className="font-mono tabular-nums shrink-0 text-rose-300">
                            {sub.verdict} · {sub.rating}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </aside>
          </section>

          {/* Skill Radar + Confidence Interval Mastery Matrix */}
          <section className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <h2 className="font-display text-lg font-bold text-white">Skill Profile Radar</h2>
              <p className="text-xs text-slate-400">
                Time-aware Bayesian mastery across core competitive programming axes (0–100%).
              </p>
              <div className="mt-3 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData} outerRadius="72%">
                    <PolarGrid stroke="#1E293B" />
                    <PolarAngleAxis dataKey="topic" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                    <PolarRadiusAxis
                      angle={30}
                      domain={[0, 100]}
                      tick={{ fill: '#64748B', fontSize: 9 }}
                    />
                    <Radar
                      name="Mastery %"
                      dataKey="mastery"
                      stroke="#22D3EE"
                      fill="#22D3EE"
                      fillOpacity={0.28}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        color: '#F8FAFC',
                        fontSize: '12px',
                      }}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0D1424] p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-white">
                    Topic Mastery &amp; 95% Confidence Intervals
                  </h2>
                  <p className="text-xs text-slate-400">
                    Distinguishes Never Attempted from Attempted &amp; Failed with Beta posterior
                    bounds.
                  </p>
                </div>
              </div>
              <div className="mt-3 max-h-72 overflow-auto rounded-lg border border-slate-800 bg-[#070B14]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#070B14] text-slate-400">
                    <tr className="border-b border-slate-800">
                      <th className="px-3 py-2 font-medium">Topic</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Mastery</th>
                      <th className="px-3 py-2 font-medium text-right">95% CI</th>
                      <th className="px-3 py-2 font-medium text-right">AC / Att</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {CP_DAG_NODES.map((node) => {
                      const m = analysis.topicMasteries[node.id];
                      const style = statusStyle(m.status);
                      return (
                        <tr
                          key={node.id}
                          onClick={() => setSelectedTopicId(node.id)}
                          className="cursor-pointer hover:bg-slate-900/60"
                        >
                          <td className="px-3 py-2 font-medium text-slate-200">{m.shortLabel}</td>
                          <td className={`px-3 py-2 ${style.textClass}`}>
                            {m.attemptedAndFailed ? 'Attempted & Failed' : m.status}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-white">
                            {m.neverAttempted ? '—' : m.mastery01.toFixed(2)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">
                            {m.neverAttempted
                              ? '—'
                              : `[${m.ciLow.toFixed(2)}, ${m.ciHigh.toFixed(2)}]`}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">
                            {m.acCount} / {m.attempts}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* ZPD Adaptive Learning Path + Explainable AI */}
          <section className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-medium text-cyan-300">
                  Zone of Proximal Development ({analysis.zpdMinRating}–{analysis.zpdMaxRating}) ·
                  Budget: {timeBudget}
                </p>
                <h2 className="mt-1 font-display text-xl font-bold text-white">
                  Adaptive Learning Path &amp; Explainable Recommendations
                </h2>
              </div>
              <p className="text-xs text-slate-400">
                Log <strong className="text-emerald-300">AC</strong> to advance or{' '}
                <strong className="text-amber-300">Fail</strong> to trigger dynamic re-planning.
              </p>
            </div>

            {geminiError && (
              <p role="alert" className="text-xs font-medium text-rose-300">
                {geminiError}
              </p>
            )}

            {analysis.recommendedPath.length === 0 ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-6 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
                <p className="mt-2 font-display text-base font-semibold text-white">
                  No Blocking Prerequisite Gaps Detected
                </p>
                <p className="mt-1 text-xs text-slate-300">
                  Every attempted topic meets the 70% mastery threshold for this goal.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {analysis.recommendedPath.map((rec) => {
                  const topicNode = CP_DAG_NODES.find((n) => n.id === rec.topicId);
                  const geminiText = geminiExplains[rec.problemId];
                  return (
                    <article
                      key={rec.problemId}
                      className={`flex flex-col justify-between gap-4 rounded-xl border p-5 transition-colors ${
                        rec.attemptStatus === 'ac'
                          ? 'border-emerald-500/45 bg-emerald-950/20'
                          : rec.attemptStatus === 'failed'
                            ? 'border-amber-500/50 bg-amber-950/20'
                            : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                              <span className="inline-flex items-center gap-1 text-cyan-300 font-semibold">
                                <Clock className="h-3 w-3" />
                                Day {rec.dayAllocation}
                              </span>
                              <span>· Step {rec.stepNumber}</span>
                              <span>· {rec.problemId}</span>
                              <span>· Rating {rec.rating}</span>
                              <span>· {rec.estimatedMinutes}m</span>
                            </div>
                            <h3 className="mt-1 font-display text-base font-bold text-white">
                              {rec.title}
                            </h3>
                            <p className="mt-0.5 text-xs text-cyan-300">
                              {topicNode?.label || rec.topicId} · {rec.role} · {rec.zpdTag}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleLogAttempt(rec.problemId, 'ac')}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                                rec.attemptStatus === 'ac'
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'border border-slate-700 bg-slate-900 text-emerald-300 hover:border-emerald-400'
                              }`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {rec.attemptStatus === 'ac' ? 'AC Logged' : 'Log AC'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLogAttempt(rec.problemId, 'failed')}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                                rec.attemptStatus === 'failed'
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'border border-slate-700 bg-slate-900 text-amber-300 hover:border-amber-400'
                              }`}
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                              {rec.attemptStatus === 'failed' ? 'Re-Planned' : 'Log Fail'}
                            </button>
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-800 bg-[#0A101D] p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                              <Sparkles className="h-3.5 w-3.5" />
                              Why this was recommended
                            </span>
                            {authToken && (
                              <button
                                type="button"
                                disabled={geminiLoadingId === rec.problemId}
                                onClick={() => void handleGeminiExplain(rec)}
                                className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 disabled:opacity-50"
                              >
                                {geminiLoadingId === rec.problemId
                                  ? 'Explaining...'
                                  : 'AI Coach Note'}
                              </button>
                            )}
                          </div>
                          <p className="text-xs leading-relaxed text-slate-200">
                            {geminiText || rec.whyRecommended}
                          </p>
                          <p className="font-mono text-[11px] tabular-nums text-slate-400">
                            Evidence: {rec.evidenceStat}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <BookOpen className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          {rec.linkedFailures.length > 0 ? (
                            <>
                              <span>Failures:</span>
                              {rec.linkedFailures.map((f, idx) => (
                                <span
                                  key={`${f.problemId}-${idx}`}
                                  className="font-mono text-rose-300"
                                >
                                  {f.problemId} ({f.verdict} {f.rating})
                                  {idx < rec.linkedFailures.length - 1 ? ',' : ''}
                                </span>
                              ))}
                            </>
                          ) : (
                            <span>Unlocks: {rec.unlocksNext.join(', ') || 'Higher Tier'}</span>
                          )}
                        </div>
                        {rec.unlocksNext.length > 0 && (
                          <span className="text-emerald-300 font-medium">
                            Unlocks: {rec.unlocksNext.slice(0, 2).join(', ')}
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Before vs. After Analytics + 70/30 Temporal Validation */}
          <section className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-medium text-cyan-300">Impact &amp; Validation Telemetry</p>
                <h2 className="mt-1 font-display text-xl font-bold text-white">
                  Before vs. After Analytics &amp; 70/30 Split Validation
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-6 text-xs font-mono tabular-nums">
                <div>
                  <span className="block font-sans text-slate-400">Effective Rating</span>
                  <span className="text-sm font-bold text-white">
                    {analysis.beforeAfter.beforeEffectiveRating} -&gt;{' '}
                    <span className="text-emerald-300">
                      {analysis.beforeAfter.afterEffectiveRating}
                    </span>
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-slate-400">Solve Rate</span>
                  <span className="text-sm font-bold text-white">
                    {analysis.beforeAfter.beforeSolveRate}% -&gt;{' '}
                    <span className="text-emerald-300">
                      {analysis.beforeAfter.afterSolveRate}%
                    </span>
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-slate-400">Avg Att/Solve</span>
                  <span className="text-sm font-bold text-white">
                    {analysis.beforeAfter.beforeAvgAttemptsPerSolve} -&gt;{' '}
                    <span className="text-cyan-300">
                      {analysis.beforeAfter.afterAvgAttemptsPerSolve}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8 rounded-xl border border-slate-800 bg-[#070B14] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <BarChart3 className="h-4 w-4 text-cyan-400" />
                    Topic Mastery: Baseline vs. Post-Path (%)
                  </h3>
                  {Object.keys(activeAttemptMap).length === 0 && (
                    <span className="text-xs text-slate-400">
                      Log AC or click &ldquo;Simulate Full Path&rdquo; to compare
                    </span>
                  )}
                </div>
                <div className="h-80 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analysis.beforeAfter.topicComparison}
                      margin={{ top: 10, right: 16, left: 0, bottom: 48 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
                      <XAxis
                        dataKey="topic"
                        stroke="#94A3B8"
                        fontSize={11}
                        interval={0}
                        angle={-25}
                        textAnchor="end"
                        height={56}
                      />
                      <YAxis stroke="#94A3B8" fontSize={11} domain={[0, 100]} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F172A',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          color: '#F8FAFC',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                      <Bar
                        dataKey="beforeMastery"
                        name="Before Path (%)"
                        fill="#64748B"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="afterMastery"
                        name="After Path (%)"
                        fill="#10B981"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                  Topic Status Deltas
                </h3>
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80 pr-1">
                  {analysis.beforeAfter.topicComparison.map((row) => {
                    const style = statusStyle(row.statusAfter);
                    return (
                      <div
                        key={row.topicId}
                        className="flex items-center justify-between gap-2 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-200">{row.topic}</p>
                          <p className={`text-[11px] ${style.textClass}`}>{row.statusAfter}</p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <span className="text-slate-400">{row.beforeMastery}%</span>
                          <span className="mx-1 text-slate-600">-&gt;</span>
                          <span className="font-semibold text-white">{row.afterMastery}%</span>
                          {row.delta > 0 && (
                            <span className="ml-1 text-emerald-300">(+{row.delta})</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 70/30 Temporal Validation & Honest Limitations */}
            <div className="rounded-xl border border-slate-800 bg-[#070B14] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <ShieldCheck className="h-4 w-4 text-cyan-400" />
                  70 / 30 Chronological Train-Test Validation
                </h3>
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  Train: {analysis.temporalValidation.trainCount} subs · Held-Out Test:{' '}
                  {analysis.temporalValidation.testCount} subs
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4 md:grid-cols-4 text-xs font-mono tabular-nums">
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <span className="block font-sans text-slate-400">Train Solve Rate</span>
                  <span className="mt-1 block text-lg font-bold text-white">
                    {analysis.temporalValidation.trainSolveRate}%
                  </span>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <span className="block font-sans text-slate-400">Held-Out Solve Rate</span>
                  <span className="mt-1 block text-lg font-bold text-cyan-300">
                    {analysis.temporalValidation.testActualSolveRate}%
                  </span>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <span className="block font-sans text-slate-400">
                    Held-Out Fail Rate (Predicted Weak)
                  </span>
                  <span className="mt-1 block text-lg font-bold text-rose-300">
                    {analysis.temporalValidation.heldOutFailRateOnWeakTopics}%
                  </span>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0D1424] p-3">
                  <span className="block font-sans text-slate-400">
                    Held-Out Fail Rate (Mastered)
                  </span>
                  <span className="mt-1 block text-lg font-bold text-emerald-300">
                    {analysis.temporalValidation.heldOutFailRateOnMasteredTopics}%
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-400">
                <strong className="text-slate-200">Honest Limitations:</strong>{' '}
                {analysis.temporalValidation.limitationsNote}
              </p>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
