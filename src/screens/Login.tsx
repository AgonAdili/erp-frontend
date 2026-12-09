/*! @license © 2026 Mia Spasovska. EACore design system (CORE) and front-end specification (FE) — author: Mia Spasovska. All rights reserved unless agreed otherwise in writing. Fingerprint EAC-MS-C226E467F1A53502. */
/** Sign in (FE registration/login.html). CORE 09.10.2026: username and password only, no social or Microsoft sign-in, no
 * "remember me" (Mia, 05.11.2026). The server's two-step code (MFA) stays: the back end requires it for some accounts.
 * "EA Group" and "EACore" are names, never translated.
 *
 * Layout: the logo, the languages and the theme along the top, the form in the middle of the page, © and version at the foot.
 * Feedback: the greeting by the clock, a shake when the server says no, a notice while the device is offline, the code
 * typed into six boxes and sent on its sixth digit. Motion follows prefers-reduced-motion. */
import { Fragment, useEffect, useRef, useState } from "react";

import { ApiError } from "@/api/client";
import { usePrefs } from "@/app/prefs";
import { useSession } from "@/auth/session";
import { ChevronLeft, Eye, EyeOff, Moon, Sun } from "@/components/icons";
import { Alert, Button, Field, IconButton } from "@/components/ui";
import { LANGS, lang, tr } from "@/i18n";
import { t } from "@/i18n/mk";
import { formatLongDate } from "@/lib/format";
import { dayPart, greeting } from "@/lib/greeting";

const CODE_LENGTH = 6;

type Problem = { field?: "username" | "password" | "code"; message: string };

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether the device has a connection (the browser's word for it, updated as it changes). */
function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  return online;
}

/** The device's clock, read again on every new minute. */
function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const at = new Date();
      setNow(at);
      timer = window.setTimeout(tick, 60_000 - (at.getSeconds() * 1000 + at.getMilliseconds()) + 50);
    };
    timer = window.setTimeout(tick, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return now;
}

/** The sign-in heading: the greeting of the hour with its sun or moon, today's date and a ticking clock. The words
 * rise in one by one, and again when the part of the day turns while the page is open; the sun and moon move on hover. */
function Greeting() {
  const now = useMinute();
  const part = dayPart(now);
  const words = greeting(now).split(" ");
  const Icon = part === "evening" ? Moon : Sun;
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return (
    <header className="ea-auth-head ea-hi" data-part={part}>
      <span className="ea-hi-sky" aria-hidden key={`sky-${part}`}><Icon /></span>
      <h1 className="ea-auth-title ea-hi-title" key={part}>
        {words.map((w, i) => (
          <Fragment key={i}>{i ? " " : null}<span className="ea-hi-word" style={{ animationDelay: `${120 + i * 90}ms` }}>{w}</span></Fragment>
        ))}
      </h1>
      <p className="ea-hi-when">
        <span>{formatLongDate(now)}</span>
        <span className="ea-hi-dot" aria-hidden>·</span>
        <time dateTime={`${hh}:${mm}`}>{hh}<span className="ea-hi-colon">:</span>{mm}</time>
      </p>
    </header>
  );
}

/** The two-step code as six boxes over one real input: typing, pasting, autofill (one-time-code) and Backspace all work
 * as in any field; the boxes only show the digits and where the next one goes. */
function CodeBoxes({ inputRef, value, onChange, invalid, busy, describedBy }: {
  inputRef: React.RefObject<HTMLInputElement | null>; value: string; onChange: (digits: string) => void; invalid: boolean; busy: boolean;
  describedBy?: string;
}) {
  const [focused, setFocused] = useState(false);
  const next = Math.min(value.length, CODE_LENGTH - 1);
  return (
    <div className={`ea-otp${invalid ? " is-invalid" : ""}`} onClick={() => inputRef.current?.focus()}>
      <input ref={inputRef} id="code" name="code" className="ea-otp-input" inputMode="numeric" autoComplete="one-time-code" autoFocus
        spellCheck={false} pattern="[0-9]*" value={value} readOnly={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))} />
      {Array.from({ length: CODE_LENGTH }, (_, i) => (
        <span key={i} aria-hidden className={`ea-otp-box${value[i] ? " is-filled" : ""}${focused && !busy && i === next ? " is-active" : ""}`}>
          {value[i] ?? ""}
        </span>
      ))}
    </div>
  );
}

