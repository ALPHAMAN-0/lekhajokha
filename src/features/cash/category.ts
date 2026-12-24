import type { Translate } from '../../i18n'
import { en, type DictKey } from '../../i18n/en'

/** The name shown for a cash category. One this app does not know (written by a newer app) shows as it is. */
export function categoryLabel(t: Translate, category: string): string {
  const key = `cat_${category}`
  return key in en ? t(key as DictKey) : category
}
