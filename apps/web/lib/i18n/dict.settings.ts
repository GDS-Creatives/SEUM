/**
 * Company settings — trip rules.
 *
 * Keys are namespaced `settings.trip.*`. The values drive pickup time,
 * vehicle suggestions and driver checks, so labels must name the unit.
 */

export const settingsEn: Record<string, string> = {
  "settings.trip.title": "Trip rules",
  "settings.trip.subtitle": "Company-wide rules used by dispatch, pickup times and driver checks.",
  "settings.trip.loadFailed": "Could not load settings.",
  "settings.trip.saveFailed": "Could not save settings.",
  "settings.trip.saved": "Trip rules saved.",
  "settings.trip.saving": "Saving...",
  "settings.trip.save": "Save changes",
  "settings.trip.reload": "Reload",

  "settings.trip.airportBuffers.title": "Airport exit buffers",
  "settings.trip.airportBuffers.hint": "Minutes from landing to pickup for arrival legs.",
  "settings.trip.jed": "JED - Jeddah",
  "settings.trip.med": "MED - Madinah",
  "settings.trip.otherAirports": "Other airports",

  "settings.trip.checkIn.title": "Airport check-in",
  "settings.trip.checkIn.hint": "Minutes before take-off for departure legs.",
  "settings.trip.international": "International",
  "settings.trip.domestic": "Domestic",

  "settings.trip.seats.title": "Usable seats per vehicle",
  "settings.trip.seats.hint": "Used to suggest vehicles and to check seat capacity.",
  "settings.trip.vehicle.bus": "Bus",
  "settings.trip.vehicle.coaster": "Coaster",
  "settings.trip.vehicle.hiace": "Hiace",
  "settings.trip.vehicle.staria": "Staria",
  "settings.trip.vehicle.gmc": "GMC",
  "settings.trip.vehicle.sedan": "Sedan",

  "settings.trip.limits.title": "Operations limits",
  "settings.trip.limits.hint": "Applied to leg start, driving time and document alerts.",
  "settings.trip.legStartWindow": "Leg start window (minutes)",
  "settings.trip.legStartWindow.hint": "How early a driver may start a leg.",
  "settings.trip.maxDrivingHours": "Max driving hours per day",
  "settings.trip.minRestHours": "Minimum rest between duties (hours)",
  "settings.trip.breakWarningHours": "Continuous driving warning (hours)",
  "settings.trip.licenseWarningDays": "License expiry warning (days)",
  "settings.trip.unassignedAlertHours": "Unassigned leg alert (hours)",
  "settings.trip.unassignedAlertHours.hint": "Sent before pickup when a leg still has no driver.",
};

export const settingsAr: Record<string, string> = {
  "settings.trip.title": "قواعد الرحلات",
  "settings.trip.subtitle": "قواعد على مستوى الشركة يستخدمها التوزيع وأوقات الالتقاط وفحوص السائقين.",
  "settings.trip.loadFailed": "تعذر تحميل الإعدادات.",
  "settings.trip.saveFailed": "تعذر حفظ الإعدادات.",
  "settings.trip.saved": "تم حفظ قواعد الرحلات.",
  "settings.trip.saving": "جارٍ الحفظ...",
  "settings.trip.save": "حفظ التغييرات",
  "settings.trip.reload": "إعادة التحميل",

  "settings.trip.airportBuffers.title": "مهلة الخروج من المطار",
  "settings.trip.airportBuffers.hint": "الدقائق من الهبوط إلى الالتقاط لرحلات الوصول.",
  "settings.trip.jed": "جدة JED",
  "settings.trip.med": "المدينة MED",
  "settings.trip.otherAirports": "مطارات أخرى",

  "settings.trip.checkIn.title": "إجراءات المطار قبل المغادرة",
  "settings.trip.checkIn.hint": "الدقائق قبل الإقلاع لرحلات المغادرة.",
  "settings.trip.international": "دولي",
  "settings.trip.domestic": "محلي",

  "settings.trip.seats.title": "المقاعد المتاحة لكل مركبة",
  "settings.trip.seats.hint": "تُستخدم لاقتراح المركبات والتحقق من سعة المقاعد.",
  "settings.trip.vehicle.bus": "Bus",
  "settings.trip.vehicle.coaster": "Coaster",
  "settings.trip.vehicle.hiace": "Hiace",
  "settings.trip.vehicle.staria": "Staria",
  "settings.trip.vehicle.gmc": "GMC",
  "settings.trip.vehicle.sedan": "Sedan",

  "settings.trip.limits.title": "حدود التشغيل",
  "settings.trip.limits.hint": "تُطبق على بدء الرحلة وزمن القيادة وتنبيهات المستندات.",
  "settings.trip.legStartWindow": "نافذة بدء الرحلة (دقيقة)",
  "settings.trip.legStartWindow.hint": "المدة التي يمكن للسائق بدء الرحلة خلالها قبل الالتقاط.",
  "settings.trip.maxDrivingHours": "الحد الأقصى لساعات القيادة يومياً",
  "settings.trip.minRestHours": "الحد الأدنى للراحة بين المهام (ساعة)",
  "settings.trip.breakWarningHours": "تنبيه القيادة المتواصلة (ساعة)",
  "settings.trip.licenseWarningDays": "تنبيه انتهاء الرخصة (يوم)",
  "settings.trip.unassignedAlertHours": "تنبيه الرحلة غير المعينة (ساعة)",
  "settings.trip.unassignedAlertHours.hint": "يُرسل قبل الالتقاط عندما لا يزال السائق غير معين.",
};
