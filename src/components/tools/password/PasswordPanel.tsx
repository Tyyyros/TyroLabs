import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

import { useTheme } from "../../../lib/theme";
import { useI18n } from "../../../lib/i18n";
import type { StringKey } from "../../../lib/strings";
import { C, hexToRgba } from "../../../lib/colors";
import { getElementCenter, useFlaskActions } from "../../../lib/flask-fx";
import { Ic } from "../../icons";

type Mode = "random" | "passphrase";

interface PasswordResult {
  value: string;
  entropy_bits: number;
  score: number;
}

interface RandomOpts {
  length: number;
  upper: boolean;
  lower: boolean;
  digits: boolean;
  symbols: boolean;
  extra_chars: string;
  exclude_ambiguous: boolean;
}

interface PassphraseOpts {
  word_count: number;
  separator: string;
  capitalize: boolean;
  append_digits: boolean;
  append_symbol: boolean;
}

interface Props {
  fire: (msg: string) => void;
  privacyBlur?: boolean;
  privacyPeek?: boolean;
}

const STRENGTH_COLORS = ["#EF4444", "#F59E0B", "#FACC15", "#84CC16", "#22C55E"];
const STRENGTH_KEYS: StringKey[] = [
  "password.strength.0",
  "password.strength.1",
  "password.strength.2",
  "password.strength.3",
  "password.strength.4",
];

