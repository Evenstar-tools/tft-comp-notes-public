import { Check, LoaderCircle } from "lucide-react";

export function SaveState({
  busy,
  dirty,
  saved,
  copy = false,
}: {
  busy: boolean;
  dirty: boolean;
  saved: boolean;
  copy?: boolean;
}) {
  if (busy)
    return (
      <span className="save-state is-busy">
        <LoaderCircle size={12} className="spin" aria-hidden />
        保存中
      </span>
    );
  if (dirty)
    return (
      <span className="save-state is-dirty" title="修改已留在本浏览器，保存后写入云端">
        <i aria-hidden />
        {copy ? "副本未保存" : "未保存"}
      </span>
    );
  if (saved)
    return (
      <span className="save-state is-saved">
        <Check size={12} aria-hidden />
        {copy ? "副本已保存" : "已保存"}
      </span>
    );
  return null;
}