export function Login() {
  const { session, login, verifyMfa, logout, setLanguage } = useSession();
  const { resolvedTheme, setTheme } = usePrefs();
  const online = useOnline();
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
  const cardRef = useRef<HTMLDivElement>(null);
  const mfaPending = Boolean(session?.authenticated && session.mfa?.pending);
  const local = session?.local_login !== false;
  const digits = code;

  // a new step starts clean
  useEffect(() => { setProblem(null); setCode(""); }, [mfaPending]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || !online) return;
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
      shake();
      // the likely mistake is the secret: keep the username, ready the password (or code) to be typed again
      if (mfaPending) { setCode(""); codeRef.current?.focus(); }
      else { passwordRef.current?.focus(); passwordRef.current?.select(); }
    } finally {
      setBusy(false);
    }
  };

  // the sixth digit sends the code (typed or pasted); a wrong one clears the field for the next try
  useEffect(() => {
    if (mfaPending && digits.length === CODE_LENGTH && !busy && !problem && online) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, mfaPending]);

  // a short "no" of the whole form, as a head shakes; nothing moves when the device asks for less motion
  const shake = () => {
    if (reducedMotion() || typeof cardRef.current?.animate !== "function") return;
    cardRef.current.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(6px)" },
        { transform: "translateX(-4px)" }, { transform: "translateX(2px)" }, { transform: "translateX(0)" }],
      { duration: 360, easing: "cubic-bezier(.2, 0, 0, 1)" },
    );
  };
  const dark = resolvedTheme === "dark";
  const trackCaps = (e: React.KeyboardEvent | React.MouseEvent) => {
    if ("getModifierState" in e) setCapsLock(e.getModifierState("CapsLock"));
  };
  const fieldError = (field: NonNullable<Problem["field"]>) => (problem && problem.field === field ? problem.message : undefined);
  const describedBy = (field: NonNullable<Problem["field"]>, extra?: string) =>
    [fieldError(field) ? `${field}-desc` : "", extra ?? ""].filter(Boolean).join(" ") || undefined;
  const logo = dark ? "/icons/eacore-logo-bone.png" : "/icons/eacore-logo-ink.png";

  return (
    <div className="ea-auth">
      <main className="ea-auth-main" id="main">
        <header className="ea-auth-top">
          <img className="ea-auth-logo" src={logo} alt="EACore" />
          <div className="ea-auth-tools">
            <nav className="ea-auth-langs" aria-label={tr("Јазик")}>
              {LANGS.map((l) => (
                <button key={l.code} type="button" lang={l.code} translate="no" aria-current={lang() === l.code ? "true" : undefined}
                  aria-label={l.label} onClick={() => { if (lang() !== l.code) void setLanguage(l.code); }}>
                  <span className="ea-auth-lang-long" aria-hidden>{l.label}</span>
                  <span className="ea-auth-lang-short" aria-hidden>{l.code.toUpperCase()}</span>
                </button>
              ))}
            </nav>
            <IconButton className="ea-auth-theme" label={dark ? t.themeLight : t.themeDark} icon={dark ? Sun : Moon}
              onClick={() => setTheme(dark ? "light" : "dark")} />
          </div>
        </header>

        <div className="ea-auth-card" ref={cardRef}>
          {mfaPending ? (
            <header className="ea-auth-head">
              <p className="ea-auth-step">{tr("Чекор 2 од 2")}</p>
              <h1 className="ea-auth-title">{t.mfaTitle}</h1>
              <p className="ea-auth-lead">{t.mfaLead}</p>
            </header>
          ) : <Greeting />}

          {!online ? (
            <Alert tone="warning" title={tr("Нема интернет врска")}>{tr("Најавата ќе работи штом уредот повторно се поврзе.")}</Alert>
          ) : null}
          {problem && !problem.field ? <div className="ea-auth-alert"><Alert tone="danger">{problem.message}</Alert></div> : null}

          {!mfaPending && !local ? (
            <Alert tone="warning" title={tr("Најавата со корисничко име е исклучена")}>
              {tr("Серверот не дозволува најава со корисничко име и лозинка. Јавете се на IT.")}
            </Alert>
          ) : (
            <form className="ea-auth-form" onSubmit={submit} noValidate aria-busy={busy || undefined}>
              {mfaPending ? (
                <Field label={t.mfaCode} htmlFor="code" error={fieldError("code")}>
                  <CodeBoxes inputRef={codeRef} value={code} busy={busy} invalid={problem?.field === "code" || Boolean(problem && !problem.field)}
                    describedBy={describedBy("code")} onChange={(v) => { setCode(v); if (problem) setProblem(null); }} />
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
              <Button type="submit" variant="primary" className="ea-auth-submit" busy={busy}>
                {busy ? (mfaPending ? tr("Се проверува…") : tr("Се најавува…")) : mfaPending ? t.verify : t.signIn}
              </Button>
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
