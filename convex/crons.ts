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
// `crons.cron` is preferred over `crons.daily` per Convex
// guideline §7 — the helper wrappers are being deprecated.
crons.cron(
  "sweep expired workspace invitations",
  "0 3 * * *",
  internal.workspaceInvitations.sweepExpired,
);

// Same sweep for organization invitations (Phase 9.3.4). Staggered
// by 15 minutes so both crons don't share a wake window.
crons.cron(
  "sweep expired organization invitations",
  "15 3 * * *",
  internal.organizationInvitations.sweepExpired,
);

export default crons;
