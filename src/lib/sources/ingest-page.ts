/**
 * What a person sees when they open a personal upload link in a browser by mistake.
 * Without it Safari offers to "download" the empty answer as a file.
 */
export function ingestLinkPage(app: "apple" | "android", origin: string): Response {
  const where =
    app === "apple"
      ? "Её нужно вставить в команду «Health Sync» в приложении «Быстрые команды» (или в Health Auto Export), как написано в настройках приложения, в карточке «Apple Watch»."
      : "Её нужно вставить в приложение HC Webhook, как написано в настройках приложения, в карточке «Android-часы».";
  const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Это ссылка для передачи данных</title>
<style>
  body { font: 17px/1.5 -apple-system, system-ui, sans-serif; margin: 0; padding: 32px 20px; background: #f6f7fb; color: #1b1d29; }
  main { max-width: 480px; margin: 0 auto; background: #fff; border-radius: 20px; padding: 24px; box-shadow: 0 6px 24px rgba(30, 40, 90, 0.08); }
  h1 { font-size: 21px; margin: 0 0 12px; }
  p { margin: 0 0 12px; }
  .warn { background: #fff6e0; border-radius: 12px; padding: 12px; }
  a.btn { display: inline-block; margin-top: 8px; background: #3b5bfd; color: #fff; text-decoration: none; font-weight: 600; padding: 12px 18px; border-radius: 12px; }
  @media (prefers-color-scheme: dark) { body { background: #0f1117; color: #e8e9f0; } main { background: #1a1d27; box-shadow: none; } .warn { background: #3a3220; } }
</style>
</head>
<body>
<main>
  <h1>Эту ссылку не нужно открывать</h1>
  <p>Это личная ссылка для передачи данных с часов, а не страница. ${where}</p>
  <p class="warn">Ссылка привязана к одному человеку: данные по ней попадают в профиль того, кто её создал. Каждому нужна своя ссылка из его собственных настроек.</p>
  <a class="btn" href="${origin}/settings">Открыть настройки приложения</a>
</main>
</body>
</html>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
