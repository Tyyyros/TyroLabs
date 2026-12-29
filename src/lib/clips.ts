export type LinkKind = "url" | "domain" | "filePath" | "email" | "mailto" | "ip" | "other";

export interface LinkInfo {
  kind: LinkKind;
  label: string;
  sub: string;
  badge: string;
  openTarget: string;
  isLinkLike: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
const WINDOWS_PATH_RE = /^[a-zA-Z]:[\\/]/;
const IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?$/;
const DOMAIN_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#].*)?$/i;

/** Vérifie qu'une URL appartient strictement à la liste blanche http/https/mailto. */
export function isSafeExternalUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > 4096) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:";
  } catch {
    return false;
  }
}

function fileLabel(value: string) {
  const parts = value.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || value;
}

function urlInfo(value: string, assumedScheme = false): LinkInfo | null {
  try {
    const url = new URL(assumedScheme ? `https://${value}` : value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }
    const suffix = `${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
    return {
      kind: assumedScheme ? "domain" : "url",
      label: url.hostname,
      sub: suffix || url.protocol.replace(":", ""),
      badge: assumedScheme ? "DOMAIN" : "URL",
      openTarget: url.href,
      isLinkLike: true,
    };
  } catch {
    return null;
  }
}

export function isLinkText(text: string): boolean {
  return getLinkInfo(text).isLinkLike;
}

export function getLinkInfo(text: string): LinkInfo {
  const value = text.trim();
  if (!value) {
    return { kind: "other", label: text, sub: "", badge: "OTHER", openTarget: text, isLinkLike: false };
  }

  // Chemins Windows locaux uniquement (les chemins UNC \\serveur\... sont exclus par sécurité).
  // Ouverts via `reveal_in_explorer` (/select) et jamais exécutés.
  if (WINDOWS_PATH_RE.test(value)) {
    return {
      kind: "filePath",
      label: fileLabel(value),
      sub: value,
      badge: "PATH",
      openTarget: value,
      isLinkLike: true,
    };
  }

  if (value.toLowerCase().startsWith("mailto:")) {
    const address = value.slice("mailto:".length);
    return {
      kind: "mailto",
      label: address || value,
      sub: address ? "URI" : value,
      badge: "MAILTO",
      openTarget: value,
      isLinkLike: true,
    };
  }

  if (EMAIL_RE.test(value)) {
    const [, domain] = value.split("@");
    return {
      kind: "email",
      label: value,
      sub: domain,
      badge: "EMAIL",
      openTarget: `mailto:${value}`,
      isLinkLike: true,
    };
  }

  if (value.startsWith("http://") || value.startsWith("https://")) {
    const parsed = urlInfo(value);
    if (parsed) return parsed;
  }

  if (IPV4_RE.test(value)) {
    return {
      kind: "ip",
      label: value,
      sub: `http://${value}`,
      badge: "IP",
      openTarget: `http://${value}`,
      isLinkLike: true,
    };
  }

  if (DOMAIN_RE.test(value)) {
    const parsed = urlInfo(value, true);
    if (parsed) return parsed;
  }

  return { kind: "other", label: value, sub: value, badge: "OTHER", openTarget: value, isLinkLike: false };
}

export function isLinkOrPath(text: string) {
  return getLinkInfo(text).isLinkLike;
}
