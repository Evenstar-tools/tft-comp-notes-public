"use client";

import { useState, type FormEvent } from "react";

export function InviteLinkForm() {
  const [error, setError] = useState(false);
  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const link = String(new FormData(event.currentTarget).get("invitation") ?? "").trim();
    try {
      const url = new URL(link, window.location.origin);
      const token = url.searchParams.get("token");
      if (url.origin === location.origin && url.pathname === "/invite" && token && url.searchParams.getAll("token").length === 1) {
        location.replace("/invite?" + new URLSearchParams({ token }));
        return;
      }
    } catch { /* Ask for the complete link. */ }
    setError(true);
  }
  return <form className="invitation-link" onSubmit={open} autoComplete="off">
    <label>粘贴本站邀请或重置链接
      <input name="invitation" type="password" autoComplete="off" placeholder="完整邀请链接" required
        onChange={() => setError(false)} />
    </label>
    <button type="submit">打开邀请</button>
    {error && <p role="alert">链接不完整或不属于本站，请核对后重试。</p>}
  </form>;
}
