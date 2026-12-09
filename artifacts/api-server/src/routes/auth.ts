import { Router, type IRouter, type Request } from "express";
import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import { db, usersTable, passwordResetTokensTable } from "@workspace/db";
import { eq, and, gt, isNull } from "drizzle-orm";
import {
  RegisterBody,
  LoginBody,
  GoogleLoginBody,
  ChangePasswordBody,
  ForgotPasswordBody,
  ResetPasswordBody,
  EnableTotpBody,
  DisableTotpBody,
} from "@workspace/api-zod";
import { requireAuth } from "../middlewares/auth";
import { rateLimit } from "../middlewares/rate-limit";
import {
  beginLogin,
  getStatus,
  hashState,
  isValidChallenge,
  markFailed,
  markReady,
  takeResult,
} from "../services/browser-login";
import { sendPasswordResetEmail } from "../services/email";
import { resolveGoogleUser } from "../services/google-auth";
import { generateTotpSecret, verifyTotp, otpauthUri } from "../services/totp";

const router: IRouter = Router();
const googleClient = new OAuth2Client();

const AUTH_RATE_LIMITS = {
  register: { name: "auth-register", windowMs: 15 * 60 * 1000, max: 10 },
  login: { name: "auth-login", windowMs: 15 * 60 * 1000, max: 10 },
  google: { name: "auth-google", windowMs: 15 * 60 * 1000, max: 10 },
  googleBrowserStart: {
    name: "auth-google-browser-start",
    windowMs: 10 * 60 * 1000,
    max: 30,
  },
  googleBrowserCallback: {
    name: "auth-google-browser-callback",
    windowMs: 10 * 60 * 1000,
    max: 30,
  },
  googleBrowserStatus: {
    name: "auth-google-browser-status",
    windowMs: 10 * 60 * 1000,
    max: 300,
  },
  forgotIp: { name: "auth-forgot-ip", windowMs: 15 * 60 * 1000, max: 10 },
  forgotEmail: { name: "auth-forgot-email", windowMs: 15 * 60 * 1000, max: 5 },
  reset: { name: "auth-reset", windowMs: 15 * 60 * 1000, max: 10 },
} as const;

async function regenerateSession(req: Request): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

function isUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/** Shared verify/find/create dependencies for every Google login route. */
function googleUserDeps() {
  return {
    verifyIdToken: async (idToken: string, audience: string) => {
      const ticket = await googleClient.verifyIdToken({ idToken, audience });
      return ticket.getPayload();
    },
    findUserByEmail: async (email: string) => {
      const [user] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, email));
      return user;
    },
    createUser: async ({ email, name }: { email: string; name: string }) => {
      const passwordHash = await bcrypt.hash(
        randomBytes(32).toString("hex"),
        12,
      );
      const [user] = await db
        .insert(usersTable)
        .values({ email, passwordHash, name })
        .returning();
      return user;
    },
  };
}

const BROWSER_CALLBACK_PATH = "/api/auth/google/browser/callback";

/**
 * Config for the system-browser Google login used by the native (Capacitor)
 * app, where Google Identity Services cannot run inside the WebView.
 * Requires GOOGLE_CLIENT_SECRET and PUBLIC_APP_URL in addition to
 * GOOGLE_CLIENT_ID; the redirect URI must be registered in Google Console.
 */
function browserLoginConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const publicUrl = process.env.PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !publicUrl) {
    return null;
  }
  return {
    clientId,
    clientSecret,
    redirectUri: `${publicUrl}${BROWSER_CALLBACK_PATH}`,
  };
}

