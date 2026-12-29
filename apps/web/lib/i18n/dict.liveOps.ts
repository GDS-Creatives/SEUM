/**
 * D25 — Live operations screen by leg (dashboard/live-operations).
 * Keys are namespaced `liveOps.*`; the sidebar label is keyed by href.
 * Registered into `dictionaries` by the orchestrator (dictionaries.ts).
 */

export const liveOpsEn: Record<string, string> = {
  "nav.items./dashboard/live-operations": "Live Operations",

  "liveOps.title": "Live Operations",
  "liveOps.subtitle":
    "The day's operations by leg — running now, late (pickup time passed and not started), next 2 hours and unassigned. Refreshes automatically every 30 seconds.",
  "liveOps.updated": "Updated {time}",
  "liveOps.refresh": "Refresh",
  "liveOps.refreshing": "Refreshing...",
  "liveOps.dateLabel": "Date",
  "liveOps.loading": "Loading live operations...",
  "liveOps.loadFailed": "Could not load live operations. Showing the last available data.",

  "liveOps.summaryRunning": "Running now",
  "liveOps.summaryLate": "Late",
  "liveOps.summaryNext": "Next 2 hours",
  "liveOps.summaryUnassigned": "Unassigned",
  "liveOps.summaryNotClosed": "Not closed",

  "liveOps.secRunning": "Running now",
  "liveOps.secLate": "Late (not started)",
  "liveOps.secNext": "Next 2 hours",
  "liveOps.secUnassigned": "Unassigned",
  "liveOps.secNotClosed": "Not closed (earlier days)",

  "liveOps.emptyRunning": "No legs are running right now.",
  "liveOps.emptyLate": "No legs are past their pickup time without starting.",
  "liveOps.emptyNext": "No legs start in the next 2 hours.",
  "liveOps.emptyUnassigned": "All legs on this date have a vehicle assigned.",
  "liveOps.emptyNotClosed": "No earlier legs are left open.",

  "liveOps.closeOld": "Close all old legs ({n})",
  "liveOps.closeOldConfirm":
    "Close all old unclosed legs before {date}? This cancels them and frees their buses and drivers.",
  "liveOps.closeReasonLabel": "Reason",
  "liveOps.closeReasonDefault": "Old unclosed legs closed in bulk",
  "liveOps.closeConfirm": "Confirm close",
  "liveOps.closeCancel": "Cancel",
  "liveOps.closing": "Closing...",
  "liveOps.closedNotice": "Closed old legs: {n}",
  "liveOps.closeFailed": "Could not close old legs.",

  "liveOps.late": "Late",
  "liveOps.min": "min",
  "liveOps.notClosed": "Not closed",
  "liveOps.noVehicle": "No vehicle assigned",
  "liveOps.noPosition": "No position yet",
  "liveOps.noDriver": "No driver",
  "liveOps.driver": "Driver",
  "liveOps.secondDriver": "Second driver",
  "liveOps.callDriver": "Call",
  "liveOps.timeLeft": "Time left",
  "liveOps.startsIn": "Starts in",
  "liveOps.partner": "Partner",
  "liveOps.group": "Group",
  "liveOps.pax": "Pax",

  "liveOps.sourceVehicleScreen": "Vehicle screen",
  "liveOps.sourceDriverPhone": "Driver phone",
  "liveOps.sourceUnknown": "Unknown source",

  "liveOps.ageSeconds": "{n}s ago",
  "liveOps.ageMinutes": "{n}m ago",
  "liveOps.ageHours": "{n}h ago",
  "liveOps.ageHoursMinutes": "{n}h {m}m ago",
  "liveOps.hoursMinutes": "{h}h {m}m",
  "liveOps.hours": "{h}h",
  "liveOps.minutes": "{m}m",

  "liveOps.statusScheduled": "Scheduled",
  "liveOps.statusAssigned": "Assigned",
  "liveOps.statusEnRoute": "En route",
  "liveOps.statusAtPickup": "At pickup",
  "liveOps.statusPickedUp": "Picked up",
  "liveOps.statusDelayed": "Delayed",
  "liveOps.statusCompleted": "Completed",
  "liveOps.statusCancelled": "Cancelled",
};

