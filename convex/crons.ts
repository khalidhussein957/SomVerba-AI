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

export default crons;
