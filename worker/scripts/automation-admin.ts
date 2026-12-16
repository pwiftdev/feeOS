// Operator tool for permanent automations. Never prints key material.
//
//   node --no-addons scripts/automation-admin.ts list
//   node --no-addons scripts/automation-admin.ts audit [mint]
//   node --no-addons scripts/automation-admin.ts unblock|pause|resume|retry <mint> --reason "..."
//   node --no-addons scripts/automation-admin.ts archive <mint>        (cancelled + refunded only)
//   node --no-addons scripts/automation-admin.ts sending on|off --reason "..."   (global kill switch)
//
// Uses FEEOS_ADMIN_DATABASE_URL or DATABASE_URL. The actor defaults to $USER; override with --actor.
import { userInfo } from "node:os";
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import { databasePool } from "../src/api/database-config.ts";
import { automationAdmin, type AdminAction } from "../src/automation/admin.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { actor: { type: "string" }, reason: { type: "string" } },
});
const [command, target] = positionals;
const actor = `operator:${values.actor ?? process.env.USER ?? userInfo().username}`;
const usage = "Usage: automation-admin list | audit [mint] | unblock|pause|resume|retry|archive <mint> | sending on|off";

function mint(value: string | undefined) {
  try {
    if (value && new PublicKey(value).toBase58() === value) return value;
  } catch {
    // Reported below.
  }
  throw new Error(`A base58 mint address is required. ${usage}`);
}

const databaseUrl = process.env.FEEOS_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Set FEEOS_ADMIN_DATABASE_URL or DATABASE_URL");
  process.exit(1);
}
const pool = databasePool(databaseUrl, process.env.FEEOS_DATABASE_CA, !!process.env.DYNO || process.env.NODE_ENV === "production");
const admin = automationAdmin(pool);
try {
  if (command === "list") {
    console.log(JSON.stringify(await admin.list(), null, 2));
  } else if (command === "audit") {
    console.log(JSON.stringify(await admin.audit(target ? mint(target) : undefined), null, 2));
  } else if (command === "sending" && (target === "on" || target === "off")) {
    await admin.killSwitch(target === "on", actor, values.reason);
    console.log(`Automation sending is now ${target}`);
  } else if (command === "archive") {
    const done = await admin.archive(mint(target), actor);
    console.log(done ? "Archived" : "Only cancelled and refunded deployments can be archived");
    if (!done) process.exitCode = 2;
  } else if (["unblock", "pause", "resume", "retry"].includes(command ?? "")) {
    const done = await admin.apply(command as AdminAction, mint(target), actor, values.reason);
    console.log(done ? `${command}: done` : `${command}: no matching deployment in a state that allows it`);
    if (!done) process.exitCode = 2;
  } else {
    console.error(usage);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Automation admin failed");
  process.exitCode = 1;
} finally {
  await pool.end();
}
