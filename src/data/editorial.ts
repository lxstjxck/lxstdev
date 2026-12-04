interface ProductImage {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
}

interface Product {
  id: string;
  name: string;
  description: string;
  stack: string[];
  link?: { label: string; url: string };
  main?: ProductImage;
  details: ProductImage[];
}

export const products: Product[] = [
  {
    id: 'lxst-overlay',
    name: 'LXST Overlay',
    description: 'Стример и модераторы собирают сцены на общем холсте и выводят их в эфир через OBS.',
    stack: ['React / TypeScript', 'Node.js / Express', 'Socket.IO', 'Prisma / SQLite', 'Vite'],
    link: { label: 'Страница LXST Overlay', url: 'https://lxst.online/overlay' },
    main: {
      src: '/editorial/overlay-editor.webp', width: 1440, height: 880,
      alt: 'Редактор LXST Overlay с двумя текстовыми слоями, холстом OBS и панелью свойств',
      caption: 'Редактор сцены с демонстрационными данными'
    },
    details: [
      {
        src: '/editorial/overlay-canvas.webp', width: 620, height: 350,
        alt: 'Фрагмент холста с выделенным текстовым слоем и ручками трансформации',
        caption: 'Слои на холсте'
      },
      {
        src: '/editorial/overlay-properties.webp', width: 272, height: 360,
        alt: 'Панель настройки положения, размера и прозрачности элемента',
        caption: 'Свойства слоя'
      }
    ]
  },
  {
    id: 'desktop-planner',
    name: 'DesktopPlanner',
    description: 'Задачи, заметки и календарь на рабочем столе Windows. Данные хранятся на устройстве.',
    stack: ['C# / .NET 10', 'WPF', 'MVVM', 'SQLite'],
    link: { label: 'Репозиторий на GitHub', url: 'https://github.com/lxstjxck/DesktopPlanner' },
    main: {
      src: '/editorial/planner-desktop.webp', width: 1250, height: 810,
      alt: 'Шесть виджетов DesktopPlanner, включая задачи, календарь и заметки, на нейтральном фоне',
      caption: 'Виджеты приложения на демонстрационном рабочем столе'
    },
    details: [
      {
        src: '/editorial/planner-week.webp', width: 705, height: 624,
        alt: 'Недельная сетка календаря DesktopPlanner',
        caption: 'Недельный календарь'
      },
      {
        src: '/editorial/planner-tasks.webp', width: 320, height: 236,
        alt: 'Верхняя часть виджета задач с демонстрационной задачей «Спланировать неделю»',
        caption: 'Список задач'
      }
    ]
  }
];


export const services = [
  { title: 'Сайты для бизнеса', description: 'Сайты услуг и каталоги с фильтрами, подбором и расчётом стоимости.' },
  { title: 'Редизайн сайтов', description: 'Обновляю структуру, оформление и мобильную версию действующего сайта.' },
  { title: 'Веб-сервисы', description: 'Личные кабинеты, рабочие интерфейсы, роли и совместная работа.' },
  { title: 'Приложения и автоматизация', description: 'Приложения для Windows и интеграции между сервисами.' },
];
