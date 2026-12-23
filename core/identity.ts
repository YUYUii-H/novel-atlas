// These forms are shared by many people and cannot establish identity on their own.
const generic = new Set(['那人', '这人', '他', '她', '那妇人', '妇人', '娘子', '嫂嫂', '大嫂', '叔叔', '哥哥', '兄弟', '兄长', '贤弟', '大哥', '二哥', '二郎', '大郎', '老爹', '小厮', '官人', '大官人', '知县', '县令', '都头', '主人', '店主人', '主管', '酒保', '酒家', '众人', '乡夫', '婆子', '老身', '乾娘', '土兵']);
export function identityAlias(name: string) { return !!name.trim() && !generic.has(name.trim()) && !/(?:人氏|排行第.+)$/.test(name.trim()); }
