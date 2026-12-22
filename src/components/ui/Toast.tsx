import { C } from "../../lib/colors";

export function Toast({ msg }: { msg: string }) {
  return (
    <div
      style={{
        position: "fixed",
        bottom: 36,
        left: "50%",
        transform: "translateX(-50%)",
        background: C.surface3,
        border: `1px solid ${C.border}`,
        borderRadius: 8,
        padding: "7px 16px",
        fontSize: 11.5,
        color: C.t1,
        fontFamily: "var(--font-mono)",
        zIndex: 900,
        maxWidth: "calc(100vw - 32px)",
        textAlign: "center",
        boxShadow: C.shadowElevated,
        backdropFilter: "blur(12px)",
        pointerEvents: "none",
        animation: "toastFade 0.18s ease-out forwards",
      }}
    >
      <style>{`
        @keyframes toastFade {
          from { opacity: 0; transform: translate(-50%, 8px); }
          to { opacity: 1; transform: translate(-50%, 0); }
        }
      `}</style>
      {msg}
    </div>
  );
}
