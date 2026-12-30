# AGENTS.md — памятка ассистента (изменения, инварианты, проверки)

> **Правило работы:** проект ведётся несколькими разработчиками — в git'е всегда последняя версия,
> локальная может отставать.
>
> 1. **Перед началом любой задачи** — `git pull` (рабочее дерево должно быть чистым: не начинать
>    с незакоммиченных изменений), затем чтение разделов «Инварианты» и «Изменения».
> 2. **Перед внесением правок** — перечитать AGENTS.md ещё раз: после pull коллеги могли добавить
>    пункты/инварианты, и опираться надо на свежую версию памятки, а не на прочитанную в начале сессии.
> 3. После правок — прогонять «Команды проверки». Ничего из перечисленного ниже не ломать.
> 4. Перед каждой задачей проверять актуальную ветку GitHub: пользователь дорабатывает приложение
>    там. Если `git pull` недоступен, синхронизировать проверенный снимок через интеграцию или архив;
>    не продолжать на устаревших исходниках и не затирать локальные правки/пользовательские загрузки.
> 5. При собственных изменениях проекта обновлять AGENTS.md в той же сессии: изменения,
>    инварианты и результаты проверок.

---

## 1. Как проверять (обязательный прогон после любых правок)

Окружение Windows, pnpm/node не в PATH. Использовать:

```powershell
$nodeDir = "C:\Users\Sidelnikov\AppData\Local\Temp\node24-extract\node-v24.11.1-win-x64"
$env:PATH = "$nodeDir;C:\Users\Sidelnikov\AppData\Local\Temp\opencode\bin;C:\Program Files\Git\usr\bin;$env:PATH"
Set-Location "D:\Project\TypeScript\StockKeeper"
pnpm run format:check      # репо должно быть полностью отформатировано (CI gate)
pnpm run lint              # 0 ошибок И 0 warnings (гейт --max-warnings=0, см. §2.13)
pnpm run typecheck         # 0 ошибок
pnpm run test              # Google auth + регрессии обмена данными + session cookie
pnpm run build             # typecheck + сборка всех workspace-пакетов
pnpm audit --audit-level=high   # No known vulnerabilities found
```

Полезные команды: `pnpm format` — прогон prettier по всему репо (после полного
реформата — идемпотентен, не должен менять чужие файлы; если меняет — разбираться,
не коммитить вслепую).

- `pnpm` = обёртка `C:\Users\Sidelnikov\AppData\Local\Temp\opencode\bin\pnpm.cmd` → `corepack pnpm@10.34.6`
  (закреплён 10.x, чтобы не поднять `lockfileVersion '9.0'` → '10.0'; в `package.json` добавлен
  `"packageManager": "pnpm@10.34.6"` — по нему же работает `pnpm/action-setup` в CI).
- E2E/smoke-скрипты живут во `%TEMP%\opencode\` (не в репо) и при необходимости пересоздаются: см. раздел 6.

В Replit/Linux Node.js и pnpm доступны в PATH. Команды проверки те же, без Windows-настройки
PATH и `Set-Location`, но запускать как `corepack pnpm …` для версии из `packageManager`.
После синхронизации зависимостей сохранять версии из lockfile.

## 2. Инварианты (что нельзя ломать)

1. **CORS**: опция `origin` должна быть **callback-стиля**:
   `origin: (origin, callback) => callback(null, isAllowedOrigin(origin))`.
   Sync-функция `(origin) => boolean` **навешивает ВСЕ запросы** (cors не вызывает `next`) — уже было поймано на smoke-тесте. (`app.ts`)
2. **Любые UPDATE/DELETE — только с `WHERE … AND userId = <текущий пользователь>`** (или `or(isNull(userId), eq(userId, …))` для глобальных units). Проверка владельца ПОСЛЕ апдейта = IDOR.
3. **Ссылки в телах запросов валидируются на владельца до записи**: `categoryId`, `unitId` (свой ИЛИ глобальный), `locationId`, `parentId` категорий, `itemId` shopping-list.
4. **Обходы иерархий — только с `visited`/`seen` Set** (`getAllDescendantIds`, подъём по `parentId`), иначе петля в данных → вечный цикл. Запрет: self-parent, чужой parent, цикл (ошибка 400).
5. **При логине/регистрации — `session.regenerate()` до записи `userId`** (фиксация сессии).
6. **Один действующий reset-токен**: перед выдачей нового — `usedAt` старым. Гонка register → ловить pg-код `23505` → 409.
7. **session-таблица описана в drizzle-схеме** (`lib/db/src/schema/session.ts`, колонки под connect-pg-simple:
   `sid varchar(255) PK`, `sess json`, `expire timestamp(6)`, индекс `session_expire_idx`) и создаётся
   отслеживаемыми SQL-миграциями. `createTableIfMissing: false` в PgStore — НЕ включать.
   Для новых изменений схемы сначала генерировать миграцию; post-merge применяет миграции к Development.
8. **`SESSION_SECRET` обязателен** (сервер падает без него). `DATABASE_URL` управляется Replit:
   не перезаписывать его для внешней БД. Runtime pool использует `EXTERNAL_DB_URL ?? DATABASE_URL`;
   Drizzle Kit и Development migration runner используют только `DATABASE_URL`.
   Production migration runner требует `EXTERNAL_DB_URL` и завершает запуск с ошибкой, если он
   отсутствует — Production-миграции никогда не переключаются на `DATABASE_URL`.
   Не создавать `.env`/секции `database` в репо.
9. **`X-Frame-Options` не ставить** (может сломать iframe-превью Replit). Добавлен только `X-Content-Type-Options: nosniff`.
10. **`minimumReleaseAge: 1440`** в `pnpm-workspace.yaml` — пакеты младше 24 ч не встанут; не удалять и не «чинить» добавлением в `minimumReleaseAgeExclude` без явного решения пользователя.
11. Cookie: `secure: isProduction`, `sameSite: "lax"` во всех окружениях, `httpOnly: true`,
    `trust proxy = 1`. Frontend и API одного origin: `SameSite=None` не нужен и допускает CSRF
    через cross-site POST-формы. Не возвращать `"none"` без отдельной CSRF-защиты.
12. **CI (`.github/workflows/*`)**: у всех job'ов guard `if: github.repository_owner == 'fast-iq'`;
    у CodeQL и Dependency Review дополнительно `github.event.repository.private == false` — это защита от
    падения без лицензии GitHub Advanced Security на приватном репо. Не убирать без понимания последствий;
    если репо станет публичным или подключат GHAS — guard можно убрать (job'ы включатся сами).
13. **ESLint**: скрипт `lint` = `eslint . --max-warnings=0` — CI падает и на warnings. Держать фонд
    чистым (0/0): `no-explicit-any`, `security/*` — всё исправлено в коде, не подавлять.
    Точечные исключения (единственные в репо): `security/detect-non-literal-fs-filename` выключен в
    `eslint.config.mjs` только для build-тулчейна (`**/*.mjs`, `mockupPreviewPlugin.ts`, `scripts/**`);
    `detect-possible-timing-attacks` — один `eslint-disable-next-line` на клиентскую проверку
    `password !== confirm` в `reset-password.tsx`. Глобально `security/*` НЕ отключать.
14. **Platform-overrides в `pnpm-workspace.yaml`**: записи вида `"pkg>pkg-platform": "-"` исключают нативные
    бинарники других платформ. Для `win32-x64` исключения rollup/esbuild/lightningcss/tailwind-oxide
    **удалены** (иначе `pnpm build` невозможен на Windows). Остальные исключения (в т.ч. `linux-x64-gnu`
    остаётся НЕ исключённым — он нужен CI/Replit) не трогать и не переиспользовать для «оптимизации».
15. **vite-конфиги** (`inventory-app`, `mockup-sandbox`): `PORT` (default `"3000"`) и `BASE_PATH` (default `"/"`)
    больше НЕ бросают throw при отсутствии env — сборка работает везде. Не возвращать безусловные throw.
16. **Заголовки ответов API** (`app.ts`): `app.disable("x-powered-by")`; глобальный middleware ставит
    `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`;
    не-/api-404 — свой `text/plain`-хендлер с CSP `default-src 'none'; frame-ancestors 'none'; form-action 'none'`
    (вместо HTML finalhandler express). Не убирать — это закрывает ZAP-алерты 10037/10063/10049/10055.
    **На VPS тот же набор (nosniff/Permissions-Policy, для HTML ещё CSP и Referrer-Policy)
    обязан стоять и в `deploy/docker/Caddyfile`** — статику там раздаёт Caddy, а CI-ZAP
    сканирует только `/api` (регрессия закрыта 23.12.2026, §3).
17. **Отчёты ZAP не коммитить**: `results.sarif`, `report_html.html`, `report_json.json`, `report_md.md`
    в `.gitignore` и `.prettierignore` (prettier не парсит отчётный html → `format:check` падает exit 2).
    `results.sarif` при этом пустой (`results: []`) — источник истины для алертов = `report_md.md`/`report_json.json`.
18. **Версия pnpm в Replit**: команды сервисов и postBuild запускаются через `corepack pnpm`,
    чтобы использовать закреплённую версию, не системный launcher. В `.npmrc`
    `manage-package-manager-versions=false` отключает только внутренний менеджер версий pnpm:
    системный launcher в Replit рекурсивно запускал `pnpm add pnpm@…` и падал до старта серверов.
    Corepack и `pnpm/action-setup` по-прежнему используют `packageManager` из `package.json`.
19. **Интеграционные тесты обмена данными**: только отдельный loopback PostgreSQL,
    `NODE_ENV=test`, БД `stockkeeper_transfer_test`, роль `transfer_test`, URL в
    `TRANSFER_TEST_DATABASE_URL`. Никогда не подставлять runtime/Production URL.
    DDL и очистка разрешены только в случайной схеме текущего тестового прогона;
    `public`, пользовательские данные, startup/build и настройки публикации не менять.
20. **Браузерная регрессия подтверждения импорта**: `corepack pnpm test:browser`
    использует тот же guard `TRANSFER_TEST_DATABASE_URL` и новую случайную схему.
    Не подставлять адрес рабочего приложения/Production, не использовать реальные
    аккаунты или `attached_assets/`. Chromium, Vite и API запускаются внутри теста;
    test-only proxy не переносить в рабочую конфигурацию Vite. Google sign-in
    не дублировать. Сценарии и БД не включать в startup/build.
21. **Язык интерфейса**: сохранять именно выбор `ru`/`en`/`auto`, а не результат
    определения языка браузера. Серверный профиль имеет приоритет после входа;
    `auto` снимает прежний явный выбор и снова использует locale браузера.
    Сохранение через настройки должно обновлять кэш профиля и показывать успех
    только после успешного PATCH или подтверждающего GET при потере ответа,
    иначе reload может вернуть прежний язык. Потерянный ответ не доказывает,
    что запись не состоялась: не повторять PATCH автоматически. Если GET тоже
    недоступен, сообщать о неопределённом результате и предлагать сверку.
    PATCH и каждая GET-сверка ограничены 10 секундами через AbortController;
    таймер действует до завершения чтения JSON и снимается в finally.
    Таймаут PATCH — неопределённый результат, не подтверждённый отказ записи.

22. **Полная схема на пустой БД создаётся миграцией `lib/db/migrations/0000_shop_price_history.sql`**
    (полный baseline: 11 таблиц с inline-FK,3 индекса, все `CREATE … IF NOT EXISTS`, затем
    адоптационная дельта). Уже применённую запись журнала не переписывать: раннер `drizzle-orm`
    (pg dialect) решает, применять ли миграцию, сравнивая `created_at` последней строки с
    journal-`when` (`folderMillis`); hash SQL **не** сверяется, но `when` менять нельзя — иначе
    существующие БД (Development/Production) переприменут файл. FK — только inline в
    `CREATE TABLE` (отдельные `ALTER TABLE ADD CONSTRAINT` падают на легаси-таблицах и квалификатор
    `public.` ломает тесты со случайной схемой). Любое расширение файла — только вместе с
    прогоном сценария пустой БД в `artifacts/api-server/tests/migrations.integration.test.mjs`.
    После `0001_data_sources` пустая БД заканчивает с **12 таблицами / 16 FK / 4 индексами /
    journal = 2**; после `0003_item_rating_archive` — **13 таблиц / 18 FK / journal = 4**
    (0002 добавил item_events+2 индекса+min_quantity+totp-колонки, 0003 — rating/rating_comment/
    archived без новых таблиц/FK/индексов) — ожидания в этом же тесте; после
    `0004_audit_sessions` — **15 таблиц / 23 FK / 6 индексов / journal = 5** (sessions+entries,
    2 индекса).

23. **Прокси поиска по источникам (`services/source-search.ts`) — только через SSRF-гард**:
    разрешены лишь http/https без креденшелов; локальные имена (`localhost`/`.local`/`.internal`),
    IP-literal'ы и **все** DNS-ответы резолвера на приватные/loopback/link-local/CGNAT/multicast
    блокируются; каждый редирект (≤3 hops) проверяется заново, лимит тела 2 МиБ,
    rate-limit 30/мин на аккаунт. Бюджет поиска `SOURCE_FETCH_TIMEOUT_MS` (default 25 с —
    должен оплачивать несколько шлюзовых попыток × `GATEWAY_UPSTREAM_TIMEOUT_S` + медленную
    страницу; пустой пул отвечает 502 мгновенно, так что широкий бюджет не «ждёт мертвых»),
    бюджет фото — отдельный `PHOTO_FETCH_TIMEOUT_MS` (default 15 с, фото грузятся пачками). Шаблоны — только с `{sku}`/`{barcode}`
    (`validateTemplateSyntax` до записи в БД). TOCTOU между DNS-проверкой и connect принят
    и документирован — guard не упрощать и не отключать ради «работы» внутренних адресов.
    **Тот же guard обязателен для `fetchImage`/`GET /data-sources/photo`** (фото-прокси): он
    переиспользует `assertPublicHttpUrl` на каждом хопе, лимит 2 МиБ, `Referer` = origin
    картинки (хотлинк-защита каталогов), rate-limit 300/мин.
24. **Service worker (`artifacts/inventory-app/public/sw.js`) не кэширует `/api/*`** — все
    персональные данные идут только по сети; `fetch`-handler возвращает `undefined` для не-GET,
    чужих origin и путей `/api/`. Стратегия остального: навигация и не-`/assets/*` — network-first
    (свежий `index.html`, фикс «залипшей» версии после деплоя), `/assets/*` — cache-first
    (хешированные файлы). Регистрация SW — только в PROD (`import.meta.env.PROD` в `main.tsx`).
    Кэш переживает обновление: версия в имени (`stockkeeper-<VERSION>`), старые версии удаляются
    на `activate`; при изменении `sw.js` поднимать `VERSION`.

## 3. Изменения (проблема → фикс → файлы)

### Свайп-«назад» в APK: шаг по экранам, выход по двойному нажатию (24.12.2026)

- **Проблема**: свайп слева направо (системный back Android) закрывал приложение
  даже не на первом экране. **Причина**: в Capacitor Android 9 в ЯДРЕ нет никакой
  обработки back (в исходниках 9.2.0 нет ни `onBackPressed`, ни
  `OnBackInvokedCallback`, ни события `backButton`; `@capacitor/app` в проекте не
  использовался) — жест уходил в системный дефолт и activity закрывалась.
- **Фикс** (`android/app/src/main/java/io/fastiq/stockkeeper/UpdateActivity.java`):
  в наш activity-хост зарегистрирован `OnBackPressedCallback`
  (`onBackPressedDispatcher.addCallback`): если `bridge.getWebView().canGoBack()` —
  `goBack()` (SPA держит экраны/фильтры в URL, popstate восстановляет ровно ту же
  группу — инвариант навигации работает); на первом экране первое нажатие — Toast
  «Нажмите «назад» ещё раз…», второе в пределах 2 с — `finish()`. В манифесте
  `android:enableOnBackInvokedCallback="true"` (жесты Android 13+ идут через
  androidx-диспетчер). Строки — `values/strings-back.xml` + `values-ru/` (тот же
  приём, что `strings-update.xml`). Диалоги не затронуты: AlertDialog перехватывает
  back сам. Версия: versionName 1.6 / versionCode 7 (правило — bump на релизный change).
- **Проверки**: локальный `./gradlew assembleRelease` (jdk21 + ~/Android/Sdk);
  финальная истина — CI «Android APK» + rolling `latest-apk` (встроенный
  UpdateChecker предложит обновление при совпадении releases/latest).
  Поведение жеста на реальном телефоне — за пользователем (эмулятор не поднят).

### CI Annotations: ноль предупреждений (24.12.2026)

- **Проблема**: последний прогон CI давал 5 warning-аннотаций: 4 × «Node.js 20 is
  deprecated» (actions, закреплённые на v4/v3/v5/v6 эпохи node20: `actions/upload-artifact`,
  `docker/build-push-action`, `docker/login-action`, `docker/metadata-action`,
  `docker/setup-buildx-action`) + 1 × CodeQL «Failed to save: Unable to reserve cache
  with key codeql-trap-…» (push- и schedule- прогоны на одном коммите дерутся за один
  trap-кэш).
- **Фикс**: мажоры, несущие только смену рантайма на node24 (+ESM, входы не менялись —
  наши использования простые): upload-artifact v7.0.2, build-push-action v7.4.0,
  login-action v4.8.0, metadata-action v6.2.0, setup-buildx-action v4.4.1, setup-java v6.3.0,
  dependency-review-action v5.0.1 (SHA-пины обновлены во всех workflow). В `codeql.yml`
  init получил `trap-caching: false` (trap-файлы репо крошечные — кэш не нужен, гонка за
  ключ исчезает). Вход `cache` у analyze в codeql-action v4 НЕВАЛИДЕН — падает в
  «Unexpected input(s) 'cache'»-аннотацию; trap-кэш настраивается только на init.
- **Проверка**: после пуша — `gh api repos/fast-iq/StockKeeper/commits/<sha>/check-runs`
  - `/check-runs/<id>/annotations` по каждому чек-рану: список пуст.
    **Правило**: при апдейте/аудите actions проверять `runs.using` в `action.yml` КАЖДОГО
    пина (node20-пины = аннотация в каждом прогоне; у composite-плагинов рантайм — внутри
    sub-action'ов). Android/dependency-review job'ы запускаются не на каждом пуше —
    их пины аудятся превентивно, а не по аннотациям.

### Заголовки безопасности на статике VPS (Caddy) (23.12.2026)

- **Проблема**: набор заголовков (nosniff/no-store/Permissions-Policy/CSP-404)
  жил только в express (`app.ts`), а на VPS статику (`/`, `index.html`,
  `/assets/*`) раздаёт Caddy — она отдавала только Cache-Control. CI-ZAP
  сканирует лишь `http://127.0.0.1:8080/api`, поэтому дыра в отчётах не
  светилась: чистый ZAP ≠ закрытая фронтенд-поверхность.
- **Фикс** (`deploy/docker/Caddyfile`): на `@assets` — nosniff +
  Permissions-Policy; на `@notassets` (HTML) — ещё Referrer-Policy и CSP:
  `default-src 'self'; script-src 'self'` (инлайновых скриптов в index.html
  нет), style-src с `'unsafe-inline'` (style-атрибуты Radix/Tailwind) +
  fonts.googleapis.com, img-src `https: data: blob:` (фото товаров из
  каталогов источников + preview загрузок), font-src gstatic, worker-src
  (sw.js), connect-src 'self' (API same-origin), frame-ancestors 'none'.
  X-Frame-Options не ставим (§2.9). HSTS на VPS даёт сам Caddy при
  automatic HTTPS.
- **Проверки**: локально собран pinned caddy v2.11.9 (тот же, что в
  Dockerfile.web) — `caddy validate` OK; functional-стенд на 127.0.0.1:
  HTML отдаёт CSP/Referrer/Permissions/nosniff, ассеты — nosniff+Policy
  без CSP. **Не проверено на проде**: требует переразвёртывания
  (`deploy/server-update.sh` делает это у пользователя).

### UI-мажоры: react-day-picker 10, recharts 3, framer-motion удалён (23.12.2026)

- **react-day-picker 9.14→10.0.3**: пакет v10 — legacy-шим с тем же DayPicker API;
  единственная несовместимость в `ui/calendar.tsx` — ключ classNames `table`
  удалён (есть `month_grid`, тот же `<table>`-элемент). Типы `DayButton`/
  `getDefaultClassNames` совместимы.
- **recharts 2.15→3.11.3**: падает только форк `ui/chart.tsx` (shadcn v2-шейминг
  tooltip-пропсов). Заменён целиком на апстримный v3-совместимый chart.tsx
  (импорт `cn` поправлен на `@/lib/utils`). **Важно**: `ui/chart.tsx` в
  приложениях НЕ импортируется нигде (knip-игнор шадсен-кита), страницы
  (`dashboard.tsx`, `ItemPrices.tsx`) используют реcharts напрямую и к v3
  типосовместимы без правок.
- **framer-motion 14**: нигде не импортируется (ни src, ни .generated) — удалён
  из `inventory-app` и `mockup-sandbox` как мёртвая зависимость, а не мигрирован.
- **Проверки**: typecheck 0, eslint 0/0, build OK, test:unit 12/12, format ✓.
  Из остальных мажоров `outdated` остался только `typescript 7` (заблокирован
  typescript-eslint). Тем же порядком `mockup-sandbox` синхронизирован на
  day-picker 10/recharts 3 (его копии ui-кита перезаписаны исправленными
  файлами inventory) и nodemailer 10.6.11; `pnpm outdated -r` = только typescript.

### Capacitor 8 → 9 (23.12.2026)

- **Что**: `@capacitor/{core,cli,android}` 9.2.0, `@capacitor/browser` 9.0.3,
  `@capacitor-mlkit/barcode-scanning` 9.0.0 (блокирующий плагин — 9.0.0 вышел
  именно сегодня с peer core>=9). TS-код НЕ менялся: `BarcodeScanner.scan/
isSupported/installGoogleBarcodeScannerModule/addListener` и `Browser.open/
close` в v9 совместимы — typecheck чист без правок.
- **Android-тулчейн (обязательный пакет, по образцу StockExchange)**:
  wrapper Gradle 8.14.3→**9.8.2** (jar обновлён с SX), root classpath
  AGP 8.13.0→**9.4.1**, google-services 4.4.4→4.5.0; `variables.gradle`:
  minSdk 24→**26**, compile/targetSdk 36→**37**, androidx подтянуты
  (activity 1.13.0, appcompat 1.8.0, core 1.19.1, fragment 1.9.1, webkit
  1.17.1) + **добавлен `androidxWindowVersion = '1.5.1'`** (v9-библиотека
  ссылается на него без fallback); cordova-android 15.1.0.
- **AGP 9 обязательные правки**: `getDefaultProguardFile('proguard-android.txt')`
  запрещён (содержит -dontoptimize) → `proguard-android-optimize.txt`;
  кордов-модуль вырезан из `settings.gradle` и `app/build.gradle` (cap9 CLI
  включает его только при cordova-плагинах/forceCordova; наш template-файл
  `capacitor-cordova-android-plugins/build.gradle` падает на
  `cdvPluginPostBuildExtras` без определения — в SX тот же модуль не
  подключён). `flatDir` сокращён до `libs`.
- **Версия**: versionName 1.4→**1.5**, versionCode 5→6 (правило пользователя:
  bump на каждый релизный change;UpdateChecker/API-карточка берут её из build.gradle).
- **Проверки**: `cap sync android` чистый; ЛОКАЛЬНЫЙ `./gradlew assembleRelease`
  (jdk21 + ~/Android/Sdk, 2m43s) → app-release.apk 11.5 MB, badging:
  versionCode 6 / versionName 1.5 / min 26 / target 37. Полный гейт — ниже.
  CI `Android APK` job — финальная сборочная истина (там же rolling-release).

### Тосты в браузерных тестах: только .first() (23.12.2026)

- Radix-тост рендерит текст ДВАЖДЫ: заголовок `div.text-sm` + sr-only
  `span[role=status]`; playwright ≥1.66 в strict mode резолвит оба узла →
  `getByText('...').toBeVisible()` = strict violation (упал CI-шаг audit после
  апдейта playwright; локально проходил по таймингу). Все ассерты по текстам
  тостов — `.first()` (уже было в plan/totp-тестах; добавлено в audit-sessions).

### Зависимости: все patch/minor + @types/node 26 (23.12.2026, вечер)

- `pnpm outdated -r` показал 62 отставания (11 мажоров / 19 минор / 32 патча,
  pinned-версии). Пакетно поднято 51 имя до latest в пределах мажора
  (radix-кит, eslint 10.17, knip 6.57, prettier 3.10.3, orval 8.55,
  playwright 1.66.2, vite 8.4.5, tanstack 5.108.10, i18next 27.2.16 и т.д.) +
  каталожный `@types/node` ^26.6.12. Гейт полный: format/lint 0/0/typecheck/
  test (8 наборов)/test:unit 12/build/audit 0 + браузерные test:audit 7,
  test:plan, test:totp, test:barcode.
- **Оставшиеся мажоры и блокеры**: `typescript 7` — БЛОКИРОВАН (у
  typescript-eslint до сих пор нет v9, peer `>=4.8.4 <6.1.0`) — единственный
  отстающий; Capacitor 8→9, @replit/connectors-sdk 0.9, recharts 3,
  react-day-picker 10 — СДЕЛАНО (секции выше); framer-motion удалён как
  неиспользуемый.

### FE-юниты: vitest + testing-library, первая партия (23.12.2026)

- **Запрос** (TECH_SPEC §11.2): компонентных тестов не было. Инфраструктура:
  devDeps `vitest jsdom @testing-library/react @testing-library/dom
@testing-library/user-event` в `@workspace/inventory-app`, **`vitest.config.ts`
  отдельный** (не тянет replit/tailwind-плагины; alias `@` → src), скрипт
  `test:unit`, шаг CI в job Test. Тесты в `src/**/*.test.{ts,tsx}` попадают
  в `tsc --noEmit` typecheck (tsconfig их не исключает) — типы тестов тоже гейт.
- **Партия**: `src/lib/filter-url.ts` — посев/сериализация фильтров списка
  **вынесены из inventory.tsx в чистые функции** (поведение 1:1, страница ходит
  только через них) + `filter-url.test.ts` (barcode приоритетнее search и
  сеется в него же, невалидные id игнорируются, стабильный порядок ключей —
  эффект replaceState сравнивает URL строкой); `AddToCartButton.test.tsx` —
  POST с минимальным телом, PATCH +1 при позиции в корзине (без дубля POST),
  купленная (checked) позиция не считается; mock = `vi.stubGlobal("fetch")`
  (orval-клиент ходит через глобальный fetch, baseUrl по умолчанию нет).
- **Питфоллы**: значок количества внутри кнопки — часть доступного имени
  (матчить `/^inventory.inCart/`); клик сразу после render — гонка с GET
  корзины (ждать смены имени кнопки, иначе POST-ветка); `t` мокается
  `vi.mock("react-i18next")` → имена = ключи.
- **Формы количеств и deep-link сценарии страницы** остаются под browser-тестами
  (components не экспортируются из страницы — не ломать).
- **Проверки**: `test:unit` 11/11, eslint/tsc чисто, browser-регрессии затронутого
  не задевали (inventory.tsx — рефакторинг без смены поведения).

### 2FA TOTP: браузерная регрессия (23.12.2026)

- **Запрос** (TECH_SPEC §11.5): поток 2FA был сервер+UI, регрессии не было.
  `tests/totp.browser.test.mjs`: старт настройки в `/settings` (секрет читается
  из UI, regex base32), отказ по неверному коду, включение верным (код считает
  сам тест по RFC 6238: HMAC-SHA1/30 с, полный код **mod 10⁶**, не срез слева),
  API-гейт логина (401 `code:"totp_required"`, поле `code` в LoginBody),
  UI-гейт на входе (тост с описанием, не `role=alert`), вход → `/dashboard`,
  выключение в настройках, `me.totpEnabled` false.
- **Питфоллы**: после `logout` старая cookie-сессия мертва — финальную сверку
  `me` делать in-page fetch живого контекста; ошибка включения 2FA показывает
  **серверный** текст (`err.data.error` приоритетнее i18n) — матчить
  `/Invalid code|Неверный код/`.
- **Прогон**: скрипт `test:totp` + отдельный шаг CI с c8-обёрткой. Локально 1/1
  (embedded-PG 5436).

### Экспорт CSV обхода + дифф «ожидаемое/найденное» (23.12.2026)

- **Запрос** (TECH_SPEC §11.3): сводка сессии выгружается, состав сверяется с
  местом. `GET /audit-sessions/:id/export` (`routes/audit-sessions.ts`): CSV с
  BOM для Excel, секция сводки + таблица отметок + строки «не проверено» для
  ожидаемых, но не отмеченных товаров места; помеченные, уже не в месте,
  помечаются «(вне места)». Ожидаемое = **текущие** неархивные товары места
  (снимка на момент обхода нет — лёгкий режим, это документированное
  приближение). Тот же owner-scope (чужая сессия → 404).
- `GET /audit-sessions/:id` получил поле `diff`
  (`{expected, foundInPlace, missing, unchecked[], offSite[]}` | null;
  null для обхода без места) — обратно совместимо. В диалоге «История
  обходов»: список не проверенного + кнопка «Экспорт CSV» (обычный `<a download>`,
  cookie-auth same-origin).
- **Питфоллы**: `sql\`…::int\``без дженерика типизируется`unknown`— строка`row(...)`/CSV падают на typecheck; `res.type()`+BOM в `fetch().text()`
невидим (TextDecoder срезает BOM по стандарту) — проверять сырые байты
(`arrayBuffer`, EF BB BF).
- **Регрессия**: расширение `audit-sessions.browser.test.mjs` (тот же
  харнесс, бюджет `test:audit` не растёт): diff.unchecked=ФлягаСессия,
  CSV-BOM, строки «найден/нет на месте/не проверено», 404 чужой сессии.
