import { useId } from "react";

type Field = {
  name: string;
  limit?: number;
  label: string;
  value: string;
  onChange: (value: string) => void;
};

export function OwnerCardCopy({ title, fields, onRestore, onClose, onSave, onManage, busy, unsaved, disabled }: {
  title: string;
  fields: Field[];
  onRestore: () => void;
  onClose: () => void;
  onSave: () => void;
  onManage?: () => void;
  busy: boolean;
  unsaved: boolean;
  disabled: boolean;
}) {
  const id = useId();
  return <form className="owner-card-copy" aria-label={`编辑${title}文案`} onSubmit={event => {
    event.preventDefault();
    onSave();
  }}>
    <fieldset disabled={disabled || busy}>
      <div className="owner-card-copy-fields">
        {fields.map(({ name, label, value, onChange, limit }, index) => <div key={name}>
          <div className="owner-card-copy-label">
            <label htmlFor={id + name}>{label}</label>
            <button type="button" aria-label={`清空${label}`} disabled={!value} onClick={() => onChange("")}>清空</button>
          </div>
          <textarea id={id + name} autoFocus={index === 0} value={value} rows={limit ? 1 : 2} maxLength={limit ?? 240}
            placeholder="留空时隐藏" onChange={event => onChange(event.target.value)} />
        </div>)}
      </div>
      <div className="owner-card-copy-actions">
        <button type="button" onClick={onRestore}>恢复原文</button>
        {onManage && <button type="button" onClick={onManage}>调整推荐</button>}
        <button type="button" onClick={onClose}>收起</button>
        <button className="owner-page-primary" type="submit" disabled={!unsaved}>{busy ? "保存中" : "保存草稿"}</button>
      </div>
    </fieldset>
  </form>;
}
