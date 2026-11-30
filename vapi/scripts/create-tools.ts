import dotenv from "dotenv";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({ override: true });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const idsPath = path.join(root, ".secrets/vapi-tools.json");
const apiKey = process.env.VAPI_API_KEY;
const publicUrl = process.env.N8N_PUBLIC_URL?.replace(/\/$/, "");
const secret = process.env.VAPI_SERVER_SECRET;
const transferNumber = process.env.HUMAN_TRANSFER_NUMBER;

if (!apiKey || !publicUrl || !secret || !transferNumber) {
  console.error("Need VAPI_API_KEY, N8N_PUBLIC_URL, VAPI_SERVER_SECRET, and HUMAN_TRANSFER_NUMBER");
  process.exit(1);
}

const server = {
  url: `${publicUrl}/webhook/vapi-tools`,
  headers: { "x-vapi-secret": secret },
  timeoutSeconds: 20,
};

type Tool = Record<string, unknown>;

async function vapi(pathname: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.vapi.ai${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${pathname} ${response.status} ${text.slice(0, 800)}`);
  return text ? JSON.parse(text) : {};
}

function toolKey(tool: Tool) {
  if (tool.type === "function") {
    const fn = tool.function as { name?: string } | undefined;
    return `function:${fn?.name}`;
  }
  return String(tool.type);
}

const file = JSON.parse(readFileSync(path.join(root, "vapi/tools.json"), "utf8")) as { tools: Tool[] };
const desired = file.tools.map((tool) => {
  const copy = structuredClone(tool);
  const text = JSON.stringify(copy).replaceAll("__HUMAN_TRANSFER_NUMBER__", transferNumber);
  const parsed = JSON.parse(text) as Tool;
  if (parsed.type === "function") parsed.server = server;
  return parsed;
});

const existingList = await vapi("/tool");
const existing = new Map<string, string>();
for (const tool of Array.isArray(existingList) ? existingList : existingList.results ?? existingList.data ?? []) {
  existing.set(toolKey(tool), tool.id);
}

const ids: Record<string, string> = {};
for (const tool of desired) {
  const key = toolKey(tool);
  const current = existing.get(key);
  const saved = current
    ? await vapi(`/tool/${current}`, { method: "PATCH", body: JSON.stringify(tool) })
    : await vapi("/tool", { method: "POST", body: JSON.stringify(tool) });
  ids[key] = saved.id;
  console.log(current ? "updated" : "created", key, saved.id);
}

mkdirSync(path.dirname(idsPath), { recursive: true });
writeFileSync(idsPath, JSON.stringify(ids, null, 2));
console.log("wrote", idsPath);
