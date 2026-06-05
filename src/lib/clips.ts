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
const UNC_PATH_RE = /^\\\\[^\\]+\\[^\\]+/;
const IPV4_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?$/;
const DOMAIN_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#].*)?$/i;

function fileLabel(value: string) {
  const parts = value.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || value;
}

function urlInfo(value: string, assumedScheme = false): LinkInfo | null {
  try {
    const url = new URL(assumedScheme ? `https://${value}` : value);
    const suffix = `${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
    return {
      kind: assumedScheme ? "domain" : url.protocol === "file:" ? "filePath" : "url",
      label: url.protocol === "file:" ? fileLabel(decodeURIComponent(url.pathname)) : url.hostname,
      sub: url.protocol === "file:" ? value : suffix || url.protocol.replace(":", ""),
      badge: url.protocol === "file:" ? "PATH" : assumedScheme ? "DOMAIN" : "URL",
      openTarget: url.protocol === "file:" ? value : url.href,
      isLinkLike: true,
    };
  } catch {
    return null;
  }
}

export function getLinkInfo(text: string): LinkInfo {
  const value = text.trim();
  if (!value) {
    return { kind: "other", label: text, sub: "", badge: "OTHER", openTarget: text, isLinkLike: false };
  }

  if (WINDOWS_PATH_RE.test(value) || UNC_PATH_RE.test(value)) {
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

  if (value.startsWith("http://") || value.startsWith("https://") || value.startsWith("file://")) {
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

  if (value.includes(".") && !/\s/.test(value) && value.length > 4) {
    const ext = value.split(".").pop()?.toLowerCase();
    if (ext && ext.length >= 2 && ext.length <= 6) {
      return {
        kind: "other",
        label: fileLabel(value),
        sub: value,
        badge: "FILE",
        openTarget: value,
        isLinkLike: true,
      };
    }
  }

  return { kind: "other", label: value, sub: value, badge: "OTHER", openTarget: value, isLinkLike: false };
}

export function isLinkOrPath(text: string) {
  return getLinkInfo(text).isLinkLike;
}
