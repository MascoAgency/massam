import "server-only";
import { sha256 } from "./ids";

/**
 * İstemci IP'si. Nginx, X-Real-IP ve X-Forwarded-For başlıklarını $remote_addr ile doldurur;
 * ikisi de yoksa (yerel geliştirme) "yerel" döner.
 */
export function clientIp(req: Request): string {
  const real = (req.headers.get("x-real-ip") || "").trim();
  if (real) return real;
  const fwd = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  return fwd || "yerel";
}

/** Veritabanında saklanan IP özeti; eski kayıtlarla uyumlu kalması için formül değiştirilmemelidir */
export const ipHash = (ip: string) => sha256(ip + "|" + (process.env.AUTH_SECRET || "")).slice(0, 32);

/*
 * Bellek içi kayan pencere sayacı. Uygulama tek süreç olarak çalıştığı için ek bir depo (Redis vb.) gerekmez;
 * süreç yeniden başladığında sayaçlar sıfırlanır.
 */
type Entry = { at: number[]; windowMs: number };
const g = globalThis as unknown as { __rateLimitHits?: Map<string, Entry>; __rateLimitSweep?: ReturnType<typeof setInterval> };
// Geliştirmede modül yeniden yüklense de aynı sayaç kullanılır
const hits = (g.__rateLimitHits ??= new Map<string, Entry>());

const recent = (key: string, windowMs: number, now = Date.now()) => {
  const e = hits.get(key);
  if (!e) return [];
  e.at = e.at.filter((t) => t > now - windowMs);
  if (!e.at.length) hits.delete(key);
  return e.at;
};

/** Pencere içindeki deneme sayısı sınıra ulaştı mı (sayacı artırmaz) */
export function limited(key: string, max: number, windowMs: number): boolean {
  return recent(key, windowMs).length >= max;
}

/** Sayacı bir artırır */
export function hit(key: string, windowMs: number): void {
  const now = Date.now();
  const at = recent(key, windowMs, now);
  if (at.length) at.push(now);
  else hits.set(key, { at: [now], windowMs });
}

/** Sınır aşılmadıysa sayacı artırıp true döner; aşıldıysa artırmadan false döner */
export function take(key: string, max: number, windowMs: number): boolean {
  if (limited(key, max, windowMs)) return false;
  hit(key, windowMs);
  return true;
}

// Süresi dolmuş kayıtlar periyodik olarak temizlenir (bellek büyümesini önler)
if (!g.__rateLimitSweep) {
  g.__rateLimitSweep = setInterval(() => {
    const now = Date.now();
    for (const [key, e] of hits) {
      e.at = e.at.filter((t) => t > now - e.windowMs);
      if (!e.at.length) hits.delete(key);
    }
  }, 5 * 60_000);
  g.__rateLimitSweep.unref?.();
}