/** Bilingual result page shown in the system browser after the callback. */
function browserLoginPage(ok: boolean): string {
  const body = ok
    ? `<p>Вход выполнен — вернитесь в приложение StockKeeper.<br/>` +
      `Signed in — return to the StockKeeper app.</p>`
    : `<p>Не удалось войти через Google. Вернитесь в приложение и ` +
      `повторите попытку.<br/>` +
      `Google sign-in failed. Return to the app and try again.</p>`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>StockKeeper</title></head><body>` +
    `<p><b>${ok ? "✅" : "⚠️"}</b></p>` +
    body +
    `<p>Эту вкладку можно закрыть.<br/>You can close this tab.</p>` +
    `</body></html>`
  );
}

function firstQueryParam(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function serializeUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    language: user.language,
    isAdmin: user.isAdmin,
    totpEnabled: user.totpEnabled,
    createdAt: user.createdAt.toISOString(),
  };
}

router.post(
  "/auth/register",
  rateLimit(AUTH_RATE_LIMITS.register),
  async (req, res): Promise<void> => {
    const parsed = RegisterBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { email, password, name } = parsed.data;

    const [existing] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, email.toLowerCase()));

    if (existing) {
      res.status(409).json({ error: "Email already in use" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    let user: typeof usersTable.$inferSelect;
    try {
      const [inserted] = await db
        .insert(usersTable)
        .values({ email: email.toLowerCase(), passwordHash, name })
        .returning();
      user = inserted;
    } catch (error) {
      if (isUniqueViolation(error)) {
        res.status(409).json({ error: "Email already in use" });
        return;
      }
      throw error;
    }

    await regenerateSession(req);
    req.session.userId = user.id;

    res.status(201).json({
      user: serializeUser(user),
      message: "Registration successful",
    });
  },
);

router.post(
  "/auth/login",
  rateLimit(AUTH_RATE_LIMITS.login),
  async (req, res): Promise<void> => {
    const parsed = LoginBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const { email, password } = parsed.data;

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, email.toLowerCase()));

    if (!user) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    // 2FA (фича 12): при включённом TOTP сессия не заводится до верного кода.
    if (user.totpEnabled) {
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      if (!user.totpSecret || !verifyTotp(user.totpSecret, code)) {
        res
          .status(401)
          .json({ error: "Two-factor code required", code: "totp_required" });
        return;
      }
    }

    await regenerateSession(req);
    req.session.userId = user.id;

    res.json({
      user: serializeUser(user),
      message: "Login successful",
    });
  },
);

// --- Фича 12: 2FA TOTP (включается в настройках) ---
// setup выдаёт новый секрет (2FA ещё выключен), enable включает его только
// после подтверждения кода из приложения, disable требует текущий код.
const TOTP_RATE_LIMIT = {
  windowMs: 60_000,
  max: 6,
  key: (req: Request) => String(req.session.userId ?? req.ip ?? "unknown"),
};

router.post(
  "/auth/totp/setup",
  requireAuth,
  rateLimit({ name: "totp-setup", ...TOTP_RATE_LIMIT }),
  async (req, res): Promise<void> => {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.session.userId!));
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const secret = generateTotpSecret();
    await db
      .update(usersTable)
      .set({ totpSecret: secret })
      .where(eq(usersTable.id, user.id));
    res.json({ secret, otpauthUri: otpauthUri(user.email, secret) });
  },
);

router.post(
  "/auth/totp/enable",
  requireAuth,
  rateLimit({ name: "totp-enable", ...TOTP_RATE_LIMIT }),
  async (req, res): Promise<void> => {
    const parsed = EnableTotpBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "A 6-digit code is required" });
      return;
    }
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.session.userId!));
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!user.totpSecret) {
      res.status(400).json({ error: "Start the setup first" });
      return;
    }
    if (!verifyTotp(user.totpSecret, parsed.data.code)) {
      res.status(400).json({ error: "Invalid code" });
      return;
    }
    await db
      .update(usersTable)
      .set({ totpEnabled: true })
      .where(eq(usersTable.id, user.id));
    res.json({ totpEnabled: true });
  },
);

router.post(
  "/auth/totp/disable",
  requireAuth,
  rateLimit({ name: "totp-disable", ...TOTP_RATE_LIMIT }),
  async (req, res): Promise<void> => {
    const parsed = DisableTotpBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "A 6-digit code is required" });
      return;
    }
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.session.userId!));
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    // Отключать «вслепую» нельзя: нужен действующий код (или 400 без секрета).
    if (!user.totpSecret || !verifyTotp(user.totpSecret, parsed.data.code)) {
      res.status(400).json({ error: "Invalid code" });
      return;
    }
    await db
      .update(usersTable)
      .set({ totpEnabled: false, totpSecret: null })
      .where(eq(usersTable.id, user.id));
    res.json({ totpEnabled: false });
  },
);

router.post(
  "/auth/google",
  rateLimit(AUTH_RATE_LIMITS.google),
  async (req, res): Promise<void> => {
    const parsed = GoogleLoginBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Google credential is required" });
      return;
    }

    const result = await resolveGoogleUser(
      parsed.data.idToken,
      process.env.GOOGLE_CLIENT_ID,
      googleUserDeps(),
    );

    if (result.status === "not_configured") {
      req.log.error("GOOGLE_CLIENT_ID is not configured");
      res
        .status(400)
        .json({ error: "Google authentication is not configured" });
      return;
    }
    if (result.status === "invalid_credential") {
      req.log.warn(
        { err: result.error },
        "Google credential verification failed",
      );
      res.status(401).json({ error: "Invalid Google credential" });
      return;
    }
    if (result.status === "email_unverified") {
      res.status(401).json({ error: "Google account email is not verified" });
      return;
    }

    await regenerateSession(req);
    req.session.userId = result.user.id;
    res.json({
      user: serializeUser(result.user),
      message: "Google login successful",
    });
  },
);

// --- Google sign-in via the system browser (native/Capacitor app) ----------
// The WebView cannot run Google Identity Services (popup blocked, and Google
// rejects embedded WebViews), so the consent screen happens in the system
// browser. The WebView reveals only sha256(state) to the browser and polls
// `/status` with the raw state; the session cookie is therefore minted on the
// WebView's own origin, never in the browser. See services/browser-login.ts.

router.get(
  "/auth/google/browser/start",
  rateLimit(AUTH_RATE_LIMITS.googleBrowserStart),
  (req, res): void => {
    const config = browserLoginConfig();
    if (!config) {
      res.status(503).json({ error: "Google browser login is not configured" });
      return;
    }
    const challenge = firstQueryParam(req.query.challenge);
    if (!isValidChallenge(challenge)) {
      res.status(400).json({ error: "Invalid challenge" });
      return;
    }
    beginLogin(challenge);
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state: challenge,
      prompt: "select_account",
    });
    res.json({
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    });
  },
);

router.get(
  "/auth/google/browser/callback",
  rateLimit(AUTH_RATE_LIMITS.googleBrowserCallback),
  async (req, res): Promise<void> => {
    const config = browserLoginConfig();
    const challenge = firstQueryParam(req.query.state);
    if (!config || !isValidChallenge(challenge)) {
      res.status(400).type("html").send(browserLoginPage(false));
      return;
    }
    const code = firstQueryParam(req.query.code);
    const googleError = firstQueryParam(req.query.error);
    if (googleError || !code) {
      markFailed(challenge, googleError || "no_code");
      res.status(200).type("html").send(browserLoginPage(false));
      return;
    }

    let idToken: string | undefined;
    try {
      const oauth = new OAuth2Client(
        config.clientId,
        config.clientSecret,
        config.redirectUri,
      );
      const { tokens } = await oauth.getToken(code);
      idToken = tokens.id_token ?? undefined;
    } catch (err) {
      req.log.warn({ err }, "Google browser login code exchange failed");
      markFailed(challenge, "code_exchange_failed");
      res.status(200).type("html").send(browserLoginPage(false));
      return;
    }
    if (!idToken) {
      markFailed(challenge, "no_id_token");
      res.status(200).type("html").send(browserLoginPage(false));
      return;
    }

    const result = await resolveGoogleUser(
      idToken,
      config.clientId,
      googleUserDeps(),
    );
    if (result.status !== "authenticated") {
      markFailed(challenge, result.status);
      res.status(200).type("html").send(browserLoginPage(false));
      return;
    }

    if (!markReady(challenge, result.user.id)) {
      // The WebView gave up (or this is a replay of an old callback URL).
      req.log.debug("Google browser login callback arrived too late");
    }
    res.status(200).type("html").send(browserLoginPage(true));
  },
);

router.get(
  "/auth/google/browser/status",
  rateLimit(AUTH_RATE_LIMITS.googleBrowserStatus),
  async (req, res): Promise<void> => {
    const rawState = firstQueryParam(req.query.state);
    if (rawState.length < 43 || rawState.length > 128) {
      res.status(400).json({ status: "invalid" });
      return;
    }
    const challenge = hashState(rawState);
    const current = getStatus(challenge);
    if (current.kind === "pending") {
      res.status(202).json({ status: "pending" });
      return;
    }
    if (current.kind === "none") {
      res.status(404).json({ status: "invalid" });
      return;
    }

    // Terminal result: consume it so it can never be claimed twice.
    const taken = takeResult(challenge);
    if (taken.kind !== "ready") {
      res.status(401).json({
        status: "failed",
        error: taken.kind === "failed" ? taken.error : "invalid",
      });
      return;
    }

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, taken.userId));
    if (!user) {
      res.status(401).json({ status: "failed", error: "user_not_found" });
      return;
    }

    await regenerateSession(req);
    req.session.userId = user.id;
    res.json({ status: "ready", user: serializeUser(user) });
  },
);

router.post("/auth/logout", (req, res): void => {
  req.session.destroy(() => {
    res.json({ message: "Logged out" });
  });
});

router.get("/auth/me", requireAuth, async (req, res): Promise<void> => {
  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, req.session.userId!));

  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.json(serializeUser(user));
});

router.post(
  "/auth/change-password",
  requireAuth,
  async (req, res): Promise<void> => {
    const parsed = ChangePasswordBody.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "New password must be at least 8 characters" });
      return;
    }

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.session.userId!));

    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const currentPasswordValid = await bcrypt.compare(
      parsed.data.currentPassword,
      user.passwordHash,
    );
    if (!currentPasswordValid) {
      res.status(400).json({ error: "Current password is incorrect" });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(usersTable)
        .set({ passwordHash })
        .where(eq(usersTable.id, user.id));

      await tx
        .update(passwordResetTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokensTable.userId, user.id),
            isNull(passwordResetTokensTable.usedAt),
          ),
        );
    });

    res.json({ message: "Password updated successfully" });
  },
);

router.post(
  "/auth/forgot-password",
  rateLimit(AUTH_RATE_LIMITS.forgotIp),
  rateLimit({
    ...AUTH_RATE_LIMITS.forgotEmail,
    key: (req) => String(req.body?.email ?? "").toLowerCase(),
  }),
  async (req, res): Promise<void> => {
    const parsed = ForgotPasswordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid email" });
      return;
    }

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.email, parsed.data.email.toLowerCase()));

    if (!user) {
      res.json({
        message: "If this email exists, a reset link has been sent.",
      });
      return;
    }

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db
      .update(passwordResetTokensTable)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokensTable.userId, user.id),
          isNull(passwordResetTokensTable.usedAt),
        ),
      );

    await db
      .insert(passwordResetTokensTable)
      .values({ userId: user.id, token, expiresAt });

    const origin = process.env.REPLIT_DOMAINS
      ? `https://${process.env.REPLIT_DOMAINS.split(",")[0]}`
      : `http://localhost:${process.env.PORT || 8080}`;

    const resetUrl = `${origin}/reset-password?token=${token}`;

    try {
      await sendPasswordResetEmail(user.email, resetUrl);
    } catch (error) {
      req.log.error(
        { err: error },
        "Password reset email could not be delivered",
      );
      res.status(503).json({ error: "Email service unavailable" });
      return;
    }

    res.json({ message: "If this email exists, a reset link has been sent." });
  },
);