- **Проверки**: файл 1/1 локально (embedded-PG 5436), eslint/tsc чисто.

### План закупок: расход из журнала + minQuantity + перемещения (23.12.2026)

- **Запрос** (TECH_SPEC §11.4): автоподбор позиции из истории расхода + остатки
  по местам. Новый `GET /api/purchase-plan` (`routes/purchase-plan.ts`, fetch-стиль
  без orval): окно `windowDays` (90), горизонт `horizonDays` (30); расход — `out`/`adjust`
  с отрицательным delta (`move` — не расход); порог = `max(minQuantity, ceil(rate*horizon))`;
  дефицит сначала закрывается перемещением «того же продукта» из другого места
  с излишком (ключ = точный `name` + `sku`(NULL=NULL) — **совпадает с ключом merge в
  POST /items/:id/move**, иначе предложение не смёржится), остаток — покупка.
  В план попадают только карточки с реальным дефицитом.
- **UI**: секция `components/PurchasePlan.tsx` на странице «Список покупок»
  (без нового пункта навигации — иначе падают счётчики ссылок
  `language.browser.test.mjs`). «В корзину (+N)» — дедупликация как у
  `AddToCartButton` (PATCH +N в существующую позицию), кнопка `disabled` на время
  мутации (иначе быстрый двойной клик создаёт две позиции — поймано тестом).
  «Привезти N из «Место»» → `POST /items/:id/move`, инвалидация списка, журнала,
  плана и обеих карточек (`movedItemId`/`targetItemId` из ответа).
- **CI-гонка корзины (23.12, вечер)**: «кнопка disabled» не спасал — второй клик
  ПОСЛЕ settle POST, но ДО рефетча invalidate видел пустой кэш и делал POST-дубль.
  Фикс в `AddToCartButton`/`PurchasePlan`: `onSuccess` патчит кэш
  `getListShoppingListQueryKey` прямо из ответа (POST → +created, PATCH →
  quantity), `invalidateQueries` добирает остальное. Тот же баг был в тесте:
  GET сразу после клика читал in-flight PATCH — ждать `expect.poll` до 8.
  Юнит-регрессия «быстрый повторный клик» (AddToCartButton.test) ловит дубль;
  мок обязан честно мутировать «серверскую» корзину, иначе рефетч затирает
  запатченный кэш и тест лжёт.
- **Регрессия**: `purchase-plan.browser.test.mjs` — отдельный скрипт `test:plan`
  и отдельный шаг CI (в `test:audit` не включать: 300-сек бюджет раннера).
  API-контракт: донор не в плане; move=9/buy=0 при полном покрытии; `min 6−2=4`;
  расход 20 за 90 дн. → прогноз ceil(20/90·30)=7. UI: повторный клик → 8 в одной
  позиции, после перемещения план теряет карточку, остатки 21/10.
- **Проверки**: `test:plan` 1/1 (embedded-PG 5436), eslint/tsc чисто по файлам фичи.

### Сквозное покрытие сервера c8 + V8 (23.12.2026)

- **Запрос**: «на сколько покрыт код тестами» → метрики не было. Реализован замер
  серверного кода сквозными прогонами (unit + интеграция + Playwright-E2E) без vitest.
- **Механика**: харнесс бандлит runtime esbuild'ом с `sourcemap: "linked"`; при
  `NODE_V8_COVERAGE` (его ставит `c8`) раннеры пробрасывают его сквозь свои env-белые
  списки и просят харнесс (`STOCKKEEPER_COVERAGE_DIR`) НЕ удалять runtime-каталог —
  бандль+map должны дожить до `c8 report`, а каталог обязан лежать внутри
  `artifacts/api-server` (externals резолвятся через родительские node_modules).
  Скрипты: `pnpm coverage` (unit/integration/collect/audit + report), шаг CI в
  «Backup restore» (обёртки `pnpm exec c8 … --clean=false` вокруг существующих прогонов,
  report-only + артефакт `api-coverage-report`).
- **Питфоллы c8 v12**: 1) exclude/include по умолчанию применяются к URL **скрипта**
  (бандлю), и `--exclude='**/.coverage/**'` сносит и замапленные исходники — обязателен
  `--exclude-after-remap`; 2) `--temp-dir` переименован в `--temp-directory`; 3) `c8 <cmd>` всегда печатает отчёт после прогона (--clean=false лишь не чистит temp); 4) vite-дети наследуют NODE_V8_COVERAGE — их FE-модули отсекаются remap-exclude'ами; 5) раннеры харнесса собирают env с нуля (белый список) — новый env-флаг обязан быть
  добавлен в список, иначе механизм молча не срабатывает.
- **Baseline (локально, unit+integration+9 E2E)**: все файлы **73.5%** строк
  (branch 76.2%, funcs 66.7%); services 81.6% (source-search 95.0, price-selection 98.1),
  routes 53.9% (auth 33.6, units 26.6 — мало E2E-потоков), app.ts 77.4. Порог
  включён (23.12.2026): `--check-coverage --lines 70 --statements 70 --branches 72
--functions 62` в `coverage:report` (с запасом от baseline); поднимать по росту.
- **Файлы**: helpers/transfer-test-database.mjs (sourcemap+keepRuntime),
  run-data-exchange.mjs и run-transfer-integration.mjs (проброс env), package.json
  (c8 devDep + coverage-скрипты), .github/workflows/ci.yml (обёртки+report+артефакт),
  .gitignore/.prettierignore (`**/.coverage/`).
- **Проверки**: unit 13/13 (1 fail — локальный plpgsql-лимит embedded-PG, в CI зелёный),
  test:audit 7/7 под c8, отчёт проецируется на TS (пофайловые таблицы), lint/format/typecheck
  — ниже в гейте.

### Зависимости: ноль уязвимостей + knip без лжи (23.12.2026)

- **Мини-дополнение (23.12, вечер):** свежие moderate GHSA-g3hv-75wg-m249 +
  GHSA-c859-jr93-m5j4 (minimatch <11.0.8) и GHSA-qxr8-q827-836c (glob ≤14.0.5)
  в dev-цепи `c8>test-exclude` → scoped overrides `test-exclude>minimatch
^11.0.10` / `test-exclude>glob ^14.0.7` (патtern'ы c8 — наши собственные,
  не attacker-controlled). `pnpm audit` = 0, `coverage:report` под новыми
  пинами даёт идентичный отчёт.

- **plist HIGH (GHSA-rwwr-mcmf-whxp / CVE-2026-124078)** — сломал шаг Security Audit
  (`pnpm audit --audit-level=high`) на пуше галерейного скана: рекурсия в бинарном
  парсере <5.0.1. Транзитивен только через `@capacitor/cli` (dev-цепочка native-run/xcode,
  в api/web образы не входит, android CI plist не трогает) → override `"plist": "^5.0.1"`
  (пуш сессий). **semver ReDoS (GHSA-rfgr-cjwv-66j6, moderate)** — фикс 7.8.6 вышел
  (02.11.2026) → override `"semver": "^7.8.6"`. `pnpm audit` = **No known vulnerabilities
  found**; оба override'а помечены комментарием «когда снимать».
- **knip** был красным на baseline proxy-gateway: экспорт `hostUsesPool`, `ALLOWED_PORTS`,
  `LIST_SOURCES` и внутренние типы читаются их же файлами/тестами (`tests/gateway.test.mjs`
  не entry) → `ignoreExportsUsedInFile: true`. Полный зелёный потребовал ещё трёх вещей:
  hard-ошибка «Error loading lib/db/drizzle.config.ts (DATABASE_URL must be set)» (knip
  импортирует конфиги workspace'ов — в CI шаг Knip получил фиктивный `DATABASE_URL`,
  соединения нет), отчёт «unused catalog» (тип `catalog` в exclude; unknown peer/optional
  убраны), и шадсен-реальность: `components/ui/**` — библиотека компонентов «по требованию»,
  `public/**` — рантайм-ассеты (sw.js), `lib/api-zod/**` — генерируемый код: всё в `ignore`.
  Финальный шаг: mockup-sandbox `use-toast.ts`/`lib/utils.ts` живы, но только ВНУТРИ
  игнорируемого ui-кита (toaster/утили) — добавлены в ignore; `.generated/**` из ignore
  убран по hint'у knip («no issues»).
  Локально knip НЕ запустить (oxc-parser SIGILL на CPU без AVX2 — см. комментарий в
  ci.yml), проверка конфига — CI-джобой knip (continue-on-error остался).
- **Проверки**: `pnpm audit` 0/0, полный гейт GATE-OK (format ✓, lint 0/0, typecheck ✓,
  test ✓, build ✓).

### Сессии инвентаризации: история обходов (18.12.2026)

- **Задача**: лёгкий режим полки не оставлял истории — «что искали, что нашли».
  Добавлены сессии обхода (миграция `0004_audit_sessions`: audit_sessions +
  audit_session_entries, snapshot имени товара в отметке, unique
  (sessionId,itemId) — повторная проверка ПЕРЕЗАПИСЫВАЕТ результат).
- **API** (`routes/audit-sessions.ts`, fetch-стиль джурнала, без orval):
  GET `/audit-sessions/current` (204 = нет), POST `/audit-sessions`
  (одна активная сессия — 409 при повторе, проверка в транзакции с
  key-share), POST `/audit-sessions/current/entry`, POST `.../end`
  (сводка), GET список (50, с found/missing-счётами) и GET `/:id` (состав).
  Все запросы WHERE userId (инвариант 2); itemId чужого товара → 400.
- **UI**: `components/AuditSession.tsx` (`useAuditSession` + `AuditSessionBar`
  в audit-баре: «Начать сессию» / «Сессия с HH:MM» + «Завершить» + диалог
  «История обходов» со сводками и составом). Отметки шлются из AuditItemRow:
  «Есть»→found(+остаток), «Нет»→missing, сохранение количества → upsert
  found с новым остатком. Режим полки работает и без сессии (отметки в
  сессию пишутся только когда она активна).
- **Питфолл проекта**: у `@workspace/db` project-references — после правок
  схемы api-server typecheck видит «no exported member», пока не пересобраны
  декларации: `./node_modules/.bin/tsc -b lib/db` (CI делает свежий build).
- **Миграции**: ожидания миграционного теста подняты до 15/23/6/journal=5
  (инвариант 22 обновлён); `drizzle-kit generate` на этом репо НЕ работает
  (0003_snapshot «malformed» — 0002/0003 писались руками), миграции 0004+
  пишутся вручную в стиле 0002 (REFERENCES без `public.`).
- **Регрессия**: `audit-sessions.browser.test.mjs` (test:audit = 7 файлов):
  старт→отметки→завершение (тост «проверено 2»), история (сводка+состав),
  409 второй старт, upsert found после missing (1 отметка).
- **Проверки**: миграционный интеграционный 2/2 (embedded-PG), test:audit
  7/7, GATE-OK (format, lint 0/0, typecheck, root test, build).

### Декод штрихкода с фото из галереи (18.12.2026)

- **Запрос**: «найти товар по фото штрихкода», работает и в APK: файл читает
  сам WebView, декодер — zxing в JS (нативный ML Kit для этого не нужен).
  Новый `components/BarcodeImageButton` (иконка ImageUp + hidden
  `input[type=file]`, lazy-импорт `@zxing/library`): createImageBitmap →
  canvas → RGBA→яркость (BT.601 вручную!) → BinaryBitmap(HybridBinarizer) →
  MultiFormatReader. Смонтирован рядом с камерным в тулбаре «Склада» и на
  дашборде (deep-link `/inventory?barcode=`). Обработчик — общий
  `handleBarcodeScan` (тот же скан-режим + очистка фильтров вне audit).
- **Питфоллы zxing 0.23**: 1) `RGBLuminanceSource` НЕ принимает RGBA
  Uint8ClampedArray (BYTES_PER_ELEMENT===4 проверяется на Int32Array ARGB;
  w*h*4 с byte-элементами → throw) — яркость пересчитывать вручную; 2) `reader.decode(bitmap)` без hints кидает «undefined is not iterable»
  (readers не инициализируются) — всегда передавать второй аргумент `new Map()`.
  Проверка фикстуры без браузера: `~/.hermes/cache/scratch/verify-ean.mjs` +
  генератор `ean13.py` (EAN-13 из стандартных таблиц L/G/R+parity).
- **Регрессия**: `gallery-scan.browser.test.mjs` (test:audit = 6 файлов):
  фикстура `tests/fixtures/ean13-4600123000008.png` → setInputFiles на
  `[data-testid=barcode-image-input]` → чужие скрыты, scan-quick-bar виден.
- **Проверки**: test:audit 6/6, GATE-OK (format, lint 0/0, typecheck,
  root test, build).

### Комбо-фильтр «категория + склад» и корзина из списка (17.12.2026)

- **Запрос**: «смотреть не только категории, но и одновременно выбирать склад
  (болты в гараже / перемещение)» + «что-то вроде корзины, чтобы знать что
  купить». Сервер (`GET /items`) комбинировал categoryId+locationId всегда —
  исключение было только в UI (выбор одного сбрасывал другое) — убрано, выбор
  стал toggle-ем (повторный клик снимает). Под заголовком чипы «📁 категория ✕»,
  «📍 место ✕» (снимаются независимо) + «Сбросить фильтры»; в audit-баре выбор
  места тоже не сбрасывает категорию. Оба фильтра уже живут в URL (seed из
  прошлого коммита), deep-link «категория в гараже» воспроизводим.
- **Корзина = существующий список покупок**: новый `components/AddToCartButton`
  в строке (desktop td, opacity по hover как у ⋮) и карточке (md:visible)
  списка: клик → POST /shopping-list {itemId,name,qty:1}; если позиция уже в
  корзине (по itemId, !checked) — PATCH quantity+1 (не дублирует); на кнопке
  значок количества, в навигации (Sidebar desktop + нижняя панель) — счётчик
  **позиций** корзины. Бейдж обёрнут в `aria-hidden` (иначе доступное имя ссылки
  становится «Список покупок N» и `getByRole(..., {exact:true})` в data-exchange
  навигации отваливается по таймауту — упало 6 CI-тестов, фикс `aria-hidden`). «Куплено» (списание в остаток) осталось на своей
  странице.
- **Регрессия**: `combo-filter-cart.browser.test.mjs` (в test:audit):
  Крепёж+Гараж → только «БолтыГараж»; снятие чипа категории оставляет склад;
  2 клика в корзину → 1 позиция qty=2 + бейдж. **Питфоллы теста**: hidden
  desktop-дубли (кнопку/текст искать через `:visible` или scope
  `getByRole("dialog")` для sheet); «Сбросить фильтры» матчится на
  getByRole(name:"Фильтр") без exact:true; бейдж навигации = позиции,
  количество — на кнопке.
- **Проверки**: test:audit 5/5 (embedded-PG), GATE-OK (format, lint 0/0,
  typecheck, build).

### deploy/proxy-status.sh — «сколько прокси живо» одной командой (17.12.2026)

- Скрипт для VPS: читает `/status` гейтвея **изнутри контейнера** (порт наружу
  не публикуется — инвариант), печатает живых/всего, топ по score/латентности,
  poolOk/poolFail/direct/rejected, probedTotal/lastCycle; флаги `--json`,
  `--watch [сек]`. Порог подсказки: live<3 — узкий пул (частые 502), live=0 —
  мгновенные 502. JS-форматтер проверен локально на мок-гейтвее; секция RUNBOOK §5
  обновлена.

### Возврат из карточки сбрасывал группу списка (17.12.2026)

- **Симптом**: «при возврате из карточки открывается список всех товаров, а не
  той группы, в которой был». Фильтр места/категории жил только в `useState`
  списка, а стрелка «Назад» в карточке была `Link href="/inventory"` — push
  чистого URL гарантировал полный список.
- **Фикс**: фильтры (`locationId`, `categoryId`, `search`, `barcode`) живут в
  URL списка (`history.replaceState` в эффекте синхронизации, без лишних
  записей истории; посев при монтировании расширен ими же — deep-link и
  перезагрузка тоже восстанавливают группу). Стрелки «Назад» в карточке и
  форме создания/дубля — реальный `history.back()` (fallback `navigate`
  при пустой истории), поэтому и системный жест «назад» в APK возвращает
  ту же группу. Создание товара переходит на карточку с `replace: true` —
  форма не остаётся в истории и «назад» из новой карточки ведёт на список,
  а не на форму. Файлы: `pages/inventory.tsx` (seed+sync), `item-detail.tsx`,
  `item-new.tsx`, i18n `inventory.backToList`.
- **Регрессия**: `tests/navigation-back.browser.test.mjs` (в `test:audit`,
  теперь 4 файла): выбор места через мобильный «Фильтр» → URL с locationId →
  карточка → «Назад к списку» → тот же URL и отфильтрованный список; плюс
  `page.goBack()` (эквивалент системного назад). **Питфолл**: на 390px список
  рендерит скрытые desktop-дубли ссылок — локаторы только через
  `main a:visible`; `new RegExp(шаблон)` ловит `detect-non-literal-regexp`
  (гейт 0 warnings) — использовать `waitForURL((url) => …)`.
- **Проверки**: `test:audit` 4/4 зелёные (embedded-PG), полный гейт GATE-OK
  (format ✓, lint 0/0, typecheck ✓, test fail 0, build ✓, audit high 0).

### gha-кэш сборки прятал OS-обновления: Trivy снова ловил HIGH в api-образе (17.12.2026)

- **Симптом**: CI на `a8af057` — Trivy «Scan API image» падает с
  shadow-utils CVE-2026-150246 (HIGH, LPE), publish skipped. Фикс-версия
  `login 1:4.13.1+dfsg1-0+deb12u1` **уже лежит в bookworm** — `apt-get upgrade`
  в Dockerfile.api есть, но не перезапускался: BuildKit keys = инструкция +
  родительский слой, базовый digest `node:24-bookworm-slim` не менялся с 11.12,
  и gha-cache scope=api отдавал старый apt-слой.
- **Фикс**: дневной cache-buster `ARG APT_REFRESH` (Dockerfile.api/web перед
  apt/apk-слоем), CI передаёт `APT_REFRESH=$(date -u +%F)` в build-args api+web
  (scan- и publish-джобы, один UTC-день = тёплые слои переиспользуются).
  **Правило**: любые OS-патчи в образах должны иметь механизм инвалидации
  кэша; «apt upgrade есть в Dockerfile» ≠ свежие пакеты в собранном образе.
- **Проверки**: CI на `af64d71` — Scan API green (buster работает). Далее web
  поймал **свежие** Go-CVE того же дня (CVE-2026-97044..97053): x/net пин
  0.62.0 устарел за день → поднят до v0.64.0, база caddybuild → golang:1.27.5
  (stdlib 1.27.5) — локально собрано, бинарник несёт x/net v0.64.0 /
  compress v1.20.2. **Go-пины устаревают за дни**: при красном Trivy сначала
  смотреть свежие Go-адвертизации и поднимать пин/тулчейн — это не регрессия
  коммита.

### Фото/ссылка из источника не попадали в форму карточки (11.12.2026)

- **Симптом**: «Ссылка на Фото (URL) при обновлении из источника не обновляется,
  если пустая». Сервер пополнял поля корректно (живая проба: sku 8256 → photoUrl
  `krepika.ru/img_catalog/8256.jpg`, notes = ссылка товара), но **форма карточки**
  показывала пустоту: `photoPreview` инициализировался один раз (`initRef`), а
  `notes` — uncontrolled `defaultValue`. Худший сценарий: «Сохранить изменения»
  с пустым полем **затирало** заполненный сервером photoUrl/notes (form state
  — источник истины для PATCH).
- **Фикс** (`item-detail.tsx`): фото — эффект синхронизации по образцу количества
  (`serverPhotoRef`: принять серверное значение, только если локальное не
  отклонялось); notes — remount uncontrolled-поля по `key={notes-<server>}`.
  **Правило**: любое поле формы, которое сервер может пополнить сам
  (refresh-price и будущие обогащения), обязано пере-синхронизироваться со
  свежим `item` — одноразовая инициализация (= баг) недопустима.
- **Сервер** (`data-sources.ts` refresh-price): фото/ссылка теперь ищутся по
  **всем** результатам (первый с imageUrl / первый с url), а не только в хите
  с ценой — строка выдачи с ценой может быть без картинки. Семантика
  инварианта сохранена: пустые поля дописываются, из непустых перезаписывается
  только цена.
- **Регрессия**: `tests/form-sync.browser.test.mjs` (в `test:audit`, теперь 3
  файла в CI-шаге): PATCH «как сервер» + клик оценки (обновляет кэш карточки
  свежим item — тот же путь, что инвалидация refresh-price) → поля заполнились
  → «Сохранить изменения» не затёр. **Почему через оценку, а не focus**:
  headless Chromium не даёт refetchOnWindowFocus ни синтетическим
  focus/visibilitychange, ни real bringToFront за/после второй вкладки —
  проверено эмпирически, не повторять.
- **Проверки**: живая проба на реальном krepika (стенд browser-harness +
  embedded-PG): REFRESH filled=[photoUrl,notes] → DB заполнена → форма
  показывает → save не затёр (PROBE-OK). `test:audit` 3/3, полный гейт
  GATE-OK. В аудите висит 1 moderate (semver ReDoS GHSA-rfgr-cjwv-66j6 через
  `@capacitor/cli` — dev-only); гейт `--audit-level=high` проходит, фикс —
  апстрим-релиз capacitor cli, осознанно не патчится override'ом.

### Trivy-гейт валил публикацию образов: новый CVE в бинарнике Caddy (11.12.2026)

- **Симптом**: после `dfd689c` «Build and publish API and web images: skipped» —
  прод-образы не публикуются, значит `server-update.sh` на VPS не принёс бы новые фичи.
  Гейт Trivy поймал **свежий DB-алерт** (не регрессию коммита): `caddy` (gobinary) с
  `klauspost/compress v1.20.1` → CVE-2026-116591 (zstd DoS, HIGH, фикс 1.20.2).
