import { ChevronsUpDown } from "lucide-react";
import "./duel-trigger.css";

export function DuelTrigger({ onClick, disabled, inEditor = false }: {
  onClick: () => void;
  disabled?: boolean;
  inEditor?: boolean;
}) {
  return <button type="button" className="duel-trigger" onClick={onClick} disabled={disabled}
    aria-label="双棋盘对位" aria-haspopup={inEditor ? "dialog" : undefined}>
    <ChevronsUpDown size={18} strokeWidth={2} aria-hidden />
  </button>;
}
