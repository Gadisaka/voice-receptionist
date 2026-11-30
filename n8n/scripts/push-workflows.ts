import dotenv from "dotenv";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({ override: true });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(root, "n8n/workflows");
const base = "http://localhost:5678/api/v1";
const key = process.env.N8N_API_KEY;
if (!key) {
  console.error("N8N_API_KEY is missing");
  process.exit(1);
}

type Workflow = { name: string; nodes: unknown[]; connections: unknown; settings: unknown };
type Remote = { id: string; name: string };

async function api(pathname: string, init: RequestInit = {}) {
  const response = await fetch(`${base}${pathname}`, {
    ...init,
    headers: {
      "X-N8N-API-KEY": key as string,
      accept: "application/json",
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${pathname} ${response.status} ${text.slice(0, 800)}`);
  }
  return text ? JSON.parse(text) : {};
}

function replaceTokens(workflow: Workflow, credentials: Map<string, string>, workflows: Map<string, string>) {
  const sheetId = process.env.LISTINGS_SHEET_ID ?? "";
  const calendarId = process.env.GOOGLE_CALENDAR_ID ?? "";
  const notifyEmail = process.env.AGENT_NOTIFY_EMAIL ?? "";
  const text = JSON.stringify(workflow)
    .replaceAll("__LISTINGS_SHEET_ID__", sheetId)
    .replaceAll("__GOOGLE_CALENDAR_ID__", calendarId)
    .replaceAll("__AGENT_NOTIFY_EMAIL__", notifyEmail)
    .replaceAll("__VAPI_OUTBOUND_ASSISTANT_ID__", process.env.VAPI_OUTBOUND_ASSISTANT_ID ?? "")
    .replaceAll(/__CRED__([^"\\]+)/g, (_match, name: string) => {
      const id = credentials.get(name);
      if (!id) throw new Error(`No n8n credential named ${name}`);
      return id;
    })
    .replaceAll(/__WF__([^"\\]+)/g, (_match, name: string) => {
      const id = workflows.get(name);
      if (!id) throw new Error(`Workflow not pushed yet: ${name}`);
      return id;
    });
  return JSON.parse(text) as Workflow;
}

async function listWorkflows() {
  const found = new Map<string, string>();
  let cursor = "";
  for (let page = 0; page < 10; page += 1) {
    const query = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : "?limit=100";
    const body = await api(`/workflows${query}`);
    for (const item of (body.data ?? []) as Remote[]) found.set(item.name, item.id);
    cursor = body.nextCursor ?? "";
    if (!cursor) break;
  }
  return found;
}

async function upsert(workflow: Workflow, existing: Map<string, string>) {
  const payload = {
    name: workflow.name,
    nodes: workflow.nodes,
    connections: workflow.connections,
    settings: workflow.settings,
  };
  const current = existing.get(workflow.name);
  if (!current) {
    const created = await api("/workflows", { method: "POST", body: JSON.stringify(payload) });
    existing.set(created.name, created.id);
    console.log("created", created.name, created.id);
    return created.id as string;
  }
  const updated = await api(`/workflows/${current}`, { method: "PUT", body: JSON.stringify(payload) });
  console.log("updated", workflow.name, updated.id ?? current);
  return (updated.id ?? current) as string;
}

const credentials = new Map<string, string>();
const credentialBody = await api("/credentials?limit=100");
for (const item of credentialBody.data ?? []) credentials.set(item.name, item.id);

const files = readdirSync(dir)
  .filter((file) => file.endsWith(".json"))
  .sort();
const loaded = files.map((file) => JSON.parse(readFileSync(path.join(dir, file), "utf8")) as Workflow);
const children = loaded
  .filter((item) => item.name !== "01 Vapi tool router")
  .sort((a, b) => Number(b.name.startsWith("99")) - Number(a.name.startsWith("99")) || a.name.localeCompare(b.name));
const router = loaded.find((item) => item.name === "01 Vapi tool router");
if (!router) throw new Error("Router workflow is missing");

const remote = await listWorkflows();
for (const child of children) {
  let id = "";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      id = await upsert(replaceTokens(child, credentials, remote), remote);
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("no published version") || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  await api(`/workflows/${id}/activate`, { method: "POST" });
  console.log("activated", child.name);
}
const routerId = await upsert(replaceTokens(router, credentials, remote), remote);
await api(`/workflows/${routerId}/activate`, { method: "POST" });
console.log("activated", router.name, routerId);
