"use client";

// Shown only when the root layout itself fails. It renders its own document without
// the app's stylesheet, so the «Ночь» look is inlined here.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="ru">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#07080b",
          color: "#f3f5f8",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          textAlign: "center",
          padding: "24px",
        }}
      >
        <title>Ошибка · Health</title>
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>Приложение не загрузилось</h1>
          <p style={{ color: "#9aa3b0", fontSize: 15, lineHeight: 1.5, margin: "8px 0 28px" }}>
            Скорее всего, это временный сбой. Попробуйте ещё раз через пару секунд.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: 44,
              padding: "0 20px",
              borderRadius: 16,
              border: 0,
              background: "#3ddc97",
              color: "#03140c",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Попробовать снова
          </button>
        </div>
      </body>
    </html>
  );
}
