import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Database,
  FileText,
  Layers,
  Presentation,
  Server,
} from 'lucide-react';
import { useState } from 'react';
import { CP_DAG_NODES } from '../data/cpProfilesAndProblems.ts';
import { EMPIRICAL_DAG_EDGES } from '../data/cpSyntheticCohort.ts';

export function CPBlueprintTab() {
  const [copiedDag, setCopiedDag] = useState(false);

  const dagExportJson = JSON.stringify(
    {
      version: '2.0',
      nodes: CP_DAG_NODES.map((n) => ({
        id: n.id,
        label: n.label,
        tier: n.tier,
        cfTags: n.cfTags,
        prerequisites: n.prerequisites,
      })),
      empiricalEdges: EMPIRICAL_DAG_EDGES,
    },
    null,
    2
  );

  async function handleCopyDag() {
    try {
      await navigator.clipboard.writeText(dagExportJson);
      setCopiedDag(true);
      setTimeout(() => setCopiedDag(false), 2000);
    } catch {
      // Clipboard blocked in headless browser; ignore silently
    }
  }

  return (
    <div className="space-y-6">
      {/* Architecture Overview */}
      <section className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
        <div className="flex items-center gap-2 text-cyan-300 text-xs font-semibold">
          <Layers className="h-4 w-4" />
          <span>System Architecture &amp; Data Pipeline</span>
        </div>
        <h2 className="font-display text-xl font-bold text-white">
          End-to-End Intelligence Engine Blueprint
        </h2>
        <div className="grid gap-4 md:grid-cols-5 text-xs">
          {[
            {
              step: '1. Ingestion',
              detail:
                'Codeforces API proxy (user.info + user.status), CSV/JSON uploader, and 220-user deterministic synthetic cohort.',
            },
            {
              step: '2. Skill Model',
              detail:
                'Time-aware Beta/Elo estimator weighted by difficulty, verdict (AC/WA/TLE/MLE/RE), attempt count, and 30d exponential recency decay + 95% CI.',
            },
            {
              step: '3. Weighted DAG',
              detail:
                '15-node, 4-tier acyclic concept graph blending expert priors with observed 220-user conditional lift.',
            },
            {
              step: '4. Gap & ZPD Plan',
              detail:
                'Reverse traversal ranks root causes via Gap x Strength x FailCorr; schedules ZPD (+100..+200) problems into daily time budgets.',
            },
            {
              step: '5. Live Re-Plan & Eval',
              detail:
                'AC shifts ZPD up; WA/TLE branches back to prerequisite scaffolds; 70/30 chronological validation tracks held-out precision.',
            },
          ].map((box) => (
            <div
              key={box.step}
              className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-1.5"
            >
              <p className="font-mono font-semibold text-cyan-300">{box.step}</p>
              <p className="text-slate-300 leading-relaxed">{box.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Database Schema + Exportable DAG JSON */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
            <Database className="h-4 w-4" />
            <span>Relational Schema (SQLite / PostgreSQL Ready)</span>
          </div>
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#070B14] p-4 font-mono text-[11px] leading-relaxed text-slate-200">
{`CREATE TABLE cp_submissions (
  id TEXT PRIMARY KEY,
  user_handle TEXT NOT NULL,
  problem_id TEXT NOT NULL,
  rating INTEGER NOT NULL,
  tags_json TEXT NOT NULL,
  verdict TEXT CHECK(verdict IN ('AC','WA','TLE','MLE','RE','CE')),
  attempts_before_ac INTEGER DEFAULT 1,
  time_taken_sec INTEGER,
  submitted_at TEXT NOT NULL
);

CREATE TABLE cp_topic_mastery (
  user_handle TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  mastery_01 REAL NOT NULL,
  ci_low REAL NOT NULL,
  ci_high REAL NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (user_handle, topic_id)
);

CREATE TABLE cp_learning_paths (
  id TEXT PRIMARY KEY,
  user_handle TEXT NOT NULL,
  goal TEXT NOT NULL,
  time_budget TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`}
          </pre>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Code2 className="h-4 w-4" />
              <span>Exportable Weighted Concept DAG JSON</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyDag()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-cyan-400"
            >
              {copiedDag ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy DAG JSON
                </>
              )}
            </button>
          </div>
          <pre className="max-h-72 overflow-auto rounded-lg border border-slate-800 bg-[#070B14] p-4 font-mono text-[11px] leading-relaxed text-slate-300">
            {dagExportJson}
          </pre>
        </div>
      </section>

      {/* REST API Reference */}
      <section className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
          <Server className="h-4 w-4" />
          <span>Backend REST API Endpoints</span>
        </div>
        <div className="grid gap-4 md:grid-cols-3 text-xs">
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-2">
            <p className="font-mono font-semibold text-emerald-300">
              GET /api/cp/codeforces/:handle
            </p>
            <p className="text-slate-300">
              Proxies Codeforces <code>user.info</code> + <code>user.status</code> with 6s timeout,
              5-minute TTL cache, and attempt-count normalization.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-2">
            <p className="font-mono font-semibold text-cyan-300">GET /api/cp/cohort</p>
            <p className="text-slate-300">
              Returns summary statistics across the 220 synthetic coders, 15 DAG nodes, and
              data-refined empirical dependency edge lifts.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-4 space-y-2">
            <p className="font-mono font-semibold text-amber-300">POST /api/cp/explain</p>
            <p className="text-slate-300">
              Generates a grounded 3-sentence coaching rationale strictly anchored in computed
              mastery CIs, root causes, and ZPD targets.
            </p>
          </div>
        </div>
      </section>

      {/* 5-Slide Pitch + 3-Minute Demo Script */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
            <Presentation className="h-4 w-4" />
            <span>5-Slide Hackathon Pitch Outline</span>
          </div>
          <ol className="space-y-2.5 text-xs text-slate-300">
            <li>
              <strong className="text-white">Slide 1 — The Trap:</strong> Coders fail 1500+ DP or
              Dijkstra problems and grind more 1500s instead of fixing hidden Tier-1 gaps in
              Recursion or BFS.
            </li>
            <li>
              <strong className="text-white">Slide 2 — Time-Aware Skill Modeling:</strong> Bayesian
              difficulty/recency-weighted mastery with 95% confidence intervals separates Never
              Attempted from Attempted &amp; Failed.
            </li>
            <li>
              <strong className="text-white">Slide 3 — Weighted Prerequisite DAG:</strong> 15-concept
              graph refined with 220-user empirical transition lifts pinpoints root blockers ranked
              by Gap x Strength x Failure Correlation.
            </li>
            <li>
              <strong className="text-white">Slide 4 — Adaptive ZPD Re-Planner:</strong> Schedules
              personalized bridge problems into 30m/1h/2h daily budgets and branches back live on
              WA/TLE.
            </li>
            <li>
              <strong className="text-white">Slide 5 — Validation &amp; Lift:</strong> 70/30
              chronological split proves held-out failure concentration; cohort simulation delivers
              +174 rating &amp; +24% solve-rate lift.
            </li>
          </ol>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0D1424] p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
            <FileText className="h-4 w-4" />
            <span>3-Minute Live Demo Script</span>
          </div>
          <ol className="space-y-2.5 text-xs text-slate-300">
            <li>
              <strong className="text-white">0:00–0:40 · Diagnose DP Struggler:</strong> Point to
              effective rating, 95% CI table, and the ranked root-cause card: &ldquo;Struggling with
              DP is caused by weak Recursion (92% confidence).&rdquo;
            </li>
            <li>
              <strong className="text-white">0:40–1:25 · Inspect Weighted DAG &amp; Radar:</strong>{' '}
              Click Recursion and Memoization nodes to reveal empirical cohort edge lift and exact
              WA/TLE/MLE failure evidence.
            </li>
            <li>
              <strong className="text-white">1:25–2:15 · Live Dynamic Re-Planning:</strong> Toggle
              Time Budget to 30 min/day, log a Fail on a target problem to trigger Branch-Back, then
              click Simulate Full Path.
            </li>
            <li>
              <strong className="text-white">2:15–3:00 · Prove Before vs. After &amp; 70/30:</strong>{' '}
              Show resolved blockers turning green on the DAG, Before/After rating delta, and
              chronological 70/30 validation + Codeforces/CSV ingestion.
            </li>
          </ol>
        </div>
      </section>

      {/* Edge Cases & Honest Limitations */}
      <section className="rounded-xl border border-amber-500/30 bg-amber-950/15 p-6 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
          <AlertCircle className="h-4 w-4" />
          <span>Edge Cases Handled &amp; Honest Technical Limitations</span>
        </div>
        <div className="grid gap-4 md:grid-cols-2 text-xs text-slate-300 leading-relaxed">
          <ul className="space-y-1.5 list-disc pl-4">
            <li>
              <strong>Cold-Start &amp; Sparse Users:</strong> Beta(1.05, 1.25) prior prevents
              single-problem overconfidence and widens 95% CIs until sample depth grows.
            </li>
            <li>
              <strong>Codeforces Rate Limits / Outages:</strong> 6s timeout + 5-min cache with
              immediate fallback to CSV/JSON import and 220-user synthetic cohort.
            </li>
          </ul>
          <ul className="space-y-1.5 list-disc pl-4">
            <li>
              <strong>Noisy Crowd Tags:</strong> Codeforces problem tags are multi-label and
              sometimes reveal the intended technique imperfectly; partial credit is shared across
              mapped DAG topics.
            </li>
            <li>
              <strong>Effective Rating Proxy:</strong> Our rating metric estimates practical
              problem-solving tier from practice verdicts rather than official Codeforces Elo rating
              deltas.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
