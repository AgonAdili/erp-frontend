/*! @license © 2026 Mia Spasovska. EACore design system (CORE) and front-end specification (FE) — author: Mia Spasovska. All rights reserved unless agreed otherwise in writing. Fingerprint EAC-MS-C226E467F1A53502. */
/** Design-system components in EACore FE markup (FE/03, 08; classes from src/styles/ea-fe.css). Radix provides only the
 * accessible behaviour of dialogs, menus, popovers, tooltips and tabs (headless, no UI kit look); sonner the toast queue. */
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { Dialog, DropdownMenu, Popover as RxPopover, Switch as RxSwitch, Tabs as RxTabs, Tooltip as RxTooltip } from "radix-ui";
import { Toaster, toast as sonner } from "sonner";
import {
  AlertTriangle, CheckCircle2, ChevronLeft, Info, Inbox, MoreHorizontal, RefreshCw, X, XCircle,
  type LucideIcon,
} from "@/components/icons";

import { ApiError } from "@/api/client";
import { tr } from "@/i18n";
import { t } from "@/i18n/mk";

/** A custom property for CSS to read: the only thing an inline style may set (branding_rules/01 §1.3). */
export function cssVars(vars: Record<string, string | number>): CSSProperties {
  return vars as CSSProperties;
}

// ── buttons ───────────────────────────────────────────────────────────────────

/** primary = the one main action; default = secondary (outline); ghost = rows and toolbars;
 * danger-solid = only the confirm button of the confirm dialog. "danger" is kept as a secondary button. */
export type Variant = "default" | "primary" | "danger" | "ghost" | "danger-solid";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: "sm" | "md";
  busy?: boolean;
  icon?: LucideIcon;
};

/** FE buttons: one primary per head, outline for the rest, ghost in bars; 32px, 26px (`sm`) in tables. Pills (CORE 24). */
const VARIANT: Record<Variant, string> = {
  default: "btn-outline-secondary", primary: "btn-primary", ghost: "btn-ghost", danger: "btn-outline-secondary is-danger", "danger-solid": "btn-danger",
};

export function buttonClass(variant: Variant = "default", size?: "sm" | "md", extra?: string) {
  const more = (extra ?? "").split(/\s+/).filter(Boolean).map((c) => (c === "icon" ? "btn-icon" : c));
  return ["btn", VARIANT[variant], size === "sm" ? "btn-sm" : "", ...more].filter(Boolean).join(" ");
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "default", size, busy, icon: Icon, children, className, type = "button", ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} disabled={busy || rest.disabled}
      aria-busy={busy || undefined} {...rest}>
      {Icon ? <Icon aria-hidden /> : null}
      {children}
      {busy ? <span className="spinner" aria-hidden /> : null}
    </button>
  );
});