- **Фикс**: в существующем caddybuild-stage (там уже был пин x/net@v0.62.0 ради
  CVE-2026-78661) добавлен `go get github.com/klauspost/compress@v1.20.2`
  (`deploy/docker/Dockerfile.web`). **Правило**: Trivy — гейт публикации образов;
  «publish skipped» в CI = красный Trivy; лечить пином зависимости в этом stage,
  не отключать гейт. Локальная проверка без Docker: `git clone --branch v2.11.9` +
  `go get <пины>` + `go build ./cmd/caddy` + `go version -m ./caddy | grep dep`
  (выводить бинарник в scratch — `/out` есть только внутри docker-стадии).
- **Knip** (`continue-on-error: true`) — красный, но не блокер: baseline неиспользуемых
  экспортов proxy-gateway (используются только юнит-тестами). Локально knip не запускается
  (oxc-parser → SIGILL на CPU без AVX2, зафиксировано комментарием в ci.yml).
- **Проверки**: CI на `504e4e2` — Trivy success, publish success, всё green кроме Knip.

### Поиск и скан на главном экране (10.12.2026)

- **Симптом**: «в последней версии APK на главном экране поиска не увидел». APK тут
  ни при чём (WebView грузит прод-сайт): поиск жил только на «Складе», главный экран
  (`/dashboard` = «Обзор») его не имел вовсе.
- **Фикс**: на дашборде под заголовком — строка поиска (Enter → deep-link
  `/inventory?search=…`) + `BarcodeScanButton` (в APK это нативный ML Kit-сканер;
  код → `/inventory?barcode=…`). `inventory.tsx` при монтировании читает эти
  параметры: `?search=` = как обычный ввод в поиск, `?barcode=` = как реальный
  скан (фильтр + ScanQuickBar с +/−/«создать»). Перезагрузка страницы с параметром
  сохраняет состояние (это осознанно, URL — источник истины для deep-link'а).
- **Регрессия**: `tests/search-deeplink.browser.test.mjs` (строка на дашборде →
  отфильтрованный список; deep-link barcode → панель скана на нужном товаре),
  добавлена в скрипт `test:audit` = в шаг CI «Shelf-mode and dashboard-search
  regressions» (два файла в одном шаге укладываются в 300-сек бюджет раннера).
- **Проверки**: `test:audit` 2/2 зелёные (embedded-PG); полный гейт GATE-OK.
- **Заметка про прод**: «не вижу изменений в APK» чаще всего = прод не переразвёрнут
  (APK грузит сервер!). Проверка без SSH: `curl` прод `index-*.js` и grep маркерной
  строки новой фичи (`Режим инвентаризации` для 2790ea9 и т.п.); отсутствует —
  просить пользователя прогнать `deploy/server-update.sh`.

### Режим инвентаризации «обход полки» (10.12.2026)

- **Задача**: пройти по месту хранения — у наличия поправить количество, чего нет —
  добавить, а ожидаемый товар, которого на полке не оказалось, как-то пометить,
  «сильно логику не ломая». Выбран лёгкий вариант (без миграций): пометка =
  спец-тег `нет на месте` (фиксированная строка в ДАННЫХ, не перевод; метка
  снимается автоматически, когда товар снова отмечен «Есть»). Сессии
  инвентаризации (таблица/история/отчёты) — сознательно отложены.
- **Клиент** (`inventory.tsx`): кнопка `ClipboardCheck` в тулбаре → режим чек-листа
  выбранного места (select места в панели, счётчик «Проверено X из Y · нет: N»,
  неподтверждённые строки отсортированы вверх). «Есть» — снимает тег и открывает
  поле количества (сохранение = `POST /items/:id/adjust` с `reason: t("audit.reason")`
  → в журнале событие `in/out` с причиной; серверный тип события для +delta = `in`);
  «Нет» — навешивает тег. Повторный клик по активной кнопке снимает ЛОКАЛЬНУЮ
  отметку (тег при этом не возвращается — только «Есть» его снимает). Отметки —
  только в памяти страницы, все записи на сервер уходят сразу. Скан в режиме
  НЕ сбрасывает фильтр места; ненайденный по скану товар создаётся с
  `?barcode=…&locationId=…`. Кнопка «Добавить отсутствующий» → `/items/new?locationId=`
  (`item-new.tsx` читает новый параметр как default выбора места).
- **Инвариант кэшей соблюдён**: запись тегов инвалидирует список + `getGetItemQueryKey`
  - `getListItemTagsQueryKey()` (пул подсказок); количества — как остальной +/- (список
  - карточка + журнал).
- **Регрессия**: `artifacts/inventory-app/tests/audit.browser.test.mjs` (полный цикл:
  чек-лист → количество 5→7 с причиной в журнале → тег на «Нет» → чип в списке →
  тег снят на «Есть» следующего обхода). Запуск отдельным скриптом `test:audit`
  (как `test:barcode`) и отдельным шагом в CI после `test:browser` — В ДЕФОЛТНЫЙ
  список `run-data-exchange.mjs` не включать: набор data-exchange+language упирается
  в собственный 300-секундный timeout раннера (проверено: третий харнесс в одном
  прогоне = отмена language-сценариев).
- **Проверки**: `test:audit` 1/1 зелёный (embedded-PG 5436, схема через transfer
  харнес); полный гейт GATE-OK (format ✓, lint 0/0, typecheck 0, test fail 0,
  build ✓, audit 0). CI на `2790ea9`: 6/6 прогонов success, включая шаг
  «Audit-mode checklist regression (browser)».

### Источники: дополняют карточку, а не только цену (10.12.2026)

- **Симптом**: «Источники сбора данных» не обновляли карточку — «Обновить цену» и
  «Взять цену» писали только цену, а найденные фото и ссылка на товар терялись,
  карточка оставалась без фото.
- **Фикс**: `POST /items/:id/refresh-price` теперь, кроме цены (она обновляется
  всегда + точка истории + событие price), **дополняет пустые** поля карточки из
  найденного результата: `photoUrl` (imageUrl результата) и `notes` (URL товара);
  непустые поля не трогает. Если цены нет, поля всё равно добираются из первого
  результата (ответ `updated:false` + `filled:[...]` + значения), а если дополнять
  нечем — прежнее поведение (`no-price`, 200). Сохраняемые URL проходят
  `assertPublicHttpUrl` (инвариант 23) — приватные адреса в БД не попадают.
  **Инвариант semantics: «пустые поля дописать, из непустых перезаписывается
  только цена» — не ломать.**
  Клиент: кнопка результата в режиме карточки («Применить») шлёт PATCH с ценой и
  только пустыми полями (новые props `cardPhotoUrl`/`cardNotes` из `item-detail`);
  после refresh инвалидируются item/список/цены/журнал и показывается, что
  дописано. Кнопка результата видна и без цены (если есть фото/ссылка).
  i18n: добавлены `sources.applyResult/fieldsFilled/fieldPhoto/fieldNotes`,
  ключ `applyPrice` удалён, `refreshPrice` = «Обновить из источника».
- **Файлы**: `artifacts/api-server/src/routes/data-sources.ts`,
  `artifacts/inventory-app/src/components/SourceSearch.tsx`,
  `src/pages/item-detail.tsx`, `src/i18n/locales/{ru,en}.json`.
- **Проверки**: полный гейт GATE-OK (format ✓, lint 0/0, typecheck 0, test fail 0,
  build ✓, audit 0) + живой пробник (embedded PG + собранный бандл + реальный
  krepika, scratch pgtest2/probe.mjs) 13/13: пустая карточка sku 8256 получила
  цену 18.99, фото `/img_catalog/8256.jpg` и ссылку `itempage/8256/` (проверено
  GET'ом из БД); карточка со своими фото/заметкой — поля сохранены, изменилась
  только цена; отсутствующий товар — `updated:false` без 500 и без правок;
  событие `price` записано.

### Поиск «не находился» в Android-версии (10.12.2026)

- **Симптом**: «не нашёл поиск в версии для андроида». WebView APK грузит прод-сайт,
  а не бандл из APK — значит версия приложения тут ни при чём. Живая проверка
  (регистрация throwaway-аккаунта на проде + замер DOM при 390px): поле поиска
  **было**, но в одном ряду со сканером (44px), архивом (44px) и «Фильтр» (100px)
  сжималось до 146px (~90px под текст) — плейсхолдер обрезался до «Search by na…»,
  и поле не считывалось как поиск.
- **Фикс**: тулбар списка товаров — `flex-wrap`, поиск на мобильной ширине
  `basis-full` (отдельная полноширинная строка, 358px на 390px-экране), кнопки
  переносятся на вторую; `sm:flex-1 sm:basis-auto` сохраняет десктопный ряд
  без изменений (замер 448px, max-w-md, кнопки в ряд).
  Файл: `artifacts/inventory-app/src/pages/inventory.tsx` (тулбар под заголовком).
- **Проверки**: полный гейт GATE-OK (format ✓, lint 0/0, typecheck 0, test 6 наборов
  fail 0, build ✓, audit 0). Визуальная регрессия layout — статичный повтор строки
  тулбара с собранным Tailwind-CSS при 390px (flex-wrap подтверждён) и на проде
  (до фикса 146px). **Инвариант на будущее**: ряды тулбара с полем ввода + N кнопок
  на мобильной ширине делать `flex-wrap` + `basis-full` для поля — иначе flex сожмёт
  input до нечитаемого.
- **Побочный след на проде**: для диагностики зарегистрирован служебный аккаунт
  `probe-71724691@example.com` (id=13, 0 товаров) — удалить: `DELETE FROM users WHERE id=13;`
  (API удаления аккаунтов нет; сессия логаутом закрыта).

### Автообновление APK в приложении (паттерн TVOnline) (09.12.2026)

- **Диагностика «кнопка Google выдает ошибку» (тот же день)**: карточка APK в
  настройках показывала `release.published_at` — дату СОЗДАНИЯ rolling-релиза (4 дек),
  хотя ассет перезаписывается каждой сборкой: пользователь ставил декабрьский APK 1.1
  (в нём нет плагина `@capacitor/browser`) и получал мгновенную ошибку на «Продолжить с
  Google». Фиксы: карточка показывает `asset.updated_at` + версию из версионного релиза
  (`androidApp.buildInfoVersion`); toast ошибки входа теперь печатает конкретную причину
  (`err.message` вместо универсального текста). Правило: «кнопка есть, а вход падает сразу»
  = старый APK-шелл при новом веб-билде (UI грузится с сервера, плагины — из APK).
- **Размер APK (тот же день, паттерн TVOnline «R8 release»)**: раздаваемый артефакт
  переведён с debug на **release R8-сборку, подписанную тем же `stockkeeper-debug.p12`**
  (сертификат `c6d03b2f…` совпадает — ставится поверх без потери данных) +
  `abiFilters arm64-v8a, armeabi-v7a` (x86/x86_64 = 17 МБ из 27 — мусор для телефонов,
  ML Kit barhopper ~6 МБ/ABI). 26.8 → **11.1 МБ**; dex 5.0→1.25 МБ. Правила keep:
  `com.getcapacitor.**` + наследники `Plugin` + `@JavascriptInterface` (мост/плагины по
  рефлексии); `UpdateChecker/UpdateInstaller` R8 переименовывает — это норм (вызовы
  скомпилированы), launcher `UpdateActivity` живёт (манифест). Asset остаётся
  `stockkeeper-debug.apk` — все внешние ссылки/карточка настроек не ломаются.
  CI: `assembleRelease`, путь артефакта `apk/release/app-release.apk`.
  Проверено локально: assembleRelease ✓, apksigner — сертификаты debug/release идентичны,
  abi в APK только arm. Версия 1.4/versionCode 5.
- **Задача**: как в TVOnline — приложение само находит новую версию и ставит её,
  без похода в браузер/Настройки.
- **Механика** (всё нативно, WebView не трогается): `android/app/.../UpdateActivity.java`
  (новый launcher-активити вместо `MainActivity`, убрался) — при старте, не чаще 1/сутки
  (SharedPreferences `stockkeeper_update.lastCheckMs`, статический флаг от rotation),
  в фоновом потоке `UpdateChecker` тянет `api.github.com/repos/fast-iq/StockKeeper/releases/latest`,
  сравнивает `tag_name` (снимая `v`) с `versionName` покомпонентно; новее → нативный
  AlertDialog (ru/en ресурсы `strings-update.xml`) → «Скачать» → `UpdateInstaller` качает
  asset `.apk` в `getCacheDir()` (FileProvider `cache-path` уже был в file_paths.xml) →
  системный установщик; нет права установки (O+) → экран `MANAGE_UNKNOWN_APP_SOURCES`,
  нет установщика → страница релиза. Манифест: `REQUEST_INSTALL_PACKAGES`.
- **Релизы**: `android.yml` сверх rolling `latest-apk` (он prerelease и в `/latest`
  не попадает) публикует **версионный** релиз `v<versionName>` (не-prerelease) с тем же
  ассетом — именно его читает `/releases/latest`. Пересборка той же версии = clobber ассета.
- **Версии**: versionCode 4 / versionName 1.3 — механизм приезжает в 1.3; с 1.2 обновление
  всё ещё вручную (последний раз).
- **Проверки**: локальная сборка `assembleDebug` (JDK21+SDK, android-local-build) ✓ —
  компилятор главный гейт для Java-кода актива; в CI «Android APK» — публикация v1.3.
- **Инварианты**: `releases/latest` = версионный релиз APK (не переводить его в prerelease!);
  `versionName` в `android/app/build.gradle` = тегу релиза, бампить на каждый APK-коммит;
  launcher-активити теперь `.UpdateActivity` — не возвращать `.MainActivity`.

### Google-вход в APK через системный браузер (09.12.2026)

- **Проблема**: в APK (Capacitor WebView грузит прод-сайт) кнопка Google не работала:
  Google Identity Services (`@react-oauth/google` → `GoogleLogin`) открывает OAuth-попап
  через `window.open`, который WebView не открывает, и Google дополнительно блокирует
  embedded WebView (`disallowed_useragent`). Парольный вход не затронут (обычный fetch).
- **Фикс — OAuth code flow в системном браузере + опрос из WebView** (кук сессии
  mint-ится polling-ответом на ORIGIN WebView, а НЕ в браузере — иначе APK остался бы
  неаутентифицирован):
  - сервер: `services/browser-login.ts` (in-memory стор pending-входов, TTL 5 мин,
    single-use, cap 500) + три маршрута в `routes/auth.ts`:
    `GET /auth/google/browser/start` (валидирует `challenge=^[a-f0-9]{64}$`, возвращает
    URL authorize Google со `state=challenge`), `GET .../callback` (browser → обмен
    `code` через `OAuth2Client(id,secret,redirect).getToken` → `resolveGoogleUser` →
    markReady/markFailed, двуязычная HTML-страница), `GET .../status` (WebView шлёт
    СЫРОЙ state; 202 pending / 401 failed / 404 invalid; на ready — `regenerateSession()`
    ДО записи userId (инвариант 5) + `takeResult` = одноразовый). Rate-limit
    start 30/10мин, callback 30/10мин, status 300/10мин.
  - **Связка безопасности**: WebView генерирует state (32 байт) и раскрывает наружу
    только sha256(state) — браузер/Google секрет опроса не видят, чужой callback
    привязать к чужому WebView нельзя; результат одноразовый.
  - клиент: `lib/google-native-login.ts` (`@capacitor/browser` → Custom Tabs + поллинг
    2 с, таймаут 280 с < TTL сервера), `pages/login.tsx`: `Capacitor.isNativePlatform()` →
    своя кнопка «Продолжить с Google» + подсказка; веб ветка GIS не тронута.
    i18n `auth.googleLoginTimeout/continueWithGoogle/googleBrowserHint` (ru/en).
  - env: `GOOGLE_CLIENT_SECRET` (секрет того же клиента) + `PUBLIC_APP_URL`
    (compose: `https://${APP_DOMAIN}`); без них start → 503, веб не затронут. В
    Google Console зарегистрировать redirect URI
    `https://<APP_DOMAIN>/api/auth/google/browser/callback`.
  - Android: `@capacitor/browser@8.0.5` (cap sync — capacitor.build.gradle/settings
    в коммите), versionCode 3 / versionName 1.2.
- **Проверки**: юниты `tests/browser-login.test.mjs` 7/7 (hash-связка, pending→ready,
  одноразовость takeResult, TTL, markReady только по живому pending) — добавлены в
  `test:browser-login` и корневую test-цепочку; live-провзака собранным бандлом (порт 3999,
  фейковый DATABASE_URL — маршруты БД не трогают): start отдаёт authorize URL с верным
  redirect_uri, bad challenge 400, status pending 202 повторно (peek не консьюмит),
  unknown 404, callback bad-state 400. Полный гейт GATE-OK (format/lint 0-0/typecheck/
  test/build/audit). Реальный обмен code с Google возможен только с живым клиентом —
  проверять на телефоне после добавления секретов и redirect URI.
- **Инвариант на будущее**: новые «external browser» входы (GitHub/Яндекс) — только по этой
  же схеме (challenge=sha256(state), cookie mint-ится в WebView); никогда не mint-ить
  сессию в системном браузере. `browserLoginPage` — единственный HTML из API, CSP-заголовки
  глобальные, `X-Frame-Options` не ставить (инвариант 9).

### Proxy-gateway: «живые есть, а запросы падают» — согласование бюджетов (09.12.2026)

- **Симптом (подтверждён локальным e2e на собранном бандле)**: `/status` показывает live≥1,
  но запрос krepika через шлюз падает по таймауту, а следующие — за ~25 мс («fetch failed»).
  Метрики после первого же запроса: `poolOk=0 poolFail=2` — оба «живых» прокси сожжены
  (каждый markFail = карантин 10 мин), пул пуст, шлюз мгновенно отвечает 502.
- **Корень — три несогласованных бюджета + случайный порядок**: api-клиент ждёт 15 с,
  попытка CONNECT к мёртвому прокси стоит до 12 с (`GATEWAY_UPSTREAM_TIMEOUT_S`),
  `pickForRequest` перемешивал всех кандидатов (первым мог встать прокси с латентностью
  13.7 с — заведомо не успевающий), а после abort клиента шлюз **дожигал все 5 попыток**
  в никуда. Одна кнопка «Обновить цену» выжигала весь живой пул.
- **Фиксы**: `pickForRequest(n, rng, maxLatencyMs)` — фильтрация кандидатов, чья прощенная
  латентность не влезает в бюджет клиента (`GATEWAY_MAX_PICK_LATENCY_MS`, default 12 с;
  если медленнее всех — берём медленных: slow beats 502), сортировка fast-first при
  активном фильтре, перемешивается только хвост retry (позиция 0 — самый быстрый,
  первая попытка обязана попадать в бюджет); бюджет шлюза — теперь **только CONNECT**
  (default 8 с: ответственный CONNECT у живого прокси 1-3 с, страницы идут под tunnel
  idle + abort клиента); бюджет поиска api поднят до 25 с (`SOURCE_FETCH_TIMEOUT_MS`),
  для фото — отдельный `PHOTO_FETCH_TIMEOUT_MS` 15 с; цикл retry выходит, если клиент
  уже отключён (`clientSocket.destroyed` / `res.destroyed`) — чужой abort не сжигает пул;
  каждая неудачная попытка пишется в лог `{"msg":"pool attempt failed","extra":{kind,addr,err}}`
  — диагностика 502 без SSH (`docker compose logs proxy-gateway | grep "attempt failed"`).
- **Юнит-тест** «too slow skipped / fastest first / head never shuffled» в `gateway.test.mjs`
  (7/7 зелёные). **E2E-драйвер** (scratch gwtest/drive.mjs): бандл-шлюз + прогрев + env-proxy
  fetch krepika с бюджетом api; до фикса — TimeoutError@15 s и опустошение пула. После фикса
  запросы проходят при live≥2, но финальный прогон честный: в этот день с этой машины пул
  давал live=0–1 (1 живой из 250 пробы, и тот умер между пробой 9,1 с и запросом — upstream-timeout).
  **Вывод задокументирован**: бесплатные пулы = «часто работает, иногда 502», гарантий не дают;
  стабильный вариант — `SOURCE_HTTPS_PROXY` на residential/свой чистый эгресс (шлюз и код
  тогда не нужны) или домашний IP (krepika с него отдаёт 200). Прогрев при тонком пуле
  медленный по природе: 1500 проб/раунд ≈ 20–30 мин (dead-кандидаты висят до дедлайна
  20 с), первые 250 проб — обычный цикл, `probedTotal=250` ≠ «прогрев не запущен».

### Автоподстановка тегов + glob-audit (07.12.2026)

- **Теги**: новый `GET /items/tags` (requireAuth; `unnest(string_to_array(tags,','))` +
  `btrim` + DISTINCT, owner-scoped) — зарегистрирован ДО `GET /items/:id` (иначе
  «tags» ушёл бы в :id). Спека + orval-генерация (`useListItemTags`). `TagInput`
  принимает `suggestions`: чипы-подсказки (подстрочный регистронезависимый матчинг,
  ≤8, без уже выбранных), Enter/Tab с подсветкой стрелками, `onMouseDown preventDefault`
  (иначе blur-коммит ввода съедает клик по чипу). item-new/item-detail тянут пул тегов
  и инвалидируют `getListItemTagsQueryKey()` после create/update — **инвариант кэша**:
  любая запись тегов обновляет и этот ключ.
- **Probe11 9/9** (embedded-PG): уникальность+trim,_edit_не-дублирует, `/items/:id`
  не сломан роутингом, пустой список у второго юзера, 401 без сессии.
- **GHSA-c6wh-w8c3-cv3g** (glob ≤14.0.5, moderate, создан 04.12): единственный фикс 14.0.6,
  бэкпортов в 7.x/8.x нет. Override `"archiver-utils>glob": "^14.0.6"` безопасен:
  archiver-utils грузит glob только в `file.js` (путь `archive.glob()`), exceljs его не
  вызывает (у archiver для directory-обхода свой `readdir-glob`) — xlsx round-trip тесты
  зелёные. В логах CI `--audit-level=high` moderate не валит гейт, но держим 0.

### Proxy-gateway: эgress через пул бесплатных прокси (05.12.2026)

- **Зачем**: IP прод-VPS забанен krepika (TCP рвётся до TLS, code=000), WB банит
  по репутации ASN (см. замеры ниже). `lib/proxy-gateway` — отдельный контейнер,
  который держит пул живых бесплатных прокси и маршрутизирует наружу по цели.
- **Как включается**: compose `api` получает `HTTPS_PROXY=${SOURCE_HTTPS_PROXY-http://proxy-gateway:8080}`
  - `NODE_USE_ENV_PROXY=1` (zero-code: fetch Node ≥24). Явная пустая строка в host env =
    прямые соединения (fallback без gateway). Наружу порт гейтвея НЕ публикуется (compose-сеть).
- **Политика (`policy.ts`)**: www.krepika.ru → пул; всё остальное (OFF, фото-хосты, Google) →
  напрямую; только порты 80/443; CONNECT-туннель (TLS насквозь — прокси НЕ может подменить
  контент) + absolute-form GET для http. SSRF-гард target-URL в api активен как раньше.
- **Пул (`pool.ts`)**: EWMA-score + латентность, ротация без повторов подряд, карантин с
  backoff 10мин→2ч, 6 фейлов → evict, TTL свежести. **Health-check = реальный запрос**
  (`probe.ts`: CONNECT→TLS→GET реального поиска krepika с браузерным профилем, ≥15000 байт);
  «TCP открыт» здоровьем НЕ считается.
- **Запросы как пользователь (`lib/request-profiles`)**: согласованные связки
  UA+sec-ch-ua+sec-fetch (без смешения брендов/версий — несогласованные палиются сильнее),
  ротация реальных поисковых запросов, Accept-Language ru/en. Тот же модуль использует
  `buildBrowserRequestProfile` в api (source-search/OFF/photo-прокси).
- **Один контейнер, не реплики**: пул — общее состояние; реплики жгут одни списки и
  дублируют probe-трафик. Масштаб = MAX_LIVE, не реплики.
- **Прогрев пула (07.12, после прод-инцидента live=0)**: старт с пустым пулом давал 502 на
  каждый pool-запрос, т.к. обычный цикл = 250 кандидатов/10 мин при hit-rate 0.3%. Теперь при
  `live < GATEWAY_MIN_LIVE`(3) идут разведочные раунды по `GATEWAY_WARMUP_BATCH`(1500) с
  `GATEWAY_WARMUP_CONCURRENCY`(24) до `GATEWAY_WARMUP_ROUNDS`(5); `/status` несёт
  `probedTotal`/`lastCycle` — по ним и диагностируется «пустой пул» (симптом в UI:
  «Источник недоступен или запретил запрос» за <1 с = 502 от гейтвея, а не бан цели).
- **Env-тюнинг**: `GATEWAY_REFRESH_MIN`(15 списки), `GATEWAY_PROBE_MIN`(10 ре-проба),
  `GATEWAY_MAX_PICK_LATENCY_MS`(12000 — порог «успеет ли в бюджет клиента» при выборе),
  `GATEWAY_UPSTREAM_TIMEOUT_S`(8 — только CONNECT-рукопожатие),
  `SOURCE_FETCH_TIMEOUT_MS`(25000 поиск)/`PHOTO_FETCH_TIMEOUT_MS`(15000 фото) на api,
  `GATEWAY_TTL_MIN`(45), `GATEWAY_PROBE_CONCURRENCY`(15), `GATEWAY_PROBE_BATCH`(250),
  `GATEWAY_MAX_LIVE`(25), `GATEWAY_PROBE_HOST`(www.krepika.ru). Метрики: `GET /status`, `GET /healthz`.
- **Живые пробы (05.12, scratch live-gateway.mjs, собранный бандл)**: списки TheSpeedX+proxifly
  → 6060 адресов; проба 2000 кандидатов → пул 3-4 живых; `KREPIKA-VIA-GATEWAY 200 89117`
  (тот же объём HTML, что напрямую с чистого IP), `OFF-VIA-GATEWAY 200` прямым туннелем,
  metrics poolOk=1 poolFail=0. Бесплатные живут минутами — это нормальный режим пула
  (подмена карантине/evict). **WB через бесплатные по-прежнему 403** — вне зоны gateway.
- **CI/образы**: `Dockerfile.proxy-gateway` (esbuild-бандл 24 КБ, ноль node_modules в runtime),
  scan+SBOM+publish в docker-publish.yml; юниты `lib/proxy-gateway/tests` (6) в `pnpm run test`.
- **Инварианты**: gateway никогда не публикуется наружу; новые цели в пул добавлять только
  после доказанного бана (иначе прямой путь быстрее и чище); профили — всегда согласованные
  связки, никаких самопальных UA в новом коде (использовать `@workspace/request-profiles`).

### Исходящий прокси для источников (05.12.2026)

- compose `api` получил `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY=${SOURCE_HTTPS_PROXY:-}` +
  `NO_PROXY=localhost,127.0.0.1`: при непустом `SOURCE_HTTPS_PROXY` в host env файле ВЕСЬ
  исходящий fetch (templates-источники, OFF, photo-прокси) идёт через прокси; пусто — прямые.
  Код не менялся (фича fetch Node ≥24.0). SSRF-гард target-URL активен как раньше, но при
  прокси DNS-проверка целевого имени advisory (connect делает прокси) — доверять можно только
  СВОЕМУ прокси; бесплатные публичные = MITM/подмена данных.
- **Замер (05.12, выборка 3006 адресов из TheSpeedX/PROXY-List + proxifly/free-proxy-list)**:
  до krepika доезжают ~0.3% (8/3006 отдают 200), живут минуты (3/4 рабочих умерли за 5 минут);
  WB через живые — только 403. Доп. тест гипотезы «дело в заголовках»: полный браузерный
  набор (sec-ch-ua/sec-fetch/origin/referer) + HTTP/2 + curl_cffi c полной хром-подставой
  TLS + РЕАЛЬНЫЙ Chrome — WB везде 403/challenge («Подозрительная активность», IP в ответе):
  блокировка по репутации IP (ASN датацентров/зарубежные), заголовки и TLS-фингерпринт роли
  не играют. Для WB нужен RU residential/mobile egress или официальный API; бесплатные
  пулы не годятся (нестабильны и не дают нужной репутации IP); для krepika — любой чистый
  стабильный egress (домашний IP/платный residential), наших заголовков хватает (200 с чистых IP).

### Скан-режим ±1, Open Food Facts, рейтинг+архив (05.12.2026, main)

- **Скан-режим (`00b8c40`)**: скан в списке товаров показывает панель `ScanQuickBar`
  (точное совпадение по barcode из уже отфильтрованного списка): +1/−1 через
  `POST /items/:id/adjust` без открытия карточки, ненайденный код → «Создать товар»
  с переходом на `/items/new?barcode=…` (форма читает `?barcode=` через barcodePreset).
  Панель инвалидирует список + `getGetItemQueryKey` + журнал (инвариант кэша соблюдён).
- **Open Food Facts (`efb1ada`)**: `services/off-lookup.ts` + `GET /off-product?barcode=`
  (requireAuth, rate-limit 30/мин, barcode `^[0-9]{8,14}$`). Наружу — только через
  `fetchValidated` (SSRF-гард инварианта 23, таймаут, 2 МиБ); unknown barcode → 200
  `{found:false}`, сетевые сбои OFF → 200 `{found:false, sourceError}` (не 5xx).
  Клиент: автозаполнение в item-new при `?barcode=` + кнопка «Из Open Food Facts»
  (name/foto если пустые; brand/quantity/categories → notes через notesAuto).
  **Live-проба probe9 5/5** (реальный запрос, Coca-Cola 5449000000996 + фото).
- **Рейтинг + архив**: миграция `0003_item_rating_archive.sql` (`items.rating` smallint
  0..5 nullable, `rating_comment` text, `archived` bool default false; journal=4, snapshot
  клонирован из 0002 с правкой колонок — id/prevId uuid вручную!). Индекс на
  `(user_id, archived)` в миграции **убран**: второй сценарий
  migrations.integration создаёт легаси-`items` как `items(id,name)` — любой индекс/ALTER
  с чужими колонками на нём падает (инвариант 22). Смысл: хранить товар с нулевым
  остатком со своей оценкой и видеть её при скане в магазине.
  - **Семантика lowStock изменена осознанно**: «мало» = `quantity > 0 AND quantity <=
COALESCE(min_quantity,2) AND NOT archived` — ноль больше НЕ напоминает (0 =
    «закончилось и не нужно»), архив исключён. totalItems/totalValue/topCategories
    дашборда тоже считают только не-архив.
  - `GET /items` скрывает архив по умолчанию; флаг читается из СЫРОГО query строго
    `==="true"` — **zod.coerce.boolean() превращает строку "false" в true** (ловушка
    всего generated query-zod, включать/скрывать через raw-чтение).
  - UI: `RatingWidget` (кнопка «Плохо»=0, звёзды 1–5, сброс ✕, комментарий ≤500) + тумблер
    архива в карточке; `RatingStars` — read-only в строках списка; скан-панель показывает
    звёзды+комментарий найденного товара (главный сценарий «в магазине»); кнопка-архив
    (Archive icon) в тулбаре списка переключает `includeArchived`.
  - **Live-проба probe10 13/13** (rating create/patch/валидация 0..5, скрытие архива,
    coerce-ловушка includeArchived=false, lowStock/totalItems без архива и без нуля).

### Пакет фич инвентаря 1–9 + 12 (04.12.2026, ветка feature/inventory-11)

- **№1 журнал операций (`c0d9103`)**: миграция `0002_inventory_features.sql` (таблица
  `item_events` + 2 индекса, `items.min_quantity`, `users.totp_secret/totp_enabled`),
  `services/item-events.ts` (`recordItemEvent` — best-effort: try/catch+logger.error,
  журнал НЕ ломает бизнес-операцию), запись create/adjust/price/move из items.ts
  (before-снимок в PATCH), `GET /item-events?itemId&limit` (чужой товар → 404), лента
  `ItemEventTimeline.tsx` в карточке. **Инвариант кэшей**: все мутации количества/цены/места
  инвалидируют и `itemEventsQueryKey` (экспорт из ItemEventTimeline.tsx).
- **№2 приход/списание (`b9361fc`)**: `POST /items/:id/adjust {delta,reason?}` — транзакция с
  `FOR KEY SHARE`, остаток не уходит в минус (400 «Insufficient stock for write-off»), виджет
  в карточке. Типы событий: create|in|out|adjust|move|price|purchase.
- **№3 мин-остаток + покупка (`b0465a7`)**: `minQuantity` (спека→codegen→форма→бейдж «мало»
  в списке; lowStock дашборда = `quantity <= COALESCE(min_quantity, 2)`),
  `POST /shopping-list/:id/purchase` — зачисление в остаток + checked + событие purchase.
  **Ловушка**: новые поля items обязательны и в serializeItem, и в обоих SELECT'ах list-эндпоинта.
- **№5 цена из источника (`1fb5956`)**: `POST /items/:id/refresh-price {sourceId}` — поиск по
  sku→barcode→name через searchDataSource (SSRF-гард инварианта 23), первая цена → карточка +
  точка в `item_prices` (магазин = имя источника, создаётся автоматически; одна точка на
  товар+магазин+день) + событие price. Без цены → 200 `{updated:false, sourceError}`.
  Кнопка «Обновить цену» в SourceSearch. Еженедельный автопропуск не делался (krepika банит
  IP VPS — см. прошлые сессии).
- **№6 дашборд (`fa6f090`)**: `/dashboard/stats` += totalValue (Σ price×qty), todayIn/Out
  (суммы delta событий за день, move исключён), topCategories (топ-5 по стоимости),
  monthlyMovement (6 мес). UI: панель «Аналитика склада» + recharts BarChart (первое живое
  потребление recharts вне мёртвых shadcn-обёрток).
- **№7 график цен (`e49a11f`)**: LineChart истории `item_prices` по магазинам + «где дешевле»
  (по последним ценам) в ItemPrices.
- **№8 перемещение мест→место**: `POST /items/:id/move {toLocationId,quantity?,reason?}` —
  полное = переезд карточки; частичное = «близнец» по name+sku в месте-приёмнике (merge при
  повторе); move в то же место запрещено (иначе self-merge). Журнал −N/+N с именами мест.
- **№9 фото с устройства (`212fff8`)**: `POST /api/uploads` (dataURL JSON ≤4 МиБ, magic-bytes
  JPEG/PNG/GIF/WebP, имена — 160-бит хеши `^[a-f0-9]{40}\.(jpg|png|gif|webp)$`), отдача
  `GET /api/uploads/:name` под requireAuth потоком (`createReadStream().pipe(res)` — sendFile
  внутри приложения давал 404, не использовать). **Volume**: `uploads:/app/uploads` в
  compose.yaml + mkdir/chown node в Dockerfile.api — иначе загрузкам не пережить пересоздание
  контейнера. `photoSrc()` отдаёт `/api/uploads/*` напрямую (mixed content/403 не касаются).
  eslint: file-scoped disable `security/detect-non-literal-fs-filename` в uploads.ts (whitelist).
- **№12 2FA TOTP (`1a8d42d`)**: `services/totp.ts` — RFC 6238 на node crypto (без otplib;
  тест RFC-векторов: 6-значный код = `mod 10^6`, НЕ срез 8-значного). `POST /auth/totp/setup`
  (выдача секрета, 2FA ещё выключен) / `enable` (только с верным кодом) / `disable` (требует
  текущий код). Login при `totpEnabled`: без кода/неверный → 401 `{code:"totp_required"}`,
  сессия не заводится (regenerate ПОСЛЕ проверки, инвариант 5 сохранён). UI: тумблер-секция
  `TotpSettings` в настройках + TOTP-форма на логине; Google-вход не затронут. Spec:
  User.totpEnabled required, LoginBody.code (pattern 6 цифр), orval генерирует body-схемы
  как `EnableTotpBody/DisableTotpBody` (по operationId), НЕ по имени $ref-схемы.
- **Проверки**: живые пробы на embedded-Postgres (scratch pgtest) — probe2 14/14 (журнал+adjust),
  probe3 12/12 (мин-остаток+покупка), probe4 17/17 (move), probe5 7/7 (uploads),
  probe6 12/12 (refresh-price, живой krepika), probe7 9/9 (аналитика), probe8 14/14 (2FA-цикл
  с независимой RFC-реализацией кода + проверка, что повёрнутый login-кодом сессии
  аутентифицирует /auth/me). GATE-OK: format:check ✓, lint 0/0 ✓, typecheck 0 ✓,
  test (google-auth 7 + transfer 23/2/6 + sources 22 + migrations 3, fail 0) ✓, build ✓,
  audit 0 ✓.

### Рассинхрон количества «список → карточка» (04.12.2026)

- **Проблема**: +/− в списке меняли количество на сервере, но карточка товара показывала
  старое значение. Две причины: 1) мутации количества в `inventory.tsx` инвалидировали только
  `getListItemsQueryKey()`, кэш `getGetItemQueryKey(id)` оставался протухшим; 2) в
  `item-detail.tsx` инициализация количества была одноразовой (`initRef`) — пришествие
  свежего `item` из refetch уже не пересинхронизировало локальный state.
