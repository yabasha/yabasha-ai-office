"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from "react";

type EmployeeStatus = "working" | "idle";

type EmployeeRole =
  | "researcher"
  | "writer"
  | "developer"
  | "designer"
  | "video"
  | "motion"
  | "qa"
  | "scout";

type RecentSession = {
  key: string;
  updatedAt: number;
  ageMs: number;
};

type Employee = {
  id: string;
  name: string;
  role: EmployeeRole;
  color: string;
  status: EmployeeStatus;
  model?: string;
  lastActivityAgeMs?: number;
  recentSessions?: RecentSession[];
};

type ApiResponse = {
  employees: Employee[];
  generatedAt: string;
  pollIntervalMs: number;
  activityWindowMs?: number;
  source?: string;
};

type Vec = { x: number; y: number };

type Rect = { x: number; y: number; w: number; h: number };

type AgentSim = {
  employee: Employee;
  pos: Vec;
  target: Vec;
  pose: "walk" | "sit";
  frame: 0 | 1;
  frameT: number;
  wanderCooldownMs: number;
};

type Desk = { rect: Rect; seat: Vec };
type PrivateOffice = { rect: Rect; title: string };

type Layout = {
  leftW: number;
  topH: number;
  conference: Rect;
  boss: Rect;
  kitchen: Rect;
  lounge: Rect;
  privateOffices: PrivateOffice[];
  cubicles: Rect[];
  desks: Desk[];
  walkZones: Rect[];
  wanderPoints: Vec[];
};

const CANVAS_W = 1100;
const CANVAS_H = 720;
const BOTTOM_BAR_H = 92;
const WORLD_H = CANVAS_H - BOTTOM_BAR_H;
const WORLD_W = CANVAS_W;

type ZoomLevel = 1 | 2;
type CameraState = { x: number; y: number; zoom: ZoomLevel };

const TILE = 20;
const PIX = 2;

const C = {
  bg: "#060d1f",
  floorA: "#071024",
  floorB: "#050b18",
  wall: "#0b1a34",
  wallEdge: "#1e2f52",
  panel: "#0a1224",
  desk: "#0f203d",
  deskEdge: "#2a4c7c",
  chair: "#111827",
  monitorFrame: "#0b1020",
  monitorBlue: "#1d4ed8",
  monitorBlue2: "#60a5fa",
  text: "#dbeafe",
  muted: "#94a3b8",
  green: "#22c55e",
  red: "#ef4444",
  plant: "#16a34a",
  plantDark: "#14532d",
  water: "#38bdf8",
  wood: "#6b4f2a",
  white: "#e5e7eb",
} as const;

const ROLE_ITEM: Record<
  EmployeeRole,
  "globe" | "books" | "coffee" | "palette" | "camera" | "waveform" | "shield" | "fire"
> = {
  researcher: "globe",
  writer: "books",
  developer: "coffee",
  designer: "palette",
  video: "camera",
  motion: "waveform",
  qa: "shield",
  scout: "fire",
};

