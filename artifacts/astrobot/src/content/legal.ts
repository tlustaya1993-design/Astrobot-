/** Реквизиты продавца для оферты и политики. Адрес регистрации ИП в открытой выписке ЕГРИП не печатается. */
export const SELLER_ADDRESS = "г. Санкт-Петербург";

export const SELLER = {
  name: "Индивидуальный предприниматель Тлустая Анна Юрьевна",
  shortName: "ИП Тлустая Анна Юрьевна",
  inn: "561019475202",
  ogrnip: "324784700294254",
  registeredOn: "12 сентября 2024",
  email: "AstroBot7244@yandex.ru",
  site: "https://astroai.site",
  tax: "УСН «доходы», НДС не облагается",
} as const;

export const LEGAL_EDITION = "9 декабря 2026";

/** Версия согласия, которую пишем в профиль при галочке. */
export const CONSENT_VERSION = "2026-12-09";

export const PACKAGES = [
  { title: "Старт", requests: 10, price: "349 ₽" },
  { title: "Стандарт", requests: 30, price: "799 ₽" },
  { title: "Про", requests: 50, price: "1 149 ₽" },
  { title: "Макс", requests: 100, price: "1 799 ₽" },
] as const;