- **Фикс**: в обеих ветках `handleQuantityChange` (ItemRow + мобильная карточка) —
  `setQueryData<Item>(getGetItemQueryKey(item.id), old ? {...old, quantity} : old)`;
  в detail — эффект синхронизации по `serverQtyRef`: принимает новое серверное значение,
  только если локальный state не отклонялся от прежнего серверного (не затирает
  несохранённый ввод пользователя). `initRef` остался лишь для photoPreview.
- **Инвариант на будущее**: любая мутация, меняющая поля товара из списка/иной страницы,
  обязана обновить и кэш `getGetItemQueryKey(id)`; поля карточки не должны «захватываться»
  один раз через initRef — синхронизировать при изменении серверного значения.
- **Проверки**: полный гейт GATE-OK (format/lint 0-0/typecheck/test 6×fail 0/build/audit 0).
  Браузерная E2E-регрессия именно этого сценария не добавлялась (стенд test:browser не трогает
  кэш-связку список↔карточка).

### Количество в форме карточки товара + проверка krepika (04.12.2026)

- **Проблема**: в форме редактирования карточки поля «Количество» не было вовсе (только ±
  в боковой панели), правки количества «не сохранялись» — пользователь не видел, где менять.
- **Фикс**: `pages/item-detail.tsx` — controlled-поле `qtyText` (синхронизировано с
  ±-панелью в обе стороны: `handleQuantityUpdate`, инициализация, откат на onError),
  валидация при submit как в `item-new` (integer, 0…2147483647, тост `itemNew.quantityNotInteger`),
  `quantity` добавлен в тело PATCH (partial-обновление, сервер валидирует `quantityError`).
  Поле в блоке «Логистика» после цены. i18n: новый ключ `itemDetail.quantityLabel` (ru/en).
- **Сервер проверен живой пробой** (embedded-postgres beta.20 + собранный dist, scratch
  `pgtest/probe.mjs`): PATCH `{quantity:7}` → 200/GET=7; `{quantity:2.5}` → 400 без порчи
  значения. **Важно про пробу**: startup-миграции в API выполняются ТОЛЬКО при
  `NODE_ENV=production` (+`EXTERNAL_DB_URL`) — для dev/теста схему надо применять вручную
  (в embedded-дистрибутиве нет `psql` — прогонять SQL через `pg.Client` простым query()).
- **krepika проверен на живом HTML** (`/search/?query=…`, 04.12): новые ссылки
  `https://www.krepika.ru/catalog/itempage/<id>/` корректно извлекаются `htmlRowResults`
  (title/price/url + фото из `rel="/img_catalog/<id>.jpg"`). Файл `img_catalog/62754.jpg`
  отдаёт 404 у самой krepika — соседний снимок из строки, это не наш баг. **Кода фикс не требует** —
  если у пользователя krepika «не работает», причина в СТАРОМ билде на проде (см. ниже про деплой).
- **Проверки**: полный гейт (format/lint 0-0/typecheck/test 6×fail 0/build/audit 0/diff) — GATE-OK.

### Санитария security-алертов + мелкие обновления (04.12.2026)

- **CodeQL (7 открытых → 0)**: все закрыты как обоснованные FP/dismissed через API
  (`PATCH /code-scanning/alerts/N`, значения `"false positive"|"used in tests"`, комментарий ≤280 симв.):
  `source-search.ts:372` request-forgery — каждый хоп (стартовый URL и каждый redirect) проходит
  `assertPublicHttpUrl` (инвариант 23), гард не моделируется анализатором; `decodeEntities` (double-escaping) —
  декод в данные, рендер React-ом как текст, sink'ов нет; `session-cookie.test.mjs` ×2 — тест-харнес;
  `app.ts` cookie — express-session сам подписывает/проверяет куку; `mockupPreviewPlugin` — build-time,
  свои файлы через JSON.stringify; `custom-fetch.ts` ReDoS — анкерный `/\/+$/`, линеен.
  **Новые CodeQL-алерты в этих местах — дисмиссить со ссылкой на это обоснование.**
- **Scorecard Token-Permissions (3)**: top-level всех workflow = read-only; `contents: write`
  уехал на job build-apk в `android.yml`, `packages: write` — на job publish в `docker-publish.yml`,
  `codeql.yml` получил top-level `permissions: contents: read`.
- **Security-Policy**: добавлен `SECURITY.md` (private reporting, scope, baseline).
- **Осознанно не трогали (организационные Scorecard-проверки)**: Branch-Protection и Code-Review
  ломают рабочий процесс прямого пуша в main — только по явному решению пользователя;
  Fuzzing/Maintained/License/CII-Best-Practices/Binary-Artifacts (gradle wrapper, debug keystore) —
  не кодовый долг.
- **Обновления**: trivy в гейте v0.76.2→**v0.77.0** (asset-имена те же); knip 6.51.1; lucide-react 1.87.0;
  thread-stream 4.2.1; **orval 8.22→8.51 перегенерировал клиент** (61 файл): новый вывод — `zod.int()`
  вместо `zod.number()` для integer-полей, константы min/max, в заголовке без версии orval.
  Сгенерированное не править вручную; совместимость доказана полным гейтом (typecheck+test+build).
  `@types/node` 25 оставлен: рантайм образов — node 24, типы уже впереди рантайма, 26 — бессмысленная гонка.
- **Android**: `versionCode 2` / `versionName "1.1"` (APK раздаётся публично из настроек — версии
  бампить на каждый релизный коммит, см. правило пользователя о версионировании).
- **Проверки**: codegen orval 8.51 прогнан (diff принят как детерминированный вывод новой версии),
  полный гейт (format/lint 0-0/typecheck/test 6 наборов fail 0/build/audit 0/frozen) — GATE-OK.
  Dependabot alerts: 0 открытых; Scorecard обновит свои проверки на следующем прогоне (push в main).

### Скачивание APK из настроек (04.12.2026)

- **Задача**: дать пользователю кнопку «Скачать APK» в разделе настроек (раньше APK был доступен
  только как artifact Actions — требует входа в GitHub и живёт 90 дней).
- **Механика**: `android.yml` после upload-artifact публикует APK в rolling GitHub-release
  `latest-apk` (prerelease; первый прогон `gh release create ... || true`, далее
  `gh release upload --clobber`). `permissions: contents: write` — нужен для публикации релиза.
  Публичные ассеты публичного репо отдаются без авторизации → ссылка
  `https://github.com/fast-iq/StockKeeper/releases/download/latest-apk/stockkeeper-debug.apk`
  работает в браузере телефона напрямую.
- **UI**: `components/AndroidAppDownload.tsx` (карточка в `settings.tsx` после DataExchange, ru/en
  ключи `androidApp.*`). С 05.12 на desktop в карточе также **QR-код** (`qrcode` 1.5.4, локальная
  генерация toDataURL, чёрный-на-белом, `hidden md:flex` — на телефоне QR бессмысленен, там кнопка);
  декодирован ZXing-пробой — URL верный. Кнопка ведёт на статический URL ассета — не зависит от API; метаданные
  (дата/размер сборки) подтягиваются best-effort с `api.github.com/releases/tags/latest-apk`
  (10 с AbortController, ошибка молча прячет строку метаданных).
- **Проверки**: гейт (format/lint 0-0/typecheck/test/build/audit/frozen) — см. ниже; шаг релиза
  исполнится в первом же прогоне «Android APK», затем проверить загрузку ассета по URL.

### Фиксы падений CI после push (04.12.2026)

- **Симптом**: на `82316c9` упали job'ы «Backup restore (PostgreSQL)» (4 языковых сценария)
  и Trivy-гейт в docker-publish (первый реальный прогон новых CI-механик).
- **Языковой браузерный тест и пункты сайдбара**: `artifacts/inventory-app/tests/language.browser.test.mjs`
  жёстко ждёт 6 ссылок мобильного drawer'а (`toHaveCount(6)`); страница «Единицы измерения» добавила
  седьмую (navItems) → падали все 4 сценария, идущих через `assertMobileNavigation`. Фикс: 7 + ключ
  `units` в цикл проверки пунктов. **Инвариант на будущее: любое изменение списка `navItems` в
  `Sidebar.tsx` требует синхронного `toHaveCount` в этом тесте.**
- **Trivy-гейт сработал как задуман**: API-образ — 19 HIGH `node-tar` **не из lockfile**, а из npm,
  встроенного в базовый `node:24-bookworm-slim` (trivy сканирует `/usr/local/lib/node_modules/npm`),
  плюс 6 HIGH Debian-12 (выпущены исправления point-release). Фикс в `deploy/docker/Dockerfile.api`
  (runtime-слой): `apt-get upgrade` + удаление `/usr/local/lib/node_modules` и симлинков
  `npm/npx/corepack` (рантайму нужен только `node` — npm в prod-образе не нужен никогда).
  `Dockerfile.web` (`caddy:2-alpine`): `apk update && apk upgrade`.
- **Второй прогон гейта**: web-образ — алпийские пакеты чистые, но 1 HIGH в самом `/usr/bin/caddy`
  (gobinary-скан: `golang.org/x/net v0.60.0`, CVE-2026-78661; фикс 0.62.0 есть только в master caddy,
  в релизе v2.11.9 — нет). Решение: в `Dockerfile.web` добавлена сборочная стадия `golang:<stable>-alpine`
  — клон caddy `ARG CADDY_VERSION=v2.11.9` + `go get golang.org/x/net@v0.62.0` + статическая сборка,
  бинарь подменяется в runtime. Когда релизный caddy понесёт x/net ≥0.62 — стадию удалить,
  `CADDY_VERSION` поднимать вместе с тегом базового образа. `.trivyignore` для этого не использовать.
  **Пин Go держать на последней стабильной (сейчас `1.27.4-alpine`):** Go сам источник CVE в gobinary-скане,
  поднимать точечно при выходе новых минорок/патчей (теги смотреть в Docker Hub `library/golang`).
  Требование caddy v2.11.9: go ≥ 1.26 (`GOTOOLCHAIN=local` в образе — свежий тег обязателен).
- **Knip (первый прогон)**: помечает зависимости из `pnpm-workspace.yaml` catalog как unused
  (`catalog:`-ссылки не понимает). В `knip.json` исключены проверки зависимостей
  (`exclude: [dependencies, devDependencies, peerDependencies, optionalDependencies]`),
  игнор — перегенерируемый `.generated` mockup-sandbox; job остаётся `continue-on-error`.
- **Проверки**: 14 сценариев `language.browser.test.mjs` локально на изолированном
  embedded-Postgres (loopback :5434, роль `transfer_test`, `NODE_ENV=test`,
  `TRANSFER_TEST_DATABASE_URL`) — pass 14 / fail 0; полный гейт (format/lint 0-0/typecheck/
  test 6 наборов fail 0/build/audit 0/frozen-lockfile) — GATE-OK. **Итог CI на `7778451`:
  все прогоны зелёные** — CI (с браузерными сценариями), Publish Docker images (Trivy-гейт пройден,
  образы опубликованы), CodeQL, Scorecard, Secret Scanning; Android APK зелёный на `9540b65`
  (paths-фильтр не триггерился на docker-коммиты). Деплой на VPS — за пользователем
  (`server-update.sh`), образы со свежими фиксами уже в registry.

### Мажорные обновления пакетов — по одному с прогоном (04.12.2026)

- **Принято и GATE-OK (полный прогон после каждого):** react-resizable-panels 2→4
  (обёртки `ui/resizable.tsx` в обоих приложениях адаптированы: `PanelGroup→Group`,
  `PanelResizeHandle→Separator`; нигде не используются — рантайм-риска нет),
  date-fns 3→4, pino 9→10 + pino-http 10→11, framer-motion 12→14, lucide-react 0.545→1.86
  (ни одного несовпадения имён иконок), @hookform/resolvers 3→7 (кода-потребителя нет),
  i18next 26→27 + react-i18next 17→18, **@zxing/library 0.21→0.23 + @zxing/browser 0.1→0.2**
  (подтверждено не только гейтом: браузерная регрессия `test:barcode` на embedded-Postgres —
  реальные EAN-13 кадры с камеры, 1 pass / 0 fail), **vite 7→8.4.1 + @vitejs/plugin-react 5→6**
  (тот же браузерный прогон зелёный — vite-харнес теста совместим), TypeScript 5.9→**6.0.3**.
