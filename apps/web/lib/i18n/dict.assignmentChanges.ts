/**
 * D18 / D20 / D21 — assignment changes (history, change requests, second
 * driver, driver turn order) and related settings / fleet defaults.
 * Keys are namespaced `assignmentChanges.*`.
 * Registered into `dictionaries` by the orchestrator (dictionaries.ts).
 */

export const assignmentChangesEn: Record<string, string> = {
  // ── D20: second driver in assignment modal ──
  "assignmentChanges.secondDriver": "Second driver",
  "assignmentChanges.noSecondDriver": "No second driver",
  "assignmentChanges.skipReason": "Skip reason (optional)",
  "assignmentChanges.skipReasonPlaceholder": "Why a higher-turn driver was skipped",

  // ── D18: reason for replacing a bus/driver ──
  "assignmentChanges.changeReason": "Reason for change",
  "assignmentChanges.changeReasonPlaceholder": "Select a reason",
  "assignmentChanges.reasonDriverApology": "Driver apology",
  "assignmentChanges.reasonBreakdown": "Breakdown",
  "assignmentChanges.reasonOfficeDecision": "Office decision",
  "assignmentChanges.reasonOther": "Other",
  "assignmentChanges.otherReasonPlaceholder": "Describe the reason",
  "assignmentChanges.reasonRequired": "A reason is required to replace a bus or driver",
  "assignmentChanges.reasonHelper": "Required when the bus, driver or second driver changes.",

  // ── D18: assignment history ──
  "assignmentChanges.history": "History",
  "assignmentChanges.historyTitle": "Assignment history",
  "assignmentChanges.historyEmpty": "No assignment history yet.",
  "assignmentChanges.historyLoadFailed": "Could not load the assignment history.",
  "assignmentChanges.actionAssigned": "Assigned",
  "assignmentChanges.actionProposed": "Proposed",
  "assignmentChanges.actionReplaced": "Replaced",
  "assignmentChanges.actionApproved": "Approved",
  "assignmentChanges.actionRejected": "Rejected",
  "assignmentChanges.actionWithdrawn": "Withdrawn",
  "assignmentChanges.actionCancelled": "Cancelled",
  "assignmentChanges.actionRemoved": "Removed",
  "assignmentChanges.actionUpdated": "Updated",
  "assignmentChanges.actionChangeRequested": "Change requested",
  "assignmentChanges.actionChangeRequestAccepted": "Change accepted",
  "assignmentChanges.actionChangeRequestRejected": "Change rejected",
  "assignmentChanges.actor": "By",
  "assignmentChanges.reason": "Reason",
  "assignmentChanges.oldValue": "Old",
  "assignmentChanges.newValue": "New",

  // ── D18: change requests ──
  "assignmentChanges.requestChange": "Request change",
  "assignmentChanges.requestChangeTitle": "Request a leg change",
  "assignmentChanges.requestChangeHint": "The current values stay in force until the office accepts this request.",
  "assignmentChanges.changeLegDate": "Date",
  "assignmentChanges.changeDepartureTime": "Departure time",
  "assignmentChanges.changeArrivalTime": "Arrival time",
  "assignmentChanges.changePaxPlanned": "Planned passengers",
  "assignmentChanges.changePickupPoint": "Pickup point",
  "assignmentChanges.changeOrigin": "Origin",
  "assignmentChanges.changeDestination": "Destination",
  "assignmentChanges.requestReason": "Reason for the request",
  "assignmentChanges.requestReasonPlaceholder": "Optional note for the approver",
  "assignmentChanges.submitChangeRequest": "Submit request",
  "assignmentChanges.requestChangeFailed": "Could not submit the change request.",
  "assignmentChanges.noChangesSelected": "Change at least one value before submitting.",
  "assignmentChanges.pendingChangeRequests": "Pending change requests ({n})",
  "assignmentChanges.requestedBy": "Requested by {name}",
  "assignmentChanges.accept": "Accept",
  "assignmentChanges.reject": "Reject",
  "assignmentChanges.decisionNotePlaceholder": "Decision note (optional)",
  "assignmentChanges.acceptFailed": "Could not accept the change request.",
  "assignmentChanges.rejectFailed": "Could not reject the change request.",

  // ── D18: cancelled leg attribution ──
  "assignmentChanges.cancelledByAgent": "agent",
  "assignmentChanges.cancelledByCompany": "company",
  "assignmentChanges.cancelledBy": "Cancelled by {name} ({type}): {reason}",
  "assignmentChanges.cancelledByUnknown": "Cancelled: {reason}",

  // ── D20: fleet bus default drivers ──
  "assignmentChanges.defaultDriver": "Default driver",
  "assignmentChanges.defaultSecondDriver": "Default second driver",
  "assignmentChanges.noDefaultDriver": "No default driver",
  "assignmentChanges.noDefaultSecondDriver": "No default second driver",
  "assignmentChanges.defaultDriverHint": "Filled in automatically when this bus is chosen for a leg.",
  "assignmentChanges.defaultSecondDriverHint": "Optional second driver filled in together with the bus.",
  "assignmentChanges.defaultSecondDriverDifferent": "Default second driver must be different from the default driver",
  "assignmentChanges.driversLoadFailed": "Could not load drivers.",

  // ── D20 / D21: company settings policies ──
  "assignmentChanges.dualDriverAllowancePolicy": "Two-driver allowance policy",
  "assignmentChanges.dualDriverPolicySplit": "Split between both drivers",
  "assignmentChanges.dualDriverPolicyFullBoth": "Full allowance for both",
  "assignmentChanges.dualDriverPolicyFirstOnly": "First driver only",
  "assignmentChanges.dualDriverPolicyHint": "How the driver allowance is paid when a vehicle has a second driver.",
  "assignmentChanges.cancelledLegTurnPolicy": "Cancelled leg driver turn",
  "assignmentChanges.cancelledLegTurnReturn": "Give the driver his turn back",
  "assignmentChanges.cancelledLegTurnKeep": "Keep the turn used",
  "assignmentChanges.cancelledLegTurnHint": "Whether cancelling a leg still counts as a turn used for the driver.",
};