/** An icon-only button: round, with an accessible name and a matching tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, ButtonProps & { label: string; tip?: boolean }>(function IconButton(
  { label, icon: Icon, variant = "ghost", size, className, tip = true, children, ...rest }, ref,
) {
  const btn = (
    <button ref={ref} type="button" aria-label={label} className={buttonClass(variant, size, `icon ${className ?? ""}`)} {...rest}>
      {Icon ? <Icon aria-hidden /> : null}
      {children}
    </button>
  );
  return tip ? <Tooltip content={label}>{btn}</Tooltip> : btn;
});

export function LinkButton({ to, children, variant = "default", size, icon: Icon, className }: {
  to: string; children?: ReactNode; variant?: Variant; size?: "sm" | "md"; icon?: LucideIcon; className?: string;
}) {
  return (
    <Link to={to} className={buttonClass(variant, size, className)}>
      {Icon ? <Icon aria-hidden /> : null}
      {children}
    </Link>
  );
}

// ── loading: a skeleton of the real layout, a solid pulse ────────────────────

export function Spinner({ label = t.loading }: { label?: string }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <div className="row-tight"><span className="spinner" aria-hidden /> <span className="small">{label}</span></div>
    </div>
  );
}

export function Skeleton({ width = "100%", height = 12, style }: { width?: number | string; height?: number; style?: React.CSSProperties }) {
  return <span className="ea-skeleton" style={{ display: "block", width, height, ...style }} aria-hidden />;
}

export function SkeletonRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div role="status" aria-label={t.loading} style={{ padding: "8px 16px 16px" }}>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 20, padding: "12px 0", borderBottom: "1px solid var(--ea-line)" }}>
          {Array.from({ length: cols }, (_, c) => <Skeleton key={c} width={`${55 + ((r * 7 + c * 13) % 40)}%`} />)}
        </div>
      ))}
    </div>
  );
}

export function SkeletonPanel({ height = 220 }: { height?: number }) {
  return (
    <div className="ea-panel ea-panel-skel" aria-hidden>
      <div className="ea-panel-head"><Skeleton width="40%" height={14} /></div>
      <div className="ea-panel-body"><Skeleton height={height - 60} /></div>
    </div>
  );
}

// ── fields ────────────────────────────────────────────────────────────────────

export function Field({
  label, required, help, error, children, htmlFor, className,
}: {
  label: ReactNode; required?: boolean; help?: ReactNode; error?: string; children: ReactNode; htmlFor?: string; className?: string;
}) {
  const describedBy = htmlFor ? `${htmlFor}-desc` : undefined;
  return (
    <div className={`ea-field${error ? " is-invalid" : ""}${className ? ` ${className}` : ""}`}>
      <label className="form-label" htmlFor={htmlFor}>
        {label}
        {required ? <span className="ea-req" aria-hidden> *</span> : null}
      </label>
      {children}
      {error ? <span className="ea-field-err" role="alert" id={describedBy}>{error}</span> : help ? <span className="ea-meta" id={describedBy}>{help}</span> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label, id, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: ReactNode; id?: string; disabled?: boolean;
}) {
  return (
    <label className="ea-check" htmlFor={id}>
      <RxSwitch.Root id={id} className="switch" checked={checked} disabled={disabled} onCheckedChange={onChange}>
        <RxSwitch.Thumb className="switch-thumb" />
      </RxSwitch.Root>
      {label}
    </label>
  );
}

/** A grey track with an ink pill on the chosen item (period pickers, in-page views). */
export function Segmented<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string;
}) {
  return (
    <div className="ea-seg is-pick" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

// ── status: one mapping from code to tone, a round dot + text ─────────────────

export type Tone = "go" | "info" | "caution" | "stop" | "neutral";

/** The app's tone names → CORE status (Google convention: go / info / caution / stop / neutral). */
const TONES: Record<string, Tone> = {
  success: "go", good: "go", warning: "caution", attention: "caution", danger: "stop", alarm: "stop", info: "info",
  accent: "info", neutral: "neutral", secondary: "neutral", go: "go", caution: "caution", stop: "stop",
};

export function toneOf(tone?: string): Tone {
  return TONES[tone ?? ""] ?? "neutral";
}

/** main's name for toneOf. */
export const toTone = toneOf;

/** A status: a round dot and its words. */
export function Status({ tone, children }: { tone?: string; children: ReactNode }) {
  return <span className="ea-st"><span className={`ea-dot is-${toneOf(tone)}`} aria-hidden />{children}</span>;
}

/** Status = round dot + text, never colour alone (CORE 13 §3). `plain` = dot + text in a row; otherwise the outlined chip. */
export function Badge({ children, tone, plain }: { children: ReactNode; tone?: string; plain?: boolean }) {
  const s = toneOf(tone);
  if (plain) return <span className="ea-st"><span className={`ea-dot is-${s}`} aria-hidden />{children}</span>;
  return <span className={`ea-chip is-${s}`}>{children}</span>;
}

const STATUS_TONE: [RegExp, Tone][] = [
  [/(UNPAID|CANCEL|VOID|DRAFT|INACTIVE|ARCHIV|NOT_STARTED|PASSIVE|WITHDRAWN)/, "neutral"],
  [/(REJECT|OVERDUE|BLOCK|FAILED|FAIL|DISPUTE|EXPIRED|LOST|TERMINATED|SUSPEND|INFECTED|QUALITY_ISSUE|BLACKLIST|ERROR|LATE)/, "stop"],
  [/(PENDING|WAIT|AWAIT|PARTIAL|HOLD|RETURNED|NEEDS|REQUIRED|CLARIF|TO_CHECK|DUE_SOON|REVIEW|DUE)/, "caution"],
  [/(SUBMITTED|IN_PROGRESS|PROGRESS|OPEN|SENT|PLANNED|ISSUED|NEW|SCHEDULED|ASSIGNED)/, "info"],
  [/(APPROVED|PAID|POSTED|COMPLETED|CLOSED|DONE|ACCEPTED|VERIFIED|SIGNED|RECEIVED|MATCHED|FULLY|READY|ACTIVE|PRESENT|VALID|FINALIZED|CONVERTED|COLLECTED|CONFIRMED)/, "go"],
];

/** The tone of a status code (branding_rules/07 §2): the same status looks the same in every module. */
export function statusTone(value: string): Tone {
  const v = value.toUpperCase();
  for (const [re, tone] of STATUS_TONE) if (re.test(v)) return tone;
  return "neutral";
}

export function StatusPill({ value, label }: { value: unknown; label?: ReactNode }) {
  const raw = String(value ?? "");
  if (!raw && !label) return null;
  return <Badge tone={statusTone(raw)}>{label ?? raw}</Badge>;
}

// ── alerts: a solid status fill for a state that blocks work ─────────────────

const ALERT_ICON: Record<string, LucideIcon> = { info: Info, danger: XCircle, warning: AlertTriangle, success: CheckCircle2, neutral: Info };
const ALERT_TONE: Record<string, string> = { info: "info", danger: "stop", warning: "caution", success: "go", neutral: "neutral" };

export function Alert({ tone = "info", title, children, action }: {
  tone?: "info" | "danger" | "warning" | "success" | "neutral"; title?: ReactNode; children?: ReactNode; action?: ReactNode;
}) {
  const Icon = ALERT_ICON[tone];
  return (
    <div className={`ea-alert is-${ALERT_TONE[tone]}`} role={tone === "danger" ? "alert" : "status"}>
      <span className="ea-alert-icon"><Icon aria-hidden /></span>
      <div className="ea-alert-text">
        {title ? <p className="ea-alert-title">{title}</p> : null}
        {children ? <div>{children}</div> : null}
      </div>
      {action ? <div className="ea-alert-act">{action}</div> : <span />}
    </div>
  );
}

// ── empty and error states ────────────────────────────────────────────────────

/** `heading`: the state is the whole page, so its title is the page's one h1. */
export function EmptyState({ children, title, icon: Icon = Inbox, action, compact, heading }: {
  children?: ReactNode; title?: ReactNode; icon?: LucideIcon; action?: ReactNode; compact?: boolean; heading?: boolean;
}) {
  const Title = heading ? "h1" : "p";
  return (
    <div className={`ea-empty${compact ? " is-compact" : ""}`}>
      <Icon aria-hidden />
      <Title className="ea-empty-t">{title ?? t.noResults}</Title>
      {children ? <p className="ea-meta">{children}</p> : null}
      {action ? <div>{action}</div> : null}
    </div>
  );
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  // a script error's own text is English and technical (branding_rules/07 §2: errors say what happened and what to do)
  return tr("Настана неочекувана грешка. Обидете се повторно; ако грешката се повтори, известете го администраторот.");
}

export function ErrorState({ error, onRetry, compact, heading }: { error: unknown; onRetry?: () => void; compact?: boolean; heading?: boolean }) {
  const status = error instanceof ApiError ? error.status : 0;
  const title = status === 403 ? t.forbiddenTitle : status === 404 ? t.notFoundTitle : t.loadFailed;
  return (
    <EmptyState icon={status === 403 ? XCircle : AlertTriangle} title={title} compact={compact} heading={heading}
      action={onRetry && status !== 403 && status !== 404 ? <Button size="sm" icon={RefreshCw} onClick={onRetry}>{t.retry}</Button> : undefined}>
      {errorText(error)}
    </EmptyState>
  );
}

/** Loading → skeleton/spinner, error → ErrorState with retry, otherwise the content. */
export function QueryState<T>({ q, children, skeleton }: {
  q: { isLoading: boolean; error: unknown; data?: T; refetch?: () => unknown };
  children: (data: T) => ReactNode;
  skeleton?: ReactNode;
}) {
  if (q.isLoading) return <>{skeleton ?? <Spinner />}</>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch ? () => void q.refetch!() : undefined} />;
  if (q.data === undefined) return null;
  return <>{children(q.data)}</>;
}

// ── page structure ────────────────────────────────────────────────────────────

/** The page head: an optional ancestor link (or eyebrow), the page's only h1, a sub-line, the actions on the right. */
export function PageHeader({ title, subtitle, back, status, actions, controls, children, media, eyebrow, display }: {
  title: ReactNode; subtitle?: ReactNode; back?: { to: string; label: string }; status?: ReactNode;
  actions?: ReactNode; children?: ReactNode; eyebrow?: ReactNode;
  /** Shown before the title block, as tall as it (a person's photo). */
  media?: ReactNode;
  /** Filters and the period picker: a row under the title, never among the actions (branding_rules/03, page head). */
  controls?: ReactNode;
  /** The board greeting (40px, one per page). */
  display?: boolean;
}) {
  return (
    <header className={`ea-page-head${display ? " is-greeting" : ""}`}>
      {media ? <div className="ea-page-media">{media}</div> : null}
      <div className="ea-page-text">
        {back ? <Link to={back.to} className="ea-page-parent"><ChevronLeft aria-hidden />{back.label}</Link>
          : eyebrow ? <span className="ea-eyebrow">{eyebrow}</span> : null}
        <h1 className="ea-page-title">{title}{status}</h1>
        {subtitle ? <div className="ea-page-sub">{subtitle}</div> : null}
        {children}
      </div>
      {actions ? <div className="ea-page-acts">{actions}</div> : null}
      {controls ? <div className="ea-page-controls">{controls}</div> : null}
    </header>
  );
}

/** A numbered section: mono "01", a title, a 2px ink rule (branding_rules/04). */
export function Section({ n, title, actions, children }: { n: number; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="ea-section" aria-label={typeof title === "string" ? title : undefined}>
      <div className="ea-section-row">
        <h2 className="ea-section-h" data-n={String(n).padStart(2, "0")}>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A panel (card): hairline sheet; head with title, meta and a link; body; quiet footer. */

export function Panel({ title, sub, actions, children, flush, foot, className, id }: {
  title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; foot?: ReactNode;
  className?: string; id?: string;
}) {
  const hid = useId();
  return (
    <section className={`ea-panel${flush ? " is-flush" : ""}${className ? ` ${className}` : ""}`} id={id}
      aria-labelledby={title ? hid : undefined}>
      {title || actions ? (
        <div className="ea-panel-head">
          <div className="ea-panel-ht">
            {title ? <h2 className="ea-panel-title" id={hid}>{title}</h2> : null}
            {sub ? <span className="ea-panel-meta">{sub}</span> : null}
          </div>
          {actions ? <div className="ea-panel-acts">{actions}</div> : null}
        </div>
      ) : null}
      <div className="ea-panel-body">{children}</div>
      {foot ? <div className="panel-foot">{foot}</div> : null}
    </section>
  );
}

// ── dialog & drawer ───────────────────────────────────────────────────────────

/** Esc in an open list or calendar closes that, not the dialog around it (the dialog hears Esc first). */
function keepOpenForPicker(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.closest?.("[aria-expanded='true'], .ea-dp, .combo-list")) e.preventDefault();
}

export function Modal({ title, description, onClose, children, footer, size, eyebrow, className }: {
  title: ReactNode; description?: ReactNode; onClose: () => void; children?: ReactNode; footer?: ReactNode;
  /** lg: a record's form; xl: a form around a wide table (a journal entry's lines). */
  size?: "sm" | "lg" | "xl"; eyebrow?: ReactNode; className?: string;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className={`dialog${size ? ` ${size}` : ""}${className ? ` ${className}` : ""}`} aria-describedby={description ? undefined : undefined}
          onEscapeKeyDown={keepOpenForPicker}
          onOpenAutoFocus={(e) => {
            // focus the first field, not the close button
            const first = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(".dialog-body input, .dialog-body select, .dialog-body textarea");
            if (first) { e.preventDefault(); first.focus(); }
          }}>
          <div className="dialog-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              {eyebrow ? <span className="ea-eyebrow">{eyebrow}</span> : null}
              <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
              {description ? <Dialog.Description className="desc">{description}</Dialog.Description> : <Dialog.Description className="sr-only">{title}</Dialog.Description>}
            </div>
            <Dialog.Close asChild><IconButton label={t.close} icon={X} size="sm" tip={false} /></Dialog.Close>
          </div>
          {children ? <div className="dialog-body">{children}</div> : null}
          {footer ? <div className="dialog-foot">{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Drawer({ title, onClose, children, actions, narrow, wide }: {
  title: ReactNode; onClose: () => void; children: ReactNode; actions?: ReactNode; narrow?: boolean;
  /** For a ledger card or another wide table. */
  wide?: boolean;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className={`drawer${narrow ? " narrow" : ""}${wide ? " wide" : ""}`} onOpenAutoFocus={(e) => e.preventDefault()} onEscapeKeyDown={keepOpenForPicker}>
          <div className="drawer-head">
            <Dialog.Title asChild><h2 className="truncate">{title}</h2></Dialog.Title>
            <Dialog.Description className="sr-only">{title}</Dialog.Description>
            {actions}
            <Dialog.Close asChild><IconButton label={t.close} icon={X} tip={false} /></Dialog.Close>
          </div>
          <div className="drawer-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ── menus, popovers, tooltips ─────────────────────────────────────────────────

export interface MenuEntry {
  label: ReactNode;
  icon?: LucideIcon;
  onSelect?: () => void;
  to?: string;
  danger?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  separatorBefore?: boolean;
  heading?: boolean;
}

export function Menu({ trigger, items, align = "end", label }: {
  trigger?: ReactNode; items: MenuEntry[]; align?: "start" | "end"; label?: string;
}) {
  if (!items.length) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        {trigger ?? <button type="button" className="btn btn-outline-secondary btn-icon" aria-label={label ?? t.moreActions}><MoreHorizontal aria-hidden /></button>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align={align} sideOffset={6} collisionPadding={8}>
          {items.map((item, i) => (
            <MenuRow key={i} item={item} />
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuRow({ item }: { item: MenuEntry }) {
  const Icon = item.icon;
  if (item.heading) return <DropdownMenu.Label className="menu-label">{item.label}</DropdownMenu.Label>;
  const body = <>{Icon ? <Icon aria-hidden /> : null}<span>{item.label}</span>{item.hint ? <span className="hint">{item.hint}</span> : null}</>;
  return (
    <>
      {item.separatorBefore ? <DropdownMenu.Separator className="menu-sep" /> : null}
      {item.to ? (
        <DropdownMenu.Item asChild disabled={item.disabled} className={`menu-item${item.danger ? " danger" : ""}`}>
          <Link to={item.to} style={{ textDecoration: "none" }}>{body}</Link>
        </DropdownMenu.Item>
      ) : (
        <DropdownMenu.Item disabled={item.disabled} className={`menu-item${item.danger ? " danger" : ""}`} onSelect={() => item.onSelect?.()}>
          {body}
        </DropdownMenu.Item>
      )}
    </>
  );
}

export function Popover({ trigger, children, align = "start", open, onOpenChange }: {
  trigger: ReactNode; children: ReactNode; align?: "start" | "end" | "center"; open?: boolean; onOpenChange?: (o: boolean) => void;
}) {
  return (
    <RxPopover.Root open={open} onOpenChange={onOpenChange}>
      <RxPopover.Trigger asChild>{trigger}</RxPopover.Trigger>
      <RxPopover.Portal>
        <RxPopover.Content className="popover" align={align} sideOffset={6} collisionPadding={8}>
          {children}
        </RxPopover.Content>
      </RxPopover.Portal>
    </RxPopover.Root>
  );
}

/** After 400ms on hover, at once on keyboard focus (branding_rules/06 §2). */
export function Tooltip({ content, children, side = "bottom" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "right" | "left" }) {
  // its own provider, so a tooltip also works outside the app shell (isolated screens, tests)
  return (
    <RxTooltip.Provider delayDuration={400} skipDelayDuration={300}>
      <RxTooltip.Root>
        <RxTooltip.Trigger asChild>{children}</RxTooltip.Trigger>
        <RxTooltip.Portal>
          <RxTooltip.Content className="tooltip" side={side} sideOffset={6}>{content}</RxTooltip.Content>
        </RxTooltip.Portal>
      </RxTooltip.Root>
    </RxTooltip.Provider>
  );
}

export const TooltipProvider = RxTooltip.Provider;

// ── tabs ──────────────────────────────────────────────────────────────────────

export function Tabs<T extends string>({ tabs, value, onChange, label }: {
  tabs: { key: T; label: ReactNode; count?: number | string }[]; value: T; onChange: (key: T) => void; label?: string;
}) {
  return (
    <RxTabs.Root value={value} onValueChange={(v) => onChange(v as T)} activationMode="manual">
      <RxTabs.List className="ea-tabs" aria-label={label}>
        {tabs.map((tab) => (
          <RxTabs.Trigger key={tab.key} value={tab.key}>
            {tab.label}
            {tab.count !== undefined && tab.count !== null && tab.count !== "" ? <span className="ea-tabs-n">{tab.count}</span> : null}
          </RxTabs.Trigger>
        ))}
      </RxTabs.List>
    </RxTabs.Root>
  );
}

// ── toasts: bottom right, at most 3, the solid status fill, past tense ───────

type ToastTone = "default" | "danger" | "success";
type ToastFn = (text: string, tone?: ToastTone, opts?: { action?: { label: string; onClick: () => void }; description?: string }) => void;

const push: ToastFn = (text, tone = "default", opts) => {
  const o = { description: opts?.description, action: opts?.action, duration: opts?.action ? 8000 : 5000 };
  // an error stays until it is closed (branding_rules/03, toasts)
  if (tone === "danger") sonner.error(text, { ...o, duration: Infinity });
  else if (tone === "success") sonner.success(text, o);
  else sonner.info(text, o);
};

const ToastContext = createContext<ToastFn>(push);

export function ToastProvider({ children, theme = "system" }: { children: ReactNode; theme?: "light" | "dark" | "system" }) {
  return (
    <ToastContext.Provider value={push}>
      {children}
      <Toaster position="bottom-right" theme={theme} closeButton visibleToasts={3} gap={8}
        toastOptions={{ unstyled: true, classNames: {
          toast: "ea-toast is-info", success: "is-go", error: "is-stop", warning: "is-caution", info: "is-info",
          title: "ea-toast-title", description: "ea-toast-desc", actionButton: "ea-toast-act", closeButton: "ea-toast-x", icon: "ea-toast-ic",
        } }} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ── the confirm dialog ────────────────────────────────────────────────────────

export interface ConfirmOptions {
  /** The question with the object: "Да се избрише фактурата ФА-2026-0142?" */
  title?: string;
  /** The consequence. */
  text: ReactNode;
  /** The action with its object: "Избриши фактура". */
  confirmLabel?: string;
  danger?: boolean;
}

/** `await confirm({title, text, confirmLabel, danger})`; focus starts on Откажи. */
export function useConfirm() {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const confirm = useCallback(
    (opts: ConfirmOptions | string, danger = false) =>
      new Promise<boolean>((resolve) => setState({ ...(typeof opts === "string" ? { text: opts, danger } : opts), resolve })),
    [],
  );
  const close = (ok: boolean) => { state?.resolve(ok); setState(null); };
  const dialog = state ? (
    <Modal size="sm" title={state.title ?? t.confirmTitle} onClose={() => close(false)}
      footer={<>
        <Button autoFocus onClick={() => close(false)}>{t.cancel}</Button>
        <Button variant={state.danger ? "danger-solid" : "primary"} onClick={() => close(true)}>
          {state.confirmLabel ?? t.confirm}
        </Button>
      </>}>
      <div className="ea-note">{state.text}</div>
    </Modal>
  ) : null;
  return { confirm, dialog };
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ea-kbd">{children}</kbd>;
}