router.post(
  "/auth/reset-password",
  rateLimit(AUTH_RATE_LIMITS.reset),
  async (req, res): Promise<void> => {
    const parsed = ResetPasswordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request" });
      return;
    }

    const now = new Date();
    const [row] = await db
      .select()
      .from(passwordResetTokensTable)
      .where(
        and(
          eq(passwordResetTokensTable.token, parsed.data.token),
          gt(passwordResetTokensTable.expiresAt, now),
        ),
      );

    if (!row || row.usedAt) {
      res.status(400).json({ error: "Invalid or expired token" });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    await db
      .update(usersTable)
      .set({ passwordHash })
      .where(eq(usersTable.id, row.userId));

    await db
      .update(passwordResetTokensTable)
      .set({ usedAt: now })
      .where(
        and(
          eq(passwordResetTokensTable.userId, row.userId),
          isNull(passwordResetTokensTable.usedAt),
        ),
      );

    res.json({ message: "Password updated successfully" });
  },
);

router.patch("/auth/me", requireAuth, async (req, res): Promise<void> => {
  const { language, name } = req.body || {};

  const updates: Partial<typeof usersTable.$inferInsert> = {};

  if (language === "en" || language === "ru" || language === "auto") {
    updates.language = language;
  }
  if (typeof name === "string" && name.trim().length > 0) {
    updates.name = name.trim();
  }

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No valid fields to update" });
    return;
  }

  const [user] = await db
    .update(usersTable)
    .set(updates)
    .where(eq(usersTable.id, req.session.userId!))
    .returning();

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json(serializeUser(user));
});

export default router;
