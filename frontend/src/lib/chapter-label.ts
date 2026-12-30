const NUMBERED_TITLE_PATTERN = /^第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷幕]/

/** "第 3 章 顺济号", without doubling the number when the title already carries one. */
export function chapterLabel(order: number, title: string): string {
  const clean = title.trim()
  return NUMBERED_TITLE_PATTERN.test(clean) ? clean : `第 ${order} 章 ${clean}`.trim()
}
