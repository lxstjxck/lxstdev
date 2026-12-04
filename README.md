# LXST Dev

Статическое портфолио независимой цифровой разработки. [Публичный сайт](https://dev.lxst.online/)

Для сборки нужен Node.js 22.23.4+ или 24 LTS.

~~~sh
npm ci
npm run check
npm run build
npx playwright install chromium
npm run qa
~~~

Публичный каталог читается из `src/data/projects.json`. Изображения хранятся в `public/work` и `public/editorial`. Подтверждённый контакт задаётся в `src/data/contact.json`. При пустых полях блок контактов не отображается. Локальные команды пополнения каталога требуют закрытых исходных данных владельца.

Веб-корень — содержимое `dist`. `npm run qa` проверяет сборку и сохраняет локальный ZIP. Основные правила оформления описаны в [DESIGN.md](DESIGN.md).

Проверка сцен, навигации и галерей запускается командой `npm run qa:g59` после сборки. Для охвата трёх движков установите браузеры командой `npx playwright install chromium firefox webkit`.

## Контактная система

Astro собирает статический интерфейс. Отдельный Python 3.12 API принимает заявки в SQLite, а worker доставляет их по SMTP с STARTTLS. `npm run qa:g59` требует локальный Python для изолированного API-стенда. Серверные тесты запускаются командой `python -m unittest discover -s server/contact/tests -v`. [Настройка, защита данных и откат](docs/contact-deployment.md).
