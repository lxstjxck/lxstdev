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
  status: string;
  description: string;
  features: string[];
  link?: { label: string; url: string };
  main?: ProductImage;
  details: ProductImage[];
}

export const products: Product[] = [
  {
    id: 'lxst-overlay',
    name: 'LXST Overlay',
    status: 'Веб-платформа · редактор 0.1.10',
    description: 'Редактор интерактивных сцен для трансляций. Стример и модераторы собирают оверлей на общем холсте, а OBS выводит сцену в эфир через браузерный источник.',
    features: ['Редактор сцен и слоёв', 'Интеграции с Twitch и OBS', 'Роли модераторов', 'Обновление сцен в реальном времени'],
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
    status: 'Приложение Windows · релиз 1.0.2',
    description: 'Задачи, заметки и календарь в отдельных виджетах рабочего стола Windows. Виджеты можно разместить по своему распорядку, а данные сохраняются локально.',
    features: ['Списки задач и заметки', 'Недельный календарь', 'Трекер дней', 'Настройка расположения виджетов'],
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

const example = (slug: string, label: string) => ({ href: '#project-' + slug, label });
const overlay = { href: '#lxst-overlay', label: 'LXST Overlay' };
const planner = { href: '#desktop-planner', label: 'DesktopPlanner' };

export const services = [
  {
    title: 'Разработка сайтов для бизнеса',
    description: 'Проектирую структуру, дизайн и страницы услуг. Посетитель может изучить предложение, посмотреть примеры и найти нужный раздел.',
    examples: [example('rovnye-ruki-demo', 'Ровные руки'), example('russkie-bani-demo', 'Русские бани')]
  },
  {
    title: 'Редизайн существующих сайтов',
    description: 'Пересобираю навигацию, визуальную систему и мобильную версию, сохраняя нужный контент и пользовательские сценарии.',
    examples: []
  },
  {
    title: 'Каталоги и интерактивные калькуляторы',
    description: 'Добавляю фильтры, подбор по параметрам и расчёт по заданным правилам. Посетитель видит результат по мере выбора.',
    examples: [example('savva-studio-demo', 'Savva Studio'), example('diligent-auto-demo', 'Diligent Autogroup')]
  },
  {
    title: 'Веб-приложения и сервисы',
    description: 'Создаю интерфейсы с ролями, рабочими областями и обновлением данных в реальном времени.',
    examples: [overlay]
  },
  {
    title: 'Приложения для Windows',
    description: 'Разрабатываю нативные приложения и виджеты с локальным хранением данных и интеграцией с рабочим столом.',
    examples: [planner]
  },
  {
    title: 'Индивидуальная программная разработка',
    description: 'Проектирую инструменты для конкретного рабочего процесса, включая специализированные редакторы, сценарии и панели управления.',
    examples: [overlay, planner]
  },
  {
    title: 'Интеграции и автоматизация',
    description: 'Связываю системы через API и события, чтобы данные и действия передавались между сервисами автоматически.',
    examples: [overlay]
  }
];
