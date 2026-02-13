import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const execFileAsync = promisify(execFile);

type Role =
  | "researcher"
  | "writer"
  | "developer"
  | "designer"
  | "video"
  | "motion"
  | "qa"
  | "scout";

type EmployeeStatus = "working" | "idle";

type OpenClawAgent = {
  id: string;
  name?: string;
  identityName?: string;
  identityEmoji?: string;
  model?: string;
  isDefault?: boolean;
};

type HealthRecentSession = {
  key: string;
  updatedAt: number;
  age: number;
};

type HealthAgent = {
  agentId: string;
  name?: string;
  isDefault?: boolean;
  sessions?: {
    count?: number;
    recent?: HealthRecentSession[];
  };
};

type OpenClawHealth = {
  ok: boolean;
  ts: number;
  defaultAgentId?: string;
  agents?: HealthAgent[];
};

type RecentSession = {
  key: string;
  updatedAt: number;
  ageMs: number;
};

type EmployeeRecord = {
  id: string;
  name: string;
  role: Role;
  color: string;
  status: EmployeeStatus;
  updatedAt: string;
  model?: string;
  lastActivityAgeMs?: number;
  recentSessions?: RecentSession[];
};

const ROLE_ORDER: Role[] = [
  "researcher",
  "writer",
  "developer",
  "designer",
  "video",
  "motion",
  "qa",
  "scout",
];

const COLOR_ORDER = [
  "#60a5fa", // blue
  "#f59e0b", // amber
  "#34d399", // green
  "#f472b6", // pink
  "#a78bfa", // purple
  "#22d3ee", // cyan
  "#f87171", // red
  "#fb7185", // rose
] as const;

const PREFERRED_AGENT_IDS = [
  "main",
  "writer",
  "scout",
  "seo",
  "coding-codex",
  "coding-kimi",
  "coding-glm5",
  "coding-mini",
] as const;

const WORKING_WINDOW_MS = Number(
  process.env.OFFICE_WORKING_WINDOW_MS ?? 120_000,
);

async function loadOpenClawAgents(): Promise<OpenClawAgent[]> {
  const { stdout } = await execFileAsync("openclaw", ["agents", "list", "--json"], {
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  });

  const parsed = JSON.parse(stdout) as unknown;
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((x): x is OpenClawAgent => {
      if (!x || typeof x !== "object") return false;
      const maybe = x as Record<string, unknown>;
      return typeof maybe.id === "string";
    })
    .map((x) => x);
}

async function loadOpenClawHealth(): Promise<OpenClawHealth | null> {
  const { stdout } = await execFileAsync("openclaw", ["health", "--json"], {
    timeout: 7000,
    maxBuffer: 1024 * 1024,
  });

  const parsed = JSON.parse(stdout) as unknown;
  if (!parsed || typeof parsed !== "object") return null;

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.ok !== "boolean" || typeof obj.ts !== "number") return null;

  return parsed as OpenClawHealth;
}

function pickRoster(agents: OpenClawAgent[]): OpenClawAgent[] {
  const byId = new Map<string, OpenClawAgent>(agents.map((a) => [a.id, a] as const));

  const chosen: OpenClawAgent[] = [];
  for (const id of PREFERRED_AGENT_IDS) {
    const agent = byId.get(id);
    if (agent) chosen.push(agent);
  }

  // Fill to 8 if needed.
  if (chosen.length < 8) {
    for (const agent of agents) {
      if (chosen.length >= 8) break;
      if (chosen.some((a) => a.id === agent.id)) continue;
      chosen.push(agent);
    }
  }

  return chosen.slice(0, 8);
}

function getAgentActivity(health: OpenClawHealth | null, agentId: string): {
  status: EmployeeStatus;
  ageMs?: number;
  lastActivityAtIso?: string;
  recentSessions: RecentSession[];
} {
  if (!health?.agents?.length) return { status: "idle", recentSessions: [] };

  const hAgent = health.agents.find((a) => a.agentId === agentId);
  const recent = hAgent?.sessions?.recent ?? [];
  if (!recent.length) return { status: "idle", recentSessions: [] };

  const minAge = recent.reduce<number>(
    (min, s) => Math.min(min, s.age),
    Number.POSITIVE_INFINITY,
  );
  const status: EmployeeStatus = minAge <= WORKING_WINDOW_MS ? "working" : "idle";

  const newestUpdatedAt = recent.reduce<number>((max, s) => Math.max(max, s.updatedAt), 0);
  const lastActivityAtIso = newestUpdatedAt
    ? new Date(newestUpdatedAt).toISOString()
    : undefined;

  const recentSessions: RecentSession[] = recent.slice(0, 6).map((s) => ({
    key: s.key,
    updatedAt: s.updatedAt,
    ageMs: s.age,
  }));

  return {
    status,
    ageMs: Number.isFinite(minAge) ? minAge : undefined,
    lastActivityAtIso,
    recentSessions,
  };
}

export async function GET() {
  try {
    const [agents, health] = await Promise.all([loadOpenClawAgents(), loadOpenClawHealth()]);

    const roster = pickRoster(agents);

    const employees: EmployeeRecord[] = roster.map((agent, i) => {
      const role = ROLE_ORDER[i] ?? "developer";
      const color = COLOR_ORDER[i] ?? "#60a5fa";
      const name = agent.identityName || agent.name || agent.id;

      const activity = getAgentActivity(health, agent.id);

      return {
        id: agent.id,
        name,
        role,
        color,
        status: activity.status,
        updatedAt: activity.lastActivityAtIso ?? new Date().toISOString(),
        model: agent.model,
        lastActivityAgeMs: activity.ageMs,
        recentSessions: activity.recentSessions,
      };
    });

    return NextResponse.json(
      {
        source: "openclaw:health+agents",
        generatedAt: new Date().toISOString(),
        pollIntervalMs: 5000,
        activityWindowMs: WORKING_WINDOW_MS,
        employees,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";

    return NextResponse.json(
      {
        source: "fallback",
        generatedAt: new Date().toISOString(),
        pollIntervalMs: 5000,
        activityWindowMs: WORKING_WINDOW_MS,
        error: message,
        employees: [],
      },
      { status: 200 },
    );
  }
}
