/**
 * Meko connection tooling.
 *
 *   pnpm meko:check    verify the token, list datapacks, exercise a round trip
 *   pnpm meko:setup    create the datapacks FinCrew needs and print the env block
 *
 * Both talk to the same MCP endpoint the gateway uses, so a pass here means the
 * gateway will work — and a failure names the step that failed rather than
 * leaving a silent fallback to the local store.
 */
// Loads the repo-root .env as well as any app-local one.
import "../lib/env.js";
import { getDb } from "../db/index.js";
import { getMekoClient, mekoConfigFromEnv, MekoError, type MekoDatapack } from "../services/meko.js";
import { memoryText } from "../services/meko.js";

const RESET = "\u001b[0m";
const BOLD = "\u001b[1m";
const DIM = "\u001b[2m";
const GREEN = "\u001b[32m";
const RED = "\u001b[31m";
const YELLOW = "\u001b[33m";

const ok = (text: string) => console.log(`  ${GREEN}✓${RESET} ${text}`);
const bad = (text: string) => console.log(`  ${RED}✗${RESET} ${text}`);
const warn = (text: string) => console.log(`  ${YELLOW}!${RESET} ${text}`);
const note = (text: string) => console.log(`    ${DIM}${text}${RESET}`);
const head = (text: string) => console.log(`\n${BOLD}${text}${RESET}`);

/**
 * Confirms the token belongs to the account the operator intended.
 *
 * Set MEKO_EXPECTED_ACCOUNT to the owner email. With two Meko accounts in play,
 * this is the difference between seeding the right workspace and quietly
 * writing a company's finance memory into the wrong one.
 */
async function verifyAccount(
  client: NonNullable<ReturnType<typeof getMekoClient>>,
): Promise<{ matched: boolean | null; emails: string[]; userId: string | null }> {
  const expected = process.env.MEKO_EXPECTED_ACCOUNT?.trim().toLowerCase();
  const who = await client.whoami();

  if (who.user_id) ok(`account user id ${who.user_id}`);
  else warn("could not resolve the account user id");

  if (who.emails.length > 0) ok(`owner email ${who.emails.join(", ")}`);
  else note("no owned datapack yet, so the account email is not visible");

  if (!expected) {
    note("MEKO_EXPECTED_ACCOUNT is not set — add it to .env to guard against");
    note("pointing the gateway at the wrong Meko account.");
    return { matched: null, emails: who.emails, userId: who.user_id };
  }

  if (who.emails.length === 0) {
    warn(`cannot confirm this is ${expected} until the account owns a datapack`);
    return { matched: null, emails: who.emails, userId: who.user_id };
  }

  const matched = who.emails.some((email) => email.toLowerCase() === expected);
  if (matched) ok(`this token belongs to ${expected}`);
  else bad(`expected ${expected} but this token owns datapacks for ${who.emails.join(", ")}`);
  return { matched, emails: who.emails, userId: who.user_id };
}

/** Scopes FinCrew wants a datapack for, derived from the seeded group. */
async function requiredScopes(): Promise<Array<{ key: string; name: string; why: string }>> {
  const scopes: Array<{ key: string; name: string; why: string }> = [
    { key: "group", name: "fincrew-group", why: "facts every company may read" },
  ];
  try {
    const db = await getDb();
    const entities = await db.all<{ id: string; name: string }>(
      "SELECT id, name FROM entity ORDER BY id",
    );
    for (const entity of entities) {
      scopes.push({
        key: entity.id,
        name: `fincrew-${entity.id.replace(/^ent_/, "")}`,
        why: `${entity.name} only`,
      });
    }
    const roles = await db.all<{ scope_id: string }>(
      "SELECT DISTINCT scope_id FROM context_item WHERE scope = 'role'",
    );
    for (const role of roles) {
      scopes.push({
        key: `role:${role.scope_id}`,
        name: `fincrew-role-${role.scope_id}`,
        why: `role-locked ${role.scope_id} data`,
      });
    }
  } catch {
    note("database not readable, falling back to the demo's scope names");
    for (const id of ["ent_motors", "ent_scooter"]) {
      scopes.push({ key: id, name: `fincrew-${id.replace("ent_", "")}`, why: "company scope" });
    }
    scopes.push({ key: "role:payroll", name: "fincrew-role-payroll", why: "role-locked payroll" });
  }
  return scopes;
}

function datapackLabel(pack: MekoDatapack): string {
  return `${pack.datapack_name ?? "?"}  ${DIM}${pack.datapack_id ?? "?"}${RESET}`;
}

