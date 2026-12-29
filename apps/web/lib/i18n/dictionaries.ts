/**
 * SEUM bilingual dictionaries — Modern Standard Arabic (Saudi business usage)
 * + English. Flat keys so pages and workers can add namespaced entries
 * (e.g. `trips.new.title`) without touching this file's structure.
 *
 * Conventions (keep Arabic authentic):
 * - MSA vocabulary used across Saudi transport/ERP: رحلة، مسار، حافلة،
 *   سائق، حجز، فاتورة، مصروفات، قيود اليومية، مسير الرواتب، قطع الغيار.
 * - Western digits stay (Saudi business standard) — see format.ts which uses
 *   `ar-SA-u-nu-latn` so month/day names are Arabic but digits are 0-9.
 * - Never translate proper nouns, codes, plate numbers, or references.
 */

export type Lang = "en" | "ar";

export const LANG_STORAGE_KEY = "seum-lang";

// Registered here — not in index.ts — so every consumer of `dictionaries`,
// including Node scripts and tests that never load React, sees the full set.
import { batchAEn, batchAAr } from "./dict.batchA";
import { batchBEn, batchBAr } from "./dict.batchB";
import { batchDEn, batchDAr } from "./dict.batchD";
import { routesEn, routesAr } from "./dict.routes";
import { recurringEn, recurringAr } from "./dict.recurring";
import { tripsEn, tripsAr } from "./dict.trips";
import { opsEn, opsAr } from "./dict.ops";
import { companiesEn, companiesAr } from "./dict.companies";
import { financeEn, financeAr } from "./dict.finance";
import { driversEn, driversAr, maintenanceEn, maintenanceAr } from "./dict.drivers";
import { hrEn, hrAr } from "./dict.hr";
import { bookingsEn, bookingsAr, customersEn, customersAr } from "./dict.bookings";
import { adminEn, adminAr, homeEn, homeAr, authEn, authAr } from "./dict.admin";
import { bookingsImportEn, bookingsImportAr, miscEn, miscAr } from "./dict.misc";
import { settingsEn, settingsAr } from "./dict.settings";
import { partnersEn, partnersAr } from "./dict.partners";
import { agentEn, agentAr } from "./dict.agent";
import { liveOpsEn, liveOpsAr } from "./dict.liveOps";
import { vehicleCheckEn, vehicleCheckAr } from "./dict.vehicleCheck";
import { dispatchBoardEn, dispatchBoardAr } from "./dict.dispatchBoard";
import { tripDetailsEn, tripDetailsAr } from "./dict.tripDetails";
import { legDocumentsEn, legDocumentsAr } from "./dict.legDocuments";
import { assignmentChangesEn, assignmentChangesAr } from "./dict.assignmentChanges";

