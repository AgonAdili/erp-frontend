/** Reading stickers: a handheld scanner (it types the number and Enter, like a keyboard, on any device), the phone
 * or laptop camera (the browser's own barcode reader where there is one, else our Code 128 reader), or the number
 * typed by hand. A sound and a vibration say how a scan went, so the counter can keep their eyes on the assets. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Button, IconButton } from "@/components/ui";
import { icon, X } from "@/components/icons";
import { tr } from "@/i18n";

import { decodeImage } from "./code128";

export const ScanIcon = icon("scanner-linear");
export const CameraIcon = icon("camera-linear");
export const SoundOn = icon("volume-loud-linear");
export const SoundOff = icon("volume-cross-linear");
export const TorchIcon = icon("flashlight-linear");

// ── sound ────────────────────────────────────────────────────────────────────

export type Feedback = "ok" | "warn" | "error" | "info";
let audio: AudioContext | null = null;

/** A short tone per outcome: one high beep (found), two middle (look at it), one low and long (refused). */
export function signal(kind: Feedback, sound = true) {
  try { navigator.vibrate?.(kind === "ok" ? 40 : kind === "error" ? [120, 60, 120] : [60, 40, 60]); } catch { /* no vibration */ }
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    const tones: [number, number, number][] = kind === "ok" ? [[1320, 0, 0.09]] : kind === "info" ? [[990, 0, 0.08]]
      : kind === "warn" ? [[740, 0, 0.09], [740, 0.14, 0.09]] : [[220, 0, 0.32]];
    for (const [freq, at, len] of tones) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = kind === "error" ? "sawtooth" : "sine";
      osc.frequency.value = freq;
      const t0 = audio.currentTime + at;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0);
      osc.stop(t0 + len + 0.02);
    }
  } catch { /* audio unavailable */ }
}

// ── handheld scanner ─────────────────────────────────────────────────────────

/** A handheld scanner types fast and ends with Enter. Caught anywhere on the page (no field needs the focus), but
 * not while a person types in another field or a dialog is open. */
export function useWedgeScanner(onCode: (code: string) => void, enabled = true) {
  const buf = useRef<{ text: string; last: number }>({ text: "", last: 0 });
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest?.("[data-scan-input]")) return;        // the scan field handles its own Enter
      if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      const b = buf.current;
      if (now - b.last > 80) b.text = "";
      b.last = now;
      if (e.key === "Enter" || e.key === "Tab") {
        if (b.text.length >= 4) { e.preventDefault(); cb.current(b.text); }
        b.text = "";
      } else if (e.key.length === 1) {
        b.text += e.key;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** The field a scan lands in (and where a number is typed by hand). Enter sends it; it keeps the focus. */
export function ScanField({ onCode, busy, placeholder, autoFocus = true, label }: {
  onCode: (code: string) => void; busy?: boolean; placeholder?: string; autoFocus?: boolean; label?: string;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const send = () => {
    const code = text.trim();
    if (!code) return;
    setText("");
    onCode(code);
    ref.current?.focus();
  };
  return (
    <form className="fa-scanfield" onSubmit={(e) => { e.preventDefault(); send(); }} data-scan-input>
      <ScanIcon aria-hidden />
      <input ref={ref} className="form-control" value={text} onChange={(e) => setText(e.target.value)} inputMode="text"
        autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" aria-label={label ?? tr("Бар-код или шифра")}
        placeholder={placeholder ?? tr("Скенирајте етикета или внесете шифра…")} />
      <Button type="submit" variant="primary" busy={busy} disabled={!text.trim()}>{tr("Внеси")}</Button>
    </form>
  );
}

// ── camera ───────────────────────────────────────────────────────────────────

interface NativeDetector { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> }
type DetectorCtor = new (opts: { formats: string[] }) => NativeDetector;

async function nativeDetector(): Promise<NativeDetector | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? ["code_128"];
    const want = ["code_128", "ean_13", "qr_code"].filter((f) => formats.includes(f));
    return want.length ? new Ctor({ formats: want }) : null;
  } catch {
    return null;
  }
}

