// The words of the sidebar's "Meine Aufgaben" count (#1112): how many are
// due today and how many overdue, a zero part left out – "1 heute fällig ·
// 2 überfällig". The number shown is both together (bootstrap `dueTasks`);
// `overdueTasks` of them are overdue. Singular and plural are separate texts
// so every language can inflect them.
type Translate = (de: string, en: string) => string;

export function dueTasksLabel(due: number, overdue: number, t: Translate): string {
  const late = Math.max(0, Math.min(overdue, due));
  const today = Math.max(0, due - late);
  const parts: string[] = [];
  if (today) parts.push(today === 1 ? t("1 heute fällig", "1 due today") : t(`${today} heute fällig`, `${today} due today`));
  if (late) parts.push(late === 1 ? t("1 überfällig", "1 overdue") : t(`${late} überfällig`, `${late} overdue`));
  return parts.join(" · ");
}
