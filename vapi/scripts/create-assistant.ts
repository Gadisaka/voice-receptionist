import dotenv from "dotenv";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config({ override: true });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const apiKey = process.env.VAPI_API_KEY;
const publicUrl = process.env.N8N_PUBLIC_URL?.replace(/\/$/, "");
const secret = process.env.VAPI_SERVER_SECRET;
if (!apiKey || !publicUrl || !secret) {
  console.error("Need VAPI_API_KEY, N8N_PUBLIC_URL, and VAPI_SERVER_SECRET");
  process.exit(1);
}

const toolIds = Object.values(
  JSON.parse(readFileSync(path.join(root, ".secrets/vapi-tools.json"), "utf8")) as Record<string, string>,
);
const prompt = readFileSync(path.join(root, "vapi/system-prompt.md"), "utf8");
const config = JSON.parse(readFileSync(path.join(root, "vapi/assistant.config.json"), "utf8"));

const assistant = {
  ...config,
  model: {
    ...config.model,
    messages: [{ role: "system", content: prompt }],
    toolIds,
  },
  server: {
    url: `${publicUrl}/webhook/vapi-events`,
    headers: { "x-vapi-secret": secret },
    timeoutSeconds: 20,
  },
};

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
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${pathname} ${response.status} ${text.slice(0, 1200)}`);
  return text ? JSON.parse(text) : {};
}

const existingId = process.env.VAPI_ASSISTANT_ID?.trim();
const saved = existingId
  ? await vapi(`/assistant/${existingId}`, { method: "PATCH", body: JSON.stringify(assistant) })
  : await vapi("/assistant", { method: "POST", body: JSON.stringify(assistant) });

const envPath = path.join(root, ".env");
const env = readFileSync(envPath, "utf8");
const next = env.includes("VAPI_ASSISTANT_ID=")
  ? env.replace(/^VAPI_ASSISTANT_ID=.*$/m, `VAPI_ASSISTANT_ID=${saved.id}`)
  : `${env.trim()}\nVAPI_ASSISTANT_ID=${saved.id}\n`;
writeFileSync(envPath, next);
console.log(existingId ? "updated" : "created", "assistant", saved.id);
console.log("Saved VAPI_ASSISTANT_ID in .env");