async function check(): Promise<number> {
  head("1. Configuration");
  const config = mekoConfigFromEnv();
  if (!config) {
    bad("MEKO_API_KEY is not set, so FinCrew is using the local context store.");
    note("Set MEKO_API_KEY in .env, then run this again. See docs/MEKO.md.");
    return 1;
  }
  ok(`endpoint ${config.url}`);
  ok(`API key present (${config.apiKey.length} chars, value not printed)`);
  ok(`agent id ${config.agentId}`);
  if (Object.keys(config.datapacks).length === 0) {
    warn("MEKO_DATAPACKS is empty — no scope is mapped to a datapack yet.");
    note("Run `pnpm meko:setup` to create them and print the env block.");
  } else {
    for (const [scope, id] of Object.entries(config.datapacks)) {
      ok(`scope "${scope}" -> ${id}`);
    }
  }

  const client = getMekoClient();
  if (!client) {
    bad("client could not be constructed");
    return 1;
  }

  head("2. Handshake and tools");
  let tools: string[] = [];
  try {
    tools = await client.listTools();
    ok(`connected · ${tools.length} tools available`);
  } catch (err) {
    bad(`could not reach Meko: ${(err as Error).message}`);
    note("A 401 means the token is stale or belongs to another account.");
    return 1;
  }
  for (const needed of ["conversation_create", "memory_add", "memory_search", "datapack_list"]) {
    if (tools.includes(needed)) ok(`tool ${needed}`);
    else bad(`tool ${needed} is missing — this build expects it`);
  }

  head("3. Account this token belongs to");
  const identity = await verifyAccount(client);
  if (identity.matched === false) {
    head("Result");
    console.log(`  ${RED}Wrong account. Nothing was written.${RESET}`);
    console.log(`  ${DIM}Use a token minted by the account in MEKO_EXPECTED_ACCOUNT.${RESET}`);
    return 1;
  }

  head("4. Datapacks visible to this token");
  let packs: MekoDatapack[] = [];
  try {
    packs = await client.listDatapacks();
    if (packs.length === 0) warn("none — create one with `pnpm meko:setup`");
    for (const pack of packs) {
      console.log(`  · ${datapackLabel(pack)}  ${DIM}${pack.grant ?? ""}${RESET}`);
    }
  } catch (err) {
    bad(`datapack_list failed: ${(err as Error).message}`);
    return 1;
  }

  head("5. Scope coverage");
  const scopes = await requiredScopes();
  const byId = new Set(packs.map((pack) => pack.datapack_id));
  let missing = 0;
  for (const scope of scopes) {
    const mapped = config.datapacks[scope.key];
    if (!mapped) {
      warn(`${scope.key} — not mapped (${scope.why}); local store only`);
      missing++;
    } else if (!byId.has(mapped)) {
      bad(`${scope.key} — mapped to ${mapped}, which this token cannot see`);
      missing++;
    } else {
      ok(`${scope.key} — ${mapped}`);
    }
  }

  head("6. Round trip");
  const groupPack = client.datapackFor("group");
  if (!groupPack) {
    warn("no group datapack mapped, skipping the write/read test");
  } else {
    const marker = `fincrew-check-${Date.now()}`;
    try {
      const written = await client.addMemory({
        scopeKey: "group",
        text: `Connectivity check ${marker}: FinCrew can write to this datapack.`,
        metadata: { fincrew_kind: "memory", fincrew_scope: "group", fincrew_check: marker },
      });
      if (written) ok(`memory_add wrote into ${written.datapack}`);
      const found = await client.searchMemories({
        scopeKeys: ["group"],
        query: `Connectivity check ${marker}`,
        limit: 5,
      });
      const hit = found.find((row) => memoryText(row).includes(marker));
      if (hit) ok("memory_search read it back");
      else
        warn(
          "memory_search did not return it yet — Meko indexes asynchronously, so retry in a moment",
        );
    } catch (err) {
      bad(`round trip failed: ${(err as Error).message}`);
      return 1;
    }
  }

  head("Result");
  if (missing === 0) {
    console.log(`  ${GREEN}Meko is connected and every scope has a datapack.${RESET}`);
    console.log(`  ${DIM}Start the gateway and /api/health will report context_store: meko.${RESET}`);
    return 0;
  }
  console.log(
    `  ${YELLOW}Connected, but ${missing} scope(s) are unmapped and stay local.${RESET}`,
  );
  console.log(`  ${DIM}Run \`pnpm meko:setup\` to create and map them.${RESET}`);
  return 0;
}

