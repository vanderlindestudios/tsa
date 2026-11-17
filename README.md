# Vanderlinde AutoRank API

A standalone Render web service. It contains only the Roblox group promotion API; no Discord bot, whitelist database, or other Vanderlinde systems.

## Render settings

- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Root directory: leave blank
- Health check path: `/`

## Environment variables

- `ROBLOX_API_KEY`: Roblox Open Cloud API key with group membership read, group role read, and group role write permissions for the configured groups.
- `AUTORANK_GROUP_IDS`: comma-separated group IDs allowed to receive promotion requests, e.g. `34529944,12345678`.
- `AUTORANK_API_SECRET`: long random secret shared with the Roblox server script.
- `PORT`: supplied automatically by Render; optional locally.

## Endpoint

`POST /autorank/complete`

Headers:

- `Content-Type: application/json`
- `x-autorank-key: <AUTORANK_API_SECRET>`

JSON body:

```json
{
  "userId": 123456789,
  "groupId": 34529944,
  "maxRoleId": 12
}
```

`maxRoleId` is retained for compatibility with the existing Roblox script and represents the maximum numeric group rank allowed. The API promotes the member to the next available role above their current rank, without exceeding this value. A member already at or above the limit is left unchanged.

The API also accepts extra fields such as `gameId` and `system` without using them, so an older request body can still be sent. No whitelist or system-name lookup is performed.
