# SkillNotes

Сервис личных заметок на Node.js (дипломный проект).

## Стек

-   Node.js, Express
-   MongoDB (`mongodb` driver)
-   Nunjucks, Svelte, EasyMDE
-   `express-session` + `connect-mongo`
-   `bcryptjs`
-   `passport` (Google, GitHub, Facebook OAuth)
-   `pdfkit`, `marked`

## Запуск

``` bash
npm install
npm run build
npm run start
```

Сервер: `http://localhost:3000`

## Переменные окружения (`.env`)

  -----------------------------------------------------------------------
  Переменная                          Описание
  ----------------------------------- -----------------------------------
  `PORT`                              Порт сервера (по умолчанию 3000)

  `MONGODB_URI`                       Строка подключения MongoDB

  `SESSION_SECRET`                    Секрет сессии

  `BASE_URL`                          Базовый URL для OAuth (по умолчанию
                                      `http://localhost:3000`)

  `GOOGLE_CLIENT_ID` /                Google OAuth
  `GOOGLE_CLIENT_SECRET`              

  `GITHUB_CLIENT_ID` /                GitHub OAuth
  `GITHUB_CLIENT_SECRET`              

  -----------------------------------------------------------------------

Для PDF с кириллицей положите шрифт в `assets/DejaVuSans.ttf`.

## Скрипты

-   `npm run start` --- запуск сервера
-   `npm run build` --- сборка клиента (`public/bundle.js`,
    `public/bundle.css`)

## Функциональность

-   Регистрация, вход, выход (`/signup`, `/login`, `/logout`)
-   OAuth: Google, GitHub
-   Заметки: создание, просмотр, редактирование, архивация,
    восстановление, удаление (только архивных)
-   Удаление всех архивных заметок
-   Фильтр по дате: `1month`, `3months`, `alltime`, `archive`
-   Пагинация по 20 записей
-   Поиск по заголовку с подсветкой (C4, C5)
-   Тестовая заметка новому пользователю (C1)
-   Скачивание заметки в PDF (C3)

## Страницы

-   `/` --- вход / регистрация
-   `/dashboard` --- SPA: список заметок, просмотр, редактор

## API

  Метод      Путь                       Описание
  ---------- -------------------------- -------------------------------------
 - `GET`      `/api/notes`               Список (`filter`, `page`, `search`)
 - `POST`     `/api/notes`               Создать
 - `GET`      `/api/notes/:id`           Одна заметка
 - `PUT`      `/api/notes/:id`           Обновить
 - `POST`     `/api/notes/:id/archive`   Архивировать
 - `POST`     `/api/notes/:id/restore`   Восстановить
 - `DELETE`   `/api/notes/:id`           Удалить (только архивную)
 - `DELETE`   `/api/notes/archive/all`   Удалить все архивные
 - `GET`      `/api/notes/:id/pdf`       Скачать PDF

## Безопасность

-   Пароли хранятся как bcrypt-хеши
-   Все действия с заметками --- только для авторизованного пользователя
    и только с его заметками
-   API возвращает `401` без сессии

## Структура

-   `index.js` --- сервер
-   `views/` --- шаблоны Nunjucks
-   `frontend-src/` --- исходники Svelte
-   `public/` --- собранный бандл
-   `assets/` --- шрифт для PDF
