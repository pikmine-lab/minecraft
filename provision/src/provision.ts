#!/usr/bin/env tsx
/**
 * Idempotent provisioner: reconciles Dokploy against src/specs.ts.
 *
 *   nr plan        # show the gap, change nothing
 *   nr provision   # apply
 *
 * Safe to re-run: every step reads the current state first and acts only on a
 * real difference. Nothing is ever deleted, so removing a server from the spec
 * leaves it running rather than dropping a world.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compose, findEnvironment, projects, type ComposeRef, type Project } from "./dokploy.js";
import { optional } from "./env.js";
import { PROJECT, SERVERS, type ServerSpec } from "./specs.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes("--dry-run");
const only = ARGS.find((a) => !a.startsWith("-"));

let changes = 0;
const created = (what: string) => { changes++; console.log(`  + created   ${what}`); };
const updated = (what: string, why: string) => { changes++; console.log(`  ~ updated   ${what}  (${why})`); };
const same = (what: string) => console.log(`  = unchanged ${what}`);
const planned = (what: string, action: string) => { changes++; console.log(`  ! would ${action}: ${what}`); };

/**
 * Resolves everything a stack needs from `.env`, or explains what is missing.
 *
 * Checked for all servers before the first write, so a half-filled `.env` stops
 * the run with a list instead of leaving one server deployed and the next one
 * refusing. That is the human step this tool cannot take on its own.
 */
function resolveEnv(spec: ServerSpec): { env: string; missing: string[] } {
  const missing: string[] = [];
  const lines: string[] = [];

  for (const [variable, key] of Object.entries(spec.env)) {
    const value = optional(key);
    if (!value) missing.push(key);
    else lines.push(`${variable}=${value}`);
  }

  if (spec.whitelist) {
    // Operators first, then visitors, deduplicated while keeping the order so a
    // diff against Dokploy stays readable. Guests may legitimately be empty;
    // the operators alone already make a closed server.
    const names = [...optional(spec.whitelist.opsFrom).split(","), ...optional(spec.whitelist.guestsFrom).split(",")]
      .map((n) => n.trim())
      .filter(Boolean);
    const unique = [...new Set(names)];
    if (unique.length === 0) missing.push(spec.whitelist.opsFrom);
    else lines.push(`${spec.whitelist.fills}=${unique.join(",")}`);
  }

  return { env: lines.join("\n"), missing };
}

async function ensureProject(): Promise<Project | null> {
  const existing = (await projects.all()).find((p) => p.name === PROJECT.name);
  if (existing) { same(`project ${PROJECT.name}`); return existing; }
  if (DRY_RUN) { planned(`project ${PROJECT.name}`, "create"); return null; }
  await projects.create(PROJECT.name, PROJECT.description);
  created(`project ${PROJECT.name}`);
  // Re-read: the create response does not carry the child collections.
  return (await projects.all()).find((p) => p.name === PROJECT.name) ?? null;
}

async function ensureCompose(spec: ServerSpec, refs: ComposeRef[], environmentId: string) {
  // Normalised to LF: git checks this file out with CRLF on Windows, and
  // sending it as-is would make every run see a difference against what the
  // previous one stored, redeploying the server for nothing.
  const wantedFile = readFileSync(join(ROOT, spec.composeFile), "utf8").replace(/\r\n/g, "\n");
  const { env: wantedEnv } = resolveEnv(spec);

  const ref = refs.find((c) => c.name === spec.name);

  if (!ref) {
    if (DRY_RUN) return planned(`compose ${spec.name}`, "create, upload and deploy");
    const c = await compose.create({
      name: spec.name,
      description: spec.description,
      environmentId,
      // Not "stack": in swarm mode `depends_on` is ignored, which would let the
      // server start before the one-shot that writes BlueMap's config.
      composeType: "docker-compose",
    });
    await compose.update({ composeId: c.composeId, sourceType: "raw", composeFile: wantedFile, env: wantedEnv });
    await compose.deploy(c.composeId);
    return created(`compose ${spec.name} (deployment queued)`);
  }

  const current = await compose.one(ref.composeId);
  const fileDrift = current.composeFile.trim() !== wantedFile.trim();
  const sourceDrift = current.sourceType !== "raw";
  // Compare as sets of lines: Dokploy may reorder or reformat.
  const norm = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).sort().join("\n");
  const envDrift = norm(current.env ?? "") !== norm(wantedEnv);

  // A compose can exist without ever having been deployed, typically when a
  // previous run failed between creation and deployment. Without this the
  // reconciler would call it conforming and never bring it up.
  const status = ref.composeStatus ?? "";
  const neverDeployed = !["done", "running"].includes(status);

  if (fileDrift || sourceDrift || envDrift) {
    const why = [fileDrift && "compose file", envDrift && "environment", sourceDrift && "sourceType"]
      .filter(Boolean).join(" + ");
    if (DRY_RUN) return planned(`compose ${spec.name}`, `update ${why} and redeploy`);
    await compose.update({ composeId: ref.composeId, sourceType: "raw", composeFile: wantedFile, env: wantedEnv });
    await compose.deploy(ref.composeId);
    return updated(`compose ${spec.name}`, `${why} changed, redeployed`);
  }

  if (neverDeployed) {
    if (DRY_RUN) return planned(`compose ${spec.name}`, `deploy (status "${status || "unknown"}")`);
    await compose.deploy(ref.composeId);
    return updated(`compose ${spec.name}`, `status was "${status || "unknown"}", deployment queued`);
  }

  same(`compose ${spec.name} (${status})`);
}

const wanted = only ? SERVERS.filter((s) => s.name === only) : SERVERS;
if (only && wanted.length === 0) {
  console.error(`No server named '${only}'. Known: ${SERVERS.map((s) => s.name).join(", ")}`);
  process.exit(1);
}

// Preconditions before the first write, so a missing value never leaves half a
// project deployed.
const missing = wanted.flatMap((s) => resolveEnv(s).missing);
if (missing.length) {
  console.error(
    `Missing in .env: ${[...new Set(missing)].join(", ")}\n` +
    "Copy .env.example to .env and fill those in. Nothing was changed.",
  );
  process.exit(1);
}

console.log(DRY_RUN ? "Plan (nothing will be changed)" : "Provisioning");
console.log(`\n${PROJECT.name}`);

const project = await ensureProject();
if (project) {
  const env = findEnvironment(project);
  for (const spec of wanted) await ensureCompose(spec, env.compose ?? [], env.environmentId);
} else {
  for (const spec of wanted) planned(`compose ${spec.name}`, "create");
}

console.log(
  changes === 0
    ? "\nServers match the spec."
    : DRY_RUN
      ? `\n${changes} difference(s). Run \`nr provision\` to apply.`
      : `\n${changes} change(s) applied.`,
);
