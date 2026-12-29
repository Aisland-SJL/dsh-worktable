/** Both languages sit next to each other at the place of use. Chinese for zh, English for every other language. */
let zh = true
export const setLanguage = (id: string | undefined): void => { zh = !id || id.toLowerCase().startsWith('zh') }
export const isZh = (): boolean => zh
export const t = (cn: string, en: string): string => zh ? cn : en
