"use client";
import { useEffect, useState } from "react";

type Props = { url: string | null; enabled: boolean; onReload: () => void };

/** Shows the iframe only once the sandbox app answers; otherwise a clear empty state (the upstream returns a raw 502 JSON). */
export default function PreviewPane({ url, enabled, onReload }: Props) {
  const [nonce, setNonce] = useState(0);
  const [up, setUp] = useState(false);

  useEffect(() => {
    if (!enabled || !url) return;
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const probe = async () => {
      let ok = false;
      try { ok = (await fetch(url, { cache: "no-store" })).ok; } catch { ok = false; }
      if (stop) return;
      setUp(ok);
      timer = setTimeout(probe, ok ? 15000 : 4000);
    };
    void probe();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [url, enabled, nonce]);

  const running = enabled && !!url && up;
  return <div className="st-pane pane-preview" style={{ flex: "0 0 45%", borderBottom: "1px solid var(--line)" }}>
    <div className="st-title"><span className="grow">Предпросмотр{running ? " · работает" : ""}</span>
      <button className="st-icon" aria-label="Перезагрузить предпросмотр" disabled={!url} onClick={() => { onReload(); setNonce((n) => n + 1); }}>⟳</button>
      {url && <a className="st-icon" href={url} target="_blank" rel="noopener noreferrer" aria-label="Открыть в новой вкладке" style={{ textDecoration: "none" }}>↗</a>}
    </div>
    <div style={{ flex: 1, minHeight: 0, background: running ? "#fff" : "transparent" }}>
      {running ? <iframe key={nonce} title="Предпросмотр приложения" src={url!} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", border: 0, background: "#fff" }} />
        : <div className="st-empty">{!enabled ? "Запустите Sandbox, затем попросите агента создать приложение." : "Приложение не запущено на порту 3000. Попросите агента запустить его (start_preview) или выполните в терминале PORT=3000 npm start в фоне."}</div>}
    </div>
  </div>;
}