export function PasswordPanel({ fire, privacyBlur = false, privacyPeek = true }: Props) {
  const theme = useTheme();
  const { t } = useI18n();
  const { triggerCopyToFlask } = useFlaskActions();

  const [mode, setMode] = useState<Mode>("random");
  const [random, setRandom] = useState<RandomOpts>({
    length: 20,
    upper: true,
    lower: true,
    digits: true,
    symbols: true,
    extra_chars: "",
    exclude_ambiguous: false,
  });
  const [passphrase, setPassphrase] = useState<PassphraseOpts>({
    word_count: 5,
    separator: "-",
    capitalize: true,
    append_digits: true,
    append_symbol: false,
  });
  const [result, setResult] = useState<PasswordResult | null>(null);
  const [sessionHistory, setSessionHistory] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [autoClear, setAutoClear] = useState(true);
  const [clearDelaySec, setClearDelaySec] = useState<15 | 30 | 60>(30);
  const [clearCountdown, setClearCountdown] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const generationSeq = useRef(0);
  const lastResultRef = useRef<string | null>(null);
  const clearIntervalRef = useRef<number | null>(null);

  const stopClearTimer = useCallback(() => {
    if (clearIntervalRef.current) {
      window.clearInterval(clearIntervalRef.current);
      clearIntervalRef.current = null;
    }
    setClearCountdown(null);
  }, []);

  useEffect(() => {
    return () => {
      if (clearIntervalRef.current) window.clearInterval(clearIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (!autoClear) stopClearTimer();
  }, [autoClear, stopClearTimer]);

  const generate = useCallback(async () => {
    const seq = generationSeq.current + 1;
    generationSeq.current = seq;
    setRunning(true);
    try {
      const r =
        mode === "random"
          ? await invoke<PasswordResult>("generate_password", { opts: random })
          : await invoke<PasswordResult>("generate_passphrase", { opts: passphrase });
      if (generationSeq.current === seq) {
        const prevVal = lastResultRef.current;
        if (prevVal && prevVal !== r.value) {
          setSessionHistory((h) => [prevVal, ...h.filter((x) => x !== prevVal)].slice(0, 5));
        }
        lastResultRef.current = r.value;
        setResult(r);
      }
    } catch (e) {
      if (generationSeq.current !== seq) return;
      console.error("[generate_password] failed:", e);
      fire(t("password.error"));
    } finally {
      if (generationSeq.current === seq) setRunning(false);
    }
  }, [mode, random, passphrase, fire, t]);

  useEffect(() => {
    generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, random, passphrase]);

  const copySecret = (secret: string, sourceEl?: Element | null) => {
    invoke("copy_sensitive_password", {
      text: secret,
      autoClearSecs: autoClear ? clearDelaySec : 0,
    })
      .then(() => {
        triggerCopyToFlask(getElementCenter(sourceEl), "password");
        fire(t("password.copied"));
        stopClearTimer();
        if (autoClear) {
          let remaining: number = clearDelaySec;
          setClearCountdown(remaining);
          clearIntervalRef.current = window.setInterval(() => {
            remaining -= 1;
            if (remaining > 0) {
              setClearCountdown(remaining);
              return;
            }
            stopClearTimer();
            fire(t("password.autoclear.cleared"));
          }, 1000);
        }
      })
      .catch((e) => {
        console.error("[copy_sensitive_password] failed:", e);
        fire(t("toast.copy.failed"));
      });
  };

  const copyValue = (e?: React.MouseEvent<HTMLButtonElement>) => {
    if (!result) return;
    copySecret(result.value, e?.currentTarget);
  };

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        overflowY: "auto",
        padding: "16px 18px 20px",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Ic.Lock width={17} height={17} strokeWidth={theme.iconStroke} style={{ color: theme.accent }} />
        <span style={{ fontSize: 15, fontWeight: 600 }}>{t("password.title")}</span>
      </div>

      <ModeToggle mode={mode} setMode={setMode} />

      <Output
        result={result}
        running={running}
        onCopy={copyValue}
        onRegen={generate}
        privacyBlur={privacyBlur}
        privacyPeek={privacyPeek}
      />

      {mode === "random" ? (
        <RandomConfig opts={random} setOpts={setRandom} />
      ) : (
        <PassphraseConfig opts={passphrase} setOpts={setPassphrase} />
      )}

      <div
        style={{
          padding: "8px 14px",
          background: C.surface2,
          border: `1px solid ${C.border}`,
          borderRadius: 9,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <CheckRow
          label={t("password.autoclear")}
          value={autoClear}
          onChange={setAutoClear}
          last
        />
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {clearCountdown !== null && (
            <span
              style={{
                fontSize: 11,
                fontFamily: theme.fontMono,
                color: theme.accent,
                fontWeight: 600,
              }}
            >
              {t("password.autoclear.countdown", { sec: clearCountdown })}
            </span>
          )}
          {autoClear && (
            <div style={{ display: "flex", gap: 3 }}>
              {([15, 30, 60] as const).map((sec) => {
                const active = clearDelaySec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setClearDelaySec(sec)}
                    style={{
                      padding: "3px 7px",
                      fontSize: 10.5,
                      fontFamily: theme.fontMono,
                      fontWeight: active ? 600 : 400,
                      borderRadius: 5,
                      border: `1px solid ${active ? theme.accent : C.border}`,
                      background: active ? hexToRgba(theme.accent, 0.16) : C.bg,
                      color: active ? theme.accent : C.t2,
                      cursor: "pointer",
                    }}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {sessionHistory.length > 0 && (
        <Section title={t("password.history.title")}>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginBottom: 4 }}>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              style={{
                background: "transparent",
                border: `1px solid ${C.border}`,
                borderRadius: 5,
                padding: "2px 8px",
                fontSize: 10.5,
                color: C.t2,
                cursor: "pointer",
              }}
            >
              {showHistory ? "•••" : "ABC"}
            </button>
            <button
              type="button"
              onClick={() => setSessionHistory([])}
              style={{
                background: "transparent",
                border: `1px solid ${C.border}`,
                borderRadius: 5,
                padding: "2px 8px",
                fontSize: 10.5,
                color: C.t3,
                cursor: "pointer",
              }}
            >
              <Ic.Trash width={11} height={11} strokeWidth={2} />
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {sessionHistory.map((item, i) => (
              <PasswordHistoryRow
                key={`${i}-${item.slice(0, 8)}`}
                item={item}
                showHistory={showHistory}
                privacyBlur={privacyBlur}
                privacyPeek={privacyPeek}
                onCopy={(e) => copySecret(item, e.currentTarget)}
              />
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

function ModeBtn({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  const theme = useTheme();
  return (
    <button
      onClick={onClick}
      style={{
        flex: 1,
        padding: "8px 12px",
        fontSize: 12,
        fontFamily: theme.fontUI,
        background: active ? hexToRgba(theme.accent, 0.16) : C.surface2,
        border: `1px solid ${active ? theme.accent : C.border}`,
        color: active ? theme.accent : C.t1,
        borderRadius: 8,
        cursor: "pointer",
        fontWeight: active ? 600 : 400,
        transition: "all 0.12s",
      }}
    >
      {label}
    </button>
  );
}

function ModeToggle({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const { t } = useI18n();
  return (
    <div style={{ display: "flex", gap: 6 }}>
      <ModeBtn
        active={mode === "random"}
        label={t("password.mode.random")}
        onClick={() => setMode("random")}
      />
      <ModeBtn
        active={mode === "passphrase"}
        label={t("password.mode.passphrase")}
        onClick={() => setMode("passphrase")}
      />
    </div>
  );
}

function PasswordHistoryRow({
  item,
  showHistory,
  privacyBlur,
  privacyPeek,
  onCopy,
}: {
  item: string;
  showHistory: boolean;
  privacyBlur: boolean;
  privacyPeek: boolean;
  onCopy: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "5px 8px",
        borderRadius: 6,
        background: C.bg,
        border: `1px solid ${C.borderDim}`,
      }}
    >
      <span
        style={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          fontFamily: theme.fontMono,
          fontSize: 11.5,
          color: C.t2,
          filter: isBlurred ? "blur(6px)" : "none",
          opacity: isBlurred ? 0.6 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {showHistory ? item : "•".repeat(Math.min(20, Math.max(8, item.length)))}
      </span>
      <button
        onClick={onCopy}
        title={t("password.copy")}
        style={{
          background: "transparent",
          border: "none",
          color: C.t3,
          cursor: "pointer",
          padding: 4,
          display: "flex",
          borderRadius: 4,
          flexShrink: 0,
        }}
      >
        <Ic.Copy width={13} height={13} strokeWidth={2} />
      </button>
    </div>
  );
}

function Output({
  result,
  running,
  onCopy,
  onRegen,
  privacyBlur,
  privacyPeek,
}: {
  result: PasswordResult | null;
  running: boolean;
  onCopy: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onRegen: () => void;
  privacyBlur: boolean;
  privacyPeek: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);
  const score = result?.score ?? 0;
  return (
    <div
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "14px 16px",
        background: C.surface2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <input
          readOnly
          value={result?.value ?? ""}
          style={{
            flex: 1,
            minWidth: 0,
            background: C.bg,
            border: `1px solid ${C.border}`,
            borderRadius: 7,
            color: C.t1,
            fontSize: 13.5,
            fontFamily: theme.fontMono,
            padding: "10px 12px",
            outline: "none",
            filter: isBlurred ? "blur(7px)" : "none",
            opacity: isBlurred ? 0.65 : 1,
            transition: "filter 0.14s ease, opacity 0.14s ease",
          }}
        />
        <button
          onClick={onRegen}
          disabled={running}
          title={t("password.regenerate")}
          style={iconBtnStyle(theme.accent)}
        >
          <Ic.RefreshCw width={17} height={17} strokeWidth={2} />
        </button>
        <button onClick={onCopy} disabled={!result} title={t("password.copy")} style={iconBtnStyle(theme.accent)}>
          <Ic.Copy width={17} height={17} strokeWidth={2} />
        </button>
      </div>

      <StrengthMeter score={score} />

      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, gap: 8, flexWrap: "wrap" }}>
        <span style={{ color: C.t2, fontFamily: theme.fontMono }}>
          {result ? t("password.entropy", { bits: Math.round(result.entropy_bits) }) : ""}
        </span>
        <span style={{ color: STRENGTH_COLORS[score], fontWeight: 600 }}>
          {result ? t(STRENGTH_KEYS[score]) : ""}
        </span>
      </div>
    </div>
  );
}

function StrengthMeter({ score }: { score: number }) {
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 2,
            background: i <= score ? STRENGTH_COLORS[score] : C.border,
            transition: "background 0.18s",
          }}
        />
      ))}
    </div>
  );
}

function RandomConfig({
  opts,
  setOpts,
}: {
  opts: RandomOpts;
  setOpts: (o: RandomOpts) => void;
}) {
  const { t } = useI18n();
  return (
    <Section title={t("password.mode.random")}>
      <Row label={t("password.length")}>
        <RangeSlider
          min={8}
          max={64}
          value={opts.length}
          onChange={(v) => setOpts({ ...opts, length: v })}
        />
      </Row>
      <CheckRow label={t("password.classes.upper")} value={opts.upper} onChange={(v) => setOpts({ ...opts, upper: v })} />
      <CheckRow label={t("password.classes.lower")} value={opts.lower} onChange={(v) => setOpts({ ...opts, lower: v })} />
      <CheckRow label={t("password.classes.digits")} value={opts.digits} onChange={(v) => setOpts({ ...opts, digits: v })} />
      <CheckRow label={t("password.classes.symbols")} value={opts.symbols} onChange={(v) => setOpts({ ...opts, symbols: v })} />
      <Row label={t("password.extra")}>
        <TextInput
          value={opts.extra_chars}
          placeholder={t("password.extra.placeholder")}
          onChange={(v) => setOpts({ ...opts, extra_chars: v })}
        />
      </Row>
      <CheckRow
        label={t("password.exclude_ambiguous")}
        value={opts.exclude_ambiguous}
        onChange={(v) => setOpts({ ...opts, exclude_ambiguous: v })}
        last
      />
    </Section>
  );
}

function PassphraseConfig({
  opts,
  setOpts,
}: {
  opts: PassphraseOpts;
  setOpts: (o: PassphraseOpts) => void;
}) {
  const { t } = useI18n();
  return (
    <Section title={t("password.mode.passphrase")}>
      <Row label={t("password.passphrase.words")}>
        <RangeSlider
          min={3}
          max={7}
          value={opts.word_count}
          onChange={(v) => setOpts({ ...opts, word_count: v })}
        />
      </Row>
      <Row label={t("password.passphrase.separator")}>
        <SeparatorPicker value={opts.separator} onChange={(v) => setOpts({ ...opts, separator: v })} />
      </Row>
      <CheckRow label={t("password.passphrase.capitalize")} value={opts.capitalize} onChange={(v) => setOpts({ ...opts, capitalize: v })} />
      <CheckRow label={t("password.passphrase.digits")} value={opts.append_digits} onChange={(v) => setOpts({ ...opts, append_digits: v })} />
      <CheckRow label={t("password.passphrase.symbol")} value={opts.append_symbol} onChange={(v) => setOpts({ ...opts, append_symbol: v })} last />
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 2,
        padding: "12px 14px",
        background: C.surface2,
        border: `1px solid ${C.border}`,
        borderRadius: 10,
      }}
    >
      <div
        style={{
          fontSize: 10,
          letterSpacing: "0.08em",
          color: C.t3,
          fontFamily: theme.fontMono,
          textTransform: "uppercase",
          paddingBottom: 6,
        }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 10,
        padding: "8px 0",
        borderBottom: `1px solid ${C.borderDim}`,
      }}
    >
      <span style={{ fontSize: 12.5, color: C.t1 }}>{label}</span>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

function CheckRow({
  label,
  value,
  onChange,
  last,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
}) {
  const theme = useTheme();
  return (
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 0",
        borderBottom: last ? "none" : `1px solid ${C.borderDim}`,
        cursor: "pointer",
      }}
    >
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: theme.accent, cursor: "pointer" }}
      />
      <span style={{ fontSize: 12.5, color: C.t1 }}>{label}</span>
    </label>
  );
}

