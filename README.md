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

Проверка прокрутки, навигации и галерей запускается командой `npm run qa:motion` после сборки. Для охвата трёх движков установите браузеры командой `npx playwright install chromium firefox webkit`.
