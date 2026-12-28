const monthNames = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
const date = String.raw`(\d{1,2})(?!\d)(?:[-‑ ]?го)?(?:\s+(${monthNames.join("|")})|[./](\d{1,2})(?!\d))?`;
const birthday = "(?:день рождения|дата рождения|др|родил(?:ся|ась))";
const forward = new RegExp("(?<![а-яё])" + birthday + "\\s*(?:[—:–(\\-]\\s*)?" + date, "i");
const reverse = new RegExp("(?<!\\d)" + date + "(?:\\s+\\d{4})?\\s*[—:–-]?\\s*(?:(?:мой|твой|ваш)\\s+)?" + birthday, "i");

export function birthdayClaim(text: string) {
  const match = forward.exec(text) ?? reverse.exec(text);
  if (!match) return;
  const month = match[2] ? monthNames.indexOf(match[2].toLowerCase()) + 1 : Number(match[3] ?? 0);
  return { day: Number(match[1]), month };
}

export function birthdayConflict(text: string, birthDate?: string | null) {
  const claim = birthdayClaim(text);
  if (!claim) return false;
  return !birthDate || claim.day !== Number(birthDate.slice(8, 10)) ||
    (claim.month !== 0 && claim.month !== Number(birthDate.slice(5, 7)));
}
