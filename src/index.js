require("dotenv").config();

const express = require("express");
const rateLimit = require("express-rate-limit");
const crypto = require("node:crypto");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const ROBLOX_API_KEY = (process.env.ROBLOX_API_KEY || "").trim();
const AUTORANK_API_SECRET = (process.env.AUTORANK_API_SECRET || "").trim();
const ALLOWED_GROUP_IDS = new Set(
  (process.env.AUTORANK_GROUP_IDS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
);

const autorankLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false
});

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function numericId(value) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/(\d+)\/?$/);
  return match ? Number.parseInt(match[1], 10) : null;
}

async function robloxRequest(path, options = {}) {
  if (!ROBLOX_API_KEY) throw new Error("ROBLOX_API_KEY_NOT_CONFIGURED");

  const response = await fetch(`https://apis.roblox.com${path}`, {
    ...options,
    headers: {
      "x-api-key": ROBLOX_API_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(15000)
  });

  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }

  if (!response.ok) {
    const error = new Error(`ROBLOX_HTTP_${response.status}`);
    error.status = response.status;
    error.details = data;
    throw error;
  }

  return data;
}

async function getMembership(groupId, userId) {
  const filter = encodeURIComponent(`user == 'users/${userId}'`);
  const data = await robloxRequest(
    `/cloud/v2/groups/${groupId}/memberships?maxPageSize=10&filter=${filter}`
  );

  const membership = data.groupMemberships?.[0];
  if (!membership?.path) return null;

  const membershipId = membership.path.split("/").pop();
  const currentRoleId = numericId(membership.role);

  if (!membershipId || !currentRoleId) {
    throw new Error("MEMBERSHIP_ROLE_NOT_FOUND");
  }

  return { membershipId, currentRoleId };
}

async function getAllRoles(groupId) {
  const roles = [];
  let pageToken = null;
  let pageCount = 0;

  do {
    const params = new URLSearchParams({ maxPageSize: "20" });
    if (pageToken) params.set("pageToken", pageToken);

    const data = await robloxRequest(
      `/cloud/v2/groups/${groupId}/roles?${params.toString()}`
    );

    if (Array.isArray(data.groupRoles)) roles.push(...data.groupRoles);
    pageToken = data.nextPageToken || null;
    pageCount += 1;

    if (pageCount > 100) throw new Error("ROLE_PAGINATION_LIMIT");
  } while (pageToken);

  return roles
    .map((role) => ({
      id: numericId(role.id || role.path),
      rank: Number(role.rank),
      name: role.displayName || "Unknown"
    }))
    .filter((role) => Number.isSafeInteger(role.id) && Number.isInteger(role.rank))
    .sort((a, b) => a.rank - b.rank);
}

app.get("/", (_req, res) => {
  res.json({ status: "online", service: "Vanderlinde AutoRank API" });
});

app.post("/autorank/complete", autorankLimiter, async (req, res) => {
  if (!AUTORANK_API_SECRET || !safeEqual(req.get("x-autorank-key"), AUTORANK_API_SECRET)) {
    return res.status(401).json({ success: false, changed: false, reason: "UNAUTHORIZED" });
  }

  const userId = Number(req.body?.userId);
  const groupId = Number(req.body?.groupId);
  const maxRank = Number(req.body?.maxRoleId);

  if (!Number.isSafeInteger(userId) || userId <= 0 ||
      !Number.isSafeInteger(groupId) || groupId <= 0 ||
      !Number.isInteger(maxRank) || maxRank < 1 || maxRank > 255) {
    return res.status(400).json({ success: false, changed: false, reason: "INVALID_PARAMS" });
  }

  if (!ALLOWED_GROUP_IDS.has(String(groupId))) {
    return res.status(403).json({ success: false, changed: false, reason: "GROUP_NOT_ALLOWED" });
  }

  try {
    const membership = await getMembership(groupId, userId);
    if (!membership) {
      return res.status(404).json({ success: false, changed: false, reason: "NOT_IN_GROUP" });
    }

    const roles = await getAllRoles(groupId);
    const currentRole = roles.find((role) => role.id === membership.currentRoleId);

    if (!currentRole) {
      return res.status(502).json({ success: false, changed: false, reason: "CURRENT_ROLE_NOT_FOUND" });
    }

    if (currentRole.rank >= maxRank) {
      return res.status(200).json({
        success: true,
        changed: false,
        reason: "MAX_RANK_REACHED",
        currentRole,
        maxRank
      });
    }

    const nextRole = roles.find((role) => role.rank > currentRole.rank && role.rank <= maxRank);
    if (!nextRole) {
      return res.status(200).json({
        success: true,
        changed: false,
        reason: "NO_NEXT_ROLE",
        currentRole,
        maxRank
      });
    }

    const membershipPath = `/cloud/v2/groups/${groupId}/memberships/${membership.membershipId}`;
    const newRolePath = `groups/${groupId}/roles/${nextRole.id}`;
    const oldRolePath = `groups/${groupId}/roles/${currentRole.id}`;

    await robloxRequest(`${membershipPath}:assignRole`, {
      method: "POST",
      body: JSON.stringify({ role: newRolePath })
    });

    try {
      await robloxRequest(`${membershipPath}:unassignRole`, {
        method: "POST",
        body: JSON.stringify({ role: oldRolePath })
      });
    } catch (error) {
      console.error("New role assigned but old role could not be unassigned:", error.message);
      return res.status(200).json({
        success: true,
        changed: true,
        warning: "OLD_ROLE_NOT_REMOVED",
        oldRole: currentRole,
        newRole: nextRole,
        maxRank
      });
    }

    console.log(`[AUTORANK] ${userId} | Group ${groupId} | ${currentRole.rank} -> ${nextRole.rank}`);
    return res.json({
      success: true,
      changed: true,
      reason: "SUCCESS",
      oldRole: currentRole,
      newRole: nextRole,
      maxRank
    });
  } catch (error) {
    console.error("AutoRank error:", error.message, error.details || "");
    const status = error.status === 401 || error.status === 403 ? 502 : 500;
    return res.status(status).json({
      success: false,
      changed: false,
      reason: error.message || "INTERNAL_ERROR"
    });
  }
});

app.use((error, _req, res, _next) => {
  console.error("Request error:", error.message);
  res.status(400).json({ success: false, changed: false, reason: "INVALID_JSON" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[AUTORANK] API listening on port ${PORT}`);
  if (!ROBLOX_API_KEY) console.warn("[AUTORANK] ROBLOX_API_KEY is missing.");
  if (!AUTORANK_API_SECRET) console.warn("[AUTORANK] AUTORANK_API_SECRET is missing.");
  if (ALLOWED_GROUP_IDS.size === 0) console.warn("[AUTORANK] AUTORANK_GROUP_IDS is empty.");
});
