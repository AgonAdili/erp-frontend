/*! @license © 2026 Mia Spasovska. EACore design system (CORE) and front-end specification (FE) — author: Mia Spasovska. All rights reserved unless agreed otherwise in writing. Fingerprint EAC-MS-C226E467F1A53502. */
/** Sign in (FE registration/login.html). CORE 09.10.2026: username and password only, no social or Microsoft sign-in, no
 * "remember me" (Mia, 05.11.2026). The server's two-step code (MFA) stays: the back end requires it for some accounts.
 * "EA Group" and "EACore" are names, never translated.
 *
 * Layout: the logo and the languages along the top, the form in the middle of the page, © and version at the foot. */
import { useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/client";
import { usePrefs } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { ChevronLeft, Eye, EyeOff } from "@/components/icons";
import { Alert, Button, Field, IconButton } from "@/components/ui";
import { LANGS, lang, tr } from "@/i18n";
import { t } from "@/i18n/mk";

const CODE_LENGTH = 6;

type Problem = { field?: "username" | "password" | "code"; message: string };

export function Login() {
  const { session, login, verifyMfa, logout, setLanguage } = useSession();
  const { resolvedTheme } = usePrefs();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const mfaPending = Boolean(session?.authenticated && session.mfa?.pending);
  const local = session?.local_login !== false;
  const digits = code.replace(/\D/g, "");

  // a new step starts clean
  useEffect(() => { setProblem(null); setCode(""); }, [mfaPending]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    // the button stays enabled (08): an incomplete form is answered at the field that needs it
    const missing: Problem | null = mfaPending
      ? digits.length < CODE_LENGTH ? { field: "code", message: tr("Внесете го шестцифрениот код.") } : null
      : !username.trim() ? { field: "username", message: tr("Внесете корисничко име.") }
      : !password ? { field: "password", message: tr("Внесете лозинка.") } : null;
    if (missing) {
      setProblem(missing);
      ({ username: usernameRef, password: passwordRef, code: codeRef })[missing.field!].current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      if (mfaPending) await verifyMfa(digits);
      else await login(username.trim(), password, false);
    } catch (err) {
      setProblem({ message: err instanceof ApiError ? err.message : String(err) });
      // the likely mistake is the secret: keep the username, ready the password (or code) to be typed again
      if (mfaPending) { setCode(""); codeRef.current?.focus(); }
      else { passwordRef.current?.focus(); passwordRef.current?.select(); }
    } finally {
      setBusy(false);
    }
  };

  // the sixth digit sends the code (typed or pasted); a wrong one clears the field for the next try
  useEffect(() => {
    if (mfaPending && digits.length === CODE_LENGTH && !busy && !problem) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, mfaPending]);

  const trackCaps = (e: React.KeyboardEvent | React.MouseEvent) => {
    if ("getModifierState" in e) setCapsLock(e.getModifierState("CapsLock"));
  };
  const fieldError = (field: NonNullable<Problem["field"]>) => (problem && problem.field === field ? problem.message : undefined);
  const describedBy = (field: NonNullable<Problem["field"]>, extra?: string) =>
    [fieldError(field) ? `${field}-desc` : "", extra ?? ""].filter(Boolean).join(" ") || undefined;
  const logo = resolvedTheme === "dark" ? "/icons/eacore-logo-bone.png" : "/icons/eacore-logo-ink.png";

  return (
    <div className="ea-auth">
      <main className="ea-auth-main" id="main">
        <header className="ea-auth-top">
          <img className="ea-auth-logo" src={logo} alt="EACore" />
          <nav className="ea-auth-langs" aria-label={tr("Јазик")}>
            {LANGS.map((l) => (
              <button key={l.code} type="button" lang={l.code} translate="no" aria-current={lang() === l.code ? "true" : undefined}
                onClick={() => { if (lang() !== l.code) void setLanguage(l.code); }}>{l.label}</button>
            ))}
          </nav>
        </header>

        <div className="ea-auth-card">
          <header className="ea-auth-head">
            {mfaPending ? <p className="ea-auth-step">{tr("Чекор 2 од 2")}</p> : null}
            <h1 className="ea-auth-title">{mfaPending ? t.mfaTitle : t.login}</h1>
            <p className="ea-auth-lead">
              {mfaPending ? t.mfaLead : <>{tr("Систем за управување на")}{" "}<span translate="no">EA Group</span></>}
            </p>
          </header>

          {problem && !problem.field ? <Alert tone="danger">{problem.message}</Alert> : null}

          {!mfaPending && !local ? (
            <Alert tone="warning" title={tr("Најавата со корисничко име е исклучена")}>
              {tr("Серверот не дозволува најава со корисничко име и лозинка. Јавете се на IT.")}
            </Alert>
          ) : (
            <form className="ea-auth-form" onSubmit={submit} noValidate aria-busy={busy || undefined}>
              {mfaPending ? (
                <Field label={t.mfaCode} htmlFor="code" error={fieldError("code")}>
                  <input ref={codeRef} id="code" name="code" className="form-control ea-auth-otp" inputMode="numeric" autoComplete="one-time-code"
                    autoFocus maxLength={CODE_LENGTH + 2} spellCheck={false} pattern="[0-9 ]*" value={code} readOnly={busy}
                    aria-invalid={problem?.field === "code" || undefined} aria-describedby={describedBy("code")}
                    onChange={(e) => { setCode(e.target.value.replace(/[^\d ]/g, "")); if (problem) setProblem(null); }} />
                </Field>
              ) : (
                <>
                  <Field label={t.username} htmlFor="username" error={fieldError("username")}>
                    <input ref={usernameRef} id="username" name="username" className="form-control" autoComplete="username" autoFocus
                      autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} readOnly={busy}
                      aria-invalid={problem?.field === "username" || undefined} aria-describedby={describedBy("username")}
                      onChange={(e) => { setUsername(e.target.value); if (problem?.field === "username") setProblem(null); }}
                      onBlur={() => setUsername((u) => u.trim())} />
                  </Field>
                  <Field label={t.password} htmlFor="password" error={fieldError("password")}>
                    <div className="password-field">
                      <input ref={passwordRef} id="password" name="password" className="form-control" type={reveal ? "text" : "password"}
                        autoComplete="current-password" value={password} readOnly={busy}
                        aria-invalid={problem?.field === "password" || undefined}
                        aria-describedby={describedBy("password", capsLock ? "caps-lock" : undefined)}
                        onChange={(e) => { setPassword(e.target.value); if (problem?.field === "password") setProblem(null); }}
                        onKeyDown={trackCaps} onKeyUp={trackCaps} onMouseDown={trackCaps} onBlur={() => setCapsLock(false)} />
                      <IconButton className="reveal" size="sm" label={reveal ? t.hidePassword : t.showPassword} icon={reveal ? EyeOff : Eye}
                        aria-pressed={reveal} aria-controls="password" onClick={() => setReveal((v) => !v)} />
                    </div>
                    {capsLock ? <span className="ea-auth-caps" id="caps-lock" role="status">{tr("Caps Lock е вклучен.")}</span> : null}
                  </Field>
                </>
              )}
              <Button type="submit" variant="primary" className="ea-auth-submit" busy={busy}>{mfaPending ? t.verify : t.signIn}</Button>
              {mfaPending ? (
                <Button variant="ghost" className="ea-auth-back" icon={ChevronLeft} onClick={() => void logout()}>{t.otherAccount}</Button>
              ) : (
                <p className="ea-auth-help">{tr("Ја заборавивте лозинката? Јавете се на IT.")}</p>
              )}
            </form>
          )}
        </div>

        <p className="ea-auth-foot">
          <span translate="no">© {new Date().getFullYear()} EA Group</span>
          {session?.version ? <span>{t.version}{" "}{session.version}</span> : null}
        </p>
      </main>
    </div>
  );
}
