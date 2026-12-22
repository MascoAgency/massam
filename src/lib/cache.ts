import "server-only";
import { unstable_cache, revalidateTag } from "next/cache";

/*
 * Herkese açık ve herkese aynı görünen veriler için önbellek. Oturum, plan, kullanım sayacı ya da katılım
 * durumu gibi kullanıcıya özel veriler buradan geçirilmemelidir.
 * Not: önbelleğe giren değer JSON'a çevrilir; Date alanları metne dönüşeceği için sayıya çevrilerek döndürülmelidir.
 */
export type CacheTag = "home" | "categories" | "surveys" | "results" | "news" | "publications" | "findings" | "pages";

export const PUBLIC_TTL = 120; // saniye

export function cached<A extends unknown[], R>(key: string, tags: CacheTag[], fn: (...args: A) => Promise<R>) {
  return unstable_cache(fn, ["public", key], { revalidate: PUBLIC_TTL, tags });
}

/** Yönetimden yapılan başarılı bir yazmadan sonra ilgili önbellekleri geçersiz kılar */
export function invalidate(...tags: CacheTag[]) {
  for (const t of tags) revalidateTag(t);
}