function formatModelShort(model?: string) {
  if (!model) return null;

  // examples:
  // - openai-codex/gpt-5.2 → gpt-5.2
  // - openrouter/moonshotai/kimi-k2.5 → kimi-k2.5
  // - openrouter/z-ai/glm-5 → glm-5
  const parts = model.split("/");
  const last = parts[parts.length - 1] ?? model;

  return last.length > 18 ? `${last.slice(0, 17)}…` : last;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function dist(a: Vec, b: Vec) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function pointInRect(p: Vec, r: Rect) {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

function pickRandom<T>(arr: readonly T[]) {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function rect(x: number, y: number, w: number, h: number): Rect {
  return { x, y, w, h };
}

function centerOf(r: Rect): Vec {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

function withAlpha(hex: string, alpha: number) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function outline(ctx: CanvasRenderingContext2D, r: Rect, thick: number, color: string) {
  // fillRect-only outline
  px(ctx, r.x, r.y, r.w, thick, color);
  px(ctx, r.x, r.y + r.h - thick, r.w, thick, color);
  px(ctx, r.x, r.y, thick, r.h, color);
  px(ctx, r.x + r.w - thick, r.y, thick, r.h, color);
}

function viewportSizeForZoom(zoom: ZoomLevel) {
  return {
    w: WORLD_W / zoom,
    h: WORLD_H / zoom,
  };
}

function clampCamera(cam: CameraState): CameraState {
  const viewport = viewportSizeForZoom(cam.zoom);
  const maxX = Math.max(0, WORLD_W - viewport.w);
  const maxY = Math.max(0, WORLD_H - viewport.h);

  return {
    zoom: cam.zoom,
    x: Math.round(clamp(cam.x, 0, maxX)),
    y: Math.round(clamp(cam.y, 0, maxY)),
  };
}

function drawFloor(ctx: CanvasRenderingContext2D) {
  for (let y = 0; y < WORLD_H; y += TILE) {
    for (let x = 0; x < CANVAS_W; x += TILE) {
      const even = ((x / TILE) ^ (y / TILE)) % 2 === 0;
      ctx.fillStyle = even ? C.floorA : C.floorB;
      ctx.fillRect(x, y, TILE, TILE);
    }
  }

  const g = ctx.createLinearGradient(0, 0, 0, WORLD_H);
  g.addColorStop(0, "rgba(0,0,0,0.22)");
  g.addColorStop(0.55, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CANVAS_W, WORLD_H);
}

function drawRoom(ctx: CanvasRenderingContext2D, r: Rect, title: string, fontFamily: string) {
  px(ctx, r.x, r.y, r.w, r.h, C.wall);
  outline(ctx, r, 3, C.wallEdge);

  ctx.fillStyle = C.muted;
  ctx.font = `700 13px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillText(title, r.x + 14, r.y + 20);
}

function drawConference(ctx: CanvasRenderingContext2D, r: Rect) {
  const c = centerOf(r);
  const radius = 38;
  for (let dy = -radius; dy <= radius; dy += 4) {
    const span = Math.floor(Math.sqrt(radius * radius - dy * dy));
    px(ctx, c.x - span, c.y + dy, span * 2, 4, C.wood);
  }

  const chairs: Vec[] = [
    { x: c.x - 70, y: c.y },
    { x: c.x + 70, y: c.y },
    { x: c.x, y: c.y - 70 },
    { x: c.x, y: c.y + 70 },
  ];

  for (const s of chairs) {
    px(ctx, s.x - 14, s.y - 10, 28, 20, C.chair);
    px(ctx, s.x - 14, s.y - 16, 28, 6, C.panel);
  }
}

function drawBoss(ctx: CanvasRenderingContext2D, r: Rect) {
  const desk = rect(r.x + 40, r.y + 58, r.w - 80, 34);
  px(ctx, desk.x, desk.y, desk.w, desk.h, C.desk);
  outline(ctx, desk, 2, C.deskEdge);

  // monitor
  px(ctx, desk.x + 40, desk.y + 6, 42, 18, C.monitorFrame);
  px(ctx, desk.x + 44, desk.y + 8, 34, 14, C.monitorBlue);

  // couch
  const couch = rect(r.x + 46, r.y + r.h - 56, 92, 30);
  px(ctx, couch.x, couch.y, couch.w, couch.h, "#0b1224");
  px(ctx, couch.x, couch.y - 10, couch.w, 12, "#0f1b36");

  // bookshelf
  const shelf = rect(r.x + r.w - 70, r.y + 48, 40, 90);
  px(ctx, shelf.x, shelf.y, shelf.w, shelf.h, "#2b1d10");
  for (let i = 0; i < 8; i++) {
    const bx = shelf.x + 6 + (i % 4) * 8;
    const by = shelf.y + 14 + Math.floor(i / 4) * 32;
    px(ctx, bx, by, 6, 18, pickRandom(["#60a5fa", "#f59e0b", "#a78bfa", "#34d399"]));
  }
}

function drawKitchen(ctx: CanvasRenderingContext2D, r: Rect) {
  const cab = rect(r.x + 24, r.y + 42, r.w - 48, 32);
  px(ctx, cab.x, cab.y, cab.w, cab.h, C.white);
  px(ctx, cab.x, cab.y + cab.h, cab.w, 8, "#cbd5e1");

  // fridge
  const fridge = rect(r.x + 24, r.y + 92, 34, 62);
  px(ctx, fridge.x, fridge.y, fridge.w, fridge.h, "#e2e8f0");
  px(ctx, fridge.x + 4, fridge.y + 28, fridge.w - 8, 2, "#94a3b8");
  px(ctx, fridge.x + 26, fridge.y + 10, 4, 14, "#64748b");

  // coffee machine
  const cm = rect(r.x + r.w - 64, r.y + 96, 40, 32);
  px(ctx, cm.x, cm.y, cm.w, cm.h, "#111827");
  px(ctx, cm.x + 8, cm.y + 8, 24, 12, "#0ea5e9");
  px(ctx, cm.x + 16, cm.y + 22, 8, 6, "#e5e7eb");
}

function drawPrivateOffice(ctx: CanvasRenderingContext2D, r: Rect, variant: number) {
  const desk = rect(r.x + 12, r.y + r.h - 28, r.w - 24, 14);
  px(ctx, desk.x, desk.y, desk.w, desk.h, C.desk);
  outline(ctx, desk, 2, withAlpha(C.deskEdge, 0.8));

  const chair = rect(desk.x + desk.w / 2 - 12, desk.y - 10, 24, 8);
  px(ctx, chair.x, chair.y, chair.w, chair.h, C.chair);

  const mon = rect(desk.x + desk.w - 30, desk.y - 14, 20, 10);
  px(ctx, mon.x, mon.y, mon.w, mon.h, C.monitorFrame);
  px(ctx, mon.x + 3, mon.y + 3, mon.w - 6, mon.h - 6, C.monitorBlue2);

  // minimalist wall accent so each office feels distinct
  if (variant % 2 === 0) {
    px(ctx, r.x + 12, r.y + 16, r.w - 24, 4, "#60a5fa");
    px(ctx, r.x + 16, r.y + 24, r.w - 32, 3, "#22d3ee");
  } else {
    px(ctx, r.x + 16, r.y + 14, 14, 14, "#f59e0b");
    px(ctx, r.x + 36, r.y + 14, 14, 14, "#a78bfa");
    px(ctx, r.x + 56, r.y + 14, 14, 14, "#34d399");
  }
}

function drawLounge(ctx: CanvasRenderingContext2D, r: Rect) {
  const tvWall = rect(r.x + 22, r.y + 30, r.w - 44, 84);
  px(ctx, tvWall.x, tvWall.y, tvWall.w, tvWall.h, "#0a1329");

  const tv = rect(tvWall.x + 26, tvWall.y + 14, tvWall.w - 52, 42);
  px(ctx, tv.x, tv.y, tv.w, tv.h, "#020617");
  outline(ctx, tv, 2, "#1f2d4f");
  px(ctx, tv.x + 12, tv.y + 10, tv.w - 24, 4, "#1d4ed8");
  px(ctx, tv.x + 20, tv.y + 20, tv.w - 40, 3, "#38bdf8");

  const console = rect(tv.x + 44, tv.y + tv.h + 8, tv.w - 88, 14);
  px(ctx, console.x, console.y, console.w, console.h, "#111827");
  px(ctx, console.x + 10, console.y + 4, 12, 6, "#22d3ee");
  px(ctx, console.x + console.w - 22, console.y + 4, 12, 6, "#f97316");

  const rug = rect(r.x + 42, r.y + 130, r.w - 84, 96);
  px(ctx, rug.x, rug.y, rug.w, rug.h, "#0f274a");
  outline(ctx, rug, 2, "#1d4ed8");
  px(ctx, rug.x + 18, rug.y + 20, rug.w - 36, 4, "#60a5fa");
  px(ctx, rug.x + 18, rug.y + 44, rug.w - 36, 4, "#38bdf8");
  px(ctx, rug.x + 18, rug.y + 68, rug.w - 36, 4, "#60a5fa");

  // sectional couch around the rug
  const couchTop = rect(rug.x + 16, rug.y - 26, rug.w - 32, 22);
  px(ctx, couchTop.x, couchTop.y, couchTop.w, couchTop.h, "#111827");
  px(ctx, couchTop.x, couchTop.y - 8, couchTop.w, 10, "#172554");

  const couchLeft = rect(rug.x - 8, rug.y + 8, 20, rug.h - 28);
  px(ctx, couchLeft.x, couchLeft.y, couchLeft.w, couchLeft.h, "#111827");
  px(ctx, couchLeft.x, couchLeft.y - 8, couchLeft.w, 10, "#172554");

  // coffee table + stools
  const table = rect(rug.x + rug.w / 2 - 56, rug.y + rug.h / 2 - 10, 112, 20);
  px(ctx, table.x, table.y, table.w, table.h, C.wood);
  px(ctx, table.x + 8, table.y + 4, table.w - 16, 4, "#8b5e34");
  px(ctx, table.x - 24, table.y + 4, 18, 18, "#a78bfa");
  px(ctx, table.x + table.w + 6, table.y + 4, 18, 18, "#f59e0b");

  // snack counter on the far right
  const snack = rect(r.x + r.w - 122, r.y + 132, 92, 118);
  px(ctx, snack.x, snack.y, snack.w, snack.h, "#1f2937");
  px(ctx, snack.x + 6, snack.y + 8, snack.w - 12, 14, "#374151");
  px(ctx, snack.x + 12, snack.y + 30, 18, 28, "#f97316");
  px(ctx, snack.x + 36, snack.y + 30, 18, 28, "#22c55e");
  px(ctx, snack.x + 60, snack.y + 30, 18, 28, "#60a5fa");
  px(ctx, snack.x + 12, snack.y + 68, snack.w - 24, 12, "#111827");
  px(ctx, snack.x + 18, snack.y + 86, 14, 26, "#e5e7eb");
  px(ctx, snack.x + 39, snack.y + 86, 14, 26, "#e5e7eb");
  px(ctx, snack.x + 60, snack.y + 86, 14, 26, "#e5e7eb");

  // extra lounge detail: water cooler + bean bags
  const cooler = rect(r.x + r.w - 210, r.y + 140, 30, 52);
  px(ctx, cooler.x, cooler.y, cooler.w, cooler.h, "#1f2937");
  px(ctx, cooler.x + 6, cooler.y - 18, cooler.w - 12, 18, "#38bdf8");
  px(ctx, cooler.x + 10, cooler.y + 18, 10, 6, "#e5e7eb");

  px(ctx, rug.x + rug.w - 74, rug.y + rug.h + 10, 42, 20, "#a78bfa");
  px(ctx, rug.x + rug.w - 124, rug.y + rug.h + 34, 46, 22, "#f59e0b");

  // ping pong table (bottom middle)
  const ping = rect(r.x + r.w / 2 - 96, r.y + r.h - 228, 192, 28);
  px(ctx, ping.x, ping.y, ping.w, ping.h, "#0f766e");
  px(ctx, ping.x + ping.w / 2 - 2, ping.y, 4, ping.h, "#e2e8f0");
  px(ctx, ping.x + 8, ping.y + ping.h + 6, ping.w - 16, 6, "#0b1020");

  // whiteboard (right wall)
  const wb = rect(r.x + r.w - 152, r.y + r.h - 240, 86, 54);
  px(ctx, wb.x, wb.y, wb.w, wb.h, "#e5e7eb");
  px(ctx, wb.x + 10, wb.y + 10, 34, 4, "#60a5fa");
  px(ctx, wb.x + 10, wb.y + 22, 46, 4, "#f472b6");
  px(ctx, wb.x + 10, wb.y + 34, 28, 4, "#22c55e");

  // bookshelf + wall art + arcade cabinet on lower wall
  const shelf = rect(r.x + 24, r.y + r.h - 154, 82, 120);
  px(ctx, shelf.x, shelf.y, shelf.w, shelf.h, "#2b1d10");
  px(ctx, shelf.x + 8, shelf.y + 10, shelf.w - 16, 4, "#6b4f2a");
  px(ctx, shelf.x + 8, shelf.y + 44, shelf.w - 16, 4, "#6b4f2a");
  px(ctx, shelf.x + 8, shelf.y + 78, shelf.w - 16, 4, "#6b4f2a");
  px(ctx, shelf.x + 10, shelf.y + 16, 10, 22, "#ef4444");
  px(ctx, shelf.x + 24, shelf.y + 16, 8, 22, "#f59e0b");
  px(ctx, shelf.x + 36, shelf.y + 16, 10, 22, "#22d3ee");
  px(ctx, shelf.x + 50, shelf.y + 16, 10, 22, "#a78bfa");
  px(ctx, shelf.x + 12, shelf.y + 50, 12, 22, "#60a5fa");
  px(ctx, shelf.x + 28, shelf.y + 50, 10, 22, "#34d399");
  px(ctx, shelf.x + 42, shelf.y + 50, 12, 22, "#f43f5e");

  const art = rect(shelf.x + shelf.w + 22, shelf.y + 8, 84, 42);
  px(ctx, art.x, art.y, art.w, art.h, "#e5e7eb");
  px(ctx, art.x + 8, art.y + 8, 20, 10, "#38bdf8");
  px(ctx, art.x + 32, art.y + 18, 20, 10, "#f472b6");
  px(ctx, art.x + 56, art.y + 10, 20, 18, "#22c55e");

  const arcade = rect(r.x + r.w - 120, r.y + r.h - 170, 82, 136);
  px(ctx, arcade.x, arcade.y, arcade.w, arcade.h, "#111827");
  px(ctx, arcade.x + 8, arcade.y + 10, arcade.w - 16, 44, "#0ea5e9");
  px(ctx, arcade.x + 16, arcade.y + 20, arcade.w - 32, 8, "#f59e0b");
  px(ctx, arcade.x + 22, arcade.y + 68, 14, 14, "#ef4444");
  px(ctx, arcade.x + 42, arcade.y + 68, 14, 14, "#22c55e");
  px(ctx, arcade.x + 18, arcade.y + 94, arcade.w - 36, 24, "#1f2937");
}

function drawPlant(ctx: CanvasRenderingContext2D, x: number, y: number) {
  px(ctx, x, y, 14, 10, "#3f2a1a");
  px(ctx, x + 2, y - 10, 10, 10, C.plantDark);
  px(ctx, x - 2, y - 18, 6, 8, C.plant);
  px(ctx, x + 10, y - 18, 6, 8, C.plant);
  px(ctx, x + 4, y - 24, 6, 10, C.plant);
}

function drawDeskItem(ctx: CanvasRenderingContext2D, role: EmployeeRole, x: number, y: number) {
  const item = ROLE_ITEM[role];
  switch (item) {
    case "globe":
      px(ctx, x + 6, y + 8, 16, 10, "#60a5fa");
      px(ctx, x + 10, y + 6, 8, 2, "#93c5fd");
      px(ctx, x + 12, y + 18, 4, 6, "#9a3412");
      px(ctx, x + 8, y + 24, 12, 2, "#9a3412");
      break;
    case "books":
      px(ctx, x + 6, y + 10, 6, 16, "#f59e0b");
      px(ctx, x + 12, y + 8, 6, 18, "#a78bfa");
      px(ctx, x + 18, y + 12, 6, 14, "#34d399");
      break;
    case "coffee":
      px(ctx, x + 10, y + 14, 12, 12, "#e5e7eb");
      px(ctx, x + 22, y + 16, 4, 8, "#e5e7eb");
      px(ctx, x + 12, y + 16, 8, 6, "#92400e");
      break;
    case "palette":
      px(ctx, x + 8, y + 14, 16, 10, "#f5f3ff");
      px(ctx, x + 10, y + 16, 4, 4, "#f472b6");
      px(ctx, x + 16, y + 16, 4, 4, "#60a5fa");
      px(ctx, x + 12, y + 20, 4, 4, "#f59e0b");
      break;
    case "camera":
      px(ctx, x + 8, y + 14, 18, 12, "#111827");
      px(ctx, x + 14, y + 16, 8, 8, "#38bdf8");
      px(ctx, x + 10, y + 12, 6, 4, "#1f2937");
      break;
    case "waveform":
      px(ctx, x + 8, y + 16, 18, 10, "#0b1020");
      px(ctx, x + 10, y + 20, 2, 4, "#22d3ee");
      px(ctx, x + 14, y + 18, 2, 8, "#22d3ee");
      px(ctx, x + 18, y + 20, 2, 4, "#22d3ee");
      px(ctx, x + 22, y + 19, 2, 6, "#22d3ee");
      break;
    case "shield":
      px(ctx, x + 12, y + 12, 10, 16, "#e2e8f0");
      px(ctx, x + 14, y + 14, 6, 12, "#f87171");
      px(ctx, x + 15, y + 26, 4, 4, "#111827");
      break;
    case "fire":
      px(ctx, x + 14, y + 10, 8, 18, "#fb7185");
      px(ctx, x + 12, y + 14, 12, 14, "#f97316");
      px(ctx, x + 15, y + 18, 6, 10, "#fbbf24");
      break;
  }
}

function drawCubicle(
  ctx: CanvasRenderingContext2D,
  cub: Rect,
  desk: Rect,
  e: Employee | undefined,
  fontFamily: string,
) {
  outline(ctx, cub, 2, withAlpha(C.wallEdge, 0.65));

  px(ctx, desk.x, desk.y, desk.w, desk.h, C.desk);
  outline(ctx, desk, 2, C.deskEdge);

  const mon = rect(desk.x + 12, desk.y - 16, 40, 20);
  px(ctx, mon.x, mon.y, mon.w, mon.h, C.monitorFrame);
  px(ctx, mon.x + 4, mon.y + 4, mon.w - 8, mon.h - 8, C.monitorBlue);
  px(ctx, mon.x + 8, mon.y + 6, mon.w - 16, 2, C.monitorBlue2);

  const plate = rect(cub.x + 10, cub.y + 10, cub.w - 20, 16);
  px(ctx, plate.x, plate.y, plate.w, plate.h, C.panel);

  const label = e?.name ?? "Open Seat";
  const dotColor = e ? (e.status === "working" ? C.green : C.red) : C.muted;

  ctx.fillStyle = e ? C.text : C.muted;
  ctx.font = `700 10px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillText(label, plate.x + 8, plate.y + 12);

  px(ctx, plate.x + plate.w - 12, plate.y + 4, 8, 8, dotColor);

  if (e) {
    drawDeskItem(ctx, e.role, desk.x + desk.w - 34, desk.y - 6);
  } else {
    px(ctx, desk.x + desk.w - 30, desk.y - 4, 18, 10, "#64748b");
    px(ctx, desk.x + desk.w - 26, desk.y - 10, 10, 6, "#94a3b8");
  }
}

function drawAgent(ctx: CanvasRenderingContext2D, pos: Vec, sim: AgentSim) {
  const x = Math.round(pos.x);
  const y = Math.round(pos.y);

  const w = 20 * PIX;
  const h = 40 * PIX;
  const left = x - w / 2;
  const top = y - h;

  const hair = "#0b1020";
  const face = "#f8d4b4";
  const shirt = sim.employee.color;
  const pants = "#0f172a";

  const frame = sim.pose === "walk" ? sim.frame : 0;
  const swing = frame === 0 ? -1 : 1;

  // head
  px(ctx, left + 6 * PIX, top + 2 * PIX, 8 * PIX, 8 * PIX, face);
  px(ctx, left + 6 * PIX, top + 1 * PIX, 8 * PIX, 3 * PIX, hair);
  px(ctx, left + 5 * PIX, top + 3 * PIX, 10 * PIX, 2 * PIX, hair);
  px(ctx, left + 8 * PIX, top + 5 * PIX, 1 * PIX, 1 * PIX, "#111827");
  px(ctx, left + 11 * PIX, top + 5 * PIX, 1 * PIX, 1 * PIX, "#111827");

  // status icon on the sprite (top-right of head)
  const statusColor = sim.employee.status === "working" ? C.green : C.red;
  px(ctx, left + 14 * PIX, top + 2 * PIX, 3 * PIX, 3 * PIX, statusColor);

  const bodyY = top + 12 * PIX;
  px(ctx, left + 6 * PIX, bodyY, 8 * PIX, 12 * PIX, shirt);

  if (sim.pose === "sit") {
    px(ctx, left + 4 * PIX, bodyY + 4 * PIX, 4 * PIX, 3 * PIX, face);
    px(ctx, left + 12 * PIX, bodyY + 4 * PIX, 4 * PIX, 3 * PIX, face);
    px(ctx, left + 7 * PIX, bodyY + 12 * PIX, 6 * PIX, 6 * PIX, pants);
    return;
  }

  // arms
  px(ctx, left + (4 + swing) * PIX, bodyY + 3 * PIX, 3 * PIX, 8 * PIX, face);
  px(ctx, left + (13 - swing) * PIX, bodyY + 3 * PIX, 3 * PIX, 8 * PIX, face);

  // legs
  const legY = bodyY + 12 * PIX;
  px(ctx, left + 7 * PIX, legY, 3 * PIX, 12 * PIX, pants);
  px(ctx, left + 11 * PIX, legY, 3 * PIX, 12 * PIX, pants);

  px(ctx, left + 7 * PIX, legY + (frame === 0 ? 0 : 2 * PIX), 3 * PIX, 2 * PIX, pants);
  px(ctx, left + 11 * PIX, legY + (frame === 0 ? 2 * PIX : 0), 3 * PIX, 2 * PIX, pants);
}

function drawAgentLabel(
  ctx: CanvasRenderingContext2D,
  pos: Vec,
  sim: AgentSim,
  fontFamily: string,
) {
  const label = sim.employee.name;

  ctx.font = `700 10px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  const textW = ctx.measureText(label).width;

  const padX = 6;
  const boxW = Math.ceil(textW + padX * 2 + 10); // + room for status dot
  const boxH = 14;

  // anchor above the head
  const headTopY = pos.y - 40 * PIX;

  const x0 = clamp(pos.x - boxW / 2, 6, CANVAS_W - boxW - 6);
  const y0 = clamp(headTopY - boxH - 10, 6, WORLD_H - boxH - 6);

  px(ctx, x0, y0, boxW, boxH, "rgba(2,6,23,0.78)");
  outline(ctx, rect(x0, y0, boxW, boxH), 1, withAlpha(C.wallEdge, 0.9));

  const dotColor = sim.employee.status === "working" ? C.green : C.red;
  px(ctx, x0 + 4, y0 + 4, 6, 6, dotColor);

  ctx.fillStyle = C.text;
  ctx.fillText(label, x0 + 14, y0 + 11);
}

function drawBottomBar(ctx: CanvasRenderingContext2D, employees: Employee[], fontFamily: string) {
  const y = WORLD_H;
  px(ctx, 0, y, CANVAS_W, BOTTOM_BAR_H, "#070b16");
  outline(ctx, rect(1, y + 1, CANVAS_W - 2, BOTTOM_BAR_H - 2), 2, withAlpha(C.wallEdge, 0.8));

  ctx.fillStyle = C.muted;
  ctx.font = `700 12px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillText("Agents", 16, y + 22);

  const padX = 16;
  const rowY = y + 34;
  const badgeH = 34;
  const gap = 10;

  let x = padX;
  for (const e of employees) {
    const modelShort = formatModelShort(e.model);
    const label = `${e.name}${modelShort ? ` — ${modelShort}` : ""}`;
    const badgeW = Math.max(190, Math.min(300, 10 * label.length));

    if (x + badgeW > CANVAS_W - padX) x = padX;

    px(ctx, x, rowY, badgeW, badgeH, withAlpha("#0b1224", 0.9));
    outline(
      ctx,
      rect(x + 1, rowY + 1, badgeW - 2, badgeH - 2),
      2,
      withAlpha(C.wallEdge, 0.8),
    );

    px(ctx, x + 10, rowY + 12, 10, 10, e.status === "working" ? C.green : C.red);

    // name
    ctx.fillStyle = C.text;
    ctx.font = `12px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillText(e.name, x + 26, rowY + 16);

    // status
    ctx.fillStyle = e.color;
    ctx.fillText(e.status === "working" ? "WORK" : "IDLE", x + badgeW - 58, rowY + 16);

    // model (best place: bottom bar — always visible but not noisy in the scene)
    if (modelShort) {
      ctx.fillStyle = C.muted;
      ctx.font = `10px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.fillText(modelShort, x + 26, rowY + 30);
    }

    x += badgeW + gap;
  }
}

function minimapRects() {
  const panel = rect(CANVAS_W - 220, 14, 206, 128);
  const map = rect(panel.x + 10, panel.y + 22, panel.w - 20, panel.h - 32);
  const zoomPanel = rect(panel.x + panel.w - 72, panel.y + panel.h + 8, 72, 40);
  const zoomOut = rect(zoomPanel.x + 6, zoomPanel.y + 8, 26, 24);
  const zoomIn = rect(zoomPanel.x + 40, zoomPanel.y + 8, 26, 24);

  return { panel, map, zoomPanel, zoomOut, zoomIn };
}

function drawMinimap(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  sims: AgentSim[],
  cam: CameraState,
  fontFamily: string,
) {
  const ui = minimapRects();

  px(ctx, ui.panel.x, ui.panel.y, ui.panel.w, ui.panel.h, withAlpha("#020617", 0.88));
  outline(ctx, ui.panel, 2, withAlpha(C.wallEdge, 0.95));

  ctx.fillStyle = C.muted;
  ctx.font = `700 10px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillText("MINI MAP", ui.panel.x + 10, ui.panel.y + 14);

  px(ctx, ui.map.x, ui.map.y, ui.map.w, ui.map.h, withAlpha("#0b1224", 0.94));
  outline(ctx, ui.map, 1, withAlpha(C.wallEdge, 0.85));

  const mapRect = (r: Rect, color: string) => {
    const x = ui.map.x + Math.round((r.x / WORLD_W) * ui.map.w);
    const y = ui.map.y + Math.round((r.y / WORLD_H) * ui.map.h);
    const w = Math.max(1, Math.round((r.w / WORLD_W) * ui.map.w));
    const h = Math.max(1, Math.round((r.h / WORLD_H) * ui.map.h));
    px(ctx, x, y, w, h, color);
  };

  mapRect(layout.conference, withAlpha("#1d4ed8", 0.6));
  mapRect(layout.boss, withAlpha("#0ea5e9", 0.6));
  mapRect(layout.kitchen, withAlpha("#22d3ee", 0.55));
  mapRect(layout.lounge, withAlpha("#7c3aed", 0.5));
  for (const office of layout.privateOffices) {
    mapRect(office.rect, withAlpha("#3b82f6", 0.45));
  }
  for (const cub of layout.cubicles) {
    mapRect(cub, withAlpha("#334155", 0.7));
  }

  for (const sim of sims) {
    const x = ui.map.x + Math.round((sim.pos.x / WORLD_W) * ui.map.w);
    const y = ui.map.y + Math.round((sim.pos.y / WORLD_H) * ui.map.h);
    px(ctx, x - 1, y - 1, 3, 3, sim.employee.status === "working" ? C.green : C.red);
  }

  const viewport = viewportSizeForZoom(cam.zoom);
  const vx = ui.map.x + Math.round((cam.x / WORLD_W) * ui.map.w);
  const vy = ui.map.y + Math.round((cam.y / WORLD_H) * ui.map.h);
  const vw = Math.max(2, Math.round((viewport.w / WORLD_W) * ui.map.w));
  const vh = Math.max(2, Math.round((viewport.h / WORLD_H) * ui.map.h));

  px(ctx, vx, vy, vw, vh, withAlpha("#e2e8f0", 0.15));
  outline(ctx, rect(vx, vy, vw, vh), 1, withAlpha("#e2e8f0", 0.92));
}

function drawZoomUi(ctx: CanvasRenderingContext2D, cam: CameraState, fontFamily: string) {
  const ui = minimapRects();

  px(ctx, ui.zoomPanel.x, ui.zoomPanel.y, ui.zoomPanel.w, ui.zoomPanel.h, withAlpha("#020617", 0.88));
  outline(ctx, ui.zoomPanel, 2, withAlpha(C.wallEdge, 0.95));

  const drawBtn = (r: Rect, label: string, active: boolean) => {
    px(ctx, r.x, r.y, r.w, r.h, active ? withAlpha("#1d4ed8", 0.5) : withAlpha("#0b1224", 0.9));
    outline(ctx, r, 1, withAlpha(active ? "#bfdbfe" : C.wallEdge, 0.95));
    ctx.fillStyle = C.text;
    ctx.font = `700 12px ${fontFamily}, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.fillText(label, r.x + 9, r.y + 16);
  };

  drawBtn(ui.zoomOut, "-", cam.zoom === 1);
  drawBtn(ui.zoomIn, "+", cam.zoom === 2);
}

function buildLayout(): Layout {
  // Keep lounge expanded; rework left side into a 3x3 cubicle grid plus small private offices.
  const leftW = 640;
  const loungeW = CANVAS_W - leftW;
  const topH = 170;

  const conference = rect(16, 16, Math.floor((leftW - 32) / 3), topH - 20);
  const boss = rect(conference.x + conference.w + 8, 16, conference.w, conference.h);
  const kitchen = rect(
    boss.x + boss.w + 8,
    16,
    leftW - 16 - (boss.x + boss.w + 8),
    conference.h,
  );

  const lounge = rect(leftW + 16, 16, loungeW - 32, WORLD_H - 32);

  const rows = 3;
  const cols = 3;
  const gridX = 16;
  const gridY = topH + 44;
  const gapX = 24;
  const gapY = 22;
  const cellW = 148;
  const cellH = 110;

  const cubicles: Rect[] = [];
  const desks: Desk[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = gridX + col * (cellW + gapX);
      const y = gridY + row * (cellH + gapY);
      cubicles.push(rect(x, y, cellW, cellH));

      const d = rect(x + 18, y + cellH - 36, 112, 22);
      desks.push({ rect: d, seat: { x: d.x + 20, y: d.y + 22 } });
    }
  }

  const officeX = gridX + cols * cellW + (cols - 1) * gapX + 16;
  const officeW = leftW - officeX - 18;
  const privateOffices: PrivateOffice[] = [
    { title: "Focus Room", rect: rect(officeX, gridY + 6, officeW, 92) },
    { title: "Phone Booth A", rect: rect(officeX, gridY + 118, officeW, 78) },
    { title: "Phone Booth B", rect: rect(officeX, gridY + 214, officeW, 78) },
  ];

  const walkZones: Rect[] = [
    // wider corridors around cubicles
    rect(0, topH, leftW, 58),
    rect(0, topH + 58, leftW, WORLD_H - (topH + 58)),
    rect(leftW, 0, CANVAS_W - leftW, WORLD_H),
    // room interiors
    rect(conference.x + 10, conference.y + 10, conference.w - 20, conference.h - 20),
    rect(boss.x + 10, boss.y + 10, boss.w - 20, boss.h - 20),
    rect(kitchen.x + 10, kitchen.y + 10, kitchen.w - 20, kitchen.h - 20),
    rect(lounge.x + 10, lounge.y + 10, lounge.w - 20, lounge.h - 20),
    ...privateOffices.map((o) => rect(o.rect.x + 8, o.rect.y + 10, o.rect.w - 16, o.rect.h - 18)),
  ];

  const wanderPoints: Vec[] = [
    { x: centerOf(kitchen).x, y: centerOf(kitchen).y + 40 },
    { x: centerOf(conference).x, y: centerOf(conference).y },
    { x: centerOf(boss).x, y: centerOf(boss).y + 20 },
    ...privateOffices.map((o) => centerOf(o.rect)),
    { x: lounge.x + 90, y: lounge.y + 170 },
    { x: lounge.x + lounge.w - 90, y: lounge.y + 160 },
    { x: lounge.x + lounge.w / 2, y: lounge.y + lounge.h / 2 },
    { x: lounge.x + 130, y: lounge.y + lounge.h - 110 },
    { x: lounge.x + lounge.w - 130, y: lounge.y + lounge.h - 110 },
    { x: leftW - 116, y: topH + 66 },
    { x: leftW - 160, y: WORLD_H - 110 },
    { x: 160, y: WORLD_H - 116 },
  ];

  return {
    leftW,
    topH,
    conference,
    boss,
    kitchen,
    lounge,
    privateOffices,
    cubicles,
    desks,
    walkZones,
    wanderPoints,
  };
}

function snapToZones(p: Vec, zones: Rect[]): Vec {
  for (const z of zones) {
    if (pointInRect(p, z)) return p;
  }
  return {
    x: clamp(p.x, 18, CANVAS_W - 18),
    y: clamp(p.y, 50, WORLD_H - 10),
  };
}

function stepAgent(sim: AgentSim, dtMs: number, layout: Layout) {
  const speed = 0.12; // px/ms

  if (sim.employee.status === "working") {
    if (dist(sim.pos, sim.target) < 10) {
      sim.pos.x = lerp(sim.pos.x, sim.target.x, 0.35);
      sim.pos.y = lerp(sim.pos.y, sim.target.y, 0.35);
      sim.pose = "sit";
      return;
    }
    sim.pose = "walk";
  } else {
    // idle wander
    if (sim.pose === "sit") sim.pose = "walk";

    sim.wanderCooldownMs = Math.max(0, sim.wanderCooldownMs - dtMs);
    if (sim.wanderCooldownMs === 0 && dist(sim.pos, sim.target) < 18) {
      sim.target = snapToZones(pickRandom(layout.wanderPoints), layout.walkZones);
      sim.wanderCooldownMs = 800 + Math.random() * 1600;
    }
  }

  const dx = sim.target.x - sim.pos.x;
  const dy = sim.target.y - sim.pos.y;
  const d = Math.hypot(dx, dy);
  if (d < 1) return;

  const nx = dx / d;
  const ny = dy / d;

  const next = {
    x: sim.pos.x + nx * speed * dtMs,
    y: sim.pos.y + ny * speed * dtMs,
  };

  sim.pos = snapToZones(next, layout.walkZones);

  sim.frameT += dtMs;
  if (sim.frameT > 220) {
    sim.frame = sim.frame === 0 ? 1 : 0;
    sim.frameT = 0;
  }
}

export default function OfficeClient({ fontFamily }: { fontFamily: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layout = useMemo(() => buildLayout(), []);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [activityLog, setActivityLog] = useState<string[]>([]);

  const lastSeenUpdatedAtRef = useRef<Map<string, number>>(new Map());
  const simsRef = useRef<AgentSim[]>([]);

  const rafRef = useRef<number | null>(null);
  const lastTRef = useRef<number | null>(null);
  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCamX: number;
    startCamY: number;
  } | null>(null);

  const setZoom = useCallback((nextZoom: ZoomLevel, anchor?: Vec) => {
    const current = cameraRef.current;
    if (current.zoom === nextZoom) return;

    const anchorScreen = anchor ?? { x: WORLD_W / 2, y: WORLD_H / 2 };
    const worldAnchorX = current.x + anchorScreen.x / current.zoom;
    const worldAnchorY = current.y + anchorScreen.y / current.zoom;

    cameraRef.current = clampCamera({
      zoom: nextZoom,
      x: worldAnchorX - anchorScreen.x / nextZoom,
      y: worldAnchorY - anchorScreen.y / nextZoom,
    });
  }, []);

  const toggleZoom = useCallback(
    (anchor?: Vec) => {
      const next: ZoomLevel = cameraRef.current.zoom === 1 ? 2 : 1;
      setZoom(next, anchor);
    },
    [setZoom],
  );

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const res = await fetch("/api/employee-status", { cache: "no-store" });
      const data = (await res.json()) as ApiResponse;
      if (cancelled) return;

      setEmployees(data.employees);

      simsRef.current = data.employees.map((e, i) => {
        const desk = layout.desks[i] ?? layout.desks[0]!;
        const spawn: Vec = {
          x: layout.leftW - 150 + (i % 3) * 34,
          y: layout.topH + 72 + Math.floor(i / 3) * 20,
        };

        return {
          employee: e,
          pos: spawn,
          target: desk.seat,
          pose: "walk",
          frame: 0,
          frameT: 0,
          wanderCooldownMs: 400 + Math.random() * 900,
        };
      });
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [layout.desks, layout.leftW, layout.topH]);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "+" || ev.key === "=" || ev.key === "NumpadAdd") {
        setZoom(2);
      } else if (ev.key === "-" || ev.key === "_" || ev.key === "NumpadSubtract") {
        setZoom(1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setZoom]);

  useEffect(() => {
    if (!employees.length) return;

    const id = window.setInterval(async () => {
      const res = await fetch("/api/employee-status", { cache: "no-store" });
      const data = (await res.json()) as ApiResponse;

      setEmployees(data.employees);

      // Activity log: append when an agent’s newest session updatedAt changes.
      setActivityLog((prev) => {
        const nextLog = [...prev];
        const now = new Date();
        const ts = now.toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });

        for (const e of data.employees) {
          const newest = e.recentSessions?.[0];
          if (!newest) continue;

          const lastSeen = lastSeenUpdatedAtRef.current.get(e.id) ?? 0;
          if (newest.updatedAt <= lastSeen) continue;

          lastSeenUpdatedAtRef.current.set(e.id, newest.updatedAt);

          const ageSec = Math.max(0, Math.round(newest.ageMs / 1000));
          nextLog.push(
            `[${ts}] ${e.name} (${e.id}) → ${newest.key} (${ageSec}s ago)`,
          );
        }

        // Keep last 80 lines.
        return nextLog.slice(-80);
      });

      const sims = simsRef.current;
      for (let i = 0; i < sims.length; i++) {
        const sim = sims[i]!;
        const next = data.employees.find((e) => e.id === sim.employee.id);
        if (!next) continue;

        sim.employee = next;

        const desk = layout.desks[i] ?? layout.desks[0]!;
        if (next.status === "working") sim.target = desk.seat;
      }
    }, 5000);

    return () => window.clearInterval(id);
  }, [employees.length, layout.desks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const context: CanvasRenderingContext2D = ctx;
    context.imageSmoothingEnabled = false;

    const tick = (t: number) => {
      if (lastTRef.current == null) lastTRef.current = t;
      const dt = Math.min(40, t - lastTRef.current);
      lastTRef.current = t;

      context.clearRect(0, 0, CANVAS_W, CANVAS_H);

      const cam = cameraRef.current;

      context.save();
      context.beginPath();
      context.rect(0, 0, WORLD_W, WORLD_H);
      context.clip();
      context.setTransform(cam.zoom, 0, 0, cam.zoom, Math.round(-cam.x * cam.zoom), Math.round(-cam.y * cam.zoom));
      context.imageSmoothingEnabled = false;

      drawFloor(context);

      drawRoom(context, layout.conference, "Conference Room", fontFamily);
      drawRoom(context, layout.boss, "Boss Office", fontFamily);
      drawRoom(context, layout.kitchen, "Kitchen", fontFamily);
      drawRoom(context, layout.lounge, "Lounge", fontFamily);
      for (const office of layout.privateOffices) {
        drawRoom(context, office.rect, office.title, fontFamily);
      }

      drawConference(context, layout.conference);
      drawBoss(context, layout.boss);
      drawKitchen(context, layout.kitchen);
      drawLounge(context, layout.lounge);
      for (let i = 0; i < layout.privateOffices.length; i++) {
        drawPrivateOffice(context, layout.privateOffices[i]!.rect, i);
      }

      const sims = simsRef.current;

      // cubicles (render behind agents)
      for (let i = 0; i < layout.cubicles.length; i++) {
        const employee = sims[i]?.employee;
        drawCubicle(context, layout.cubicles[i]!, layout.desks[i]!.rect, employee, fontFamily);
      }

      // plants
      drawPlant(context, 60, layout.topH + 40);
      drawPlant(context, layout.leftW - 44, layout.topH + 40);
      drawPlant(context, layout.lounge.x + 22, layout.lounge.y + layout.lounge.h - 44);
      drawPlant(context, layout.lounge.x + layout.lounge.w - 42, layout.lounge.y + 78);

      // agents
      for (let i = 0; i < sims.length; i++) {
        const sim = sims[i]!;
        const desk = layout.desks[i] ?? layout.desks[0]!;
        if (sim.employee.status === "working") sim.target = desk.seat;

        stepAgent(sim, dt, layout);

        // shadow
        context.fillStyle = "rgba(0,0,0,0.35)";
        context.fillRect(sim.pos.x - 12, sim.pos.y - 6, 24, 6);

        drawAgent(context, sim.pos, sim);
        drawAgentLabel(context, sim.pos, sim, fontFamily);
      }

      context.restore();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.imageSmoothingEnabled = false;

      drawMinimap(context, layout, simsRef.current, cameraRef.current, fontFamily);
      drawZoomUi(context, cameraRef.current, fontFamily);
      drawBottomBar(context, employees, fontFamily);

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTRef.current = null;
    };
  }, [employees, fontFamily, layout]);

  const canvasPoint = (ev: PointerEvent<HTMLCanvasElement> | WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ev.clientX - bounds.left,
      y: ev.clientY - bounds.top,
    };
  };

  const inRect = (p: Vec, r: Rect) => pointInRect(p, r);

  const onPointerDown = (ev: PointerEvent<HTMLCanvasElement>) => {
    const p = canvasPoint(ev);
    if (!p || p.y >= WORLD_H) return;

    const ui = minimapRects();
    if (inRect(p, ui.zoomIn)) {
      setZoom(2, p);
      return;
    }
    if (inRect(p, ui.zoomOut)) {
      setZoom(1, p);
      return;
    }

    // Don’t start panning when clicking on minimap UI.
    if (inRect(p, ui.panel) || inRect(p, ui.zoomPanel)) {
      return;
    }

    dragRef.current = {
      pointerId: ev.pointerId,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      startCamX: cameraRef.current.x,
      startCamY: cameraRef.current.y,
    };
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== ev.pointerId) return;

    const zoom = cameraRef.current.zoom;
    const dx = ev.clientX - drag.startClientX;
    const dy = ev.clientY - drag.startClientY;

    cameraRef.current = clampCamera({
      zoom,
      x: drag.startCamX - dx / zoom,
      y: drag.startCamY - dy / zoom,
    });
  };

  const onPointerUp = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === ev.pointerId) {
      dragRef.current = null;
      if (ev.currentTarget.hasPointerCapture(ev.pointerId)) {
        ev.currentTarget.releasePointerCapture(ev.pointerId);
      }
    }
  };

  const onWheel = (ev: WheelEvent<HTMLCanvasElement>) => {
    const p = canvasPoint(ev);
    if (!p || p.y >= WORLD_H) return;
    ev.preventDefault();

    if (ev.deltaY < 0) {
      setZoom(2, p);
    } else if (ev.deltaY > 0) {
      setZoom(1, p);
    } else {
      toggleZoom(p);
    }
  };

  const visibleLog = activityLog.slice(-16);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          className="cursor-grab rounded-xl border border-slate-800 shadow-[0_0_0_1px_rgba(30,41,59,0.35),0_30px_80px_rgba(0,0,0,0.55)] active:cursor-grabbing"
        />

        {/* Activity log overlay (view-only). Always shows the latest lines; no scrollback. */}
        <div className="pointer-events-none absolute bottom-4 right-4 w-[420px]">
          <div className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-3 shadow-[0_12px_30px_rgba(0,0,0,0.5)]">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11px] font-semibold tracking-wide text-slate-200">
                Activity
              </div>
              <div className="text-[10px] text-slate-400">
                live • no scrollback
              </div>
            </div>

            <div className="flex h-[152px] flex-col justify-end gap-1 overflow-hidden font-mono text-[10px] leading-4 text-slate-200">
              {visibleLog.length ? (
                visibleLog.map((line, idx) => (
                  <div key={`${idx}-${line}`} className="truncate">
                    {line}
                  </div>
                ))
              ) : (
                <div className="text-slate-400">Waiting for activity…</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <p className="text-center text-xs text-slate-400">
        Polling /api/employee-status every 5s. Status reflects recent OpenClaw activity.
      </p>
    </div>
  );
}
