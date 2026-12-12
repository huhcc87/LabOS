import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Raise an alert when a sensor stops reporting.
crons.interval("sensor offline check", { minutes: 5 }, internal.iot.checkOffline, {});
// Lab meeting and action-item reminders.
crons.interval("meeting reminders", { minutes: 5 }, internal.meetings.sendReminders, {});
// Instrument booking reminders (every 2 days per booking that asked for them).
crons.interval("booking reminders", { hours: 1 }, internal.instrumentBooking.sendReminders, {});
// Free instrument slots nobody checked in to.
crons.interval("booking no-shows", { minutes: 5 }, internal.bookingQueue.releaseNoShows, {});
// Samples that should be back in the freezer by now.
crons.interval("samples due back", { minutes: 15 }, internal.sampleCheckout.chaseLate, {});
// Alert rules: low stock, expiry, calibration.
crons.interval("alert rules", { minutes: 15 }, internal.alertRules.run, {});
crons.daily("alert summary emails", { hourUTC: 11, minuteUTC: 0 }, internal.alertRules.digest, {});
// Weekly and monthly copies of each lab's records
crons.daily("record copies", { hourUTC: 7, minuteUTC: 0 }, internal.backups.run, {});
// Drop expired sign-in sessions and old rate-limit counters.
crons.interval("security cleanup", { hours: 6 }, internal.security.cleanup, {});
// Trial-ending, renewal and payment-due reminders to each lab's PI.
crons.interval("plan reminders", { hours: 24 }, internal.subscriptions.sendRenewalReminders, {});
// Repeat orders: request the next copy of each recurring item when it is due.
crons.interval("repeat orders", { hours: 6 }, internal.repeatOrders.orderDue, {});
crons.interval("plan usage warnings", { hours: 24 }, internal.subscriptions.sendUsageWarnings, {});
crons.interval("plan changes at renewal", { hours: 24 }, internal.subscriptionOps.applyScheduledChanges, {});
crons.interval("plan alerts for super admins", { hours: 24 }, internal.subscriptionOps.alertSuperAdmins, {});
export default crons;
