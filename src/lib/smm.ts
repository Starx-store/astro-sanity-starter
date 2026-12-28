/**
 * أرقام الخدمات لواجهة لوحات SMM (تشترط أرقامًا صحيحة).
 */

/** الرقم الأساسي المشتق من المعرّف — من 10000 إلى 99998. */
export function getNumericServiceId(uuidStr: string): number {
  let hash = 0;
  for (let i = 0; i < uuidStr.length; i++) {
    const char = uuidStr.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return (Math.abs(hash) % 89999) + 10000;
}

/**
 * رقم فريد لكل خدمة. من لا يتصادم يحتفظ برقمه الأساسي (فلا تتأثر اللوحات
 * المربوطة). عند التصادم يبقى الرقم للأقدم إنشاءً وينتقل الأحدث للتالي الفارغ.
 * يجب تمرير كل الباقات والمنتجات (حتى غير المتاحة) كي لا تتغير الأرقام
 * بتغيّر حالة التوفر.
 */
export function assignServiceIds(
  items: { id: string; createdAt: Date }[],
): Map<string, number> {
  const sorted = [...items].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  const used = new Set<number>();
  const result = new Map<string, number>();
  const collided: string[] = [];

  for (const { id } of sorted) {
    const base = getNumericServiceId(id);
    if (used.has(base)) {
      collided.push(id);
      continue;
    }
    used.add(base);
    result.set(id, base);
  }
  // بعد تثبيت كل الأرقام الأساسية، كي لا يأخذ متصادم رقم خدمة أخرى.
  for (const id of collided) {
    let n = getNumericServiceId(id);
    while (used.has(n)) n = n >= 99998 ? 10000 : n + 1;
    used.add(n);
    result.set(id, n);
  }
  return result;
}