const en: Record<string, string> = {
  // ─── Sidebar sections ───
  "nav.sections.overview": "Overview",
  "nav.sections.platform": "Platform",
  "nav.sections.operations": "Operations",
  "nav.sections.fleet": "Fleet & Maintenance",
  "nav.sections.tracking": "Live Tracking",
  "nav.sections.bookings": "Bookings & Customers",
  "nav.sections.workforce": "Drivers & Workforce",
  "nav.sections.hr": "HR",
  "nav.sections.finance": "Finance",
  "nav.sections.company": "Company",
  "nav.sections.account": "Account",

  // ─── Sidebar items (keyed by href) ───
  "nav.items./dashboard": "Platform Dashboard",
  "nav.items./dashboard/company": "Dashboard",
  "nav.items./dashboard/operations": "Operations Dashboard",
  "nav.items./dashboard/vehicle": "Vehicle Screen",
  "nav.items./dashboard/companies": "Companies",
  "nav.items./dashboard/subscriptions": "Subscriptions",
  "nav.items./dashboard/plans": "Plans",
  "nav.items./dashboard/archived": "Archived",
  "nav.items./dashboard/trips": "Trips",
  "nav.items./dashboard/trips/import": "Import Trips",
  "nav.items./dashboard/trips/calendar": "Trip Calendar",
  "nav.items./dashboard/trips/reports": "Trip Reports",
  "nav.items./dashboard/recurring-trips": "Recurring Trips",
  "nav.items./dashboard/schedules": "Schedules",
  "nav.items./dashboard/routes": "Routes",
  "nav.items./dashboard/monitoring": "Monitoring",
  "nav.items./dashboard/delays": "Delays",
  "nav.items./dashboard/fleet": "Fleet",
  "nav.items./dashboard/fleet/vehicles": "Vehicles",
  "nav.items./dashboard/fleet/documents": "Documents",
  "nav.items./dashboard/fleet/readiness": "Readiness",
  "nav.items./dashboard/fleet/fuel": "Fuel Logs",
  "nav.items./dashboard/fleet/fuel/analytics": "Fuel Analytics",
  "nav.items./dashboard/fleet/assignments": "Assignments",
  "nav.items./dashboard/fleet/assignments/calendar": "Assignment Calendar",
  "nav.items./dashboard/fleet/analytics": "Fleet Analytics",
  "nav.items./dashboard/maintenance": "Maintenance",
  "nav.items./dashboard/maintenance/breakdowns": "Breakdowns",
  "nav.items./dashboard/maintenance/parts": "Spare Parts",
  "nav.items./dashboard/maintenance/workshops": "Workshops",
  "nav.items./dashboard/maintenance/costs": "Cost Tracking",
  "nav.items./dashboard/live-trips": "Live Trips",
  "nav.items./dashboard/geofencing": "Geofencing",
  "nav.items./dashboard/speed": "Speed Monitor",
  "nav.items./dashboard/fleet/speed": "Speed Monitor",
  "nav.items./dashboard/bookings/dashboard": "Booking Dashboard",
  "nav.items./dashboard/bookings": "Bookings",
  "nav.items./dashboard/bookings/new": "New Booking",
  "nav.items./dashboard/bookings/import": "Import Bookings",
  "nav.items./dashboard/bookings/waitlist": "Waitlist",
  "nav.items./dashboard/customers": "Customers",
  "nav.items./dashboard/drivers": "Drivers",
  "nav.items./dashboard/drivers/attendance": "Driver Attendance",
  "nav.items./dashboard/drivers/leaves": "Driver Leaves",
  "nav.items./dashboard/drivers/violations": "Driver Violations",
  "nav.items./dashboard/drivers/scores": "Driver Scores",
  "nav.items./dashboard/drivers/payroll": "Driver Payroll",
  "nav.items./dashboard/hr/employees": "Employees",
  "nav.items./dashboard/hr/attendance": "HR Attendance",
  "nav.items./dashboard/hr/payroll": "HR Payroll",
  "nav.items./dashboard/hr/leaves": "HR Leaves",
  "nav.items./dashboard/accounts": "Chart of Accounts",
  "nav.items./dashboard/accounting/journal-entries": "Journal Entries",
  "nav.items./dashboard/accounting/invoices": "Invoices",
  "nav.items./dashboard/accounting/expenses": "Expenses",
  "nav.items./dashboard/accounting/trip-profitability": "Trip Profitability",
  "nav.items./dashboard/accounting/reports": "Financial Reports",
  "nav.items./dashboard/accounting/payroll": "Payroll Batches",
  "nav.items./dashboard/accounting/bank-accounts": "Bank Accounts",
  "nav.items./dashboard/users": "Users",
  "nav.items./dashboard/communications": "Communications",
  "nav.items./dashboard/audit-logs": "Audit Logs",
  "nav.items./dashboard/notifications": "Notifications",

  // ─── Roles ───
  "roles.super_admin": "Super Admin",
  "roles.company_admin": "Company Admin",
  "roles.operations_manager": "Operations Manager",
  "roles.fleet_manager": "Fleet Manager",
  "roles.hr_manager": "HR Manager",
  "roles.finance_accountant": "Finance Accountant",
  "roles.monitoring_control": "Monitoring",
  "roles.customer_service": "Customer Service",
  "roles.maintenance_workshop": "Maintenance",
  "roles.executive": "Executive",
  "roles.driver": "Driver",
  "roles.employee": "Employee",

  // ─── Shell (topbar / sidebar / dropdowns) ───
  "shell.notifications": "Notifications",
  "shell.markAllRead": "Mark all read",
  "shell.noNewNotifications": "No new notifications",
  "shell.openNotificationCenter": "Open notification center",
  "shell.signOut": "Sign Out",
  "shell.profile": "Profile",
  "shell.needHelp": "Need Help?",
  "shell.supportDesc": "Contact our support team for assistance",
  "shell.contactSupport": "Contact Support",
  "shell.closeHelp": "Close",
  "shell.showHelp": "Show help",
  "shell.collapseSidebar": "Collapse sidebar",
  "shell.expandSidebar": "Expand sidebar",
  "shell.toggleTheme": "Toggle theme",
  "shell.switchToArabic": "Switch to Arabic",
  "shell.switchToEnglish": "Switch to English",
  "shell.menu": "Menu",
  "shell.close": "Close",

  // ─── Common actions & labels ───
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.edit": "Edit",
  "common.add": "Add",
  "common.create": "Create",
  "common.update": "Update",
  "common.search": "Search",
  "common.filter": "Filter",
  "common.export": "Export",
  "common.download": "Download",
  "common.upload": "Upload",
  "common.actions": "Actions",
  "common.status": "Status",
  "common.date": "Date",
  "common.time": "Time",
  "common.view": "View",
  "common.back": "Back",
  "common.close": "Close",
  "common.submit": "Submit",
  "common.approve": "Approve",
  "common.reject": "Reject",
  "common.confirm": "Confirm",
  "common.loading": "Loading...",
  "common.saving": "Saving...",
  "common.noData": "No data",
  "common.noResults": "No results found",
  "common.total": "Total",
  "common.details": "Details",
  "common.settings": "Settings",
  "common.name": "Name",
  "common.email": "Email",
  "common.phone": "Phone",
  "common.address": "Address",
  "common.description": "Description",
  "common.notes": "Notes",
  "common.from": "From",
  "common.to": "To",
  "common.active": "Active",
  "common.inactive": "Inactive",
  "common.yes": "Yes",
  "common.no": "No",
  "common.all": "All",
  "common.today": "Today",
  "common.show": "Show",
  "common.hide": "Hide",
  "common.refresh": "Refresh",
  "common.print": "Print",
  "common.language": "Language",

  // ─── Auth pages ───
  "auth.signIn": "Sign In",
  "auth.signingIn": "Signing in...",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.forgotPassword": "Forgot password?",
  "auth.welcomeBack": "Welcome back",
  "auth.signInSubtitle": "Sign in to your SEUM account",
  "auth.invalidCredentials": "Invalid email or password",
  "auth.networkError": "Network error. Please try again.",
};

