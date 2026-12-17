export type { Lang } from "./dictionaries";
export {
  LANG_STORAGE_KEY,
  dictionaries,
  translate,
  navSectionLabel,
  navItemLabel,
  localizedRoleLabel,
} from "./dictionaries";
export { LanguageProvider, useLanguage } from "./LanguageContext";
export { localeOf, formatDate, formatDateTime, formatNumber, formatCurrency } from "./format";

// Dictionary batches are registered once in dictionaries.ts, so importing this
// barrel and importing `dictionaries` directly always resolve the same strings.
export { batchAEn, batchAAr } from "./dict.batchA";
export { batchBEn, batchBAr } from "./dict.batchB";
export { batchDEn, batchDAr } from "./dict.batchD";
export { routesEn, routesAr } from "./dict.routes";
export { recurringEn, recurringAr } from "./dict.recurring";
export { tripsEn, tripsAr } from "./dict.trips";
export { opsEn, opsAr } from "./dict.ops";
export { companiesEn, companiesAr } from "./dict.companies";
export { financeEn, financeAr } from "./dict.finance";
export { driversEn, driversAr, maintenanceEn, maintenanceAr } from "./dict.drivers";
export { hrEn, hrAr } from "./dict.hr";
export { bookingsEn, bookingsAr, customersEn, customersAr } from "./dict.bookings";
export { adminEn, adminAr, homeEn, homeAr, authEn, authAr } from "./dict.admin";
export { bookingsImportEn, bookingsImportAr, miscEn, miscAr } from "./dict.misc";
export { settingsEn, settingsAr } from "./dict.settings";
export { agentEn, agentAr } from "./dict.agent";