export type CameraState = "off" | "starting" | "on" | "denied" | "unavailable";

/** The rear camera, read a few times a second; the same code is not reported again within 2.5 s. */
export function useCamera(onCode: (code: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>("off");
  const [torch, setTorch] = useState<boolean | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const cb = useRef(onCode);
  cb.current = onCode;

  const stop = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setTorch(null);
    setState((s) => (s === "denied" || s === "unavailable" ? s : "off"));
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setState("unavailable"); return; }
    setState("starting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
      });
      stream.current = media;
      const video = videoRef.current;
      if (!video) { media.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = media;
      await video.play().catch(() => undefined);
      const track = media.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
      setTorch(caps.torch ? false : null);
      setState("on");
      const native = await nativeDetector();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const tick = async () => {
        if (!stream.current || !videoRef.current) return;
        const v = videoRef.current;
        let code: string | null = null;
        if (v.readyState >= 2 && v.videoWidth) {
          try {
            if (native) {
              const hits = await native.detect(v);
              code = hits[0]?.rawValue ?? null;
            } else if (ctx) {
              // the middle band of the picture, at most 960 px wide, as grey values
              const w = Math.min(960, v.videoWidth), h = Math.round((w / v.videoWidth) * v.videoHeight * 0.5);
              canvas.width = w; canvas.height = h;
              ctx.drawImage(v, 0, v.videoHeight * 0.25, v.videoWidth, v.videoHeight * 0.5, 0, 0, w, h);
              const px = ctx.getImageData(0, 0, w, h).data;
              const gray = new Uint8ClampedArray(w * h);
              for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
              code = decodeImage(gray, w, h);
            }
          } catch { /* a frame that could not be read */ }
        }
        if (code) {
          const now = Date.now();
          if (code !== last.current.code || now - last.current.at > 2500) {
            last.current = { code, at: now };
            cb.current(code);
          }
        }
        timer.current = window.setTimeout(() => void tick(), native ? 180 : 120);
      };
      void tick();
    } catch (err) {
      const name = (err as { name?: string }).name;
      setState(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
    }
  }, []);

  const toggleTorch = useCallback(async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch { /* not supported after all */ }
  }, [torch]);

  useEffect(() => stop, [stop]);
  return { videoRef, state, start, stop, torch, toggleTorch };
}

/** The camera view with its aiming frame; started on request (a browser asks for the camera once). */
export function CameraView({ onCode, flash, children }: {
  onCode: (code: string) => void;
  /** Colour of the frame for a moment after a scan. */
  flash?: Feedback | null;
  children?: ReactNode;
}) {
  const cam = useCamera(onCode);
  const on = cam.state === "on" || cam.state === "starting";
  return (
    <div className={`fa-camera${on ? " is-on" : ""}${flash ? ` flash-${flash}` : ""}`}>
      <video ref={cam.videoRef} playsInline muted aria-label={tr("Камера")} />
      {on ? (
        <>
          <div className="fa-camera-aim" aria-hidden><span /></div>
          <div className="fa-camera-tools">
            {cam.torch !== null ? <IconButton label={tr("Светло")} icon={TorchIcon} onClick={() => void cam.toggleTorch()}
              className={cam.torch ? "is-active" : undefined} /> : null}
            <IconButton label={tr("Исклучи камера")} icon={X} onClick={cam.stop} />
          </div>
          {children}
        </>
      ) : (
        <div className="fa-camera-off">
          <CameraIcon aria-hidden />
          {cam.state === "denied" ? <p className="small">{tr("Прелистувачот нема дозвола за камерата. Дозволете ја во поставките на страницата, или користете рачен скенер.")}</p>
            : cam.state === "unavailable" ? <p className="small">{tr("Камерата не е достапна на овој уред. Користете рачен скенер или внесете ја шифрата.")}</p>
              : <p className="small muted">{tr("Насочете ја камерата кон бар-кодот на етикетата.")}</p>}
          <Button icon={CameraIcon} onClick={() => void cam.start()}>{tr("Вклучи камера")}</Button>
        </div>
      )}
    </div>
  );
}