const ar: Record<string, string> = {
  // ─── أقسام القائمة الجانبية ───
  "nav.sections.overview": "نظرة عامة",
  "nav.sections.platform": "المنصة",
  "nav.sections.operations": "التشغيل",
  "nav.sections.fleet": "الأسطول والصيانة",
  "nav.sections.tracking": "التتبع المباشر",
  "nav.sections.bookings": "الحجوزات والعملاء",
  "nav.sections.workforce": "السائقون والقوى العاملة",
  "nav.sections.hr": "الموارد البشرية",
  "nav.sections.finance": "المالية",
  "nav.sections.company": "الشركة",
  "nav.sections.account": "الحساب",

  // ─── عناصر القائمة (حسب الرابط) ───
  "nav.items./dashboard": "لوحة المنصة",
  "nav.items./dashboard/company": "لوحة التحكم",
  "nav.items./dashboard/operations": "لوحة التشغيل",
  "nav.items./dashboard/vehicle": "شاشة المركبة",
  "nav.items./dashboard/companies": "الشركات",
  "nav.items./dashboard/subscriptions": "الاشتراكات",
  "nav.items./dashboard/plans": "الباقات",
  "nav.items./dashboard/archived": "الأرشيف",
  "nav.items./dashboard/trips": "الرحلات",
  "nav.items./dashboard/trips/import": "استيراد الرحلات",
  "nav.items./dashboard/trips/calendar": "تقويم الرحلات",
  "nav.items./dashboard/trips/reports": "تقارير الرحلات",
  "nav.items./dashboard/recurring-trips": "الرحلات المتكررة",
  "nav.items./dashboard/schedules": "الجداول",
  "nav.items./dashboard/routes": "المسارات",
  "nav.items./dashboard/monitoring": "المراقبة",
  "nav.items./dashboard/delays": "التأخيرات",
  "nav.items./dashboard/fleet": "الأسطول",
  "nav.items./dashboard/fleet/vehicles": "الحافلات",
  "nav.items./dashboard/fleet/documents": "المستندات",
  "nav.items./dashboard/fleet/readiness": "الجاهزية",
  "nav.items./dashboard/fleet/fuel": "سجلات الوقود",
  "nav.items./dashboard/fleet/fuel/analytics": "تحليلات الوقود",
  "nav.items./dashboard/fleet/assignments": "التعيينات",
  "nav.items./dashboard/fleet/assignments/calendar": "تقويم التعيينات",
  "nav.items./dashboard/fleet/analytics": "تحليلات الأسطول",
  "nav.items./dashboard/maintenance": "الصيانة",
  "nav.items./dashboard/maintenance/breakdowns": "الأعطال",
  "nav.items./dashboard/maintenance/parts": "قطع الغيار",
  "nav.items./dashboard/maintenance/workshops": "الورش",
  "nav.items./dashboard/maintenance/costs": "تتبع التكاليف",
  "nav.items./dashboard/live-trips": "الرحلات المباشرة",
  "nav.items./dashboard/geofencing": "النطاقات الجغرافية",
  "nav.items./dashboard/speed": "مراقبة السرعة",
  "nav.items./dashboard/fleet/speed": "مراقبة السرعة",
  "nav.items./dashboard/bookings/dashboard": "لوحة الحجوزات",
  "nav.items./dashboard/bookings": "الحجوزات",
  "nav.items./dashboard/bookings/new": "حجز جديد",
  "nav.items./dashboard/bookings/import": "استيراد الحجوزات",
  "nav.items./dashboard/bookings/waitlist": "قائمة الانتظار",
  "nav.items./dashboard/customers": "العملاء",
  "nav.items./dashboard/drivers": "السائقون",
  "nav.items./dashboard/drivers/attendance": "حضور السائقين",
  "nav.items./dashboard/drivers/leaves": "إجازات السائقين",
  "nav.items./dashboard/drivers/violations": "مخالفات السائقين",
  "nav.items./dashboard/drivers/scores": "تقييم السائقين",
  "nav.items./dashboard/drivers/payroll": "رواتب السائقين",
  "nav.items./dashboard/hr/employees": "الموظفون",
  "nav.items./dashboard/hr/attendance": "الحضور",
  "nav.items./dashboard/hr/payroll": "الرواتب",
  "nav.items./dashboard/hr/leaves": "الإجازات",
  "nav.items./dashboard/accounts": "دليل الحسابات",
  "nav.items./dashboard/accounting/journal-entries": "قيود اليومية",
  "nav.items./dashboard/accounting/invoices": "الفواتير",
  "nav.items./dashboard/accounting/expenses": "المصروفات",
  "nav.items./dashboard/accounting/trip-profitability": "ربحية الرحلات",
  "nav.items./dashboard/accounting/reports": "التقارير المالية",
  "nav.items./dashboard/accounting/payroll": "مسيرات الرواتب",
  "nav.items./dashboard/accounting/bank-accounts": "الحسابات البنكية",
  "nav.items./dashboard/users": "المستخدمون",
  "nav.items./dashboard/communications": "الاتصالات",
  "nav.items./dashboard/audit-logs": "سجل التدقيق",
  "nav.items./dashboard/notifications": "الإشعارات",

  // ─── الأدوار ───
  "roles.super_admin": "مدير النظام",
  "roles.company_admin": "مدير الشركة",
  "roles.operations_manager": "مدير التشغيل",
  "roles.fleet_manager": "مدير الأسطول",
  "roles.hr_manager": "مدير الموارد البشرية",
  "roles.finance_accountant": "المحاسب المالي",
  "roles.monitoring_control": "مشرف المراقبة",
  "roles.customer_service": "خدمة العملاء",
  "roles.maintenance_workshop": "مشرف الورشة",
  "roles.executive": "مدير تنفيذي",
  "roles.driver": "سائق",
  "roles.employee": "موظف",

  // ─── الشريط العلوي والقائمة ───
  "shell.notifications": "الإشعارات",
  "shell.markAllRead": "تعيين الكل كمقروء",
  "shell.noNewNotifications": "لا توجد إشعارات جديدة",
  "shell.openNotificationCenter": "فتح مركز الإشعارات",
  "shell.signOut": "تسجيل الخروج",
  "shell.profile": "الملف الشخصي",
  "shell.needHelp": "تحتاج مساعدة؟",
  "shell.supportDesc": "تواصل مع فريق الدعم للمساعدة",
  "shell.contactSupport": "اتصل بالدعم",
  "shell.closeHelp": "إغلاق",
  "shell.showHelp": "إظهار المساعدة",
  "shell.collapseSidebar": "طي القائمة الجانبية",
  "shell.expandSidebar": "توسيع القائمة الجانبية",
  "shell.toggleTheme": "تبديل المظهر",
  "shell.switchToArabic": "التبديل إلى العربية",
  "shell.switchToEnglish": "التبديل إلى الإنجليزية",
  "shell.menu": "القائمة",
  "shell.close": "إغلاق",

  // ─── إجراءات وتسميات شائعة ───
  "common.save": "حفظ",
  "common.cancel": "إلغاء",
  "common.delete": "حذف",
  "common.edit": "تعديل",
  "common.add": "إضافة",
  "common.create": "إنشاء",
  "common.update": "تحديث",
  "common.search": "بحث",
  "common.filter": "تصفية",
  "common.export": "تصدير",
  "common.download": "تنزيل",
  "common.upload": "رفع",
  "common.actions": "إجراءات",
  "common.status": "الحالة",
  "common.date": "التاريخ",
  "common.time": "الوقت",
  "common.view": "عرض",
  "common.back": "رجوع",
  "common.close": "إغلاق",
  "common.submit": "إرسال",
  "common.approve": "اعتماد",
  "common.reject": "رفض",
  "common.confirm": "تأكيد",
  "common.loading": "جارٍ التحميل…",
  "common.saving": "جارٍ الحفظ…",
  "common.noData": "لا توجد بيانات",
  "common.noResults": "لا توجد نتائج",
  "common.total": "الإجمالي",
  "common.details": "التفاصيل",
  "common.settings": "الإعدادات",
  "common.name": "الاسم",
  "common.email": "البريد الإلكتروني",
  "common.phone": "الجوال",
  "common.address": "العنوان",
  "common.description": "الوصف",
  "common.notes": "ملاحظات",
  "common.from": "من",
  "common.to": "إلى",
  "common.active": "نشط",
  "common.inactive": "غير نشط",
  "common.yes": "نعم",
  "common.no": "لا",
  "common.all": "الكل",
  "common.today": "اليوم",
  "common.show": "إظهار",
  "common.hide": "إخفاء",
  "common.refresh": "تحديث",
  "common.print": "طباعة",
  "common.language": "اللغة",

  // ─── صفحات الدخول ───
  "auth.signIn": "تسجيل الدخول",
  "auth.signingIn": "جارٍ تسجيل الدخول…",
  "auth.email": "البريد الإلكتروني",
  "auth.password": "كلمة المرور",
  "auth.forgotPassword": "نسيت كلمة المرور؟",
  "auth.welcomeBack": "مرحباً بعودتك",
  "auth.signInSubtitle": "سجّل الدخول إلى حساب سيوم الخاص بك",
  "auth.invalidCredentials": "البريد الإلكتروني أو كلمة المرور غير صحيحة",
  "auth.networkError": "خطأ في الشبكة. حاول مرة أخرى.",
};