async function setup(): Promise<number> {
  const config = mekoConfigFromEnv();
  if (!config) {
    bad("MEKO_API_KEY is not set. Add it to .env first — see docs/MEKO.md.");
    return 1;
  }
  const client = getMekoClient();
  if (!client) return 1;

  head("Datapacks FinCrew needs");
  const scopes = await requiredScopes();
  for (const scope of scopes) console.log(`  · ${scope.name}  ${DIM}${scope.why}${RESET}`);

  head("Account this token belongs to");
  let identity: Awaited<ReturnType<typeof verifyAccount>>;
  try {
    identity = await verifyAccount(client);
  } catch (err) {
    bad(`could not reach Meko: ${(err as Error).message}`);
    note("A 401 means the token is stale or belongs to another account.");
    return 1;
  }
  if (identity.matched === false) {
    bad("Refusing to create datapacks in an account you did not name.");
    note("Fix MEKO_API_KEY or MEKO_EXPECTED_ACCOUNT, then run this again.");
    return 1;
  }

  head("Reconciling with what already exists");
  let existing: MekoDatapack[] = [];
  try {
    existing = await client.listDatapacks();
  } catch (err) {
    bad(`could not list datapacks: ${(err as Error).message}`);
    return 1;
  }
  if (existing.length === 0) note("account is empty — every datapack below will be created");
  const byName = new Map(
    existing
      .filter((pack) => pack.datapack_name && pack.datapack_id)
      .map((pack) => [pack.datapack_name as string, pack.datapack_id as string]),
  );

  const mapping: Record<string, string> = {};
  let identityConfirmed = identity.matched === true;

  for (const scope of scopes) {
    // On an empty account the owner email only becomes visible after the first
    // datapack exists, so confirm it then — before creating the rest.
    if (!identityConfirmed && Object.keys(mapping).length === 1) {
      const recheck = await client.whoami();
      const expected = process.env.MEKO_EXPECTED_ACCOUNT?.trim().toLowerCase();
      if (expected && recheck.emails.length > 0) {
        if (recheck.emails.some((email) => email.toLowerCase() === expected)) {
          ok(`confirmed: datapacks are being created in ${expected}`);
          identityConfirmed = true;
        } else {
          bad(`these datapacks landed in ${recheck.emails.join(", ")}, not ${expected}`);
          note(`Stopping. Remove the stray datapack in Meko, then re-run with the right token.`);
          return 1;
        }
      } else {
        identityConfirmed = true;
      }
    }

    const found = byName.get(scope.name);
    if (found) {
      ok(`${scope.name} exists`);
      mapping[scope.key] = found;
      continue;
    }
    try {
      const created = await client.createDatapack(scope.name);
      const id = created?.datapack_id;
      if (id) {
        ok(`created ${scope.name}`);
        mapping[scope.key] = id;
      } else {
        bad(`datapack_create returned no id for ${scope.name}`);
      }
    } catch (err) {
      const message = (err as Error).message;
      bad(`could not create ${scope.name}: ${message}`);
      if (err instanceof MekoError && /quota|limit|plan/i.test(message)) {
        note("Your plan may cap datapacks. Map the scopes you have and leave the rest local.");
      }
    }
  }

  head("Add this to your .env");
  console.log(`MEKO_API_KEY=${DIM}(keep the value you already set)${RESET}`);
  console.log(`MEKO_MCP_URL=${config.url}`);
  console.log(`MEKO_AGENT_ID=${config.agentId}`);
  console.log(`MEKO_DATAPACKS=${JSON.stringify(mapping)}`);
  if (identity.emails[0]) console.log(`MEKO_EXPECTED_ACCOUNT=${identity.emails[0]}`);
  if (mapping.group) console.log(`MEKO_DEFAULT_DATAPACK=${mapping.group}`);
  console.log(`\n${DIM}Then run \`pnpm meko:check\` to verify the round trip.${RESET}`);
  return 0;
}

const command = process.argv[2] ?? "check";
const run = command === "setup" ? setup : check;

run()
  .then(async (code) => {
    try {
      await (await getDb()).close();
    } catch {
      /* the database is optional for these commands */
    }
    process.exit(code);
  })
  .catch((err) => {
    console.error(`\n${RED}unexpected failure:${RESET} ${(err as Error).message}`);
    process.exit(1);
  });
