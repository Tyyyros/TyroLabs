import { memo } from "react";
import { hexToRgba } from "../../lib/colors";
import { splitHighlightSegments } from "../../lib/search-query";

interface Props {
  text: string;
  terms?: string[];
  accent: string;
}

export const HighlightedText = memo(function HighlightedText({ text, terms, accent }: Props) {
  if (!terms || terms.length === 0) return <>{text}</>;
  const segments = splitHighlightSegments(text, terms);
  if (segments.length === 1 && !segments[0].match) return <>{text}</>;

  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark
            key={i}
            style={{
              background: hexToRgba(accent, 0.24),
              color: "inherit",
              borderRadius: 3,
              padding: "0 1px",
            }}
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
});
