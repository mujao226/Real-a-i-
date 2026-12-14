import { auth, signIn, signOut } from "../../auth";
import Link from "next/link";

export default async function Home() {
  const session = await auth();
  return (
    <main style={{ minHeight: "100vh", background: "#090b10", color: "#f4f3f8", fontFamily: "Arial,sans-serif", padding: 48 }}>
      <div style={{ maxWidth: 920, margin: "0 auto" }}>
        <div style={{ color: "#a78bfa", fontWeight: 800, letterSpacing: 2 }}>FORGEAI</div>
        <h1 style={{ fontSize: 48, marginBottom: 8 }}>Build apps with AI.</h1>
        <p style={{ color: "#9ba3b5", maxWidth: 620, lineHeight: 1.7 }}>Гибридная платформа для создания приложений: AI-агент, изолированная среда выполнения, GitHub и публикация.</p>
        {session?.user ? (
          <div style={{ marginTop: 32 }}>
            <p>Вы вошли как {session.user.name || session.user.email}.</p>
            <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
              <button style={buttonStyle}>Выйти</button>
            </form>
            <p style={{ color: "#7e8799", marginTop: 24 }}>Создавайте проекты, запускайте AI-агента и управляйте средой выполнения в Studio.</p>
            <a href="/studio" style={{ display: "inline-block", marginTop: 12, background: "#a78bfa", color: "#160f25", padding: "12px 18px", borderRadius: 8, fontWeight: 700, textDecoration: "none" }}>Открыть Studio →</a>
          </div>
        ) : (
          <form action={async () => { "use server"; await signIn("github", { redirectTo: "/" }); }}>
            <button style={buttonStyle}>Продолжить с GitHub →</button>
          </form>
        )}
        <div style={{ marginTop: 56, display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
          {["Multi-model AI", "Sandbox runtime", "GitHub workflow", "Live Preview"].map((x) => (
            <div key={x} style={{ background: "#141824", border: "1px solid #252b3a", padding: 18, borderRadius: 12 }}>{x}</div>
          ))}
        </div>
      </div>
    </main>
  );
}
const buttonStyle = { background: "#a78bfa", color: "#160f25", border: 0, padding: "12px 18px", borderRadius: 8, fontWeight: 700, cursor: "pointer" } as const;