export const liveOpsAr: Record<string, string> = {
  "nav.items./dashboard/live-operations": "التشغيل المباشر",

  "liveOps.title": "التشغيل المباشر",
  "liveOps.subtitle":
    "عمليات اليوم حسب المرحلة — الجاري الآن، المتأخرة (تجاوزت وقت الالتقاء ولم تبدأ)، خلال ساعتين، وغير المعيّن. يتم التحديث تلقائياً كل 30 ثانية.",
  "liveOps.updated": "آخر تحديث {time}",
  "liveOps.refresh": "تحديث",
  "liveOps.refreshing": "جارٍ التحديث...",
  "liveOps.dateLabel": "التاريخ",
  "liveOps.loading": "جارٍ تحميل التشغيل المباشر...",
  "liveOps.loadFailed": "تعذّر تحميل التشغيل المباشر. يتم عرض آخر البيانات المتاحة.",

  "liveOps.summaryRunning": "الجاري الآن",
  "liveOps.summaryLate": "متأخرة",
  "liveOps.summaryNext": "خلال ساعتين",
  "liveOps.summaryUnassigned": "غير معيّنة",
  "liveOps.summaryNotClosed": "غير مغلقة",

  "liveOps.secRunning": "الجاري الآن",
  "liveOps.secLate": "متأخرة (لم تبدأ)",
  "liveOps.secNext": "خلال ساعتين",
  "liveOps.secUnassigned": "غير معيّنة",
  "liveOps.secNotClosed": "غير مغلقة (أيام سابقة)",

  "liveOps.emptyRunning": "لا توجد مراحل جارية الآن.",
  "liveOps.emptyLate": "لا توجد مراحل تجاوزت وقت الالتقاء دون أن تبدأ.",
  "liveOps.emptyNext": "لا توجد مراحل تبدأ خلال الساعتين القادمتين.",
  "liveOps.emptyUnassigned": "جميع مراحل هذا التاريخ لديها حافلة معيّنة.",
  "liveOps.emptyNotClosed": "لا توجد مراحل سابقة ما زالت مفتوحة.",

  "liveOps.closeOld": "إغلاق جميع المراحل القديمة ({n})",
  "liveOps.closeOldConfirm":
    "إغلاق جميع المراحل القديمة غير المغلقة قبل {date}؟ سيؤدي ذلك إلى إلغائها وتحرير حافلاتها وسائقيها.",
  "liveOps.closeReasonLabel": "السبب",
  "liveOps.closeReasonDefault": "تم إغلاق المراحل القديمة غير المغلقة بشكل جماعي",
  "liveOps.closeConfirm": "تأكيد الإغلاق",
  "liveOps.closeCancel": "إلغاء",
  "liveOps.closing": "جارٍ الإغلاق...",
  "liveOps.closedNotice": "تم إغلاق المراحل القديمة: {n}",
  "liveOps.closeFailed": "تعذّر إغلاق المراحل القديمة.",

  "liveOps.late": "متأخرة",
  "liveOps.min": "دقيقة",
  "liveOps.notClosed": "غير مغلقة",
  "liveOps.noVehicle": "لم تُعيَّن حافلة",
  "liveOps.noPosition": "لا يوجد موقع بعد",
  "liveOps.noDriver": "لا يوجد سائق",
  "liveOps.driver": "السائق",
  "liveOps.secondDriver": "السائق الثاني",
  "liveOps.callDriver": "اتصال",
  "liveOps.timeLeft": "الوقت المتبقي",
  "liveOps.startsIn": "يبدأ بعد",
  "liveOps.partner": "شريك",
  "liveOps.group": "المجموعة",
  "liveOps.pax": "الركاب",

  "liveOps.sourceVehicleScreen": "شاشة المركبة",
  "liveOps.sourceDriverPhone": "هاتف السائق",
  "liveOps.sourceUnknown": "مصدر غير معروف",

  "liveOps.ageSeconds": "قبل {n} ث",
  "liveOps.ageMinutes": "قبل {n} د",
  "liveOps.ageHours": "قبل {n} س",
  "liveOps.ageHoursMinutes": "قبل {n} س {m} د",
  "liveOps.hoursMinutes": "{h} س {m} د",
  "liveOps.hours": "{h} س",
  "liveOps.minutes": "{m} د",

  "liveOps.statusScheduled": "مجدولة",
  "liveOps.statusAssigned": "معيّنة",
  "liveOps.statusEnRoute": "في الطريق",
  "liveOps.statusAtPickup": "عند نقطة الالتقاء",
  "liveOps.statusPickedUp": "تم الالتقاط",
  "liveOps.statusDelayed": "متأخرة",
  "liveOps.statusCompleted": "مكتملة",
  "liveOps.statusCancelled": "ملغاة",
};