function RangeSlider({
  min,
  max,
  value,
  onChange,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (v: number) => void;
}) {
  const theme = useTheme();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        style={{ width: 110, accentColor: theme.accent }}
      />
      <span
        style={{
          fontSize: 12,
          color: theme.accent,
          fontFamily: theme.fontMono,
          minWidth: 24,
          textAlign: "right",
        }}
      >
        {value}
      </span>
    </div>
  );
}

function TextInput({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  const theme = useTheme();
  return (
    <input
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={{
        width: 124,
        background: C.bg,
        border: `1px solid ${C.border}`,
        borderRadius: 6,
        color: C.t1,
        fontSize: 12,
        fontFamily: theme.fontMono,
        padding: "5px 8px",
        outline: "none",
      }}
    />
  );
}

function SeparatorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const theme = useTheme();
  const opts = ["-", "_", ".", " "];
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {opts.map((s) => {
        const active = value === s;
        return (
          <button
            key={s}
            onClick={() => onChange(s)}
            style={{
              width: 28,
              height: 28,
              borderRadius: 6,
              border: `1px solid ${active ? theme.accent : C.border}`,
              background: active ? hexToRgba(theme.accent, 0.16) : C.bg,
              color: active ? theme.accent : C.t1,
              fontSize: 13,
              fontFamily: theme.fontMono,
              cursor: "pointer",
              fontWeight: active ? 700 : 400,
            }}
          >
            {s === " " ? "␣" : s}
          </button>
        );
      })}
    </div>
  );
}

function iconBtnStyle(color: string): React.CSSProperties {
  return {
    background: C.bg,
    border: `1px solid ${C.border}`,
    color,
    cursor: "pointer",
    padding: 8,
    borderRadius: 7,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  };
}