- **Отложено с конкретными причинами (не «на всякий случай»):**
  - **TypeScript 7.0.2** — typescript-eslint 8.74 (актуальный) peer `>=4.8.4 <6.1.0`:
    линт-тулчейн не поддерживает Go-tsc, `pnpm lint` (CI-гейт) сломается. Вернуться, когда
    typescript-eslint объявит поддержку TS7.
  - **capacitor 8→9** — у `@capacitor-mlkit/barcode-scanning` нет линейки 9.x
    (native-плагин v8 API под Capacitor 9 не соберётся → APK потеряет сканер). Ждать mlkit 9.x;
    до тех пор пин 8.5.2 не снимать (см. также «Фаза 2»). `@capacitor/android` после этого —
    заодно с core/cli.
  - **react-day-picker 9→10 и recharts 2→3** — оба только через shadcn-обёртки
    (`ui/calendar.tsx`, `ui/chart.tsx`), **никем не импортируемые** (проверено grep'ом):
    v10 меняет схему `classNames`, v3 — типы Tooltip. Переписывать ~500 строк мёртвого
    UI-каркаса без потребителей — риск без выгоды; обновлять вместе с перегенерацией
    обёрток shadcn в момент реального использования.
- **Порядок откатов:** откатывал точечно `pnpm update -r 'pkg@<старая>'`, не трогая
  соседние обновления батча.
- **Побочные файлы батча (нормальны, коммитить):** `login.tsx` — ретрайт prettier 3.10
  (union в `as`), `android/capacitor.settings.gradle` — путь pnpm-хеша от `cap sync`
  (8.2.1→8.2.2; CI делает свой sync).
- **Итоговый гейт после всех мажоров:** format:check ✓, lint 0/0 ✓, typecheck ✓,
  test 6×fail 0 ✓, build ✓, audit 0 ✓, frozen-lockfile ✓ + браузерный barcode-сценарий ✓.

### Пакетные обновления зависимостей (04.12.2026)

- **`pnpm outdated` показал**: все ~86 зависимостей репо запинены **точными версиями** —
  «обновлений в рамках диапазонов» нет вообще, любое обновление = правка package.json
  (так оставил бы и Dependabot — он пишет точные bumps).
- **Обновлено пакетно в пределах текущего major** (55+ пакетов): весь Radix, react/react-dom
  19.1→19.3, @tanstack/react-query, tailwind + oxide-стек, eslint 10.11→10.16 +
  typescript-eslint/prettier/globals, express 5.3, pg + @types/pg 8.23, drizzle-orm/kit (patch),
  nodemailer, google-auth-library, wouter, react-hook-form, tsx, playwright 1.65, mlkit 8.2.2 и др.
  Удалён **deprecated-стаб `@types/bcryptjs`** (bcryptjs ^3 носит свои типы).
- **Яма, в которую это завело**: `@types/pg` 8.23.1 у приложения и 8.18.0 из собственного
  дерева `drizzle-orm` → TS2322 (несовместимые `Pool`) в `app.ts`. Фикс — **global override
  `"@types/pg": "8.23.1"`** в `pnpm-workspace.yaml` (один тип-пакет на всё дерево).
  Любые будущие расхождения `@types/*` между workspace и transitive-деревьями чинить так же,
  не понижая приложение.
- **Отложены на отдельные задачи (majors)**: vite 7→8 (+@vitejs/plugin-react 6), TypeScript
  5→7, capacitor 8→9 (пин задокументирован: tracked `android/`, minimumReleaseAge),
  i18next 26→27 + react-i18next 17→18, recharts 2→3, framer-motion 12→14, date-fns 3→4,
  pino 9→10 (+pino-http/thread-stream), lucide-react 1.x (переименования иконок),
  @hookform/resolvers 3→7, react-day-picker 10, react-resizable-panels 4, chokidar 6,
  @zxing/* (затрагивает сканер — только с прогоном `test:barcode`).
  Проверять поштучно, с полным прогоном после каждого.
- **Проверки после батча**: typecheck ✓, build ✓, test (6 наборов, fail 0) ✓, audit —
  `No known vulnerabilities found` ✓, lint 0/0 ✓, `install --frozen-lockfile` ✓,
  `git diff --check` ✓. Peer-предупреждение `esbuild-plugin-pino` (esbuild 0.28 вне диапазона)
  — существовало и до обновления, ни на что не влияет.

### Усиление CI + аудит зависимостей (04.12.2026, перенос практик из awg-easy)

- **SHA-пины экшенов**: все `uses:` во всех workflow запинены по коммит-SHA с комментарием
  тега (`owner/repo@<sha> # vN`) — защита от подмены тега; Dependabot продолжает обновлять
  закреплённые экшены, пока тег в комментарии. Новые `uses:` добавлять так же
  (`gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`).
- **Новый `scorecard.yml`**: OpenSSF Scorecard (ossf/scorecard-action v2.4.3) — push в main +
  понедельнично + branch_protection_rule; SARIF в Security tab, `publish_results: true`.
  Guard `repository_owner == 'fast-iq'` (инвариант 12) сохранён, runs-on ubuntu-24.04.
- **`docker-publish.yml`: job `scan` — гейт перед `publish`** (`publish: needs: scan`):
  собирает api/web образы локально (`load: true`, без push) с теми же gha-cache scope'ами,
  затем `trivy image --severity CRITICAL,HIGH --ignore-unfixed --exit-code 1
--ignorefile .trivyignore` (версия trivy пинится v0.76.2 прямым релизным tar.gz, без
  trivy-action) + генерация CycloneDX SBOM (артефакт `sboms`, 30 дней). В `.trivyignore`
  допустимы **только явные CVE ID** (regex-строки trivy молча игнорирует).
- **`ci.yml`: job `knip`** (unused code/deps) — `continue-on-error: true` (не блокирует CI,
  baseline в `knip.json` пока минимальный), `needs: lint`. Скрипт `pnpm run knip`.
  **На этой Linux-машине knip не запускается**: CPU без AVX2 → oxc-parser SIGILL
  (v13 CI-раннеры поддерживают AVX2 — проверять только в CI).
- **Аудит-зависимости (было 28: 1 critical/20 high/7 moderate → `No known vulnerabilities
found`)**: advisories новые (опубликованы после октябрьского аудита), в knip вины нет —
  всё шло из `@capacitor/cli` (tar/glob/uuid), `eslint`/`typescript-eslint`/`orval>typedoc`
  (minimatch), `cross-spawn`, `i18next`. Фиксы: `pnpm update i18next` (в majоре 26) +
  overrides в `pnpm-workspace.yaml`: `xcode>uuid=11.1.1` (тот же CJS-совместимый пин, что
  `exceljs>uuid`), `@capacitor/cli>tar=^8.0.2`, `rimraf>glob=^14.0.7`, `cross-spawn=^7.1.2`,
  `eslint>minimatch`/`@eslint/config-array>minimatch`/`@typescript-eslint/typescript-estree>minimatch`/
  `typedoc>minimatch` = `^11.0.10`. **Селекторы pnpm — максимум 2 сегмента** (`a>b`), трёхсегментные
  (`a>b>c`) падают `ERR_PNPM_INVALID_SELECTOR` — скоупить по ближнему родителю.
  Совместимость проверена локально: `cap sync android` OK, lint 0/0 OK, codegen orval —
  нулевой diff, полный прогон (format/lint/typecheck/test 6×fail 0/build/frozen-lockfile) — OK.

### Раздел «Единицы измерения» в UI (04.12.2026)

- **Проблема**: таблица `units` и API `GET/POST/DELETE /units` были, единицы выбирались
  в карточке товара, но в UI не было раздела для их добавления/исправления — пользователь
  не мог завести свою единицу (грамм, литр…) вне «шт».
- **API**: `PATCH /units/:id` (`artifacts/api-server/src/routes/units.ts`) — по образцу
  locations: `WHERE id AND userId = текущий` (инвариант 2), глобальные единицы
  (`userId IS NULL`) для правки/удаления недоступны всем (404). 400 без `name`/`symbol`.
  Openapi-спека не затрагивается: страница, как и `locations.tsx`, ходит сырым `fetch`
  (кодоген не нужен — `/units` в спеке нет).
- **UI**: `pages/units.tsx` — страница по образцу `locations.tsx` (список, inline-форма
  создания/редактирования, удаление с confirm), но полностью на i18n (`units.*`, ru/en;
  в отличие от легаси-русского locations). Стандартные единицы помечены бейджем
  «стандартная», кнопки правки/удаления для них disabled с подсказкой. Роут `/units`
  в `App.tsx`, пункт «Единицы измерения» (иконка `Ruler`) в `navItems` Sidebar — виден
  в desktop-панели и мобильном drawer (в нижнюю панель из 5 кнопок не добавлен, как и
  «Места хранения»). В `item-new.tsx` и `item-detail.tsx` под селектом единицы — ссылка
  «Настроить единицы» → `/units`.
- **Удаление** занятой единицы безопасно: `items.unit_id` → FK `onDelete: "set null"`,
  товар теряет привязку, но не удаляется (как с местами хранения).
- **Проверки (Linux, pnpm 10.34.6 из `packageManager`)**: format:check ✓, lint 0/0 ✓,
  typecheck ✓, test (google-auth 7 + transfer 23 + 2 + 6 + sources 22 + 3, fail 0) ✓,
  build всех пакетов ✓, `git diff --check` ✓. Браузерный E2E-сценарий для единиц не
  добавлялся (стенд `test:browser` требует `TRANSFER_TEST_DATABASE_URL`).

### Фаза 2: APK через Capacitor (07.10.2026)

- **Решение пользователя**: debug-подпись, сборка APK в GitHub Actions (Java локально нет),
  всё в `main`. `@capacitor/core|cli|android@8.5.2` — **точная** версия в devDependencies
  inventory-app (8.5.3 вышла <24 ч назад → отсекается `minimumReleaseAge: 1440`; при
  обновлении брать версию старше суток).
- **`capacitor.config.ts` — режим `server.url`** (WebView открывает реальный сайт, дефолт
  `https://157-228-151-236.sslip.io`, переопределяется env `APP_URL`): это **единственно
  возможный** режим при `sameSite: "lax"` (инвариант 11) — bundled-режим (`capacitor://`
  origin) делал бы запросы cross-site, и session-cookie не ушла бы на API. В bundle копируются
  ассеты (нужны только для `webDir`), `androidScheme: "https"`, `backgroundColor: "#1a222e"`.
- **Android-проект** `artifacts/inventory-app/android/` — коммитится целиком; его собственный
  `.gitignore` уже исключает `app/src/main/assets/public`, `capacitor.config.json`,
  `capacitor.plugins.json` (генерируются `cap sync`); в `.prettierignore` добавлен весь
  каталог `android` (Java/Gradle/XML). `cap sync` прогнан локально (без Java — только copy).
- **Подпись — стабильный debug keystore**: `android/app/stockkeeper-debug.p12`
  (самоподписаный openssl, пароль `android`, alias `stockkeeper`) + `signingConfigs.debug`
  в `android/app/build.gradle`. Без этого gradle генерит свежий `~/.android/debug.keystore`
  на каждом CI-ране → разные подписи → Android откажется ставить APK поверх старого.
  Debug-ключ не является секретом; release-подпись — отдельная задача с секретом пользователя.
- **CI**: `.github/workflows/android.yml` — push в `main` (paths: `artifacts/inventory-app/**`,
  `pnpm-lock.yaml`, workflow) + `workflow_dispatch`; guard `github.repository_owner == 'fast-iq'`;
  пины как в `ci.yml` (checkout@v6, pnpm/action-setup@v4.4.0, setup-node@v6, ubuntu-24.04);
  Java temurin 21 + gradle-cache; `chmod +x gradlew` **обязателен** (в git файл ложится
  `100644` — Windows core.filemode=false); `./gradlew assembleDebug --no-daemon`;
  артефакт `stockkeeper-debug-apk` (90 дней) → Actions → workflow «Android APK» → Artifacts.
  Gradle-сборка локально невозможна (нет Java) — проверяется только в CI.
- **Иконки — исправлен существующий баг PWA**: PNG генерировались из `favicon.svg` (180×180)
  **без масштабирования на канвас** — оранжевый квадрат сидел в левом верхнем углу 512-px
  файла. Перегенерированы `public/icons/*` (192/512 — rx=20%, `icon-maskable`/`apple-touch` —
  full-bleed без прозрачности), Android `mipmap-*` (ic_launcher/ic_launcher_round/ic_launcher_foreground
  под все плотности) и `drawable*/splash.png` (фон `#1a222e` + центрированный квадрат);
  `values/ic_launcher_background.xml` `#FFFFFF` → `#1a222e`. Генератор — одноразовый
  PowerShell-скрипт на System.Drawing (в репо не хранится).
- **Ограничения APK (проверить на устройстве)**: сканирование штрихкодов работает через
  **нативный сканер** (см. подраздел ниже) — WebView-getUserMedia в APK не используется; на
  устройствах без Google Play Services сканер недоступен (ручной ввод работает, PWA в Chrome —
  работает). Google-вход в WebView
  может блокироваться политиками GIS embedded-webview — проверить; парольный вход гарантирован.
  APK требует интернет; offline — как у PWA. Смена домена = правка дефолта `APP_URL` в
  `capacitor.config.ts` (или env в CI); `versionCode 1`/`versionName "1.0"` бампить при релизе.

### Нативный сканер штрихкодов в APK (08.10.2026)

- **Решение пользователя**: нативное распознавание на устройстве предпочтительнее любой
  доставки кадров на сервер; для APK это обходит ограничение WebView `getUserMedia`.
- `@capacitor-mlkit/barcode-scanning@8.2.1` — **точная** версия в devDependencies inventory-app
  (peer `@capacitor/core >=8`; вышла 10.09 → проходит `minimumReleaseAge`). Audit-high остаётся 0
  (прежний moderate `uuid` — цепочка `@capacitor/cli > xcode`, не из этого пакета).
- `src/lib/barcode-native.ts` — `scanNatively(onInstalling?, isDismissed?)`:
  `isSupported()` (нет камеры → ключ `barcodeScanner.noCamera`) → `ensureModule()`:
  `isGoogleBarcodeScannerModuleAvailable()` → при необходимости `installGoogleBarcodeScannerModule()`
  (resolve = установлено либо «already installed» → ок; таймаут 120 с → `nativeUnavailable`;
  проценты — событие `googleBarcodeScannerModuleInstallProgress`) → `BarcodeScanner.scan()` —
  **готовый нативный Activity-UI без camera-пермиссии** (камеру держит модуль Google).
  Отмена пользователем = reject `"scan canceled."` → `ScanCanceledError` (тихо, без ошибки);
  прочие reject → `NativeScanError` с существующим ключом `barcodeScanner.*` (маппинг по
  подстрокам Java-констант плагина). Значение: первый непустой `rawValue ?? displayValue`.
- `BarcodeScanButton.tsx`: ветвление по `Capacitor.getPlatform() === "android"`. Нативный модуль
  грузится **ленивым `await import("@/lib/barcode-native")`** — чанк не попадает в критический
  путь PWA (при отказе загрузки — `barcodeScanner.failed` с retry). В Android Dialog открывается
  только для установки модуля (прогресс %) и для ошибки (retry/manual); при успехе/отмене —
  закрыт. Браузерная ZXing-ветка (`CameraSession`) не изменена. Кнопка disabled + спиннер, пока
  идёт нативный `scan()` (Activity перекрывает WebView). Закрытие диалога во время установки не
  отменяет её (фон), но `isDismissed` не даёт открыть `scan()` после — модуль пригодится со
  следующего клика.
- i18n: +2 ключа `barcodeScanner.installing` / `barcodeScanner.nativeUnavailable` (ru/en).
- `cap sync` обновил tracked `android/capacitor.settings.gradle` и `android/app/capacitor.build.gradle`
  (include `:capacitor-mlkit-barcode-scanning`; путь с pnpm-хешем воспроизводим из lockfile, CI
  делает свой `cap sync` после `pnpm install`). Без `cap sync` после добавления плагина gradle
  его не увидит.
- **Устройство без Google Play Services** → модуль не установится → ошибка `nativeUnavailable`
  - ручной ввод. Локальной gradle-проверки нет (Java нет) — нативная ветка проверяется на
    устройстве; APK пересобирается CI (`android.yml`, paths `artifacts/inventory-app/**` покрывают
    и новый dep, и lockfile).
- Проверки: format:check, lint (0/0), typecheck, test, build, audit-high (0), `git diff --check`,
  `cap sync` — успешно.

### PWA — установка сайта на телефон (07.10.2026)

- `artifacts/inventory-app/public/manifest.webmanifest`: standalone, **относительные**
  `start_url`/`scope`/`icons` (резолвятся от URL манифеста → работают и при корне, и при
  `BASE_PATH`); `background_color`/`theme_color` = `#1a222e` (дефолтная тема `:root`).
- Иконки `public/icons/` (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`,
  `apple-touch-icon.png`) — сгенерированы одноразово из `favicon.svg` через headless Edge
  (скрипт во `%TEMP%`, в репо только PNG). Обновление иконок = перегенерация тем же способом.
- `public/sw.js` (см. инвариант 24): на `install` precache оболочки (корень scope),
  network-first навигация + не-`/assets/*`, cache-first `/assets/*` (fallback
  `Response.error()` при обрыве сети), `/api/*` не кэшируется; `skipWaiting` +
  `clients.claim`, чистка старых кэшей. Файл статичный в `public/` (не бандлится Vite)
  — правки напрямую.
- `index.html`: `<link rel="manifest">`, `apple-touch-icon`, `theme-color`,
  `mobile-web-app-capable`. `src/main.tsx`: регистрация `${BASE_URL}sw.js` только в PROD.
- `deploy/docker/Caddyfile`: `Cache-Control: immutable` для `/assets/*`, `no-cache` для всего
  остального, кроме `/api/*` (у API свой `no-store` — не затирать, инвариант 16).
  Синтаксис проверен на VPS отдельным `caddy:2-alpine` (`caddy validate`) до перезапуска
  контейнеров.
- `eslint.config.mjs`: для `**/public/sw.js` добавлены `globals.serviceworker` (иначе
  `no-undef` на `self`/`caches`/`clients`).
- Закоммичено в `2413f74`, CI docker-publish success, задеплоено `server-update.sh`.
  Headless-проверка прода PASS: manifest/иконки/apple-touch 200 (`application/manifest+json`),
  `sw.js` и index — `no-cache`, `/assets/*` — `immutable`, `/api/healthz` — `no-store`
  (инвариант 16 не затёрт), SW контролирует страницу, кэш `stockkeeper-v1` без единой
  записи `/api`, **оффлайн-перезагрузка отдаёт живое приложение**. Установка на телефон —
  через Chrome «Установить приложение» (проверяется пользователем).

### Фото товара: превью в списке и image-прокси (07.10.2026)

- **Проблема**: `photoUrl` заполнялся из поиска источников только если у источника был
  `imageUrl`; HTML-фолэк экстракции ставил `imageUrl: null`, а krepika вдобавок
  **хотлинк-защищает** картинки (`/img_catalog/*.jpg` → 403 на чужой/пустой Referer,
  301 на www + 200 со своим) — превью в списке не появлялось, `onError` молча прятал битую
  картинку.
- **Экстракция**: `htmlRowResults` теперь ищет фото в строке таблицы — сначала `rel`
  якоря (krepika `a.itemFoto rel="/img_catalog/1717.jpg"`), затем `<img>` в ячейке с
  классом `photo|foto|image|thumb`; принимаются только абсолютные http(s) URL с
  расширением `jpe?g|png|webp|avif` (gif-заглушки и `javascript:` отвергаются),
  резолв от `baseUrl` (relative без baseUrl → null).
- **Прокси**: `GET /data-sources/photo?url=…` (`routes/data-sources.ts`, requireAuth,
  rate-limit 300/мин) → `fetchImage` (`services/source-search.ts`) — тот же SSRF-гард
  (инвариант 23), ≤3 редиректов с re-validation, `Referer` = origin картинки
  (проходит хотлинк-защиту), `User-Agent` StockKeeper, лимит 2 МиБ, только
  `content-type: image/*` (иначе 415), ошибки: blocked/invalid → 400, upstream → 502.
  Ответ идёт под глобальным `no-store` (инвариант 16) и мимо SW (инвариант 24) —
  кэширование через API не включать.
- **UI**: `components/ItemThumb.tsx` — общий `photoSrc()` (проксирует любой http(s)
  `photoUrl`; фиксирует и mixed content, и 403) и `ItemThumb` (превью + фоллбэк-плейсхолдер
  `Package` при отсутствии/ошибке загрузки, `failedSrc` сбрасывается при смене URL).
  Используется в `inventory.tsx` (столбец — h-9, мобильная карточка — h-12) и в шапке
  `item-detail.tsx`. В формах (`item-new`, `item-detail`) превью вводимого URL ходит через
  `usePhotoPreview` (debounce 400 мс — один запрос на остановку ввода, а не на каждую
  букву).
- **openapi**: путь `/data-sources/photo` + `getSourcePhoto`; `pnpm --filter
@workspace/api-spec codegen` прогонен (client+zod); в `postprocess-generated.mjs`
  добавлен перепис zod v4 `zod.url()` → `zod.string().url()` (иначе typecheck и
  google-auth тесты падают на `format: uri`).
- **Тесты**: `tests/source-search.test.mjs` — +4 (извлечение фото из HTML-строк,
  Referer/байты fetchImage, блокировки/`bad-format`, редиректы/размер/статус), всего 22.
- **ВНИМАНИЕ (урок сессии)**: не запускать `pnpm run format | Select-Object -First N` —
  раннее закрытие пайплайна убивает prettier посреди `writeFile`, файл обнуляется
  (так потерялся AGENTS.md и попал в коммит `aa7f0b2`; восстановлен из `5a0fe9d`).
  Длинный вывод — без `First`, либо писать во временный файл.

### Источники сбора данных (06.10.2026)

- **Задача**: в карточке товара секция «артикул/ШК + количество + провайдер (шаблон URL)» →
  серверный прокси подтягивает данные (название/цена/ссылка) в приложение.
- **Схема**: `lib/db/src/schema/data-sources.ts` — таблица `data_sources` (id serial, userId →
  users cascade NOT NULL, name, urlTemplate, createdAt, unique `(userId, name)`), экспорт из
  `schema/index.ts`. Миграция **`lib/db/migrations/0001_data_sources.sql`** (тег/`when` в
  journal `meta/_journal.json` менять нельзя — инвариант 22): обычная `CREATE TABLE`
  (без `public.`-квалификатора) + inline FK + unique index; `drizzle-kit generate` подтверждает
  «No schema changes». Свежий сценарий миграций: 12 таблиц / 16 FK / 4 индекса / journal = 2.
- **API** (`artifacts/api-server/src/routes/data-sources.ts`, подключён в `routes/index.ts`):
  `GET /data-sources` (встроенные WB/Ozon/Авито/Мегамаркет/Яндекс.Маркет сидируются только при
  пустом списке — удалённые вручную не воскресают, пока есть хоть один источник),
  `POST /data-sources` (zod `CreateDataSourceBody` → `validateTemplateSyntax` → 409 на дубль
  имени по `23505`), `DELETE /data-sources/:id` (owner-only, 204/404),
  `POST /data-sources/search` (`SearchDataSourcesBody`, rate-limit 30/мин по userId,
  источник чужой → 404).
- **Сервис** `services/source-search.ts`: `buildSearchUrl` (`{sku}`/`{barcode}` →
  encodeURIComponent), SSRF-гард (инвариант 23), `fetchValidated` (redirect: manual, ≤3 с
  повторной валидацией, AbortSignal.timeout 8с, стриминговый лимит 2 МиБ), экстрактор
  JSON (`hits`/`products`/`items`/`results`/`data` + `offers`, WB `salePrice.u`) →
  JSON-LD (`Product`/`ItemList`) → og-meta, до 10 результатов, `parsePrice` без unsafe-regex.
  Ошибки источника (timeout/network/too-large/bad-format/redirect-loop) → ответ
  `200 {results: [], sourceError: <code>}` — UI переводит код; блок SSRF/плохой шаблон → 400.
- **openapi + codegen**: пути `/data-sources`, `/data-sources/search`, `/data-sources/{id}`;
  схемы `DataSource`, `CreateDataSourceBody`, `SearchDataSourcesBody`, `SourceSearchResult{,Item}`;
  `pnpm --filter @workspace/api-spec codegen` обновил `lib/api-client-react` (хуки
  `useListDataSources`/`useCreateDataSource`/`useDeleteDataSource`/`useSearchDataSources`)
  и `lib/api-zod`.
- **HTML-фоллбэк экстракции (06.10.2026)**: если в ответе нет JSON/JSON-LD/og,
  `extractResults` разбирает таблицы-листинги: строка `<tr>` с якорем в `<td>`
  (текст 4–300 символов, не asset/`javascript:`/`mailto:`) + **первая
  standalone-числовая ячейка после якоря** = цена; ссылки резолвятся от
  `baseUrl` (передаётся `startUrl` из `searchDataSource`). Число проверяется
  char-scan'ом `isStandaloneNumber` (не regex — гейт `detect-unsafe-regex`).
  Порядок: JSON → JSON-LD → HTML-строки → og-meta. Юнит-функция покрыта
  тестами, на реальной выдаче krepika.ru даёт 10 товаров с ценами.
- **Встроенный источник «Крепика (krepika.ru)»** (`https://krepika.ru/search/?query={sku}` —
  параметр поиска именно `query`, не `q`; `?q=` молча игнорируется). Сидируется
  только при ПУСТОМ списке; у существующих аккаунтов добавить вручную (UI
  «Управление источниками» или разовый INSERT в `data_sources`).
- **UI**: `components/SourceSearch.tsx` в правой колонке `item-detail.tsx` — префилл запроса из
  `sku || barcode`, количество (для «итого за N шт»), список источников, «Найти», результаты с
  «Взять цену» (PATCH `price` + инвалидация кэшей) и ссылкой на страницу, управление своими
  источниками (добавить/удалить с подтверждением); ru/en ключи `sources.*` в `locales/*.json`.
- **Страница создания** (`pages/item-new.tsx`, 06.10.2026): секция `<SourceSearch mode="new">`
  первой карточкой **вне `<form>`** (внутри формы вложенная `<form>` управления источниками —
  invalid HTML). Колбэк `onApply(r, {query, quantity})` заполняет поля новой карточки: `name`
  (title), `price` (price, если не null), `photoUrl` (imageUrl, если есть), `sku` (текст запроса
  поиска), `notes` (url результата — только если заметки пусты или последняя запись была
  автозаполнена; ручное редактирование снимает флаг `notesAuto`), `quantity` (количество из
  секции источников, если >0) — кнопка результата «Заполнить карточку» (без условия
  `price != null`, в отличие от detail-режима). Поля формы `name`/`price`/`description`/`sku`/
  `quantity`/`notes` переведены в controlled state (иначе программная запись не видна submit'у
  через `FormData`); `itemId` в компоненте опционален, PATCH-ветка — только detail-режим.
- **Количество — только целое** (`items.quantity` integer в БД): `POST`/`PATCH /items` проверяют
  `quantityError()` (integer, 0…2147483647) → 400 вместо 500 от PG (поймано на проде: дробное
  23.97 валилось в integer-колонку); на форме `step="1"` + клиентская проверка с тостом
  `itemNew.quantityNotInteger`. Та же правило уже есть в transfer-validation (импорт) — не дублировать
  по-другому.
- **Тесты**: `tests/source-search.test.mjs` (18 шт., injectable fetch/DNS, без сети: шаблоны,
  SSRF-блоки, редиректы, лимиты, экстракция JSON/JSON-LD/HTML-таблицы/og, orchestration) + скрипт
  `test:sources`, включённый в корневой `pnpm test`. Обновлён `migrations.integration.test.mjs`
  (12/16/4/journal=2) — локальный прогон требует PostgreSQL с ролью `transfer_test`
  (Docker/WSL сейчас недоступны, см. §6 — прогнать в CI или после восстановления Docker).
- **Проверки**: format:check, lint (0/0), typecheck, test (весь корневой прогон, включая
  18 sources-тестов), build,
  `git diff --check`, `drizzle-kit generate` — успешно. Audit: устранены 4 новых advisory
  (см. §3.1), остаётся известный `braces` (high, без патча).

### Штрихкод и камера

- `items.barcode` уже был в схеме/API и JSON/XLSX: нового столбца или миграции
  не требуется. Штрихкод остаётся строкой, в том числе с ведущими нулями.
  `GET /items?search=…` теперь ищет также по штрихкоду с ограничением по владельцу.
- Поле штрихкода перенесено в основные сведения при создании. Общие
  `BarcodeInput`/`BarcodeScanButton` используются при создании, редактировании
  и поиске. Сканирование сразу запускает поиск и сбрасывает фильтры
  категории/места, чтобы не скрыть найденный товар.
- ZXing декодирует видео локально; модуль выделен в лениво загружаемый
  barcode-chunk. Запрашивается только видео с предпочтением задней камеры,
  без микрофона. Камера запускается после нажатия, останавливается при
  распознавании, закрытии, размонтировании и уходе вкладки в фон.
  Поздний результат запроса разрешения после закрытия тоже останавливается.
- Отказы доступа, отсутствие/занятость камеры, неподдерживаемый браузер
  и отсутствие HTTPS объясняются на ru/en; ручной ввод остаётся доступен.
  `Permissions-Policy`: камера только same-origin, микрофон/геолокация запрещены.
- `test:barcode` запускает отдельный мобильный browser-сценарий через
  существующий защищённый runner. Проверены настоящие EAN-13 кадры через
  canvas MediaStream и реальный декодер, создание/сохранение/reload,
  ручной поиск с ведущими нулями, поиск камерой, отказ доступа,
  закрытие до завершения запроса камеры и отсутствие горизонтального переполнения.
  Запускать только с локальной `stockkeeper_transfer_test`, ролью `transfer_test`
  и `NODE_ENV=test`; в Replit использовать
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/repl/tools/bin/chromium`.
- Пройдены 39 быстрых тестов и 11 интеграционных, включая поиск штрихкода,
  изоляцию аккаунтов и сохранение штрихкода в JSON/XLSX.
  `format:check`, `lint`, `typecheck`, `build` прошли. Аудит по-прежнему
  сообщает существующий GHSA-vfj7-8cjw-p6xm в `braces` через mockup-sandbox;
  новых проблем в добавленных зависимостях не обнаружено.

### Некорректный профиль при сверке языка

- `tests/language.browser.test.mjs`: восемь сценариев en-US/ru-RU теряют
  ответ реально выполненного PATCH, затем подают GET с HTTP 500,
  повреждённым JSON, недопустимым языком или другим id пользователя.
- Автоматическая и ручная неудачная сверка должны сохранять предупреждение,
  прежние переводы/localStorage и профиль в UI без даже краткого подтверждения.
  Корректный ручной GET снимает предупреждение и подтверждает сохранённый язык
  без повторного PATCH; reload сохраняет результат. Используются только
  существующий browser-harness, loopback-БД и синтетические аккаунты.
- Проверки: все восемь новых сценариев прошли единым отдельным прогоном.
  Все 26 языковых и шесть сценариев обмена данными прошли при раздельных
  запусках: общий прогон превышает лимит 300 секунд в Replit.
  `format:check`, `lint`, `typecheck`, `test`, `build` прошли.
  `audit --audit-level=high` выявил существующий GHSA-vfj7-8cjw-p6xm
  в `braces` через `mockup-sandbox > fast-glob > micromatch`; зависимости
  в рамках этой тестовой задачи не изменялись.

### Цены по магазинам

- `shops`, `item_prices`, `price_settings`: отдельные таблицы аккаунта.
  В `item_prices` сумма за единицу, магазин, календарная дата цены и время
  добавления. Доступ и ссылки проверяются по владельцу; удаление товара
  каскадно удаляет его историю цен.
- Выбранная цена вычисляется на сервере для списка, карточки и ответов
  создания/редактирования. Сначала берётся последняя запись каждого магазина
  по дате цены, затем по времени добавления и ID; после этого — минимальная
  сумма либо последняя дата согласно настройке аккаунта. Ноль — допустимая цена.
- `items.price` не удаляется: старые значения остаются как `legacyPrice`
  без выдуманных магазина и даты и служат запасным значением, когда нет
  магазинных цен. Обычная форма редактирования не должна записывать обратно
  вычисленную цену. Копирование товара переносит историю цен транзакционно.
- В карточке доступны добавление, редактирование и удаление цен с подтверждением.
  Настройка цены сохраняется независимо от настройки языка.
- JSON версии 2 включает магазины и историю цен; версия 1 принимается.
  В XLSX — отдельные листы «Магазины» и «Цены» со ссылочными ID.
  При импорте владельцы назначаются сервером, ID переназначаются, существующие
  данные не обновляются. В режиме skip цены сопоставляются по товару,
  магазину, сумме и календарной дате.
  Для товаров и цен совпадения потребляются по одному: разные ID одной
  копии не сливаются, даже если их реквизиты совпадают; повторный импорт
  сохраняет количество и независимость историй. Порядок сопоставления
  стабилен по ID существующих записей.
- Календарные даты цены передаются строками YYYY-MM-DD: `format: date`
  при текущем Orval useDates/coerce превращает их в Date, поэтому контракт
  использует строковый pattern с серверной проверкой реального календарного дня.
- `lib/db/sql/shop-prices.sql` оставлен только как историческая ссылка; источник
  истины — отслеживаемая миграция `lib/db/migrations/0000_shop_price_history.sql`.
  Она идемпотентно добавляет `items.price`, `shops`, `item_prices` и
  `price_settings`, сохраняя существующие строки. Drizzle snapshot хранит полную
  текущую схему для следующих `generate`.
- Production API применяет миграции до `listen` только через `EXTERNAL_DB_URL`;
  если он не задан, запуск завершается без fallback на Replit `DATABASE_URL`.
  Секрет задаётся в Publishing. Post-merge runner Development использует только
  `DATABASE_URL`. Не выполнять ручные изменения внешней Production-БД.
- Проверки: повторный `generate` сообщил отсутствие schema drift; интеграционный
  тест дважды применил миграцию в случайной схеме временной БД, сохранил старую
  строку и проверил таблицы и журнал. Прошли `format:check`, `lint`, `typecheck`,
  `test`, `test:data-transfer:integration` и API build. Внешняя Production-БД
  не проверялась и не изменялась; новая версия сможет применить миграции при
  следующей публикации.
- Проверки: lint без предупреждений, 39 тестов, typecheck и сборка всех
  workspace-пакетов — успешно.
  Браузерная проверка: CRUD цен, режим и его сохранение, legacy-цена,
  копирование, JSON/XLSX, чужой аккаунт и телефонный экран.
  Найденное смешивание историй одинаковых товаров при импорте исправлено;
  последующая проверка реального API в новых аккаунтах подтвердила сохранение
  двух самостоятельных товаров, пяти цен (включая повторяющиеся суммы/даты)
  и отсутствие новых записей при повторном импорте для JSON и XLSX.

### Зависшее соединение при сохранении языка

- `artifacts/inventory-app/src/pages/settings.tsx`: отдельный AbortController
  и предел ожидания 10 секунд для PATCH и автоматической/ручной GET-сверки,
  включая чтение тела ответа. После таймаута обеих операций снимается блокировка,
  показывается прежнее предупреждение о неподтверждённом результате.
  Отказ HTTP остаётся отказом; PATCH никогда не повторяется автоматически.
- `tests/language.browser.test.mjs`: четыре сценария en-US/ru-RU удерживают
  PATCH и GET без ответа/обрыва, включая повторную ручную сверку. Проверены
  как реально записанный PATCH с задержанным ответом, так и не отправленный
  на сервер запрос. Часы браузера ускоряют только штатные таймеры приложения.
  После восстановления GET принимает фактический язык сервера, без нового PATCH.
- Проверено на отдельном временном loopback PostgreSQL с синтетическими
  аккаунтами: языковой набор 18/18, без пропусков, неизменность остальных
  данных и другого аккаунта. Рабочие базы, Google и внешняя сеть не используются.
  После завершения тестовых схем — 0. format:check, lint (0 warnings),
  обычные тесты 29/29 и build с typecheck прошли. Audit сообщает прежнюю
  high-уязвимость braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm);
  зависимости в этой задаче не менялись.

### Смена аккаунтов на общем телефоне

- `artifacts/inventory-app/tests/language.browser.test.mjs`: en-US/ru-RU,
  два синтетических аккаунта в одном mobile/touch-контексте 390×844.
  Четыре смены A → B → A → B → A выполняют выход через выдвижной Sidebar
  и парольный API-вход без очистки cookie/localStorage и создания нового контекста.
- Разные серверные ru/en/auto заменяют старый localStorage; auto после
  противоположного явного языка возвращает язык браузера. Проверяются профиль
  API/БД, email нового пользователя, выбранная кнопка, все ссылки нижней панели
  и выдвижного Sidebar. SPA-возврат в настройки удерживает фоновые GET профиля:
  интерфейс обязан использовать новый профиль из React Query без reload.
- Стенд прежний: loopback-БД со случайной схемой, блокировка внешней сети,
  очистка браузера/Vite/API/схемы. Данные обоих аккаунтов не меняются.
  Runtime-код, Google, импорт/экспорт и сценарии ошибок сохранения не изменены.
- Проверено в Replit/Linux: весь языковой набор 14/14 без пропусков,
  тестовых схем после завершения — 0. format:check, lint (0 warnings),
  обычные тесты 29/29 и build с typecheck прошли. Audit по-прежнему сообщает
  high-уязвимость braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm);
  зависимости не менялись.

### Сохранение выбранного языка

- При потере ответа PATCH настройки сверяют GET `/api/auth/me` без кэша
  и принимают язык только из профиля того же пользователя с допустимым
  значением `ru`/`en`/`auto`. Проверенный профиль обновляет кэш и localStorage;
  вместо обычного «сохранено» показывается отдельное сообщение о сверке.
  Если GET недоступен, прежний язык интерфейса сохраняется, отображается
  предупреждение и кнопка «Проверить сохранённый язык» — только GET, без
  повторной записи. HTTP-отказ PATCH остаётся обычной ошибкой сохранения.
- `tests/language.browser.test.mjs`: четыре новых сценария en-US/ru-RU
  выполняют реальный PATCH через `route.fetch()`, дочитывают успешный ответ
  и обрывают его доставку браузеру. Проверяются удержанный/недоступный GET,
  отсутствие преждевременных уведомлений, единственный PATCH, восстановление
  через GET, согласованность БД/API/localStorage/интерфейса/кэша при навигации,
  reload и чистом парольном входе с противоположным locale, включая `auto`.
  Только существующий loopback browser-harness и синтетические аккаунты;
  данные другого аккаунта и предметы не меняются. Проверки в Replit/Linux:
  языковой набор 12/12 без пропусков, lint 0 warnings, format:check,
  обычные тесты 29/29 и build с typecheck успешны. Audit сообщает прежнюю
  high-уязвимость braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm).
- `tests/language.browser.test.mjs`: отдельные мобильные сценарии en-US/ru-RU
  используют viewport 390×844, `isMobile` и `hasTouch`, выбирают ru/en/auto
  через штатные настройки касаниями. Для каждого выбора проверяются PATCH,
  БД/API/localStorage, выбранная кнопка после reload и чистого парольного
  API-входа с противоположным locale. Auto снимает прежний явный выбор.
  Проверяются все пять переводов нижней панели, заголовок/ссылки/выход
  выдвижного Sidebar, переход из меню в товары и возврат нижней панелью.
  Desktop-sidebar скрыт; используется прежний browser-harness с изолированной
  loopback-БД, блокировкой внешней сети и очисткой. Google, импорт/экспорт
  и настройки приложения не менялись. Языковой набор в Replit/Linux: 8/8,
  включая два новых мобильных сценария, без пропусков; тестовых схем после
  прогона не осталось. Общие проверки: format:check, lint (0 warnings),
  обычные тесты 29/29 и build с typecheck — успешно. Audit сообщает прежнюю
  high-уязвимость braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm);
  зависимости в этой задаче не менялись.
- `tests/language.browser.test.mjs`: ошибки PATCH HTTP 500 и обрыв связи
  проверяются в en-US/ru-RU. Запрос удерживается до проверки блокировки
  кнопок; после ошибки проверяются сообщение, отсутствие даже кратковременного
  success-toast, прежний язык в БД/API/localStorage и кэше профиля при переходах.
  Кнопки снова доступны, автоматического повтора нет; явный повтор успешно
  сохраняет новый язык, который остаётся после reload. Ошибки подменяются
  только у PATCH; loopback-стенд и запрет внешней сети сохранены.
- Проверки ошибок и явного повтора в Replit/Linux: браузерный набор 12/12
  (включая 4 новых сценария), обычные тесты 29/29, lint без предупреждений,
  format:check и build с typecheck — успешно. Audit по-прежнему сообщает
  high-уязвимость braces (GHSA-vfj7-8cjw-p6xm) в mockup-sandbox.
- В штатных настройках добавлен `auto` («Автоматически»), доступное состояние
  выбора `aria-pressed` и блокировка кнопок на время сохранения. При успешном
  PATCH обновляются профиль в React Query и язык; при ошибке показывается
  сообщение без ложного успеха и локального изменения.
- `src/i18n/index.ts` хранит предпочтение отдельно от определённого языка.
  Автоматический режим не кэширует найденный `ru`/`en` вместо `auto`.
  Sidebar применяет все три значения из серверного профиля; настройки
  синхронизируют выбранную кнопку после получения профиля.
- `tests/language.browser.test.mjs`: два сценария en-US/ru-RU выбирают все
  три режима через настройки; проверяют PATCH, БД, auth/me, localStorage,
  выбранную кнопку, переведённые заголовки и Sidebar, переходы по спискам,
  reload и вход парольным API в чистом контексте с противоположным locale.
  Auto проверяется после явного противоположного языка, а также после logout
  и повторного входа; данные своего и другого аккаунтов не меняются.
- Общий запуск/очистка браузера, Vite и API вынесены в
  `tests/helpers/browser-harness.mjs`; `corepack pnpm test:browser` и существующий
  CI job запускают также языковые сценарии. Guard loopback-БД, случайная схема,
  синтетические аккаунты, блокировка внешней сети и пустой Vite envDir сохранены.
  Google sign-in, рабочая БД, startup/build и настройки публикации не менялись.
- Проверено в Replit/Linux: браузерные сценарии 8/8 на отдельном PostgreSQL 16,
  обычные тесты 29/29, lint (0 warnings), build с typecheck — успешно.
  Audit сообщает прежнюю high-уязвимость braces в mockup-sandbox
  (GHSA-vfj7-8cjw-p6xm); зависимости не менялись.

### Перенос копий в русском интерфейсе

- `artifacts/inventory-app/tests/data-exchange.browser.test.mjs`: отдельные
  JSON/XLSX-сценарии с `ru-RU`, штатным определением языка и синтетическими
  аккаунтами с языком auto; английские desktop/mobile-сценарии сохранены.
- Русские подписи читаются из `artifacts/inventory-app/src/i18n/locales/ru.json`:
  предпросмотр и его счётчики, доступные названия подтверждения/режимов/кнопки,
  результат с созданными/пропущенными записями и ссылки товаров/покупок.
- Проверяются отсутствие записи до подтверждения, отключение импорта при снятии
  галочки, повторный skip/add и обновление ранее открытых списков без reload.
  Loopback-БД, внешняя сетевая блокировка и очистка сохранены; новые сценарии
  не дублируют повреждённые/большие файлы, конкурентное редактирование или Google.
- Проверено в Replit/Linux: браузерные сценарии 6/6 на отдельном PostgreSQL 16;
  после завершения тестовых схем не осталось. format:check, lint (0 warnings),
  обычные тесты 29/29 и build с typecheck прошли. Audit сохраняет известную
  high-уязвимость braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm);
  зависимости и runtime-код приложения не менялись.

### Повторный импорт на телефоне

- `artifacts/inventory-app/tests/data-exchange.browser.test.mjs`: отдельные
  JSON/XLSX-сценарии с viewport 390×844 и touch/mobile; desktop 1280×900 сохранён.
- Подтверждение и переключение skip/add проверяются через UI, все счётчики —
  в ответе API и на экране. После skip ровно 2 карточки товаров и 1 покупка,
  после add — 4 и 2; скрытая desktop-таблица не участвует в подсчёте.
- Переходы идут через нижнюю мобильную панель и выдвижное меню без reload.
  Сохранены loopback guard, случайная схема, синтетические аккаунты и очистка.
  Повреждённые/большие файлы, конкурентное редактирование и Google sign-in
  в мобильный сценарий не добавлены. Запуск описан в README API-тестов.
- Проверено в Replit/Linux: браузерные сценарии 4/4 на отдельном PostgreSQL 16;
  format:check, lint (0 warnings), обычные тесты 29/29, build с typecheck —
  успешно. Audit сообщает прежнюю high-уязвимость braces в mockup-sandbox
  (GHSA-vfj7-8cjw-p6xm); зависимости не менялись.

### Повторный импорт: браузерная проверка skip и add

- `artifacts/inventory-app/tests/data-exchange.browser.test.mjs` повторно загружает
  одну и ту же успешно восстановленную JSON/XLSX-копию через UI: переключает radio,
  проверяет отправленный mode и неизменность данных копии в запросе.
- Skip показывает 3 пропуска и нулевые created-счётчики; полный снимок записей
  остаётся неизменным. Add показывает 2 товара и 1 покупку, создаёт ровно по одной
  копии с новыми ID и сохраняет оригиналы/справочники.
- После каждого режима проверяются обновление активного запроса и точное число
  строк в ранее открытых списках товаров/покупок через SPA без reload.
  Защита отдельной БД, синтетические аккаунты и очистка не изменены.
- Сценарии не включают конкурентное редактирование или Google sign-in.
- Проверено в Replit/Linux: браузерные JSON/XLSX-сценарии 2/2 на отдельном
  PostgreSQL 16; format:check, lint (0 warnings), обычные тесты 29/29,
  build с typecheck — успешно. Audit сохраняет ранее известную high-уязвимость
  braces в mockup-sandbox (GHSA-vfj7-8cjw-p6xm); зависимости не менялись.

### Подтверждение импорта: воспроизводимая браузерная регрессия

- `artifacts/inventory-app/tests/data-exchange.browser.test.mjs` проверяет
  настоящее React-приложение в Chromium для JSON/XLSX: preview без записи,
  обязательное подтверждение, сброс при замене файла, блокировки во время import,
  сохранение preview после поздней ошибки PostgreSQL и явный повтор.
- Счётчики проверяются в API и интерфейсе; успешный import обновляет активный
  запрос, а ранее открытые товары/покупки показывают новые данные через SPA,
  без reload. Исходный и посторонний аккаунты не изменяются.
- Запуск `corepack pnpm test:browser` очищает окружение дочернего процесса
  и использует существующий `transferHarness`; он теперь возвращает адрес
  тестового API для локального proxy. Никаких изменений runtime DataExchange,
  Google auth, рабочих БД или пользовательских файлов.
- CI job `Backup restore (PostgreSQL)` устанавливает Chromium и запускает
  браузерную проверку после API-тестов. Установка/локальный запуск/очистка
  описаны в `artifacts/api-server/tests/README.md`.
- Проверено в Replit/Linux: JSON/XLSX 2/2 на отдельном PostgreSQL 16,
  с синтетическими аккаунтами и временными схемами.
- Общие проверки: format:check, lint (0 warnings), обычные тесты 29/29,
  API-интеграция 10/10 и build (включая typecheck) — успешно.
  `audit --audit-level=high` по-прежнему сообщает известную high-уязвимость
  `braces <=3.0.3` в mockup-sandbox (GHSA-vfj7-8cjw-p6xm); она не относится
  к добавленным браузерным тестам и здесь не исправлялась.

### Регрессии восстановления копий: реальная БД в CI

- `artifacts/api-server/tests/data-transfer.integration.test.mjs`: 10 сценариев
  через настоящее Express-приложение, session-cookie и PostgreSQL. JSON/XLSX
  проходят экспорт → preview → import в отдельных аккаунтах, с проверкой ID,
  связей покупок, категорий, мест и единиц; preview не пишет данные.
- Повторный skip после PATCH цены/остатка и форматирования тегов не создаёт
  строк и не обновляет существующие данные. Проверены также add, параллельный
  skip и XLSX «Метрика» с отдельными остатками дома/в гараже.
- Проверяются чужие ссылки/подмена владельца, 401/404, ошибка валидации без
  записи и транзакционный откат при поздней ошибке PostgreSQL.
- `tests/helpers/transfer-test-database.mjs`: guard подключения до SQL,
  генерация DDL из текущей Drizzle-схемы в случайную тестовую схему, проверка
  runtime search_path, очистка только этой схемы. Секреты приложения не нужны.
- `tests/run-transfer-integration.mjs` запускает тесты в дочернем процессе
  с allowlist окружения; `tests/transfer-test-safety.test.mjs` проверяет
  отказ запуска при небезопасном/отсутствующем URL, без подключения к БД.
- CI: отдельный job `Backup restore (PostgreSQL)` с PostgreSQL 17 service,
  `pnpm test:integration`, без Production Secrets и DDL в build/startup.
  Локальный запуск описан в `artifacts/api-server/tests/README.md`.
- Проверено в Replit/Linux: интеграционные сценарии 10/10 на отдельном
  PostgreSQL 16; обычные тесты 28/28, lint без warnings, build (с typecheck)
  и audit --audit-level=high успешно.

### Подготовка Docker-развёртывания (04.10.2026)

- `deploy/docker/` содержит отдельные образы веб-интерфейса и API: Caddy
  раздаёт SPA и проксирует `/api`, PostgreSQL остаётся на хосте и не включён
  в Compose.
- Контейнер API использует `EXTERNAL_DB_URL`; Production startup применяет
  миграции до начала приёма запросов. Сборка образа не запускает сервер и не
  подключается к БД. Не запускать Compose против Production без отдельного
  согласования целевой БД и проверки резервной копии.
- Compose не публикует PostgreSQL. API использует `host.docker.internal`;
  ограничить доступ к БД сетью контейнера и не открывать порт БД публично.
- Веб-контейнер получает TLS от Caddy только после настройки работающего DNS
  имени и доступности портов 80/443. Не считать конфигурацию готовой к
  публичному запуску, пока DNS не разрешается.
- Runtime environment-файл хранить только на Docker-хосте вне репозитория;
  не добавлять значения Production secrets в GitHub.
- `.github/workflows/docker-publish.yml` публикует приватные API/web-образы в
  GHCR по push в `main` и ручному запуску только для `main`; права ограничены
  `contents: read` и `packages: write`. Перед login/build обеих публикаций
  workflow требует Actions repository variable `VITE_GOOGLE_CLIENT_ID`; это
  публичный OAuth client ID, а не секрет. В Compose использовать опубликованные
  `ghcr.io/fast-iq/stockkeeper-api` и `stockkeeper-web`, по умолчанию `latest`;
  на хосте для pull нужен GHCR `read:packages`. OAuth ID в веб-сборке и
  runtime `GOOGLE_CLIENT_ID` API должны совпадать.
- Docker workflow только собирает и публикует образы: не запускать Compose,
  production API или миграции из GitHub Actions.
- На 04.10.2026 Actions repository variable `VITE_GOOGLE_CLIENT_ID` ещё не
  задана. Первый workflow-run остановится с понятной ошибкой до GHCR login и
  публикации; чтобы получить образы, пользователь должен добавить публичный
  OAuth client ID в Actions Variables и перезапустить workflow.
- Проверки 04.10.2026: `docker compose config --quiet`, сборка обоих образов,
  `caddy validate`, `format:check`, lint, typecheck, тесты, build и
  `git diff --check` прошли. `pnpm audit --audit-level=high` сообщает о
  существующей high-уязвимости `braces` (см. ниже). Production-сервисы не
  запускались; временный контейнер использован только для проверки Caddy.
  Предыдущая Docker-подготовка не запускала Production-сервисы или миграции.
  Настройка публикации GHCR описана выше и в `deploy/docker/README.md`.
- Проверки изменений GHCR: `yq` разобрал workflow и Compose YAML, Compose
  конфигурация проверена с синтетическими непроизводственными значениями;
  `format:check`, lint, typecheck, тесты, build и `git diff --check` прошли.
  Audit остаётся на прежней high-уязвимости `braces`. Публикация образов и
  Production-сервисы в проверках не запускались.
- `compose.yaml` дополнен секциями `build:` для api и web (context — корень
  репо, относительно файла compose; web получает build-arg
  `VITE_GOOGLE_CLIENT_ID` из `GOOGLE_CLIENT_ID`). Это позволяет собрать образы
  локально на Docker-хосте до первой успешной публикации GHCR (Actions-переменная
  `VITE_GOOGLE_CLIENT_ID` не задана); путь `pull` из GHCR сохранён, README
  дополнен разделом локальной сборки.

### Product-БД на внешнем сервере: развёртывание схемы (04.10.2026)

- БД `stockkeeper` на `83.147.243.54:6543` (строка подключения — секрет,
  передавалась вне репо; в код/AGENTS её не записывать). Строка указана в
  Docker-как `EXTERNAL_DB_URL` для Production.
- Состояние до: PostgreSQL 17.11, **пустая** — только `public.__drizzle_migrations`
  (0 строк), ни одной из 11 таблиц приложения, журнал миграций пуст.
- Выполнено (с согласия пользователя): `drizzle-kit push` (создал все 11 таблиц),
  затем `migrate` (записал `0000_shop_price_history` в журнал; все statement'ы
  идемпотентны — стали no-op).
- **Как запускать push неинтерактивно**: `--config` нельзя комбинировать с
  прочими флагами — передавать `--url/--dialect/--schema` явно; вопрос
  «created or renamed» (из-за пары journal-таблица ↔ первая таблица схемы)
  обходится фильтром
  `--tablesFilter "users,categories,units,locations,items,shopping_list,password_reset_tokens,session,shops,item_prices,price_settings"`.
  `--force` не нужен. После DDL push пытается выполнить
  `DROP SEQUENCE __drizzle_migrations_id_seq` (таблица отфильтрована из
  сравнения) и падает с `2BP01` — безвредно: к этому моменту все CREATE/ALTER
  уже выполнены, sequence и журнал остаются на месте.
- Повторный запуск `migrate` на этой БД безопасен (adoption-миграция
  идемпотентна). Идти через `getProductionMigrationUrl` (EXTERNAL_DB_URL) —
  штатный путь Production/Docker startup.
- Итог проверки read-only-компаратором со snapshot `meta/0000_snapshot.json`:
  **11/11 таблиц, 74/74 колонки, типы/дефолты/NULL/PK совпадают, FK 15/15,
  все индексы (`session_expire_idx`, `shops_owner_name_key`,
  `item_prices_owner_item_shop_date`, unique-индексы), журнал 1=1**;
  данные пустые (users/items/item_prices = 0). Соответствие схеме — полное.
- Файлы компараторов — во `%TEMP%\opencode\stores\` (`db1-3.js`,
  `verify2.js`), в репо не копировать.

### Полная схема на пустой БД при старте API (04.10.2026)

- Проблема: на чистой PostgreSQL `0000_shop_price_history` падал на `ALTER TABLE "items"`
  (таблиц нет): базовая схема исторически создавалась только `drizzle-kit push`, а
  Production startup (`artifacts/api-server/src/index.ts` → `runDatabaseMigrations`) выполняет
  только журнальные миграции — контейнер API на пустой БД не поднимался.
- Фикс: `lib/db/migrations/0000_shop_price_history.sql` расширен до полного идемпотентного
  baseline — 11 таблиц,15 inline-FK (имена из `meta/0000_snapshot.json`),3 индекса, все
  `CREATE … IF NOT EXISTS`; адоптационная дельта сохранена в конце. Тег и journal-`when`
  не менялись — существующие БД запись пропускают (сравнение `created_at` ↔ `folderMillis`,
  hash не используется). Сгенерированный `drizzle-kit` вывод приведён к inline-FK без
  квалификатора `public.` (иначе падает легаси-сценарий и тесты со случайной схемой).
  `drizzle-kit generate` подтверждает: «No schema changes» (drift отсутствует).
- Тест: в `artifacts/api-server/tests/migrations.integration.test.mjs` добавлен сценарий на
  пустой случайной схеме — 11 таблиц,15 FK,3 индекса, журнал=1, повторный запуск без изменений;
  существующий легаси-сценарий сохранён.
- Проверки: `format:check`, lint (0 warnings), typecheck, test (42 pass + 1 skip), build —
  успешно; интеграционный runner 13/13 (11 обмена данными + 2 миграций) на отдельном
  PostgreSQL 17 в Docker; смоук собранного `dist/index.mjs` с `NODE_ENV=production` на
  абсолютно пустой БД: «Production database migrations are up to date», healthz 200,
  в БД 11 таблиц / journal 1 / FK 15.

### Развёртывание на VPS (04.10.2026, выполняется пошагово)

- Сервер: Debian 13, **157.228.151.236** (IP сменился 12.11.2026, прежний 157.228.160.86 больше
  не наш; хост менялся: vm4190214 → vm4717441), диск ~8.8 ГБ —
  образы на хосте НЕ собирать (ENOSPC), только pull из GHCR; пакеты
  `fast-iq/stockkeeper-api|web` публичны (без docker login). Репо клонирован в `/opt/stockkeeper`;
  функция обвязки: `dc() { docker compose --env-file /etc/stockkeeper/stockkeeper.env -f /opt/stockkeeper/deploy/docker/compose.yaml "$@"; }`
  (в новой сессии shell функцию объявить заново).
- PostgreSQL 17 локально на хосте: БД/роль `stockkeeper`, `listen_addresses='*'`,
  pg_hba `172.16.0.0/12 scram-sha-256`; порт **5432 закрыт от интернета** (проверено снаружи).
- **ufw active** (deny incoming): `22/tcp`, `80/tcp`, `443` (tcp+udp — нужен для HTTP/3),
  `5432/tcp ← 172.16.0.0/12` (docker→PG), VPN `1628/51628/51821`.
- `/etc/stockkeeper/stockkeeper.env` (root, 600): `APP_DOMAIN=157-228-151-236.sslip.io`
  (вариант A sslip.io; переезд на домен = правка строки + `dc up -d` + новый origin в
  Google Cloud Console), `GOOGLE_CLIENT_ID` = Actions-переменная `VITE_GOOGLE_CLIENT_ID`
  (зашивается в web-образ при сборке — после смены ID нужен rebuild), `SESSION_SECRET`,
  `EXTERNAL_DB_URL=postgresql://stockkeeper:<pw>@host.docker.internal:5432/stockkeeper`
  (пароль и строки подключения в AGENTS не записывать).
- Деплой выполнен 04.10.2026: baseline запушен (`11b7be0`), CI опубликовал образы,
  `dc pull` + `dc up -d` → `stockkeeper-api-1` healthy, `stockkeeper-web-1` up;
  `curl https://157-228-160-86.sslip.io/api/healthz` — 200 (заголовки Caddy/nosniff на месте).
  Осталось: добавить origin `https://157-228-160-86.sslip.io` в Google Cloud Console
  (Authorized JavaScript origins) — без этого Google-вход не работает.
- `deploy/server-setup.sh` — идемпотентный скрипт развёртывания «с нуля» на чистом
  Debian/Ubuntu: чеклист GitHub, apt, PostgreSQL (роль/БД/pg_hba/listen, TCP-проверка),
  ufw (только при systemd), env-файл (промпты с подсказками откуда брать значения,
  автодетект sslip-домена, 600), анонимная проверка GHCR-манифестов, compose
  config/pull/up, ожидание health и проверка строки миграций в логах API.
  Запуск на сервере: `sudo bash deploy/server-setup.sh` (повторный запуск безопасен:
  существующий env-файл не перезапрашивается и не перезаписывается без подтверждения,
  пароль БД берётся из него же). Устойчивость к частичной установке: ретраи
  `apt-get update/install` (лок dpkg), отказ от Docker → мягкий пропуск шагов 5-7
  (`exit 0`), `sshd -T || true`; **`grep -q` в пайпах запрещён** — раннее закрытие
  пайплайна даёт продюсеру EPIPE (255) и `pipefail` валит `if`; проверки вывода —
  через захват в переменную и `case`/сравнение (поймано вживую на Шаге 7).
- `deploy/server-update.sh` — обновление «до последних версий» + чистка хвостов:
  `git pull --ff-only` (блокируется только изменением tracked-файлов; untracked не
  мешает), apt update/upgrade (ретраи, `DPkg::Lock::Timeout`), compose pull/up,
  ожидание health, проверка миграций/healthz, `docker image prune -a`, apt-кэш,
  journal >7 дней; в отчёте — диск до/после и диапазон коммитов. Идемпотентен.
  Оба скрипта проверены вживую на VPS и в контейнере (exit 0, повторные запуски).
  Подробности для оператора — `deploy/RUNBOOK.ru.md`.
- **Деплой 06.10.2026 (фича «Источники»)**: `git pull` на сервере до `705952b`
  (untracked-дубль `deploy/server-update.sh` удалялся перед pull — он мешал
  ff-only), `server-update.sh` → контейнеры пересозданы, API healthy, в БД
  `data_sources` (журнал миграций = 2, всего 13 таблиц в `public`), healthz 200,
  диск разгружен на ~2.2 ГБ. Смоук прода: сид 5 источников, CRUD (201/409/400/204/404),
  поиск отвечает `200 {results, sourceError}` — WB/Ozon режут датацентровые IP
  (`network`/`redirect-loop`, это их антибот, не баг); смоук-аккаунт удалён.
- **Бэкапы БД настроены 06.10.2026**: `/usr/local/sbin/stockkeeper-backup.sh`
  (`pg_dump -Fc` → `/var/backups/stockkeeper/`, владелец `postgres:postgres`,
  проверка `pg_restore -l`, ротация 14 дней, `flock`), cron в `/etc/crontab`
  ежедневно 04:30, лог `/var/log/stockkeeper-backup.log`. Копии только на сервере —
  выгрузку вовне (S3/другой хост) предложить пользователю. Описано в RUNBOOK §5.
- `awg-easy` (форк пользователя `fast-iq/awg-easy`, образ v15.2.0): «unhealthy»
  был транзиентным при старте — сейчас healthy (FailingStreak=0). Панель на
  `51821/tcp` опубликована в интернет по HTTP (`INSECURE=true`, пароль в env не
  задан, авторизация API — 401). **Решение пользователя 06.10.2026: оставить
  как есть** (не ограничивать ufw и не закрывать порт) — не трогать без нового
  указания.
- Google origin `https://157-228-160-86.sslip.io` добавлен в Google Cloud
  Console пользователем 06.10.2026. SMTP отложен решением пользователя
  (`forgot-password` остаётся 503).
- **Смена IP на 157.228.151.236 (12.11.2026)**: тот же VPS (vm4717441), БД/секреты/бэкапы
  не тронуты. Выполнено: `APP_DOMAIN=157-228-151-236.sslip.io` в env + `dc up -d` →
  Caddy сам выпустил сертификат для нового хоста (порт 80 открыт, проверено снаружи);
  `curl https://157-228-151-236.sslip.io/api/healthz` = 200, `/login` = 200. Дефолт
  `APP_URL` в `capacitor.config.ts` изменён → CI пересобрал APK (та же debug-подпись,
  ставится поверх). Старый адрес 157.228.160.86 — не наш (таймаут), старый PWA-ярлык
  и прежний APK неработоспособны. Зона ответственности пользователя: добавить origin
  `https://157-228-151-236.sslip.io` в Google Cloud Console (старый удалить), заново
  войти (cookie домен-связаны), переустановить ярлык PWA / APK, перевыпустить
  конфиги WireGuard (endpoint в awg-easy).

### Проверка перед синхронизацией GitHub (03.10.2026)

- Перед отправкой кода проверена актуальная `main` через интеграцию GitHub;
  обычный Git HTTPS в Shell не авторизован. Отправка без force, с сохранением
  текущего удалённого дерева и истории.
- Пользовательские загрузки `attached_assets/`, данные БД и служебные
  метаданные/локальные заметки ассистента не включаются в эту отправку.
- Проверки Replit/Linux: format:check, lint (0 warnings), 26 тестов,
  typecheck и сборка всех пакетов — успешно; `git diff --check` — чисто.
- Актуальный `audit --audit-level=high` обнаружил одну high-уязвимость
  `braces <=3.0.3`, GHSA-vfj7-8cjw-p6xm, в цепочке
  `mockup-sandbox → fast-glob → micromatch → braces`. Отчёт не предлагает
  исправленной версии (`Patched versions: <0.0.0`). Уязвимость не устранена;
  CI security-audit может падать. Не отключать проверку и не выдавать
  этот результат за чистый аудит.

### CSRF: cookie сессии

- В `artifacts/api-server/src/app.ts` установлен явный `sameSite: "lax"` для production
  и development. Это предотвращает передачу cookie при cross-site POST, включая создание
  categories/locations/units/shopping-list и logout, без изменения обработчиков.
- Secure в production, HttpOnly и срок 7 дней сохранены. Same-origin запросы остаются
  аутентифицированными; cross-site iframe может не получать cookie — не ослаблять
  production-политику ради iframe.
- `tests/session-cookie.test.mjs` проверяет реальную конфигурацию и Set-Cookie в обоих
  режимах на изолированном Express-сервере; включён в `corepack pnpm test`.
- Проверено в Replit/Linux: format:check, lint (0 warnings), test (9/9), build
  (включает typecheck), audit --audit-level=high — успешно; API healthz — 200.

### 3.1 Зависимости (audit: 12 → 0)

| Проблема (advisory)                                                                                                                                         | Фикс                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| nodemailer 9.1.1 — 5 уязвимостей (GHSA-v53p-9fqp-m79j, GHSA-prgh-xp8r-p3m5, GHSA-6vj9-mwq6-2f5v, GHSA-8vvx-rff5-p5rq, GHSA-g57g-f23g-4646; patched ≥10.0.9) | `artifacts/api-server/package.json`: `"nodemailer": "^10.0.13"`; удалён `@types/nodemailer` (v10 имеет свои types: `dist/cjs/nodemailer.d.ts`). API совместим (`createTransport`/`sendMail` в `services/email.ts`) |
| fast-uri 4.1.3 (GHSA-58mr…, GHSA-qw65…, GHSA-hrr3…, GHSA-jvvf…) через `ajv` в `lib/api-spec`                                                                | `pnpm-workspace.yaml`: **одно** правило `fast-uri@>=3.0.0 <4.1.5: '>=4.1.5'` (заменило 5 старых правил 3.x) → в lockfile теперь 4.2.1                                                                              |
| brace-expansion 5.0.x (GHSA-6j4f…, GHSA-qhr7…, GHSA-q2hr…) через `minimatch`/`typedoc`                                                                      | `brace-expansion@>=4.0.0 <5.0.12: '>=5.0.12'`                                                                                                                                                                      |
| nodemailer-override со старым диапазоном                                                                                                                    | `nodemailer@<9.1.1` → `nodemailer@<10.0.9: '>=10.0.9'`                                                                                                                                                             |

**Урок по overrides pnpm:**

- правило-ключ матчится по **запрашиваемому/текущему диапазону родителя**; старые правила по тому же пакету могут «перехватить» матч и оставить уязвимую версию → при обновлении уязвимого пакета **заменять старые правила, а не добавлять рядом**;
- `ajv` просит `fast-uri: ^3.0.1`, а фактически стояла 4.1.3 (наследие override `>=3.1.4`) — поэтому ключ правила был расширен до `>=3.0.0`.

**06.10.2026 — 4 новых advisory** (registry обновился; фикс — overrides в `pnpm-workspace.yaml`,
`pnpm install` зелёный, `pnpm audit` показывает только braces):

| Advisory                                                 | Severity | Правило                                                                                         |
| -------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------- |
| proxy-addr GHSA-jqcg-44mw-7w3h (express)                 | critical | `proxy-addr@>=1.1.0 <2.0.8: ">=2.0.8"`                                                          |
| source-map-js GHSA-68fv-2mgg-jv7q (tailwindcss)          | high     | `source-map-js@>=1.0.0 <1.2.2: ">=1.2.2"`                                                       |
| fast-copy GHSA-jggr-w7fw-pc2j (pino-pretty)              | moderate | `fast-copy@>=4.0.0 <4.1.0: ">=4.1.0"`                                                           |
| postcss-selector-parser GHSA-rj75-hqrm-r3gf (typography) | moderate | `postcss-selector-parser@<7.1.6: ">=7.1.6"` (major 6→7; проверено полной сборкой inventory-app) |

**07.10.2026 — устранён `braces <=3.0.3` (GHSA-vfj7-8cjw-p6xm, CVE-2026-93687)**: у advisory
`Patched versions: None` (проверено по GitHub Advisory и npm 07.10; последняя версия на npm —
3.0.3 от 21.05.2024) → **override невозможен**. Цепочка
`mockup-sandbox → fast-glob → micromatch → braces` устранена заменой единственного прямого
потребителя: `fast-glob` → `tinyglobby@^0.2.17` (`artifacts/mockup-sandbox/package.json`),
зависимости `fdir`/`picomatch` — без braces; версия от 30.05.2026 проходит
`minimumReleaseAge`. В `mockupPreviewPlugin.ts` — `import { glob } from "tinyglobby"`,
тот же вызов `glob(pattern, { cwd, ignore })`; поведение проверено на Windows (build с
тестовым mockup-файлом даёт корректные posix-ключи и импорты в
`src/.generated/mockup-components.ts`, пустой каталог — пустая карта, как и fast-glob).
`micromatch` из lockfile ушёл полностью; `pnpm audit --audit-level=high` →
**No known vulnerabilities found (exit 0)** — CI `security-audit` зелёный.
`fast-glob` возвращать не нужно; если появится новый advisory — фикс через replacement/override
здесь же.

**12.11.2026 — волна новых advisory (CI Security Audit упал без изменений кода)**: реестр
обновился — high `zod <4.6.6` (GHSA-mrhx-c7xc-m3w5), high `body-parser 2.x<2.4.0`
(GHSA-27r3-jxmh-p828, через express), high `markdown-it 14.1.0–14.3.2` (typedoc/orval), high+moderate
`vite ≤7.3.6` (launch-editor, Windows), moderate `nodemailer <10.1.4`, `fast-uri <4.2.3`, `qs ≤6.16.0`.
Фиксы:

- **zod 3 → 4** (`catalog: ^4.6.6`): фиксировался только в v4, латания v3 нет. Сгенерированный
  orval-код (`lib/api-zod`) и рантайм совместимы с v4 без перегенерации; **единственная поломка** —
  идиома `import type { z } from "zod"` + `z.infer<...>` в v4 даёт `any` (27 каскадных TS7006 в
  `transfer-validation.ts`/`transfer-excel.ts`). Правка: `import type { infer as zInfer } from "zod"`
  - `zInfer<...>` (v4 экспортирует тип `infer`, проверено в `zod/v4/classic/external.d.cts`).
    Полный `pnpm test` (63 проверки, включая data-transfer валидацию) — зелёный.
- `catalog: vite ^7.3.7` (7.3.7 от 06.10 — проходит `minimumReleaseAge`);
- `nodemailer ^10.1.4` прямо в api-server + override-правило заменено на `<10.1.4: ">=10.1.4"`;
- overrides (правила на один пакет **объединены в одно** — урок §3.1, иначе старое правило
  перехватывает матч: были отдельные `body-parser@…<2.3.0` и `qs@<6.16.0`):
  `body-parser@>=2.0.0 <2.4.0: ">=2.4.0"`, `qs@<6.16.1: ">=6.16.1"`,
  `fast-uri@>=3.0.0 <4.2.3: ">=4.2.3"`, `markdown-it@<=14.3.2: ">=14.3.3"`.

Остаются 3 **moderate** (CI-гейт high их пропускает, фиксы — majors в dev-цепочках, не трогать
без необходимости): `uuid <11.1.1` (`@capacitor/cli>xcode`), `glob ≤14.0.1`
(`@capacitor/cli>rimraf`), `minimatch <11.0.1` (`eslint`). Все патченные версии на момент фикса
старше 24 ч → `minimumReleaseAge` не мешал. Проверки: format:check, lint 0/0, typecheck, test 63/63,
build, audit-high 0, `git diff --check` — успешно.

### 3.2 Код API (`artifacts/api-server/src/…`)

| Проблема                                                                                                                                   | Фикс                                                                                                                                                                      | Файл(ы)                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| IDOR: PATCH/DELETE locations и DELETE units выполнялись без фильтра владельца, «404» возвращался уже после изменения/удаления чужой строки | `AND userId` прямо в `WHERE`, проверка `!row`                                                                                                                             | `routes/locations.ts`, `routes/units.ts`      |
| CORS `origin: true` — рефлексия любого origin вместе с креденшелами                                                                        | allowlist: localhost/127.0.0.1 (любой порт), домены из `REPLIT_DOMAINS` + `CORS_ORIGINS`, домены `*.replit.dev`/`*.replit.app`/`*.repl.co` только вне production          | `app.ts`                                      |
| Нет JSON-ответов на 404/ошибки, нет nosniff                                                                                                | 404-хендлер `/api`, error-middleware (400 для `entity.parse.failed`/413, 500 без утечки деталей), заголовок `nosniff`                                                     | `app.ts`                                      |
| Session fixation                                                                                                                           | `await regenerateSession(req)` перед `req.session.userId = …`                                                                                                             | `routes/auth.ts`                              |
| Чужие ссылки в предметах (утечка имён через join, мусор в данных)                                                                          | `validateItemRefs()` (category/unit/location) до INSERT/UPDATE; owner-фильтры в `leftJoin` и выборке `categoryName`                                                       | `routes/items.ts`                             |
| Цикл в категориях → бесконечный `while` в `getAllDescendantIds`; чужой/свой parent                                                         | visited-Set + `childrenOf` map; `validateParentId()` (существование, не self, не потомок, нет цикла)                                                                      | `routes/items.ts`, `routes/categories.ts`     |
| `itemId` в shopping-list без проверки владельца                                                                                            | проверка `items.userId` до INSERT                                                                                                                                         | `routes/shopping-list.ts`                     |
| Нет rate limit на auth-эндпоинты                                                                                                           | новый `middlewares/rate-limit.ts` (in-memory, окно + `Retry-After`); лимиты: register/login/google 10/15 мин, forgot 10/15 мин по IP и 5/15 мин по email, reset 10/15 мин | `routes/auth.ts`, `middlewares/rate-limit.ts` |
| Каждый forgot-password оставлял старые токены действительными                                                                              | перед INSERT — `usedAt` всем неиспользованным токенам пользователя                                                                                                        | `routes/auth.ts`                              |
| `PATCH /auth/me` не принимал `language: "auto"` (схема default = `auto`)                                                                   | добавлено `"auto"` в список                                                                                                                                               | `routes/auth.ts`                              |
| Гонка регистрации → 500 вместо 409                                                                                                         | `try/catch` + `isUniqueViolation` (`code === '23505'`) → 409                                                                                                              | `routes/auth.ts`                              |

### 3.3 Прочее (включая CI-подготовку)

| Проблема                                                                                              | Фикс                                                                                                                                                 | Файл(ы)                                                        |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `drizzle-kit push` на Windows падал: «No schema files found» (glob ломается на `\`)                   | путь через `path.sep` → `/`: `path.join(__dirname, "./src/schema/index.ts").split(path.sep).join("/")`                                               | `lib/db/drizzle.config.ts`                                     |
| session-таблица создавалась только ручным DDL — в свежей БД (CI/прод) её нет                          | добавлена `sessionTable` в drizzle-схему, экспорт из index; теперь `push` создаёт её автоматически                                                   | `lib/db/src/schema/session.ts` (новый)                         |
| `pnpm build` невозможен на Windows: platform-исключения в overrides отсеивали все win32-x64 бинарники | удалены 4 строки overrides (`rollup`/`esbuild`/`lightningcss`/`tailwind-oxide` для win32-x64); lockfile обновлён (`pnpm install`), frozen проходит   | `pnpm-workspace.yaml`                                          |
| vite-конфиги падали без env `PORT`/`BASE_PATH` (Replit-наследие) → сборка невозможна в CI/локально    | дефолты: `PORT ?? "3000"`, `BASE_PATH ?? "/"`; валидация числа сохранена                                                                             | `artifacts/*/vite.config.ts` (2 файла)                         |
| Чистота кода: ESLint отсутствовал, репо не было отформатировано                                       | flat-config `eslint.config.mjs` (typescript-eslint recommended + eslint-plugin-security + prettier-disable); полный `prettier --write` (~210 файлов) | `eslint.config.mjs`, `.prettierignore` (новые), `package.json` |

### 3.4 CI/CD (GitHub Actions, схема из awg-easy, адаптированная под StockKeeper)

| Workflow                                  | Что дело/ловит                                                                                                                               | Примечание                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`                | на каждый push/PR: `lint` / `typecheck` / `format:check` (matrix), `test` (7/7), `build`, `security-audit` (`pnpm audit --audit-level=high`) | audit-level=high: в awg-easy стоял critical — здесь строже                                                                |
| `.github/workflows/codeql.yml`            | SAST CodeQL (javascript-typescript), push/PR/main + nightly cron                                                                             | guard: только публичное репо (нужен GHAS)                                                                                 |
| `.github/workflows/dependency-review.yml` | на PR: `actions/dependency-review-action@v4`, `fail-on-severity: high`                                                                       | guard: только публичное репо (нужен GHAS)                                                                                 |
| `.github/workflows/secret-scanning.yml`   | gitleaks (вся история, `fetch-depth: 0`)                                                                                                     | free для user-аккаунта (fast-iq = User, не Org)                                                                           |
| `.github/workflows/zap.yml`               | DAST: Postgres-service → `drizzle-kit push` → сборка → сервер на :8080 → `zaproxy/action-baseline@v0.15.0` (baseline, alpha-правила `-a`)    | расписание: пн 03:30 UTC + `workflow_dispatch`; отчёт в артефакте `zap-baseline`; `fail_action` по умолчанию не валит job |
| `.github/dependabot.yml`                  | weekly: npm (root) + github-actions, сгруппированные PR                                                                                      | version-updates; security-alerts для приватного репо требуют GHAS                                                         |

Скрипты в root `package.json`: `lint` (`eslint . --max-warnings=0`), `test`, `format`, `format:check`, `packageManager: pnpm@10.34.6`.

**Анти-ворнинги CI:** все job'ы используют `runs-on: ubuntu-24.04` (пин от миграции
`ubuntu-latest` → Ubuntu 26, 19.10.2026 — не возвращать `ubuntu-latest` без причины);
`gitleaks/gitleaks-action@v3` (v2 использует deprecated Node 20 — после 16.09.2026 вообще не запустится).

### 3.5 Чистка lint-предупреждений (32 → 0) и спека User

| Проблема                                                                                                                                        | Фикс                                                                                                                                                                                                                                                                                                                                                                                  | Файл(ы)                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| В openapi не описаны поля, которые реально возвращает `serializeUser` (`language`, `isAdmin`) → фронт кастовал через `as any`                   | в `User` добавлены `language` (enum `auto/ru/en`, все пути записи валидируют) и `isAdmin` в properties+required → `pnpm --filter @workspace/api-spec codegen` → union `UserLanguage`                                                                                                                                                                                                  | `lib/api-spec/openapi.yaml`, сгенерированные `lib/api-client-react/src/generated/api.schemas.ts`, `lib/api-zod/src/generated/**`                                      |
| 24 × `no-explicit-any`                                                                                                                          | `requireAdmin(req/res/next: express-типы)`; cast'ы `user`/`me`/`data` убраны (типы появились); `catch (e: any)` → `catch (e)` + `e instanceof Error ? e.message : String(e)`; `onError (err: any)` → просто `err` (тип `ApiError<ErrorResponse>`); `StatCard(...: any)` → `StatCardProps` с `LucideIcon`; debounce-хак `(fn as any)._timer` → `useRef<ReturnType<typeof setTimeout>>` | `routes/admin.ts`, `Sidebar.tsx`, `admin.tsx`, `dashboard.tsx`, `inventory.tsx`, `item-detail.tsx`, `item-new.tsx`, `login.tsx`, `reset-password.tsx`, `settings.tsx` |
| `onError` читал `err?.response?.data?.error` (axios-стиль) — у `ApiError` это всегда `undefined`, серверные сообщения об ошибке не показывались | `err.data?.error` (свойство `ApiError.data` = разобранный JSON-тело)                                                                                                                                                                                                                                                                                                                  | `login.tsx`, `settings.tsx`, `reset-password.tsx`                                                                                                                     |
| timing-attack на `password !== confirm` (ложное: клиентская проверка формы)                                                                     | точечный `eslint-disable-next-line` с причиной                                                                                                                                                                                                                                                                                                                                        | `reset-password.tsx`                                                                                                                                                  |
| 7 × `security/detect-non-literal-fs-filename` в build-тулчейне (codegen postprocess, vite-плагин mockup)                                        | override правила «off» только для `**/*.mjs`, `mockupPreviewPlugin.ts`, `scripts/**`                                                                                                                                                                                                                                                                                                  | `eslint.config.mjs`                                                                                                                                                   |
| warnings вообще не должны накапливаться                                                                                                         | `lint` → `eslint . --max-warnings=0` (падение CI при первом же warning)                                                                                                                                                                                                                                                                                                               | `package.json`                                                                                                                                                        |

**Про codegen:** после `pnpm --filter @workspace/api-spec codegen` запускать полный скрипт
(он включает `postprocess-generated.mjs` — он нормализует `lib/api-zod/src/index.ts` до одного
`export * from "./generated/api"`; голый `orval` без постпроцесса оставит двойной barrel → TS2308).
Сгенерированные файлы в `.prettierignore` — format:check их не трогает.

### 3.6 ZAP: первый прогон, разбор отчётов, `.zap/rules.tsv`

Первый прогон (02.10.2026): **High 0 / Medium 1 / Low 2 / Info 5**, 4 эндпоинта (100% 4xx — без аутентификации).
Секретов/куков в отчётах нет (3 «попадания» в sarif — описания правил каталога, не значения).

| pluginid | Алерт                                            | Решение                                                                                           |
| -------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| 10037    | `X-Powered-By: Express` (Low)                    | `app.disable("x-powered-by")` — см. инвариант 16                                                  |
| 10063    | Permissions-Policy not set (Low)                 | глобальный заголовок — инвариант 16                                                               |
| 10049    | Storable and Cacheable (Info)                    | `Cache-Control: no-store` глобально — инвариант 16                                                |
| 10055    | CSP без `frame-ancestors`/`form-action` (Medium) | источник — HTML404 finalhandler express; заменён своим text/plain-404 с полным CSP — инвариант 16 |
| 90005    | Sec-Fetch-\* missing (Info, 4 алерта)            | IGNORE в `.zap/rules.tsv` (заголовки шлёт браузер, не сканер)                                     |

Формат `.zap/rules.tsv` (как в README action-baseline): `ID<TAB>IGNORE<TAB>(название)` — **табы, не пробелы**;
подключён в `zap.yml` через `rules_file_name: ".zap/rules.tsv"`.

**Второй прогон (после фиксов, 02.10.2026): High 0 / Medium 0 / Low 0 / Info 5.** Из них:

- **4 × Sec-Fetch-\* (90005)** — alpha-правило `FetchMetadataRequestHeadersScanRule`
  (`pscanrulesAlpha`, подтверждено `PLUGIN_ID = 90005`); в скан попадало **только из-за
  `cmd_options: "-a"`** → `-a` удалён из `zap.yml` (больше alpha ничего не давало;
  шумные Base64Disclosure/FullPathDisclosure больше не участвуют).
- **1 × Non-Storable Content (10049)** — beta `CacheableScanRule` (ставится всегда); сработал
  **из-за нашего `Cache-Control: no-store`** — ZAP предлагает кэшировать. Не дыра; штатными
  средствами baseline не убирается (AF-job `get_af_pscan_config` принимает только
  `enableTags`/`maxAlertsPerRule`; `rules.tsv` при `allow_issue_writing: false` артефакт не
  фильтрует) → отключено на уровне ZAP, см. «Третий/четвёртый прогон» ниже.

**Ограничение `rules.tsv` (upstream, проверено по исходникам):** в `@zaproxy/actions-common-scans`
при `allow_issue_writing: false` `processReport` делает ранний `return` сразу после `uploadArtifacts`
и **не доходит до `filterReport`** → в артефакт попадают сырые отчёты; `rules.tsv` влияет только на
exit code. С `true` фильтруется лишь `report_json.json` (md/html не трогаются), при чистом отчёте
артефакт вообще не загружается (return до upload), нужны `issues: write` и создаются issues —
поэтому `allow_issue_writing: false` оставлен осознанно, не «чинить» включениеем issue-writing.

**Третий прогон (после удаления `-a`, 02.10.2026): High 0 / Medium 0 / Low 0 / Info 1** —
остался только 10049.

**Фикс 10049** — `cmd_options` в `zap.yml`:

`'-z "-config pscans.pscanner(0).id=10049 -config pscans.pscanner(0).enabled=false"'`

Цепочка (проверено по исходникам): `cmd_options` → аргументы `zap-baseline.py` (action `index.js`)
→ `-z` → `shlex.split` → `-config` в argv ZAP → `Model.init(overrides)` → `AbstractParam.load`
применяет overrides к `config.xml` **до** `parse()` → при загрузке правила `ExtensionPassiveScan2.add()`
вызывает `pps.setConfig(getModel().getOptionsParam().getConfig())` → `loadFrom` читает
`configurationsAt("pscans.pscanner")`. Оба ключа обязательны: без `id=10049` запись не
сопоставится с правилом (`isPluginConfiguration` сверяет `id`/`classname`). В дефолтном `config.xml`
записей `pscanner` нет → индекс `(0)` безопасен; AF-job `passiveScan-config` состояние правил не
перетирает (трогает только autoTagScanners через `enableTags`).

**Четвёртый прогон (после фикса, 02.10.2026, run 37046631099 @ `b7f5cc7`): High 0 / Medium 0 /
Low 0 / Informational 0**, `alerts: []` — отчёт полностью чистый (Insights-статистика внизу отчёта —
не алерты).

### 3.7 Внешний PostgreSQL в Replit (02.10.2026)

- Перед правками импортирован архив актуальной ветки GitHub `main`: все 267 файлов
  проверены по Git blob SHA и совпали с ранее полученным деревом GitHub.
  Пользовательские загрузки и локальная настройка окружения `.replit` сохранены.
- `lib/db/src/index.ts` и `lib/db/drizzle.config.ts`: приоритет `EXTERNAL_DB_URL`,
  затем `DATABASE_URL`. Один и тот же URL используется приложением, сессиями (общий pool)
  и drizzle-kit. Секреты не изменяются и не выводятся.
- Для Production достаточно задать `EXTERNAL_DB_URL` только в Production Secrets;
  Development без этого секрета продолжит использовать управляемую БД Replit.
- Автоматического переноса данных и изменения схемы внешней БД нет.
  `push` меняет схему выбранной БД: запускать отдельно и осознанно, без `push-force`
  для Production.
- Проверки выбора URL: внешняя строка при наличии обеих переменных; только внешняя;
  только управляемая; отсутствие обеих; пустая внешняя строка.
  Все пять сценариев проверены для runtime pool и drizzle-kit на синтетических URL,
  без подключения к реальным БД.
- `eslint.config.mjs`: из lint исключены только служебные каталоги Replit `.local/**`
  (шаблоны инструментов ассистента) и `.cache/**` (кэш Corepack).
  Иначе `eslint .` проверяет чужие служебные файлы, которых нет в GitHub/CI;
  правила для исходников приложения не изменены.
- Сервисы в трёх `artifacts/*/.replit-artifact/artifact.toml` и postBuild в `.replit`
  запускают pnpm через Corepack. `.npmrc` отключает рекурсивный менеджер версий pnpm.
  `packageManager` и lockfile сохранены без изменения версий зависимостей.
- Результаты проверки в Replit: форматирование и lint — без ошибок/предупреждений;
  тесты Google Auth — 7/7; typecheck и сборка всех пакетов — успешно;
  audit — известных уязвимостей нет. Проверки URL описаны выше.
- Проверка Development обнаружила отсутствие `session`. После подтверждения выбора
  управляемого `DATABASE_URL` выполнен `push --verbose` без `--force`:
  только `CREATE TABLE session` и `CREATE INDEX session_expire_idx`, без изменений
  остальных таблиц. Проверены сохранение, чтение и удаление временной тестовой сессии.
  Production и внешняя БД не изменялись.
- Все три сервиса запущены; `/api/healthz` — 200, `/api/auth/me` без сессии — 401,
  страница входа отображается. Соединение с управляемой Development-БД проверено.
  Подключение к внешней Production-БД необходимо подтвердить после публикации.

### 3.8 Обмен данными и цена товара

- Настройки аккаунта: экспорт товаров и покупок в XLSX, полная копия данных
  аккаунта в JSON; импорт обоих форматов с предпросмотром и подтверждением.
  Аккаунты, пароли, reset-токены и сессии не экспортируются. Фото — только ссылки.
- API: `GET /api/data/export?format=json|xlsx`, `POST /api/data/preview`,
  `POST /api/data/import`. Только текущий пользователь; исходные ID в копии
  переназначаются через локальные карты, чужие ID не используются для записи.
  Применение — одна транзакция с блокировкой параллельных импортов аккаунта.
  Никогда не удаляет/обновляет существующие записи. Режим `skip` сохраняет
  старые количества/цены; `add` добавляет даже совпадающие товары и покупки.
- При поиске совпадений теги сравниваются как набор с обрезанными пробелами,
  без учёта порядка. Редактор тегов меняет формат запятых: строковое сравнение
  приводит к дубликатам после обычного редактирования цены. Описание в форме —
  многострочное, чтобы редактирование не теряло переносы строк исходного файла.
- Excel «Метрика»: лист «Купить» → покупки; остальные листы → категории.
  «Кол-во дома»/«Кол-во гараж» → отдельные записи в местах «Дом»/«Гараж».
  Материал и стандарт → теги, длина → описание, цена → `items.price`.
  Неоднозначные остатки (например «много > 60») требуют исправления исходного
  файла: не угадывать и не пропускать такие строки.
- Ограничения: файл ≤5 МиБ, распакованный XLSX ≤40 МиБ, ≤10 000 строк Excel,
  ≤15 000 записей JSON, глубина категорий ≤64. Формулы не выполняются;
  входящие формулы отвергаются. Проверяются реальные размеры распаковки ZIP,
  даты, числовые диапазоны, ссылки и циклы.
- Цена — nullable `numeric(14,2)`, неотрицательная, за единицу; валюта не задана.
  Создание, редактирование, копирование и отображение товара используют это поле.
- Миграция `0000_shop_price_history` идемпотентно добавляет `items.price` и таблицы
  `shops`, `item_prices`, `price_settings`; она сохраняет существующие таблицы и записи.
  Production API применяет новые миграции при запуске только к `EXTERNAL_DB_URL`;
  Publishing должен предоставлять этот секрет. Development migration runner использует
  только `DATABASE_URL`. Не подключаться к внешней Production-БД для ручного изменения схемы.

- `pnpm run test` теперь включает Google auth и `test:data-transfer`.
  Загруженный пользовательский Excel не коммитить; тест его чтения пропускается
  в CI при отсутствии файла, синтетические XLSX-тесты работают всегда.
- ExcelJS использует только поддерживаемые импорты XLSX. Для его зависимости
  UUID закреплена совместимая CJS-версия 11.1.1, исправляющая GHSA-w5hq-g745-h8pq.
- Выгрузка XLSX содержит скрытые ID/ссылки, названия единиц и старые текстовые
  поля места/единицы. Не удалять служебные столбцы при обратной загрузке:
  они сохраняют связи покупок и позволяют пропускать совпадающие записи.
  Пустая единица покупки сохраняется как `null`, а не заменяется «шт».
  Единицы JSON сопоставляются по названию и символу, не только по символу:
  иначе собственная единица с тем же символом теряет имя при восстановлении.

## 4. Итоги верификации (02.10.2026)

Сессия 1 (безопасность кода и зависимости):

- `pnpm audit` → **No known vulnerabilities found** (было 12: 6 high / 6 moderate).
- `pnpm run typecheck` → 0 ошибок; `test:google-auth` → 7/7; build api-server → OK.
- Smoke (БД не нужна): 10/10 — healthz, nosniff, JSON 404, CORS reject/allow, invalid JSON → 400, rate limit 429 на 11-й попытке.
- E2E на PostgreSQL 18.4: **43/43** — IDOR (locations/units/глобальный unit), чужие ссылки (400), циклы (400), сброс пароля (инвалидация/повтор/старый пароль), регенерация сессии, 409 дубликата, `language: auto`.

Сессия 2 (CI/CD):

- `pnpm run lint` → 0 ошибок, 32 warnings (7 ошибок было исправлено в коде: unused imports/vars, `no-undef` в `.mjs`).
- `pnpm run format:check` → OK (полный реформат репо prettier, ~210 файлов).
- `pnpm run typecheck`, `pnpm run test` (7/7), `pnpm run build` (все пакеты, включая vite) → OK.
- `pnpm install --frozen-lockfile` → OK (воспроизводимо, как в CI); `pnpm audit --audit-level=high` → 0.

Сессия 3 (анти-ворнинги CI + чистка lint до нуля):

- `pnpm run lint` (`--max-warnings=0`) → **0 ошибок, 0 warnings** (было 32 warnings).
- `pnpm run format:check`, `pnpm run test` (7/7), `pnpm run build` (включая typecheck) → OK после codegen.
- codegen (`orval` + postprocess) → exit 0; диф генерации только User-поля (+ `userLanguage.ts`).
- В workflows заменено 7 × `runs-on: ubuntu-latest` → `ubuntu-24.04`, `gitleaks-action@v2` → `@v3`.

Сессия 4 (ZAP: отчёты, заголовки, rules.tsv):

- Первый ручной ZAP-прогон успешен: High 0 / Medium 1 / Low 2 / Info 5; отчёты проверены на секреты — чисто.
- Заголовки доведены до чистоты (см. инвариант 16): smoke на собранном `dist/index.mjs` подтвердил —
  на `/` и `/api/healthz` нет `X-Powered-By`, есть `no-store` + `Permissions-Policy`, 404 отдаёт полный CSP.
- `format:check` снова зелёный после добавления отчётов в ignore (до этого падал exit 2 на отчётном html).
- Полная проверка: lint 0/0, format ✓, typecheck ✓, test 7/7, build ✓.

## 5. Изменённые файлы (по сессиям)

```
CI/CD (новые):
A .github/workflows/ci.yml               # lint/typecheck/format matrix + test + build + audit(high)
A .github/workflows/codeql.yml           # SAST (guard: только public)
A .github/workflows/dependency-review.yml# PR dependency review (guard: только public)
A .github/workflows/secret-scanning.yml  # gitleaks
A .github/workflows/zap.yml              # OWASP ZAP baseline (weekly + dispatch)
A .github/dependabot.yml                 # npm + github-actions, weekly
A eslint.config.mjs                      # flat config: ts-eslint + security plugin + prettier
A .prettierignore                        # node_modules/dist/generated/.agents/lockfile

Правки кода сессии 1:
M artifacts/api-server/package.json          # nodemailer ^10.0.13, -@types/nodemailer
M artifacts/api-server/src/app.ts            # CORS allowlist, nosniff, 404, error-middleware
M artifacts/api-server/src/routes/auth.ts    # rate limit, regenerate, 23505→409, auto, токены
M artifacts/api-server/src/routes/categories.ts  # validateParentId (циклы/чужие)
M artifacts/api-server/src/routes/items.ts   # validateItemRefs, visited-set, owner-join'ы
M artifacts/api-server/src/routes/locations.ts   # IDOR WHERE userId
M artifacts/api-server/src/routes/shopping-list.ts # itemId owner check
M artifacts/api-server/src/routes/units.ts   # IDOR WHERE userId (в т.ч. запрет удаления глобальных)
M artifacts/api-server/src/middlewares/rate-limit.ts (новый)

Правки сессии 2 (помимо CI):
M package.json                             # scripts lint/test/format/format:check + packageManager
M pnpm-workspace.yaml / pnpm-lock.yaml     # +eslint-депсы, -4 win32-x64 platform-override
M lib/db/src/schema/session.ts (новый) + index.ts  # session в drizzle-схеме
M artifacts/inventory-app/vite.config.ts   # PORT/BASE_PATH defaults
M artifacts/mockup-sandbox/vite.config.ts  # PORT/BASE_PATH defaults
M artifacts/api-server/src/routes/admin.ts # -unused sql import (eslint error)
M artifacts/inventory-app/src/components/ProtectedRoute.tsx  # -unused location (eslint)
M artifacts/inventory-app/src/hooks/use-toast.ts            # actionTypes: const → type (eslint)
M artifacts/mockup-sandbox/src/hooks/use-toast.ts           # то же
+ ~210 файлов переформатировано prettier (полный реформат, включая *.md и json)
```

Правки сессии 3 (ворнинги CI/lint + спека User; запушены в `9b195f1`):
M .github/workflows/_.yml (5 шт.) # ubuntu-24.04 пин, gitleaks-action@v3
M lib/api-spec/openapi.yaml # User: +language (enum auto/ru/en), +isAdmin
M lib/api-client-react/src/generated/api.schemas.ts # UserLanguage, поля User (+codegen)
M lib/api-zod/src/generated/{api.ts, types/_} # то же на zod/типы (+types/userLanguage.ts новый)
M artifacts/api-server/src/routes/admin.ts # requireAdmin: any → express Request/Response/NextFunction
M artifacts/inventory-app/src/… (9 файлов) # -24 any: типы User, catch unknown, StatCardProps, # useRef вместо \_timer-хака, onError → err.data?.error
M eslint.config.mjs # fs-heuristics off для build-тулчейна
M package.json # lint: --max-warnings=0
M AGENTS.md # §1/§2.13/§3.5/§4/§5

Правки сессии 4 (ZAP: отчёты/заголовки/rules; запушены в `bc60960` вместе с переименованием AGETS→AGENTS):
M artifacts/api-server/src/app.ts # x-powered-by off, no-store+Permissions-Policy, свой404 с CSP
M .github/workflows/zap.yml # + rules*file_name: .zap/rules.tsv
M .gitignore / .prettierignore # + 4 файла отчётов ZAP
A .zap/rules.tsv (новый) # 90005 IGNORE (Sec-Fetch-\*)
M AGENTS.md # инварианты 16-17, §3.6, §4, §5
(отчёты results.sarif/report*\* остались untracked и намеренно не коммичатся)

Правки сессии 5 (ZAP: убран `-a`; запушены в `35b3739`):
M .github/workflows/zap.yml # - cmd_options: "-a" (источник 4× Info 90005)
M AGENTS.md # §3.6: второй прогон 0/0/0 + ограничение rules.tsv; §5/§6

Правки сессии 6 (ZAP: отключение 10049 → чистый отчёт; zap.yml запушен в `b7f5cc7`):
M .github/workflows/zap.yml # + cmd_options: '-z "-config pscans.pscanner(0)..."'
M AGENTS.md # §3.6: 3-й/4-й прогон и механика -config; §5/§6

Правки сессии 7 (полная схема на пустой БД + развёртывание VPS + скрипт деплоя;
коммит — после подтверждения пользователя):
M lib/db/migrations/0000_shop_price_history.sql # +полный idempotent baseline (11 таблиц)
M artifacts/api-server/tests/migrations.integration.test.mjs # +сценарий пустой БД
A deploy/server-setup.sh # идемпотентный скрипт развёртывания с нуля (RU-промпты)
A deploy/server-update.sh # обновление до последних версий + очистка (образы/apt/journal)
M deploy/docker/README.md # публичные пакеты вместо «private + docker login», раздел про скрипт
A deploy/RUNBOOK.ru.md # полная инструкция для оператора (RU)
M AGENTS.md # §2.22, §3 (baseline + VPS + скрипт), §5, §6 (Docker/GHAS)

Правки сессии 8 (фича «Источники сбора данных» + audit-overrides; коммит — после
подтверждения пользователя):
A lib/db/src/schema/data-sources.ts # таблица data*sources (unique userId+name)
A lib/db/migrations/0001_data_sources.sql # +meta/0001_snapshot.json, journal 0001 (без public.)
M lib/db/src/schema/index.ts # export * from "./data-sources"
M lib/api-spec/openapi.yaml # пути /data-sources{,/search,/{id}} + схемы (+codegen)
M lib/api-client-react/src/generated/api{.ts,.schemas.ts} # хуки use{List,Create,Delete}DataSources, useSearchDataSources
M lib/api-zod/src/generated/\_ # zod-схемы + types/{createDataSourceBody,dataSource,searchDataSourceBody,sourceSearchResult{,Item}}.ts (новые)
A artifacts/api-server/src/services/source-search.ts # SSRF-гард + шаблоны + fetch + экстрактор
A artifacts/api-server/src/routes/data-sources.ts # CRUD + search-прокси (rate-limit 30/мин)
M artifacts/api-server/src/routes/index.ts # + dataSourcesRouter
A artifacts/api-server/tests/source-search.test.mjs # 18 юнит-тестов (injectable fetch/DNS)
M artifacts/api-server/package.json # + test:sources
M package.json # test-цепочка + test:sources
M artifacts/api-server/tests/migrations.integration.test.mjs # 12/16/4/journal=2 + data_sources в легаси
A artifacts/inventory-app/src/components/SourceSearch.tsx # секция в item-detail
M artifacts/inventory-app/src/pages/item-detail.tsx # монтаж <SourceSearch/>
M artifacts/inventory-app/src/i18n/locales/{ru,en}.json # ключи sources.\*
M pnpm-workspace.yaml / pnpm-lock.yaml # +4 overrides (proxy-addr, source-map-js, fast-copy, postcss-selector-parser)
M AGENTS.md # инвариант 23, §3 (фича), §3.1 (audit 06.10), §5, §6 (WSL/Docker)

## 6. Окружение и известные ограничения

- **Docker**: раньше был невозможен локально (без WSL, e2e шёл через `embedded-postgres`);
  затем на рабочей машине работал Docker Desktop. **06.10.2026: WSL не установлен
  (`wsl -l -v` → «Подсистема… не установлена»), Docker Desktop не стартует** — временные
  PostgreSQL-контейнеры локально не поднять. Установка WSL требует `wsl --install` + перезагрузки
  (не выполнять без пользователя). Интеграционные тесты (`test:integration`) гонять в CI
  (job Backup restore с PostgreSQL service) или после восстановления Docker.
  До 06.10.2026 на нём поднимались `postgres:17-alpine` для интеграционных тестов и сборка образов.
- Временные креды тестовой БД: `postgresql://postgres:pw-test-123@127.0.0.1:5433/stockkeeper` (только для тестов, не для прода).
- `forgot-password` без настроенного SMTP/Resend отвечает **503** — это ожидаемо (токен при этом уже создаётся в БД).
- Пароль от реального сервера БД `83.147.243.54` и `DATABASE_URL` пользователь вводит сам как секрет в Replit.
- `websearch` (exa) даёт 403 — для advisory использовать `webfetch` на `github.com/advisories`.
- **GHAS**: репозиторий `fast-iq/StockKeeper` **публичный** (с04.10.2026) → CodeQL и Dependency Review
  работают, их guard `private == false` снят ими же и не мешает; если репозиторий снова станет
  приватным без GHAS — вернуть guard в `codeql.yml`/`dependency-review.yml` (в awg-easy он есть).
- **ZAP-скан**: прогон 1 — High 0 / Medium 1 / Low 2 / Info 5 (фикс: §3.6); прогон 2 после фиксов —
  **High 0 / Medium 0 / Low 0 / Info 5**, из них 4 × Sec-Fetch убраны удалением `cmd_options: "-a"`
  (alpha-правило 90005), остаётся 1 × 10049 ( следствие нашего `no-store`, безвредно).
  Прогон 3 (без `-a`) — 0/0/0 + Info 1; **прогон 4 (с `-config` отключением 10049, `b7f5cc7`) —
  High 0 / Medium 0 / Low 0 / Informational 0, `alerts: []`** (механика: §3.6).
  `rules_file_name: ".zap/rules.tsv"` подключён, но из-за upstream-ограничения
  (`allow_issue_writing: false` → нет `filterReport`) влияет только на exit code — см. §3.6;
  `fail_action` не включать (иначе job упадёт на любом info-алерте), `-I` в `cmd_options` не нужен.
  Отчётный `results.sarif` приходит пустым (`results: []`) — алерты брать из `report_md.md`/`report_json.json`.
- **Gitleaks**: v2 бесплатен для user-аккаунтов; `fast-iq` — User (не Org), лицензия не нужна.
- **`artifacts/mockup-sandbox/src/.generated/mockup-components.ts`** — tracked-файл, который
  перегенерируется при каждом `vite build` mockup-sandbox (и становится «грязным» в git status).
  Исключён из prettier (`.prettierignore`); при чистке diff'а — `git restore`, не коммитить локальную
  перегенерацию без причины.
- **APK (Фаза 2, §3)**: берётся из Actions → workflow «Android APK» → artifact
  `stockkeeper-debug-apk` (не из релизов; релизы настраиваются позже). Подпись debug-стабильная
  (`stockkeeper-debug.p12` в репо) — обновления ставятся поверх без удаления. Сканирование
  штрихкодов — нативный ML Kit-сканер (нужны Google Play Services, иначе ручной ввод);
  WebView `getUserMedia` в APK не используется. Google-вход
  в WebView непроверен (парольный — проверен). Gradle/Java локально нет — сборка только в CI;
  `cap sync` локально возможен.
