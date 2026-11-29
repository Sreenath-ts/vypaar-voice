// The glowing orb at the centre of the home screen. Its look shows what Helper is doing:
// pulse while listening, spin while thinking, ripple while speaking.

export type OrbMode = "idle" | "listening" | "recording" | "thinking" | "speaking";

type Props = {
  mode: OrbMode;
  label: string;
  disabled?: boolean;
  onTap: () => void;
};

export default function Orb({ mode, label, disabled, onTap }: Props) {
  const tone = mode === "recording" ? "orb--magenta" : "";
  const motion =
    mode === "listening"
      ? "orb--listening"
      : mode === "recording"
        ? "orb--recording"
        : mode === "thinking"
          ? "orb--thinking"
          : mode === "speaking"
            ? "orb--speaking"
            : "";

  return (
    <div className="orb-stage">
      <div className={`orb-stage-inner ${motion}`} style={{ position: "absolute", inset: 0 }}>
        <span className="orb-ripple" aria-hidden />
        <span className="orb-ripple" aria-hidden />
        <span className="orb-ripple" aria-hidden />
        <span className="orb-ring" aria-hidden />
      </div>
      <button
        type="button"
        onClick={onTap}
        disabled={disabled}
        aria-label={label}
        className={`orb ${tone} ${motion}`}
      >
        <span className="sr-only">{label}</span>
      </button>
    </div>
  );
}
