# AGENTS.md

## Стек и структура

- Node >=24, ESM (`"type": "module"`), TypeScript `NodeNext`. Относительные импорты должны заканчиваться на `.js`.
- Fastify 5 + Mercurius (schema-first GraphQL) + нативный драйвер `mongodb` + Zod. Без Express/Apollo/Mongoose/Jest.
- Поток запуска: `src/server.ts` → `buildApp()` в `src/app.ts` (регистрирует config, security, Mongo, indexes, JWT, Mercurius).
- Доменные модули лежат в `src/modules/<domain>/`: `schema.graphql`, `resolvers.ts`, `service.ts` (фабрика, принимающая `db`/зависимости), `validation.ts` (Zod-схемы + типы `z.infer`).

## Обязательное окружение

- Все команды, связанные с Node-разработкой (установка зависимостей, dev/build, lint, typecheck, тесты, генераторы и т.п.), обязательно выполняются в podman-контейнере: `podman compose exec dev <command>`.
- Если агент уже работает внутри dev-контейнера (например, среда `/workspaces/backend`), команды выполняются напрямую без префикса `podman compose exec dev`.
- Если контейнер недоступен, попробуйте запустить его: `podman compose up -d`. Если запуск завершился ошибкой — приостановите работу и выведите отчёт об ошибке.

## Команды

- `npm run dev` / `npm run build` / `npm start`; `npm run lint`, `npm run typecheck`, `npm test`.
- `npm run keys:generate` один раз перед dev/start: `keys/` в gitignore, но JWT-плагин читает `keys/jwt-*.pem` при старте.
- Разделение unit/integration по имени файла: `*.spec.ts` — unit, `*.test.ts` — integration. `npm test` запускает оба с покрытием; `npm run test:integration` — только `*.test.ts`.
- Один тест: `npx vitest run src/modules/sources/service.spec.ts`.
- Интеграционные тесты идут против реального dev-стека (`podman compose up -d`): MongoDB из `MONGO_TEST_URL` (база `*_test`), NATS/Qdrant — из `NATS_TEST_URL`/`QDRANT_TEST_URL`. Инфраструктура не поднимается тестами; недоступный сервис даёт явную ошибку. Временные RSA-ключи создаёт `src/test-support/app.ts` (`createTestApp`), база `*_test` очищается перед прогоном.
- `npm run build` = `tsc -p tsconfig.build.json` + `scripts/copy-graphql.mjs`. Обычный `tsc` не копирует `.graphql` файлы.

## Соглашения GraphQL / модулей

- `src/graphql/index.ts` автоматически сканирует `src/modules/*/schema.graphql`, но резолверы подключаются вручную. Для каждого нового модуля/типа добавляйте импорты и spreads.
- Резолверы валидируют входные данные через Zod и маппят `ZodError` через `toValidationGraphQLError`; в начале защищённых резолверов вызывайте `requireSourceAccess(context.user)`. Бизнес-логику держите в фабриках `service.ts`.
- Описания/комментарии GraphQL и доменные спецификации — на русском; новые doc-комментарии тоже пишите на русском.
- `specs/` — симлинк на отдельный репозиторий (`../specs`); это источник правды по продукту/домену. Перед изменением поведения читайте соответствующую спецификацию.
- Ручная аутентификация: `npm run token:generate -- --sub user-1 --roles user,admin` (читает `JWT_PRIVATE_KEY_PATH`).
- Индексы Mongo создаются при старте через `src/plugins/indexes.ts` → `src/db/indexes.ts`; индексы для новых коллекций добавляйте туда.

## Синхронизация со спецификациями

Если приходит задача «привести проект в соответствие с последними изменениями в спецификации» (или аналогичная по смыслу):

1. Прочитайте `./specs-ver` — хеш последнего учтённого коммита из репозитория `specs/`.
2. Изучите изменения спецификаций после этого коммита: `git -C specs log --oneline <hash>..HEAD` и соответствующие диффы.
3. Составьте план изменений и согласуйте его с оператором до начала реализации.
4. Реализуйте согласованный план.
5. Обновите `./specs-ver` текущим коммитом репозитория specs: `git -C specs rev-parse HEAD`.

Если `./specs-ver` отсутствует, запросите у оператора базовый коммит; не подставляйте текущий HEAD автоматически.

## Подводные камни

- `.husky/pre-commit` запускает `podman compose exec -T dev npm run typecheck`, затем `npx lint-staged`; коммиты падают, если dev-контейнер не запущен (`podman compose up -d dev`).
- Compose поднимает dev-стек: MongoDB `127.0.0.1:27117`, NATS JetStream `27222` (слушаются все ip хоста - это намеренное расхождение со спецификацией), Qdrant `127.0.0.1:27333`. Внутри dev-контейнера используются имена сервисов (`mongo:27017`, `nats:4222`, `qdrant:6333`); `host.containers.internal` — для других подпроектов. NATS-аккаунты: `app` (dev), `test` (тесты); конфиг — `services/nats/nats-server.conf`.
- Контейнер `dev` запускается через `services/dev/start-dev.sh`: он генерирует настройки opencode, запускает `npm run dev` и opencode web на `http://localhost:${AI_DEV_WEB_PORT:-31201}` (логин `opencode`, пароль — переменная окружения хоста `OPENCODE_PASSWORD`, в контейнер передаётся как `AI_DEV_PASSWORD`). Настройки opencode задаются переменными `AI_DEV_LLM_GATEWAY_URL`, `AI_DEV_LLM_NAMES`, `AI_DEV_LLM_GATEWAY_API_KEY`; OpenAI API backend — `OPENAI_API_*`. Образ описан в `services/dev/Dockerfile`.
- ESLint строже дефолтов: запрещены `any`, требуется явный тип возврата функций, нельзя оставлять floating/misused promises, нужны strict boolean expressions, inline `import type`, запрещён `console`, включены `eqeqeq`, `curly`. Перед завершением используйте `npm run lint -- --fix` (или `npm run lint:fix`).
- Порядок проверок: `npm run lint` → `npm run typecheck` → `npm test`.
