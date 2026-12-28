/**
 * خلية CSV آمنة: قيم المستخدم التي تبدأ برمز صيغة تُنفَّذ عند فتح الملف في
 * Excel — نسبقها بفاصلة علوية فتُعامل نصًا.
 */
export function csvCell(value: string | null | undefined): string {
  if (!value) return "";
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
