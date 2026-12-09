/**
 * Custom password authentication — no OAuth, no rotating secrets.
 * Uses bcryptjs for hashing + a sessions table for token storage.
 */
import { action, mutation, query, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { api, internal } from "./_generated/api";
import { passwordProblem } from "./security";
import { openSecret, sha256Hex } from "./cryptoSecrets";

const MIN = 60_000;

// ── Token helpers ─────────────────────────────────────────────────────────
function generateToken(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 64);
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.charAt(0)}***@${domain}`;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours (hardened)

// ── Lockout: 5 failed attempts → 30 min lock ──────────────────────────────
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * MIN;

/** Counts one failed sign-in (wrong password or wrong 2FA code). A lock that has run out
 *  starts a fresh count, so one wrong try after a lockout doesn't lock for another 30 min. */
export function nextFailedLogin(
  user: { failed_login_attempts?: number; locked_until?: number },
  now: number,
): { attempts: number; locked_until: number | undefined } {
  const lockOver = user.locked_until != null && user.locked_until <= now;
  const attempts = (lockOver ? 0 : user.failed_login_attempts ?? 0) + 1;
  return { attempts, locked_until: attempts >= MAX_ATTEMPTS ? now + LOCKOUT_MS : undefined };
}

// ── Register ─────────────────────────────────────────────────────────────
export const register = action({
  args: {
    email: v.string(),
    password: v.string(),
    full_name: v.string(),
    role: v.optional(v.string()),
  },
  // `role` is accepted for backward compatibility but ignored: self-sign-up must never pick its own role.
  handler: async (ctx, { email, password, full_name }): Promise<{ token: string; user_id: string }> => {
    const normalizedEmail = email.trim().toLowerCase();
    await ctx.runMutation(internal.security.rateLimit, { key: `register:${normalizedEmail}`, max: 5, window_ms: 60 * MIN });
    await ctx.runMutation(internal.security.rateLimit, { key: "register:all", max: 60, window_ms: 60 * MIN });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new ConvexError("Invalid email format");
    const problem = passwordProblem(password, normalizedEmail, full_name);
    if (problem) throw new ConvexError(problem);
    if (full_name.trim().length < 2) throw new ConvexError("Name must be at least 2 characters");
    const bcrypt = await import("bcryptjs");
    const hashed_password = await bcrypt.hash(password, 12);
    const token = generateToken();

    const result = await ctx.runMutation(internal.customAuth.createUserAndSession, {
      email: normalizedEmail,
      hashed_password,
      full_name,
      role: "staff",
      token,
      expires_at: Date.now() + SESSION_TTL_MS,
    });

    return result;
  },
});

// ── Login ─────────────────────────────────────────────────────────────────
export const login = action({
  args: { email: v.string(), password: v.string(), totp_code: v.optional(v.string()) },
  handler: async (ctx, { email, password, totp_code }): Promise<{ token: string; user: Record<string, any>; totp_required?: boolean }> => {
    await ctx.runMutation(internal.security.rateLimit, { key: `login:${email.trim().toLowerCase()}`, max: 10, window_ms: 15 * MIN });
    const bcrypt = await import("bcryptjs");

    const user = await ctx.runQuery(internal.customAuth.getUserByEmail, { email });
    if (!user) throw new ConvexError("Invalid email or password");
    if (!user.is_active) throw new ConvexError("Account is disabled");

    // Account lockout check (see nextFailedLogin)
    if (user.failed_login_attempts >= MAX_ATTEMPTS && user.locked_until && user.locked_until > Date.now()) {
      const minutes = Math.ceil((user.locked_until - Date.now()) / 60000);
      await ctx.runMutation(internal.customAuth.logSecurityEvent, {
        user_id: user._id,
        action: "LOGIN_BLOCKED_LOCKED",
        severity: "HIGH",
        details: `Blocked login attempt for locked account ${maskEmail(email)} (${minutes}min remaining)`,
      });
      throw new ConvexError(`Account locked. Try again in ${minutes} minute(s).`);
    }

    const valid = await bcrypt.compare(password, user.hashed_password);
    if (!valid) {
      const { attempts, locked_until } = nextFailedLogin(user, Date.now());
      const locked = locked_until !== undefined;
      await ctx.runMutation(internal.customAuth.trackFailedLogin, { user_id: user._id, attempts, locked_until });
      await ctx.runMutation(internal.customAuth.logSecurityEvent, {
        user_id: user._id,
        action: locked ? "ACCOUNT_LOCKED_BRUTE_FORCE" : "LOGIN_FAILED",
        severity: locked ? "HIGH" : "WARN",
        details: `Failed login for ${maskEmail(email)} (attempt ${attempts})`,
      });
      throw new ConvexError("Invalid email or password");
    }

    // 2FA check: if TOTP is enabled, verify the code
    if (user.totp_enabled && user.totp_secret) {
      if (!totp_code) {
        return { token: "", user: {}, totp_required: true };
      }
      const code = totp_code.trim();
      let ok = false;
      if (/^\d{6}$/.test(code)) {
        const { verifySync } = await import("otplib");
        ok = verifySync({ secret: await openSecret(user.totp_secret), token: code }).valid;
      } else {
        // Not a 6-digit code: try it as a one-time recovery code.
        ok = await ctx.runMutation(internal.security.consumeRecoveryCode, { user_id: user._id, code });
      }
      if (!ok) {
        // A wrong code counts like a wrong password, so the 6-digit code can't be guessed.
        const { attempts, locked_until } = nextFailedLogin(user, Date.now());
        const locked = locked_until !== undefined;
        await ctx.runMutation(internal.customAuth.trackFailedLogin, { user_id: user._id, attempts, locked_until });
        await ctx.runMutation(internal.customAuth.logSecurityEvent, {
          user_id: user._id,
          action: locked ? "ACCOUNT_LOCKED_BRUTE_FORCE" : "LOGIN_FAILED_2FA",
          severity: locked ? "HIGH" : "WARN",
          details: `Wrong two-factor code for ${maskEmail(email)} (attempt ${attempts})`,
        });
        throw new ConvexError("Invalid two-factor code");
      }
    }

    // Reset failed attempts on successful login
    if (user.failed_login_attempts > 0) {
      await ctx.runMutation(internal.customAuth.trackFailedLogin, {
        user_id: user._id,
        attempts: 0,
        locked_until: undefined,
      });
    }

    const token = generateToken();
    await ctx.runMutation(internal.customAuth.createSession, {
      user_id: user._id,
      token,
      expires_at: Date.now() + SESSION_TTL_MS,
    });

    await ctx.runMutation(internal.customAuth.logSecurityEvent, {
      user_id: user._id,
      action: "LOGIN_SUCCESS",
      severity: "INFO",
      details: `Successful login for ${maskEmail(email)} (${user.role})`,
    });

    return {
      token,
      user: {
        _id: user._id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        department: user.department,
        avatar_url: user.avatar_url,
      },
    };
  },
});

// ── Logout ───────────────────────────────────────────────────────────────
export const logout = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const hashed = await sha256Hex(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", hashed))
      .first();
    if (session) {
      await ctx.db.insert("audit_logs", {
        lab_id: (await ctx.db.get(session.user_id))?.home_lab_id,
        user_id: session.user_id,
        action: "LOGOUT",
        entity_type: "auth",
        details: "User logged out",
        created_at: Date.now(),
      });
      await ctx.db.delete(session._id);
    }
  },
});

// ── Get current user by token ─────────────────────────────────────────────
export const me = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!token) return null;
    const hashed = await sha256Hex(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", hashed))
      .first();
    if (!session || session.expires_at < Date.now()) return null;
    const user = await ctx.db.get(session.user_id);
    if (!user || !user.is_active) return null;
    const { hashed_password: _h, totp_secret: _t, recovery_codes: _r, ...safeUser } = user;
    return safeUser;
  },
});

// ── Internal mutations (called by actions above) ──────────────────────────
export const getSessionByToken = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const hashed = await sha256Hex(token);
    return await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", hashed))
      .first();
  },
});

export const getUserByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    return await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
  },
});

export const getUserById = internalQuery({
  args: { user_id: v.id("users") },
  handler: async (ctx, { user_id }) => {
    return await ctx.db.get(user_id);
  },
});

/**
 * Operator-only (CLI): set an account's password and clear any lockout.
 * npx convex run customAuth:setPasswordByEmail '{"email":"…","password":"…"}'
 */
export const setPasswordByEmail = internalAction({
  args: { email: v.string(), password: v.string() },
  handler: async (ctx, { email, password }): Promise<string> => {
    if (password.length < 8) throw new ConvexError("Password must be at least 8 characters");
    const user = await ctx.runQuery(internal.customAuth.getUserByEmail, { email: email.trim().toLowerCase() });
    if (!user) throw new ConvexError("No account with that email");
    const bcrypt = await import("bcryptjs");
    const hashed_password = await bcrypt.hash(password, 12);
    await ctx.runMutation(internal.customAuth.storePassword, { user_id: user._id, hashed_password });
    return "Password set and lockout cleared";
  },
});

/**
 * Operator-only (CLI): change an account's role, e.g. make the lab owner an admin.
 * npx convex run customAuth:setRoleByEmail '{"email":"…","role":"admin"}'
 */
export const setRoleByEmail = internalMutation({
  args: {
    email: v.string(),
    role: v.union(v.literal("admin"), v.literal("pi"), v.literal("manager"), v.literal("staff"), v.literal("trainee")),
  },
  handler: async (ctx, { email, role }): Promise<string> => {
    const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase())).first();
    if (!user) throw new ConvexError("No account with that email");
    await ctx.db.patch(user._id, { role, updated_at: Date.now() });
    return `${email} is now ${role}`;
  },
});

export const storePassword = internalMutation({
  args: { user_id: v.id("users"), hashed_password: v.string() },
  handler: async (ctx, { user_id, hashed_password }) => {
    await ctx.db.patch(user_id, { hashed_password, failed_login_attempts: 0, locked_until: undefined, updated_at: Date.now() });
  },
});

export const trackFailedLogin = internalMutation({
  args: {
    user_id: v.id("users"),
    attempts: v.number(),
    locked_until: v.optional(v.number()),
  },
  handler: async (ctx, { user_id, attempts, locked_until }) => {
    await ctx.db.patch(user_id, {
      failed_login_attempts: attempts,
      locked_until,
      updated_at: Date.now(),
    });
  },
});

export const createSession = internalMutation({
  args: {
    user_id: v.id("users"),
    token: v.string(),
    expires_at: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("sessions", {
      user_id: args.user_id,
      token: await sha256Hex(args.token), // only the hash is stored; the browser keeps the real token
      expires_at: args.expires_at,
      created_at: Date.now(),
    });
  },
});

export const createUserAndSession = internalMutation({
  args: {
    email: v.string(),
    hashed_password: v.string(),
    full_name: v.string(),
    role: v.union(
      v.literal("superadmin"), v.literal("admin"), v.literal("pi"),
      v.literal("manager"), v.literal("staff"), v.literal("trainee")
    ),
    token: v.string(),
    expires_at: v.number(),
  },
  handler: async (ctx, args) => {
    // Check unique email
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();
    if (existing) throw new ConvexError("Email already registered");

    const userId = await ctx.db.insert("users", {
      email: args.email,
      hashed_password: args.hashed_password,
      full_name: args.full_name,
      role: args.role,
      is_active: true,
      totp_enabled: false,
      failed_login_attempts: 0,
      created_at: Date.now(),
      updated_at: Date.now(),
    });

    await ctx.db.insert("sessions", {
      user_id: userId,
      token: await sha256Hex(args.token),
      expires_at: args.expires_at,
      created_at: Date.now(),
    });

    return { token: args.token, user_id: userId };
  },
});

// ── Security audit event logging ────────────────────────────────────────
export const logSecurityEvent = internalMutation({
  args: {
    user_id: v.id("users"),
    action: v.string(),
    severity: v.string(),
    details: v.string(),
  },
  handler: async (ctx, { user_id, action, severity, details }) => {
    await ctx.db.insert("audit_logs", {
      lab_id: (await ctx.db.get(user_id))?.home_lab_id,
      user_id,
      action,
      entity_type: "auth",
      details: `[${severity}] ${details}`,
      created_at: Date.now(),
    });
  },
});

// ── Admin: reset another user's password ──────────────────────────────────
export const adminResetPassword = action({
  args: { token: v.string(), target_email: v.string(), new_password: v.string() },
  handler: async (ctx, { token, target_email, new_password }): Promise<{ success: true }> => {
    const problem = passwordProblem(new_password);
    if (problem) throw new ConvexError(problem);

    const session = await ctx.runQuery(internal.customAuth.getSessionByToken, { token });
    if (!session || session.expires_at < Date.now()) throw new ConvexError("Unauthorized");

    const admin = await ctx.runQuery(internal.customAuth.getUserById, { user_id: session.user_id });
    if (!admin || (admin.role !== "admin" && admin.role !== "superadmin")) {
      throw new ConvexError("Admin access required");
    }

    const target = await ctx.runQuery(internal.customAuth.getUserByEmail, { email: target_email.trim().toLowerCase() });
    if (!target) throw new ConvexError("No user found with that email");

    const bcrypt = await import("bcryptjs");
    const hashed_password = await bcrypt.hash(new_password, 12);

    await ctx.runMutation(internal.customAuth.setPasswordAndUnlock, {
      user_id: target._id,
      hashed_password,
    });

    await ctx.runMutation(internal.customAuth.logSecurityEvent, {
      user_id: target._id,
      action: "ADMIN_PASSWORD_RESET",
      severity: "HIGH",
      details: `Admin ${maskEmail(admin.email)} reset password for ${maskEmail(target.email)}`,
    });

    return { success: true };
  },
});

export const setPasswordAndUnlock = internalMutation({
  args: { user_id: v.id("users"), hashed_password: v.string() },
  handler: async (ctx, { user_id, hashed_password }) => {
    await ctx.db.patch(user_id, {
      hashed_password,
      failed_login_attempts: 0,
      locked_until: undefined,
      updated_at: Date.now(),
    });
    // Also clear the per-email login rate limit, so the new password works right away.
    const user = await ctx.db.get(user_id);
    const key = `login:${(user?.email ?? "").trim().toLowerCase()}`;
    const row = await ctx.db.query("rate_limits").withIndex("by_key", (q) => q.eq("key", key)).first();
    if (row) await ctx.db.delete(row._id);
  },
});

// ── Owner recovery: set a password and unlock, from the terminal only ─────
// Internal, so the website cannot call it: only `npx convex run` by whoever controls the
// deployment (./run-local.sh --reset-password). For an owner locked out with no other admin.
export const resetPasswordFromTerminal = internalAction({
  args: { email: v.string(), new_password: v.string() },
  handler: async (ctx, { email, new_password }): Promise<string> => {
    const problem = passwordProblem(new_password);
    if (problem) throw new ConvexError(problem);
    const target = await ctx.runQuery(internal.customAuth.getUserByEmail, { email: email.trim().toLowerCase() });
    if (!target) throw new ConvexError("No user found with that email in this database");
    const bcrypt = await import("bcryptjs");
    await ctx.runMutation(internal.customAuth.setPasswordAndUnlock, { user_id: target._id, hashed_password: await bcrypt.hash(new_password, 12) });
    await ctx.runMutation(internal.customAuth.logSecurityEvent, {
      user_id: target._id, action: "TERMINAL_PASSWORD_RESET", severity: "HIGH",
      details: `Password reset and account unlocked from the terminal for ${maskEmail(target.email)}`,
    });
    return `Password reset and account unlocked for ${maskEmail(target.email)}`;
  },
});

// ── Owner sign-in link: made from the terminal only, works once, expires in 10 minutes ─────
const LOGIN_LINK_TTL_MS = 10 * MIN;

export const loginLinkFromTerminal = internalAction({
  args: { email: v.string(), base_url: v.optional(v.string()) },
  handler: async (ctx, { email, base_url }): Promise<string> => {
    const target = await ctx.runQuery(internal.customAuth.getUserByEmail, { email: email.trim().toLowerCase() });
    if (!target) throw new ConvexError("No user found with that email in this database");
    if (!target.is_active) throw new ConvexError("Account is disabled");
    const code = generateToken();
    await ctx.runMutation(internal.customAuth.storeLoginLink, {
      user_id: target._id, code_hash: await sha256Hex(code), expires_at: Date.now() + LOGIN_LINK_TTL_MS,
    });
    await ctx.runMutation(internal.customAuth.logSecurityEvent, {
      user_id: target._id, action: "TERMINAL_LOGIN_LINK", severity: "HIGH",
      details: `One-time sign-in link made from the terminal for ${maskEmail(target.email)}`,
    });
    return `${(base_url ?? "http://localhost:5173").replace(/\/$/, "")}/#signin=${code}`;
  },
});