export const assignmentChangesAr: Record<string, string> = {
  // ── D20: second driver in assignment modal ──
  "assignmentChanges.secondDriver": "السائق الثاني",
  "assignmentChanges.noSecondDriver": "بدون سائق ثانٍ",
  "assignmentChanges.skipReason": "سبب تخطي الدور (اختياري)",
  "assignmentChanges.skipReasonPlaceholder": "لماذا تم تخطي سائق أعلى في الدور",

  // ── D18: reason for replacing a bus/driver ──
  "assignmentChanges.changeReason": "سبب التغيير",
  "assignmentChanges.changeReasonPlaceholder": "اختر سبباً",
  "assignmentChanges.reasonDriverApology": "اعتذار السائق",
  "assignmentChanges.reasonBreakdown": "عطل",
  "assignmentChanges.reasonOfficeDecision": "قرار المكتب",
  "assignmentChanges.reasonOther": "أخرى",
  "assignmentChanges.otherReasonPlaceholder": "اكتب السبب",
  "assignmentChanges.reasonRequired": "سبب التغيير مطلوب لاستبدال الحافلة أو السائق",
  "assignmentChanges.reasonHelper": "مطلوب عند تغيير الحافلة أو السائق أو السائق الثاني.",

  // ── D18: assignment history ──
  "assignmentChanges.history": "السجل",
  "assignmentChanges.historyTitle": "سجل التعيينات",
  "assignmentChanges.historyEmpty": "لا يوجد سجل تعيينات بعد.",
  "assignmentChanges.historyLoadFailed": "تعذر تحميل سجل التعيينات.",
  "assignmentChanges.actionAssigned": "تم التعيين",
  "assignmentChanges.actionProposed": "مقترح",
  "assignmentChanges.actionReplaced": "تم الاستبدال",
  "assignmentChanges.actionApproved": "تمت الموافقة",
  "assignmentChanges.actionRejected": "مرفوض",
  "assignmentChanges.actionWithdrawn": "مسحوب",
  "assignmentChanges.actionCancelled": "ملغي",
  "assignmentChanges.actionRemoved": "تمت الإزالة",
  "assignmentChanges.actionUpdated": "محدّث",
  "assignmentChanges.actionChangeRequested": "طلب تغيير",
  "assignmentChanges.actionChangeRequestAccepted": "تم قبول التغيير",
  "assignmentChanges.actionChangeRequestRejected": "تم رفض التغيير",
  "assignmentChanges.actor": "بواسطة",
  "assignmentChanges.reason": "السبب",
  "assignmentChanges.oldValue": "القديم",
  "assignmentChanges.newValue": "الجديد",

  // ── D18: change requests ──
  "assignmentChanges.requestChange": "طلب تغيير",
  "assignmentChanges.requestChangeTitle": "طلب تغيير الرحلة",
  "assignmentChanges.requestChangeHint": "تبقى القيم الحالية سارية حتى يقبل المكتب هذا الطلب.",
  "assignmentChanges.changeLegDate": "التاريخ",
  "assignmentChanges.changeDepartureTime": "وقت الانطلاق",
  "assignmentChanges.changeArrivalTime": "وقت الوصول",
  "assignmentChanges.changePaxPlanned": "عدد الركاب المخطط",
  "assignmentChanges.changePickupPoint": "نقطة الالتقاء",
  "assignmentChanges.changeOrigin": "المصدر",
  "assignmentChanges.changeDestination": "الوجهة",
  "assignmentChanges.requestReason": "سبب الطلب",
  "assignmentChanges.requestReasonPlaceholder": "ملاحظة اختيارية للموافق",
  "assignmentChanges.submitChangeRequest": "إرسال الطلب",
  "assignmentChanges.requestChangeFailed": "تعذر إرسال طلب التغيير.",
  "assignmentChanges.noChangesSelected": "غيّر قيمة واحدة على الأقل قبل الإرسال.",
  "assignmentChanges.pendingChangeRequests": "طلبات التغيير المعلقة ({n})",
  "assignmentChanges.requestedBy": "طلبه {name}",
  "assignmentChanges.accept": "قبول",
  "assignmentChanges.reject": "رفض",
  "assignmentChanges.decisionNotePlaceholder": "ملاحظة القرار (اختياري)",
  "assignmentChanges.acceptFailed": "تعذر قبول طلب التغيير.",
  "assignmentChanges.rejectFailed": "تعذر رفض طلب التغيير.",

  // ── D18: cancelled leg attribution ──
  "assignmentChanges.cancelledByAgent": "وكيل",
  "assignmentChanges.cancelledByCompany": "الشركة",
  "assignmentChanges.cancelledBy": "أُلغي بواسطة {name} ({type}): {reason}",
  "assignmentChanges.cancelledByUnknown": "ملغي: {reason}",

  // ── D20: fleet bus default drivers ──
  "assignmentChanges.defaultDriver": "السائق الافتراضي",
  "assignmentChanges.defaultSecondDriver": "السائق الثاني الافتراضي",
  "assignmentChanges.noDefaultDriver": "بدون سائق افتراضي",
  "assignmentChanges.noDefaultSecondDriver": "بدون سائق ثانٍ افتراضي",
  "assignmentChanges.defaultDriverHint": "يُملأ تلقائياً عند اختيار هذه الحافلة للرحلة.",
  "assignmentChanges.defaultSecondDriverHint": "سائق ثانٍ اختياري يُملأ مع الحافلة.",
  "assignmentChanges.defaultSecondDriverDifferent": "يجب أن يختلف السائق الثاني الافتراضي عن السائق الافتراضي",
  "assignmentChanges.driversLoadFailed": "تعذر تحميل السائقين.",

  // ── D20 / D21: company settings policies ──
  "assignmentChanges.dualDriverAllowancePolicy": "سياسة بدل السائقين",
  "assignmentChanges.dualDriverPolicySplit": "مقسّم بين السائقين",
  "assignmentChanges.dualDriverPolicyFullBoth": "كامل البدل لكليهما",
  "assignmentChanges.dualDriverPolicyFirstOnly": "السائق الأول فقط",
  "assignmentChanges.dualDriverPolicyHint": "كيف يُصرف بدل السائق عندما يكون للمركبة سائق ثانٍ.",
  "assignmentChanges.cancelledLegTurnPolicy": "دور السائق عند إلغاء الرحلة",
  "assignmentChanges.cancelledLegTurnReturn": "إعادة الدور للسائق",
  "assignmentChanges.cancelledLegTurnKeep": "احتساب الدور مستخدماً",
  "assignmentChanges.cancelledLegTurnHint": "هل يُحتسب إلغاء الرحلة دوراً مستخدماً للسائق.",
};