export const dictionaries: Record<Lang, Record<string, string>> = { en, ar };

// Single registration point. Order only matters if two files define the same
// key; later batches intentionally win.
for (const [english, arabic] of [
  [batchAEn, batchAAr],
  [batchBEn, batchBAr],
  [batchDEn, batchDAr],
  [routesEn, routesAr],
  [recurringEn, recurringAr],
  [tripsEn, tripsAr],
  [opsEn, opsAr],
  [companiesEn, companiesAr],
  [financeEn, financeAr],
  [driversEn, driversAr],
  [maintenanceEn, maintenanceAr],
  [hrEn, hrAr],
  [bookingsEn, bookingsAr],
  [customersEn, customersAr],
  [adminEn, adminAr],
  [homeEn, homeAr],
  [authEn, authAr],
  [bookingsImportEn, bookingsImportAr],
  [miscEn, miscAr],
  [settingsEn, settingsAr],
  [partnersEn, partnersAr],
  [agentEn, agentAr],
  [liveOpsEn, liveOpsAr],
  [vehicleCheckEn, vehicleCheckAr],
  [dispatchBoardEn, dispatchBoardAr],
  [tripDetailsEn, tripDetailsAr],
  [legDocumentsEn, legDocumentsAr],
  [assignmentChangesEn, assignmentChangesAr],
] as Array<[Record<string, string>, Record<string, string>]>) {
  Object.assign(dictionaries.en, english);
  Object.assign(dictionaries.ar, arabic);
}

/** Dot-key lookup with English fallback, then the key itself. Never throws. */
export function translate(lang: Lang, key: string): string {
  return dictionaries[lang][key] ?? dictionaries.en[key] ?? key;
}

/** Sidebar section label — falls back to the English label from access.ts. */
export function navSectionLabel(sectionKey: string, fallback: string, lang: Lang): string {
  if (lang === "en") return fallback;
  return dictionaries.ar[`nav.sections.${sectionKey}`] ?? fallback;
}

/** Sidebar item label — keyed by href so access.ts needs no changes. */
export function navItemLabel(href: string, fallback: string, lang: Lang): string {
  if (lang === "en") return fallback;
  return dictionaries.ar[`nav.items.${href}`] ?? fallback;
}

/** Localized role display name. */
export function localizedRoleLabel(role: string, lang: Lang): string {
  if (lang === "en") return role;
  return dictionaries.ar[`roles.${role}`] ?? role;
}