export const storeLoginLink = internalMutation({
  args: { user_id: v.id("users"), code_hash: v.string(), expires_at: v.number() },
  handler: async (ctx, args) => { await ctx.db.insert("login_links", args); },
});

/** Deletes the link (so it works once) and returns its user, or throws if unknown or expired. */
export const consumeLoginLink = internalMutation({
  args: { code_hash: v.string() },
  handler: async (ctx, { code_hash }) => {
    const link = await ctx.db.query("login_links").withIndex("by_code", (q) => q.eq("code_hash", code_hash)).first();
    if (!link) throw new ConvexError("This sign-in link is not valid or was already used.");
    await ctx.db.delete(link._id);
    if (link.expires_at < Date.now()) throw new ConvexError("This sign-in link has expired. Make a new one.");
    const user = await ctx.db.get(link.user_id);
    if (!user || !user.is_active) throw new ConvexError("Account is disabled");
    // Signing in clears any lock from earlier wrong passwords.
    await ctx.db.patch(user._id, { failed_login_attempts: 0, locked_until: undefined });
    return { _id: user._id, email: user.email, full_name: user.full_name, role: user.role, department: user.department, avatar_url: user.avatar_url };
  },
});

export const redeemLoginLink = action({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<{ token: string; user: Record<string, any> }> => {
    const user = await ctx.runMutation(internal.customAuth.consumeLoginLink, { code_hash: await sha256Hex(code.trim()) });
    const token = generateToken();
    await ctx.runMutation(internal.customAuth.createSession, { user_id: user._id, token, expires_at: Date.now() + SESSION_TTL_MS });
    await ctx.runMutation(internal.customAuth.logSecurityEvent, {
      user_id: user._id, action: "LOGIN_SUCCESS", severity: "INFO",
      details: `Signed in with a one-time terminal link for ${maskEmail(user.email)} (${user.role})`,
    });
    return { token, user };
  },
});

// ── Force logout all users (admin) ──────────────────────────────────────
export const forceLogoutAll = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const hashed = await sha256Hex(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", hashed))
      .first();
    if (!session) throw new Error("Unauthorized");
    const user = await ctx.db.get(session.user_id);
    if (!user || (user.role !== "admin" && user.role !== "superadmin")) {
      throw new Error("Admin access required");
    }

    const allSessions = await ctx.db.query("sessions").collect();
    let count = 0;
    for (const s of allSessions) {
      if (s._id !== session._id) {
        await ctx.db.delete(s._id);
        count++;
      }
    }

    await ctx.db.insert("audit_logs", {
      lab_id: (await ctx.db.get(session.user_id))?.home_lab_id,
      user_id: session.user_id,
      action: "ADMIN_FORCE_LOGOUT",
      entity_type: "auth",
      details: `[HIGH] Admin force-logged out ${count} session(s)`,
      created_at: Date.now(),
    });

    return { cleared: count };
  },
});
