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

type EmployeeRecord = {
  id: string;
  name: string;
  role: Role;
  color: string;
  status: EmployeeStatus;
  updatedAt: string;
  model?: string;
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

const statusById = new Map<string, EmployeeRecord>();

function flipSomeStatuses(employeeIds: string[]) {
  if (employeeIds.length === 0) return;

  const flips = Math.max(1, Math.min(3, Math.floor(Math.random() * 3) + 1));
  const selected = new Set<number>();

  while (selected.size < flips) {
    selected.add(Math.floor(Math.random() * employeeIds.length));
  }

  const now = new Date().toISOString();

  for (const idx of selected) {
    const id = employeeIds[idx];
    const existing = statusById.get(id);
    if (!existing) continue;
    existing.status = existing.status === "working" ? "idle" : "working";
    existing.updatedAt = now;
  }
}

async function loadOpenClawAgents(): Promise<OpenClawAgent[]> {
  const { stdout } = await execFileAsync("openclaw", ["agents", "list", "--json"], {
    timeout: 4000,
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

function buildEmployeeRoster(agents: OpenClawAgent[]): EmployeeRecord[] {
  const byId = new Map<string, OpenClawAgent>(agents.map((a) => [a.id, a] as const));

  // Build the “office roster” (8 seats) from the latest OpenClaw agents.
  const chosen: OpenClawAgent[] = [];
  for (const id of PREFERRED_AGENT_IDS) {
    const agent = byId.get(id);
    if (agent) chosen.push(agent);
  }

  // Fallback: if fewer than 8 agents exist, fill from whatever is available.
  if (chosen.length < 8) {
    for (const agent of agents) {
      if (chosen.length >= 8) break;
      if (chosen.some((a) => a.id === agent.id)) continue;
      chosen.push(agent);
    }
  }

  const now = new Date().toISOString();

  const employees: EmployeeRecord[] = chosen.slice(0, 8).map((agent, i) => {
    const name = agent.identityName || agent.name || agent.id;
    const role = ROLE_ORDER[i] ?? "developer";
    const color = COLOR_ORDER[i] ?? "#60a5fa";

    const existing = statusById.get(agent.id);

    return {
      id: agent.id,
      name,
      role,
      color,
      status: existing?.status ?? (i % 2 === 0 ? "working" : "idle"),
      updatedAt: existing?.updatedAt ?? now,
      model: agent.model,
    };
  });

  // sync cache
  const keep = new Set(employees.map((e) => e.id));
  for (const key of statusById.keys()) {
    if (!keep.has(key)) statusById.delete(key);
  }
  for (const e of employees) statusById.set(e.id, e);

  flipSomeStatuses(employees.map((e) => e.id));

  return employees.map((e) => statusById.get(e.id) ?? e);
}

export async function GET() {
  try {
    const agents = await loadOpenClawAgents();
    const employees = buildEmployeeRoster(agents);

    return NextResponse.json(
      {
        source: "openclaw:agents:list",
        generatedAt: new Date().toISOString(),
        pollIntervalMs: 5000,
        employees,
        notes:
          "Agent roster is live from OpenClaw. Status is still simulated (working/idle flips) until we wire real activity signals.",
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
        error: message,
        employees: [],
      },
      { status: 200 },
    );
  }
}
