import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

/**
 * Scheduled maintenance jobs. Convex runs each job at the interval
 * declared here; missed windows simply skip to the next tick.
 *
 * Add jobs sparingly — every cron is a recurring write that shows
 * up in the deployment's usage graph, so favour on-demand cleanup
 * (during a mutation that touches the affected rows) unless the
 * data would otherwise pile up unread.
 */
const crons = cronJobs();

// Purge expired workspace invitations once per day. Without the
// sweep, `listMine` / `listForWorkspace` fill their `.take(N)`
// caps with dead rows and the newest live invites fall off.
crons.daily(
  "sweep expired workspace invitations",
  { hourUTC: 3, minuteUTC: 0 },
  internal.workspaceInvitations.sweepExpired,
);

// Delete expired extension tokens (30-day TTL) so the table doesn't
// accumulate dead rows. Batches + reschedules itself.
crons.cron(
  "purge expired extension tokens",
  "15 3 * * *",
  internal.extension.purgeExpired,
  {},
);

// Drop notifications older than 90 days. Batches + reschedules itself.
crons.cron(
  "purge old notifications",
  "30 3 * * *",
  internal.notifications.purgeOld,
  {},
);

// Delete claims whose mark left their document over a day ago.
// Pages through the table + reschedules itself.
crons.cron("sweep orphan claims", "45 3 * * *", internal.claims.sweepOrphans, {});

// Drop live-cursor rows idle for a day. Batches + reschedules itself.
crons.cron("purge stale cursors", "0 4 * * *", internal.presence.purgeCursors, {});

// Pending credit-pack orders older than a day become expired.
crons.cron("expire payment orders", "15 4 * * *", internal.credits.expireOrders, {});

export default crons;
