import { useEffect, useMemo, useState } from "react";
import { useTheme } from "../../lib/theme";
import { useI18n } from "../../lib/i18n";
import { C, hexToRgba } from "../../lib/colors";
import { copyTextSilently } from "../../lib/clipboard-store";
import {
  computeLineDiff,
  convertDataFormat,
  decodeJwtFull,
  generateUlid,
  generateUuid,
  md5Hex,
  runRegexTest,
  webCryptoHash,
  webCryptoHmacSha256,
  type DataFormat,
} from "../../lib/dev-utils";
import { Ic } from "../icons";

type DevToolId = "jwt" | "regex" | "diff" | "hash" | "convert" | "timestamp";

interface Props {
  privacyBlur?: boolean;
  privacyPeek?: boolean;
  fire: (msg: string) => void;
}

export function DevUtilsTab({ privacyBlur = false, privacyPeek = true, fire }: Props) {
  const theme = useTheme();
  const { t, lang } = useI18n();
  const [subTool, setSubTool] = useState<DevToolId>("jwt");
  const [hov, setHov] = useState(false);
  const isBlurred = privacyBlur && !(privacyPeek && hov);

  const copyOut = (text: string) => {
    if (!text) return;
    copyTextSilently(text)
      .then(() => fire(t("toast.copied")))
      .catch(() => fire(t("toast.copy.failed")));
  };

  // JWT
  const [jwtInput, setJwtInput] = useState("");
  const jwtDecoded = useMemo(() => (jwtInput.trim() ? decodeJwtFull(jwtInput) : null), [jwtInput]);

  // Regex
  const [rxPattern, setRxPattern] = useState("\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b");
  const [rxFlags, setRxFlags] = useState("gi");
  const [rxSample, setRxSample] = useState("Contact : alice@exemple.fr ou bob.martin@tyrolabs.dev");
  const rxRes = useMemo(() => runRegexTest(rxPattern, rxFlags, rxSample), [rxPattern, rxFlags, rxSample]);

  // Diff
  const [diffLeft, setDiffLeft] = useState("ligne 1\nligne 2\nligne 3");
  const [diffRight, setDiffRight] = useState("ligne 1\nligne 2 modifiée\nligne 3\nligne 4");
  const diffLines = useMemo(() => computeLineDiff(diffLeft, diffRight), [diffLeft, diffRight]);

  // ID & Hash
  const [genId, setGenId] = useState(() => generateUuid());
  const [genUlid, setGenUlid] = useState(() => generateUlid());
  const [hashInput, setHashInput] = useState("TyroLabs");
  const [hmacKey, setHmacKey] = useState("");
  const [hashes, setHashes] = useState<{
    md5: string;
    sha1: string;
    sha256: string;
    sha512: string;
    hmac: string;
  }>({ md5: "", sha1: "", sha256: "", sha512: "", hmac: "" });

  useEffect(() => {
    let alive = true;
    const md5 = md5Hex(hashInput);
    Promise.all([
      webCryptoHash("SHA-1", hashInput),
      webCryptoHash("SHA-256", hashInput),
      webCryptoHash("SHA-512", hashInput),
      hmacKey ? webCryptoHmacSha256(hmacKey, hashInput) : Promise.resolve(""),
    ])
      .then(([sha1, sha256, sha512, hmac]) => {
        if (alive) setHashes({ md5, sha1, sha256, sha512, hmac });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [hashInput, hmacKey]);

  // Formats
  const [fromFmt, setFromFmt] = useState<DataFormat>("json");
  const [toFmt, setToFmt] = useState<DataFormat>("yaml");
  const [fmtInput, setFmtInput] = useState('{\n  "nom": "TyroLabs",\n  "version": "1.2",\n  "actif": true\n}');
  const fmtRes = useMemo(() => convertDataFormat(fmtInput, fromFmt, toFmt), [fmtInput, fromFmt, toFmt]);

  // Timestamp
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [dateInput, setDateInput] = useState(() => new Date().toISOString().slice(0, 16));
  const tsParsed = useMemo(() => {
    const num = Number(tsInput.trim());
    if (!tsInput.trim() || !Number.isFinite(num)) return null;
    const ms = Math.abs(num) > 1e11 ? num : num * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return {
      local: d.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "medium",
      }),
      iso: d.toISOString(),
      sec: String(Math.floor(ms / 1000)),
      ms: String(Math.floor(ms)),
    };
  }, [tsInput, lang]);

  const dateParsed = useMemo(() => {
    if (!dateInput) return null;
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    return {
      sec: String(Math.floor(d.getTime() / 1000)),
      ms: String(d.getTime()),
      iso: d.toISOString(),
    };
  }, [dateInput]);

  const tools: Array<{ id: DevToolId; label: string }> = [
    { id: "jwt", label: "JWT" },
    { id: "regex", label: "Regex" },
    { id: "diff", label: t("dev.tool.diff") },
    { id: "hash", label: t("dev.tool.hash") },
    { id: "convert", label: t("dev.tool.convert") },
    { id: "timestamp", label: t("dev.tool.timestamp") },
  ];

  const boxStyle: React.CSSProperties = {
    width: "100%",
    padding: "8px 10px",
    borderRadius: 8,
    border: `1px solid ${C.border}`,
    background: C.surface2,
    color: C.t1,
    fontSize: 12,
    fontFamily: theme.fontMono,
    outline: "none",
    boxSizing: "border-box",
    resize: "vertical",
  };

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0 }}>
      {/* En-tête + barre d'outils */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          padding: "7px 12px",
          borderBottom: `1px solid ${C.border}`,
          background: C.surface1,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Ic.Wrench width={15} height={15} style={{ color: theme.accent }} strokeWidth={2} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: C.t1 }}>{t("nav.devutils")}</span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {tools.map((item) => {
            const active = subTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTool(item.id)}
                style={{
                  height: 25,
                  padding: "0 9px",
                  borderRadius: 6,
                  border: `1px solid ${active ? hexToRgba(theme.accent, 0.55) : C.border}`,
                  background: active ? hexToRgba(theme.accent, 0.16) : C.surface2,
                  color: active ? theme.accent : C.t2,
                  fontSize: 11,
                  fontWeight: active ? 600 : 500,
                  cursor: "pointer",
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Corps */}
      <div
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => setHov(false)}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "12px 14px 18px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          filter: isBlurred ? "blur(7px)" : "none",
          opacity: isBlurred ? 0.65 : 1,
          transition: "filter 0.14s ease, opacity 0.14s ease",
        }}
      >
        {subTool === "jwt" && (
          <>
            <textarea
              value={jwtInput}
              onChange={(e) => setJwtInput(e.target.value)}
              rows={4}
              placeholder={t("dev.jwt.placeholder")}
              style={boxStyle}
            />
            {jwtDecoded && !jwtDecoded.ok && (
              <div style={{ fontSize: 11.5, color: C.danger }}>{jwtDecoded.error}</div>
            )}
            {jwtDecoded && jwtDecoded.ok && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 10 }}>
                <ResultBlock title={t("dev.jwt.header")} value={jwtDecoded.data.header} onCopy={copyOut} />
                <ResultBlock
                  title={t("dev.jwt.payload")}
                  badge={
                    jwtDecoded.data.expiresAt
                      ? {
                          text: jwtDecoded.data.expired
                            ? `${t("dev.jwt.expired")} (${jwtDecoded.data.expiresAt})`
                            : `${t("dev.jwt.valid")} (${jwtDecoded.data.expiresAt})`,
                          color: jwtDecoded.data.expired ? C.danger : "#10b981",
                        }
                      : undefined
                  }
                  value={jwtDecoded.data.payload}
                  onCopy={copyOut}
                />
              </div>
            )}
          </>
        )}

        {subTool === "regex" && (
          <>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                value={rxPattern}
                onChange={(e) => setRxPattern(e.target.value)}
                placeholder={t("dev.regex.pattern")}
                style={{ ...boxStyle, flex: "1 1 200px", height: 32, padding: "0 10px" }}
              />
              <input
                value={rxFlags}
                onChange={(e) => setRxFlags(e.target.value)}
                placeholder="gi"
                style={{ ...boxStyle, width: 72, height: 32, padding: "0 10px", textAlign: "center" }}
              />
            </div>
            {rxRes.error && <div style={{ fontSize: 11.5, color: C.danger }}>{rxRes.error}</div>}
            <textarea
              value={rxSample}
              onChange={(e) => setRxSample(e.target.value)}
              rows={4}
              placeholder={t("dev.regex.sample")}
              style={boxStyle}
            />
            <div style={{ fontSize: 11, fontFamily: theme.fontMono, color: theme.accent, fontWeight: 600 }}>
              {t("dev.regex.count", { n: rxRes.matches.length })}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {rxRes.matches.slice(0, 60).map((m, idx) => (
                <button
                  key={`${m.index}-${idx}`}
                  type="button"
                  onClick={() => copyOut(m.text)}
                  title={t("ctx.copy")}
                  style={{
                    padding: "4px 8px",
                    borderRadius: 6,
                    border: `1px solid ${hexToRgba(theme.accent, 0.4)}`,
                    background: hexToRgba(theme.accent, 0.12),
                    color: C.t1,
                    fontSize: 11.5,
                    fontFamily: theme.fontMono,
                    cursor: "pointer",
                  }}
                >
                  {m.text}
                  {m.groups.length > 0 && (
                    <span style={{ color: C.t3, marginLeft: 5 }}>({m.groups.join(", ")})</span>
                  )}
                </button>
              ))}
            </div>
          </>
        )}

        {subTool === "diff" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))", gap: 8 }}>
              <textarea value={diffLeft} onChange={(e) => setDiffLeft(e.target.value)} rows={5} placeholder={t("dev.diff.left")} style={boxStyle} />
              <textarea value={diffRight} onChange={(e) => setDiffRight(e.target.value)} rows={5} placeholder={t("dev.diff.right")} style={boxStyle} />
            </div>
            <div
              style={{
                borderRadius: 8,
                border: `1px solid ${C.border}`,
                background: C.surface2,
                overflow: "hidden",
                fontFamily: theme.fontMono,
                fontSize: 11.5,
              }}
            >
              {diffLines.map((line, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    gap: 8,
                    padding: "2px 8px",
                    background:
                      line.kind === "add"
                        ? "rgba(16, 185, 129, 0.14)"
                        : line.kind === "del"
                          ? "rgba(239, 68, 68, 0.14)"
                          : "transparent",
                    color:
                      line.kind === "add"
                        ? "#10b981"
                        : line.kind === "del"
                          ? "#ef4444"
                          : C.t2,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  <span style={{ width: 14, flexShrink: 0, fontWeight: 700 }}>
                    {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
                  </span>
                  <span>{line.text || " "}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {subTool === "hash" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 8 }}>
              <QuickRow
                label="UUID v4"
                value={genId}
                onCopy={() => copyOut(genId)}
                onRegen={() => setGenId(generateUuid())}
              />
              <QuickRow
                label="ULID"
                value={genUlid}
                onCopy={() => copyOut(genUlid)}
                onRegen={() => setGenUlid(generateUlid())}
              />
            </div>

            <textarea
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
              rows={3}
              placeholder={t("dev.hash.input")}
              style={boxStyle}
            />
            <input
              value={hmacKey}
              onChange={(e) => setHmacKey(e.target.value)}
              placeholder={t("dev.hash.hmacKey")}
              style={{ ...boxStyle, height: 32, padding: "0 10px" }}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <QuickRow label="SHA-256" value={hashes.sha256} onCopy={() => copyOut(hashes.sha256)} />
              <QuickRow label="SHA-512" value={hashes.sha512} onCopy={() => copyOut(hashes.sha512)} />
              <QuickRow label="MD5" value={hashes.md5} onCopy={() => copyOut(hashes.md5)} />
              <QuickRow label="SHA-1" value={hashes.sha1} onCopy={() => copyOut(hashes.sha1)} />
              {hmacKey && (
                <QuickRow label="HMAC-SHA256" value={hashes.hmac} onCopy={() => copyOut(hashes.hmac)} />
              )}
            </div>
          </>
        )}

        {subTool === "convert" && (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <FormatSelector value={fromFmt} onChange={setFromFmt} />
              <Ic.ArrowLeftRight width={14} height={14} style={{ color: C.t3 }} />
              <FormatSelector value={toFmt} onChange={setToFmt} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 10 }}>
              <textarea
                value={fmtInput}
                onChange={(e) => setFmtInput(e.target.value)}
                rows={9}
                style={boxStyle}
              />
              {fmtRes.ok ? (
                <ResultBlock title={toFmt.toUpperCase()} value={fmtRes.output} onCopy={copyOut} />
              ) : (
                <div style={{ padding: 10, borderRadius: 8, background: C.surface2, color: C.danger, fontSize: 12 }}>
                  {fmtRes.error}
                </div>
              )}
            </div>
          </>
        )}

        {subTool === "timestamp" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(250px, 100%), 1fr))", gap: 12 }}>
            <div style={{ padding: 12, borderRadius: 10, background: C.surface2, border: `1px solid ${C.border}`, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: C.t1 }}>{t("dev.ts.toDate")}</span>
                <button
                  type="button"
                  onClick={() => setTsInput(String(Math.floor(Date.now() / 1000)))}
                  style={{
                    height: 22,
                    padding: "0 8px",
                    borderRadius: 5,
                    border: `1px solid ${hexToRgba(theme.accent, 0.45)}`,
                    background: hexToRgba(theme.accent, 0.14),
                    color: theme.accent,
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {t("dev.ts.now")}
                </button>
              </div>
              <input
                value={tsInput}
                onChange={(e) => setTsInput(e.target.value)}
                style={{ ...boxStyle, height: 32, padding: "0 10px" }}
              />
              {tsParsed && (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <QuickRow label={t("dev.ts.local")} value={tsParsed.local} onCopy={() => copyOut(tsParsed.local)} />
                  <QuickRow label="AAAA-MM-JJ" value={tsParsed.iso} onCopy={() => copyOut(tsParsed.iso)} />
                </div>
              )}
            </div>

            <div style={{ padding: 12, borderRadius: 10, background: C.surface2, border: `1px solid ${C.border}`, display: "flex", flexDirection: "column", gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: C.t1 }}>{t("dev.ts.toUnix")}</span>
              <input
                type="datetime-local"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                style={{ ...boxStyle, height: 32, padding: "0 10px" }}
              />
              {dateParsed && (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <QuickRow label={t("dev.ts.seconds")} value={dateParsed.sec} onCopy={() => copyOut(dateParsed.sec)} />
                  <QuickRow label={t("dev.ts.millis")} value={dateParsed.ms} onCopy={() => copyOut(dateParsed.ms)} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FormatSelector({ value, onChange }: { value: DataFormat; onChange: (v: DataFormat) => void }) {
  const theme = useTheme();
  const options: DataFormat[] = ["json", "yaml", "toml", "csv"];
  return (
    <div style={{ display: "inline-flex", gap: 3, background: C.surface2, padding: 2, borderRadius: 7, border: `1px solid ${C.border}` }}>
      {options.map((fmt) => {
        const active = value === fmt;
        return (
          <button
            key={fmt}
            type="button"
            onClick={() => onChange(fmt)}
            style={{
              height: 22,
              padding: "0 8px",
              borderRadius: 5,
              border: "none",
              background: active ? theme.accent : "transparent",
              color: active ? "#fff" : C.t2,
              fontSize: 10.5,
              fontWeight: 600,
              fontFamily: theme.fontMono,
              cursor: "pointer",
            }}
          >
            {fmt.toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}

function ResultBlock({
  title,
  badge,
  value,
  onCopy,
}: {
  title: string;
  badge?: { text: string; color: string };
  value: string;
  onCopy: (v: string) => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <div
      style={{
        borderRadius: 9,
        border: `1px solid ${C.border}`,
        background: C.surface2,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        style={{
          padding: "5px 9px",
          borderBottom: `1px solid ${C.borderDim}`,
          background: C.surface1,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <span style={{ fontSize: 10.5, fontWeight: 700, color: C.t2, fontFamily: theme.fontMono }}>
          {title}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {badge && (
            <span style={{ fontSize: 10, fontWeight: 600, color: badge.color }}>{badge.text}</span>
          )}
          <button
            type="button"
            onClick={() => onCopy(value)}
            style={{
              height: 20,
              padding: "0 6px",
              borderRadius: 5,
              border: `1px solid ${C.borderDim}`,
              background: "transparent",
              color: C.t2,
              fontSize: 10,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Ic.Copy width={10} height={10} />
            {t("ctx.copy")}
          </button>
        </div>
      </div>
      <pre
        style={{
          margin: 0,
          padding: "8px 10px",
          fontSize: 11.5,
          fontFamily: theme.fontMono,
          color: C.t1,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          maxHeight: 230,
          overflowY: "auto",
        }}
      >
        {value}
      </pre>
    </div>
  );
}

function QuickRow({
  label,
  value,
  onCopy,
  onRegen,
}: {
  label: string;
  value: string;
  onCopy: () => void;
  onRegen?: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 7,
        padding: "5px 8px",
        borderRadius: 7,
        background: C.surface1,
        border: `1px solid ${C.borderDim}`,
        minWidth: 0,
      }}
    >
      <span style={{ fontSize: 10, fontFamily: theme.fontMono, fontWeight: 700, color: theme.accent, flexShrink: 0 }}>
        {label}
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 11,
          fontFamily: theme.fontMono,
          color: C.t1,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={value}
      >
        {value}
      </span>
      {onRegen && (
        <button
          type="button"
          onClick={onRegen}
          title={t("sys.refresh")}
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            border: "none",
            background: "transparent",
            color: C.t2,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ic.RefreshCw width={12} height={12} />
        </button>
      )}
      <button
        type="button"
        onClick={onCopy}
        title={t("ctx.copy")}
        style={{
          width: 22,
          height: 22,
          borderRadius: 5,
          border: "none",
          background: "transparent",
          color: C.t2,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ic.Copy width={12} height={12} />
      </button>
    </div>
  );
}
